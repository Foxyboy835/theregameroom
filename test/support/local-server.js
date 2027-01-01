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
const { default: worker, Room, Directory } = await import('../../src/worker.js');

const port = Number(process.env.PORT || 8787);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
// Fake Cloudflare settings. For trying Housekeeping locally, set
// LOCAL_ADMIN_ID to a Discord id; the test signs a session cookie itself.
const env = {
  DISCORD_CLIENT_ID: 'local', DISCORD_CLIENT_SECRET: 'local',
  SESSION_SECRET: process.env.SESSION_SECRET || 'local-session-secret',
  ADMIN_DISCORD_IDS: process.env.LOCAL_ADMIN_ID || '',
};

function makeCtx() {
  const store = new Map();
  const sockets = [];
  let timer = null;
  const ctx = {
    storage: {
      get: async (k) => structuredClone(store.get(k)),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      deleteAll: async () => store.clear(),
      setAlarm: async (t) => { clearTimeout(timer); timer = setTimeout(() => ctx.obj.alarm?.(), Math.max(0, Math.min(t - Date.now(), 2 ** 31 - 1))); },
    },
    blockConcurrencyWhile: async (fn) => fn(),
    acceptWebSocket: (ws) => sockets.push(ws),
    getWebSockets: () => sockets.filter((s) => s.readyState === 1),
  };
  return ctx;
}

function namespace(Cls) {
  const objs = new Map();
  return {
    objs,
    idFromName: (n) => n,
    get(id) {
      if (!objs.has(id)) {
        const ctx = makeCtx();
        const obj = new Cls(ctx, env);
        ctx.obj = obj;
        const real = obj.fetch.bind(obj);
        obj.fetch = (input, init) => real(input instanceof Request && !init ? input : new Request(input, init));
        objs.set(id, obj);
      }
      return objs.get(id);
    },
  };
}
env.ROOMS = namespace(Room);
env.DIRECTORY = namespace(Directory);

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
    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') { body = ''; for await (const chunk of req) body += chunk; }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    const r = await worker.fetch(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body }), env);
    const out = {};
    r.headers.forEach((v, k) => { out[k] = v; });
    const cookies = r.headers.getSetCookie?.() || [];
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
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
  const code = String(parts[2] || '').toUpperCase();
  const room = parts[3] === 'ws' && env.ROOMS.objs.has(code) ? env.ROOMS.get(code) : null;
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

server.listen(port, () => console.log(`ThereGameroom running at http://localhost:${port}`));
