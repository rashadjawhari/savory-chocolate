// The steps of the custom cake order form. Shared by the server (src/cake-groups.js re-exports it),
// the Firebase version (serverless-api.js) and the admin, so all of them ask for the same things.
// The choices inside each step are managed in the admin's "Cake orders" tab.
//
// mode:    'single' = the customer picks one (required when the step has choices).
// color:   choices carry a color swatch.
// visuals: allowed values for a choice's `visual` field. For coverings, 'colors' means
//          "picking this covering asks for a color" (Cream does, Fondant doesn't).
export const CAKE_GROUPS = [
  {
    key: 'size', label: 'Size', mode: 'single',
    hint: 'Name each size by how many people it serves, e.g. "8–10 people". Its price is the starting price of the cake.',
  },
  { key: 'filling', label: 'Filling', mode: 'single' },
  {
    key: 'frosting', label: 'Covering', mode: 'single', visuals: ['', 'colors'],
    hint: 'For example Cream and Fondant. Set "Color choices" on a covering that comes in colors.',
  },
  {
    key: 'color', label: 'Cream color', mode: 'single', color: true,
    hint: 'Shown only after the customer picks a covering with color choices.',
  },
];

export const CAKE_GROUP_KEYS = CAKE_GROUPS.map((g) => g.key);

// An add-on's price for the chosen size: its base price times the size's multiplier, rounded to
// the nearest 0.50. The server, the Firebase version and the order form all use this, so they agree.
export function scaledPrice(cents, scale) {
  if (!cents || scale === 1) return cents;
  return Math.round((cents * scale) / 50) * 50;
}

// Whether picking this covering asks the customer for a color. Coverings are marked in the admin;
// for older data with no covering marked yet, a covering named "cream" counts.
export function coveringShowsColors(option, coverings = []) {
  if (!option) return false;
  if (coverings.some((o) => o.visual === 'colors')) return option.visual === 'colors';
  return /cream|كريم/i.test(String(option.name || ''));
}
