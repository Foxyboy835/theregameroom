// One Durable Object for the whole site: a list of rooms (each room reports
// a short summary when it changes) and the site-wide banner.
// Used by Housekeeping and the "Open events" page.

import { DurableObject } from 'cloudflare:workers';

const FORGET_AFTER_MS = 2 * 24 * 60 * 60_000;

export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = {};
    this.site = { banner: null };
    ctx.blockConcurrencyWhile(async () => {
      this.rooms = (await ctx.storage.get('rooms')) || {};
      this.site = (await ctx.storage.get('site')) || { banner: null };
    });
  }

  prune(now = Date.now()) {
    let changed = false;
    for (const [code, r] of Object.entries(this.rooms)) {
      if (now - (r.lastActive || 0) > FORGET_AFTER_MS) { delete this.rooms[code]; changed = true; }
    }
    return changed;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/report' && request.method === 'POST') {
      const { code, info } = await request.json();
      if (typeof code !== 'string') return new Response('bad', { status: 400 });
      if (info) this.rooms[code] = info; else delete this.rooms[code];
      this.prune();
      await this.ctx.storage.put('rooms', this.rooms);
      return new Response('ok');
    }
    if (url.pathname === '/list') {
      if (this.prune()) await this.ctx.storage.put('rooms', this.rooms);
      const rooms = Object.values(this.rooms).sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
      return Response.json({ rooms });
    }
    if (url.pathname === '/public') {
      const rooms = Object.values(this.rooms)
        .filter((r) => r.listed && r.phase !== 'finished' && !r.locked && !r.wrapping)
        .sort((a, b) => (b.online || 0) - (a.online || 0))
        .map(({ code, name, host, gameName, format, phase, round, players, lateJoin }) => ({ code, name, host, gameName, format, phase, round, players, lateJoin }));
      return Response.json({ rooms });
    }
    if (url.pathname === '/site') {
      if (request.method === 'POST') {
        const body = await request.json();
        const text = typeof body.banner === 'string' ? body.banner.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
        this.site = { banner: text || null };
        await this.ctx.storage.put('site', this.site);
      }
      return Response.json(this.site);
    }
    return new Response('Not found', { status: 404 });
  }
}
