// How players are split into tables.

import { shuffle, randomInt } from './util.js';

// Splits players into the fewest tables that respect `maxSize`, keeping
// table sizes within one of each other: 14 players at max 4 -> 4,4,3,3.
// If an odd number of players can't all fit at tables of 2, one table gets
// a third player rather than leaving someone alone.
export function balancedSizes(count, maxSize, minSize = 2) {
  if (count <= 0) return [];
  let tables = Math.ceil(count / maxSize);
  while (tables > 1 && Math.floor(count / tables) < minSize) tables -= 1;
  const base = Math.floor(count / tables);
  const extra = count % tables;
  return Array.from({ length: tables }, (_, i) => base + (i < extra ? 1 : 0));
}

export function splitIntoTables(ids, maxSize, minSize = 2) {
  const sizes = balancedSizes(ids.length, maxSize, minSize);
  const out = [];
  let i = 0;
  for (const n of sizes) { out.push(ids.slice(i, i + n)); i += n; }
  return out;
}

export function shuffledTables(ids, maxSize, rand = randomInt, minSize = 2) {
  return splitIntoTables(shuffle(ids, rand), maxSize, minSize);
}

// "Same table all night": keep last round's groups, drop people who left,
// put newcomers into the smallest tables, and rebalance only if a table
// would be left with a single player.
export function stayTables(previous, ids, maxSize, rand = randomInt, minSize = 2) {
  const present = new Set(ids);
  const tables = previous.map((t) => t.filter((id) => present.has(id))).filter((t) => t.length > 0);
  const seated = new Set(tables.flat());
  const newcomers = shuffle(ids.filter((id) => !seated.has(id)), rand);
  for (const id of newcomers) {
    tables.sort((a, b) => a.length - b.length);
    if (tables.length && tables[0].length < maxSize) tables[0].push(id);
    else tables.push([id]);
  }
  return fixLonelyTables(tables, maxSize, minSize);
}

// A table of one can't play. Move that player into another table with room,
// or merge with another small table.
function fixLonelyTables(tables, maxSize, minSize = 2) {
  if (minSize <= 1) return tables; // games like bowling can be played alone
  let changed = true;
  while (changed) {
    changed = false;
    const lonely = tables.findIndex((t) => t.length === 1);
    if (lonely === -1 || tables.length === 1) break;
    const [id] = tables[lonely];
    tables.splice(lonely, 1);
    tables.sort((a, b) => a.length - b.length);
    if (tables[0].length < maxSize) tables[0].push(id);
    else {
      // Every table is full: take one player from the biggest to sit with them.
      tables.sort((a, b) => b.length - a.length);
      tables.push([id, tables[0].pop()]);
    }
    changed = true;
  }
  return tables;
}

// Host-built tables: keep what the host chose (only people still here),
// then add anyone the host didn't place using balanced seating.
export function manualTables(hostTables, ids, maxSize, minSize = 2) {
  const present = new Set(ids);
  const tables = (hostTables || []).map((t) => t.filter((id) => present.has(id))).filter((t) => t.length > 0);
  const placed = new Set(tables.flat());
  const rest = ids.filter((id) => !placed.has(id));
  for (const id of rest) {
    tables.sort((a, b) => a.length - b.length);
    if (tables.length && tables[0].length < maxSize) tables[0].push(id);
    else tables.push([id]);
  }
  return fixLonelyTables(tables, maxSize, minSize);
}
