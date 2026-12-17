import { describe, it, expect } from 'vitest';
import bwipjs from 'bwip-js/generic';
import { gtinCheckDigit, upceToUpcaData, withCheckDigit } from './check-digit';
import { barcodeSpec } from './barcode-spec';

// Canonical public examples, plus a cross-check against bwip-js, which
// verifies EAN/UPC check digits itself and throws on a wrong one.

const BCID: Record<string, string> = { ean_13: 'ean13', ean_8: 'ean8', upc_a: 'upca', upc_e: 'upce' };

function bwipAccepts(format: string, code: string): boolean {
  try {
    bwipjs.raw(BCID[format], code, {});
    return true;
  } catch {
    return false;
  }
}

describe('gtinCheckDigit', () => {
  it.each([
    ['590123412345', '7'], // EAN-13 5901234123457
    ['400638133393', '1'], // EAN-13 4006381333931
    ['9638507', '4'], // EAN-8 96385074
    ['03600029145', '2'] // UPC-A 036000291452
  ])('%s → %s', (data, check) => {
    expect(gtinCheckDigit(data)).toBe(check);
  });
});

describe('upceToUpcaData', () => {
  it.each([
    ['0123450', '01200000345'], // last 0-2: mfr X1X2X6 00, item 00 X3X4X5
    ['0123452', '01220000345'],
    ['0123453', '01230000045'], // last 3
    ['0123454', '01234000005'], // last 4
    ['0123455', '01234500005'], // last 5-9
    ['1987659', '19876500009']
  ])('%s → %s', (upce, upca) => {
    expect(upceToUpcaData(upce)).toBe(upca);
  });
});

describe('withCheckDigit', () => {
  it('appends the check digit when one digit short', () => {
    expect(withCheckDigit('ean_13', '590123412345')).toEqual({ ok: true, code: '5901234123457', added: '7' });
    expect(withCheckDigit('ean_8', '9638507')).toEqual({ ok: true, code: '96385074', added: '4' });
    expect(withCheckDigit('upc_a', '03600029145')).toEqual({ ok: true, code: '036000291452', added: '2' });
    expect(withCheckDigit('upc_e', '0425261')).toEqual({ ok: true, code: '04252614', added: '4' });
  });

  it('accepts a full code with the right check digit', () => {
    expect(withCheckDigit('ean_13', '5901234123457')).toEqual({ ok: true, code: '5901234123457' });
  });

  it('names the right digit when the check digit is wrong', () => {
    expect(withCheckDigit('ean_13', '5901234123458')).toEqual({
      ok: false,
      reason: 'Wrong check digit: the last digit should be 7'
    });
    expect(withCheckDigit('upc_e', '04252615').ok).toBe(false);
  });

  it('passes other formats and other lengths through for barcodeSpec to judge', () => {
    expect(withCheckDigit('code_128', 'ABC')).toEqual({ ok: true, code: 'ABC' });
    expect(withCheckDigit('ean_13', '123')).toEqual({ ok: true, code: '123' });
    expect(withCheckDigit('upc_e', '2425261')).toEqual({ ok: true, code: '2425261' });
    expect(withCheckDigit('ean_13', '59012341234x')).toEqual({ ok: true, code: '59012341234x' });
  });

  it.each(['ean_13', 'ean_8', 'upc_a', 'upc_e'])('%s: agrees with bwip-js on every check digit', (format) => {
    const len = { ean_13: 12, ean_8: 7, upc_a: 11, upc_e: 7 }[format]!;
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 10;
    for (let n = 0; n < 40; n++) {
      let data = Array.from({ length: len }, rnd).join('');
      if (format === 'upc_e') data = String(n % 2) + data.slice(1);
      const r = withCheckDigit(format, data);
      if (!r.ok) throw new Error(r.reason);
      expect(bwipAccepts(format, r.code), r.code).toBe(true);
      expect(barcodeSpec(format, r.code).ok).toBe(true);
      // Every other last digit is rejected, by us and by bwip-js.
      const wrong = data + String((Number(r.added) + 1) % 10);
      expect(withCheckDigit(format, wrong).ok).toBe(false);
      expect(bwipAccepts(format, wrong), wrong).toBe(false);
    }
  });
});
