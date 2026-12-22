// Interpretable binary concept vectors for the small local catalog.
const vocabulary = [
  ['photography', 'photographer', 'camera', 'selfie', 'megapixel', 'dslr'],
  ['gaming', 'gamer', 'games', 'geforce', 'rtx', 'gtx'],
  ['lightweight', 'portable', 'ultralight', 'thin', 'compact'],
  ['programming', 'coding', 'development', 'developer', 'multitasking'],
  ['battery', 'playtime', 'endurance', 'mah'],
  ['fitness', 'workout', 'running', 'sports', 'exercise'],
  ['wireless', 'bluetooth', 'cordless'],
  ['denim', 'jeans'],
  ['headphones', 'earphones', 'earbuds', 'headset'],
];

export function embed(text) {
  const tokens = new Set(text.toLowerCase().match(/[a-z]+/g));
  return vocabulary.map(group => group.some(word => tokens.has(word)) ? 1 : 0);
}

export function fuse(query, lexical, candidates, similarity) {
  const vector = embed(query);
  const size = vector.reduce((a, b) => a + b, 0);
  const scores = new Map();
  const rows = new Map();
  function add(row, rank, reason) {
    const key = String(row._id);
    scores.set(key, (scores.get(key) || 0) + 1 / (61 + rank));
    const item = rows.get(key) || { ...row, matchReasons: [] };
    item.matchReasons.push(reason);
    rows.set(key, item);
  }
  lexical.forEach((row, i) => add(row, i, 'Keyword match'));
  if (size) candidates.map(row => {
    const features = embed([row.name, row.description, ...(row.tags || []),
      ...(row.specifications || []).map(s => s.value)].join(' '));
    const matches = vocabulary.filter((_, i) => vector[i] && features[i]);
    const norm = Math.sqrt(size * features.reduce((a, b) => a + b, 0));
    return { row, score: norm ? matches.length / norm : 0, reason: matches.map(group => group[0]).join(', ') };
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score)
    .forEach(({ row, reason }, i) => add(row, i, 'Related features: ' + reason));
  if (similarity) {
    candidates.map(row => ({ row, score: similarity(row) })).filter(hit => hit.score >= 0.35)
      .sort((a,b) => b.score - a.score).slice(0, 24)
      .forEach(({ row }, rank) => add(row, rank, 'Similar catalog descriptions'));
  }
  // Preserve exact model and capacity terms when semantic neighbors match the brand.
  const identifiers = (query.toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter(token => /\d/.test(token) && token.length <= 12);
  for (const [key, row] of rows) {
    const tokens = new Set(row.name.toLowerCase().match(/[a-z0-9]+/g));
    if (identifiers.some(token => tokens.has(token))) scores.set(key, scores.get(key) + 1 / 60);
  }
  return [...rows.keys()].sort((a, b) => scores.get(b) - scores.get(a)).map(key => rows.get(key));
}
