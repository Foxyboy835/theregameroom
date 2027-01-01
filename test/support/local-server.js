// A small stand-in for Cloudflare so the whole site can be tried locally
// without installing anything: `node test/support/local-server.js`
// then open http://localhost:8787. It serves /public and runs each room's
// Durable Object code in memory. (Cloudflare's own `npm run dev` does the
// same job once wrangler is installed.)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';

register(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'hooks.js')));
const { Room } = await import('../../src/room-do.js');
const { makeRoomCode } = await import('../../src/core/util.js');

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const rooms = new Map();

function makeCtx() {
  const store = new Map();
  const sockets = [];
  let timer = null;
  const ctx = {
    storage: {
      get: async (k) => structuredClone(store.get(k)),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      deleteAll: async () => store.clear(),
      setAlarm: async (t) => { clearTimeout(timer); timer = setTimeout(() => ctx.room.alarm(), Math.max(0, Math.min(t - Date.now(), 2 ** 31 - 1))); },
    },
    blockConcurrencyWhile: async (fn) => fn(),
    acceptWebSocket: (ws) => sockets.push(ws),
    getWebSockets: () => sockets.filter((s) => s.readyState === 1),
  };
  return ctx;
}

async function getRoom(code, create = false) {
  if (!rooms.has(code) && create) {
    const ctx = makeCtx();
    const room = new Room(ctx, {});
    ctx.room = room;
    await new Promise((r) => setTimeout(r, 0));
    rooms.set(code, room);
  }
  return rooms.get(code);
}

// ---- minimal WebSocket server (text frames only) ----
function wsWrap(socket) {
  let att = null;
  const w = {
    readyState: 1,
    send(text) {
      if (w.readyState !== 1) return;
      const data = Buffer.from(text);
      let head;
      if (data.length < 126) head = Buffer.from([0x81, data.length]);
      else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2); }
      else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
      socket.write(Buffer.concat([head, data]));
    },
    close(code = 1000) {
      if (w.readyState !== 1) return;
      w.readyState = 3;
      const b = Buffer.alloc(4); b[0] = 0x88; b[1] = 2; b.writeUInt16BE(code, 2);
      try { socket.end(b); } catch { /* gone */ }
    },
    serializeAttachment(a) { att = structuredClone(a); },
    deserializeAttachment() { return structuredClone(att); },
  };
  return w;
}

function readFrames(buf, onText, onClose) {
  let offset = 0;
  while (buf.length - offset >= 2) {
    const op = buf[offset] & 0x0f;
    let len = buf[offset + 1] & 0x7f;
    let p = offset + 2;
    if (len === 126) { if (buf.length < p + 2) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (buf.length < p + 8) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    if (buf.length < p + 4 + len) break;
    const mask = buf.subarray(p, p + 4);
    const data = Buffer.from(buf.subarray(p + 4, p + 4 + len));
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    if (op === 1) onText(data.toString());
    if (op === 8) onClose();
    offset = p + 4 + len;
  }
  return buf.subarray(offset);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'api') {
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (parts[1] === 'rooms' && parts.length === 2 && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const parsed = JSON.parse(body || '{}');
      const code = makeRoomCode();
      const room = await getRoom(code, true);
      const r = await room.fetch(new Request('https://room/init', { method: 'POST', body: JSON.stringify({ code, hostName: parsed.hostName, settings: parsed.settings }) }));
      return send(r.status, await r.json());
    }
    if (parts[1] === 'rooms' && parts.length === 3) {
      const room = await getRoom(parts[2].toUpperCase());
      return send(200, room ? await (await room.fetch(new Request('https://room/info'))).json() : { exists: false });
    }
    return send(404, { error: 'Not found.' });
  }
  let file = path.join(PUBLIC, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) file = path.join(PUBLIC, 'index.html');
  try {
    const data = await readFile(url.pathname === '/' ? path.join(PUBLIC, 'index.html') : file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/html' });
    res.end(data);
  } catch {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(await readFile(path.join(PUBLIC, 'index.html')));
  }
});

server.on('upgrade', async (req, socket) => {
  const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
  const room = parts[3] === 'ws' ? await getRoom(String(parts[2]).toUpperCase()) : null;
  if (!room || !room.core) { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const ws = wsWrap(socket);
  room.ctx.acceptWebSocket(ws);
  ws.serializeAttachment({ pid: null, windowStart: Date.now(), count: 0 });
  ws.send(JSON.stringify(room.core.viewFor(null)));
  let pending = Buffer.alloc(0);
  let queue = Promise.resolve();
  const closed = () => { if (ws.readyState === 3 && ws.gone) return; ws.readyState = 3; ws.gone = true; queue = queue.then(() => room.webSocketClose(ws)); };
  socket.on('data', (chunk) => {
    pending = readFrames(Buffer.concat([pending, chunk]), (text) => { queue = queue.then(() => room.webSocketMessage(ws, text)); }, closed);
  });
  socket.on('close', closed);
  socket.on('error', closed);
});

const port = Number(process.env.PORT || 8787);
server.listen(port, () => console.log(`ThereGameroom running at http://localhost:${port}`));
