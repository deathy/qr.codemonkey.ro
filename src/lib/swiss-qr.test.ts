import { describe, it, expect } from 'vitest';
import { BarcodeFormat, DecodeHintType, MultiFormatReader } from '@zxing/library';
import {
  buildSwissQr,
  swissQrFieldsFrom,
  isSwissIban,
  isQrIban,
  qrReferenceCheckDigit,
  isCreditorReference,
  EMPTY_SWISS_QR,
  type SwissQrFields
} from './swiss-qr';
import { prefillFor } from './compose';
import { parsePayload } from './parse';
import { barcodeSpec } from './barcode-spec';
import { rasterize, toBitmap } from './test-support/raster';

// Test data: the SIX specimen accounts and references (fictional), see D15.

const QR_IBAN = 'CH4431999123000889012';
const IBAN = 'CH5800791123000889012';

const PAYEE: Partial<SwissQrFields> = {
  name: 'Max Muster & Söhne',
  street: 'Musterstrasse',
  building: '123',
  postcode: '8000',
  town: 'Seldwyla',
  country: 'CH'
};

/** The SIX specimen bill, without its bill information line. */
const SPECIMEN = [
  'SPC', '0200', '1', QR_IBAN,
  'S', 'Max Muster & Söhne', 'Musterstrasse', '123', '8000', 'Seldwyla', 'CH',
  '', '', '', '', '', '', '',
  '1949.75', 'CHF',
  'S', 'Simon Muster', 'Musterstrasse', '1', '8000', 'Seldwyla', 'CH',
  'QRR', '210000000003139471430009017', 'Order from 15.10.2020', 'EPD'
];

function bill(fields: Partial<SwissQrFields>) {
  return buildSwissQr({ ...EMPTY_SWISS_QR, ...fields });
}

function text(fields: Partial<SwissQrFields>): string {
  const r = bill(fields);
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}

function reason(fields: Partial<SwissQrFields>): string {
  const r = bill(fields);
  return r.ok ? '(ok)' : r.reason;
}

describe('validators', () => {
  it('IBANs', () => {
    expect(isSwissIban(QR_IBAN)).toBe(true);
    expect(isSwissIban(IBAN)).toBe(true);
    expect(isSwissIban('LI21088100002324013AA')).toBe(true);
    expect(isSwissIban('CH4431999123000889013')).toBe(false); // bad checksum
    expect(isSwissIban('DE89370400440532013000')).toBe(false); // not CH/LI
    expect(isQrIban(QR_IBAN)).toBe(true);
    expect(isQrIban(IBAN)).toBe(false);
  });
  it('references', () => {
    expect(qrReferenceCheckDigit('21000000000313947143000901')).toBe('7');
    expect(isCreditorReference('RF18539007547034')).toBe(true);
    expect(isCreditorReference('RF18539007547035')).toBe(false);
  });
});

