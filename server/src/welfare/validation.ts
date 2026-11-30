// Input validation for the welfare module. Every public and staff write goes through here.

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodGroup = typeof BLOOD_GROUPS[number];
export const URGENCY = ['routine', 'urgent', 'emergency'] as const;
export const REQUEST_STATUSES = [
  'new', 'under_review', 'searching_donors', 'contacting_donors', 'donor_confirmed',
  'contact_shared', 'donation_scheduled', 'fulfilled', 'cancelled', 'closed_unavailable'
] as const;
export type RequestStatus = typeof REQUEST_STATUSES[number];
export const CLOSED_STATUSES: RequestStatus[] = ['fulfilled', 'cancelled', 'closed_unavailable'];
export const STATUS_LABELS: Record<RequestStatus, string> = {
  new: 'New Request',
  under_review: 'Under Review',
  searching_donors: 'Searching Donors',
  contacting_donors: 'Contacting Donors',
  donor_confirmed: 'Donor Confirmed',
  contact_shared: 'Contact Shared',
  donation_scheduled: 'Donation Scheduled',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
  closed_unavailable: 'Closed — Donor Unavailable'
};
export const MATCH_STATUSES = [
  'shortlisted', 'contacted', 'willing', 'declined', 'unreachable', 'confirmed', 'contact_shared', 'donated', 'withdrawn'
] as const;

export class ValidationError extends Error {
  constructor(public fields: Record<string, string>) {
    super(Object.values(fields)[0] || 'Invalid input');
  }
}

/** Accepts the unicode minus (−) the public form shows, and lower-case input. */
export function normalizeBloodGroup(v: unknown): BloodGroup | null {
  const s = String(v ?? '').trim().toUpperCase().replace(/[−–—]/g, '-').replace(/\s+/g, '')
    .replace(/POS(ITIVE)?$/, '+').replace(/NEG(ATIVE)?$/, '-');
  return (BLOOD_GROUPS as readonly string[]).includes(s) ? (s as BloodGroup) : null;
}

/**
 * Normalises a phone number to E.164. `countryCode` is digits only (default 92 = Pakistan).
 * Accepts "0300 1234567", "+92 300 1234567", "923001234567", "00923001234567".
 */
export function normalizePhone(raw: unknown, countryCode: unknown = '92'): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  const cc = String(countryCode ?? '92').replace(/\D/g, '') || '92';
  let digits: string;
  if (s.startsWith('+')) digits = s.slice(1).replace(/\D/g, '');
  else {
    s = s.replace(/\D/g, '');
    if (s.startsWith('00')) digits = s.slice(2);
    else if (s.startsWith(cc) && s.length > 10) digits = s;
    else digits = cc + s.replace(/^0+/, '');
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return '+' + digits;
}

export function maskPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  return e164.length > 6 ? `${e164.slice(0, 5)}•••••${e164.slice(-2)}` : '•••';
}

type Opts = { max?: number; required?: boolean; label?: string };

