import { describe, it, expect } from 'vitest';
import { buildSepa, sepaFieldsFrom, EMPTY_SEPA, type SepaFields } from './sepa';
import { prefillFor } from './compose';
import { parsePayload } from './parse';

// Test data: canonical public example IBAN / creditor reference (fictional), see D15.

const IBAN = 'DE89370400440532013000';

function build(f: Partial<SepaFields>) {
  return buildSepa({ ...EMPTY_SEPA, ...f });
}
function text(f: Partial<SepaFields>): string {
  const r = build(f);
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}
function reason(f: Partial<SepaFields>): string {
  const r = build(f);
  return r.ok ? '(ok)' : r.reason;
}

describe('buildSepa', () => {
  it('builds an EPC version 002 payload with a message', () => {
    const out = text({
      name: 'Example Charity',
      iban: 'DE89 3704 0044 0532 0130 00',
      amount: '12,5',
      reference: 'Donation 123'
    });
    expect(out.split('\n')).toEqual([
      'BCD', '002', '1', 'SCT', '', 'Example Charity', IBAN, 'EUR12.50', '', '', 'Donation 123'
    ]);
    expect(parsePayload(out)).toMatchObject({
      kind: 'sepa',
      name: 'Example Charity',
      iban: IBAN,
      currency: 'EUR',
      amount: '12.50',
      reference: 'Donation 123'
    });
  });

  it('puts an RF creditor reference in the structured line', () => {
    const lines = text({ name: 'Shop', iban: IBAN, bic: 'cobadeffxxx', reference: 'RF18 5390 0754 7034' }).split('\n');
    expect(lines[4]).toBe('COBADEFFXXX');
    expect(lines.slice(9)).toEqual(['RF18539007547034']);
  });

  it('leaves out trailing empty lines', () => {
    expect(text({ name: 'Shop', iban: IBAN })).toBe(`BCD\n002\n1\nSCT\n\nShop\n${IBAN}`);
  });

  it('validates', () => {
    expect(reason({ iban: IBAN })).toMatch(/name/);
    expect(reason({ name: 'x'.repeat(71), iban: IBAN })).toMatch(/max 70/);
    expect(reason({ name: 'Shop' })).toBe('Enter the IBAN to be paid');
    expect(reason({ name: 'Shop', iban: 'DE89370400440532013001' })).toBe('Not a valid IBAN');
    expect(reason({ name: 'Shop', iban: IBAN, bic: 'XYZ' })).toMatch(/BIC/);
    expect(reason({ name: 'Shop', iban: IBAN, amount: '0' })).toMatch(/Amount/);
    expect(reason({ name: 'Shop', iban: IBAN, amount: '1.234' })).toMatch(/Amount/);
    expect(reason({ name: 'Shop', iban: IBAN, reference: 'RF18539007547035' })).toMatch(/creditor reference/);
    expect(reason({ name: 'Shop', iban: IBAN, reference: 'x'.repeat(141) })).toMatch(/max 140/);
    // 70 four-byte characters in the name blow the 331-byte budget.
    expect(reason({ name: '𝄞'.repeat(35), iban: IBAN, reference: 'ü'.repeat(140) })).toMatch(/331 bytes/);
  });
});

describe('Edit copy of a SEPA payment', () => {
  it('opens the form when it rebuilds the payload line for line', () => {
    const code = ['BCD', '002', '1', 'SCT', 'COBADEFFXXX', 'Shop', IBAN, 'EUR5.00', '', 'RF18539007547034'].join('\n');
    expect(prefillFor(code)).toEqual({
      kind: 'sepa',
      fields: { bic: 'COBADEFFXXX', name: 'Shop', iban: IBAN, amount: '5.00', reference: 'RF18539007547034' }
    });
  });

  it('keeps what the form cannot hold as text', () => {
    const asText = (code: string) => expect(prefillFor(code)).toEqual({ kind: 'text', fields: { text: code } });
    asText(['BCD', '002', '1', 'SCT', '', 'Shop', IBAN, 'EUR5.00', 'CHAR', '', 'Gift'].join('\n')); // purpose code
    asText(['BCD', '002', '1', 'SCT', '', 'Shop', IBAN, 'EUR5', '', '', 'Gift'].join('\n')); // 5 -> 5.00
    asText(['BCD', '001', '2', 'SCT', 'COBADEFFXXX', 'Shop', IBAN].join('\n')); // ISO 8859-1
    expect(sepaFieldsFrom('BCD\n002\n1\nSCT\n\nShop\n' + IBAN + '\n\n\n\n\nnote to payer')).toBeNull();
  });
});
