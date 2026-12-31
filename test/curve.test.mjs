import { test } from 'node:test';
import assert from 'node:assert/strict';
import { U, buyQuote, sellQuote, coverCost, coinsToMove, price } from '../src/engine/curve.mjs';
import { near, rng } from './helpers.mjs';

test('spec example: 15,000 into a 90,000 pool moves 100 to 115', () => {
  const q = buyQuote(90_000 * U, 1000, 10, 15_000 * U);
  near(q.price, 115); near(q.n / U, 139.762);
});
test('covering what was just sold costs what the sale paid', () => {
  const s = sellQuote(90_000 * U, 1000, 10, 50 * U);
  near(s.coins / U, 4877.058); near(s.price, 95.123);
  near(coverCost(s.R, 1000, 10, 50 * U) / U, 4877.058);
});
test('coinsToMove is the coins that move the price by the fraction', () => {
  near(price(90_000 * U + coinsToMove(90_000 * U, 1000, 10, 0.15), 1000, 10), 115);
});
test('100,000 random round trips never profit and never take a pool below zero', () => {
  const r = rng(1);
  for (let i = 0; i < 100_000; i++) {
    const R = Math.floor(10 ** (r() * 12)), k = 300 + r() * 5000, coins = 1 + Math.floor(10 ** (r() * 10));
    const b = buyQuote(R, k, 10, coins), s = sellQuote(b.R, k, 10, b.n);
    assert.ok(s.coins <= coins && s.coins >= 0 && s.R >= R, `${R} ${k} ${coins}`);
    const c = coverCost(s.R, k, 10, b.n);
    assert.ok(c >= s.coins && Number.isSafeInteger(c));
  }
});
