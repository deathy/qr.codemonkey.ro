import { describe, it, expect } from 'vitest';
import { BarcodeFormat, DecodeHintType, MultiFormatReader } from '@zxing/library';
import { compose, prefillFor, parseLocalDateTime, EMPTY_FIELDS, type ComposeFields } from './compose';
import { parsePayload } from './parse';
import { barcodeSpec } from './barcode-spec';
import { rasterize, toBitmap } from './test-support/raster';

// Every builder's output must parse back into the same kind and fields (the
// card History shows for it), and survive a real QR encode → decode.
// Test data is fictional (see D15).

function built<K extends keyof ComposeFields>(kind: K, fields: Partial<ComposeFields[K]>): string {
  const r = compose(kind, { ...EMPTY_FIELDS[kind], ...fields });
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}

function reason<K extends keyof ComposeFields>(kind: K, fields: Partial<ComposeFields[K]>): string {
  const r = compose(kind, { ...EMPTY_FIELDS[kind], ...fields });
  return r.ok ? '(ok)' : r.reason;
}

function qrRoundTrip(text: string): string {
  const spec = barcodeSpec('qr_code', text);
  if (!spec.ok) throw new Error(spec.reason);
  const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]]]);
  const raster = rasterize(spec.spec.bcid, spec.spec.text, spec.spec.opts);
  return new MultiFormatReader().decode(toBitmap(raster), hints).getText();
}

describe('compose: Wi-Fi', () => {
  it('builds a WIFI: string that parses back, escaping special characters', () => {
    const text = built('wifi', { ssid: 'Café; "Guest", 5:GHz\\', password: 'p;a:s,s"\\', security: 'WPA' });
    expect(text).toBe('WIFI:T:WPA;S:Café\\; \\"Guest\\"\\, 5\\:GHz\\\\;P:p\\;a\\:s\\,s\\"\\\\;;');
    expect(parsePayload(text)).toMatchObject({
      kind: 'wifi',
      ssid: 'Café; "Guest", 5:GHz\\',
      password: 'p;a:s,s"\\',
      security: 'WPA',
      hidden: false
    });
    expect(qrRoundTrip(text)).toBe(text);
  });

  it('WPA3-only networks use T:SAE, and Edit copy keeps it', () => {
    const text = built('wifi', { ssid: 'Home', security: 'SAE', password: 'secret' });
    expect(text).toBe('WIFI:T:SAE;S:Home;P:secret;;');
    expect(parsePayload(text)).toMatchObject({ kind: 'wifi', security: 'SAE', password: 'secret' });
    expect(prefillFor(text)).toMatchObject({ kind: 'wifi', fields: { security: 'SAE' } });
  });

  it('open and hidden networks', () => {
    const text = built('wifi', { ssid: 'Lobby', security: 'nopass', password: 'ignored', hidden: true });
    expect(text).toBe('WIFI:T:nopass;S:Lobby;H:true;;');
    expect(parsePayload(text)).toMatchObject({ kind: 'wifi', security: 'NOPASS', hidden: true });
    expect(parsePayload(text)).not.toHaveProperty('password', 'ignored');
  });

  it('needs a name, and a password unless open', () => {
    expect(reason('wifi', {})).toBe('Enter the network name');
    expect(reason('wifi', { ssid: 'x' })).toMatch(/password/);
  });
});

describe('compose: link', () => {
  it('adds https:// when no scheme is typed', () => {
    expect(built('url', { url: 'example.com/a?b=1' })).toBe('https://example.com/a?b=1');
    expect(parsePayload(built('url', { url: 'http://example.com' })).kind).toBe('url');
  });
  it('rejects non-web schemes and non-addresses', () => {
    expect(reason('url', { url: 'javascript:alert(1)' })).toMatch(/http/);
    expect(reason('url', { url: 'hello' })).toBe('Not a valid web address');
  });
});

