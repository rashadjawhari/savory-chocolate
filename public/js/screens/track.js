import { api, esc, money, friendlyDate, getRecentOrders, rememberOrderCode, tr, isAr } from '/js/common.js';
import { TRACK_STAGE_AR } from '/js/i18n-ar.js';
import { shownNumber } from '/js/order-number.js';

const STAGES = [
  { key: 'new', label: 'Order received', desc: 'Your order is in our queue and awaiting confirmation from the branch.' },
  { key: 'confirmed', label: 'Confirmed', desc: 'Our pastry team has confirmed your order and scheduled your bake.' },
  { key: 'baking', label: 'In the kitchen', desc: 'Your order is being freshly baked, layered, and decorated right now.' },
  { key: 'ready', label: 'Ready!', desc: 'Freshly boxed and ready for pickup (or on its way to your door).' },
  { key: 'completed', label: 'Completed', desc: 'Picked up & delivered — thank you for celebrating with SAVORY!' },
];

const form = document.getElementById('track-form');
const input = document.getElementById('track-input');
const errorBox = document.getElementById('track-error');
const resultCard = document.getElementById('track-result');
let pollTimer = 0;

function friendlyTime(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return hhmm || '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// A number like ALEY.7 is easy to guess, so it only opens on the device that placed the order.
// Everywhere else the order opens from its tracking link, which holds the random code.
async function lookup(typed, { quiet = false } = {}) {
  const text = String(typed || '').trim().toUpperCase();
  if (!text) return;
  const clean = getRecentOrders().find((o) => o.order_code === text)?.code || text;
  if (!quiet) errorBox.hidden = true;
  try {
    const order = await api(`/api/orders/track/${encodeURIComponent(clean)}`);
    renderOrder(order);
    const url = new URL(location.href);
    url.searchParams.set('code', order.code);
    history.replaceState(null, '', url);
    if (!quiet) input.value = shownNumber(order);
  } catch (err) {
    if (!quiet) {
      resultCard.hidden = true;
      errorBox.textContent = err.status === 404 && /^[A-Z0-9]+\.\d+$/.test(clean) ? numberOnlyMessage() : err.message;
      errorBox.hidden = false;
    }
  }
}

function numberOnlyMessage() {
  return isAr()
    ? 'لحماية خصوصيتك، يفتح رقم الطلب فقط على الجهاز الذي طلبت منه. اطلب من الفرع عبر واتساب رابط التتبّع.'
    : 'For your privacy, an order number only opens on the device you ordered from. Ask the branch on WhatsApp for your tracking link.';
}

function renderRecentOrders(activeCode = '') {
  const box = document.getElementById('recent-orders');
  if (!box) return;
  const list = getRecentOrders();
  if (!list.length) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <span class="recent-orders-label">${isAr() ? 'طلباتك الأخيرة على هذا الجهاز:' : 'Recent orders on this device:'}</span>
    <div class="recent-orders-pills">
      ${list.map((o) => `
        <button type="button" class="recent-order-chip ${o.code === activeCode ? 'active' : ''}" data-recent-code="${esc(o.code)}">
          <strong>${esc(shownNumber(o))}</strong>
        </button>`).join('')}
    </div>`;
}

document.getElementById('recent-orders')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-recent-code]');
  if (!btn) return;
  const code = btn.dataset.recentCode;
  clearInterval(pollTimer);
  lookup(code);
  pollTimer = setInterval(() => lookup(code, { quiet: true }), 20000);
});

let lastTrackedOrder = null;

function renderOrder(order) {
  lastTrackedOrder = order;
  const ar = isAr();
  rememberOrderCode(order.code, order.type === 'cake' ? 'Custom Cake' : 'Menu Order', { order_code: shownNumber(order) });
  renderRecentOrders(order.code);
  resultCard.hidden = false;
  document.getElementById('t-code').textContent = shownNumber(order);
  document.getElementById('t-type').textContent = order.type === 'cake'
    ? (ar ? 'طلب كيك حسب الطلب' : 'Custom Cake Order')
    : (ar ? 'طلب من قائمة سافوري' : 'Patisserie Menu Order');
  document.getElementById('t-greeting').textContent = ar
    ? `طلب ${order.customer_first_name}`
    : `${order.customer_first_name}’s Order`;

  const branchLabel = order.branch ? tr(order.branch) : '';
  const mode = order.fulfillment === 'delivery'
    ? (ar ? 'توصيل' : 'Delivery')
    : `${ar ? 'استلام من الفرع' : 'Pickup'}${branchLabel ? ` (${branchLabel})` : ''}`;
  const timeStr = friendlyTime(order.pickup_time);
  document.getElementById('t-schedule').textContent = `${mode} · ${friendlyDate(order.pickup_date)}${timeStr ? ` ${ar ? 'الساعة' : 'at'} ${timeStr}` : ''}`;

  const stepsEl = document.getElementById('t-steps');
  const bannerEl = document.getElementById('t-banner');

  if (order.status === 'cancelled') {
    stepsEl.innerHTML = '';
    bannerEl.className = 'alert alert-error';
    bannerEl.textContent = ar
      ? 'تم إلغاء هذا الطلب. يرجى التواصل مع الفرع عبر واتساب لأي مساعدة.'
      : 'This order was cancelled. Please contact our branch on WhatsApp if you need help.';
  } else {
    const activeIdx = Math.max(0, STAGES.findIndex((s) => s.key === order.status));
    stepsEl.innerHTML = STAGES.slice(0, 4).map((s, idx) => {
      const done = idx < activeIdx || order.status === 'completed';
      const current = idx === activeIdx && order.status !== 'completed';
      const st = (ar && TRACK_STAGE_AR.get(s.key)) || s;
      return `
        <div class="track-step ${done ? 'done' : ''} ${current ? 'current' : ''}">
          <span class="track-dot">${done ? '✓' : idx + 1}</span>
          <span class="track-label">${esc(st.label)}</span>
        </div>`;
    }).join('');
    const currentStage = STAGES[activeIdx] || STAGES[0];
    const st = (ar && TRACK_STAGE_AR.get(currentStage.key)) || currentStage;
    bannerEl.className = 'track-status-banner';
    bannerEl.innerHTML = `<strong>${esc(st.label)}:</strong> ${esc(st.desc)}`;
  }

  document.getElementById('t-items').innerHTML = (order.items || []).map((it) => {
    const details = Object.entries(it.details || {})
      .map(([k, v]) => `${tr(k)}: ${tr(v)}`)
      .join(' · ');
    return `
      <li>
        <div>
          <span class="k"><strong>${it.quantity} × ${esc(tr(it.name))}</strong></span>
          ${details ? `<div class="muted small">${esc(details)}</div>` : ''}
        </div>
        <span class="v" dir="ltr">${money(it.unit_price_cents * it.quantity)}</span>
      </li>`;
  }).join('');

  document.getElementById('t-total').textContent = money(order.total_cents);

  const reorderRow = document.getElementById('t-reorder-row');
  if (reorderRow) {
    const savedRec = getRecentOrders().find((o) => o.code === order.code);
    if (order.type === 'menu' && savedRec?.items?.length) {
      reorderRow.hidden = false;
      reorderRow.innerHTML = `<a class="btn btn-gold" href="/#reorder=${encodeURIComponent(order.code)}">${ar ? 'إعادة طلب هذه الأصناف ←' : 'Order these items again →'}</a>`;
    } else if (order.type === 'cake') {
      reorderRow.hidden = false;
      const href = savedRec?.customUrl || '/cakes';
      reorderRow.innerHTML = `<a class="btn btn-outline" href="${esc(href)}">${ar ? 'طلب نفس القالب مجدداً ←' : 'Customize this cake again →'}</a>`;
    } else {
      reorderRow.hidden = true;
      reorderRow.innerHTML = '';
    }
  }
}

window.addEventListener('savory:langchange', () => {
  if (lastTrackedOrder) renderOrder(lastTrackedOrder);
  else renderRecentOrders(input?.value?.trim().toUpperCase() || '');
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  clearInterval(pollTimer);
  const code = input.value.trim();
  lookup(code);
  pollTimer = setInterval(() => lookup(code, { quiet: true }), 20000);
});

const pathMatch = location.pathname.match(/^\/track\/([^/]+)$/);
const initialCode = pathMatch?.[1] || new URLSearchParams(location.search).get('code');
renderRecentOrders(initialCode ? decodeURIComponent(initialCode).toUpperCase() : '');
if (initialCode) {
  const code = decodeURIComponent(initialCode).toUpperCase();
  input.value = code;
  lookup(code);
  pollTimer = setInterval(() => lookup(code, { quiet: true }), 20000);
} else {
  const latest = getRecentOrders()[0];
  if (latest?.code) {
    input.value = shownNumber(latest);
    lookup(latest.code, { quiet: true });
  }
}


// Keep Menu Website customers inside the Menu navigation experience when tracking their order
function applyMenuSiteChrome() {
  const navLinks = document.querySelector('#site-nav .site-nav-links') || document.getElementById('site-nav');
  if (navLinks) {
    navLinks.innerHTML = `
      <a href="/#menu" data-i18n="nav_menu"><span class="nav-num">01</span><span class="nav-text">Menu</span><span class="nav-desc">Featured offers &amp; categories</span><span class="nav-arrow" aria-hidden="true">→</span></a>
      <a href="/#cart" data-i18n="nav_cart"><span class="nav-num">02</span><span class="nav-text">Cart</span><span class="nav-desc">Review items &amp; checkout</span><span class="nav-arrow" aria-hidden="true">→</span></a>
      <a href="/track?site=menu" aria-current="page" data-i18n="nav_track"><span class="nav-num">03</span><span class="nav-text">Track Order</span><span class="nav-desc">Live kitchen preparation status</span><span class="nav-arrow" aria-hidden="true">→</span></a>
      <a href="/#visit" data-i18n="foot_visit"><span class="nav-num">04</span><span class="nav-text">Branches</span><span class="nav-desc">Aramoun &amp; Aley locations</span><span class="nav-arrow" aria-hidden="true">→</span></a>
    `;
  }
  const cta = document.querySelector('.header-cta') || document.getElementById('header-cart-btn');
  if (cta) {
    cta.href = '/#menu';
    cta.textContent = 'Back to Menu';
  }
  document.querySelectorAll('.brand').forEach((b) => { b.href = '/#welcome'; });
}

if (new URLSearchParams(location.search).get('site') === 'menu') {
  applyMenuSiteChrome();
}
