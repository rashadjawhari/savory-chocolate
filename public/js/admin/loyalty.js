import { $, esc, adminApi, toast, busy, errorBlock, emptyCard, formError } from './core.js';
import { loyaltyProgress, DEFAULT_LOYALTY_TARGET, DEFAULT_LOYALTY_REWARD } from '/js/loyalty.js';
import { qrSvg } from '/js/qr.js';

let cards = [];
let target = DEFAULT_LOYALTY_TARGET;
let rewardText = DEFAULT_LOYALTY_REWARD;
let searchQuery = '';

const REWARD_TEMPLATES = {
  free: 'Free signature crepe or dessert',
  percent: '20% off your next order',
  amount: '$5 off your next order',
};

export async function load() {
  try {
    const data = await adminApi('/loyalty');
    cards = data.cards || [];
    target = Number(data.target) || DEFAULT_LOYALTY_TARGET;
    rewardText = data.reward_text || DEFAULT_LOYALTY_REWARD;
    $('#l-target').value = target;
    $('#l-reward-text').value = rewardText;
  } catch (err) {
    if (err.status !== 401) $('#loyalty-list').innerHTML = errorBlock(err);
    return;
  }
  render();
}

function render() {
  const kpiEl = $('#loyalty-kpi');
  if (kpiEl) {
    const readyCount = cards.filter((c) => loyaltyProgress(c.stamps, target).rewardReady).length;
    const totalStamps = cards.reduce((s, c) => s + (Number(c.stamps) || 0), 0);
    const totalRedeemed = cards.reduce((s, c) => s + (Number(c.redeemed_count) || 0), 0);
    kpiEl.innerHTML = `
      <div class="card kpi-card"><span class="kpi-label">Loyalty Members</span><strong class="kpi-val">${cards.length}</strong></div>
      <div class="card kpi-card"><span class="kpi-label">Ready to Redeem</span><strong class="kpi-val">${readyCount}</strong></div>
      <div class="card kpi-card"><span class="kpi-label">Active Stamps</span><strong class="kpi-val">${totalStamps}</strong></div>
      <div class="card kpi-card"><span class="kpi-label">Rewards Redeemed</span><strong class="kpi-val">${totalRedeemed}</strong></div>`;
  }

  const visible = searchQuery
    ? cards.filter((c) => `${c.customer_name || ''} ${c.customer_phone || ''} ${c.phone_key || ''} ${c.last_order_code || ''}`.toLowerCase().includes(searchQuery))
    : cards;

  if (!visible.length) {
    $('#loyalty-list').innerHTML = emptyCard('🎁', cards.length ? 'No matching loyalty customers.' : 'No loyalty cards yet. Completed orders or walk-in stamps will appear here.');
    return;
  }
  $('#loyalty-list').innerHTML = `
    <div class="card list-card">
      <div class="list-head"><h2>Loyalty Customers</h2><span class="hint">${visible.length} customer${visible.length === 1 ? '' : 's'} · ${target} stamps = ${esc(rewardText)}</span></div>
      ${visible.map((c) => {
        const prog = loyaltyProgress(c.stamps, target);
        return `
          <div class="row">
            <div class="row-main">
              <div class="name">
                ${esc(c.customer_name || 'SAVORY Member')}
                <span class="pill">${esc(c.customer_phone || `+${c.phone_key}`)}</span>
                ${prog.rewardReady ? '<span class="pill featured">Reward ready</span>' : ''}
              </div>
              <div class="desc">
                <strong>${prog.stamps} / ${prog.target}</strong> stamps · ${c.redeemed_count || 0} redeemed
                ${c.last_order_code ? ` · Last order ${esc(c.last_order_code)}` : ''}
              </div>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-l-delta="-1" data-l-phone="${esc(c.phone_key)}" title="Remove 1 stamp">-1</button>
              <button type="button" class="btn btn-outline btn-sm" data-l-delta="1" data-l-phone="${esc(c.phone_key)}" title="Add 1 stamp">+1 Stamp</button>
              ${prog.rewardReady ? `<button type="button" class="btn btn-gold btn-sm" data-l-redeem="${esc(c.phone_key)}">Redeem</button>` : ''}
            </div>
          </div>`;
      }).join('')}
    </div>`;
}

