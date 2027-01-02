// ThereGameroom website. Plain JavaScript, no build step.
// Screens: home, host setup, join, and the room (lobby, table, waiting room,
// host dashboard, results). The room talks to the server over a WebSocket.

import { HOW_TO, cardSVG, backSrc, BACK_COLORS, GAME_LIST, icon } from './ui-parts.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RANK_ORDER = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const rankOf = (card) => card.slice(0, -1);
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

// Scheduled start times, shown in each person's own time zone.
function when(ms) {
  const d = new Date(ms);
  const days = (d - new Date()) / 86400000;
  const opts = days > 6 ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } : { weekday: 'long', hour: 'numeric', minute: '2-digit' };
  return d.toLocaleString([], opts);
}
function countdown(ms) {
  let s = Math.max(0, Math.round((ms - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60);
  if (d) return `${d} day${d === 1 ? '' : 's'} ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return 'any moment now';
}
function calendarFile(code, name, startsAt) {
  const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const link = `${location.origin}/#/r/${code}`;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ThereGameroom//EN', 'BEGIN:VEVENT', `UID:${code}-${startsAt}@theregameroom`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(startsAt)}`, `DTEND:${stamp(startsAt + 2 * 3600000)}`,
    `SUMMARY:${name.replace(/[,;\\]/g, ' ')} (ThereGameroom)`, `DESCRIPTION:Join with room code ${code}: ${link}`, `URL:${link}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = `${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'game-night'}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- saved things on this device ----------
const store = {
  get(code) { try { return JSON.parse(localStorage.getItem('tgr:' + code)) || {}; } catch { return {}; } },
  set(code, patch) { try { localStorage.setItem('tgr:' + code, JSON.stringify({ ...store.get(code), ...patch })); } catch { /* private mode */ } },
  clear(code) { try { localStorage.removeItem('tgr:' + code); } catch { /* ignore */ } },
};

// ---------- small helpers ----------
let toastTimer;
function toast(text, bad = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3200);
}

let audio;
function beep(kind = 'turn') {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'seat' ? [523, 659, 784] : kind === 'win' ? [523, 659, 784, 1047] : [660, 880];
    notes.forEach((f, i) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      o.type = 'triangle';
      g.gain.setValueAtTime(0.0001, audio.currentTime + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.2, audio.currentTime + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + i * 0.12 + 0.25);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + i * 0.12);
      o.stop(audio.currentTime + i * 0.12 + 0.3);
    });
  } catch { /* sound not available */ }
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not allowed right now */ }
}

function avatar(p, size = 40) {
  if (!p) return '';
  return `<span class="avatar${p.connected === false ? ' away' : ''}" style="--c:${esc(p.color)};--s:${size}px" aria-hidden="true">${esc(p.name[0]?.toUpperCase())}${p.connected !== undefined ? '<span class="dot"></span>' : ''}</span>`;
}

function confetti() {
  const box = document.createElement('div');
  box.className = 'confetti';
  const colors = ['#3FE0D0', '#2F8CFF', '#FF4D8D', '#FFB547', '#8ED82B', '#C04DFF'];
  for (let i = 0; i < 80; i++) {
    const c = document.createElement('i');
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDelay = Math.random() * 0.8 + 's';
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3500);
}

// A deck shuffling while something is being set up.
function shuffleScreen(title, lines = []) {
  const back = backSrc(hostForm?.cardBack || 'classic');
  return `<div class="shuffle-screen" role="status" aria-live="polite">
    <div class="deck" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map((i) => `<img src="${back}" alt="" style="--i:${i}">`).join('')}</div>
    <h1 class="shuffle-title">${esc(title)}</h1>
    ${lines.length ? `<p class="shuffle-line muted" data-lines='${esc(JSON.stringify(lines))}'>${esc(lines[0])}</p>` : ''}
  </div>`;
}
function cycleLines(ms = 1600) {
  const el = app.querySelector('[data-lines]');
  if (!el) return () => {};
  const lines = JSON.parse(el.dataset.lines);
  let i = 0;
  const t = setInterval(() => { i = (i + 1) % lines.length; el.textContent = lines[i]; }, ms);
  return () => clearInterval(t);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- routing ----------
// #/            home
// #/host        set up an event
// #/join        join with a code
// #/r/KQ7M      a room
function route() {
  const [path, query] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  const params = new URLSearchParams(query || '');
  if (parts[0] !== 'r' && room) { room.close(); room = null; }
  keepAwake(false);
  if (parts[0] === 'housekeeping') { document.title = 'Housekeeping · ThereGameroom'; return import('./housekeeping.js').then((m) => m.renderHousekeeping(app, toast)); }
  if (parts[0] === 'events') return renderEvents();
  if (parts[0] === 'host') return renderHost();
  if (parts[0] === 'join') return renderJoin(params.get('code') || '');
  if (parts[0] === 'r' && parts[1]) return openRoom(parts[1].toUpperCase());
  return renderHome();
}
window.addEventListener('hashchange', route);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.help) { ui.help = false; renderRoom(); } });

