import { describe, it, expect } from 'vitest';
import { BarcodeFormat, DecodeHintType, MultiFormatReader } from '@zxing/library';
import {
  readGs1,
  toAiSyntax,
  toElementString,
  buildGs1,
  gs1Display,
  gs1FieldsFrom,
  gs1Prefix,
  EMPTY_GS1,
  type Gs1Fields
} from './gs1';
import { parsePayload } from './parse';
import { barcodeSpec } from './barcode-spec';
import { prefillFor } from './compose';
import { rasterize, toBitmap } from './test-support/raster';

// GS1's own example GTIN 09501101530003 (fictional product), see D15.

const GS = '\x1d';
const ELEMENTS = [
  { ai: '01', value: '09501101530003' },
  { ai: '17', value: '270331' },
  { ai: '10', value: 'AB-123' },
  { ai: '21', value: 'XYZ' }
];
const AI = '(01)09501101530003(17)270331(10)AB-123(21)XYZ';

describe('readGs1: what scanners return', () => {
  it.each([
    ['ZXing GS1 DataMatrix (leading GS)', `${GS}01095011015300031727033110AB-123${GS}21XYZ`],
    ['ZXing GS1-128 with ASSUME_GS1', `]C101095011015300031727033110AB-123${GS}21XYZ`],
    ['GS1 QR (no marker, separator present)', `01095011015300031727033110AB-123${GS}21XYZ`],
    ['manual Data Matrix entry', `]d201095011015300031727033110AB-123${GS}21XYZ`]
  ])('%s', (_name, text) => {
    expect(readGs1(text)).toEqual({ elements: ELEMENTS, marked: true });
  });

  it('accepts unmarked text only when it starts with a valid GTIN/SSCC', () => {
    expect(readGs1('010950110153000317270331')).toEqual({
      elements: [ELEMENTS[0], ELEMENTS[1]],
      marked: false
    });
    expect(readGs1('010950110153000417270331')).toBeNull(); // wrong check digit
    expect(readGs1('1727033110ABC')).toBeNull(); // no GTIN first
  });

  it('leaves ordinary codes alone', () => {
    for (const code of ['5901234123457', '00012345678905', '01234567890128', '0123', 'hello', ']C1hello']) {
      expect(readGs1(code), code).toBeNull();
    }
    expect(parsePayload('5901234123457').kind).toBe('text');
    expect(parsePayload('00012345678905').kind).toBe('text');
  });

  it('measures and dates read naturally', () => {
    const g = readGs1(']d201095011015300033103001250' + '15270300')!;
    expect(g.elements).toEqual([
      { ai: '01', value: '09501101530003' },
      { ai: '3103', value: '001250' },
      { ai: '15', value: '270300' }
    ]);
    expect(gs1Display(g.elements[1])).toBe('1.250'); // kg, 3 decimals
    expect(gs1Display(g.elements[2])).toBe('2027-03 (end of month)');
    expect(gs1Display({ ai: '17', value: '270331' })).toBe('2027-03-31');
  });
});

describe('element strings', () => {
  it('separators only after variable-length values that are not last', () => {
    expect(toElementString(ELEMENTS)).toBe(`01095011015300031727033110AB-123${GS}21XYZ`);
    expect(toAiSyntax(ELEMENTS)).toBe(AI);
  });
});

describe('parsePayload', () => {
  it('shows GS1 data as a GS1 product', () => {
    expect(parsePayload(`]C101095011015300031727033110AB-123${GS}21XYZ`)).toMatchObject({
      kind: 'gs1',
      elements: ELEMENTS,
      marked: true
    });
  });
});

function decode(format: string, code: string, zxingFormat: BarcodeFormat): string {
  const spec = barcodeSpec(format, code);
  if (!spec.ok) throw new Error(spec.reason);
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [zxingFormat]],
    [DecodeHintType.TRY_HARDER, true],
    [DecodeHintType.ASSUME_GS1, true]
  ]);
  const raster = rasterize(spec.spec.bcid, spec.spec.text, spec.spec.opts);
  return new MultiFormatReader().decode(toBitmap(raster), hints).getText();
}

