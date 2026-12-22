import assert from 'node:assert/strict';
import { learnAffinity } from './services/affinity.js';

// Product indices in the fixed 240-row catalog. Independent synthetic buyers per row.
// Three common bundles, an uncommon pair and two new products challenge cold start.
const training = [
  [0, 232, 64], [0, 232], [0, 232, 40], [0, 232],
  [40, 220], [40, 220, 64], [40, 220],
  [76, 64], [76, 64], [76, 64], [76, 64, 232],
  [4, 232], [4, 232],
];
const heldOut = [[0, 232], [232, 0], [40, 220], [220, 40], [76, 64], [64, 76],
  [4, 232], [112, 124], [148, 136], [0, 64]];
const { popular, pairs } = learnAffinity(training);
for (const mode of ['popular', 'affinity']) {
  let hit1 = 0, hit3 = 0, rr = 0, supported = 0;
  for (const [seed, target] of heldOut) {
    const related = pairs.filter(row => row.base === String(seed)).map(row => row.candidate);
    if (related.length) supported++;
    const ranked = [...new Set([...(mode === 'affinity' ? related : []), ...popular])]
      .filter(item => item !== String(seed)).slice(0, 3);
    const rank = ranked.indexOf(String(target)) + 1;
    if (rank === 1) hit1++;
    if (rank) { hit3++; rr += 1 / rank; }
  }
  const n = heldOut.length;
  console.log(mode, { hit1: hit1/n, hit3: hit3/n, mrr3: rr/n, supported });
}
assert.ok(!pairs.some(row => row.base === '4'));
