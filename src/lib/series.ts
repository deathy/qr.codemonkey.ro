// Batch / sequence labels: generate a run of codes (ASSET-0001 … ASSET-0100,
// or N copies of one code) and lay them out on label sheets for printing.
// Pure (no DOM); see series.test.ts. Drawing and printing live in
// components/LabelSheet.tsx.

import { barcodeSpec, type BarcodeSpec } from './barcode-spec';
import { withCheckDigit } from './check-digit';

/** Most labels one batch makes: enough for several sheets, small enough to render quickly. */
export const MAX_LABELS = 500;

export interface SeriesFields {
  prefix: string;
  suffix: string;
  /** Off: every label gets the same code (prefix + suffix), `count` copies. */
  counter: boolean;
  start: string;
  step: string;
  /** Zero-pad the number to this many digits (0 = no padding). */
  digits: string;
  count: string;
}

export const DEFAULT_SERIES: SeriesFields = {
  prefix: 'ASSET-',
  suffix: '',
  counter: true,
  start: '1',
  step: '1',
  digits: '4',
  count: '24'
};

export interface SeriesItem {
  code: string;
  spec: BarcodeSpec;
}

export type SeriesResult =
  | { ok: true; items: SeriesItem[]; /** e.g. "Check digits added" */ note?: string }
  | { ok: false; reason: string };

