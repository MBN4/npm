# NMWA Blood Donation Portal — Test Results

Run on 30 Nov 2026 against synthetic records only, using a throw-away SQLite database.

## Automated API acceptance tests — `server/src/tests/welfare.test.ts` (25/25 passing)

Run: `npm --prefix server exec vitest run src/tests/welfare.test.ts`

| Acceptance criterion | Covered by |
|---|---|
| Public blood request with only group + phone | `accepts a blood request with only blood group and contact number` |
| Validation, spam honeypot, rate limiting | `rejects a request without…`, `rejects honeypot…`, `rate limits public submissions` |
| Persistent storage & automatic request IDs (NMW-1001…) | `stores requests permanently with sequential references` |
| Secure public tracking (no enumeration, no PII) | `tracks a request only with the right secret` |
| Donor registration, donor ID, never auto-eligible, CNIC encrypted | `registers a donor, issues a donor ID…` |
| Duplicate detection (public + staff) | `holds duplicate registrations…`, `detects duplicates before staff create a donor` |
| Donor self-service availability & consent withdrawal | `lets donors update availability and withdraw consent…` |
| Restricted admin login / unauthorised access blocked | `rejects anonymous and non-welfare staff`, `welfare staff cannot export…` |
| Field-level privacy for staff | `welfare staff see masked donor phones and only assigned requests` |
| Real (not fabricated) dashboard statistics | `reports real database statistics` |
| Blood group & location filtering | `filters donors by blood group and city` |
| Donor matching (group, city, area ranking, consent, recent donors) | `suggests available, consenting O+ donors…` |
| Assignment, status workflow with history | `assigns, shortlists, and moves through statuses with history` |
| Consent-based contact sharing | `only shares contacts after BOTH parties consent` |
| Donation outcome & fulfilment | `records the donation outcome and fulfils the request` |
| Blood camps, online + on-site registration, central DB sync | `creates a camp…`, `registers donors on-site and online…` |
| Reports, CSV/XLSX export, PII export restriction + audit | `produces reports and aggregate exports`, `restricts personal-data exports…` |
| Existing site unaffected | `health and pharmacy auth still work` |

Full server suite: 152 passed, 8 failed. The 8 failures (inventory, POS, patient-edit,
Schedule B/D) are pre-existing: the identical set failed on this checkout before any welfare changes were made
because those suites share the developer database file. No previously passing test regressed.

## Browser end-to-end — `scripts/welfare-e2e.cjs` (Playwright, Chromium)

Mobile (iPhone 13) and desktop (1360×900): home → Blood Donor Portal → emergency request →
confirmation with reference + tracking code → tracking timeline → donor registration →
staff login → dashboard → request → suggested donors → shortlist → contacted → confirmed →
donor consent → contact sharing → donor registry → new camp → camp-desk registration →
reports → public camps page → staff dashboard on mobile.
Result: passed, **0 console/page errors, no horizontal overflow on mobile** (public and staff).

## Builds

* `client`: `tsc && vite build` — passes (new entries `blood/` and `welfare/`).
* `server`: `tsc --noEmit` — passes.
