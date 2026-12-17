// GS1 element strings: the product data (GTIN, batch, expiry, serial, …) in
// GS1 DataMatrix, GS1-128 and GS1 QR codes. Read them from what a scanner
// returns, write the "(01)…(17)…" syntax bwip-js's GS1 encoders take, and
// build them from the New code form. Pure; see gs1.test.ts.
//
// In a symbol, GS1 data is a run of "AI + value" pairs, flagged by an FNC1 in
// first position. Values of the AIs in GS1's "predefined length" table have a
// fixed length; any other value ends with an FNC1 separator, which scanners
// transmit as GS (\x1D), unless it is the last one. What scanners hand over:
//   ZXing GS1 DataMatrix: "\x1D0109…10AB\x1D21…" (leading GS for the FNC1)
//   ZXing GS1-128 with ASSUME_GS1: "]C10109…10AB\x1D21…" (symbology identifier)
//   ZXing GS1 QR: "0109…10AB\x1D21…" (nothing marks it as GS1)
// Manual entries are stored like the second form: "]d2" (Data Matrix) or
// "]C1" (Code 128) + the element string, so they always say they are GS1.

export interface Gs1Element {
  ai: string;
  value: string;
}

interface AiDef {
  label: string;
  /** Exact value length (numeric) for fixed-length AIs. */
  fixed?: number;
  /** Max value length for variable-length AIs. */
  max?: number;
  numeric?: boolean;
  type?: 'date' | 'gtin' | 'sscc' | 'decimal';
}

const AIS: Record<string, AiDef> = {
  '00': { label: 'SSCC (shipping container)', fixed: 18, numeric: true, type: 'sscc' },
  '01': { label: 'GTIN (product)', fixed: 14, numeric: true, type: 'gtin' },
  '02': { label: 'GTIN of contents', fixed: 14, numeric: true, type: 'gtin' },
  '10': { label: 'Batch / lot', max: 20 },
  '11': { label: 'Production date', fixed: 6, numeric: true, type: 'date' },
  '12': { label: 'Due date', fixed: 6, numeric: true, type: 'date' },
  '13': { label: 'Packaging date', fixed: 6, numeric: true, type: 'date' },
  '15': { label: 'Best before', fixed: 6, numeric: true, type: 'date' },
  '16': { label: 'Sell by', fixed: 6, numeric: true, type: 'date' },
  '17': { label: 'Expiry date', fixed: 6, numeric: true, type: 'date' },
  '20': { label: 'Variant', fixed: 2, numeric: true },
  '21': { label: 'Serial number', max: 20 },
  '22': { label: 'Product variant', max: 20 },
  '235': { label: 'Third-party serial', max: 28 },
  '240': { label: 'Additional product ID', max: 30 },
  '241': { label: 'Customer part number', max: 30 },
  '250': { label: 'Secondary serial', max: 30 },
  '251': { label: 'Source entity', max: 30 },
  '254': { label: 'GLN extension', max: 20 },
  '30': { label: 'Quantity', max: 8, numeric: true },
  '37': { label: 'Count of items', max: 8, numeric: true },
  '400': { label: 'Purchase order', max: 30 },
  '401': { label: 'Consignment (GINC)', max: 30 },
  '402': { label: 'Shipment (GSIN)', fixed: 17, numeric: true },
  '403': { label: 'Routing code', max: 30 },
  '410': { label: 'Ship to (GLN)', fixed: 13, numeric: true },
  '411': { label: 'Bill to (GLN)', fixed: 13, numeric: true },
  '412': { label: 'Purchased from (GLN)', fixed: 13, numeric: true },
  '413': { label: 'Ship for (GLN)', fixed: 13, numeric: true },
  '414': { label: 'Location (GLN)', fixed: 13, numeric: true },
  '415': { label: 'Invoicing party (GLN)', fixed: 13, numeric: true },
  '420': { label: 'Ship-to postcode', max: 20 },
  '422': { label: 'Country of origin', fixed: 3, numeric: true },
  '7003': { label: 'Expiry date and time', fixed: 10, numeric: true },
  '7006': { label: 'First freeze date', fixed: 6, numeric: true, type: 'date' },
  '8004': { label: 'Asset ID (GIAI)', max: 30 },
  '8005': { label: 'Price per unit', fixed: 6, numeric: true },
  '8020': { label: 'Payment slip reference', max: 25 },
  '90': { label: 'Internal (agreed)', max: 30 }
};

// 31nn-36nn: measures with the decimal point position in the last digit.
const MEASURES: Record<string, string> = {
  '310': 'Net weight (kg)',
  '311': 'Length (m)',
  '312': 'Width (m)',
  '313': 'Height (m)',
  '314': 'Area (m²)',
  '315': 'Net volume (l)',
  '316': 'Net volume (m³)',
  '320': 'Net weight (lb)',
  '330': 'Gross weight (kg)'
};