describe('drawing GS1 codes (bwip-js) and reading them back (ZXing)', () => {
  const code = `]d201095011015300031727033110AB-123${GS}21XYZ`;

  it('Data Matrix: drawn with the GS1 encoder, decodes to the same fields', () => {
    const spec = barcodeSpec('data_matrix', code);
    expect(spec.ok && spec.spec.bcid).toBe('gs1datamatrix');
    expect(readGs1(decode('data_matrix', code, BarcodeFormat.DATA_MATRIX))?.elements).toEqual(ELEMENTS);
  });

  it('Code 128: drawn as GS1-128, decodes to the same fields', () => {
    const c = `]C1${code.slice(3)}`;
    const spec = barcodeSpec('code_128', c);
    expect(spec.ok && spec.spec.bcid).toBe('gs1_128');
    const text = decode('code_128', c, BarcodeFormat.CODE_128);
    expect(text.startsWith(']C1')).toBe(true);
    expect(readGs1(text)?.elements).toEqual(ELEMENTS);
  });

  it('scanned GS1 entries are redrawn as GS1 too', () => {
    const scanned = `${GS}01095011015300031727033110AB-123${GS}21XYZ`; // ZXing Data Matrix
    expect(barcodeSpec('data_matrix', scanned)).toMatchObject({ ok: true, spec: { bcid: 'gs1datamatrix', text: AI } });
  });

  it('unmarked QR text that looks like GS1 stays a plain QR code', () => {
    expect(barcodeSpec('qr_code', '010950110153000317270331')).toMatchObject({ ok: true, spec: { bcid: 'qrcode' } });
  });

  it('bwip-js rejects data that breaks GS1 rules (e.g. an impossible date)', () => {
    expect(() => decode('data_matrix', ']d2010950110153000317271331', BarcodeFormat.DATA_MATRIX)).toThrow();
  });
});

describe('buildGs1 (form)', () => {
  function build(f: Partial<Gs1Fields>) {
    return buildGs1({ ...EMPTY_GS1, ...f });
  }
  it('fixed-length fields first, GTIN padded to 14 digits', () => {
    const r = build({ gtin: '9501101530003', batch: 'AB-123', expiry: '2027-03-31', serial: 'XYZ' });
    expect(r).toEqual({ ok: true, text: toElementString(ELEMENTS) });
  });
  it('validates', () => {
    const reason = (f: Partial<Gs1Fields>) => {
      const r = build(f);
      return r.ok ? '(ok)' : r.reason;
    };
    expect(reason({ batch: 'A' })).toMatch(/GTIN/);
    expect(reason({ gtin: '9501101530004' })).toMatch(/check digit/);
    expect(reason({ gtin: '12345' })).toMatch(/8, 12, 13 or 14/);
    expect(reason({ gtin: '9501101530003', batch: 'has space' })).toMatch(/no spaces/);
    expect(reason({ gtin: '9501101530003', batch: 'x'.repeat(21) })).toMatch(/max 20/);
    expect(reason({ gtin: '9501101530003', sscc: '123' })).toMatch(/18 digits/);
    expect(reason({ gtin: '9501101530003', quantity: '1.5' })).toMatch(/whole number/);
  });
  it('symbology identifier per format', () => {
    expect(gs1Prefix('data_matrix')).toBe(']d2');
    expect(gs1Prefix('code_128')).toBe(']C1');
  });
});

describe('Edit copy of GS1 data', () => {
  it('opens the form for Data Matrix / Code 128, whatever the field order', () => {
    const scanned = `${GS}10AB-123${GS}010950110153000317270331${'21'}XYZ`;
    const p = prefillFor(scanned, 'data_matrix');
    expect(p.kind).toBe('gs1');
    expect(p.fields).toMatchObject({ gtin: '09501101530003', batch: 'AB-123', expiry: '2027-03-31', serial: 'XYZ' });
  });
  it('keeps fields the form lacks, and other formats, as text', () => {
    const extra = `]d20109501101530003240ABC`;
    expect(prefillFor(extra, 'data_matrix')).toEqual({ kind: 'text', fields: { text: extra } });
    const code = `]d20109501101530003`;
    expect(prefillFor(code, 'qr_code')).toEqual({ kind: 'text', fields: { text: code } });
    expect(gs1FieldsFrom([{ ai: '17', value: '270300' }])).toBeNull(); // end-of-month date
  });
});
