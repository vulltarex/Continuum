import type { MoneyCents } from '@carbonclear/shared';

/**
 * Integer EUR-cent guards and formatting for the deterministic optimizer.
 * Every monetary value must stay a safe integer; floats are never accepted.
 */
export function assertSafeCents(value: number, label: string): MoneyCents {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`NON_INTEGER_CENTS: ${label}=${String(value)} is not a safe integer EUR-cent amount`);
  }
  return value;
}

/** Multiplies a tonnage by a per-tonne cent rate, asserting the product stays a safe integer. */
export function multiplyCents(qtyT: number, centsPerT: MoneyCents, label: string): MoneyCents {
  if (!Number.isSafeInteger(qtyT) || qtyT < 0) {
    throw new Error(`INVALID_QUANTITY: ${label} qtyT=${String(qtyT)} must be a non-negative integer`);
  }
  assertSafeCents(centsPerT, `${label}.centsPerT`);
  return assertSafeCents(qtyT * centsPerT, label);
}

/** Formats integer cents as English-locale euros, e.g. 37700000 -> "€377,000", 1050 -> "€10.50". */
export function formatEur(cents: MoneyCents): string {
  assertSafeCents(cents, 'formatEur');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = abs % 100;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === 0
    ? `${sign}€${wholeText}`
    : `${sign}€${wholeText}.${fraction.toString().padStart(2, '0')}`;
}