describe('buildSwissQr', () => {
  it('reproduces the specimen bill exactly', () => {
    const out = text({
      ...PAYEE,
      iban: 'CH44 3199 9123 0008 8901 2',
      amount: "1'949.75",
      reference: '21 00000 00003 13947 14300 09017',
      message: 'Order from 15.10.2020',
      debtorName: 'Simon Muster',
      debtorStreet: 'Musterstrasse',
      debtorBuilding: '1',
      debtorPostcode: '8000',
      debtorTown: 'Seldwyla'
    });
    expect(out.split('\r\n')).toEqual(SPECIMEN);
  });

  it('parses back as a QR-bill with the same fields', () => {
    const out = text({ ...PAYEE, iban: QR_IBAN, amount: '50', reference: '210000000003139471430009017' });
    expect(parsePayload(out)).toMatchObject({
      kind: 'swissqr',
      iban: QR_IBAN,
      creditorName: 'Max Muster & Söhne',
      creditorAddress: 'Musterstrasse 123',
      creditorPostalCode: '8000',
      creditorCity: 'Seldwyla',
      amount: '50.00',
      currency: 'CHF',
      referenceType: 'QRR',
      reference: '210000000003139471430009017'
    });
  });

  it('is drawn as a QR code with the Swiss cross, and decodes to the same text', () => {
    const out = text({ ...PAYEE, iban: IBAN, currency: 'EUR' });
    const spec = barcodeSpec('qr_code', out);
    expect(spec.ok && spec.spec.overlay).toBe('swiss-cross');
    if (!spec.ok) return;
    const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]]]);
    const raster = rasterize(spec.spec.bcid, spec.spec.text, spec.spec.opts);
    expect(new MultiFormatReader().decode(toBitmap(raster), hints).getText()).toBe(out);
  });

  it('no amount, no payer, no reference: empty lines and NON', () => {
    const lines = text({ ...PAYEE, iban: IBAN }).split('\r\n');
    expect(lines).toHaveLength(31);
    expect(lines[18]).toBe('');
    expect(lines.slice(20, 27)).toEqual(['', '', '', '', '', '', '']);
    expect(lines.slice(27)).toEqual(['NON', '', '', 'EPD']);
  });

  it('creditor reference for an ordinary IBAN', () => {
    const lines = text({ ...PAYEE, iban: IBAN, reference: 'rf18 5390 0754 7034' }).split('\r\n');
    expect(lines.slice(27, 29)).toEqual(['SCOR', 'RF18539007547034']);
  });

  it('adds the QR reference check digit when given 26 digits', () => {
    const r = bill({ ...PAYEE, iban: QR_IBAN, reference: '21000000000313947143000901' });
    expect(r).toMatchObject({ ok: true, note: 'Reference check digit 7 added: 210000000003139471430009017' });
  });

  it('matches the reference to the account type', () => {
    expect(reason({ ...PAYEE, iban: QR_IBAN })).toMatch(/QR-IBAN needs a QR reference/);
    expect(reason({ ...PAYEE, iban: QR_IBAN, reference: '210000000003139471430009018' })).toMatch(/should be 7/);
    expect(reason({ ...PAYEE, iban: IBAN, reference: '210000000003139471430009017' })).toMatch(/need a QR-IBAN/);
    expect(reason({ ...PAYEE, iban: IBAN, reference: 'RF18539007547035' })).toMatch(/creditor reference/);
  });

  it('validates account, addresses, amount and message', () => {
    expect(reason({ ...PAYEE })).toBe('Enter the IBAN to be paid');
    expect(reason({ ...PAYEE, iban: 'DE89370400440532013000' })).toMatch(/Swiss or Liechtenstein/);
    expect(reason({ ...PAYEE, iban: IBAN, name: '' })).toBe('Enter the payee name');
    expect(reason({ ...PAYEE, iban: IBAN, town: '' })).toMatch(/postcode and town/);
    expect(reason({ ...PAYEE, iban: IBAN, country: 'Swiss' })).toMatch(/2-letter/);
    expect(reason({ ...PAYEE, iban: IBAN, amount: '0' })).toMatch(/Amount/);
    expect(reason({ ...PAYEE, iban: IBAN, amount: '12.345' })).toMatch(/Amount/);
    expect(reason({ ...PAYEE, iban: IBAN, amount: '1000000000' })).toMatch(/Amount/);
    expect(reason({ ...PAYEE, iban: IBAN, message: 'x'.repeat(141) })).toMatch(/max 140/);
    expect(reason({ ...PAYEE, iban: IBAN, message: 'Ünïcödé 😀' })).toMatch(/character/);
    expect(reason({ ...PAYEE, iban: IBAN, debtorName: 'Simon' })).toMatch(/payer postcode/);
    // Romanian ș ț are in the permitted set.
    expect(reason({ ...PAYEE, iban: IBAN, name: 'Ștefan Țepeș' })).toBe('(ok)');
  });
});

describe('Edit copy of a QR-bill', () => {
  it('opens the form when it rebuilds the bill line for line', () => {
    const p = prefillFor(SPECIMEN.join('\n'));
    expect(p.kind).toBe('swissqr');
    expect(p.fields).toMatchObject({ iban: QR_IBAN, amount: '1949.75', debtorName: 'Simon Muster' });
  });

  it('keeps anything the form cannot hold as text', () => {
    const asText = (code: string) => expect(prefillFor(code)).toEqual({ kind: 'text', fields: { text: code } });
    asText([...SPECIMEN, '//S1/10/1234'].join('\n')); // bill information
    const combined = [...SPECIMEN];
    combined[4] = 'K';
    asText(combined.join('\n')); // combined address
    const odd = [...SPECIMEN];
    odd[18] = '1949.7'; // the form would rewrite it as 1949.70
    asText(odd.join('\n'));
    expect(swissQrFieldsFrom('SPC\n0200\n1\n' + QR_IBAN)).toBeNull();
  });
});
