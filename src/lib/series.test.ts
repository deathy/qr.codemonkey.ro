import { describe, it, expect } from 'vitest';
import {
  generateSeries,
  labelPosition,
  labelsPerPage,
  moduleSizeMm,
  sheetById,
  DEFAULT_SERIES,
  MAX_LABELS,
  SHEETS,
  type SeriesFields
} from './series';
import { barcodeSpec } from './barcode-spec';

function codes(format: string, f: Partial<SeriesFields>): string[] {
  const r = generateSeries(format, { ...DEFAULT_SERIES, ...f });
  if (!r.ok) throw new Error(r.reason);
  return r.items.map((i) => i.code);
}
function reason(format: string, f: Partial<SeriesFields>): string {
  const r = generateSeries(format, { ...DEFAULT_SERIES, ...f });
  return r.ok ? '(ok)' : r.reason;
}

describe('generateSeries', () => {
  it('numbers with prefix, zero padding and suffix', () => {
    expect(codes('qr_code', { prefix: 'ASSET-', start: '1', count: '3', digits: '4', suffix: '/B' })).toEqual([
      'ASSET-0001/B',
      'ASSET-0002/B',
      'ASSET-0003/B'
    ]);
  });

  it('step, no padding, and numbers that outgrow the padding', () => {
    expect(codes('code_128', { prefix: 'R', start: '95', step: '5', digits: '2', count: '3' })).toEqual([
      'R95',
      'R100',
      'R105'
    ]);
  });

  it('copies of one code', () => {
    const r = generateSeries('qr_code', { ...DEFAULT_SERIES, counter: false, prefix: 'WIFI:T:WPA;S:Home;P:x;;', count: '5' });
    expect(r.ok && r.items.map((i) => i.code)).toEqual(Array(5).fill('WIFI:T:WPA;S:Home;P:x;;'));
    expect(reason('qr_code', { counter: false, prefix: '', suffix: '' })).toMatch(/Enter the text/);
  });

  it('EAN-13 runs get their check digits', () => {
    const r = generateSeries('ean_13', { ...DEFAULT_SERIES, prefix: '200000', start: '1', digits: '6', count: '2' });
    expect(r).toMatchObject({ ok: true, note: 'Check digits are added to each code' });
    expect(r.ok && r.items.map((i) => i.code)).toEqual(['2000000000015', '2000000000022']);
  });

  it('reports the first code its format rejects', () => {
    expect(reason('ean_13', { prefix: '20000', digits: '6', count: '2' })).toMatch(/^20000000001: EAN-13 needs 13 digits/);
    expect(reason('code_39', { prefix: 'a\u00e9-', count: '1' })).toMatch(/Code 39 cannot hold/);
  });

  it('validates the numbers', () => {
    expect(reason('qr_code', { count: '0' })).toMatch(/between 1 and/);
    expect(reason('qr_code', { count: String(MAX_LABELS + 1) })).toMatch(/between 1 and/);
    expect(reason('qr_code', { start: '-1' })).toMatch(/whole number/);
    expect(reason('qr_code', { step: '0' })).toMatch(/Step/);
    expect(reason('qr_code', { digits: 'x' })).toMatch(/Digits/);
  });
});

describe('label sheets', () => {
  it.each(SHEETS.map((s) => [s.id, s] as const))('%s: every label lies within the page', (_id, s) => {
    const per = labelsPerPage(s);
    for (let i = 0; i < per; i++) {
      const { page, x, y } = labelPosition(s, i);
      expect(page).toBe(0);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + s.labelW).toBeLessThanOrEqual(s.pageW + 0.01);
      expect(y + s.labelH).toBeLessThanOrEqual(s.pageH + 0.01);
    }
  });

  it('fills pages row by row and moves on to the next page', () => {
    const s = sheetById('l7160'); // 3 × 7
    expect(labelPosition(s, 0)).toEqual({ page: 0, x: 7.21, y: 15.15 });
    expect(labelPosition(s, 4)).toEqual({ page: 0, x: 7.21 + 66.04, y: 15.15 + 38.1 });
    expect(labelPosition(s, 21)).toEqual({ page: 1, x: 7.21, y: 15.15 });
  });

  it('module size: a short QR fits comfortably, a long one on tiny labels does not', () => {
    const qr = (text: string) => {
      const r = barcodeSpec('qr_code', text);
      if (!r.ok) throw new Error(r.reason);
      return r.spec;
    };
    // A version-1 QR (21 modules) + 4-module quiet zones = 29 modules = 58 units at scale 1.
    const small = moduleSizeMm(sheetById('l7160'), qr('ASSET-0001'), 58, 58, true);
    expect(small).toBeCloseTo(((38.1 - 4 - 3.5) / 58) * 2, 5);
    expect(small).toBeGreaterThan(0.25);
    // A version-10 QR (57 modules + 8) on 38.1 × 21.2 mm labels.
    expect(moduleSizeMm(sheetById('l7651'), qr('x'.repeat(200)), 130, 130, true)).toBeLessThan(0.25);
  });
});
