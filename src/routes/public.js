import crypto from 'node:crypto';
import { Router } from 'express';
import { db, getSettings, transaction } from '../db.js';
import { CAKE_GROUPS, coveringShowsColors, scaledPrice } from '../cake-groups.js';
import { parseOptions, priceChoices } from '../menu-options.js';
import { withImage } from '../uploads.js';
import { orderMessage, whatsappLink } from '../whatsapp.js';
import { evaluatePromo } from '../../public/js/promo.js';
import { numberPrefix, shownNumber } from '../../public/js/order-number.js';
import { activeBranchIds, itemBranchIds } from '../menu-branches.js';
import {
  HttpError, bad, text, int, customer, pickupDate, pickupTime, fulfillment, email,
} from '../validate.js';

export const router = Router();

router.get('/settings', (req, res) => {
  const s = { ...getSettings() };
  delete s.promo_codes;
  res.json(s);
});

router.post('/promo/validate', (req, res) => {
  const settings = getSettings();
  const subtotal = Math.max(0, Number(req.body?.subtotal_cents) || 0);
  const result = evaluatePromo(settings.promo_codes, req.body?.code, subtotal);
  if (!result.valid) {
    throw bad('Promo code is invalid or expired.');
  }
  res.json(result);
});

router.get('/menu', (req, res) => {
  const items = db.prepare(`
    SELECT id, name, description, category, price_cents, compare_price_cents, featured, offer_badge, image, options, branch_ids
    FROM menu_items WHERE available = 1
    ORDER BY sort_order, name
  `).all();
  const branchIds = activeBranchIds();
  res.json(items.map((i) => ({ ...i, options: parseOptions(i.options), branch_ids: itemBranchIds(i.branch_ids, branchIds) })));
});

router.get('/offers', (req, res) => {
  res.json(db.prepare(`
    SELECT id, title, subtitle, badge, image, cta_text, target_type, target_value, sort_order
    FROM offers WHERE available = 1
    ORDER BY sort_order, id
  `).all());
});

router.get('/onboarding', (req, res) => {
  res.json(db.prepare(`
    SELECT id, media_type, media_url, caption, sort_order
    FROM onboarding_slides WHERE available = 1
    ORDER BY sort_order, id
  `).all());
});

router.get('/cake-options', (req, res) => {
  const rows = db.prepare(`
    SELECT id, type, name, description, price_cents, color, visual, price_scale, scales, lead_days
    FROM cake_options WHERE available = 1
    ORDER BY sort_order, id
  `).all();
  res.json({
    groups: CAKE_GROUPS.map((g) => ({
      key: g.key,
      label: g.label,
      mode: g.mode,
      options: rows.filter((r) => r.type === g.key),
    })),
  });
});

router.get('/gallery', (req, res) => {
  res.json(db.prepare('SELECT id, image, caption FROM gallery_images ORDER BY sort_order, id DESC').all());
});

router.get('/reviews', (req, res) => {
  res.json(db.prepare('SELECT id, name, text, rating FROM reviews WHERE available = 1 ORDER BY sort_order, id DESC').all());
});

router.get('/faqs', (req, res) => {
  res.json(db.prepare('SELECT id, question, answer FROM faqs WHERE available = 1 ORDER BY sort_order, id').all());
});

router.get('/branches', (req, res) => {
  res.json(db.prepare(`
    SELECT id, name, address, phone, whatsapp, maps_link FROM branches WHERE available = 1 ORDER BY sort_order, id
  `).all());
});

// ---------- Live Order Status Tracker ----------