// Site-wide banner set in Housekeeping.
fetch('/api/site').then((r) => r.json()).then(({ banner }) => {
  if (!banner) return;
  const el = document.createElement('div');
  el.className = 'announce';
  el.style.background = 'linear-gradient(100deg,#3FE0D0,#2F8CFF)';
  el.style.position = 'relative';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="tagline">NEWS</span><span>${esc(banner)}</span>`;
  document.body.prepend(el);
}).catch(() => {});

// One click handler for the whole page: elements say what they do with data-act.
const actions = {};
app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  if (act.startsWith('g:')) { e.preventDefault(); gameAction(act.slice(2), el.dataset, el); return; }
  const fn = actions[act];
  if (fn) { e.preventDefault(); fn(el.dataset, el); }
});
app.addEventListener('submit', (e) => {
  const fn = actions[e.target.dataset.submit];
  if (fn) { e.preventDefault(); fn(new FormData(e.target), e.target); }
});

// ---------- home ----------
function renderHome() {
  document.title = 'ThereGameroom';
  app.innerHTML = `
  <section class="hero">
    <div class="hero-left">
      <div class="brand">${icon('logo', 52)}<div><div class="small">THERE</div><div class="big">Gameroom</div></div></div>
      <div class="stripes"><span style="width:180px;background:var(--teal)"></span><span style="width:90px;background:var(--pink)"></span><span style="width:6px;background:#FFB547"></span></div>
      <nav class="menu" aria-label="Main menu">
        <a class="pill main" href="#/host"><div class="in" style="background:linear-gradient(100deg,#12B8B0,#1FCFA8 55%,#3FE0D0)">
          <div class="top" style="padding-top:16px"><span class="ico">${icon('trophy', 30)}</span><span class="name">Host an event</span><span class="start">Start</span></div>
          <div class="sub" style="background:rgba(0,60,70,.35)">Pick a game, set the rules, get a code</div></div></a>
        <a class="pill" href="#/join" style="background:#E6ECFF;margin-right:40px"><div class="in" style="background:var(--blue)">
          <div class="top"><span class="ico">${icon('key', 24)}</span><span class="name">Join with a code</span></div>
          <div class="sub">Got a code from your host? Jump in</div></div></a>
        <a class="pill" href="#/events" style="background:#FFE6F0;margin-right:40px"><div class="in" style="background:var(--pink)">
          <div class="top"><span class="ico">${icon('globe', 24)}</span><span class="name">Browse open events</span></div>
          <div class="sub">Find a game night that's happening now</div></div></a>
      </nav>
      <p class="muted" style="font-size:14px">No emails. No sign-ups. Works on your phone.</p>
    </div>
    <div class="hero-right" aria-hidden="true">
      <svg class="suit-pattern"><defs><pattern id="suits" width="90" height="90" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)"><path transform="translate(10 10) scale(1.1)" d="M12 21C12 21 3 14.5 3 8.5A4.5 4.5 0 0 1 12 6A4.5 4.5 0 0 1 21 8.5C21 14.5 12 21 12 21Z" fill="#fff" fill-opacity=".16"/><path transform="translate(55 55) scale(1.1)" d="M12 2C12 2 3 9 3 14A4 4 0 0 0 10.5 16L9 22H15L13.5 16A4 4 0 0 0 21 14C21 9 12 2 12 2Z" fill="#fff" fill-opacity=".16"/></pattern></defs><rect width="100%" height="100%" fill="url(#suits)"/></svg>
      <div class="feature-cards">
        <img src="${backSrc('classic')}" alt="" style="position:absolute;left:70px;top:80px;width:120px;transform:rotate(-16deg)">
        <div style="position:absolute;left:150px;top:56px;width:120px;transform:rotate(2deg)">${cardSVG('7h')}</div>
        <div style="position:absolute;left:232px;top:84px;width:120px;transform:rotate(18deg)">${cardSVG('Ks')}</div>
        <div style="position:absolute;right:-10px;top:0;padding:12px 18px;border-radius:22px 22px 22px 6px;background:#fff;color:#0B0E1A;font-family:var(--display);font-weight:800;font-size:22px;transform:rotate(6deg)">Go fish!</div>
        <div style="position:absolute;left:0;bottom:20px;font-family:var(--display);font-weight:800;font-style:italic;font-size:44px;color:#fff;transform:rotate(-6deg)">Card Night</div>
      </div>
    </div>
  </section>
  <div class="wrap" style="padding-top:48px">
    <h2 style="font-size:36px;margin-bottom:18px">Game library</h2>
    <div class="grid" style="--min:170px">
      ${GAME_LIST.map((g) => `<div class="panel" style="padding:0;overflow:hidden">
        <div style="height:100px;background:${g.grad};display:flex;align-items:center;justify-content:center;font-family:var(--display);font-weight:800;font-style:italic;font-size:36px">${esc(g.icon)}</div>
        <div style="padding:14px 16px 16px"><div style="font-weight:900">${esc(g.name)}</div><div class="muted" style="font-size:13px">${esc(g.players)}</div>
        <span class="tag" style="margin-top:10px;${g.ready ? 'background:#3FE0D0;color:#06201E' : ''}">${g.ready ? 'Ready' : 'Soon'}</span></div></div>`).join('')}
    </div>
  </div>`;
}

// ---------- open events ----------
async function renderEvents() {
  document.title = 'Open events · ThereGameroom';
  app.innerHTML = `<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a><a class="btn" href="#/host">Host an event</a></div><h1 style="font-size:40px;margin-bottom:18px">Open events</h1><p class="muted">Loading…</p></div>`;
  let rooms = [];
  try { rooms = (await (await fetch('/api/events')).json()).rooms || []; } catch { /* offline */ }
  const grads = ['var(--teal)', 'var(--pink)', 'var(--violet)', 'var(--blue)', 'var(--lime)'];
  const phase = { lobby: 'Starting soon', round: 'Playing', between: 'Between rounds' };
  app.innerHTML = `<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a><a class="btn" href="#/host">Host an event</a></div>
    <h1 style="font-size:40px;margin-bottom:6px">Open events</h1>
    <p class="muted" style="margin-bottom:20px">Events whose hosts chose to list them. Others are code-only.</p>
    ${rooms.length ? `<div class="grid" style="--min:260px">${rooms.map((r, i) => `<div class="glow" style="background:${grads[i % grads.length]}"><div class="panel stack" style="gap:8px">
      <div class="row" style="justify-content:space-between"><span class="tag">${r.phase === 'lobby' && r.startsAt > Date.now() ? 'Upcoming · ' + esc(when(r.startsAt)) : (phase[r.phase] || '') + (r.phase === 'round' ? ' · round ' + r.round : '')}</span><span class="chip code">${esc(r.code)}</span></div>
      <h2 style="font-size:24px">${esc(r.name)}</h2>
      <div class="muted" style="font-size:14px">${esc(r.gameName)} · ${r.format === 'elim' ? 'Elimination' : 'Points'} · ${r.players} player${r.players === 1 ? '' : 's'} · host ${esc(r.host)}</div>
      <a class="btn primary" href="#/r/${esc(r.code)}">${r.phase === 'lobby' ? (r.startsAt > Date.now() ? 'Sign up early' : 'Join') : r.lateJoin && r.format !== 'elim' ? 'Join the waiting room' : 'Watch'}</a>
    </div></div>`).join('')}</div>` : '<div class="panel"><p class="muted">No open events right now. Why not host one?</p></div>'}
  </div>`;
}

// ---------- host setup ----------
const hostForm = {
  eventName: '', hostName: '', game: 'gofish', format: 'points', rounds: 5, tableSize: 4, matchups: 'shuffle',
  locked: false, lateJoin: true, spectators: true, hostPlays: true, listed: false, maxPlayers: 32, cardBack: 'classic', when: 'now', startsLocal: '', error: '', busy: false,
};

function renderHost() {
  document.title = 'Host an event · ThereGameroom';
  const f = hostForm;
  const choice = (key, value, title, desc, grad) => `<button type="button" class="choice" data-act="hostSet" data-key="${key}" data-value="${value}" aria-pressed="${f[key] === value}" style="--c:${grad}"><div class="t">${title}</div><div class="d">${desc}</div></button>`;
  const toggle = (key, title, desc) => `<div class="toggle-row"><div><div>${title}</div><div class="d">${desc}</div></div><button type="button" class="switch" role="switch" aria-checked="${f[key]}" aria-label="${title}" data-act="hostToggle" data-key="${key}"></button></div>`;
  const n = 14;
  const tables = Math.ceil(n / (GAME_LIST.find((x) => x.id === f.game).max === 2 ? 2 : f.tableSize));
  app.innerHTML = `<div class="wrap">
    <div class="topbar"><a class="logo" href="#/">ThereGameroom</a><a href="#/" class="muted" style="text-decoration:none">Cancel</a></div>
    <h1 style="font-size:44px">Set up your event</h1>
    <p class="muted" style="margin:8px 0 24px">Choose these before your room opens. Your code is made at the end.</p>
    <form data-submit="createRoom" class="row" style="align-items:flex-start;gap:22px">
      <div class="stack" style="flex:999 1 560px;min-width:0">
        <section class="panel stack">
          <h2 style="font-size:24px"><span style="color:#3FE0D0">1</span> Game</h2>
          <div class="row">
            <label class="field" style="flex:1 1 220px">Event name<input class="input" name="eventName" maxlength="40" value="${esc(f.eventName)}" placeholder="Friday Go Fish Cup"></label>
            <label class="field" style="flex:1 1 180px">Your name<input class="input" name="hostName" maxlength="20" required value="${esc(f.hostName)}" placeholder="e.g. Dealer Dan"></label>
          </div>
          <div class="row">
            <button type="button" class="btn ${f.when === 'now' ? 'blue' : ''}" data-act="hostSet" data-key="when" data-value="now">Start when I'm ready</button>
            <button type="button" class="btn ${f.when === 'later' ? 'blue' : ''}" data-act="hostSet" data-key="when" data-value="later">Schedule for later</button>
          </div>
          ${f.when === 'later' ? `<label class="field">Starts at (your time, up to 7 days ahead)<input class="input" type="datetime-local" name="startsLocal" value="${esc(f.startsLocal || defaultStart())}" min="${localInput(Date.now() + 5 * 60000)}" max="${localInput(Date.now() + 7 * 86400000)}"></label>
            <p class="muted" style="font-size:13px">You get the code and host PIN now, so you can share the event ahead of time. People can join early and wait in the lobby. Start it yourself when it's time.</p>` : ''}
          <div class="grid" style="--min:150px">
            ${GAME_LIST.map((g) => `<button type="button" class="choice" ${g.ready ? '' : 'disabled'} data-act="hostSet" data-key="game" data-value="${g.id}" aria-pressed="${f.game === g.id}" style="padding:0;overflow:hidden;--c:var(--panel)">
              <div style="height:56px;background:${g.grad};display:flex;align-items:center;justify-content:center;font-family:var(--display);font-weight:800;font-style:italic;font-size:24px">${esc(g.icon)}</div>
              <div style="padding:10px 12px"><div style="font-weight:900">${esc(g.name)}</div><div class="muted" style="font-size:12px">${g.ready ? esc(g.players) : 'Coming soon'}</div></div></button>`).join('')}
          </div>
        </section>
        <section class="panel stack">
          <h2 style="font-size:24px"><span style="color:#FF6F7A">2</span> Format</h2>
          <div class="grid" style="--min:220px">
            ${choice('format', 'points', 'Points', 'Everyone plays every round and points stack up on a leaderboard.', 'var(--teal)')}
            ${choice('format', 'elim', 'Elimination', 'Table winners move on until one champion is left.', 'var(--pink)')}
          </div>
          ${f.format === 'points' ? `<div class="row" style="justify-content:space-between"><div><div>Rounds</div><div class="muted" style="font-size:13px">Points: 1st 3, 2nd 2, 3rd 1</div></div>
            <div class="stepper"><button type="button" data-act="hostStep" data-key="rounds" data-d="-1" aria-label="Fewer rounds">−</button><output>${f.rounds}</output><button type="button" data-act="hostStep" data-key="rounds" data-d="1" aria-label="More rounds">+</button></div></div>` : ''}
        </section>
        <section class="panel stack">
          <h2 style="font-size:24px"><span style="color:#B07CFF">3</span> Tables and matchups</h2>
          ${GAME_LIST.find((x) => x.id === f.game).max === 2
            ? `<div class="row" style="justify-content:space-between"><div><div>2 players per board</div><div class="muted" style="font-size:13px">With an odd number of players, one gets a bye each round</div></div></div>`
            : `<div class="row" style="justify-content:space-between"><div><div>Players per ${f.game === 'bowling' ? 'lane' : 'table'}</div><div class="muted" style="font-size:13px">Tables are balanced, never bigger than this</div></div>
            <div class="stepper"><button type="button" data-act="hostStep" data-key="tableSize" data-d="-1" aria-label="Fewer per table">−</button><output>${f.tableSize}</output><button type="button" data-act="hostStep" data-key="tableSize" data-d="1" aria-label="More per table">+</button></div></div>`}
          <div>Who plays with who</div>
          <div class="grid" style="--min:190px">
            ${choice('matchups', 'shuffle', 'Shuffle each round', 'New opponents every round, picked for you.', 'var(--blue)')}
            ${choice('matchups', 'manual', "I'll build the matchups", 'You place players at tables before each round.', 'var(--violet)')}
            ${choice('matchups', 'stay', 'Same table all night', 'Groups stay together and rack up points.', 'var(--lime)')}
          </div>
        </section>
        <section class="panel">
          <h2 style="font-size:24px;margin-bottom:8px"><span style="color:#5FA8FF">4</span> Room rules</h2>
          ${toggle('locked', 'Lock the room', 'Nobody new can join, even with the code. You can unlock anytime.')}
          ${toggle('lateJoin', 'Late joiners go to the waiting room', 'They get a seat when the next round starts')}
          ${toggle('spectators', 'Allow spectators', 'People can watch tables without playing')}
          ${toggle('hostPlays', 'I want to play too', 'Turn off to only run the event')}
          ${toggle('listed', 'List on Open events', 'Anyone can find and join it. Off means code-only.')}
          <div class="toggle-row"><div><div>Max players</div><div class="d">Up to 100. Extra people can still watch.</div></div>
            <div class="stepper"><button type="button" data-act="hostStep" data-key="maxPlayers" data-d="-4" aria-label="Fewer players">−</button><output>${f.maxPlayers}</output><button type="button" data-act="hostStep" data-key="maxPlayers" data-d="4" aria-label="More players">+</button></div></div>
        </section>
        <section class="panel stack">
          <h2 style="font-size:24px"><span style="color:#8ED82B">5</span> Card back</h2>
          <div class="row" style="gap:16px">
            ${Object.keys(BACK_COLORS).map((b) => `<button type="button" class="choice" data-act="hostSet" data-key="cardBack" data-value="${b}" aria-pressed="${f.cardBack === b}" style="padding:8px;--c:var(--raised);display:flex;flex-direction:column;align-items:center;gap:6px"><img src="${backSrc(b)}" alt="" width="64" height="92"><span style="font-size:12px;text-transform:capitalize">${b}</span></button>`).join('')}
          </div>
        </section>
      </div>
      <aside style="flex:1 1 300px;position:sticky;top:16px" class="glow"><div class="panel stack">
        <h2 style="font-size:22px">Your event</h2>
        <div class="row muted" style="justify-content:space-between;font-size:14px">If ${n} people join <span style="color:var(--text)">${tables} table${tables === 1 ? '' : 's'}</span></div>
        ${f.error ? `<div class="error" role="alert">${esc(f.error)}</div>` : ''}
        <button class="btn primary big wide" ${f.busy ? 'disabled' : ''}>${f.busy ? 'Creating…' : f.when === 'later' ? 'Schedule event' : 'Create room'}</button>
        <p class="muted" style="font-size:12px;text-align:center">You'll get a 6-digit host PIN. Write it down: it lets you take back control on any device.</p>
      </div></aside>
    </form>
  </div>`;
}

function saveHostInputs() {
  const form = app.querySelector('form[data-submit="createRoom"]');
  if (!form) return;
  hostForm.eventName = form.eventName.value;
  hostForm.hostName = form.hostName.value;
  if (form.startsLocal) hostForm.startsLocal = form.startsLocal.value;
}
const pad = (n) => String(n).padStart(2, '0');
function localInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function defaultStart() {
  // Tomorrow at 8 PM.
  const d = new Date(Date.now() + 86400000);
  d.setHours(20, 0, 0, 0);
  return localInput(d.getTime());
}
actions.hostSet = (d) => {
  saveHostInputs();
  hostForm[d.key] = d.value;
  if (d.key === 'game') {
    const g = GAME_LIST.find((x) => x.id === d.value);
    hostForm.tableSize = Math.min(Math.max(2, hostForm.tableSize), g.max);
  }
  renderHost();
};
actions.hostToggle = (d) => { saveHostInputs(); hostForm[d.key] = !hostForm[d.key]; renderHost(); };
actions.hostStep = (d) => {
  saveHostInputs();
  const limits = { rounds: [1, 20], tableSize: [2, GAME_LIST.find((x) => x.id === hostForm.game).max], maxPlayers: [4, 100] };
  const [lo, hi] = limits[d.key];
  hostForm[d.key] = Math.max(lo, Math.min(hi, hostForm[d.key] + Number(d.d)));
  renderHost();
};
actions.createRoom = async (data) => {
  saveHostInputs();
  const f = hostForm;
  if (!f.hostName.trim()) { f.error = 'Please enter your name.'; return renderHost(); }
  let startsAt = null;
  if (f.when === 'later') {
    startsAt = new Date(f.startsLocal || defaultStart()).getTime();
    if (!(startsAt > Date.now() + 60000) || startsAt > Date.now() + 7 * 86400000) { f.error = 'Pick a start time between now and 7 days from now.'; return renderHost(); }
  }
  f.busy = true; f.error = '';
  app.innerHTML = shuffleScreen('Making your room…', ['Shuffling the deck…', 'Setting up the tables…', 'Picking your room code…', 'Dealing you in…']);
  const stop = cycleLines(1250);
  const minimum = wait(5000);
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostName: f.hostName,
        settings: { eventName: f.eventName, game: f.game, format: f.format, rounds: f.rounds, tableSize: f.tableSize, matchups: f.matchups, locked: f.locked, lateJoin: f.lateJoin, spectators: f.spectators, hostPlays: f.hostPlays, listed: f.listed, maxPlayers: f.maxPlayers, cardBack: f.cardBack, startsAt },
      }),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || 'Something went wrong.');
    store.set(out.code, { token: out.hostToken, hostPin: out.hostPin, isHost: true, name: f.hostName });
    sessionStorage.setItem('tgr:showHostPin', out.code);
    await minimum;
    stop();
    f.busy = false;
    location.hash = '#/r/' + out.code;
  } catch (e) {
    stop();
    f.busy = false;
    f.error = e.message || 'Could not create the room. Check your connection and try again.';
    renderHost();
  }
};

// ---------- join ----------
function renderJoin(code, error = '', needPin = false, name = '') {
  document.title = 'Join · ThereGameroom';
  app.innerHTML = `<div class="wrap">
    <div class="topbar"><a class="logo" href="#/">ThereGameroom</a></div>
    <div style="max-width:520px;margin:30px auto 0" class="glow"><form class="panel stack" data-submit="joinCheck">
      <h1 style="font-size:36px">Join a game</h1>
      <label class="field">Room code<input class="input code" name="code" maxlength="4" autocomplete="off" autocapitalize="characters" required value="${esc(code)}" placeholder="KQ7M"></label>
      <label class="field">Your name<input class="input" name="name" maxlength="20" required value="${esc(name)}" placeholder="e.g. Lucky Lou"></label>
      ${needPin ? `<label class="field">Your 4-digit PIN<input class="input pin" name="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>` : ''}
      ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
      <button class="btn primary big wide">Join room</button>
      <p class="muted" style="font-size:13px">Rejoining on a new device? Use the same name and your 4-digit PIN.</p>
    </form></div>
  </div>`;
  app.querySelector(code ? 'input[name=name]' : 'input[name=code]')?.focus();
}

actions.joinCheck = async (data) => {
  const code = String(data.get('code') || '').trim().toUpperCase();
  const name = String(data.get('name') || '').trim();
  const pin = data.get('pin');
  if (!/^[A-Z0-9]{4}$/.test(code)) return renderJoin(code, 'Room codes are 4 letters or numbers.', false, name);
  try {
    const info = await (await fetch('/api/rooms/' + code)).json();
    if (!info.exists) return renderJoin(code, "There's no room with that code. Check it with your host.", false, name);
  } catch { return renderJoin(code, "Couldn't reach the server. Check your connection.", false, name); }
  sessionStorage.setItem('tgr:pending', JSON.stringify({ code, name, pin }));
  location.hash = '#/r/' + code;
};

// ---------- the room ----------
let room = null;
const ui = {
  tab: 'table', help: false, plan: null, pick: null, game: {},
  lastSeq: {}, lastStatus: null, lastTurnMine: false, lastPhase: null, joinError: '', joinNeedPin: false, hostLogin: false,
};

class RoomConnection {
  constructor(code) {
    this.code = code;
    this.state = null;
    this.closed = false;
    this.retry = 0;
    this.offset = 0;
    this.connect();
    this.onVisible = () => { if (document.visibilityState === 'visible' && (!this.ws || this.ws.readyState > 1)) this.connect(); };
    document.addEventListener('visibilitychange', this.onVisible);
    this.ticker = setInterval(() => updateTimers(), 1000);
  }

  connect() {
    if (this.closed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.code}/ws`);
    this.ws = ws;
    this.hello = false;
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
    ws.onclose = async (e) => {
      if (this.ws !== ws || this.closed) return;
      if (e.code === 4001) return;
      if (!this.state) {
        // Never got in. Only say "not found" if the room really isn't there.
        const info = await fetch('/api/rooms/' + this.code).then((r) => r.json()).catch(() => null);
        if (info && info.exists === false) { renderRoomMissing(this.code); return; }
        if (this.retry >= 4) { renderCantConnect(this.code); return; }
      }
      banner('Reconnecting…');
      setTimeout(() => this.connect(), Math.min(8000, 500 * 2 ** this.retry++));
    };
    ws.onopen = () => { this.retry = 0; banner(null); ws.send('{"t":"hello"}'); };
  }

  send(msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
    else toast('Reconnecting… try again in a moment.', true);
  }

  onMessage(m) {
    if (m.t === 'state') {
      this.offset = m.now - Date.now();
      const first = !this.state;
      this.state = m;
      if (!m.you && !this.hello) { this.hello = true; this.introduce(); }
      if (!first || m.you) renderRoom();
      else if (!this.pendingIntro) renderRoom();
    } else if (m.t === 'welcome') {
      const saved = { token: m.token ?? store.get(this.code).token, isHost: m.isHost };
      if (m.pin) saved.pin = m.pin;
      if (m.token) store.set(this.code, saved); else store.set(this.code, { isHost: m.isHost });
      this.pendingIntro = false;
      ui.joinError = ''; ui.joinNeedPin = false; ui.hostLogin = false;
      if (m.pin) sessionStorage.setItem('tgr:showPin', this.code);
    } else if (m.t === 'error') {
      if (m.code === 'resume') {
        store.clear(this.code);
        this.pendingIntro = false;
        renderRoom();
        return;
      }
      if (!this.state?.you) {
        this.pendingIntro = false;
        ui.joinError = m.message;
        ui.joinNeedPin = m.code === 'needPin';
        renderRoom();
      } else toast(m.message, true);
    } else if (m.t === 'removed') {
      store.clear(this.code);
      this.closed = true;
      app.innerHTML = `<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a></div><div class="panel stack" style="max-width:520px;margin:40px auto"><h1>You were removed</h1><p class="muted">The host removed you from this room.</p><a class="btn primary" href="#/">Back home</a></div></div>`;
    } else if (m.t === 'left') {
      this.closed = true;
      location.hash = '#/';
    }
  }

  // First message on a new connection: resume, join from the join page, or wait.
  introduce() {
    const saved = store.get(this.code);
    const pending = JSON.parse(sessionStorage.getItem('tgr:pending') || 'null');
    if (saved.token) { this.pendingIntro = true; this.send({ t: 'resume', token: saved.token }); return; }
    if (pending && pending.code === this.code) {
      sessionStorage.removeItem('tgr:pending');
      this.pendingIntro = true;
      ui.joinName = pending.name;
      this.send({ t: 'join', name: pending.name, pin: pending.pin || undefined });
    }
  }

  close() {
    this.closed = true;
    clearInterval(this.ticker);
    document.removeEventListener('visibilitychange', this.onVisible);
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

function banner(text) {
  let el = document.getElementById('netbanner');
  if (!text) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'netbanner';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = text;
}

function openRoom(code) {
  if (room?.code === code) return renderRoom();
  room?.close();
  Object.assign(ui, { tab: 'table', plan: null, pick: null, game: {}, lastSeq: {}, lastStatus: null, lastPhase: null, joinError: '', joinNeedPin: false, hostLogin: false });
  app.innerHTML = shuffleScreen(`Opening room ${code}…`, ['Finding your table…', 'Shuffling the deck…']);
  room = new RoomConnection(code);
}

function renderCantConnect(code) {
  app.innerHTML = `<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a></div>
    <div class="panel stack" style="max-width:520px;margin:40px auto"><h1>Can't connect right now</h1><p class="muted">Room ${esc(code)} is there, but your device couldn't open a live connection to it. Check your internet connection and try again.</p><button class="btn primary" onclick="location.reload()">Try again</button></div></div>`;
}

function renderRoomMissing(code) {
  app.innerHTML = `<div class="wrap"><div class="topbar"><a class="logo" href="#/">ThereGameroom</a></div>
    <div class="panel stack" style="max-width:520px;margin:40px auto"><h1>Room not found</h1><p class="muted">There's no room with the code ${esc(code)}. It may have ended.</p><a class="btn primary" href="#/join">Try another code</a></div></div>`;
}

function me() { return room?.state?.you; }
function P(id) { return room.state.players.find((p) => p.id === id); }
function name(id) { return room.state.names[id] || 'Someone'; }

function roomHeader(extra = '') {
  const s = room.state;
  const showHelp = s.phase !== 'finished';
  return `<div class="topbar">
    <div class="row"><a class="logo" href="#/">ThereGameroom</a><span class="chip code">${esc(s.code)}</span>${s.round ? `<span class="chip">Round ${s.round}${s.settings.format === 'points' ? ' of ' + s.settings.rounds : ''}</span>` : ''}${s.locked ? '<span class="chip gold">Locked</span>' : ''}${s.paused ? '<span class="chip gold">Paused</span>' : ''}</div>
    <div class="row">${extra}${showHelp ? '<button class="icon-btn" data-act="help" aria-label="How to play">?</button>' : ''}${s.you ? '<button class="btn ghost" data-act="leave">Leave</button>' : ''}</div>
  </div>`;
}

function renderRoom() {
  const s = room?.state;
  if (!s) return;
  document.title = `${s.settings.eventName} · ThereGameroom`;
  const you = s.you;
  if (!you) return renderRoomJoin();

  // Notice changes worth a sound: my turn, getting a seat, winning.
  const myTurn = s.myTable && !s.myTable.game.over && (s.myTable.game.turn === you.id || (s.myTable.game.phase === 'setup' && !s.myTable.game.sides?.find((x) => x.id === you.id)?.ready));
  if (myTurn && !ui.lastTurnMine) beep('turn');
  ui.lastTurnMine = !!myTurn;
  if (ui.lastStatus === 'waiting' && s.myTable) { beep('seat'); toast("You've got a seat! Your table is starting."); }
  ui.lastStatus = you.status;
  if (s.phase === 'finished' && ui.lastPhase && ui.lastPhase !== 'finished') { confetti(); if (s.champion?.includes(you.id)) beep('win'); }
  const back = s.host?.backNotice;
  if (back && ui.lastBackAt !== undefined && back.at > (ui.lastBackAt || 0)) { toast(`${name(back.id)} is back!`); beep('seat'); }
  ui.lastBackAt = back ? back.at : (ui.lastBackAt || 0);
  if (s.phase !== ui.lastPhase) { ui.plan = null; ui.pick = null; }
  ui.lastPhase = s.phase;
  keepAwake(s.phase === 'round');

  let body;
  if (s.phase === 'lobby') body = lobbyView();
  else if (s.phase !== 'round' && heldTable()) body = tableView(s.myTable, true);
  else if (s.phase === 'round') body = roundView();
  else if (s.phase === 'between') body = betweenView();
  else body = finishedView();

  const saved = store.get(s.code);
  const hostTabs = you.isHost && s.phase === 'round' && activeTable()
    ? `<div class="row"><button class="btn ${ui.tab === 'table' ? 'blue' : ''}" data-act="tab" data-tab="table">My table</button><button class="btn ${ui.tab === 'dash' ? 'blue' : ''}" data-act="tab" data-tab="dash">Host dashboard</button></div>` : '';
  const bar = s.announcement ? `<div class="announce" role="status"><span class="tagline">HOST</span><span>${esc(s.announcement.text)}</span></div>` : '';
  const wrapNote = s.wrapping && s.phase === 'round' ? '<div class="error" style="background:#3A2A14;color:#FFD9A0;margin-bottom:14px">The host is wrapping up: finish your game for the final scores. No new rounds will start.</div>' : '';
  const afkNote = you.afk && s.phase !== 'lobby' && s.phase !== 'finished' ? `<div class="afk-banner" role="alert"><div><b>You're marked AFK.</b> The bot is taking your turns until you're back.</div><button class="btn big" data-act="imBack">I'm back</button></div>` : '';
  app.innerHTML = `${bar}<div class="wrap">${roomHeader(hostTabs)}${afkNote}${wrapNote}${body}</div>${ui.help ? helpDialog() : ''}${pinDialog(saved)}`;
  afterRender();
}

function renderRoomJoin() {
  const s = room.state;
  if (room.pendingIntro) { app.innerHTML = `<div class="wrap">${roomHeader()}<p class="muted">Joining…</p></div>`; return; }
  const locked = s.locked;
  app.innerHTML = `<div class="wrap">${roomHeader()}
    <div style="max-width:520px;margin:20px auto 0" class="glow">
    ${ui.hostLogin ? `<form class="panel stack" data-submit="hostLogin">
        <h1 style="font-size:32px">Host sign-in</h1>
        <p class="muted">Enter the 6-digit host PIN you got when you made this room.</p>
        <label class="field">Host PIN<input class="input pin" name="pin" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required></label>
        ${ui.joinError ? `<div class="error" role="alert">${esc(ui.joinError)}</div>` : ''}
        <button class="btn gold big wide">Sign in as host</button>
        <button type="button" class="btn ghost" data-act="hostLoginToggle">Back to joining</button>
      </form>` : `<form class="panel stack" data-submit="roomJoin">
        <div><div class="muted" style="font-size:13px">${esc(s.settings.gameName)} · ${s.players.length} here</div><h1 style="font-size:32px">${esc(s.settings.eventName)}</h1></div>
        ${locked ? '<div class="error">This room is locked. Only people already in it can rejoin.</div>' : ''}
        <label class="field">Your name<input class="input" name="name" maxlength="20" required value="${esc(ui.joinName || '')}" placeholder="e.g. Lucky Lou"></label>
        ${ui.joinNeedPin ? `<label class="field">Your 4-digit PIN<input class="input pin" name="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label>` : ''}
        ${ui.joinError ? `<div class="error" role="alert">${esc(ui.joinError)}</div>` : ''}
        <button class="btn primary big wide">${s.phase === 'lobby' ? 'Join room' : 'Join'}</button>
        ${s.phase !== 'lobby' ? `<p class="muted" style="font-size:13px">This event has started. ${s.settings.format === 'points' && s.settings.lateJoin ? "You'll wait in the waiting room and get a seat next round." : 'You can watch the tables.'}</p>` : ''}
        <button type="button" class="btn ghost" data-act="hostLoginToggle">I'm the host</button>
      </form>`}
    </div></div>`;
  app.querySelector('input')?.focus();
}

actions.roomJoin = (data) => {
  ui.joinName = String(data.get('name') || '');
  room.pendingIntro = true;
  room.send({ t: 'join', name: ui.joinName, pin: data.get('pin') || undefined });
  renderRoom();
};
actions.hostLoginToggle = () => { ui.hostLogin = !ui.hostLogin; ui.joinError = ''; renderRoom(); };
actions.hostLogin = (data) => {
  room.pendingIntro = true;
  room.send({ t: 'hostClaim', pin: String(data.get('pin') || '') });
  store.set(room.code, { hostPin: String(data.get('pin') || '') });
  renderRoom();
};
actions.leave = () => {
  if (!confirm('Leave this room? You can come back with your name and PIN.')) return;
  room.send({ t: 'leave' });
};
actions.help = () => { ui.help = true; renderRoom(); };
actions.stay = () => {}; // clicks inside a dialog shouldn't close it
actions.closeHelp = () => { ui.help = false; renderRoom(); };
actions.tab = (d) => { ui.tab = d.tab; renderRoom(); };
actions.closePin = () => { sessionStorage.removeItem('tgr:showHostPin'); sessionStorage.removeItem('tgr:showPin'); renderRoom(); };
actions.addCalendar = () => calendarFile(room.code, room.state.settings.eventName, room.state.settings.startsAt);
actions.copyLink = () => {
  const link = `${location.origin}/#/r/${room.code}`;
  navigator.clipboard?.writeText(link).then(() => toast('Invite link copied'), () => toast(link));
};

function helpDialog() {
  const h = HOW_TO[room.state.settings.game];
  return `<div class="overlay" data-act="closeHelp"><div class="dialog glow" role="dialog" aria-modal="true" aria-label="How to play ${esc(h.name)}" data-act="stay"><div class="panel stack">
    <div class="row" style="justify-content:space-between"><div><div style="font-size:12px;letter-spacing:1.5px;color:#3FE0D0">HOW TO PLAY</div><h2 style="font-size:32px">${esc(h.name)}</h2></div><button class="icon-btn" data-act="closeHelp" aria-label="Close">✕</button></div>
    <ol>${h.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    <button class="btn primary big" data-act="closeHelp">Got it, let's play</button></div></div></div>`;
}

function pinDialog(saved) {
  const hostNew = sessionStorage.getItem('tgr:showHostPin') === room.code && saved.hostPin;
  const playerNew = sessionStorage.getItem('tgr:showPin') === room.code && saved.pin;
  if (!hostNew && !playerNew) return '';
  return `<div class="overlay"><div class="dialog glow" role="dialog" aria-modal="true" aria-label="Your PIN"><div class="panel stack" style="text-align:center">
    <h2 style="font-size:28px">${hostNew ? 'Your host PIN' : 'Your rejoin PIN'}</h2>
    <div class="bigpin">${esc(hostNew ? saved.hostPin.replace(/(\d{3})(\d{3})/, '$1 $2') : saved.pin)}</div>
    <p class="muted">${hostNew ? 'Write this down. With the room code, it lets you take back host controls on any device.' : 'If your page closes, join again with the same name and this PIN.'}</p>
    ${hostNew && room.state.settings.startsAt ? `<div class="panel" style="background:var(--bg)"><div>Scheduled for <b>${esc(when(room.state.settings.startsAt))}</b></div><div class="row" style="justify-content:center;margin-top:10px"><button class="btn" data-act="copyLink">Copy invite link</button><button class="btn" data-act="addCalendar">Add to calendar</button></div></div>` : ''}
    <button class="btn primary big" data-act="closePin">I've got it</button></div></div></div>`;
}

// ---------- lobby ----------
function eligibleIds() {
  const s = room.state;
  return s.players.filter((p) => p.role === 'player' && (s.settings.format === 'elim' ? p.status === 'active' : (p.status === 'active' || p.status === 'waiting'))).map((p) => p.id);
}

function settingsChips() {
  const st = room.state.settings;
  const m = { shuffle: 'Shuffle each round', manual: 'Host builds tables', stay: 'Same table all night' }[st.matchups];
  return `<span class="chip dark">${esc(st.gameName)}</span><span class="chip dark">${st.format === 'elim' ? 'Elimination' : `Points · ${st.rounds} rounds`}</span><span class="chip dark">Tables of ${st.tableSize}</span><span class="chip dark">${m}</span>`;
}

function lobbyView() {
  const s = room.state;
  const you = s.you;
  const saved = store.get(s.code);
  const people = s.players.filter((p) => p.status !== 'left');
  const count = eligibleIds().length;
  return `<div class="stack">
    <section class="banner teal row" style="justify-content:space-between;gap:24px">
      <div>
        <div style="font-size:14px;letter-spacing:1.5px;opacity:.9">${esc(s.settings.eventName.toUpperCase())} · ROOM CODE</div>
        <div style="font-family:var(--display);font-weight:800;font-size:clamp(56px,12vw,84px);line-height:1;letter-spacing:12px">${esc(s.code)}</div>
        <div class="row" style="gap:8px;margin-top:10px">${settingsChips()}</div>
        ${s.settings.startsAt && s.settings.startsAt > Date.now() ? `<div style="margin-top:12px;font-size:18px">Starts <b>${esc(when(s.settings.startsAt))}</b> · in <span data-countdown="${s.settings.startsAt}">${countdown(s.settings.startsAt)}</span></div>` : ''}
      </div>
      <div class="stack" style="gap:10px">
        <button class="btn" style="background:#fff;color:#0B0E1A" data-act="copyLink">Copy invite link</button>
        ${s.settings.startsAt && s.settings.startsAt > Date.now() ? '<button class="btn" style="background:rgba(0,0,0,.25);color:#fff" data-act="addCalendar">Add to calendar</button>' : ''}
        ${saved.pin || saved.hostPin ? `<div style="padding:10px 16px;border-radius:18px;background:rgba(0,0,0,.25)"><div style="font-size:12px">${you.isHost ? 'Your host PIN' : 'Your rejoin PIN'}</div><div style="font-family:var(--display);font-weight:800;font-size:26px;letter-spacing:6px">${esc(you.isHost ? (saved.hostPin || '').replace(/(\d{3})(\d{3})/, '$1 $2') : saved.pin)}</div></div>` : ''}
      </div>
    </section>
    <section class="panel">
      <div class="row" style="justify-content:space-between;margin-bottom:16px"><h2 style="font-size:26px">Who's here</h2><span class="muted">${count} playing${s.settings.maxPlayers ? ' · up to ' + s.settings.maxPlayers : ''}</span></div>
      <div class="people">${people.map((p) => `<div class="person">${avatar(p, 64)}<span>${esc(p.name)}</span><span class="role">${p.isHost ? 'HOST' : p.id === you.id ? 'YOU' : p.role === 'spectator' ? 'WATCHING' : ''}</span></div>`).join('')}</div>
    </section>
    ${you.isHost ? hostControls('lobby') : `<section class="panel" style="text-align:center"><h2 style="font-size:22px">${s.settings.startsAt && s.settings.startsAt > Date.now() ? `See you ${esc(when(s.settings.startsAt))}!` : 'Waiting for the host to start…'}</h2><p class="muted" style="margin-top:6px">${s.settings.startsAt && s.settings.startsAt > Date.now() ? "You're on the list. Keep this link, or add it to your calendar." : 'Hang out in There while everyone arrives.'}</p></section>`}
  </div>`;
}

function announceBox() {
  const s = room.state;
  return `<form class="row" data-submit="announce" style="gap:8px">
    <label class="sr" for="announce">Announcement</label>
    <input class="input" id="announce" name="text" maxlength="160" placeholder="Announce to everyone, e.g. Final round in 5 minutes!" style="flex:1 1 240px;height:46px">
    <button class="btn gold">Announce</button>
    ${s.announcement ? '<button type="button" class="btn ghost" data-act="clearAnnounce">Clear</button>' : ''}
  </form>`;
}
actions.announce = (data, form) => { const text = String(data.get('text') || '').trim(); if (text) room.send({ t: 'announce', text }); form.reset(); };
actions.clearAnnounce = () => room.send({ t: 'announce', text: '' });
actions.wrap = () => { if (confirm('Wrap up the event? Tables already playing can finish and count, but no new rounds will start and nobody new can join.')) room.send({ t: 'wrap' }); };

function hostControls(where) {
  const s = room.state;
  const count = eligibleIds().length;
  const need = s.settings.minPlayers ?? 2;
  const early = where === 'lobby' && s.settings.startsAt && s.settings.startsAt > Date.now();
  const startLabel = where === 'lobby' ? (early ? 'Start early and seat players' : 'Start event and seat players') : `Start round ${s.round + 1}`;
  return `<section class="glow" style="background:var(--gold)"><div class="panel stack">
    <div class="row" style="justify-content:space-between"><h2 style="font-size:22px">Host controls</h2><span class="chip gold">ONLY YOU SEE THIS</span></div>
    <div class="row">
      <button class="btn ${s.locked ? 'gold' : ''}" data-act="lock">${s.locked ? 'Room locked · Unlock' : 'Lock room'}</button>
      ${where !== 'lobby' ? `<button class="btn" data-act="wrap">Wrap up event</button><button class="btn danger" data-act="endEvent">End now</button>` : ''}
    </div>
    ${announceBox()}
    ${s.settings.matchups === 'manual' ? matchupBuilder() : ''}
    <button class="btn primary big" data-act="${where === 'lobby' ? 'start' : 'nextRound'}" ${count < need ? 'disabled' : ''}>${startLabel}</button>
    ${count < need ? `<p class="muted" style="text-align:center;font-size:13px">You need at least ${need} players.</p>` : ''}
  </div></section>`;
}

actions.lock = () => room.send({ t: 'lock', on: !room.state.locked });
actions.start = () => { if (room.state.settings.matchups === 'manual') saveMatchups(); room.send({ t: 'start' }); };
actions.nextRound = () => { if (room.state.settings.matchups === 'manual') saveMatchups(); room.send({ t: 'nextRound' }); };
actions.endEvent = () => { if (confirm('End the event right now? Games in progress stop and will not count.')) room.send({ t: 'endEvent' }); };
actions.pause = () => room.send({ t: 'pause', on: !room.state.paused });
actions.remove = (d) => { if (confirm(`Remove ${name(d.id)} from the room?`)) room.send({ t: 'remove', id: d.id }); };

// ---------- matchup builder (host picks tables) ----------
function currentPlan() {
  const s = room.state;
  const ids = eligibleIds();
  const size = s.settings.tableSize;
  const count = Math.max(1, Math.ceil(ids.length / size));
  let plan = ui.plan || s.host?.hostTables || [];
  plan = plan.map((t) => t.filter((id) => ids.includes(id)));
  while (plan.length < count) plan.push([]);
  return plan.slice(0, Math.max(count, plan.filter((t) => t.length).length));
}

function matchupBuilder() {
  const plan = currentPlan();
  const placed = new Set(plan.flat());
  const bench = eligibleIds().filter((id) => !placed.has(id));
  const size = room.state.settings.tableSize;
  const chip = (id, act) => `<button class="btn" data-act="${act}" data-id="${id}" style="padding:0 14px 0 6px;${ui.pick === id ? 'outline:3px solid #fff' : ''}">${avatar(P(id), 30)}${esc(name(id))}</button>`;
  return `<div class="stack" style="gap:12px">
    <div class="row" style="justify-content:space-between"><h3 style="font-size:20px">Build the tables</h3><div class="row"><button class="btn" data-act="planAuto">Auto-fill the rest</button><button class="btn" data-act="planClear">Clear</button></div></div>
    <p class="muted" style="font-size:13px">${ui.pick ? `Now tap a table to seat ${esc(name(ui.pick))}.` : 'Tap a player, then a table. Tap a seated player to send them back. Anyone not placed is seated for you.'}</p>
    <div class="row" style="gap:8px">${bench.length ? bench.map((id) => chip(id, 'planPick')).join('') : '<span class="muted">Everyone has a seat.</span>'}</div>
    <div class="grid" style="--min:200px">${plan.map((t, i) => `<div class="panel" style="background:var(--bg);padding:14px">
      <button class="btn wide" data-act="planSeat" data-table="${i}" ${ui.pick && t.length < size ? '' : 'disabled'} style="margin-bottom:10px;background:${['var(--teal)', 'var(--pink)', 'var(--violet)', 'var(--blue)', 'var(--lime)'][i % 5]}">Table ${i + 1} · ${t.length}/${size}</button>
      <div class="stack" style="gap:8px">${t.map((id) => chip(id, 'planUnseat')).join('')}</div></div>`).join('')}</div>
  </div>`;
}

function saveMatchups() { room.send({ t: 'setTables', tables: currentPlan().filter((t) => t.length) }); }
actions.planPick = (d) => { ui.pick = ui.pick === d.id ? null : d.id; renderRoom(); };
actions.planSeat = (d) => {
  const plan = currentPlan();
  plan[Number(d.table)].push(ui.pick);
  ui.plan = plan; ui.pick = null; saveMatchups(); renderRoom();
};
actions.planUnseat = (d) => { ui.plan = currentPlan().map((t) => t.filter((id) => id !== d.id)); saveMatchups(); renderRoom(); };
actions.planClear = () => { ui.plan = []; saveMatchups(); renderRoom(); };
actions.planAuto = () => {
  const plan = currentPlan();
  const size = room.state.settings.tableSize;
  const placed = new Set(plan.flat());
  for (const id of eligibleIds().filter((x) => !placed.has(x))) {
    const t = plan.filter((x) => x.length < size).sort((a, b) => a.length - b.length)[0];
    if (t) t.push(id); else plan.push([id]);
  }
  ui.plan = plan; saveMatchups(); renderRoom();
};

// ---------- during a round ----------
// A finished game stays on screen (so its last move can play out) until the
// player presses "Back to lobby".
const tableKey = () => `${room.state.round}:${room.state.myTable?.n}`;
ui.leftTable = ui.leftTable || {};
function heldTable() {
  const t = room.state.myTable;
  return !!(t && t.game.over && !ui.leftTable[tableKey()]);
}
function activeTable() {
  const t = room.state.myTable;
  return t && (!t.game.over || heldTable()) ? t : null;
}
actions.backToLobby = () => { ui.leftTable[tableKey()] = true; ui.tab = 'table'; renderRoom(); scrollTo(0, 0); };

function roundView() {
  const s = room.state;
  const you = s.you;
  const mine = activeTable();
  if (you.isHost && (!mine || ui.tab === 'dash')) return dashboardView();
  if (mine) return tableView(mine, true);
  if (you.bye && !s.watchTable) return `<div class="stack"><section class="banner violet"><div style="font-size:13px;letter-spacing:1.5px;opacity:.92">BYE ROUND</div><h1 style="font-size:clamp(28px,5vw,38px);margin-top:6px">You have a bye this round.</h1><p style="margin-top:8px">There was an odd number of players, so you sit this one out${s.settings.format === 'elim' ? ' and move on to the next round automatically' : ''}. You'll be back in next round.</p></section><section class="panel"><h2 class="section-title">Boards right now</h2>${tablesGrid(true)}</section></div>`;
  if (s.watchTable) return `<div class="row" style="margin-bottom:12px"><button class="btn" data-act="watch" data-n="">← Back</button><span class="muted">Watching table ${s.watchTable.n}</span></div>${tableView(s.watchTable, false)}`;
  return waitingView();
}

actions.watch = (d) => room.send({ t: 'watch', table: d.n ? Number(d.n) : null });
actions.imBack = () => { room.send({ t: 'imBack' }); toast('Welcome back! Your turns are yours again.'); };
actions.afk = (d) => room.send({ t: 'afk', id: d.id, on: d.on === '1' });

function timeLeft(deadline) {
  if (!deadline) return null;
  return Math.max(0, Math.round((deadline - (Date.now() + room.offset)) / 1000));
}

function updateTimers() {
  document.querySelectorAll('[data-countdown]').forEach((el) => { el.textContent = countdown(Number(el.dataset.countdown)); });
  document.querySelectorAll('[data-deadline]').forEach((el) => {
    const left = timeLeft(Number(el.dataset.deadline));
    if (left == null) return;
    if (el.dataset.kind === 'bar') el.style.width = Math.min(100, (left / 45) * 100) + '%';
    else el.textContent = left + 's';
  });
}

// Each game's screen lives in /public/games/<id>.js and exports:
//   turnText(ctx), render(ctx), actions, afterRender(ctx, freshEvents)
const gameScreens = {};
async function loadGame(id) {
  if (!gameScreens[id]) gameScreens[id] = await import(`./games/${id}.js`);
  return gameScreens[id];
}

function gameCtx(t, seated) {
  const s = room.state;
  ui.game[s.settings.game] = ui.game[s.settings.game] || {};
  return {
    s, t, g: t.game, seated, you: s.you, esc, avatar, name, P, toast, beep, ordinal,
    ui: ui.game[s.settings.game],
    send: (msg) => room.send(msg),
    rerender: () => renderRoom(),
    cardSVG, backSrc, BACK_COLORS,
    backColor: BACK_COLORS[s.settings.cardBack],
    backImg: backSrc(s.settings.cardBack),
    fly,
    el: (sel) => app.querySelector(sel),
    paused: s.paused,
    names: (text) => esc(text).replace(/\{([0-9a-f]+)\}/g, (_, id) => `<b style="color:${esc(P(id)?.color || '#fff')}">${esc(name(id))}</b>`),
  };
}

function tableView(t, seated) {
  const s = room.state;
  const screen = gameScreens[s.settings.game];
  if (!screen) {
    loadGame(s.settings.game).then(() => renderRoom());
    return '<p class="muted">Loading the game…</p>';
  }
  const ctx = gameCtx(t, seated);
  // While the game's last move is still animating, hold back the result.
  const busy = !!screen.busy?.(ctx);
  const result = t.result && seated && !busy ? t.result.find((r) => r.id === s.you.id) : null;
  const turnText = t.game.over && !busy ? 'Game over!' : s.paused ? 'Paused by the host' : t.game.over ? 'Last throw…' : screen.turnText(ctx);
  const mine = turnText.startsWith('Your');
  return `<div class="stack" style="gap:18px">
    <div class="row" style="justify-content:space-between">
      <div class="row"><h1 style="font-size:28px;font-style:italic">${esc(s.settings.gameName)}</h1><span class="chip">${s.settings.game === 'bowling' ? 'Lane' : s.settings.game === 'connect4' || s.settings.game === 'battleship' ? 'Board' : 'Table'} ${t.n}</span></div>
      <div class="row" style="gap:8px">${afkAt(t).map((id) => `<span class="chip afk-chip">Bot playing for ${esc(name(id))}</span>`).join('')}<div class="turnbar ${mine ? 'mine' : ''}" role="status">${esc(turnText)}</div></div>
    </div>
    ${result ? resultBanner(t, result, ctx, screen) : ''}
    ${screen.render(ctx)}
  </div>`;
}

const afkAt = (t) => (t.game.over ? [] : t.ids.filter((id) => P(id)?.afk));

function resultBanner(t, result, ctx, screen) {
  const s = room.state;
  const solo = t.ids.length === 1;
  const title = solo ? 'Game over!' : result.place === 1 ? 'You won!' : `You finished ${ordinal(result.place)}`;
  const big = screen.finalScore?.(ctx);
  const others = s.phase === 'round' && !s.tables.every((x) => x.over);
  return `<div class="banner ${result.place === 1 ? 'teal' : 'violet'} final-banner">
    <div class="row" style="justify-content:space-between;align-items:center;gap:16px">
      <div class="row" style="gap:18px;align-items:center">
        ${big != null ? `<div class="final-score"><span>FINAL SCORE</span><b>${esc(String(big))}</b></div>` : ''}
        <div><h2 style="font-size:30px">${title}</h2>
        <p style="margin-top:4px">${big != null ? '' : esc(result.stat) + '. '}${s.settings.format === 'points' && !solo ? `+${result.points} points. ` : ''}${others ? 'Other tables are still playing.' : ''}</p></div>
      </div>
      <button class="btn big" style="background:#fff;color:#1B1440" data-act="backToLobby">Back to lobby</button>
    </div>
  </div>`;
}

// Game buttons use data-act="g:name"; they go to the current game's actions.
function gameAction(name, data, el) {
  const s = room?.state;
  const screen = s && gameScreens[s.settings.game];
  const t = s && (s.myTable || s.watchTable);
  if (!screen || !t || !screen.actions?.[name]) return;
  screen.actions[name](data, el, gameCtx(t, !!s.myTable));
}

// After each render: let the game animate what just happened.
function afterRender() {
  const s = room.state;
  const t = s.myTable || s.watchTable;
  const screen = gameScreens[s.settings.game];
  if (!t || !screen) return;
  const g = t.game;
  const key = `${s.round}:${t.n}:${s.myTable ? 'play' : 'watch'}`;
  const last = ui.lastSeq[key];
  ui.lastSeq[key] = g.seq;
  const fresh = last == null ? [] : (g.events || []).filter((e) => e.seq > last);
  screen.afterRender?.(gameCtx(t, !!s.myTable), fresh, last == null);
}

// A card (or anything) flying from one element to another.
function fly(from, to, delay = 0, html = null) {
  if (!from || !to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const el = document.createElement(html ? 'div' : 'img');
  if (html) el.innerHTML = html; else { el.src = backSrc(room.state.settings.cardBack); el.alt = ''; }
  el.className = 'flying';
  el.style.left = a.left + a.width / 2 - 30 + 'px';
  el.style.top = a.top + a.height / 2 - 43 + 'px';
  document.body.appendChild(el);
  setTimeout(() => {
    el.style.transform = `translate(${b.left + b.width / 2 - (a.left + a.width / 2)}px, ${b.top + b.height / 2 - (a.top + a.height / 2)}px) rotate(12deg) scale(.85)`;
    el.style.opacity = '0.25';
  }, 30 + delay);
  setTimeout(() => el.remove(), 750 + delay);
}

// ---------- waiting room / spectators ----------
function waitingView() {
  const s = room.state;
  const you = s.you;
  const waiting = you.status === 'waiting';
  return `<div class="stack">
    <section class="banner ${waiting ? 'pink' : 'violet'}">
      <div style="font-size:13px;letter-spacing:1.5px;opacity:.92">${waiting ? "YOU'RE IN THE WAITING ROOM" : you.status === 'out' && you.role === 'player' ? "YOU'RE OUT THIS TIME" : 'WATCHING'}</div>
      <h1 style="font-size:clamp(28px,5vw,38px);margin-top:6px">${waiting ? `Round ${s.round} is being played. You'll get a seat when it ends.` : you.role === 'spectator' ? 'Pick a table to watch.' : 'Good game! Stay and watch who wins.'}</h1>
      ${waiting ? `<p style="margin-top:8px">You start at 0 points and play every round from here. This tab will beep when you get a seat, so hang out in There.</p>` : ''}
    </section>
    <section class="panel"><h2 class="section-title">Tables right now</h2>${tablesGrid(true)}</section>
    <section class="panel"><h2 class="section-title">Leaderboard</h2>${leaderboard()}</section>
  </div>`;
}

function tablesGrid(watchable) {
  const s = room.state;
  const grads = ['linear-gradient(130deg,#12B8B0,#3FE0D0)', 'linear-gradient(130deg,#2F8CFF,#6B5BFF)', 'linear-gradient(130deg,#7B5CFF,#C04DFF)', 'linear-gradient(130deg,#8ED82B,#14B88F)', 'linear-gradient(130deg,#FF4D8D,#FF8A3D)'];
  return `<div class="grid" style="--min:230px">${s.tables.map((t, i) => `<div style="border-radius:20px;padding:16px;background:${grads[i % grads.length]};display:flex;flex-direction:column;gap:10px">
    <div class="row" style="justify-content:space-between"><span style="font-family:var(--display);font-weight:800;font-size:20px">Table ${t.n}</span><span class="chip dark">${t.over ? 'Done' : 'Playing'}</span></div>
    <div style="font-size:13px">${t.ids.map((id) => esc(name(id))).join(', ')}</div>
    <div class="timer"><i style="width:${t.progress}%"></i></div>
    ${watchable && s.settings.spectators && !t.over ? `<button class="btn" style="background:rgba(0,0,0,.25);color:#fff;min-height:38px" data-act="watch" data-n="${t.n}">Watch</button>` : ''}
    </div>`).join('')}</div>`;
}

function leaderboard(limit = 50) {
  const s = room.state;
  const rows = s.players.filter((p) => p.role === 'player').sort((a, b) => b.score - a.score || b.wins - a.wins).slice(0, limit);
  let place = 0; let prev = null;
  return `<div class="stack" style="gap:8px">${rows.map((p, i) => {
    const key = s.settings.format === 'points' ? p.score : p.wins;
    if (key !== prev) { place = i + 1; prev = key; }
    return `<div class="list-row ${place === 1 && key > 0 ? 'first' : ''}"><span style="width:26px;font-family:var(--display);font-size:20px">${place}</span>${avatar(p, 34)}<span style="flex:1">${esc(p.name)}${p.id === s.you?.id ? ' (you)' : ''}</span><span class="muted" style="font-size:12px;${place === 1 && key > 0 ? 'color:inherit' : ''}">${p.status === 'out' ? 'out' : p.status === 'waiting' ? 'waiting' : ''}</span><span style="font-family:var(--display);font-size:20px;min-width:40px;text-align:right">${s.settings.format === 'points' ? p.score : p.wins + (p.wins === 1 ? ' win' : ' wins')}</span></div>`;
  }).join('')}</div>`;
}

// ---------- host dashboard ----------
function dashboardView() {
  const s = room.state;
  const playing = s.tables.reduce((n, t) => n + t.ids.length, 0);
  const done = s.tables.filter((t) => t.over).length;
  const stat = (label, value, grad) => `<div style="border-radius:24px;padding:16px 18px;background:${grad}"><div style="font-size:13px;opacity:.9">${label}</div><div style="font-family:var(--display);font-weight:800;font-size:34px;line-height:1.1">${value}</div></div>`;
  return `<div class="stack">
    <div class="row">
      <button class="btn" data-act="pause">${s.paused ? 'Resume event' : 'Pause event'}</button>
      <button class="btn ${s.locked ? 'gold' : ''}" data-act="lock">${s.locked ? 'Room locked · Unlock' : 'Lock room'}</button>
      ${s.wrapping ? '<span class="chip gold">Wrapping up</span>' : '<button class="btn" data-act="wrap">Wrap up event</button>'}
      <button class="btn danger" data-act="endEvent">End now</button>
    </div>
    ${announceBox()}
    <div class="grid" style="--min:180px">
      ${stat('Round', `${s.round}${s.settings.format === 'points' ? ' of ' + s.settings.rounds : ''}`, 'var(--teal)')}
      ${stat('Playing', `${playing} at ${s.tables.length} table${s.tables.length === 1 ? '' : 's'}`, 'var(--blue)')}
      ${stat('Waiting room', s.waiting.length, 'var(--pink)')}
      ${stat('Tables finished', `${done} of ${s.tables.length}`, 'var(--violet)')}
    </div>
    <div class="row" style="align-items:flex-start;gap:18px">
      <div style="flex:999 1 560px;min-width:0;--min:260px" class="grid">
        ${s.tables.map((t) => `<div class="glow"><div class="panel stack" style="gap:10px">
          <div class="row" style="justify-content:space-between"><h3 style="font-size:22px">Table ${t.n}</h3><span class="tag">${t.over ? 'Finished' : 'Playing'}</span></div>
          ${t.players.map((p) => { const pl = P(p.id); const r = t.result?.find((x) => x.id === p.id); return `<div class="row" style="gap:10px;font-size:14px">${avatar(pl, 30)}<span style="flex:1;min-width:0">${esc(name(p.id))}${t.turn === p.id && !t.over ? ' · <span style="color:#FFB547">turn</span>' : ''}${pl?.afk ? ' <span class="chip afk-chip" style="min-height:22px;padding:0 8px;font-size:11px">AFK</span>' : ''}</span><span class="muted" style="font-size:12px">${r ? (r.place === 1 ? 'Winner' : ordinal(r.place)) : pl && !pl.connected ? '<span style="color:#FFB547">Disconnected</span>' : esc(p.note || '')}</span>${!t.over && pl && pl.status !== 'left' ? `<button class="btn ${pl.afk ? 'gold' : 'ghost'}" style="min-height:32px;padding:0 10px;font-size:12px" data-act="afk" data-id="${p.id}" data-on="${pl.afk ? '0' : '1'}" aria-label="${pl.afk ? `Give ${esc(name(p.id))} their turns back` : `Mark ${esc(name(p.id))} AFK`}">${pl.afk ? 'Un-AFK' : 'AFK'}</button>` : ''}</div>`; }).join('')}
          <div class="timer" style="background:var(--bg)"><i style="width:${t.progress}%;background:var(--teal)"></i></div>
        </div></div>`).join('')}
      </div>
      <aside class="stack" style="flex:1 1 300px">
        <section class="panel"><h2 class="section-title" style="font-size:20px">Players</h2><div class="stack" style="gap:8px">
          ${s.players.filter((p) => p.status !== 'left' && !p.isHost).map((p) => `<div class="row" style="gap:10px;font-size:14px">${avatar(p, 30)}<span style="flex:1">${esc(p.name)}</span><span class="muted" style="font-size:12px">${p.afk ? 'AFK' : p.status === 'waiting' ? 'waiting' : p.role === 'spectator' ? 'watching' : ''}</span><button class="btn ghost" style="min-height:34px;padding:0 10px;font-size:12px" data-act="remove" data-id="${p.id}">Remove</button></div>`).join('') || '<span class="muted">Nobody else yet.</span>'}
        </div></section>
        <section class="panel"><h2 class="section-title" style="font-size:20px">Activity</h2><div class="stack" style="gap:6px;font-size:13px;color:#C9D0EA">
          ${(s.host?.activity || []).slice().reverse().map((a) => `<div>${esc(a.text)}</div>`).join('')}
        </div></section>
      </aside>
    </div>
  </div>`;
}

// ---------- between rounds / finished ----------
function roundResults() {
  const s = room.state;
  if (!s.lastResults) return '';
  return `<div class="grid" style="--min:240px">${s.tables.map((t) => `<div class="panel" style="background:var(--bg)">
    <h3 style="font-size:20px;margin-bottom:10px">Table ${t.n}</h3>
    ${(t.result || []).map((r) => `<div class="row" style="gap:10px;font-size:14px;padding:4px 0">${avatar(P(r.id), 28)}<span style="flex:1">${esc(name(r.id))}</span><span>${r.place === 1 ? 'Winner' : ordinal(r.place)}${s.settings.format === 'points' ? ` · +${r.points}` : ''}</span></div>`).join('')}
  </div>`).join('')}</div>`;
}

function betweenView() {
  const s = room.state;
  const you = s.you;
  return `<div class="stack">
    <section class="banner teal"><div style="font-size:13px;letter-spacing:1.5px;opacity:.92">ROUND ${s.round} FINISHED</div><h1 style="font-size:clamp(30px,5vw,42px);margin-top:6px">${you.isHost ? 'Start the next round when everyone is ready.' : 'Nice one! The host will start the next round soon.'}</h1></section>
    <section class="panel"><h2 class="section-title">How the tables went</h2>${roundResults()}</section>
    ${you.isHost ? hostControls('between') : ''}
    <section class="panel"><h2 class="section-title">Leaderboard</h2>${leaderboard()}</section>
  </div>`;
}

function finishedView() {
  const s = room.state;
  const champs = (s.champion || []).map((id) => name(id));
  return `<div class="stack">
    <section class="banner teal" style="text-align:center;padding:40px 24px">
      <div style="font-size:14px;letter-spacing:2px;opacity:.92">${esc(s.settings.eventName.toUpperCase())} · FINAL</div>
      <h1 style="font-size:clamp(34px,7vw,60px);margin-top:10px">${champs.length ? `${champs.map(esc).join(' & ')} win${champs.length === 1 ? 's' : ''}!` : 'Event over'}</h1>
      <p style="margin-top:10px">Thanks for playing.</p>
    </section>
    <section class="panel"><h2 class="section-title">Final leaderboard</h2>${leaderboard()}</section>
    <div class="row" style="justify-content:center"><a class="btn primary big" href="#/">Back home</a>${s.you.isHost ? '<a class="btn big" href="#/host">Host another event</a>' : ''}</div>
  </div>`;
}

route();