$('#loyalty-stamp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  formError(form, '');
  const body = Object.fromEntries(new FormData(form));
  try {
    await busy($('button[type="submit"]', form), () => adminApi('/loyalty/stamp', { method: 'POST', body: { ...body, delta: 1 } }));
    toast('Stamp added!');
    form.reset();
    load();
  } catch (err) {
    formError(form, err.message);
  }
});

$('#l-reward-type')?.addEventListener('change', (e) => {
  const tpl = REWARD_TEMPLATES[e.target.value];
  if (tpl) $('#l-reward-text').value = tpl;
});

$('#loyalty-search')?.addEventListener('input', (e) => {
  searchQuery = e.target.value.trim().toLowerCase();
  render();
});

$('#loyalty-rule-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  formError(form, '');
  const body = Object.fromEntries(new FormData(form));
  try {
    await busy($('button[type="submit"]', form), () => adminApi('/settings', { method: 'PUT', body }));
    toast('Loyalty rule saved.');
    load();
  } catch (err) {
    formError(form, err.message);
  }
});

$('#loyalty-list').addEventListener('click', async (e) => {
  const deltaBtn = e.target.closest('[data-l-delta]');
  if (deltaBtn) {
    try {
      await adminApi('/loyalty/stamp', {
        method: 'POST',
        body: { phone: deltaBtn.dataset.lPhone, delta: Number(deltaBtn.dataset.lDelta) },
      });
      toast(Number(deltaBtn.dataset.lDelta) > 0 ? 'Stamp added.' : 'Stamp removed.');
      load();
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const redeemBtn = e.target.closest('[data-l-redeem]');
  if (redeemBtn) {
    try {
      await adminApi('/loyalty/redeem', {
        method: 'POST',
        body: { phone: redeemBtn.dataset.lRedeem },
      });
      toast('Reward redeemed!');
      load();
    } catch (err) {
      toast(err.message, true);
    }
  }
});

function loyaltyMenuUrl() {
  return `${(document.body.dataset.menuUrl || 'https://savory-962f3-menu.web.app').replace(/\/$/, '')}/loyalty`;
}

$('#loyalty-print-counter').addEventListener('click', () => {
  const url = loyaltyMenuUrl();
  const qr = qrSvg(url, { fg: '#4C2007', bg: '#F9F6EE', sizePx: 220, label: 'SAVORY Loyalty QR' });
  const win = window.open('', '_blank', 'width=680,height=860');
  if (!win) {
    toast('Please allow pop-ups in your browser to print.', true);
    return;
  }
  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>SAVORY · Counter Loyalty QR Card</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Cabin', system-ui, -apple-system, sans-serif; background: #fff; color: #4C2007; margin: 24px auto; max-width: 480px; text-align: center; }
    .tent { background: #F9F6EE; border: 2px solid #4C2007; border-radius: 24px; padding: 34px 28px; }
    .kicker { font-size: 11px; letter-spacing: 0.24em; text-transform: uppercase; color: #9C6E21; font-weight: 700; }
    h1 { margin: 8px 0 6px; font-size: 32px; letter-spacing: 0.14em; }
    .sub { font-size: 16px; color: #6E462C; margin: 0 0 22px; }
    .qr-wrap { display: inline-block; padding: 14px; background: #fff; border: 1.5px solid #d8cfa8; border-radius: 18px; }
    .reward { margin: 20px 0 12px; padding: 12px 16px; background: #4C2007; color: #F9F6EE; border-radius: 12px; font-size: 15px; font-weight: 700; }
    .foot { font-size: 12px; color: #6E462C; letter-spacing: 0.08em; text-transform: uppercase; }
    .no-print { margin-top: 18px; }
    .btn { padding: 10px 22px; font-weight: 700; background: #4C2007; color: #F9F6EE; border: 0; border-radius: 8px; cursor: pointer; font-size: 14px; }
    @media print { .no-print { display: none; } body { margin: 0 auto; } }
  </style>
</head>
<body>
  <div class="tent">
    <div class="kicker">SAVORY PATISSERIE · REWARDS</div>
    <h1>SAVORY</h1>
    <p class="sub">Scan with your camera to open your digital Loyalty Card</p>
    <div class="qr-wrap">${qr}</div>
    <div class="reward">Collect ${target} cocoa stamps → ${esc(rewardText)}</div>
    <div class="foot">Aley &amp; Aramoun · ${esc(url)}</div>
  </div>
  <div class="no-print"><button class="btn" onclick="window.print()">Print Counter Card</button></div>
  <script>setTimeout(() => window.print(), 250);</script>
</body>
</html>`);
  win.document.close();
});

$('#loyalty-print-physical').addEventListener('click', () => {
  const url = loyaltyMenuUrl();
  const qr = qrSvg(url, { fg: '#F9F6EE', bg: '#4C2007', sizePx: 76, label: 'SAVORY Loyalty QR' });
  const win = window.open('', '_blank', 'width=720,height=760');
  if (!win) {
    toast('Please allow pop-ups in your browser to print.', true);
    return;
  }
  const slots = Array.from({ length: target }, (_, i) => `<div class="slot">${i + 1}</div>`).join('');
  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>SAVORY · Printable Loyalty Stamp Card</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Cabin', system-ui, -apple-system, sans-serif; background: #fff; color: #4C2007; margin: 24px auto; max-width: 440px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.16em; color: #6E462C; margin: 14px 0 6px; font-weight: 700; }
    .pcard { width: 90mm; min-height: 54mm; border-radius: 12px; padding: 14px 16px; border: 1.5px solid #4C2007; display: flex; flex-direction: column; justify-content: space-between; }
    .front { background: #4C2007; color: #F9F6EE; }
    .front-top { display: flex; justify-content: space-between; align-items: flex-start; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: 0.18em; }
    .tag { font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #E8C57B; margin-top: 2px; }
    .front-foot { font-size: 11px; color: rgba(249,246,238,0.85); }
    .back { background: #F9F6EE; color: #4C2007; }
    .slots { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin: 8px 0; }
    .slot { aspect-ratio: 1; border: 1.5px dashed #b6842f; border-radius: 50%; display: grid; place-items: center; font-size: 10px; font-weight: 700; color: #8C6348; }
    .back-foot { font-size: 10px; font-weight: 700; color: #4C2007; text-align: center; }
    .no-print { margin-top: 18px; }
    .btn { padding: 10px 22px; font-weight: 700; background: #4C2007; color: #F9F6EE; border: 0; border-radius: 8px; cursor: pointer; font-size: 14px; }
    @media print { .no-print { display: none; } body { margin: 0 auto; } }
  </style>
</head>
<body>
  <div class="label">Front (90mm × 54mm)</div>
  <div class="pcard front">
    <div class="front-top">
      <div>
        <div class="brand">SAVORY</div>
        <div class="tag">Loyalty Card</div>
      </div>
      <div>${qr}</div>
    </div>
    <div class="front-foot">Aley &amp; Aramoun · Scan QR to check digital stamps</div>
  </div>

  <div class="label">Back (90mm × 54mm)</div>
  <div class="pcard back">
    <div style="font-size:11px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;">Collect ${target} Stamps</div>
    <div class="slots">${slots}</div>
    <div class="back-foot">${esc(rewardText)}</div>
  </div>

  <div class="no-print"><button class="btn" onclick="window.print()">Print Stamp Card</button></div>
  <script>setTimeout(() => window.print(), 250);</script>
</body>
</html>`);
  win.document.close();
});