router.get('/orders/track/:code', (req, res) => {
  const raw = String(req.params.code || '').trim().toUpperCase();
  if (!raw || raw.length > 24) throw bad('Please enter a valid order code.');
  const order = db.prepare(`
    SELECT id, code, order_code, type, status, customer_name, pickup_date, pickup_time,
           total_cents, fulfillment, delivery_fee_cents, branch, created_at
    FROM orders WHERE UPPER(code) = ?
  `).get(raw);
  if (!order) throw new HttpError(404, 'No order found with that code. Please double-check your code.');

  const items = db.prepare(`
    SELECT name, unit_price_cents, quantity, details
    FROM order_items WHERE order_id = ? ORDER BY id
  `).all(order.id).map((it) => {
    let details = {};
    try { details = JSON.parse(it.details || '{}'); } catch { details = {}; }
    return { name: it.name, unit_price_cents: it.unit_price_cents, quantity: it.quantity, details };
  });

  const firstName = String(order.customer_name || '').trim().split(/\s+/)[0] || 'Guest';
  const settings = getSettings();
  res.json({
    code: order.code,
    order_code: shownNumber(order),
    type: order.type,
    status: order.status,
    customer_first_name: firstName,
    pickup_date: order.pickup_date,
    pickup_time: order.pickup_time,
    total_cents: order.total_cents,
    delivery_fee_cents: order.delivery_fee_cents,
    fulfillment: order.fulfillment,
    branch: order.branch,
    created_at: order.created_at,
    currency: settings.currency || 'USD',
    items,
  });
});

// ---------- Orders ----------

// The branch the customer picked. With a single branch it's chosen automatically.
function pickBranch(body) {
  const branches = db.prepare('SELECT * FROM branches WHERE available = 1 ORDER BY sort_order, id').all();
  if (!branches.length) return null;
  const branch = branches.find((b) => b.id === Number(body.branch)) || (branches.length === 1 ? branches[0] : null);
  if (!branch) throw bad('Please choose a branch.');
  return branch;
}

// A light brake on scripted spam: at most 20 orders per visitor per hour.
const recentOrders = new Map();
function limitOrders(req) {
  const hourAgo = Date.now() - 60 * 60 * 1000;
  const times = (recentOrders.get(req.ip) || []).filter((t) => t > hourAgo);
  if (times.length >= 20) throw new HttpError(429, 'You\'ve placed several orders already. Please call or message us instead.');
  recentOrders.set(req.ip, [...times, Date.now()]);
}

// Sends the saved order back with a ready-made WhatsApp message to the branch.
function respondWithOrder(req, res, { type, order, who, lines, notes, branch, photo, settings, promo }) {
  const photoUrl = photo ? `${req.protocol}://${req.get('host')}/uploads/${photo}` : '';
  const text = orderMessage({ type, order, who, lines, notes, branch, photoUrl, currency: settings.currency, promo });
  res.status(201).json({
    ...order,
    currency: settings.currency,
    branch: branch?.name || '',
    promo_code: promo?.valid ? promo.code : '',
    discount_cents: promo?.valid ? promo.discountCents : 0,
    whatsapp_url: whatsappLink(branch?.whatsapp || settings.whatsapp, text),
  });
}

router.post('/orders/menu', (req, res) => {
  const settings = assertOrdersOpen();
  const body = req.body ?? {};
  const who = customer(body);
  const date = pickupDate(body.pickup_date);
  const time = pickupTime(body.pickup_time, date);
  const notes = text(body.notes, 'Notes', { max: 1000 });

  if (!Array.isArray(body.items) || body.items.length === 0) throw bad('Your order is empty.');
  if (body.items.length > 50) throw bad('Too many different items in one order.');

  // Pick the branch first: every item must be sold at it.
  const branch = pickBranch(body);
  const branchIds = activeBranchIds();
  const find = db.prepare('SELECT id, name, price_cents, options, branch_ids FROM menu_items WHERE id = ? AND available = 1');
  const lines = body.items.map((line) => {
    const quantity = int(line?.quantity, 'Quantity', { min: 1, max: 99 });
    if (line?.custom_box) throw bad('Gift boxes are no longer available. Please remove it from your cart.');
    const item = find.get(int(line?.id, 'Item'));
    if (!item) throw bad('One of the items in your order is no longer available. Please refresh the menu.');
    const soldAt = itemBranchIds(item.branch_ids, branchIds);
    if (branch && soldAt.length && !soldAt.includes(branch.id)) {
      throw bad(`"${item.name}" isn't available at the ${branch.name} branch. Please remove it or choose another branch.`);
    }
    const { extra, summary } = priceChoices(item.name, parseOptions(item.options), line.choices);
    const itemNote = text(line?.note, 'Item note', { max: 200 });
    if (itemNote) summary.Note = itemNote;
    return { name: item.name, unit_price_cents: item.price_cents + extra, quantity, details: summary };
  });

  limitOrders(req);
  const { order, promo } = saveOrder('menu', { who, date, time, notes, lines, settings, body, branch });
  respondWithOrder(req, res, { type: 'menu', order, who, lines, notes, branch, settings, promo });
});

