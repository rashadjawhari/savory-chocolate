// The custom cake order form: when & where, number of people (size), filling, covering
// (with a color for coverings like Cream), a message, then name and phone.
import {
  api, esc, money, isoDate, friendlyDate, loadSettings, setupFulfillment, deliveryFee,
  setupBranches, orderConfirmation, prepareWhatsAppWindow, openWhatsApp, tr, isAr,
  saveCustomerPrefs, restoreCustomerPrefs,
} from '/js/common.js';
import { coveringShowsColors, scaledPrice } from '/js/cake-groups.js';
import { confetti } from '/js/confetti.js';

const FORM_GROUPS = ['size', 'filling', 'frosting', 'color'];
const MAX_PHOTO = 8 * 1024 * 1024;

const form = document.getElementById('cake-form');
const submitBtn = document.getElementById('submit-btn');
const errorBox = document.getElementById('form-error');
const messageInput = document.getElementById('message');
const colorWrap = document.getElementById('color-wrap');

const settings = await loadSettings();
let ordersOpen = settings.orders_open !== '0';
const baseLeadDays = Number(settings.cake_lead_days) || 0;

let groups = [];
try {
  ({ groups } = await api('/api/cake-options'));
} catch (err) {
  form.querySelector('[data-group="size"]').innerHTML = `<p class="alert alert-error">${esc(err.message)}</p>`;
  errorBox.textContent = err.message;
  errorBox.hidden = false;
  ordersOpen = false;
}
const byKey = Object.fromEntries(groups.filter((g) => FORM_GROUPS.includes(g.key) && g.options.length).map((g) => [g.key, g]));
const optionById = new Map(Object.values(byKey).flatMap((g) => g.options.map((o) => [String(o.id), o])));

// ---------- labels in both languages ----------

const T = {
  en: {
    noChoices: 'No choices available right now.',
    notice: (d) => `Needs ${d} extra day${d === 1 ? '' : 's'} of notice`,
    earliest: (date) => `Earliest: ${date}.`,
    count: (n) => `${n} / 60`,
    message: 'Message',
    delivery: 'Delivery',
    sending: 'Placing your order…',
    uploading: 'Uploading your photo…',
    submit: 'Place cake order',
    photoType: 'Please choose a photo (JPG, PNG or HEIC).',
    photoSize: 'That photo is over 8 MB. Please choose a smaller one.',
    pick: (what) => `Please choose ${what}.`,
    what: { size: 'how many people', filling: 'a filling', frosting: 'a covering', color: 'a color' },
    track: 'Track your order',
    another: 'Order another cake',
  },
  ar: {
    noChoices: 'لا تتوفر خيارات حالياً.',
    notice: (d) => `يحتاج حجزاً مسبقاً بـ ${d} ${d === 1 ? 'يوم' : 'أيام'} إضافية`,
    earliest: (date) => `أقرب موعد: ${date}.`,
    count: (n) => `${n} / 60`,
    message: 'العبارة',
    delivery: 'التوصيل',
    sending: 'جاري إرسال طلبك…',
    uploading: 'جاري رفع الصورة…',
    submit: 'أرسل طلب الكيك',
    photoType: 'يرجى اختيار صورة (JPG أو PNG أو HEIC).',
    photoSize: 'حجم الصورة أكبر من 8 ميغابايت. يرجى اختيار صورة أصغر.',
    pick: (what) => `يرجى اختيار ${what}.`,
    what: { size: 'عدد الأشخاص', filling: 'الحشوة', frosting: 'الغلاف', color: 'اللون' },
    track: 'تتبّع طلبك',
    another: 'اطلب قالباً آخر',
  },
};
const t = () => T[isAr() ? 'ar' : 'en'];

// Sizes are named by how many people they serve ("8–10 people"); say it in Arabic too.
function optionName(o) {
  const people = /^(.+?)\s+people$/i.exec(o.name.trim());
  if (people && isAr()) {
    // Arabic counts 3–10 with "أشخاص" and 11 and up with "شخصاً".
    const last = Number((people[1].match(/\d+/g) || []).pop());
    return `${people[1]} ${last > 10 ? 'شخصاً' : 'أشخاص'}`;
  }
  return tr(o.name);
}

// ---------- prices ----------

let sizeScale = 1;

// Add-ons cost more on bigger cakes, by the same rule the server uses.
function priceOf(o) {
  return o.type === 'size' || !o.scales ? o.price_cents : scaledPrice(o.price_cents, sizeScale);
}

function costLabel(o) {
  if (o.type === 'size') return money(o.price_cents);
  return o.price_cents ? `+ ${money(priceOf(o))}` : tr('Included');
}

