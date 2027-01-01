// Drives the Durable Object with fake sockets: a host and players join,
// refresh their page, play, and get their own views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/room-do.js';

function fakeCtx() {
  const store = new Map();
  const sockets = [];
  return {
    sockets,
    alarm: null,
    storage: {
      get: async (k) => structuredClone(store.get(k)),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      deleteAll: async () => store.clear(),
      setAlarm: async function (t) { this._alarm = t; },
    },
    blockConcurrencyWhile: async (fn) => fn(),
    acceptWebSocket: (ws) => sockets.push(ws),
    getWebSockets: () => sockets.filter((s) => s.readyState === 1),
  };
}

function fakeSocket() {
  let att = null;
  return {
    readyState: 1,
    sent: [],
    send(m) { this.sent.push(JSON.parse(m)); },
    close() { this.readyState = 3; },
    serializeAttachment(a) { att = structuredClone(a); },
    deserializeAttachment() { return structuredClone(att); },
    last(t) { return [...this.sent].reverse().find((m) => m.t === t); },
  };
}

async function open(room, ctx) {
  const ws = fakeSocket();
  ctx.acceptWebSocket(ws);
  ws.serializeAttachment({ pid: null, windowStart: Date.now(), count: 0 });
  await room.webSocketMessage(ws, '{"t":"hello"}');
  return ws;
}

const say = (room, ws, msg) => room.webSocketMessage(ws, JSON.stringify(msg));

test('a game night through the Durable Object', async () => {
  const ctx = fakeCtx();
  const room = new Room(ctx, {});
  await new Promise((r) => setTimeout(r, 0));

  const res = await room.fetch(new Request('https://room/init', { method: 'POST', body: JSON.stringify({ code: 'KQ7M', hostName: 'Dan', settings: { tableSize: 4 } }) }));
  const { hostPin, hostToken } = await res.json();
  assert.match(hostPin, /^\d{6}$/);
  const again = await room.fetch(new Request('https://room/init', { method: 'POST', body: '{}' }));
  assert.equal(again.status, 409, 'a code cannot be reused');

  const host = await open(room, ctx);
  await say(room, host, { t: 'resume', token: hostToken });
  assert.equal(host.last('welcome').isHost, true);

  assert.equal(host.sent[0].t, 'state', 'hello gets the room state back');
  const maya = await open(room, ctx);
  await say(room, maya, { t: 'join', name: 'Maya' });
  const mayaWelcome = maya.last('welcome');
  assert.match(mayaWelcome.pin, /^\d{4}$/);

  const lou = await open(room, ctx);
  await say(room, lou, { t: 'join', name: 'Lou' });

  // Everyone hears about the new players.
  assert.equal(host.last('state').players.length, 3);

  await say(room, host, { t: 'start' });
  const mayaState = maya.last('state');
  assert.equal(mayaState.phase, 'round');
  assert.equal(mayaState.myTable.game.hand.length, 7);
  assert.ok(ctx.storage._alarm, 'a turn timer is scheduled');

  // Maya refreshes: old socket closes, a new one resumes with her token.
  maya.close();
  await room.webSocketClose(maya);
  assert.equal(host.last('state').players.find((p) => p.name === 'Maya').connected, false);
  const maya2 = await open(room, ctx);
  await say(room, maya2, { t: 'resume', token: mayaWelcome.token });
  assert.equal(maya2.last('state').myTable.game.hand.length, 7);
  assert.equal(host.last('state').players.find((p) => p.name === 'Maya').connected, true);

  // A non-host can't run the event.
  await say(room, lou, { t: 'endEvent' });
  assert.match(lou.last('error').message, /Only the host/);

  // Data survives the object being unloaded and loaded again.
  const reloaded = new Room(ctx, {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(reloaded.core.data.phase, 'round');
  assert.equal(reloaded.core.data.code, 'KQ7M');

  // Host on a new device signs in with the PIN.
  const hostPhone = await open(room, ctx);
  await say(room, hostPhone, { t: 'hostClaim', pin: hostPin });
  assert.equal(hostPhone.last('welcome').isHost, true);
  assert.ok(hostPhone.last('state').host, 'host panel is included');
});

test('floods of messages are slowed down', async () => {
  const ctx = fakeCtx();
  const room = new Room(ctx, {});
  await new Promise((r) => setTimeout(r, 0));
  await room.fetch(new Request('https://room/init', { method: 'POST', body: JSON.stringify({ code: 'ABCD', hostName: 'Dan' }) }));
  const ws = await open(room, ctx);
  for (let i = 0; i < 45; i++) await say(room, ws, { t: 'ping' });
  assert.match(ws.last('error').message, /Slow down/);
});
