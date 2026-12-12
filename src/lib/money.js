/**
 * Financial + quantity helpers.
 *
 * MONEY: All monetary values are stored as integers in paise (1 INR = 100
 * paise) in a field named `<name>Paise`. Nothing is ever stored as a float.
 * Formatting to rupees happens at the edge (API responses add `*Formatted`).
 *
 * QUANTITIES: Material quantities are unit-based decimals (e.g. 12.5 bags).
 * We round to 3 decimal places and compare using a tolerance to avoid binary
 * floating-point artifacts ("returns exceed deliveries" false positives).
 */
import { z } from 'zod';

export const MONEY_MAX_PAISE = 9_000_000_000_000; // ₹90 billion — far beyond any single record

/** Parses a non-negative money amount given in rupees (string or number). */
export const rupeesInput = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '') {
    ctx.addIssue({ code: 'custom', message: 'Amount is required' });
    return z.NEVER;
  }
  const number = Number(raw);
  if (!Number.isFinite(number)) {
    ctx.addIssue({ code: 'custom', message: 'Amount must be a number of rupees' });
    return z.NEVER;
  }
  if (number < 0) {
    ctx.addIssue({ code: 'custom', message: 'Amount cannot be negative' });
    return z.NEVER;
  }
  const paise = Math.round(number * 100);
  if (!Number.isSafeInteger(paise) || paise > MONEY_MAX_PAISE) {
    ctx.addIssue({ code: 'custom', message: 'Amount is out of the supported range' });
    return z.NEVER;
  }
  return paise;
});

export const optionalRupeesInput = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || value === null || value === '') return null;
    return rupeesInput.parse(value);
  });

/** Paise -> display string, e.g. 385750 -> "3,857.50". */
export function formatMoney(paise) {
  if (paise == null) return null;
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${sign}${rupees.toLocaleString('en-IN')}.${fraction}`;
}

export const QUANTITY_DECIMALS = 3;
export const QUANTITY_TOLERANCE = 1e-6;

export const quantityInput = z
  .union([z.number(), z.string()])
  .transform((value, ctx) => {
    const raw = typeof value === 'string' ? value.trim() : value;
    if (raw === '') {
      ctx.addIssue({ code: 'custom', message: 'Quantity is required' });
      return z.NEVER;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      ctx.addIssue({ code: 'custom', message: 'Quantity must be a number' });
      return z.NEVER;
    }
    if (number <= 0) {
      ctx.addIssue({ code: 'custom', message: 'Quantity must be greater than zero' });
      return z.NEVER;
    }
    if (number > 1e12) {
      ctx.addIssue({ code: 'custom', message: 'Quantity is out of the supported range' });
      return z.NEVER;
    }
    return roundQuantity(number);
  });

export function roundQuantity(value) {
  const factor = 10 ** QUANTITY_DECIMALS;
  return Math.round(Number(value) * factor) / factor;
}

/** Net supplied = deliveries - returns. Tolerant comparison helpers below. */
export function netOf(delivered, returned) {
  return roundQuantity(roundQuantity(delivered) - roundQuantity(returned));
}

export const quantityGreaterThan = (a, b) => roundQuantity(a) - roundQuantity(b) > QUANTITY_TOLERANCE;
export const quantityLessThan = (a, b) => roundQuantity(b) - roundQuantity(a) > QUANTITY_TOLERANCE;
export const quantityEquals = (a, b) => Math.abs(roundQuantity(a) - roundQuantity(b)) <= QUANTITY_TOLERANCE;
