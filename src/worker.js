// Entry point. Handles /api routes; everything else is the website in /public.

import { makeRoomCode, isValidRoomCode } from './core/util.js';

export { Room } from './room-do.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

function roomStub(env, code) {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'rooms', CODE, 'ws']

    if (parts[0] !== 'api') return env.ASSETS.fetch(request);

    // Create a room: POST /api/rooms { hostName, settings }
    if (parts[1] === 'rooms' && parts.length === 2 && request.method === 'POST') {
      const length = Number(request.headers.get('Content-Length') || 0);
      if (length > 8192) return json({ error: 'Too much data.' }, 413);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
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
        if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426);
        return stub.fetch(new Request('https://room/ws', request));
      }
    }

    return json({ error: 'Not found.' }, 404);
  },
};