describe('compose: contact', () => {
  it('builds a vCard 3.0 that parses back', () => {
    const text = built('contact', {
      first: 'Ana',
      last: 'Popescu',
      org: 'Exemplu SRL',
      title: 'Engineer',
      phones: [
        { number: '+40 712 345 678', type: 'mobile' },
        { number: '+40 21 123 4567', type: 'work' }
      ],
      emails: [{ address: 'ana@example.com', type: 'work' }],
      note: 'Met at the fair; ask about v2',
      url: 'https://example.com',
      address: 'Str. Exemplu 1, București'
    });
    expect(text.split('\r\n').slice(0, 4)).toEqual(['BEGIN:VCARD', 'VERSION:3.0', 'N:Popescu;Ana;;;', 'FN:Ana Popescu']);
    expect(text).toContain('\r\nTEL;TYPE=CELL:+40 712 345 678\r\nTEL;TYPE=WORK:+40 21 123 4567\r\n');
    expect(text).toContain('\r\nEMAIL;TYPE=WORK:ana@example.com\r\n');
    expect(parsePayload(text)).toMatchObject({
      kind: 'contact',
      name: 'Ana Popescu',
      org: 'Exemplu SRL',
      title: 'Engineer',
      phones: ['+40 712 345 678', '+40 21 123 4567'],
      phoneTypes: ['mobile', 'work'],
      emails: ['ana@example.com'],
      emailTypes: ['work'],
      note: 'Met at the fair; ask about v2',
      url: 'https://example.com',
      address: 'Str. Exemplu 1, București'
    });
    expect(qrRoundTrip(text)).toBe(text);
  });

  it('an organisation alone is enough', () => {
    expect(parsePayload(built('contact', { org: 'Exemplu SRL' }))).toMatchObject({ name: 'Exemplu SRL' });
  });

  it('validates', () => {
    expect(reason('contact', { phones: [{ number: '123', type: '' }] })).toMatch(/name/);
    expect(reason('contact', { first: 'A', phones: [{ number: 'call me', type: '' }] })).toMatch(/phone/);
    expect(reason('contact', { first: 'A', emails: [{ address: 'nope', type: '' }] })).toMatch(/email/);
    // Empty rows are skipped.
    expect(built('contact', { first: 'A', phones: [{ number: '', type: 'mobile' }] })).not.toContain('TEL');
  });
});

describe('contacts: types, notes and Edit copy', () => {
  const card = (...lines: string[]) => ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD'].join('\r\n');

  it('reads phone and email types in their vCard spellings', () => {
    const p = parsePayload(
      card('FN:A', 'TEL;TYPE=CELL,VOICE:1', 'TEL;type=work;type=pref:2', 'TEL;HOME:3', 'TEL:4', 'TEL;TYPE=WORK,CELL:5', 'EMAIL;TYPE=INTERNET,HOME:a@b.co', 'NOTE:Hi\\, there')
    );
    expect(p).toMatchObject({
      phoneTypes: ['mobile', 'work', 'home', '', 'mobile'],
      emailTypes: ['home'],
      note: 'Hi, there'
    });
  });

  it('opens a plain vCard in the form, types and note included', () => {
    const code = card(
      'N:Popescu;Ana;;;',
      'FN:Ana Popescu',
      'ORG:Exemplu SRL',
      'TEL;TYPE=CELL:+40712345678',
      'TEL;TYPE=WORK:+40211234567',
      'EMAIL:ana@example.com',
      'ADR:;;Str. Exemplu 1\\, București;;;;',
      'NOTE:VIP'
    );
    expect(prefillFor(code)).toEqual({
      kind: 'contact',
      fields: {
        first: 'Ana',
        last: 'Popescu',
        org: 'Exemplu SRL',
        title: '',
        phones: [
          { number: '+40712345678', type: 'mobile' },
          { number: '+40211234567', type: 'work' }
        ],
        emails: [{ address: 'ana@example.com', type: '' }],
        url: '',
        address: 'Str. Exemplu 1, București',
        note: 'VIP'
      }
    });
  });

  it('keeps cards the form would change as text', () => {
    const asText = (code: string) => expect(prefillFor(code)).toEqual({ kind: 'text', fields: { text: code } });
    asText(card('N:Popescu;Ana;Maria;;', 'FN:Ana Maria Popescu')); // middle name
    asText(card('N:Popescu;Ana;;;', 'FN:Dr. Ana Popescu')); // FN differs from what the form rebuilds
    asText(card('N:Popescu;Ana;;;', 'FN:Ana Popescu', 'ADR:;;Str. Exemplu 1;București;;010101;RO')); // structured address
    asText(card('N:Popescu;Ana;;;', 'FN:Ana Popescu', 'ORG:Exemplu SRL;Sales')); // org unit
    asText(card('N:Popescu;Ana;;;', 'FN:Ana Popescu', 'NOTE;CHARSET=UTF-8:x')); // parameters on a single-value field
  });
});