export class Reader {
  errors: Record<string, string> = {};
  constructor(private body: Record<string, unknown>) {
    this.body = body && typeof body === 'object' ? body : {};
  }
  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.body, key);
  }
  raw(key: string): unknown {
    return this.body[key];
  }
  text(key: string, o: Opts = {}): string | null {
    const v = this.body[key];
    const s = v === undefined || v === null ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    if (!s) {
      if (o.required) this.errors[key] = `${o.label || key} is required`;
      return null;
    }
    const max = o.max ?? 200;
    if (s.length > max) {
      this.errors[key] = `${o.label || key} must be at most ${max} characters`;
      return null;
    }
    return s;
  }
  int(key: string, min: number, max: number, o: Opts = {}): number | null {
    const v = this.body[key];
    if (v === undefined || v === null || v === '') {
      if (o.required) this.errors[key] = `${o.label || key} is required`;
      return null;
    }
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      this.errors[key] = `${o.label || key} must be a whole number between ${min} and ${max}`;
      return null;
    }
    return n;
  }
  oneOf<T extends string>(key: string, values: readonly T[], o: Opts & { fallback?: T } = {}): T | null {
    const v = this.body[key];
    if (v === undefined || v === null || v === '') {
      if (o.required) this.errors[key] = `${o.label || key} is required`;
      return o.fallback ?? null;
    }
    const s = String(v).trim().toLowerCase();
    const found = values.find(x => x.toLowerCase() === s);
    if (!found) {
      this.errors[key] = `${o.label || key} is not a valid option`;
      return null;
    }
    return found;
  }
  bool(key: string): boolean {
    const v = this.body[key];
    return v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'yes';
  }
  bloodGroup(key: string, o: Opts = {}): BloodGroup | null {
    const v = this.body[key];
    if (v === undefined || v === null || v === '') {
      if (o.required) this.errors[key] = `${o.label || 'Blood group'} is required`;
      return null;
    }
    const g = normalizeBloodGroup(v);
    if (!g) this.errors[key] = 'Choose a valid blood group (A+, A−, B+, B−, AB+, AB−, O+ or O−)';
    return g;
  }
  phone(key: string, ccKey: string | null, o: Opts = {}): string | null {
    const v = this.body[key];
    if (v === undefined || v === null || String(v).trim() === '') {
      if (o.required) this.errors[key] = `${o.label || 'Contact number'} is required`;
      return null;
    }
    const p = normalizePhone(v, ccKey ? this.body[ccKey] : '92');
    if (!p) this.errors[key] = `${o.label || 'Contact number'} is not a valid phone number`;
    return p;
  }
  date(key: string, o: Opts & { notFuture?: boolean; notPast?: boolean } = {}): string | null {
    const s = this.text(key, { ...o, max: 10 });
    if (!s) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) {
      this.errors[key] = `${o.label || key} must be a valid date`;
      return null;
    }
    const today = new Date().toISOString().slice(0, 10);
    if (o.notFuture && s > today) {
      this.errors[key] = `${o.label || key} cannot be in the future`;
      return null;
    }
    return s;
  }
  datetime(key: string, o: Opts = {}): string | null {
    const s = this.text(key, { ...o, max: 25 });
    if (!s) return null;
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(s) || Number.isNaN(Date.parse(s))) {
      this.errors[key] = `${o.label || key} must be a valid date and time`;
      return null;
    }
    return s.length === 10 ? `${s}T00:00` : s.slice(0, 16);
  }
  email(key: string): string | null {
    const s = this.text(key, { max: 120 });
    if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
      this.errors[key] = 'Enter a valid e-mail address';
      return null;
    }
    return s ? s.toLowerCase() : null;
  }
  cnic(key: string): string | null {
    const s = this.text(key, { max: 20 });
    if (!s) return null;
    const digits = s.replace(/\D/g, '');
    if (digits.length !== 13) {
      this.errors[key] = 'CNIC must have 13 digits (e.g. 35202-1234567-1)';
      return null;
    }
    return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }
  assert(): void {
    if (Object.keys(this.errors).length) throw new ValidationError(this.errors);
  }
}

export function ageFromDob(dob: string | null): number | null {
  if (!dob) return null;
  const d = new Date(dob + 'T00:00:00Z');
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

/** Whole-blood red-cell compatibility (recipient -> acceptable donor groups). Administrative hint only. */
export const COMPATIBLE_DONORS: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O+', 'O-'],
  'A-': ['A-', 'O-'],
  'A+': ['A+', 'A-', 'O+', 'O-'],
  'B-': ['B-', 'O-'],
  'B+': ['B+', 'B-', 'O+', 'O-'],
  'AB-': ['AB-', 'A-', 'B-', 'O-'],
  'AB+': ['AB+', 'AB-', 'A+', 'A-', 'B+', 'B-', 'O+', 'O-']
};
