// Connect Four board screen.
const COLORS = ['#FF4D8D', '#FFB547'];

const mine = (ctx) => ctx.seated && ctx.g.turn === ctx.you.id && !ctx.g.over && !ctx.paused;

export function turnText(ctx) {
  return mine(ctx) ? 'Your turn: drop a disc' : `${ctx.name(ctx.g.turn)} is thinking…`;
}

export function render(ctx) {
  const { g, esc } = ctx;
  const can = mine(ctx);
  const winSet = new Set((g.line || []).map(([c, r]) => `${c},${r}`));
  const last = [...g.events].reverse().find((e) => e.kind === 'drop');
  const fresh = ctx.ui.animate; // set in afterRender for the newest drop
  const cols = g.grid.map((stack, c) => {
    const cells = [];
    for (let r = 5; r >= 0; r--) {
      const who = stack[r];
      const isNew = fresh && last && last.col === c && last.row === r;
      cells.push(`<span class="c4-cell">${who == null ? '' : `<span class="c4-disc${winSet.has(`${c},${r}`) ? ' win' : ''}${isNew ? ' drop' : ''}" style="background:${COLORS[who]};--fall:${(6 - r) * 74}px"></span>`}</span>`);
    }
    return `<button class="c4-col" data-act="g:drop" data-col="${c}" ${can && stack.length < 6 ? '' : 'disabled'} aria-label="Column ${c + 1}${stack.length >= 6 ? ', full' : ''}">${cells.join('')}</button>`;
  }).join('');
  const label = (id, i) => `<span class="row" style="gap:8px;font-weight:900"><span style="width:22px;height:22px;border-radius:99px;background:${COLORS[i]}"></span>${esc(ctx.name(id))}${id === ctx.you.id ? ' (you)' : ''}</span>`;
  return `
  <section class="stack" style="align-items:center;gap:14px">
    <div class="row" style="gap:28px;justify-content:center">${label(g.players[0], 0)}<span style="font-family:var(--display);font-size:22px;color:var(--muted)">vs</span>${label(g.players[1], 1)}</div>
    ${g.replays ? `<span class="chip">Rematch ${g.replays}: the last board filled up</span>` : ''}
    <div class="c4-board">${cols}</div>
    <span class="muted" style="font-size:14px">${can ? 'Tap a column to drop your disc' : g.over ? `${esc(ctx.name(g.winner))} connected four!` : ''}</span>
  </section>`;
}

export const actions = {
  drop(d, el, ctx) { ctx.send({ t: 'drop', col: Number(d.col) }); },
};

export function afterRender(ctx, fresh) {
  // Re-render once with the drop animation on the newest disc.
  if (fresh.some((e) => e.kind === 'drop') && !ctx.ui.animate) {
    ctx.ui.animate = true;
    ctx.rerender();
    ctx.ui.animate = false;
    if (fresh.some((e) => e.kind === 'win')) ctx.beep(fresh.find((e) => e.kind === 'win').player === ctx.you.id ? 'win' : 'turn');
  }
}
