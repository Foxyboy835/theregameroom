// Shared pieces for the website: card drawings, card backs, icons,
// the game list and the "How to play" text.

const SUIT_PATHS = {
  h: 'M12 21C12 21 3 14.5 3 8.5A4.5 4.5 0 0 1 12 6A4.5 4.5 0 0 1 21 8.5C21 14.5 12 21 12 21Z',
  s: 'M12 2C12 2 3 9 3 14A4 4 0 0 0 10.5 16L9 22H15L13.5 16A4 4 0 0 0 21 14C21 9 12 2 12 2Z',
  d: 'M12 2L20 12L12 22L4 12Z',
  c: 'M12 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9Z M7 9a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9Z M17 9a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9Z M10.5 13L9 22H15L13.5 13Z',
};

// Flat card faces, drawn as SVG so they look the same on every device.
export function cardSVG(card) {
  const rank = card.slice(0, -1);
  const suit = card.slice(-1);
  const color = suit === 'h' || suit === 'd' ? '#E23B4E' : '#151A2E';
  const size = rank === '10' ? 18 : 21;
  return `<svg viewBox="0 0 84 120" aria-hidden="true"><rect width="84" height="120" rx="10" fill="#fff"/><text x="8" y="25" font-family="Nunito,sans-serif" font-weight="900" font-size="${size}" fill="${color}">${rank}</text><path transform="translate(9 31) scale(.6)" d="${SUIT_PATHS[suit]}" fill="${color}"/><path transform="translate(24 46) scale(1.5)" d="${SUIT_PATHS[suit]}" fill="${color}"/></svg>`;
}

// Card backs are separate image files in /public/cardbacks, so new designs
// can be added without touching the game code. To add one: put an 84x120
// SVG (or PNG) in that folder, add it here and in CARD_BACKS in src/core/room.js.
export const BACK_COLORS = {
  classic: '#2F8CFF',
  sunset: '#FF4D8D',
  lime: '#14B88F',
  midnight: '#262D4A',
};
export const backSrc = (name) => `/cardbacks/${BACK_COLORS[name] ? name : 'classic'}.svg`;

export const GAME_LIST = [
  { id: 'gofish', name: 'Go Fish', players: '2–6 per table', icon: 'GF', grad: 'linear-gradient(120deg,#12B8B0,#3FE0D0)', ready: true, max: 6 },
  { id: 'crazy8', name: 'Crazy Eights', players: '2–6 per table', icon: '8', grad: 'linear-gradient(120deg,#FF4D8D,#FF8A3D)', ready: true, max: 6 },
  { id: 'connect4', name: 'Connect Four', players: '2 per board', icon: 'C4', grad: 'linear-gradient(120deg,#2F8CFF,#6B5BFF)', ready: true, max: 2 },
  { id: 'battleship', name: 'Battleship', players: '2 per board', icon: 'BS', grad: 'linear-gradient(120deg,#0E6BA8,#3FE0D0)', ready: true, max: 2 },
  { id: 'bowling', name: 'Retro Bowling', players: '1–6 per lane', icon: 'B', grad: 'linear-gradient(120deg,#FF8A3D,#C04DFF)', ready: true, max: 6 },
  { id: 'imposter', name: 'Hidden Imposter', players: '4–10', icon: '?', grad: 'linear-gradient(120deg,#7B5CFF,#C04DFF)', ready: false },
  { id: 'doodle', name: 'Doodle Guess', players: '3–10', icon: 'Dg', grad: 'linear-gradient(120deg,#8ED82B,#14B88F)', ready: false },
  { id: 'trivia', name: 'Quick Trivia', players: '2–20', icon: 'Q', grad: 'linear-gradient(120deg,#FFB547,#FF4D8D)', ready: false },
];

export const HOW_TO = {
  gofish: {
    name: 'Go Fish',
    steps: [
      'Everyone starts with 5 cards (7 if there are only 2 or 3 players).',
      'On your turn, tap a card to pick a rank you hold, tap a player, then tap Ask.',
      'If they have any of that rank, they hand them all over and you go again.',
      'If not, they say Go fish! and you draw from the pond. Draw the rank you asked for and you go again.',
      'Collect all four of a rank to make a book.',
      'When every book is made, whoever has the most books wins the table.',
    ],
  },
  crazy8: {
    name: 'Crazy Eights',
    steps: [
      'Everyone starts with 5 cards (7 with 2 players).',
      'On your turn, play a card that matches the top card by suit or by number. Cards you can play glow.',
      'Eights are wild: play one anytime and pick the next suit.',
      "Can't play? Tap Draw. If the new card fits you can play it, otherwise tap Pass.",
      'First to get rid of every card wins. Everyone else is ranked by how many cards they have left.',
    ],
  },
  connect4: {
    name: 'Connect Four',
    steps: [
      'Two players take turns dropping a disc into a column.',
      'Discs fall to the lowest empty space.',
      'Get four of your discs in a row to win: across, up and down, or diagonally.',
      'If the board fills up with no winner, it clears and you play again.',
    ],
  },
  battleship: {
    name: 'Battleship',
    steps: [
      'Place your five ships: tap a ship, then tap where it goes. Use Rotate to turn it, or Shuffle for a random fleet.',
      'Tap Ready when you are happy. The battle starts when both players are ready.',
      'Take turns firing at a square on their grid. An explosion means a hit, a dot means a miss.',
      'Hit every square of a ship to sink it.',
      'Sink the whole enemy fleet to win.',
    ],
  },
  bowling: {
    name: 'Retro Bowling',
    steps: [
      'When it is your throw, drag the ball up the lane and let go.',
      'A faster swipe rolls harder. Where you start sets your line; curve your swipe to hook the ball.',
      'Rolling into the "pocket", just beside the front pin, knocks down the most pins.',
      'Each frame you get two balls to knock down all ten pins. Strike = all ten with the first ball, spare = all ten with two.',
      'Three strikes in a row is a Turkey! Ten frames per game, and the highest score wins the lane.',
      "Prefer buttons? Use the Aim, Hook and Power sliders and tap Roll.",
    ],
  },
};

const ICONS = {
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 20h8"/>',
  key: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
};

export function icon(name, size = 24) {
  if (name === 'logo') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3FE0D0"/><stop offset="1" stop-color="#2F8CFF"/></linearGradient></defs><path d="M8 6h24a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H18l-8 7v-7H8a6 6 0 0 1-6-6V12a6 6 0 0 1 6-6z" fill="url(#lg)"/><rect x="12" y="11" width="10" height="14" rx="2" fill="#0B0E1A" transform="rotate(-8 17 18)"/><rect x="18" y="11" width="10" height="14" rx="2" fill="#FFB547" transform="rotate(8 23 18)"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}
