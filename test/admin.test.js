// Housekeeping: Discord sign-in, the room list, and admin actions, run
// through the real worker with in-memory Durable Objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { Room, Directory } from '../src/worker.js';
import { signSession, readSession } from '../src/core/admin-auth.js';
import { RoomCore } from '../src/core/room.js';

function fakeCtx() {
  const store = new Map();
  return {
    storage: {
      get: async (k) => structuredClone(store.get(k)),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      deleteAll: async () => store.clear(),
      setAlarm: async () => {},
    },
    blockConcurrencyWhile: async (fn) => fn(),
    acceptWebSocket: () => {},
    getWebSockets: () => [],
  };
}

function makeEnv(extra = {}) {
  const env = { DISCORD_CLIENT_ID: '123', DISCORD_CLIENT_SECRET: 'shh', SESSION_SECRET: 'a-long-secret-for-tests', ADMIN_DISCORD_IDS: '999, 888', ...extra };
  const ns = (Cls) => {
    const objs = new Map();
    return {
      idFromName: (n) => n,
      // Like Cloudflare's stubs: fetch(url, init) arrives as a Request.
      get: (id) => {
        if (!objs.has(id)) {
          const obj = new Cls(fakeCtx(), env);
          const realFetch = obj.fetch.bind(obj);
          obj.fetch = (input, init) => realFetch(input instanceof Request && !init ? input : new Request(input, init));
          objs.set(id, obj);
        }
        return objs.get(id);
      },
    };
  };
  env.ROOMS = ns(Room);
  env.DIRECTORY = ns(Directory);
  env.ASSETS = { fetch: () => new Response('site') };
  return env;
}

const BASE = 'https://theregameroom.com';
const call = (env, path, init = {}) => worker.fetch(new Request(BASE + path, init), env);