// ---------- the choices ----------

const selected = (key) => optionById.get(String(form.querySelector(`input[name="${key}"]:checked`)?.value)) || null;

function renderChoice(o, index) {
  const checked = form.querySelector(`input[name="${o.type}"][value="${o.id}"]:checked`) ? 'checked' : '';
  const input = `<input type="radio" name="${o.type}" value="${o.id}" ${index === 0 ? 'required' : ''} ${checked}>`;
  if (o.type === 'color') {
    return `
      <label class="choice swatch">${input}
        <span class="dot" style="${o.color ? `background:${esc(o.color)}` : ''}"></span>
        <span class="name">${esc(optionName(o))}</span>
        ${o.price_cents ? `<span class="cost" data-cost="${o.id}" dir="ltr">${costLabel(o)}</span>` : ''}
      </label>`;
  }
  const notice = o.type === 'size' && o.lead_days ? t().notice(o.lead_days) : '';
  return `
    <label class="choice${o.type === 'size' ? ' people' : ''}">${input}
      <span class="name">${esc(optionName(o))}</span>
      ${o.description ? `<span class="meta">${esc(tr(o.description))}</span>` : ''}
      ${notice ? `<span class="meta">${esc(notice)}</span>` : ''}
      <span class="cost" data-cost="${o.id}" dir="ltr">${costLabel(o)}</span>
    </label>`;
}

function renderGroups() {
  for (const key of FORM_GROUPS) {
    const box = form.querySelector(`[data-group="${key}"]`);
    const group = byKey[key];
    box.innerHTML = group
      ? group.options.map(renderChoice).join('')
      : (key === 'color' ? '' : `<p class="muted">${esc(t().noChoices)}</p>`);
  }
}
renderGroups();

// Steps with no choices are hidden; the size, filling and covering steps can't be skipped.
form.querySelector('#step-filling').hidden = !byKey.filling;
form.querySelector('#step-covering').hidden = !byKey.frosting;
if (!byKey.size) ordersOpen = false;
if (!ordersOpen) {
  document.getElementById('closed-notice').hidden = settings.orders_open !== '0';
  submitBtn.disabled = true;
}

// ---------- keeping the form in step ----------

function update() {
  const size = selected('size');

  // Prices of add-ons follow the size.
  const scale = Number(size?.price_scale) || 1;
  if (scale !== sizeScale) {
    sizeScale = scale;
    for (const o of optionById.values()) {
      const label = form.querySelector(`[data-cost="${o.id}"]`);
      if (label) label.textContent = costLabel(o);
    }
  }

  // Colors only after a covering that comes in colors (Cream), not after Fondant.
  const covering = selected('frosting');
  const showColors = Boolean(byKey.color) && coveringShowsColors(covering, byKey.frosting?.options || []);
  colorWrap.hidden = !showColors;
  form.querySelectorAll('input[name="color"]').forEach((el, i) => {
    el.required = showColors && i === 0;
    if (!showColors) el.checked = false;
  });

  // Bigger sizes can need more days of notice.
  const leadDays = baseLeadDays + (Number(size?.lead_days) || 0);
  const earliest = isoDate(leadDays);
  form.pickup_date.min = earliest;
  form.pickup_date.max = isoDate(180);
  if (form.pickup_date.value && form.pickup_date.value < earliest) form.pickup_date.value = earliest;
  document.getElementById('date-hint').textContent = leadDays > 0 ? t().earliest(friendlyDate(earliest)) : '';

  document.getElementById('message-count').textContent = t().count(messageInput.value.length);

  // Summary and total.
  let subtotal = 0;
  const rows = [];
  for (const key of FORM_GROUPS) {
    const o = selected(key);
    if (!o) continue;
    subtotal += priceOf(o);
    const price = key === 'size' ? money(o.price_cents) : o.price_cents ? `+ ${money(priceOf(o))}` : '—';
    rows.push(`<li><span class="k">${esc(tr(byKey[key].label))}: ${esc(optionName(o))}</span><span class="v" dir="ltr">${price}</span></li>`);
  }
  const message = messageInput.value.trim();
  if (message) rows.push(`<li><span class="k">${esc(t().message)}: “${esc(message)}”</span><span class="v">—</span></li>`);
  document.getElementById('summary').innerHTML = rows.join('');

  const fee = deliveryFee(settings, fulfillment());
  document.getElementById('fee-rows').innerHTML = fee
    ? `<div class="sum-row"><span>${esc(t().delivery)}</span><span dir="ltr">${money(fee)}</span></div>` : '';
  document.getElementById('total').textContent = size ? money(subtotal + fee) : '—';
}

