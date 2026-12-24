// The prep sheet printed on receipt paper: short, black and bold, with everything the kitchen needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptHtml } from '../public/js/admin/receipt.js';

const helpers = {
  esc: (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
  money: (c) => `$${(c / 100).toFixed(2)}`,
  friendlyTime: (t) => t && `at-${t}`,
};
const order = (fields = {}) => ({
  code: 'SAV-QXQM3N', order_code: 'ALEY.1', type: 'cake', status: 'new', branch: 'Aley', fulfillment: 'pickup',
  customer_name: 'Sara K', customer_phone: '70000000', pickup_date: '2026-12-26', pickup_time: '18:23', notes: '', total_cents: 5100,
  items: [{ name: 'Custom cake (8–10 people)', quantity: 1, unit_price_cents: 5100, details: { message: 'Hbd', size: '8–10 people', frosting: 'Fondant', filling: 'Salted caramel' } }],
  ...fields,
});
const body = (o) => receiptHtml(o, helpers).split('<body>')[1].replace(/<script>.*<\/script>/, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

test('it starts with the order number and has every detail, in a fixed order', () => {
  assert.match(body(order()), /^ALEY\.1 Pickup: .*26.* · at-18:23 Sara K 70000000 1 × Custom cake\$51\.00 Size: 8–10 people Filling: Salted caramel Covering: Fondant Message: “Hbd” TOTAL\$51\.00/);
});

test('the long heading is gone and the size is written once', () => {
  const text = body(order());
  assert.doesNotMatch(text, /KITCHEN PREP SHEET|Custom Cake Order|Status|SAV-/i);
  assert.equal(text.split('8–10 people').length - 1, 1);
});

test('all text is black and bold, and the browser cannot add its own lines', () => {
  const css = receiptHtml(order(), helpers).match(/<style>([\s\S]*)<\/style>/)[1];
  assert.match(css, /@page \{ margin: 0; \}/);
  assert.match(css, /font: 700 /);
  assert.doesNotMatch(css, /font-weight|opacity/); // nothing thinner or paler than the page's bold black
  assert.deepEqual([...css.matchAll(/(?<![-\w])color: ([^;]+);/g)].map((m) => m[1]), ['#000']);
});

test('delivery orders have the address, and notes are printed', () => {
  const text = body(order({ fulfillment: 'delivery', delivery_address: 'Main street 5', notes: 'No nuts' }));
  assert.match(text, /Delivery: .*Address: Main street 5/);
  assert.match(text, /NOTES: No nuts/);
});

test('an order without a number shows its code and its branch', () => {
  assert.match(body(order({ order_code: '' })), /^SAV-QXQM3N Aley Pickup/);
});

test('menu items print their own choices, and text from customers cannot become HTML', () => {
  const html = receiptHtml(order({
    customer_name: '<b>x</b>', notes: '<b>x</b>', fulfillment: 'delivery', delivery_address: '<b>x</b>',
    items: [
      { name: 'Crepe', quantity: 2, unit_price_cents: 700, details: { Sauce: 'Pistachio', Note: 'Extra hot' } },
      { name: '<b>x</b>', quantity: 1, unit_price_cents: 700, details: { Note: '<b>x</b>' } },
    ],
  }), helpers);
  assert.match(html, /2 × Crepe/);
  assert.match(html, /Sauce: <bdi>Pistachio/);
  assert.match(html, /Note: <bdi>Extra hot/);
  assert.equal(html.split('&lt;b>x').length - 1, 5);
  assert.doesNotMatch(html, /<b>/);
});
