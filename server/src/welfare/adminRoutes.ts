// Restricted welfare administration API. Every route authenticates with the existing staff
// JWT and checks a WELFARE_* permission on the server (the pharmacy "Admin" role is the
// system Super Administrator and passes every check, as elsewhere in the codebase).
import { Router, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db/index.js';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { clientIp, decryptField, generateAccessCode, hashAccessCode, keyedHash, encryptField, rateLimit } from './security.js';
import {
  Reader, ValidationError, normalizePhone, REQUEST_STATUSES, RequestStatus, STATUS_LABELS, MATCH_STATUSES, BLOOD_GROUPS, maskPhone, CLOSED_STATUSES, ageFromDob
} from './validation.js';
import {
  readDonorInput, createDonor, findDuplicateDonors, readRequestInput, createRequest, changeRequestStatus,
  allowedTransitions, suggestDonors, recordConsent, WorkflowError, DonorInput, ConsentMethod
} from './service.js';
import { welfareUpload, storeUpload, readStoredFile, deleteStoredFile, UploadError } from './files.js';
import { notify, getSetting, runWelfareReminders } from './notify.js';
import { toCsv, toXlsx, Cell } from './exporters.js';
import { WELFARE_ROLES, WELFARE_PERMISSIONS } from './schema.js';

export const welfareAdminRouter = Router();

type Req = AuthenticatedRequest;
const can = (req: Req, perm: string) => !!req.user && (req.user.roleName === 'Admin' || req.user.permissions.includes(perm));
const isSuper = (req: Req) => can(req, 'welfare_manage_settings');

function need(...perms: string[]) {
  return (req: Req, res: Response, next: NextFunction): void => {
    if (perms.some(p => can(req, p))) return next();
    res.status(403).json({ error: 'You do not have permission for this action.' });
  };
}

function fail(res: Response, err: unknown): void {
  if (err instanceof ValidationError) { res.status(400).json({ error: err.message, fields: err.fields }); return; }
  if (err instanceof WorkflowError) { res.status(err.status).json({ error: err.message }); return; }
  if (err instanceof UploadError) { res.status(400).json({ error: err.message }); return; }
  if ((err as any)?.code === 'LIMIT_FILE_SIZE') { res.status(400).json({ error: 'File is larger than 5 MB' }); return; }
  if (String((err as any)?.message || '').includes('UNIQUE constraint failed: welfare_donors.phone')) {
    res.status(409).json({ error: 'Another active donor already uses this mobile number. Merge the records instead.' });
    return;
  }
  console.error('[welfare/admin]', err);
  res.status(500).json({ error: 'Unexpected server error' });
}

const audit = (req: Req, action: string, entity: string, entityId: number | string | null, values?: unknown, old?: unknown) =>
  logAudit({ userId: req.user?.id, action, entity, entityId, newValues: values, oldValues: old, ipAddress: clientIp(req) });

const idParam = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

const uploadPhoto = (req: Req, res: Response, next: NextFunction) => {
  if (!req.is('multipart/form-data')) return next();
  welfareUpload.single('photo')(req, res, (err: unknown) => (err ? fail(res, err) : next()));
};

welfareAdminRouter.use(authenticateToken, need('welfare_access'));
welfareAdminRouter.use(rateLimit('admin-api', { windowMs: 60 * 1000, perIp: 600 }));

// ======================================================================== Session / dashboard

welfareAdminRouter.get('/me', (req: Req, res: Response) => {
  const perms = req.user!.roleName === 'Admin' ? WELFARE_PERMISSIONS.map(p => p[0]) : req.user!.permissions.filter(p => p.startsWith('welfare_'));
  res.json({ user: { id: req.user!.id, username: req.user!.username, fullName: req.user!.fullName, roleName: req.user!.roleName }, permissions: perms });
});

welfareAdminRouter.get('/stats', (req: Req, res: Response) => {
  const one = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { c: number }).c;
  const groups = db.prepare(`
    SELECT blood_group, COUNT(*) AS total,
      SUM(CASE WHEN availability = 'available' AND consent_contact = 1 THEN 1 ELSE 0 END) AS available
    FROM welfare_donors WHERE status = 'active' GROUP BY blood_group
  `).all() as Array<{ blood_group: string; total: number; available: number }>;
  const byGroup = BLOOD_GROUPS.map(g => {
    const r = groups.find(x => x.blood_group === g);
    return { bloodGroup: g, total: r?.total ?? 0, available: r?.available ?? 0 };
  });
  const scope = can(req, 'welfare_view_all_requests') ? '' : ` AND assigned_to = ${Number(req.user!.id)}`;
  const recent = db.prepare(`
    SELECT id, reference, blood_group, urgency, status, city, hospital, created_at, units_required
    FROM welfare_requests WHERE status NOT IN ('fulfilled','cancelled','closed_unavailable') ${scope}
    ORDER BY CASE urgency WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, created_at DESC LIMIT 8
  `).all();
  res.json({
    donors: {
      total: one(`SELECT COUNT(*) c FROM welfare_donors WHERE status = 'active'`),
      available: one(`SELECT COUNT(*) c FROM welfare_donors WHERE status = 'active' AND availability = 'available' AND consent_contact = 1`),
      pendingReview: one(`SELECT COUNT(*) c FROM welfare_donors WHERE status = 'pending_review'`),
      newThisMonth: one(`SELECT COUNT(*) c FROM welfare_donors WHERE status = 'active' AND created_at >= date('now','start of month')`)
    },
    byGroup,
    requests: {
      pending: one(`SELECT COUNT(*) c FROM welfare_requests WHERE status IN ('new','under_review') ${scope}`),
      emergency: one(`SELECT COUNT(*) c FROM welfare_requests WHERE urgency = 'emergency' AND status NOT IN ('fulfilled','cancelled','closed_unavailable') ${scope}`),
      inProgress: one(`SELECT COUNT(*) c FROM welfare_requests WHERE status IN ('searching_donors','contacting_donors','donor_confirmed','contact_shared','donation_scheduled') ${scope}`),
      fulfilled: one(`SELECT COUNT(*) c FROM welfare_requests WHERE status = 'fulfilled' ${scope}`),
      total: one(`SELECT COUNT(*) c FROM welfare_requests WHERE 1=1 ${scope}`)
    },
    donations: {
      completed: one(`SELECT COUNT(*) c FROM welfare_donations WHERE outcome = 'completed'`),
      thisMonth: one(`SELECT COUNT(*) c FROM welfare_donations WHERE outcome = 'completed' AND donated_on >= date('now','start of month')`)
    },
    camps: { upcoming: one(`SELECT COUNT(*) c FROM welfare_camps WHERE status IN ('upcoming','ongoing') AND datetime(COALESCE(ends_at, starts_at)) >= datetime('now','-1 day')`) },
    openRequests: recent,
    generatedAt: new Date().toISOString()
  });
});

// ======================================================================== Notifications

function notificationScope(req: Req): { sql: string; params: unknown[] } {
  const allReq = can(req, 'welfare_view_all_requests');
  return {
    sql: `(n.target_user_id = ? OR (n.target_user_id IS NULL AND (? = 1 OR n.event NOT LIKE 'request_%')))`,
    params: [req.user!.id, allReq ? 1 : 0]
  };
}

welfareAdminRouter.get('/notifications', (req: Req, res: Response) => {
  const s = notificationScope(req);
  const rows = db.prepare(`
    SELECT n.*, CASE WHEN r.user_id IS NULL THEN 0 ELSE 1 END AS is_read
    FROM welfare_notifications n
    LEFT JOIN welfare_notification_reads r ON r.notification_id = n.id AND r.user_id = ?
    WHERE ${s.sql} ORDER BY n.id DESC LIMIT 60
  `).all(req.user!.id, ...s.params);
  const unread = (db.prepare(`
    SELECT COUNT(*) c FROM welfare_notifications n
    WHERE ${s.sql} AND NOT EXISTS (SELECT 1 FROM welfare_notification_reads r WHERE r.notification_id = n.id AND r.user_id = ?)
  `).get(...s.params, req.user!.id) as { c: number }).c;
  res.json({ notifications: rows, unread });
});

welfareAdminRouter.post('/notifications/read', (req: Req, res: Response) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => n > 0).slice(0, 500) : [];
  const s = notificationScope(req);
  const target = ids.length
    ? ids
    : (db.prepare(`SELECT n.id FROM welfare_notifications n WHERE ${s.sql}`).all(...s.params) as Array<{ id: number }>).map(r => r.id);
  const ins = db.prepare('INSERT OR IGNORE INTO welfare_notification_reads (notification_id, user_id) VALUES (?, ?)');
  db.transaction(() => target.forEach(id => ins.run(id, req.user!.id)))();
  res.json({ ok: true });
});

// ======================================================================== Donors

const canSeeDonorContacts = (req: Req) => can(req, 'welfare_manage_donors');

function donorRow(req: Req, d: any) {
  const showContact = canSeeDonorContacts(req);
  const sensitive = can(req, 'welfare_view_sensitive');
  return {
    id: d.id,
    donorCode: d.donor_code,
    fullName: d.full_name,
    dateOfBirth: d.date_of_birth,
    age: d.date_of_birth ? ageFromDob(d.date_of_birth) : d.age_years,
    gender: d.gender,
    bloodGroup: d.blood_group,
    phone: showContact ? d.phone : maskPhone(d.phone),
    phoneAlt: showContact ? d.phone_alt : d.phone_alt ? maskPhone(d.phone_alt) : null,
    email: showContact ? d.email : d.email ? '•••' : null,
    city: d.city,
    area: d.area,
    address: sensitive || showContact ? d.address : d.address ? '(hidden)' : null,
    cnicMasked: d.cnic_last4 ? `•••••-•••••••-${d.cnic_last4.slice(-1)} (…${d.cnic_last4})` : null,
    hasCnic: !!d.cnic_encrypted,
    hasPhoto: !!d.photo_file_id,
    photoFileId: sensitive || showContact ? d.photo_file_id : null,
    lastDonationDate: d.last_donation_date,
    availability: d.availability,
    preferredContact: d.preferred_contact,
    consentContact: !!d.consent_contact,
    consentUpdatedAt: d.consent_updated_at,
    eligibilityStatus: d.eligibility_status,
    status: d.status,
    registrationSource: d.registration_source,
    sourceCampId: d.source_camp_id,
    sourceCampTitle: d.source_camp_title ?? undefined,
    possibleDuplicateOf: d.possible_duplicate_of,
    adminNotes: showContact ? d.admin_notes : undefined,
    donationCount: d.donation_count ?? undefined,
    createdAt: d.created_at,
    updatedAt: d.updated_at
  };
}

