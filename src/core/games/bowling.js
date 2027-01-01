// Retro Bowling. Players take turns bowling full frames; ten frames,
// standard scoring (strikes, spares, bonus balls in the 10th).
//
// The player swipes the ball; the page sends the swipe as numbers:
//   aim   -1..1   where the ball is released across the lane
//   angle -1..1   which way it's heading
//   speed  0..1   how hard it was thrown
//   spin  -1..1   hook (curved swipe)
// The server rolls the ball with a little randomness and decides which
// pins fall, so results can't be faked. The page animates the path it
// gets back.
import { randomInt } from '../util.js';

export const meta = { id: 'bowling', name: 'Retro Bowling', min: 1, max: 6, turnMs: 30_000 };

// Pin positions on the deck, in lane half-widths (lane = -1..1) and rows.
export const PINS = [
  [0, 0],
  [-0.29, 0.5], [0.29, 0.5],
  [-0.58, 1], [0, 1], [0.58, 1],
  [-0.87, 1.5], [-0.29, 1.5], [0.29, 1.5], [0.87, 1.5],
];
const BALL_R = 0.207;
const PIN_R = 0.116;
const HIT = BALL_R + PIN_R;
const rnd = (rand) => rand(1_000_000) / 1_000_000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function create(ids) {
  const rolls = {};
  for (const id of ids) rolls[id] = [];
  return { kind: 'bowling', players: ids.slice(), rolls, turn: 0, standing: Array(10).fill(true), streak: {}, over: false, seq: 0, events: [], log: [] };
}

function push(g, ev) {
  g.seq += 1;
  ev.seq = g.seq;
  g.events.push(ev);
  if (g.events.length > 12) g.events.shift();
  if (ev.text) { g.log.push({ seq: g.seq, text: ev.text }); if (g.log.length > 8) g.log.shift(); }
}

// Splits a player's rolls into frames: [[10], [7, 3], ..., [10, 10, 10]].
export function framesOf(rolls) {
  const frames = [];
  let i = 0;
  while (i < rolls.length && frames.length < 10) {
    if (frames.length === 9) { frames.push(rolls.slice(i)); break; }
    if (rolls[i] === 10) { frames.push([10]); i += 1; }
    else { frames.push(rolls.slice(i, i + 2)); i += 2; }
  }
  return frames;
}

export function frameDone(frame, index) {
  if (index < 9) return frame[0] === 10 || frame.length === 2;
  if (frame.length < 2) return false;
  if (frame[0] === 10 || frame[0] + frame[1] === 10) return frame.length === 3;
  return true;
}

// Running scores per frame (null when a bonus is still to come).
export function scoreCard(rolls) {
  const out = [];
  let total = 0;
  let i = 0;
  for (let f = 0; f < 10; f++) {
    if (i >= rolls.length) { out.push(null); continue; }
    let score = null;
    if (f === 9) {
      const fr = rolls.slice(i);
      if (frameDone(fr, 9)) score = fr.reduce((a, b) => a + b, 0);
      i = rolls.length;
    } else if (rolls[i] === 10) {
      if (rolls.length > i + 2) score = 10 + rolls[i + 1] + rolls[i + 2];
      i += 1;
    } else if (rolls.length > i + 1) {
      if (rolls[i] + rolls[i + 1] === 10) { if (rolls.length > i + 2) score = 10 + rolls[i + 2]; }
      else score = rolls[i] + rolls[i + 1];
      i += 2;
    } else { i += 1; }
    if (score === null) { out.push(null); for (let k = f + 1; k < 10; k++) out.push(null); break; }
    total += score;
    out.push(total);
  }
  return out;
}

export const totalScore = (rolls) => scoreCard(rolls).filter((x) => x !== null).pop() ?? 0;

// Strike / spare marks for the score sheet, e.g. ['X'], ['7', '/'], ['-', '9'].
export function marks(frame, index) {
  const m = [];
  for (let b = 0; b < frame.length; b++) {
    const v = frame[b];
    const prev = frame[b - 1];
    const freshRack = b === 0 || (index === 9 && (prev === 10 || (b === 2 && frame[0] + frame[1] === 10)));
    if (v === 10 && freshRack) m.push('X');
    else if (!freshRack && prev + v === 10 && !(index === 9 && b === 2 && frame[0] !== 10 && frame[0] + frame[1] !== 10)) m.push('/');
    else m.push(v === 0 ? '-' : String(v));
  }
  return m;
}

