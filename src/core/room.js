// Everything a room does, as plain logic with no Cloudflare parts:
// joining, PINs, the waiting room, seating, rounds, scoring and the
// per-player views. The Durable Object in src/room-do.js stores this data
// and passes messages in; tests drive it directly.

import { makeId, makePin, makeToken, hashSecret, hashToken, cleanName, sameName, randomInt } from './util.js';
import { shuffledTables, stayTables, manualTables } from './seating.js';
import { MODULES } from './games/index.js';

export const GAMES = {
  gofish: { name: 'Go Fish', min: 2, max: 6 },
  crazy8: { name: 'Crazy Eights', min: 2, max: 6 },
  connect4: { name: 'Connect Four', min: 2, max: 2 },
  battleship: { name: 'Battleship', min: 2, max: 2 },
  bowling: { name: 'Retro Bowling', min: 1, max: 6 },
  imposter: { name: 'Hidden Imposter', min: 4, max: 10 },
  doodle: { name: 'Doodle Guess', min: 3, max: 10 },
  trivia: { name: 'Quick Trivia', min: 2, max: 20 },
};
for (const [id, g] of Object.entries(GAMES)) g.ready = !!MODULES[id];

export const CARD_BACKS = ['classic', 'sunset', 'lime', 'midnight'];
const COLORS = ['#FF8A7A', '#8FE0B0', '#5FA8FF', '#B6A6F7', '#F7A6D8', '#C8E27A', '#FFB547', '#3FE0D0'];

// There are no turn timers. The bot only plays for players the host marked
// AFK, or who left the room, after a short pause so the move can be seen.
const BOT_MS = 1_800;
const BOT_MS_SLOW = 6_500; // games with long animations (bowling)
const LEFT_TURN_MS = 3_000;
// Message types that are moves in a game (everything else is a room action).
const GAME_MOVES = new Set(['ask', 'draw', 'drop', 'play', 'pass', 'place', 'shuffle', 'ready', 'fire', 'throw']); // players who left or were removed
const MAX_PIN_TRIES = 5;
const PIN_LOCKOUT_MS = 10 * 60_000;

// ---------- creating a room ----------

export const MAX_SCHEDULE_MS = 7 * 24 * 60 * 60_000;

export function cleanSettings(raw = {}, now = Date.now()) {
  const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  const game = pick(raw.game, Object.keys(GAMES).filter((k) => GAMES[k].ready), 'gofish');
  const g = GAMES[game];
  const points = Array.isArray(raw.points) && raw.points.length >= 1 && raw.points.length <= 6 && raw.points.every((p) => Number.isInteger(p) && p >= 0 && p <= 99)
    ? raw.points : [3, 2, 1];
  const eventName = typeof raw.eventName === 'string'
    ? raw.eventName.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40)
    : '';
  return {
    eventName: eventName || 'Game night',
    game,
    tableSize: g.max === 2 ? 2 : int(raw.tableSize, Math.max(2, g.min), g.max, Math.min(4, g.max)),
    format: pick(raw.format, ['points', 'elim'], 'points'),
    matchups: pick(raw.matchups, ['shuffle', 'manual', 'stay'], 'shuffle'),
    rounds: int(raw.rounds, 1, 20, 5),
    points,
    lateJoin: raw.lateJoin !== false,
    spectators: raw.spectators !== false,
    hostPlays: raw.hostPlays !== false,
    maxPlayers: int(raw.maxPlayers, 2, 100, 32),
    listed: raw.listed === true,
    // Scheduled events: a start time up to 7 days ahead (null = starts when the host is ready).
    startsAt: Number.isFinite(raw.startsAt) && raw.startsAt > now + 60_000 && raw.startsAt <= now + MAX_SCHEDULE_MS + 60_000 ? Math.round(raw.startsAt) : null,
    cardBack: pick(raw.cardBack, CARD_BACKS, 'classic'),
  };
}

