// Map a scanned entry (symbology + decoded text) to the bwip-js encoder and
// options that re-create it in the SAME symbology. Pure and dependency-free so
// the UI can decide whether to offer "Show code" without loading bwip-js, and so
// the mapping is unit-tested on its own (see barcode-spec.test.ts).
//
// What "the same" means: the re-rendered symbol decodes to exactly the stored
// text, in the stored symbology. It is NOT a pixel copy of the original: QR
// version / error-correction level, Data Matrix shape, PDF417 columns etc. are
// not recoverable from the decoded text, so the encoder picks its defaults.

import { readGs1, toAiSyntax } from './gs1';

/** bwip-js encoder names we use (subset of BWIPP's symbologies). */
export type Bcid =
  | 'qrcode'
  | 'azteccode'
  | 'datamatrix'
  | 'pdf417'
  | 'ean13'
  | 'ean8'
  | 'upca'
  | 'upce'
  | 'code128'
  | 'code39'
  | 'code39ext'
  | 'code93'
  | 'code93ext'
  | 'rationalizedCodabar'
  | 'interleaved2of5'
  | 'gs1datamatrix'
  | 'gs1_128'
  | 'gs1qrcode';

export interface BarcodeSpec {
  bcid: Bcid;
  /** Text handed to the encoder (may differ from the payload, e.g. Codabar start/stop). */
  text: string;
  /** BWIPP encoder options. */
  opts: Record<string, string | number | boolean>;
  /**
   * Quiet zone in bwip-js drawing units at scale 1 (already converted from
   * modules: matrix symbols draw 2 units/module, linear ones 1 unit/module).
   */
  padding: number;
  /** Linear (1D) symbol: drives sizing and the human-readable text line. */
  linear: boolean;
  /** Mark drawn over the centre of the symbol (Swiss QR-bill cross). */
  overlay?: 'swiss-cross';
}

export type SpecResult = { ok: true; spec: BarcodeSpec } | { ok: false; reason: string };

/**
 * Canonical snake_case symbology name. The native BarcodeDetector says
 * 'pdf417' but ZXing's enum lower-cases to 'pdf_417'; everything else agrees.
 */
export function normalizeFormat(format: string): string {
  const f = format.trim().toLowerCase();
  return f === 'pdf_417' ? 'pdf417' : f;
}

/** Symbologies we can re-render (= everything the scanner reads). */
export const RENDERABLE_FORMATS = [
  'qr_code', 'aztec', 'data_matrix', 'pdf417',
  'ean_13', 'ean_8', 'upc_a', 'upc_e',
  'code_128', 'code_39', 'code_93', 'codabar', 'itf'
] as const;

// Quiet zones, in modules.
const QZ_QR = 4; // ISO/IEC 18004 minimum
const QZ_MATRIX = 2; // Data Matrix / Aztec need 1 / 0; a little extra helps phones
const QZ_PDF417 = 2; // ISO/IEC 15438 minimum
const QZ_LINEAR = 10; // 1D symbologies: 10X is the common minimum

// Swiss QR-bill payloads start with the "SPC" header line (LF or CR LF).
const SWISS_QR_BILL = /^SPC\r?\n/;

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
const ASCII = /^[\x00-\x7f]*$/;
const LATIN1 = /^[\x00-\xff]*$/;
// The 43-character set shared by plain Code 39 and Code 93; anything else in
// ASCII needs their "Full ASCII" / extended variants.
const BASIC_43 = /^[0-9A-Z \-.$/+%]*$/;
// Codabar data characters; start/stop are A-D (also written T N * E by some readers).
const CODABAR_DATA = /^[0-9\-$:/.+]+$/;
const CODABAR_FULL = /^[A-DTN*E][0-9\-$:/.+]+[A-DTN*E]$/i;
const CODABAR_STARTSTOP: Record<string, string> = { T: 'A', N: 'B', '*': 'C', E: 'D' };

/**
 * Human-readable line under 1D symbols, only when it can be shown faithfully.
 * BWIPP sets it a fraction of a module under the bars; move it down one more
 * so it doesn't read as touching them. (EAN/UPC keep their standard layout.)
 */
function hrText(text: string, maxLen = 48): Record<string, string | number | boolean> {
  return PRINTABLE_ASCII.test(text) && text.length <= maxLen
    ? { includetext: true, textxalign: 'center', textyoffset: -1 }
    : {};
}

function matrix(bcid: Bcid, text: string, quietModules: number): SpecResult {
  // Matrix symbols draw 2 units per module at scale 1. Text is UTF-8 encoded
  // by bwip-js (byte mode); decoders detect UTF-8, so the string round-trips.
  return { ok: true, spec: { bcid, text, opts: {}, padding: quietModules * 2, linear: false } };
}

function linear(bcid: Bcid, text: string, opts: BarcodeSpec['opts'] = {}): SpecResult {
  return { ok: true, spec: { bcid, text, opts, padding: QZ_LINEAR, linear: true } };
}

function fail(reason: string): SpecResult {
  return { ok: false, reason };
}

