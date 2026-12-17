// Build a code's text from form fields: the inverse of parse.ts, for the New
// code screen. Every builder's output must parse back (parsePayload) into the
// same kind with the same fields; compose.test.ts checks exactly that.
// Pure: no DOM. Dates are built from their typed components in local time.

import { escapeICalText, formatICalUTC, parsePayload, type Parsed } from './parse';
import { buildSwissQr, swissQrFieldsFrom, EMPTY_SWISS_QR, type SwissQrFields } from './swiss-qr';

/** Content kinds the New code screen offers a form for. */
export type ComposeKind =
  | 'text'
  | 'url'
  | 'wifi'
  | 'contact'
  | 'email'
  | 'phone'
  | 'sms'
  | 'geo'
  | 'calendar'
  | 'swissqr';

/** Labels, with what scanning each one lets a phone do. */
export const COMPOSE_KINDS: { kind: ComposeKind; label: string }[] = [
  { kind: 'text', label: 'Text (shown as text)' },
  { kind: 'url', label: 'Link (opens a website)' },
  { kind: 'wifi', label: 'Wi-Fi (joins a network)' },
  { kind: 'contact', label: 'Contact (saves a contact card)' },
  { kind: 'email', label: 'Email (starts an email)' },
  { kind: 'phone', label: 'Phone (calls a number)' },
  { kind: 'sms', label: 'SMS (starts a text message)' },
  { kind: 'geo', label: 'Location (opens a map)' },
  { kind: 'calendar', label: 'Event (adds to a calendar)' },
  { kind: 'swissqr', label: 'Swiss QR-bill (payment slip)' }
];

/**
 * Content forms are for QR codes only: phones' camera apps offer "join
 * network", "add contact", payment etc. for QR codes, not for Aztec, Data
 * Matrix or PDF417, and the Swiss QR-bill standard requires a QR code. Any
 * other format takes its data as text.
 */
export function hasContentForms(format: string): boolean {
  return format === 'qr_code';
}

/** All form fields, by kind. Strings as typed (checkboxes are booleans). */
export interface ComposeFields {
  text: { text: string };
  url: { url: string };
  wifi: { ssid: string; security: 'WPA' | 'WEP' | 'nopass'; password: string; hidden: boolean };
  contact: {
    first: string;
    last: string;
    org: string;
    title: string;
    phone: string;
    email: string;
    url: string;
    address: string;
  };
  email: { to: string; subject: string; body: string };
  phone: { number: string };
  sms: { number: string; message: string };
  geo: { lat: string; lng: string; label: string };
  /** `start`/`end` are `YYYY-MM-DDTHH:MM` (date-time inputs) or `YYYY-MM-DD` when allDay. */
  calendar: {
    summary: string;
    allDay: boolean;
    start: string;
    end: string;
    location: string;
    description: string;
  };
  swissqr: SwissQrFields;
}

