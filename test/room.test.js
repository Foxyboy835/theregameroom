import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, RoomCore } from '../src/core/room.js';
import * as gofish from '../src/core/gofish.js';

async function setup(settings = {}, names = ['Maya', 'Lou', 'Rosa']) {
  const made = await createRoom('KQ7M', { eventName: 'Test night', ...settings }, 'Dan', 1000);
  const room = new RoomCore(made.data);
  const players = { Dan: { id: made.hostId, token: made.hostToken } };
  for (const n of names) {
    const r = await room.handle(null, { t: 'join', name: n }, 2000);
    assert.equal(r.reply.t, 'welcome', JSON.stringify(r.reply));
    players[n] = { id: r.bind, token: r.reply.token, pin: r.reply.pin };
  }
  return { room, made, players };
}

// Plays every table to the end by marking everyone AFK so the bot plays.
function playOut(room, start = 10_000) {
  let now = start;
  let guard = 0;
  for (const p of Object.values(room.data.players)) room.setAfk(p, true, now, 'host');
  while (room.data.phase === 'round') {
    now = (room.nextAlarm() ?? now) + 1;
    room.tick(now);
    assert.ok(++guard < 20000, 'round should finish');
  }
  return now;
}

test('host gets a 6-digit PIN and players get 4-digit PINs', async () => {
  const { made, players } = await setup();
  assert.match(made.hostPin, /^\d{6}$/);
  assert.match(players.Maya.pin, /^\d{4}$/);
  // Only hashes are stored.
  const raw = JSON.stringify(made.data);
  assert.ok(!raw.includes(made.hostPin));
  assert.ok(!raw.includes(players.Maya.token));
});

test('a taken name needs the right PIN, and wrong PINs get locked out', async () => {
  const { room, players } = await setup();
  let r = await room.handle(null, { t: 'join', name: 'maya' }, 3000);
  assert.equal(r.reply.code, 'needPin');
  r = await room.handle(null, { t: 'join', name: 'Maya', pin: players.Maya.pin }, 3000);
  assert.equal(r.reply.t, 'welcome');
  assert.equal(r.bind, players.Maya.id);
  const wrong = players.Maya.pin === '0000' ? '1111' : '0000';
  for (let i = 0; i < 5; i++) await room.handle(null, { t: 'join', name: 'Maya', pin: wrong }, 4000);
  r = await room.handle(null, { t: 'join', name: 'Maya', pin: players.Maya.pin }, 4000);
  assert.match(r.reply.message, /Too many/);
  r = await room.handle(null, { t: 'join', name: 'Maya', pin: players.Maya.pin }, 4000 + 11 * 60_000);
  assert.equal(r.reply.t, 'welcome');
});

test('saved tokens resume, host PIN reclaims host', async () => {
  const { room, made, players } = await setup();
  let r = await room.handle(null, { t: 'resume', token: players.Lou.token });
  assert.equal(r.bind, players.Lou.id);
  r = await room.handle(null, { t: 'hostClaim', pin: made.hostPin }, 5000);
  assert.equal(r.bind, made.hostId);
  assert.equal(r.reply.isHost, true);
  r = await room.handle(null, { t: 'hostClaim', pin: '000000' }, 5000);
  assert.equal(r.reply.t, 'error');
});

test('only the host can run the event, and a locked room turns new people away', async () => {
  const { room, players } = await setup();
  let r = await room.handle(players.Maya.id, { t: 'start' });
  assert.match(r.reply.message, /Only the host/);
  await room.handle(players.Dan.id, { t: 'lock', on: true });
  r = await room.handle(null, { t: 'join', name: 'Zed' });
  assert.match(r.reply.message, /locked/);
  // People already in can still get back in.
  r = await room.handle(null, { t: 'join', name: 'Rosa', pin: players.Rosa.pin });
  assert.equal(r.reply.t, 'welcome');
});

