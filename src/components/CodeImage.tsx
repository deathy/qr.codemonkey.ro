import { useEffect, useState } from 'preact/hooks';
import type { ScanEntry } from '../lib/types';
import { normalizeFormat, type BarcodeSpec } from '../lib/barcode-spec';
import { formatLabel } from '../lib/content';
import { downloadBlob } from '../lib/download';
import type * as Renderer from '../lib/barcode-render';
import { FullscreenCode } from './FullscreenCode';

// Re-rendered image of a history entry, in the symbology it was scanned as.
// bwip-js is loaded on first use only (dynamic import), never by the scanner.

/** Preview / SVG-download scale: big enough to open at a usable size. */
const PREVIEW_SCALE = 3;

const loadRenderer = () => import('../lib/barcode-render');

function canShareFiles(): boolean {
  try {
    return Boolean(
      navigator.canShare?.({ files: [new File([''], 'x.png', { type: 'image/png' })] })
    );
  } catch {
    return false;
  }
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // bwip-js errors look like "bwipp.ean13badCheckDigit#4718: Incorrect EAN-13 check digit provided"
  return msg.replace(/^bwipp?(-js)?[.:][^:]*:\s*/, '');
}

interface Props {
  entry: ScanEntry;
  spec: BarcodeSpec;
  /** Replaces the line under the preview. */
  hint?: string;
  /** Told whether the encoder drew the code (true) or rejected the data (false). */
  onStatus?: (ok: boolean) => void;
}

export function CodeImage({ entry, spec, hint, onStatus }: Props) {
  const [svg, setSvg] = useState<string | null>(null);
  const [svgUrl, setSvgUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renderer, setRenderer] = useState<typeof Renderer | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const label = formatLabel(entry.format);
  const baseName = `${normalizeFormat(entry.format)}-${new Date(entry.timestamp)
    .toISOString()
    .slice(0, 19)
    .replace(/[:T]/g, '-')}`;

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    setError(null);
    loadRenderer()
      .then((mod) => {
        if (cancelled) return;
        const out = mod.renderSvg(spec, PREVIEW_SCALE).svg;
        url = URL.createObjectURL(new Blob([out], { type: 'image/svg+xml' }));
        setSvg(out);
        setSvgUrl(url);
        setRenderer(mod);
        onStatus?.(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorText(err));
        onStatus?.(false);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [spec]);

  async function png(): Promise<Blob | null> {
    setBusy(true);
    try {
      return await (await loadRenderer()).renderPng(spec);
    } catch (err) {
      setError(errorText(err));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function savePng() {
    const blob = await png();
    if (blob) downloadBlob(`${baseName}.png`, blob);
  }

  function saveSvg() {
    if (svg) downloadBlob(`${baseName}.svg`, new Blob([svg], { type: 'image/svg+xml' }));
  }

  async function share() {
    const blob = await png();
    if (!blob) return;
    try {
      await navigator.share({
        files: [new File([blob], `${baseName}.png`, { type: 'image/png' })],
        title: label
      });
    } catch {
      /* user dismissed the share sheet, or sharing failed: nothing to do */
    }
  }

  if (error) {
    return <p class="code-image-error">Can't draw this {label}: {error}</p>;
  }

  return (
    <div class="code-image">
      <div class="code-image-frame">
        {svgUrl ? (
          <img
            src={svgUrl}
            alt={`${label} for this entry`}
            title="Show full screen"
            onClick={() => setFullscreen(true)}
          />
        ) : (
          <span>Rendering…</span>
        )}
      </div>
      <p class="code-image-hint">
        {hint ??
          (entry.source === 'manual'
            ? `Drawn from the entered text as a ${label}.`
            : `Re-created from the saved text as a ${label}. It scans to the same content, but may not look identical to the original.`)}
      </p>
      <div class="entry-actions">
        <button onClick={() => setFullscreen(true)} disabled={!renderer}>
          Full screen
        </button>
        <button onClick={savePng} disabled={!svgUrl || busy}>Save PNG</button>
        <button onClick={saveSvg} disabled={!svg}>Save SVG</button>
        {canShareFiles() && (
          <button onClick={share} disabled={!svgUrl || busy}>Share…</button>
        )}
      </div>
      {fullscreen && renderer && (
        <FullscreenCode
          spec={spec}
          renderer={renderer}
          label={label}
          onClose={() => setFullscreen(false)}
        />
      )}
    </div>
  );
}