describe('compose: email, phone, SMS', () => {
  it('mailto with encoded subject and body', () => {
    const text = built('email', { to: 'a@example.com', subject: 'Hi & bye?', body: 'Line 1\nLine 2 + more' });
    expect(text).toBe('mailto:a@example.com?subject=Hi%20%26%20bye%3F&body=Line%201%0ALine%202%20%2B%20more');
    expect(parsePayload(text)).toMatchObject({
      kind: 'email',
      to: 'a@example.com',
      subject: 'Hi & bye?',
      body: 'Line 1\nLine 2 + more'
    });
    expect(built('email', { to: 'a@example.com' })).toBe('mailto:a@example.com');
  });

  it('tel: drops separators', () => {
    expect(built('phone', { number: '+40 (712) 345-678' })).toBe('tel:+40712345678');
    expect(parsePayload('tel:+40712345678')).toMatchObject({ kind: 'phone', number: '+40712345678' });
    expect(reason('phone', { number: 'abc' })).toBe('Not a valid phone number');
  });

  it('SMSTO with a message that contains colons', () => {
    const text = built('sms', { number: '+40712345678', message: 'Code: 1234' });
    expect(text).toBe('SMSTO:+40712345678:Code: 1234');
    expect(parsePayload(text)).toMatchObject({ kind: 'sms', number: '+40712345678', message: 'Code: 1234' });
    expect(built('sms', { number: '112' })).toBe('SMSTO:112');
  });
});

describe('compose: chat links', () => {
  it('WhatsApp: wa.me with the number in digits and an encoded message', () => {
    const text = built('chat', { app: 'whatsapp', target: '+40 712 345 678', message: 'Hi! Table for 2?' });
    expect(text).toBe('https://wa.me/40712345678?text=Hi!%20Table%20for%202%3F');
    expect(parsePayload(text)).toMatchObject({
      kind: 'chat',
      app: 'whatsapp',
      target: '+40712345678',
      message: 'Hi! Table for 2?'
    });
    expect(built('chat', { app: 'whatsapp', target: '0040712345678' })).toBe('https://wa.me/40712345678');
  });

  it('Telegram: username or phone', () => {
    expect(built('chat', { app: 'telegram', target: '@example_shop', message: 'hello' })).toBe(
      'https://t.me/example_shop?text=hello'
    );
    expect(parsePayload('https://t.me/example_shop?text=hello')).toMatchObject({
      kind: 'chat',
      app: 'telegram',
      target: '@example_shop',
      message: 'hello'
    });
    expect(built('chat', { app: 'telegram', target: '+40712345678' })).toBe('https://t.me/+40712345678');
    expect(parsePayload('https://t.me/+40712345678')).toMatchObject({ app: 'telegram', target: '+40712345678' });
  });

  it('Signal: phone only, no message', () => {
    const text = built('chat', { app: 'signal', target: '+40712345678', message: 'ignored' });
    expect(text).toBe('https://signal.me/#p/+40712345678');
    expect(parsePayload(text)).toMatchObject({ kind: 'chat', app: 'signal', target: '+40712345678' });
  });

  it('needs international numbers and real usernames', () => {
    expect(reason('chat', { app: 'whatsapp', target: '0712 345 678' })).toMatch(/international/);
    expect(reason('chat', { app: 'telegram', target: '@ab' })).toMatch(/5-32/);
    expect(reason('chat', { app: 'whatsapp' })).toBe('Enter the phone number');
  });

  it('other links on those hosts stay plain links', () => {
    for (const url of [
      'https://wa.me/message/ABCDEF123',
      'https://t.me/joinchat/AAAA',
      'https://t.me/+AbCdEfGhIj', // invite link, not a phone number
      'https://t.me/example_channel/42',
      'https://signal.me/#eu/abcdef'
    ]) {
      expect(parsePayload(url).kind, url).toBe('url');
    }
    expect(parsePayload('https://api.whatsapp.com/send?phone=40712345678&text=hi')).toMatchObject({
      kind: 'chat',
      app: 'whatsapp',
      target: '+40712345678',
      message: 'hi'
    });
  });

  it('Edit copy opens chat links in the form', () => {
    expect(prefillFor('https://wa.me/40712345678?text=hi')).toEqual({
      kind: 'chat',
      fields: { app: 'whatsapp', target: '+40712345678', message: 'hi' }
    });
  });
});

