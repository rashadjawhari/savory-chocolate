import { $, esc, money, isoDate, friendlyTime, parseUtcDate, adminApi, toast, errorBlock, emptyCard } from './core.js';
import { playKitchenChime, toggleSound, isSoundEnabled, setSoundEnabled } from '/js/audio.js';
import { parsePromoCodes } from '/js/promo.js';
import { buildPriceIndex, checkOrderPrice } from './price-check.js';

const FILTERS = [
  ['active', 'Active'], ['new', 'New'], ['confirmed', 'Confirmed'], ['baking', 'In kitchen'], ['ready', 'Ready'],
  ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['all', 'All'],
];
const STATUS_LABELS = {
  new: 'New', confirmed: 'Confirmed', baking: 'In kitchen', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled',
};
const NEXT_STEP = {
  new: ['confirmed', 'Confirm order'],
  confirmed: ['baking', 'Start baking'],
  baking: ['ready', 'Mark ready'],
  ready: ['completed', 'Mark completed'],
};
const DETAIL_LABELS = {
  shape: 'Shape', size: 'Size', tiers: 'Tiers', flavor: 'Flavor', filling: 'Filling', frosting: 'Frosting',
  color: 'Color', drip: 'Drip', toppings: 'Toppings', extras: 'Extras', dietary: 'Dietary', message: 'Message',
};

let filter = 'active';
let prevFilter = filter;
let branchFilter = '';
let orderSearch = '';
let branchesLoaded = false;
let currentOrders = [];
let knownOrderIds = null;
let priceIndex = null;
let priceIndexAt = 0;

// Current menu, cake options, delivery fee and promo codes, used to re-check every order's prices.
// Refreshed at most every two minutes; if it can't load, order cards simply skip the check.
async function loadPriceIndex() {
  if (priceIndex && Date.now() - priceIndexAt < 120000) return;
  try {
    const [menuItems, cake, settings] = await Promise.all([
      adminApi('/menu-items'), adminApi('/cake-options'), adminApi('/settings'),
    ]);
    const promos = parsePromoCodes(settings.promo_codes);
    priceIndex = buildPriceIndex({
      menuItems,
      cakeGroups: cake.groups || [],
      cakeOptions: cake.options || [],
      deliveryFeeCents: Number(settings.delivery_fee) || 0,
      promoPercent: (code) => promos.get(String(code).toUpperCase()) || 0,
    });
    priceIndexAt = Date.now();
  } catch {
    priceIndex = null;
  }
}

setSoundEnabled(isSoundEnabled());

