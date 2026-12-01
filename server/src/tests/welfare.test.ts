// Welfare / Blood Donation Portal acceptance tests. Uses its own throw-away SQLite file and
// synthetic donor/requester records only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmwa-test-'));
process.env.DB_PATH = path.join(tmpDir, 'welfare-test.sqlite');
process.env.WELFARE_UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.NODE_ENV = 'test';

let app: any;
let db: any;
let resetLimits: () => void;
const tokens: Record<string, string> = {};

async function login(username: string, password: string) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

beforeAll(async () => {
  ({ app } = await import('../index.js'));
  ({ db } = await import('../db/index.js'));
  const { seedDatabase } = await import('../db/seed.js');
  ({ _resetRateLimits: resetLimits } = await import('../welfare/security.js'));
  seedDatabase();
  tokens.admin = await login('admin', 'admin123');
  tokens.cashier = await login('cashier', 'cash123');
  // Create welfare staff through the API itself (Super Administrator flow).
  for (const [username, roleName] of [['wf_super', 'Welfare Super Admin'], ['wf_admin', 'Welfare Admin'], ['wf_staff', 'Welfare Staff']]) {
    const r = await request(app).post('/api/welfare/staff').set(auth('admin'))
      .send({ username, fullName: `Test ${roleName}`, password: 'Synthetic123', roleName });
    expect(r.status).toBe(201);
    tokens[username] = await login(username, 'Synthetic123');
  }
});

