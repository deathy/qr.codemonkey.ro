import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ScanEntry } from '../lib/types';
import { formatLabel } from '../lib/content';
import { parsePayload, kindLabel } from '../lib/parse';
import { ParsedBody, ParsedActions } from './ParsedCard';
import { getImage } from '../lib/db';
import { barcodeSpec } from '../lib/barcode-spec';
import { CodeImage } from './CodeImage';
import type { NewCodeInit } from './NewCode';

interface Props {
  entries: ScanEntry[];
  onDelete: (id: string) => void;
  onNote: (id: string, note: string) => void;
  onClearAll: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
  /** Open the New code screen, optionally pre-filled from an entry. */
  onNew: (initial?: NewCodeInit) => void;
}

export function History({ entries, onDelete, onNote, onClearAll, onExport, onImport, onNew }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div class="history">
      <div class="history-bar">
        <span class="history-count">{entries.length} {entries.length === 1 ? 'scan' : 'scans'}</span>
        <span class="spacer" />
        <button class="primary" onClick={() => onNew()} title="Type in a code by hand">
          + New
        </button>
        <button onClick={() => fileInput.current?.click()} title="Import scans from a JSON export">
          Import
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(ev) => {
            const input = ev.target as HTMLInputElement;
            const file = input.files?.[0];
            input.value = ''; // allow re-picking the same file
            if (file) onImport(file);
          }}
        />
        <button onClick={onExport} disabled={!entries.length} title="Export all scans as JSON">
          Export
        </button>
        <button
          class="danger"
          onClick={() => {
            if (entries.length && confirm('Delete all scans? This cannot be undone.')) onClearAll();
          }}
          disabled={!entries.length}
        >
          Clear all
        </button>
      </div>

      {!entries.length && (
        <p class="empty">
          No scans yet. Scanned codes will appear here. Use + New to type one in, or Import to
          restore a JSON export.
        </p>
      )}

      <ul class="entry-list">
        {entries.map((e) => (
          <EntryRow
            key={e.id}
            entry={e}
            onDelete={onDelete}
            onNote={onNote}
            onCopyEdit={() => onNew({ format: e.format, code: e.code })}
          />
        ))}
      </ul>
    </div>
  );
}

function EntryRow({
  entry,
  onDelete,
  onNote,
  onCopyEdit
}: {
  entry: ScanEntry;
  onDelete: (id: string) => void;
  onNote: (id: string, note: string) => void;
  onCopyEdit: () => void;
}) {
  const parsed = parsePayload(entry.code);
  const render = useMemo(() => barcodeSpec(entry.format, entry.code), [entry.format, entry.code]);
  const [showCode, setShowCode] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.note ?? '');
  const [copied, setCopied] = useState(false);
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!entry.hasImage) return;
    let url: string | null = null;
    let cancelled = false;
    getImage(entry.id).then((blob) => {
      if (blob && !cancelled) {
        url = URL.createObjectURL(blob);
        setImgUrl(url);
      }
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [entry.id, entry.hasImage]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(entry.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard may be blocked; ignore */
    }
  }

  return (
    <li class="entry">
      <div class="entry-head">
        <span class={`badge kind-${parsed.kind}`}>{kindLabel(parsed.kind)}</span>
        <span class="format">{formatLabel(entry.format)}</span>
        {entry.source === 'manual' && (
          <span class="manual-tag" title="Typed in by hand, not scanned">
            ✎ Manual
          </span>
        )}
        <span class="spacer" />
        <time>{new Date(entry.timestamp).toLocaleString()}</time>
      </div>

      <ParsedBody parsed={parsed} />

      {imgUrl && <img class="entry-img" src={imgUrl} alt="Captured frame" loading="lazy" />}

      {entry.gps && (
        <a
          class="gps"
          href={`https://www.openstreetmap.org/?mlat=${entry.gps.lat}&mlon=${entry.gps.lng}#map=18/${entry.gps.lat}/${entry.gps.lng}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          📍 {entry.gps.lat.toFixed(5)}, {entry.gps.lng.toFixed(5)} (±{Math.round(entry.gps.accuracy)}m)
        </a>
      )}

      {editing ? (
        <div class="note-edit">
          <input
            type="text"
            placeholder="Add a note…"
            value={draft}
            onInput={(ev) => setDraft((ev.target as HTMLInputElement).value)}
          />
          <button
            onClick={() => {
              onNote(entry.id, draft.trim());
              setEditing(false);
            }}
          >
            Save
          </button>
        </div>
      ) : (
        entry.note && <div class="note" onClick={() => setEditing(true)}>📝 {entry.note}</div>
      )}

      {showCode && render.ok && <CodeImage entry={entry} spec={render.spec} />}

      <div class="entry-actions">
        <button onClick={copy}>{copied ? 'Copied ✓' : 'Copy'}</button>
        {parsed.kind === 'url' && (
          <a class="btn" href={entry.code} target="_blank" rel="noopener noreferrer">
            Open link ↗
          </a>
        )}
        <ParsedActions parsed={parsed} />
        {!editing && (
          <button onClick={() => setEditing(true)}>{entry.note ? 'Edit note' : 'Add note'}</button>
        )}
        {render.ok && (
          <button
            class={showCode ? 'active' : undefined}
            onClick={() => setShowCode((v) => !v)}
            title="Re-create this code as an image you can save or share"
          >
            {showCode ? 'Hide code' : 'Show code'}
          </button>
        )}
        {render.ok && (
          <button onClick={onCopyEdit} title="Open a pre-filled copy in New code, to change and save as a new entry">
            Edit copy
          </button>
        )}
        <span class="spacer" />
        <button class="danger" onClick={() => onDelete(entry.id)}>Delete</button>
      </div>
    </li>
  );
}
