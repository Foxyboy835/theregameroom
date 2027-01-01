import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGoFish, ask, autoMove, drawWhenStuck, placements, viewFor, currentPlayer, RANKS } from '../src/core/gofish.js';

const allCards = (g) => [...g.deck, ...Object.values(g.hands).flat(), ...Object.values(g.books).flat().flatMap((r) => [r + 'h', r + 'd', r + 'c', r + 's'])];

function seeded(seed) {
  let s = seed >>> 0;
  return (max) => { s = (s * 1664525 + 1013904223) >>> 0; return (s >>> 8) % max; };
}

test('deals 7 cards to 2–3 players and 5 to 4 or more', () => {
  const g3 = createGoFish(['a', 'b', 'c'], seeded(1));
  const g4 = createGoFish(['a', 'b', 'c', 'd'], seeded(2));
  const inHands3 = Object.values(g3.hands).reduce((n, h) => n + h.length, 0) + Object.values(g3.books).flat().length * 4;
  assert.equal(inHands3, 21);
  assert.equal(g3.deck.length, 52 - 21);
  assert.equal(g4.deck.length, 52 - 20);
});

test('random games always finish with all 52 cards accounted for', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const n = 2 + (seed % 5);
    const ids = Array.from({ length: n }, (_, i) => 'p' + i);
    const rand = seeded(seed);
    const g = createGoFish(ids, rand);
    let moves = 0;
    while (!g.over) {
      const r = autoMove(g, currentPlayer(g), rand);
      assert.ok(r.ok, r.error);
      const cards = allCards(g);
      assert.equal(cards.length, 52);
      assert.equal(new Set(cards).size, 52);
      assert.ok(++moves < 5000, 'game should finish');
    }
    const books = Object.values(g.books).reduce((t, b) => t + b.length, 0);
    assert.equal(books, 13);
  }
});

function fixed() {
  // A hand-built position so the rules can be checked exactly.
  const g = createGoFish(['a', 'b', 'c'], seeded(5));
  g.hands = { a: ['7h', '9c'], b: ['7d', '7s', 'Kc'], c: ['2h'] };
  g.books = { a: [], b: [], c: [] };
  g.deck = ['3c', '9h', '5d'];
  g.turn = 0;
  g.over = false;
  return g;
}

test('a successful ask takes every matching card and keeps the turn', () => {
  const g = fixed();
  assert.deepEqual(ask(g, 'a', 'b', '7'), { ok: true });
  assert.deepEqual(g.hands.a.filter((c) => c.startsWith('7')).length, 3);
  assert.deepEqual(g.hands.b, ['Kc']);
  assert.equal(currentPlayer(g), 'a');
});

test('go fish draws one card and passes the turn', () => {
  const g = fixed();
  ask(g, 'a', 'c', '9');
  assert.ok(g.hands.a.includes('3c'));
  assert.equal(currentPlayer(g), 'b');
});

test('fishing the rank you asked for lets you go again', () => {
  const g = fixed();
  g.deck = ['9h', '3c'];
  ask(g, 'a', 'c', '9');
  assert.equal(currentPlayer(g), 'a');
});

test('four of a kind becomes a book', () => {
  const g = fixed();
  g.hands.a = ['7h', '7c'];
  ask(g, 'a', 'b', '7');
  assert.deepEqual(g.books.a, ['7']);
  assert.equal(g.hands.a.filter((c) => c.startsWith('7')).length, 0);
});

test('rejects moves that break the rules', () => {
  const g = fixed();
  assert.equal(ask(g, 'b', 'a', '7').ok, false); // not b's turn
  assert.equal(ask(g, 'a', 'b', 'K').ok, false); // a has no K
  assert.equal(ask(g, 'a', 'a', '7').ok, false); // can't ask yourself
  assert.equal(ask(g, 'a', 'b', 'Z').ok, false); // not a rank
  g.hands.c = [];
  assert.equal(ask(g, 'a', 'c', '7').ok, false); // c has no cards
});

test('a player who is stuck draws instead', () => {
  const g = fixed();
  g.hands.b = [];
  g.hands.c = [];
  assert.equal(drawWhenStuck(g, 'a').ok, true);
  assert.equal(g.hands.a.length, 3);
});

test('views never leak other hands', () => {
  const g = createGoFish(['a', 'b', 'c'], seeded(9));
  const v = viewFor(g, 'a');
  assert.deepEqual(v.hand, g.hands.a);
  const json = JSON.stringify(v);
  for (const card of g.hands.b) {
    if (!g.hands.a.includes(card)) assert.ok(!json.includes(`"${card}"`), 'b\'s card leaked: ' + card);
  }
  assert.equal(viewFor(g, null).hand, null);
});

test('ties share a place', () => {
  const g = fixed();
  g.books = { a: ['A', '2'], b: ['3', '4'], c: ['5'] };
  const p = placements(g);
  assert.deepEqual(p.map((r) => [r.id, r.place]), [['a', 1], ['b', 1], ['c', 3]]);
});

test('every rank is a valid ask target name', () => {
  assert.equal(RANKS.length, 13);
});