afterAll(() => {
  try { db.close(); } catch { /* ignore */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Blood Donation Portal — public', () => {
  let ref = '';
  let tracking = '';

  it('accepts a blood request with only blood group and contact number', async () => {
    const res = await request(app).post('/api/welfare/public/requests').send({ bloodGroup: 'O−', contactPhone: '0300 1112223', contactCountryCode: '92' });
    expect(res.status).toBe(201);
    expect(res.body.reference).toMatch(/^NMW-\d{4,}$/);
    expect(res.body.trackingCode).toHaveLength(8);
    ref = res.body.reference;
    tracking = res.body.trackingCode;
  });

  it('publishes the default WhatsApp number for request hand-off', async () => {
    const res = await request(app).get('/api/welfare/public/meta');
    expect(res.body.whatsappNumber).toBe('+923034099880');
  });

  it('rejects a request without a valid blood group or phone', async () => {
    const res = await request(app).post('/api/welfare/public/requests').send({ bloodGroup: 'Z+', contactPhone: '12' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields)).toEqual(expect.arrayContaining(['bloodGroup', 'contactPhone']));
  });

  it('rejects honeypot spam submissions', async () => {
    const res = await request(app).post('/api/welfare/public/requests').send({ bloodGroup: 'A+', contactPhone: '03001234567', website: 'http://spam' });
    expect(res.status).toBe(400);
  });

  it('stores requests permanently with sequential references', async () => {
    const res = await request(app).post('/api/welfare/public/requests').send({
      bloodGroup: 'O+', contactPhone: '+92 321 5550000', requesterName: 'Synthetic Requester', patientName: 'Synthetic Patient',
      hospital: 'Test General Hospital', city: 'Lahore', area: 'Islampura', unitsRequired: 2, urgency: 'emergency', consentShare: true
    });
    expect(res.status).toBe(201);
    const row = db.prepare('SELECT * FROM welfare_requests WHERE reference = ?').get(res.body.reference);
    expect(row.contact_phone).toBe('+923215550000');
    expect(row.urgency).toBe('emergency');
    expect(row.tracking_code_hash).not.toContain(res.body.trackingCode);
    const n = db.prepare("SELECT * FROM welfare_notifications WHERE event = 'request_emergency' AND entity_id = ?").get(row.id);
    expect(n).toBeTruthy();
    expect(n.body).not.toContain('5550000'); // notifications never carry phone numbers
  });

  it('tracks a request only with the right secret', async () => {
    const bad = await request(app).post('/api/welfare/public/requests/track').send({ reference: ref, trackingCode: 'WRONGCOD' });
    expect(bad.status).toBe(404);
    const ok = await request(app).post('/api/welfare/public/requests/track').send({ reference: ref.toLowerCase(), trackingCode: tracking.toLowerCase() });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('new');
    expect(ok.body.timeline).toHaveLength(1);
    expect(JSON.stringify(ok.body)).not.toContain('1112223');
    const byPhone = await request(app).post('/api/welfare/public/requests/track').send({ reference: ref, phone: '03001112223' });
    expect(byPhone.status).toBe(200);
  });

  it('registers a donor, issues a donor ID and never marks them medically eligible', async () => {
    const res = await request(app).post('/api/welfare/public/donors').send({
      fullName: 'Synthetic Donor One', ageYears: 30, gender: 'male', bloodGroup: 'O+', phone: '03004445566',
      city: 'Lahore', area: 'Islampura', consentContact: true, acceptPrivacy: true, cnic: '35202-1234567-1'
    });
    expect(res.status).toBe(201);
    expect(res.body.donorCode).toMatch(/^NMW-D-\d+$/);
    const d = db.prepare('SELECT * FROM welfare_donors WHERE donor_code = ?').get(res.body.donorCode);
    expect(d.eligibility_status).toBe('not_assessed');
    expect(d.cnic_encrypted).not.toContain('1234567');
    expect(d.cnic_last4).toBe('5671');
  });

  it('holds duplicate registrations for review with an identical public response', async () => {
    const res = await request(app).post('/api/welfare/public/donors').send({
      fullName: 'Synthetic Donor One Again', ageYears: 30, bloodGroup: 'O+', phone: '+923004445566', consentContact: true, acceptPrivacy: true
    });
    expect(res.status).toBe(201);
    const d = db.prepare('SELECT * FROM welfare_donors WHERE donor_code = ?').get(res.body.donorCode);
    expect(d.status).toBe('pending_review');
    expect(d.possible_duplicate_of).toBeTruthy();
  });

  it('lets donors update availability and withdraw consent with their access code', async () => {
    const reg = await request(app).post('/api/welfare/public/donors').send({
      fullName: 'Synthetic Donor Two', ageYears: 25, bloodGroup: 'B-', phone: '03009998877', consentContact: true, acceptPrivacy: true
    });
    const creds = { donorCode: reg.body.donorCode, accessCode: reg.body.accessCode };
    expect((await request(app).post('/api/welfare/public/donors/self').send({ ...creds, accessCode: 'XXXXXXXX' })).status).toBe(404);
    const upd = await request(app).post('/api/welfare/public/donors/self/update').send({ ...creds, availability: 'temporarily_unavailable', consentContact: false });
    expect(upd.status).toBe(200);
    expect(upd.body.consentContact).toBe(false);
    expect(upd.body.availability).toBe('temporarily_unavailable');
    const consents = db.prepare(`SELECT * FROM welfare_consents WHERE subject_type='donor' AND consent_type='contact_for_requests' AND method='self_service'`).all();
    expect(consents.length).toBe(1);
  });

  it('rate limits public submissions', async () => {
    resetLimits();
    const results: number[] = [];
    for (let i = 0; i < 10; i++) {
      results.push((await request(app).post('/api/welfare/public/requests').send({ bloodGroup: 'A+', contactPhone: `0301000000${i}` })).status);
    }
    expect(results.filter(s => s === 429).length).toBeGreaterThan(0);
    resetLimits();
  });
});

describe('Welfare dashboard — access control', () => {
  it('rejects anonymous and non-welfare staff', async () => {
    expect((await request(app).get('/api/welfare/donors')).status).toBe(401);
    expect((await request(app).get('/api/welfare/stats').set(auth('cashier'))).status).toBe(403);
  });

  it('welfare staff cannot export personal data, edit donors or manage settings', async () => {
    expect((await request(app).get('/api/welfare/reports/export?type=donor_registry').set(auth('wf_staff'))).status).toBe(403);
    expect((await request(app).patch('/api/welfare/donors/1').set(auth('wf_staff')).send({ city: 'X' })).status).toBe(403);
    expect((await request(app).get('/api/welfare/settings').set(auth('wf_admin'))).status).toBe(403);
    expect((await request(app).get('/api/welfare/donors/1/cnic').set(auth('wf_admin'))).status).toBe(403);
  });

  it('welfare staff see masked donor phones and only assigned requests', async () => {
    const list = await request(app).get('/api/welfare/donors?status=all').set(auth('wf_staff'));
    expect(list.status).toBe(200);
    expect(list.body.donors[0].phone).toContain('•');
    const reqs = await request(app).get('/api/welfare/requests?view=all').set(auth('wf_staff'));
    expect(reqs.body.total).toBe(0);
  });

  it('reports real database statistics', async () => {
    const res = await request(app).get('/api/welfare/stats').set(auth('wf_admin'));
    expect(res.status).toBe(200);
    const active = db.prepare("SELECT COUNT(*) c FROM welfare_donors WHERE status='active'").get().c;
    expect(res.body.donors.total).toBe(active);
    expect(res.body.byGroup).toHaveLength(8);
    expect(res.body.requests.emergency).toBeGreaterThanOrEqual(1);
  });

  it('super admin can reveal CNIC (audited)', async () => {
    const d = db.prepare("SELECT id FROM welfare_donors WHERE cnic_encrypted IS NOT NULL").get();
    const res = await request(app).get(`/api/welfare/donors/${d.id}/cnic`).set(auth('wf_super'));
    expect(res.body.cnic).toBe('35202-1234567-1');
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action='WELFARE_SENSITIVE_VIEWED'").get()).toBeTruthy();
  });
});

describe('Welfare dashboard — coordination workflow', () => {
  let requestId = 0;
  let donorId = 0;
  let matchId = 0;

  beforeAll(async () => {
    // Staff register several synthetic donors in Lahore.
    for (const [name, group, phone, area, city] of [
      ['Synthetic O+ Islampura', 'O+', '03111000001', 'Islampura', 'Lahore'],
      ['Synthetic O+ Gulberg', 'O+', '03111000002', 'Gulberg', 'Lahore'],
      ['Synthetic O- Lahore', 'O-', '03111000003', 'Model Town', 'Lahore'],
      ['Synthetic O+ Karachi', 'O+', '03111000004', 'Clifton', 'Karachi'],
      ['Synthetic A+ Lahore', 'A+', '03111000005', 'Islampura', 'Lahore']
    ]) {
      const r = await request(app).post('/api/welfare/donors').set(auth('wf_staff')).send({ fullName: name, bloodGroup: group, phone, area, city, ageYears: 28, consentContact: true });
      expect(r.status).toBe(201);
    }
    const r = await request(app).post('/api/welfare/donors').set(auth('wf_staff')).send({ fullName: 'Synthetic No Consent', bloodGroup: 'O+', phone: '03111000006', city: 'Lahore', ageYears: 28, consentContact: false });
    expect(r.status).toBe(201);
    requestId = db.prepare("SELECT id FROM welfare_requests WHERE urgency = 'emergency' ORDER BY id LIMIT 1").get().id;
  });

  it('detects duplicates before staff create a donor', async () => {
    const r = await request(app).post('/api/welfare/donors').set(auth('wf_staff')).send({ fullName: 'Someone', bloodGroup: 'O+', phone: '0311-1000001', ageYears: 30 });
    expect(r.status).toBe(409);
    expect(r.body.duplicates[0].matchedOn).toContain('phone');
  });

  it('filters donors by blood group and city', async () => {
    const r = await request(app).get('/api/welfare/donors?bloodGroup=O%2B&city=lahore').set(auth('wf_admin'));
    expect(r.status).toBe(200);
    expect(r.body.donors.every((d: any) => d.bloodGroup === 'O+' && d.city === 'Lahore')).toBe(true);
    expect(r.body.donors.some((d: any) => d.phone === '+923111000001')).toBe(true);
  });

  it('suggests available, consenting O+ donors in the same city, same area first', async () => {
    const r = await request(app).get(`/api/welfare/requests/${requestId}/suggestions`).set(auth('wf_admin'));
    expect(r.status).toBe(200);
    const names = r.body.donors.map((d: any) => d.fullName);
    // Same-area donors (Islampura) rank above the rest of the city.
    expect(r.body.donors[0].proximity).toBe('same area');
    expect(names.slice(0, 2)).toContain('Synthetic O+ Islampura');
    expect(names.indexOf('Synthetic O+ Gulberg')).toBeGreaterThan(names.indexOf('Synthetic O+ Islampura'));
    expect(names).toContain('Synthetic O+ Gulberg');
    expect(names).not.toContain('Synthetic O+ Karachi');
    expect(names).not.toContain('Synthetic No Consent');
    expect(names).not.toContain('Synthetic O- Lahore');
    const compat = await request(app).get(`/api/welfare/requests/${requestId}/suggestions?compatible=true`).set(auth('wf_admin'));
    expect(compat.body.donors.map((d: any) => d.fullName)).toContain('Synthetic O- Lahore');
    donorId = r.body.donors.find((d: any) => d.fullName === 'Synthetic O+ Islampura').id;
  });

  it('assigns, shortlists, and moves through statuses with history', async () => {
    const staffId = db.prepare("SELECT id FROM users WHERE username = 'wf_staff'").get().id;
    expect((await request(app).post(`/api/welfare/requests/${requestId}/assign`).set(auth('wf_admin')).send({ userId: staffId })).status).toBe(200);
    // Assigned staff can now see and work on it.
    const seen = await request(app).get(`/api/welfare/requests/${requestId}`).set(auth('wf_staff'));
    expect(seen.status).toBe(200);
    expect(seen.body.canWork).toBe(true);
    const add = await request(app).post(`/api/welfare/requests/${requestId}/matches`).set(auth('wf_staff')).send({ donorIds: [donorId] });
    expect(add.body.added).toBe(1);
    const detail = await request(app).get(`/api/welfare/requests/${requestId}`).set(auth('wf_staff'));
    expect(detail.body.request.status).toBe('searching_donors');
    matchId = detail.body.matches[0].id;
    // Invalid jump is refused.
    const bad = await request(app).post(`/api/welfare/requests/${requestId}/status`).set(auth('wf_staff')).send({ status: 'fulfilled' });
    expect(bad.status).toBe(409);
    expect((await request(app).post(`/api/welfare/requests/${requestId}/notes`).set(auth('wf_staff')).send({ note: 'Called donor, no answer yet' })).status).toBe(201);
  });

  it('only shares contacts after BOTH parties consent', async () => {
    await request(app).patch(`/api/welfare/matches/${matchId}`).set(auth('wf_staff')).send({ status: 'contacted' });
    await request(app).patch(`/api/welfare/matches/${matchId}`).set(auth('wf_staff')).send({ status: 'confirmed' });
    // Staff lack the share permission.
    expect((await request(app).post(`/api/welfare/matches/${matchId}/share`).set(auth('wf_staff'))).status).toBe(403);
    const noConsent = await request(app).post(`/api/welfare/matches/${matchId}/share`).set(auth('wf_admin'));
    expect(noConsent.status).toBe(409);
    expect(noConsent.body.error).toMatch(/donor has not consented/i);
    await request(app).patch(`/api/welfare/matches/${matchId}`).set(auth('wf_staff')).send({ donorConsentShare: true, consentMethod: 'phone' });
    const ok = await request(app).post(`/api/welfare/matches/${matchId}/share`).set(auth('wf_admin'));
    expect(ok.status).toBe(200); // requester consented on the public form
    expect(ok.body.donor.phone).toBe('+923111000001');
    expect(ok.body.requester.phone).toBe('+923215550000');
    const req = db.prepare('SELECT status FROM welfare_requests WHERE id = ?').get(requestId);
    expect(req.status).toBe('contact_shared');
  });

  it('records the donation outcome and fulfils the request', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const r = await request(app).post('/api/welfare/donations').set(auth('wf_admin')).send({ donorId, requestId, donatedOn: today, hospital: 'Test General Hospital' });
    expect(r.status).toBe(201);
    const st = await request(app).post(`/api/welfare/requests/${requestId}/status`).set(auth('wf_admin')).send({ status: 'fulfilled', note: 'Hospital confirmed transfusion' });
    expect(st.status).toBe(200);
    const d = db.prepare('SELECT last_donation_date FROM welfare_donors WHERE id = ?').get(donorId);
    expect(d.last_donation_date).toBe(today);
    const history = db.prepare('SELECT to_status FROM welfare_request_status_history WHERE request_id = ? ORDER BY id').all(requestId).map((h: any) => h.to_status);
    expect(history).toEqual(['new', 'searching_donors', 'contacting_donors', 'donor_confirmed', 'contact_shared', 'fulfilled']);
    // Recently donated donors are no longer suggested.
    const id2 = (await request(app).post('/api/welfare/public/requests').send({ bloodGroup: 'O+', contactPhone: '03007770000', city: 'Lahore' })).body.reference;
    const rid = Number(id2.split('-')[1]) - 1000;
    const sug = await request(app).get(`/api/welfare/requests/${rid}/suggestions`).set(auth('wf_admin'));
    expect(sug.body.donors.map((x: any) => x.id)).not.toContain(donorId);
  });
});