export const EMPTY_FIELDS: ComposeFields = {
  text: { text: '' },
  url: { url: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  contact: { first: '', last: '', org: '', title: '', phone: '', email: '', url: '', address: '' },
  email: { to: '', subject: '', body: '' },
  phone: { number: '' },
  sms: { number: '', message: '' },
  geo: { lat: '', lng: '', label: '' },
  calendar: { summary: '', allDay: false, start: '', end: '', location: '', description: '' },
  swissqr: EMPTY_SWISS_QR
};

/** `note`: something the builder did for you, worth showing (e.g. a check digit added). */
export type ComposeResult = { ok: true; text: string; note?: string } | { ok: false; reason: string };

const ok = (text: string): ComposeResult => ({ ok: true, text });
const fail = (reason: string): ComposeResult => ({ ok: false, reason });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Phone number as dialled: separators dropped, + * # kept. Null if not a number. */
export function cleanPhone(s: string): string | null {
  const n = s.replace(/[\s\-().]/g, '');
  return /^\+?[0-9*#]+$/.test(n) ? n : null;
}

// MeCard / Wi-Fi escaping: backslash before \ ; , : "
function escapeMeCard(s: string): string {
  return s.replace(/([\\;,:"])/g, '\\$1');
}

function buildWifi(f: ComposeFields['wifi']): ComposeResult {
  if (!f.ssid) return fail('Enter the network name');
  if (f.security !== 'nopass' && !f.password) return fail('Enter the password, or pick "None"');
  let out = `WIFI:T:${f.security};S:${escapeMeCard(f.ssid)};`;
  if (f.security !== 'nopass') out += `P:${escapeMeCard(f.password)};`;
  if (f.hidden) out += 'H:true;';
  return ok(out + ';');
}

function buildUrl(f: ComposeFields['url']): ComposeResult {
  const raw = f.url.trim();
  if (!raw) return fail('Enter a web address');
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return fail('Not a valid web address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail('Links must start with http:// or https:// (use Text for anything else)');
  }
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') {
    return fail('Not a valid web address');
  }
  return ok(withScheme);
}

function buildContact(f: ComposeFields['contact']): ComposeResult {
  const first = f.first.trim();
  const last = f.last.trim();
  const name = [first, last].filter(Boolean).join(' ');
  const org = f.org.trim();
  const phone = f.phone.trim();
  const email = f.email.trim();
  if (!name && !org) return fail('Enter a name or an organisation');
  if (phone && !cleanPhone(phone)) return fail('Not a valid phone number');
  if (email && !EMAIL.test(email)) return fail('Not a valid email address');

  // vCard 3.0: the format phones' contact apps all read. N and FN are both
  // required by the spec; an organisation-only card uses the org as FN.
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
  lines.push(`N:${escapeICalText(last)};${escapeICalText(first)};;;`);
  lines.push(`FN:${escapeICalText(name || org)}`);
  if (org) lines.push(`ORG:${escapeICalText(org)}`);
  if (f.title.trim()) lines.push(`TITLE:${escapeICalText(f.title.trim())}`);
  if (phone) lines.push(`TEL:${phone}`);
  if (email) lines.push(`EMAIL:${email}`);
  if (f.url.trim()) lines.push(`URL:${escapeICalText(f.url.trim())}`);
  if (f.address.trim()) lines.push(`ADR:;;${escapeICalText(f.address.trim())};;;;`);
  lines.push('END:VCARD');
  return ok(lines.join('\r\n'));
}

function buildEmail(f: ComposeFields['email']): ComposeResult {
  const to = f.to.trim();
  if (!EMAIL.test(to)) return fail(to ? 'Not a valid email address' : 'Enter the email address');
  const params: string[] = [];
  if (f.subject) params.push(`subject=${encodeURIComponent(f.subject)}`);
  if (f.body) params.push(`body=${encodeURIComponent(f.body)}`);
  return ok(`mailto:${to}${params.length ? `?${params.join('&')}` : ''}`);
}

function buildPhone(f: ComposeFields['phone']): ComposeResult {
  if (!f.number.trim()) return fail('Enter the phone number');
  const n = cleanPhone(f.number);
  return n ? ok(`tel:${n}`) : fail('Not a valid phone number');
}

function buildSms(f: ComposeFields['sms']): ComposeResult {
  if (!f.number.trim()) return fail('Enter the phone number');
  const n = cleanPhone(f.number);
  if (!n) return fail('Not a valid phone number');
  // SMSTO:number:message, the form scanner apps (ZXing and friends) produce and read.
  return ok(f.message ? `SMSTO:${n}:${f.message}` : `SMSTO:${n}`);
}

const DECIMAL = /^[+-]?\d+(\.\d+)?$/;

function buildGeo(f: ComposeFields['geo']): ComposeResult {
  const lat = f.lat.trim().replace(',', '.');
  const lng = f.lng.trim().replace(',', '.');
  if (!lat || !lng) return fail('Enter latitude and longitude');
  if (!DECIMAL.test(lat) || Math.abs(Number(lat)) > 90) return fail('Latitude must be between -90 and 90');
  if (!DECIMAL.test(lng) || Math.abs(Number(lng)) > 180) return fail('Longitude must be between -180 and 180');
  const label = f.label.trim();
  return ok(`geo:${Number(lat)},${Number(lng)}${label ? `?q=${encodeURIComponent(label)}` : ''}`);
}

/** `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM[:SS]` → local Date, or null. */
export function parseLocalDateTime(v: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildCalendar(f: ComposeFields['calendar']): ComposeResult {
  const summary = f.summary.trim();
  if (!summary) return fail('Enter the event title');
  // Only the date part counts for all-day events, whichever input it came from.
  const pick = (v: string) => (f.allDay ? v.slice(0, 10) : v);
  const start = parseLocalDateTime(pick(f.start));
  if (!start) return fail('Pick when the event starts');
  let end: Date | null = null;
  if (f.end) {
    end = parseLocalDateTime(pick(f.end));
    if (!end) return fail('Not a valid end');
    if (f.allDay) {
      // DTEND of an all-day event is exclusive: the day after the last day.
      end = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
      if (end <= start) return fail('The event must end on or after its first day');
    } else if (end <= start) {
      return fail('The event must end after it starts');
    }
  }
  // A bare VEVENT, as QR event generators write it: shorter than a full
  // VCALENDAR, and what scanner apps expect. Timed events are stored in UTC
  // so the time is right wherever the code is scanned.
  const date = (d: Date) =>
    f.allDay ? `;VALUE=DATE:${formatICalUTC(d, true)}` : `:${formatICalUTC(d, false)}`;
  const lines = ['BEGIN:VEVENT', `SUMMARY:${escapeICalText(summary)}`, `DTSTART${date(start)}`];
  if (end) lines.push(`DTEND${date(end)}`);
  if (f.location.trim()) lines.push(`LOCATION:${escapeICalText(f.location.trim())}`);
  if (f.description.trim()) lines.push(`DESCRIPTION:${escapeICalText(f.description.trim())}`);
  lines.push('END:VEVENT');
  return ok(lines.join('\r\n'));
}

function buildText(f: ComposeFields['text']): ComposeResult {
  return f.text.trim() ? ok(f.text) : fail('Enter the text to encode');
}

/** Build the code text for `kind` from its fields. */
export function compose<K extends ComposeKind>(kind: K, fields: ComposeFields[K]): ComposeResult {
  const f = fields as never;
  switch (kind) {
    case 'text':
      return buildText(f);
    case 'url':
      return buildUrl(f);
    case 'wifi':
      return buildWifi(f);
    case 'contact':
      return buildContact(f);
    case 'email':
      return buildEmail(f);
    case 'phone':
      return buildPhone(f);
    case 'sms':
      return buildSms(f);
    case 'geo':
      return buildGeo(f);
    case 'calendar':
      return buildCalendar(f);
    case 'swissqr':
      return buildSwissQr(f);
    default:
      return fail('Unknown content type');
  }
}

type Prefill = { kind: ComposeKind; fields: ComposeFields[ComposeKind] };

/** The form that would rebuild parsed content, before checking it is lossless. */
function formFor(p: Parsed): Prefill | null {
  switch (p.kind) {
    case 'url':
      return { kind: 'url', fields: { url: p.raw } };
    case 'wifi': {
      const t = p.security.toUpperCase();
      const security = t === 'WPA' || t === 'WEP' ? t : t === 'NOPASS' ? 'nopass' : null;
      if (!security) return null; // e.g. SAE: keep the exact type as text
      return { kind: 'wifi', fields: { ssid: p.ssid, security, password: p.password ?? '', hidden: p.hidden } };
    }
    case 'email': {
      // mailto: may carry cc/bcc, which the form has no field for.
      const query = p.raw.split('?')[1];
      if (query && [...new URLSearchParams(query).keys()].some((k) => k !== 'subject' && k !== 'body')) {
        return null;
      }
      return { kind: 'email', fields: { to: p.to, subject: p.subject ?? '', body: p.body ?? '' } };
    }
    case 'phone':
      return { kind: 'phone', fields: { number: p.number } };
    case 'sms':
      return { kind: 'sms', fields: { number: p.number, message: p.message ?? '' } };
    case 'geo':
      return { kind: 'geo', fields: { lat: String(p.lat), lng: String(p.lng), label: p.label ?? '' } };
    default:
      // Contacts and events can carry far more than the form holds (several
      // numbers, notes, recurrence…), so they are edited as text.
      return null;
  }
}

function sameContent(a: Parsed, b: Parsed): boolean {
  const { raw: _a, ...restA } = a;
  const { raw: _b, ...restB } = b;
  return JSON.stringify(restA) === JSON.stringify(restB);
}

/**
 * For "Duplicate & edit": the form (kind + fields) that rebuilds an existing
 * code, if the rebuilt code parses to exactly the same content. Anything else
 * opens as Text, which keeps the code byte for byte.
 */
export function prefillFor(code: string): Prefill {
  const parsed = parsePayload(code);
  if (parsed.kind === 'swissqr') {
    // A bill is payment data: only use the form when it rebuilds the payload
    // line for line (line endings aside), not merely the same displayed fields.
    const fields = swissQrFieldsFrom(code);
    const rebuilt = fields && buildSwissQr(fields);
    const lines = (t: string) => t.trim().split(/\r?\n/).join('\n');
    if (fields && rebuilt?.ok && lines(rebuilt.text) === lines(code)) return { kind: 'swissqr', fields };
    return { kind: 'text', fields: { text: code } };
  }
  const form = formFor(parsed);
  if (form) {
    const rebuilt = compose(form.kind, form.fields);
    if (rebuilt.ok && sameContent(parsePayload(rebuilt.text), parsed)) return form;
  }
  return { kind: 'text', fields: { text: code } };
}
