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
