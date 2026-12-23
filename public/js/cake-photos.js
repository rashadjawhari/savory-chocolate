// Savory's own photos behind the filling and covering choices, matched by the choice's name.
// Only salted-caramel isn't Savory's: it's a free stock photo (Unsplash License) until they have their own:
// https://unsplash.com/photos/a-bowl-of-peanut-butter-next-to-a-spoon-E1YYGuZBRkM
// The first match wins, so the specific names come before the general ones. A choice that matches
// nothing is shown without a photo.
const PHOTOS = [
  [/no filling|without filling|بدون/i, 'no-filling'],
  [/ganache|غاناش/i, 'chocolate-ganache'],
  [/caramel|كراميل/i, 'salted-caramel'],
  [/strawberr|فراولة/i, 'strawberry'],
  [/cream cheese|كريمة الجبن/i, 'cream-cheese'],
  [/fondant|sugar paste|عجينة/i, 'fondant'],
  [/chocolate|شوكول/i, 'chocolate-cream'],
  [/vanilla|فانيل/i, 'vanilla-cream'],
  [/cream|كريم/i, 'cream'],
];

export function cakePhoto(option) {
  if (option?.type !== 'filling' && option?.type !== 'frosting') return '';
  const match = PHOTOS.find(([name]) => name.test(option.name));
  return match ? `/img/cake-options/${match[1]}.webp` : '';
}
