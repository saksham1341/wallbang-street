import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transact, edit, put, drop, checkInvariants } from '../src/engine/state.mjs';
import { trade } from '../src/engine/trade.mjs';
import { liveMarket, NOW, U } from './helpers.mjs';

test('a failure half-way restores everything, indexes included', () => {
  const m = liveMarket(), before = structuredClone({ ...m, tx: null });
  assert.throws(() => transact(m, () => {
    trade(m, { accountId: 'u', target: 'stock', id: 'a', side: 'buy', coins: 1000 * U }, NOW);
    edit(m, 'stocks', 'a').R += 5; drop(m, 'legs', 'whale|a|'); m.reserve += 3;
    throw new Error('stop');
  }), /stop/);
  assert.deepEqual(structuredClone({ ...m, tx: null }), before);
});
test('changes list what was written and removed', () => {
  const m = liveMarket();
  const { changes } = transact(m, () => { edit(m, 'accounts', 'u').cash += 0; drop(m, 'legs', 'whale|a|'); });
  assert.deepEqual([...changes.accounts.keys()], ['u']);
  assert.equal(changes.legs.get('whale|a|'), null);
});
test('invariants notice missing coins and mismatched shares', () => {
  const m = liveMarket(); m.accounts.get('u').cash -= 1; assert.throws(() => checkInvariants(m), /coins/);
  const n = liveMarket(); n.stocks.get('a').longs += 1; assert.throws(() => checkInvariants(n), /longs/);
});