// Fills the branch filter once (only shown when there's more than one branch).
async function loadBranchFilter() {
  if (branchesLoaded) return;
  branchesLoaded = true;
  try {
    const branches = await adminApi('/branches');
    const select = $('#order-branch');
    select.innerHTML = '<option value="">All branches</option>'
      + branches.map((b) => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('');
    select.hidden = branches.length < 2;
  } catch { /* filter stays hidden */ }
}

export async function load() {
  loadBranchFilter();
  let data;
  try {
    [data] = await Promise.all([adminApi(`/orders?status=${filter}`), loadPriceIndex()]);
  } catch (err) {
    if (err.status !== 401) $('#orders-list').innerHTML = errorBlock(err);
    return;
  }
  const { counts } = data;
  const incoming = data.orders || [];
  const watchingLive = filter === 'active' || filter === 'new';
  if (watchingLive && prevFilter === filter && knownOrderIds !== null) {
    const hasBrandNew = incoming.some((o) => !knownOrderIds.has(o.id) && (o.status === 'new' || o.status === 'confirmed'));
    if (hasBrandNew) {
      playKitchenChime();
      toast('🔔 New order arrived in the kitchen queue!');
    }
  }
  prevFilter = filter;
  knownOrderIds = watchingLive ? new Set(incoming.map((o) => o.id)) : null;

  let orders = branchFilter ? data.orders.filter((o) => o.branch === branchFilter) : data.orders;
  if (orderSearch) {
    orders = orders.filter((o) => {
      const hay = `${o.code} ${o.customer_name} ${o.customer_phone} ${o.branch || ''} ${(o.items || []).map((i) => i.name).join(' ')}`.toLowerCase();
      return hay.includes(orderSearch);
    });
  }
  currentOrders = orders;
  const n = (s) => counts[s] || 0;
  const filterCounts = {
    ...counts,
    active: n('new') + n('confirmed') + n('baking') + n('ready'),
    all: Object.values(counts).reduce((a, b) => a + b, 0),
  };

  // Render Executive Patisserie KPI Strip
  const kpiEl = $('#orders-kpi');
  if (kpiEl) {
    const today = isoDate(0);
    const dueToday = orders.filter((o) => o.pickup_date === today && o.status !== 'cancelled').length;
    const revenueCents = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + (o.total_cents || 0), 0);
    const cakesCount = orders.filter((o) => o.type === 'cake').length;
    kpiEl.innerHTML = `
      <div class="card kpi-card"><span class="kpi-label">Active Kitchen Queue</span><strong class="kpi-val">${filterCounts.active}</strong></div>
      <div class="card kpi-card"><span class="kpi-label">Scheduled Today</span><strong class="kpi-val">${dueToday}</strong></div>
      <div class="card kpi-card"><span class="kpi-label">View Order Value</span><strong class="kpi-val">${money(revenueCents)}</strong></div>
      <div class="card kpi-card"><span class="kpi-label">3D Cakes / Menu</span><strong class="kpi-val">${cakesCount} / ${Math.max(0, orders.length - cakesCount)}</strong></div>
    `;
  }

  $('#order-filters').innerHTML = FILTERS.map(([key, label]) => `
    <button type="button" data-filter="${key}" aria-pressed="${key === filter}">
      ${label}<span class="count">${filterCounts[key] || 0}</span>
    </button>`).join('');

  const label = FILTERS.find(([k]) => k === filter)[1].toLowerCase();
  $('#orders-list').innerHTML = orders.length
    ? `<div class="orders">${orders.map(orderCard).join('')}</div>`
    : emptyCard('📭', `No ${filter === 'all' ? '' : `${label} `}orders.`);

  $('#orders-updated').textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · checks for new orders every 30 seconds`;
}

function buildCustomerWhatsAppHref(o) {
  const digits = String(o.customer_phone || '').replace(/\D/g, '');
  if (!digits) return '';
  const cleanDigits = digits.startsWith('0') ? `961${digits.slice(1)}` : digits.length <= 8 ? `961${digits}` : digits;
  const firstName = String(o.customer_name || '').trim().split(/\s+/)[0] || 'there';
  const siteBase = (o.type === 'menu' ? document.body.dataset.menuUrl : document.body.dataset.cakesUrl) || location.origin;
  const trackUrl = `${siteBase.replace(/\/$/, '')}/track?code=${encodeURIComponent(o.code)}`;
  const statusMsg = {
    new: `Hi ${firstName}! Thank you for your SAVORY order (${o.code}). We have received it and will confirm shortly.`,
    confirmed: `Hi ${firstName}! Your SAVORY order (${o.code}) is confirmed for ${o.pickup_date} at ${friendlyTime(o.pickup_time)}. Track live: ${trackUrl}`,
    baking: `Hi ${firstName}! Great news — our pastry chefs are preparing your SAVORY order (${o.code}) in the kitchen right now! Track live: ${trackUrl}`,
    ready: o.fulfillment === 'delivery'
      ? `Hi ${firstName}! Your SAVORY order (${o.code}) is freshly boxed and ready for delivery! Total due: ${money(o.total_cents)}.`
      : `Hi ${firstName}! Your SAVORY order (${o.code}) is ready for pickup${o.branch ? ` at our ${o.branch} branch` : ''}! Total due: ${money(o.total_cents)}.`,
    completed: `Hi ${firstName}! Thank you for celebrating with SAVORY (${o.code}). We hope you love every bite!`,
  }[o.status] || `Hi ${firstName}! Regarding your SAVORY order (${o.code}):`;
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(statusMsg)}`;
}

