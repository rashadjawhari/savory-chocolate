// Saving an order on the live site: one retry after an error, no second copy after a hang,
// and an honest answer about whether it was saved. The database write is faked.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cloudSubmitOrder } from '../public/js/firebase-cloud.js';

const order = { code: 'SAV-TEST22' };
beforeEach((t) => { t.mock?.method(console, 'error', () => {}); });

test('a saved order is reported as saved, with one write', async () => {
  let writes = 0;
  assert.equal(await cloudSubmitOrder(order, async () => { writes++; }), true);
  assert.equal(writes, 1);
});

test('it tries once more after an error', async () => {
  let writes = 0;
  assert.equal(await cloudSubmitOrder(order, async () => { if (++writes === 1) throw new Error('offline'); }), true);
  assert.equal(writes, 2);
});

test('two errors are reported as not saved', async () => {
  let writes = 0;
  assert.equal(await cloudSubmitOrder(order, async () => { writes++; throw new Error('refused'); }), false);
  assert.equal(writes, 2);
});

test('a hung save gives up without writing a second copy', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let writes = 0;
  const result = cloudSubmitOrder(order, () => { writes++; return new Promise(() => {}); });
  t.mock.timers.tick(8000);
  assert.equal(await result, false);
  assert.equal(writes, 1);
});
