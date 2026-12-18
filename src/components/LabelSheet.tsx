import { useEffect, useRef, useState } from 'preact/hooks';
import type * as Renderer from '../lib/barcode-render';
import {
  labelPosition,
  labelsPerPage,
  moduleSizeMm,
  CAPTION_MM,
  LABEL_PADDING_MM,
  type SeriesItem,
  type SheetLayout
} from '../lib/series';

// Label sheets: the same page markup is shown scaled down as a preview (page 1)
// and printed at true size (all pages) from a container outside the app, so
// the browser's "Save as PDF" turns it into a file. Everything is positioned in
// millimetres; codes are SVG images, so they stay sharp at any printer
// resolution. bwip-js is loaded on demand, as for Show code.

const loadRenderer = () => import('../lib/barcode-render');

export interface SheetOptions {
  /** Print the value under 2D codes (1D codes carry their own text line). */
  caption: boolean;
  /** Light dashed outline around each label: cut lines on plain paper. */
  cutLines: boolean;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** One SVG blob URL per distinct code (copies share one). Caller revokes them. */
function drawAll(mod: typeof Renderer, items: SeriesItem[]): Map<string, string> {
  const urls = new Map<string, string>();
  for (const it of items) {
    if (urls.has(it.code)) continue;
    const { svg } = mod.renderSvg(it.spec, 1);
    urls.set(it.code, URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));
  }
  return urls;
}

function revokeAll(urls: Map<string, string>) {
  for (const u of urls.values()) URL.revokeObjectURL(u);
}

/** Markup of one page (true size, in mm). */
function pageHtml(
  sheet: SheetLayout,
  items: SeriesItem[],
  page: number,
  urls: Map<string, string>,
  opts: SheetOptions
): string {
  const per = labelsPerPage(sheet);
  const cells: string[] = [];
  for (let i = page * per; i < Math.min(items.length, (page + 1) * per); i++) {
    const it = items[i];
    const { x, y } = labelPosition(sheet, i);
    const caption = opts.caption && !it.spec.linear;
    cells.push(
      `<div class="label${opts.cutLines ? ' cut' : ''}" style="left:${x}mm;top:${y}mm;` +
        `width:${sheet.labelW}mm;height:${sheet.labelH}mm;padding:${LABEL_PADDING_MM}mm">` +
        `<img src="${urls.get(it.code)}" alt="">` +
        (caption
          ? `<span class="label-text" style="height:${CAPTION_MM}mm;font-size:${CAPTION_MM * 0.72}mm">` +
            `${escapeHtml(it.code)}</span>`
          : '') +
        `</div>`
    );
  }
  return `<div class="label-page" style="width:${sheet.pageW}mm;height:${sheet.pageH}mm">${cells.join('')}</div>`;
}

/** Smallest module size (mm) across the distinct codes, for the "too small" warning. */
function smallestModule(mod: typeof Renderer, sheet: SheetLayout, items: SeriesItem[], caption: boolean): number {
  let min = Infinity;
  const seen = new Set<string>();
  // The longest codes make the smallest modules; checking first and last of a run is enough.
  for (const it of [items[0], items[items.length - 1]]) {
    if (!it || seen.has(it.code)) continue;
    seen.add(it.code);
    const { width, height } = mod.renderSvg(it.spec, 1);
    min = Math.min(min, moduleSizeMm(sheet, it.spec, width, height, caption));
  }
  return min;
}

const MM_TO_PX = 96 / 25.4;

/** Page 1, scaled to the available width, plus how many pages the batch takes. */
export function LabelPreview({
  sheet,
  items,
  opts,
  onModule
}: {
  sheet: SheetLayout;
  items: SeriesItem[];
  opts: SheetOptions;
  onModule?: (mm: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let urls: Map<string, string> | null = null;
    let cancelled = false;
    setError(null);
    loadRenderer()
      .then((mod) => {
        if (cancelled) return;
        const first = items.slice(0, labelsPerPage(sheet));
        urls = drawAll(mod, first);
        setHtml(pageHtml(sheet, items, 0, urls, opts));
        onModule?.(smallestModule(mod, sheet, items, opts.caption));
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
      if (urls) revokeAll(urls);
    };
  }, [sheet, items, opts.caption, opts.cutLines]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const scale = width ? width / (sheet.pageW * MM_TO_PX) : 0;
  return (
    <div class="label-preview" ref={box} style={{ height: `${sheet.pageH * MM_TO_PX * scale}px` }}>
      {error ? (
        <p class="code-image-error">Can't draw these labels: {error}</p>
      ) : html && scale ? (
        <div
          class="label-preview-page"
          style={{ transform: `scale(${scale})` }}
          // Our own markup: positions in mm, blob: image URLs, escaped captions.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <span class="label-preview-wait">Drawing…</span>
      )}
    </div>
  );
}

/**
 * Print every page at true size: draw all codes, put the pages in a container
 * the print stylesheet shows (and hides the app), set the page size, wait for
 * the images, open the print dialog, then clean up.
 */
export async function printLabels(sheet: SheetLayout, items: SeriesItem[], opts: SheetOptions): Promise<void> {
  const mod = await loadRenderer();
  // A sheet left over from a browser that never sent afterprint.
  document.querySelectorAll('.print-sheet, style[data-print-sheet]').forEach((el) => el.remove());
  const urls = drawAll(mod, items);
  const pages = Math.ceil(items.length / labelsPerPage(sheet));
  const root = document.createElement('div');
  root.className = 'print-sheet';
  root.innerHTML = Array.from({ length: pages }, (_, p) => pageHtml(sheet, items, p, urls, opts)).join('');
  const style = document.createElement('style');
  style.dataset.printSheet = '';
  style.textContent = `@page { size: ${sheet.pageW}mm ${sheet.pageH}mm; margin: 0; }`;
  document.head.appendChild(style);
  document.body.appendChild(root);
  const cleanup = () => {
    root.remove();
    style.remove();
    revokeAll(urls);
  };
  try {
    await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined)));
    // print() blocks until the dialog closes in most browsers; afterprint
    // covers the ones where it returns at once.
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
  } catch (err) {
    cleanup();
    throw err;
  }
}
