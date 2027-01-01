// Go Fish table screen.
const rankOf = (c) => c.slice(0, -1);
const PLURAL = { A: 'Aces', J: 'Jacks', Q: 'Queens', K: 'Kings' };
const plural = (r) => PLURAL[r] || r + 's';
const cardName = (c) => `${{ A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }[rankOf(c)] || rankOf(c)} of ${{ h: 'hearts', d: 'diamonds', c: 'clubs', s: 'spades' }[c.slice(-1)]}`;

function myTurn(ctx) {
  return ctx.seated && ctx.g.turn === ctx.you.id && !ctx.g.over && !ctx.paused;
}

export function turnText(ctx) {
  return myTurn(ctx) ? 'Your turn: ask someone for a rank' : `${ctx.name(ctx.g.turn)}'s turn`;
}

export function render(ctx) {
  const { g, you, esc, ui } = ctx;
  const mine = myTurn(ctx);
  if (mine) {
    if (!g.canAsk.targets.includes(ui.target)) ui.target = g.canAsk.targets.length === 1 ? g.canAsk.targets[0] : null;
    if (!g.canAsk.ranks.includes(ui.rank)) ui.rank = null;
  }
  const others = ctx.seated ? g.players.filter((p) => p.id !== you.id) : g.players;
  const meRow = g.players.find((p) => p.id === you.id);
  const lastHand = ui.lastHand || [];
  return `
  <section class="felt" style="--back-color:${ctx.backColor}">
    <svg class="suit-pattern" aria-hidden="true" style="position:absolute;inset:0"><defs><pattern id="gfp" width="70" height="70" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)"><path transform="translate(8 8) scale(.9)" d="M12 2L20 12L12 22L4 12Z" fill="#fff" fill-opacity=".07"/></pattern></defs><rect width="100%" height="100%" fill="url(#gfp)"/></svg>
    <div class="grid" style="--min:220px">
      ${others.map((p) => {
        const pl = ctx.P(p.id) || { name: ctx.name(p.id), color: '#888' };
        const can = mine && g.canAsk.targets.includes(p.id);
        return `<div class="opp ${g.turn === p.id && !g.over ? 'turn' : ''} ${ui.target === p.id && mine ? 'target' : ''}" data-seat="${p.id}">
          <button class="opp-in" data-act="g:target" data-id="${p.id}" ${can ? '' : 'disabled'} aria-pressed="${ui.target === p.id}" aria-label="${esc(pl.name)}, ${p.cards} cards, ${p.books.length} books${can ? '. Tap to ask them' : ''}">
            ${ctx.avatar(pl, 46)}
            <span style="flex:1;min-width:0"><span style="display:block;font-weight:900">${esc(pl.name)}</span><span style="font-size:13px;color:#BFEDE6">${p.cards} card${p.cards === 1 ? '' : 's'} · ${p.books.length} book${p.books.length === 1 ? '' : 's'}</span></span>
            <span class="mini-backs" aria-hidden="true">${'<span></span>'.repeat(Math.min(p.cards, 8))}</span>
          </button></div>`;
      }).join('')}
    </div>
    <div class="pond-area">
      <div class="pond" data-pond>
        ${g.deck ? `<img src="${ctx.backImg}" alt="" width="96" height="137">` : '<div style="width:96px;height:137px;border-radius:10px;border:3px dashed rgba(255,255,255,.4)"></div>'}
        <span class="chip dark">The pond · ${g.deck} card${g.deck === 1 ? '' : 's'}</span>
      </div>
      <div class="talk"><div class="label">TABLE TALK</div>${g.log.length ? g.log.map((l) => `<div>${ctx.names(l.text)}</div>`).join('') : '<div>Cards are dealt. Good luck!</div>'}</div>
      ${ctx.seated ? `<div class="bookbox" data-seat="${you.id}-books"><div class="label">YOUR BOOKS · ${meRow.books.length}</div><div class="books">${meRow.books.map((r) => `<span class="book">${esc(r)}</span>`).join('') || '<span style="font-size:13px;color:#BFEDE6">None yet</span>'}</div></div>` : ''}
    </div>
  </section>
  ${ctx.seated ? `<section class="glow"><div class="panel">
    <div class="row" style="justify-content:space-between"><h2 style="font-size:24px">Your hand</h2><span class="muted" style="font-size:14px">${mine ? 'Tap a card, then a player' : g.over ? '' : 'Wait for your turn'}</span></div>
    <div class="hand" data-hand>${(g.hand || []).map((c) => `<button class="card${lastHand.includes(c) ? '' : ' dealt'}" data-act="g:rank" data-rank="${esc(rankOf(c))}" ${mine ? '' : 'disabled'} aria-pressed="${mine && ui.rank === rankOf(c)}" aria-label="${esc(cardName(c))}">${ctx.cardSVG(c)}</button>`).join('') || '<p class="muted">No cards in your hand.</p>'}</div>
    ${mine ? (g.canAsk.targets.length ? `<div class="askbar">
        <span class="word">Ask</span><span class="chip" style="font-size:15px;padding:10px 16px">${ui.target ? esc(ctx.name(ui.target)) : 'pick a player'}</span>
        <span class="word">for</span><span class="rank">${ui.rank ? esc(plural(ui.rank)) : '?'}</span>
        <span class="spacer"></span>
        <button class="btn primary big" data-act="g:ask" ${ui.target && ui.rank ? '' : 'disabled'}>Ask!</button></div>`
      : `<div class="askbar"><span class="word">Nobody else has cards.</span><span class="spacer"></span><button class="btn primary big" data-act="g:draw">Draw from the pond</button></div>`) : ''}
  </div></section>` : ''}`;
}

export const actions = {
  rank(d, el, ctx) { ctx.ui.rank = d.rank; ctx.rerender(); },
  target(d, el, ctx) { ctx.ui.target = d.id; ctx.rerender(); },
  ask(d, el, ctx) {
    if (!ctx.ui.target || !ctx.ui.rank) return;
    ctx.send({ t: 'ask', target: ctx.ui.target, rank: ctx.ui.rank });
    ctx.ui.rank = null;
  },
  draw(d, el, ctx) { ctx.send({ t: 'draw' }); },
};

function seat(ctx, id) {
  if (id === ctx.you.id && ctx.seated) return ctx.el('[data-hand]');
  return ctx.el(`[data-seat="${id}"]`);
}

export function afterRender(ctx, fresh) {
  ctx.ui.lastHand = ctx.g.hand ? ctx.g.hand.slice() : [];
  let delay = 0;
  for (const e of fresh) {
    if (e.kind === 'gave') {
      for (let i = 0; i < e.count; i++) ctx.fly(seat(ctx, e.from), seat(ctx, e.to), delay + i * 90);
      delay += 250;
    } else if (e.kind === 'draw' || e.kind === 'refill') {
      ctx.fly(ctx.el('[data-pond]'), seat(ctx, e.player), delay);
      delay += 250;
    } else if (e.kind === 'book' && e.player === ctx.you.id) {
      ctx.el('.books .book:last-child')?.classList.add('new');
    }
  }
}
