// Business logic shared by the public portal and the staff dashboard.
import type Database from 'better-sqlite3';
import {
  Reader, BLOOD_GROUPS, URGENCY, REQUEST_STATUSES, RequestStatus, CLOSED_STATUSES, STATUS_LABELS,
  COMPATIBLE_DONORS, BloodGroup, ageFromDob, ValidationError
} from './validation.js';
import {
  encryptField, keyedHash, generateAccessCode, hashAccessCode, requestReference, donorCode
} from './security.js';
import { notify, getSetting } from './notify.js';

export type ConsentMethod = 'web_form' | 'self_service' | 'phone' | 'in_person' | 'whatsapp';

export function recordConsent(db: Database.Database, c: {
  subjectType: 'donor' | 'request'; subjectId: number;
  consentType: 'contact_for_requests' | 'share_contact_with_requester' | 'share_contact_with_donor' | 'data_processing';
  granted: boolean; method: ConsentMethod; relatedRequestId?: number | null; recordedBy?: number | null; note?: string | null;
}): void {
  db.prepare(`
    INSERT INTO welfare_consents (subject_type, subject_id, consent_type, granted, method, related_request_id, recorded_by, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(c.subjectType, c.subjectId, c.consentType, c.granted ? 1 : 0, c.method, c.relatedRequestId ?? null, c.recordedBy ?? null, c.note ?? null);
}

// ---------------------------------------------------------------- Donors

export interface DonorInput {
  fullName: string;
  dateOfBirth: string | null;
  ageYears: number | null;
  gender: string;
  bloodGroup: BloodGroup;
  phone: string;
  phoneAlt: string | null;
  email: string | null;
  city: string | null;
  area: string | null;
  address: string | null;
  cnic: string | null;
  lastDonationDate: string | null;
  availability: string;
  preferredContact: string;
  consentContact: boolean;
}

/** Reads donor fields. `partial` = only validate keys that are present (for edits). */
export function readDonorInput(body: Record<string, unknown>, partial = false): Partial<DonorInput> {
  const r = new Reader(body);
  const req = !partial;
  const out: Partial<DonorInput> = {};
  const want = (k: string) => !partial || r.has(k);
  if (want('fullName')) out.fullName = r.text('fullName', { required: req || r.has('fullName'), max: 120, label: 'Full name' }) ?? undefined;
  if (want('dateOfBirth')) out.dateOfBirth = r.date('dateOfBirth', { notFuture: true, label: 'Date of birth' });
  if (want('ageYears')) out.ageYears = r.int('ageYears', 16, 75, { label: 'Age' });
  if (want('gender')) out.gender = r.oneOf('gender', ['male', 'female', 'other', 'undisclosed'] as const, { fallback: 'undisclosed' }) ?? 'undisclosed';
  if (want('bloodGroup')) out.bloodGroup = r.bloodGroup('bloodGroup', { required: true }) ?? undefined;
  if (want('phone')) out.phone = r.phone('phone', 'phoneCountryCode', { required: true, label: 'Mobile number' }) ?? undefined;
  if (want('phoneAlt')) out.phoneAlt = r.phone('phoneAlt', 'phoneAltCountryCode', { label: 'Alternative number' });
  if (want('email')) out.email = r.email('email');
  if (want('city')) out.city = r.text('city', { max: 80, label: 'City' });
  if (want('area')) out.area = r.text('area', { max: 120, label: 'Area' });
  if (want('address')) out.address = r.text('address', { max: 300, label: 'Address' });
  if (want('cnic')) out.cnic = r.cnic('cnic');
  if (want('lastDonationDate')) out.lastDonationDate = r.date('lastDonationDate', { notFuture: true, label: 'Last donation date' });
  if (want('availability')) out.availability = r.oneOf('availability', ['available', 'unavailable', 'temporarily_unavailable'] as const, { fallback: 'available' }) ?? 'available';
  if (want('preferredContact')) out.preferredContact = r.oneOf('preferredContact', ['phone', 'sms', 'whatsapp', 'email'] as const, { fallback: 'phone' }) ?? 'phone';
  if (want('consentContact')) out.consentContact = r.bool('consentContact');

  // Donor age policy: registration only for 16+ (the hospital still screens eligibility).
  const age = out.dateOfBirth ? ageFromDob(out.dateOfBirth) : out.ageYears;
  if (age !== null && age !== undefined && (age < 16 || age > 75)) {
    r.errors[out.dateOfBirth ? 'dateOfBirth' : 'ageYears'] = 'Donors must be between 16 and 75 years old to register';
  }
  if (out.preferredContact === 'email' && !out.email && !partial) r.errors.email = 'Add an e-mail address or choose another contact method';
  r.assert();
  return out;
}

export interface DuplicateHit { id: number; donorCode: string; fullName: string; bloodGroup: string; matchedOn: string[]; status: string }

export function findDuplicateDonors(db: Database.Database, d: { phone?: string | null; phoneAlt?: string | null; cnic?: string | null; fullName?: string | null; dateOfBirth?: string | null }, excludeId?: number): DuplicateHit[] {
  const hits = new Map<number, DuplicateHit>();
  const add = (rows: any[], why: string) => {
    for (const row of rows) {
      if (row.id === excludeId) continue;
      const h: DuplicateHit = hits.get(row.id) ?? { id: row.id, donorCode: row.donor_code, fullName: row.full_name, bloodGroup: row.blood_group, matchedOn: [] as string[], status: row.status };
      if (!h.matchedOn.includes(why)) h.matchedOn.push(why);
      hits.set(row.id, h);
    }
  };
  const cols = 'id, donor_code, full_name, blood_group, status';
  const phones = [d.phone, d.phoneAlt].filter(Boolean) as string[];
  if (phones.length) {
    const ph = phones.map(() => '?').join(',');
    add(db.prepare(`SELECT ${cols} FROM welfare_donors WHERE status NOT IN ('erased') AND (phone IN (${ph}) OR phone_alt IN (${ph}))`).all(...phones, ...phones), 'phone');
  }
  if (d.cnic) add(db.prepare(`SELECT ${cols} FROM welfare_donors WHERE status <> 'erased' AND cnic_hash = ?`).all(keyedHash('cnic:' + d.cnic)), 'CNIC');
  if (d.fullName && d.dateOfBirth) {
    add(db.prepare(`SELECT ${cols} FROM welfare_donors WHERE status <> 'erased' AND LOWER(full_name) = LOWER(?) AND date_of_birth = ?`).all(d.fullName, d.dateOfBirth), 'name + date of birth');
  }
  return [...hits.values()];
}

export function createDonor(db: Database.Database, input: DonorInput, ctx: {
  source: 'website' | 'camp' | 'staff' | 'phone'; campId?: number | null; userId?: number | null;
  photoFileId?: number | null; consentMethod: ConsentMethod; forceDuplicate?: boolean;
}): { id: number; donorCode: string; accessCode: string; status: string; duplicates: DuplicateHit[] } {
  const duplicates = findDuplicateDonors(db, input);
  const activeDup = duplicates.some(d => d.status === 'active');
  // Public registrations that collide are held for review so nobody can overwrite or
  // probe an existing donor's record. Staff see the duplicates first and must confirm.
  const status = activeDup ? 'pending_review' : 'active';
  const accessCode = generateAccessCode(8);

  const tx = db.transaction(() => {
    const r = db.prepare(`
      INSERT INTO welfare_donors (
        full_name, date_of_birth, age_years, gender, blood_group, phone, phone_alt, email, city, area, address,
        cnic_encrypted, cnic_hash, cnic_last4, photo_file_id, last_donation_date, availability, preferred_contact,
        consent_contact, consent_updated_at, status, registration_source, source_camp_id, possible_duplicate_of,
        access_code_hash, created_by, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.fullName, input.dateOfBirth, input.dateOfBirth ? ageFromDob(input.dateOfBirth) : input.ageYears,
      input.gender, input.bloodGroup, input.phone, input.phoneAlt, input.email, input.city, input.area, input.address,
      input.cnic ? encryptField(input.cnic) : null, input.cnic ? keyedHash('cnic:' + input.cnic) : null,
      input.cnic ? input.cnic.replace(/\D/g, '').slice(-4) : null,
      ctx.photoFileId ?? null, input.lastDonationDate, input.availability, input.preferredContact,
      input.consentContact ? 1 : 0, status, ctx.source, ctx.campId ?? null,
      activeDup ? duplicates.find(d => d.status === 'active')!.id : null,
      hashAccessCode(accessCode), ctx.userId ?? null, ctx.userId ?? null
    );
    const id = Number(r.lastInsertRowid);
    const code = donorCode(id);
    db.prepare('UPDATE welfare_donors SET donor_code = ? WHERE id = ?').run(code, id);
    recordConsent(db, { subjectType: 'donor', subjectId: id, consentType: 'contact_for_requests', granted: input.consentContact, method: ctx.consentMethod, recordedBy: ctx.userId });
    recordConsent(db, { subjectType: 'donor', subjectId: id, consentType: 'data_processing', granted: true, method: ctx.consentMethod, recordedBy: ctx.userId });
    return { id, code };
  });
  const { id, code } = tx();

  if (status === 'pending_review') {
    notify(db, {
      event: 'donor_duplicate', severity: 'warning', entity: 'donor', entityId: id,
      title: `Possible duplicate donor registration (${input.bloodGroup})`,
      body: `A new registration (${code}) matches an existing donor on ${duplicates.flatMap(d => d.matchedOn).join(', ')}. Review and merge it.`
    });
  } else {
    notify(db, {
      event: 'donor_new', entity: 'donor', entityId: id,
      title: `New ${input.bloodGroup} donor registered (${code})`,
      body: `Source: ${ctx.source}${input.city ? ' · ' + input.city : ''}${input.consentContact ? '' : ' · has NOT consented to be contacted'}`
    });
  }
  return { id, donorCode: code, accessCode, status, duplicates };
}

