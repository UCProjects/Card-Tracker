function updatePeriod(date) {
  const month = date.toISOString().slice(0, 7);
  return date.getUTCDate() < 15 ? `${month} season` : `${month} midseason`;
}

function baseline(previous, savedDiffs, rerun) {
  if (!previous) return undefined;
  if (!rerun || !savedDiffs) return { ...previous };
  const { added = {}, removed = {}, changed = {} } = savedDiffs;
  if (added.new) return undefined;
  const old = { ...previous };
  Object.keys(added).forEach((key) => delete old[key]);
  Object.assign(old, removed);
  Object.entries(changed).forEach(([key, { prev }]) => {
    old[key] = prev;
  });
  return old;
}

function compare(old, current) {
  const diffs = [];
  if (old) {
    const remaining = { ...old };
    Object.keys(current).forEach((key) => {
      const prev = remaining[key];
      const now = current[key];
      if (!equality(prev, now)) {
        diffs.push({ key, now, prev });
      }
      delete remaining[key];
    });
    Object.keys(remaining).forEach((key) => {
      diffs.push({ key, prev: remaining[key] });
    });
  } else {
    diffs.push({ key: 'new', now: true });
  }
  return {
    diffs: {
      added: diffs.filter(d => d.prev === undefined).reduce((cur, {key, now}) => (cur[key] = now, cur), {}),
      removed: diffs.filter(d => d.now === undefined).reduce((cur, {key, prev}) => (cur[key] = prev, cur), {}),
      changed: diffs.filter(d => ![d.prev, d.now].includes(undefined)).reduce((cur, {key, now, prev}) => (cur[key] = {now, prev}, cur), {}),
    },
    changes: diffs.length,
  };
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

function parseJson(data) {
  return typeof data === 'object' && !Buffer.isBuffer(data) ? data : JSON.parse(data);
}

module.exports = {
  updatePeriod,
  baseline,
  compare,
  parseJson,
};
