const fs = require('fs');
const hash = require('./hash');
const needle = require('needle');
const util = require('util');

const commit = true;

const readFile = util.promisify(fs.readFile);
const access = util.promisify(fs.access);
const writeFile = util.promisify(fs.writeFile);
const origin = 'https://undercards.net';
const updateFile = 'lastUpdate.json';
const imageTagsFile = 'imageTags.json';
const [from, lang] = process.argv.slice(2);

loadChanges(from, lang).catch((e) => {
  console.error(e);
  process.exit(1);
});

async function loadChanges(from = `${origin}/card-data/latest.json`, lang = `${origin}/translation/en.json`) {
  const language = lang.startsWith('https://') ? needle(lang).then(res => res.body) : readFile(lang);
  const allCards = fetchCards(from);
  const period = updatePeriod(new Date());
  const last = await readFile(updateFile).then(JSON.parse).catch(() => ({}));
  const rerun = last.period === period;
  const updates = rerun ? last.updates || 0 : 0;
  if (rerun) console.log(`Re-running the ${period} update`);
  return allCards.then(({cards} = {}) => {
    // TODO: compare hash from latest.json, only process if new things
    // const now = hash(cards);
    // console.log(now);
    if (typeof cards === 'string') return JSON.parse(cards);
    if (Array.isArray(cards)) return cards;
  }).then((cards) => language.then(parseJson).then((lang) => ({cards, lang})).catch((e) => {
    console.error(e);
    return {cards};
  })).then(({
    cards = [],
    lang = {},
  } = {}) => {
    if (!cards.length) {
      throw new Error('Cards not found');
    }
    if (!Object.keys(lang).length) {
      console.warn('Translations not found');
    }
    const promises = cards.map((card) => {
      sortTribes(card);
      card.description = (lang[`card-${card.id}`] || '').trim();
      const path = `./cards/${card.id}.json`;
      return access(path, fs.constants.F_OK | fs.constants.W_OK)
      .then(() => readFile(path).then(JSON.parse))
      .catch((e) => {
        if (e.code !== 'ENOENT') {
          throw new Error('Not writable'); // Shouldn't ever happen, really.
        }
        return false;
      }).then((saved) => {
        const old = baseline(saved, rerun);
        const diffs = [];
        if (old) {
          sortTribes(old);
          Object.keys(card).forEach((key) => {
            const prev = old[key];
            const now = card[key];
            if (!equality(prev, now)) {
              // changes.push(`${key}: ${prev !== undefined ? `${prev} ->` : '(new)'} ${now}`);
              diffs.push({ key, now, prev });
            }
            delete old[key];
          });
          Object.keys(old).forEach((key) => {
            diffs.push({ key, prev: old[key] });
          });
        } else {
          diffs.push({ key: 'new', now: true });
        }
        return { 
          card,
          diffs: {
            added: diffs.filter(d => d.prev === undefined).reduce((cur, {key, now}) => (cur[key] = now, cur), {}),
            removed: diffs.filter(d => d.now === undefined).reduce((cur, {key, prev}) => (cur[key] = prev, cur), {}),
            changed: diffs.filter(d => ![d.prev, d.now].includes(undefined)).reduce((cur, {key, now, prev}) => (cur[key] = {now, prev}, cur), {}),
          },
          changes: diffs.length,
        };
      }).then((data) => commit ? writeFile(path, JSON.stringify(data, replacer, 2)).then(() => data) : data);
    });

    return Promise.all(promises).then((data) => {
      const diffs = data.reduce((cur, {card, diffs}) => (cur[card.id] = diffs, cur), {});
      const count = data.reduce((cur, {changes}) => cur + changes, 0);
      console.log(count, 'changes.');
      return writeFile('latestDiffs.json', JSON.stringify(diffs, replacer, 2));
    }).then(() => commit ? writeFile(updateFile, `${JSON.stringify({ period, updates }, null, 2)}\n`) : undefined)
      .then(() => commit ? saveImages(cards) : undefined);
  });
}

function updatePeriod(date) {
  const month = date.toISOString().slice(0, 7);
  return date.getUTCDate() < 15 ? `${month} season` : `${month} midseason`;
}

function baseline(saved, rerun) {
  if (!saved || !saved.card) return undefined;
  if (!rerun || !saved.diffs) return { ...saved.card };
  const { added = {}, removed = {}, changed = {} } = saved.diffs;
  if (added.new) return undefined;
  const card = { ...saved.card };
  Object.keys(added).forEach((key) => delete card[key]);
  Object.assign(card, removed);
  Object.entries(changed).forEach(([key, { prev }]) => {
    card[key] = prev;
  });
  return card;
}

async function saveImages(cards) {
  const tags = await readFile(imageTagsFile).then(JSON.parse).catch(() => ({}));
  const queue = [...cards];
  const results = { saved: [], unchanged: [], failed: [] };
  const worker = async () => {
    while (queue.length) {
      const card = queue.shift();
      results[await saveImage(card, tags)].push(card.id);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  await writeFile(imageTagsFile, `${JSON.stringify(tags, null, 2)}\n`);
  console.log(`${results.saved.length} images saved, ${results.unchanged.length} unchanged.`);
  if (results.failed.length) console.warn('Images not saved:', results.failed.join(', '));
}

async function saveImage({ id, image }, tags) {
  if (!image) return 'failed';
  const file = `./cards/${id}.png`;
  const known = tags[id] && tags[id].image === image && await access(file).then(() => true, () => false);
  try {
    const res = await needle('get', `${origin}/images/cards/${encodeURI(image)}.png`, {
      follow_max: 3,
      headers: known ? { 'If-None-Match': tags[id].etag } : {},
    });
    if (res.statusCode === 304) return 'unchanged';
    if (res.statusCode !== 200 || !Buffer.isBuffer(res.body) || !res.body.length) return 'failed';
    await writeFile(file, res.body);
    if (res.headers.etag) {
      tags[id] = { image, etag: res.headers.etag };
    } else {
      delete tags[id];
    }
    return 'saved';
  } catch (e) {
    return 'failed';
  }
}

function parseJson(data) {
  return typeof data === 'object' && !Buffer.isBuffer(data) ? data : JSON.parse(data);
}

async function fetchCards(from) {
  if (!from.startsWith('https://')) return readFile(from).then(JSON.parse);
  const { body } = await needle('get', from);
  if (!body.url) return body;
  return needle('get', `${origin}${body.url}`).then(res => res.body);
}

function sortTribes(card) {
  if (Array.isArray(card.tribes)) card.tribes.sort();
}

function equality(a, b) {
  return a === b || arrayEquals(a, b) || objectEquals(a, b);
}

function arrayEquals(a, b) {
  return Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length &&
    a.every((val, i) => equality(val, b[i]));
}

function objectEquals(a, b) {
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  const keysA = Object.keys(a);
  return keysA.length === Object.keys(b).length && keysA.every((key) => equality(a[key], b[key]));
}

function replacer(key, value) {
  if (key === 'changes') return undefined;
  return value;
}
