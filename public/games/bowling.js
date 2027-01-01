// Retro Bowling lane. Swipe the ball up the lane (or use the sliders).
// The server decides what falls; this screen animates the path it sends.
const CALLS = {
  strike: ['STRIKE!', '#FFF6C8', '#FF4DB8'],
  double: ['DOUBLE!', '#FFF6C8', '#FF4DB8'],
  turkey: ['TURKEY!', '#FFE8B0', '#FF8A3D'],
  spare: ['SPARE!', '#C9FFF8', '#3FE0D0'],
  gutter: ['GUTTER', '#D6D0E8', '#7B5CFF'],
  split: ['SPLIT!', '#FFD6E4', '#E23B4E'],
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mine = (ctx) => ctx.seated && ctx.g.turn === ctx.you.id && !ctx.g.over && !ctx.paused;

// Lane coordinates (x across -1..1, y from foul line 0 to head pin 1) to the SVG.
const hw = (y) => 200 - y * 125;
const toSvg = (x, y) => [300 + x * hw(y), 600 - y * 490];

export function turnText(ctx) {
  if (mine(ctx)) return 'Your throw: swipe the ball up the lane';
  return `${ctx.name(ctx.g.turn)} is up`;
}

const pinSpot = (px, pz) => { const y = 1 + pz * 0.07; return [...toSvg(px, y), hw(y) / 200 * 1.35]; };

function pinSVG(px, pz, cls = '') {
  const [sx, sy, k] = pinSpot(px, pz);
  // Outer group places the pin; the inner one can be animated by CSS.
  return `<g transform="translate(${sx.toFixed(1)} ${sy.toFixed(1)}) scale(${k.toFixed(3)})"><g class="bw-pin ${cls}"><ellipse cx="0" cy="12" rx="9" ry="3" fill="#000" opacity=".35"/><path d="M0 -16 C6 -16 6 -8 4 -4 C8 2 9 8 6 12 L-6 12 C-9 8 -8 2 -4 -4 C-6 -8 -6 -16 0 -16Z" fill="#fff"/><rect x="-4" y="-9" width="8" height="2.5" fill="#E23B4E"/></g></g>`;
}

export function laneSVG(pins, standing, { ball = true, fallen = [] } = {}) {
  const [l0] = toSvg(-1, 0); const [r0] = toSvg(1, 0);
  const [lt, tt] = toSvg(-1, 1.14); const [rt] = toSvg(1, 1.14);
  const [gl0] = toSvg(-1.14, 0); const [gr0] = toSvg(1.14, 0);
  const [glt] = toSvg(-1.14, 1.14); const [grt] = toSvg(1.14, 1.14);
  const arrowY = 0.42;
  const arrows = [-0.6, -0.3, 0, 0.3, 0.6].map((x) => { const [sx, sy] = toSvg(x, arrowY); return `<polygon points="${sx - 7},${sy + 12} ${sx},${sy - 10} ${sx + 7},${sy + 12}" fill="#FF4DB8" opacity=".9"/>`; }).join('');
  const dots = [-0.6, -0.3, 0, 0.3, 0.6].map((x) => { const [sx, sy] = toSvg(x, 0.2); return `<circle cx="${sx}" cy="${sy}" r="4" fill="#FFB547"/>`; }).join('');
  const order = pins.map((p, i) => i).sort((a, b) => pins[b][1] - pins[a][1]); // draw back rows first
  return `<svg viewBox="0 0 600 640" preserveAspectRatio="xMidYMid meet" class="bw-svg" aria-hidden="true">
    <defs>
      <linearGradient id="bwwood" x1="0" x2="1"><stop offset="0" stop-color="#C98A4B"/><stop offset=".5" stop-color="#E3AE6C"/><stop offset="1" stop-color="#C98A4B"/></linearGradient>
      <pattern id="bwplanks" width="16" height="640" patternUnits="userSpaceOnUse"><rect width="16" height="640" fill="url(#bwwood)"/><rect x="15" width="1" height="640" fill="#9C6533" opacity=".6"/></pattern>
      <radialGradient id="bwball" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#FF9BE3"/><stop offset=".5" stop-color="#C04DFF"/><stop offset="1" stop-color="#4B1682"/></radialGradient>
    </defs>
    <rect width="600" height="640" fill="#140A22"/>
    <polygon points="${gl0},600 ${gr0},600 ${grt},${tt} ${glt},${tt}" fill="#0C0616"/>
    <polygon points="${l0},600 ${r0},600 ${rt},${tt} ${lt},${tt}" fill="url(#bwplanks)"/>
    <line x1="${gl0}" y1="600" x2="${glt}" y2="${tt}" stroke="#3FE0D0" stroke-width="3" opacity=".85"/>
    <line x1="${gr0}" y1="600" x2="${grt}" y2="${tt}" stroke="#FF4DB8" stroke-width="3" opacity=".85"/>
    ${arrows}${dots}
    <rect x="${l0}" y="596" width="${r0 - l0}" height="4" fill="#3FE0D0" opacity=".8"/>
    ${order.map((i) => (standing[i] || fallen.includes(i) ? pinSVG(pins[i][0], pins[i][1], fallen.includes(i) ? 'fall' : '') : '')).join('')}
    ${ball ? '<g data-ball><circle cx="300" cy="575" r="30" fill="url(#bwball)"/><circle cx="292" cy="565" r="4" fill="#2A0A4A"/><circle cx="304" cy="563" r="4" fill="#2A0A4A"/><circle cx="298" cy="576" r="5" fill="#2A0A4A"/></g>' : ''}
  </svg>`;
}

function sheet(ctx) {
  const { g, esc } = ctx;
  const head = `<span class="bw-h">PLAYER</span>${[...Array(10).keys()].map((i) => `<span class="bw-h" style="text-align:center">${i + 1}</span>`).join('')}<span class="bw-h" style="text-align:center">TOTAL</span>`;
  const rows = g.players.map((p) => {
    const pl = ctx.P(p.id) || { name: ctx.name(p.id), color: '#fff' };
    const up = g.turn === p.id;
    const cur = p.frames.length && p.totals[p.frames.length - 1] == null ? p.frames.length - 1 : p.frames.length;
    return `<span class="bw-name" style="color:${esc(pl.color)};${up ? 'background:#2A1646' : ''}">${esc(pl.name.toUpperCase())}</span>${[...Array(10).keys()].map((i) => {
      const m = p.frames[i] || [];
      return `<span class="bw-frame ${up && i === cur ? 'now' : ''}" style="${up ? 'background:#2A1646' : ''}"><span class="bw-marks">${m.map((x) => `<i class="${x === 'X' ? 'x' : x === '/' ? 's' : ''}">${esc(x)}</i>`).join('')}</span><span class="bw-total">${p.totals[i] ?? ''}</span></span>`;
    }).join('')}<span class="bw-score" style="${up ? 'background:#2A1646' : ''}">${p.score}</span>`;
  }).join('');
  return `<section class="bw-sheet-wrap"><div class="bw-sheet-scroll"><div class="bw-sheet">${head}${rows}</div></div></section>`;
}

export function render(ctx) {
  const { g, ui } = ctx;
  const can = mine(ctx) && !ui.thrown;
  const showStanding = ui.animating ? ui.prevStanding || g.standing : g.standing;
  return `
  ${sheet(ctx)}
  <div class="row" style="align-items:flex-start;gap:20px">
    <section class="bw-lane" data-lane ${can ? 'data-can="1"' : ''}>
      ${laneSVG(g.pins, showStanding, { ball: !ui.animating })}
      ${can ? '<div class="bw-hint">Drag the ball up the lane · curve your swipe to hook</div>' : ''}
    </section>
    <aside class="stack" style="flex:1 1 260px">
      ${ctx.seated && mine(ctx) ? `<section class="panel stack" style="gap:12px">
        <h3 style="font-size:20px">Or use sliders</h3>
        <label class="field">Aim<input type="range" min="-100" max="100" value="${ui.aim ?? 20}" data-slider="aim"></label>
        <label class="field">Hook<input type="range" min="-100" max="100" value="${ui.spin ?? -30}" data-slider="spin"></label>
        <label class="field">Power<input type="range" min="10" max="100" value="${ui.power ?? 70}" data-slider="power"></label>
        <button class="btn primary big" data-act="g:roll" ${can ? '' : 'disabled'}>Roll</button>
      </section>` : ''}
      <section class="panel"><div style="font-family:'Press Start 2P',monospace;font-size:10px;color:#3FE0D0;margin-bottom:8px">LANE TALK</div>
        <div class="stack" style="gap:6px;font-size:14px">${g.log.slice().reverse().map((l) => `<div>${ctx.names(l.text)}</div>`).join('') || '<div class="muted">First ball coming up!</div>'}</div></section>
    </aside>
  </div>`;
}

function sendThrow(ctx, input) {
  ctx.ui.thrown = true;
  ctx.send({ t: 'throw', ...input });
  setTimeout(() => { ctx.ui.thrown = false; }, 2500);
}

export const actions = {
  roll(d, el, ctx) {
    const v = (name, def) => Number(ctx.el(`[data-slider="${name}"]`)?.value ?? def);
    ctx.ui.aim = v('aim', 20); ctx.ui.spin = v('spin', -30); ctx.ui.power = v('power', 70);
    sendThrow(ctx, { aim: ctx.ui.aim / 100 * 0.9, angle: -ctx.ui.aim / 100 * 0.35, speed: ctx.ui.power / 100, spin: ctx.ui.spin / 100 });
  },
};

// Swipe handling, attached after each render.
function attachSwipe(ctx) {
  const lane = ctx.el('[data-lane][data-can]');
  const svg = lane?.querySelector('svg');
  const ball = svg?.querySelector('[data-ball]');
  if (!svg || !ball) return;
  const toLocal = (e) => {
    const r = svg.getBoundingClientRect();
    const scale = Math.min(r.width / 600, r.height / 640);
    const ox = r.left + (r.width - 600 * scale) / 2;
    const oy = r.top + (r.height - 640 * scale) / 2;
    return { x: (e.clientX - ox) / scale, y: (e.clientY - oy) / scale, t: performance.now() };
  };
  let pts = null;
  svg.style.touchAction = 'none';
  svg.addEventListener('pointerdown', (e) => {
    const p = toLocal(e);
    if (p.y < 420) return; // start near the bottom of the lane
    pts = [p];
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pts) return;
    const p = toLocal(e);
    pts.push(p);
    if (pts.length > 60) pts.splice(1, 1);
    ball.setAttribute('transform', `translate(${(p.x - pts[0].x).toFixed(1)} ${Math.min(0, p.y - pts[0].y).toFixed(1)})`);
  });
  const finish = () => {
    if (!pts) return;
    const p0 = pts[0]; const pN = pts[pts.length - 1];
    const dy = p0.y - pN.y;
    const all = pts; pts = null;
    if (dy < 60) { ball.removeAttribute('transform'); ctx.toast('Swipe further up the lane to throw'); return; }
    const dt = Math.max(60, pN.t - p0.t);
    const third = Math.max(1, Math.floor(all.length / 3));
    const slope = (a, b) => (b.x - a.x) / Math.max(1, a.y - b.y);
    const startSlope = slope(all[0], all[third]);
    const endSlope = slope(all[all.length - 1 - third], pN);
    sendThrow(ctx, {
      aim: clamp((p0.x - 300) / 200, -1, 1),
      angle: clamp(slope(p0, pN) * 1.4, -1, 1),
      speed: clamp(dy / dt / 1.1, 0.1, 1),
      spin: clamp((endSlope - startSlope) * 1.6, -1, 1),
    });
  };
  svg.addEventListener('pointerup', finish);
  svg.addEventListener('pointercancel', () => { pts = null; ball.removeAttribute('transform'); });
}

