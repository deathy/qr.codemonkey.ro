// Draw a BarcodeSpec as SVG / PNG with bwip-js (MIT, a port of Barcode Writer
// in Pure PostScript). Only the encoders we use are imported, from the generic
// (platform-neutral) build, so the bundler can drop the other ~100. This module
// is dynamically imported by the History view: the scanner never loads it.

import {
  azteccode,
  code128,
  code39,
  code39ext,
  code93,
  code93ext,
  datamatrix,
  drawingSVG,
  ean13,
  ean8,
  gs1_128,
  gs1datamatrix,
  gs1qrcode,
  interleaved2of5,
  pdf417,
  qrcode,
  rationalizedCodabar,
  upca,
  upce
} from 'bwip-js/generic';
import type { Bcid, BarcodeSpec } from './barcode-spec';

type Encoder = typeof qrcode;

const ENCODERS: Record<Bcid, Encoder> = {
  qrcode,
  azteccode,
  datamatrix,
  pdf417,
  ean13,
  ean8,
  upca,
  upce,
  code128,
  code39,
  code39ext,
  code93,
  code93ext,
  rationalizedCodabar,
  interleaved2of5,
  gs1datamatrix,
  gs1_128,
  gs1qrcode
};

export interface RenderedSvg {
  svg: string;
  width: number;
  height: number;
}

/**
 * Render to SVG. Dark modules on a white background with the quiet zone
 * included, so the result scans as-is on any backdrop (a transparent image on
 * a dark viewer would not). `scale` multiplies the drawing units: integer
 * scales keep every module on whole pixels; `rotate: 'R'` turns the symbol 90°
 * clockwise (width and height swap). Throws bwip-js's error if the
 * encoder rejects the data (e.g. a bad EAN check digit).
 */
export function renderSvg(spec: BarcodeSpec, scale = 1, rotate: 'N' | 'R' = 'N'): RenderedSvg {
  const raw = ENCODERS[spec.bcid](
    {
      bcid: spec.bcid,
      text: spec.text,
      ...spec.opts,
      scale,
      rotate,
      padding: spec.padding,
      backgroundcolor: 'FFFFFF'
    },
    drawingSVG()
  );
  const m = raw.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
  if (!m) throw new Error('Unexpected SVG output');
  const width = Number(m[1]);
  const height = Number(m[2]);
  // Give the file an intrinsic size (bwip-js emits only a viewBox) and ask
  // renderers not to anti-alias module edges.
  let svg = raw.replace(
    '<svg ',
    `<svg width="${width}" height="${height}" shape-rendering="crispEdges" `
  );
  if (spec.overlay === 'swiss-cross') {
    const box = symbolBounds(raw);
    const rects = swissCross(box.x, box.y, Math.max(box.w, box.h))
      .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.fill}" />`)
      .join('');
    svg = svg.replace('</svg>', `${rects}</svg>`);
  }
  return { svg, width, height };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: '#FFFFFF' | '#000000';
}

/**
 * The Swiss cross of a QR-bill, for a symbol at (x, y) whose side (without
 * quiet zone) is `size`. Swiss Payment Standards: the code is 46 mm and the
 * cross 7 mm, i.e. a 7 mm white square, a 6 mm black square and a white cross
 * whose bars are 7/6 mm wide and 35/9 mm long (each arm 1/6 longer than wide).
 * Rects are listed in paint order.
 */
export function swissCross(x: number, y: number, size: number): Rect[] {
  const mm = size / 46;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const square = (side: number, fill: Rect['fill']): Rect => ({
    x: cx - side / 2, y: cy - side / 2, w: side, h: side, fill
  });
  const bar = (w: number, h: number): Rect => ({
    x: cx - w / 2, y: cy - h / 2, w, h, fill: '#FFFFFF'
  });
  const thick = (7 / 6) * mm;
  const long = (35 / 9) * mm;
  return [square(7 * mm, '#FFFFFF'), square(6 * mm, '#000000'), bar(long, thick), bar(thick, long)];
}

/** Bounding box of the dark modules in bwip-js's SVG (its path uses absolute M/L only). */
function symbolBounds(svg: string): { x: number; y: number; w: number; h: number } {
  const d = svg.match(/<path d="([^"]*)"/)?.[1];
  const nums = d?.match(/-?\d+(?:\.\d+)?/g)?.map(Number);
  if (!nums || nums.length < 2) throw new Error('Unexpected SVG output');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]);
    maxX = Math.max(maxX, nums[i]);
    minY = Math.min(minY, nums[i + 1]);
    maxY = Math.max(maxY, nums[i + 1]);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Longest side we aim for in exported PNGs, and the hard cap. */
const PNG_TARGET = 1024;
const PNG_MAX = 4096;

/** Integer scale that brings the longest side to ~PNG_TARGET px, within PNG_MAX. */
export function pngScale(width1: number, height1: number): number {
  const longest = Math.max(width1, height1);
  const want = Math.ceil(PNG_TARGET / longest);
  const cap = Math.max(1, Math.floor(PNG_MAX / longest));
  return Math.max(1, Math.min(want, cap));
}

/**
 * Rasterise to PNG. Re-renders at an integer scale (rather than stretching a
 * small image) so modules stay crisp, then draws the SVG 1:1 onto a canvas.
 */
export async function renderPng(spec: BarcodeSpec): Promise<Blob> {
  const base = renderSvg(spec, 1);
  const { svg, width, height } = renderSvg(spec, pngScale(base.width, base.height));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width);
    canvas.height = Math.ceil(height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png')
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
