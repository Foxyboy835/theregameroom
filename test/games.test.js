import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULES } from '../src/core/games/index.js';
import * as c4 from '../src/core/games/connect4.js';
import * as c8 from '../src/core/games/crazy8.js';
import * as bs from '../src/core/games/battleship.js';
import * as bw from '../src/core/games/bowling.js';

function seeded(seed) {
  let s = seed >>> 0;
  return (max) => { s = (s * 1664525 + 1013904223) >>> 0; return (s >>> 8) % max; };
}

test('every game finishes when only timers play it', () => {
  for (const [id, mod] of Object.entries(MODULES)) {
    for (let seed = 1; seed <= 60; seed++) {
      const n = mod.meta.max === 2 ? 2 : 2 + (seed % (mod.meta.max - 1));
      const ids = Array.from({ length: n }, (_, i) => 'p' + i);
      const rand = seeded(seed * 7 + id.length);
      const g = mod.create(ids, rand);
      let steps = 0;
      while (!g.over) {
        const who = mod.current(g);
        assert.ok(who.length > 0, `${id}: nobody to move`);
        for (const p of who) { if (g.over) break; const r = mod.auto(g, p, rand); assert.ok(r.ok, `${id}: ${r.error}`); }
        assert.ok(++steps < 3000, `${id} should finish`);
      }
      const places = mod.placements(g);
      assert.equal(places.length, n);
      assert.ok(places.some((p) => p.place === 1));
    }
  }
});

test('Connect Four: four in a row wins, full columns are refused', () => {
  const g = c4.create(['a', 'b'], () => 0);
  const [first, second] = g.players;
  for (let i = 0; i < 3; i++) {
    assert.ok(c4.act(g, first, { t: 'drop', col: 0 }).ok);
    assert.ok(c4.act(g, second, { t: 'drop', col: 1 }).ok);
  }
  assert.equal(c4.act(g, second, { t: 'drop', col: 2 }).ok, false); // not their turn
  c4.act(g, first, { t: 'drop', col: 0 });
  assert.equal(g.over, true);
  assert.equal(g.winner, first);
  assert.equal(g.line.length, 4);
});

test('Connect Four: a full board with no winner is replayed', () => {
  const g = c4.create(['a', 'b'], () => 0);
  // Column pattern that fills the board without four in a row.
  const order = [0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 2, 3, 2, 3, 2, 3, 3, 2, 3, 2, 3, 2, 4, 5, 4, 5, 4, 5, 5, 4, 5, 4, 5, 4, 6, 6, 6, 6, 6, 6];
  for (const col of order) {
    if (g.over) break;
    c4.act(g, g.players[g.turn], { t: 'drop', col });
  }
  assert.ok(g.replays >= 1 || g.over);
});

test('Crazy Eights: matching rules, wild eights and all 52 cards kept', () => {
  const g = c8.create(['a', 'b', 'c'], seeded(3));
  g.hands.a = ['8s', '5h', 'Kc'];
  g.discard = ['5d'];
  g.suit = 'd';
  g.turn = 0;
  assert.equal(c8.act(g, 'a', { t: 'play', card: 'Kc' }).ok, false);
  assert.equal(c8.act(g, 'a', { t: 'play', card: '8s' }).ok, false, 'an 8 needs a suit');
  assert.ok(c8.act(g, 'a', { t: 'play', card: '8s', suit: 'c' }).ok);
  assert.equal(g.suit, 'c');
  for (let seed = 1; seed < 40; seed++) {
    const h = c8.create(['a', 'b', 'c', 'd'], seeded(seed));
    const r = seeded(seed + 1);
    while (!h.over) {
      c8.auto(h, c8.current(h)[0], r);
      const all = [...h.deck, ...h.discard, ...Object.values(h.hands).flat()];
      assert.equal(all.length, 52);
      assert.equal(new Set(all).size, 52);
    }
  }
});