// The pinsetter, like a real alley: the sweep bar drops in front of the pins,
// the setter table comes down and lifts any pins still standing, the bar
// sweeps the fallen pins (the "deadwood") into the pit, then the table puts the
// standing pins back. After a strike or the end of a frame, everything is swept
// and the table lowers a fresh rack.
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
function pinsetter(svg, pins, deck, left, next) {
  const ns = 'http://www.w3.org/2000/svg';
  const same = next.every((st, i) => st === left[i]) && left.some(Boolean);
  // Pins on the deck now: the ones standing, and the fallen ones lying down.
  // (`deck` is what this ball faced; pins swept after an earlier ball aren't there.)
  const fallen = pins.map((p, i) => i).filter((i) => deck[i] && (same ? !left[i] : true));
  const keep = same ? pins.map((p, i) => i).filter((i) => left[i]) : [];
  const fresh = same ? [] : pins.map((p, i) => i).filter((i) => next[i]);
  const order = (ids) => ids.slice().sort((a, b) => pins[b][1] - pins[a][1]);
  // Start from a bare lane, then draw every moving part on top.
  const bare = document.createElement('div');
  bare.innerHTML = laneSVG(pins, Array(10).fill(false), { ball: false });
  svg.replaceChildren(...bare.firstElementChild.childNodes);
  const add = (html) => { const g = document.createElementNS(ns, 'g'); g.innerHTML = html; svg.appendChild(g); return g; };
  const dead = order(fallen).map((i) => {
    const wasUp = left[i];
    const g = add(pinSVG(pins[i][0], pins[i][1], wasUp ? '' : 'lying'));
    return { g, sy: pinSpot(pins[i][0], pins[i][1])[1] };
  });
  const kept = add(order(keep).map((i) => pinSVG(pins[i][0], pins[i][1])).join(''));
  const rack = add(order(fresh).map((i) => pinSVG(pins[i][0], pins[i][1])).join(''));
  rack.style.opacity = '0';
  const [bl] = toSvg(-1.05, 0.93); const [br] = toSvg(1.05, 0.93);
  const GUARD = 128;
  const bar = add(`<rect x="${bl}" y="-6" width="${br - bl}" height="12" rx="6" fill="#FF4DB8"/><rect x="${bl}" y="-2" width="${br - bl}" height="3" fill="#FFD6F0"/>`);
  bar.setAttribute('filter', 'drop-shadow(0 0 6px #FF4DB8)');
  const grips = pins.map((p) => { const [sx, sy] = pinSpot(p[0], p[1]); return `<circle class="bw-grip" cx="${sx.toFixed(1)}" cy="${(sy - 4).toFixed(1)}" r="11"/>`; }).join('');
  const table = add(`<rect x="196" y="-34" width="208" height="160" rx="16" fill="#1B0F2E" fill-opacity=".62" stroke="#3FE0D0" stroke-width="3"/>
    <rect x="196" y="-34" width="208" height="14" rx="7" fill="#3FE0D0" opacity=".35"/>
    <line x1="212" y1="118" x2="388" y2="118" stroke="#3FE0D0" stroke-width="2" stroke-dasharray="6 6" opacity=".6"/>${grips}`);
  const gripEls = [...table.querySelectorAll('.bw-grip')];
  const gripOn = (ids, on) => gripEls.forEach((c, i) => c.classList.toggle('on', on && ids.includes(i)));
  // Timeline pieces: [start ms, end ms, fn(k 0..1)].
  const UP = -190; const HOLD = -80;
  const steps = [];
  let t = 0;
  const at = (ms, fn, len = 0) => { steps.push([t, t + len, fn]); t += ms; };
  const setTable = (y) => table.setAttribute('transform', `translate(0 ${y.toFixed(1)})`);
  const setBar = (y, o = 1) => { bar.setAttribute('transform', `translate(0 ${y.toFixed(1)})`); bar.style.opacity = o; };
  setTable(UP); setBar(GUARD, 0);
  at(260, (k) => setBar(GUARD, k), 260); // guard bar drops
  if (same) {
    at(420, (k) => setTable(UP + (0 - UP) * ease(k)), 420); // table comes down
    at(220, () => gripOn(keep, true)); // grabs the standing pins
    at(380, (k) => { const y = HOLD * ease(k); setTable(y); kept.setAttribute('transform', `translate(0 ${y.toFixed(1)})`); }, 380); // lifts them
  }
  at(650, (k) => { // sweep the deadwood into the pit
    const y = GUARD + (-60 - GUARD) * ease(k);
    setBar(y);
    for (const d of dead) {
      const push = Math.min(0, y - d.sy - 10);
      d.g.setAttribute('transform', `translate(0 ${push.toFixed(1)})`);
      d.g.style.opacity = String(Math.max(0, Math.min(1, (d.sy + push + 10) / 40)));
    }
  }, 650);
  at(300, (k) => setBar(-60 + (GUARD + 60) * ease(k), k < 0.5 ? 1 - k * 2 : (k - 0.5) * 2), 300); // bar comes back
  if (same) {
    at(380, (k) => { const y = HOLD - HOLD * ease(k); setTable(y); kept.setAttribute('transform', `translate(0 ${y.toFixed(1)})`); }, 380); // sets them back down
    at(180, () => gripOn(keep, false));
  } else {
    at(460, (k) => { setTable(UP + (0 - UP) * ease(k)); rack.style.opacity = k > 0.9 ? '1' : '0'; }, 460); // new rack comes down
    at(200, () => { rack.style.opacity = '1'; gripOn(fresh, true); });
    at(160, () => gripOn(fresh, false));
  }
  at(420, (k) => { setTable(UP * ease(k)); setBar(GUARD, 1 - k); }, 420); // table and bar go back up
  const total = t;
  return new Promise((done) => {
    const t0 = performance.now();
    const fired = new Set();
    const frame = (now) => {
      const el = now - t0;
      steps.forEach(([a, b, fn], i) => {
        if (b === a) { if (el >= a && !fired.has(i)) { fired.add(i); fn(1); } return; }
        if (el >= a && !fired.has(i)) { fn(Math.min(1, (el - a) / (b - a))); if (el >= b) fired.add(i); }
      });
      if (el < total) requestAnimationFrame(frame); else done();
    };
    requestAnimationFrame(frame);
  });
}

