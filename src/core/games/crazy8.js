// Crazy Eights.
// - 2 players get 7 cards, 3 or more get 5.
// - Play a card matching the top card's suit (or the suit called on an 8)
//   or its rank. Eights are wild: play one anytime and call the next suit.
// - You may draw one card per turn. After drawing you can play any card
//   that fits, or pass.
// - First to empty their hand wins; everyone else is ranked by cards left.
import { randomInt, shuffle } from '../util.js';
import { newDeck } from '../gofish.js';

export const meta = { id: 'crazy8', name: 'Crazy Eights', min: 2, max: 6, turnMs: 40_000 };
const SUITS = ['h', 'd', 'c', 's'];
const SUIT_NAMES = { h: 'hearts', d: 'diamonds', c: 'clubs', s: 'spades' };
const rankOf = (c) => c.slice(0, -1);
const suitOf = (c) => c.slice(-1);
const cardWord = (c) => `${{ A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }[rankOf(c)] || rankOf(c)} of ${SUIT_NAMES[suitOf(c)]}`;

export function create(ids, rand = randomInt) {
  const deck = newDeck(rand);
  const per = ids.length === 2 ? 7 : 5;
  const hands = {};
  for (const id of ids) hands[id] = deck.splice(0, per);
  const top = deck.shift();
  return {
    kind: 'crazy8', players: ids.slice(), hands, deck, discard: [top], suit: suitOf(top),
    turn: 0, drew: false, over: false, winner: null, seq: 0, events: [], log: [],
  };
}

function push(g, ev) {
  g.seq += 1;
  ev.seq = g.seq;
  g.events.push(ev);
  if (g.events.length > 20) g.events.shift();
  if (ev.text) { g.log.push({ seq: g.seq, text: ev.text }); if (g.log.length > 8) g.log.shift(); }
}

const top = (g) => g.discard[g.discard.length - 1];
export const current = (g) => (g.over ? [] : [g.players[g.turn]]);
export const canPlay = (g, card) => rankOf(card) === '8' || suitOf(card) === g.suit || rankOf(card) === rankOf(top(g));

function refill(g, rand) {
  if (g.deck.length || g.discard.length <= 1) return;
  const keep = g.discard.pop();
  g.deck = shuffle(g.discard, rand);
  g.discard = [keep];
  push(g, { kind: 'reshuffle', text: 'The pile was shuffled back into the deck' });
}

function nextTurn(g) {
  g.turn = (g.turn + 1) % g.players.length;
  g.drew = false;
}

export function act(g, pid, msg, rand = randomInt) {
  if (g.over) return { ok: false, error: 'This table is finished.' };
  if (g.players[g.turn] !== pid) return { ok: false, error: "It isn't your turn." };
  const hand = g.hands[pid];

  if (msg.t === 'play') {
    const card = String(msg.card);
    if (!hand.includes(card)) return { ok: false, error: "You don't have that card." };
    if (!canPlay(g, card)) return { ok: false, error: `Play a ${SUIT_NAMES[g.suit].slice(0, -1)}, a ${rankOf(top(g))}, or an 8.` };
    let suit = suitOf(card);
    if (rankOf(card) === '8') {
      if (!SUITS.includes(msg.suit)) return { ok: false, error: 'Pick a suit for your 8.' };
      suit = msg.suit;
    }
    hand.splice(hand.indexOf(card), 1);
    g.discard.push(card);
    g.suit = suit;
    push(g, { kind: 'play', player: pid, card, suit, text: rankOf(card) === '8' ? `{${pid}} played an 8 and picked ${SUIT_NAMES[suit]}` : `{${pid}} played the ${cardWord(card)}` });
    if (hand.length === 0) {
      g.over = true;
      g.winner = pid;
      push(g, { kind: 'win', player: pid, text: `{${pid}} played their last card and wins!` });
      return { ok: true };
    }
    if (hand.length === 1) push(g, { kind: 'last', player: pid, text: `{${pid}} has one card left!` });
    nextTurn(g);
    return { ok: true };
  }

  if (msg.t === 'draw') {
    if (g.drew) return { ok: false, error: 'You already drew this turn. Play a card or pass.' };
    refill(g, rand);
    if (!g.deck.length) {
      push(g, { kind: 'pass', player: pid, text: `No cards left to draw, so {${pid}} passes` });
      nextTurn(g);
      return { ok: true };
    }
    const card = g.deck.shift();
    hand.push(card);
    g.drew = true;
    push(g, { kind: 'draw', player: pid });
    if (!hand.some((c) => canPlay(g, c))) {
      push(g, { kind: 'pass', player: pid, text: `{${pid}} drew and passed` });
      nextTurn(g);
    }
    return { ok: true };
  }

  if (msg.t === 'pass') {
    if (!g.drew) return { ok: false, error: 'Draw a card before passing.' };
    push(g, { kind: 'pass', player: pid, text: `{${pid}} passed` });
    nextTurn(g);
    return { ok: true };
  }
  return { ok: false, error: 'Unknown move.' };
}

export function auto(g, pid, rand = randomInt) {
  const hand = g.hands[pid];
  const playable = hand.filter((c) => canPlay(g, c)).sort((a, b) => (rankOf(a) === '8') - (rankOf(b) === '8'));
  if (playable.length) {
    const card = playable[0];
    const counts = {};
    for (const c of hand) if (c !== card) counts[suitOf(c)] = (counts[suitOf(c)] || 0) + 1;
    const suit = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'h';
    return act(g, pid, { t: 'play', card, suit }, rand);
  }
  if (!g.drew) return act(g, pid, { t: 'draw' }, rand);
  return act(g, pid, { t: 'pass' }, rand);
}

export function view(g, viewer) {
  const mine = viewer && g.hands[viewer] ? g.hands[viewer] : null;
  const myTurn = viewer && !g.over && g.players[g.turn] === viewer;
  return {
    kind: 'crazy8',
    players: g.players.map((id) => ({ id, cards: g.hands[id].length })),
    hand: mine ? mine.slice() : null,
    playable: myTurn ? mine.filter((c) => canPlay(g, c)) : [],
    top: top(g),
    suit: g.suit,
    deck: g.deck.length,
    turn: g.over ? null : g.players[g.turn],
    drew: g.drew,
    over: g.over,
    winner: g.winner,
    seq: g.seq,
    events: g.events.slice(-8),
    log: g.log.slice(-6),
  };
}

export function placements(g) {
  const rows = g.players.map((id) => ({ id, left: g.hands[id].length }));
  rows.sort((a, b) => a.left - b.left);
  let place = 0; let prev = null;
  return rows.map((r, i) => {
    if (r.left !== prev) { place = i + 1; prev = r.left; }
    return { id: r.id, place, stat: r.left === 0 ? 'Went out' : `${r.left} card${r.left === 1 ? '' : 's'} left` };
  });
}

export function summary(g) {
  const start = g.players.length === 2 ? 7 : 5;
  const least = Math.min(...g.players.map((id) => g.hands[id].length));
  return {
    progress: g.over ? 100 : Math.max(5, Math.round(((start - least) / start) * 100)),
    turn: g.over ? null : g.players[g.turn],
    over: g.over,
    players: g.players.map((id) => ({ id, note: `${g.hands[id].length} card${g.hands[id].length === 1 ? '' : 's'}` })),
  };
}