router.post('/orders/cake', ...withImage((req, res) => {
  const settings = assertOrdersOpen();
  const body = parseOrderBody(req);
  const who = customer(body);
  const notes = text(body.notes, 'Design notes', { max: 1000 });
  const message = text(body.message, 'Message on the cake', { max: 60 });

  const available = db.prepare(
    'SELECT id, type, name, price_cents, price_scale, scales, lead_days, visual FROM cake_options WHERE available = 1',
  ).all();

  // The size sets the multiplier for add-on prices and may need extra days of notice.
  const sizes = available.filter((o) => o.type === 'size');
  const size = sizes.find((o) => o.id === Number(body.size));
  if (sizes.length && !size) throw bad('Please choose a size.');
  const scale = size?.price_scale || 1;
  const leadDays = (Number(settings.cake_lead_days) || 0) + (size?.lead_days || 0);
  const date = pickupDate(body.pickup_date, { minDaysAhead: leadDays });
  const time = pickupTime(body.pickup_time, date);
  if (!time) throw bad('Please choose a time.');
  const cost = (o) => (o.type === 'size' || !o.scales ? o.price_cents : scaledPrice(o.price_cents, scale));

  const details = {};
  let price = 0;

  const coverings = available.filter((o) => o.type === 'frosting');
  const covering = coverings.find((o) => o.id === Number(body.frosting));
  for (const group of CAKE_GROUPS) {
    const options = available.filter((o) => o.type === group.key);
    if (!options.length) continue;
    // A color is asked for only after a covering that comes in colors (Cream, not Fondant).
    if (group.key === 'color' && !coveringShowsColors(covering, coverings)) continue;
    const byId = new Map(options.map((o) => [o.id, o]));

    if (group.mode === 'single') {
      const option = byId.get(Number(body[group.key]));
      if (!option) throw bad(`Please choose a ${group.label.toLowerCase()}.`);
      details[group.key] = option.name;
      price += cost(option);
    } else {
      const ids = body[group.key] === undefined ? [] : body[group.key];
      if (!Array.isArray(ids) || ids.length > 20) throw bad(`Your ${group.label.toLowerCase()} choice is not valid.`);
      const chosen = [...new Set(ids.map(Number))].map((id) => {
        const option = byId.get(id);
        if (!option) throw bad(`One of the ${group.label.toLowerCase()} you picked is no longer available. Please refresh the page.`);
        return option;
      });
      if (chosen.length) details[group.key] = chosen.map((o) => o.name).join(', ');
      price += chosen.reduce((sum, o) => sum + cost(o), 0);
    }
  }
  if (message) details.message = message;

  const title = details.size || '';
  const line = { name: `Custom cake${title ? ` (${title})` : ''}`, unit_price_cents: price, quantity: 1, details };

  const branch = pickBranch(body);
  limitOrders(req);
  const photo = req.file?.filename || '';
  const { order, promo } = saveOrder('cake', { who, date, time, notes, lines: [line], settings, body, branch, photo });
  respondWithOrder(req, res, { type: 'cake', order, who, lines: [line], notes, branch, photo, settings, promo });
}, 'photo'));

function parseOrderBody(req) {
  if (!req.is('multipart/form-data')) return req.body ?? {};
  try {
    return JSON.parse(req.body?.data || '{}');
  } catch {
    throw bad('The order could not be read. Please try again.');
  }
}

