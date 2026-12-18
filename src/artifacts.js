const fs = require('fs');
const needle = require('needle');
const { baseline, compare, parseJson } = require('./diff');

const { mkdir, readFile, writeFile } = fs.promises;
const listSource = 'https://raw.githubusercontent.com/PrettyCards/daily-collector/main/allArtifacts.json';

async function fetchArtifactList(from = listSource) {
  try {
    const list = parseJson(from.startsWith('https://') ? await download(from) : await readFile(from));
    if (!Array.isArray(list)) throw new Error('Not a list');
    return list;
  } catch (e) {
    console.warn('::warning::Artifact list not loaded:', e.message);
    return [];
  }
}

async function download(url) {
  const { statusCode, body } = await needle('get', url);
  if (statusCode !== 200) throw new Error(`Status ${statusCode}`);
  return body;
}

async function saveArtifacts({ list = [], lang = {}, rerun = false, write = true, directory = './artifacts' }) {
  const translated = Object.keys(lang)
    .map((key) => key.match(/^artifact-(\d+)$/))
    .filter(Boolean)
    .map(([, id]) => Number(id));
  if (!translated.length) {
    console.warn('::warning::Artifact translations not found');
    return { changes: 0, artifacts: [] };
  }
  const listed = new Map(list.map((artifact) => [artifact.id, artifact]));
  const ids = [...new Set([...translated, ...listed.keys()])];
  if (write) await mkdir(directory, { recursive: true });
  const results = await Promise.all(ids.map(async (id) => {
    const path = `${directory}/${id}.json`;
    const saved = await readFile(path).then(JSON.parse).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
      return undefined;
    });
    const entry = listed.get(id);
    if (!entry && !saved && list.length) {
      console.warn(`::warning::Artifact ${id} is not in the artifact list`);
    }
    const { progress, ...details } = entry || saved?.artifact || {};
    const artifact = {
      id,
      ...details,
      name: details.image ? details.name : (lang[`artifact-name-${id}`] || '').trim(),
      description: (lang[`artifact-${id}`] || '').trim(),
    };
    const { diffs, changes } = compare(baseline(saved?.artifact, saved?.diffs, rerun), artifact);
    if (write) await writeFile(path, JSON.stringify({ artifact, diffs }, null, 2));
    return { artifact, changes };
  }));
  return {
    changes: results.reduce((total, { changes }) => total + changes, 0),
    artifacts: results.map(({ artifact }) => artifact),
  };
}

module.exports = {
  fetchArtifactList,
  saveArtifacts,
};
