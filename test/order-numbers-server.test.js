// Order numbers on the Node version: real orders through the real routes, on a throwaway database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savory-test-'));
process.env.DATA_DIR = dir;
const { db } = await import('../src/db.js');
const { router } = await import('../src/routes/public.js');

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const branchId = (name) => db.prepare('SELECT id FROM branches WHERE name = ?').get(name).id;
async function placeOrder(branch) {
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const item = db.prepare("SELECT id FROM menu_items WHERE available = 1 AND options = '[]' LIMIT 1").get();
  const res = await fetch(`${base}/orders/menu`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer_name: 'Sara K', customer_phone: '70000000', pickup_date: date, pickup_time: '15:00',
      fulfillment: 'pickup', branch: branchId(branch), items: [{ id: item.id, quantity: 1 }],
    }),
  });
  const order = await res.json();
  assert.equal(res.status, 201, JSON.stringify(order));
  return order;
}

test('each branch counts up on its own', async () => {
  const numbers = [];
  for (const branch of ['Aley', 'Aley', 'Aramoun', 'Aley']) numbers.push((await placeOrder(branch)).order_code);
  assert.deepEqual(numbers, ['ALEY.1', 'ALEY.2', 'ARAMOUN.1', 'ALEY.3']);
});

test('the WhatsApp message has the number and not the hidden code', async () => {
  const order = await placeOrder('Aley');
  const text = new URL(order.whatsapp_url).searchParams.get('text');
  assert.ok(text.includes(order.order_code), text);
  assert.doesNotMatch(text, /SAV-/);
});

test('an order that fails to save does not use up a number', async () => {
  const before = Number((await placeOrder('Aley')).order_code.split('.')[1]);
  db.exec("CREATE TRIGGER fail_once BEFORE INSERT ON order_items BEGIN SELECT RAISE(ABORT, 'test'); END");
  await assert.rejects(placeOrder('Aley'));
  db.exec('DROP TRIGGER fail_once');
  assert.equal((await placeOrder('Aley')).order_code, `ALEY.${before + 1}`);
});

test('tracking opens with the hidden code, never with the number', async () => {
  const order = await placeOrder('Aley');
  assert.match(order.code, /^SAV-/);
  const found = await (await fetch(`${base}/orders/track/${order.code}`)).json();
  assert.equal(found.order_code, order.order_code);
  assert.equal((await fetch(`${base}/orders/track/${order.order_code}`)).status, 404);
});

test('orders from before the numbering show their code', async () => {
  const order = await placeOrder('Aley');
  db.prepare("UPDATE orders SET order_code = '' WHERE code = ?").run(order.code);
  const found = await (await fetch(`${base}/orders/track/${order.code}`)).json();
  assert.equal(found.order_code, order.code);
});