function donorFilters(q: Record<string, unknown>) {
  const where: string[] = [];
  const params: unknown[] = [];
  const r = new Reader(q);
  const status = r.oneOf('status', ['active', 'pending_review', 'archived', 'all'] as const, { fallback: 'active' });
  if (status && status !== 'all') { where.push('d.status = ?'); params.push(status); } else where.push(`d.status <> 'erased'`);
  const group = r.bloodGroup('bloodGroup');
  if (group) { where.push('d.blood_group = ?'); params.push(group); }
  const city = r.text('city', { max: 80 });
  if (city) { where.push('LOWER(TRIM(d.city)) = LOWER(TRIM(?))'); params.push(city); }
  const area = r.text('area', { max: 120 });
  if (area) { where.push(`LOWER(d.area) LIKE '%' || LOWER(?) || '%'`); params.push(area); }
  const availability = r.oneOf('availability', ['available', 'unavailable', 'temporarily_unavailable'] as const);
  if (availability) { where.push('d.availability = ?'); params.push(availability); }
  if (q.consent === 'yes' || q.consent === 'no') { where.push('d.consent_contact = ?'); params.push(q.consent === 'yes' ? 1 : 0); }
  const source = r.oneOf('source', ['website', 'camp', 'staff', 'phone'] as const);
  if (source) { where.push('d.registration_source = ?'); params.push(source); }
  const campId = r.int('campId', 1, 1e9);
  if (campId) { where.push('(d.source_camp_id = ? OR EXISTS (SELECT 1 FROM welfare_camp_registrations cr WHERE cr.donor_id = d.id AND cr.camp_id = ?))'); params.push(campId, campId); }
  const eligibility = r.oneOf('eligibility', ['not_assessed', 'screened_ok', 'temporarily_deferred', 'permanently_deferred'] as const);
  if (eligibility) { where.push('d.eligibility_status = ?'); params.push(eligibility); }
  const donatedBefore = r.date('lastDonationBefore');
  if (donatedBefore) { where.push('(d.last_donation_date IS NULL OR d.last_donation_date < ?)'); params.push(donatedBefore); }
  const donatedAfter = r.date('lastDonationAfter');
  if (donatedAfter) { where.push('d.last_donation_date >= ?'); params.push(donatedAfter); }
  if (q.neverDonated === 'true') where.push('d.last_donation_date IS NULL');
  const search = r.text('q', { max: 80 });
  if (search) {
    const digits = search.replace(/\D/g, '');
    where.push(`(LOWER(d.full_name) LIKE '%' || LOWER(?) || '%' OR LOWER(d.donor_code) LIKE '%' || LOWER(?) || '%'
      ${digits.length >= 4 ? `OR d.phone LIKE '%' || ? || '%' OR d.phone_alt LIKE '%' || ? || '%' OR d.cnic_last4 = ?` : ''})`);
    params.push(search, search);
    if (digits.length >= 4) params.push(digits.replace(/^0/, ''), digits.replace(/^0/, ''), digits.slice(-4));
  }
  r.assert();
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

const DONOR_SORTS: Record<string, string> = {
  newest: 'd.id DESC', oldest: 'd.id ASC', name: 'd.full_name COLLATE NOCASE ASC',
  last_donation: "COALESCE(d.last_donation_date,'0000') ASC", group: 'd.blood_group ASC, d.full_name ASC'
};

welfareAdminRouter.get('/donors', need('welfare_manage_donors', 'welfare_register_donors'), (req: Req, res: Response) => {
  try {
    const f = donorFilters(req.query as Record<string, unknown>);
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 25));
    const sort = DONOR_SORTS[String(req.query.sort)] ?? DONOR_SORTS.newest;
    const total = (db.prepare(`SELECT COUNT(*) c FROM welfare_donors d ${f.sql}`).get(...f.params) as { c: number }).c;
    const rows = db.prepare(`
      SELECT d.*, c.title AS source_camp_title,
        (SELECT COUNT(*) FROM welfare_donations x WHERE x.donor_id = d.id AND x.outcome = 'completed') AS donation_count
      FROM welfare_donors d LEFT JOIN welfare_camps c ON c.id = d.source_camp_id
      ${f.sql} ORDER BY ${sort} LIMIT ? OFFSET ?
    `).all(...f.params, pageSize, (page - 1) * pageSize);
    const cities = db.prepare(`SELECT DISTINCT TRIM(city) AS city FROM welfare_donors WHERE city IS NOT NULL AND TRIM(city) <> '' AND status <> 'erased' ORDER BY 1 COLLATE NOCASE`).all().map((r: any) => r.city);
    res.json({ donors: rows.map(d => donorRow(req, d)), total, page, pageSize, cities });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/donors/check-duplicates', need('welfare_manage_donors', 'welfare_register_donors'), (req: Req, res: Response) => {
  const r = new Reader(req.body);
  const hits = findDuplicateDonors(db, {
    phone: r.phone('phone', 'phoneCountryCode'), phoneAlt: r.phone('phoneAlt', 'phoneAltCountryCode'),
    cnic: r.cnic('cnic'), fullName: r.text('fullName', { max: 120 }), dateOfBirth: r.date('dateOfBirth')
  }, idParam(req.body?.excludeId) || undefined);
  res.json({ duplicates: hits });
});

welfareAdminRouter.post('/donors', need('welfare_manage_donors', 'welfare_register_donors'), uploadPhoto, (req: Req, res: Response) => {
  let fileId: number | null = null;
  try {
    const input = readDonorInput(req.body) as DonorInput;
    const r = new Reader(req.body);
    const campId = r.int('campId', 1, 1e9);
    const consentMethod = (r.oneOf('consentMethod', ['in_person', 'phone', 'web_form', 'whatsapp'] as const, { fallback: 'in_person' }) ?? 'in_person') as ConsentMethod;
    if (campId && !db.prepare("SELECT 1 FROM welfare_camps WHERE id = ?").get(campId)) throw new ValidationError({ campId: 'Camp not found' });
    const duplicates = findDuplicateDonors(db, input);
    if (duplicates.length && !r.bool('confirmDuplicate')) {
      res.status(409).json({ error: 'Possible duplicate donor', duplicates });
      return;
    }
    fileId = storeUpload(db, 'donor_photo', req.file);
    const created = createDonor(db, input, {
      source: campId ? 'camp' : (r.oneOf('source', ['staff', 'phone'] as const, { fallback: 'staff' }) ?? 'staff'),
      campId, userId: req.user!.id, photoFileId: fileId, consentMethod
    });
    if (campId) {
      db.prepare("INSERT OR IGNORE INTO welfare_camp_registrations (camp_id, donor_id, source, attended, registered_by) VALUES (?, ?, 'onsite', ?, ?)")
        .run(campId, created.id, r.bool('attended') ? 1 : 0, req.user!.id);
    }
    const eligibility = r.oneOf('eligibilityStatus', ['not_assessed', 'screened_ok', 'temporarily_deferred', 'permanently_deferred'] as const);
    if (eligibility && can(req, 'welfare_manage_donors')) db.prepare('UPDATE welfare_donors SET eligibility_status = ? WHERE id = ?').run(eligibility, created.id);
    const notes = r.text('adminNotes', { max: 2000 });
    if (notes) db.prepare('UPDATE welfare_donors SET admin_notes = ? WHERE id = ?').run(notes, created.id);
    audit(req, 'WELFARE_DONOR_CREATED', 'WELFARE_DONOR', created.id, { donorCode: created.donorCode, campId, status: created.status });
    res.status(201).json({ id: created.id, donorCode: created.donorCode, accessCode: created.accessCode, status: created.status });
  } catch (err) {
    if (fileId) deleteStoredFile(db, fileId);
    fail(res, err);
  }
});

function loadDonor(id: number) {
  return db.prepare(`SELECT d.*, c.title AS source_camp_title FROM welfare_donors d LEFT JOIN welfare_camps c ON c.id = d.source_camp_id WHERE d.id = ?`).get(id) as any;
}

welfareAdminRouter.get('/donors/:id', need('welfare_manage_donors', 'welfare_register_donors'), (req: Req, res: Response) => {
  const d = loadDonor(idParam(req.params.id));
  if (!d || d.status === 'erased') { res.status(404).json({ error: 'Donor not found' }); return; }
  const full = can(req, 'welfare_manage_donors');
  res.json({
    donor: donorRow(req, d),
    donations: db.prepare(`
      SELECT x.*, r.reference AS request_reference, c.title AS camp_title FROM welfare_donations x
      LEFT JOIN welfare_requests r ON r.id = x.request_id LEFT JOIN welfare_camps c ON c.id = x.camp_id
      WHERE x.donor_id = ? ORDER BY x.donated_on DESC`).all(d.id),
    matches: full ? db.prepare(`
      SELECT m.id, m.status, m.updated_at, r.reference, r.id AS request_id, r.blood_group, r.status AS request_status
      FROM welfare_matches m JOIN welfare_requests r ON r.id = m.request_id WHERE m.donor_id = ? ORDER BY m.id DESC`).all(d.id) : [],
    camps: db.prepare(`
      SELECT cr.*, c.title, c.starts_at FROM welfare_camp_registrations cr JOIN welfare_camps c ON c.id = cr.camp_id
      WHERE cr.donor_id = ? ORDER BY c.starts_at DESC`).all(d.id),
    consents: full ? db.prepare(`
      SELECT k.*, u.full_name AS recorded_by_name FROM welfare_consents k LEFT JOIN users u ON u.id = k.recorded_by
      WHERE k.subject_type = 'donor' AND k.subject_id = ? ORDER BY k.id DESC`).all(d.id) : [],
    duplicates: findDuplicateDonors(db, { phone: d.phone, phoneAlt: d.phone_alt, fullName: d.full_name, dateOfBirth: d.date_of_birth }, d.id)
      .concat(d.cnic_hash ? (db.prepare(`SELECT id, donor_code AS donorCode, full_name AS fullName, blood_group AS bloodGroup, status FROM welfare_donors WHERE cnic_hash = ? AND id <> ? AND status <> 'erased'`).all(d.cnic_hash, d.id) as any[]).map(x => ({ ...x, matchedOn: ['CNIC'] })) : [])
      .filter((v, i, a) => a.findIndex(x => x.id === v.id) === i)
  });
});

welfareAdminRouter.get('/donors/:id/cnic', need('welfare_view_sensitive'), (req: Req, res: Response) => {
  const d = loadDonor(idParam(req.params.id));
  if (!d) { res.status(404).json({ error: 'Donor not found' }); return; }
  audit(req, 'WELFARE_SENSITIVE_VIEWED', 'WELFARE_DONOR', d.id, { field: 'cnic' });
  res.json({ cnic: decryptField(d.cnic_encrypted) });
});

