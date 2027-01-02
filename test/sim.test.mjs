import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, pump, frontRun } from '../sim/sim.mjs';
test('a small crowd: books balance and only the players’ own are new', () => {
  const r = simulate({ users: 100, orders: 5000, seed: 1 });
  assert.equal(r.invariantOk, true); assert.ok(r.minted >= r.own && r.minted < r.own * 1.05, `${r.minted} of ${r.own}`); assert.ok(r.filled > 2000, r.filled);
});
test('people pumping their own stock lose coins as a group', () => {
  for (const kind of ['fresh', 'founder']) assert.ok(pump({ users: 100, seed: 1, alts: 5, kind }).group < 0, kind);
});
test('trading ahead of a roster swap costs index holders little', () => {
  const r = frontRun({ users: 100, seed: 1 }); assert.ok(r.holders > -0.02, `holders ${r.holders}`);
});
