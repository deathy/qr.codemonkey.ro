import type * as ZXingLib from '@zxing/library';
import type { BitArray, DecodeHintType, Result } from '@zxing/library';

// Shared ZXing configuration: the decode hints the scanner uses, plus a runtime
// fix that makes UPC-E decodable at all. Kept separate from scanner.ts (which
// needs the DOM) so unit tests run the exact same setup. Only *types* are
// imported here; the caller passes in the lazily loaded library, so ZXing stays
// out of the main bundle.

type Lib = typeof ZXingLib;

/** Decode hints for every format we scan, as used by the ZXing engine. */
export function zxingHints(lib: Lib): Map<DecodeHintType, unknown> {
  const { DecodeHintType: H, BarcodeFormat: F } = lib;
  return new Map<DecodeHintType, unknown>([
    [
      H.POSSIBLE_FORMATS,
      [
        F.AZTEC, F.CODE_128, F.CODE_39, F.CODE_93, F.CODABAR, F.DATA_MATRIX,
        F.EAN_13, F.EAN_8, F.ITF, F.PDF_417, F.QR_CODE, F.UPC_A, F.UPC_E
      ]
    ],
    [H.TRY_HARDER, true],
    // Keep GS1-128's FNC1 separators (as "]C1…" + GS): without this ZXing drops
    // them, and GS1 fields after a variable-length one can't be told apart.
    // Code 128 without FNC1 (ordinary text) is unaffected.
    [H.ASSUME_GS1, true]
  ]);
}

// ---------------------------------------------------------------------------
// UPC-E fix for @zxing/library 0.23.0 (latest as of 2026-12).
//
// The UPC-E reader of zxing-js never decodes anything. Compared with the Java
// original (zxing/zxing core/oned/UPCEReader.java) the port has several bugs:
//  - UPCEANReader.prototype.decodeRow calls the *static* UPCEANReader.decodeEnd
//    (the 101 EAN/UPC-A end guard), so UPCEReader's override (the 010101 UPC-E
//    end guard) is never used -> NotFoundException on every row;
//  - likewise it calls the static checkChecksum, bypassing UPCEReader's
//    "expand to UPC-A first" override;
//  - UPCEReader.decodeMiddle returns a bare offset instead of the
//    { rowOffset, resultString } that decodeRow expects, and appends digits to
//    a by-value string, so no text would come out even past the end guard;
//  - determineNumSysAndCheckDigit inserts '0' + numSys (string concat: "00"),
//    convertUPCEtoUPCA switches on char codes against numbers, and the last
//    NUMSYS_AND_CHECK_DIGIT_PATTERNS entry is 0x1 instead of 0x1A.
//
// The helpers it builds on (guard search, digit matching, checksum) are fine.
// UPCEReader itself is not exported, but it inherits decodeRow from
// UPCEANReader, which we reach via the exported EAN13Reader. We wrap that
// decodeRow once: readers reporting UPC_E get a faithful port of the Java logic,
// everything else (EAN-13/8, UPC-A) runs the original untouched.
//
// Not ported (we don't use them): 2/5-digit add-on extensions and the
// NEED_RESULT_POINT_CALLBACK / ALLOWED_EAN_EXTENSIONS hints.
// ---------------------------------------------------------------------------

// Parity (1 = even/"G") of the 6 data digits, for number system 0, by check
// digit. Number system 1 uses the complement. (GS1 General Specifications.)
const NUMSYS0_PARITY = [0x38, 0x34, 0x32, 0x31, 0x2c, 0x26, 0x23, 0x2a, 0x29, 0x25];
// UPC-E end guard: space, bar, space, bar, space, bar.
const UPCE_END_PATTERN = Int32Array.from([1, 1, 1, 1, 1, 1]);

/** Expand an 8-digit UPC-E (number system + 6 digits + check) to UPC-A. */
export function upcEToUpcA(upce: string): string {
  const ns = upce[0];
  const d = upce.slice(1, 7);
  const check = upce.slice(7, 8);
  const last = d[5];
  let body: string;
  if (last <= '2') body = d.slice(0, 2) + last + '0000' + d.slice(2, 5);
  else if (last === '3') body = d.slice(0, 3) + '00000' + d.slice(3, 5);
  else if (last === '4') body = d.slice(0, 4) + '00000' + d[4];
  else body = d.slice(0, 5) + '0000' + last;
  return ns + body + check;
}

