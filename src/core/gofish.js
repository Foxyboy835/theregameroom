// Go Fish rules. Plain data in, plain data out, so the same code can be
// tested in Node and run inside the room's Durable Object.
//
// Rules used:
// - 2–3 players get 7 cards each, 4 or more get 5.
// - On your turn, ask one player (who has cards) for a rank you already hold.
//   If they have any, they hand them all over and you go again.
//   If not, "Go fish!": you draw one card. If it is the rank you asked for,
//   you show it and go again; otherwise the turn passes.
// - Four of a rank is a book and is laid down right away.
// - If your hand is empty on your turn you draw one card; if the pond is
//   empty too, you are out of cards and your turn is skipped.
// - The game ends when all 13 books are made. Most books wins; ties share.

import { randomInt, shuffle } from './util.js';

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['h', 'd', 'c', 's'];
const rankOf = (card) => card.slice(0, -1);
const NAMES = { A: 'Aces', J: 'Jacks', Q: 'Queens', K: 'Kings' };
export const plural = (rank) => NAMES[rank] || rank + 's';
const single = (rank) => ({ A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }[rank] || rank);

export function newDeck(rand = randomInt) {
  const deck = [];
  for (const r of RANKS) for (const s of SUITS) deck.push(r + s);
  return shuffle(deck, rand);
}

function sortHand(hand) {
  hand.sort((a, b) => RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b)) || SUITS.indexOf(a.slice(-1)) - SUITS.indexOf(b.slice(-1)));
}

export function createGoFish(playerIds, rand = randomInt) {
  if (playerIds.length < 2) throw new Error('Go Fish needs at least 2 players');
  const deck = newDeck(rand);
  const perHand = playerIds.length <= 3 ? 7 : 5;
  const hands = {};
  const books = {};
  for (const id of playerIds) {
    hands[id] = deck.splice(0, perHand);
    sortHand(hands[id]);
    books[id] = [];
  }
  const g = {
    kind: 'gofish',
    players: playerIds.slice(),
    hands, books, deck,
    turn: 0,
    over: false,
    log: [],
    seq: 0,
    events: [],
  };
  // Rare, but a dealt hand can already hold four of a kind.
  for (const id of playerIds) collectBooks(g, id);
  prepareTurn(g);
  return g;
}

function push(g, ev) {
  g.seq += 1;
  ev.seq = g.seq;
  g.events.push(ev);
  if (g.events.length > 30) g.events.shift();
  if (ev.text) {
    g.log.push({ seq: g.seq, text: ev.text });
    if (g.log.length > 12) g.log.shift();
  }
}

function collectBooks(g, id) {
  const hand = g.hands[id];
  const counts = {};
  for (const c of hand) counts[rankOf(c)] = (counts[rankOf(c)] || 0) + 1;
  for (const [r, n] of Object.entries(counts)) {
    if (n === 4) {
      g.hands[id] = hand.filter((c) => rankOf(c) !== r);
      g.books[id].push(r);
      push(g, { kind: 'book', player: id, rank: r, text: `{${id}} made a book of ${plural(r)}` });
      return collectBooks(g, id);
    }
  }
}

function totalBooks(g) {
  return Object.values(g.books).reduce((n, b) => n + b.length, 0);
}

function checkOver(g) {
  if (totalBooks(g) === 13) {
    g.over = true;
    push(g, { kind: 'over', text: 'Game over!' });
    return true;
  }
  return false;
}

export function currentPlayer(g) {
  return g.players[g.turn];
}

// Gets the game ready for whoever's turn it is: draws a card for an empty
// hand, or skips players who are completely out of cards.
function prepareTurn(g) {
  if (g.over || checkOver(g)) return;
  for (let tries = 0; tries < g.players.length; tries++) {
    const id = currentPlayer(g);
    if (g.hands[id].length === 0 && g.deck.length > 0) {
      const card = g.deck.shift();
      g.hands[id].push(card);
      sortHand(g.hands[id]);
      push(g, { kind: 'refill', player: id, text: `{${id}} was out of cards and drew one` });
      return;
    }
    if (g.hands[id].length > 0) return;
    g.turn = (g.turn + 1) % g.players.length;
  }
  // Nobody can move: every hand and the pond are empty.
  g.over = true;
  push(g, { kind: 'over', text: 'Game over!' });
}

function nextTurn(g) {
  g.turn = (g.turn + 1) % g.players.length;
  prepareTurn(g);
}

export function validTargets(g, id) {
  return g.players.filter((p) => p !== id && g.hands[p].length > 0);
}

export function askableRanks(g, id) {
  return [...new Set(g.hands[id].map(rankOf))];
}