const DIGITS_ONLY = new Set(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf']);

function wholeNumber(v: string, label: string, min: number, max: number): number | string {
  const t = v.trim();
  if (!/^\d+$/.test(t)) return `${label} must be a whole number`;
  const n = Number(t);
  if (n < min || n > max) return `${label} must be between ${min} and ${max}`;
  return n;
}

/** The codes of a series, each checked against its format (check digits completed for EAN/UPC). */
export function generateSeries(format: string, f: SeriesFields): SeriesResult {
  const count = wholeNumber(f.count, f.counter ? 'Count' : 'Copies', 1, MAX_LABELS);
  if (typeof count === 'string') return { ok: false, reason: count };

  const texts: string[] = [];
  if (f.counter) {
    const start = wholeNumber(f.start, 'Start', 0, 1e12);
    const step = wholeNumber(f.step, 'Step', 1, 1e9);
    const digits = wholeNumber(f.digits, 'Digits', 0, 18);
    if (typeof start === 'string') return { ok: false, reason: start };
    if (typeof step === 'string') return { ok: false, reason: step };
    if (typeof digits === 'string') return { ok: false, reason: digits };
    for (let i = 0; i < count; i++) {
      texts.push(f.prefix + String(start + i * step).padStart(digits, '0') + f.suffix);
    }
  } else {
    const text = f.prefix + f.suffix;
    if (!text.trim()) return { ok: false, reason: 'Enter the text to print' };
    for (let i = 0; i < count; i++) texts.push(text);
  }

  const items: SeriesItem[] = [];
  let added = false;
  for (let i = 0; i < texts.length; i++) {
    // Only the distinct codes need checking; copies reuse the first result.
    if (i > 0 && texts[i] === texts[i - 1]) {
      items.push(items[i - 1]);
      continue;
    }
    const data = DIGITS_ONLY.has(format) ? texts[i].replace(/\s+/g, '') : texts[i];
    const cd = withCheckDigit(format, data);
    if (!cd.ok) return { ok: false, reason: `${texts[i]}: ${cd.reason}` };
    if (cd.added) added = true;
    const spec = barcodeSpec(format, cd.code);
    if (!spec.ok) return { ok: false, reason: `${texts[i] || '(empty)'}: ${spec.reason}` };
    items.push({ code: cd.code, spec: spec.spec });
  }
  return { ok: true, items, note: added ? 'Check digits are added to each code' : undefined };
}

// ---------- label sheets ----------

/** A label sheet: page size and a regular grid of labels, all in millimetres. */
export interface SheetLayout {
  id: string;
  name: string;
  pageW: number;
  pageH: number;
  cols: number;
  rows: number;
  labelW: number;
  labelH: number;
  /** Offset of the first label from the page's top-left corner. */
  left: number;
  top: number;
  /** Distance from one label's left / top edge to the next one's. */
  pitchX: number;
  pitchY: number;
  /** Plain paper: draw cut lines by default. */
  plain?: boolean;
}

const A4 = { pageW: 210, pageH: 297 };
const LETTER = { pageW: 215.9, pageH: 279.4 };

// Avery's published template dimensions.
export const SHEETS: SheetLayout[] = [
  { id: 'l7160', name: 'A4 · 21 labels, 63.5 × 38.1 mm (Avery L7160)', ...A4, cols: 3, rows: 7, labelW: 63.5, labelH: 38.1, left: 7.21, top: 15.15, pitchX: 66.04, pitchY: 38.1 },
  { id: 'l7163', name: 'A4 · 14 labels, 99.1 × 38.1 mm (Avery L7163)', ...A4, cols: 2, rows: 7, labelW: 99.1, labelH: 38.1, left: 4.65, top: 15.15, pitchX: 101.6, pitchY: 38.1 },
  { id: 'l7651', name: 'A4 · 65 labels, 38.1 × 21.2 mm (Avery L7651)', ...A4, cols: 5, rows: 13, labelW: 38.1, labelH: 21.2, left: 4.75, top: 10.7, pitchX: 40.64, pitchY: 21.2 },
  { id: 'a4-3x8', name: 'A4 · 24 labels, 70 × 37 mm (Avery 3474)', ...A4, cols: 3, rows: 8, labelW: 70, labelH: 37, left: 0, top: 0.5, pitchX: 70, pitchY: 37 },
  { id: '5160', name: 'US Letter · 30 labels, 2⅝ × 1 in (Avery 5160)', ...LETTER, cols: 3, rows: 10, labelW: 66.675, labelH: 25.4, left: 4.7625, top: 12.7, pitchX: 69.85, pitchY: 25.4 },
  { id: 'plain-4x6', name: 'A4 plain paper · 24 codes to cut out (4 × 6)', ...A4, cols: 4, rows: 6, labelW: 47.5, labelH: 46.17, left: 10, top: 10, pitchX: 47.5, pitchY: 46.17, plain: true }
];

export function sheetById(id: string): SheetLayout {
  return SHEETS.find((s) => s.id === id) ?? SHEETS[0];
}

export function labelsPerPage(s: SheetLayout): number {
  return s.cols * s.rows;
}

/** Position of label `i` (0-based) on its page, and the page number. */
export function labelPosition(s: SheetLayout, i: number): { page: number; x: number; y: number } {
  const per = labelsPerPage(s);
  const n = i % per;
  return {
    page: Math.floor(i / per),
    x: s.left + (n % s.cols) * s.pitchX,
    y: s.top + Math.floor(n / s.cols) * s.pitchY
  };
}

/** Inner margin of each label, so codes don't touch the die-cut edge. */
export const LABEL_PADDING_MM = 2;
/** Height reserved for the text line under 2D codes. */
export const CAPTION_MM = 3.5;

/**
 * Size of one module (narrowest bar / one square) when a code drawn at bwip-js
 * scale 1 as `svgW` × `svgH` units is fitted into a label. Matrix codes use 2
 * units per module; linear codes and PDF417 1 unit.
 */
export function moduleSizeMm(
  s: SheetLayout,
  spec: BarcodeSpec,
  svgW: number,
  svgH: number,
  caption: boolean
): number {
  const w = s.labelW - 2 * LABEL_PADDING_MM;
  const h = s.labelH - 2 * LABEL_PADDING_MM - (caption && !spec.linear ? CAPTION_MM : 0);
  const mmPerUnit = Math.min(w / svgW, h / svgH);
  const unitsPerModule = spec.linear || spec.bcid === 'pdf417' || spec.bcid === 'gs1_128' ? 1 : 2;
  return mmPerUnit * unitsPerModule;
}

/** Below this, typical phone cameras and handheld scanners start to struggle. */
export const MIN_MODULE_MM = 0.25;
