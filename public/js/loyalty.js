// Shared SAVORY Loyalty Card helpers (used by customer card, admin, and serverless API).

export const DEFAULT_LOYALTY_TARGET = 10;
export const DEFAULT_LOYALTY_REWARD = 'Free signature treat on your 10th visit';

/**
 * Normalizes a phone number into a canonical Firestore document key (digits only).
 * Lebanese 8-digit numbers or 0-prefixed local numbers normalize to 961...
 * Returns '' if fewer than 6 digits.
 */
export function normalizePhoneKey(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits || digits.length < 6) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('9610') && digits.length === 12) {
    digits = '961' + digits.slice(4);
  } else if (digits.startsWith('0') && digits.length === 8) {
    digits = '961' + digits.slice(1);
  } else if (digits.length === 8 && /^(3|7[01689]|81)/.test(digits)) {
    digits = '961' + digits;
  }
  return digits.slice(0, 15);
}

export function loyaltyProgress(stamps, target = DEFAULT_LOYALTY_TARGET) {
  const safeTarget = Math.max(2, Math.min(30, Math.round(Number(target) || DEFAULT_LOYALTY_TARGET)));
  const safeStamps = Math.max(0, Math.round(Number(stamps) || 0));
  const rewardReady = safeStamps >= safeTarget;
  const filledSlots = Math.min(safeTarget, safeStamps);
  const remaining = Math.max(0, safeTarget - safeStamps);
  const pct = Math.min(100, Math.round((safeStamps / safeTarget) * 100));
  return {
    stamps: safeStamps,
    target: safeTarget,
    filledSlots,
    remaining,
    rewardReady,
    pct,
  };
}

/**
 * Counts how many loyalty stamps a completed order earns (1 stamp per eligible menu item qty).
 * Custom cake orders and menu items not marked `loyalty_eligible` earn 0 stamps.
 */
export function countEligibleOrderStamps(order, menuItems = []) {
  if (!order || order.type === 'cake') return 0;
  const byId = new Map();
  const byName = new Map();
  for (const m of menuItems || []) {
    if (m.id != null) byId.set(Number(m.id), m);
    if (m.name) byName.set(String(m.name).trim().toLowerCase(), m);
  }
  let total = 0;
  for (const line of order.items || []) {
    const matched = (line.menu_item_id != null && byId.get(Number(line.menu_item_id)))
      || (line.id != null && byId.get(Number(line.id)))
      || byName.get(String(line.name || '').trim().toLowerCase());
    const eligible = line.loyalty_eligible ?? matched?.loyalty_eligible;
    if (eligible === true || Number(eligible) === 1) {
      total += Math.max(1, Math.round(Number(line.quantity) || 1));
    }
  }
  return total;
}
