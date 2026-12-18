# Decisions

Lightweight architecture decision records. Newest considerations at the bottom of
each section. These capture *why*, so future-us (and contributors) don't re-litigate.

## Guiding principle

The whole reason this exists is that the alternatives are untrustworthy. So every
decision is weighed against: **does this keep the app trustworthy, auditable, and
fully on-device?** A small dependency surface and "no data leaves the browser" are
features, not incidentals.

## D1 — Pure static, no backend

- **Decision:** Pure static HTML/CSS/JS, no server-side code.
- **Why:** No server means nothing to hack, nothing to host long-term, no data
  custody. Camera/GPS already require HTTPS, which the host provides for free.
- **Update:** Originally intended for Cloudflare Pages; we ended up on Cloudflare
  **Workers static assets** instead — see [D9](#d9--deployment-cloudflare-workers-static-assets).

## D2 — Scanning engine: native `BarcodeDetector` first, ZXing fallback

- **Decision:** Use the browser's native `BarcodeDetector` API when present;
  fall back to `@zxing/library` + `@zxing/browser` otherwise.
- **Why:** The primary device is an Android Samsung Galaxy S24 on Chrome, where
  `BarcodeDetector` is available, hardware-accelerated, and needs zero download.
  ZXing covers desktop Firefox / anything without the native API.
- **Why not zbar:** zbar (what most of the spammy apps use) is weak at PDF417 and
  Aztec — exactly what boarding passes need. ZXing handles them. ZXing is also
  Apache-2.0, matching our license cleanly.
- **Consequence:** We own the `MediaStream` ourselves (not delegated to ZXing) so
  torch control and frame capture behave identically on both paths. ZXing is
  lazy-loaded (dynamic import) so the native path never downloads it.
- **Resolved (was an open risk):** On the S24, native `BarcodeDetector` handles QR
  and 1D (EAN/UPC/Code128) well, but is **weak on PDF417** even from a sharp image.
  Two things fixed boarding passes: (a) fixing focus — see [D10](#d10--camera-selection-prefer-the-main-rear-autofocus-camera)
  — and (b) the **Capture** still-decode path that routes through ZXing across
  rotations — see [D11](#d11--capture-button-for-dense-codes). The biggest real-world
  blocker turned out to be *focus*, not the decoder.

## D3 — Frontend: Preact + Vite + TypeScript

- **Decision:** Preact (not React, Svelte, or vanilla).
- **Why:** Tiny (~3KB) React-like component model; familiar JSX; small bundle that
  fits the "minimal and auditable" goal. TypeScript because the author is a Java
  dev who values static typing.

## D4 — Storage: IndexedDB (not localStorage)

- **Decision:** IndexedDB via the `idb` wrapper. Two stores: `entries` (metadata)
  and `images` (frame blobs keyed by entry id).
- **Why:** The "save camera frame" option stores JPEG blobs, which would blow past
  localStorage's ~5MB cap almost immediately. Settings (small, simple) stay in
  localStorage.

## D5 — PWA / installable

- **Decision:** `vite-plugin-pwa` with an autoUpdate service worker and a web
  manifest, installable to the home screen, offline-capable.
- **Why:** Directly answers the "feels native, isn't a native app" goal.
- **Icon:** The app icon **is a QR code that points to `https://qr.codemonkey.ro`** —
  self-referential and literally true (scan the icon → open the app). Generated from
  the URL via `npm run icons` (`scripts/generate-icons.mjs`, dark modules on white for
  universal scannability): `favicon.svg` + PNG `icon-192/512` (any) + `icon-maskable-512`
  (extra quiet zone so masking can't clip a finder pattern).

## D6 — Data model & export

- **Decision:** Each scan is an immutable record: `id, code, format, timestamp`,
  plus optional `note` (the only mutable field), `gps`, and `hasImage`. Same code
  scanned again = a new timestamped record (deduping is only a per-payload
  *cooldown*, never a merge). Export is JSON with images inlined as data URLs so
  the file is self-contained. See `EXPORT_VERSION` in `src/lib/types.ts`.
- **Why:** Keeping every scan with its timestamp matches the inventory/diary use
  case; the cooldown just stops a held-still product from logging in a loop.
- **Import:** History → Import reads an export file and **merges** it into the
  existing history: entries whose `id` already exists are skipped (same id = same
  immutable scan), so re-importing a file is a no-op and restoring onto a fresh
  device restores everything. Inlined `data:image/*;base64` frames are turned back
  into blobs; anything else in `image` is ignored. Malformed entries are dropped and
  counted; a file from a newer `EXPORT_VERSION` is refused. Parsing is pure and
  unit-tested (`src/lib/import.ts`); the insert is one IndexedDB transaction.
- **Deferred:** CSV export.

## D7 — Privacy posture

- **Decision:** GPS and image capture default **off**, opt-in, clearly labelled.
  Links are shown in full and never auto-opened. No analytics.
- **Why:** This is the product's entire reason to exist.
- **Future:** If analytics are ever added, PostHog (privacy-respecting / cookieless
  config) is the intended choice — but not in the MVP.

## D8 — License: Apache-2.0

- **Decision:** Apache-2.0.
- **Why:** Author preference; includes a patent grant; matches ZXing's license.

## D9 — Deployment: Cloudflare Workers (static assets)

- **Decision:** Deploy as a **Workers static-assets** project via Cloudflare's
  Git-connected builds, configured by an explicit `wrangler.jsonc` (assets dir
  `./dist`, SPA fallback). Build = `npm run build`, deploy = `npx wrangler deploy`.
- **Why (and the saga):** We intended Cloudflare Pages, but the dashboard's "import
  a Git repo" flow now creates **Workers Builds**, not Pages. That flow auto-detects
  Vite and **injects `@cloudflare/vite-plugin`**, which imports `node:module`'s
  `registerHooks` (Node ≥ 22.15 only) and exploded the build on Node 20. A static SPA
  needs none of that. Providing an explicit `wrangler.jsonc` stops the auto-config from
  guessing, so the build is just our plain Vite build serving `dist`.
- **Constraints learned the hard way:**
  - Cloudflare's build auto-config **rejects Vite < 6** → we upgraded Vite 5 → 6
    (and later 6 → **8** to stay on a supported major; ≥ 6 remains the hard floor).
  - Build-time Node pinned to **22** via `.nvmrc`.
  - The `wrangler.jsonc` `name` **must match** the Worker Cloudflare created from the
    repo (`qr-codemonkey-ro`), or the CI warns and opens a fixup PR.
- **Headers:** `public/_headers` sets `Permissions-Policy: camera=(self),
  geolocation=(self)` (required for the features) plus `no-referrer`, `nosniff`,
  `X-Frame-Options: DENY`.

## D10 — Camera selection: prefer the main rear (autofocus) camera

- **Decision:** Don't rely on `facingMode: environment`. Enumerate video inputs and
  pick the **lowest-indexed rear camera** ("camera 0, facing back" = the main lens),
  with a user-overridable picker in Settings and a persisted `cameraId`.
- **Why (the biggest single lesson):** On the S24, `facingMode: environment` selected
  **"camera 2, facing back"**, whose only `focusMode` capability is `["manual"]` —
  locked at infinity. That made everything close blurry and made continuous-AF and
  tap-to-focus no-ops, which looked like decoder failures but wasn't. The main camera
  (index 0) has real autofocus; once selected, native scanning (including PDF417)
  works. Camera **0** is conventionally the primary rear lens on Android.
- **Supporting bits:** continuous AF + tap-to-focus (`pointsOfInterest` / single-shot)
  applied when supported; 1080p requested for sharper small codes; a **Camera
  diagnostics** panel in the Scan view exposes the selected label, capabilities,
  focus status, and device list — invaluable for debugging this remotely.

## D11 — Capture button for dense codes

- **Decision:** A manual **Capture** shutter grabs a full-resolution still via
  `ImageCapture.takePhoto()` (autofocused, sensor-res; falls back to `grabFrame`, then
  the video frame) and decodes it with **ZXing, trying 0/90/270/180°**.
- **Why:** The live preview is too soft for PDF417/Aztec; a crisp still decodes
  reliably. ZXing's PDF417/Aztec readers beat the native detector but are
  orientation-sensitive, hence the rotation sweep. Native `scanStill` tries the native
  detector first, then falls back to ZXing.

## D12 — Scan feedback is decoupled from persistence

- **Decision:** The instant a scan is accepted, fire **vibrate + sound + toast**
  synchronously; then persist (GPS fix, optional frame, IndexedDB write) in the
  background via `recordScan`.
- **Why:** Originally feedback was interleaved with the save — the toast came *after*
  `await getLocation()`. With GPS always on, a slow fix meant you'd feel the vibration
  but see no toast, even though the scan did save. Feedback must never wait on the
  (variable-latency) save path.
- **Related:** Default re-scan cooldown is **2s**. Scan **sound** is a tiny
  synthesized Web Audio blip (no asset), default on, toggleable, unlocked on first
  user gesture (autoplay policy).

## D13 — Dependencies pinned exact + Dependabot

- **Decision:** All direct deps pinned to **exact versions** (no `^`); `.npmrc`
  `save-exact=true`; committed lockfile; builds use `npm ci`. Dependabot opens
  **weekly PRs** (minor/patch grouped, majors individual) — opt-in, never auto-merged.
- **Why:** Reproducible deploys with no ambient drift. The lockfile is the real
  guarantee (it pins transitive deps too); exact `package.json` + `.npmrc` prevent
  accidental widening. Updates become a deliberate, reviewable act.
- **Lessons from the first update batch:**
  - **Verify with `npm ci`, not `npm install`.** Cloudflare uses `npm ci`, which fails
    hard on peer-dep conflicts that a local `npm install` silently papers over.
  - **Grouped PRs can produce invalid combos.** Dependabot's minor/patch group bumped
    `@zxing/library` to 0.23.0 while `@zxing/browser@0.2.0` peer-requires `^0.22.0` —
    `npm ci` rejected it. Fix was to pin the library to the compatible 0.22.0.
  - **Merge majors one at a time and verify on-device between each** (especially
    anything touching scanning or the service worker), rather than in a batch.

## D14 — Build version stamp

- **Decision:** Inject the short commit SHA + build time (Vite `define`, from
  Cloudflare's CI env var with a git fallback) and show them at the bottom of Settings,
  linked to the GitHub commit.
- **Why:** The PWA service worker caches aggressively; the stamp makes it trivial to
  confirm whether the deployed version is current after an update.

## D15 — Structured payload parsing

- **Decision:** Parse known payload types into typed objects and render a per-type
  card with the **one or two actions that actually make sense**, always explicit.
  Covered: Wi-Fi, contact (vCard/MeCard), geo, email, phone, SMS, calendar (vEvent),
  boarding pass (IATA BCBP), SEPA (EPC), Swiss QR-bill (SPC), and `otpauth` (2FA).
  Logic lives in `src/lib/parse.ts` as **pure functions**, unit-tested with Vitest.
- **Generic URLs deliberately excluded:** we keep showing the raw URL + copy (and the
  existing explicit "Open link"). A URL "safety" view (punycode/homograph flags etc.)
  is high-effort and risks giving false confidence — not worth it.
- **Real actions, still no backend:** "Add to contacts" / "Add to calendar" generate a
  `.vcf` / `.ics` **locally** and hand it to the OS via a download — native-feeling,
  zero server. Maps/email/phone/SMS use standard URI schemes (explicit tap).
  Wi-Fi can't be joined from the web, so we present + copy the credentials instead.
- **Sensitive fields masked:** Wi-Fi passwords and OTP secrets are hidden behind a
  reveal toggle; SEPA shows a "verify before paying" note. Crypto/payment-initiation
  payloads are intentionally not supported.
- **Test hygiene:** parser tests use only fictional/public data — made-up names,
  reserved `555` numbers, `example.com`, the canonical public example IBAN, the RFC
  OTP test secret; real airport codes are fine (public).

## D16 — Camera start gate + permission guidance

- **Problem:** On an iPhone the camera failed with "permission denied" and no prompt
  ever appeared. iOS returns `NotAllowedError` *silently* whenever a deny is already
  stored — Safari's per-site setting, the browser app's own OS camera permission
  (Chrome/Firefox/Edge on iOS), an in-app webview (Instagram, Facebook…), or Screen
  Time. No web code can force the prompt back.
- **Decision:** Start the camera automatically only when permission is already
  `granted` (or it has worked on this device before — a localStorage flag, for
  browsers like Firefox that can't query the `camera` permission). Otherwise show a
  **Start camera** button: a real user gesture, which some iOS browsers want before
  prompting. Failures show a **Retry** button instead of "reload", plus **steps for
  the detected browser/OS** (`src/lib/camera-help.ts`, pure + unit-tested). In-app
  browsers get an "Open in Safari / browser" warning up front. A `permissions` change
  listener restarts the camera when the user flips the setting with the page open.

## D17 — Re-render scanned codes as images (bwip-js)

- **Problem:** People pay QR "generator" sites for something that is a free, open
  standard — and many of those sites are scammy (paywalled downloads, codes that
  redirect through their tracking domain and break when the subscription lapses).
  "Code generation" was previously out of scope; this reverses that, gradually.
- **Decision (step 1):** Every history entry gets **Show code**: the payload is
  re-encoded **in the symbology it was scanned as**, previewed, and offered as
  **PNG** (≈1024px, integer scale so modules stay crisp), **SVG** (vector, for print),
  or via the **share sheet** where the browser can share files. Always dark on white
  with a proper quiet zone (QR 4 modules, linear 10), so the image scans on any
  backdrop. A dedicated Generate pane may come later on the same renderer.
- **Library:** `bwip-js` (MIT, zero dependencies) — a port of Barcode Writer in Pure
  PostScript, which covers every symbology we scan. Imported per-encoder from its
  platform-neutral `bwip-js/generic` build so the bundler drops the ~100 we don't
  use (~314 KB / 103 KB gz instead of ~2 MB), and **lazy-loaded** on first
  Show code — the scanner never downloads it. The service worker precaches the
  chunk, so it works offline. The `qrcode` dev-dependency stays for icon generation.
- **What "same" means:** the image decodes to **exactly the stored text, as the same
  symbology** — not a pixel copy. QR version / EC level, Data Matrix shape, PDF417
  columns, and GS1 (FNC1) semantics aren't recoverable from decoded text, so the
  encoder's defaults are used. Per-format details (in `src/lib/barcode-spec.ts`,
  pure + unit-tested): Code 39/93 switch to their Full ASCII variants only when the
  text needs it; Code 93 check characters are re-added (readers strip them); Codabar
  keeps the start/stop characters a reader returned, else uses `A…A`; Code 128 text is
  passed as Latin-1 bytes (FNC4) rather than UTF-8; 2D codes carry UTF-8.
- **Verification:** the unit tests round-trip every supported format through ZXing
  (encode → raster → decode → same text and format), UPC-E included.
- **UPC-E on the ZXing engine:** these round-trips showed that zxing-js
  (`@zxing/library` 0.23.0, the latest) **cannot read UPC-E at all**:
  `UPCEANReader.decodeRow` calls the static `decodeEnd` / `checkChecksum`, bypassing
  `UPCEReader`'s overrides, and the port of `UPCEReader` itself has further bugs
  (`decodeMiddle` returns no text; the number-system, UPC-A expansion and parity
  tables are wrong). So the ZXing fallback engine (desktop Firefox, iOS) never
  scanned UPC-E; the native detector always did. **Fix:** `src/lib/zxing-setup.ts`
  wraps `UPCEANReader.prototype.decodeRow` once, when ZXing loads: readers reporting
  `UPC_E` get a port of the Java original's logic built on ZXing's own (working)
  guard, digit and checksum helpers; EAN-13/8 and UPC-A run the original code.
  `UPCEReader` isn't exported, so the patch reaches its parent through the exported
  `EAN13Reader` instead of a deep import, which would risk patching a different
  build (esm vs cjs) than the one decoding. Tested in `zxing-setup.test.ts` with
  every expansion rule and both number systems. 2/5-digit add-ons aren't ported (we
  don't read them). Drop the patch once upstream fixes UPC-E.
- **Full-screen "show to scanner" view** (tap the preview, or **Full screen**): the code
  alone on white. On a phone the inline preview is width-limited — a boarding-pass
  PDF417 (137×33 modules) gets ~2.5 CSS px per module — so wide codes (PDF417, 1D) are
  **turned 90°** when that's ≥ 20% bigger, which roughly doubles the module size; square
  codes stay upright. Sizing picks a **whole number of device pixels per module**
  (`src/lib/fit.ts`, unit-tested), and bwip-js draws the turned SVG itself (`rotate: 'R'`)
  **at that device scale**, shown 1:1 — no CSS rotation or stretching, so bars never come
  out uneven from resampling. (Drawing at scale 1 and enlarging was tried first: bwip-js
  lays out the human-readable digits per scale, and at scale 1 they overlapped the bars.)
  Text under non-EAN/UPC 1D codes also gets one extra module of space (`textyoffset: -1`). Uses the
  Fullscreen API (hides browser chrome; leaving it closes the view) and a **screen wake
  lock**. Web pages can't raise brightness, so the view says to. Saved PNG/SVG files stay
  upright. Scanners read PDF417/QR at any angle, so rotation costs nothing at a gate.
- **Also fixed:** ZXing reports `pdf_417` while the native API says `pdf417`;
  `normalizeFormat` maps both, so the label shows "PDF417" either way.

## D18 — Manual entries: type in a code, keep it in history

- **Problem:** D17 can show any *scanned* code again, but codes you only have as text
  (a Wi-Fi password, a product number, a link) had no way in.
- **Decision:** History → **+ New** opens a **New code** screen; what you save there
  is an ordinary history entry with `source: 'manual'`, so listing, notes, Show code,
  full screen, PNG/SVG/share, export and import all work exactly as for scans. The
  entry gets a small "✎ Manual" tag; it never gets GPS or a frame image.
- **Data model:** `source` is optional and only ever `'manual'`: absent means scanned,
  so existing databases and exports need no migration and `EXPORT_VERSION` stays 1.
  Import keeps `source: 'manual'` and drops any other value. `timestamp` is when the
  entry was created (the export's `scannedAt` keeps its name for compatibility).
  Manual entries are immutable like scans (D6); to change one, **Edit copy** opens
  New code pre-filled and saves a new entry. Edit copy works on scans too.
- **Screen:** pick the format (all 13 we scan; each listed with where it's typically
  found, e.g. "PDF417 (boarding passes, ID cards)"), then enter the data. Validation is
  `barcodeSpec`'s, so "valid here" means "renders in History"; the preview reuses
  D17's renderer, and **Save** only enables once it has actually drawn (the encoder
  can still refuse valid-looking data, e.g. text too long for a QR code). Typing
  pauses ~300 ms before the preview redraws. Back (Android / browser) closes the
  screen instead of leaving the app.
- **Check digits** (`src/lib/check-digit.ts`): EAN-13/8, UPC-A/E accept the digits
  *without* the check digit, which is worked out and appended so the stored code is
  what a scan would have stored; a full code with a wrong check digit names the right
  one. UPC-E's is the check digit of its UPC-A expansion. Tests cross-check every
  result against bwip-js, which verifies check digits itself.
- **Content forms** (`src/lib/compose.ts`, `kindsFor`). **QR Code**: Text, Link, Wi-Fi,
  Contact, Email, Phone, SMS, Chat, Location, Event, SEPA payment, Swiss QR-bill, 2FA
  setup, each labelled with what scanning it does ("Wi-Fi (joins a network)"). Phone
  cameras only act on this content in QR codes, and the QR-bill standard requires one.
  **Data Matrix / Code 128**: Text and GS1 product data (D19). Every other format gets
  a plain data field. The chosen form is remembered: switch format and back, and it is
  restored as it was. Each builds the text that `parse.ts` reads back
  into the same card, and the tests check exactly that round trip (plus a real QR
  encode → ZXing decode for the escaping-heavy ones). Formats chosen for scanner
  compatibility: `WIFI:` with MeCard escaping, vCard 3.0 (N + FN), `mailto:`, `tel:`,
  `SMSTO:number:message`, `geo:lat,lng?q=label`, and a bare `VEVENT` with timed
  events in UTC and all-day events as `VALUE=DATE` with an exclusive end. Boarding
  passes have no form (building one by hand is rarely useful); Text accepts anything.
  Crypto payment URIs are deliberately not offered: they are a common scam vehicle.
- **More forms** (second round):
  - **Wi-Fi** also offers WPA3-only (`T:SAE`); "WPA" covers WPA/WPA2 and WPA3 mixed.
  - **Chat**: WhatsApp (`https://wa.me/<digits>?text=`), Telegram (`t.me/<username>`
    or `t.me/+<number>`, `?text=`), Signal (`signal.me/#p/+<number>`, no message:
    Signal links can't carry one). Numbers must be international. Scanned links of
    these shapes now show a **Chat** card (app, who, message) with "Open in …";
    channel, post, invite and business short links stay plain links.
  - **Contact**: any number of phones (mobile / work / home / other) and emails (work /
    home), plus a note, as vCard `TYPE=` parameters and `NOTE`. Scanning now keeps
    these too (vCard 3.0 `TYPE=CELL,VOICE`, repeated `type=`, 2.1's bare `;CELL`), and
    "Save contact" writes them back out.
  - **SEPA payment** (`src/lib/sepa.ts`, EPC069-12 version 002, UTF-8): name, any IBAN
    (mod-97), optional BIC, amount in EUR, and a reference: an `RF…` creditor reference
    goes in the structured line, anything else in the unstructured one (only one is
    allowed). Trailing empty lines are dropped; the 331-byte limit is enforced.
  - **2FA setup** (`otpauth://`, Google's Key Uri Format): issuer, account, base32
    secret (spaces/lower case cleaned, at least 16 characters), and under "Advanced"
    TOTP/HOTP, algorithm, digits, period/counter. Defaults (SHA1, 6, 30 s) are left
    out of the URI, as most services do. The form warns that the code grants login
    codes to whoever scans it.
- **Swiss QR-bill form** (`src/lib/swiss-qr.ts`, Swiss Implementation Guidelines 2.x):
  CH/LI IBAN (mod-97 checked), structured payee and optional payer address (combined
  "K" addresses are no longer allowed), optional amount (`1'234.50` accepted, stored as
  `1234.50`), CHF/EUR, reference and message, with the standard's length limits and
  permitted character set. The reference type follows from the account: a QR-IBAN
  (institution id 30000-31999) must carry a 27-digit QR reference (26 digits: the
  mod-10 recursive check digit is added); any other IBAN takes an ISO 11649 `RF…`
  creditor reference or none. Bill information and alternative schemes are not offered.
  Tests reproduce the SIX specimen bill line for line and decode it from a real QR.
- **Edit copy pre-fill:** opens a form only when rebuilding from it parses to exactly
  the same content (e.g. `WIFI:T:WPA2-EAP` or a `mailto:` with `cc` opens as Text;
  2FA URIs compare with their defaults filled in). Payments (QR-bill, SEPA) only when
  the form rebuilds the payload line for line. Contacts only for vCards holding nothing
  the form lacks (no photo, birthday, middle name, structured address, org unit…);
  MeCards and events always open as Text. GS1 data when every field has a form field
  (any order). The form must also exist for the entry's format. Text keeps the code
  byte for byte.
- **Also fixed:** an all-day event's end (exclusive in iCalendar) is now shown as its
  last day, so a one-day event no longer reads "Mar 5 → Mar 6".

## D19 — GS1 product data (GTIN, batch, expiry, serial…)

- **Problem:** GS1 DataMatrix (medicine packs, parts) and GS1-128 (cartons, pallets)
  carry fields like "(01) GTIN, (17) expiry, (10) batch", marked by FNC1 characters in
  the symbol. History showed them as raw digits, ZXing dropped GS1-128's separators
  entirely (so a batch number ran into the serial after it), and Show code redrew them
  as plain Data Matrix / Code 128, which GS1 systems reject.
- **Reading** (`src/lib/gs1.ts`, `readGs1`): accepts what each engine transmits: a
  symbology identifier (`]C1`, `]d2`, `]Q3`), a leading GS (ZXing's FNC1 in a Data
  Matrix) and GS (`\x1D`) separators. Values of AIs in GS1's predefined-length table
  are read by length; all others end at a GS or the end. An AI table names the common
  AIs (GTIN, SSCC, dates, batch, serial, weights with their decimal digit, GLNs,
  company-internal 90-99…); an unknown AI makes the text plain again. Text with no GS1
  marker is read as GS1 only when it starts with an SSCC/GTIN whose check digit is
  right, so ordinary codes aren't misread (and the card then says the field boundaries
  are inferred). Shown as a **GS1 product** card: each field by name, dates as
  YYYY-MM-DD (day 00 = end of month), measures with their decimal point, the
  `(01)…(17)…` line, and "Copy (01)… text".
- **Scanning:** the ZXing hints now set `ASSUME_GS1`, which keeps GS1-128's FNC1s (as
  `]C1` + GS) and changes nothing for Code 128 without FNC1. What the native
  `BarcodeDetector` returns for GS1 codes is not verified on a device yet; the reader
  takes every form above.
- **Drawing:** text that is marked as GS1 (identifier or GS) is drawn with bwip-js's
  `gs1datamatrix` / `gs1_128` / `gs1qrcode`, from the `(AI)value` syntax; bwip-js also
  lints the data against GS1's rules (check digits, dates), so invalid data is refused
  rather than drawn. Unmarked QR text that merely looks like GS1 stays a plain QR code.
  Values containing parentheses can't be passed through that syntax and are refused.
- **Form** (Data Matrix and Code 128 only; GS1 recommends Digital Link URLs, not
  element strings, in QR codes): GTIN (8/12/13/14 digits, padded to 14, check digit
  verified) and/or SSCC, batch, expiry, serial, and under "More fields" best before,
  production date and quantity. Fixed-length fields go first so only the variable ones
  need separators. Stored as the format's symbology identifier + element string
  (`]d2…` / `]C1…`), i.e. what a GS1-aware scanner transmits, so the entry always says
  it is GS1. Tests round-trip both formats through bwip-js and ZXing.

## D20 — Batch / sequence labels

- **Problem:** tagging assets, shelves or stock needs a run of codes (ASSET-0001 …
  ASSET-0100) on label sheets, or a stack of copies of one code (Wi-Fi stickers).
  Typing them one by one and laying them out by hand isn't realistic.
- **Decision:** New code gets a **One code | Labels** switch. Labels takes text before
  and after a running number (start, step, zero-padding digits, count) in any of the 13
  formats; with the counter off it makes copies of one code. Up to 500 labels a batch.
  Every distinct code is checked with `barcodeSpec` before anything is drawn, and
  EAN/UPC runs get their check digits per code (`src/lib/series.ts`, pure + tested).
- **Sheets:** presets from Avery's published templates: L7160 (A4, 3 × 7, 63.5 ×
  38.1 mm), L7163 (2 × 7, 99.1 × 38.1), L7651 (5 × 13, 38.1 × 21.2), 3474 (3 × 8, 70 ×
  37), 5160 (US Letter, 3 × 10, 2⅝ × 1 in), plus plain A4 4 × 6 with cut lines. Tests
  check every label lies within its page.
- **Printing, not PDF generation:** the pages are HTML positioned in millimetres with
  each code as an SVG image (sharp at any printer resolution), put in a container the
  print stylesheet shows while hiding the app, with `@page { size; margin: 0 }`; the
  browser's print dialog prints them or saves a PDF. No PDF library, so no new
  dependency (D13). Users must print at actual size with no margins; the screen says so.
  Page 1 is shown as a scaled preview with the page count.
- **Too small to scan:** the smallest module (bar / square) is computed from the code's
  size in bwip-js drawing units at scale 1 (2 units per module for matrix codes, 1 for
  linear codes and PDF417, verified) and the label's inner box; below 0.25 mm the
  screen warns. 2D codes can have their text printed under them; 1D codes already
  carry it.
- **History:** optional and collapsed ("Keep these codes in history"), so a 100-label
  run doesn't flood the list by default. Distinct codes only (copies are one entry),
  saved in one IndexedDB transaction, first code on top.

