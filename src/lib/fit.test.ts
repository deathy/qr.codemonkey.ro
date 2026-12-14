import { describe, it, expect } from 'vitest';
import { fitCode, snap } from './fit';

// A phone in portrait: 384 x 780 CSS px usable, DPR 2.8125 (1080 device px wide).
const PHONE = { boxWidth: 384, boxHeight: 780, dpr: 2.8125 };

describe('fitCode', () => {
  it('rotates a wide boarding-pass PDF417 to run along the screen height', () => {
    // 137 x 33 modules + 2-module quiet zone, PDF417 draws 1 unit per module.
    const r = fitCode({ width: 141, height: 37, ...PHONE });
    expect(r.rotate).toBe(true);
    expect(r.boxedHeight).toBeGreaterThan(r.boxedWidth);
    expect(r.boxedHeight).toBeLessThanOrEqual(PHONE.boxHeight);
    expect(r.boxedWidth).toBeLessThanOrEqual(PHONE.boxWidth);
    // Much bigger than upright (1080 device px / 141 units = 7 px per unit).
    expect(r.unitPx).toBeGreaterThanOrEqual(14);
  });

  it('keeps square codes upright', () => {
    const r = fitCode({ width: 66, height: 66, ...PHONE }); // QR v2 + quiet zone
    expect(r.rotate).toBe(false);
    expect(r.cssWidth).toBe(r.cssHeight);
  });

  it('does not rotate for a marginal gain', () => {
    // Slightly wider than tall: turning would gain far less than 20%.
    const r = fitCode({ width: 120, height: 100, boxWidth: 400, boxHeight: 420, dpr: 1 });
    expect(r.rotate).toBe(false);
  });

  it('uses whole device pixels per unit', () => {
    const r = fitCode({ width: 113, height: 80, ...PHONE }); // EAN-13 with text
    expect(Number.isInteger(r.unitPx)).toBe(true);
    expect(r.cssWidth * PHONE.dpr).toBeCloseTo(113 * r.unitPx, 6);
  });

  it('keeps a landscape screen upright for a wide code', () => {
    const r = fitCode({ width: 141, height: 37, boxWidth: 780, boxHeight: 384, dpr: 2.8125 });
    expect(r.rotate).toBe(false);
  });

  it('falls back to a fractional scale when the box is smaller than the symbol', () => {
    const r = fitCode({ width: 400, height: 100, boxWidth: 100, boxHeight: 50, dpr: 1 });
    expect(r.unitPx).toBeLessThan(1);
    expect(r.boxedWidth).toBeLessThanOrEqual(100);
    expect(r.boxedHeight).toBeLessThanOrEqual(50);
  });
});

describe('snap', () => {
  it('rounds to the device-pixel grid', () => {
    expect(snap(10.1, 2)).toBe(10);
    expect(snap(10.3, 2)).toBe(10.5);
  });
});