test('points mode: rounds, scores, late joiners, and a winner', async () => {
  const { room, players } = await setup({ format: 'points', rounds: 2, tableSize: 2 }, ['Maya', 'Lou', 'Rosa', 'Jin', 'Kai']);
  let r = await room.handle(players.Dan.id, { t: 'start' }, 6000);
  assert.equal(r.changed, true);
  assert.equal(room.data.phase, 'round');
  assert.equal(room.data.tables.length, 3); // 6 players, tables of 2
  // Someone arrives mid-round and waits.
  r = await room.handle(null, { t: 'join', name: 'Gwen' }, 7000);
  const gwen = r.bind;
  assert.equal(room.data.players[gwen].status, 'waiting');
  assert.equal(room.viewFor(gwen).myTable, null);
  let now = playOut(room);
  assert.equal(room.data.phase, 'between');
  const total = Object.values(room.data.players).reduce((n, p) => n + p.score, 0);
  assert.ok(total > 0);
  await room.handle(players.Dan.id, { t: 'nextRound' }, now + 1);
  assert.equal(room.data.players[gwen].status, 'active');
  assert.ok(room.data.tables.some((t) => t.ids.includes(gwen)));
  now = playOut(room, now + 2);
  assert.equal(room.data.phase, 'finished');
  assert.ok(room.data.champion.length >= 1);
});