function assertOrdersOpen() {
  const settings = getSettings();
  if (settings.orders_open !== '1') {
    throw new HttpError(503, 'We\'re not taking online orders right now. Please call us instead.');
  }
  return settings;
}

function saveOrder(type, { who, date, time, notes, lines, settings, body, branch = null, photo = '' }) {
  const subtotal = lines.reduce((sum, l) => sum + l.unit_price_cents * l.quantity, 0);
  const rawPromo = String(body.promo_code || '').trim();
  const promo = rawPromo ? evaluatePromo(settings.promo_codes, rawPromo, subtotal) : { valid: false, code: '', percent: 0, discountCents: 0 };
  if (rawPromo && !promo.valid) throw bad('Promo code is invalid or expired.');

  const delivery = fulfillment(body, settings, subtotal);
  const total = Math.max(0, subtotal - promo.discountCents) + delivery.fee_cents;
  const savedNotes = promo.valid && promo.discountCents > 0
    ? [notes, `[Promo ${promo.code}: -${promo.percent}%]`].filter(Boolean).join('\n')
    : notes;

  const order = transaction(() => {
    const code = newOrderCode();
    const orderCode = nextOrderNumber(branch) || code;
    const { lastInsertRowid: orderId } = db.prepare(`
      INSERT INTO orders (code, order_code, type, customer_name, customer_phone, customer_email, pickup_date, pickup_time, notes,
                          total_cents, fulfillment, delivery_address, delivery_fee_cents, branch, reference_image)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(code, orderCode, type, who.name, who.phone, who.email, date, time, savedNotes,
      total, delivery.fulfillment, delivery.address, delivery.fee_cents, branch?.name || '', photo);

    const insertLine = db.prepare(`
      INSERT INTO order_items (order_id, name, unit_price_cents, quantity, details) VALUES (?, ?, ?, ?, ?)
    `);
    for (const l of lines) insertLine.run(orderId, l.name, l.unit_price_cents, l.quantity, JSON.stringify(l.details));

    return {
      code,
      order_code: orderCode,
      total_cents: total,
      delivery_fee_cents: delivery.fee_cents,
      fulfillment: delivery.fulfillment,
      delivery_address: delivery.address,
      pickup_date: date,
      pickup_time: time,
    };
  });
  return { order, promo };
}

// The branch's next number, e.g. ALEY.7. Called inside the order's transaction, so no number is skipped or used twice.
function nextOrderNumber(branch) {
  const prefix = numberPrefix(branch?.name);
  if (!prefix) return '';
  const { last } = db.prepare(`
    INSERT INTO order_counters (branch, last) VALUES (?, 1)
    ON CONFLICT(branch) DO UPDATE SET last = last + 1 RETURNING last
  `).get(prefix);
  return `${prefix}.${last}`;
}

// The random code inside the tracking link, e.g. SAV-7KX3QM.
function newOrderCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const exists = db.prepare('SELECT 1 FROM orders WHERE code = ?');
  for (;;) {
    const bytes = crypto.randomBytes(6);
    const code = 'SAV-' + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    if (!exists.get(code)) return code;
  }
}

// ---------- Contact form ----------

const recentMessages = new Map();

router.post('/messages', (req, res) => {
  const body = req.body ?? {};
  // Hidden "website" field: people never fill it in, spam bots usually do.
  if (body.website) return res.status(201).json({ ok: true });

  const hourAgo = Date.now() - 60 * 60 * 1000;
  const times = (recentMessages.get(req.ip) || []).filter((t) => t > hourAgo);
  if (times.length >= 5) throw new HttpError(429, 'You\'ve sent several messages already. Please try again later or give us a call.');

  const name = text(body.name, 'Name', { required: true, max: 100 });
  const from = email(body.email, 'Email', { required: true });
  const phone = text(body.phone, 'Phone', { max: 40 });
  const message = text(body.message, 'Message', { required: true, max: 3000 });

  db.prepare('INSERT INTO messages (name, email, phone, message) VALUES (?, ?, ?, ?)').run(name, from, phone, message);
  recentMessages.set(req.ip, [...times, Date.now()]);
  res.status(201).json({ ok: true });
});
