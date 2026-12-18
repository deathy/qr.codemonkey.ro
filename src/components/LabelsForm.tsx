import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  generateSeries,
  labelsPerPage,
  sheetById,
  DEFAULT_SERIES,
  MAX_LABELS,
  MIN_MODULE_MM,
  SHEETS,
  type SeriesFields,
  type SeriesResult
} from '../lib/series';
import { LabelPreview, printLabels } from './LabelSheet';
import { Row, Input } from './form';

// The Labels mode of New code: a numbered run of codes (or copies of one),
// laid out on a label sheet, printed (or saved as PDF) and optionally kept in
// history.

/** Time the preview waits for typing to pause before redrawing. */
const PREVIEW_DELAY_MS = 400;

interface Props {
  format: string;
  /** Format-specific hint for what the data may contain. */
  help?: string;
  onSaveMany: (format: string, codes: string[], note: string) => Promise<void>;
}

export function LabelsForm({ format, help, onSaveMany }: Props) {
  const [fields, setFields] = useState<SeriesFields>(DEFAULT_SERIES);
  const [sheetId, setSheetId] = useState(SHEETS[0].id);
  const [caption, setCaption] = useState(true);
  const [cutLines, setCutLines] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'print' | 'save' | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [module, setModule] = useState<number | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  const sheet = sheetById(sheetId);
  const set = (p: Partial<SeriesFields>) => setFields((f) => ({ ...f, ...p }));

  const current = useMemo(() => generateSeries(format, fields), [format, fields]);
  const [shown, setShown] = useState<SeriesResult>(current);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(current), PREVIEW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [current]);
  const ready = shown === current && shown.ok;

  const opts = useMemo(() => ({ caption, cutLines }), [caption, cutLines]);
  const items = shown.ok ? shown.items : [];
  const distinct = useMemo(() => [...new Set(items.map((i) => i.code))], [items]);
  const key = `${format}\n${distinct.join('\n')}`;
  const pages = Math.ceil(items.length / labelsPerPage(sheet));
  const matrix = items[0] && !items[0].spec.linear;

  useEffect(() => setModule(null), [shown, sheetId, caption]);

  async function print() {
    if (!ready || !shown.ok) return;
    setBusy('print');
    setPrintError(null);
    try {
      await printLabels(sheet, shown.items, opts);
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!ready) return;
    setBusy('save');
    try {
      await onSaveMany(format, distinct, note.trim());
      setSavedKey(key);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div class="compose-fields">
        <Input
          label={fields.counter ? 'Text before the number' : 'Text'}
          plain
          value={fields.prefix}
          onValue={(prefix) => set({ prefix })}
        />
        <label class="compose-check">
          <input
            type="checkbox"
            checked={fields.counter}
            onChange={(ev) => set({ counter: (ev.target as HTMLInputElement).checked })}
          />
          Add a running number (off: copies of one code)
        </label>
        {fields.counter ? (
          <>
            <div class="compose-pair even">
              <Input label="Start" inputMode="numeric" plain value={fields.start} onValue={(start) => set({ start })} />
              <Input label="How many" inputMode="numeric" plain value={fields.count} onValue={(count) => set({ count })} />
            </div>
            <div class="compose-pair even">
              <Input label="Digits (zero-padded)" inputMode="numeric" plain value={fields.digits} onValue={(digits) => set({ digits })} />
              <Input label="Step" inputMode="numeric" plain value={fields.step} onValue={(step) => set({ step })} />
            </div>
            <Input label="Text after the number (optional)" plain value={fields.suffix} onValue={(suffix) => set({ suffix })} />
          </>
        ) : (
          <Input label="Copies" inputMode="numeric" plain value={fields.count} onValue={(count) => set({ count })} />
        )}
        {help && <p class="compose-help">{help}</p>}
      </div>

      {!shown.ok && <p class="compose-msg">{shown.reason}</p>}
      {shown.ok && (
        <p class="compose-msg ok">
          {distinct.length === 1
            ? `${items.length} ${items.length === 1 ? 'copy' : 'copies'} of ${distinct[0]}`
            : `${items.length} codes: ${distinct[0]} … ${distinct[distinct.length - 1]}`}
          {shown.note ? ` · ${shown.note}` : ''}
        </p>
      )}

      <Row label="Label sheet">
        <select
          value={sheetId}
          onChange={(ev) => {
            const next = sheetById((ev.target as HTMLSelectElement).value);
            setSheetId(next.id);
            setCutLines(Boolean(next.plain));
          }}
        >
          {SHEETS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Row>
      {matrix && (
        <label class="compose-check">
          <input type="checkbox" checked={caption} onChange={(ev) => setCaption((ev.target as HTMLInputElement).checked)} />
          Print the text under each code
        </label>
      )}
      <label class="compose-check">
        <input type="checkbox" checked={cutLines} onChange={(ev) => setCutLines((ev.target as HTMLInputElement).checked)} />
        Cut lines around each label
      </label>

      {shown.ok && (
        <>
          <LabelPreview sheet={sheet} items={shown.items} opts={opts} onModule={setModule} />
          <p class="code-image-hint">
            Page 1 of {pages} · {labelsPerPage(sheet)} labels per page
            {module !== null && ` · smallest bar/square ${module.toFixed(2)} mm`}
          </p>
          {module !== null && module < MIN_MODULE_MM && (
            <p class="compose-msg">
              These codes come out very small on this sheet and may not scan. Use bigger labels, or less text.
            </p>
          )}
        </>
      )}

      <p class="compose-help">
        In the print dialog, print at actual size (100 %, no "fit to page") with no margins. Choose "Save as PDF" to get a file.
      </p>
      {printError && <p class="code-image-error">Printing failed: {printError}</p>}
      <div class="compose-actions">
        <button class="primary" onClick={print} disabled={!ready || busy !== null}>
          {busy === 'print' ? 'Preparing…' : 'Print / save as PDF'}
        </button>
      </div>

      <details class="compose-advanced">
        <summary>Keep these codes in history (optional)</summary>
        <Input label="Note (optional)" value={note} onValue={setNote} placeholder="e.g. Asset tags, December batch" />
        <div class="compose-actions">
          <button onClick={save} disabled={!ready || busy !== null || savedKey === key}>
            {savedKey === key
              ? 'Saved ✓'
              : `Save ${distinct.length === 1 ? 'the code' : `${distinct.length} codes`} to history`}
          </button>
        </div>
      </details>
      <p class="compose-help">Up to {MAX_LABELS} labels at a time.</p>
    </>
  );
}
