import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { BarcodeSpec } from '../lib/barcode-spec';
import type * as Renderer from '../lib/barcode-render';
import { fitCode, snap } from '../lib/fit';

// Full-screen "show to scanner" view: the code alone on white, as big as the
// screen allows. Wide codes (PDF417, 1D barcodes) are turned 90° when that makes
// the modules clearly bigger; each drawing unit covers whole device pixels.
// Uses the Fullscreen API to hide browser chrome and a screen wake lock so the
// phone doesn't dim while someone is scanning it. Tap, Esc or Back closes.

type RenderFns = typeof Renderer;

interface Props {
  spec: BarcodeSpec;
  renderer: RenderFns;
  label: string;
  onClose: () => void;
}

const MARGIN = 12; // CSS px around the code (the symbol has its own quiet zone)
const HINT = 32; // CSS px reserved for the hint line at the bottom

function viewport() {
  return { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 };
}

export function FullscreenCode({ spec, renderer, label, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState(viewport);
  // Latest onClose without re-running the setup effect (which would drop
  // fullscreen and the wake lock) whenever the parent re-renders.
  const close = useRef(onClose);
  close.current = onClose;

  // Size at scale 1 decides the orientation and device pixels per unit.
  const base = useMemo(() => renderer.renderSvg(spec, 1), [renderer, spec]);
  const boxW = vp.w - 2 * MARGIN;
  const boxH = vp.h - 2 * MARGIN - HINT;
  const fit = fitCode({
    width: base.width,
    height: base.height,
    boxWidth: boxW,
    boxHeight: boxH,
    dpr: vp.dpr
  });
  // Then draw at that many device pixels per unit, i.e. at screen resolution,
  // rather than stretching a scale-1 drawing: bwip-js lays out the human-readable
  // digits per scale, and at scale 1 its rounding pushes them into the bars.
  const drawn = useMemo(() => {
    const rotate = fit.rotate ? 'R' : 'N';
    if (fit.unitPx < 1) {
      const out = renderer.renderSvg(spec, 1, rotate);
      return { ...out, cssW: fit.boxedWidth, cssH: fit.boxedHeight };
    }
    // Text can make the scaled drawing a touch larger than k x the scale-1
    // size; step down until it fits.
    for (let k = fit.unitPx; ; k--) {
      const out = renderer.renderSvg(spec, k, rotate);
      const cssW = out.width / vp.dpr;
      const cssH = out.height / vp.dpr;
      if ((cssW <= boxW && cssH <= boxH) || k === 1) return { ...out, cssW, cssH };
    }
  }, [renderer, spec, fit.rotate, fit.unitPx, fit.boxedWidth, fit.boxedHeight, boxW, boxH, vp.dpr]);
  const svgUrl = useMemo(
    () => URL.createObjectURL(new Blob([drawn.svg], { type: 'image/svg+xml' })),
    [drawn]
  );
  useEffect(() => () => URL.revokeObjectURL(svgUrl), [svgUrl]);

  useEffect(() => {
    const onResize = () => setVp(viewport());
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && close.current();
    // Leaving browser fullscreen (Android Back, Esc) closes the view too.
    let entered = false;
    const onFullscreen = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) close.current();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreen);

    const el = root.current;
    if (el?.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
        /* not allowed here (e.g. iPhone Safari): the overlay still covers the page */
      });
    }

    // Keep the screen on while the code is shown; the lock is dropped whenever
    // the page is hidden, so take it again when we come back.
    let lock: WakeLockSentinel | null = null;
    let closed = false;
    const takeLock = async () => {
      try {
        const l = await navigator.wakeLock?.request('screen');
        if (closed) l?.release();
        else lock = l ?? null;
      } catch {
        /* unsupported, or denied (battery saver): not essential */
      }
    };
    const onVisible = () => document.visibilityState === 'visible' && takeLock();
    document.addEventListener('visibilitychange', onVisible);
    takeLock();

    return () => {
      closed = true;
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
      if (document.fullscreenElement && document.fullscreenElement === el) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  const left = snap((vp.w - drawn.cssW) / 2, vp.dpr);
  const top = snap(MARGIN + (boxH - drawn.cssH) / 2, vp.dpr);

  return (
    <div
      ref={root}
      class="code-fullscreen"
      role="dialog"
      aria-label={`${label}, full screen`}
      onClick={onClose}
    >
      <img
        src={svgUrl}
        alt={label}
        style={{
          left: `${left}px`,
          top: `${top}px`,
          width: `${drawn.cssW}px`,
          height: `${drawn.cssH}px`
        }}
      />
      <p class="code-fullscreen-hint">Tap to close · turn screen brightness up for scanners</p>
    </div>
  );
}