// Returns { data, hostPin, hostToken }. The PIN and token are shown to the
// host once; only their hashes are kept.
export async function createRoom(code, rawSettings, hostNameRaw, now = Date.now()) {
  const settings = cleanSettings(rawSettings, now);
  const hostName = cleanName(hostNameRaw) || 'Host';
  const salt = makeId();
  const hostPin = makePin(6);
  const hostToken = makeToken();
  const hostId = makeId();
  const data = {
    v: 1,
    code,
    createdAt: now,
    settings,
    salt,
    hostId,
    hostPinHash: await hashSecret(hostPin, salt + ':host'),
    locked: !!rawSettings?.locked,
    paused: false,
    phase: 'lobby',
    round: 0,
    players: {},
    order: [],
    tables: [],
    hostTables: null,
    lastTables: [],
    lastResults: null,
    champion: null,
    wrapping: false,
    byes: [],
    fails: {},
    activity: [],
  };
  data.players[hostId] = newPlayer(data, hostId, hostName, now);
  data.players[hostId].role = settings.hostPlays ? 'player' : 'host';
  data.players[hostId].tokenHash = await hashToken(hostToken);
  // The host signs back in with their 6-digit PIN, not a 4-digit one.
  data.players[hostId].pinHash = null;
  data.order.push(hostId);
  note(data, now, `Room ${code} created by ${hostName}`);
  return { data, hostPin, hostToken, hostId };
}

function newPlayer(data, id, name, now) {
  return {
    id, name,
    color: COLORS[Object.keys(data.players).length % COLORS.length],
    role: 'player', // 'player' | 'spectator' | 'host' (host who doesn't play)
    status: 'active', // 'active' | 'waiting' | 'out' | 'left' | 'removed'
    score: 0,
    wins: 0,
    pinHash: null,
    tokenHash: null,
    joinedAt: now,
    connected: false,
    awaySince: null,
    afk: false, // marked AFK by the host: the bot plays their turns
    watching: null,
  };
}

function note(data, now, text) {
  data.activity.push({ at: now, text });
  if (data.activity.length > 40) data.activity.shift();
}

// ---------- the room itself ----------

export class RoomCore {
  constructor(data) {
    this.data = data;
  }

  get s() { return this.data.settings; }

  player(id) { return this.data.players[id]; }

  isHost(id) { return id === this.data.hostId; }

  // Called by the Durable Object when a socket opens or closes.
  setConnected(id, connected, now = Date.now()) {
    const p = this.player(id);
    if (!p) return;
    p.connected = connected;
    p.awaySince = connected ? null : now;
  }

