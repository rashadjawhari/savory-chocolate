import { api, esc, mediaSrc, money, reveal, loadSettings, tr } from '/js/common.js';
import { illustrationFor } from '/js/illustrations.js';
import { mountReelsStrip } from '/js/social-reels.js';

// The home page leads with photos. The first three gallery photos (in the admin's Gallery order)
// fill the hero and the two "ways to order" tiles. Until there are photos, the hero and the cakes
// tile show one of Savory's own cake photos and the chocolates tile shows an illustration.
const FALLBACK_CAKE_PHOTO = '/img/social/cake-heart-chocolate.webp';

const MENU_URL = document.querySelector('#ways a.at-tile:last-child')?.getAttribute('href') || '/menu';
const menuProductHref = (id) => `${MENU_URL.replace(/\/$/, '')}/#product/${id}`;
const photo = (g, { eager = false } = {}) => `<img src="${esc(mediaSrc(g.image))}" alt="${esc(g.caption || '')}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async">`;

// loadSettings also sets the shop's currency for money().
const [, gallery, menu, reviews] = await Promise.all([
  loadSettings().catch(() => ({})),
  api('/api/gallery').catch(() => []),
  api('/api/menu').catch(() => []),
  api('/api/reviews').catch(() => []),
]);

// ---------- Hero ----------

const heroMedia = document.getElementById('hero-media');
const heroCaption = document.getElementById('hero-caption');
if (gallery[0]) {
  heroMedia.innerHTML = photo(gallery[0], { eager: true });
  heroCaption.textContent = gallery[0].caption || '';
  heroCaption.hidden = !gallery[0].caption;
}

// ---------- Two ways to order ----------

const cakesTile = document.getElementById('tile-cakes-media');
const menuTile = document.getElementById('tile-menu-media');
cakesTile.innerHTML = gallery[1]
  ? photo(gallery[1])
  : `<img src="${FALLBACK_CAKE_PHOTO}" alt="A Savory cake" loading="lazy" decoding="async">`;

// ---------- Most loved: one standout per category, items with photos first ----------

const picks = [];
const seen = new Set();
const ranked = [...menu].sort((a, b) => (b.image ? 1 : 0) - (a.image ? 1 : 0) || b.price_cents - a.price_cents);
for (const item of ranked) {
  if (seen.has(item.category) || /drink/i.test(item.category)) continue;
  seen.add(item.category);
  picks.push(item);
  if (picks.length === 4) break;
}

function renderHomeCatalogBlocks() {
  if (picks.length) {
    document.getElementById('loved-grid').innerHTML = picks.map((item) => `
      <a class="at-product" href="${esc(menuProductHref(item.id))}" data-reveal>
        <div class="at-product-row">
          <h3 dir="auto">${esc(tr(item.name))}</h3>
          <span class="at-price" dir="ltr">${money(item.price_cents)}</span>
        </div>
        <div class="at-media at-media-dark at-product-media">${item.image
          ? `<img src="${esc(mediaSrc(item.image))}" alt="${esc(tr(item.name))}" decoding="async">`
          : `<div class="at-art">${illustrationFor(item)}</div>`}</div>
      </a>`).join('');
    document.getElementById('loved').hidden = false;
  }

  mountReelsStrip(document.getElementById('reels-grid'), {
    menuItems: menu,
    menuBaseUrl: MENU_URL,
  });
  reveal();
}

renderHomeCatalogBlocks();

// Without a photo, the chocolates tile shows an illustration the "Most loved" cards don't already use.
if (gallery[2]) menuTile.innerHTML = photo(gallery[2]);
else {
  const used = new Set(picks.filter((p) => !p.image).map((p) => illustrationFor(p)));
  const pick = menu.find((m) => !used.has(illustrationFor(m)) && /chocolate|bark|bar|kunafa|truffle/i.test(`${m.name} ${m.category}`))
    || menu.find((m) => !used.has(illustrationFor(m)));
  menuTile.innerHTML = `<div class="at-art">${illustrationFor(pick || { name: 'Chocolate' })}</div>`;
}

window.addEventListener('savory:langchange', renderHomeCatalogBlocks);

// ---------- One review at a time ----------

if (reviews.length) {
  let index = 0;
  const show = () => {
    const r = reviews[index];
    document.getElementById('review-text').textContent = `“${r.text}”`;
    document.getElementById('review-name').textContent = r.name;
    document.getElementById('review-count').textContent = `${index + 1} / ${reviews.length}`;
  };
  const step = (d) => { index = (index + d + reviews.length) % reviews.length; show(); };
  document.getElementById('review-prev').addEventListener('click', () => step(-1));
  document.getElementById('review-next').addEventListener('click', () => step(1));
  document.getElementById('review-nav').hidden = reviews.length < 2;
  show();
  document.getElementById('review-section').hidden = false;
}

// ---------- Recent creations (photos after the three used above) ----------

const recent = gallery.length > 3 ? gallery.slice(3, 9) : [];
if (recent.length) {
  document.getElementById('gallery-strip').innerHTML = recent.map((g) => `
    <a href="/gallery" data-reveal>${photo(g)}</a>`).join('');
  document.getElementById('gallery-section').hidden = false;
}

reveal();