describe('Blood camps', () => {
  let campId = 0;
  it('creates a camp and shows it publicly without personal data', async () => {
    const starts = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16);
    const r = await request(app).post('/api/welfare/camps').set(auth('wf_admin')).send({ title: 'Synthetic Camp', venue: 'Community Hall', city: 'Lahore', startsAt: starts, organizer: 'NMWA', registrationOpen: true });
    expect(r.status).toBe(201);
    campId = r.body.id;
    const pub = await request(app).get('/api/welfare/public/camps');
    expect(pub.body.upcoming.some((c: any) => c.id === campId)).toBe(true);
    expect((await request(app).post('/api/welfare/camps').set(auth('wf_staff')).send({ title: 'x', venue: 'y', startsAt: starts })).status).toBe(403);
  });

  it('registers donors on-site and online into the central donor database', async () => {
    const onsite = await request(app).post('/api/welfare/donors').set(auth('wf_staff')).send({ fullName: 'Synthetic Camp Donor', bloodGroup: 'AB+', phone: '03222000001', ageYears: 40, consentContact: true, campId, attended: true });
    expect(onsite.status).toBe(201);
    const online = await request(app).post(`/api/welfare/public/camps/${campId}/register`).send({ fullName: 'Synthetic Online Camp Donor', bloodGroup: 'B+', phone: '03222000002', ageYears: 22, consentContact: true, acceptPrivacy: true });
    expect(online.status).toBe(201);
    const existing = db.prepare("SELECT id FROM welfare_donors WHERE full_name = 'Synthetic A+ Lahore'").get();
    expect((await request(app).post(`/api/welfare/camps/${campId}/registrations`).set(auth('wf_staff')).send({ donorId: existing.id })).status).toBe(201);
    const camp = await request(app).get(`/api/welfare/camps/${campId}`).set(auth('wf_admin'));
    expect(camp.body.registrations).toHaveLength(3);
    const reg = camp.body.registrations.find((x: any) => x.full_name === 'Synthetic Camp Donor');
    expect((await request(app).patch(`/api/welfare/camps/${campId}/registrations/${reg.id}`).set(auth('wf_staff')).send({ donated: true })).status).toBe(200);
    const filtered = await request(app).get(`/api/welfare/donors?campId=${campId}`).set(auth('wf_admin'));
    expect(filtered.body.total).toBe(3);
  });
});