// The player whose turn it is asks `target` for `rank`.
// Returns { ok: true } or { ok: false, error }.
export function ask(g, from, target, rank) {
  if (g.over) return { ok: false, error: 'The game is over.' };
  if (currentPlayer(g) !== from) return { ok: false, error: "It isn't your turn." };
  if (!RANKS.includes(rank)) return { ok: false, error: 'That is not a card rank.' };
  if (!g.hands[from].some((c) => rankOf(c) === rank)) return { ok: false, error: 'You can only ask for a rank you already have.' };
  if (target === from || !g.players.includes(target)) return { ok: false, error: 'Pick another player at your table.' };
  if (g.hands[target].length === 0) return { ok: false, error: 'That player has no cards.' };

  const given = g.hands[target].filter((c) => rankOf(c) === rank);
  if (given.length > 0) {
    g.hands[target] = g.hands[target].filter((c) => rankOf(c) !== rank);
    g.hands[from].push(...given);
    sortHand(g.hands[from]);
    push(g, { kind: 'gave', from: target, to: from, rank, count: given.length, text: `{${from}} asked {${target}} for ${plural(rank)} and got ${given.length}` });
    collectBooks(g, from);
    if (checkOver(g)) return { ok: true };
    // Same player goes again (drawing first if they emptied their hand).
    prepareTurn(g);
    return { ok: true };
  }

  push(g, { kind: 'fish', from, target, rank, text: `{${from}} asked {${target}} for ${plural(rank)}. Go fish!` });
  return fish(g, from, rank);
}

// Draw from the pond. Used after a failed ask, or when nobody can be asked.
function fish(g, id, askedRank) {
  if (g.deck.length === 0) {
    nextTurn(g);
    return { ok: true };
  }
  const card = g.deck.shift();
  g.hands[id].push(card);
  sortHand(g.hands[id]);
  const lucky = askedRank && rankOf(card) === askedRank;
  push(g, { kind: 'draw', player: id, lucky, text: lucky ? `{${id}} fished the ${single(askedRank)} they wanted and goes again` : null });
  collectBooks(g, id);
  if (checkOver(g)) return { ok: true };
  if (lucky) prepareTurn(g);
  else nextTurn(g);
  return { ok: true };
}

// When every other player is out of cards but the pond isn't empty,
// the only move is to draw.
export function drawWhenStuck(g, id) {
  if (g.over) return { ok: false, error: 'The game is over.' };
  if (currentPlayer(g) !== id) return { ok: false, error: "It isn't your turn." };
  if (validTargets(g, id).length > 0) return { ok: false, error: 'Ask someone for a card instead.' };
  push(g, { kind: 'stuck', player: id, text: `Nobody else has cards, so {${id}} draws` });
  return fish(g, id, null);
}

// Plays a random legal move: used when a turn timer runs out.
export function autoMove(g, id, rand = randomInt) {
  const targets = validTargets(g, id);
  if (targets.length === 0) return drawWhenStuck(g, id);
  const ranks = askableRanks(g, id);
  return ask(g, id, targets[rand(targets.length)], ranks[rand(ranks.length)]);
}

// Final standings: most books first. Tied players share a place.
export function placements(g) {
  const rows = g.players.map((id) => ({ id, books: g.books[id].length }));
  rows.sort((a, b) => b.books - a.books);
  let place = 0;
  let prev = null;
  rows.forEach((r, i) => {
    if (r.books !== prev) { place = i + 1; prev = r.books; }
    r.place = place;
  });
  return rows;
}

// What one player is allowed to see. Other players' cards stay secret;
// only their card counts are shared. `viewer` may be null for spectators.
export function viewFor(g, viewer) {
  return {
    kind: 'gofish',
    players: g.players.map((id) => ({ id, cards: g.hands[id].length, books: g.books[id].slice() })),
    hand: viewer && g.hands[viewer] ? g.hands[viewer].slice() : null,
    deck: g.deck.length,
    turn: currentPlayer(g),
    over: g.over,
    log: g.log.slice(-6),
    events: g.events.slice(-8).map((e) => {
      // A drawn card is only revealed to the player who drew it.
      const { text, ...rest } = e;
      return rest;
    }),
    seq: g.seq,
    canAsk: viewer && !g.over && currentPlayer(g) === viewer ? {
      targets: validTargets(g, viewer),
      ranks: askableRanks(g, viewer),
    } : null,
    placements: g.over ? placements(g) : null,
  };
}

// Short summary for the host dashboard (no cards).
export function summary(g) {
  const total = totalBooks(g);
  return {
    progress: Math.round((total / 13) * 100),
    turn: currentPlayer(g),
    over: g.over,
    players: g.players.map((id) => ({ id, cards: g.hands[id].length, books: g.books[id].length })),
  };
}
