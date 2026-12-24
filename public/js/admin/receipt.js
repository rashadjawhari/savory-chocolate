// The prep sheet, made for receipt paper: short, and everything black and bold, because receipt
// printers turn thin or brown text into pale dots. It only builds the page, so tests can check it.
import { shownNumber } from '../order-number.js';

export const DETAIL_LABELS = {
  shape: 'Shape', size: 'Size', tiers: 'Tiers', flavor: 'Flavor', filling: 'Filling', frosting: 'Covering',
  color: 'Color', drip: 'Drip', toppings: 'Toppings', extras: 'Extras', dietary: 'Dietary', message: 'Message',
};

// Always the same order (size, filling, covering, …), then anything else, such as a menu item's own choices.
function sortedDetails(details) {
  const known = Object.keys(DETAIL_LABELS);
  const place = (key) => (known.includes(key) ? known.indexOf(key) : known.length);
  return Object.entries(details || {}).filter(([, v]) => v).sort(([a], [b]) => place(a) - place(b));
}

export function receiptHtml(o, { esc, money, friendlyTime }) {
  const delivery = o.fulfillment === 'delivery';
  const number = shownNumber(o);
  const [y, m, d] = o.pickup_date.split('-').map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = friendlyTime(o.pickup_time);
  // ALEY.7 already says the branch; an order without a number needs it written.
  const branch = o.branch && number === o.code ? `<p>${esc(o.branch)}</p>` : '';

  const items = (o.items || []).map((i) => {
    // The size has its own line, so "Custom cake (8–10 people)" is shortened to "Custom cake".
    const name = i.details?.size ? String(i.name).replace(` (${i.details.size})`, '') : i.name;
    return `
  <div class="item">
    <p class="row"><span>${i.quantity} × ${esc(name)}</span><span>${money(i.unit_price_cents * i.quantity)}</span></p>
    ${sortedDetails(i.details).map(([k, v]) => `<p>${esc(DETAIL_LABELS[k] || k)}: <bdi>${k === 'message' ? `“${esc(v)}”` : esc(v)}</bdi></p>`).join('\n    ')}
  </div>`;
  }).join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${esc(number)}</title>
  <style>
    /* No page margin: the browser then has no room to print its own date, title and address lines. */
    @page { margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; color: #000; }
    /* Sized from the paper's width, so it stays readable on narrow and wide receipt rolls. */
    html { font-size: clamp(14px, 5vw, 22px); }
    body { font: 700 1rem/1.3 Arial, Helvetica, sans-serif; background: #fff; max-width: 23rem; padding: 2mm max(4mm, 5vw) 4mm; overflow-wrap: anywhere; }
    h1 { font-size: 2.2rem; line-height: 1.1; text-align: center; }
    .when { font-size: 1.2rem; }
    .item, .notes, .total { border-top: 2px solid #000; margin-top: .4rem; padding-top: .4rem; }
    .row { display: flex; justify-content: space-between; gap: .6rem; }
    .row span:last-child, .when span { white-space: nowrap; }
    .notes { white-space: pre-line; }
    .total { font-size: 1.3rem; }
    button { margin-top: 1rem; padding: .5rem 1rem; font: inherit; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <h1>${esc(number)}</h1>
  ${branch}
  <p class="when">${delivery ? 'Delivery' : 'Pickup'}: ${esc(day)}${time ? ` <span>· ${esc(time)}</span>` : ''}</p>
  <p><bdi>${esc(o.customer_name)}</bdi></p>
  <p>${esc(o.customer_phone)}</p>
  ${delivery ? `<p>Address: <bdi>${esc(o.delivery_address)}</bdi></p>` : ''}${items}
  ${o.notes ? `<p class="notes">NOTES: <bdi>${esc(o.notes)}</bdi></p>` : ''}
  <p class="row total"><span>TOTAL</span><span>${money(o.total_cents)}</span></p>
  <button type="button" onclick="window.print()">Print</button>
  <script>setTimeout(() => window.print(), 250);</script>
</body>
</html>`;
}
