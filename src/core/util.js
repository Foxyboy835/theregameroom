// Small helpers shared by the server code. Uses the Web Crypto API,
// which exists both in Cloudflare Workers and in Node 20+ (for tests).

// Room codes skip letters and digits that look alike (0/O, 1/I/L, 5/S, 8/B).
const CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXYZ234679';

export function randomInt(max) {
  // Unbiased random integer in [0, max).
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}

export function makeRoomCode(length = 4) {
  let s = '';
  for (let i = 0; i < length; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function isValidRoomCode(code) {
  return typeof code === 'string' && /^[A-Z0-9]{4}$/.test(code);
}

export function makePin(digits) {
  let s = '';
  for (let i = 0; i < digits; i++) s += String(randomInt(10));
  return s;
}

export function makeToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function makeId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// PINs and tokens are never stored as-is, only as salted hashes.
// PBKDF2 makes each guess slow; attempt limits in the room stop guessing.
export async function hashSecret(secret, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(secret)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 20000 }, key, 256);
  return toHex(bits);
}

// Tokens are long and random, so a single fast hash is enough.
export async function hashToken(token) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(String(token))));
}

export function shuffle(arr, rand = randomInt) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Player names: trimmed, single spaces, 1–20 characters, no control characters.
export function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return s.length ? s : null;
}

export function sameName(a, b) {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}
