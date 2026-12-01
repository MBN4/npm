// Public (no login) endpoints for the Blood Donation Portal on annnmp.com.
// Nothing here ever returns another person's contact details, CNIC, address or photo.
import { Router, Request, Response, NextFunction } from 'express';
import { db } from '../db/index.js';
import { logAudit } from '../services/auditService.js';
import {
  rateLimit, clientIp, verifyAccessCode, parseRequestReference, parseDonorCode, hashAccessCode
} from './security.js';
import { Reader, STATUS_LABELS, RequestStatus, ValidationError, normalizePhone, BLOOD_GROUPS } from './validation.js';
import { readDonorInput, createDonor, readRequestInput, createRequest, changeRequestStatus, recordConsent, DonorInput } from './service.js';
import { welfareUpload, storeUpload, UploadError, deleteStoredFile } from './files.js';
import { getSetting, notify } from './notify.js';

export const welfarePublicRouter = Router();

const submitLimiter = rateLimit('pub-submit', { windowMs: 60 * 60 * 1000, perIp: 8, global: 400 });
const lookupLimiter = rateLimit('pub-lookup', { windowMs: 15 * 60 * 1000, perIp: 20, global: 2000 });

/** Bots fill every field; humans never see this one. */
function honeypot(req: Request, res: Response, next: NextFunction): void {
  if (req.body && typeof req.body.website === 'string' && req.body.website.trim() !== '') {
    res.status(400).json({ error: 'Submission rejected' });
    return;
  }
  next();
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof ValidationError) {
    res.status(400).json({ error: err.message, fields: err.fields });
    return;
  }
  if (err instanceof UploadError) {
    res.status(400).json({ error: err.message, fields: { file: err.message } });
    return;
  }
  if ((err as any)?.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: 'File is larger than 5 MB', fields: { file: 'File is larger than 5 MB' } });
    return;
  }
  console.error('[welfare/public]', err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again or call the welfare desk.' });
}

/** Wraps multer so its errors become friendly 400s instead of the global 500 handler. */
function optionalFile(field: string) {
  const mw = welfareUpload.single(field);
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.is('multipart/form-data')) return next();
    mw(req, res, (err: unknown) => (err ? handleError(res, err) : next()));
  };
}

const PUBLIC_STATUS_TEXT: Record<RequestStatus, string> = {
  new: 'Received. The welfare team will review it shortly.',
  under_review: 'A welfare team member is reviewing your request.',
  searching_donors: 'We are searching our registry for suitable donors.',
  contacting_donors: 'We are contacting registered donors.',
  donor_confirmed: 'A donor has agreed to help. The team will contact you.',
  contact_shared: 'Contact details have been shared with your consent.',
  donation_scheduled: 'A donation has been scheduled.',
  fulfilled: 'Marked fulfilled. We hope the patient recovers well.',
  cancelled: 'This request was cancelled.',
  closed_unavailable: 'Closed — we could not find an available donor. Please keep in touch with your hospital or blood bank.'
};

welfarePublicRouter.get('/meta', (_req, res) => {
  res.json({
    bloodGroups: BLOOD_GROUPS,
    urgency: ['routine', 'urgent', 'emergency'],
    helpline: getSetting(db, 'emergency_helpline') || null,
    whatsappNumber: getSetting(db, 'whatsapp_number') || null,
    donationIntervalDays: Number(getSetting(db, 'donation_interval_days', '90')) || 90
  });
});

// ------------------------------------------------------------------ Blood requests

welfarePublicRouter.post('/requests', submitLimiter, optionalFile('document'), honeypot, (req: Request, res: Response) => {
  let fileId: number | null = null;
  try {
    const input = readRequestInput(req.body);
    fileId = storeUpload(db, 'request_document', req.file);
    const created = createRequest(db, input, { source: 'website', documentFileId: fileId });
    logAudit({ action: 'WELFARE_REQUEST_SUBMITTED', entity: 'WELFARE_REQUEST', entityId: created.id, newValues: { reference: created.reference, bloodGroup: input.bloodGroup, urgency: input.urgency }, ipAddress: clientIp(req) });
    res.status(201).json({
      reference: created.reference,
      trackingCode: created.trackingCode,
      status: 'new',
      statusLabel: STATUS_LABELS.new,
      helpline: getSetting(db, 'emergency_helpline') || null
    });
  } catch (err) {
    if (fileId) deleteStoredFile(db, fileId);
    handleError(res, err);
  }
});

