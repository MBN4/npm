# NMWA Blood Donation Portal — Deployment, Backup & Recovery

Naveed Medical Welfare Association (NMWA) blood donation and welfare management system,
integrated into the existing annnmp.com website. No new hosting, domain or DNS changes are needed.

## 1. Architecture (what runs where)

| Piece | Where | Path |
|---|---|---|
| Public Blood Donor Portal (request blood, become a donor, camps, tracking, donor self-service) | Vercel (existing `client/` project) | `https://annnmp.com/blood/` |
| Restricted welfare dashboard | Vercel (same project) | `https://annnmp.com/welfare/` |
| API | Existing Fly.io app `nmp-api` (Express) | `/api/welfare/public/*` (no login), `/api/welfare/*` (staff JWT) |
| Database | Existing SQLite file on the Fly volume `nmp_data` (`/app/data/nmp.sqlite`) | tables `welfare_*` |
| Private uploads (medical documents, donor photos) | Same Fly volume | `/app/data/welfare-uploads/` |

Why not Supabase: the project already has a persistent production database (SQLite on a Fly
volume) with staff accounts, roles, audit logging and backups. Adding a second database would
split staff logins and backups for no benefit at this scale. The welfare tables are plain SQL
(`server/src/welfare/schema.ts`) and can be ported to PostgreSQL later if volumes grow.

Vercel already forwards `/api/*` to `nmp-api.fly.dev` (`client/vercel.json`); the new rewrites add
`/blood` and `/welfare`. The home page's “Blood Donor Portal” links now open `/blood/`; old `#blood`
links redirect there. Pharmacy, admin and study pages are unchanged.

## 2. Database schema & migrations

* Source: `server/src/welfare/schema.ts` (`initWelfareSchema`). It runs on every server start
  from `initDatabase()` and is idempotent (`CREATE TABLE IF NOT EXISTS`, `INSERT OR IGNORE`).
  Schema version is stored in `welfare_meta.schema_version`.
* Tables: `welfare_donors`, `welfare_requests`, `welfare_request_status_history`,
  `welfare_request_notes`, `welfare_matches` (donor matching/coordination), `welfare_donations`,
  `welfare_camps`, `welfare_camp_registrations`, `welfare_consents` (append-only consent ledger),
  `welfare_files`, `welfare_notifications`, `welfare_notification_reads`, `welfare_settings`.
  Staff accounts, roles and audit logs reuse the existing `users`, `roles`, `permissions`,
  `role_permissions` and `audit_logs` tables.
* Roles created automatically (fixed ids 101–103): **Welfare Super Admin**, **Welfare Admin**,
  **Welfare Staff**, plus 12 `welfare_*` permissions. The pharmacy **Admin** account is the system
  Super Administrator. Grants are seeded once; later edits made in the dashboard are preserved.
* Duplicate prevention: unique active phone number, CNIC HMAC, name + date of birth checks.

## 3. Environment variables (Fly.io secrets)

Template: `server/.env.production.example`. Set secrets — never commit them:

```bash
fly secrets set WELFARE_DATA_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")" -a nmp-api
```

```bash
fly secrets set WELFARE_PUBLIC_URL=https://annnmp.com -a nmp-api
```

Optional e-mail alerts (create a free Resend account and verify the annnmp.com sending domain;
this adds DNS records at Hostinger — only do it if you want e-mail alerts):

```bash
fly secrets set RESEND_API_KEY=re_xxx WELFARE_EMAIL_FROM="NMWA Blood Portal <welfare@annnmp.com>" -a nmp-api
```

WhatsApp hand-off (no API key needed): after a public request or donor registration, the visitor's
WhatsApp opens with the details typed to the number in dashboard *Settings* (default +92 303 4099880).

Optional automated WhatsApp/SMS: set `WELFARE_WEBHOOK_URL` (+ `WELFARE_WEBHOOK_SECRET`) to an authorised
gateway endpoint. It receives `{event, title, body, severity, link}` — no phone numbers or names.

**Important:** `WELFARE_DATA_KEY` encrypts CNICs and protects tracking/access codes. Set it
*before* real data is collected and never change it. Keep a copy in the owner's password manager.
Also make sure `JWT_SECRET` is set to a long random value in production (staff login tokens).

### Where the key is kept, and what to do if a laptop is lost

The key (`WELFARE_DATA_KEY`, set 30 Nov 2026) is kept in exactly two places:

1. **Fly.io** — stored as a secret on the `nmp-api` app. The server reads it from there. It cannot be
   read back out (`fly secrets list` shows only its name and a digest), so this copy is not a backup.
