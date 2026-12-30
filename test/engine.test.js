// Run with: node test/engine.test.js [games per pairing]
const assert = require('assert');
const { Position, LINES, chooseMove, result, hard } = require('../engine.js');

assert.equal(LINES.length, 69);
assert.equal(result([0, 1, 0, 1, 0, 1, 0]).winner, 0);
assert.equal(result([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]).winner, 0);   // diagonal
assert.equal(result([0, 0, 1, 1, 2, 2]).over, false);
for (const level of ['easy', 'medium', 'hard'])
  assert.equal(chooseMove([0, 6, 0, 6, 0, 5], level), 0, level + ' takes a win');
for (const level of ['medium', 'hard'])
  assert.equal(chooseMove([0, 6, 0, 6, 0], level), 0, level + ' blocks');

// Undo restores everything, and the running score matches one computed from scratch.
const W = [0, 1, 5, 22, 0];
for (let g = 0; g < 300; g++) {
  const p = new Position(), played = [];
  while (p.n < 42) {
    const l = p.legal(), c = l[Math.floor(Math.random() * l.length)];
    p.play(c); played.push(c);
    let s = 0;
    LINES.forEach((_, i) => { const a = p.count[0][i], b = p.count[1][i]; if (!b) s += W[a]; else if (!a) s -= W[b]; });
    assert.equal(p.score, s);
  }
  while (played.length) p.undo(played.pop());
  assert.ok(p.score === 0 && p.k1 === 0 && p.k2 === 0 && p.turn === 0);
}
console.log('rules ok');

const games = +process.argv[2] || 20, depths = [];
const bot = level => m => {
  if (level !== 'hard') return chooseMove(m, level);
  const c = hard(new Position(m), 150);
  if (m.length < 12) depths.push(hard.depth);
  return c;
};
for (const [a, b] of [['medium', 'easy'], ['hard', 'easy'], ['hard', 'medium']]) {
  const score = { [a]: 0, [b]: 0, draw: 0 };
  for (let g = 0; g < games; g++) {
    const order = g % 2 ? [a, b] : [b, a], m = [];
    let r;
    do { m.push(bot(order[m.length % 2])(m)); r = result(m); } while (!r.over);
    score[r.winner === null ? 'draw' : order[r.winner]]++;
  }
  console.log(`${a} v ${b}`, JSON.stringify(score));
  assert.ok(score[a] > score[b]);
}
