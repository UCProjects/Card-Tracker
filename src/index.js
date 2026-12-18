const fs = require('fs');
const hash = require('./hash');
const needle = require('needle');
const util = require('util');
const { updatePeriod, baseline, compare, parseJson } = require('./diff');
const { fetchArtifactList, saveArtifacts } = require('./artifacts');
const { saveImages } = require('./images');
const { fetchPatchTitle } = require('./updates');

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
  const patchTitle = fetchPatchTitle();
  const last = await readFile(updateFile).then(JSON.parse).catch(() => ({}));
  const { cards, translations } = await allCards.then(({cards} = {}) => {
    // TODO: compare hash from latest.json, only process if new things
    // const now = hash(cards);
    // console.log(now);
    if (typeof cards === 'string') return JSON.parse(cards);
    if (Array.isArray(cards)) return cards;
  }).then((cards) => language.then(parseJson).then((translations) => ({cards, translations})).catch((e) => {
    console.error(e);
    return {cards};
  })).then(({
    cards = [],
    translations = {},
  } = {}) => ({ cards, translations }));
  if (!cards.length) {
    throw new Error('Cards not found');
  }
  if (!Object.keys(translations).length) {
    console.warn('Translations not found');
  }
  const period = await patchTitle || last.period || updatePeriod(new Date());
  const entries = await readSavedCards(cards, translations);
  const artifactList = commit ? await fetchArtifactList(artifacts) : [];

  if (last.period && last.period !== period && !await hasChanges(entries, artifactList, translations)) {
    console.log(`Nothing has changed since the ${last.period} update, the ${period} update has not started`);
    if (!commit) return;
    const { artifacts: current } = await saveArtifacts({ list: artifactList, lang: translations, write: false });
    await saveAllImages(cards, current);
    return;
  }

  const rerun = last.period === period;
  const updates = rerun ? last.updates || 0 : 0;
  if (rerun) console.log(`Re-running the ${period} update`);
  const data = compareCards(entries, rerun);
  if (commit) await Promise.all(data.map(({ path, ...entry }) => writeFile(path, JSON.stringify(entry, replacer, 2))));
  const diffs = data.reduce((cur, {card, diffs}) => (cur[card.id] = diffs, cur), {});
  const count = data.reduce((cur, {changes}) => cur + changes, 0);
  console.log(count, 'changes.');
  await writeFile('latestDiffs.json', JSON.stringify(diffs, replacer, 2));
  if (!commit) return;
  const { changes, artifacts: current } = await saveArtifacts({ list: artifactList, lang: translations, rerun });
  console.log(changes, 'artifact changes.');
  await writeFile(updateFile, `${JSON.stringify({ period, updates }, null, 2)}\n`);
  await saveAllImages(cards, current);
}

function readSavedCards(cards, lang) {
  return Promise.all(cards.map((card) => {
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
    }).then((saved) => ({ path, card, saved }));
  }));
}

function compareCards(entries, rerun) {
  return entries.map(({ path, card, saved }) => {
    const old = baseline(saved && saved.card, saved && saved.diffs, rerun);
    if (old) sortTribes(old);
    return { path, card, ...compare(old, card) };
  });
}

async function hasChanges(entries, list, lang) {
  if (compareCards(entries, false).some(({ changes }) => changes)) return true;
  const { changes } = await saveArtifacts({ list, lang, write: false });
  return changes > 0;
}

async function saveAllImages(cards, artifacts) {
  await saveImages(cards, { source: `${origin}/images/cards`, directory: './cards' });
  await saveImages(artifacts.filter(({ image }) => image), {
    source: `${origin}/images/artifacts`,
    directory: './artifacts',
    prefix: 'artifact-',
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