function printKitchenSheet(o) {
  const delivery = o.fulfillment === 'delivery';
  const [y, m, d] = o.pickup_date.split('-').map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const win = window.open('', '_blank', 'width=720,height=860');
  if (!win) return;
  const itemsHtml = o.items.map((i) => {
    const details = Object.entries(i.details || {}).filter(([, v]) => v);
    return `
      <div class="ticket-item">
        <div class="ticket-line"><strong>${i.quantity} × ${esc(i.name)}</strong><span>${money(i.unit_price_cents * i.quantity)}</span></div>
        ${details.length ? `<table class="ticket-specs">${details.map(([k, v]) => `
          <tr><th>${esc(DETAIL_LABELS[k] || k)}</th><td>${k === 'message' ? `“${esc(v)}”` : esc(v)}</td></tr>`).join('')}</table>` : ''}
      </div>`;
  }).join('');

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Kitchen Prep Sheet · ${esc(o.code)}</title>
  <style>
    body { font-family: 'Cabin', system-ui, -apple-system, sans-serif; color: #2b1205; background: #fff; margin: 24px; line-height: 1.45; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #4C2007; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 26px; letter-spacing: 0.08em; color: #4C2007; }
    .code { font-family: monospace; font-size: 24px; font-weight: 800; border: 2px solid #4C2007; padding: 4px 12px; border-radius: 6px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; background: #F9F6EE; padding: 14px 18px; border-radius: 8px; margin-bottom: 18px; }
    .meta strong { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; color: #6E462C; }
    .ticket-item { border: 1px solid #d8cfa8; border-radius: 8px; padding: 14px; margin-bottom: 12px; }
    .ticket-line { display: flex; justify-content: space-between; font-size: 17px; margin-bottom: 8px; }
    .ticket-specs { width: 100%; border-collapse: collapse; font-size: 14px; }
    .ticket-specs th, .ticket-specs td { text-align: left; padding: 5px 8px; border-top: 1px solid #eee7c8; }
    .ticket-specs th { width: 32%; color: #6E462C; font-weight: 600; }
    .notes { background: #fff4e5; border-left: 4px solid #b5541a; padding: 10px 14px; margin-top: 14px; }
    .foot { display: flex; justify-content: space-between; border-top: 2px solid #4C2007; padding-top: 12px; margin-top: 18px; font-size: 18px; font-weight: 700; }
    @media print { .no-print { display: none; } body { margin: 0; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <h1>SAVORY · KITCHEN PREP SHEET</h1>
      <div>${o.type === 'cake' ? '3D Custom Cake Order' : 'Patisserie Menu Order'}${o.branch ? ` · ${esc(o.branch)} Branch` : ''}</div>
    </div>
    <div class="code">${esc(o.code)}</div>
  </div>
  <div class="meta">
    <div><strong>${delivery ? 'Delivery schedule' : 'Pickup schedule'}</strong>${esc(day)}${friendlyTime(o.pickup_time) ? ` at ${esc(friendlyTime(o.pickup_time))}` : ''}</div>
    <div><strong>Customer</strong>${esc(o.customer_name)} · ${esc(o.customer_phone)}</div>
    ${delivery ? `<div style="grid-column: 1 / -1"><strong>Delivery address</strong>${esc(o.delivery_address)}</div>` : ''}
  </div>
  ${itemsHtml}
  ${o.notes ? `<div class="notes"><strong>Special / Allergy Notes:</strong> ${esc(o.notes)}</div>` : ''}
  <div class="foot">
    <span>Status: ${esc(STATUS_LABELS[o.status] || o.status)}</span>
    <span>Total Due: ${money(o.total_cents)}</span>
  </div>
  <p class="no-print" style="margin-top:20px;text-align:right">
    <button onclick="window.print()" style="padding:8px 18px;font-weight:700;background:#4C2007;color:#F9F6EE;border:0;border-radius:6px;cursor:pointer">Print Sheet</button>
  </p>
  <script>setTimeout(() => window.print(), 250);</script>
</body>
</html>`);
  win.document.close();
}

function printInvoice(o) {
  const delivery = o.fulfillment === 'delivery';
  const [y, m, d] = o.pickup_date.split('-').map(Number);
  const scheduledDay = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const issuedDate = o.created_at
    ? parseUtcDate(o.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  const win = window.open('', '_blank', 'width=760,height=920');
  if (!win) {
    toast('Please allow pop-ups in your browser to print the invoice.', true);
    return;
  }

  const subtotalCents = (o.items || []).reduce((sum, i) => sum + (Number(i.unit_price_cents) || 0) * (Number(i.quantity) || 1), 0);
  const discountCents = Math.max(0, Number(o.discount_cents) || 0);
  const deliveryFeeCents = Math.max(0, Number(o.delivery_fee_cents) || 0);

  const rowsHtml = (o.items || []).map((i) => {
    const qty = Number(i.quantity) || 1;
    const unit = Number(i.unit_price_cents) || 0;
    const details = Object.entries(i.details || {}).filter(([, v]) => v);
    const specsHtml = details.length
      ? `<div class="item-specs">${details.map(([k, v]) => `<span><strong>${esc(DETAIL_LABELS[k] || k)}:</strong> ${k === 'message' ? `“${esc(v)}”` : esc(v)}</span>`).join(' · ')}</div>`
      : '';
    return `
      <tr>
        <td>
          <div class="item-name">${esc(i.name)}</div>
          ${specsHtml}
        </td>
        <td class="num">${qty}</td>
        <td class="num">${money(unit)}</td>
        <td class="num"><strong>${money(unit * qty)}</strong></td>
      </tr>`;
  }).join('');

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Invoice · ${esc(o.code)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Cabin', system-ui, -apple-system, sans-serif; color: #2b1205; background: #fff; margin: 32px auto; max-width: 720px; padding: 0 20px; line-height: 1.5; }
    .inv-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #4C2007; padding-bottom: 18px; margin-bottom: 22px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-title { font-size: 26px; font-weight: 800; letter-spacing: 0.14em; color: #4C2007; line-height: 1; }
    .brand-sub { font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: #6E462C; margin-top: 5px; }
    .inv-meta { text-align: right; }
    .inv-badge { display: inline-block; font-size: 12px; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase; color: #4C2007; background: #F9F6EE; border: 1px solid #d8cfa8; padding: 4px 10px; border-radius: 6px; margin-bottom: 6px; }
    .inv-num { font-family: monospace; font-size: 16px; font-weight: 800; color: #4C2007; }
    .inv-date { font-size: 13px; color: #6E462C; }
    .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; background: #F9F6EE; border: 1px solid #eee7c8; border-radius: 10px; padding: 16px 18px; margin-bottom: 22px; }
    .parties h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #6E462C; }
    .parties p { margin: 2px 0; font-size: 14px; }
    table.items { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    table.items th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; color: #6E462C; border-bottom: 2px solid #d8cfa8; padding: 8px 10px; }
    table.items td { padding: 12px 10px; border-bottom: 1px solid #eee7c8; vertical-align: top; font-size: 14px; }
    table.items th.num, table.items td.num { text-align: right; white-space: nowrap; }
    .item-name { font-weight: 700; color: #2b1205; }
    .item-specs { font-size: 12px; color: #6E462C; margin-top: 4px; }
    .totals { width: 290px; margin-left: auto; border-top: 1px solid #d8cfa8; padding-top: 10px; }
    .totals-row { display: flex; justify-content: space-between; font-size: 14px; padding: 4px 0; color: #4C2007; }
    .totals-row.grand { border-top: 2px solid #4C2007; margin-top: 8px; padding-top: 10px; font-size: 18px; font-weight: 800; }
    .inv-notes { background: #F9F6EE; border-left: 3px solid #b6842f; padding: 10px 14px; font-size: 13px; margin-top: 16px; border-radius: 0 6px 6px 0; }
    .inv-foot { margin-top: 30px; padding-top: 14px; border-top: 1px solid #eee7c8; display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #6E462C; }
    .actions { margin-top: 22px; text-align: right; display: flex; justify-content: flex-end; gap: 10px; }
    .btn-print { padding: 9px 20px; font-weight: 700; background: #4C2007; color: #F9F6EE; border: 0; border-radius: 8px; cursor: pointer; font-size: 14px; }
    .btn-close { padding: 9px 16px; font-weight: 600; background: transparent; color: #4C2007; border: 1px solid #d8cfa8; border-radius: 8px; cursor: pointer; font-size: 14px; }
    @media print { .no-print { display: none !important; } body { margin: 0; padding: 0; } }
  </style>
</head>
<body>
  <div class="inv-head">
    <div class="brand">
      <svg viewBox="0 0 182 280" width="32" height="48" fill="#4C2007" aria-hidden="true"><path fill-rule="evenodd" d="M94.5 0C98 -3.3,97.4 -0.9,99 -0.6C100.6 -0.4,99.3 -1.9,104 1.4C108.7 4.6,120.1 12.6,127.3 19C134.5 25.4,141.7 33.3,147.3 40C152.8 46.7,156.9 53,160.6 59C164.3 65,166.8 70,169.4 76C172 82,174.4 88.5,176.3 95C178.1 101.5,179.4 107.3,180.3 115C181.2 122.7,181.5 133.7,181.4 141C181.3 148.3,180.6 152.5,179.4 159C178.3 165.5,176.4 173.5,174.4 180C172.4 186.5,170.4 191.7,167.5 198C164.6 204.3,161.4 211,157.2 218C153 225,147.4 233.3,142.4 240C137.3 246.7,132.6 252.2,127 257.9C121.4 263.6,113 271.6,109 274.2C105 276.9,104.6 274.7,103 273.9C101.4 273,100 270.6,99.6 269C99.2 267.4,97.6 267.3,100.5 264C103.4 260.7,112 254.1,117 249.1C122 244.1,126 239.5,130.3 234C134.6 228.5,139.1 221.8,142.6 216C146.1 210.2,148.3 206.7,151.3 199C154.2 191.3,158.5 180,160.5 170C162.5 160,163 146.8,163.3 139C163.5 131.2,163 128.8,162.2 123C161.3 117.2,160.2 110.5,158.4 104C156.6 97.5,153.8 89.7,151.5 84C149.2 78.3,147.5 75.1,144.6 70C141.7 64.9,137.9 58.8,134 53.5C130.1 48.1,126.4 43.4,121.2 38C116 32.6,106.6 24.3,102.9 21C99.2 17.7,100 18.7,99 18.4C98 18.1,99.5 16.1,97.1 19C94.8 21.9,88.6 30.2,85 36C81.4 41.8,78.1 48.3,75.7 54C73.3 59.7,71.7 64.5,70.4 70C69.1 75.5,68.3 81.8,67.9 87C67.5 92.2,67.7 96.2,68.1 101C68.6 105.8,66.9 102.8,70.4 116C74 129.2,85.3 163.5,89.3 180C93.3 196.5,93.5 206.3,94.4 215C95.2 223.7,94.9 225.5,94.3 232C93.8 238.5,92.9 246.5,91.2 254C89.6 261.5,85.6 272.8,84.2 277C82.9 281.2,83.5 278.9,83 279.4C82.5 279.9,84.2 281.2,81 280C77.8 278.8,69.8 275.7,64 272.2C58.2 268.7,51.4 263.8,46 259C40.7 254.2,36.3 249.1,32 243.6C27.7 238.1,23.9 232.1,20.5 226C17.2 219.9,14.3 213.8,11.7 207C9.1 200.2,6.5 192.3,4.7 185C2.9 177.7,1.6 171.3,0.7 163C-0.1 154.7,-0.5 142.7,-0.4 135C-0.2 127.3,0.7 122.5,1.5 117C2.4 111.5,3 107.8,4.7 102C6.4 96.2,9 88.2,11.5 82C14 75.8,16.2 71.3,19.7 65C23.3 58.7,28.6 50.1,32.9 44C37.1 37.9,39.9 34.2,45 28.5C50.1 22.8,59.6 13.2,63.4 10C67.3 6.8,68 9.1,68 9.1C68 9.1,70.7 11.7,71.1 13C71.4 14.3,72.8 13.5,70 16.9C67.2 20.2,59.2 27.6,54.5 33C49.8 38.4,45.8 43.6,42 49.1C38.2 54.6,34.9 59.9,31.7 66C28.5 72.1,24.9 80,22.6 86C20.2 92,19 96.2,17.5 102C16 107.8,14.6 113.5,13.8 121C13 128.5,12.7 140,12.7 147C12.8 154,13.1 156.7,13.9 163C14.7 169.3,16.1 178.5,17.6 185C19 191.5,20.5 196.3,22.6 202C24.6 207.7,27.3 213.8,29.9 219C32.6 224.2,35 228.3,38.4 233C41.7 237.7,46.2 243,50 247C53.8 251,57.1 254,61.3 257C65.5 260,75 265.3,75 265.3C75 265.3,77.6 257.4,78.4 252C79.3 246.6,80.1 241.2,80.2 233C80.2 224.8,79.6 211.5,78.5 203C77.4 194.5,76.6 191.8,73.5 182C70.3 172.2,62.9 153.3,59.7 144C56.6 134.7,55.9 131.3,54.6 126C53.4 120.7,52.8 118,52.3 112C51.9 106,51.2 97.8,51.9 90C52.6 82.2,54.2 73.2,56.5 65C58.8 56.8,61.9 48.6,65.5 41C69.1 33.4,73.2 26,78 19.2C82.8 12.3,91 3.3,94.5 0Z"/></svg>
      <div>
        <div class="brand-title">SAVORY</div>
        <div class="brand-sub">Chocolate · Crepes · Atelier${o.branch ? ` · ${esc(o.branch)}` : ''}</div>
      </div>
    </div>
    <div class="inv-meta">
      <div class="inv-badge">Invoice</div>
      <div class="inv-num">#${esc(o.code)}</div>
      <div class="inv-date">Issued ${esc(issuedDate)}</div>
    </div>
  </div>

  <div class="parties">
    <div>
      <h3>Billed To</h3>
      <p><strong>${esc(o.customer_name)}</strong></p>
      <p>${esc(o.customer_phone)}</p>
      ${o.customer_email ? `<p>${esc(o.customer_email)}</p>` : ''}
    </div>
    <div>
      <h3>${delivery ? 'Delivery Details' : 'Pickup Details'}</h3>
      <p><strong>${delivery ? 'Delivery' : `Pickup${o.branch ? ` (${esc(o.branch)})` : ''}`}</strong></p>
      <p>${esc(scheduledDay)}${friendlyTime(o.pickup_time) ? ` · ${esc(friendlyTime(o.pickup_time))}` : ''}</p>
      ${delivery && o.delivery_address ? `<p>${esc(o.delivery_address)}</p>` : ''}
    </div>
  </div>

  <table class="items">
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Qty</th>
        <th class="num">Unit</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="totals">
    <div class="totals-row"><span>Subtotal</span><span>${money(subtotalCents)}</span></div>
    ${discountCents > 0 ? `<div class="totals-row"><span>Discount${o.promo_code ? ` (${esc(o.promo_code)})` : ''}</span><span>−${money(discountCents)}</span></div>` : ''}
    ${deliveryFeeCents > 0 ? `<div class="totals-row"><span>Delivery fee</span><span>${money(deliveryFeeCents)}</span></div>` : ''}
    <div class="totals-row grand"><span>Total Due</span><span>${money(o.total_cents)}</span></div>
  </div>

  ${o.notes ? `<div class="inv-notes"><strong>Order Notes:</strong> ${esc(o.notes)}</div>` : ''}

  <div class="inv-foot">
    <span>Payment: Pay on ${delivery ? 'delivery' : 'pickup'}</span>
    <span>Thank you for choosing SAVORY</span>
  </div>

  <div class="actions no-print">
    <button type="button" class="btn-close" onclick="window.close()">Close</button>
    <button type="button" class="btn-print" onclick="window.print()">Print Invoice</button>
  </div>
  <script>setTimeout(() => window.print(), 250);</script>
</body>
</html>`);
  win.document.close();
}

function orderCard(o) {
  const today = isoDate(0);
  const active = ['new', 'confirmed', 'baking', 'ready'].includes(o.status);
  const delivery = o.fulfillment === 'delivery';
  const [y, m, d] = o.pickup_date.split('-').map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  let flag = '';
  if (o.pickup_date === today) flag = '<span class="pill today">Today</span>';
  else if (active && o.pickup_date < today) flag = '<span class="pill overdue">Date has passed</span>';

  const dietary = o.items.some((i) => i.details?.dietary);
  const items = o.items.map((i) => {
    const details = Object.entries(i.details || {}).filter(([, v]) => v);
    return `
      <li>
        <div class="line"><span><span class="q">${i.quantity}×</span>${esc(i.name)}</span><span>${money(i.unit_price_cents * i.quantity)}</span></div>
        ${details.length ? `<dl class="details">${details.map(([k, v]) => `
          <dt>${esc(DETAIL_LABELS[k] || k)}</dt>
          <dd class="${k === 'dietary' ? 'flag' : ''}">${k === 'message' ? `“${esc(v)}”` : esc(v)}</dd>`).join('')}</dl>` : ''}
      </li>`;
  }).join('');

  const check = priceIndex ? checkOrderPrice(o, priceIndex, money) : null;
  let priceBadge = '';
  let priceBlock = '';
  if (check?.status === 'ok') {
    priceBadge = '<span class="pill price-ok" title="Items, promo code and delivery fee match your current prices">Prices check out</span>';
  } else if (check?.status === 'unknown') {
    priceBadge = `<span class="pill price-unknown" title="${esc(check.notes.join(' '))}">Can't fully verify price</span>`;
  } else if (check?.status === 'mismatch') {
    const gap = check.expectedTotal - (Number(o.total_cents) || 0);
    const label = check.direction === 'under' ? `Price check: ${money(gap)} short`
      : check.direction === 'over' ? `Price check: ${money(-gap)} over` : 'Price check: details differ';
    priceBadge = `<span class="pill price-bad${check.direction === 'over' ? ' over' : ''}">${label}</span>`;
    priceBlock = `
          <div class="price-alert${check.direction === 'over' ? ' over' : ''}" role="note">
            <strong>${check.direction === 'under' ? 'This order is priced lower than your menu.' : 'This order’s prices don’t match your menu.'}</strong>
            <ul>${check.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
            ${check.notes.length ? `<p class="muted small">${esc(check.notes.join(' '))}</p>` : ''}
            <p class="muted small">Prices or promo codes you changed after the order was placed can also cause this. Confirm the total with the customer before baking.</p>
          </div>`;
  }

  const next = NEXT_STEP[o.status];
  const phoneHref = o.customer_phone.replace(/[^\d+]/g, '');
  const waHref = buildCustomerWhatsAppHref(o);

  return `
    <article class="card order-card st-${o.status}">
      <div class="order-top">
        <div class="ids">
          <span class="order-code-sm">${esc(o.code)}</span>
          ${o.type === 'cake' ? '<span class="pill cake"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M2 21h20"/><path d="M7 8v3M12 8v3M17 8v3"/></svg>Custom cake</span>' : '<span class="pill">Menu order</span>'}
          ${o.branch ? `<span class="pill branch"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px;margin-right:3px"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>${esc(o.branch)}</span>` : ''}
          ${delivery ? '<span class="pill delivery"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>Delivery</span>' : '<span class="pill">Pickup</span>'}
          ${dietary ? '<span class="pill warn"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px;margin-right:3px"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>Dietary needs</span>' : ''}
          <span class="pill st-${o.status}">${STATUS_LABELS[o.status] || o.status}</span>
          ${priceBadge}
        </div>
        <div class="when">${flag} ${delivery ? 'Deliver' : 'Pickup'} ${esc(day)}${friendlyTime(o.pickup_time) ? ` · ${esc(friendlyTime(o.pickup_time))}` : ''}</div>
      </div>
      <div class="order-body">
        <div class="customer">
          <p class="cname">${esc(o.customer_name)}</p>
          <p><a href="tel:${esc(phoneHref)}">${esc(o.customer_phone)}</a></p>
          ${o.customer_email ? `<p><a href="mailto:${esc(o.customer_email)}">${esc(o.customer_email)}</a></p>` : ''}
          ${delivery ? `<p class="address">${esc(o.delivery_address)}</p>` : ''}
          <p class="muted small" style="margin-top: 8px;">Placed ${esc(timeAgo(o.created_at))}</p>
        </div>
        <div>
          <ul class="order-items">${items}</ul>${priceBlock}
          ${o.notes ? `<p class="order-notes"><strong>Notes:</strong> ${esc(o.notes)}</p>` : ''}
          ${o.reference_image ? `<a class="ref-photo" href="/uploads/${esc(o.reference_image)}" target="_blank" rel="noopener"><img src="/uploads/${esc(o.reference_image)}" alt="Customer's inspiration photo" loading="lazy"><span>Inspiration photo · open full size</span></a>` : ''}
        </div>
      </div>
      <div class="order-foot">
        <span class="total">Total ${money(o.total_cents)}${check?.status === 'mismatch' && check.expectedTotal !== o.total_cents ? ` <span class="expected-total">expected ${money(check.expectedTotal)}</span>` : ''}
          <span class="muted small">${o.delivery_fee_cents ? `incl. ${money(o.delivery_fee_cents)} delivery · ` : ''}pay on ${delivery ? 'delivery' : 'pickup'}</span></span>
        <div class="controls">
          <button type="button" class="btn btn-outline btn-sm" data-print-invoice="${o.id}" title="Print customer invoice"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg> Invoice</button>
          <button type="button" class="btn btn-outline btn-sm" data-print-order="${o.id}" title="Print kitchen preparation sheet"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg> Prep sheet</button>
          ${waHref ? `<a class="btn btn-outline btn-sm" href="${esc(waHref)}" target="_blank" rel="noopener" title="Message customer on WhatsApp with current status"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg> WhatsApp customer</a>` : ''}
          ${next ? `<button type="button" class="btn btn-gold btn-sm" data-order="${o.id}" data-set-status="${next[0]}">${next[1]}</button>` : ''}
          <label class="visually-hidden" for="status-${o.id}">Status</label>
          <select id="status-${o.id}" data-order="${o.id}" data-status-select>
            ${Object.entries(STATUS_LABELS).map(([k, l]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
    </article>`;
}

function timeAgo(utcStamp) {
  const then = parseUtcDate(utcStamp);
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return then.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

async function setStatus(id, status) {
  try {
    await adminApi(`/orders/${id}`, { method: 'PATCH', body: { status } });
    toast(`Order marked as ${(STATUS_LABELS[status] || status).toLowerCase()}.`);
    document.dispatchEvent(new Event('admin:changed'));
  } catch (err) {
    toast(err.message, true);
  }
  load();
}

$('#order-filters').addEventListener('click', (e) => {
  const button = e.target.closest('[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  load();
});

$('#orders-list').addEventListener('click', (e) => {
  const invoiceBtn = e.target.closest('[data-print-invoice]');
  if (invoiceBtn) {
    const order = currentOrders.find((o) => String(o.id) === String(invoiceBtn.dataset.printInvoice));
    if (order) printInvoice(order);
    return;
  }
  const printBtn = e.target.closest('[data-print-order]');
  if (printBtn) {
    const order = currentOrders.find((o) => String(o.id) === String(printBtn.dataset.printOrder));
    if (order) printKitchenSheet(order);
    return;
  }
  const button = e.target.closest('[data-set-status]');
  if (button) setStatus(button.dataset.order, button.dataset.setStatus);
});

$('#orders-list').addEventListener('change', (e) => {
  const select = e.target.closest('[data-status-select]');
  if (select) setStatus(select.dataset.order, select.value);
});

$('#orders-refresh').addEventListener('click', () => load());
$('#order-branch').addEventListener('change', (e) => {
  branchFilter = e.target.value;
  load();
});
$('#order-search')?.addEventListener('input', (e) => {
  orderSearch = e.target.value.trim().toLowerCase();
  load();
});
$('#admin-sound-btn')?.addEventListener('click', toggleSound);
