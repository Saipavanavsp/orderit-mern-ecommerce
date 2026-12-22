import { Matrix, EigenvalueDecomposition } from 'ml-matrix';

function tokens(text) {
  return text.toLowerCase().match(/[a-z0-9]{3,}/g) || [];
}

export function describe(row) {
  return [row.name, row.subCategory, ...(row.tags || []), row.description,
    ...(row.specifications || []).flatMap(s => [s.label, s.value])].join(' ');
}

function weights(text, idf) {
  const terms = new Map();
  for (const word of tokens(text)) if (idf.has(word)) terms.set(word, (terms.get(word) || 0) + 1);
  for (const [word, count] of terms) terms.set(word, (1 + Math.log(count)) * idf.get(word));
  const norm = Math.hypot(...terms.values()) || 1;
  for (const [word, value] of terms) terms.set(word, value / norm);
  return terms;
}

// Diagonalize the document Gram matrix to avoid allocating a vocabulary-sized square matrix.
export function train(texts) {
  const n = texts.length;
  const idf = new Map();
  for (const text of texts) for (const word of new Set(tokens(text))) idf.set(word, (idf.get(word) || 0) + 1);
  for (const [word, count] of idf) {
    if (count < 2 || count > 0.85 * n) idf.delete(word);
    else idf.set(word, Math.log((n + 1) / (count + 1)) + 1);
  }
  const gram = Matrix.zeros(n, n);
  const postings = new Map();
  texts.forEach((text, i) => {
    for (const [term, value] of weights(text, idf)) {
      const previous = postings.get(term) || [];
      for (const [j, weight] of previous) {
        const dot = gram.get(i, j) + weight * value;
        gram.set(i, j, dot);
        gram.set(j, i, dot);
      }
      gram.set(i, i, gram.get(i, i) + value * value);
      previous.push([i, value]);
      postings.set(term, previous);
    }
  });
  const eig = new EigenvalueDecomposition(gram, { assumeSymmetric: true });
  const axes = eig.realEigenvalues.map((v,i) => ({ i, scale: Math.sqrt(v) }))
    .filter(a => a.scale > 1e-6).reverse().slice(0, Math.min(48, Math.floor(n / 2)));
  const basis = new Map();
  for (const [word, occurrences] of postings) {
    basis.set(word, axes.map(({i, scale}) =>
      occurrences.reduce((sum, [j, weight]) => sum + weight * eig.eigenvectorMatrix.get(j, i), 0) / scale));
  }
  return { idf, basis, dimensions: axes.length };
}

export function project(text, model) {
  const vector = new Float64Array(model.dimensions);
  for (const [term, weight] of weights(text, model.idf)) {
    model.basis.get(term).forEach((value, i) => { vector[i] += weight * value; });
  }
  const length = Math.hypot(...vector) || 1;
  return vector.map(x => x / length);
}
