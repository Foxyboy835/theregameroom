// Housekeeping sign-in with Discord.
//
// Settings (Cloudflare → theregameroom → Settings → Variables and Secrets):
//   DISCORD_CLIENT_ID      from the Discord Developer Portal (plain text)
//   DISCORD_CLIENT_SECRET  from the Discord Developer Portal (Secret)
//   ADMIN_DISCORD_IDS      Discord user IDs allowed in, comma separated
//   SESSION_SECRET         any long random text (Secret)
//
// After Discord says who you are, the site gives your browser a signed
// cookie that lasts 7 days. The cookie can't be forged without SESSION_SECRET.

const enc = new TextEncoder();
const SESSION_DAYS = 7;
export const COOKIE = 'tgr_admin';
export const STATE_COOKIE = 'tgr_oauth_state';

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return crypto.subtle.sign('HMAC', key, enc.encode(data));
}

export async function signSession(secret, payload, now = Date.now()) {
  const body = b64url(enc.encode(JSON.stringify({ ...payload, exp: now + SESSION_DAYS * 86_400_000 })));
  return `${body}.${b64url(await hmac(secret, body))}`;
}

export async function readSession(secret, token, now = Date.now()) {
  if (!secret || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', key, fromB64url(sig), enc.encode(body)); } catch { ok = false; }
  if (!ok) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return data.exp > now ? data : null;
  } catch { return null; }
}

export function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function cookie(name, value, { maxAge, path = '/' } = {}) {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; Secure; SameSite=Lax${maxAge != null ? `; Max-Age=${maxAge}` : ''}`;
}

export const adminIds = (env) => String(env.ADMIN_DISCORD_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);

export function configured(env) {
  return !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.SESSION_SECRET && adminIds(env).length);
}

export function authorizeUrl(env, origin, state) {
  const p = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    redirect_uri: `${origin}/api/admin/callback`,
    response_type: 'code',
    scope: 'identify',
    state,
    prompt: 'none',
  });
  return `https://discord.com/oauth2/authorize?${p}`;
}

// Swaps Discord's one-time code for the user's Discord id and name.
export async function discordUser(env, origin, code, fetchFn = fetch) {
  const tokenRes = await fetchFn('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${origin}/api/admin/callback`,
    }),
  });
  if (!tokenRes.ok) return null;
  const { access_token: accessToken } = await tokenRes.json();
  const meRes = await fetchFn('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!meRes.ok) return null;
  const me = await meRes.json();
  return { id: String(me.id), name: me.global_name || me.username || 'Admin' };
}