2. **The owner's password manager** — the only copy a person can read.

It is **not** stored on any laptop, in this repository, or in any file. The welfare data (donors,
requests, ID card numbers) is also not on any laptop; it lives only in the database on the Fly volume.

**Keep a second offline copy** (for example written on paper in a locked drawer, or in a second
password manager). If the Fly.io secret were ever deleted *and* the password manager were lost,
stored CNICs could no longer be decrypted and every donor would need a new access code.

**If a laptop used for this system is lost or stolen** — the website keeps working; do this from
another device the same day:

1. **Fly.io:** sign in at fly.io with the owner account, change the password, and remove the lost
   device's access under *Account → Access tokens* (revoke every token you do not recognise).
2. **GitHub:** change the password and sign out the lost device under *Settings → Sessions*; remove
   any personal access tokens it used under *Settings → Developer settings*.
3. **Password manager:** change the master password and sign out other devices.
4. **Vercel:** change the password and remove unknown sessions/tokens.
5. **Staff dashboard:** if a staff login was saved in that laptop's browser, reset that person's
   password in *Staff & permissions*.

You do **not** need to change `WELFARE_DATA_KEY` after a lost laptop: it was never on the laptop.
Changing it would make stored CNICs unreadable. Only change it if you believe the key itself leaked,
and then ask the technical team first, because existing encrypted CNICs must be re-entered.

## 4. Deploying

1. Merge the branch after approval (production deploy needs owner approval).
2. **API (Fly.io):** from `server/`, run `fly deploy -a nmp-api`. On start the server creates the
   welfare tables and roles automatically. Check `https://nmp-api.fly.dev/api/health`.
3. **Website (Vercel):** pushing to the production branch rebuilds `client/`. A Vercel preview
   deployment is created automatically for the branch/PR — use it with synthetic records first.
   Note: preview deployments also proxy `/api` to the *production* API (existing `vercel.json`),
   so use only clearly synthetic test records on previews, then delete them.
4. Create staff: sign in at `/welfare/` with the pharmacy **admin** account → *Staff & permissions* →
   *Add staff member*. Then set alert e-mails and the public helpline in *Settings*.

## 5. Backups

* **Fly volume snapshots** (automatic, daily, kept 5 days by default):
  `fly volumes list -a nmp-api` then `fly volumes snapshots list <volume-id>`.
* **Manual hot backup** of the SQLite DB (includes all welfare tables) from the pharmacy admin
  panel *Settings → Backup*, or on the server:
  ```bash
  fly ssh console -a nmp-api -C "sqlite3 /app/data/nmp.sqlite \".backup '/app/data/backup-$(date +%F).sqlite'\""
  ```
  Uploads: `fly ssh sftp shell -a nmp-api` then `get -r /app/data/welfare-uploads`.
* Recommended: weekly off-site copy (download the backup file + uploads folder) to owner-controlled storage.

## 6. Recovery

1. Restore a volume snapshot: `fly volumes create nmp_data --snapshot-id <id> -a nmp-api`, then
   point the machine at the new volume (or restore the `.sqlite` file into `/app/data/` and restart).
2. Restart: `fly machine restart -a nmp-api`. The schema initialiser is safe to re-run.
3. Verify: sign in at `/welfare/`, check dashboard counts and open a recent request.
4. If `WELFARE_DATA_KEY` was lost, CNICs cannot be decrypted and donors need new access codes
   (donor record → *New access code*); everything else keeps working.

## 7. Security summary

* Server-side RBAC on every `/api/welfare/*` route; hidden buttons are never the only control.
* Public endpoints: input validation, honeypot, per-IP and global rate limits, no enumeration
  (same response for wrong reference/code), tracking & access codes stored as keyed hashes.
* Donor phone, CNIC, address and photos are never returned by public endpoints. Staff without
  “manage donors” see masked phones; CNIC reveal and personal-data exports are separately
  permissioned and audit-logged. Contact release requires both parties' recorded consent.
* Uploads: 5 MB max, content-sniffed (PDF/JPG/PNG/WebP), random filenames, outside any public
  folder, served only via authenticated route with `no-store` and a sandbox CSP.
* Retention: requester details auto-anonymised N months after closure (default 24); donor
  right-to-erasure from the donor record. All actions recorded in `audit_logs`.
* Staff password reset (`POST /api/auth/forgot-password`, shared by pharmacy and welfare logins):
  in production the 6-digit code is no longer shown on screen. It is e-mailed to the administrator
  address when `RESEND_API_KEY` is set, and is always written to the server log
  (`fly logs -a nmp-api`). Five wrong codes cancel it.
