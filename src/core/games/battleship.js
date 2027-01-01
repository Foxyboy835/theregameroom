// Battleship for two players.
// Setup: each player places five ships (or shuffles), then taps Ready.
// When both are ready, a coin flip picks who fires first; players take turns
// firing one shot. Sink the whole enemy fleet to win. Ship positions never
// leave the server except for ships that have been sunk.
import { randomInt } from '../util.js';

export const meta = { id: 'battleship', name: 'Battleship', min: 2, max: 2, strictPairs: true, turnMs: 30_000 };
export const SIZE = 10;
export const SHIPS = [
  { name: 'Carrier', size: 5 },
  { name: 'Battleship', size: 4 },
  { name: 'Cruiser', size: 3 },
  { name: 'Submarine', size: 3 },
  { name: 'Destroyer', size: 2 },
];
const SETUP_MS = 120_000;
const key = (x, y) => `${x},${y}`;

export function create(ids, rand = randomInt) {
  const g = { kind: 'battleship', players: ids.slice(), phase: 'setup', fleets: {}, ready: {}, shots: {}, turn: 0, over: false, winner: null, seq: 0, events: [], log: [], shotCount: 0 };
  for (const id of ids) {
    g.fleets[id] = randomFleet(rand);
    g.ready[id] = false;
    g.shots[id] = {};
  }
  return g;
}

function push(g, ev) {
  g.seq += 1;
  ev.seq = g.seq;
  g.events.push(ev);
  if (g.events.length > 20) g.events.shift();
  if (ev.text) { g.log.push({ seq: g.seq, text: ev.text }); if (g.log.length > 8) g.log.shift(); }
}

function shipCells(x, y, dir, size) {
  return Array.from({ length: size }, (_, i) => (dir === 'v' ? [x, y + i] : [x + i, y]));
}

export function validateFleet(list) {
  if (!Array.isArray(list) || list.length !== SHIPS.length) return null;
  const used = new Set();
  const fleet = [];
  for (const spec of SHIPS) {
    const s = list.find((p) => p && p.name === spec.name);
    if (!s) return null;
    const x = Number(s.x); const y = Number(s.y); const dir = s.dir === 'v' ? 'v' : 'h';
    if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
    const cells = shipCells(x, y, dir, spec.size);
    for (const [cx, cy] of cells) {
      if (cx < 0 || cy < 0 || cx >= SIZE || cy >= SIZE || used.has(key(cx, cy))) return null;
      used.add(key(cx, cy));
    }
    fleet.push({ name: spec.name, size: spec.size, x, y, dir, cells });
  }
  return fleet;
}

