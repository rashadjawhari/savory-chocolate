// Every filling and covering on the form has its own photo, and each photo file exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cakePhoto } from '../public/js/cake-photos.js';

test('each choice gets the photo that matches its name', () => {
  const expected = {
    'No filling': 'no-filling', 'Chocolate ganache': 'chocolate-ganache', 'Salted caramel': 'salted-caramel', 'Fresh strawberry': 'strawberry',
    'Chocolate buttercream': 'chocolate-cream', 'Vanilla buttercream': 'vanilla-cream', 'Cream cheese': 'cream-cheese', Cream: 'cream', Fondant: 'fondant', 'عجينة سكر': 'fondant',
  };
  for (const [name, file] of Object.entries(expected)) {
    const photo = cakePhoto({ type: 'filling', name });
    assert.equal(photo, `/img/cake-options/${file}.webp`, name);
    assert.ok(fs.existsSync(`public${photo}`), photo);
  }
});

test('unknown names and sizes have no photo', () => {
  assert.equal(cakePhoto({ type: 'filling', name: 'Lotus' }), '');
  assert.equal(cakePhoto({ type: 'size', name: 'Chocolate' }), '');
});
