// Crazy Eights table screen.
const SUIT_PATHS = {
  h: 'M12 21C12 21 3 14.5 3 8.5A4.5 4.5 0 0 1 12 6A4.5 4.5 0 0 1 21 8.5C21 14.5 12 21 12 21Z',
  s: 'M12 2C12 2 3 9 3 14A4 4 0 0 0 10.5 16L9 22H15L13.5 16A4 4 0 0 0 21 14C21 9 12 2 12 2Z',
  d: 'M12 2L20 12L12 22L4 12Z',
  c: 'M12 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9Z M7 9a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9Z M17 9a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9Z M10.5 13L9 22H15L13.5 13Z',
};
const SUIT_NAMES = { h: 'Hearts', d: 'Diamonds', c: 'Clubs', s: 'Spades' };
const suitIcon = (s, size = 26) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${SUIT_PATHS[s]}" fill="${s === 'h' || s === 'd' ? '#E23B4E' : '#151A2E'}"/></svg>`;
const rankOf = (c) => c.slice(0, -1);
const cardName = (c) => `${{ A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }[rankOf(c)] || rankOf(c)} of ${SUIT_NAMES[c.slice(-1)].toLowerCase()}`;

const mine = (ctx) => ctx.seated && ctx.g.turn === ctx.you.id && !ctx.g.over && !ctx.paused;

export function turnText(ctx) {
  if (!mine(ctx)) return `${ctx.name(ctx.g.turn)}'s turn`;
  return ctx.g.drew ? 'Your turn: play a card or pass' : 'Your turn: match the suit or number';
}

export function render(ctx) {
  const { g, you, esc, ui } = ctx;
  const can = mine(ctx);
  const others = ctx.seated ? g.players.filter((p) => p.id !== you.id) : g.players;
  const playable = new Set(g.playable);
  const lastHand = ui.lastHand || [];
  return `
  <section class="felt" style="background:radial-gradient(ellipse at 50% 45%,#FF6F8F 0%,#E0406F 45%,#8E1F4E 100%);--back-color:${ctx.backColor}">
    <div class="grid" style="--min:200px">
      ${others.map((p) => {
        const pl = ctx.P(p.id) || { name: ctx.name(p.id), color: '#888' };
        return `<div class="opp ${g.turn === p.id && !g.over ? 'turn' : ''}" data-seat="${p.id}"><div class="opp-in" style="background:rgba(60,8,30,.78)">
          ${ctx.avatar(pl, 46)}
          <span style="flex:1;min-width:0"><span style="display:block;font-weight:900">${esc(pl.name)}</span><span style="font-size:13px;color:${p.cards === 1 ? '#FFD36B' : '#FFD0DC'}">${p.cards === 1 ? 'One card left!' : `${p.cards} cards`}</span></span>
          <span class="mini-backs" aria-hidden="true">${'<span></span>'.repeat(Math.min(p.cards, 8))}</span></div></div>`;
      }).join('')}
    </div>
    <div class="row" style="justify-content:center;gap:36px">
      <button class="pile" data-act="g:draw" data-deck ${can && !g.drew ? '' : 'disabled'} aria-label="Draw a card (${g.deck} left)">
        <img src="${ctx.backImg}" alt="" width="100" height="143">
        <span class="chip dark">Draw · ${g.deck}</span>
      </button>
      <div class="pile" data-discard>
        <div style="width:124px;height:177px">${ctx.cardSVG(g.top)}</div>
        <span class="chip dark" style="gap:6px">Now: ${suitIcon(g.suit, 16)} ${SUIT_NAMES[g.suit]}${rankOf(g.top) === '8' ? '' : ` or a ${esc(rankOf(g.top))}`}</span>
      </div>
      <div class="talk" style="flex:0 1 280px;background:rgba(60,8,30,.72)"><div class="label" style="color:#FFD0DC">LAST MOVES</div>${g.log.length ? g.log.map((l) => `<div>${ctx.names(l.text)}</div>`).join('') : '<div>First card is down. Go!</div>'}</div>
    </div>
  </section>
  ${ctx.seated ? `<section class="glow" style="background:linear-gradient(120deg,#FF4D8D,#FF8A3D,#FFB547)"><div class="panel">
    <div class="row" style="justify-content:space-between"><h2 style="font-size:24px">Your hand</h2><span class="muted" style="font-size:14px">${can ? 'Glowing cards can be played. Play an 8 to pick the suit.' : 'Wait for your turn'}</span></div>
    <div class="hand" data-hand>${(g.hand || []).map((c) => {
      const ok = can && playable.has(c);
      return `<button class="card${lastHand.includes(c) ? '' : ' dealt'}${ok ? ' playable' : ''}" data-act="g:play" data-card="${esc(c)}" ${ok ? '' : 'disabled'} aria-label="${esc(cardName(c))}${ok ? ', can be played' : ''}">${ctx.cardSVG(c)}</button>`;
    }).join('')}</div>
    ${can ? `<div class="askbar">
      ${ui.eight ? `<span class="word">Pick the next suit:</span>${['h', 'd', 'c', 's'].map((s) => `<button class="suit-btn" data-act="g:suit" data-suit="${s}" aria-label="${SUIT_NAMES[s]}">${suitIcon(s)}</button>`).join('')}<button class="btn ghost" data-act="g:cancel">Cancel</button>`
        : `<span class="muted">${g.drew ? 'You drew a card.' : playable.size ? '' : 'Nothing fits. Draw a card.'}</span><span class="spacer"></span>
          ${g.drew ? '<button class="btn big" data-act="g:pass">Pass</button>' : '<button class="btn big" data-act="g:draw">Draw a card</button>'}`}
    </div>` : ''}
  </div></section>` : ''}`;
}

export const actions = {
  play(d, el, ctx) {
    if (rankOf(d.card) === '8') { ctx.ui.eight = d.card; ctx.rerender(); return; }
    ctx.send({ t: 'play', card: d.card });
  },
  suit(d, el, ctx) {
    ctx.send({ t: 'play', card: ctx.ui.eight, suit: d.suit });
    ctx.ui.eight = null;
  },
  cancel(d, el, ctx) { ctx.ui.eight = null; ctx.rerender(); },
  draw(d, el, ctx) { ctx.send({ t: 'draw' }); },
  pass(d, el, ctx) { ctx.send({ t: 'pass' }); },
};

export function afterRender(ctx, fresh) {
  ctx.ui.lastHand = ctx.g.hand ? ctx.g.hand.slice() : [];
  if (!mine(ctx)) ctx.ui.eight = null;
  const seat = (id) => (id === ctx.you.id && ctx.seated ? ctx.el('[data-hand]') : ctx.el(`[data-seat="${id}"]`));
  let delay = 0;
  for (const e of fresh) {
    if (e.kind === 'play') {
      ctx.fly(seat(e.player), ctx.el('[data-discard]'), delay, `<div style="width:60px;height:86px">${ctx.cardSVG(e.card)}</div>`);
      delay += 200;
    } else if (e.kind === 'draw') {
      ctx.fly(ctx.el('[data-deck]'), seat(e.player), delay);
      delay += 200;
    }
  }
}
