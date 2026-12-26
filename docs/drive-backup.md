# Google Drive backup of issued certificates

Every certificate a laboratory issues is copied, automatically, to that
laboratory's **own** Google Drive: the raw record, a PDF of every printed
layout, the original photos and the QR image. It is a second copy the
laboratory holds itself — if GEM LABS were unavailable, the laboratory
still has every certificate it ever issued, in a form it can open without
this software.

The live record in GEM LABS stays the source of truth. A file in Drive is
a backup copy; it proves nothing by itself (docs/qr-verification.md).

## What the laboratory owner sees

GemlabOS → **Backups** (`/dashboard/backups`):

- a connection card — "Connect Google Drive", or the connected Google
  account with "Open backup folder" and "Disconnect";
- how many certificates are backed up, waiting, failed, or not backed up
  yet;
- one row per issued certificate with its backup status, the time of the
  last backup, the reason if something went wrong, and a "Retry" button;
- "Back up all missing", to retry everything left over from a failure in
  one go.

Nothing has to be done per certificate. Issue it; a few seconds later it
is in Drive. Certificates issued before Drive was connected, or while it
was disconnected, are picked up automatically once it is connected.

## What ends up in Drive

```
GemLab Certificates — <Laboratory name>/
  <year of issue>/
    <certificate number>/
      <certificate number>.json                     raw record
      <certificate number> - Sapphire Report.pdf    one PDF per printed layout
      <certificate number> - Advanced Report.pdf
      <certificate number> - Terms & Limitation.pdf
      <certificate number> - PVC Card.pdf           front and back
      <certificate number> - QR.png
      photos/
        <original file name>                        the original upload, unchanged
```

- The certificate number is the automatic one, or the one typed in at
  issue (docs/certificate-engine.md, "Numbering").
- The year is the year of issue in the laboratory's own timezone.
- The four PDFs above are Gem Research Lab's gemstone certificates. A
  certificate issued in a laboratory's own design has one PDF per design,
  named after it (`<certificate number> - <design name>.pdf`). Everything
  else has `<certificate number> - Certificate.pdf`.
- The PDFs are printed from the same page components staff print from the
  certificate Preview screen, with the real QR code and no "preview"
  watermark.

### The raw record (`<certificate number>.json`)

Machine-readable, with `"schemaVersion": 1`. It contains: the laboratory
(id, name, slug, country, timezone); the certificate (id, number, type,
status, status history, created/issued/updated times, who created and
issued it); the verification URL and the QR token; the subject (gemstone
or jewellery item); the complete certificate data as entered; and the list
of every other file in the folder with its size and SHA-256 checksum.

It is the laboratory's own data, so it is complete — but it is built field
by field from a fixed list. It never contains credentials, storage keys,
signed URLs, verification scan logs / IP hashes, or anything belonging to
another laboratory.

**Status history.** `createdAt` and `issuedAt` come from the certificate.
Any later status (revoked, superseded, …) is recorded with the time the
backup first *observed* it (`"source": "observed-by-backup"`), because the
platform does not yet store a per-change status log.

## How it works

1. **Connect** (once per laboratory). The owner presses "Connect Google
   Drive", is sent to Google's own consent screen, and comes back. GEM
   LABS asks for exactly `https://www.googleapis.com/auth/drive.file`,
   `openid` and `email`:
   - `drive.file` lets the app see and change **only the files and folders
     it created itself**. It cannot list, read or delete anything else in
     the Drive.
   - `openid email` is used only to show which Google account is connected.
2. **Issue.** When a certificate is issued, and only after that database
   transaction has committed, one row is written to an outbox table
   (`certificate_backups`). The issue request does not wait for it and
   cannot be failed or slowed down by anything to do with Drive.
3. **Worker.** A scheduled worker inside the API picks rows up
   (`FOR UPDATE SKIP LOCKED`, so several API processes can run safely),
   builds the files and uploads them. State lives in the database, so a
   restart loses nothing; a row left "in progress" by a stopped server is
   taken back after 15 minutes.
4. **Re-runs update in place.** The Drive id and checksum of every file
   are remembered. Running a backup again updates the same files
   (`files.update`); an unchanged file is not uploaded again. If a folder
   was deleted or moved to the bin in Drive, it is recreated.
