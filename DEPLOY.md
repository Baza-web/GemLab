# Putting GEM LABS online

This guide installs GEM LABS on **the same server that already runs the Baza
ERP**. You do it by connecting to the server (SSH) and pasting the commands
below, one block at a time. Every step ends with **"You should see"** — if you
do not see it, stop and use the **"Way back"** line; nothing in this guide can
damage the ERP if you stop at a failed step.

(Installing on a separate server instead? See [Appendix A](#appendix-a-installing-on-a-server-of-its-own).)

## What you are installing

| Address | What it is | Who uses it |
| --- | --- | --- |
| `https://gemlab.baza-boutique.com` | Public site and certificate verification (the page a QR code opens) | Anyone |
| `https://gemlabos.baza-boutique.com` | **GemlabOS**, the staff application | Lab staff, with a login |
| `https://api.gemlab.baza-boutique.com` | The API behind both, and the address the ERP connects to | Programs only |

GEM LABS runs in its own containers with its own database and file storage.
The only thing it shares with the ERP is the ERP's web server (nginx), which
already owns the server's ports 80 and 443 and already renews certificates.
Two small files are **added** to the ERP's folder for that; no existing ERP
file is edited.

Everything GEM LABS creates is named so it cannot be confused with the ERP:

| Thing | Name |
| --- | --- |
| Folder | `~/gemlab` |
| Docker project / containers | `gemlab` / `gemlab-api-1`, `gemlab-web-1`, ... |
| Docker volumes (the data) | `gemlab_postgres_data`, `gemlab_redis_data`, `gemlab_storage_data` |
| Docker networks | `gemlab_internal` (private), `gemlab_edge` (shared with the ERP's nginx) |
| Backups | `~/gemlab-backups` |
| Files added to the ERP folder | `docker-compose.override.yml`, `nginx/conf.d/gemlab.conf` |
| Certificate | `gemlab` (the ERP's own certificate is separate and untouched) |

---

## Step 1 — What you need before you start

**a) DNS records.** In the control panel where `baza-boutique.com` is managed,
create these **A records**, all pointing at the server's public IP address —
the same address `operation.baza-boutique.com` already points at:

| Record (name) | Type | Value | For |
| --- | --- | --- | --- |
| `gemlab` | A | the server's IP | GEM LABS — public site and certificate verification |
| `gemlabos` | A | the server's IP | GEM LABS — staff application |
| `api.gemlab` | A | the server's IP | GEM LABS — API (the ERP connects here) |
| `verify` | A | the server's IP | ERP — item QR pages (see ERP `DEPLOY.md`) |

The fourth record belongs to the ERP, not to GEM LABS; it is listed here only
so you can create all four in one visit. Nothing in this guide configures it.

DNS changes can take from a few minutes to an hour to spread. Check from the
server (step 2 does this for you as well):

```bash
getent hosts gemlab.baza-boutique.com gemlabos.baza-boutique.com api.gemlab.baza-boutique.com
```

**You should see** three lines, each starting with the server's public IP.

**b) Have these ready:**

- the e-mail address Let's Encrypt should warn if a certificate ever fails to renew;
- the e-mail address for the **Super Admin** (the platform owner's own login);
- the e-mail address for the **GRL Owner** (the first staff login for Gem Research Lab Ceylon);
- a password manager (or other safe place) for two new passwords and one settings file.

**c) Connect to the server** and confirm the ERP is where this guide expects it:

```bash
ssh youruser@your-server
ls ~/bazaweb/docker-compose.yml && docker --version && docker compose version
```

**You should see** the file path printed back, a Docker version and a Compose
version (v2 or newer). If the ERP lives in a different folder, find it with
`docker compose ls` (column *CONFIG FILES*) and, for the rest of this guide,
put `ERP_DIR=/that/folder` in front of every `./scripts/shared-server.sh`
command — for example `ERP_DIR=/srv/bazaweb ./scripts/shared-server.sh check`.

---

## Step 2 — Get the code

```bash
cd ~
git clone -b feature/certificate-preview https://github.com/Baza-web/gemlab.git gemlab
cd ~/gemlab
```

The repository is private: use the same GitHub login or access token you used
when the ERP was cloned.

**You should see** `ls` list `DEPLOY.md`, `docker-compose.prod.yml` and a `scripts` folder.

**Way back:** `rm -rf ~/gemlab` — nothing else exists yet.

## Step 3 — Check that the server has room

GEM LABS brings its own database, file storage and a headless browser (for
PDFs), so check before installing next to a live ERP:

```bash
cd ~/gemlab
./scripts/shared-server.sh check
```

This changes nothing. It reads the same numbers you can look at yourself:

```bash
free -h                  # memory: look at the "available" column
df -h /                  # disk: look at "Avail"
docker stats --no-stream # what the ERP's containers use right now
```

**You should see** `Result: ready.` (or `usable, with the warnings above`).

| | Minimum | Comfortable |
| --- | --- | --- |
| Memory **available** (with the ERP running) | 1.5 GB to run, **3 GB (RAM + swap) to build** | 3 GB or more |
| Free disk | 8 GB | 15 GB or more |
| Whole server (ERP + GEM LABS together) | 4 GB RAM + 4 GB swap, 2 CPUs | **8 GB RAM, 4 CPUs, 80 GB disk** |

GEM LABS normally uses 1–1.5 GB of memory. Each container has a ceiling
(about 2.7 GB in total) so that a runaway process cannot starve the ERP, and the
installer builds the three applications one at a time for the same reason.

**If memory is tight**, add 4 GB of swap (safe, takes ten seconds, survives reboots):

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

**You should see** a `Swap:` line with `4.0Gi` total. Then run the check again.
If the check still says *not enough*, the server needs a larger plan before
you continue (resize it with your hosting provider; nothing here needs redoing).

**If disk is tight:** `docker image prune -a` removes images no container uses
(safe; it asks first). `docker system df` shows what takes the space.

## Step 4 — Create the settings file

```bash
cd ~/gemlab
cp .env.production.example .env
./scripts/generate-secrets.sh --write .env
grep -E '^(WEB_HOST|GEMLABOS_HOST|API_HOST)=' .env
```

The second command fills in every password and key with a fresh random value
(it never shows them, and it never changes a value that is already there).

**You should see** one line starting `Filled in .env:` that names eight settings, then the three addresses:

```
WEB_HOST=gemlab.baza-boutique.com
GEMLABOS_HOST=gemlabos.baza-boutique.com
API_HOST=api.gemlab.baza-boutique.com
```

Now **save a copy of `~/gemlab/.env` in your password manager.** A backup
cannot be fully restored without it. Never e-mail it and never add it to git
(git already ignores it).

**Way back:** `rm ~/gemlab/.env` and repeat this step.

## Step 5 — Let the ERP's web server reach GEM LABS

```bash
cd ~/gemlab
./scripts/shared-server.sh connect-nginx
```

What this does: creates the Docker network `gemlab_edge`, attaches the ERP's
**running** nginx container to it (nginx is not restarted — the ERP does not
blink), and writes `~/bazaweb/docker-compose.override.yml` so the attachment
is still there after future ERP updates. The ERP's own `docker-compose.yml`
is not touched.

**You should see** a list of `OK:` lines, among them `the ERP's nginx is running and
was not restarted`, ending with `nginx answers on port 80`.
Then open the ERP in your browser and confirm it works as before.

**Way back:** `./scripts/shared-server.sh disconnect` (also without a restart).

## Step 6 — Build and start GEM LABS

```bash
cd ~/gemlab
./scripts/deploy.sh
```

This takes 10–20 minutes the first time. It checks the settings, builds the
three applications one at a time, starts everything and waits until each part
reports healthy. The database tables are created automatically.

**You should see**, at the end:

```
    OK: postgres, redis, storage, api, gemlabos and web are healthy
Done. Running version: ...
```

Nothing is reachable from the internet yet — that is steps 7–9.

**Way back:** `docker compose down` in `~/gemlab` stops GEM LABS and keeps its
data. The ERP is unaffected either way. If the build stops with `Killed` or
`exit code: 137`, the server ran out of memory: add swap (step 3) and run
`./scripts/deploy.sh` again — it continues where it stopped.

## Step 7 — Add the three addresses to the web server (http only, for now)

```bash
cd ~/gemlab
./scripts/shared-server.sh nginx-http
```

This puts one file, `~/bazaweb/nginx/conf.d/gemlab.conf`, into the ERP's
nginx. The script tests the complete nginx configuration first
(`nginx -t`, inside the container); only if the test passes does it ask nginx
to reload, which does not drop any connection. If the test fails, the file is
removed again and nginx is not reloaded.

**You should see** `OK: nginx -t passes with the new file`, `OK: nginx reloaded`
and three lines `http://... is answered by the GemLab block`. Check the ERP in
your browser once more.

**Way back:** `./scripts/shared-server.sh disconnect`.

## Step 8 — Get the security certificate

First a rehearsal against Let's Encrypt's test service — it issues nothing
and cannot use up any limit:

```bash
cd ~/gemlab
./scripts/shared-server.sh issue-cert you@example.com --dry-run
```

**You should see** `The dry run was successful.` and `OK: the rehearsal succeeded`.

Then for real (replace the e-mail address with yours in both commands):

```bash
./scripts/shared-server.sh issue-cert you@example.com
```

**You should see** `Successfully received certificate.` and
`OK: certificate issued: /etc/letsencrypt/live/gemlab/`.

This runs the same certbot the ERP uses, exactly as the ERP's guide does:

```bash
cd ~/bazaweb
docker compose run --rm --entrypoint certbot certbot certonly --webroot -w /var/www/certbot \
  --cert-name gemlab -d gemlab.baza-boutique.com -d gemlabos.baza-boutique.com -d api.gemlab.baza-boutique.com \
  --email you@example.com --agree-tos --no-eff-email --non-interactive
```

`--cert-name gemlab` makes it a separate certificate; the ERP's certificate
is not read, changed or re-issued. Renewal is automatic: the ERP's certbot
container renews every certificate in its folder, and the ERP's weekly job
(`./scripts/renew-cert.sh`, see `crontab -l`) reloads nginx so it picks them up.

**If the rehearsal fails** with `Challenge failed for domain ...`: that
address does not point at this server yet. Fix the DNS record (step 1), wait,
and run the rehearsal again. Nothing was changed.

## Step 9 — Switch on https

```bash
cd ~/gemlab
./scripts/shared-server.sh nginx-https
```

Replaces `gemlab.conf` with the full https configuration — again tested with
`nginx -t` first and put back automatically if the test fails. The script
refuses to run before the certificate exists, because nginx would not start
with a missing certificate file.

**You should see:**

```
    OK: nginx -t passes with the new file
    OK: nginx reloaded (no connections dropped)
    OK: http still answers (used for certificate renewals and the redirect to https)
    OK: https://api.gemlab.baza-boutique.com/api/v1/health -> 200 (certificate valid, API reachable)
    OK: https://gemlab.baza-boutique.com/ -> 200
    OK: https://gemlabos.baza-boutique.com/login -> 200
```

**Way back:** `./scripts/shared-server.sh disconnect` removes GEM LABS from
nginx completely; `./scripts/shared-server.sh status` shows what is in place
at any time.

## Step 10 — Create the first accounts

A new installation has **no** user accounts and no default passwords. Create
the two first logins — you type each password twice; nothing is shown while
you type, and nothing is written to any log:

```bash
cd ~/gemlab
docker compose exec api gemlab-bootstrap
```

It asks for:

1. **Super Admin** e-mail and password — the platform owner's own login. It
   manages laboratories. It is not used day to day and has no screen yet (it
   works through the API only).
2. **GRL Owner** e-mail and password — the first staff login for **Gem
   Research Lab Ceylon**, with full access to the lab in GemlabOS.

Passwords need at least 12 characters, must differ from each other, and must
not be an obvious one. The laboratory itself is created for you, with the
certificate number prefix **GRL** (certificates are numbered `GRL-2026-000001`, ...).

**You should see:**

```
Created Super Admin ...
Created GRL Owner ...
  Laboratory           : Gem Research Lab Ceylon [ACTIVE], certificate prefix "GRL"
  Laboratory login name: gem-research-lab-ceylon
```

Running the command again is safe: it never changes an existing account and
only offers to create what is missing. Other commands:

```bash
docker compose exec api gemlab-bootstrap status          # what exists (no secrets shown)
docker compose exec api gemlab-bootstrap reset-password  # forgot a password
```

## Step 11 — Sign in and check

Open `https://gemlabos.baza-boutique.com` and sign in with:

- **Laboratory:** `gem-research-lab-ceylon`
- **Email:** the GRL Owner e-mail, in lower case
- **Password:** the one you chose

Then run the read-only health check (safe at any time, creates nothing):

```bash
cd ~/gemlab
./scripts/smoke-test.sh health
```

**You should see** a list of `PASS` lines and `RESULT: all checks passed.`

## Step 12 — Switch on the nightly backup

```bash
mkdir -p ~/gemlab-backups
(crontab -l 2>/dev/null; echo "30 1 * * * cd $HOME/gemlab && ./scripts/backup.sh >> $HOME/gemlab-backups/backup.log 2>&1") | crontab -
crontab -l | grep gemlab
cd ~/gemlab && ./scripts/backup.sh
```

**You should see** the new line in the list (the ERP's own lines are kept),
then `Backup complete. Database dumps kept: 1`. It runs every night at 01:30,
half an hour before the ERP's backup. See [Backups](#backups).

## Step 13 — Tell the ERP where GEM LABS lives

```bash
cd ~/bazaweb
grep -q '^GEMLAB_API_BASE_URL=' .env || echo 'GEMLAB_API_BASE_URL=https://api.gemlab.baza-boutique.com' >> .env
docker compose up -d --build app
```

After that, an ERP Owner can paste a Partner API key into the ERP's
**Settings** and press *Test connection*. The key is issued from GEM LABS by
GRL staff; the ERP's own `DEPLOY.md` ("GemLab certification") describes that side.

Installation is complete.

---

## Updating

```bash
cd ~/gemlab
git pull
./scripts/deploy.sh
```

`deploy.sh` backs up the database first, builds the new version while the old
one keeps running, keeps the old version for rollback, then switches over
(the applications are unavailable for well under a minute; the ERP is not
touched). Database changes are applied automatically at start, and so are
new built-in permissions and role grants that a version brings — existing
accounts, passwords and data are never changed by this.

If the update changed anything under `deploy/nginx/` (`git log -p -1 deploy/nginx/`
shows it), also run `./scripts/shared-server.sh nginx-https` — tested before
reload, as in step 9.

## Rolling back

If the new version misbehaves:

```bash
cd ~/gemlab
./scripts/rollback.sh
```

**You should see** `OK: previous version is running and healthy`. This takes
seconds: it switches back to the images that were running before the last
update. It does **not** undo database changes — the previous version runs on
the updated database. If an update damaged data, restore the backup that
`deploy.sh` took just before it ([Restoring a backup](#restoring-a-backup)).

## Backups

`./scripts/backup.sh` (nightly, step 12) writes to `~/gemlab-backups`, which
is on the server's disk but **outside** Docker's storage, so removing a
container or a volume cannot remove the backups:

| Path | Contents |
| --- | --- |
| `db/gemlab-db-<date>_<time>.dump` | The whole database (checked for readability as it is written) |
| `files/current/` | Every uploaded photo and document as an ordinary file (`buckets/`), with its stored details (`meta/`) |
| `files/snapshots/<date>/` | The files as they were on that day |
| `config/gemlab.env` | A copy of `.env` |
| `backup.log` | One entry per night |

Backups older than 14 days are deleted, but only after a successful new one.
To keep more: put `GEMLAB_BACKUP_RETENTION_DAYS=30` in front of the command in
the cron line.

Check now and then: `tail -3 ~/gemlab-backups/backup.log` should end with
`Backup complete.` and yesterday's date.

**These backups are on the same server and are not encrypted.** If the server
is lost, they are lost with it. Copy `~/gemlab-backups` somewhere else
regularly — for example, from your own computer:

```bash
rsync -a youruser@your-server:gemlab-backups/ ~/gemlab-backups-copy/
```

The folder contains customers' details and password hashes: store copies as
carefully as the server itself.

### Restoring a backup

```bash
cd ~/gemlab
ls ~/gemlab-backups/db/ ~/gemlab-backups/files/snapshots/
./scripts/restore.sh ~/gemlab-backups/db/gemlab-db-2026-12-23_013000.dump ~/gemlab-backups/files/snapshots/2026-12-23
```

(Use a dump and a snapshot from the same day.) It checks that the dump is
readable before touching anything, asks you to type `RESTORE`, stops the
applications, **saves the current database first** as
`~/gemlab-backups/db/pre-restore-<time>.dump`, loads the backup, copies the
files back and starts everything.

**You should see** `OK: GEM LABS is running on the restored data`. Then sign
in and open a certificate you know.

**Way back:** restore the `pre-restore-...dump` file the same way.

**On a brand-new server:** do steps 1–9 there, but in step 4 use the saved
copy of `.env` (from `config/gemlab.env` or your password manager) instead of
generating a new one; then copy `gemlab-backups` over and run the restore
command. Skip step 10 — the accounts come back with the data.

## Turning on Google Drive backup

GEM LABS can keep a copy of every issued certificate in a Google Drive folder.
The feature and its exact set-up are described in
[`docs/drive-backup.md`](docs/drive-backup.md) — follow that document; in
short, it has you create a Google OAuth client and then fill these lines in
`~/gemlab/.env`:

```
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_DRIVE_REDIRECT_URI=
```

`GOOGLE_DRIVE_REDIRECT_URI` must be exactly the redirect address registered
with Google: take it from `docs/drive-backup.md`, do not guess it.
`DRIVE_TOKEN_ENCRYPTION_KEY` was already generated in step 4 — leave it as it
is. The other values that feature needs (`GEMLABOS_BASE_URL`, `CHROMIUM_PATH`,
`RENDER_BASE_URL`, `CHROMIUM_NO_SANDBOX`, `GEMLABOS_INTERNAL_API_BASE_URL`) are set automatically. Apply the change with:

```bash
cd ~/gemlab && docker compose up -d api
```

Until these are filled in, GEM LABS runs normally without the feature.

To check that this server can make the PDF copies (before or after connecting
Google; nothing is stored or uploaded), run it on a certificate you have
issued, or leave the number out for the latest one:

```bash
docker compose exec api gemlab-pdf-check GRL-2026-000001
```

Every line should say `OK`. If one says `FAIL`, the reason is next to it.

## Turning on e-mails to clients

A laboratory can tell its clients by e-mail when a certificate is ready
([`docs/client-emails.md`](docs/client-emails.md)). The messages go through
**Resend** (resend.com), so the server itself needs no mail server.

1. Create an account at resend.com and add a domain to send from. A
   subdomain such as `mail.baza-boutique.com` keeps these messages apart from
   your normal mail.
2. Resend shows a few DNS records. Add them where the domain's DNS is managed
   (Hostinger) and wait until Resend says **Verified**. Add only what is
   shown; do not replace existing records.
3. In Resend, create an API key with **Sending access** only.
4. Fill these lines in `~/gemlab/.env` on the server. Never send the key by
   chat or e-mail:

   ```
   RESEND_API_KEY=
   CLIENT_EMAIL_FROM=certificates@mail.baza-boutique.com
   ```

5. Apply it:

   ```bash
   cd ~/gemlab && docker compose up -d api
   ```

6. In GemlabOS, sign in as Owner or Admin, open **Settings → E-mails to your
   clients**, press **Send me a test**, and check that it arrives and is not
   in spam. Only then fill in the reply address and switch it on.

Nothing is sent to any client until a laboratory switches it on, and then only
about certificates finished from that moment. To stop everything at once, empty
`RESEND_API_KEY` and repeat step 5.

If a message is not sent, the reason is on the certificate's row in **Issued
Certificates** (button **E-mail**). "Sent" means Resend accepted it; whether it
reached the inbox is shown in Resend's own **Emails** list.

## Laboratories' own certificate designs

Each laboratory sends its own certificate under **Settings → Your own
certificate design** and later approves the finished design there. You prepare
the designs. Nothing has to be switched on: updating GEM LABS
(see *Updating*) creates the tables by itself.

1. Open `https://<GEMLABOS_HOST>/platform/login` and sign in with the platform
   owner's e-mail address and password from Step 10. A laboratory's account
   does not work there.
2. **To do** lists what laboratories sent. Open one, upload the clean artwork
   (without a stone's details, at least 300 dots per inch, best as a PDF), and
   check the paper size.
3. Place each detail on the page. The laboratory's sample can be laid over it
   with the slider, to line things up. Look at **Very long text** too.
4. Press **Send to the laboratory**. It can use the design once it has approved
   it.

**Optional: the AI helper.** It reads the laboratory's sample and suggests
where the details go; you correct them. It needs an API key from
console.anthropic.com and is billed there by use. The sample picture is sent to
Anthropic when you press the button, never before, and Anthropic keeps
requests to this model for 30 days.

1. Fill this line in `~/gemlab/.env` on the server. Never send the key by chat
   or e-mail:

   ```
   ANTHROPIC_API_KEY=
   ```

2. Apply it: `cd ~/gemlab && docker compose up -d api`

To use another Claude model, set `CERTIFICATE_STYLE_AI_MODEL` as well. To
switch the helper off, empty `ANTHROPIC_API_KEY` and repeat step 2.

## Connecting to the list of clients in the ERP

The platform owner decides in the ERP which clients may use which system
([`docs/platform-access.md`](docs/platform-access.md)). Until this is
connected, a tick there stops no laboratory.

1. In the ERP open **SaaS Business → Clients → Which systems obey this list →
   GemLab OS** and press **Make a connection key**. It is shown once.
2. Fill these lines in `~/gemlab/.env` on the server. Never send the key by
   chat or e-mail:

   ```
   PLATFORM_ACCESS_URL=https://operation.baza-boutique.com
   PLATFORM_ACCESS_KEY=
   ```

3. Apply it: `cd ~/gemlab && docker compose up -d api`
4. Sign in to GemlabOS once. The ERP then says **Connected** for GemLab OS, and
   the laboratory appears under **Not on the list yet**. Put it on the list.

To disconnect, empty `PLATFORM_ACCESS_KEY` and repeat step 3.

## Printing from the lab computer

Certificates are printed from the browser on the computer the printer is
attached to — nothing is installed on the server. Use **Chrome** or **Edge**.
Open the certificate in GemlabOS, choose **Preview**, then **Print**
(or Ctrl+P), and in the print dialog set, under *More settings*:

| Setting | Value |
| --- | --- |
| Margins | **None** |
| Background graphics | **On** (ticked) |
| Scale | **100** (not "Fit to page") |
| Headers and footers | Off |

Paper size depends on what you are printing:

| Document | Paper size |
| --- | --- |
| Certificate / report | **A4** |
| A laboratory's own design | the size shown above the preview, for example **210 × 148 mm** |
| Advanced Report | **99 × 210 mm** |
| Terms & Limitation page | **A4, landscape** |
| PVC card | **85.6 × 53.98 mm** — or **91.6 × 59.98 mm** when *Include 3 mm bleed* is ticked |

99 × 210 mm and the two card sizes are not in the standard list: add them
once as a **custom paper size** in the printer's own settings (Windows:
*Printers & scanners → your printer → Printing preferences*; a PVC card
printer's driver has its card size built in or lets you define it there).
After that they appear in the browser's *Paper size* list.

If a print comes out with white edges, a missing background or the wrong
size, one of the four settings above was changed — the browser remembers them
per printer, so they normally only need setting once.

---

## Troubleshooting

Find the exact text you see.

**`required variable POSTGRES_PASSWORD is missing a value: Set POSTGRES_PASSWORD in .env`** (or another name)
— A setting in `~/gemlab/.env` is empty. Run `./scripts/generate-secrets.sh --write .env`. Nothing was started or changed.

**`network gemlab_edge declared as external, but could not be found`**
— The shared network is missing (seen from GEM LABS or, after step 5, from the ERP). Create it: `docker network create gemlab_edge`, then repeat the command that failed.

**`STARTUP ABORTED: DATABASE MIGRATION FAILED - the API was not started.`** (in `docker compose logs api`)
— An update's database change could not be applied; the API deliberately refuses to run on a half-updated database. Read the lines above it in the log. If they say `password authentication failed`, see the next entry. Otherwise go back to the working version with `./scripts/rollback.sh` and report the log lines.

**`password authentication failed for user "gemlab"`**
— `POSTGRES_PASSWORD` in `.env` no longer matches the password the database was created with. Put the original value back (from your saved copy of `.env`), then `docker compose up -d`. To really change it, see [Changing a password or key](#changing-a-password-or-key).

**`STARTUP ABORTED: JWT_ACCESS_SECRET still holds a placeholder value.`** / **`... is too short`** / **`The four JWT_*_SECRET values must all be different.`**
— Empty those four lines in `.env` (keep the names and the `=`), run `./scripts/generate-secrets.sh --write .env`, then `docker compose up -d api`.

**`STARTUP ABORTED: REFERENCE DATA SYNC FAILED - the API was not started.`**
— The built-in plans, permissions and roles could not be written. The lines above it in `docker compose logs api` say why (almost always the database being unreachable). `docker compose ps` should show `postgres` as healthy; then `docker compose up -d api`.

**`still not healthy after 300s: api(starting)`** (from `deploy.sh`)
— Look at `docker compose logs --tail 50 api`; one of the `STARTUP ABORTED` entries above will be there.

**`Killed`, or `exit code: 137`, during a build**
— Out of memory. Add swap (step 3) and run `./scripts/deploy.sh` again.

**`no space left on device`**
— `docker image prune -a`, then `df -h /`. See step 3.

**`502 Bad Gateway` on a GEM LABS address (the ERP works)**
— nginx is fine; the GEM LABS container behind that address is not running. `cd ~/gemlab && docker compose ps`, then `docker compose up -d`. This never affects the ERP's address.

**`502 Bad Gateway` on the ERP**
— Not caused by GEM LABS' files, but to rule them out in ten seconds: `cd ~/gemlab && ./scripts/shared-server.sh disconnect`, then look at `cd ~/bazaweb && docker compose ps`.

**`nginx rejected the new configuration`** (from `shared-server.sh`)
— The message above it is nginx's own explanation. The previous configuration was put back and nginx was not reloaded, so nothing changed. If it says `cannot load certificate`, run step 8 first.

**`Challenge failed for domain ...`** / **`Certbot failed to authenticate some domains`**
— That address's DNS record does not point at this server (yet), or port 80 is closed in the firewall. `getent hosts <address>` must show the server's IP. Always use `--dry-run` until it passes; the real command is limited to a few failures per hour.

**`These details don’t match`** when signing in (the API itself answers `Invalid credentials`)
— The e-mail must be typed in lower case and the *Laboratory sign-in name* must be `gem-research-lab-ceylon`. `docker compose exec api gemlab-bootstrap status` lists the accounts that exist; `... reset-password` sets a new password.

**`429 Too Many Requests`**, or `We couldn’t sign you in. Check your connection, wait a minute…`, when signing in
— More than ten sign-in attempts in a minute from one address. Wait a minute.

**`413 Request Entity Too Large`** when uploading
— A single file may be at most 25 MB.

**Staff are asked to sign in again during the day**
— A sign-in lasts `JWT_ACCESS_TTL` (12 hours as shipped). Change the value in `.env` (for example `8h` or `24h`), then `docker compose up -d api`.

**A browser shows `blocked by CORS policy`, or the QR code leads to the wrong address**
— The three addresses in `.env` were changed after the applications were built. They are built into the applications: run `./scripts/deploy.sh` and `./scripts/shared-server.sh nginx-https`.

**Photos are missing on a verification page**
— They are downloaded from `https://api.gemlab.baza-boutique.com/gemlab-files/...`. Run `./scripts/smoke-test.sh health`; if it passes, the photo link has simply expired (links last a few minutes) — reload the page.

**Something else**
— `cd ~/gemlab && docker compose ps` (what is running), `docker compose logs --tail 100 api` (what the API says), `./scripts/shared-server.sh status` (the nginx side), `./scripts/smoke-test.sh health` (the outside view).

### If the ERP already has a compose override

`connect-nginx` refuses to touch a `docker-compose.override.yml` it did not
write. In that case add these lines to the existing file by hand (merge them
into the `services:` and `networks:` sections that are already there), then
run `cd ~/bazaweb && docker compose config -q && docker compose up -d --no-deps nginx`
(this one restarts the ERP's nginx: a few seconds):

```yaml
services:
  nginx:
    networks:
      default: {}
      gemlab_edge:
        aliases:
          - gemlab.baza-boutique.com
          - gemlabos.baza-boutique.com
          - api.gemlab.baza-boutique.com

networks:
  gemlab_edge:
    external: true
```

`default: {}` matters: without it nginx would leave the ERP's own network.

---

## Security

**Firewall: only 22, 80 and 443.** If the ERP's guide has already set this up,
there is nothing to do; check with `sudo ufw status`. Otherwise:

```bash
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw enable
```

**Who can reach what:**

| Part | Reachable from the internet? |
| --- | --- |
| Public site, GemlabOS, API | Yes — only through nginx, only over https |
| Uploaded files | Only through links the API signs, valid for a few minutes, read-only |
| Database and Redis | **No.** They publish no port and sit on a private Docker network with no route in or out |
| File storage itself | **No.** It publishes no port and has no web console; nginx forwards only read requests for the one bucket, and storage answers only correctly signed ones |
| The applications' own ports | **No.** Only nginx can reach them, over `gemlab_edge` |

All three addresses send security headers (https only, no framing, no content
sniffing); the staff application and API ask search engines not to index them;
sign-in is limited to ten attempts a minute per address (by the ERP's nginx;
not in the Appendix A set-up). The applications run
without root rights inside their containers.

**No default passwords exist.** The development logins from the source code
are never created on this installation, and the API refuses to start with a
missing, sample or reused signing key.

### Changing a password or key

Do these only when there is a reason (someone left, a copy of `.env` leaked).
Afterwards, save the new `.env` in your password manager.

| What | How |
| --- | --- |
| A user's password | `docker compose exec api gemlab-bootstrap reset-password` |
| Sign-in keys (`JWT_*_SECRET`, four lines) | Empty the four values in `.env`, `./scripts/generate-secrets.sh --write .env`, `docker compose up -d api`. Everyone is signed out and signs in again. |
| `STORAGE_SECRET_ACCESS_KEY`, `REDIS_PASSWORD` | Empty the value in `.env`, `./scripts/generate-secrets.sh --write .env`, `docker compose up -d`. |
| `POSTGRES_PASSWORD` | The database must be told first: `docker compose exec postgres psql -U gemlab -d gemlab`, type `\password gemlab`, enter the new password twice, `\q`. Then put the same value in `.env` and `docker compose up -d`. |
| `GOOGLE_CLIENT_SECRET` | Create a new secret in Google Cloud Console, put it in `.env`, `docker compose up -d api`. |
| `RESEND_API_KEY` | Create a new key in Resend, put it here, restart the API, then delete the old key in Resend. Nothing is lost: waiting e-mails go out with the new key. |
| `DRIVE_TOKEN_ENCRYPTION_KEY` | Changing it makes the stored Google connection unreadable: afterwards, connect Google Drive again as in `docs/drive-backup.md`. |
| The https certificate | Nothing to do — renewed automatically. |
| A Partner API key (ERP connection) | Issued and revoked inside GEM LABS; paste the new key into the ERP's Settings. |

---

## Appendix A — Installing on a server of its own

Use this only if GEM LABS gets a server **without** the ERP (nothing else may
be using ports 80 and 443). GEM LABS then brings its own web server (Caddy),
which obtains and renews the certificates by itself.

Server: **4 GB RAM, 2 CPUs, 40 GB disk** (2 GB RAM works with 4 GB of swap,
builds are slow). Ubuntu 22.04 or 24.04 with Docker installed
(`curl -fsSL https://get.docker.com | sudo sh`, then
`sudo usermod -aG docker $USER` and log in again). Open ports 22, 80 and 443
([Security](#security)) and create the three GEM LABS DNS records from step 1,
pointing at this server.

```bash
cd ~ && git clone -b feature/certificate-preview https://github.com/Baza-web/gemlab.git gemlab && cd ~/gemlab
cp .env.production.example .env
./scripts/generate-secrets.sh --write .env
sed -i 's/^COMPOSE_PROFILES=.*/COMPOSE_PROFILES=proxy/' .env
sed -i 's/^ACME_EMAIL=.*/ACME_EMAIL=you@example.com/' .env     # your e-mail address
docker network create gemlab_edge
./scripts/deploy.sh
```

**You should see** `postgres, redis, storage, api, gemlabos and web are healthy`.
Within a minute the three addresses answer over https
(`./scripts/smoke-test.sh health`). Then continue with steps 10–12 above;
*Updating*, *Rolling back*, *Backups*, *Printing* and *Security* apply
unchanged. Steps 5, 7, 8, 9 and `shared-server.sh` are not used.

Certificate trouble in this mode: `docker compose logs proxy`.

## Appendix B — What is where

| File | Purpose |
| --- | --- |
| `.env` | All settings and secrets for this server (never in git) |
| `.env.production.example` | The template for it, with every setting explained |
| `docker-compose.prod.yml` | What runs: database, Redis, file storage, API, GemlabOS, public site, optional proxy |
| `scripts/deploy.sh`, `rollback.sh` | Install / update, and go back one version |
| `scripts/backup.sh`, `restore.sh` | Nightly backup, and restoring one |
| `scripts/shared-server.sh` | Everything that touches the ERP's nginx (`check`, `connect-nginx`, `nginx-http`, `issue-cert`, `nginx-https`, `status`, `disconnect`) |
| `scripts/smoke-test.sh health` | Read-only check from the outside |
| `scripts/generate-secrets.sh` | Fills empty secrets in `.env` |
| `deploy/nginx/` | The two nginx files installed in steps 7 and 9 |
| `deploy/caddy/` | Web server configuration for Appendix A |

Memory ceilings per container (changeable in `.env`, see the template):
API 1 GB (includes the headless browser — only one runs at a time),
database 512 MB, file storage 256 MB, GemlabOS 384 MB, public site 384 MB,
Redis 160 MB.
