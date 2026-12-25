import { api, esc, storage } from '/js/common.js';
import { loyaltyProgress, normalizePhoneKey } from '/js/loyalty.js';
import { qrSvg } from '/js/qr.js';

const form = document.getElementById('loyalty-form');
const phoneInput = document.getElementById('loyalty-phone');
const btn = document.getElementById('loyalty-btn');
const errBox = document.getElementById('loyalty-error');
const cardWrap = document.getElementById('loyalty-card-wrap');

const CACAO_SVG = '<svg viewBox="0 0 182 280" width="22" height="32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M94.5 0C98 -3.3,97.4 -0.9,99 -0.6C100.6 -0.4,99.3 -1.9,104 1.4C108.7 4.6,120.1 12.6,127.3 19C134.5 25.4,141.7 33.3,147.3 40C152.8 46.7,156.9 53,160.6 59C164.3 65,166.8 70,169.4 76C172 82,174.4 88.5,176.3 95C178.1 101.5,179.4 107.3,180.3 115C181.2 122.7,181.5 133.7,181.4 141C181.3 148.3,180.6 152.5,179.4 159C178.3 165.5,176.4 173.5,174.4 180C172.4 186.5,170.4 191.7,167.5 198C164.6 204.3,161.4 211,157.2 218C153 225,147.4 233.3,142.4 240C137.3 246.7,132.6 252.2,127 257.9C121.4 263.6,113 271.6,109 274.2C105 276.9,104.6 274.7,103 273.9C101.4 273,100 270.6,99.6 269C99.2 267.4,97.6 267.3,100.5 264C103.4 260.7,112 254.1,117 249.1C122 244.1,126 239.5,130.3 234C134.6 228.5,139.1 221.8,142.6 216C146.1 210.2,148.3 206.7,151.3 199C154.2 191.3,158.5 180,160.5 170C162.5 160,163 146.8,163.3 139C163.5 131.2,163 128.8,162.2 123C161.3 117.2,160.2 110.5,158.4 104C156.6 97.5,153.8 89.7,151.5 84C149.2 78.3,147.5 75.1,144.6 70C141.7 64.9,137.9 58.8,134 53.5C130.1 48.1,126.4 43.4,121.2 38C116 32.6,106.6 24.3,102.9 21C99.2 17.7,100 18.7,99 18.4C98 18.1,99.5 16.1,97.1 19C94.8 21.9,88.6 30.2,85 36C81.4 41.8,78.1 48.3,75.7 54C73.3 59.7,71.7 64.5,70.4 70C69.1 75.5,68.3 81.8,67.9 87C67.5 92.2,67.7 96.2,68.1 101C68.6 105.8,66.9 102.8,70.4 116C74 129.2,85.3 163.5,89.3 180C93.3 196.5,93.5 206.3,94.4 215C95.2 223.7,94.9 225.5,94.3 232C93.8 238.5,92.9 246.5,91.2 254C89.6 261.5,85.6 272.8,84.2 277C82.9 281.2,83.5 278.9,83 279.4C82.5 279.9,84.2 281.2,81 280C77.8 278.8,69.8 275.7,64 272.2C58.2 268.7,51.4 263.8,46 259C40.7 254.2,36.3 249.1,32 243.6C27.7 238.1,23.9 232.1,20.5 226C17.2 219.9,14.3 213.8,11.7 207C9.1 200.2,6.5 192.3,4.7 185C2.9 177.7,1.6 171.3,0.7 163C-0.1 154.7,-0.5 142.7,-0.4 135C-0.2 127.3,0.7 122.5,1.5 117C2.4 111.5,3 107.8,4.7 102C6.4 96.2,9 88.2,11.5 82C14 75.8,16.2 71.3,19.7 65C23.3 58.7,28.6 50.1,32.9 44C37.1 37.9,39.9 34.2,45 28.5C50.1 22.8,59.6 13.2,63.4 10C67.3 6.8,68 9.1,68 9.1C68 9.1,70.7 11.7,71.1 13C71.4 14.3,72.8 13.5,70 16.9C67.2 20.2,59.2 27.6,54.5 33C49.8 38.4,45.8 43.6,42 49.1C38.2 54.6,34.9 59.9,31.7 66C28.5 72.1,24.9 80,22.6 86C20.2 92,19 96.2,17.5 102C16 107.8,14.6 113.5,13.8 121C13 128.5,12.7 140,12.7 147C12.8 154,13.1 156.7,13.9 163C14.7 169.3,16.1 178.5,17.6 185C19 191.5,20.5 196.3,22.6 202C24.6 207.7,27.3 213.8,29.9 219C32.6 224.2,35 228.3,38.4 233C41.7 237.7,46.2 243,50 247C53.8 251,57.1 254,61.3 257C65.5 260,75 265.3,75 265.3C75 265.3,77.6 257.4,78.4 252C79.3 246.6,80.1 241.2,80.2 233C80.2 224.8,79.6 211.5,78.5 203C77.4 194.5,76.6 191.8,73.5 182C70.3 172.2,62.9 153.3,59.7 144C56.6 134.7,55.9 131.3,54.6 126C53.4 120.7,52.8 118,52.3 112C51.9 106,51.2 97.8,51.9 90C52.6 82.2,54.2 73.2,56.5 65C58.8 56.8,61.9 48.6,65.5 41C69.1 33.4,73.2 26,78 19.2C82.8 12.3,91 3.3,94.5 0Z"/></svg>';