const PATCHED = Symbol.for('qr.codemonkey.ro/zxing-upce-fix');

/** Install the UPC-E fix (idempotent). Must run before any decoding. */
export function installUpcEFix(lib: Lib): void {
  const { EAN13Reader, BarcodeFormat, Result: ResultCtor, ResultPoint } = lib;
  const { NotFoundException, ChecksumException } = lib;
  // EAN13Reader extends UPCEANReader (constructor and prototype chains alike).
  const UPCEAN = Object.getPrototypeOf(EAN13Reader) as typeof ZXingLib.OneDReader & {
    findStartGuardPattern(row: BitArray): Int32Array;
    findGuardPatternWithoutCounters(row: BitArray, offset: number, whiteFirst: boolean, pattern: Int32Array): Int32Array;
    decodeDigit(row: BitArray, counters: Int32Array, offset: number, patterns: Int32Array[]): number;
    checkStandardUPCEANChecksum(s: string): boolean;
    L_AND_G_PATTERNS: Int32Array[];
  };
  const proto = UPCEAN.prototype as unknown as {
    decodeRow(this: { getBarcodeFormat(): number }, rowNumber: number, row: BitArray, hints?: Map<DecodeHintType, unknown>): Result;
    [PATCHED]?: true;
  };
  if (proto[PATCHED]) return;
  if (typeof UPCEAN.findStartGuardPattern !== 'function' || typeof UPCEAN.decodeDigit !== 'function') {
    return; // library internals changed; leave it alone rather than break EAN/UPC-A
  }

  function decodeUpcERow(rowNumber: number, row: BitArray): Result {
    const startRange = UPCEAN.findStartGuardPattern(row);

    // Six digits, each L (odd) or G (even) parity; the parities encode the
    // number system and the check digit.
    const counters = new Int32Array(4);
    const end = row.getSize();
    let offset = startRange[1];
    let digits = '';
    let parity = 0;
    for (let x = 0; x < 6 && offset < end; x++) {
      const match = UPCEAN.decodeDigit(row, counters, offset, UPCEAN.L_AND_G_PATTERNS);
      digits += match % 10;
      for (const c of counters) offset += c;
      if (match >= 10) parity |= 1 << (5 - x);
    }
    if (digits.length !== 6) throw new NotFoundException();
    let text = '';
    for (let check = 0; check < 10 && !text; check++) {
      if (parity === NUMSYS0_PARITY[check]) text = `0${digits}${check}`;
      else if (parity === (NUMSYS0_PARITY[check] ^ 0x3f)) text = `1${digits}${check}`;
    }
    if (!text) throw new NotFoundException();

    const endRange = UPCEAN.findGuardPatternWithoutCounters(row, offset, true, UPCE_END_PATTERN);
    // Same quiet-zone rule as UPCEANReader.decodeRow: at least the end guard's width.
    const quietEnd = endRange[1] + (endRange[1] - endRange[0]);
    if (quietEnd >= row.getSize() || !row.isRange(endRange[1], quietEnd, false)) {
      throw new NotFoundException();
    }
    if (!UPCEAN.checkStandardUPCEANChecksum(upcEToUpcA(text))) throw new ChecksumException();

    const left = (startRange[0] + startRange[1]) / 2;
    const right = (endRange[0] + endRange[1]) / 2;
    return new ResultCtor(
      text,
      null as unknown as Uint8Array,
      0,
      [new ResultPoint(left, rowNumber), new ResultPoint(right, rowNumber)],
      BarcodeFormat.UPC_E,
      Date.now()
    );
  }

  const original = proto.decodeRow;
  proto.decodeRow = function (rowNumber, row, hints) {
    return this.getBarcodeFormat() === BarcodeFormat.UPC_E
      ? decodeUpcERow(rowNumber, row)
      : original.call(this, rowNumber, row, hints);
  };
  proto[PATCHED] = true;
}
