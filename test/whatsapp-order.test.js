// The Firebase version's WhatsApp message must carry the whole order, and must still go out when saving fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishOrder } from '../public/js/serverless-api.js';

const state = { settings: { currency: 'USD' }, branches: [{ id: 1, name: 'Aley', whatsapp: '+961 70 548 208' }] };
const newOrder = (fields = {}) => ({
  code: 'SAV-TEST22', type: 'cake', branch: 'Aley', fulfillment: 'delivery', delivery_address: 'Main street 5',
  customer_name: 'Sara K', customer_phone: '70000000', customer_email: '',
  pickup_date: '2026-12-30', pickup_time: '16:07', delivery_fee_cents: 500, total_cents: 5600,
  items: [{ name: 'Custom cake', quantity: 1, unit_price_cents: 5100, details: { size: '8–10 people', filling: 'Salted caramel', frosting: 'Cream', color: 'Lavender', message: 'Happy Birthday' } }],
  ...fields,
});
const messageOf = (order) => new URL(order.whatsapp_url).searchParams.get('text');

test('the message goes to the branch and has every detail of the cake', async () => {
  const placed = await finishOrder(state, newOrder(), { notes: 'No nuts', photoInChat: true, submit: async () => true });
  assert.equal(new URL(placed.whatsapp_url).pathname, '/96170548208');
  const text = messageOf(placed);
  for (const part of ['SAV-TEST22', 'Aley', 'Sara K', '70000000', 'Main street 5', '30 Dec', '4:07 PM', '8–10 people', '• Filling: Salted caramel\n', '• Covering: Cream\n', '• Cream color: Lavender\n', 'Happy Birthday', 'No nuts', 'photo', '$56.00']) {
    assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
  }
  assert.doesNotMatch(text, /may not be in the admin/);
});

test('when saving fails the order still goes out, and the message says to keep it', async () => {
  const placed = await finishOrder(state, newOrder(), { submit: async () => false });
  assert.equal(placed.saved, false);
  assert.match(messageOf(placed), /may not be in the admin list/);
});

test('a menu order lists each item with its choices', async () => {
  const placed = await finishOrder(state, newOrder({
    type: 'menu', fulfillment: 'pickup', pickup_time: '',
    items: [{ name: 'Crepe', quantity: 2, unit_price_cents: 700, details: { Sauce: 'Pistachio' } }],
  }), { submit: async () => true });
  assert.match(messageOf(placed), /2 × Crepe \(Pistachio\): \$14\.00/);
});