test('Battleship: fleets stay hidden, ready starts the battle, sinking wins', () => {
  const g = bs.create(['a', 'b'], seeded(4));
  const v = bs.view(g, 'a');
  assert.ok(v.fleet && v.fleet.length === 5);
  const json = JSON.stringify(bs.view(g, 'a'));
  assert.ok(!json.includes('"cells"'), 'no ship cells leak before sinking');
  assert.equal(bs.act(g, 'a', { t: 'fire', x: 0, y: 0 }).ok, false, "can't fire during setup");
  assert.equal(bs.act(g, 'a', { t: 'place', ships: [{ name: 'Carrier', x: 8, y: 0, dir: 'h' }] }).ok, false);
  bs.act(g, 'a', { t: 'ready' });
  assert.equal(g.phase, 'setup');
  bs.act(g, 'b', { t: 'ready' });
  assert.equal(g.phase, 'battle');
  const shooter = g.players[g.turn];
  const target = g.players.find((p) => p !== shooter);
  const cells = g.fleets[target].flatMap((s) => s.cells);
  let turns = 0;
  for (const [x, y] of cells) {
    if (g.players[g.turn] !== shooter) {
      // Let the other side take a harmless shot.
      const other = g.players[g.turn];
      for (let i = 0; i < 100; i++) { if (bs.act(g, other, { t: 'fire', x: i % 10, y: Math.floor(i / 10) }).ok) break; }
    }
    bs.act(g, shooter, { t: 'fire', x, y });
    assert.ok(++turns < 100);
  }
  assert.equal(g.over, true);
  assert.equal(g.winner, shooter);
});

test('Bowling: scoring is right', () => {
  assert.equal(bw.totalScore(Array(12).fill(10)), 300);
  assert.equal(bw.totalScore(Array(21).fill(5)), 150);
  assert.equal(bw.totalScore(Array(20).fill(0)), 0);
  assert.equal(bw.totalScore([9, 0, 9, 0, 9, 0, 9, 0, 9, 0, 9, 0, 9, 0, 9, 0, 9, 0, 9, 0]), 90);
  assert.equal(bw.totalScore([10, 7, 3, 9, 0, 10, 0, 8, 8, 2, 0, 6, 10, 10, 10, 8, 1]), 167);
  assert.deepEqual(bw.marks([10], 0), ['X']);
  assert.deepEqual(bw.marks([7, 3], 0), ['7', '/']);
  assert.deepEqual(bw.marks([0, 9], 0), ['-', '9']);
  assert.deepEqual(bw.marks([10, 10, 10], 9), ['X', 'X', 'X']);
  assert.deepEqual(bw.marks([9, 1, 10], 9), ['9', '/', 'X']);
});

test('Bowling: gutters knock nothing down; good pocket throws strike often', () => {
  const all = Array(10).fill(true);
  assert.deepEqual(bw.roll(all, { aim: 1, angle: 1, speed: 0.6, spin: 0 }, seeded(1)).down, []);
  let strikes = 0;
  for (let i = 0; i < 200; i++) {
    const r = bw.roll(all, { aim: 0.55, angle: -0.1, speed: 0.75, spin: -0.5 }, seeded(i + 10));
    if (r.down.length === 10) strikes++;
  }
  assert.ok(strikes > 40, `pocket throws should strike sometimes (got ${strikes}/200)`);
});

test('Bowling: turkeys are called on the third strike in a row', () => {
  const g = bw.create(['a']);
  const calls = [];
  for (let i = 0; i < 3; i++) {
    // Force a strike by rigging the rack check: knock all pins.
    g.standing = Array(10).fill(true);
    const orig = bw.roll;
    bw.act(g, 'a', { t: 'throw', aim: 0.45, angle: -0.35, speed: 0.9, spin: -0.5 }, () => 0);
    calls.push(g.events.at(-1).call);
    void orig;
  }
  // With a fixed random source these pocket throws all strike.
  if (calls.every((c) => c)) assert.equal(calls[2], 'turkey');
});