// ---------------------------------------------------------------- Requests

export function readRequestInput(body: Record<string, unknown>) {
  const r = new Reader(body);
  const out = {
    bloodGroup: r.bloodGroup('bloodGroup', { required: true, label: 'Required blood group' }),
    contactPhone: r.phone('contactPhone', 'contactCountryCode', { required: true, label: 'Contact number' }),
    requesterName: r.text('requesterName', { max: 120, label: 'Requester name' }),
    patientName: r.text('patientName', { max: 120, label: 'Patient name' }),
    hospital: r.text('hospital', { max: 160, label: 'Hospital or blood bank' }),
    city: r.text('city', { max: 80, label: 'City' }),
    area: r.text('area', { max: 120, label: 'Area' }),
    unitsRequired: r.int('unitsRequired', 1, 20, { label: 'Units required' }),
    requiredBy: r.datetime('requiredBy', { label: 'Required date and time' }),
    urgency: r.oneOf('urgency', URGENCY, { fallback: 'routine', label: 'Urgency' }) ?? 'routine',
    reason: r.text('reason', { max: 300, label: 'Reason' }),
    remarks: r.text('remarks', { max: 1000, label: 'Remarks' }),
    consentShare: r.bool('consentShare')
  };
  r.assert();
  return out as typeof out & { bloodGroup: BloodGroup; contactPhone: string };
}

