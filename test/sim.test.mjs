import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, pump, frontRun } from '../sim/sim.mjs';
test('a small crowd: books balance and no coins are created', () => {
  const r = simulate({ users: 100, orders: 5000, seed: 1 });
  assert.equal(r.invariantOk, true); assert.equal(r.minted, 0); assert.ok(r.filled > 2000, r.filled);
});
test('people pumping their own stock lose coins as a group', () => {
  for (const kind of ['fresh', 'founder']) assert.ok(pump({ users: 100, seed: 1, alts: 5, kind }).group < 0, kind);
});
test('trading ahead of a roster swap costs index holders little', () => {
  const r = frontRun({ users: 100, seed: 1 }); assert.ok(r.holders > -0.02, `holders ${r.holders}`); assert.ok(r.runner < 0.02, `runner ${r.runner}`);
});
