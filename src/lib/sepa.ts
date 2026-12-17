// SEPA credit transfer QR ("EPC QR", also called GiroCode): build one from form
// fields and read one back for "Edit copy". Pure; see sepa.test.ts. Format per
// EPC069-12 (Quick Response Code: guidelines to enable data capture for the
// initiation of a SEPA credit transfer), version 002, UTF-8. parse.ts reads the
// same lines for display.
//
// Lines: BCD, 002, 1 (UTF-8), SCT, BIC (optional in 002), name, IBAN,
// EUR<amount>, purpose, structured reference, unstructured text, note to payer.
// Only one of the two remittance lines may be used. Trailing empty lines are
// left out; the whole payload must fit in 331 bytes.

import { compactIban, isCreditorReference, isValidIban } from './swiss-qr';

export interface SepaFields {
  name: string;
  iban: string;
  /** Optional since version 002 (within the EEA). */
  bic: string;
  /** EUR; empty = the payer enters the amount. */
  amount: string;
  /** An RF creditor reference goes in the structured line, anything else is free text. */
  reference: string;
}

export const EMPTY_SEPA: SepaFields = { name: '', iban: '', bic: '', amount: '', reference: '' };

export type SepaResult = { ok: true; text: string } | { ok: false; reason: string };

const MAX_BYTES = 331;

export function buildSepa(f: SepaFields): SepaResult {
  const fail = (reason: string): SepaResult => ({ ok: false, reason });
  const name = f.name.trim();
  if (!name) return fail('Enter the name of the person or company being paid');
  if (name.length > 70) return fail('Name is too long (max 70 characters)');
  if (/[\r\n]/.test(name)) return fail('Name must be one line');

  const iban = compactIban(f.iban);
  if (!iban) return fail('Enter the IBAN to be paid');
  if (!isValidIban(iban)) return fail('Not a valid IBAN');

  const bic = f.bic.replace(/\s+/g, '').toUpperCase();
  if (bic && !/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) {
    return fail('Not a valid BIC (8 or 11 letters and digits), or leave it empty');
  }

  let amount = '';
  if (f.amount.trim()) {
    const v = f.amount.replace(/['’\s]/g, '').replace(',', '.');
    const n = Number(v);
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(v) || n < 0.01) {
      return fail('Amount must be between 0.01 and 999999999.99 EUR');
    }
    amount = `EUR${n.toFixed(2)}`;
  }

  // A valid RF creditor reference is structured remittance; anything else is
  // unstructured text the payee sees on their statement.
  const ref = f.reference.trim();
  let structured = '';
  let text = '';
  const compactRef = ref.replace(/\s+/g, '').toUpperCase();
  if (/^RF\d{2}/.test(compactRef)) {
    if (!isCreditorReference(compactRef)) return fail('Not a valid creditor reference (RF…)');
    structured = compactRef;
  } else if (ref) {
    if (ref.length > 140) return fail('Reference / message is too long (max 140 characters)');
    if (/[\r\n]/.test(ref)) return fail('Reference / message must be one line');
    text = ref;
  }

  const lines = ['BCD', '002', '1', 'SCT', bic, name, iban, amount, '', structured, text];
  while (!lines[lines.length - 1]) lines.pop();
  const out = lines.join('\n');
  if (new TextEncoder().encode(out).length > MAX_BYTES) {
    return fail('Too much text for a payment QR code (max 331 bytes): shorten the name or message');
  }
  return { ok: true, text: out };
}

/**
 * Form fields for an existing EPC payload the form can hold entirely: version
 * 001/002, UTF-8, SCT, EUR, no purpose code, no note to payer. Otherwise null.
 */
export function sepaFieldsFrom(raw: string): SepaFields | null {
  const l = raw.split(/\r?\n/).map((s) => s.trim());
  while (l.length && !l[l.length - 1]) l.pop();
  if (l[0] !== 'BCD' || !['001', '002'].includes(l[1]) || l[2] !== '1' || l[3] !== 'SCT') return null;
  if (l.length > 11 || l[8]) return null; // note to payer / purpose code: no field for them
  if (l[9] && l[10]) return null;
  const amount = l[7] ?? '';
  if (amount && !amount.startsWith('EUR')) return null;
  return {
    bic: l[4] ?? '',
    name: l[5] ?? '',
    iban: l[6] ?? '',
    amount: amount.slice(3),
    reference: l[9] || l[10] || ''
  };
}