describe('compose: location', () => {
  it('geo: URI with optional label', () => {
    const text = built('geo', { lat: '44.4268', lng: '26.1025', label: 'Piața Unirii' });
    expect(text).toBe('geo:44.4268,26.1025?q=Pia%C8%9Ba%20Unirii');
    expect(parsePayload(text)).toMatchObject({ kind: 'geo', lat: 44.4268, lng: 26.1025, label: 'Piața Unirii' });
  });
  it('accepts a decimal comma and validates ranges', () => {
    expect(built('geo', { lat: '-33,8688', lng: '151,2093' })).toBe('geo:-33.8688,151.2093');
    expect(reason('geo', { lat: '91', lng: '0' })).toMatch(/Latitude/);
    expect(reason('geo', { lat: '0', lng: '-181' })).toMatch(/Longitude/);
    expect(reason('geo', { lat: '1' })).toMatch(/latitude and longitude/);
  });
});

describe('compose: event', () => {
  it('timed event in UTC, parsing back to the same instants', () => {
    const text = built('calendar', {
      summary: 'Launch; party, v2',
      start: '2027-03-05T19:30',
      end: '2027-03-05T22:00',
      location: 'Hall A',
      description: 'Bring\na friend'
    });
    const lines = text.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VEVENT');
    expect(lines[lines.length - 1]).toBe('END:VEVENT');
    expect(lines).toContain('SUMMARY:Launch\\; party\\, v2');
    expect(lines.find((l) => l.startsWith('DTSTART'))).toMatch(/^DTSTART:\d{8}T\d{6}Z$/);
    expect(parsePayload(text)).toMatchObject({
      kind: 'calendar',
      summary: 'Launch; party, v2',
      start: new Date(2027, 2, 5, 19, 30),
      end: new Date(2027, 2, 5, 22, 0),
      allDay: false,
      location: 'Hall A',
      description: 'Bring\na friend'
    });
  });

  it('all-day event: DATE values, exclusive end', () => {
    const text = built('calendar', { summary: 'Fair', allDay: true, start: '2027-03-05', end: '2027-03-07' });
    expect(text).toContain('DTSTART;VALUE=DATE:20270305');
    expect(text).toContain('DTEND;VALUE=DATE:20270308');
    expect(parsePayload(text)).toMatchObject({ allDay: true, start: new Date(2027, 2, 5), end: new Date(2027, 2, 8) });
    // A time left over from the timed inputs is ignored.
    expect(built('calendar', { summary: 'Fair', allDay: true, start: '2027-03-05T10:00' })).toContain(
      'DTSTART;VALUE=DATE:20270305'
    );
  });

  it('validates', () => {
    expect(reason('calendar', { start: '2027-03-05T10:00' })).toBe('Enter the event title');
    expect(reason('calendar', { summary: 'x' })).toBe('Pick when the event starts');
    expect(reason('calendar', { summary: 'x', start: '2027-03-05T10:00', end: '2027-03-05T09:00' })).toMatch(/after/);
    expect(reason('calendar', { summary: 'x', allDay: true, start: '2027-03-05', end: '2027-03-04' })).toMatch(/on or after/);
  });

  it('parseLocalDateTime', () => {
    expect(parseLocalDateTime('2027-03-05')).toEqual(new Date(2027, 2, 5));
    expect(parseLocalDateTime('2027-03-05T07:08:09')).toEqual(new Date(2027, 2, 5, 7, 8, 9));
    expect(parseLocalDateTime('05/03/2027')).toBeNull();
  });
});

describe('compose: text', () => {
  it('keeps the text exactly, but not blank', () => {
    expect(built('text', { text: '  hi\n' })).toBe('  hi\n');
    expect(reason('text', { text: ' \n ' })).toMatch(/Enter/);
  });
});