  // ---------- messages from players ----------
  // `from` is the player id bound to the socket, or null before they join.
  // Returns { reply, bind, changed }.
  async handle(from, msg, now = Date.now()) {
    if (!msg || typeof msg.t !== 'string') return { reply: err('Bad message.') };
    const d = this.data;
    switch (msg.t) {
      case 'resume': return this.resume(msg.token);
      case 'join': return this.join(msg.name, msg.pin, now);
      case 'hostClaim': return this.hostClaim(msg.pin, now);
    }
    const me = from && this.player(from);
    if (!me || me.status === 'removed') return { reply: err('Please join the room first.') };

    switch (msg.t) {
      case 'watch': {
        const n = Number(msg.table);
        me.watching = d.tables.some((t) => t.n === n) ? n : null;
        return { changed: true };
      }
      case 'leave': {
        me.status = me.status === 'out' ? 'out' : 'left';
        note(d, now, `${me.name} left`);
        this.resetDeadlinesFor(me.id, now);
        return { changed: true, reply: { t: 'left' } };
      }
      case 'back': {
        // A player who left comes back (e.g. pressed "Rejoin").
        if (me.status === 'left') me.status = d.phase === 'lobby' ? 'active' : this.lateStatus();
        return { changed: true };
      }
      case 'imBack': {
        if (!me.afk) return { changed: false };
        this.setAfk(me, false, now, 'self');
        return { changed: true };
      }
    }

    if (GAME_MOVES.has(msg.t)) {
      // Making a move means you're back.
      if (me.afk) this.setAfk(me, false, now, 'self');
      return this.gameAction(me, msg, now);
    }
    if (!this.isHost(me.id)) return { reply: err('Only the host can do that.') };
    switch (msg.t) {
      case 'lock': d.locked = !!msg.on; note(d, now, d.locked ? 'Room locked' : 'Room unlocked'); return { changed: true };
      case 'pause': {
        d.paused = !!msg.on;
        for (const t of d.tables) this.resetDeadline(t, now);
        note(d, now, d.paused ? 'Event paused' : 'Event resumed');
        return { changed: true };
      }
      case 'settings': {
        if (d.phase !== 'lobby') return { reply: err('Settings can only change before the event starts.') };
        d.settings = cleanSettings({ ...d.settings, ...msg.settings }, now);
        const host = this.player(d.hostId);
        if (host.role !== 'spectator') host.role = d.settings.hostPlays ? 'player' : 'host';
        return { changed: true };
      }
      case 'setTables': {
        if (!Array.isArray(msg.tables)) return { reply: err('Bad tables.') };
        const valid = new Set(Object.keys(d.players));
        const seen = new Set();
        d.hostTables = msg.tables.slice(0, 20).map((t) => (Array.isArray(t) ? t : []).filter((id) => valid.has(id) && !seen.has(id) && seen.add(id)).slice(0, d.settings.tableSize));
        return { changed: true };
      }
      case 'start':
        if (d.phase !== 'lobby') return { reply: err('The event has already started.') };
        return this.startRound(now);
      case 'nextRound':
        if (d.phase !== 'between') return { reply: err('Wait for every table to finish first.') };
        return this.startRound(now);
      case 'announce': {
        const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
        d.announcement = text ? { text, at: now } : null;
        if (text) note(d, now, `Announcement: ${text}`);
        return { changed: true };
      }
      case 'wrap': {
        if (d.phase === 'finished') return { reply: err('The event is already over.') };
        d.wrapping = true;
        note(d, now, 'Host is wrapping up: tables finish, no new rounds');
        if (d.phase !== 'round') this.finishEvent(now);
        return { changed: true };
      }
      case 'endEvent':
        d.phase = 'finished';
        for (const t of d.tables) t.deadline = null;
        note(d, now, 'Host ended the event');
        return { changed: true };
      case 'afk': {
        const p = this.player(String(msg.id));
        if (!p || p.status === 'removed') return { reply: err("Can't find that player.") };
        this.setAfk(p, !!msg.on, now, 'host');
        return { changed: true };
      }
      case 'remove': {
        const p = this.player(String(msg.id));
        if (!p || p.id === d.hostId) return { reply: err("Can't remove that player.") };
        p.status = 'removed';
        p.tokenHash = null;
        note(d, now, `${p.name} was removed by the host`);
        this.resetDeadlinesFor(p.id, now);
        return { changed: true, kick: p.id };
      }
    }
    return { reply: err('Unknown action.') };
  }

  // ---------- joining ----------

  async resume(token) {
    if (typeof token !== 'string' || token.length > 100) return { reply: err('Please join again.', 'resume') };
    const h = await hashToken(token);
    const p = Object.values(this.data.players).find((x) => x.tokenHash === h);
    if (!p || p.status === 'removed') return { reply: err('Please join again.', 'resume') };
    return { bind: p.id, changed: true, reply: { t: 'welcome', you: p.id, isHost: this.isHost(p.id) } };
  }

  rateLimited(key, now) {
    const f = this.data.fails[key];
    return f && f.until && f.until > now;
  }

  recordFail(key, now) {
    const f = this.data.fails[key] || { count: 0, until: 0 };
    f.count += 1;
    if (f.count >= MAX_PIN_TRIES) { f.until = now + PIN_LOCKOUT_MS; f.count = 0; }
    this.data.fails[key] = f;
  }

  lateStatus() {
    return this.s.format === 'elim' ? 'out' : 'waiting';
  }

