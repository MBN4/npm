# NMWA Welfare Dashboard — Administrator & Staff Guide

Sign in at **https://annnmp.com/welfare/** with your staff username and password.
Your session ends when you close the browser tab. Everything you do is recorded in the audit log.

## Who can do what

| Role | Can |
|---|---|
| **Pharmacy Admin** (system Super Administrator) | Everything |
| **Welfare Super Admin** | Everything in welfare: staff accounts, permissions, settings, retention, CNIC reveal, personal-data exports, audit log |
| **Welfare Admin** | Donors (add/edit/archive/merge), all requests, assignment, contact sharing, camps, reports |
| **Welfare Staff** | Register donors (desk and camps), work on requests **assigned to them**, camp attendance |

Super Admins can change which permissions each welfare role has in *Staff & permissions*.

## WhatsApp alerts

When someone submits a blood request or registers as a donor, WhatsApp opens on their device with
the details already typed, addressed to the welfare WhatsApp number (default **+92 303 4099880**):
the WhatsApp app on phones, WhatsApp Web on computers. They press **Send**. The request is saved in
the dashboard either way, even if they never press Send. Change the number in *Settings*.

## Daily workflow — a blood request

1. **New requests** arrive from annnmp.com/blood (or log a phone call with *Log phone request*).
   Emergencies are red and sorted first; the bell shows notifications. Requests left in
   *New* for 6 hours (configurable) trigger a reminder.
2. Open the request → **assign** it to a coordinator → move it to *Under Review*.
3. **Suggested donors** lists active, available donors who consented to contact, with the same
   blood group, nearest area first, hiding donors who gave blood in the last 90 days. Widen to all
   cities, include compatible groups, or include recent donors if needed. Tick donors → *Shortlist*.
4. Call each donor. Mark **Contacted**, then **Confirmed** (willing and available), **Unreachable** or
   **Declined**. Donors can also respond themselves in Donor self-service using the request reference.
5. **Consent:** record the donor's consent to share their number (*Share consent*), and check the
   requester's consent (given on the web form, or record it with *Record consent*).
6. **Share contacts** (Welfare Admin and above) — only enabled when both have consented. The
   dialog shows both numbers; pass each only to the other party.
7. The **hospital or blood bank** screens the donor and confirms suitability. Never tell a donor
   they are medically eligible — registration does not mean eligibility.
8. **Record donation** on the donor's row once it happened, then set the request to *Fulfilled*
   (or *Closed — Donor Unavailable* / *Cancelled*). Requesters see progress on the tracking page.

Statuses: New Request → Under Review → Searching Donors → Contacting Donors → Donor Confirmed →
Contact Shared → Donation Scheduled → Fulfilled (or Cancelled / Closed — Donor Unavailable).
Only sensible transitions are offered; closed requests can be re-opened to *Under Review*.

## Donor registry

* Search by name, donor ID, phone or last 4 CNIC digits. Filter by blood group, city, area,
  availability, consent, source, camp, screening status and last donation date.
* *Register donor*: the form warns about existing donors with the same phone/CNIC while you type.
  Give the donor their **Donor ID and access code** — they need both for self-service.
* **Needs review** tab: public registrations that matched an existing donor. Open one and either
  *Merge* it into the existing record or *Approve as new*.
* *New access code* if a donor lost theirs (the old one stops working).
* *Erase personal data* (Super Admin) for deletion requests — permanent.
* Screening status should only reflect a hospital/blood bank outcome.

## Blood camps

* *New camp* → it appears on the public portal when status is *Upcoming* or *Ongoing*.
* On the day, open the camp → **Camp desk**: *Register new donor* (duplicates detected; you can
  register the existing donor instead) or *Add existing donor*. Tick **Attended** and **Donated**
  (Donated records a donation and updates the donor's last donation date).
* After the camp: set status *Completed*, add a public summary and units collected.

## Reports

Pick a date range. Charts and tables show donors by group/location, requests per day/month,
status, response times, donations and camp performance. *Download* exports Excel or CSV;
*Print / save as PDF* gives a printable report. Exports with personal data need the
“Export personal data” permission and are logged — store them securely and delete after use.

## Settings (Super Admin)

Alert e-mail recipients and which events e-mail, pending-request reminder hours, public helpline,
donation-interval hint for matching, and request data retention (preview, then anonymise).

## Donors and requesters (public side)

* **Request blood**: blood group + phone only; optional details and a medical document.
  They receive a reference (e.g. NMW-1042) and a private tracking code.
* **Track request**: reference + tracking code (or the phone number). They can cancel or change
  their consent to share contact.
* **Donor self-service**: donor ID + access code → change availability, last donation date,
  preferred contact, withdraw/give consent, respond to a request.
