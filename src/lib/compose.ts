// Build a code's text from form fields: the inverse of parse.ts, for the New
// code screen. Every builder's output must parse back (parsePayload) into the
// same kind with the same fields; compose.test.ts checks exactly that.
// Pure: no DOM. Dates are built from their typed components in local time.

import { escapeICalText, formatICalUTC, parsePayload, vCardTypeParam, type ChatApp, type Parsed } from './parse';
import { buildSwissQr, swissQrFieldsFrom, EMPTY_SWISS_QR, type SwissQrFields } from './swiss-qr';
import { buildSepa, sepaFieldsFrom, EMPTY_SEPA, type SepaFields } from './sepa';
import { buildGs1, gs1FieldsFrom, readGs1, toAiSyntax, EMPTY_GS1, type Gs1Fields } from './gs1';

/** Content kinds the New code screen offers a form for. */
export type ComposeKind =
  | 'text'
  | 'url'
  | 'wifi'
  | 'contact'
  | 'email'
  | 'phone'
  | 'sms'
  | 'chat'
  | 'geo'
  | 'calendar'
  | 'sepa'
  | 'swissqr'
  | 'otp'
  | 'gs1';

/** Labels, with what scanning each one lets a phone do. */
export const COMPOSE_KINDS: { kind: ComposeKind; label: string }[] = [
  { kind: 'text', label: 'Text (shown as text)' },
  { kind: 'url', label: 'Link (opens a website)' },
  { kind: 'wifi', label: 'Wi-Fi (joins a network)' },
  { kind: 'contact', label: 'Contact (saves a contact card)' },
  { kind: 'email', label: 'Email (starts an email)' },
  { kind: 'phone', label: 'Phone (calls a number)' },
  { kind: 'sms', label: 'SMS (starts a text message)' },
  { kind: 'chat', label: 'Chat (WhatsApp, Telegram, Signal)' },
  { kind: 'geo', label: 'Location (opens a map)' },
  { kind: 'calendar', label: 'Event (adds to a calendar)' },
  { kind: 'sepa', label: 'SEPA payment (EU bank transfer in EUR)' },
  { kind: 'swissqr', label: 'Swiss QR-bill (payment slip)' },
  { kind: 'otp', label: '2FA setup (adds to an authenticator app)' },
  { kind: 'gs1', label: 'GS1 product data (GTIN, batch, expiry…)' }
];

/**
 * The content forms a format offers. Phone camera apps act on Wi-Fi, contacts,
 * payments etc. only in QR codes (and the QR-bill standard requires one), so
 * those are QR-only. GS1 product data lives in GS1 DataMatrix and GS1-128
 * (Code 128); GS1 itself recommends Digital Link URLs rather than element
 * strings in QR codes. Everything else takes its data as text.
 */
export function kindsFor(format: string): ComposeKind[] {
  if (format === 'qr_code') return COMPOSE_KINDS.map((k) => k.kind).filter((k) => k !== 'gs1');
  if (format === 'data_matrix' || format === 'code_128') return ['text', 'gs1'];
  return ['text'];
}

export type PhoneType = 'mobile' | 'work' | 'home' | '';
export type EmailType = 'work' | 'home' | '';

/** All form fields, by kind. Strings as typed (checkboxes are booleans). */
export interface ComposeFields {
  text: { text: string };
  url: { url: string };
  /** WPA covers WPA/WPA2 and WPA2/WPA3 mixed networks; SAE is WPA3-only. */
  wifi: { ssid: string; security: 'WPA' | 'SAE' | 'WEP' | 'nopass'; password: string; hidden: boolean };
  contact: {
    first: string;
    last: string;
    org: string;
    title: string;
    phones: { number: string; type: PhoneType }[];
    emails: { address: string; type: EmailType }[];
    url: string;
    address: string;
    note: string;
  };
  email: { to: string; subject: string; body: string };
  phone: { number: string };
  sms: { number: string; message: string };
  /** `target`: phone number, or (Telegram) a username. Signal links carry no message. */
  chat: { app: ChatApp; target: string; message: string };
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
  sepa: SepaFields;
  swissqr: SwissQrFields;
  otp: {
    issuer: string;
    account: string;
    /** Base32, as services show it (spaces and lower case allowed). */
    secret: string;
    type: 'totp' | 'hotp';
    algorithm: 'SHA1' | 'SHA256' | 'SHA512';
    digits: '6' | '7' | '8';
    period: string;
    counter: string;
  };
  gs1: Gs1Fields;
}