  async join(rawName, rawPin, now) {
    const d = this.data;
    const name = cleanName(rawName);
    if (!name) return { reply: err('Please enter a name.') };
    const existing = Object.values(d.players).find((p) => sameName(p.name, name));

    if (existing) {
      if (existing.status === 'removed') return { reply: err('That name was removed from this room by the host.') };
      if (existing.id === d.hostId) return { reply: err('That name belongs to the host. Hosts sign back in with their 6-digit host PIN.') };
      if (rawPin == null || rawPin === '') return { reply: err('That name is already here. If it is you, enter your 4-digit PIN.', 'needPin') };
      const key = 'p:' + existing.id;
      if (this.rateLimited(key, now)) return { reply: err('Too many wrong PINs. Try again in a few minutes.') };
      const ok = existing.pinHash && (await hashSecret(String(rawPin), d.salt + ':' + existing.id)) === existing.pinHash;
      if (!ok) { this.recordFail(key, now); return { reply: err('That PIN does not match.', 'needPin') }; }
      delete d.fails[key];
      const token = makeToken();
      existing.tokenHash = await hashToken(token);
      if (existing.status === 'left') existing.status = d.phase === 'lobby' ? 'active' : this.lateStatus();
      note(d, now, `${existing.name} rejoined`);
      return { bind: existing.id, changed: true, reply: { t: 'welcome', you: existing.id, token, isHost: false } };
    }

    if (d.locked) return { reply: err('This room is locked. Ask the host to unlock it.') };
    if (d.wrapping) return { reply: err('This event is wrapping up, so no new players can join.') };
    if (d.phase === 'finished') return { reply: err('This event has ended.') };
    const count = Object.values(d.players).filter((p) => p.status !== 'removed' && p.status !== 'left').length;
    if (count >= d.settings.maxPlayers) return { reply: err('This room is full.') };

    const id = makeId();
    const p = newPlayer(d, id, name, now);
    if (d.phase !== 'lobby') {
      if (d.settings.format === 'elim') {
        if (!d.settings.spectators) return { reply: err('This elimination event has already started.') };
        p.role = 'spectator';
        p.status = 'out';
      } else if (d.settings.lateJoin) {
        p.status = 'waiting';
      } else if (d.settings.spectators) {
        p.role = 'spectator';
        p.status = 'out';
      } else {
        return { reply: err('This event has already started.') };
      }
    }
    const pin = makePin(4);
    const token = makeToken();
    p.pinHash = await hashSecret(pin, d.salt + ':' + id);
    p.tokenHash = await hashToken(token);
    d.players[id] = p;
    d.order.push(id);
    note(d, now, p.status === 'waiting' ? `${name} joined the waiting room` : `${name} joined`);
    return { bind: id, changed: true, reply: { t: 'welcome', you: id, token, pin, isHost: false } };
  }

  async hostClaim(rawPin, now) {
    const d = this.data;
    if (this.rateLimited('host', now)) return { reply: err('Too many wrong PINs. Try again in a few minutes.') };
    const ok = (await hashSecret(String(rawPin ?? ''), d.salt + ':host')) === d.hostPinHash;
    if (!ok) { this.recordFail('host', now); return { reply: err('That host PIN does not match.') }; }
    delete d.fails.host;
    const token = makeToken();
    const host = this.player(d.hostId);
    host.tokenHash = await hashToken(token);
    if (host.status === 'left') host.status = 'active';
    note(d, now, 'Host signed back in');
    return { bind: d.hostId, changed: true, reply: { t: 'welcome', you: d.hostId, token, isHost: true } };
  }

  // ---------- rounds ----------

  eligible() {
    const d = this.data;
    return d.order.filter((id) => {
      const p = d.players[id];
      if (p.role !== 'player') return false;
      if (d.settings.format === 'elim') return p.status === 'active';
      return p.status === 'active' || p.status === 'waiting';
    });
  }

