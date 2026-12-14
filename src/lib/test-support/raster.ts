import bwipjs from 'bwip-js/generic';
import { BinaryBitmap, HybridBinarizer, RGBLuminanceSource } from '@zxing/library';

// Test-only helpers: encode with bwip-js, raster the raw module matrix / bar
// widths into a greyscale bitmap ZXing can read. No DOM or canvas needed.

type Raw1D = { sbs: number[] };
type Raw2D = { pixs: number[]; pixx: number; pixy: number };

const MODULE = 4; // pixels per module
const QUIET = 12; // modules of white around the symbol

export interface Raster {
  lum: Uint8ClampedArray;
  w: number;
  h: number;
}

export function rasterize(bcid: string, text: string, opts: Record<string, unknown> = {}): Raster {
  const raw = bwipjs.raw(bcid, text, { ...opts, includetext: false })[0] as Raw1D | Raw2D;
  if ('pixs' in raw) {
    const w = (raw.pixx + 2 * QUIET) * MODULE;
    const h = (raw.pixy + 2 * QUIET) * MODULE;
    const lum = new Uint8ClampedArray(w * h).fill(255);
    for (let y = 0; y < raw.pixy; y++) {
      for (let x = 0; x < raw.pixx; x++) {
        if (!raw.pixs[y * raw.pixx + x]) continue;
        for (let dy = 0; dy < MODULE; dy++) {
          const row = ((y + QUIET) * MODULE + dy) * w;
          lum.fill(0, row + (x + QUIET) * MODULE, row + (x + QUIET + 1) * MODULE);
        }
      }
    }
    return { lum, w, h };
  }
  const modules = raw.sbs.reduce((a, b) => a + b, 0);
  const w = (modules + 2 * QUIET) * MODULE;
  const h = 40;
  const lum = new Uint8ClampedArray(w * h).fill(255);
  let x = QUIET;
  raw.sbs.forEach((width, i) => {
    if (i % 2 === 0) {
      for (let y = 0; y < h; y++) lum.fill(0, y * w + x * MODULE, y * w + (x + width) * MODULE);
    }
    x += width;
  });
  return { lum, w, h };
}

export function toBitmap({ lum, w, h }: Raster): BinaryBitmap {
  return new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, w, h)));
}