export const EMPTY_FIELDS: ComposeFields = {
  text: { text: '' },
  url: { url: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  contact: {
    first: '',
    last: '',
    org: '',
    title: '',
    phones: [{ number: '', type: 'mobile' }],
    emails: [{ address: '', type: '' }],
    url: '',
    address: '',
    note: ''
  },
  email: { to: '', subject: '', body: '' },
  phone: { number: '' },
  sms: { number: '', message: '' },
  chat: { app: 'whatsapp', target: '', message: '' },
  geo: { lat: '', lng: '', label: '' },
  calendar: { summary: '', allDay: false, start: '', end: '', location: '', description: '' },
  sepa: EMPTY_SEPA,
  swissqr: EMPTY_SWISS_QR,
  otp: { issuer: '', account: '', secret: '', type: 'totp', algorithm: 'SHA1', digits: '6', period: '30', counter: '0' },
  gs1: EMPTY_GS1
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
  const phones = f.phones.map((p) => ({ ...p, number: p.number.trim() })).filter((p) => p.number);
  const emails = f.emails.map((e) => ({ ...e, address: e.address.trim() })).filter((e) => e.address);
  if (!name && !org) return fail('Enter a name or an organisation');
  for (const p of phones) if (!cleanPhone(p.number)) return fail(`Not a valid phone number: ${p.number}`);
  for (const e of emails) if (!EMAIL.test(e.address)) return fail(`Not a valid email address: ${e.address}`);

  // vCard 3.0: the format phones' contact apps all read. N and FN are both
  // required by the spec; an organisation-only card uses the org as FN.
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
  lines.push(`N:${escapeICalText(last)};${escapeICalText(first)};;;`);
  lines.push(`FN:${escapeICalText(name || org)}`);
  if (org) lines.push(`ORG:${escapeICalText(org)}`);
  if (f.title.trim()) lines.push(`TITLE:${escapeICalText(f.title.trim())}`);
  for (const p of phones) lines.push(`TEL${vCardTypeParam(p.type)}:${p.number}`);
  for (const e of emails) lines.push(`EMAIL${vCardTypeParam(e.type)}:${e.address}`);
  if (f.url.trim()) lines.push(`URL:${escapeICalText(f.url.trim())}`);
  if (f.address.trim()) lines.push(`ADR:;;${escapeICalText(f.address.trim())};;;;`);
  if (f.note.trim()) lines.push(`NOTE:${escapeICalText(f.note.trim())}`);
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

/** International number as digits only (no +), or a reason. */
function internationalDigits(s: string): { digits: string } | { reason: string } {
  const n = cleanPhone(s.trim().replace(/^00/, '+'));
  if (!n || !/^\+\d{6,15}$/.test(n)) {
    return { reason: 'Enter the number in international format: + and the country code, e.g. +40 712 345 678' };
  }
  return { digits: n.slice(1) };
}

function buildChat(f: ComposeFields['chat']): ComposeResult {
  const target = f.target.trim();
  if (!target) return fail(f.app === 'telegram' ? 'Enter the username or phone number' : 'Enter the phone number');
  const text = f.message ? `?text=${encodeURIComponent(f.message)}` : '';
  if (f.app === 'telegram' && !/^[+0]/.test(target)) {
    const user = target.replace(/^@/, '');
    if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(user)) {
      return fail('Telegram usernames are 5-32 letters, digits or _, starting with a letter');
    }
    return ok(`https://t.me/${user}${text}`);
  }
  const num = internationalDigits(target);
  if ('reason' in num) return fail(num.reason);
  switch (f.app) {
    case 'whatsapp':
      return ok(`https://wa.me/${num.digits}${text}`);
    case 'telegram':
      return ok(`https://t.me/+${num.digits}${text}`);
    case 'signal':
      // Signal's links can't carry a message.
      return ok(`https://signal.me/#p/+${num.digits}`);
  }
}

/** Base32 secret as an authenticator expects it: upper case, no spaces or padding. */
export function cleanBase32(s: string): string {
  return s.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
}

// otpauth:// "Key Uri Format" (Google Authenticator's, read by every
// authenticator app). Defaults (SHA1, 6 digits, 30 s) are left out, as most
// services do, since some apps ignore or mishandle the parameters.
function buildOtp(f: ComposeFields['otp']): ComposeResult {
  const issuer = f.issuer.trim();
  const account = f.account.trim();
  if (!account) return fail('Enter the account name (e.g. your email address)');
  if (issuer.includes(':') || account.includes(':')) return fail('Issuer and account cannot contain ":"');
  const secret = cleanBase32(f.secret);
  if (!secret) return fail('Enter the secret key');
  if (!/^[A-Z2-7]+$/.test(secret)) return fail('The secret key must be base32: letters A-Z and digits 2-7');
  if (secret.length < 16) return fail('The secret key is too short (at least 16 characters)');
  const label = (issuer ? `${encodeURIComponent(issuer)}:` : '') + encodeURIComponent(account);
  const params = [`secret=${secret}`];
  if (issuer) params.push(`issuer=${encodeURIComponent(issuer)}`);
  if (f.algorithm !== 'SHA1') params.push(`algorithm=${f.algorithm}`);
  if (f.digits !== '6') params.push(`digits=${f.digits}`);
  if (f.type === 'totp') {
    const period = f.period.trim() || '30';
    if (!/^\d{1,4}$/.test(period) || Number(period) < 1) return fail('Period must be a number of seconds');
    if (period !== '30') params.push(`period=${Number(period)}`);
  } else {
    const counter = f.counter.trim() || '0';
    if (!/^\d{1,19}$/.test(counter)) return fail('Counter must be a whole number');
    params.push(`counter=${counter}`);
  }
  return ok(`otpauth://${f.type}/${label}?${params.join('&')}`);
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
    case 'chat':
      return buildChat(f);
    case 'geo':
      return buildGeo(f);
    case 'calendar':
      return buildCalendar(f);
    case 'sepa':
      return buildSepa(f);
    case 'otp':
      return buildOtp(f);
    case 'gs1':
      // The element string only: the New code screen puts the format's
      // symbology identifier (]d2 / ]C1) in front.
      return buildGs1(f);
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
      const security = t === 'WPA' || t === 'SAE' || t === 'WEP' ? t : t === 'NOPASS' ? 'nopass' : null;
      if (!security) return null; // e.g. WPA2-EAP: keep the exact type as text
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
    case 'otp': {
      const type = p.otpType === 'hotp' ? 'hotp' : p.otpType === 'totp' ? 'totp' : null;
      const algorithm = (p.algorithm ?? 'SHA1').toUpperCase();
      const digits = p.digits ?? '6';
      if (!type || !p.secret || !p.account) return null;
      if (algorithm !== 'SHA1' && algorithm !== 'SHA256' && algorithm !== 'SHA512') return null;
      if (digits !== '6' && digits !== '7' && digits !== '8') return null;
      return {
        kind: 'otp',
        fields: {
          issuer: p.issuer ?? '',
          account: p.account,
          secret: p.secret,
          type,
          algorithm,
          digits,
          period: p.period ?? '30',
          counter: p.counter ?? '0'
        }
      };
    }
    case 'contact':
      return contactForm(p.raw);
    case 'chat':
      return { kind: 'chat', fields: { app: p.app, target: p.target, message: p.message ?? '' } };
    case 'geo':
      return { kind: 'geo', fields: { lat: String(p.lat), lng: String(p.lng), label: p.label ?? '' } };
    default:
      // Events can carry far more than the form holds (recurrence, alarms,
      // time zones…), so they are edited as text.
      return null;
  }
}