function loadTrackable(req: Request): { row: any } | { error: string; status: number } {
  const r = new Reader(req.body);
  const id = parseRequestReference(r.text('reference', { max: 20 }));
  const code = r.text('trackingCode', { max: 20 });
  const phoneRaw = r.text('phone', { max: 25 });
  if (!id || (!code && !phoneRaw)) return { error: 'Enter your request reference (e.g. NMW-1042) and your tracking code or contact number.', status: 400 };
  const row = db.prepare('SELECT * FROM welfare_requests WHERE id = ?').get(id) as any;
  // Same response whether the reference exists or the secret is wrong (no enumeration).
  const notFound = { error: 'We could not find a request with those details. Check the reference and code.', status: 404 };
  if (!row || row.anonymized_at) return notFound;
  const codeOk = code ? verifyAccessCode(code, row.tracking_code_hash) : false;
  const phoneOk = phoneRaw ? normalizePhone(phoneRaw, req.body?.countryCode ?? '92') === row.contact_phone : false;
  if (!codeOk && !phoneOk) return notFound;
  return { row };
}

welfarePublicRouter.post('/requests/track', lookupLimiter, (req: Request, res: Response) => {
  const found = loadTrackable(req);
  if ('error' in found) {
    res.status(found.status).json({ error: found.error });
    return;
  }
  const row = found.row;
  const history = db.prepare('SELECT to_status, created_at FROM welfare_request_status_history WHERE request_id = ? ORDER BY id ASC').all(row.id) as Array<{ to_status: RequestStatus; created_at: string }>;
  res.json({
    reference: row.reference,
    bloodGroup: row.blood_group,
    urgency: row.urgency,
    unitsRequired: row.units_required,
    hospital: row.hospital,
    city: row.city,
    submittedAt: row.created_at,
    status: row.status,
    statusLabel: STATUS_LABELS[row.status as RequestStatus],
    statusText: PUBLIC_STATUS_TEXT[row.status as RequestStatus],
    canCancel: !['fulfilled', 'cancelled', 'closed_unavailable'].includes(row.status),
    consentShare: !!row.requester_consent_share,
    timeline: history.map(h => ({ status: h.to_status, label: STATUS_LABELS[h.to_status], at: h.created_at })),
    helpline: getSetting(db, 'emergency_helpline') || null
  });
});

welfarePublicRouter.post('/requests/cancel', lookupLimiter, (req: Request, res: Response) => {
  const found = loadTrackable(req);
  if ('error' in found) {
    res.status(found.status).json({ error: found.error });
    return;
  }
  const row = found.row;
  if (['fulfilled', 'cancelled', 'closed_unavailable'].includes(row.status)) {
    res.status(409).json({ error: 'This request is already closed.' });
    return;
  }
  changeRequestStatus(db, row.id, 'cancelled', null, 'Cancelled by the requester online', { system: true });
  logAudit({ action: 'WELFARE_REQUEST_CANCELLED_BY_REQUESTER', entity: 'WELFARE_REQUEST', entityId: row.id, ipAddress: clientIp(req) });
  res.json({ status: 'cancelled', statusLabel: STATUS_LABELS.cancelled });
});

