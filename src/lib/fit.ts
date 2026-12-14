// Layout for the full-screen "show to scanner" view: pick the orientation that
// makes the modules biggest, and size the code so each drawing unit covers a
// whole number of DEVICE pixels. Uneven module widths (one bar 4px, the next
// 5px) are what anti-aliasing / pixel snapping produce at fractional scales,
// and they make a dense PDF417 or 1D code harder to read. Pure: unit-tested.

export interface FitInput {
  /** Symbol size in drawing units (bwip-js scale 1, quiet zone included). */
  width: number;
  height: number;
  /** Space to fit into, in CSS px. */
  boxWidth: number;
  boxHeight: number;
  /** window.devicePixelRatio. */
  dpr: number;
}

export interface FitResult {
  /** Turn the symbol 90° clockwise. */
  rotate: boolean;
  /** Element size in CSS px, before rotation. */
  cssWidth: number;
  cssHeight: number;
  /** Footprint on screen in CSS px, after rotation. */
  boxedWidth: number;
  boxedHeight: number;
  /** Device pixels per drawing unit (an integer unless the box is tiny). */
  unitPx: number;
}

/**
 * Only rotate when it buys a clearly bigger code: an upright code is easier to
 * hold under a scanner, so a marginal gain isn't worth turning the phone.
 */
export const ROTATE_GAIN = 1.2;

function unitPx(w: number, h: number, boxW: number, boxH: number, dpr: number): number {
  const exact = Math.min((boxW * dpr) / w, (boxH * dpr) / h);
  // Whole device pixels per unit when we can afford it; never upscale below 1.
  return exact >= 1 ? Math.floor(exact) : exact;
}

export function fitCode({ width, height, boxWidth, boxHeight, dpr }: FitInput): FitResult {
  const upright = unitPx(width, height, boxWidth, boxHeight, dpr);
  const turned = unitPx(height, width, boxWidth, boxHeight, dpr);
  const rotate = turned >= upright * ROTATE_GAIN;
  const k = rotate ? turned : upright;
  const cssWidth = (width * k) / dpr;
  const cssHeight = (height * k) / dpr;
  return {
    rotate,
    cssWidth,
    cssHeight,
    boxedWidth: rotate ? cssHeight : cssWidth,
    boxedHeight: rotate ? cssWidth : cssHeight,
    unitPx: k
  };
}

/** Snap a CSS length to the device-pixel grid, so module edges land on pixels. */
export function snap(css: number, dpr: number): number {
  return Math.round(css * dpr) / dpr;
}
