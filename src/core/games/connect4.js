// Connect Four for two players. A full board with no winner is replayed,
// so every board ends with one winner.
import { randomInt, shuffle } from '../util.js';

export const meta = { id: 'connect4', name: 'Connect Four', min: 2, max: 2, strictPairs: true, turnMs: 30_000 };
const COLS = 7;
const ROWS = 6;

export function create(ids, rand = randomInt) {
  const players = shuffle(ids, rand);
  return { kind: 'connect4', players, grid: emptyGrid(), turn: 0, over: false, winner: null, line: null, moves: 0, replays: 0, seq: 0, events: [], log: [] };
}

function emptyGrid() {
  return Array.from({ length: COLS }, () => []); // grid[col] = stack of player indexes, bottom first
}

function push(g, ev) {
  g.seq += 1;
  ev.seq = g.seq;
  g.events.push(ev);
  if (g.events.length > 20) g.events.shift();
  if (ev.text) { g.log.push({ seq: g.seq, text: ev.text }); if (g.log.length > 8) g.log.shift(); }
}

const at = (grid, c, r) => (grid[c] && r < grid[c].length ? grid[c][r] : null);

function findLine(grid, c, r) {
  const who = at(grid, c, r);
  for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const line = [[c, r]];
    for (const dir of [1, -1]) {
      let x = c + dc * dir;
      let y = r + dr * dir;
      while (x >= 0 && x < COLS && y >= 0 && y < ROWS && at(grid, x, y) === who) { line.push([x, y]); x += dc * dir; y += dr * dir; }
    }
    if (line.length >= 4) return line;
  }
  return null;
}

export const current = (g) => (g.over ? [] : [g.players[g.turn]]);

export function act(g, pid, msg) {
  if (msg.t !== 'drop') return { ok: false, error: 'Unknown move.' };
  if (g.over) return { ok: false, error: 'This board is finished.' };
  if (g.players[g.turn] !== pid) return { ok: false, error: "It isn't your turn." };
  const c = Number(msg.col);
  if (!Number.isInteger(c) || c < 0 || c >= COLS) return { ok: false, error: 'Pick a column.' };
  if (g.grid[c].length >= ROWS) return { ok: false, error: 'That column is full.' };
  const r = g.grid[c].length;
  g.grid[c].push(g.turn);
  g.moves += 1;
  push(g, { kind: 'drop', player: pid, col: c, row: r });
  const line = findLine(g.grid, c, r);
  if (line) {
    g.over = true;
    g.winner = pid;
    g.line = line;
    push(g, { kind: 'win', player: pid, text: `{${pid}} connected four!` });
    return { ok: true };
  }
  if (g.grid.every((col) => col.length >= ROWS)) {
    g.grid = emptyGrid();
    g.replays += 1;
    push(g, { kind: 'replay', text: 'The board filled up with no winner. Rematch!' });
  }
  g.turn = 1 - g.turn;
  return { ok: true };
}

// Timer ran out: win if possible, block if needed, otherwise a random column.
export function auto(g, pid, rand = randomInt) {
  const open = [...Array(COLS).keys()].filter((c) => g.grid[c].length < ROWS);
  const me = g.turn;
  const tryCol = (who) => open.find((c) => {
    g.grid[c].push(who);
    const win = findLine(g.grid, c, g.grid[c].length - 1);
    g.grid[c].pop();
    return !!win;
  });
  const col = tryCol(me) ?? tryCol(1 - me) ?? open[rand(open.length)];
  return act(g, pid, { t: 'drop', col });
}

export function view(g, viewer) {
  return {
    kind: 'connect4',
    players: g.players,
    grid: g.grid.map((col) => col.slice()),
    turn: g.over ? null : g.players[g.turn],
    you: g.players.indexOf(viewer),
    over: g.over,
    winner: g.winner,
    line: g.line,
    replays: g.replays,
    seq: g.seq,
    events: g.events.slice(-6),
    log: g.log.slice(-4),
  };
}

export function placements(g) {
  return g.players.map((id) => ({ id, place: id === g.winner ? 1 : 2, stat: id === g.winner ? 'Won' : 'Lost' }));
}

export function summary(g) {
  return {
    progress: g.over ? 100 : Math.min(95, Math.round((g.moves / 30) * 100)),
    turn: g.over ? null : g.players[g.turn],
    over: g.over,
    players: g.players.map((id) => ({ id, note: g.over ? (id === g.winner ? 'Winner' : '') : '' })),
  };
}