export function randomFleet(rand = randomInt) {
  for (;;) {
    const list = [];
    const used = new Set();
    let ok = true;
    for (const spec of SHIPS) {
      let placed = false;
      for (let tries = 0; tries < 200 && !placed; tries++) {
        const dir = rand(2) ? 'v' : 'h';
        const x = rand(dir === 'h' ? SIZE - spec.size + 1 : SIZE);
        const y = rand(dir === 'v' ? SIZE - spec.size + 1 : SIZE);
        const cells = shipCells(x, y, dir, spec.size);
        if (cells.some(([cx, cy]) => used.has(key(cx, cy)))) continue;
        cells.forEach(([cx, cy]) => used.add(key(cx, cy)));
        list.push({ name: spec.name, x, y, dir });
        placed = true;
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return validateFleet(list);
  }
}

const opponent = (g, pid) => g.players.find((p) => p !== pid);

export const current = (g) => {
  if (g.over) return [];
  if (g.phase === 'setup') return g.players.filter((p) => !g.ready[p]);
  return [g.players[g.turn]];
};

export const timeoutMs = (g) => (g.phase === 'setup' ? SETUP_MS : meta.turnMs);

function startBattle(g, rand) {
  g.phase = 'battle';
  g.turn = rand(2);
  push(g, { kind: 'start', text: `Both fleets are ready. {${g.players[g.turn]}} fires first!` });
}

export function act(g, pid, msg, rand = randomInt) {
  if (g.over) return { ok: false, error: 'This battle is over.' };
  if (!g.players.includes(pid)) return { ok: false, error: "You're not in this battle." };

  if (g.phase === 'setup') {
    if (msg.t === 'place' || msg.t === 'shuffle') {
      if (g.ready[pid]) return { ok: false, error: 'Tap Ready again to unlock your fleet first.' };
      const fleet = msg.t === 'shuffle' ? randomFleet(rand) : validateFleet(msg.ships);
      if (!fleet) return { ok: false, error: "Ships can't overlap or hang off the grid." };
      g.fleets[pid] = fleet;
      return { ok: true };
    }
    if (msg.t === 'ready') {
      g.ready[pid] = msg.on !== false;
      push(g, { kind: 'ready', player: pid, on: g.ready[pid] });
      if (g.players.every((p) => g.ready[p])) startBattle(g, rand);
      return { ok: true };
    }
    return { ok: false, error: 'Place your ships and tap Ready.' };
  }

  if (msg.t !== 'fire') return { ok: false, error: 'Unknown move.' };
  if (g.players[g.turn] !== pid) return { ok: false, error: "It isn't your turn." };
  const x = Number(msg.x); const y = Number(msg.y);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= SIZE || y >= SIZE) return { ok: false, error: 'Pick a square on their grid.' };
  const k = key(x, y);
  if (g.shots[pid][k]) return { ok: false, error: 'You already fired there.' };
  const enemy = opponent(g, pid);
  const ship = g.fleets[enemy].find((s) => s.cells.some(([cx, cy]) => cx === x && cy === y));
  g.shotCount += 1;
  if (!ship) {
    g.shots[pid][k] = 'miss';
    push(g, { kind: 'miss', player: pid, x, y });
  } else {
    g.shots[pid][k] = 'hit';
    const sunk = ship.cells.every(([cx, cy]) => g.shots[pid][key(cx, cy)]);
    push(g, { kind: sunk ? 'sunk' : 'hit', player: pid, x, y, ship: sunk ? ship.name : undefined, text: sunk ? `{${pid}} sunk {${enemy}}'s ${ship.name}!` : null });
    if (sunk && g.fleets[enemy].every((s) => s.cells.every(([cx, cy]) => g.shots[pid][key(cx, cy)]))) {
      g.over = true;
      g.winner = pid;
      push(g, { kind: 'win', player: pid, text: `{${pid}} sank the whole fleet!` });
      return { ok: true };
    }
  }
  g.turn = 1 - g.turn;
  return { ok: true };
}

// Timer ran out: shuffle and ready during setup; otherwise fire next to an
// earlier hit if there is one, or at a random square.
export function auto(g, pid, rand = randomInt) {
  if (g.phase === 'setup') {
    if (!g.ready[pid]) return act(g, pid, { t: 'ready', on: true }, rand);
    return { ok: false, error: 'Already ready.' };
  }
  const shots = g.shots[pid];
  const enemy = opponent(g, pid);
  const sunkCells = new Set(g.fleets[enemy].filter((s) => s.cells.every(([x, y]) => shots[key(x, y)])).flatMap((s) => s.cells.map(([x, y]) => key(x, y))));
  const targets = [];
  for (const k of Object.keys(shots)) {
    if (shots[k] !== 'hit' || sunkCells.has(k)) continue;
    const [x, y] = k.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx; const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < SIZE && ny < SIZE && !shots[key(nx, ny)]) targets.push([nx, ny]);
    }
  }
  if (!targets.length) for (let x = 0; x < SIZE; x++) for (let y = 0; y < SIZE; y++) if (!shots[key(x, y)]) targets.push([x, y]);
  const [x, y] = targets[rand(targets.length)];
  return act(g, pid, { t: 'fire', x, y }, rand);
}

function sunkShips(g, shooter) {
  const enemy = opponent(g, shooter);
  return g.fleets[enemy].filter((s) => s.cells.every(([x, y]) => g.shots[shooter][key(x, y)])).map((s) => ({ name: s.name, cells: s.cells }));
}

export function view(g, viewer) {
  const mine = g.players.includes(viewer) ? viewer : null;
  const enemy = mine ? opponent(g, mine) : null;
  const sides = g.players.map((id) => ({ id, ready: g.ready[id], shots: { ...g.shots[id] }, sunk: sunkShips(g, id), left: SHIPS.length - sunkShips(g, id).length }));
  return {
    kind: 'battleship',
    size: SIZE,
    ships: SHIPS,
    phase: g.phase,
    players: g.players,
    sides,
    fleet: mine ? g.fleets[mine].map((s) => ({ name: s.name, size: s.size, x: s.x, y: s.y, dir: s.dir })) : null,
    enemy,
    turn: g.over || g.phase === 'setup' ? null : g.players[g.turn],
    over: g.over,
    winner: g.winner,
    // When the game is over both fleets are shown.
    reveal: g.over ? Object.fromEntries(g.players.map((id) => [id, g.fleets[id].map((s) => ({ name: s.name, cells: s.cells }))])) : null,
    seq: g.seq,
    events: g.events.slice(-6),
    log: g.log.slice(-5),
  };
}

export function placements(g) {
  return g.players.map((id) => {
    const left = SHIPS.length - sunkShips(g, opponent(g, id)).length;
    return { id, place: id === g.winner ? 1 : 2, stat: id === g.winner ? `Won with ${left} ship${left === 1 ? '' : 's'} left` : 'Fleet sunk' };
  });
}

export function summary(g) {
  const totalCells = SHIPS.reduce((n, s) => n + s.size, 0);
  const bestHits = Math.max(...g.players.map((id) => Object.values(g.shots[id]).filter((v) => v === 'hit').length));
  return {
    progress: g.over ? 100 : g.phase === 'setup' ? 5 : Math.max(10, Math.round((bestHits / totalCells) * 100)),
    turn: g.over || g.phase === 'setup' ? null : g.players[g.turn],
    over: g.over,
    players: g.players.map((id) => ({ id, note: g.phase === 'setup' ? (g.ready[id] ? 'Ready' : 'Placing ships') : `${SHIPS.length - sunkShips(g, opponent(g, id)).length} ships left` })),
  };
}
