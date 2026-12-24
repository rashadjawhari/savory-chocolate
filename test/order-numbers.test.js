// Order numbers on the live site: they count up per branch (ALEY.1, ALEY.2, …), are never used twice,
// and an order is still saved when it can't get one. The database is a small in-memory stand-in.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cloudSubmitOrder, saveOrderDocs } from '../public/js/firebase-cloud.js';
import { finishOrder } from '../public/js/serverless-api.js';
import { numberPrefix, shownNumber } from '../public/js/order-number.js';

beforeEach((t) => { t.mock?.method(console, 'error', () => {}); });

const newOrder = (code, branch = 'Aley') => ({
  code, order_code: code, type: 'cake', status: 'new', branch, fulfillment: 'pickup',
  customer_name: 'Sara K', customer_phone: '70000000', pickup_date: '2026-12-30', pickup_time: '16:07',
  total_cents: 5100, items: [{ name: 'Custom cake', quantity: 1, unit_price_cents: 5100, details: {} }],
});
const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
const noWait = { wait: async () => {} };

// Like Firestore, writes land together or not at all. `beforeCommit` can refuse a commit.
function fakeFirestore({ rulesPublished = true, beforeCommit = () => {} } = {}) {
  const docs = new Map();
  const doc = (_db, collection, id) => `${collection}/${id}`;
  const snap = (path) => ({ exists: () => docs.has(path), data: () => docs.get(path) });
  let commits = 0;
  const writer = (label) => {
    const writes = [];
    return {
      set: (path, data) => { writes.push([path, data]); },
      commit: async () => {
        if (writes.length) beforeCommit({ label, commit: ++commits, docs });
        for (const [path, data] of writes) docs.set(path, data);
      },
    };
  };
  return {
    docs,
    fsMod: {
      doc,
      getDoc: async (path) => snap(path),
      writeBatch: () => writer('batch'),
      runTransaction: async (_db, work) => {
        const w = writer('transaction');
        const get = async (path) => {
          if (!rulesPublished && path.startsWith('order_counters/')) throw denied();
          return snap(path);
        };
        const result = await work({ get, set: w.set });
        await w.commit();
        return result;
      },
    },
  };
}

test('each branch counts up on its own', async () => {
  const { docs, fsMod } = fakeFirestore();
  const numbers = [];
  for (const [code, branch] of [['SAV-AAAA', 'Aley'], ['SAV-BBBB', 'Aley'], ['SAV-CCCC', 'Aramoun'], ['SAV-DDDD', 'Aley']]) {
    numbers.push(await saveOrderDocs(null, fsMod, newOrder(code, branch), noWait));
  }
  assert.deepEqual(numbers, ['ALEY.1', 'ALEY.2', 'ARAMOUN.1', 'ALEY.3']);
  assert.equal(docs.get('orders/SAV-DDDD').order_code, 'ALEY.3');
  assert.equal(docs.get('order_tracking/SAV-DDDD').order_code, 'ALEY.3');
});

test('the public counter never holds the code that opens the tracking page', async () => {
  const { docs, fsMod } = fakeFirestore();
  await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait);
  assert.deepEqual(docs.get('order_counters/ALEY'), { last: 1 });
  assert.deepEqual(docs.get('order_numbers/ALEY.1'), { code: 'SAV-AAAA' });
});

test('when another customer takes the number first, the order gets the next one', async () => {
  const { docs, fsMod } = fakeFirestore({
    beforeCommit: ({ commit, docs: d }) => {
      if (commit === 1) { d.set('order_counters/ALEY', { last: 1 }); throw denied(); }
    },
  });
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait), 'ALEY.2');
  assert.equal(docs.get('orders/SAV-AAAA').order_code, 'ALEY.2');
});

test('before the new database rules are published, orders are saved with their code', async () => {
  const { docs, fsMod } = fakeFirestore({ rulesPublished: false });
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait), 'SAV-AAAA');
  assert.equal(docs.get('orders/SAV-AAAA').order_code, 'SAV-AAAA');
  assert.equal(docs.has('order_counters/ALEY'), false);
});

