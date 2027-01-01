// Every playable game, behind one shape:
//   meta           { id, name, min, max, strictPairs?, turnMs }
//   create(ids, rand)              -> game state (plain data)
//   act(g, playerId, msg, rand)    -> { ok } or { ok: false, error }
//   auto(g, playerId, rand)        -> a move for someone whose timer ran out
//   current(g)                     -> ids whose move the table is waiting for
//   timeoutMs?(g)                  -> timer length if it isn't meta.turnMs
//   view(g, viewerId|null)         -> what that person may see
//   placements(g)                  -> [{ id, place, stat }]
//   summary(g)                     -> { progress, turn, over, players:[{id, note}] }
import * as gofishRules from '../gofish.js';
import * as connect4 from './connect4.js';
import * as crazy8 from './crazy8.js';
import * as battleship from './battleship.js';
import * as bowling from './bowling.js';

const gofish = {
  meta: { id: 'gofish', name: 'Go Fish', min: 2, max: 6, turnMs: 45_000 },
  create: (ids, rand) => gofishRules.createGoFish(ids, rand),
  act(g, pid, msg) {
    if (msg.t === 'ask') return gofishRules.ask(g, pid, String(msg.target), String(msg.rank));
    if (msg.t === 'draw') return gofishRules.drawWhenStuck(g, pid);
    return { ok: false, error: 'Unknown move.' };
  },
  auto: (g, pid, rand) => gofishRules.autoMove(g, pid, rand),
  current: (g) => (g.over ? [] : [gofishRules.currentPlayer(g)]),
  view: (g, viewer) => gofishRules.viewFor(g, viewer),
  placements: (g) => gofishRules.placements(g).map((r) => ({ id: r.id, place: r.place, stat: `${r.books} book${r.books === 1 ? '' : 's'}` })),
  summary(g) {
    const s = gofishRules.summary(g);
    return { ...s, players: s.players.map((p) => ({ id: p.id, note: `${p.books} book${p.books === 1 ? '' : 's'}` })) };
  },
};

export const MODULES = { gofish, crazy8, connect4, battleship, bowling };