describe('prefillFor (Edit copy)', () => {
  it('opens Wi-Fi, links, email, phone, SMS and locations as their form', () => {
    expect(prefillFor('WIFI:S:Home;T:WPA;P:secret;;')).toEqual({
      kind: 'wifi',
      fields: { ssid: 'Home', security: 'WPA', password: 'secret', hidden: false }
    });
    expect(prefillFor('https://example.com/x').kind).toBe('url');
    expect(prefillFor('mailto:a@example.com?subject=Hi').kind).toBe('email');
    expect(prefillFor('tel:+40712345678').kind).toBe('phone');
    expect(prefillFor('SMSTO:+40712345678:hello').kind).toBe('sms');
    expect(prefillFor('geo:44.4268,26.1025').kind).toBe('geo');
  });

  it('falls back to exact text when the form would lose or change something', () => {
    const text = (code: string) => expect(prefillFor(code)).toEqual({ kind: 'text', fields: { text: code } });
    text('WIFI:T:WPA2-EAP;S:Corp;P:secret;;'); // enterprise Wi-Fi: no form for it
    text('mailto:a@example.com?cc=b@example.com'); // cc has no field
    text('tel:+40 712 345 678'); // the form would drop the spaces
    text('BEGIN:VCARD\r\nVERSION:3.0\r\nN:B;A;;;\r\nFN:A B\r\nBDAY:19900101\r\nEND:VCARD'); // a property the form lacks
    text('MECARD:N:Popescu,Ana;TEL:+40712345678;;'); // MeCard: kept as is
    text('BEGIN:VEVENT\r\nSUMMARY:x\r\nDTSTART:20270305\r\nEND:VEVENT'); // events: always text
    text('just some text');
  });
});

describe('compose: 2FA setup', () => {
  const SECRET = 'JBSWY3DPEHPK3PXP'; // the well-known example secret

  it('builds an otpauth URI that parses back, leaving defaults out', () => {
    const text = built('otp', { issuer: 'Example Co', account: 'alice@example.com', secret: 'jbsw y3dp ehpk 3pxp' });
    expect(text).toBe(`otpauth://totp/Example%20Co:alice%40example.com?secret=${SECRET}&issuer=Example%20Co`);
    expect(parsePayload(text)).toMatchObject({
      kind: 'otp',
      otpType: 'totp',
      issuer: 'Example Co',
      account: 'alice@example.com',
      secret: SECRET
    });
  });

  it('non-default options and HOTP', () => {
    expect(
      built('otp', { account: 'bob', secret: SECRET, algorithm: 'SHA256', digits: '8', period: '60' })
    ).toBe(`otpauth://totp/bob?secret=${SECRET}&algorithm=SHA256&digits=8&period=60`);
    const hotp = built('otp', { account: 'bob', secret: SECRET, type: 'hotp', counter: '7' });
    expect(hotp).toBe(`otpauth://hotp/bob?secret=${SECRET}&counter=7`);
    expect(parsePayload(hotp)).toMatchObject({ otpType: 'hotp', counter: '7' });
  });

  it('validates', () => {
    expect(reason('otp', { secret: SECRET })).toMatch(/account/);
    expect(reason('otp', { account: 'a' })).toBe('Enter the secret key');
    expect(reason('otp', { account: 'a', secret: 'JBSWY3DPEHPK3PX1' })).toMatch(/base32/);
    expect(reason('otp', { account: 'a', secret: 'JBSWY3DP' })).toMatch(/too short/);
    expect(reason('otp', { issuer: 'A:B', account: 'a', secret: SECRET })).toMatch(/":"/);
  });

  it('Edit copy opens 2FA codes in the form, defaults spelled out or not', () => {
    const explicit = `otpauth://totp/Example:alice@example.com?secret=${SECRET}&issuer=Example&algorithm=SHA1&digits=6&period=30`;
    expect(prefillFor(explicit)).toMatchObject({
      kind: 'otp',
      fields: { issuer: 'Example', account: 'alice@example.com', secret: SECRET, digits: '6', period: '30' }
    });
    // An unusual algorithm the form doesn't offer stays text.
    const md5 = `otpauth://totp/a?secret=${SECRET}&algorithm=MD5`;
    expect(prefillFor(md5)).toEqual({ kind: 'text', fields: { text: md5 } });
  });
});