5. **Status changes.** If a certificate's status changes after it was
   backed up, the worker notices (the stored status differs from the
   current one) and rewrites the record in place.

### PDF copies

The API's worker opens a render-only GemlabOS page
(`/render/certificates/<id>?layout=<KEY>`) in headless Chromium and prints
it to PDF (`preferCSSPageSize`, backgrounds on).

- The page shows exactly one layout's sheets and nothing else. It has no
  dashboard chrome and needs no staff session.
- It can only be opened with a **render token**: signed by the API, valid
  for 60 seconds, naming one certificate and its laboratory. The browser
  sends it as the `X-Render-Token` header of the page request; the page
  passes it to the API's render-data endpoint
  (`GET /api/v1/render/certificates/:id`), which accepts nothing else.
  Without a valid token for *that* certificate the answer is 404. The
  token is not a staff token and does not work on any staff endpoint; a
  staff token does not work on the render endpoint.
- **Private images** are not opened by the render token itself. The
  render-data endpoint returns the same payload the staff Preview gets —
  a short-lived *signed URL* for each photo — and the page hands every
  field on to the layout untouched. The gemmologist's signature is the one
  difference: it is sent inline, because the layouts draw it as a CSS mask,
  which would otherwise go missing without any error. Whatever the Preview can show for an issued certificate, the
  PDF shows.