  startRound(now) {
    const d = this.data;
    if (d.wrapping) return { reply: err('The event is wrapping up, so no new rounds can start.') };
    const mod = MODULES[d.settings.game];
    const ids = this.eligible();
    const min = mod.meta.min;
    if (ids.length < min) return { reply: err(`You need at least ${min} player${min === 1 ? '' : 's'} to start.`) };
    const size = mod.meta.max === 2 ? 2 : d.settings.tableSize;
    let groups;
    if (d.settings.matchups === 'manual' && d.hostTables) groups = manualTables(d.hostTables, ids, size, min);
    else if (d.settings.matchups === 'stay' && d.lastTables.length) groups = stayTables(d.lastTables, ids, size, undefined, min);
    else groups = shuffledTables(ids, size, undefined, min);

    // Two-player games can't seat an odd player out: they get a bye.
    d.byes = [];
    if (mod.meta.strictPairs) {
      const fixed = [];
      for (const gr of groups) {
        const pool = gr.slice();
        while (pool.length >= 2) fixed.push(pool.splice(0, 2));
        d.byes.push(...pool);
      }
      while (d.byes.length >= 2) fixed.push(d.byes.splice(0, 2));
      groups = fixed;
    }

    for (const id of ids) d.players[id].status = 'active';
    d.round += 1;
    d.phase = 'round';
    d.lastResults = null;
    d.tables = groups.map((group, i) => ({ n: i + 1, ids: group, game: mod.create(group, randomInt), deadline: null, result: null }));
    for (const t of d.tables) this.resetDeadline(t, now);
    d.lastTables = groups.map((g) => g.slice());
    const byeNote = d.byes.length ? ` (${d.byes.map((id) => d.players[id].name).join(', ')} has a bye)` : '';
    note(d, now, `Round ${d.round} started with ${ids.length} players at ${groups.length} table${groups.length === 1 ? '' : 's'}${byeNote}`);
    return { changed: true };
  }

  gameAction(me, msg, now) {
    const d = this.data;
    if (d.phase !== 'round') return { reply: err('No round is being played right now.') };
    if (d.paused) return { reply: err('The host paused the event.') };
    const t = d.tables.find((x) => x.ids.includes(me.id));
    if (!t || !t.game || t.game.over) return { reply: err("You're not playing at a table right now.") };
    const r = MODULES[d.settings.game].act(t.game, me.id, msg, randomInt);
    if (!r.ok) return { reply: err(r.error) };
    this.afterMove(t, now);
    return { changed: true };
  }

  afterMove(t, now) {
    if (t.game.over) this.finishTable(t, now);
    else this.resetDeadline(t, now);
  }

  finishTable(t, now) {
    const d = this.data;
    t.deadline = null;
    const places = MODULES[d.settings.game].placements(t.game);
    t.result = places.map((r) => ({
      id: r.id, place: r.place, stat: r.stat,
      // Two-player boards: a win scores, a loss doesn't.
      points: d.settings.format !== 'points' ? 0 : MODULES[d.settings.game].meta.strictPairs && r.place > 1 ? 0 : (d.settings.points[r.place - 1] ?? 0),
    }));
    for (const r of t.result) {
      const p = d.players[r.id];
      p.score += r.points;
      if (r.place === 1) p.wins += 1;
    }
    const winners = t.result.filter((r) => r.place === 1).map((r) => d.players[r.id].name);
    note(d, now, `Table ${t.n} finished. ${winners.join(' & ')} won`);
    if (d.tables.every((x) => x.result)) this.finishRound(now);
  }

  finishRound(now) {
    const d = this.data;
    const all = d.tables.flatMap((t) => t.result);
    d.lastResults = { round: d.round, rows: all, byes: d.byes.slice() };
    if (d.settings.format === 'elim') {
      // Table winners and anyone with a bye stay in.
      for (const r of all) if (r.place !== 1) d.players[r.id].status = 'out';
      const left = this.eligible();
      if (left.length <= 1) {
        d.champion = left.length ? left : all.filter((r) => r.place === 1).map((r) => r.id);
        d.phase = 'finished';
        note(d, now, `${d.champion.map((id) => d.players[id].name).join(' & ')} won the event!`);
        return;
      }
    }
    if (d.wrapping || (d.settings.format === 'points' && d.round >= d.settings.rounds)) {
      this.finishEvent(now);
      return;
    }
    d.phase = 'between';
    note(d, now, `Round ${d.round} finished`);
  }

  finishEvent(now) {
    const d = this.data;
    d.phase = 'finished';
    for (const t of d.tables) t.deadline = null;
    if (d.settings.format === 'elim') {
      // Wrapped up early: everyone still in shares the win.
      d.champion = this.eligible();
    } else {
      const players = Object.values(d.players).filter((p) => p.role === 'player');
      const top = Math.max(0, ...players.map((p) => p.score));
      d.champion = top > 0 ? players.filter((p) => p.score === top).map((p) => p.id) : [];
    }
    const names = d.champion.map((id) => d.players[id].name).join(' & ');
    note(d, now, names ? `Event over. ${names} won!` : 'Event over.');
  }