welfareAdminRouter.patch('/donors/:id', need('welfare_manage_donors'), uploadPhoto, (req: Req, res: Response) => {
  let fileId: number | null = null;
  try {
    const d = loadDonor(idParam(req.params.id));
    if (!d || d.status === 'erased') { res.status(404).json({ error: 'Donor not found' }); return; }
    const input = readDonorInput(req.body, true);
    const r = new Reader(req.body);
    const sets: string[] = [];
    const params: unknown[] = [];
    const col: Record<string, string> = {
      fullName: 'full_name', dateOfBirth: 'date_of_birth', ageYears: 'age_years', gender: 'gender', bloodGroup: 'blood_group',
      phone: 'phone', phoneAlt: 'phone_alt', email: 'email', city: 'city', area: 'area', address: 'address',
      lastDonationDate: 'last_donation_date', availability: 'availability', preferredContact: 'preferred_contact'
    };
    for (const [k, c] of Object.entries(col)) {
      if (k in input) { sets.push(`${c} = ?`); params.push((input as any)[k] ?? null); }
    }
    if ('dateOfBirth' in input && input.dateOfBirth) { sets.push('age_years = ?'); params.push(ageFromDob(input.dateOfBirth)); }
    if ('cnic' in input) {
      sets.push('cnic_encrypted = ?, cnic_hash = ?, cnic_last4 = ?');
      params.push(input.cnic ? encryptField(input.cnic) : null, input.cnic ? keyedHash('cnic:' + input.cnic) : null, input.cnic ? input.cnic.replace(/\D/g, '').slice(-4) : null);
    }
    const eligibility = r.has('eligibilityStatus') ? r.oneOf('eligibilityStatus', ['not_assessed', 'screened_ok', 'temporarily_deferred', 'permanently_deferred'] as const) : null;
    if (eligibility) { sets.push('eligibility_status = ?'); params.push(eligibility); }
    if (r.has('adminNotes')) { sets.push('admin_notes = ?'); params.push(r.text('adminNotes', { max: 2000 })); }
    r.assert();
    const consentChanged = 'consentContact' in input && !!input.consentContact !== !!d.consent_contact;
    if (consentChanged) { sets.push('consent_contact = ?, consent_updated_at = CURRENT_TIMESTAMP'); params.push(input.consentContact ? 1 : 0); }
    fileId = storeUpload(db, 'donor_photo', req.file);
    if (fileId) { sets.push('photo_file_id = ?'); params.push(fileId); }
    if (r.bool('removePhoto') && d.photo_file_id) { sets.push('photo_file_id = NULL'); }
    if (!sets.length) { res.json({ donor: donorRow(req, d) }); return; }
    db.transaction(() => {
      db.prepare(`UPDATE welfare_donors SET ${sets.join(', ')}, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...params, req.user!.id, d.id);
      if (consentChanged) {
        const method = (r.oneOf('consentMethod', ['in_person', 'phone', 'whatsapp', 'web_form'] as const, { fallback: 'phone' }) ?? 'phone') as ConsentMethod;
        recordConsent(db, { subjectType: 'donor', subjectId: d.id, consentType: 'contact_for_requests', granted: !!input.consentContact, method, recordedBy: req.user!.id });
      }
    })();
    if ((fileId || r.bool('removePhoto')) && d.photo_file_id) deleteStoredFile(db, d.photo_file_id);
    const changed = Object.keys(input).concat(eligibility ? ['eligibilityStatus'] : []).filter(k => k !== 'cnic');
    audit(req, 'WELFARE_DONOR_UPDATED', 'WELFARE_DONOR', d.id, { fields: changed, cnicChanged: 'cnic' in input });
    res.json({ donor: donorRow(req, loadDonor(d.id)) });
  } catch (err) {
    if (fileId) deleteStoredFile(db, fileId);
    fail(res, err);
  }
});

welfareAdminRouter.post('/donors/:id/status', need('welfare_manage_donors'), (req: Req, res: Response) => {
  try {
    const d = loadDonor(idParam(req.params.id));
    if (!d || d.status === 'erased') { res.status(404).json({ error: 'Donor not found' }); return; }
    const action = String(req.body?.action || '');
    if (action === 'archive') {
      db.prepare(`UPDATE welfare_donors SET status = 'archived', archived_at = CURRENT_TIMESTAMP, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.user!.id, d.id);
    } else if (action === 'restore' || action === 'approve') {
      db.prepare(`UPDATE welfare_donors SET status = 'active', archived_at = NULL, possible_duplicate_of = NULL, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.user!.id, d.id);
    } else {
      throw new ValidationError({ action: 'Unknown action' });
    }
    audit(req, `WELFARE_DONOR_${action.toUpperCase()}`, 'WELFARE_DONOR', d.id, { from: d.status });
    res.json({ donor: donorRow(req, loadDonor(d.id)) });
  } catch (err) { fail(res, err); }
});

/** Merge `id` (usually a pending duplicate) INTO `intoId`, moving history and keeping the newest details. */
welfareAdminRouter.post('/donors/:id/merge', need('welfare_manage_donors'), (req: Req, res: Response) => {
  try {
    const src = loadDonor(idParam(req.params.id));
    const dst = loadDonor(idParam(req.body?.intoId));
    if (!src || !dst || src.id === dst.id || src.status === 'erased' || dst.status === 'erased') {
      throw new ValidationError({ intoId: 'Choose two different existing donors' });
    }
    const keepNewer = req.body?.keepNewerDetails !== false;
    db.transaction(() => {
      for (const t of ['welfare_donations']) db.prepare(`UPDATE ${t} SET donor_id = ? WHERE donor_id = ?`).run(dst.id, src.id);
      db.prepare(`UPDATE OR IGNORE welfare_matches SET donor_id = ? WHERE donor_id = ?`).run(dst.id, src.id);
      db.prepare(`DELETE FROM welfare_matches WHERE donor_id = ?`).run(src.id);
      db.prepare(`UPDATE OR IGNORE welfare_camp_registrations SET donor_id = ? WHERE donor_id = ?`).run(dst.id, src.id);
      db.prepare(`DELETE FROM welfare_camp_registrations WHERE donor_id = ?`).run(src.id);
      db.prepare(`UPDATE welfare_consents SET subject_id = ? WHERE subject_type = 'donor' AND subject_id = ?`).run(dst.id, src.id);
      if (keepNewer) {
        db.prepare(`
          UPDATE welfare_donors SET
            full_name = ?, city = COALESCE(?, city), area = COALESCE(?, area), address = COALESCE(?, address),
            phone_alt = COALESCE(?, phone_alt), email = COALESCE(?, email), availability = ?,
            consent_contact = ?, consent_updated_at = CURRENT_TIMESTAMP,
            last_donation_date = CASE WHEN ? IS NOT NULL AND (last_donation_date IS NULL OR ? > last_donation_date) THEN ? ELSE last_donation_date END,
            photo_file_id = COALESCE(?, photo_file_id), updated_by = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(src.full_name, src.city, src.area, src.address, src.phone_alt, src.email, src.availability, src.consent_contact,
          src.last_donation_date, src.last_donation_date, src.last_donation_date, src.photo_file_id, req.user!.id, dst.id);
      }
      const notes = [dst.admin_notes, `Merged ${src.donor_code} on ${new Date().toISOString().slice(0, 10)}`, src.admin_notes].filter(Boolean).join('\n');
      db.prepare(`UPDATE welfare_donors SET admin_notes = ?, status = CASE WHEN status = 'pending_review' THEN 'active' ELSE status END WHERE id = ?`).run(notes, dst.id);
      db.prepare(`UPDATE welfare_donors SET status = 'archived', archived_at = CURRENT_TIMESTAMP, possible_duplicate_of = ?, photo_file_id = CASE WHEN ? THEN NULL ELSE photo_file_id END,
        admin_notes = COALESCE(admin_notes || char(10), '') || ? WHERE id = ?`).run(dst.id, keepNewer && src.photo_file_id ? 1 : 0, `Merged into ${dst.donor_code}`, src.id);
    })();
    audit(req, 'WELFARE_DONOR_MERGED', 'WELFARE_DONOR', dst.id, { merged: src.donor_code, into: dst.donor_code });
    res.json({ donor: donorRow(req, loadDonor(dst.id)) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/donors/:id/access-code', need('welfare_manage_donors'), (req: Req, res: Response) => {
  const d = loadDonor(idParam(req.params.id));
  if (!d || d.status === 'erased') { res.status(404).json({ error: 'Donor not found' }); return; }
  const code = generateAccessCode(8);
  db.prepare('UPDATE welfare_donors SET access_code_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hashAccessCode(code), d.id);
  audit(req, 'WELFARE_DONOR_ACCESS_CODE_RESET', 'WELFARE_DONOR', d.id);
  res.json({ donorCode: d.donor_code, accessCode: code });
});

/** Right to erasure: removes personal data permanently, keeping anonymous counts for reports. */
welfareAdminRouter.post('/donors/:id/erase', need('welfare_manage_settings'), (req: Req, res: Response) => {
  const d = loadDonor(idParam(req.params.id));
  if (!d || d.status === 'erased') { res.status(404).json({ error: 'Donor not found' }); return; }
  if (String(req.body?.confirm || '') !== d.donor_code) {
    res.status(400).json({ error: `Type the donor ID (${d.donor_code}) to confirm permanent erasure.` });
    return;
  }
  db.transaction(() => {
    db.prepare(`
      UPDATE welfare_donors SET full_name = 'Erased donor', date_of_birth = NULL, phone = ?, phone_alt = NULL, email = NULL,
        area = NULL, address = NULL, cnic_encrypted = NULL, cnic_hash = NULL, cnic_last4 = NULL, photo_file_id = NULL,
        admin_notes = NULL, access_code_hash = NULL, consent_contact = 0, availability = 'unavailable', status = 'erased',
        archived_at = CURRENT_TIMESTAMP, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(`erased-${d.id}`, req.user!.id, d.id);
    db.prepare(`UPDATE welfare_matches SET notes = NULL WHERE donor_id = ?`).run(d.id);
  })();
  deleteStoredFile(db, d.photo_file_id);
  audit(req, 'WELFARE_DONOR_ERASED', 'WELFARE_DONOR', d.id, { donorCode: d.donor_code });
  res.json({ ok: true });
});

// ======================================================================== Files

welfareAdminRouter.get('/files/:id', (req: Req, res: Response) => {
  const f = readStoredFile(db, idParam(req.params.id));
  if (!f) { res.status(404).json({ error: 'File not found' }); return; }
  let allowed = false;
  if (f.kind === 'donor_photo') allowed = can(req, 'welfare_manage_donors') || can(req, 'welfare_view_sensitive');
  else {
    const r = db.prepare('SELECT id, assigned_to FROM welfare_requests WHERE document_file_id = ?').get(f.id) as any;
    allowed = can(req, 'welfare_view_sensitive') || (!!r && (can(req, 'welfare_view_all_requests') || r.assigned_to === req.user!.id));
  }
  if (!allowed) { res.status(403).json({ error: 'You do not have permission to open this file.' }); return; }
  audit(req, 'WELFARE_FILE_VIEWED', 'WELFARE_FILE', f.id, { kind: f.kind });
  res.setHeader('Content-Type', f.mime_type);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `${f.mime_type === 'application/pdf' ? 'inline' : 'inline'}; filename="${(f.original_name || 'file').replace(/"/g, '')}"`);
  res.sendFile(f.fullPath);
});

// ======================================================================== Requests

function requestScope(req: Req): { sql: string; params: unknown[] } {
  return can(req, 'welfare_view_all_requests') ? { sql: '1=1', params: [] } : { sql: 'r.assigned_to = ?', params: [req.user!.id] };
}

function loadRequestFor(req: Req, id: number) {
  const s = requestScope(req);
  return db.prepare(`
    SELECT r.*, u.full_name AS assigned_name FROM welfare_requests r LEFT JOIN users u ON u.id = r.assigned_to
    WHERE r.id = ? AND ${s.sql}`).get(id, ...s.params) as any;
}

const canWorkOn = (req: Req, r: any) => can(req, 'welfare_manage_requests') || r.assigned_to === req.user!.id;

function requestRow(r: any) {
  return {
    id: r.id, reference: r.reference, bloodGroup: r.blood_group, contactPhone: r.contact_phone,
    requesterName: r.requester_name, patientName: r.patient_name, hospital: r.hospital, city: r.city, area: r.area,
    unitsRequired: r.units_required, requiredBy: r.required_by, urgency: r.urgency, reason: r.reason, remarks: r.remarks,
    documentFileId: r.document_file_id, status: r.status, statusLabel: STATUS_LABELS[r.status as RequestStatus],
    assignedTo: r.assigned_to, assignedName: r.assigned_name ?? null,
    requesterConsentShare: !!r.requester_consent_share, requesterConsentAt: r.requester_consent_at,
    source: r.source, firstResponseAt: r.first_response_at, closedAt: r.closed_at, anonymized: !!r.anonymized_at,
    createdAt: r.created_at, updatedAt: r.updated_at,
    matchCount: r.match_count ?? undefined, confirmedCount: r.confirmed_count ?? undefined
  };
}

welfareAdminRouter.get('/requests', (req: Req, res: Response) => {
  try {
    const s = requestScope(req);
    const where: string[] = [s.sql];
    const params: unknown[] = [...s.params];
    const q = new Reader(req.query as Record<string, unknown>);
    const view = String(req.query.view || 'open');
    if (view === 'open') where.push(`r.status NOT IN ('fulfilled','cancelled','closed_unavailable')`);
    else if (view === 'closed') where.push(`r.status IN ('fulfilled','cancelled','closed_unavailable')`);
    const status = q.oneOf('status', REQUEST_STATUSES);
    if (status) { where.push('r.status = ?'); params.push(status); }
    const urgency = q.oneOf('urgency', ['routine', 'urgent', 'emergency'] as const);
    if (urgency) { where.push('r.urgency = ?'); params.push(urgency); }
    const group = q.bloodGroup('bloodGroup');
    if (group) { where.push('r.blood_group = ?'); params.push(group); }
    const city = q.text('city', { max: 80 });
    if (city) { where.push('LOWER(TRIM(r.city)) = LOWER(TRIM(?))'); params.push(city); }
    if (req.query.assigned === 'me') { where.push('r.assigned_to = ?'); params.push(req.user!.id); }
    else if (req.query.assigned === 'none') where.push('r.assigned_to IS NULL');
    const search = q.text('q', { max: 80 });
    if (search) {
      where.push(`(LOWER(r.reference) LIKE '%' || LOWER(?) || '%' OR LOWER(COALESCE(r.patient_name,'')) LIKE '%' || LOWER(?) || '%'
        OR LOWER(COALESCE(r.requester_name,'')) LIKE '%' || LOWER(?) || '%' OR LOWER(COALESCE(r.hospital,'')) LIKE '%' || LOWER(?) || '%'
        OR r.contact_phone LIKE '%' || ? || '%')`);
      const digits = search.replace(/\D/g, '').replace(/^0/, '');
      params.push(search, search, search, search, digits.length >= 4 ? digits : '\u0000');
    }
    const from = q.date('from'); if (from) { where.push('date(r.created_at) >= ?'); params.push(from); }
    const to = q.date('to'); if (to) { where.push('date(r.created_at) <= ?'); params.push(to); }
    q.assert();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 25));
    const total = (db.prepare(`SELECT COUNT(*) c FROM welfare_requests r WHERE ${where.join(' AND ')}`).get(...params) as { c: number }).c;
    const rows = db.prepare(`
      SELECT r.*, u.full_name AS assigned_name,
        (SELECT COUNT(*) FROM welfare_matches m WHERE m.request_id = r.id) AS match_count,
        (SELECT COUNT(*) FROM welfare_matches m WHERE m.request_id = r.id AND m.status IN ('confirmed','contact_shared','donated')) AS confirmed_count
      FROM welfare_requests r LEFT JOIN users u ON u.id = r.assigned_to
      WHERE ${where.join(' AND ')}
      ORDER BY CASE WHEN r.status IN ('fulfilled','cancelled','closed_unavailable') THEN 1 ELSE 0 END,
        CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, r.created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, pageSize, (page - 1) * pageSize);
    res.json({ requests: rows.map(requestRow), total, page, pageSize });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/requests', need('welfare_manage_requests'), (req: Req, res: Response) => {
  try {
    const input = readRequestInput(req.body);
    const created = createRequest(db, input, { source: 'phone', userId: req.user!.id });
    audit(req, 'WELFARE_REQUEST_CREATED', 'WELFARE_REQUEST', created.id, { reference: created.reference });
    res.status(201).json({ id: created.id, reference: created.reference, trackingCode: created.trackingCode });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.get('/requests/:id', (req: Req, res: Response) => {
  const r = loadRequestFor(req, idParam(req.params.id));
  if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
  const showDonorPhones = canWorkOn(req, r);
  const matches = (db.prepare(`
    SELECT m.*, d.donor_code, d.full_name, d.blood_group, d.city, d.area, d.phone, d.preferred_contact, d.last_donation_date,
      d.availability, d.consent_contact, d.eligibility_status, u.full_name AS shared_by_name
    FROM welfare_matches m JOIN welfare_donors d ON d.id = m.donor_id LEFT JOIN users u ON u.id = m.contact_shared_by
    WHERE m.request_id = ? ORDER BY m.id ASC`).all(r.id) as any[]).map(m => ({
      id: m.id, donorId: m.donor_id, donorCode: m.donor_code, fullName: m.full_name, bloodGroup: m.blood_group,
      city: m.city, area: m.area, phone: showDonorPhones ? m.phone : maskPhone(m.phone), preferredContact: m.preferred_contact,
      lastDonationDate: m.last_donation_date, availability: m.availability, consentContact: !!m.consent_contact,
      eligibilityStatus: m.eligibility_status, status: m.status, donorConsentShare: !!m.donor_consent_share,
      donorConsentAt: m.donor_consent_at, contactSharedAt: m.contact_shared_at, sharedByName: m.shared_by_name, notes: m.notes,
      updatedAt: m.updated_at
    }));
  res.json({
    request: requestRow(r),
    allowedStatuses: canWorkOn(req, r) ? allowedTransitions(r.status) : [],
    canWork: canWorkOn(req, r),
    history: db.prepare(`SELECT h.*, u.full_name AS changed_by_name FROM welfare_request_status_history h LEFT JOIN users u ON u.id = h.changed_by WHERE h.request_id = ? ORDER BY h.id ASC`).all(r.id)
      .map((h: any) => ({ ...h, from_label: h.from_status ? STATUS_LABELS[h.from_status as RequestStatus] : null, to_label: STATUS_LABELS[h.to_status as RequestStatus] })),
    notes: db.prepare(`SELECT n.*, u.full_name AS created_by_name FROM welfare_request_notes n LEFT JOIN users u ON u.id = n.created_by WHERE n.request_id = ? ORDER BY n.id DESC`).all(r.id),
    matches,
    donations: db.prepare(`SELECT x.*, d.donor_code, d.full_name FROM welfare_donations x JOIN welfare_donors d ON d.id = x.donor_id WHERE x.request_id = ? ORDER BY x.id DESC`).all(r.id),
    consents: db.prepare(`SELECT k.*, u.full_name AS recorded_by_name FROM welfare_consents k LEFT JOIN users u ON u.id = k.recorded_by WHERE (k.subject_type = 'request' AND k.subject_id = ?) OR k.related_request_id = ? ORDER BY k.id DESC`).all(r.id, r.id)
  });
});

welfareAdminRouter.patch('/requests/:id', need('welfare_manage_requests'), (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    if (r.anonymized_at) throw new WorkflowError('This request has been anonymised and can no longer be edited.');
    const merged = {
      bloodGroup: r.blood_group, contactPhone: r.contact_phone, requesterName: r.requester_name, patientName: r.patient_name,
      hospital: r.hospital, city: r.city, area: r.area, unitsRequired: r.units_required, requiredBy: r.required_by,
      urgency: r.urgency, reason: r.reason, remarks: r.remarks, consentShare: !!r.requester_consent_share, ...req.body
    };
    if (req.body?.contactPhone) merged.contactCountryCode = req.body.contactCountryCode ?? '92';
    const v = readRequestInput(merged);
    db.prepare(`
      UPDATE welfare_requests SET blood_group = ?, contact_phone = ?, requester_name = ?, patient_name = ?, hospital = ?, city = ?, area = ?,
        units_required = ?, required_by = ?, urgency = ?, reason = ?, remarks = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(v.bloodGroup, v.contactPhone, v.requesterName, v.patientName, v.hospital, v.city, v.area, v.unitsRequired, v.requiredBy, v.urgency, v.reason, v.remarks, r.id);
    audit(req, 'WELFARE_REQUEST_UPDATED', 'WELFARE_REQUEST', r.id, { fields: Object.keys(req.body || {}) });
    res.json({ request: requestRow(loadRequestFor(req, r.id)) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/requests/:id/status', (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    if (!canWorkOn(req, r)) { res.status(403).json({ error: 'Only the assigned staff member or a welfare administrator can update this request.' }); return; }
    const v = new Reader(req.body);
    const to = v.oneOf('status', REQUEST_STATUSES, { required: true, label: 'Status' }) as RequestStatus;
    const note = v.text('note', { max: 1000 });
    v.assert();
    changeRequestStatus(db, r.id, to, req.user!.id, note);
    audit(req, 'WELFARE_REQUEST_STATUS', 'WELFARE_REQUEST', r.id, { from: r.status, to, note });
    res.json({ request: requestRow(loadRequestFor(req, r.id)), allowedStatuses: allowedTransitions(to) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/requests/:id/assign', need('welfare_manage_requests'), (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    const userId = req.body?.userId === null || req.body?.userId === '' ? null : idParam(req.body?.userId);
    if (userId) {
      const u = db.prepare(`
        SELECT u.id, u.full_name FROM users u JOIN roles ro ON ro.id = u.role_id
        WHERE u.id = ? AND u.is_active = 1 AND (ro.name = 'Admin' OR EXISTS (
          SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = u.role_id AND p.code = 'welfare_access'))
      `).get(userId) as any;
      if (!u) throw new ValidationError({ userId: 'Choose an active welfare staff member' });
    }
    db.prepare('UPDATE welfare_requests SET assigned_to = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(userId, r.id);
    db.prepare('INSERT INTO welfare_request_notes (request_id, note, created_by) VALUES (?, ?, ?)').run(r.id, userId ? `Assigned to ${(db.prepare('SELECT full_name FROM users WHERE id = ?').get(userId) as any).full_name}` : 'Unassigned', req.user!.id);
    if (userId && userId !== req.user!.id) {
      notify(db, { event: 'request_assigned', entity: 'request', entityId: r.id, targetUserId: userId, severity: r.urgency === 'emergency' ? 'critical' : 'info', title: `${r.reference} (${r.blood_group}) was assigned to you` });
    }
    audit(req, 'WELFARE_REQUEST_ASSIGNED', 'WELFARE_REQUEST', r.id, { userId });
    res.json({ request: requestRow(loadRequestFor(req, r.id)) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/requests/:id/notes', (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    if (!canWorkOn(req, r)) { res.status(403).json({ error: 'You can only add notes to requests assigned to you.' }); return; }
    const v = new Reader(req.body);
    const note = v.text('note', { required: true, max: 2000, label: 'Note' });
    v.assert();
    db.prepare('INSERT INTO welfare_request_notes (request_id, note, created_by) VALUES (?, ?, ?)').run(r.id, note, req.user!.id);
    db.prepare('UPDATE welfare_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(r.id);
    audit(req, 'WELFARE_REQUEST_NOTE', 'WELFARE_REQUEST', r.id);
    res.status(201).json({ ok: true });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/requests/:id/requester-consent', (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    if (!canWorkOn(req, r)) { res.status(403).json({ error: 'Not allowed' }); return; }
    const v = new Reader(req.body);
    const granted = v.bool('granted');
    const method = v.oneOf('method', ['phone', 'in_person', 'whatsapp'] as const, { required: true, label: 'How consent was obtained' }) as ConsentMethod;
    const note = v.text('note', { max: 300 });
    v.assert();
    db.prepare('UPDATE welfare_requests SET requester_consent_share = ?, requester_consent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(granted ? 1 : 0, r.id);
    recordConsent(db, { subjectType: 'request', subjectId: r.id, consentType: 'share_contact_with_donor', granted, method, relatedRequestId: r.id, recordedBy: req.user!.id, note });
    audit(req, 'WELFARE_REQUESTER_CONSENT', 'WELFARE_REQUEST', r.id, { granted, method });
    res.json({ request: requestRow(loadRequestFor(req, r.id)) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.get('/requests/:id/suggestions', (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    const scope = ['area', 'city', 'all'].includes(String(req.query.scope)) ? String(req.query.scope) as 'area' | 'city' | 'all' : 'city';
    const result = suggestDonors(db, r.id, {
      includeCompatible: req.query.compatible === 'true', includeRecent: req.query.recent === 'true', scope
    });
    const show = canWorkOn(req, r);
    res.json({
      groups: result.groups, scope,
      donors: (result.rows as any[]).map(d => ({
        id: d.id, donorCode: d.donor_code, fullName: d.full_name, bloodGroup: d.blood_group, city: d.city, area: d.area,
        lastDonationDate: d.last_donation_date, preferredContact: d.preferred_contact, registrationSource: d.registration_source,
        eligibilityStatus: d.eligibility_status, proximity: ['other city', 'same city', 'same area'][d.proximity],
        exactGroup: !!d.exact_group, donationCount: d.donation_count, canAdd: show
      })),
      disclaimer: 'Matching is for administrative coordination only. Medical compatibility and donation eligibility must be confirmed by the receiving hospital or blood bank.'
    });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/requests/:id/matches', (req: Req, res: Response) => {
  try {
    const r = loadRequestFor(req, idParam(req.params.id));
    if (!r) { res.status(404).json({ error: 'Request not found' }); return; }
    if (!canWorkOn(req, r)) { res.status(403).json({ error: 'Not allowed' }); return; }
    const ids: number[] = Array.isArray(req.body?.donorIds) ? req.body.donorIds.map(idParam).filter(Boolean).slice(0, 50) : [];
    if (!ids.length) throw new ValidationError({ donorIds: 'Choose at least one donor' });
    const ins = db.prepare(`INSERT OR IGNORE INTO welfare_matches (request_id, donor_id, created_by) SELECT ?, id, ? FROM welfare_donors WHERE id = ? AND status = 'active' AND consent_contact = 1`);
    let added = 0;
    db.transaction(() => { for (const id of ids) added += ins.run(r.id, req.user!.id, id).changes; })();
    if (added && ['new', 'under_review'].includes(r.status)) changeRequestStatus(db, r.id, 'searching_donors', req.user!.id, `${added} donor(s) shortlisted`, { system: true });
    audit(req, 'WELFARE_MATCHES_ADDED', 'WELFARE_REQUEST', r.id, { donorIds: ids, added });
    res.status(201).json({ added });
  } catch (err) { fail(res, err); }
});

function loadMatchFor(req: Req, matchId: number) {
  const m = db.prepare('SELECT * FROM welfare_matches WHERE id = ?').get(matchId) as any;
  if (!m) return null;
  const r = loadRequestFor(req, m.request_id);
  return r ? { m, r } : null;
}

welfareAdminRouter.patch('/matches/:id', (req: Req, res: Response) => {
  try {
    const found = loadMatchFor(req, idParam(req.params.id));
    if (!found) { res.status(404).json({ error: 'Match not found' }); return; }
    const { m, r } = found;
    if (!canWorkOn(req, r)) { res.status(403).json({ error: 'Not allowed' }); return; }
    const v = new Reader(req.body);
    const status = v.has('status') ? v.oneOf('status', MATCH_STATUSES.filter(s => s !== 'contact_shared' && s !== 'donated')) : null;
    const notes = v.has('notes') ? v.text('notes', { max: 1000 }) : undefined;
    const consent = v.has('donorConsentShare') ? v.bool('donorConsentShare') : null;
    const method = consent !== null ? v.oneOf('consentMethod', ['phone', 'in_person', 'whatsapp'] as const, { required: true, label: 'How consent was obtained' }) : null;
    v.assert();
    db.transaction(() => {
      if (status) db.prepare('UPDATE welfare_matches SET status = ? WHERE id = ?').run(status, m.id);
      if (notes !== undefined) db.prepare('UPDATE welfare_matches SET notes = ? WHERE id = ?').run(notes, m.id);
      if (consent !== null) {
        db.prepare('UPDATE welfare_matches SET donor_consent_share = ?, donor_consent_at = CURRENT_TIMESTAMP WHERE id = ?').run(consent ? 1 : 0, m.id);
        recordConsent(db, { subjectType: 'donor', subjectId: m.donor_id, consentType: 'share_contact_with_requester', granted: consent, method: method as ConsentMethod, relatedRequestId: r.id, recordedBy: req.user!.id });
      }
      db.prepare('UPDATE welfare_matches SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(m.id);
    })();
    if (status === 'contacted' && ['new', 'under_review', 'searching_donors'].includes(r.status)) {
      changeRequestStatus(db, r.id, 'contacting_donors', req.user!.id, 'Contacting shortlisted donors', { system: true });
    }
    if (status === 'confirmed') {
      const d = db.prepare('SELECT donor_code FROM welfare_donors WHERE id = ?').get(m.donor_id) as any;
      notify(db, { event: 'donor_confirmed', entity: 'request', entityId: r.id, title: `Donor ${d.donor_code} confirmed for ${r.reference}` });
      if (!['donor_confirmed', 'contact_shared', 'donation_scheduled', 'fulfilled'].includes(r.status) && !CLOSED_STATUSES.includes(r.status)) {
        changeRequestStatus(db, r.id, 'donor_confirmed', req.user!.id, `Donor ${d.donor_code} confirmed willingness and availability`, { system: true });
      }
    }
    audit(req, 'WELFARE_MATCH_UPDATED', 'WELFARE_MATCH', m.id, { status, consent, method });
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.delete('/matches/:id', (req: Req, res: Response) => {
  const found = loadMatchFor(req, idParam(req.params.id));
  if (!found) { res.status(404).json({ error: 'Match not found' }); return; }
  if (!canWorkOn(req, found.r)) { res.status(403).json({ error: 'Not allowed' }); return; }
  if (found.m.contact_shared_at) { res.status(409).json({ error: 'Contacts were already shared for this donor; mark the match withdrawn instead.' }); return; }
  db.prepare('DELETE FROM welfare_matches WHERE id = ?').run(found.m.id);
  audit(req, 'WELFARE_MATCH_REMOVED', 'WELFARE_MATCH', found.m.id);
  res.json({ ok: true });
});

/**
 * Releases contact details between a confirmed donor and the requester. Requires the share
 * permission, a confirmed donor, and recorded consent from BOTH parties.
 */
welfareAdminRouter.post('/matches/:id/share', need('welfare_share_contacts'), (req: Req, res: Response) => {
  try {
    const found = loadMatchFor(req, idParam(req.params.id));
    if (!found) { res.status(404).json({ error: 'Match not found' }); return; }
    const { m, r } = found;
    if (!['confirmed', 'willing', 'contact_shared'].includes(m.status)) throw new WorkflowError('Confirm the donor\'s willingness and availability first.');
    if (!m.donor_consent_share) throw new WorkflowError('The donor has not consented to share their contact details.');
    if (!r.requester_consent_share) throw new WorkflowError('The requester has not consented to share their contact details.');
    if (r.anonymized_at) throw new WorkflowError('This request has been anonymised.');
    const d = db.prepare('SELECT donor_code, full_name, phone, preferred_contact FROM welfare_donors WHERE id = ?').get(m.donor_id) as any;
    db.prepare(`UPDATE welfare_matches SET status = 'contact_shared', contact_shared_at = COALESCE(contact_shared_at, CURRENT_TIMESTAMP), contact_shared_by = COALESCE(contact_shared_by, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.user!.id, m.id);
    if (['donor_confirmed', 'contacting_donors', 'searching_donors'].includes(r.status)) {
      changeRequestStatus(db, r.id, 'contact_shared', req.user!.id, `Contacts shared between requester and donor ${d.donor_code} with consent of both parties`, { system: true });
    }
    audit(req, 'WELFARE_CONTACT_SHARED', 'WELFARE_MATCH', m.id, { request: r.reference, donor: d.donor_code });
    res.json({
      donor: { donorCode: d.donor_code, name: d.full_name, phone: d.phone, preferredContact: d.preferred_contact },
      requester: { name: r.requester_name, phone: r.contact_phone, hospital: r.hospital },
      reminder: 'Share each party\'s details only with the other party. The hospital or blood bank must confirm medical suitability before donation.'
    });
  } catch (err) { fail(res, err); }
});

// ======================================================================== Donations

welfareAdminRouter.post('/donations', need('welfare_manage_requests', 'welfare_manage_camps', 'welfare_manage_donors'), (req: Req, res: Response) => {
  try {
    const v = new Reader(req.body);
    const donorId = v.int('donorId', 1, 1e9, { required: true, label: 'Donor' });
    const requestId = v.int('requestId', 1, 1e9);
    const campId = v.int('campId', 1, 1e9);
    const donatedOn = v.date('donatedOn', { required: true, notFuture: true, label: 'Donation date' });
    const units = v.int('units', 1, 4) ?? 1;
    const hospital = v.text('hospital', { max: 160 });
    const outcome = v.oneOf('outcome', ['completed', 'deferred_at_site', 'cancelled'] as const, { fallback: 'completed' }) ?? 'completed';
    const notes = v.text('notes', { max: 1000 });
    v.assert();
    const d = db.prepare(`SELECT id, donor_code FROM welfare_donors WHERE id = ? AND status IN ('active','pending_review')`).get(donorId) as any;
    if (!d) throw new ValidationError({ donorId: 'Donor not found' });
    if (requestId && !loadRequestFor(req, requestId)) throw new ValidationError({ requestId: 'Request not found' });
    const id = db.transaction(() => {
      const ins = db.prepare(`INSERT INTO welfare_donations (donor_id, request_id, camp_id, donated_on, units, hospital, outcome, notes, recorded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(donorId, requestId, campId, donatedOn, units, hospital, outcome, notes, req.user!.id);
      if (outcome === 'completed') {
        db.prepare(`UPDATE welfare_donors SET last_donation_date = CASE WHEN last_donation_date IS NULL OR last_donation_date < ? THEN ? ELSE last_donation_date END, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(donatedOn, donatedOn, donorId);
        if (requestId) db.prepare(`UPDATE welfare_matches SET status = 'donated', updated_at = CURRENT_TIMESTAMP WHERE request_id = ? AND donor_id = ?`).run(requestId, donorId);
        if (campId) db.prepare(`UPDATE welfare_camp_registrations SET attended = 1, donated = 1 WHERE camp_id = ? AND donor_id = ?`).run(campId, donorId);
      }
      return Number(ins.lastInsertRowid);
    })();
    audit(req, 'WELFARE_DONATION_RECORDED', 'WELFARE_DONATION', id, { donor: d.donor_code, requestId, campId, outcome, units });
    res.status(201).json({ id });
  } catch (err) { fail(res, err); }
});

// ======================================================================== Camps

function readCamp(body: Record<string, unknown>, partial: boolean) {
  const v = new Reader(body);
  const want = (k: string) => !partial || v.has(k);
  const out: Record<string, unknown> = {};
  if (want('title')) out.title = v.text('title', { required: true, max: 140, label: 'Title' });
  if (want('description')) out.description = v.text('description', { max: 2000 });
  if (want('organizer')) out.organizer = v.text('organizer', { max: 160 });
  if (want('venue')) out.venue = v.text('venue', { required: true, max: 160, label: 'Venue' });
  if (want('address')) out.address = v.text('address', { max: 300 });
  if (want('city')) out.city = v.text('city', { max: 80 });
  if (want('startsAt')) out.starts_at = v.datetime('startsAt', { required: true, label: 'Start date and time' });
  if (want('endsAt')) out.ends_at = v.datetime('endsAt', { label: 'End date and time' });
  if (want('status')) out.status = v.oneOf('status', ['draft', 'upcoming', 'ongoing', 'completed', 'cancelled'] as const, { fallback: 'upcoming' });
  if (want('registrationOpen')) out.registration_open = v.bool('registrationOpen') ? 1 : 0;
  if (want('targetDonors')) out.target_donors = v.int('targetDonors', 1, 100000);
  if (want('contactPhone')) out.contact_phone = v.text('contactPhone', { max: 30 });
  if (want('summary')) out.summary = v.text('summary', { max: 3000 });
  if (want('unitsCollected')) out.units_collected = v.int('unitsCollected', 0, 100000);
  if (out.starts_at && out.ends_at && String(out.ends_at) < String(out.starts_at)) v.errors.endsAt = 'End must be after the start';
  v.assert();
  return out;
}

welfareAdminRouter.get('/camps', (req: Req, res: Response) => {
  const rows = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM welfare_camp_registrations r WHERE r.camp_id = c.id) AS registrations,
      (SELECT COUNT(*) FROM welfare_camp_registrations r WHERE r.camp_id = c.id AND r.attended = 1) AS attended,
      (SELECT COUNT(*) FROM welfare_camp_registrations r WHERE r.camp_id = c.id AND r.donated = 1) AS donated
    FROM welfare_camps c ORDER BY CASE WHEN c.status IN ('upcoming','ongoing') THEN 0 ELSE 1 END, c.starts_at DESC
  `).all();
  res.json({ camps: rows });
});

welfareAdminRouter.post('/camps', need('welfare_manage_camps'), (req: Req, res: Response) => {
  try {
    const c = readCamp(req.body, false);
    const keys = Object.keys(c);
    const r = db.prepare(`INSERT INTO welfare_camps (${keys.join(', ')}, created_by) VALUES (${keys.map(() => '?').join(', ')}, ?)`).run(...keys.map(k => c[k] ?? null), req.user!.id);
    audit(req, 'WELFARE_CAMP_CREATED', 'WELFARE_CAMP', Number(r.lastInsertRowid), { title: c.title });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.patch('/camps/:id', need('welfare_manage_camps'), (req: Req, res: Response) => {
  try {
    const id = idParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM welfare_camps WHERE id = ?').get(id)) { res.status(404).json({ error: 'Camp not found' }); return; }
    const c = readCamp(req.body, true);
    const keys = Object.keys(c);
    if (keys.length) db.prepare(`UPDATE welfare_camps SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...keys.map(k => c[k] ?? null), id);
    audit(req, 'WELFARE_CAMP_UPDATED', 'WELFARE_CAMP', id, { fields: keys });
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.get('/camps/:id', (req: Req, res: Response) => {
  const camp = db.prepare('SELECT * FROM welfare_camps WHERE id = ?').get(idParam(req.params.id)) as any;
  if (!camp) { res.status(404).json({ error: 'Camp not found' }); return; }
  const showPhone = can(req, 'welfare_manage_donors');
  const regs = (db.prepare(`
    SELECT r.*, d.donor_code, d.full_name, d.blood_group, d.phone, d.city, d.area, d.status AS donor_status, u.full_name AS registered_by_name
    FROM welfare_camp_registrations r JOIN welfare_donors d ON d.id = r.donor_id LEFT JOIN users u ON u.id = r.registered_by
    WHERE r.camp_id = ? ORDER BY r.id DESC`).all(camp.id) as any[]).map(x => ({ ...x, phone: showPhone ? x.phone : maskPhone(x.phone) }));
  res.json({ camp, registrations: regs });
});

/** Registers an EXISTING donor at a camp (new donors go through POST /donors with campId). */
welfareAdminRouter.post('/camps/:id/registrations', need('welfare_register_donors', 'welfare_manage_camps'), (req: Req, res: Response) => {
  try {
    const camp = db.prepare('SELECT id, status FROM welfare_camps WHERE id = ?').get(idParam(req.params.id)) as any;
    if (!camp) { res.status(404).json({ error: 'Camp not found' }); return; }
    const donorId = idParam(req.body?.donorId);
    const d = db.prepare(`SELECT id, donor_code FROM welfare_donors WHERE id = ? AND status IN ('active','pending_review')`).get(donorId) as any;
    if (!d) throw new ValidationError({ donorId: 'Donor not found' });
    const r = db.prepare(`INSERT OR IGNORE INTO welfare_camp_registrations (camp_id, donor_id, source, attended, registered_by) VALUES (?, ?, 'onsite', ?, ?)`)
      .run(camp.id, d.id, req.body?.attended ? 1 : 0, req.user!.id);
    audit(req, 'WELFARE_CAMP_REGISTRATION', 'WELFARE_CAMP', camp.id, { donor: d.donor_code, existing: true });
    res.status(r.changes ? 201 : 200).json({ ok: true, alreadyRegistered: !r.changes });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.patch('/camps/:id/registrations/:regId', need('welfare_register_donors', 'welfare_manage_camps'), (req: Req, res: Response) => {
  try {
    const reg = db.prepare('SELECT * FROM welfare_camp_registrations WHERE id = ? AND camp_id = ?').get(idParam(req.params.regId), idParam(req.params.id)) as any;
    if (!reg) { res.status(404).json({ error: 'Registration not found' }); return; }
    const attended = req.body?.attended !== undefined ? (req.body.attended ? 1 : 0) : reg.attended;
    const donated = req.body?.donated !== undefined ? (req.body.donated ? 1 : 0) : reg.donated;
    const camp = db.prepare('SELECT starts_at FROM welfare_camps WHERE id = ?').get(reg.camp_id) as any;
    db.transaction(() => {
      db.prepare('UPDATE welfare_camp_registrations SET attended = ?, donated = ? WHERE id = ?').run(donated ? 1 : attended, donated, reg.id);
      if (donated && !reg.donated) {
        const day = String(camp.starts_at).slice(0, 10) <= new Date().toISOString().slice(0, 10) ? String(camp.starts_at).slice(0, 10) : new Date().toISOString().slice(0, 10);
        db.prepare(`INSERT INTO welfare_donations (donor_id, camp_id, donated_on, units, outcome, recorded_by) VALUES (?, ?, ?, 1, 'completed', ?)`).run(reg.donor_id, reg.camp_id, day, req.user!.id);
        db.prepare(`UPDATE welfare_donors SET last_donation_date = CASE WHEN last_donation_date IS NULL OR last_donation_date < ? THEN ? ELSE last_donation_date END WHERE id = ?`).run(day, day, reg.donor_id);
      }
      if (!donated && reg.donated) {
        db.prepare(`DELETE FROM welfare_donations WHERE id = (SELECT id FROM welfare_donations WHERE donor_id = ? AND camp_id = ? ORDER BY id DESC LIMIT 1)`).run(reg.donor_id, reg.camp_id);
      }
    })();
    audit(req, 'WELFARE_CAMP_ATTENDANCE', 'WELFARE_CAMP', reg.camp_id, { registrationId: reg.id, attended, donated });
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

// ======================================================================== Reports

function reportData(from: string, to: string) {
  const rng = [from, to];
  return {
    donorsByGroup: db.prepare(`SELECT blood_group AS label, COUNT(*) AS total, SUM(CASE WHEN availability='available' AND consent_contact=1 THEN 1 ELSE 0 END) AS available FROM welfare_donors WHERE status='active' GROUP BY blood_group ORDER BY blood_group`).all(),
    donorsByCity: db.prepare(`SELECT COALESCE(NULLIF(TRIM(city),''),'(not given)') AS label, COUNT(*) AS total FROM welfare_donors WHERE status='active' GROUP BY 1 ORDER BY total DESC LIMIT 30`).all(),
    donorsByArea: db.prepare(`SELECT COALESCE(NULLIF(TRIM(city),''),'(no city)') AS city, COALESCE(NULLIF(TRIM(area),''),'(not given)') AS label, COUNT(*) AS total FROM welfare_donors WHERE status='active' GROUP BY 1, 2 ORDER BY total DESC LIMIT 40`).all(),
    donorsBySource: db.prepare(`SELECT registration_source AS label, COUNT(*) AS total FROM welfare_donors WHERE status='active' GROUP BY 1`).all(),
    requestsDaily: db.prepare(`SELECT date(created_at) AS label, COUNT(*) AS total, SUM(CASE WHEN status='fulfilled' THEN 1 ELSE 0 END) AS fulfilled FROM welfare_requests WHERE date(created_at) BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`).all(...rng),
    requestsMonthly: db.prepare(`SELECT strftime('%Y-%m', created_at) AS label, COUNT(*) AS total, SUM(CASE WHEN status='fulfilled' THEN 1 ELSE 0 END) AS fulfilled, SUM(CASE WHEN urgency='emergency' THEN 1 ELSE 0 END) AS emergency FROM welfare_requests GROUP BY 1 ORDER BY 1 DESC LIMIT 24`).all(),
    requestsByStatus: (db.prepare(`SELECT status, COUNT(*) AS total FROM welfare_requests WHERE date(created_at) BETWEEN ? AND ? GROUP BY status`).all(...rng) as any[]).map(r => ({ ...r, label: STATUS_LABELS[r.status as RequestStatus] })),
    requestsByGroup: db.prepare(`SELECT blood_group AS label, COUNT(*) AS total, SUM(CASE WHEN status='fulfilled' THEN 1 ELSE 0 END) AS fulfilled FROM welfare_requests WHERE date(created_at) BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`).all(...rng),
    responseTimes: db.prepare(`
      SELECT urgency AS label, COUNT(*) AS total,
        ROUND(AVG((julianday(first_response_at) - julianday(created_at)) * 24 * 60), 1) AS avg_first_response_min,
        ROUND(AVG(CASE WHEN status='fulfilled' THEN (julianday(closed_at) - julianday(created_at)) * 24 END), 1) AS avg_hours_to_fulfil
      FROM welfare_requests WHERE first_response_at IS NOT NULL AND date(created_at) BETWEEN ? AND ? GROUP BY urgency`).all(...rng),
    donations: db.prepare(`SELECT strftime('%Y-%m', donated_on) AS label, COUNT(*) AS total, SUM(units) AS units, SUM(CASE WHEN camp_id IS NOT NULL THEN 1 ELSE 0 END) AS at_camps, SUM(CASE WHEN request_id IS NOT NULL THEN 1 ELSE 0 END) AS for_requests FROM welfare_donations WHERE outcome='completed' AND donated_on BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`).all(...rng),
    camps: db.prepare(`
      SELECT c.id, c.title AS label, c.venue, c.starts_at, c.status, c.target_donors, c.units_collected,
        (SELECT COUNT(*) FROM welfare_camp_registrations r WHERE r.camp_id = c.id) AS registrations,
        (SELECT COUNT(*) FROM welfare_camp_registrations r WHERE r.camp_id = c.id AND r.attended = 1) AS attended,
        (SELECT COUNT(*) FROM welfare_donations x WHERE x.camp_id = c.id AND x.outcome = 'completed') AS donations,
        (SELECT COUNT(*) FROM welfare_donors d WHERE d.source_camp_id = c.id) AS new_donors
      FROM welfare_camps c WHERE date(c.starts_at) >= ? AND c.status <> 'draft' ORDER BY c.starts_at DESC`).all(from),
    totals: db.prepare(`
      SELECT (SELECT COUNT(*) FROM welfare_requests WHERE date(created_at) BETWEEN ? AND ?) AS requests,
             (SELECT COUNT(*) FROM welfare_requests WHERE status='fulfilled' AND date(created_at) BETWEEN ? AND ?) AS fulfilled,
             (SELECT COUNT(*) FROM welfare_requests WHERE status NOT IN ('fulfilled','cancelled','closed_unavailable') AND date(created_at) BETWEEN ? AND ?) AS pending,
             (SELECT COUNT(*) FROM welfare_donations WHERE outcome='completed' AND donated_on BETWEEN ? AND ?) AS donations,
             (SELECT COUNT(*) FROM welfare_donors WHERE status='active' AND date(created_at) BETWEEN ? AND ?) AS new_donors`).get(...rng, ...rng, ...rng, ...rng, ...rng)
  };
}

function reportRange(q: Record<string, unknown>) {
  const v = new Reader(q);
  const today = new Date().toISOString().slice(0, 10);
  const from = v.date('from') ?? new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10);
  const to = v.date('to') ?? today;
  v.assert();
  return { from, to };
}

welfareAdminRouter.get('/reports', need('welfare_view_reports'), (req: Req, res: Response) => {
  try {
    const { from, to } = reportRange(req.query as Record<string, unknown>);
    res.json({ from, to, ...reportData(from, to), generatedAt: new Date().toISOString() });
  } catch (err) { fail(res, err); }
});

const EXPORTS: Record<string, { pii: boolean; title: string; build: (from: string, to: string) => { headers: string[]; rows: Cell[][] } }> = {
  donors_by_group: { pii: false, title: 'Donors by blood group', build: (f, t) => tab(reportData(f, t).donorsByGroup, ['label', 'total', 'available'], ['Blood group', 'Registered donors', 'Available & consented']) },
  donors_by_location: { pii: false, title: 'Donors by location', build: (f, t) => tab(reportData(f, t).donorsByArea, ['city', 'label', 'total'], ['City', 'Area', 'Donors']) },
  requests_daily: { pii: false, title: 'Requests per day', build: (f, t) => tab(reportData(f, t).requestsDaily, ['label', 'total', 'fulfilled'], ['Date', 'Requests', 'Fulfilled']) },
  requests_monthly: { pii: false, title: 'Requests per month', build: (f, t) => tab(reportData(f, t).requestsMonthly, ['label', 'total', 'fulfilled', 'emergency'], ['Month', 'Requests', 'Fulfilled', 'Emergency']) },
  response_times: { pii: false, title: 'Response times', build: (f, t) => tab(reportData(f, t).responseTimes, ['label', 'total', 'avg_first_response_min', 'avg_hours_to_fulfil'], ['Urgency', 'Requests', 'Avg. first response (min)', 'Avg. hours to fulfil']) },
  camp_performance: { pii: false, title: 'Camp performance', build: (f, t) => tab(reportData(f, t).camps, ['label', 'venue', 'starts_at', 'status', 'target_donors', 'registrations', 'attended', 'donations', 'new_donors', 'units_collected'], ['Camp', 'Venue', 'Starts', 'Status', 'Target', 'Registrations', 'Attended', 'Donations', 'New donors', 'Units collected']) },
  donations_monthly: { pii: false, title: 'Donations per month', build: (f, t) => tab(reportData(f, t).donations, ['label', 'total', 'units', 'at_camps', 'for_requests'], ['Month', 'Donations', 'Units', 'At camps', 'For requests']) },
  donor_registry: {
    pii: true, title: 'Donor registry', build: () => tab(db.prepare(`
      SELECT donor_code, full_name, blood_group, phone, phone_alt, city, area, registration_source, last_donation_date, availability,
        CASE consent_contact WHEN 1 THEN 'Yes' ELSE 'No' END AS consent, eligibility_status, status, created_at
      FROM welfare_donors WHERE status IN ('active','pending_review') ORDER BY id`).all(),
      ['donor_code', 'full_name', 'blood_group', 'phone', 'phone_alt', 'city', 'area', 'registration_source', 'last_donation_date', 'availability', 'consent', 'eligibility_status', 'status', 'created_at'],
      ['Donor ID', 'Name', 'Blood group', 'Mobile', 'Alt. mobile', 'City', 'Area', 'Source', 'Last donation', 'Availability', 'Consent to contact', 'Eligibility', 'Status', 'Registered'])
  },
  donation_history: {
    pii: true, title: 'Donation history', build: (f, t) => tab(db.prepare(`
      SELECT x.donated_on, d.donor_code, d.full_name, d.blood_group, x.units, x.outcome, r.reference, c.title AS camp, x.hospital
      FROM welfare_donations x JOIN welfare_donors d ON d.id = x.donor_id LEFT JOIN welfare_requests r ON r.id = x.request_id LEFT JOIN welfare_camps c ON c.id = x.camp_id
      WHERE x.donated_on BETWEEN ? AND ? ORDER BY x.donated_on DESC`).all(f, t),
      ['donated_on', 'donor_code', 'full_name', 'blood_group', 'units', 'outcome', 'reference', 'camp', 'hospital'],
      ['Date', 'Donor ID', 'Donor', 'Blood group', 'Units', 'Outcome', 'Request', 'Camp', 'Hospital'])
  },
  requests_register: {
    pii: true, title: 'Blood requests register', build: (f, t) => tab((db.prepare(`
      SELECT r.reference, r.created_at, r.blood_group, r.urgency, r.units_required, r.status, r.requester_name, r.patient_name, r.contact_phone,
        r.hospital, r.city, r.area, u.full_name AS assigned, r.first_response_at, r.closed_at
      FROM welfare_requests r LEFT JOIN users u ON u.id = r.assigned_to WHERE date(r.created_at) BETWEEN ? AND ? ORDER BY r.id DESC`).all(f, t) as any[])
      .map(r => ({ ...r, status: STATUS_LABELS[r.status as RequestStatus] })),
      ['reference', 'created_at', 'blood_group', 'urgency', 'units_required', 'status', 'requester_name', 'patient_name', 'contact_phone', 'hospital', 'city', 'area', 'assigned', 'first_response_at', 'closed_at'],
      ['Reference', 'Submitted', 'Blood group', 'Urgency', 'Units', 'Status', 'Requester', 'Patient', 'Contact', 'Hospital', 'City', 'Area', 'Assigned to', 'First response', 'Closed'])
  }
};

function tab(rows: any[], keys: string[], headers: string[]) {
  return { headers, rows: rows.map(r => keys.map(k => r[k] ?? null)) };
}

welfareAdminRouter.get('/reports/export', need('welfare_view_reports', 'welfare_export_pii'), (req: Req, res: Response) => {
  try {
    const type = String(req.query.type || '');
    const def = EXPORTS[type];
    if (!def) throw new ValidationError({ type: 'Unknown report' });
    if (def.pii && !can(req, 'welfare_export_pii')) { res.status(403).json({ error: 'Exports containing personal information require the "Export personal data" permission.' }); return; }
    if (!def.pii && !can(req, 'welfare_view_reports')) { res.status(403).json({ error: 'Not allowed' }); return; }
    const { from, to } = reportRange(req.query as Record<string, unknown>);
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    const { headers, rows } = def.build(from, to);
    const name = `nmwa-${type}-${from}-to-${to}.${format}`;
    audit(req, def.pii ? 'WELFARE_PII_EXPORT' : 'WELFARE_REPORT_EXPORT', 'WELFARE_REPORT', type, { format, from, to, rows: rows.length });
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (format === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.send(toXlsx(def.title, headers, rows));
    } else {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(toCsv(headers, rows));
    }
  } catch (err) { fail(res, err); }
});

// ======================================================================== Staff & permissions

const welfareRoleNames = WELFARE_ROLES.map(r => r.name);

welfareAdminRouter.get('/staff', (req: Req, res: Response) => {
  const full = isSuper(req);
  const rows = db.prepare(`
    SELECT u.id, u.username, u.full_name, u.email, u.phone, u.is_active, ro.name AS role_name, u.created_at
    FROM users u JOIN roles ro ON ro.id = u.role_id
    WHERE ro.name = 'Admin' OR EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = u.role_id AND p.code = 'welfare_access')
    ORDER BY u.is_active DESC, u.full_name COLLATE NOCASE
  `).all() as any[];
  res.json({ staff: rows.map(u => full ? u : { id: u.id, full_name: u.full_name, role_name: u.role_name, is_active: u.is_active }) });
});

welfareAdminRouter.get('/roles', need('welfare_manage_settings'), (_req: Req, res: Response) => {
  const roles = db.prepare(`SELECT id, name, description FROM roles WHERE name IN (${welfareRoleNames.map(() => '?').join(',')})`).all(...welfareRoleNames) as any[];
  const perms = db.prepare(`SELECT id, code, description FROM permissions WHERE module = 'WELFARE' ORDER BY id`).all();
  const grants = db.prepare(`SELECT rp.role_id, p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.module = 'WELFARE'`).all() as any[];
  res.json({ roles: roles.map(r => ({ ...r, permissions: grants.filter(g => g.role_id === r.id).map(g => g.code) })), permissions: perms });
});

welfareAdminRouter.put('/roles/:id/permissions', need('welfare_manage_settings'), (req: Req, res: Response) => {
  try {
    const role = db.prepare('SELECT id, name FROM roles WHERE id = ?').get(idParam(req.params.id)) as any;
    if (!role || !welfareRoleNames.includes(role.name)) throw new ValidationError({ role: 'Only welfare roles can be edited here' });
    const codes: string[] = Array.isArray(req.body?.permissions) ? req.body.permissions.map(String) : [];
    const valid = new Map((db.prepare(`SELECT id, code FROM permissions WHERE module = 'WELFARE'`).all() as any[]).map(p => [p.code, p.id]));
    if (codes.some(c => !valid.has(c))) throw new ValidationError({ permissions: 'Unknown permission' });
    if (role.name === 'Welfare Super Admin' && !codes.includes('welfare_manage_settings')) throw new ValidationError({ permissions: 'The Super Admin role must keep "Configure welfare" to avoid locking everyone out' });
    if (!codes.includes('welfare_access')) codes.push('welfare_access');
    const old = (db.prepare(`SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.module = 'WELFARE'`).all(role.id) as any[]).map(r => r.code);
    db.transaction(() => {
      db.prepare(`DELETE FROM role_permissions WHERE role_id = ? AND permission_id IN (SELECT id FROM permissions WHERE module = 'WELFARE')`).run(role.id);
      for (const c of codes) db.prepare('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)').run(role.id, valid.get(c));
    })();
    audit(req, 'WELFARE_ROLE_PERMISSIONS', 'ROLES', role.id, { permissions: codes }, { permissions: old });
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.post('/staff', need('welfare_manage_settings'), (req: Req, res: Response) => {
  try {
    const v = new Reader(req.body);
    const username = v.text('username', { required: true, max: 40, label: 'Username' });
    const fullName = v.text('fullName', { required: true, max: 120, label: 'Full name' });
    const email = v.email('email');
    const phone = v.text('phone', { max: 30 });
    const password = String(req.body?.password ?? '');
    const roleName = v.oneOf('roleName', welfareRoleNames, { required: true, label: 'Role' });
    if (username && !/^[a-zA-Z0-9._-]{3,40}$/.test(username)) v.errors.username = 'Use 3–40 letters, numbers, dots, dashes or underscores';
    if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) v.errors.password = 'Password must be at least 10 characters and include letters and numbers';
    v.assert();
    if (db.prepare('SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)').get(username)) throw new ValidationError({ username: 'This username is already taken' });
    if (email && db.prepare('SELECT 1 FROM users WHERE LOWER(email) = LOWER(?)').get(email)) throw new ValidationError({ email: 'This e-mail is already used by another account' });
    const role = db.prepare('SELECT id FROM roles WHERE name = ?').get(roleName) as any;
    const r = db.prepare('INSERT INTO users (username, email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)')
      .run(username, email, bcrypt.hashSync(password, 10), fullName, role.id, phone);
    audit(req, 'WELFARE_STAFF_CREATED', 'USERS', Number(r.lastInsertRowid), { username, roleName });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.patch('/staff/:id', need('welfare_manage_settings'), (req: Req, res: Response) => {
  try {
    const u = db.prepare('SELECT u.id, u.username, ro.name AS role_name FROM users u JOIN roles ro ON ro.id = u.role_id WHERE u.id = ?').get(idParam(req.params.id)) as any;
    if (!u) { res.status(404).json({ error: 'User not found' }); return; }
    if (!welfareRoleNames.includes(u.role_name)) { res.status(403).json({ error: 'Pharmacy accounts are managed from the pharmacy admin panel.' }); return; }
    if (u.id === req.user!.id && req.body?.isActive === false) throw new ValidationError({ isActive: 'You cannot deactivate your own account' });
    const v = new Reader(req.body);
    const sets: string[] = []; const params: unknown[] = [];
    if (v.has('roleName')) { const rn = v.oneOf('roleName', welfareRoleNames); if (rn) { sets.push('role_id = (SELECT id FROM roles WHERE name = ?)'); params.push(rn); } }
    if (v.has('isActive')) { sets.push('is_active = ?'); params.push(v.bool('isActive') ? 1 : 0); }
    if (v.has('fullName')) { sets.push('full_name = ?'); params.push(v.text('fullName', { required: true, max: 120 })); }
    if (v.has('email')) { sets.push('email = ?'); params.push(v.email('email')); }
    if (v.has('password')) {
      const p = String(req.body.password);
      if (p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) v.errors.password = 'Password must be at least 10 characters and include letters and numbers';
      else { sets.push('password_hash = ?'); params.push(bcrypt.hashSync(p, 10)); }
    }
    v.assert();
    if (sets.length) db.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...params, u.id);
    audit(req, 'WELFARE_STAFF_UPDATED', 'USERS', u.id, { fields: Object.keys(req.body || {}).filter(k => k !== 'password'), passwordReset: v.has('password') });
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

// ======================================================================== Settings, audit, retention

const SETTING_KEYS = ['notify_emails', 'email_events', 'pending_reminder_hours', 'request_retention_months', 'donation_interval_days', 'emergency_helpline', 'whatsapp_number'];

welfareAdminRouter.get('/settings', need('welfare_manage_settings'), (_req: Req, res: Response) => {
  const rows = db.prepare('SELECT key, value FROM welfare_settings').all() as Array<{ key: string; value: string }>;
  res.json({
    settings: Object.fromEntries(rows.filter(r => SETTING_KEYS.includes(r.key)).map(r => [r.key, r.value])),
    channels: {
      email: !!process.env.RESEND_API_KEY,
      webhook: !!process.env.WELFARE_WEBHOOK_URL,
      encryptionKeyConfigured: !!process.env.WELFARE_DATA_KEY
    }
  });
});

welfareAdminRouter.put('/settings', need('welfare_manage_settings'), (req: Req, res: Response) => {
  try {
    const v = new Reader(req.body);
    const updates: Record<string, string> = {};
    if (v.has('notify_emails')) {
      const list = String(req.body.notify_emails || '').split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
      if (list.some(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) v.errors.notify_emails = 'One of the e-mail addresses is not valid';
      updates.notify_emails = list.join(',');
    }
    if (v.has('email_events')) updates.email_events = String(req.body.email_events || '').split(',').map(s => s.trim()).filter(s => /^[a-z_]+$/.test(s)).join(',');
    if (v.has('pending_reminder_hours')) { const n = v.int('pending_reminder_hours', 1, 168); if (n) updates.pending_reminder_hours = String(n); }
    if (v.has('request_retention_months')) { const n = v.int('request_retention_months', 3, 120); if (n) updates.request_retention_months = String(n); }
    if (v.has('donation_interval_days')) { const n = v.int('donation_interval_days', 0, 365); if (n !== null) updates.donation_interval_days = String(n); }
    if (v.has('emergency_helpline')) updates.emergency_helpline = v.text('emergency_helpline', { max: 60 }) ?? '';
    if (v.has('whatsapp_number')) {
      const raw = v.text('whatsapp_number', { max: 25 });
      const n = raw ? normalizePhone(raw, '92') : null;
      if (raw && !n) v.errors.whatsapp_number = 'Enter a valid WhatsApp number, e.g. +92 303 4099880';
      updates.whatsapp_number = n ?? '';
    }
    v.assert();
    const up = db.prepare(`INSERT INTO welfare_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`);
    db.transaction(() => { for (const [k, val] of Object.entries(updates)) up.run(k, val, req.user!.id); })();
    audit(req, 'WELFARE_SETTINGS_UPDATED', 'WELFARE_SETTINGS', null, updates);
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

welfareAdminRouter.get('/audit', need('welfare_view_audit'), (req: Req, res: Response) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const where = `(a.entity LIKE 'WELFARE%' OR a.action LIKE 'WELFARE%')`;
  const total = (db.prepare(`SELECT COUNT(*) c FROM audit_logs a WHERE ${where}`).get() as any).c;
  const rows = db.prepare(`SELECT a.id, a.action, a.entity, a.entity_id, a.new_values, a.ip_address, a.created_at, u.full_name AS user_name
    FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id WHERE ${where} ORDER BY a.id DESC LIMIT 50 OFFSET ?`).all((page - 1) * 50);
  res.json({ entries: rows, total, page, pageSize: 50 });
});

/** Anonymises requester personal data on requests closed longer than the retention period. */
export function runRetention(dryRun: boolean): { requests: number } {
  const months = Math.max(3, Number(getSetting(db, 'request_retention_months', '24')) || 24);
  const rows = db.prepare(`SELECT id, document_file_id FROM welfare_requests WHERE anonymized_at IS NULL AND closed_at IS NOT NULL AND closed_at <= datetime('now', ?)`).all(`-${months} months`) as any[];
  if (!dryRun) {
    db.transaction(() => {
      for (const r of rows) {
        db.prepare(`UPDATE welfare_requests SET contact_phone = 'anonymised', requester_name = NULL, patient_name = NULL, area = NULL, reason = NULL, remarks = NULL,
          document_file_id = NULL, anonymized_at = CURRENT_TIMESTAMP WHERE id = ?`).run(r.id);
        db.prepare('UPDATE welfare_request_notes SET note = ? WHERE request_id = ?').run('(note removed by retention policy)', r.id);
      }
    })();
    for (const r of rows) deleteStoredFile(db, r.document_file_id);
  }
  return { requests: rows.length };
}

welfareAdminRouter.post('/retention/run', need('welfare_manage_settings'), (req: Req, res: Response) => {
  const dryRun = req.body?.dryRun !== false;
  const result = runRetention(dryRun);
  if (!dryRun) audit(req, 'WELFARE_RETENTION_RUN', 'WELFARE_SETTINGS', null, result);
  res.json({ dryRun, ...result });
});

welfareAdminRouter.post('/reminders/run', need('welfare_manage_settings'), (req: Req, res: Response) => {
  res.json(runWelfareReminders(db));
});
