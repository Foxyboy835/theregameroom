// Battleship: fleet setup with Ready, then firing at the enemy grid.
const LETTERS = 'ABCDEFGHIJ';
const key = (x, y) => `${x},${y}`;

function cellsOf(s, size) {
  return Array.from({ length: size }, (_, i) => (s.dir === 'v' ? [s.x, s.y + i] : [s.x + i, s.y]));
}

const side = (g, id) => g.sides.find((s) => s.id === id);

export function turnText(ctx) {
  const { g, you } = ctx;
  if (g.phase === 'setup') {
    if (!ctx.seated) return 'Fleets are getting ready';
    return side(g, you.id).ready ? `Waiting for ${ctx.name(g.enemy)} to get ready` : 'Place your ships, then tap Ready';
  }
  if (ctx.seated && g.turn === you.id) return 'Your turn: fire at their waters';
  return `${ctx.name(g.turn)} is aiming…`;
}

function grid({ size, cell, label, clickable, act }) {
  let html = `<div class="bs-grid" role="grid" aria-label="${label}"><span></span>${[...Array(size).keys()].map((x) => `<span class="bs-head">${LETTERS[x]}</span>`).join('')}`;
  for (let y = 0; y < size; y++) {
    html += `<span class="bs-head">${y + 1}</span>`;
    for (let x = 0; x < size; x++) {
      const c = cell(x, y);
      html += `<button class="bs-cell ${c.cls || ''}" data-x="${x}" data-y="${y}" ${clickable(x, y) ? `data-act="${act}"` : 'disabled'} aria-label="${LETTERS[x]}${y + 1}${c.label ? ', ' + c.label : ''}">${c.inner || ''}</button>`;
    }
  }
  return html + '</div>';
}

const MARK = { hit: '<span class="bs-hit" aria-hidden="true"></span>', miss: '<span class="bs-miss" aria-hidden="true"></span>' };

export function render(ctx) {
  const { g, you, esc, ui } = ctx;
  const size = g.size;
  if (g.phase === 'setup' && ctx.seated) return setupView(ctx);

  const me = ctx.seated ? you.id : g.players[0];
  const them = ctx.seated ? g.enemy : g.players[1];
  const myShots = side(g, me).shots; // my shots at them
  const theirShots = side(g, them).shots; // their shots at me
  const sunkByMe = new Set(side(g, me).sunk.flatMap((s) => s.cells.map(([x, y]) => key(x, y))));
  const myShipCells = new Set();
  if (ctx.seated && g.fleet) g.fleet.forEach((s) => cellsOf(s, s.size).forEach(([x, y]) => myShipCells.add(key(x, y))));
  if (g.reveal) g.reveal[me].forEach((s) => s.cells.forEach(([x, y]) => myShipCells.add(key(x, y))));
  const theirRevealed = new Set(g.reveal ? g.reveal[them].flatMap((s) => s.cells.map(([x, y]) => key(x, y))) : []);
  const canFire = ctx.seated && g.turn === you.id && !g.over && !ctx.paused;
  const recent = ui.boom || {};

  const enemyGrid = grid({
    size, label: `${esc(ctx.name(them))}'s waters`, act: 'g:fire',
    clickable: (x, y) => canFire && !myShots[key(x, y)],
    cell: (x, y) => {
      const k = key(x, y);
      const r = myShots[k];
      const cls = [r ? r : '', sunkByMe.has(k) ? 'sunk' : '', !r && theirRevealed.has(k) ? 'ship ghost' : '', recent[`${me}:${k}`] ? 'fresh' : ''].join(' ');
      return { cls, inner: r ? MARK[r] : '', label: r ? (sunkByMe.has(k) ? 'sunk' : r) : '' };
    },
  });
  const myGrid = grid({
    size, label: `${ctx.seated ? 'Your' : esc(ctx.name(me)) + "'s"} fleet`, act: '',
    clickable: () => false,
    cell: (x, y) => {
      const k = key(x, y);
      const r = theirShots[k];
      const cls = [myShipCells.has(k) ? 'ship' : '', r || '', recent[`${them}:${k}`] ? 'fresh' : ''].join(' ');
      return { cls, inner: r ? MARK[r] : '', label: [myShipCells.has(k) ? 'ship' : '', r || ''].filter(Boolean).join(', ') };
    },
  });
  const left = (id) => `${side(g, g.players.find((p) => p !== id)).left ?? 0}`;
  return `
  <div class="row" style="align-items:flex-start;gap:20px">
    <section class="panel bs-panel" style="flex:1 1 380px;background:linear-gradient(160deg,#0E3050,#0B1A33)">
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="font-size:22px">${ctx.seated ? 'Their waters' : esc(ctx.name(them)) + "'s waters"}</h2><span class="chip">${left(them)} ships left</span></div>
      ${enemyGrid}
      <p class="muted" style="font-size:13px;margin-top:10px">${canFire ? 'Tap a square to fire.' : g.over ? '' : 'Wait for your turn.'}</p>
    </section>
    <section class="panel bs-panel" style="flex:1 1 380px;background:linear-gradient(160deg,#102A3E,#0B1626)">
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="font-size:22px">${ctx.seated ? 'Your fleet' : esc(ctx.name(me)) + "'s fleet"}</h2><span class="chip">${left(me)} ships left</span></div>
      ${myGrid}
      <div class="talk" style="margin-top:12px;background:rgba(0,0,0,.25)">${g.log.map((l) => `<div>${ctx.names(l.text)}</div>`).join('') || '<div>Battle stations!</div>'}</div>
    </section>
  </div>`;
}