  // ---------- AFK and the bot ----------

  // Players the bot plays for: marked AFK, or gone from the room.
  botPlays(id) {
    const p = this.player(id);
    return !p || p.afk || p.status === 'left' || p.status === 'removed';
  }

  setAfk(p, on, now, by) {
    const d = this.data;
    if (p.afk === on) return;
    p.afk = on;
    if (on) note(d, now, `${p.name} was marked AFK. The bot is playing for them`);
    else if (by === 'self') {
      note(d, now, `${p.name} is back`);
      d.backNotice = { id: p.id, at: now }; // pops up on the host's screen
    } else note(d, now, `${p.name} is no longer marked AFK`);
    this.resetDeadlinesFor(p.id, now);
  }

  // t.deadline is only set when the bot is due to move for someone.
  resetDeadline(t, now) {
    const d = this.data;
    const mod = MODULES[d.settings.game];
    const waiting = t.game && !t.game.over ? mod.current(t.game) : [];
    const bots = waiting.filter((id) => this.botPlays(id));
    if (!bots.length || d.paused || d.phase !== 'round') { t.deadline = null; return; }
    const gone = bots.every((id) => { const p = this.player(id); return !p || p.status === 'left' || p.status === 'removed'; });
    t.deadline = now + (d.settings.game === 'bowling' ? BOT_MS_SLOW : gone ? LEFT_TURN_MS : BOT_MS);
  }

  resetDeadlinesFor(id, now) {
    const mod = MODULES[this.data.settings.game];
    for (const t of this.data.tables) if (t.game && !t.game.over && mod.current(t.game).includes(id)) this.resetDeadline(t, now);
  }

  nextAlarm() {
    const times = this.data.tables.map((t) => t.deadline).filter(Boolean);
    return times.length ? Math.min(...times) : null;
  }

  // The bot moves for AFK or departed players whose move is due. Returns true if anything changed.
  tick(now = Date.now()) {
    const mod = MODULES[this.data.settings.game];
    let changed = false;
    for (const t of this.data.tables) {
      if (!t.deadline || t.deadline > now || !t.game || t.game.over) continue;
      let moved = false;
      for (const id of mod.current(t.game)) {
        if (t.game.over) break;
        if (!this.botPlays(id)) continue;
        const r = mod.auto(t.game, id, randomInt);
        if (r.ok) moved = true;
      }
      if (moved) { this.afterMove(t, now); changed = true; } else t.deadline = null;
    }
    return changed;
  }

  // ---------- Housekeeping ----------

  // Short description for the site-wide list of rooms.
  summary() {
    const d = this.data;
    const people = Object.values(d.players).filter((p) => p.status !== 'removed' && p.status !== 'left');
    return {
      code: d.code,
      name: d.settings.eventName,
      host: d.players[d.hostId]?.name || 'Host',
      game: d.settings.game,
      gameName: GAMES[d.settings.game].name,
      format: d.settings.format,
      phase: d.phase,
      round: d.round,
      players: people.filter((p) => p.role !== 'spectator').length,
      online: people.filter((p) => p.connected).length,
      locked: d.locked,
      listed: !!d.settings.listed,
      wrapping: !!d.wrapping,
      lateJoin: d.settings.lateJoin,
      startsAt: d.settings.startsAt || null,
      createdAt: d.createdAt,
      lastActive: d.lastActive || d.createdAt,
    };
  }

  // Everything an admin may see about a room (never PINs or tokens).
  adminView() {
    const d = this.data;
    return {
      summary: this.summary(),
      settings: d.settings,
      players: d.order.map((id) => d.players[id]).map((p) => ({ id: p.id, name: p.name, role: p.role, status: p.status, score: p.score, connected: p.connected, isHost: p.id === d.hostId })),
      tables: d.tables.map((t) => ({ n: t.n, ids: t.ids, result: t.result, ...MODULES[d.settings.game].summary(t.game) })),
      activity: d.activity.slice(-40),
      announcement: d.announcement || null,
    };
  }

