// Entry point. Handles /api routes; everything else is the website in /public.

import { makeRoomCode, isValidRoomCode, makeToken } from './core/util.js';
import * as auth from './core/admin-auth.js';

export { Room } from './room-do.js';
export { Directory } from './directory-do.js';

const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

const roomStub = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));
const directory = (env) => env.DIRECTORY.get(env.DIRECTORY.idFromName('site'));

async function readJson(request, limit = 8192) {
  if (Number(request.headers.get('Content-Length') || 0) > limit) return null;
  try { return await request.json(); } catch { return null; }
}

// Admin requests must come from this site (not another site posting on
// the admin's behalf) and carry a valid session cookie.
async function requireAdmin(request, env, url) {
  if (!auth.configured(env)) return { error: json({ error: 'Housekeeping is not set up yet.', setup: true }, 503) };
  if (request.method !== 'GET') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return { error: json({ error: 'Bad origin.' }, 403) };
    if (request.headers.get('X-Requested-With') !== 'tgr') return { error: json({ error: 'Bad request.' }, 403) };
  }
  const session = await auth.readSession(env.SESSION_SECRET, auth.getCookie(request, auth.COOKIE));
  if (!session || !auth.adminIds(env).includes(session.id)) return { error: json({ error: 'Please sign in.' }, 401) };
  return { session };
}

async function adminRoutes(request, env, url, parts) {
  const html = (status, body) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Housekeeping</title><body style="font-family:system-ui;background:#0B0E1A;color:#F4F6FF;padding:40px;max-width:560px;margin:auto"><h1>Housekeeping</h1>${body}<p><a style="color:#3FE0D0" href="/#/housekeeping">Back</a></p></body>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

  // Sign in: send the browser to Discord.
  if (parts[2] === 'login') {
    if (!auth.configured(env)) return html(503, '<p>Housekeeping sign-in is not set up yet. Add the Discord settings in Cloudflare (see the README).</p>');
    const state = makeToken();
    return new Response(null, {
      status: 302,
      headers: { Location: auth.authorizeUrl(env, url.origin, state), 'Set-Cookie': auth.cookie(auth.STATE_COOKIE, state, { maxAge: 600, path: '/api/admin' }) },
    });
  }

  // Discord sends the browser back here with a one-time code.
  if (parts[2] === 'callback') {
    if (!auth.configured(env)) return html(503, '<p>Not set up yet.</p>');
    const state = url.searchParams.get('state');
    if (!state || state !== auth.getCookie(request, auth.STATE_COOKIE)) return html(400, '<p>That sign-in link expired. Please try again.</p>');
    const code = url.searchParams.get('code');
    if (!code) return html(400, '<p>Discord sign-in was cancelled.</p>');
    const user = await auth.discordUser(env, url.origin, code);
    if (!user) return html(502, '<p>Could not check your Discord account. Please try again.</p>');
    if (!auth.adminIds(env).includes(user.id)) return html(403, `<p>Signed in as ${user.name.replace(/[<>&"]/g, '')}, but this Discord account isn't on the Housekeeping list.</p>`);
    const token = await auth.signSession(env.SESSION_SECRET, { id: user.id, name: user.name });
    const headers = new Headers({ Location: '/#/housekeeping' });
    headers.append('Set-Cookie', auth.cookie(auth.COOKIE, token, { maxAge: 7 * 86400, path: '/api/admin' }));
    headers.append('Set-Cookie', auth.cookie(auth.STATE_COOKIE, '', { maxAge: 0, path: '/api/admin' }));
    return new Response(null, { status: 302, headers });
  }

  if (parts[2] === 'logout' && request.method === 'POST') {
    return json({ ok: true }, 200, { 'Set-Cookie': auth.cookie(auth.COOKIE, '', { maxAge: 0, path: '/api/admin' }) });
  }

  const { session, error } = await requireAdmin(request, env, url);
  if (error) return error;

  if (parts[2] === 'me') return json({ admin: true, name: session.name });

  if (parts[2] === 'rooms' && parts.length === 3) {
    return json(await (await directory(env).fetch('https://directory/list')).json());
  }

  if (parts[2] === 'rooms' && parts[3]) {
    const code = parts[3].toUpperCase();
    if (!isValidRoomCode(code)) return json({ error: 'That is not a room code.' }, 400);
    if (parts.length === 4) {
      const res = await roomStub(env, code).fetch('https://room/admin/info');
      return json(await res.json(), res.status);
    }
    if (parts[4] === 'action' && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return json({ error: 'Bad request.' }, 400);
      const res = await roomStub(env, code).fetch('https://room/admin/action', { method: 'POST', body: JSON.stringify(body) });
      return json(await res.json(), res.status);
    }
  }

  if (parts[2] === 'site' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body) return json({ error: 'Bad request.' }, 400);
    const res = await directory(env).fetch('https://directory/site', { method: 'POST', body: JSON.stringify({ banner: body.banner }) });
    return json(await res.json());
  }

  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'rooms', CODE, 'ws']

    if (parts[0] !== 'api') return env.ASSETS.fetch(request);

    if (parts[1] === 'admin') return adminRoutes(request, env, url, parts);

    // Site-wide banner and the public list of open events.
    if (parts[1] === 'site' && parts.length === 2) return json(await (await directory(env).fetch('https://directory/site')).json());
    if (parts[1] === 'events' && parts.length === 2) return json(await (await directory(env).fetch('https://directory/public')).json());

    // Create a room: POST /api/rooms { hostName, settings }
    if (parts[1] === 'rooms' && parts.length === 2 && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return json({ error: 'Bad request.' }, 400);
      // Try a few codes in case one is already in use.
      for (let i = 0; i < 8; i++) {
        const code = makeRoomCode();
        const res = await roomStub(env, code).fetch('https://room/init', {
          method: 'POST',
          body: JSON.stringify({ code, hostName: body.hostName, settings: body.settings }),
        });
        if (res.status === 409) continue;
        return json(await res.json(), res.status);
      }
      return json({ error: 'Could not make a room code. Please try again.' }, 503);
    }

    if (parts[1] === 'rooms' && parts[2]) {
      const code = parts[2].toUpperCase();
      if (!isValidRoomCode(code)) return json({ error: 'That is not a room code.' }, 400);
      const stub = roomStub(env, code);

      // Check a code before joining: GET /api/rooms/KQ7M
      if (parts.length === 3 && request.method === 'GET') {
        const res = await stub.fetch('https://room/info');
        return json(await res.json());
      }

      // Live connection: GET /api/rooms/KQ7M/ws
      if (parts[3] === 'ws' && parts.length === 4) {
        if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426);
        // Hand the original request straight to the room, as Cloudflare's docs do.
        return stub.fetch(request);
      }
    }

    return json({ error: 'Not found.' }, 404);
  },
};
