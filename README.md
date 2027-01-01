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
- **Games:** Go Fish, Crazy Eights, Connect Four, Battleship and Retro
  Bowling, each with animations and a How to play card. Cards, fleets and
  bowling results are decided on the server so nobody can peek or cheat.
  Two-player games give an odd player a bye.
- **Host tools:** announcement bar on everyone's screen, and Wrap up
  (current games finish and count, no new rounds start).
- **No turn timers:** nobody gets rushed. If someone wanders off, the
  host marks them **AFK** from the dashboard and the bot takes their turns.
  When they return they press **I'm back** (or just make a move) and the
  host gets a pop-up. Players who leave the room are played by the bot.

Coming next: Hidden Imposter, Doodle Guess, Quick Trivia, open events
list, scheduled events, and the Housekeeping admin page (Discord sign-in).

## How it's built

- `src/worker.js`: Cloudflare Worker. Handles `/api` routes and serves the
  website from `public/`.
- `src/room-do.js`: one Durable Object per room code. Holds the room's
  data and everyone's live connection (WebSocket).
- `src/core/`: all the rules as plain JavaScript (rooms, seating, games).
  No Cloudflare code, so it is easy to test. Each game is a file in
  `src/core/games/` with the same small set of functions (see `index.js`).
- `public/`: the website. Plain HTML, CSS and JavaScript, no build step.
  Each game's screen is in `public/games/`.
- `test/`: automated tests (`npm test`).

## Housekeeping (admin page)

Go to **/#/housekeeping** on the site and sign in with Discord. You can see
every room, reset a host's PIN (the old one stops working and the new one is
shown once), lock or unlock a room, send an announcement into a room, remove
a player, end an event, and set a banner shown at the top of every page.

One-time setup:

1. **Discord:** go to https://discord.com/developers/applications and click
   **New Application** (any name, e.g. "ThereGameroom Admin").
   - Open **OAuth2**. Copy the **Client ID**, then click **Reset Secret** and
     copy the **Client Secret**.
   - Under **Redirects**, add `https://theregameroom.com/api/admin/callback`
     and save.
2. **Who can sign in:** the allowed Discord user IDs are in
   `wrangler.jsonc` under `ADMIN_DISCORD_IDS` (comma separated). To find an
   ID: Discord Settings → Advanced → **Developer Mode** on, then
   right-click the name → **Copy User ID**.
3. **Cloudflare:** Workers & Pages → theregameroom → Settings →
   **Variables and Secrets** → Add:
   - `DISCORD_CLIENT_ID`: the Client ID (Type: Text)
   - `DISCORD_CLIENT_SECRET`: the Client Secret (Type: **Secret**)
   - `SESSION_SECRET`: a long random password you make up (Type: **Secret**)

   Click **Deploy** after adding them.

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
