import test from 'node:test';
import assert from 'node:assert/strict';
import { playSeason } from '../sim/season.mjs';

test('a made-up season runs start to finish on the real engine and mints nothing', () => {
  const s = playSeason({ fans: 40, seed: 3 });
  assert.equal(s.minted, 0);
  assert.equal(s.boards.length, 6);
  assert.ok(s.counts.orders > 100 && s.days.length > 270);
  assert.ok(s.days.every((d) => d.p.every((p) => p >= s.floor)));
  assert.deepEqual(playSeason({ fans: 40, seed: 3 }).days.at(-1), s.days.at(-1));
});
