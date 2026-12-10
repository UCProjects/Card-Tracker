const fs = require('fs');
const hash = require('./hash');
const needle = require('needle');
const util = require('util');
const { updatePeriod, baseline, compare, parseJson } = require('./diff');
const { fetchArtifactList, saveArtifacts } = require('./artifacts');
const { saveImages } = require('./images');

const commit = true;

const readFile = util.promisify(fs.readFile);
const access = util.promisify(fs.access);
const writeFile = util.promisify(fs.writeFile);
const origin = 'https://undercards.net';
const updateFile = 'lastUpdate.json';
const [from, lang, artifacts] = process.argv.slice(2);

loadChanges(from, lang, artifacts).catch((e) => {
  console.error(e);
  process.exit(1);
});

async function loadChanges(from = `${origin}/card-data/latest.json`, lang = `${origin}/translation/en.json`, artifacts) {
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
        const old = baseline(saved && saved.card, saved && saved.diffs, rerun);
        if (old) sortTribes(old);
        return { card, ...compare(old, card) };
      }).then((data) => commit ? writeFile(path, JSON.stringify(data, replacer, 2)).then(() => data) : data);
    });

    return Promise.all(promises).then((data) => {
      const diffs = data.reduce((cur, {card, diffs}) => (cur[card.id] = diffs, cur), {});
      const count = data.reduce((cur, {changes}) => cur + changes, 0);
      console.log(count, 'changes.');
      return writeFile('latestDiffs.json', JSON.stringify(diffs, replacer, 2));
    }).then(() => commit ? fetchArtifactList(artifacts)
      .then((list) => saveArtifacts({ list, lang, rerun }))
      .then(({ changes, artifacts }) => {
        console.log(changes, 'artifact changes.');
        return artifacts;
      }) : [])
      .then(async (artifacts) => {
        if (!commit) return;
        await writeFile(updateFile, `${JSON.stringify({ period, updates }, null, 2)}\n`);
        await saveImages(cards, { source: `${origin}/images/cards`, directory: './cards' });
        await saveImages(artifacts.filter(({ image }) => image), {
          source: `${origin}/images/artifacts`,
          directory: './artifacts',
          prefix: 'artifact-',
        });
      });
  });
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

function replacer(key, value) {
  if (key === 'changes') return undefined;
  return value;
}
