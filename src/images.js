const fs = require('fs');
const needle = require('needle');

const { access, readFile, writeFile } = fs.promises;
const imageTagsFile = 'imageTags.json';

async function saveImages(items, { source, directory, prefix = '' }) {
  const tags = await readFile(imageTagsFile).then(JSON.parse).catch(() => ({}));
  const queue = [...items];
  const results = { saved: [], unchanged: [], failed: [] };
  const worker = async () => {
    while (queue.length) {
      const item = queue.shift();
      results[await saveImage(item, tags, { source, directory, prefix })].push(item.id);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  await writeFile(imageTagsFile, `${JSON.stringify(tags, null, 2)}\n`);
  console.log(`${results.saved.length} images saved to ${directory}, ${results.unchanged.length} unchanged.`);
  if (results.failed.length) console.warn(`Images not saved to ${directory}:`, results.failed.join(', '));
}

async function saveImage({ id, image }, tags, { source, directory, prefix }) {
  if (!image) return 'failed';
  const file = `${directory}/${id}.png`;
  const key = `${prefix}${id}`;
  const known = tags[key] && tags[key].image === image && await access(file).then(() => true, () => false);
  try {
    const res = await needle('get', `${source}/${encodeURI(image)}.png`, {
      follow_max: 3,
      headers: known ? { 'If-None-Match': tags[key].etag } : {},
    });
    if (res.statusCode === 304) return 'unchanged';
    if (res.statusCode !== 200 || !Buffer.isBuffer(res.body) || !res.body.length) return 'failed';
    await writeFile(file, res.body);
    if (res.headers.etag) {
      tags[key] = { image, etag: res.headers.etag };
    } else {
      delete tags[key];
    }
    return 'saved';
  } catch (e) {
    return 'failed';
  }
}

module.exports = {
  saveImages,
};
