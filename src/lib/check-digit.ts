// Check digits for the retail (GTIN) symbologies, for codes typed in by hand.
// Pure and dependency-free; see check-digit.test.ts.
//
// A scanned EAN/UPC always includes its check digit, and that is what history
// stores. People typing a code often have only the digits before it (or don't
// know which digit is the check), so the New code screen accepts both forms:
// one digit short → the check digit is worked out and appended; full length →
// the check digit is verified, and the right one is named if it is wrong.

/** How many digits each format has, check digit included. */
const LENGTHS: Record<string, number> = { ean_13: 13, ean_8: 8, upc_a: 12, upc_e: 8 };

/** GS1 mod-10 check digit: weights 3,1,3,… from the rightmost data digit. */
export function gtinCheckDigit(data: string): string {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const digit = data.charCodeAt(data.length - 1 - i) - 48;
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Expand the 7 data digits of a UPC-E (number system + 6) to the 11 data digits
 * of the UPC-A it stands for. The check digit of a UPC-E is the UPC-A's.
 */
export function upceToUpcaData(d: string): string {
  const [ns, a, b, c, e, f, last] = d;
  switch (last) {
    case '0':
    case '1':
    case '2':
      return `${ns}${a}${b}${last}0000${c}${e}${f}`;
    case '3':
      return `${ns}${a}${b}${c}00000${e}${f}`;
    case '4':
      return `${ns}${a}${b}${c}${e}00000${f}`;
    default:
      return `${ns}${a}${b}${c}${e}${f}0000${last}`;
  }
}

export type CheckDigitResult =
  /** `code` is the full code to store; `added` is set when we appended the check digit. */
  | { ok: true; code: string; added?: string }
  | { ok: false; reason: string };

/** True for the formats `withCheckDigit` handles. */
export function hasCheckDigit(format: string): boolean {
  return format in LENGTHS;
}

/**
 * Complete or verify the check digit of a typed EAN-13 / EAN-8 / UPC-A / UPC-E.
 * Other formats, and input that isn't the right number of digits, pass through
 * unchanged: barcodeSpec explains what is wrong with those.
 */
export function withCheckDigit(format: string, digits: string): CheckDigitResult {
  const full = LENGTHS[format];
  if (!full || !/^\d+$/.test(digits)) return { ok: true, code: digits };
  if (format === 'upc_e' && !/^[01]/.test(digits)) return { ok: true, code: digits };

  const check = (data: string) => gtinCheckDigit(format === 'upc_e' ? upceToUpcaData(data) : data);

  if (digits.length === full - 1) {
    const added = check(digits);
    return { ok: true, code: digits + added, added };
  }
  if (digits.length === full) {
    const expected = check(digits.slice(0, -1));
    return digits.endsWith(expected)
      ? { ok: true, code: digits }
      : { ok: false, reason: `Wrong check digit: the last digit should be ${expected}` };
  }
  return { ok: true, code: digits };
}
