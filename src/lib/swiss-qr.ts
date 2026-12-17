// Swiss QR-bill payload (Swiss Payment Standards, "Swiss Implementation
// Guidelines for the QR-bill", version 2.x): build it from form fields and read
// one back for "Edit copy". Pure; see swiss-qr.test.ts. parse.ts reads the same
// layout for display, and barcode-spec.ts draws it with the Swiss cross.
//
// Layout (one element per line): SPC, 0200, 1, IBAN, creditor (S + 6 fields),
// ultimate creditor (7 empty lines, reserved), amount, currency, ultimate debtor
// (S + 6 fields, or 7 empty lines), reference type, reference, message, EPD.
// Only structured ("S") addresses: combined ("K") ones are no longer allowed.

export interface SwissQrFields {
  iban: string;
  name: string;
  street: string;
  building: string;
  postcode: string;
  town: string;
  country: string;
  /** Empty = the payer fills the amount in. */
  amount: string;
  currency: 'CHF' | 'EUR';
  /** QR reference (27 digits, needs a QR-IBAN), creditor reference (RF…), or empty. */
  reference: string;
  /** "Additional information" (unstructured message). */
  message: string;
  debtorName: string;
  debtorStreet: string;
  debtorBuilding: string;
  debtorPostcode: string;
  debtorTown: string;
  debtorCountry: string;
}

export const EMPTY_SWISS_QR: SwissQrFields = {
  iban: '',
  name: '',
  street: '',
  building: '',
  postcode: '',
  town: '',
  country: 'CH',
  amount: '',
  currency: 'CHF',
  reference: '',
  message: '',
  debtorName: '',
  debtorStreet: '',
  debtorBuilding: '',
  debtorPostcode: '',
  debtorTown: '',
  debtorCountry: 'CH'
};

export type SwissQrResult = { ok: true; text: string; note?: string } | { ok: false; reason: string };

// Characters the standard permits: Basic Latin, Latin-1 Supplement, Latin
// Extended-A, Ș ș Ț ț and €. No line breaks inside a field.
const PERMITTED = /^[\x20-\x7e\xa0-\u017f\u0218-\u021b\u20ac]*$/;

/** Remainder of a long alphanumeric string mod 97 (letters A=10 … Z=35), as in ISO 7064. */
function mod97(s: string): number {
  let r = 0;
  for (const c of s) {
    const v = /\d/.test(c) ? c : String(c.charCodeAt(0) - 55);
    for (const d of v) r = (r * 10 + Number(d)) % 97;
  }
  return r;
}

export function compactIban(iban: string): string {
  return iban.replace(/\s+/g, '').toUpperCase();
}

/** Any IBAN with a valid ISO 13616 check (country code, check digits, mod 97). */
export function isValidIban(iban: string): boolean {
  return /^[A-Z]{2}\d{2}[0-9A-Z]{11,30}$/.test(iban) && mod97(iban.slice(4) + iban.slice(0, 4)) === 1;
}

/** Valid Swiss / Liechtenstein IBAN (the only accounts a QR-bill may name). */
export function isSwissIban(iban: string): boolean {
  return /^(CH|LI)\d{2}[0-9A-Z]{17}$/.test(iban) && mod97(iban.slice(4) + iban.slice(0, 4)) === 1;
}

/** A QR-IBAN: institution id 30000-31999. Only these take QR references. */
export function isQrIban(iban: string): boolean {
  const iid = Number(iban.slice(4, 9));
  return iid >= 30000 && iid <= 31999;
}

/** Check digit of a QR reference: modulo 10, recursive. */
export function qrReferenceCheckDigit(digits: string): string {
  const table = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let carry = 0;
  for (const d of digits) carry = table[(carry + Number(d)) % 10];
  return String((10 - carry) % 10);
}

/** ISO 11649 creditor reference: RF, 2 check digits, up to 21 letters/digits. */
export function isCreditorReference(ref: string): boolean {
  return /^RF\d{2}[0-9A-Z]{1,21}$/.test(ref) && mod97(ref.slice(4) + ref.slice(0, 4)) === 1;
}