describe('Reports and exports', () => {
  it('produces reports and aggregate exports', async () => {
    const r = await request(app).get('/api/welfare/reports').set(auth('wf_admin'));
    expect(r.status).toBe(200);
    expect(r.body.donorsByGroup.length).toBeGreaterThan(0);
    const csv = await request(app).get('/api/welfare/reports/export?type=donors_by_group&format=csv').set(auth('wf_admin'));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Blood group');
    const xlsx = await request(app).get('/api/welfare/reports/export?type=camp_performance&format=xlsx').set(auth('wf_admin')).buffer(true)
      .parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(xlsx.status).toBe(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });

  it('restricts personal-data exports to authorised users', async () => {
    expect((await request(app).get('/api/welfare/reports/export?type=donor_registry').set(auth('wf_admin'))).status).toBe(403);
    const ok = await request(app).get('/api/welfare/reports/export?type=donor_registry').set(auth('wf_super'));
    expect(ok.status).toBe(200);
    expect(db.prepare("SELECT 1 FROM audit_logs WHERE action='WELFARE_PII_EXPORT'").get()).toBeTruthy();
  });
});

describe('Pharmacy features remain unaffected', () => {
  it('health and pharmacy auth still work', async () => {
    expect((await request(app).get('/api/health')).body.status).toBe('healthy');
    const me = await request(app).get('/api/auth/me').set(auth('cashier'));
    expect(me.body.user.roleName).toBe('Cashier');
  });
});
