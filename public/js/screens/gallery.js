// Gallery: the kitchen photos from the admin's Gallery tab, with a lightbox to see each one bigger.
import { api, esc, mediaSrc, reveal, isAr } from '/js/common.js';

const grid = document.getElementById('gallery');
const box = document.getElementById('lightbox');

let photos = [];
try {
  photos = await api('/api/gallery');
} catch {
  photos = [];
}

if (photos.length) {
  grid.innerHTML = photos.map((p, i) => `
    <figure tabindex="0" data-index="${i}" data-reveal style="--delay: ${(i % 3) * 0.08}s">
      <img src="${esc(mediaSrc(p.image))}" alt="${esc(p.caption || 'Cake from our kitchen')}" loading="lazy" decoding="async">
      ${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}
    </figure>`).join('');
  reveal(grid);
} else {
  grid.hidden = true;
}

let index = 0;

function showLightbox(i) {
  if (!photos.length) return;
  index = (i + photos.length) % photos.length;
  const p = photos[index];
  const img = document.getElementById('lb-img');
  img.src = mediaSrc(p.image);
  img.alt = p.caption || '';
  document.getElementById('lb-caption').textContent = p.caption || '';
  const actions = document.getElementById('lb-actions');
  if (actions) {
    actions.innerHTML = `<a class="btn btn-gold btn-sm" href="/cakes">${isAr() ? 'اطلب قالب كيك ←' : 'Order a cake →'}</a>`;
  }
  box.querySelectorAll('.nav').forEach((b) => { b.hidden = photos.length < 2; });
}

function openFrom(fig) {
  showLightbox(Number(fig.dataset.index));
  box.showModal();
}

grid.addEventListener('click', (e) => {
  const fig = e.target.closest('figure');
  if (fig) openFrom(fig);
});
grid.addEventListener('keydown', (e) => {
  const fig = e.target.closest('figure');
  if (fig && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openFrom(fig);
  }
});

box.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]') || e.target === box) box.close();
  const step = e.target.closest('[data-step]');
  if (step) showLightbox(index + Number(step.dataset.step));
});

box.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') showLightbox(index + 1);
  if (e.key === 'ArrowLeft') showLightbox(index - 1);
});
