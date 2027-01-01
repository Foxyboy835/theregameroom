// Housekeeping: the admin page. Sign in with Discord, then see every room,
// reset host PINs, lock, announce, end events and remove players.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};
const PHASE = { lobby: 'In lobby', round: 'Playing', between: 'Between rounds', finished: 'Ended' };

const st = { me: null, rooms: [], filter: 'live', q: '', open: null, detail: null, newPin: null, error: '', site: { banner: null }, timer: null };

async function api(path, body) {
  const res = await fetch('/api/admin' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tgr' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; e.data = data; throw e; }
  return data;
}

export async function renderHousekeeping(app, toast) {
  clearInterval(st.timer);
  app.innerHTML = '<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a></div><p class="muted">Loading Housekeeping…</p></div>';
  try {
    st.me = await api('/me');
  } catch (e) {
    return signIn(app, e);
  }
  await refresh(app, toast);
  st.timer = setInterval(() => { if (location.hash.startsWith('#/housekeeping') && !document.hidden) refresh(app, toast, true); else if (!location.hash.startsWith('#/housekeeping')) clearInterval(st.timer); }, 15000);
}

function signIn(app, e) {
  const setup = e.data?.setup;
  app.innerHTML = `<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a></div>
    <div class="glow" style="max-width:520px;margin:40px auto"><div class="panel stack" style="text-align:center">
      <span class="chip" style="align-self:center;background:var(--violet)">HOUSEKEEPING</span>
      <h1 style="font-size:34px">Admin sign-in</h1>
      ${setup ? '<p class="muted">Housekeeping isn\'t set up yet. Add the Discord settings in Cloudflare (see the README), then come back.</p>'
        : '<p class="muted">Sign in with the Discord account on the Housekeeping list.</p><a class="btn big" style="background:#5865F2;color:#fff" href="/api/admin/login">Sign in with Discord</a>'}
    </div></div></div>`;
}

async function refresh(app, toast, quiet = false) {
  try {
    const [list, site] = await Promise.all([api('/rooms'), fetch('/api/site').then((r) => r.json())]);
    st.rooms = list.rooms;
    st.site = site;
    if (st.open) st.detail = await api('/rooms/' + st.open).catch(() => null);
    render(app, toast);
  } catch (e) {
    if (e.status === 401) return signIn(app, e);
    if (!quiet) toast(e.message, true);
  }
}

function render(app, toast) {
  const rooms = st.rooms.filter((r) => {
    if (st.filter === 'live' && r.phase === 'finished') return false;
    if (st.filter === 'ended' && r.phase !== 'finished') return false;
    const q = st.q.trim().toLowerCase();
    return !q || r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.host.toLowerCase().includes(q);
  });
  const live = st.rooms.filter((r) => r.phase !== 'finished');
  const online = live.reduce((n, r) => n + (r.online || 0), 0);
  const stat = (label, value, grad) => `<div style="border-radius:24px;padding:16px 18px;background:${grad}"><div style="font-size:13px;opacity:.9">${label}</div><div style="font-family:var(--display);font-weight:800;font-size:34px;line-height:1.1">${value}</div></div>`;
  const input = app.querySelector('#hk-q');
  const hadFocus = document.activeElement === input;
  app.innerHTML = `<div class="wrap">
    <div class="topbar">
      <div class="row"><a class="logo" href="#/">ThereGameroom</a><span class="chip" style="background:var(--violet)">HOUSEKEEPING</span></div>
      <div class="row"><span class="chip" style="background:#5865F2;color:#fff">${esc(st.me.name)} · Discord</span><button class="btn ghost" data-hk="logout">Sign out</button></div>
    </div>
    <div class="grid" style="--min:190px">
      ${stat('Live events', live.length, 'var(--teal)')}
      ${stat('People online', online, 'var(--blue)')}
      ${stat('Players in live events', live.reduce((n, r) => n + r.players, 0), 'var(--violet)')}
      ${stat('Scheduled ahead', live.filter((r) => r.phase === 'lobby' && r.startsAt > Date.now()).length, 'var(--pink)')}
    </div>
    <div class="row" style="align-items:flex-start;gap:20px;margin-top:20px">
      <section class="panel" style="flex:999 1 620px;min-width:0">
        <div class="row" style="justify-content:space-between;margin-bottom:14px">
          <h2 style="font-size:24px">Events</h2>
          <div class="row" style="gap:8px">
            <label class="sr" for="hk-q">Find an event</label>
            <input id="hk-q" class="input" style="height:44px;width:230px" placeholder="Code, event or host" value="${esc(st.q)}">
            ${['live', 'ended', 'all'].map((f) => `<button class="btn ${st.filter === f ? 'violet' : ''}" data-hk="filter" data-f="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join('')}
          </div>
        </div>
        <div style="overflow-x:auto"><div class="stack" style="gap:8px;min-width:620px">
          ${rooms.length ? rooms.map((r) => `<button class="list-row" style="width:100%;border:2px solid ${st.open === r.code ? '#C04DFF' : 'transparent'};text-align:left;cursor:pointer;color:inherit" data-hk="open" data-code="${esc(r.code)}">
            <span style="width:70px;letter-spacing:2px;color:#3FE0D0">${esc(r.code)}</span>
            <span style="flex:2;min-width:0">${esc(r.name)}<br><span class="muted" style="font-size:12px">${esc(r.gameName)} · host ${esc(r.host)}</span></span>
            <span style="width:120px"><span class="tag" style="${r.phase === 'finished' ? '' : 'background:#3FE0D0;color:#06201E'}">${r.phase === 'lobby' && r.startsAt > Date.now() ? 'Scheduled' : PHASE[r.phase]}${r.phase === 'round' ? ' ' + r.round : ''}</span>${r.phase === 'lobby' && r.startsAt > Date.now() ? `<br><span class="muted" style="font-size:11px">${new Date(r.startsAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>` : ''}</span>
            <span style="width:110px;font-size:13px">${r.players} player${r.players === 1 ? '' : 's'}<br><span class="muted">${r.online} online</span></span>
            <span style="width:90px;font-size:12px" class="muted">${ago(r.lastActive)}</span>
            <span style="width:70px;font-size:12px">${r.locked ? 'Locked' : r.listed ? 'Listed' : ''}</span>
          </button>`).join('') : '<p class="muted">No events match.</p>'}
        </div></div>
      </section>
      <aside class="stack" style="flex:1 1 320px">
        ${st.open ? detailPanel() : '<section class="panel"><p class="muted">Pick an event to see its players and manage it.</p></section>'}
        <section class="panel stack" style="gap:10px">
          <h2 style="font-size:20px">Site banner</h2>
          <p class="muted" style="font-size:13px">Shows at the top of every page for everyone.</p>
          <form class="stack" style="gap:8px" data-hk-form="banner">
            <input class="input" name="banner" maxlength="200" value="${esc(st.site.banner || '')}" placeholder="e.g. New game: Retro Bowling!">
            <div class="row"><button class="btn gold">Save banner</button>${st.site.banner ? '<button type="button" class="btn ghost" data-hk="clearBanner">Clear</button>' : ''}</div>
          </form>
        </section>
      </aside>
    </div>
  </div>
  ${st.newPin ? `<div class="overlay"><div class="dialog glow"><div class="panel stack" style="text-align:center">
    <h2 style="font-size:26px">New host PIN for ${esc(st.newPin.code)}</h2>
    <div class="bigpin">${esc(st.newPin.pin.replace(/(\d{3})(\d{3})/, '$1 $2'))}</div>
    <p class="muted">Send this to the host privately. Their old PIN no longer works. This is the only time it's shown.</p>
    <button class="btn primary big" data-hk="closePin">Done</button></div></div></div>` : ''}`;
  if (hadFocus) { const i = app.querySelector('#hk-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  wire(app, toast);
}

function detailPanel() {
  const d = st.detail;
  if (!d || !d.summary) return '<section class="panel"><p class="muted">Loading…</p></section>';
  const s = d.summary;
  const ended = s.phase === 'finished';
  return `<section class="glow"><div class="panel stack" style="gap:12px">
    <div class="row" style="justify-content:space-between"><h2 style="font-size:22px">${esc(s.name)}</h2><span class="chip code">${esc(s.code)}</span></div>
    <div class="muted" style="font-size:13px">${esc(s.gameName)} · ${s.format === 'elim' ? 'Elimination' : 'Points'} · ${PHASE[s.phase]} · made ${ago(s.createdAt)}</div>
    <div class="row">
      <button class="btn" data-hk="act" data-t="resetHostPin">Reset host PIN</button>
      ${ended ? '' : `<button class="btn ${s.locked ? 'gold' : ''}" data-hk="act" data-t="${s.locked ? 'unlock' : 'lock'}">${s.locked ? 'Unlock' : 'Lock'}</button>`}
      <a class="btn ghost" href="#/r/${esc(s.code)}">Open room</a>
      ${ended ? '' : '<button class="btn danger" data-hk="act" data-t="end">End event</button>'}
    </div>
    ${ended ? '' : `<form class="row" style="gap:8px" data-hk-form="announce"><input class="input" name="text" maxlength="160" style="flex:1;height:44px" placeholder="Announce to this room" value="${esc(d.announcement?.text || '')}"><button class="btn gold">Send</button></form>`}
    <h3 style="font-size:18px;margin-top:4px">Players (${d.players.filter((p) => p.status !== 'removed').length})</h3>
    <div class="stack" style="gap:6px;max-height:260px;overflow:auto">
      ${d.players.filter((p) => p.status !== 'removed').map((p) => `<div class="row" style="gap:8px;font-size:14px"><span style="width:10px;height:10px;border-radius:99px;background:${p.connected ? '#8ED82B' : '#7F88A8'}"></span><span style="flex:1">${esc(p.name)}${p.isHost ? ' <span class="tag">HOST</span>' : ''}</span><span class="muted" style="font-size:12px">${esc(p.status)}${p.score ? ' · ' + p.score + ' pts' : ''}</span>${p.isHost || ended ? '' : `<button class="btn ghost" style="min-height:32px;padding:0 10px;font-size:12px" data-hk="remove" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Remove</button>`}</div>`).join('')}
    </div>
    <h3 style="font-size:18px">Activity</h3>
    <div class="stack" style="gap:4px;max-height:220px;overflow:auto;font-size:13px;color:#C9D0EA">${d.activity.slice().reverse().map((a) => `<div><span class="muted">${ago(a.at)}</span> · ${esc(a.text)}</div>`).join('')}</div>
  </div></section>`;
}

function wire(app, toast) {
  const q = app.querySelector('#hk-q');
  q?.addEventListener('input', () => { st.q = q.value; render(app, toast); });
  app.querySelectorAll('[data-hk]').forEach((el) => el.addEventListener('click', async () => {
    const d = el.dataset;
    try {
      if (d.hk === 'filter') { st.filter = d.f; render(app, toast); }
      else if (d.hk === 'open') { st.open = d.code; st.detail = null; render(app, toast); st.detail = await api('/rooms/' + d.code); render(app, toast); }
      else if (d.hk === 'act') {
        const msgs = { end: 'End this event for everyone now?', resetHostPin: 'Make a new host PIN? The old one will stop working.' };
        if (msgs[d.t] && !confirm(msgs[d.t])) return;
        const out = await api(`/rooms/${st.open}/action`, { t: d.t });
        if (out.pin) st.newPin = { code: st.open, pin: out.pin };
        await refresh(app, toast);
      } else if (d.hk === 'remove') {
        if (!confirm(`Remove ${d.name} from this room?`)) return;
        await api(`/rooms/${st.open}/action`, { t: 'remove', id: d.id });
        await refresh(app, toast);
      } else if (d.hk === 'closePin') { st.newPin = null; render(app, toast); }
      else if (d.hk === 'clearBanner') { await api('/site', { banner: '' }); toast('Banner cleared'); await refresh(app, toast); }
      else if (d.hk === 'logout') { await api('/logout', {}).catch(() => {}); location.hash = '#/'; }
    } catch (e) { toast(e.message, true); }
  }));
  app.querySelectorAll('[data-hk-form]').forEach((form) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    try {
      if (form.dataset.hkForm === 'banner') { await api('/site', { banner: data.get('banner') }); toast('Banner saved'); }
      else { await api(`/rooms/${st.open}/action`, { t: 'announce', text: data.get('text') }); toast('Announcement sent'); }
      await refresh(app, toast);
    } catch (err) { toast(err.message, true); }
  }));
}