function renderCard(card) {
  const prog = loyaltyProgress(card.stamps, card.target);
  document.getElementById('l-name').textContent = card.customer_name || 'SAVORY Member';
  document.getElementById('l-phone').textContent = card.customer_phone || `+${card.phone_key}`;
  document.getElementById('l-count').textContent = `${prog.stamps} / ${prog.target}`;
  const redeemed = Number(card.redeemed_count) || 0;
  document.getElementById('l-redeemed').textContent = `${redeemed} reward${redeemed === 1 ? '' : 's'} redeemed`;

  const slots = [];
  for (let i = 0; i < prog.target; i++) {
    const filled = i < prog.filledSlots;
    slots.push(`<div class="loyalty-stamp ${filled ? 'is-filled' : ''}" aria-label="Stamp ${i + 1} ${filled ? 'earned' : 'empty'}">${CACAO_SVG}</div>`);
  }
  document.getElementById('l-stamps').innerHTML = slots.join('');

  document.getElementById('l-status').textContent = prog.rewardReady
    ? 'Reward unlocked! Show this card in-store'
    : `${prog.remaining} more stamp${prog.remaining === 1 ? '' : 's'} to unlock your reward`;
  document.getElementById('l-reward').textContent = card.reward_text || '';

  const cardUrl = `${location.origin}/loyalty?phone=${encodeURIComponent(card.phone_key)}`;
  document.getElementById('l-qr').innerHTML = qrSvg(cardUrl, {
    fg: '#4C2007',
    bg: '#F9F6EE',
    sizePx: 88,
    label: `Loyalty QR for ${card.phone_key}`,
  });

  cardWrap.hidden = false;
}

async function lookup(rawPhone) {
  errBox.hidden = true;
  const clean = normalizePhoneKey(rawPhone);
  if (!clean) {
    errBox.textContent = 'Please enter a valid phone number.';
    errBox.hidden = false;
    return;
  }
  btn.disabled = true;
  try {
    const card = await api(`/api/loyalty?phone=${encodeURIComponent(rawPhone)}`);
    renderCard(card);
    history.replaceState(null, '', `/loyalty?phone=${encodeURIComponent(clean)}`);
  } catch (err) {
    errBox.textContent = err.message || 'Could not load loyalty card.';
    errBox.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  lookup(phoneInput.value);
});

const urlPhone = new URLSearchParams(location.search).get('phone');
const prefs = storage.get('sc_customer_prefs_v1', null);
const initialPhone = urlPhone || prefs?.phone || '';
if (initialPhone) {
  phoneInput.value = initialPhone;
  lookup(initialPhone);
}
