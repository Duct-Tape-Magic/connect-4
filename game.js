'use strict';
const { COLS, ROWS, Position, chooseMove, result } = Connect4;
const $ = id => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const cx = cell => Math.floor(cell / ROWS) * 100 + 50;
const cy = cell => 104 + (ROWS - 1 - cell % ROWS) * 100 + 50;

// ---------- saved settings and score ----------
const store = {
  read() { try { return JSON.parse(localStorage.getItem('connect4')) || {}; } catch { return {}; } },
  write(v) { try { localStorage.setItem('connect4', JSON.stringify(v)); } catch { /* private mode */ } }
};
const emptyTally = () => ({ won: 0, lost: 0, drawn: 0 });
const saved = Object.assign({ level: 'medium', first: 'you' }, store.read());
saved.tally = Object.assign({ easy: emptyTally(), medium: emptyTally(), hard: emptyTally() }, saved.tally);

// ---------- game state ----------
let moves = [];            // columns played, in order
let youAre = 0;            // 0 if you moved first, 1 if the bot did
let lastStarter = null;
let outcome = null;        // 'won' | 'lost' | 'drawn'
let request = 0;           // identifies the bot move we are waiting for
let hovered = null;
const yourTurn = () => !outcome && moves.length % 2 === youAre;

// ---------- bot, in a worker so the page stays smooth ----------
let worker = null;
try {
  worker = new Worker('engine.js');
  worker.onmessage = e => receive(e.data);
  worker.onerror = () => { worker = null; if (!outcome && !yourTurn()) askBot(); };
} catch { /* opened as a local file: think on the page instead */ }

let receive = () => {};
function askBot() {
  const id = ++request, started = performance.now();
  const job = { id, moves: moves.slice(), level: saved.level };
  receive = ({ id: got, col }) => {
    if (got !== request) return;
    setTimeout(() => { if (got === request) drop(col); }, Math.max(0, 650 - (performance.now() - started)));
  };
  if (worker) worker.postMessage(job);
  else setTimeout(() => receive({ id, col: chooseMove(job.moves, job.level) }), 400);
}

// ---------- drawing ----------
function el(name, attrs, parent) {
  const n = document.createElementNS(SVG, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  return parent.appendChild(n);
}
for (let cell = 0; cell < COLS * ROWS; cell++) {
  el('circle', { cx: cx(cell), cy: cy(cell), r: 40 }, $('hole-cuts'));
  el('circle', { cx: cx(cell), cy: cy(cell), r: 40, class: 'rim' }, $('rims'));
}
const columns = Array.from({ length: COLS }, (_, c) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.addEventListener('click', () => playYou(c));
  b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { hovered = c; preview(); } });
  b.addEventListener('pointerleave', () => { hovered = null; preview(); });
  b.addEventListener('focus', () => { if (b.matches(':focus-visible')) { hovered = c; preview(); } });
  b.addEventListener('blur', () => { hovered = null; preview(); });
  return $('columns').appendChild(b);
});

function addDisc(cell, owner, animate) {
  const g = el('g', { transform: `translate(${cx(cell)} ${cy(cell)})` }, $('discs'));
  const disc = el('use', { href: '#disc-' + owner }, g);
  if (!animate || calm.matches) return;
  const fall = cy(cell) - 50, at = y => `translateY(${-y}px)`;
  disc.animate([
    { transform: at(fall), easing: 'cubic-bezier(.5,0,.9,.6)' },
    { transform: at(0), offset: .68, easing: 'cubic-bezier(.2,.6,.5,1)' },
    { transform: at(fall * .07), offset: .84, easing: 'cubic-bezier(.5,0,.8,.5)' },
    { transform: at(0) }
  ], { duration: 260 + 15 * Math.sqrt(fall) });
}

function preview() {
  const on = hovered !== null && yourTurn() && new Position(moves).canPlay(hovered);
  if (on) $('preview').setAttribute('transform', `translate(${hovered * 100 + 50} 50)`);
  $('preview').classList.toggle('on', on);
}

function refresh() {
  const pos = new Position(moves);
  const bot = saved.level[0].toUpperCase() + saved.level.slice(1);
  $('status').textContent =
    outcome === 'won' ? `You beat the ${bot} bot!` :
    outcome === 'lost' ? `The ${bot} bot wins.` :
    outcome === 'drawn' ? 'Board full. It’s a draw.' :
    yourTurn() ? 'Your move' : 'Bot is thinking…';
  columns.forEach((b, c) => {
    const free = ROWS - pos.height[c];
    b.setAttribute('aria-label', `Column ${c + 1}, ${free ? free + ' free' : 'full'}`);
    b.setAttribute('aria-disabled', String(!yourTurn() || !free));
  });
  $('undo').disabled = !moves.some((_, i) => i % 2 === youAre);
  const t = saved.tally[saved.level];
  $('tally').textContent = `Against ${bot}: ${t.won} won, ${t.lost} lost, ${t.drawn} drawn`;
  document.querySelector(`[name=level][value=${saved.level}]`).checked = true;
  $('first').value = saved.first;
  preview();
}

// ---------- play ----------
function drop(col) {
  const pos = new Position(moves), cell = col * ROWS + pos.height[col];
  addDisc(cell, moves.length % 2 === youAre ? 0 : 1, true);
  moves.push(col);
  const r = result(moves);
  if (r.over) {
    outcome = r.winner === null ? 'drawn' : r.winner === youAre ? 'won' : 'lost';
    saved.tally[saved.level][outcome]++;
    store.write(saved);
    const n = moves.length;
    setTimeout(() => {
      if (!outcome || moves.length !== n) return;
      r.cells.forEach(c => el('circle', { cx: cx(c), cy: cy(c), r: 40, class: 'win' }, $('win')));
    }, calm.matches ? 0 : 520);
  } else if (!yourTurn()) askBot();
  refresh();
}

function playYou(col) {
  if (yourTurn() && new Position(moves).canPlay(col)) drop(col);
}

function newGame() {
  request++;                                  // ignore any move still being worked out
  const starter = saved.first === 'alternate' ? (lastStarter === 'you' ? 'bot' : 'you') : saved.first;
  lastStarter = starter;
  youAre = starter === 'you' ? 0 : 1;
  moves = []; outcome = null;
  $('discs').replaceChildren(); $('win').replaceChildren();
  if (!yourTurn()) askBot();
  refresh();
}

function undo() {                             // back to just before your last move
  if ($('undo').disabled) return;
  request++;
  if (outcome) { saved.tally[saved.level][outcome]--; store.write(saved); outcome = null; }
  do moves.pop(); while (moves.length % 2 !== youAre);
  $('discs').replaceChildren(); $('win').replaceChildren();
  const pos = new Position();
  moves.forEach((c, i) => { addDisc(c * ROWS + pos.height[c], i % 2 === youAre ? 0 : 1, false); pos.play(c); });
  refresh();
}

$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);
$('reset').addEventListener('click', () => { 
  saved.tally[saved.level] = emptyTally();
  if (outcome) newGame();                     // so Undo can't take the score below zero
  store.write(saved); refresh();
});
document.querySelectorAll('[name=level]').forEach(r => r.addEventListener('change', () => {
  saved.level = r.value; store.write(saved); newGame();
}));
$('first').addEventListener('change', e => { saved.first = e.target.value; lastStarter = null; store.write(saved); newGame(); });
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('select')) return;
  if (e.key >= '1' && e.key <= '7') playYou(+e.key - 1);
  else if (e.key === 'n') newGame();
  else if (e.key === 'u') undo();
});

newGame();
