// Database upgrade 13 on a brand-new database (which starts with the old buttercream coverings
// and "6\" round / Serves 8–10" sizes): coverings become Cream (with colors) and Fondant,
// and sizes are named by how many people they serve.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savory-test-'));
process.env.DATA_DIR = dir;
const { db } = await import('../src/db.js');

after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('coverings become Cream (with colors) and Fondant, and the old ones are hidden', () => {
  const coverings = db.prepare("SELECT name, visual, available FROM cake_options WHERE type = 'frosting'").all();
  const shown = coverings.filter((o) => o.available).map((o) => `${o.name}:${o.visual}`);
  assert.deepEqual(shown, ['Cream:colors', 'Fondant:']);
  assert.ok(coverings.some((o) => !o.available), 'the old coverings stay in the table, hidden');
});

test('sizes are named by number of people, with the old name kept as the description', () => {
  const sizes = db.prepare("SELECT name, description FROM cake_options WHERE type = 'size' ORDER BY sort_order, id").all();
  assert.ok(sizes.length > 0);
  for (const s of sizes) assert.match(s.name, /people$/);
  assert.deepEqual({ ...sizes[0] }, { name: '8–10 people', description: '6" round' });
});