/** AIs whose values have a predefined length and never need a separator (by first 2 digits). */
const PREDEFINED = new Set([
  '00', '01', '02', '03', '04', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20',
  '31', '32', '33', '34', '35', '36', '41'
]);

function aiDef(ai: string): AiDef | null {
  if (AIS[ai]) return AIS[ai];
  if (/^\d{4}$/.test(ai) && MEASURES[ai.slice(0, 3)]) {
    return { label: MEASURES[ai.slice(0, 3)], fixed: 6, numeric: true, type: 'decimal' };
  }
  if (/^9[1-9]$/.test(ai)) return { label: 'Company internal', max: 90 };
  return null;
}

/** The AI at the start of `s`: the known 2, 3 or 4 digit prefix, or null. */
function aiAt(s: string): string | null {
  for (const n of [2, 3, 4]) {
    const ai = s.slice(0, n);
    if (/^\d+$/.test(ai) && ai.length === n && aiDef(ai)) return ai;
  }
  return null;
}

export function needsSeparator(ai: string): boolean {
  return !PREDEFINED.has(ai.slice(0, 2));
}

/** GS1 mod-10 check digit, for GTINs and SSCCs of any length. */
function checkDigitOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i++) {
    const d = Number(digits[digits.length - 2 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

const GS = '\x1d';
const SYMBOLOGY_ID = /^\][A-Za-z]\d/;

export interface Gs1Data {
  elements: Gs1Element[];
  /** The text said it was GS1 (symbology identifier or separators). */
  marked: boolean;
}

/** Split an element string (GS-separated). Null if any part doesn't parse. */
function splitElements(data: string): Gs1Element[] | null {
  const out: Gs1Element[] = [];
  let rest = data;
  while (rest) {
    if (rest.startsWith(GS)) {
      rest = rest.slice(1);
      continue;
    }
    const ai = aiAt(rest);
    if (!ai) return null;
    const def = aiDef(ai)!;
    rest = rest.slice(ai.length);
    let value: string;
    if (!needsSeparator(ai) && def.fixed) {
      value = rest.slice(0, def.fixed);
      if (value.length !== def.fixed) return null;
    } else {
      const end = rest.indexOf(GS);
      value = end < 0 ? rest : rest.slice(0, end);
    }
    rest = rest.slice(value.length);
    if (!value || value.includes(GS)) return null;
    if (def.numeric && !/^\d+$/.test(value)) return null;
    if (def.fixed && value.length !== def.fixed) return null;
    if (def.max && value.length > def.max) return null;
    out.push({ ai, value });
  }
  return out.length ? out : null;
}

/**
 * Read GS1 data from scanned or stored text. Text that doesn't say it is GS1
 * is accepted only when it starts with an SSCC or GTIN whose check digit is
 * right, so ordinary codes aren't misread as GS1.
 */
export function readGs1(text: string): Gs1Data | null {
  let data = text;
  let marked = false;
  if (SYMBOLOGY_ID.test(data)) {
    data = data.slice(3);
    marked = true;
  }
  if (data.includes(GS)) marked = true;
  const elements = splitElements(data);
  if (!elements) return null;
  if (!marked) {
    const first = elements[0];
    if (!['00', '01', '02'].includes(first.ai) || !checkDigitOk(first.value)) return null;
  }
  return { elements, marked };
}

/** "(01)09501101530003(17)270331(10)AB-123": the human-readable form, and bwip-js's input. */
export function toAiSyntax(elements: Gs1Element[]): string {
  return elements.map((e) => `(${e.ai})${e.value}`).join('');
}

/** Element string as scanners transmit it: separators only after variable-length values. */
export function toElementString(elements: Gs1Element[]): string {
  return elements
    .map((e, i) => e.ai + e.value + (i < elements.length - 1 && needsSeparator(e.ai) ? GS : ''))
    .join('');
}

/** Symbology identifier stored in front of manual GS1 entries, per format. */
export function gs1Prefix(format: string): string {
  return format === 'code_128' ? ']C1' : format === 'qr_code' ? ']Q3' : ']d2';
}

export function gs1Label(ai: string): string {
  return aiDef(ai)?.label ?? `AI ${ai}`;
}

/** A value as people read it: dates as YYYY-MM-DD, measures with their decimal point. */
export function gs1Display(e: Gs1Element): string {
  const def = aiDef(e.ai);
  if (def?.type === 'date' && /^\d{6}$/.test(e.value)) {
    // GS1 years: 51-99 → 19xx, 00-50 → 20xx (the standard's sliding window, simplified).
    const yy = Number(e.value.slice(0, 2));
    const year = yy > 50 ? 1900 + yy : 2000 + yy;
    const mm = e.value.slice(2, 4);
    const dd = e.value.slice(4, 6);
    return dd === '00' ? `${year}-${mm} (end of month)` : `${year}-${mm}-${dd}`;
  }
  if (def?.type === 'decimal') {
    const places = Number(e.ai[3]);
    const n = Number(e.value) / 10 ** places;
    return n.toFixed(places);
  }
  return e.value;
}

// ---------- form ----------

export interface Gs1Fields {
  /** GTIN-8/12/13/14 (padded to 14). */
  gtin: string;
  sscc: string;
  batch: string;
  /** Dates as YYYY-MM-DD (date inputs). */
  expiry: string;
  bestBefore: string;
  production: string;
  serial: string;
  quantity: string;
}

export const EMPTY_GS1: Gs1Fields = {
  gtin: '',
  sscc: '',
  batch: '',
  expiry: '',
  bestBefore: '',
  production: '',
  serial: '',
  quantity: ''
};

export type Gs1Result = { ok: true; text: string } | { ok: false; reason: string };

// GS1's 82-character set for alphanumeric values (AI encodable character set 82).
const CSET82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]*$/;

function gs1Date(v: string, label: string): string | { reason: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return { reason: `Pick the ${label}` };
  if (Number(m[1]) < 2000 || Number(m[1]) > 2050) return { reason: `The ${label} must be between 2000 and 2050` };
  return m[1].slice(2) + m[2] + m[3];
}

/**
 * Build the element string (without symbology identifier) from the form.
 * Fixed-length AIs first, so separators are only needed between the others.
 */
export function buildGs1(f: Gs1Fields): Gs1Result {
  const fail = (reason: string): Gs1Result => ({ ok: false, reason });
  const elements: Gs1Element[] = [];

  const sscc = f.sscc.replace(/\s+/g, '');
  const gtinRaw = f.gtin.replace(/\s+/g, '');
  if (!sscc && !gtinRaw) return fail('Enter the GTIN (product number) or an SSCC');
  if (sscc) {
    if (!/^\d{18}$/.test(sscc)) return fail('An SSCC has 18 digits');
    if (!checkDigitOk(sscc)) return fail('Wrong SSCC check digit');
    elements.push({ ai: '00', value: sscc });
  }
  if (gtinRaw) {
    if (!/^(\d{8}|\d{12,14})$/.test(gtinRaw)) return fail('A GTIN has 8, 12, 13 or 14 digits');
    const gtin = gtinRaw.padStart(14, '0');
    if (!checkDigitOk(gtin)) return fail('Wrong GTIN check digit');
    elements.push({ ai: '01', value: gtin });
  }
  for (const [ai, v, label] of [
    ['11', f.production, 'production date'],
    ['15', f.bestBefore, 'best-before date'],
    ['17', f.expiry, 'expiry date']
  ] as const) {
    if (!v) continue;
    const d = gs1Date(v, label);
    if (typeof d !== 'string') return fail(d.reason);
    elements.push({ ai, value: d });
  }
  for (const [ai, v, label, max] of [
    ['10', f.batch, 'Batch / lot', 20],
    ['21', f.serial, 'Serial number', 20]
  ] as const) {
    const value = v.trim();
    if (!value) continue;
    if (value.length > max) return fail(`${label} is too long (max ${max} characters)`);
    if (!CSET82.test(value)) return fail(`${label} can only use A-Z, a-z, 0-9 and common punctuation, no spaces`);
    if (/[()]/.test(value)) return fail(`${label} can't contain parentheses here`);
    elements.push({ ai, value });
  }
  const qty = f.quantity.trim();
  if (qty) {
    if (!/^\d{1,8}$/.test(qty)) return fail('Quantity must be a whole number (up to 8 digits)');
    elements.push({ ai: '30', value: qty });
  }
  return { ok: true, text: toElementString(elements) };
}

/** Form fields for GS1 data, when every element has a form field. Otherwise null. */
export function gs1FieldsFrom(elements: Gs1Element[]): Gs1Fields | null {
  const f: Gs1Fields = { ...EMPTY_GS1 };
  const date = (v: string) => `20${v.slice(0, 2)}-${v.slice(2, 4)}-${v.slice(4, 6)}`;
  const seen = new Set<string>();
  for (const { ai, value } of elements) {
    if (seen.has(ai)) return null;
    seen.add(ai);
    switch (ai) {
      case '00':
        f.sscc = value;
        break;
      case '01':
        f.gtin = value;
        break;
      case '10':
        f.batch = value;
        break;
      case '21':
        f.serial = value;
        break;
      case '30':
        f.quantity = value;
        break;
      case '11':
      case '15':
      case '17':
        // Day 00 (end of month) and years outside 2000-2050 have no date-input form.
        if (value.endsWith('00') || Number(value.slice(0, 2)) > 50) return null;
        if (ai === '11') f.production = date(value);
        else if (ai === '15') f.bestBefore = date(value);
        else f.expiry = date(value);
        break;
      default:
        return null;
    }
  }
  return f;
}