function setupView(ctx) {
  const { g, you, esc, ui } = ctx;
  const ready = side(g, you.id).ready;
  const enemyReady = side(g, g.enemy).ready;
  const fleet = g.fleet;
  const sel = ui.sel || null;
  const owner = {};
  fleet.forEach((s) => cellsOf(s, s.size).forEach(([x, y]) => { owner[key(x, y)] = s.name; }));
  const board = grid({
    size: g.size, label: 'Your fleet', act: 'g:placeAt',
    clickable: () => !ready,
    cell: (x, y) => {
      const k = key(x, y);
      const name = owner[k];
      return { cls: [name ? 'ship' : '', name && name === sel ? 'selected' : ''].join(' '), label: name || '' };
    },
  });
  return `
  <div class="row" style="align-items:flex-start;gap:20px">
    <section class="panel bs-panel" style="flex:2 1 420px;background:linear-gradient(160deg,#0E3050,#0B1A33)">
      <h2 style="font-size:22px;margin-bottom:10px">Place your fleet</h2>
      ${board}
      <p class="muted" style="font-size:13px;margin-top:10px">${ready ? "You're locked in. Tap Ready again if you want to move ships." : sel ? `Tap a square to move your ${esc(sel)} there.` : 'Tap a ship below, then tap where it should go.'}</p>
    </section>
    <aside class="stack" style="flex:1 1 260px">
      <section class="panel stack" style="gap:10px">
        <h3 style="font-size:20px">Ships</h3>
        ${fleet.map((s) => `<button class="btn ${sel === s.name ? 'blue' : ''}" style="justify-content:space-between" data-act="g:select" data-name="${esc(s.name)}" ${ready ? 'disabled' : ''}><span>${esc(s.name)}</span><span style="letter-spacing:2px">${'■'.repeat(s.size)}</span></button>`).join('')}
        <div class="row">
          <button class="btn" data-act="g:rotate" ${ready || !sel ? 'disabled' : ''}>Rotate</button>
          <button class="btn" data-act="g:shuffle" ${ready ? 'disabled' : ''}>Shuffle</button>
        </div>
      </section>
      <section class="panel stack" style="gap:10px">
        <div class="row" style="justify-content:space-between"><span>${esc(ctx.name(g.enemy))}</span><span class="chip ${enemyReady ? 'gold' : ''}">${enemyReady ? '✓ Ready' : 'Placing ships'}</span></div>
        <button class="btn ${ready ? 'gold' : 'primary'} big" data-act="g:ready">${ready ? '✓ Ready (tap to unlock)' : 'Ready'}</button>
      </section>
    </aside>
  </div>`;
}

function sendFleet(ctx, fleet) {
  ctx.send({ t: 'place', ships: fleet.map((s) => ({ name: s.name, x: s.x, y: s.y, dir: s.dir })) });
}

function fits(ctx, ship) {
  const used = new Set();
  for (const s of ctx.g.fleet) if (s.name !== ship.name) cellsOf(s, s.size).forEach(([x, y]) => used.add(key(x, y)));
  return cellsOf(ship, ship.size).every(([x, y]) => x >= 0 && y >= 0 && x < ctx.g.size && y < ctx.g.size && !used.has(key(x, y)));
}

export const actions = {
  select(d, el, ctx) { ctx.ui.sel = ctx.ui.sel === d.name ? null : d.name; ctx.rerender(); },
  placeAt(d, el, ctx) {
    const x = Number(d.x); const y = Number(d.y);
    let name = ctx.ui.sel;
    if (!name) {
      // Tapping a ship selects it.
      const hit = ctx.g.fleet.find((s) => cellsOf(s, s.size).some(([cx, cy]) => cx === x && cy === y));
      if (hit) { ctx.ui.sel = hit.name; ctx.rerender(); }
      return;
    }
    const ship = ctx.g.fleet.find((s) => s.name === name);
    const moved = { ...ship, x, y };
    if (!fits(ctx, moved)) { ctx.toast("That spot doesn't fit. Try another or rotate.", true); return; }
    ctx.ui.sel = null;
    sendFleet(ctx, ctx.g.fleet.map((s) => (s.name === name ? moved : s)));
  },
  rotate(d, el, ctx) {
    const ship = ctx.g.fleet.find((s) => s.name === ctx.ui.sel);
    if (!ship) return;
    const turned = { ...ship, dir: ship.dir === 'h' ? 'v' : 'h' };
    if (!fits(ctx, turned)) { ctx.toast('No room to turn it there. Move it first.', true); return; }
    sendFleet(ctx, ctx.g.fleet.map((s) => (s.name === ship.name ? turned : s)));
  },
  shuffle(d, el, ctx) { ctx.ui.sel = null; ctx.send({ t: 'shuffle' }); },
  ready(d, el, ctx) {
    const mine = side(ctx.g, ctx.you.id);
    ctx.send({ t: 'ready', on: !mine.ready });
  },
  fire(d, el, ctx) { ctx.send({ t: 'fire', x: Number(d.x), y: Number(d.y) }); },
};

export function afterRender(ctx, fresh) {
  const boom = {};
  for (const e of fresh) {
    if (['hit', 'miss', 'sunk'].includes(e.kind)) boom[`${e.player}:${e.x},${e.y}`] = true;
    if (e.kind === 'sunk') ctx.toast(e.player === ctx.you.id ? `You sunk their ${e.ship}!` : `${ctx.name(e.player)} sunk your ${e.ship}!`);
    if (e.kind === 'start') ctx.beep('seat');
  }
  if (Object.keys(boom).length) {
    ctx.ui.boom = boom;
    ctx.rerender();
    ctx.ui.boom = null;
  }
}
