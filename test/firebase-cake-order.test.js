// The Firebase (browser-only) version must check cake orders the same way the server does.
// checkCakeOrder is a plain function: it never talks to Firebase or browser storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCakeOrder } from '../public/js/serverless-api.js';

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const state = {
  settings: { cake_lead_days: '2' },
  branches: [{ id: 1, name: 'Aley', available: 1 }, { id: 2, name: 'Aramoun', available: 1 }],
  cake_options: [
    { id: 1, type: 'size', name: '8–10 people', price_cents: 4500, price_scale: 1, scales: 1, lead_days: 0, available: 1 },
    { id: 2, type: 'size', name: '20–25 people', price_cents: 8500, price_scale: 2, scales: 1, lead_days: 1, available: 1 },
    { id: 3, type: 'filling', name: 'Salted caramel', price_cents: 600, scales: 1, available: 1 },
    { id: 4, type: 'frosting', name: 'Cream', price_cents: 0, scales: 1, visual: 'colors', available: 1 },
    { id: 5, type: 'frosting', name: 'Fondant', price_cents: 1000, scales: 0, visual: '', available: 1 },
    { id: 6, type: 'frosting', name: 'Old buttercream', price_cents: 0, scales: 1, visual: '', available: 0 },
    { id: 7, type: 'color', name: 'Lavender', color: '#cdbde6', price_cents: 0, scales: 1, available: 1 },
  ],
};

const order = (fields = {}) => ({
  pickup_date: inDays(5), pickup_time: '15:00', branch: 1,
  size: 1, filling: 3, frosting: 4, color: 7,
  ...fields,
});

const refused = (fields, message) => assert.throws(() => checkCakeOrder(state, order(fields)), (err) => err.status === 400 && message.test(err.message));

test('cream with a color is accepted and priced', () => {
  const { details, unitPrice } = checkCakeOrder(state, order());
  assert.deepEqual(details, { size: '8–10 people', filling: 'Salted caramel', frosting: 'Cream', color: 'Lavender' });
  assert.equal(unitPrice, 4500 + 600);
});

test('fondant ignores a color that was sent anyway', () => {
  const { details, unitPrice } = checkCakeOrder(state, order({ frosting: 5 }));
  assert.equal(details.color, undefined);
  assert.equal(unitPrice, 4500 + 600 + 1000);
});

test('a bigger size scales the add-ons that grow with size', () => {
  const { unitPrice } = checkCakeOrder(state, order({ size: 2, frosting: 5, pickup_date: inDays(6) }));
  assert.equal(unitPrice, 8500 + 1200 + 1000); // filling doubles, fondant has a fixed price
});

test('missing or unknown choices are refused', () => {
  refused({ size: undefined }, /size/i);
  refused({ size: 999 }, /size/i);
  refused({ filling: undefined }, /filling/i);
  refused({ frosting: 6 }, /covering/i); // hidden option
  refused({ color: undefined }, /color/i); // cream needs a color
});

test('time, date and branch are checked', () => {
  refused({ pickup_time: '' }, /time/i);
  refused({ pickup_time: 'abc' }, /time/i);
  refused({ pickup_date: inDays(0) }, /date/i);
  refused({ size: 2, pickup_date: inDays(2) }, /date/i); // the big size needs a day more
  refused({ branch: undefined }, /branch/i);
});
