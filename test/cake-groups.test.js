// The cake form's shared rules: which coverings ask for a color, and add-on prices by size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAKE_GROUPS, coveringShowsColors, scaledPrice } from '../public/js/cake-groups.js';

test('the order form has exactly size, filling, covering and color', () => {
  assert.deepEqual(CAKE_GROUPS.map((g) => g.key), ['size', 'filling', 'frosting', 'color']);
});

test('a covering marked with color choices asks for a color; others do not', () => {
  const cream = { name: 'Cream', visual: 'colors' };
  const fondant = { name: 'Fondant', visual: '' };
  const coverings = [cream, fondant];
  assert.equal(coveringShowsColors(cream, coverings), true);
  assert.equal(coveringShowsColors(fondant, coverings), false);
  assert.equal(coveringShowsColors(null, coverings), false);
});

test('once any covering is marked, the name no longer decides', () => {
  const marked = { name: 'Ganache', visual: 'colors' };
  const unmarkedCream = { name: 'Cream', visual: '' };
  assert.equal(coveringShowsColors(unmarkedCream, [marked, unmarkedCream]), false);
});

test('older data with no marks: a covering named cream asks for a color', () => {
  const old = [{ name: 'Cream', visual: '' }, { name: 'كريمة', visual: '' }, { name: 'Fondant', visual: '' }];
  assert.equal(coveringShowsColors(old[0], old), true);
  assert.equal(coveringShowsColors(old[1], old), true);
  assert.equal(coveringShowsColors(old[2], old), false);
});

test('add-on prices follow the size and round to the nearest 0.50', () => {
  assert.equal(scaledPrice(600, 1), 600);
  assert.equal(scaledPrice(600, 1.25), 750);
  assert.equal(scaledPrice(500, 1.25), 650); // 6.25 rounds to 6.50
  assert.equal(scaledPrice(0, 2), 0);
});