/** The requester can give (or withdraw) consent to share their number with a confirmed donor. */
welfarePublicRouter.post('/requests/consent', lookupLimiter, (req: Request, res: Response) => {
  const found = loadTrackable(req);
  if ('error' in found) {
    res.status(found.status).json({ error: found.error });
    return;
  }
  const granted = new Reader(req.body).bool('consentShare');
  db.prepare('UPDATE welfare_requests SET requester_consent_share = ?, requester_consent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(granted ? 1 : 0, found.row.id);
  recordConsent(db, { subjectType: 'request', subjectId: found.row.id, consentType: 'share_contact_with_donor', granted, method: 'self_service', relatedRequestId: found.row.id });
  res.json({ consentShare: granted });
});

// ------------------------------------------------------------------ Donors

function registerDonor(req: Request, res: Response, campId: number | null) {
  let fileId: number | null = null;
  try {
    const input = readDonorInput(req.body) as DonorInput;
    if (!new Reader(req.body).bool('acceptPrivacy')) {
      throw new ValidationError({ acceptPrivacy: 'Please confirm you agree to the welfare team storing your details' });
    }
    fileId = storeUpload(db, 'donor_photo', req.file);
    const created = createDonor(db, input, { source: campId ? 'camp' : 'website', campId, photoFileId: fileId, consentMethod: 'web_form' });
    if (campId) {
      db.prepare("INSERT OR IGNORE INTO welfare_camp_registrations (camp_id, donor_id, source) VALUES (?, ?, 'online')").run(campId, created.id);
    }
    logAudit({ action: 'WELFARE_DONOR_SELF_REGISTERED', entity: 'WELFARE_DONOR', entityId: created.id, newValues: { donorCode: created.donorCode, bloodGroup: input.bloodGroup, campId, status: created.status }, ipAddress: clientIp(req) });
    // Identical response whether or not the number was already registered.
    res.status(201).json({ donorCode: created.donorCode, accessCode: created.accessCode, campRegistered: !!campId });
  } catch (err) {
    if (fileId) deleteStoredFile(db, fileId);
    handleError(res, err);
  }
}

welfarePublicRouter.post('/donors', submitLimiter, optionalFile('photo'), honeypot, (req, res) => registerDonor(req, res, null));

function loadSelfDonor(req: Request) {
  const r = new Reader(req.body);
  const id = parseDonorCode(r.text('donorCode', { max: 20 }));
  const code = r.text('accessCode', { max: 20 });
  if (!id || !code) return null;
  const d = db.prepare("SELECT * FROM welfare_donors WHERE id = ? AND status IN ('active','pending_review')").get(id) as any;
  if (!d || !verifyAccessCode(code, d.access_code_hash)) return null;
  return d;
}

function selfView(d: any) {
  return {
    donorCode: d.donor_code,
    fullName: d.full_name,
    bloodGroup: d.blood_group,
    city: d.city,
    availability: d.availability,
    consentContact: !!d.consent_contact,
    lastDonationDate: d.last_donation_date,
    preferredContact: d.preferred_contact,
    status: d.status === 'pending_review' ? 'Under verification by the welfare team' : 'Active'
  };
}

welfarePublicRouter.post('/donors/self', lookupLimiter, (req: Request, res: Response) => {
  const d = loadSelfDonor(req);
  if (!d) {
    res.status(404).json({ error: 'Donor ID or access code is incorrect.' });
    return;
  }
  res.json(selfView(d));
});

welfarePublicRouter.post('/donors/self/update', lookupLimiter, (req: Request, res: Response) => {
  const d = loadSelfDonor(req);
  if (!d) {
    res.status(404).json({ error: 'Donor ID or access code is incorrect.' });
    return;
  }
  try {
    const r = new Reader(req.body);
    const availability = r.has('availability') ? r.oneOf('availability', ['available', 'unavailable', 'temporarily_unavailable'] as const) : null;
    const lastDonation = r.has('lastDonationDate') ? r.date('lastDonationDate', { notFuture: true, label: 'Last donation date' }) : undefined;
    const consent = r.has('consentContact') ? r.bool('consentContact') : null;
    const preferred = r.has('preferredContact') ? r.oneOf('preferredContact', ['phone', 'sms', 'whatsapp', 'email'] as const) : null;
    r.assert();
    db.transaction(() => {
      if (availability) db.prepare('UPDATE welfare_donors SET availability = ? WHERE id = ?').run(availability, d.id);
      if (lastDonation !== undefined) db.prepare('UPDATE welfare_donors SET last_donation_date = ? WHERE id = ?').run(lastDonation, d.id);
      if (preferred) db.prepare('UPDATE welfare_donors SET preferred_contact = ? WHERE id = ?').run(preferred, d.id);
      if (consent !== null && consent !== !!d.consent_contact) {
        db.prepare('UPDATE welfare_donors SET consent_contact = ?, consent_updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(consent ? 1 : 0, d.id);
        recordConsent(db, { subjectType: 'donor', subjectId: d.id, consentType: 'contact_for_requests', granted: consent, method: 'self_service' });
      }
      db.prepare('UPDATE welfare_donors SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(d.id);
    })();
    logAudit({ action: 'WELFARE_DONOR_SELF_UPDATE', entity: 'WELFARE_DONOR', entityId: d.id, newValues: { availability, consent, lastDonation, preferred }, ipAddress: clientIp(req) });
    res.json(selfView(db.prepare('SELECT * FROM welfare_donors WHERE id = ?').get(d.id)));
  } catch (err) {
    handleError(res, err);
  }
});

/** Donor confirms they are willing to help a specific request (link sent by staff). */
welfarePublicRouter.post('/donors/self/respond', lookupLimiter, (req: Request, res: Response) => {
  const d = loadSelfDonor(req);
  if (!d) {
    res.status(404).json({ error: 'Donor ID or access code is incorrect.' });
    return;
  }
  const r = new Reader(req.body);
  const reqId = parseRequestReference(r.text('reference', { max: 20 }));
  const willing = r.bool('willing');
  const share = r.bool('consentShare');
  const match = reqId ? db.prepare('SELECT * FROM welfare_matches WHERE request_id = ? AND donor_id = ?').get(reqId, d.id) as any : null;
  if (!match) {
    res.status(404).json({ error: 'There is no open request for you with that reference.' });
    return;
  }
  db.prepare(`UPDATE welfare_matches SET status = ?, donor_consent_share = ?, donor_consent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(willing ? 'willing' : 'declined', willing && share ? 1 : 0, match.id);
  recordConsent(db, { subjectType: 'donor', subjectId: d.id, consentType: 'share_contact_with_requester', granted: willing && share, method: 'self_service', relatedRequestId: reqId });
  const ref = db.prepare('SELECT reference FROM welfare_requests WHERE id = ?').get(reqId) as { reference: string };
  notify(db, {
    event: 'donor_confirmed', entity: 'request', entityId: reqId!, severity: willing ? 'info' : 'warning',
    title: `Donor ${d.donor_code} ${willing ? 'is willing to donate' : 'declined'} for ${ref.reference}`,
    body: willing ? (share ? 'Donor consents to sharing contact details with the requester.' : 'Donor has not consented to share contact details.') : undefined
  });
  res.json({ ok: true });
});

// ------------------------------------------------------------------ Camps

welfarePublicRouter.get('/camps', (_req: Request, res: Response) => {
  const cols = `c.id, c.title, c.description, c.organizer, c.venue, c.address, c.city, c.starts_at, c.ends_at, c.status,
    c.registration_open, c.contact_phone, c.target_donors`;
  const upcoming = db.prepare(`
    SELECT ${cols} FROM welfare_camps c
    WHERE c.status IN ('upcoming','ongoing') AND datetime(COALESCE(c.ends_at, c.starts_at)) >= datetime('now', '-1 day')
    ORDER BY c.starts_at ASC LIMIT 50
  `).all();
  const completed = db.prepare(`
    SELECT ${cols}, c.summary, c.units_collected,
      (SELECT COUNT(*) FROM welfare_camp_registrations r WHERE r.camp_id = c.id AND r.attended = 1) AS donors_attended
    FROM welfare_camps c WHERE c.status = 'completed' ORDER BY c.starts_at DESC LIMIT 20
  `).all();
  res.json({ upcoming, completed });
});

welfarePublicRouter.post('/camps/:id/register', submitLimiter, optionalFile('photo'), honeypot, (req: Request, res: Response) => {
  const camp = db.prepare("SELECT id, registration_open, status FROM welfare_camps WHERE id = ?").get(Number(req.params.id)) as any;
  if (!camp || !['upcoming', 'ongoing'].includes(camp.status) || !camp.registration_open) {
    res.status(404).json({ error: 'Registration for this camp is not open.' });
    return;
  }
  registerDonor(req, res, camp.id);
});

export const _test = { hashAccessCode };