function amountText(raw: string): string | null {
  // Accept 1'234.50, 1 234,5 and the like; the bill wants 1234.50.
  const v = raw.replace(/['’\s]/g, '').replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n >= 0.01 ? n.toFixed(2) : null;
}

interface Address {
  name: string;
  street: string;
  building: string;
  postcode: string;
  town: string;
  country: string;
}

/** Validate an address; returns its 7 lines (S + fields) or a reason. */
function addressLines(a: Address, who: string): string[] | string {
  const f = {
    name: a.name.trim(),
    street: a.street.trim(),
    building: a.building.trim(),
    postcode: a.postcode.trim(),
    town: a.town.trim(),
    country: a.country.trim().toUpperCase()
  };
  if (!f.name) return `Enter the ${who} name`;
  if (!f.postcode || !f.town) return `Enter the ${who} postcode and town`;
  if (!/^[A-Z]{2}$/.test(f.country)) return `The ${who} country must be a 2-letter code, e.g. CH`;
  const limits: [string, number, string][] = [
    [f.name, 70, 'name'],
    [f.street, 70, 'street'],
    [f.building, 16, 'building number'],
    [f.postcode, 16, 'postcode'],
    [f.town, 35, 'town']
  ];
  for (const [value, max, label] of limits) {
    if (value.length > max) return `The ${who} ${label} is too long (max ${max} characters)`;
    if (!PERMITTED.test(value)) return `The ${who} ${label} has a character QR-bills don't allow`;
  }
  return ['S', f.name, f.street, f.building, f.postcode, f.town, f.country];
}

export function buildSwissQr(f: SwissQrFields): SwissQrResult {
  const iban = compactIban(f.iban);
  if (!iban) return { ok: false, reason: 'Enter the IBAN to be paid' };
  if (!isSwissIban(iban)) {
    return { ok: false, reason: 'Not a valid Swiss or Liechtenstein IBAN (CH… or LI…, 21 characters)' };
  }

  const creditor = addressLines(f, 'payee');
  if (typeof creditor === 'string') return { ok: false, reason: creditor };

  let amount = '';
  if (f.amount.trim()) {
    const a = amountText(f.amount);
    if (!a) return { ok: false, reason: 'Amount must be between 0.01 and 999999999.99' };
    amount = a;
  }

  // Payer: optional, but complete when given (the country alone doesn't count).
  const debtorGiven = [f.debtorName, f.debtorStreet, f.debtorBuilding, f.debtorPostcode, f.debtorTown].some(
    (v) => v.trim()
  );
  let debtor = ['', '', '', '', '', '', ''];
  if (debtorGiven) {
    const d = addressLines(
      {
        name: f.debtorName,
        street: f.debtorStreet,
        building: f.debtorBuilding,
        postcode: f.debtorPostcode,
        town: f.debtorTown,
        country: f.debtorCountry
      },
      'payer'
    );
    if (typeof d === 'string') return { ok: false, reason: d };
    debtor = d;
  }

  // The reference type follows from the account: a QR-IBAN must carry a QR
  // reference; any other IBAN takes a creditor reference (RF…) or none.
  const ref = f.reference.replace(/\s+/g, '').toUpperCase();
  let refType = 'NON';
  let reference = '';
  let note: string | undefined;
  if (isQrIban(iban)) {
    if (!/^\d{26,27}$/.test(ref)) {
      return { ok: false, reason: 'A QR-IBAN needs a QR reference (27 digits)' };
    }
    if (ref.length === 26) {
      const check = qrReferenceCheckDigit(ref);
      reference = ref + check;
      note = `Reference check digit ${check} added: ${reference}`;
    } else {
      const check = qrReferenceCheckDigit(ref.slice(0, 26));
      if (!ref.endsWith(check)) {
        return { ok: false, reason: `Wrong QR reference check digit: the last digit should be ${check}` };
      }
      reference = ref;
    }
    refType = 'QRR';
  } else if (ref) {
    if (/^\d+$/.test(ref)) {
      return {
        ok: false,
        reason: 'QR references (digits only) need a QR-IBAN. Use an RF creditor reference, or none.'
      };
    }
    if (!isCreditorReference(ref)) return { ok: false, reason: 'Not a valid creditor reference (RF…)' };
    refType = 'SCOR';
    reference = ref;
  }

  const message = f.message.trim();
  if (message.length > 140) return { ok: false, reason: 'Additional information is too long (max 140 characters)' };
  if (!PERMITTED.test(message)) {
    return { ok: false, reason: "Additional information has a character QR-bills don't allow" };
  }

  const lines = [
    'SPC',
    '0200',
    '1',
    iban,
    ...creditor,
    '', '', '', '', '', '', '', // ultimate creditor: reserved, must be empty
    amount,
    f.currency,
    ...debtor,
    refType,
    reference,
    message,
    'EPD'
  ];
  return { ok: true, text: lines.join('\r\n'), note };
}

/**
 * The form fields for an existing QR-bill payload, when the form can hold all of
 * it: version 2.x, structured addresses, CHF/EUR, nothing after the EPD trailer
 * (bill information, alternative schemes). Otherwise null.
 */
export function swissQrFieldsFrom(raw: string): SwissQrFields | null {
  const l = raw.split(/\r?\n/);
  while (l.length && !l[l.length - 1].trim()) l.pop();
  const at = (i: number) => (l[i] ?? '').trim();
  if (l.length !== 31 || at(0) !== 'SPC' || !at(1).startsWith('02') || at(2) !== '1') return null;
  if (at(4) !== 'S' || at(30) !== 'EPD') return null;
  for (let i = 11; i <= 17; i++) if (at(i)) return null;
  const currency = at(19);
  if (currency !== 'CHF' && currency !== 'EUR') return null;
  const debtorType = at(20);
  if (debtorType !== 'S' && (debtorType || [21, 22, 23, 24, 25, 26].some((i) => at(i)))) return null;
  return {
    iban: at(3),
    name: at(5),
    street: at(6),
    building: at(7),
    postcode: at(8),
    town: at(9),
    country: at(10),
    amount: at(18),
    currency,
    reference: at(28),
    message: at(29),
    debtorName: at(21),
    debtorStreet: at(22),
    debtorBuilding: at(23),
    debtorPostcode: at(24),
    debtorTown: at(25),
    debtorCountry: debtorType ? at(26) : 'CH'
  };
}
