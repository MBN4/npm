// Naveed Medical Welfare Association (NMWA) - Blood Donation & Welfare Management schema.
//
// Lives in the same SQLite database as the pharmacy (Fly.io volume, WAL mode), so the
// existing backup tooling, Fly volume snapshots and staff accounts cover it too.
// Every statement is idempotent: initWelfareSchema() runs on every server boot.
import type Database from 'better-sqlite3';

export const WELFARE_SCHEMA_VERSION = 1;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS welfare_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Registered blood donors (central donor database: web, camp and staff registrations)
CREATE TABLE IF NOT EXISTS welfare_donors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  donor_code TEXT UNIQUE,                       -- public donor ID, e.g. NMW-D-10001
  full_name TEXT NOT NULL,
  date_of_birth TEXT,                           -- YYYY-MM-DD (optional)
  age_years INTEGER,                            -- when only age is given
  gender TEXT CHECK (gender IN ('male','female','other','undisclosed')) DEFAULT 'undisclosed',
  blood_group TEXT NOT NULL CHECK (blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  phone TEXT NOT NULL,                          -- E.164, e.g. +923001234567
  phone_alt TEXT,
  city TEXT,
  area TEXT,
  address TEXT,
  cnic_encrypted TEXT,                          -- AES-256-GCM, only when operationally necessary
  cnic_hash TEXT,                               -- HMAC for duplicate detection
  cnic_last4 TEXT,
  photo_file_id INTEGER,
  last_donation_date TEXT,
  availability TEXT NOT NULL DEFAULT 'available' CHECK (availability IN ('available','unavailable','temporarily_unavailable')),
  preferred_contact TEXT NOT NULL DEFAULT 'phone' CHECK (preferred_contact IN ('phone','sms','whatsapp','email')),
  email TEXT,
  consent_contact INTEGER NOT NULL DEFAULT 0,   -- consent to be contacted for donation requests
  consent_updated_at DATETIME,
  eligibility_status TEXT NOT NULL DEFAULT 'not_assessed'
    CHECK (eligibility_status IN ('not_assessed','screened_ok','temporarily_deferred','permanently_deferred')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending_review','archived','erased')),
  registration_source TEXT NOT NULL DEFAULT 'website' CHECK (registration_source IN ('website','camp','staff','phone')),
  source_camp_id INTEGER,
  possible_duplicate_of INTEGER,
  access_code_hash TEXT,                        -- donor self-service code (hashed)
  admin_notes TEXT,
  created_by INTEGER,
  updated_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  archived_at DATETIME,
  FOREIGN KEY (source_camp_id) REFERENCES welfare_camps(id) ON DELETE SET NULL,
  FOREIGN KEY (possible_duplicate_of) REFERENCES welfare_donors(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wd_group ON welfare_donors(blood_group);
CREATE INDEX IF NOT EXISTS idx_wd_city_area ON welfare_donors(city, area);
CREATE INDEX IF NOT EXISTS idx_wd_phone ON welfare_donors(phone);
CREATE INDEX IF NOT EXISTS idx_wd_status ON welfare_donors(status, availability, consent_contact);
CREATE INDEX IF NOT EXISTS idx_wd_cnic ON welfare_donors(cnic_hash);
-- One live record per phone number: duplicates from the public form are stored as
-- 'pending_review' and must be merged by an administrator.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wd_active_phone ON welfare_donors(phone) WHERE status = 'active';

-- Public blood requests
CREATE TABLE IF NOT EXISTS welfare_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT UNIQUE,                        -- e.g. NMW-1042
  blood_group TEXT NOT NULL CHECK (blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  contact_phone TEXT NOT NULL,
  requester_name TEXT,
  patient_name TEXT,
  hospital TEXT,
  city TEXT,
  area TEXT,
  units_required INTEGER CHECK (units_required IS NULL OR (units_required BETWEEN 1 AND 20)),
  required_by TEXT,                             -- ISO datetime (local)
  urgency TEXT NOT NULL DEFAULT 'routine' CHECK (urgency IN ('routine','urgent','emergency')),
  reason TEXT,
  remarks TEXT,
  document_file_id INTEGER,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN (
    'new','under_review','searching_donors','contacting_donors','donor_confirmed',
    'contact_shared','donation_scheduled','fulfilled','cancelled','closed_unavailable')),
  assigned_to INTEGER,
  requester_consent_share INTEGER NOT NULL DEFAULT 0, -- requester agrees to receive / share contact
  requester_consent_at DATETIME,
  tracking_code_hash TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'website' CHECK (source IN ('website','staff','phone')),
  first_response_at DATETIME,                   -- first status change away from 'new'
  reminder_sent_at DATETIME,
  closed_at DATETIME,
  anonymized_at DATETIME,
  created_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wr_status ON welfare_requests(status, urgency);
CREATE INDEX IF NOT EXISTS idx_wr_created ON welfare_requests(created_at);
CREATE INDEX IF NOT EXISTS idx_wr_assigned ON welfare_requests(assigned_to);
CREATE INDEX IF NOT EXISTS idx_wr_group_city ON welfare_requests(blood_group, city);

CREATE TABLE IF NOT EXISTS welfare_request_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  changed_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES welfare_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wrsh_req ON welfare_request_status_history(request_id);

CREATE TABLE IF NOT EXISTS welfare_request_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  note TEXT NOT NULL,
  created_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES welfare_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Donor <-> request coordination (matching / contact workflow)
CREATE TABLE IF NOT EXISTS welfare_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  donor_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'shortlisted' CHECK (status IN (
    'shortlisted','contacted','willing','declined','unreachable','confirmed','contact_shared','donated','withdrawn')),
  donor_consent_share INTEGER NOT NULL DEFAULT 0,
  donor_consent_at DATETIME,
  contact_shared_at DATETIME,
  contact_shared_by INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (request_id, donor_id),
  FOREIGN KEY (request_id) REFERENCES welfare_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (donor_id) REFERENCES welfare_donors(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (contact_shared_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wm_donor ON welfare_matches(donor_id);

-- Completed donations (from requests, camps or walk-ins)
CREATE TABLE IF NOT EXISTS welfare_donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  donor_id INTEGER NOT NULL,
  request_id INTEGER,
  camp_id INTEGER,
  donated_on TEXT NOT NULL,                     -- YYYY-MM-DD
  units INTEGER NOT NULL DEFAULT 1 CHECK (units BETWEEN 1 AND 4),
  hospital TEXT,
  outcome TEXT NOT NULL DEFAULT 'completed' CHECK (outcome IN ('completed','deferred_at_site','cancelled')),
  notes TEXT,
  recorded_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (donor_id) REFERENCES welfare_donors(id) ON DELETE CASCADE,
  FOREIGN KEY (request_id) REFERENCES welfare_requests(id) ON DELETE SET NULL,
  FOREIGN KEY (camp_id) REFERENCES welfare_camps(id) ON DELETE SET NULL,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wdn_donor ON welfare_donations(donor_id);
CREATE INDEX IF NOT EXISTS idx_wdn_date ON welfare_donations(donated_on);

CREATE TABLE IF NOT EXISTS welfare_camps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  organizer TEXT,
  venue TEXT NOT NULL,
  address TEXT,
  city TEXT,
  starts_at TEXT NOT NULL,                      -- ISO local datetime
  ends_at TEXT,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('draft','upcoming','ongoing','completed','cancelled')),
  registration_open INTEGER NOT NULL DEFAULT 1,
  target_donors INTEGER,
  contact_phone TEXT,
  summary TEXT,                                 -- public completion summary
  units_collected INTEGER,
  reminder_sent_at DATETIME,
  created_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wc_starts ON welfare_camps(starts_at);

CREATE TABLE IF NOT EXISTS welfare_camp_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  donor_id INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'onsite' CHECK (source IN ('online','onsite')),
  attended INTEGER NOT NULL DEFAULT 0,
  donated INTEGER NOT NULL DEFAULT 0,
  registered_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (camp_id, donor_id),
  FOREIGN KEY (camp_id) REFERENCES welfare_camps(id) ON DELETE CASCADE,
  FOREIGN KEY (donor_id) REFERENCES welfare_donors(id) ON DELETE CASCADE,
  FOREIGN KEY (registered_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Append-only consent ledger
CREATE TABLE IF NOT EXISTS welfare_consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('donor','request')),
  subject_id INTEGER NOT NULL,
  consent_type TEXT NOT NULL CHECK (consent_type IN (
    'contact_for_requests','share_contact_with_requester','share_contact_with_donor','data_processing')),
  granted INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('web_form','self_service','phone','in_person','whatsapp')),
  related_request_id INTEGER,
  recorded_by INTEGER,
  note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_wcons_subject ON welfare_consents(subject_type, subject_id);

-- Private uploads (medical documents, donor photos). Files live outside any public folder.
CREATE TABLE IF NOT EXISTS welfare_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('request_document','donor_photo')),
  storage_name TEXT NOT NULL UNIQUE,
  original_name TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME
);

-- In-dashboard notifications
CREATE TABLE IF NOT EXISTS welfare_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  entity TEXT,
  entity_id INTEGER,
  target_user_id INTEGER,                       -- NULL = all welfare staff allowed to see the event
  email_status TEXT,                            -- 'sent','skipped','failed: ...'
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wn_created ON welfare_notifications(created_at);

CREATE TABLE IF NOT EXISTS welfare_notification_reads (
  notification_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id, user_id),
  FOREIGN KEY (notification_id) REFERENCES welfare_notifications(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS welfare_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

export const WELFARE_PERMISSIONS: Array<[string, string]> = [
  ['welfare_access', 'Open the welfare dashboard and view welfare statistics'],
  ['welfare_register_donors', 'Register donors (web desk and blood camps)'],
  ['welfare_manage_donors', 'Edit, archive and merge donor records'],
  ['welfare_view_all_requests', 'View every blood request (not only assigned ones)'],
  ['welfare_manage_requests', 'Assign requests, change any request status and coordinate donors'],
  ['welfare_share_contacts', 'Release donor/requester contact details after both parties consent'],
  ['welfare_manage_camps', 'Create and manage blood camps'],
  ['welfare_view_sensitive', 'View CNIC numbers, full addresses and private documents'],
  ['welfare_view_reports', 'View welfare reports and export aggregate statistics'],
  ['welfare_export_pii', 'Export reports that contain personal information'],
  ['welfare_manage_settings', 'Configure welfare notifications, retention and staff'],
  ['welfare_view_audit', 'View the welfare audit log']
];

export const WELFARE_ROLES: Array<{ id: number; name: string; description: string; permissions: string[] }> = [
  {
    id: 101,
    name: 'Welfare Super Admin',
    description: 'NMWA: complete welfare system management, staff, permissions, reports and audit logs',
    permissions: WELFARE_PERMISSIONS.map(p => p[0])
  },
  {
    id: 102,
    name: 'Welfare Admin',
    description: 'NMWA: manage donors, blood requests, coordination and blood camps',
    permissions: [
      'welfare_access', 'welfare_register_donors', 'welfare_manage_donors', 'welfare_view_all_requests',
      'welfare_manage_requests', 'welfare_share_contacts', 'welfare_manage_camps', 'welfare_view_reports'
    ]
  },
  {
    id: 103,
    name: 'Welfare Staff',
    description: 'NMWA: register donors, review assigned requests and update permitted records',
    permissions: ['welfare_access', 'welfare_register_donors']
  }
];

const DEFAULT_SETTINGS: Record<string, string> = {
  // Comma separated list of e-mail addresses that receive welfare alerts.
  notify_emails: '',
  // Which events send e-mail (in-dashboard notifications are always created).
  email_events: 'request_new,request_emergency,donor_new,donor_confirmed,request_pending,camp_upcoming,request_status',
  // Hours after which an untouched request triggers a "pending request" reminder.
  pending_reminder_hours: '6',
  // Months after closing before requester personal data is anonymised by the retention job.
  request_retention_months: '24',
  // Minimum days between whole-blood donations used as an administrative hint only.
  donation_interval_days: '90',
  emergency_helpline: '03719228224',
  // WhatsApp number that receives new blood requests and donor registrations from the public portal.
  whatsapp_number: '+923034099880'
};

export function initWelfareSchema(db: Database.Database): void {
  db.exec(SCHEMA_SQL);

  const insertMeta = db.prepare(
    `INSERT INTO welfare_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
  );
  insertMeta.run(String(WELFARE_SCHEMA_VERSION));

  const insertSetting = db.prepare('INSERT OR IGNORE INTO welfare_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(k, v);
  // Fill an unset helpline while preserving any number the welfare team has configured.
  db.prepare(`UPDATE welfare_settings SET value = ? WHERE key = 'emergency_helpline' AND trim(value) = ''`).run('03719228224');

  seedWelfareRoles(db);
}

/** Idempotently creates the welfare roles/permissions. Never removes grants an owner added. */
export function seedWelfareRoles(db: Database.Database): void {
  const tableExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roles'").get();
  if (!tableExists) return;

  const tx = db.transaction(() => {
    const insertPerm = db.prepare('INSERT OR IGNORE INTO permissions (code, description, module) VALUES (?, ?, ?)');
    for (const [code, desc] of WELFARE_PERMISSIONS) insertPerm.run(code, desc, 'WELFARE');

    const permIds = new Map(
      (db.prepare("SELECT id, code FROM permissions WHERE module = 'WELFARE'").all() as Array<{ id: number; code: string }>)
        .map(r => [r.code, r.id])
    );

    for (const role of WELFARE_ROLES) {
      // Fixed ids (101+) keep clear of the pharmacy roles (1-4) that seed.ts inserts by id,
      // so a fresh database never ends up with a welfare role sitting on the "Admin" id.
      if (!db.prepare('SELECT 1 FROM roles WHERE name = ?').get(role.name)) {
        const idFree = !db.prepare('SELECT 1 FROM roles WHERE id = ?').get(role.id);
        db.prepare(`INSERT INTO roles (${idFree ? 'id, ' : ''}name, description) VALUES (${idFree ? '?, ' : ''}?, ?)`)
          .run(...(idFree ? [role.id] : []), role.name, role.description);
      }
      const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(role.name) as { id: number };
      const seededKey = `role_seeded:${role.name}`;
      const alreadySeeded = db.prepare('SELECT 1 FROM welfare_meta WHERE key = ?').get(seededKey);
      if (alreadySeeded) continue; // owner may have customised grants since - leave them alone
      for (const code of role.permissions) {
        const pid = permIds.get(code);
        if (pid) db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)').run(roleRow.id, pid);
      }
      db.prepare('INSERT OR IGNORE INTO welfare_meta (key, value) VALUES (?, ?)').run(seededKey, new Date().toISOString());
    }
  });
  tx();
}