/**
 * GS1 data (see gs1.ts) in a format that carries it: drawn with bwip-js's GS1
 * encoder, which writes the FNC1 markers and checks the data against GS1's
 * rules. Only for text that says it is GS1 (symbology identifier or GS
 * separators): an unmarked QR code whose text merely looks like GS1 data is
 * drawn as the plain QR it was.
 */
function gs1Spec(f: string, code: string): SpecResult | null {
  if (f !== 'data_matrix' && f !== 'code_128' && f !== 'qr_code') return null;
  const gs1 = readGs1(code);
  if (!gs1?.marked) return null;
  if (gs1.elements.some((e) => /[()]/.test(e.value))) {
    return fail('GS1 values with parentheses cannot be drawn');
  }
  const text = toAiSyntax(gs1.elements);
  if (f === 'data_matrix') return matrix('gs1datamatrix', text, QZ_MATRIX);
  if (f === 'qr_code') return matrix('gs1qrcode', text, QZ_QR);
  // GS1-128 always shows its "(01)…" text line under the bars.
  return linear('gs1_128', text, { includetext: true, textxalign: 'center', textyoffset: -1 });
}

export function barcodeSpec(format: string, code: string): SpecResult {
  if (!code) return fail('Empty payload');
  const f = normalizeFormat(format);
  const gs1 = gs1Spec(f, code);
  if (gs1) return gs1;

  switch (f) {
    case 'qr_code': {
      const r = matrix('qrcode', code, QZ_QR);
      // A QR-bill's code carries the Swiss cross in its centre, at the error
      // correction level M the standard mandates (the cross is read as damage).
      if (r.ok && SWISS_QR_BILL.test(code)) {
        r.spec.opts = { eclevel: 'M' };
        r.spec.overlay = 'swiss-cross';
      }
      return r;
    }
    case 'aztec':
      return matrix('azteccode', code, QZ_MATRIX);
    case 'data_matrix':
      return matrix('datamatrix', code, QZ_MATRIX);
    case 'pdf417':
      // Stacked symbol: 1 unit per module horizontally.
      return { ok: true, spec: { bcid: 'pdf417', text: code, opts: {}, padding: QZ_PDF417, linear: false } };

    // EAN/UPC: the decoded text includes the check digit; bwip-js verifies it.
    case 'ean_13':
      return /^\d{13}$/.test(code)
        ? linear('ean13', code, { includetext: true, guardwhitespace: true })
        : fail('EAN-13 needs 13 digits');
    case 'ean_8':
      return /^\d{8}$/.test(code)
        ? linear('ean8', code, { includetext: true, guardwhitespace: true })
        : fail('EAN-8 needs 8 digits');
    case 'upc_a':
      return /^\d{12}$/.test(code)
        ? linear('upca', code, { includetext: true })
        : fail('UPC-A needs 12 digits');
    case 'upc_e':
      // Number system (0/1) + 6 digits + check digit.
      return /^[01]\d{7}$/.test(code)
        ? linear('upce', code, { includetext: true })
        : fail('UPC-E needs 8 digits starting with 0 or 1');

    case 'code_128':
      // Code 128 carries bytes 0-255 (128-255 via FNC4). binarytext stops
      // bwip-js from UTF-8 encoding them, so a Latin-1 char stays one char.
      if (!LATIN1.test(code)) return fail('Code 128 cannot hold this text');
      return linear('code128', code, { binarytext: true, ...hrText(code) });

    case 'code_39':
      // Plain Code 39 when possible; Full ASCII ("extended") otherwise.
      if (BASIC_43.test(code)) return linear('code39', code, hrText(code));
      if (ASCII.test(code)) return linear('code39ext', code, hrText(code));
      return fail('Code 39 cannot hold this text');

    case 'code_93':
      // Code 93's two check characters are mandatory and stripped by readers.
      if (BASIC_43.test(code)) return linear('code93', code, { includecheck: true, ...hrText(code) });
      if (ASCII.test(code)) return linear('code93ext', code, { includecheck: true, ...hrText(code) });
      return fail('Code 93 cannot hold this text');

    case 'codabar': {
      // ZXing strips the start/stop characters by default; some readers keep
      // them. Keep the ones we got, else use A...A.
      let text: string;
      if (CODABAR_FULL.test(code)) {
        const ss = (c: string) => CODABAR_STARTSTOP[c.toUpperCase()] ?? c.toUpperCase();
        text = ss(code[0]) + code.slice(1, -1) + ss(code[code.length - 1]);
      } else if (CODABAR_DATA.test(code)) {
        text = `A${code}A`;
      } else {
        return fail('Not valid Codabar data');
      }
      return linear('rationalizedCodabar', text, hrText(code));
    }

    case 'itf':
      // Interleaved 2 of 5 encodes digit pairs; any check digit is already part
      // of the decoded text.
      return /^\d+$/.test(code) && code.length % 2 === 0
        ? linear('interleaved2of5', code, hrText(code))
        : fail('ITF needs an even number of digits');

    default:
      return fail(`Re-rendering ${format} is not supported`);
  }
}
