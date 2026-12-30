// Connect 4 rules and bots. Runs in the page, in a Web Worker, and in Node (tests).
(function (root) {
  'use strict';
  const COLS = 7, ROWS = 6, CELLS = 42;
  const ORDER = [3, 2, 4, 1, 5, 0, 6];      // centre columns first: better pruning
  const WIN = 10000, PROVEN = 9000;
  const WEIGHT = [0, 1, 5, 22, 0];          // value of a line holding n discs of one colour

  // Cells are numbered col * 6 + row, with row 0 at the bottom.
  const LINES = [];
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++)
    for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const ec = c + 3 * dc, er = r + 3 * dr;
      if (ec < COLS && er >= 0 && er < ROWS)
        LINES.push([0, 1, 2, 3].map(i => (c + i * dc) * ROWS + r + i * dr));
    }
  const THROUGH = Array.from({ length: CELLS }, (_, cell) =>
    Int32Array.from(LINES.flatMap((l, i) => (l.includes(cell) ? [i] : []))));

  // Zobrist keys (fixed seed) for the transposition table.
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) | 0;
  };
  const Z1 = Int32Array.from({ length: CELLS * 2 }, rnd);
  const Z2 = Int32Array.from({ length: CELLS * 2 }, rnd);

  const TT_SIZE = 1 << 20, TT_MASK = TT_SIZE - 1;
  let tt = null;
  function table() {
    return tt || (tt = {
      key: new Int32Array(TT_SIZE), key1: new Int32Array(TT_SIZE), score: new Int16Array(TT_SIZE),
      depth: new Int8Array(TT_SIZE), flag: new Int8Array(TT_SIZE), move: new Int8Array(TT_SIZE)
    });
  }

  class Position {
    constructor(moves = []) {
      this.height = new Int8Array(COLS);
      this.count = [new Int8Array(LINES.length), new Int8Array(LINES.length)];
      this.score = 0;                       // positive favours player 0
      this.n = 0; this.turn = 0; this.k1 = 0; this.k2 = 0;
      for (const c of moves) this.play(c);
    }
    canPlay(c) { return this.height[c] < ROWS; }
    legal() { return ORDER.filter(c => this.canPlay(c)); }
    wins(player, c) {                       // would dropping in c complete four?
      if (this.height[c] >= ROWS) return false;
      const ls = THROUGH[c * ROWS + this.height[c]], mine = this.count[player];
      for (let i = 0; i < ls.length; i++) if (mine[ls[i]] === 3) return true;
      return false;
    }
    play(c) {
      const cell = c * ROWS + this.height[c]++;
      this.shift(cell, 1);
      this.turn ^= 1; this.n++;
    }
    undo(c) {
      this.turn ^= 1; this.n--;
      this.shift(c * ROWS + --this.height[c], -1);
    }
    shift(cell, d) {
      const p = this.turn, mine = this.count[p], theirs = this.count[p ^ 1], ls = THROUGH[cell];
      let gain = 0;
      for (let i = 0; i < ls.length; i++) {
        const l = ls[i], a = mine[l], b = theirs[l];
        // Change in value (mine minus theirs) as this line goes from a to a + d.
        if (b === 0) gain += WEIGHT[a + d] - WEIGHT[a];
        else if (a === 0) gain += WEIGHT[b];        // blocked their line
        else if (a + d === 0) gain -= WEIGHT[b];    // unblocked it again
        mine[l] = a + d;
      }
      this.score += p === 0 ? gain : -gain;
      const z = cell * 2 + p;
      this.k1 ^= Z1[z]; this.k2 ^= Z2[z];
    }
  }

  let deadline = Infinity, nodes = 0, stopped = false;

  // As columns fill up, the first player tends to get the 1st, 3rd and 5th rows and the second
  // player the 2nd, 4th and 6th. A line of three whose gap is on "your" row is worth much more,
  // and lower gaps come into play sooner.
  let zugzwang = false;
  function endgame(pos) {
    const a = pos.count[0], b = pos.count[1], h = pos.height;
    let v = 0;
    for (let i = 0; i < LINES.length; i++) {
      const p = a[i] === 3 && b[i] === 0 ? 0 : b[i] === 3 && a[i] === 0 ? 1 : -1;
      if (p < 0) continue;
      const l = LINES[i];
      for (let j = 0; j < 4; j++) {
        const row = l[j] % ROWS;
        if (row >= h[(l[j] - row) / ROWS]) {
          if ((row & 1) === p) v += (p === 0 ? 1 : -1) * (60 - 6 * row);
          break;
        }
      }
    }
    return v;
  }

  // Negamax with alpha-beta. The score is from the point of view of the side to move.
  // Wins are scored by total discs played, so faster wins and slower losses rank higher.
  function search(pos, depth, alpha, beta) {
    if ((++nodes & 2047) === 0 && Date.now() > deadline) stopped = true;
    if (stopped) return 0;
    if (pos.n === CELLS) return 0;

    const me = pos.turn;
    let forced = -1, threats = 0;
    for (let c = 0; c < COLS; c++) {
      if (pos.wins(me, c)) return WIN - pos.n - 1;
      if (pos.wins(me ^ 1, c)) { forced = c; threats++; }
    }
    if (threats > 1) return -(WIN - pos.n - 2);
    if (depth <= 0) { const v = pos.score + (zugzwang ? endgame(pos) : 0); return me === 0 ? v : -v; }

    const t = table(), slot = pos.k1 & TT_MASK, a0 = alpha;
    let first = -1;
    if (t.flag[slot] && t.key[slot] === pos.k2 && t.key1[slot] === pos.k1) {
      first = t.move[slot];
      if (t.depth[slot] >= depth) {
        const s = t.score[slot], f = t.flag[slot];
        if (f === 1 || (f === 2 && s >= beta) || (f === 3 && s <= alpha)) return s;
      }
    }

    let best = -Infinity, move = -1;
    for (let i = -1; i < COLS; i++) {
      const c = i < 0 ? first : ORDER[i];
      if (c < 0 || (i >= 0 && c === first) || pos.height[c] >= ROWS) continue;
      if (forced >= 0 && c !== forced) continue;
      pos.play(c);
      const s = -search(pos, depth - 1, -beta, -alpha);
      pos.undo(c);
      if (stopped) return 0;
      if (s > best) { best = s; move = c; }
      if (s > alpha) alpha = s;
      if (alpha >= beta) break;
    }
    t.key[slot] = pos.k2; t.key1[slot] = pos.k1; t.depth[slot] = depth; t.score[slot] = best;
    t.move[slot] = move; t.flag[slot] = best >= beta ? 2 : best <= a0 ? 3 : 1;
    return best;
  }

  function useEndgame(on) {
    if (on !== zugzwang && tt) tt.flag.fill(0);    // stored scores came from the other evaluation
    zugzwang = on;
  }

  const pick = list => list[Math.floor(Math.random() * list.length)];
  const winningMove = (pos, player) => pos.legal().find(c => pos.wins(player, c));

  // Easy: takes a win, notices a threat about half the time, otherwise plays loosely.
  function easy(pos) {
    const win = winningMove(pos, pos.turn);
    if (win !== undefined) return win;
    const block = winningMove(pos, pos.turn ^ 1);
    if (block !== undefined && Math.random() < 0.55) return block;
    return pick(pos.legal().flatMap(c => Array(4 - Math.abs(3 - c)).fill(c)));
  }

  // Medium: looks four moves ahead and varies between moves it rates about equal.
  function medium(pos) {
    const win = winningMove(pos, pos.turn);
    if (win !== undefined) return win;
    deadline = Infinity; stopped = false; useEndgame(false);
    const rated = pos.legal().map(c => {
      pos.play(c);
      const s = -search(pos, 3, -Infinity, Infinity);
      pos.undo(c);
      return { c, s };
    });
    const top = Math.max(...rated.map(m => m.s));
    return pick(rated.filter(m => m.s >= top - 4)).c;
  }

  // Hard: searches deeper and deeper until time runs out or the result is proven.
  function hard(pos, ms = 1500) {
    const win = winningMove(pos, pos.turn);
    if (win !== undefined) return win;
    const block = winningMove(pos, pos.turn ^ 1);
    if (block !== undefined) return block;
    if (pos.n === 0) return 3;
    let order = pos.legal(), choice = order[0];
    deadline = Date.now() + ms; stopped = false; nodes = 0; useEndgame(true);
    hard.depth = 0;
    for (let depth = 1; depth <= CELLS - pos.n; depth++) {
      let best = -Infinity, move = choice;
      for (const c of order) {
        pos.play(c);
        const s = -search(pos, depth - 1, -Infinity, -best);
        pos.undo(c);
        if (stopped) break;
        if (s > best) { best = s; move = c; }
      }
      if (stopped) break;
      choice = move; hard.depth = depth;
      order = [choice, ...order.filter(c => c !== choice)];
      if (Math.abs(best) > PROVEN) break;
    }
    return choice;
  }

  const BOTS = { easy, medium, hard };
  const chooseMove = (moves, level) => BOTS[level](new Position(moves));

  // { over, winner: 0 | 1 | null, cells: [the winning cells] }
  function result(moves) {
    const pos = new Position(moves), cells = new Set();
    let winner = null;
    LINES.forEach((l, i) => {
      for (const p of [0, 1]) if (pos.count[p][i] === 4) { winner = p; l.forEach(x => cells.add(x)); }
    });
    return { over: winner !== null || moves.length === CELLS, winner, cells: [...cells] };
  }

  const api = { COLS, ROWS, CELLS, LINES, Position, chooseMove, result, hard };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Connect4 = api;

  // When loaded as a worker, answer { id, moves, level } with { id, col }.
  if (typeof importScripts === 'function')
    root.onmessage = e => root.postMessage({ id: e.data.id, col: chooseMove(e.data.moves, e.data.level) });
})(typeof self !== 'undefined' ? self : globalThis);