test('elimination mode crowns a champion and late arrivals only watch', async () => {
  const { room, players } = await setup({ format: 'elim', tableSize: 2 }, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const r = await room.handle(null, { t: 'join', name: 'Late' }, 7000);
  assert.equal(room.data.players[r.bind].role, 'spectator');
  let now = 8000;
  let rounds = 0;
  while (room.data.phase !== 'finished') {
    now = playOut(room, now);
    if (room.data.phase === 'between') await room.handle(players.Dan.id, { t: 'nextRound' }, ++now);
    assert.ok(++rounds < 10);
  }
  assert.ok(room.data.champion.length >= 1);
  const stillIn = Object.values(room.data.players).filter((p) => p.status === 'active');
  assert.ok(stillIn.every((p) => room.data.champion.includes(p.id)));
});

test('same-table mode keeps groups between rounds', async () => {
  const { room, players } = await setup({ matchups: 'stay', rounds: 3, tableSize: 2 }, ['Maya', 'Lou', 'Rosa']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const first = room.data.tables.map((t) => t.ids.slice().sort().join()).sort();
  const now = playOut(room);
  await room.handle(players.Dan.id, { t: 'nextRound' }, now + 1);
  const second = room.data.tables.map((t) => t.ids.slice().sort().join()).sort();
  assert.deepEqual(second, first);
});

test('host-built tables are used', async () => {
  const { room, players } = await setup({ matchups: 'manual', tableSize: 2 }, ['Maya', 'Lou', 'Rosa']);
  const p = players;
  await room.handle(p.Dan.id, { t: 'setTables', tables: [[p.Dan.id, p.Rosa.id], [p.Maya.id, p.Lou.id]] });
  await room.handle(p.Dan.id, { t: 'start' }, 6000);
  const tables = room.data.tables.map((t) => t.ids.slice().sort().join()).sort();
  assert.deepEqual(tables, [[p.Dan.id, p.Rosa.id].sort().join(), [p.Maya.id, p.Lou.id].sort().join()].sort());
});

test('players only ever see their own cards', async () => {
  const { room, players } = await setup({ tableSize: 4 });
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const t = room.data.tables[0];
  const view = room.viewFor(players.Maya.id);
  assert.deepEqual(view.myTable.game.hand, t.game.hands[players.Maya.id]);
  const json = JSON.stringify(view);
  for (const other of t.ids.filter((id) => id !== players.Maya.id)) {
    for (const card of t.game.hands[other]) {
      if (!t.game.hands[players.Maya.id].includes(card)) assert.ok(!json.includes(`"${card}"`), 'leaked ' + card);
    }
  }
  assert.equal(view.host, null, 'non-hosts get no host panel');
});

test('real moves work through the room', async () => {
  const { room, players } = await setup({ tableSize: 4 }, ['Maya']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const g = room.data.tables[0].game;
  const turn = gofish.currentPlayer(g);
  const other = g.players.find((x) => x !== turn);
  const rank = g.hands[turn][0].slice(0, -1);
  const r = await room.handle(turn, { t: 'ask', target: other, rank }, 7000);
  assert.equal(r.changed, true);
  const bad = await room.handle(other === turn ? turn : (gofish.currentPlayer(g) === other ? turn : other), { t: 'ask', target: turn, rank: 'A' }, 7000);
  assert.ok(bad.reply?.t === 'error' || bad.changed);
});

test('no turn timers: nobody is rushed, even when disconnected', async () => {
  const { room, players } = await setup({ tableSize: 4 }, ['Maya']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const t = room.data.tables[0];
  assert.equal(t.deadline, null);
  room.setConnected(gofish.currentPlayer(t.game), false, 6000);
  assert.equal(t.deadline, null);
  assert.equal(room.nextAlarm(), null);
  assert.equal(room.tick(10 * 60_000), false, 'nothing is played for them');
});

test('host marks a player AFK, the bot plays, and "I\'m back" tells the host', async () => {
  const { room, players } = await setup({ tableSize: 4 }, ['Maya']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const t = room.data.tables[0];
  const turn = gofish.currentPlayer(t.game);
  // Only the host can mark someone AFK.
  const other = turn === players.Maya.id ? players.Dan.id : players.Maya.id;
  if (other !== players.Dan.id) assert.equal((await room.handle(other, { t: 'afk', id: turn, on: true }, 6500)).reply.t, 'error');
  await room.handle(players.Dan.id, { t: 'afk', id: turn, on: true }, 7000);
  assert.equal(room.player(turn).afk, true);
  assert.ok(t.deadline > 7000, 'the bot is due to move');
  const seq = t.game.seq ?? JSON.stringify(t.game).length;
  assert.equal(room.tick(t.deadline), true, 'the bot moved');
  assert.notEqual(t.game.seq ?? JSON.stringify(t.game).length, seq);
  const view = room.viewFor(turn);
  assert.equal(view.you.afk, true);
  // They come back.
  await room.handle(turn, { t: 'imBack' }, 9000);
  assert.equal(room.player(turn).afk, false);
  const hostView = room.viewFor(players.Dan.id);
  assert.equal(hostView.host.backNotice.id, turn);
  assert.ok(hostView.host.activity.some((a) => a.text.endsWith('is back')));
  assert.equal(room.viewFor(players.Maya.id).host, null, 'only the host gets the notice');
});

test('making a move clears AFK', async () => {
  const { room, players } = await setup({ tableSize: 4 }, ['Maya']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const t = room.data.tables[0];
  const turn = gofish.currentPlayer(t.game);
  await room.handle(players.Dan.id, { t: 'afk', id: turn, on: true }, 7000);
  const target = t.game.players.find((id) => id !== turn);
  const rank = t.game.hands[turn][0].slice(0, -1);
  const r = await room.handle(turn, { t: 'ask', target, rank }, 7500);
  assert.equal(r.changed, true, JSON.stringify(r.reply));
  assert.equal(room.player(turn).afk, false);
});

test('every game runs a whole event through the room', async () => {
  for (const game of ['gofish', 'crazy8', 'connect4', 'battleship', 'bowling']) {
    for (const format of ['points', 'elim']) {
      const { room, players } = await setup({ game, format, rounds: 2, tableSize: 3 }, ['A1', 'A2', 'A3', 'A4']);
      await room.handle(players.Dan.id, { t: 'start' }, 6000);
      let now = 7000;
      let guard = 0;
      while (room.data.phase !== 'finished') {
        now = playOut(room, now);
        if (room.data.phase === 'between') await room.handle(players.Dan.id, { t: 'nextRound' }, ++now);
        assert.ok(++guard < 20, `${game}/${format} should finish`);
      }
      assert.ok(room.data.champion.length >= 1, `${game}/${format} has a winner`);
    }
  }
});

test('two-player games give the odd player a bye', async () => {
  const { room, players } = await setup({ game: 'connect4', format: 'elim' }, ['A', 'B', 'C', 'D']); // 5 people
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  assert.equal(room.data.tables.length, 2);
  assert.equal(room.data.byes.length, 1);
  const bye = room.data.byes[0];
  assert.equal(room.viewFor(bye).you.bye, true);
  playOut(room);
  assert.equal(room.data.players[bye].status, 'active', 'a bye moves on in elimination');
});

test('wrapping up lets tables finish but starts nothing new', async () => {
  const { room, players } = await setup({ format: 'points', rounds: 5, tableSize: 2 }, ['Maya', 'Lou', 'Rosa']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  await room.handle(players.Dan.id, { t: 'wrap' }, 6500);
  assert.equal(room.data.phase, 'round', 'tables keep playing');
  let r = await room.handle(null, { t: 'join', name: 'Late' }, 6600);
  assert.match(r.reply.message, /wrapping up/);
  playOut(room);
  assert.equal(room.data.phase, 'finished');
  assert.ok(room.data.champion.length >= 1);
  r = await room.handle(players.Dan.id, { t: 'nextRound' });
  assert.equal(r.reply.t, 'error');
});

test('wrapping up between rounds ends the event right away', async () => {
  const { room, players } = await setup({ format: 'points', rounds: 5, tableSize: 2 }, ['Maya', 'Lou', 'Rosa']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  const now = playOut(room);
  assert.equal(room.data.phase, 'between');
  await room.handle(players.Dan.id, { t: 'wrap' }, now + 1);
  assert.equal(room.data.phase, 'finished');
});

test('game moves go to the right table', async () => {
  const { room, players } = await setup({ game: 'battleship' }, ['Maya']);
  await room.handle(players.Dan.id, { t: 'start' }, 6000);
  await room.handle(players.Dan.id, { t: 'ready' }, 6001);
  let v = room.viewFor(players.Maya.id);
  assert.equal(v.myTable.game.sides.find((s) => s.id === players.Dan.id).ready, true);
  await room.handle(players.Maya.id, { t: 'ready' }, 6002);
  v = room.viewFor(players.Maya.id);
  assert.equal(v.myTable.game.phase, 'battle');
});

test('hosts can post and clear an announcement', async () => {
  const { room, players } = await setup();
  let r = await room.handle(players.Maya.id, { t: 'announce', text: 'hi' });
  assert.match(r.reply.message, /Only the host/);
  await room.handle(players.Dan.id, { t: 'announce', text: '  Final round in 5 minutes!\n' }, 5000);
  assert.equal(room.viewFor(players.Maya.id).announcement.text, 'Final round in 5 minutes!');
  await room.handle(players.Dan.id, { t: 'announce', text: '' });
  assert.equal(room.viewFor(players.Maya.id).announcement, null);
  await room.handle(players.Dan.id, { t: 'announce', text: 'x'.repeat(500) });
  assert.equal(room.viewFor(players.Maya.id).announcement.text.length, 160);
});

test('events can be scheduled up to a week ahead', async () => {
  const now = Date.now();
  const day = 86400000;
  let made = await createRoom('SCH1', { startsAt: now + 2 * day }, 'Dan', now);
  assert.equal(made.data.settings.startsAt, now + 2 * day);
  made = await createRoom('SCH2', { startsAt: now + 9 * day }, 'Dan', now);
  assert.equal(made.data.settings.startsAt, null, 'more than a week ahead is refused');
  made = await createRoom('SCH3', { startsAt: now - 1000 }, 'Dan', now);
  assert.equal(made.data.settings.startsAt, null, 'the past is refused');
  // People can join a scheduled event early and wait in the lobby.
  const s = await createRoom('SCH4', { startsAt: now + day }, 'Dan', now);
  const room = new RoomCore(s.data);
  const r = await room.handle(null, { t: 'join', name: 'Early Bird' }, now + 1000);
  assert.equal(r.reply.t, 'welcome');
  assert.equal(room.viewFor(r.bind).settings.startsAt, now + day);
});

test('bowling can be played solo, card games still need two', async () => {
  let made = await createRoom('SOLO', { game: 'bowling' }, 'Dan', 1000);
  let room = new RoomCore(made.data);
  let r = await room.handle(made.hostId, { t: 'start' }, 2000);
  assert.equal(r.changed, true, 'one bowler can start a lane');
  assert.equal(room.data.tables.length, 1);
  assert.equal(room.viewFor(made.hostId).settings.minPlayers, 1);
  playOut(room, 3000);
  assert.notEqual(room.data.phase, 'round', 'a solo game finishes');
  made = await createRoom('SOL2', { game: 'gofish' }, 'Dan', 1000);
  room = new RoomCore(made.data);
  r = await room.handle(made.hostId, { t: 'start' }, 2000);
  assert.match(r.reply.message, /at least 2 players/);
});
