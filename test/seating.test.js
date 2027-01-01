import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balancedSizes, shuffledTables, stayTables, manualTables } from '../src/core/seating.js';

const ids = (n) => Array.from({ length: n }, (_, i) => 'p' + i);

test('tables are balanced and never over the max', () => {
  assert.deepEqual(balancedSizes(14, 4), [4, 4, 3, 3]);
  assert.deepEqual(balancedSizes(10, 4), [4, 3, 3]);
  assert.deepEqual(balancedSizes(4, 4), [4]);
  assert.deepEqual(balancedSizes(5, 4), [3, 2]);
  for (let n = 2; n <= 40; n++) for (let m = 2; m <= 6; m++) {
    const s = balancedSizes(n, m);
    assert.equal(s.reduce((a, b) => a + b, 0), n);
    assert.ok(Math.max(...s) <= (m === 2 ? 3 : m));
    assert.ok(Math.min(...s) >= 2, `nobody alone: ${n} at ${m} -> ${s}`);
    assert.ok(Math.max(...s) - Math.min(...s) <= 1);
  }
});

test('shuffled tables seat everyone exactly once', () => {
  const t = shuffledTables(ids(13), 4);
  assert.deepEqual(t.flat().sort(), ids(13).sort());
});

test('same-table mode keeps groups and seats newcomers', () => {
  const prev = [['a', 'b', 'c'], ['d', 'e', 'f']];
  const t = stayTables(prev, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 4);
  assert.ok(t.some((x) => ['a', 'b', 'c'].every((id) => x.includes(id))));
  assert.ok(t.some((x) => ['d', 'e', 'f'].every((id) => x.includes(id))));
  assert.equal(t.flat().length, 7);
});

test('nobody is left alone at a table', () => {
  const prev = [['a', 'b'], ['c', 'd']];
  const t = stayTables(prev, ['a', 'c', 'd'], 4); // b left
  assert.ok(t.every((x) => x.length >= 2));
  const full = stayTables([['a', 'b', 'c', 'd']], ['a', 'b', 'c', 'd', 'e'], 4);
  assert.ok(full.every((x) => x.length >= 2));
  assert.equal(full.flat().length, 5);
});

test('host tables are kept and the rest are filled in', () => {
  const t = manualTables([['a', 'b'], ['c']], ['a', 'b', 'c', 'd', 'e'], 4);
  assert.ok(t.some((x) => x.includes('a') && x.includes('b')));
  assert.equal(t.flat().sort().join(), 'a,b,c,d,e');
  assert.ok(t.every((x) => x.length >= 2));
});
