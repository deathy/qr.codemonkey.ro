import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { ScanEntry } from '../lib/types';
import { barcodeSpec, normalizeFormat, RENDERABLE_FORMATS, type BarcodeSpec } from '../lib/barcode-spec';
import { withCheckDigit } from '../lib/check-digit';
import {
  compose,
  prefillFor,
  kindsFor,
  COMPOSE_KINDS,
  EMPTY_FIELDS,
  type ComposeFields,
  type ComposeKind,
  type EmailType,
  type PhoneType
} from '../lib/compose';
import { formatLabel } from '../lib/content';
import { gs1Prefix } from '../lib/gs1';
import { CodeImage } from './CodeImage';

// "New code": type in a code by hand (or edit a copy of an existing entry),
// see it drawn live, and save it to history as a manual entry. QR codes get a
// form per content type (Wi-Fi, contact, QR-bill, …); other formats take their
// data as typed. Validation is barcodeSpec's, so "valid here" = "renders in
// History".

const FORMAT_GROUPS: { label: string; formats: string[] }[] = [
  { label: '2D', formats: ['qr_code', 'aztec', 'data_matrix', 'pdf417'] },
  { label: 'Retail', formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] },
  { label: 'Industrial', formats: ['code_128', 'code_39', 'code_93', 'codabar', 'itf'] }
];
const DIGITS_ONLY = new Set(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf']);

/** Where each format is typically found, shown in the format list. */
const FORMAT_HINTS: Record<string, string> = {
  qr_code: 'most common',
  aztec: 'train & plane tickets',
  data_matrix: 'small parts, medicine packs',
  pdf417: 'boarding passes, ID cards',
  ean_13: 'products, worldwide',
  ean_8: 'small products',
  upc_a: 'products, US & Canada',
  upc_e: 'small products, US & Canada',
  code_128: 'shipping labels, logistics',
  code_39: 'badges, industry',
  code_93: 'logistics',
  codabar: 'libraries, blood banks',
  itf: 'shipping cartons'
};

const LINEAR_HELP: Record<string, string> = {
  ean_13: '12 digits (the check digit is added) or all 13',
  ean_8: '7 digits (the check digit is added) or all 8',
  upc_a: '11 digits (the check digit is added) or all 12',
  upc_e: '7 digits starting with 0 or 1 (the check digit is added) or all 8',
  code_128: 'Letters, digits and symbols (Latin-1)',
  code_39: 'A–Z, 0–9, space and - . $ / + %. Other characters make a longer code.',
  code_93: 'A–Z, 0–9, space and - . $ / + %. Other characters make a longer code.',
  codabar: 'Digits and - $ : / . +, optionally between start/stop letters A–D',
  itf: 'An even number of digits'
};

/** Time the preview waits for typing to pause before redrawing. */
const PREVIEW_DELAY_MS = 300;

export interface NewCodeInit {
  format: string;
  code: string;
}

interface Props {
  /** Pre-fill from an existing entry ("Edit copy"). */
  initial?: NewCodeInit;
  onSave: (format: string, code: string, note: string) => Promise<void>;
  onClose: () => void;
}

type Evaluated =
  | { ok: true; format: string; code: string; spec: BarcodeSpec; notice?: string }
  | { ok: false; reason: string };

function evaluate(format: string, kind: ComposeKind, fields: ComposeFields): Evaluated {
  const built = compose(kind, fields[kind]);
  if (!built.ok) return built;
  if (kind === 'gs1') {
    // Stored with the format's symbology identifier, so the entry says it is GS1.
    const code = gs1Prefix(format) + built.text;
    const spec = barcodeSpec(format, code);
    return spec.ok ? { ok: true, format, code, spec: spec.spec } : spec;
  }
  // Digit-only symbologies: spaces are only ever grouping ("5 901234 123457").
  const data = DIGITS_ONLY.has(format) ? built.text.replace(/\s+/g, '') : built.text;
  const cd = withCheckDigit(format, data);
  if (!cd.ok) return cd;
  const spec = barcodeSpec(format, cd.code);
  if (!spec.ok) return spec;
  const notice = built.note ?? (cd.added ? `Check digit ${cd.added} added: ${cd.code}` : undefined);
  return { ok: true, format, code: cd.code, spec: spec.spec, notice };
}

function initialState(initial?: NewCodeInit): { format: string; kind: ComposeKind; fields: ComposeFields } {
  if (!initial) return { format: 'qr_code', kind: 'text', fields: EMPTY_FIELDS };
  const f = normalizeFormat(initial.format);
  const format = (RENDERABLE_FORMATS as readonly string[]).includes(f) ? f : 'qr_code';
  const pre = prefillFor(initial.code, format);
  return { format, kind: pre.kind, fields: { ...EMPTY_FIELDS, [pre.kind]: pre.fields } };
}

function Row({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="compose-row">
      <span class="compose-label">{label}</span>
      {children}
    </label>
  );
}

type InputProps = {
  label: string;
  value: string;
  onValue: (v: string) => void;
  type?: 'text' | 'url' | 'email' | 'tel' | 'date' | 'datetime-local';
  inputMode?: 'numeric' | 'decimal';
  placeholder?: string;
  multiline?: boolean;
  plain?: boolean; // no autocorrect / autocapitalise (addresses, codes)
};

function Input({ label, value, onValue, type = 'text', inputMode, placeholder, multiline, plain }: InputProps) {
  const common = {
    value,
    placeholder,
    inputMode,
    spellcheck: plain ? false : undefined,
    autocapitalize: plain ? ('off' as const) : undefined,
    autocomplete: 'off',
    onInput: (ev: Event) => onValue((ev.target as HTMLInputElement).value)
  };
  return (
    <Row label={label}>
      {multiline ? (
        <textarea rows={4} {...common} />
      ) : (
        // Preact types `type` as a union of per-type attribute sets; ours are all text-like.
        <input {...common} type={type as 'text'} />
      )}
    </Row>
  );
}

/** One entry of a repeatable list (phones, emails): input plus a remove button. */
function ListInput({
  label,
  type,
  value,
  onValue,
  onRemove,
  ariaLabel
}: {
  label: string;
  type: 'tel' | 'email';
  value: string;
  onValue: (v: string) => void;
  onRemove?: () => void;
  /** Name for screen readers (rows after the first have no visible label). */
  ariaLabel: string;
}) {
  return (
    <Row label={label}>
      <span class="compose-list-input">
        <input
          type={type as 'text'}
          value={value}
          aria-label={ariaLabel}
          autocomplete="off"
          spellcheck={false}
          autocapitalize="off"
          onInput={(ev) => onValue((ev.target as HTMLInputElement).value)}
        />
        {onRemove && (
          <button class="compose-remove" title="Remove" aria-label={`Remove ${ariaLabel}`} onClick={(ev) => { ev.preventDefault(); onRemove(); }}>
            ×
          </button>
        )}
      </span>
    </Row>
  );
}

export function NewCode({ initial, onSave, onClose }: Props) {
  const [state] = useState(() => initialState(initial));
  const [format, setFormat] = useState(state.format);
  const [kind, setKind] = useState<ComposeKind>(state.kind);
  const [fields, setFields] = useState<ComposeFields>(state.fields);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  // Key of the last preview that drew successfully: Save needs the shown one.
  const [drawn, setDrawn] = useState<string | null>(null);

  // `kind` is remembered across format changes: leaving QR Code shows the plain
  // data field, and coming back restores the form as it was.
  const kinds = kindsFor(format);
  const forms = kinds.length > 1;
  const activeKind: ComposeKind = kinds.includes(kind) ? kind : 'text';
  const current = useMemo(() => evaluate(format, activeKind, fields), [format, activeKind, fields]);
  const [shown, setShown] = useState<Evaluated>(current);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(current), PREVIEW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [current]);

  const shownKey = shown.ok ? `${shown.format}\n${shown.code}` : null;
  const canSave = !saving && shown === current && shown.ok && drawn === shownKey;

  // Android back / browser back closes this screen instead of leaving the app.
  const closedByBack = useRef(false);
  useEffect(() => {
    history.pushState({ newCode: true }, '');
    const onPop = () => {
      closedByBack.current = true;
      onClose();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed some other way (tab switch): drop the entry we pushed.
      if (!closedByBack.current) history.back();
    };
  }, []);
  const close = () => history.back();

  function patch<K extends ComposeKind>(k: K, p: Partial<ComposeFields[K]>) {
    setFields((f) => ({ ...f, [k]: { ...f[k], ...p } }));
  }

  function changeKind(next: ComposeKind) {
    // Switching a filled-in form to Text shows (and lets you edit) its raw text.
    if (next === 'text' && kind !== 'text') {
      const built = compose(kind, fields[kind]);
      if (built.ok) patch('text', { text: (kind === 'gs1' ? gs1Prefix(format) : '') + built.text });
    }
    setKind(next);
  }

  async function save() {
    if (!canSave || !shown.ok) return;
    setSaving(true);
    try {
      await onSave(shown.format, shown.code, note.trim());
      close();
    } finally {
      setSaving(false);
    }
  }

  const previewEntry = useMemo<ScanEntry | null>(
    () =>
      shown.ok
        ? { id: 'preview', code: shown.code, format: shown.format, timestamp: Date.now(), source: 'manual' }
        : null,
    [shown]
  );

  return (
    <div class="compose">
      <div class="compose-bar">
        <button onClick={close}>← Back</button>
        <h2>{initial ? 'Edit copy' : 'New code'}</h2>
      </div>

      <Row label="Format">
        <select value={format} onChange={(ev) => setFormat((ev.target as HTMLSelectElement).value)}>
          {FORMAT_GROUPS.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.formats.map((f) => (
                <option key={f} value={f}>
                  {formatLabel(f)} ({FORMAT_HINTS[f]})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Row>

      {forms && (
        <Row label="Content">
          <select value={activeKind} onChange={(ev) => changeKind((ev.target as HTMLSelectElement).value as ComposeKind)}>
            {COMPOSE_KINDS.filter((k) => kinds.includes(k.kind)).map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
        </Row>
      )}

      <div class="compose-fields">
        <KindFields kind={activeKind} format={format} fields={fields} patch={patch} />
      </div>

      {!shown.ok && <p class="compose-msg">{shown.reason}</p>}
      {shown.ok && shown.notice && <p class="compose-msg ok">{shown.notice}</p>}

      {shown.ok && previewEntry && (
        <CodeImage
          key={shownKey}
          entry={previewEntry}
          spec={shown.spec}
          hint={`Preview of the ${formatLabel(shown.format)} that will be saved.`}
          onStatus={(ok) => setDrawn(ok ? shownKey : null)}
        />
      )}

      <Input label="Note (optional)" value={note} onValue={setNote} placeholder="e.g. Guest Wi-Fi, shelf B3" />

      <div class="compose-actions">
        <button class="primary" onClick={save} disabled={!canSave}>
          Save to history
        </button>
      </div>
    </div>
  );
}

function KindFields({
  kind,
  format,
  fields,
  patch
}: {
  kind: ComposeKind;
  format: string;
  fields: ComposeFields;
  patch: <K extends ComposeKind>(k: K, p: Partial<ComposeFields[K]>) => void;
}) {
  switch (kind) {
    case 'text': {
      const help = LINEAR_HELP[format];
      if (!help) {
        return (
          <Input label="Text" multiline plain value={fields.text.text} onValue={(text) => patch('text', { text })} />
        );
      }
      return (
        <>
          <Input
            label="Data"
            plain
            inputMode={DIGITS_ONLY.has(format) ? 'numeric' : undefined}
            value={fields.text.text}
            onValue={(text) => patch('text', { text })}
          />
          <p class="compose-help">{help}</p>
        </>
      );
    }
    case 'url':
      return (
        <Input
          label="Web address"
          type="url"
          plain
          placeholder="https://example.com"
          value={fields.url.url}
          onValue={(url) => patch('url', { url })}
        />
      );
    case 'wifi': {
      const w = fields.wifi;
      return (
        <>
          <Input label="Network name" plain value={w.ssid} onValue={(ssid) => patch('wifi', { ssid })} />
          <Row label="Security">
            <select
              value={w.security}
              onChange={(ev) =>
                patch('wifi', { security: (ev.target as HTMLSelectElement).value as typeof w.security })
              }
            >
              <option value="WPA">WPA / WPA2 (also WPA3 mixed)</option>
              <option value="SAE">WPA3 only</option>
              <option value="WEP">WEP</option>
              <option value="nopass">None (open network)</option>
            </select>
          </Row>
          {w.security !== 'nopass' && (
            <Input label="Password" plain value={w.password} onValue={(password) => patch('wifi', { password })} />
          )}
          <label class="compose-check">
            <input
              type="checkbox"
              checked={w.hidden}
              onChange={(ev) => patch('wifi', { hidden: (ev.target as HTMLInputElement).checked })}
            />
            Hidden network
          </label>
        </>
      );
    }
    case 'contact': {
      const c = fields.contact;
      return (
        <>
          <Input label="First name" value={c.first} onValue={(first) => patch('contact', { first })} />
          <Input label="Last name" value={c.last} onValue={(last) => patch('contact', { last })} />
          <Input label="Organisation" value={c.org} onValue={(org) => patch('contact', { org })} />
          <Input label="Job title" value={c.title} onValue={(title) => patch('contact', { title })} />
          {c.phones.map((p, i) => (
            <div class="compose-pair compose-list-row" key={`tel${i}`}>
              <Row label={i ? '' : 'Type'}>
                <select
                  aria-label={`Phone ${i + 1} type`}
                  value={p.type}
                  onChange={(ev) => {
                    const type = (ev.target as HTMLSelectElement).value as PhoneType;
                    patch('contact', { phones: c.phones.map((x, j) => (j === i ? { ...x, type } : x)) });
                  }}
                >
                  <option value="mobile">Mobile</option>
                  <option value="work">Work</option>
                  <option value="home">Home</option>
                  <option value="">Other</option>
                </select>
              </Row>
              <ListInput
                label={i ? '' : 'Phone'}
                ariaLabel={`Phone ${i + 1}`}
                type="tel"
                value={p.number}
                onValue={(number) => patch('contact', { phones: c.phones.map((x, j) => (j === i ? { ...x, number } : x)) })}
                onRemove={c.phones.length > 1 ? () => patch('contact', { phones: c.phones.filter((_, j) => j !== i) }) : undefined}
              />
            </div>
          ))}
          <button class="link-btn compose-add" onClick={() => patch('contact', { phones: [...c.phones, { number: '', type: 'mobile' }] })}>
            + Add phone
          </button>
          {c.emails.map((e, i) => (
            <div class="compose-pair compose-list-row" key={`mail${i}`}>
              <Row label={i ? '' : 'Type'}>
                <select
                  aria-label={`Email ${i + 1} type`}
                  value={e.type}
                  onChange={(ev) => {
                    const type = (ev.target as HTMLSelectElement).value as EmailType;
                    patch('contact', { emails: c.emails.map((x, j) => (j === i ? { ...x, type } : x)) });
                  }}
                >
                  <option value="">—</option>
                  <option value="work">Work</option>
                  <option value="home">Home</option>
                </select>
              </Row>
              <ListInput
                label={i ? '' : 'Email'}
                ariaLabel={`Email ${i + 1}`}
                type="email"
                value={e.address}
                onValue={(address) => patch('contact', { emails: c.emails.map((x, j) => (j === i ? { ...x, address } : x)) })}
                onRemove={c.emails.length > 1 ? () => patch('contact', { emails: c.emails.filter((_, j) => j !== i) }) : undefined}
              />
            </div>
          ))}
          <button class="link-btn compose-add" onClick={() => patch('contact', { emails: [...c.emails, { address: '', type: '' }] })}>
            + Add email
          </button>
          <Input label="Website" type="url" plain value={c.url} onValue={(url) => patch('contact', { url })} />
          <Input label="Address" value={c.address} onValue={(address) => patch('contact', { address })} />
          <Input label="Note" multiline value={c.note} onValue={(note) => patch('contact', { note })} />
        </>
      );
    }
    case 'email': {
      const e = fields.email;
      return (
        <>
          <Input label="To" type="email" plain value={e.to} onValue={(to) => patch('email', { to })} />
          <Input label="Subject" value={e.subject} onValue={(subject) => patch('email', { subject })} />
          <Input label="Message" multiline value={e.body} onValue={(body) => patch('email', { body })} />
        </>
      );
    }
    case 'phone':
      return (
        <Input
          label="Phone number"
          type="tel"
          placeholder="+40 712 345 678"
          value={fields.phone.number}
          onValue={(number) => patch('phone', { number })}
        />
      );
    case 'sms': {
      const s = fields.sms;
      return (
        <>
          <Input label="Phone number" type="tel" value={s.number} onValue={(number) => patch('sms', { number })} />
          <Input label="Message" multiline value={s.message} onValue={(message) => patch('sms', { message })} />
        </>
      );
    }
    case 'chat': {
      const c = fields.chat;
      return (
        <>
          <Row label="App">
            <select
              value={c.app}
              onChange={(ev) => patch('chat', { app: (ev.target as HTMLSelectElement).value as typeof c.app })}
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="telegram">Telegram</option>
              <option value="signal">Signal</option>
            </select>
          </Row>
          <Input
            label={c.app === 'telegram' ? 'Username or phone number' : 'Phone number (with country code)'}
            type={c.app === 'telegram' ? 'text' : 'tel'}
            plain
            placeholder={c.app === 'telegram' ? '@username or +40 712 345 678' : '+40 712 345 678'}
            value={c.target}
            onValue={(target) => patch('chat', { target })}
          />
          {c.app !== 'signal' ? (
            <Input label="Message (optional, pre-filled)" multiline value={c.message} onValue={(message) => patch('chat', { message })} />
          ) : (
            <p class="compose-help">Signal links open a chat; they can't pre-fill a message.</p>
          )}
        </>
      );
    }
    case 'geo': {
      const g = fields.geo;
      return (
        <>
          <Input
            label="Latitude"
            inputMode="decimal"
            plain
            placeholder="44.4268 (or paste “44.4268, 26.1025”)"
            value={g.lat}
            onValue={(lat) => {
              // A pasted "lat, lng" pair (as maps apps copy it) fills both fields.
              const pair = /^\s*([+-]?\d+(?:\.\d+)?)\s*[,;]\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(lat);
              patch('geo', pair ? { lat: pair[1], lng: pair[2] } : { lat });
            }}
          />
          <Input label="Longitude" inputMode="decimal" plain placeholder="26.1025" value={g.lng} onValue={(lng) => patch('geo', { lng })} />
          <Input label="Place name (optional)" value={g.label} onValue={(label) => patch('geo', { label })} />
        </>
      );
    }
    case 'gs1': {
      const g = fields.gs1;
      const set = (v: Partial<ComposeFields['gs1']>) => patch('gs1', v);
      return (
        <>
          <Input label="GTIN (product number)" inputMode="numeric" plain placeholder="e.g. 09501101530003" value={g.gtin} onValue={(gtin) => set({ gtin })} />
          <p class="compose-help">The product's EAN/UPC barcode number (8, 12, 13 or 14 digits). For a pallet or carton label, use the SSCC instead or as well.</p>
          <Input label="Batch / lot (optional)" plain value={g.batch} onValue={(batch) => set({ batch })} />
          <Input label="Expiry date (optional)" type="date" value={g.expiry} onValue={(expiry) => set({ expiry })} />
          <Input label="Serial number (optional)" plain value={g.serial} onValue={(serial) => set({ serial })} />
          <details class="compose-advanced">
            <summary>More fields</summary>
            <Input label="Best before (optional)" type="date" value={g.bestBefore} onValue={(bestBefore) => set({ bestBefore })} />
            <Input label="Production date (optional)" type="date" value={g.production} onValue={(production) => set({ production })} />
            <Input label="Quantity (optional)" inputMode="numeric" plain value={g.quantity} onValue={(quantity) => set({ quantity })} />
            <Input label="SSCC, shipping container (optional)" inputMode="numeric" plain placeholder="18 digits" value={g.sscc} onValue={(sscc) => set({ sscc })} />
          </details>
        </>
      );
    }
    case 'otp': {
      const o = fields.otp;
      const set = (v: Partial<ComposeFields['otp']>) => patch('otp', v);
      return (
        <>
          <p class="compose-msg">
            Anyone who scans this can generate your login codes. Make it only for your own accounts, and keep it private.
          </p>
          <Input label="Service (issuer)" placeholder="e.g. GitHub" value={o.issuer} onValue={(issuer) => set({ issuer })} />
          <Input label="Account" plain placeholder="e.g. you@example.com" value={o.account} onValue={(account) => set({ account })} />
          <Input label="Secret key" plain placeholder="JBSW Y3DP EHPK 3PXP" value={o.secret} onValue={(secret) => set({ secret })} />
          <details class="compose-advanced">
            <summary>Advanced (only if the service says so)</summary>
            <Row label="Type">
              <select value={o.type} onChange={(ev) => set({ type: (ev.target as HTMLSelectElement).value as typeof o.type })}>
                <option value="totp">Time-based (TOTP, almost all services)</option>
                <option value="hotp">Counter-based (HOTP)</option>
              </select>
            </Row>
            <Row label="Algorithm">
              <select value={o.algorithm} onChange={(ev) => set({ algorithm: (ev.target as HTMLSelectElement).value as typeof o.algorithm })}>
                <option value="SHA1">SHA1 (default)</option>
                <option value="SHA256">SHA256</option>
                <option value="SHA512">SHA512</option>
              </select>
            </Row>
            <Row label="Digits">
              <select value={o.digits} onChange={(ev) => set({ digits: (ev.target as HTMLSelectElement).value as typeof o.digits })}>
                <option value="6">6 (default)</option>
                <option value="7">7</option>
                <option value="8">8</option>
              </select>
            </Row>
            {o.type === 'totp' ? (
              <Input label="Period in seconds" inputMode="numeric" plain value={o.period} onValue={(period) => set({ period })} />
            ) : (
              <Input label="Counter" inputMode="numeric" plain value={o.counter} onValue={(counter) => set({ counter })} />
            )}
          </details>
        </>
      );
    }
    case 'sepa': {
      const p = fields.sepa;
      const set = (v: Partial<ComposeFields['sepa']>) => patch('sepa', v);
      return (
        <>
          <Input label="Pay to (name)" value={p.name} onValue={(name) => set({ name })} />
          <Input label="IBAN" plain placeholder="DE89 3704 0044 0532 0130 00" value={p.iban} onValue={(iban) => set({ iban })} />
          <Input label="BIC (optional)" plain value={p.bic} onValue={(bic) => set({ bic })} />
          <Input label="Amount in EUR (optional)" inputMode="decimal" plain placeholder="payer fills in" value={p.amount} onValue={(amount) => set({ amount })} />
          <Input label="Reference or message (optional)" value={p.reference} onValue={(reference) => set({ reference })} />
          <p class="compose-help">
            Banking apps in many euro countries scan this to fill in a transfer. An RF creditor reference is sent as a structured reference; anything else as a message.
          </p>
        </>
      );
    }
    case 'swissqr': {
      const b = fields.swissqr;
      const set = (p: Partial<ComposeFields['swissqr']>) => patch('swissqr', p);
      return (
        <>
          <Input label="Account (IBAN)" plain placeholder="CH44 3199 9123 0008 8901 2" value={b.iban} onValue={(iban) => set({ iban })} />
          <p class="compose-section">Payable to</p>
          <Input label="Name" value={b.name} onValue={(name) => set({ name })} />
          <div class="compose-pair">
            <Input label="Street" value={b.street} onValue={(street) => set({ street })} />
            <Input label="No." value={b.building} onValue={(building) => set({ building })} />
          </div>
          <div class="compose-pair narrow-first">
            <Input label="Postcode" value={b.postcode} onValue={(postcode) => set({ postcode })} />
            <Input label="Town" value={b.town} onValue={(town) => set({ town })} />
          </div>
          <Input label="Country (2 letters)" plain value={b.country} onValue={(country) => set({ country })} />
          <p class="compose-section">Payment</p>
          <div class="compose-pair" style={{ gridTemplateColumns: '2fr 1fr' }}>
            <Input label="Amount (optional)" inputMode="decimal" plain placeholder="payer fills in" value={b.amount} onValue={(amount) => set({ amount })} />
            <Row label="Currency">
              <select value={b.currency} onChange={(ev) => set({ currency: (ev.target as HTMLSelectElement).value as 'CHF' | 'EUR' })}>
                <option value="CHF">CHF</option>
                <option value="EUR">EUR</option>
              </select>
            </Row>
          </div>
          <Input label="Reference (optional)" plain value={b.reference} onValue={(reference) => set({ reference })} />
          <p class="compose-help">
            A QR-IBAN needs a 27-digit QR reference (26 digits: the check digit is added). Other IBANs take an RF creditor reference, or none.
          </p>
          <Input label="Additional information (optional)" value={b.message} onValue={(message) => set({ message })} />
          <p class="compose-section">Payable by (optional)</p>
          <Input label="Name" value={b.debtorName} onValue={(debtorName) => set({ debtorName })} />
          <div class="compose-pair">
            <Input label="Street" value={b.debtorStreet} onValue={(debtorStreet) => set({ debtorStreet })} />
            <Input label="No." value={b.debtorBuilding} onValue={(debtorBuilding) => set({ debtorBuilding })} />
          </div>
          <div class="compose-pair narrow-first">
            <Input label="Postcode" value={b.debtorPostcode} onValue={(debtorPostcode) => set({ debtorPostcode })} />
            <Input label="Town" value={b.debtorTown} onValue={(debtorTown) => set({ debtorTown })} />
          </div>
          <Input label="Country (2 letters)" plain value={b.debtorCountry} onValue={(debtorCountry) => set({ debtorCountry })} />
        </>
      );
    }
    case 'calendar': {
      const c = fields.calendar;
      const type = c.allDay ? 'date' : 'datetime-local';
      return (
        <>
          <Input label="Title" value={c.summary} onValue={(summary) => patch('calendar', { summary })} />
          <label class="compose-check">
            <input
              type="checkbox"
              checked={c.allDay}
              onChange={(ev) => {
                const allDay = (ev.target as HTMLInputElement).checked;
                // Keep the dates when switching input type (a date input drops a time).
                const conv = (v: string, time: string) => (!v ? v : allDay ? v.slice(0, 10) : `${v.slice(0, 10)}T${time}`);
                patch('calendar', { allDay, start: conv(c.start, '09:00'), end: conv(c.end, '10:00') });
              }}
            />
            All day
          </label>
          <Input label="Starts" type={type} value={c.start} onValue={(start) => patch('calendar', { start })} />
          <Input label={c.allDay ? 'Last day (optional)' : 'Ends (optional)'} type={type} value={c.end} onValue={(end) => patch('calendar', { end })} />
          <Input label="Location" value={c.location} onValue={(location) => patch('calendar', { location })} />
          <Input label="Description" multiline value={c.description} onValue={(description) => patch('calendar', { description })} />
        </>
      );
    }
  }
}