export const current = (g) => (g.over ? [] : [g.players[g.turn]]);

// Rolls the ball. Returns { path, down } where path is 24 [x, y] points
// (x across the lane, y from foul line 0 to pins 1) and down lists the
// pin indexes knocked over.
export function roll(standing, input, rand = randomInt) {
  const aim = clamp(Number(input.aim) || 0, -1, 1) * 0.8 + (rnd(rand) - 0.5) * 0.06;
  const angle = clamp(Number(input.angle) || 0, -1, 1) * 0.5 + (rnd(rand) - 0.5) * 0.04;
  const speed = clamp(Number(input.speed) || 0.5, 0.05, 1);
  const spin = clamp(Number(input.spin) || 0, -1, 1);
  const hookScale = (1.25 - 0.55 * speed) * 0.55;

  const xAt = (y) => aim + angle * y + spin * hookScale * (Math.max(0, y - 0.45) / 0.55) ** 2;
  const path = [];
  let gutterAt = null;
  for (let k = 0; k <= 23; k++) {
    const y = k / 23;
    let x = xAt(y);
    if (gutterAt === null && Math.abs(x) > 0.98) gutterAt = y;
    if (gutterAt !== null) x = Math.sign(x) * 1.08; // rolls down the gutter
    path.push([+x.toFixed(3), +y.toFixed(3)]);
  }
  if (gutterAt !== null) return { path, down: [] };

  const entry = xAt(1);
  const slope = clamp((xAt(1) - xAt(0.9)) / 0.1 * 0.35, -0.35, 0.35);
  const ballX = (z) => entry + slope * z;
  // A ball hooking into the "pocket" (just beside the head pin) carries best.
  const pocket = (entry > 0.06 && entry < 0.34 && slope < -0.015) || (entry < -0.06 && entry > -0.34 && slope > 0.015);
  // Hitting the head pin dead-on tends to leave splits; the pocket carries.
  const headOn = Math.abs(entry) < 0.07;
  const carry = clamp(0.38 + speed * 0.32 + (pocket ? 0.24 : 0) - (headOn ? 0.18 : 0), 0, 0.97);

  const down = new Set();
  const queue = [];
  PINS.forEach(([px, pz], i) => {
    if (standing[i] && Math.abs(ballX(pz) - px) < HIT) { down.add(i); queue.push(i); }
  });
  // Falling pins knock over pins behind them.
  while (queue.length) {
    const i = queue.shift();
    const [px, pz] = PINS[i];
    const dir = Math.sign(px - ballX(pz)) || (rnd(rand) < 0.5 ? -1 : 1);
    PINS.forEach(([qx, qz], j) => {
      if (!standing[j] || down.has(j) || qz <= pz) return;
      const reach = Math.abs(qx - (px + dir * 0.29)) < 0.42 || Math.abs(qx - px) < 0.05;
      if (reach && qz - pz <= 1.01 && rnd(rand) < carry) { down.add(j); queue.push(j); }
    });
  }
  return { path, down: [...down].sort((a, b) => a - b) };
}

function isSplit(standing) {
  if (standing[0]) return false;
  const up = standing.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  if (up.length < 2) return false;
  // Two standing pins are "together" if they touch or one is right behind the other.
  const near = (a, b) => Math.hypot(PINS[a][0] - PINS[b][0], PINS[a][1] - PINS[b][1]) < 0.62;
  const seen = new Set([up[0]]);
  const stack = [up[0]];
  while (stack.length) { const a = stack.pop(); for (const b of up) if (!seen.has(b) && near(a, b)) { seen.add(b); stack.push(b); } }
  return seen.size < up.length;
}

