import { describe, it, expect } from 'vitest';
import { BarcodeFormat, DecodeHintType, MultiFormatReader, QRCodeReader } from '@zxing/library';
import { barcodeSpec, type BarcodeSpec } from './barcode-spec';
import { renderSvg, swissCross } from './barcode-render';
import { rasterize, toBitmap, type Raster } from './test-support/raster';

// Swiss QR-bill cross: drawn over the centre of the re-rendered QR code, and
// the code must still decode to the same payload with it in place.
// Test data is fictional (SIX specimen style), see D15.

const BILL = [
  'SPC', '0200', '1', 'CH4431999123000889012',
  'S', 'Max Muster & Söhne', 'Musterstrasse', '123', '8000', 'Seldwyla', 'CH',
  '', '', '', '', '', '', '',
  '1949.75', 'CHF',
  'S', 'Simon Muster', 'Musterstrasse', '1', '8000', 'Seldwyla', 'CH',
  'QRR', '210000000003139471430009017', 'Order from 15.10.2020', 'EPD',
  '//S1/10/1234/11/201021/30/102673386/32/7.7/40/0:30'
].join('\n');

// Shortest payload the parser accepts: a small QR version, where the cross
// covers the most modules relative to the symbol.
const SHORT_BILL = 'SPC\r\n0200\r\n1\r\nCH4431999123000889012';

function specOf(code: string): BarcodeSpec {
  const r = barcodeSpec('qr_code', code);
  if (!r.ok) throw new Error(r.reason);
  return r.spec;
}

const MODULE = 4; // must match test-support/raster.ts
const QUIET = 12;

/** Raster the symbol, then paint the cross over it exactly as the SVG does. */
function rasterWithCross(spec: BarcodeSpec): Raster {
  const raster = rasterize(spec.bcid, spec.text, spec.opts);
  const side = raster.w - 2 * QUIET * MODULE;
  for (const r of swissCross(QUIET * MODULE, QUIET * MODULE, side)) {
    const value = r.fill === '#FFFFFF' ? 255 : 0;
    for (let y = Math.round(r.y); y < Math.round(r.y + r.h); y++) {
      raster.lum.fill(value, y * raster.w + Math.round(r.x), y * raster.w + Math.round(r.x + r.w));
    }
  }
  return raster;
}

describe('Swiss QR-bill cross', () => {
  it('is used only for QR-bill payloads in QR codes, at error correction M', () => {
    expect(specOf(BILL).overlay).toBe('swiss-cross');
    expect(specOf(BILL).opts.eclevel).toBe('M');
    expect(specOf(SHORT_BILL).overlay).toBe('swiss-cross');
    expect(specOf('https://example.com/SPC').overlay).toBeUndefined();
    expect(specOf('SPC').overlay).toBeUndefined();
    const dm = barcodeSpec('data_matrix', BILL);
    expect(dm.ok && dm.spec.overlay).toBeFalsy();
  });

  it('has the standard proportions: 7 of 46 mm, black 6 mm, bars 7/6 x 35/9 mm', () => {
    const [white, black, h, v] = swissCross(0, 0, 46);
    expect(white).toEqual({ x: 19.5, y: 19.5, w: 7, h: 7, fill: '#FFFFFF' });
    expect(black).toEqual({ x: 20, y: 20, w: 6, h: 6, fill: '#000000' });
    expect(h.w).toBeCloseTo(35 / 9);
    expect(h.h).toBeCloseTo(7 / 6);
    expect(v.w).toBeCloseTo(7 / 6);
    expect(v.h).toBeCloseTo(35 / 9);
    expect(h.x + h.w / 2).toBeCloseTo(23);
    expect(v.y + v.h / 2).toBeCloseTo(23);
  });

  it('is drawn centred on the symbol in the SVG, at any scale and rotation', () => {
    for (const [scale, rotate] of [[1, 'N'], [3, 'N'], [2, 'R']] as const) {
      const { svg, width, height } = renderSvg(specOf(BILL), scale, rotate);
      const rects = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="(#[0-9A-F]+)"/g)];
      expect(rects).toHaveLength(4);
      const [, x, y, w, h, fill] = rects[0];
      expect(fill).toBe('#FFFFFF');
      expect(Number(w)).toBeCloseTo(Number(h));
      // Symbol side = image minus the 4-module quiet zone; cross = 7/46 of it.
      const side = width - 2 * specOf(BILL).padding * scale;
      expect(Number(w)).toBeCloseTo((side * 7) / 46);
      expect(Math.abs(Number(x) + Number(w) / 2 - width / 2)).toBeLessThanOrEqual(scale);
      expect(Math.abs(Number(y) + Number(h) / 2 - height / 2)).toBeLessThanOrEqual(scale);
    }
  });

  it('leaves other QR codes untouched', () => {
    expect(renderSvg(specOf('https://example.com'), 2).svg).not.toContain('<rect x=');
  });

  it.each([
    ['full bill', BILL],
    ['short bill (CR LF)', SHORT_BILL]
  ])('still decodes with the cross in place: %s', (_name, code) => {
    const bitmap = toBitmap(rasterWithCross(specOf(code)));
    // Plain QR reader, no TRY_HARDER: what a phone's quick pass would do.
    expect(new QRCodeReader().decode(bitmap).getText()).toBe(code);
    const hints = new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]]
    ]);
    expect(new MultiFormatReader().decode(bitmap, hints).getText()).toBe(code);
  });
});
