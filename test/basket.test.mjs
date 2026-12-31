import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trade } from '../src/engine/trade.mjs';
import { indexLevel, rebase } from '../src/engine/basket.mjs';
import { checkInvariants, transact, edit } from '../src/engine/state.mjs';
import { liveMarket, NOW, U, near, code } from './helpers.mjs';

const five = ['a', 'b', 'c', 'd', 'e'];
const mk = (o = {}) => { const m = liveMarket({ stocks: [...five, 'f'], teams: { T: five }, accounts: ['u', 'v'], ...o }); transact(m, () => rebase(m, 'T', o.teams?.T || five)); return m; };
const T = (side, x, accountId = 'u') => ({ accountId, target: 'team', id: 'T', side, ...(side === 'buy' || side === 'short' ? { coins: x * U } : { fraction: x }) });
const S = (id, side, x, accountId = 'u') => ({ ...T(side, x, accountId), target: 'stock', id });
const legs = (m, who = 'u') => [...m.legs.values()].filter((l) => l.accountId === who);

test('a 1,000 team buy is five buys of 200', () => {
  const m = mk(), r = trade(m, T('buy', 1000), NOW);
  assert.deepEqual(r.fills.map((f) => f.coins), five.map(() => 200 * U));
  assert.equal(legs(m).length, 5); assert.equal(m.accounts.get('u').cash, 9000 * U); checkInvariants(m);
});
test('one blocked player stops the whole order and is named', () => {
  const m = mk(); transact(m, () => { edit(m, 'stocks', 'c').status = 'frozen'; });
  assert.throws(() => trade(m, T('buy', 1000), NOW), (e) => code('frozen')(e) && e.stockId === 'c');
  assert.equal(legs(m).length, 0); assert.equal(m.accounts.get('u').cash, 10_000 * U); checkInvariants(m);
});
test('selling half sells half of each; direct shares stay', () => {
  const m = mk(); trade(m, T('buy', 1000), NOW); trade(m, S('a', 'buy', 300), NOW);
  const direct = m.legs.get('u|a|').n, n = m.legs.get('u|b|T').n;
  trade(m, T('sell', 0.5), NOW); near(m.legs.get('u|b|T').n / n, 0.5, 1e-6);
  trade(m, T('sell', 1), NOW); assert.deepEqual(legs(m).map((l) => l.id), ['u|a|']); assert.equal(m.legs.get('u|a|').n, direct); checkInvariants(m);
});
test('a team short is five shorts, and one can be closed out alone', () => {
  const m = mk(); m.params.capShares = 1; trade(m, T('short', 2000), NOW); assert.equal(legs(m).length, 5);
  transact(m, () => { edit(m, 'accounts', 'v').cash += 1e6 * U; m.minted += 1e6 * U; });
  for (let i = 0; i < 6 && legs(m).length === 5; i++) trade(m, S('a', 'buy', 12_000, 'v'), NOW);
  assert.equal(legs(m).length, 4); checkInvariants(m);
  trade(m, T('cover', 1), NOW); assert.equal(legs(m).length, 0); checkInvariants(m);
});
test('back the team, bet against one of its players', () => {
  const m = mk(); trade(m, T('buy', 1000), NOW); trade(m, S('a', 'short', 200), NOW); assert.equal(legs(m).length, 6);
  assert.throws(() => trade(m, T('short', 100), NOW), code('opposite_side'));
});
test('the index follows the average change and does not jump when the five change', () => {
  const m = mk(); assert.equal(indexLevel(m, 'T'), 100);
  transact(m, () => five.forEach((s) => { edit(m, 'stocks', s).R += 10_000 * U; })); near(indexLevel(m, 'T'), 110);
  transact(m, () => rebase(m, 'T', ['a', 'b', 'c', 'd', 'f'])); near(indexLevel(m, 'T'), 110);
  transact(m, () => { edit(m, 'stocks', 'f').R += 50_000 * U; }); near(indexLevel(m, 'T'), 121);
});
test('a team of four splits four ways', () => {
  const m = mk({ teams: { T: five.slice(0, 4) } }), r = trade(m, T('buy', 1000), NOW);
  assert.deepEqual(r.fills.map((f) => f.coins / U), [250, 250, 250, 250]);
});