export function act(g, pid, msg, rand = randomInt) {
  if (msg.t !== 'throw') return { ok: false, error: 'Unknown move.' };
  if (g.over) return { ok: false, error: 'The game is over.' };
  if (g.players[g.turn] !== pid) return { ok: false, error: "It isn't your turn." };

  const rolls = g.rolls[pid];
  const frames = framesOf(rolls);
  const fIndex = frames.length && !frameDone(frames[frames.length - 1], frames.length - 1) ? frames.length - 1 : frames.length;
  const frame = frames[fIndex] || [];
  const ball = frame.length + 1;
  const before = g.standing.filter(Boolean).length;

  const { path, down } = roll(g.standing, msg, rand);
  for (const i of down) g.standing[i] = false;
  const count = down.length;
  rolls.push(count);
  const nowFrame = framesOf(rolls)[fIndex];

  let call = null;
  const freshRack = before === 10;
  if (freshRack && count === 10) {
    g.streak[pid] = (g.streak[pid] || 0) + 1;
    call = g.streak[pid] >= 3 ? 'turkey' : g.streak[pid] === 2 ? 'double' : 'strike';
  } else {
    if (!freshRack && g.standing.every((s) => !s)) call = 'spare';
    else if (count === 0) call = 'gutter';
    else if (freshRack && isSplit(g.standing)) call = 'split';
    g.streak[pid] = 0;
  }
  const words = { strike: 'STRIKE!', double: 'DOUBLE!', turkey: 'TURKEY!', spare: 'SPARE!', gutter: 'Gutter ball', split: 'Split!' };
  push(g, {
    kind: 'throw', player: pid, frame: fIndex + 1, ball, path, down, count, call,
    text: call ? `{${pid}}: ${words[call]}` : `{${pid}} knocked down ${count}`,
  });

  // Reset the rack after a strike or spare in the 10th, or when the frame ends.
  const done = frameDone(nowFrame, fIndex);
  if (done || g.standing.every((s) => !s)) g.standing = Array(10).fill(true);
  if (done) {
    if (fIndex === 9 && g.turn === g.players.length - 1) {
      g.over = true;
      push(g, { kind: 'over', text: 'Final frame bowled!' });
    } else {
      g.turn = (g.turn + 1) % g.players.length;
      // Skip players who already finished (only matters if someone left).
      g.standing = Array(10).fill(true);
    }
  }
  return { ok: true };
}

// Timer ran out: a fairly gentle, mostly straight throw.
export function auto(g, pid, rand = randomInt) {
  return act(g, pid, { t: 'throw', aim: (rnd(rand) - 0.5) * 0.4, angle: (rnd(rand) - 0.5) * 0.2, speed: 0.5 + rnd(rand) * 0.3, spin: (rnd(rand) - 0.5) * 0.6 }, rand);
}

export function view(g) {
  return {
    kind: 'bowling',
    players: g.players.map((id) => {
      const fr = framesOf(g.rolls[id]);
      const card = scoreCard(g.rolls[id]);
      return { id, frames: fr.map((f, i) => marks(f, i)), totals: card, score: totalScore(g.rolls[id]), streak: g.streak[id] || 0 };
    }),
    standing: g.standing.slice(),
    pins: PINS,
    turn: g.over ? null : g.players[g.turn],
    over: g.over,
    seq: g.seq,
    events: g.events.slice(-4),
    log: g.log.slice(-6),
  };
}

export function placements(g) {
  const rows = g.players.map((id) => ({ id, score: totalScore(g.rolls[id]) })).sort((a, b) => b.score - a.score);
  let place = 0; let prev = null;
  return rows.map((r, i) => {
    if (r.score !== prev) { place = i + 1; prev = r.score; }
    return { id: r.id, place, stat: `${r.score} pins` };
  });
}

export function summary(g) {
  const done = g.players.reduce((n, id) => n + framesOf(g.rolls[id]).filter((f, i) => frameDone(f, i)).length, 0);
  return {
    progress: g.over ? 100 : Math.round((done / (10 * g.players.length)) * 100),
    turn: g.over ? null : g.players[g.turn],
    over: g.over,
    players: g.players.map((id) => ({ id, note: `${totalScore(g.rolls[id])} pins` })),
  };
}