async function adminCookie(env, id = '999') {
  return `tgr_admin=${encodeURIComponent(await signSession(env.SESSION_SECRET, { id, name: 'Fox' }))}`;
}
const adminPost = async (env, path, body, cookie) => call(env, path, {
  method: 'POST',
  headers: { Cookie: cookie ?? (await adminCookie(env)), 'X-Requested-With': 'tgr', Origin: BASE, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

test('sessions are signed and expire', async () => {
  const t = await signSession('s3cret', { id: '1', name: 'A' }, 1000);
  assert.equal((await readSession('s3cret', t, 2000)).id, '1');
  assert.equal(await readSession('other', t, 2000), null, 'wrong secret');
  assert.equal(await readSession('s3cret', t.slice(0, -2) + 'xx', 2000), null, 'tampered');
  assert.equal(await readSession('s3cret', t, 1000 + 8 * 86400000), null, 'expired');
});

test('Discord sign-in lets listed admins in and turns others away', async () => {
  const env = makeEnv();
  const login = await call(env, '/api/admin/login');
  assert.equal(login.status, 302);
  const loc = new URL(login.headers.get('Location'));
  assert.equal(loc.host, 'discord.com');
  const state = loc.searchParams.get('state');
  const stateCookie = `tgr_oauth_state=${state}`;

  const realFetch = globalThis.fetch;
  let who = '999';
  globalThis.fetch = async (url) => {
    if (String(url).includes('oauth2/token')) return Response.json({ access_token: 'tok' });
    if (String(url).includes('users/@me')) return Response.json({ id: who, username: 'fox' });
    return realFetch(url);
  };
  try {
    const bad = await call(env, `/api/admin/callback?code=abc&state=wrong`, { headers: { Cookie: stateCookie } });
    assert.equal(bad.status, 400, 'state must match');

    const ok = await call(env, `/api/admin/callback?code=abc&state=${state}`, { headers: { Cookie: stateCookie } });
    assert.equal(ok.status, 302);
    const set = ok.headers.get('Set-Cookie');
    assert.match(set, /tgr_admin=/);
    assert.match(set, /HttpOnly/);
    const cookie = set.split(';')[0];
    const me = await call(env, '/api/admin/me', { headers: { Cookie: cookie } });
    assert.equal((await me.json()).name, 'fox');

    who = '555';
    const nope = await call(env, `/api/admin/callback?code=abc&state=${state}`, { headers: { Cookie: stateCookie } });
    assert.equal(nope.status, 403);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('admin pages need a valid session, and POSTs need to come from the site', async () => {
  const env = makeEnv();
  assert.equal((await call(env, '/api/admin/rooms')).status, 401);
  const notAdmin = await adminCookie(env, '123');
  assert.equal((await call(env, '/api/admin/rooms', { headers: { Cookie: notAdmin } })).status, 401);
  const cookie = await adminCookie(env);
  assert.equal((await call(env, '/api/admin/rooms', { headers: { Cookie: cookie } })).status, 200);
  const forged = await call(env, '/api/admin/site', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example', 'X-Requested-With': 'tgr' }, body: '{"banner":"x"}' });
  assert.equal(forged.status, 403);
  const noHeader = await call(env, '/api/admin/site', { method: 'POST', headers: { Cookie: cookie }, body: '{"banner":"x"}' });
  assert.equal(noHeader.status, 403);
});

test('not set up yet gives a friendly message', async () => {
  const env = makeEnv({ DISCORD_CLIENT_SECRET: '' });
  const r = await call(env, '/api/admin/me');
  assert.equal(r.status, 503);
  assert.equal((await r.json()).setup, true);
});

test('rooms show up in Housekeeping and admins can manage them', async () => {
  const env = makeEnv();
  const made = await (await call(env, '/api/rooms', { method: 'POST', body: JSON.stringify({ hostName: 'Dan', settings: { eventName: 'Friday Cup', listed: true } }) })).json();
  const cookie = await adminCookie(env);

  const list = await (await call(env, '/api/admin/rooms', { headers: { Cookie: cookie } })).json();
  assert.equal(list.rooms.length, 1);
  assert.equal(list.rooms[0].name, 'Friday Cup');
  assert.ok(!JSON.stringify(list).includes(made.hostPin), 'no PINs in the list');

  const pub = await (await call(env, '/api/events')).json();
  assert.equal(pub.rooms[0].code, made.code, 'listed rooms show on Open events');

  const info = await (await call(env, `/api/admin/rooms/${made.code}`, { headers: { Cookie: cookie } })).json();
  assert.equal(info.players[0].name, 'Dan');
  assert.ok(!JSON.stringify(info).includes('pinHash') && !JSON.stringify(info).includes('tokenHash'), 'no secrets');

  // Reset the host PIN: the old one stops working, the new one works.
  const reset = await (await adminPost(env, `/api/admin/rooms/${made.code}/action`, { t: 'resetHostPin' })).json();
  assert.match(reset.pin, /^\d{6}$/);
  const room = env.ROOMS.get(made.code);
  const core = new RoomCore(room.core.data);
  assert.equal((await core.handle(null, { t: 'hostClaim', pin: made.hostPin })).reply.t, reset.pin === made.hostPin ? 'welcome' : 'error');
  assert.equal((await core.handle(null, { t: 'hostClaim', pin: reset.pin })).reply.t, 'welcome');

  await adminPost(env, `/api/admin/rooms/${made.code}/action`, { t: 'lock' });
  const pub2 = await (await call(env, '/api/events')).json();
  assert.equal(pub2.rooms.length, 0, 'locked rooms leave Open events');

  await adminPost(env, `/api/admin/rooms/${made.code}/action`, { t: 'announce', text: 'Server restart at 9' });
  assert.equal(room.core.data.announcement.text, 'Server restart at 9');

  await adminPost(env, `/api/admin/rooms/${made.code}/action`, { t: 'end' });
  assert.equal(room.core.data.phase, 'finished');

  await adminPost(env, '/api/admin/site', { banner: 'Welcome to ThereGameroom!' });
  assert.equal((await (await call(env, '/api/site')).json()).banner, 'Welcome to ThereGameroom!');
});

test('hosts can allow up to 100 players', async () => {
  const env = makeEnv();
  const made = await (await call(env, '/api/rooms', { method: 'POST', body: JSON.stringify({ hostName: 'Dan', settings: { maxPlayers: 100 } }) })).json();
  assert.equal(env.ROOMS.get(made.code).core.data.settings.maxPlayers, 100);
  const core = env.ROOMS.get(made.code).core;
  for (let i = 0; i < 99; i++) {
    const r = await core.handle(null, { t: 'join', name: 'P' + i });
    assert.equal(r.reply.t, 'welcome', `player ${i}`);
  }
  assert.match((await core.handle(null, { t: 'join', name: 'One too many' })).reply.message, /full/);
});
