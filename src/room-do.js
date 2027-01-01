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
      await this.save();
      return Response.json({ code: body.code, hostPin: made.hostPin, hostToken: made.hostToken });
    }

    if (url.pathname === '/info') {
      if (!this.core) return Response.json({ exists: false });
      const d = this.core.data;
      return Response.json({ exists: true, eventName: d.settings.eventName, game: d.settings.game, locked: d.locked, phase: d.phase });
    }

    if (url.pathname === '/ws') {
      if (!this.core) return new Response('No room with that code', { status: 404 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ pid: null, windowStart: Date.now(), count: 0 });
      server.send(JSON.stringify(this.core.viewFor(null)));
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws, raw) {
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

    const res = await this.core.handle(att.pid, msg, now);

    if (res.bind && res.bind !== att.pid) {
      const previous = att.pid;
      att.pid = res.bind;
      this.core.setConnected(res.bind, true, now);
      if (previous && !this.hasSocketFor(previous, ws)) this.core.setConnected(previous, false, now);
    }
    ws.serializeAttachment(att);

    if (res.reply) ws.send(JSON.stringify(res.reply));
    if (res.kick) {
      for (const s of this.ctx.getWebSockets()) {
        if (s.deserializeAttachment()?.pid === res.kick) {
          s.send(JSON.stringify({ t: 'removed' }));
          s.close(4001, 'Removed by host');
        }
      }
    }
    if (res.changed) await this.afterChange();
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
    if (this.ctx.getWebSockets().length === 0 && now - lastActive > IDLE_CLEANUP_MS) {
      this.core = null;
      await this.ctx.storage.deleteAll();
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
    const cleanup = (this.core.data.lastActive || Date.now()) + IDLE_CLEANUP_MS;
    await this.ctx.storage.setAlarm(turn ? Math.min(turn, cleanup) : cleanup);
  }
}
