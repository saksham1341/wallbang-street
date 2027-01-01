import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortsFor, sorter, emptyOnes } from '../site/sorts.js';
const P = (id, o) => ({ id, name: id, status: 'live', holders: 0, pledged: 0, price: 10, openPrice: 10, change24h: 0, shorted: 0, ...o });
const names = (list, phase, kind, sort, stock) => [...list].sort(sorter(phase, kind, sort, stock)).map((x) => x.id).join('');
test('the IPO sorts players and teams by coins, investors and name', () => {
  assert.deepEqual(sortsFor('ipo', 'players').map(([k]) => k), ['invested', 'least', 'backed', 'fewest', 'name']); assert.deepEqual(sortsFor('ipo', 'teams').slice(3).map(([, t]) => t), ['Most investors', 'Least investors']); assert.equal(sortsFor('ipo', 'teams')[0][0], 'name');
  const l = [P('b', { pledged: 5, holders: 1 }), P('a', { pledged: 5, holders: 3 }), P('c', { pledged: 9, holders: 2 })];
  assert.equal(names(l, 'ipo', 'players', 'invested'), 'cab'); assert.equal(names(l, 'ipo', 'players', 'least'), 'abc'); assert.equal(names(l, 'ipo', 'teams', 'backed'), 'acb'); assert.equal(names(l, 'ipo', 'players', 'fewest'), 'bca'); assert.equal(names(l, 'ipo', 'teams', 'name'), 'abc');
  assert.equal(names(l, 'ipo', 'players', 'nonsense'), 'cab', 'an unknown one is the first');
});
test('the live market sorts by today, since opening, price, holders and shorts; what has no number comes last', () => {
  const l = [P('a', { price: 20, change24h: -0.1, shorted: 0.2, holders: 1 }), P('b', { price: 5, change24h: 0.3, holders: 9 }), P('c', { price: null, openPrice: null, change24h: null })], by = (s) => names(l, 'live', 'players', s);
  assert.deepEqual(['up', 'down', 'rise', 'drop', 'high', 'low', 'backed', 'fewest', 'hated'].map(by), ['bac', 'abc', 'abc', 'bac', 'abc', 'bac', 'bac', 'cab', 'abc']);
});
test('live teams sort by the coins in their players and by their players’ shorts', () => {
  const stocks = new Map([P('a', { price: 30 }), P('b', { price: 5, shorted: 0.5 }), P('c', { price: 6 })].map((s) => [s.id, s])), T = [{ id: 'x', name: 'x', level: 90, players: ['a'], holders: 0 }, { id: 'y', name: 'y', level: 120, players: ['b', 'c'], holders: 0 }], by = (s) => names(T, 'live', 'teams', s, (id) => stocks.get(id));
  assert.deepEqual(['invested', 'high', 'low', 'hated'].map(by), ['xy', 'yx', 'xy', 'yx']); assert.ok(!sortsFor('live', 'teams').some(([k]) => k === 'rise'), 'a team’s price is its change since opening');
});
test('before the IPO only names, and no phase offers a number it does not have', () => {
  assert.deepEqual(sortsFor('soon', 'players').map(([k]) => k), ['name']); assert.ok(!sortsFor('closed', 'players').some(([k]) => ['up', 'down', 'hated'].includes(k)));
});
test('only the orders that start with the least set aside those with nothing', () => {
  const a = P('a', { pledged: 5, holders: 1 }), z = P('z'); for (const [phase, sort, word] of [['ipo', 'least', 'invested'], ['ipo', 'fewest', 'investors'], ['live', 'fewest', 'holders']]) { const e = emptyOnes(phase, sort); assert.deepEqual([e.none(a), e.none(z), e.word], [false, true, word]); }
  assert.equal(emptyOnes('ipo', 'invested'), null); assert.equal(emptyOnes('live', 'low'), null);
});
