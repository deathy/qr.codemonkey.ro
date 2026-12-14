import { describe, it, expect } from 'vitest';
import * as zxing from '@zxing/library';
import { BarcodeFormat, EAN13Reader, MultiFormatReader } from '@zxing/library';
import { installUpcEFix, upcEToUpcA, zxingHints } from './zxing-setup';
import { rasterize, toBitmap } from './test-support/raster';

// The scanner's ZXing engine = this library build + installUpcEFix + zxingHints
// (see loadZxing in scanner.ts). BrowserMultiFormatReader just feeds canvas
// pixels to a MultiFormatReader with those hints, so this is the same decoder.
installUpcEFix(zxing);
const hints = zxingHints(zxing);

function scan(bcid: string, text: string) {
  const result = new MultiFormatReader().decode(toBitmap(rasterize(bcid, text)), hints);
  return { text: result.getText(), format: BarcodeFormat[result.getBarcodeFormat()] };
}

// A UPC-E with valid check digit for number system `ns` and six data digits.
function upcE(ns: string, six: string): string {
  const upca = upcEToUpcA(`${ns}${six}`);
  return `${ns}${six}${EAN13Reader.getStandardUPCEANChecksum(upca)}`;
}

describe('ZXing UPC-E fix', () => {
  it('decodes UPC-E 01234565 with the scanner setup', () => {
    expect(scan('upce', '01234565')).toEqual({ text: '01234565', format: 'UPC_E' });
  });

  // The last data digit selects one of four UPC-A expansions; number system 1
  // uses the inverted parity table. Cover every combination.
  for (const ns of ['0', '1']) {
    for (let last = 0; last <= 9; last++) {
      const code = upcE(ns, `65432${last}`);
      it(`decodes ${code}`, () => {
        expect(scan('upce', code)).toEqual({ text: code, format: 'UPC_E' });
      });
    }
  }

  it('checks the UPC-E check digit against the UPC-A expansion', () => {
    expect(EAN13Reader.checkStandardUPCEANChecksum(upcEToUpcA('01234565'))).toBe(true);
    expect(EAN13Reader.checkStandardUPCEANChecksum(upcEToUpcA('01234564'))).toBe(false);
  });

  it('expands UPC-E to UPC-A per GS1 rules', () => {
    expect(upcEToUpcA('01234505')).toBe('012000003455');
    expect(upcEToUpcA('01234515')).toBe('012100003455');
    expect(upcEToUpcA('01234525')).toBe('012200003455');
    expect(upcEToUpcA('01234535')).toBe('012300000455');
    expect(upcEToUpcA('01234545')).toBe('012340000055');
    expect(upcEToUpcA('01234565')).toBe('012345000065');
    expect(upcEToUpcA('1654329')).toBe('16543200009');
  });

  it('leaves the other UPC/EAN readers working', () => {
    expect(scan('ean13', '5901234123457')).toEqual({ text: '5901234123457', format: 'EAN_13' });
    expect(scan('ean8', '96385074')).toEqual({ text: '96385074', format: 'EAN_8' });
    expect(scan('upca', '036000291452')).toEqual({ text: '036000291452', format: 'UPC_A' });
  });

  it('is idempotent', () => {
    installUpcEFix(zxing);
    expect(scan('upce', '01234565').text).toBe('01234565');
  });
});