test('if no number can be taken, the order is still saved', async () => {
  const { docs, fsMod } = fakeFirestore({ beforeCommit: ({ label }) => { if (label === 'transaction') throw denied(); } });
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait), 'SAV-AAAA');
  assert.ok(docs.has('orders/SAV-AAAA'));
});

test('trying again after a save that did arrive keeps the same number', async () => {
  const { docs, fsMod } = fakeFirestore();
  await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait);
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait), 'ALEY.1');
  assert.deepEqual(docs.get('order_counters/ALEY'), { last: 1 });
});

test('a busy or broken counter never stops an order from being saved', async () => {
  for (const code of ['aborted', 'failed-precondition', 'resource-exhausted']) {
    const { docs, fsMod } = fakeFirestore({ beforeCommit: ({ label }) => { if (label === 'transaction') throw Object.assign(new Error(code), { code }); } });
    assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait), 'SAV-AAAA');
    assert.ok(docs.has('orders/SAV-AAAA'), code);
  }
});

test('when taking a number hangs, the order is saved without one', async () => {
  const { docs, fsMod } = fakeFirestore();
  fsMod.runTransaction = () => new Promise(() => {});
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), { numberTimeout: 5 }), 'SAV-AAAA');
  assert.ok(docs.has('orders/SAV-AAAA'));
});

test('when the numbered save arrives late, the order is reported as saved, with that number', async () => {
  const { docs, fsMod } = fakeFirestore({ beforeCommit: ({ label }) => { if (label === 'batch') throw denied(); } });
  const real = fsMod.runTransaction;
  fsMod.runTransaction = async (db, work) => { await real(db, work); throw new Error('the answer was lost'); };
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA'), noWait), 'ALEY.1');
  assert.equal(docs.get('orders/SAV-AAAA').order_code, 'ALEY.1');
});

test('when nothing can be saved it says so, and trying again saves the order once', async () => {
  let online = false;
  const { docs, fsMod } = fakeFirestore({ beforeCommit: () => { if (!online) throw Object.assign(new Error('offline'), { code: 'unavailable' }); } });
  const order = newOrder('SAV-AAAA');
  const saved = await cloudSubmitOrder(order, async (o) => {
    try { return await saveOrderDocs(null, fsMod, o, noWait); } finally { online = true; }
  });
  assert.equal(saved, true);
  assert.equal(order.order_code, 'ALEY.1');
  assert.deepEqual([...docs.keys()].filter((k) => k.startsWith('orders/')), ['orders/SAV-AAAA']);
});

test('a branch without English letters still gets its orders saved, with their code', async () => {
  const { docs, fsMod } = fakeFirestore();
  assert.equal(await saveOrderDocs(null, fsMod, newOrder('SAV-AAAA', 'عاليه'), noWait), 'SAV-AAAA');
  assert.deepEqual([...docs.keys()].sort(), ['order_tracking/SAV-AAAA', 'orders/SAV-AAAA']);
});

test('the customer and the WhatsApp message get the number, and the code stays for the tracking link', async () => {
  const state = { settings: { currency: 'USD' }, branches: [{ id: 1, name: 'Aley', whatsapp: '+961 70 548 208' }] };
  const placed = await finishOrder(state, newOrder('SAV-AAAA'), { submit: (o) => cloudSubmitOrder(o, async () => 'ALEY.7') });
  assert.equal(placed.saved, true);
  assert.equal(placed.order_code, 'ALEY.7');
  assert.equal(placed.code, 'SAV-AAAA');
  const text = new URL(placed.whatsapp_url).searchParams.get('text');
  assert.match(text, /ALEY\.7/);
  assert.doesNotMatch(text, /SAV-/);
});

test('branch names become short prefixes, and older orders show their code', () => {
  assert.equal(numberPrefix('Aley'), 'ALEY');
  assert.equal(numberPrefix('Beirut – Hamra'), 'BEIRUTHAMRA');
  assert.equal(numberPrefix('عاليه'), '');
  assert.equal(shownNumber({ code: 'SAV-AAAA', order_code: '' }), 'SAV-AAAA');
  assert.equal(shownNumber({ code: 'SAV-AAAA' }), 'SAV-AAAA');
});
