import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneKey, loyaltyProgress } from '../public/js/loyalty.js';
import { buildQrMatrix, qrSvg } from '../public/js/qr.js';

test('normalizePhoneKey unifies Lebanese local and international formats', () => {
  assert.equal(normalizePhoneKey('03 123 456'), '9613123456');
  assert.equal(normalizePhoneKey('+961 3 123 456'), '9613123456');
  assert.equal(normalizePhoneKey('70123456'), '96170123456');
  assert.equal(normalizePhoneKey('00961 70 123 456'), '96170123456');
  assert.equal(normalizePhoneKey('123'), '');
});

test('loyaltyProgress computes remaining stamps and reward readiness', () => {
  const p0 = loyaltyProgress(0, 10);
  assert.equal(p0.remaining, 10);
  assert.equal(p0.rewardReady, false);

  const p10 = loyaltyProgress(10, 10);
  assert.equal(p10.remaining, 0);
  assert.equal(p10.rewardReady, true);
  assert.equal(p10.filledSlots, 10);
});

test('qrSvg produces a valid scannable QR SVG matrix', () => {
  const grid = buildQrMatrix('https://savory-962f3-menu.web.app/loyalty?phone=9613123456');
  assert.ok(grid.length >= 25);
  const svg = qrSvg('https://savory-962f3-menu.web.app/loyalty');
  assert.match(svg, /^<svg[^>]+viewBox="0 0 \d+ \d+"/);
  assert.ok(svg.includes('<path d="M'));
});