let fulfillment = () => 'pickup';
fulfillment = setupFulfillment(form, settings, update);
const branchOf = await setupBranches(form);
restoreCustomerPrefs(form);

form.addEventListener('change', (e) => {
  if (FORM_GROUPS.includes(e.target.name)) errorBox.hidden = true;
  update();
});
messageInput.addEventListener('input', update);
window.addEventListener('savory:langchange', () => {
  renderGroups();
  update();
});
update();

// ---------- inspiration photo ----------

const photoInput = document.getElementById('photo');
const photoDrop = document.getElementById('photo-drop');
let photoFile = null;

// Some phones report no type for HEIC photos, so the file name counts too.
const isImage = (file) => file.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name);

function rejectPhoto(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  photoInput.value = ''; // the photo already chosen, if any, stays
}

function setPhoto(file) {
  errorBox.hidden = true;
  if (file && !isImage(file)) return rejectPhoto(t().photoType);
  if (file && file.size > MAX_PHOTO) return rejectPhoto(t().photoSize);
  photoFile = file || null;
  const preview = document.getElementById('photo-preview');
  if (preview.src) URL.revokeObjectURL(preview.src);
  preview.hidden = !photoFile;
  preview.src = photoFile ? URL.createObjectURL(photoFile) : '';
  document.getElementById('photo-empty').hidden = Boolean(photoFile);
  document.getElementById('photo-actions').hidden = !photoFile;
  document.getElementById('photo-name').textContent = photoFile ? photoFile.name : '';
  if (!photoFile) photoInput.value = '';
}

photoInput.addEventListener('change', () => { if (photoInput.files[0]) setPhoto(photoInput.files[0]); });
document.getElementById('photo-remove').addEventListener('click', () => setPhoto(null));
photoDrop.addEventListener('dragover', (e) => { e.preventDefault(); photoDrop.classList.add('dragging'); });
photoDrop.addEventListener('dragleave', () => photoDrop.classList.remove('dragging'));
photoDrop.addEventListener('drop', (e) => {
  e.preventDefault();
  photoDrop.classList.remove('dragging');
  if (e.dataTransfer.files[0]) setPhoto(e.dataTransfer.files[0]);
});

// ---------- send ----------

// Names the first missing choice in words, since a hidden radio can't show the browser's own bubble.
function missingChoice() {
  for (const key of FORM_GROUPS) {
    if (!byKey[key]) continue;
    if (key === 'color' && colorWrap.hidden) continue;
    if (!selected(key)) return key;
  }
  return '';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  // Top to bottom: the day, time and branch come first on the form, so they're checked first.
  const firstWhen = [...document.getElementById('step-when').querySelectorAll('input, textarea')].find((el) => !el.checkValidity());
  if (firstWhen) {
    firstWhen.reportValidity();
    return;
  }
  const missing = missingChoice();
  if (missing) {
    errorBox.textContent = t().pick(t().what[missing]);
    errorBox.hidden = false;
    form.querySelector(`[data-group="${missing}"]`).closest('.cake-step')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (!form.reportValidity()) return;

  const data = Object.fromEntries(new FormData(form));
  for (const key of FORM_GROUPS) {
    const o = selected(key);
    if (o && !(key === 'color' && colorWrap.hidden)) data[key] = o.id;
    else delete data[key];
  }
  data.fulfillment = fulfillment();
  data.branch = branchOf()?.id;
  saveCustomerPrefs(data);

  const payload = new FormData();
  payload.append('data', JSON.stringify(data));
  if (photoFile) payload.append('photo', photoFile);

  submitBtn.disabled = true;
  submitBtn.innerHTML = `<span class="spinner" aria-hidden="true"></span> ${esc(photoFile ? t().uploading : t().sending)}`;
  const waWin = prepareWhatsAppWindow();
  try {
    const order = await api('/api/orders/cake', { method: 'POST', form: payload });
    showConfirmation(order, data.customer_name);
    openWhatsApp(order.whatsapp_url, waWin);
  } catch (err) {
    if (waWin && !waWin.closed) waWin.close();
    errorBox.textContent = err.message;
    errorBox.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = t().submit;
  }
});

function showConfirmation(order, name) {
  confetti();
  document.getElementById('builder-col').innerHTML = orderConfirmation(order, {
    name,
    title: 'your cake is ordered!', // orderConfirmation shows its own Arabic for this
    shopName: settings.shop_name,
    recentMeta: { type: 'cake', total_cents: order.total_cents },
    links: `<a class="btn btn-gold" href="/track?code=${encodeURIComponent(order.order_code)}">${esc(t().track)}</a>`
      + `<a class="btn btn-outline" href="/cakes">${esc(t().another)}</a>`,
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
