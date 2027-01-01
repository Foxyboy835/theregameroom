// One Durable Object per room code. It stores the room's data, keeps the
// players' live connections (WebSockets) and sends each person their own
// view whenever something changes. All game rules live in src/core.

import { DurableObject } from 'cloudflare:workers';
import { RoomCore, createRoom } from './core/room.js';

const IDLE_CLEANUP_MS = 24 * 60 * 60_000; // rooms with nobody around for a day are deleted
const MAX_MESSAGE_BYTES = 4096;
const MAX_MESSAGES_PER_10S = 40;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = null;
    ctx.blockConcurrencyWhile(async () => {
      const data = await ctx.storage.get('room');
      if (data) this.core = new RoomCore(data);
    });
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      if (this.core) return Response.json({ error: 'taken' }, { status: 409 });
      const body = await request.json();
      const made = await createRoom(body.code, body.settings || {}, body.hostName);
      this.core = new RoomCore(made.data);
      this.core.data.lastActive = Date.now();
      await this.save();
      await this.scheduleAlarm();
      await this.maybeReport();
      return Response.json({ code: body.code, hostPin: made.hostPin, hostToken: made.hostToken, startsAt: made.data.settings.startsAt });
    }

    if (url.pathname === '/info') {
      if (!this.core) return Response.json({ exists: false });
      const d = this.core.data;
      return Response.json({ exists: true, eventName: d.settings.eventName, game: d.settings.game, locked: d.locked, phase: d.phase });
    }

    // Housekeeping (only reachable through the worker's admin routes).
    if (url.pathname === '/admin/info') {
      if (!this.core) return Response.json({ exists: false }, { status: 404 });
      return Response.json(this.core.adminView());
    }
    if (url.pathname === '/admin/action' && request.method === 'POST') {
      if (!this.core) return Response.json({ error: 'No such room.' }, { status: 404 });
      const res = await this.core.adminAction(await request.json());
      if (!res.ok) return Response.json({ error: res.error }, { status: 400 });
      if (res.kick) this.kick(res.kick);
      if (res.changed) await this.afterChange();
      return Response.json({ ok: true, pin: res.pin });
    }

    if (url.pathname === '/ws' || url.pathname.endsWith('/ws')) {
      if (!this.core) return new Response('No room with that code', { status: 404 });
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      try {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ pid: null, windowStart: Date.now(), count: 0 });
        // Nothing is sent yet: the page says "hello" once it's connected and
        // gets the room's state back (the pattern Cloudflare's examples use).
        return new Response(null, { status: 101, webSocket: client });
      } catch (err) {
        console.error('room ws accept failed', this.core?.data?.code, err?.stack || err);
        return new Response('Could not open a connection: ' + (err?.message || err), { status: 500 });
      }
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws, raw) {
    try {
      await this.onMessage(ws, raw);
    } catch (err) {
      // Log it (Cloudflare → Logs) and tell the page, instead of dropping the connection.
      console.error('room message failed', this.core?.data?.code, err?.stack || err);
      try { ws.send(JSON.stringify({ t: 'error', message: 'Something went wrong on the server. Please try again.', detail: String(err?.message || err).slice(0, 200) })); } catch { /* closed */ }
    }
  }

  async onMessage(ws, raw) {
    if (!this.core) return ws.close(1011, 'Room closed');
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return;
    const att = ws.deserializeAttachment() || { pid: null, windowStart: Date.now(), count: 0 };

    // Simple flood protection per connection.
    const now = Date.now();
    if (now - att.windowStart > 10_000) { att.windowStart = now; att.count = 0; }
    att.count += 1;
    if (att.count > MAX_MESSAGES_PER_10S) {
      ws.serializeAttachment(att);
      return ws.send(JSON.stringify({ t: 'error', message: 'Slow down a little!' }));
    }

    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg?.t === 'ping') { ws.serializeAttachment(att); return ws.send('{"t":"pong"}'); }
    if (msg?.t === 'hello') { ws.serializeAttachment(att); return ws.send(JSON.stringify(this.core.viewFor(att.pid || null))); }

    const res = await this.core.handle(att.pid, msg, now);

    if (res.bind && res.bind !== att.pid) {
      const previous = att.pid;
      att.pid = res.bind;
      this.core.setConnected(res.bind, true, now);
      if (previous && !this.hasSocketFor(previous, ws)) this.core.setConnected(previous, false, now);
    }
    ws.serializeAttachment(att);

    if (res.reply) ws.send(JSON.stringify(res.reply));
    if (res.kick) this.kick(res.kick);
    if (res.changed) await this.afterChange();
  }

  kick(pid) {
    for (const s of this.ctx.getWebSockets()) {
      if (s.deserializeAttachment()?.pid === pid) {
        s.send(JSON.stringify({ t: 'removed' }));
        s.close(4001, 'Removed');
      }
    }
  }

  async webSocketClose(ws) { await this.dropSocket(ws); }

  async webSocketError(ws) { await this.dropSocket(ws); }

  async dropSocket(ws) {
    if (!this.core) return;
    const pid = ws.deserializeAttachment()?.pid;
    if (pid && !this.hasSocketFor(pid, ws)) {
      this.core.setConnected(pid, false, Date.now());
      await this.afterChange();
    }
  }

  hasSocketFor(pid, except) {
    return this.ctx.getWebSockets().some((s) => s !== except && s.readyState === 1 && s.deserializeAttachment()?.pid === pid);
  }

  async alarm() {
    if (!this.core) return;
    const now = Date.now();
    const lastActive = this.core.data.lastActive || this.core.data.createdAt;
    if (this.ctx.getWebSockets().length === 0 && now >= this.cleanupAt() && now - lastActive > IDLE_CLEANUP_MS) {
      const code = this.core.data.code;
      this.core = null;
      await this.ctx.storage.deleteAll();
      await this.report(code, null);
      return;
    }
    if (this.core.tick(now)) await this.afterChange();
    else await this.scheduleAlarm();
  }

  async afterChange() {
    this.core.data.lastActive = Date.now();
    await this.save();
    this.broadcast();
    await this.scheduleAlarm();
    await this.maybeReport();
  }

  // Tell the site-wide list about this room when something it shows changes
  // (and at least every 10 minutes while active).
  async maybeReport() {
    const info = this.core.summary();
    const { lastActive, ...shape } = info;
    const sig = JSON.stringify(shape);
    const now = Date.now();
    if (sig === this.lastReportSig && now - (this.lastReportAt || 0) < 10 * 60_000) return;
    this.lastReportSig = sig;
    this.lastReportAt = now;
    await this.report(info.code, info);
  }

  async report(code, info) {
    if (!this.env?.DIRECTORY) return;
    try {
      const dir = this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName('site'));
      await dir.fetch('https://directory/report', { method: 'POST', body: JSON.stringify({ code, info }) });
    } catch { /* the list is a convenience; never break the room for it */ }
  }

  // Rooms are deleted a day after the last activity, or for scheduled
  // events, no sooner than a day after the planned start.
  cleanupAt() {
    const d = this.core.data;
    const idle = (d.lastActive || d.createdAt || Date.now()) + IDLE_CLEANUP_MS;
    return d.settings.startsAt && d.phase === 'lobby' ? Math.max(idle, d.settings.startsAt + IDLE_CLEANUP_MS) : idle;
  }

  async save() {
    await this.ctx.storage.put('room', this.core.data);
  }

  broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify(this.core.viewFor(ws.deserializeAttachment()?.pid || null)));
      } catch { /* socket already closing */ }
    }
  }

  async scheduleAlarm() {
    const turn = this.core.nextAlarm();
    const cleanup = this.cleanupAt();
    await this.ctx.storage.setAlarm(turn ? Math.min(turn, cleanup) : cleanup);
  }
}
