export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodGroup = typeof BLOOD_GROUPS[number];

/** Display with a true minus sign, as printed on donor cards. */
export const displayGroup = (g: string | null | undefined) => (g || '').replace('-', '−');

export const URGENCY_LABELS: Record<string, string> = { routine: 'Routine', urgent: 'Urgent', emergency: 'Emergency' };

export const STATUS_LABELS: Record<string, string> = {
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

export const STATUS_TONE: Record<string, 'neutral' | 'info' | 'progress' | 'success' | 'danger' | 'warning'> = {
  new: 'warning',
  under_review: 'info',
  searching_donors: 'progress',
  contacting_donors: 'progress',
  donor_confirmed: 'success',
  contact_shared: 'success',
  donation_scheduled: 'success',
  fulfilled: 'success',
  cancelled: 'neutral',
  closed_unavailable: 'danger'
};

export const MATCH_LABELS: Record<string, string> = {
  shortlisted: 'Shortlisted', contacted: 'Contacted', willing: 'Willing', declined: 'Declined', unreachable: 'Unreachable',
  confirmed: 'Confirmed', contact_shared: 'Contact shared', donated: 'Donated', withdrawn: 'Withdrawn'
};

export const AVAILABILITY_LABELS: Record<string, string> = {
  available: 'Available', unavailable: 'Not available', temporarily_unavailable: 'Temporarily unavailable'
};

export const ELIGIBILITY_LABELS: Record<string, string> = {
  not_assessed: 'Not assessed', screened_ok: 'Screened OK (by hospital)', temporarily_deferred: 'Temporarily deferred', permanently_deferred: 'Permanently deferred'
};

export const SOURCE_LABELS: Record<string, string> = { website: 'Website', camp: 'Blood camp', staff: 'Welfare desk', phone: 'Phone' };

export const CONTACT_LABELS: Record<string, string> = { phone: 'Phone call', sms: 'SMS', whatsapp: 'WhatsApp', email: 'E-mail' };

export const COUNTRY_CODES: Array<[string, string]> = [
  ['92', '+92 Pakistan'], ['971', '+971 UAE'], ['966', '+966 Saudi Arabia'], ['44', '+44 UK'], ['1', '+1 USA/Canada'],
  ['968', '+968 Oman'], ['974', '+974 Qatar'], ['965', '+965 Kuwait'], ['973', '+973 Bahrain'], ['49', '+49 Germany'],
  ['61', '+61 Australia'], ['86', '+86 China'], ['90', '+90 Turkey']
];

export function fmtDate(v: string | null | undefined, withTime = false): string {
  if (!v) return '—';
  // SQLite CURRENT_TIMESTAMP is UTC without a zone marker.
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v.replace(' ', 'T') + 'Z' : v;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString('en-PK', withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function timeAgo(v: string | null | undefined): string {
  if (!v) return '';
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v.replace(' ', 'T') + 'Z' : v;
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