/** Fill in the defaults a URI may or may not spell out, so both forms compare equal. */
function withDefaults(p: Parsed): Parsed {
  if (p.kind !== 'otp') return p;
  return {
    ...p,
    algorithm: (p.algorithm ?? 'SHA1').toUpperCase(),
    digits: p.digits ?? '6',
    period: p.otpType === 'totp' ? (p.period ?? '30') : p.period,
    counter: p.otpType === 'hotp' ? (p.counter ?? '0') : p.counter
  };
}

const VCARD_PROPS = new Set(['BEGIN', 'END', 'VERSION', 'N', 'FN', 'ORG', 'TITLE', 'TEL', 'EMAIL', 'URL', 'ADR', 'NOTE']);

/**
 * The contact form for a vCard, only when the card holds nothing the form
 * can't: no other properties (photo, birthday…), one each of ORG / TITLE /
 * URL / ADR / NOTE, a plain family;given name and a street-only address.
 * (MeCards and anything else open as text.) prefillFor then also checks that
 * the rebuilt card parses to the same content.
 */
function contactForm(raw: string): Prefill | null {
  if (!/^BEGIN:VCARD/i.test(raw.trim())) return null;
  const lines = raw.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => l.trim());
  const seen = new Map<string, string[]>();
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx < 0) return null;
    const namePart = line.slice(0, idx);
    const prop = namePart.split(';')[0].toUpperCase();
    if (!VCARD_PROPS.has(prop)) return null;
    if (!['TEL', 'EMAIL'].includes(prop) && namePart.includes(';')) return null; // e.g. charset/encoding params
    seen.set(prop, [...(seen.get(prop) ?? []), line.slice(idx + 1)]);
  }
  for (const p of ['N', 'FN', 'ORG', 'TITLE', 'URL', 'ADR', 'NOTE']) if ((seen.get(p)?.length ?? 0) > 1) return null;
  const parsed = parsePayload(raw);
  if (parsed.kind !== 'contact') return null;

  // Split on unescaped ';' only.
  const parts = (v: string) => v.split(/(?<!\\);/).map((s) => s.replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, '\n'));
  const [last = '', first = '', ...rest] = parts(seen.get('N')?.[0] ?? '');
  if (rest.some(Boolean)) return null; // middle names, prefixes, suffixes
  const adr = seen.get('ADR')?.[0];
  if (adr !== undefined) {
    const a = parts(adr);
    if (a.some((v, i) => i !== 2 && v)) return null; // structured address: keep as text
  }
  if (seen.has('ORG') && parts(seen.get('ORG')![0]).length > 1) return null; // org units

  return {
    kind: 'contact',
    fields: {
      first,
      last,
      org: parsed.org ?? '',
      title: parsed.title ?? '',
      phones: parsed.phones.map((number, i) => ({ number, type: (parsed.phoneTypes?.[i] ?? '') as PhoneType })),
      emails: parsed.emails.map((address, i) => ({ address, type: (parsed.emailTypes?.[i] ?? '') as EmailType })),
      url: parsed.url ?? '',
      address: parsed.address ?? '',
      note: parsed.note ?? ''
    }
  };
}

