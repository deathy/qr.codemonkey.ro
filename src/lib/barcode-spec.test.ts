import { describe, it, expect } from 'vitest';
import * as zxing from '@zxing/library';
import {
  BarcodeFormat,
  BitArray,
  Code39Reader,
  DecodeHintType,
  MultiFormatReader
} from '@zxing/library';
import { barcodeSpec, normalizeFormat, RENDERABLE_FORMATS, type BarcodeSpec } from './barcode-spec';
import { installUpcEFix } from './zxing-setup';
import { rasterize, toBitmap } from './test-support/raster';

// Round-trip: encode with bwip-js using the spec's encoder + options, raster the
// raw module matrix / bar widths into a bitmap, decode it with ZXing (our own
// scanner engine, including its UPC-E fix) and check we get back the same
// symbology and text.
// Test data is fictional / canonical public examples only (see D15).

installUpcEFix(zxing);

function decode(spec: BarcodeSpec, zxingFormat: BarcodeFormat): { text: string; format: string } {
  const raster = rasterize(spec.bcid, spec.text, spec.opts);
  const { w, h } = raster;
  const bitmap = toBitmap(raster);
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [zxingFormat]],
    [DecodeHintType.TRY_HARDER, true]
  ]);
  // ZXing's default Code 39 reader doesn't apply Full ASCII; use one that does.
  const result =
    spec.bcid === 'code39ext'
      ? new Code39Reader(false, true).decodeRow(h >> 1, bitmap.getBlackRow(h >> 1, new BitArray(w)), hints)
      : new MultiFormatReader().decode(bitmap, hints);
  return {
    text: result.getText(),
    format: normalizeFormat(BarcodeFormat[result.getBarcodeFormat()])
  };
}

function specOf(format: string, code: string): BarcodeSpec {
  const r = barcodeSpec(format, code);
  if (!r.ok) throw new Error(`expected a spec for ${format}: ${r.reason}`);
  return r.spec;
}

const ZX: Record<string, BarcodeFormat> = {
  qr_code: BarcodeFormat.QR_CODE,
  aztec: BarcodeFormat.AZTEC,
  data_matrix: BarcodeFormat.DATA_MATRIX,
  pdf417: BarcodeFormat.PDF_417,
  ean_13: BarcodeFormat.EAN_13,
  ean_8: BarcodeFormat.EAN_8,
  upc_a: BarcodeFormat.UPC_A,
  upc_e: BarcodeFormat.UPC_E,
  code_128: BarcodeFormat.CODE_128,
  code_39: BarcodeFormat.CODE_39,
  code_93: BarcodeFormat.CODE_93,
  codabar: BarcodeFormat.CODABAR,
  itf: BarcodeFormat.ITF
};

// [scanned format, scanned text]
const ROUND_TRIPS: [string, string][] = [
  ['qr_code', 'https://example.com/menu?table=12'],
  ['qr_code', 'Zürich ☕ 東京'],
  ['qr_code', 'WIFI:T:WPA;S:Example Net;P:correct horse;;'],
  ['aztec', 'Aztec test 123'],
  ['data_matrix', 'Data Matrix: part 42 / lot A'],
  ['pdf417', 'M1DOE/JANE            EABC123 OTPLHRRO 0391 123Y012A0001 100'],
  ['pdf_417', 'ZXing spells it pdf_417'],
  ['ean_13', '5901234123457'],
  ['ean_8', '96385074'],
  ['upc_a', '036000291452'],
  ['upc_e', '01234565'],
  ['upc_e', '12345670'],
  ['code_128', 'Code-128 test 42'],
  ['code_128', 'café'],
  ['code_39', 'CODE 39-TEST'],
  ['code_39', 'Hello world'],
  ['code_93', 'CODE93 TEST'],
  ['code_93', 'lower case 93'],
  // zxing-js returns Codabar with its start/stop characters
  ['codabar', 'A31117013206375B'],
  ['itf', '00012345678905']
];

describe('barcodeSpec round-trips through ZXing', () => {
  for (const [format, code] of ROUND_TRIPS) {
    it(`${format}: ${JSON.stringify(code)}`, () => {
      const spec = specOf(format, code);
      const decoded = decode(spec, ZX[normalizeFormat(format)]);
      expect(decoded.format).toBe(normalizeFormat(format));
      expect(decoded.text).toBe(code);
    });
  }

  it('covers every format the scanner reads', () => {
    const tested = new Set(ROUND_TRIPS.map(([f]) => normalizeFormat(f)));
    for (const f of RENDERABLE_FORMATS) expect(tested.has(f)).toBe(true);
  });
});

describe('barcodeSpec details', () => {
  it('adds Codabar start/stop characters when a reader stripped them', () => {
    const spec = specOf('codabar', '31117013206375');
    expect(spec.text).toBe('A31117013206375A');
    expect(decode(spec, BarcodeFormat.CODABAR).text).toBe('A31117013206375A');
  });

  it('keeps Codabar start/stop characters a reader returned', () => {
    expect(specOf('codabar', 'A40156B').text).toBe('A40156B');
    expect(specOf('codabar', 't40156n').text).toBe('A40156B'); // T/N/*/E aliases
    expect(specOf('codabar', '40156').text).toBe('A40156A');
  });

  it('uses the Full ASCII variants only when needed', () => {
    expect(specOf('code_39', 'ABC-123').bcid).toBe('code39');
    expect(specOf('code_39', 'abc').bcid).toBe('code39ext');
    expect(specOf('code_93', 'ABC').bcid).toBe('code93');
    expect(specOf('code_93', 'abc').bcid).toBe('code93ext');
  });

  it('adds a quiet zone sized per symbology', () => {
    expect(specOf('qr_code', 'x').padding).toBe(8); // 4 modules x 2 units
    expect(specOf('ean_13', '5901234123457').padding).toBe(10);
  });

  it('only prints a text line under 1D codes when it is plain ASCII', () => {
    expect(specOf('code_128', 'ABC').opts.includetext).toBe(true);
    expect(specOf('code_128', 'café').opts.includetext).toBeUndefined();
    expect(specOf('qr_code', 'ABC').opts.includetext).toBeUndefined();
  });

  it.each([
    ['ean_13', '590123412345', 'EAN-13'],
    ['ean_8', '1234', 'EAN-8'],
    ['upc_a', 'abc', 'UPC-A'],
    ['upc_e', '91234565', 'UPC-E'],
    ['itf', '12345', 'ITF'],
    ['code_128', '東京', 'Code 128'],
    ['code_39', 'café', 'Code 39'],
    ['code_93', 'café', 'Code 93'],
    ['codabar', 'hello', 'Codabar'],
    ['maxi_code', 'x', 'not supported'],
    ['qr_code', '', 'Empty']
  ])('refuses %s %j', (format, code, reason) => {
    const r = barcodeSpec(format, code);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(reason);
  });
});
