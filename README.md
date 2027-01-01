# ThereGameroom

Game nights with a room code. A host sets up an event, shares a 4-letter
code, and friends join with just a name. The site seats everyone into
tables, runs the rounds and keeps score.

## What works now

- **Host setup:** game, format (Points or Elimination), rounds, table size,
  matchups (shuffle each round, host builds the tables, or same table all
  night), lock room, late joiners, spectators, host plays or just runs it,
  card back.
- **Joining:** name only. Each player gets a 4-digit rejoin PIN; the host
  gets a 6-digit host PIN to take back control on any device. PINs are
  stored hashed, and wrong guesses lock out for 10 minutes.
- **Waiting room:** people who arrive mid-round get a seat next round
  (Points) or can watch (Elimination).
- **Host dashboard:** every table at a glance, pause, lock, remove a
  player, end the event.
- **Go Fish:** fully playable, with card animations and a How to play card.
  Cards are kept on the server so nobody can peek.
- **Turn timers:** if someone's phone locks or they leave, their turn is
  played for them after a short wait so the table keeps going.

Coming next: Crazy Eights, Hidden Imposter, Doodle Guess, Connect Four,
Quick Trivia, Retro Bowling, open events list, scheduled events, and the
Housekeeping admin page (Discord sign-in).

## How it's built

- `src/worker.js`: Cloudflare Worker. Handles `/api` routes and serves the
  website from `public/`.
- `src/room-do.js`: one Durable Object per room code. Holds the room's
  data and everyone's live connection (WebSocket).
- `src/core/`: all the rules as plain JavaScript (rooms, seating, Go Fish).
  No Cloudflare code, so it is easy to test.
- `public/`: the website. Plain HTML, CSS and JavaScript, no build step.
- `test/`: automated tests (`npm test`).

## Deploying

Cloudflare builds and deploys automatically from the `main` branch.
In the dashboard: Workers & Pages → Create → Import a repository → pick this
repo. Settings come from `wrangler.jsonc`.

## Trying it locally

Without installing anything (Node 20+):

```sh
node test/support/local-server.js
# open http://localhost:8787
```

With Cloudflare's tools: `npm install`, then `npm run dev`.

## Adding a card back

1. Add an 84×120 SVG to `public/cardbacks/` (see `classic.svg`).
2. Add its name and main colour to `BACK_COLORS` in `public/ui-parts.js`.
3. Add its name to `CARD_BACKS` in `src/core/room.js`.