  // Actions from Housekeeping. Returns { ok, changed, pin?, kick?, error? }.
  async adminAction(msg, now = Date.now()) {
    const d = this.data;
    switch (msg?.t) {
      case 'resetHostPin': {
        const pin = makePin(6);
        d.hostPinHash = await hashSecret(pin, d.salt + ':host');
        delete d.fails.host;
        note(d, now, 'Host PIN was reset by an admin');
        return { ok: true, changed: true, pin };
      }
      case 'lock':
      case 'unlock':
        d.locked = msg.t === 'lock';
        note(d, now, d.locked ? 'Room locked by an admin' : 'Room unlocked by an admin');
        return { ok: true, changed: true };
      case 'announce': {
        const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
        d.announcement = text ? { text, at: now, admin: true } : null;
        return { ok: true, changed: true };
      }
      case 'end':
        if (d.phase !== 'finished') {
          d.phase = 'finished';
          for (const t of d.tables) t.deadline = null;
          note(d, now, 'Event ended by an admin');
        }
        return { ok: true, changed: true };
      case 'remove': {
        const p = d.players[String(msg.id)];
        if (!p || p.id === d.hostId) return { ok: false, error: "Can't remove that player." };
        p.status = 'removed';
        p.tokenHash = null;
        note(d, now, `${p.name} was removed by an admin`);
        this.resetDeadlinesFor(p.id, now);
        return { ok: true, changed: true, kick: p.id };
      }
    }
    return { ok: false, error: 'Unknown action.' };
  }

  // ---------- what each person sees ----------

  viewFor(viewerId) {
    const d = this.data;
    const me = viewerId ? d.players[viewerId] : null;
    const host = me && this.isHost(me.id);
    const names = {};
    const players = d.order.map((id) => d.players[id]).filter((p) => p.status !== 'removed').map((p) => {
      names[p.id] = p.name;
      return { id: p.id, name: p.name, color: p.color, role: p.role, status: p.status, score: p.score, wins: p.wins, connected: p.connected, afk: !!p.afk, isHost: p.id === d.hostId };
    });
    const myTable = me ? d.tables.find((t) => t.ids.includes(me.id)) : null;
    const watchTable = me && !myTable && me.watching ? d.tables.find((t) => t.n === me.watching) : null;
    const tableView = (t, who) => t && {
      n: t.n,
      ids: t.ids,
      result: t.result,
      game: MODULES[d.settings.game].view(t.game, who),
    };
    const s = d.settings;
    return {
      t: 'state',
      now: Date.now(),
      code: d.code,
      settings: { minPlayers: MODULES[s.game]?.meta.min ?? 2, startsAt: s.startsAt || null, eventName: s.eventName, game: s.game, gameName: GAMES[s.game].name, tableSize: s.tableSize, format: s.format, matchups: s.matchups, rounds: s.rounds, points: s.points, lateJoin: s.lateJoin, spectators: s.spectators, hostPlays: s.hostPlays, cardBack: s.cardBack, maxPlayers: s.maxPlayers },
      phase: d.phase,
      round: d.round,
      locked: d.locked,
      paused: d.paused,
      you: me ? { id: me.id, name: me.name, isHost: !!host, role: me.role, status: me.status, score: me.score, afk: !!me.afk, watching: me.watching, bye: d.phase === 'round' && d.byes.includes(me.id) } : null,
      wrapping: d.wrapping,
      announcement: d.announcement || null,
      byes: d.phase === 'round' ? d.byes : [],
      players,
      names,
      tables: d.tables.map((t) => ({ n: t.n, ids: t.ids, result: t.result, ...MODULES[d.settings.game].summary(t.game) })),
      myTable: myTable ? tableView(myTable, me.id) : null,
      watchTable: watchTable ? tableView(watchTable, null) : null,
      lastResults: d.lastResults,
      champion: d.champion,
      waiting: players.filter((p) => p.status === 'waiting').map((p) => p.id),
      host: host ? { activity: d.activity.slice(-15), hostTables: d.hostTables, backNotice: d.backNotice || null } : null,
    };
  }
}

function err(message, code) {
  return { t: 'error', message, code };
}