// Plays a throw on top of the lane so new state arriving doesn't cut it short.
function playThrow(ctx, e, before, next) {
  const lane = ctx.el('[data-lane]');
  if (!lane) return Promise.resolve();
  const r = lane.getBoundingClientRect();
  const box = document.createElement('div');
  box.className = 'bw-overlay';
  Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  box.innerHTML = laneSVG(ctx.g.pins, before, { ball: false });
  document.body.appendChild(box);
  const svg = box.querySelector('svg');
  const ns = 'http://www.w3.org/2000/svg';
  const ball = document.createElementNS(ns, 'circle');
  ball.setAttribute('fill', 'url(#bwball)');
  svg.appendChild(ball);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rollMs = reduce ? 10 : 1500;
  return new Promise((done) => {
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.max(0, Math.min(1, (now - t0) / rollMs));
      const f = k * (e.path.length - 1);
      const i = Math.floor(f);
      const a = e.path[i]; const b = e.path[Math.min(i + 1, e.path.length - 1)];
      const x = a[0] + (b[0] - a[0]) * (f - i);
      const y = a[1] + (b[1] - a[1]) * (f - i);
      const [sx, sy] = toSvg(x, y);
      ball.setAttribute('cx', sx);
      ball.setAttribute('cy', sy - 4);
      ball.setAttribute('r', (30 * hw(y) / 200).toFixed(1));
      if (k < 1) { requestAnimationFrame(step); return; }
      // Knock the pins down.
      box.innerHTML = laneSVG(ctx.g.pins, before.map((s, idx) => s && !e.down.includes(idx)), { ball: false, fallen: e.down });
      const call = e.call && CALLS[e.call];
      if (call) {
        const c = document.createElement('div');
        c.className = 'bw-call';
        c.innerHTML = `<span style="color:${call[1]};text-shadow:0 0 12px ${call[2]},0 0 30px ${call[2]},0 0 60px ${call[2]}">${call[0]}</span>`;
        box.appendChild(c);
        ctx.beep(e.call === 'gutter' ? 'turn' : 'win');
      } else if (e.count) {
        const c = document.createElement('div');
        c.className = 'bw-call small';
        c.textContent = `${e.count} pin${e.count === 1 ? '' : 's'}`;
        box.appendChild(c);
      }
      const left = before.map((st, idx) => st && !e.down.includes(idx));
      setTimeout(() => {
        if (reduce || !next) { box.remove(); done(); return; }
        box.querySelectorAll('.bw-call').forEach((el) => el.remove());
        pinsetter(box.querySelector('svg'), ctx.g.pins, before, left, next).then(() => { box.remove(); done(); });
      }, reduce ? 600 : call ? 1700 : 1000);
    };
    requestAnimationFrame(step);
  });
}

export function afterRender(ctx, fresh, first) {
  const { ui, g } = ctx;
  const throws = fresh.filter((e) => e.kind === 'throw');
  if (throws.length && !first) {
    let before = ui.prevStanding || Array(10).fill(true);
    ui.animating = true;
    const racks = throws.map((e) => {
      const rack = e.ball === 1 || before.every((s) => !s) ? Array(10).fill(true) : before;
      before = rack.map((s, i) => s && !e.down.includes(i));
      return rack;
    });
    let chain = Promise.resolve();
    throws.forEach((e, i) => {
      const next = i + 1 < throws.length ? racks[i + 1] : g.over ? null : g.standing.slice();
      chain = chain.then(() => playThrow(ctx, e, racks[i], next));
    });
    chain.then(() => { ui.animating = false; ui.prevStanding = g.standing.slice(); ctx.rerender(); });
    return;
  }
  if (!ui.animating) ui.prevStanding = g.standing.slice();
  attachSwipe(ctx);
}