function sameContent(a: Parsed, b: Parsed): boolean {
  const { raw: _a, ...restA } = withDefaults(a);
  const { raw: _b, ...restB } = withDefaults(b);
  return JSON.stringify(restA) === JSON.stringify(restB);
}

/**
 * For "Duplicate & edit": the form (kind + fields) that rebuilds an existing
 * code, if the rebuilt code parses to exactly the same content. Anything else
 * opens as Text, which keeps the code byte for byte.
 */
export function prefillFor(code: string, format = 'qr_code'): Prefill {
  const pre = prefillAny(code);
  return kindsFor(format).includes(pre.kind) ? pre : { kind: 'text', fields: { text: code } };
}

function prefillAny(code: string): Prefill {
  const gs1 = readGs1(code);
  if (gs1?.marked) {
    // Same data in any order (the form puts fixed-length fields first).
    const fields = gs1FieldsFrom(gs1.elements);
    const rebuilt = fields && buildGs1(fields);
    const key = (els: { ai: string; value: string }[]) => toAiSyntax([...els].sort((a, b) => a.ai.localeCompare(b.ai)));
    const again = rebuilt?.ok ? readGs1(']d2' + rebuilt.text) : null;
    if (fields && again && key(again.elements) === key(gs1.elements)) return { kind: 'gs1', fields };
    return { kind: 'text', fields: { text: code } };
  }
  const parsed = parsePayload(code);
  if (parsed.kind === 'swissqr' || parsed.kind === 'sepa') {
    // Payment data: only use the form when it rebuilds the payload line for
    // line (line endings aside), not merely the same displayed fields.
    const lines = (t: string) => t.trim().split(/\r?\n/).join('\n');
    const fields = parsed.kind === 'sepa' ? sepaFieldsFrom(code) : swissQrFieldsFrom(code);
    const rebuilt = fields && compose(parsed.kind, fields as never);
    if (fields && rebuilt?.ok && lines(rebuilt.text) === lines(code)) {
      return { kind: parsed.kind, fields };
    }
    return { kind: 'text', fields: { text: code } };
  }
  const form = formFor(parsed);
  if (form) {
    const rebuilt = compose(form.kind, form.fields);
    if (rebuilt.ok && sameContent(parsePayload(rebuilt.text), parsed)) return form;
  }
  return { kind: 'text', fields: { text: code } };
}