- The browser is only allowed to load from: the GemlabOS address
  (`RENDER_BASE_URL`), the object-storage address (`STORAGE_ENDPOINT`),
  Google Fonts, and anything listed in `RENDER_ALLOWED_ORIGINS`. If an
  image is served from somewhere else (for example a laboratory logo
  hosted on the laboratory's own website), the PDF is *not* produced
  with a hole in it: the backup fails with a message naming the blocked
  address, which is then added to `RENDER_ALLOWED_ORIGINS`.
- The page waits until fonts, every image and the QR code have loaded
  before printing. The resulting PDF is checked (is it a PDF, how many
  pages, what paper size) against what the layout declares; a difference
  is shown as a note on the certificate's row.

The gemstone layouts (Sapphire Report A4, Advanced Report 99 x 210 mm,
Terms & Limitation A4 landscape, PVC Card CR80) are read from the Preview
screen's own list, `apps/gemlabos/src/app/dashboard/certificates/preview/layouts.ts`,
so the archive always matches what staff print. `render/printLayouts.tsx`
turns that list into PDF files and covers the other certificate types.
A laboratory's own designs (`docs/certificate-engine.md`) are listed per
certificate by the API itself, with layout keys `STYLE_<version id>`, and are
drawn by the same `StylePages` component as the Preview.

**If the renderer is not configured** (`CHROMIUM_PATH` / `RENDER_BASE_URL`
missing), backups still run: JSON, photos and QR are uploaded and the row
reads "Backed up, with a note — PDF copy unavailable: renderer not
configured". It is never skipped silently.

## Who may do what

| Action | Permission | Built-in role |
|---|---|---|
| See the Backups page, status and list | `certificate:read` | anyone who may view certificates |
| Connect / reconnect, disconnect, "Back up all missing", "Retry" | `driveBackup:manage` | **Laboratory Owner only** |

A user without `certificate:read` gets 403 from every endpoint and the
page shows "You do not have access". Another laboratory's certificate id
answers 404. See docs/permission-matrix.md.

## Failure states

| What the row says | What happened | What to do |
|---|---|---|
| Waiting / Backing up now | Queued or in progress | Nothing |
| Backed up, with a note | Backed up, but something is worth knowing (e.g. no PDF copy) | Read the note |
| Failed, will retry | A temporary problem (Google unavailable, network) | Nothing — retried automatically after about 1 min, 3 min, 9 min … up to every 12 hours |
| Failed | 10 attempts used up, or it cannot succeed as is | Fix the cause in the message, press "Retry" |
| "Google Drive storage is full" | The connected Google account is out of space | Free space or buy storage, press "Retry" |
| Waiting for reconnection | Google no longer accepts the saved access (revoked, password change, 6 months unused) | Press "Reconnect Google Drive"; waiting backups continue by themselves |
| Not backed up yet | Issued before Drive was connected, or while it was disconnected or switched off on the server | Connect Drive — they are then backed up automatically, oldest first |

Messages shown to staff are written by this module from the HTTP status
and Google's short reason code only. Google's response body is never
stored, shown or logged.

## What "Disconnect" does

- GEM LABS asks Google to revoke its access (best effort) and deletes the
  stored refresh token.
- **Files already in Drive stay where they are.** Nothing is deleted.
- New certificates are no longer backed up until Drive is connected again.
- Reconnecting the *same* Google account continues in the same folders.
  Connecting a *different* account starts a fresh folder tree there, and
  every issued certificate is backed up into it automatically.

## Restoring from Drive

There is no "import from Drive" button, deliberately: the backup exists so
that the laboratory can read its certificates without this software.

- To hand a client a copy: open the certificate's folder, send the PDF.
- To check a file is intact: compare its SHA-256 with the value in the
  `.json` next to it.
- To rebuild records elsewhere: each `.json` is self-describing
  (`schemaVersion`, all data fields as entered, the QR token, the photo
  list). Photos are the original uploads.
- A restored copy is not a live certificate. Verification always goes
  through the verification URL in the record.

## Security

- The refresh token is a live credential to someone's Google Drive. It is
  encrypted at rest with AES-256-GCM (random IV per value, authentication
  tag stored) using a key that exists only in the environment
  (`DRIVE_TOKEN_ENCRYPTION_KEY`). It is never returned by any endpoint,
  never written to a log and never placed in an error message. Revocation
  sends it in the request body, not a URL.
- The OAuth `state` is signed, lives at most 10 minutes, can be used once,
  and is bound to the laboratory and the user who started it. The callback
  re-checks that user still holds `driveBackup:manage`.
- The callback only ever redirects to `GEMLABOS_BASE_URL` from the
  environment plus a fixed outcome code. Nothing from the request decides
  where the browser goes or what text is shown.
- Each laboratory's files are written with that laboratory's own Google
  grant. The only way the code obtains a token is by laboratory id taken
  from the outbox row.
- The Google endpoint overrides used for testing are ignored when
  `NODE_ENV=production`.
- Losing `DRIVE_TOKEN_ENCRYPTION_KEY` (or changing it) makes stored tokens
  unreadable. Nothing is lost in Drive; each laboratory simply presses
  "Reconnect Google Drive".

## Setting it up (administrator)

### 1. Google Cloud console

1. Create (or pick) a Google Cloud project.
2. **APIs & Services → Library**: enable **Google Drive API**.
3. **APIs & Services → OAuth consent screen**: user type *External*; app
   name e.g. "GEM LABS Backup"; add the scope `.../auth/drive.file`
   (plus `openid` and `email`). `drive.file` is a non-sensitive scope, so
   no Google security assessment is required. Publish the app (while it is
   in "Testing", only listed test users can connect and access expires
   after 7 days).
4. **APIs & Services → Credentials → Create credentials → OAuth client
   ID**: type **Web application**. Under **Authorised redirect URIs** add
   the public address of the API followed by exactly:

   ```
   /api/v1/drive-backup/oauth/callback
   ```

   for example `https://api.example.com/api/v1/drive-backup/oauth/callback`.
   It must match `GOOGLE_DRIVE_REDIRECT_URI` character for character.
5. Copy the client ID and client secret into the API's environment.

### 2. Environment variables (API)

Placeholders only — real values belong in the server's environment, never
in the repository.

| Variable | Example / placeholder | Purpose |
|---|---|---|
| `GOOGLE_CLIENT_ID` | `replace-me.apps.googleusercontent.com` | OAuth client id |
| `GOOGLE_CLIENT_SECRET` | `replace-me` | OAuth client secret |
| `GOOGLE_DRIVE_REDIRECT_URI` | `https://api.example.com/api/v1/drive-backup/oauth/callback` | Must equal the URI registered at Google |
| `DRIVE_TOKEN_ENCRYPTION_KEY` | output of `openssl rand -base64 32` | 32 random bytes, base64. Encrypts stored refresh tokens |
| `GEMLABOS_BASE_URL` | `https://gemlabos.example.com` | Where the browser is sent after connecting. Fixed; never taken from a request |
| `CHROMIUM_PATH` | `/usr/bin/chromium` | Chromium binary for PDF copies. Optional — without it PDFs are reported as unavailable |
| `RENDER_BASE_URL` | `http://gemlabos:3001` | Address at which the **API** can reach GemlabOS. Optional, as above |
| `CHROMIUM_NO_SANDBOX` | `true` | Needed inside a container (`docker-compose.prod.yml` sets it); leave unset on an ordinary machine |
| `RENDER_ALLOWED_ORIGINS` | `https://cdn.example.com` | Optional, comma separated: extra addresses the render browser may load images from |
| `DRIVE_BACKUP_POLL_MS` | `15000` | Optional: how often the worker looks for work |
| `DRIVE_BACKUP_WORKER_ENABLED` | `true` | Optional: set `false` to stop the worker on a given API process |

All five of the first group must be set for the feature to switch on.
When any is missing the Backups page says "Google Drive backup is not set
up on this server" and everything else — issuing included — works exactly
as before.

GemlabOS:

| Variable | Example | Purpose |
|---|---|---|
| `GEMLABOS_INTERNAL_API_BASE_URL` | `http://api:4000/api/v1` | Optional: address at which the **GemlabOS server** reaches the API (for the render page). Defaults to `NEXT_PUBLIC_GEMLABOS_API_BASE_URL` |

`PUBLIC_VERIFICATION_BASE_URL` (API) and `NEXT_PUBLIC_SITE_URL` (GemlabOS)
already exist; they must point at the same public site so the QR in the
PDFs and the URL in the JSON agree.

### 3. Database and permission

```
pnpm --filter @gemlab/api exec prisma migrate deploy
pnpm --filter @gemlab/api prisma:seed
```

The migration adds `drive_connections`, `drive_oauth_states` and
`certificate_backups`. The seed adds the `driveBackup:manage` permission
and grants it to the Laboratory Owner role (it is idempotent). A signed-in
owner must sign out and in again to receive the new permission.

### 4. Deployment notes

- The API container needs a Chromium binary (and its fonts) for PDF
  copies. The `playwright-core` package drives it; it does not download a
  browser.
- The API keeps its normal stop-signal behaviour while the browser is
  running (the browser driver's own signal handlers are switched off), so
  a container stop is not delayed by it.
- The API must be able to reach GemlabOS at `RENDER_BASE_URL`, and
  GemlabOS must be able to reach the API
  (`GEMLABOS_INTERNAL_API_BASE_URL`).
- The Chromium the API starts must be able to reach `STORAGE_ENDPOINT`: the
  photos on the PDFs are opened from there, not from the public address.
- `gemlab-pdf-check` (inside the API container) makes one certificate's PDFs
  without storing or uploading them, to prove all of the above.

## Testing without Google

`apps/api/test/support/fake-google.ts` is a small stand-in for Google's
OAuth and Drive endpoints (token exchange, refresh, revoke, folders,
multipart and resumable upload, `files.update`, error injection). The e2e
suite (`apps/api/test/drive-backup.e2e-spec.ts`) runs the real worker
against it and asserts on what arrives.

To walk through the whole feature locally in a browser:

```
FAKE_GOOGLE_PORT=4120 \
FAKE_GOOGLE_REDIRECT_URI=http://localhost:4000/api/v1/drive-backup/oauth/callback \
  npx ts-node test/support/run-fake-google.ts
```

then start the API (not in production mode) with
`GOOGLE_ACCOUNTS_BASE_URL`, `GOOGLE_OAUTH2_BASE_URL` and
`GOOGLE_APIS_BASE_URL` set to `http://127.0.0.1:4120`, and
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` set to the values the fake
prints.

The PDF part of the e2e suite starts its own GemlabOS dev server; do not
run it while another `next dev` is running in the same checkout. It is
skipped when no Chromium is installed (`E2E_CHROMIUM_PATH` to point at
one).

**The fake is not Google.** Before relying on this in production, connect
a real Google account once and confirm a certificate arrives in Drive.