export function createRequest(db: Database.Database, input: ReturnType<typeof readRequestInput>, ctx: {
  source: 'website' | 'staff' | 'phone'; userId?: number | null; documentFileId?: number | null;
}): { id: number; reference: string; trackingCode: string } {
  const trackingCode = generateAccessCode(8);
  const tx = db.transaction(() => {
    const r = db.prepare(`
      INSERT INTO welfare_requests (
        blood_group, contact_phone, requester_name, patient_name, hospital, city, area, units_required, required_by,
        urgency, reason, remarks, document_file_id, requester_consent_share, requester_consent_at, tracking_code_hash, source, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.bloodGroup, input.contactPhone, input.requesterName, input.patientName, input.hospital, input.city, input.area,
      input.unitsRequired, input.requiredBy, input.urgency, input.reason, input.remarks, ctx.documentFileId ?? null,
      input.consentShare ? 1 : 0, input.consentShare ? new Date().toISOString() : null,
      hashAccessCode(trackingCode), ctx.source, ctx.userId ?? null
    );
    const id = Number(r.lastInsertRowid);
    const reference = requestReference(id);
    db.prepare('UPDATE welfare_requests SET reference = ? WHERE id = ?').run(reference, id);
    db.prepare('INSERT INTO welfare_request_status_history (request_id, from_status, to_status, note, changed_by) VALUES (?, NULL, ?, ?, ?)')
      .run(id, 'new', ctx.source === 'website' ? 'Submitted through annnmp.com' : 'Logged by welfare staff', ctx.userId ?? null);
    recordConsent(db, { subjectType: 'request', subjectId: id, consentType: 'data_processing', granted: true, method: ctx.source === 'website' ? 'web_form' : 'phone', recordedBy: ctx.userId });
    if (input.consentShare) {
      recordConsent(db, { subjectType: 'request', subjectId: id, consentType: 'share_contact_with_donor', granted: true, method: ctx.source === 'website' ? 'web_form' : 'phone', relatedRequestId: id, recordedBy: ctx.userId });
    }
    return { id, reference };
  });
  const { id, reference } = tx();
  const emergency = input.urgency === 'emergency';
  notify(db, {
    event: emergency ? 'request_emergency' : 'request_new',
    severity: emergency ? 'critical' : input.urgency === 'urgent' ? 'warning' : 'info',
    entity: 'request', entityId: id,
    title: `${emergency ? 'EMERGENCY: ' : ''}${input.bloodGroup} blood request ${reference}`,
    body: [
      `Urgency: ${input.urgency}`,
      input.unitsRequired ? `Units: ${input.unitsRequired}` : null,
      input.city ? `City: ${input.city}` : null,
      input.requiredBy ? `Needed by: ${input.requiredBy.replace('T', ' ')}` : null
    ].filter(Boolean).join(' · ')
  });
  return { id, reference, trackingCode };
}

/** Allowed manual transitions. Closed requests can only be re-opened to "Under Review". */
const TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  new: ['under_review', 'searching_donors', 'cancelled'],
  under_review: ['searching_donors', 'contacting_donors', 'cancelled', 'closed_unavailable'],
  searching_donors: ['contacting_donors', 'donor_confirmed', 'under_review', 'cancelled', 'closed_unavailable'],
  contacting_donors: ['donor_confirmed', 'searching_donors', 'cancelled', 'closed_unavailable'],
  donor_confirmed: ['contact_shared', 'donation_scheduled', 'contacting_donors', 'cancelled', 'closed_unavailable'],
  contact_shared: ['donation_scheduled', 'fulfilled', 'contacting_donors', 'cancelled', 'closed_unavailable'],
  donation_scheduled: ['fulfilled', 'contacting_donors', 'cancelled', 'closed_unavailable'],
  fulfilled: ['under_review'],
  cancelled: ['under_review'],
  closed_unavailable: ['under_review']
};

export function allowedTransitions(from: RequestStatus): RequestStatus[] {
  return TRANSITIONS[from] ?? [];
}

export class WorkflowError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

export function changeRequestStatus(db: Database.Database, requestId: number, to: RequestStatus, userId: number | null, note: string | null, opts: { system?: boolean } = {}) {
  const row = db.prepare('SELECT id, reference, status, blood_group, assigned_to FROM welfare_requests WHERE id = ?').get(requestId) as
    { id: number; reference: string; status: RequestStatus; blood_group: string; assigned_to: number | null } | undefined;
  if (!row) throw new WorkflowError('Request not found', 404);
  if (row.status === to) return row;
  if (!opts.system && !allowedTransitions(row.status).includes(to)) {
    throw new WorkflowError(`Cannot move a request from "${STATUS_LABELS[row.status]}" to "${STATUS_LABELS[to]}"`);
  }
  if (to === 'contact_shared') {
    const shared = db.prepare("SELECT 1 FROM welfare_matches WHERE request_id = ? AND contact_shared_at IS NOT NULL").get(requestId);
    if (!shared) throw new WorkflowError('Use "Share contacts" on a confirmed donor first — both parties must consent before contacts are shared.');
  }
  if (to === 'donor_confirmed') {
    const confirmed = db.prepare("SELECT 1 FROM welfare_matches WHERE request_id = ? AND status IN ('confirmed','contact_shared','donated')").get(requestId);
    if (!confirmed) throw new WorkflowError('Mark at least one donor as confirmed before setting "Donor Confirmed".');
  }
  const closing = CLOSED_STATUSES.includes(to);
  db.transaction(() => {
    db.prepare(`
      UPDATE welfare_requests SET status = ?, updated_at = CURRENT_TIMESTAMP,
        first_response_at = COALESCE(first_response_at, CASE WHEN ? <> 'new' THEN CURRENT_TIMESTAMP END),
        closed_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END
      WHERE id = ?
    `).run(to, to, closing ? 1 : 0, requestId);
    db.prepare('INSERT INTO welfare_request_status_history (request_id, from_status, to_status, note, changed_by) VALUES (?, ?, ?, ?, ?)')
      .run(requestId, row.status, to, note, userId);
  })();
  notify(db, {
    event: 'request_status', entity: 'request', entityId: requestId,
    title: `${row.reference} → ${STATUS_LABELS[to]}`,
    body: note ? note.slice(0, 200) : undefined,
    targetUserId: row.assigned_to && row.assigned_to !== userId ? row.assigned_to : null
  });
  return { ...row, status: to };
}

// ---------------------------------------------------------------- Matching

export interface MatchOptions { includeCompatible?: boolean; includeRecent?: boolean; scope?: 'area' | 'city' | 'all'; limit?: number }

/**
 * Suggests donors for a request: same blood group (optionally red-cell compatible groups),
 * active, available, consented to contact. Ranked by area, then city, then longest since
 * last donation. Purely administrative: hospitals confirm compatibility and eligibility.
 */
export function suggestDonors(db: Database.Database, requestId: number, opts: MatchOptions = {}) {
  const req = db.prepare('SELECT id, blood_group, city, area FROM welfare_requests WHERE id = ?').get(requestId) as
    { id: number; blood_group: BloodGroup; city: string | null; area: string | null } | undefined;
  if (!req) throw new WorkflowError('Request not found', 404);
  const groups = opts.includeCompatible ? COMPATIBLE_DONORS[req.blood_group] : [req.blood_group];
  const interval = Math.max(0, Number(getSetting(db, 'donation_interval_days', '90')) || 90);
  const where: string[] = [
    `d.status = 'active'`, `d.availability = 'available'`, `d.consent_contact = 1`,
    `d.eligibility_status NOT IN ('permanently_deferred','temporarily_deferred')`,
    `d.blood_group IN (${groups.map(() => '?').join(',')})`,
    `NOT EXISTS (SELECT 1 FROM welfare_matches m WHERE m.request_id = ? AND m.donor_id = d.id)`
  ];
  const params: unknown[] = [...groups, requestId];
  if (!opts.includeRecent) {
    where.push(`(d.last_donation_date IS NULL OR d.last_donation_date <= date('now', ?))`);
    params.push(`-${interval} days`);
  }
  const scope = opts.scope ?? 'city';
  if (scope !== 'all' && req.city) {
    where.push('LOWER(TRIM(d.city)) = LOWER(TRIM(?))');
    params.push(req.city);
    if (scope === 'area' && req.area) {
      where.push(`LOWER(d.area) LIKE '%' || LOWER(TRIM(?)) || '%'`);
      params.push(req.area);
    }
  }
  const rows = db.prepare(`
    SELECT d.id, d.donor_code, d.full_name, d.blood_group, d.city, d.area, d.last_donation_date, d.preferred_contact,
           d.registration_source, d.eligibility_status,
           CASE WHEN ? IS NOT NULL AND d.area IS NOT NULL AND LOWER(d.area) LIKE '%' || LOWER(TRIM(?)) || '%' THEN 2
                WHEN ? IS NOT NULL AND LOWER(TRIM(d.city)) = LOWER(TRIM(?)) THEN 1 ELSE 0 END AS proximity,
           CASE WHEN d.blood_group = ? THEN 1 ELSE 0 END AS exact_group,
           (SELECT COUNT(*) FROM welfare_donations x WHERE x.donor_id = d.id AND x.outcome = 'completed') AS donation_count
    FROM welfare_donors d
    WHERE ${where.join(' AND ')}
    ORDER BY exact_group DESC, proximity DESC, COALESCE(d.last_donation_date, '0000-00-00') ASC, d.id ASC
    LIMIT ?
  `).all(req.area, req.area, req.city, req.city, req.blood_group, ...params, Math.min(200, opts.limit ?? 50));
  return { request: req, groups, rows };
}

export const requestStatusList = REQUEST_STATUSES;
export const bloodGroupList = BLOOD_GROUPS;
export { ValidationError };
