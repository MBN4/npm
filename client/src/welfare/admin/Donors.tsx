import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Eye, HandHeart, Image, KeyRound, Merge, Pencil, RotateCcw, Archive, UserRoundPlus, Users, ShieldAlert } from 'lucide-react';
import { api, ApiError, openFile } from '../shared/api.js';
import {
  AVAILABILITY_LABELS, BLOOD_GROUPS, CONTACT_LABELS, displayGroup, ELIGIBILITY_LABELS, fmtDate, MATCH_LABELS, SOURCE_LABELS
} from '../shared/constants.js';
import { Alert, Badge, BloodGroupPicker, Button, CopyCode, Empty, Field, GroupBadge, Modal, PhoneInput, Spinner, StatusBadge, go } from '../shared/ui.js';
import { useWelfare } from './context.js';
import { Pager } from './Requests.js';

export interface Donor {
  id: number; donorCode: string; fullName: string; dateOfBirth: string | null; age: number | null; gender: string; bloodGroup: string;
  phone: string; phoneAlt: string | null; email: string | null; city: string | null; area: string | null; address: string | null;
  cnicMasked: string | null; hasCnic: boolean; hasPhoto: boolean; photoFileId: number | null; lastDonationDate: string | null;
  availability: string; preferredContact: string; consentContact: boolean; consentUpdatedAt: string | null; eligibilityStatus: string;
  status: string; registrationSource: string; sourceCampId: number | null; sourceCampTitle?: string; possibleDuplicateOf: number | null;
  adminNotes?: string | null; donationCount?: number; createdAt: string; updatedAt: string;
}

const statusTone = (s: string) => (s === 'active' ? 'success' : s === 'pending_review' ? 'warning' : 'neutral') as 'success' | 'warning' | 'neutral';
const statusText: Record<string, string> = { active: 'Active', pending_review: 'Needs review', archived: 'Archived' };

// ======================================================================== List

export function DonorsPage({ query }: { query: URLSearchParams }) {
  const { can } = useWelfare();
  const init = (k: string, d = '') => query.get(k) || d;
  const [filters, setFilters] = useState({
    q: '', bloodGroup: init('bloodGroup'), city: '', area: '', availability: init('availability'), consent: init('consent'), source: '', campId: init('campId'),
    status: init('status', 'active'), eligibility: '', lastDonationBefore: '', lastDonationAfter: '', neverDonated: ''
  });
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ donors: Donor[]; total: number; pageSize: number; cities: string[] } | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(query.get('new') === '1');
  const [camps, setCamps] = useState<Array<{ id: number; title: string }>>([]);
  const [showMore, setShowMore] = useState(false);
  useEffect(() => { setCreating(query.get('new') === '1'); }, [query.get('new')]);
  useEffect(() => { api('/api/welfare/camps', { auth: true }).then(r => setCamps(r.camps)).catch(() => undefined); }, []);

  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '25', sort });
    Object.entries(filters).forEach(([k, v]) => v && p.set(k, v));
    api(`/api/welfare/donors?${p}`, { auth: true }).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [filters, page, sort]);
  useEffect(() => { const t = setTimeout(load, filters.q || filters.area ? 250 : 0); return () => clearTimeout(t); }, [load]);
  const setF = (k: keyof typeof filters, v: string) => { setFilters(f => ({ ...f, [k]: v })); setPage(1); };
  const activeCount = Object.entries(filters).filter(([k, v]) => v && k !== 'status' && k !== 'q').length;

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <div className="a-tabs" role="tablist" aria-label="Donor status" style={{ marginBottom: 0 }}>
          {[['active', 'Active'], ['pending_review', 'Needs review'], ['archived', 'Archived'], ['all', 'All']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filters.status === k} onClick={() => setF('status', k)}>{l}</button>
          ))}
        </div>
        <Button className="w-btn-sm" onClick={() => go('donors?new=1')}><UserRoundPlus size={15} /> Register donor</Button>
      </div>
      <div className="a-toolbar">
        <div className="w-field is-search"><label htmlFor="dq">Search</label><input id="dq" placeholder="Name, donor ID, phone or CNIC last 4" value={filters.q} onChange={e => setF('q', e.target.value)} /></div>
        <div className="w-field"><label htmlFor="dg">Blood group</label><select id="dg" value={filters.bloodGroup} onChange={e => setF('bloodGroup', e.target.value)}><option value="">All groups</option>{BLOOD_GROUPS.map(g => <option key={g} value={g}>{displayGroup(g)}</option>)}</select></div>
        <div className="w-field"><label htmlFor="dc">City</label><select id="dc" value={filters.city} onChange={e => setF('city', e.target.value)}><option value="">All cities</option>{data?.cities.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
        <div className="w-field"><label htmlFor="da">Area</label><input id="da" value={filters.area} onChange={e => setF('area', e.target.value)} placeholder="Any area" /></div>
        <div className="w-field"><label htmlFor="dv">Availability</label><select id="dv" value={filters.availability} onChange={e => setF('availability', e.target.value)}><option value="">Any</option>{Object.entries(AVAILABILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="w-field"><label htmlFor="dk">Contact consent</label><select id="dk" value={filters.consent} onChange={e => setF('consent', e.target.value)}><option value="">Any</option><option value="yes">Consented</option><option value="no">Not consented</option></select></div>
        <Button variant="ghost" className="w-btn-sm" onClick={() => setShowMore(!showMore)} aria-expanded={showMore} style={{ marginBottom: 2 }}>{showMore ? 'Fewer filters' : `More filters${activeCount ? ` (${activeCount})` : ''}`}</Button>
      </div>
      {showMore && (
        <div className="a-toolbar">
          <div className="w-field"><label htmlFor="ds">Registration source</label><select id="ds" value={filters.source} onChange={e => setF('source', e.target.value)}><option value="">Any</option>{Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="w-field"><label htmlFor="dcm">Blood camp</label><select id="dcm" value={filters.campId} onChange={e => setF('campId', e.target.value)}><option value="">Any</option>{camps.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></div>
          <div className="w-field"><label htmlFor="de">Donor status (screening)</label><select id="de" value={filters.eligibility} onChange={e => setF('eligibility', e.target.value)}><option value="">Any</option>{Object.entries(ELIGIBILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="w-field"><label htmlFor="db">Last donated before</label><input id="db" type="date" value={filters.lastDonationBefore} onChange={e => setF('lastDonationBefore', e.target.value)} /></div>
          <div className="w-field"><label htmlFor="dfa">Last donated after</label><input id="dfa" type="date" value={filters.lastDonationAfter} onChange={e => setF('lastDonationAfter', e.target.value)} /></div>
          <div className="w-field"><label htmlFor="dso">Sort by</label><select id="dso" value={sort} onChange={e => setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name</option><option value="group">Blood group</option><option value="last_donation">Longest since donation</option></select></div>
          <label className="w-check" style={{ alignSelf: 'center' }}><input type="checkbox" checked={filters.neverDonated === 'true'} onChange={e => setF('neverDonated', e.target.checked ? 'true' : '')} /><span>Never donated</span></label>
          <Button variant="subtle" className="w-btn-sm" onClick={() => { setFilters(f => ({ ...f, bloodGroup: '', city: '', area: '', availability: '', consent: '', source: '', campId: '', eligibility: '', lastDonationBefore: '', lastDonationAfter: '', neverDonated: '' })); setPage(1); }}>Clear filters</Button>
        </div>
      )}
      {!can('welfare_manage_donors') && <div style={{ marginBottom: 12 }}><Alert tone="info">Phone numbers are partly hidden for your role. Assigned coordinators see full numbers on their requests.</Alert></div>}
      {error && <Alert tone="danger">{error}</Alert>}
      {!data ? <Spinner /> : data.donors.length === 0 ? (
        <div className="a-panel"><Empty icon={<Users size={36} />} title="No donors match these filters">Register a donor or relax the filters.</Empty></div>
      ) : (
        <>
          <div className="a-table-wrap">
            <table className="a-table">
              <thead><tr><th>Donor</th><th>Group</th><th>Contact</th><th>Location</th><th>Last donation</th><th>Availability</th><th>Consent</th><th>Source</th></tr></thead>
              <tbody>
                {data.donors.map(d => (
                  <tr key={d.id} className="is-click" tabIndex={0} onClick={() => go(`donors/${d.id}`)} onKeyDown={e => { if (e.key === 'Enter') go(`donors/${d.id}`); }}>
                    <td><strong>{d.fullName}</strong><span className="a-sub a-mono">{d.donorCode}{d.status !== 'active' && <> · <Badge tone={statusTone(d.status)}>{statusText[d.status]}</Badge></>}</span></td>
                    <td><GroupBadge group={d.bloodGroup} size="sm" /></td>
                    <td className="a-mono">{d.phone}</td>
                    <td>{d.city || '—'}<span className="a-sub">{d.area || ''}</span></td>
                    <td>{d.lastDonationDate ? fmtDate(d.lastDonationDate) : '—'}{d.donationCount ? <span className="a-sub">{d.donationCount} recorded</span> : null}</td>
                    <td><Badge tone={d.availability === 'available' ? 'success' : 'neutral'}>{AVAILABILITY_LABELS[d.availability]}</Badge></td>
                    <td>{d.consentContact ? <Badge tone="success">Yes</Badge> : <Badge tone="warning">No</Badge>}</td>
                    <td>{SOURCE_LABELS[d.registrationSource]}<span className="a-sub">{d.sourceCampTitle || ''}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={data.total} pageSize={data.pageSize} onPage={setPage} />
        </>
      )}
      {creating && <DonorFormModal camps={camps} onClose={() => go('donors')} onSaved={id => go(`donors/${id}`)} />}
    </>
  );
}

// ======================================================================== Create / edit

interface FormState {
  fullName: string; ageYears: string; dateOfBirth: string; gender: string; bloodGroup: string; phone: string; phoneCountryCode: string;
  phoneAlt: string; phoneAltCountryCode: string; email: string; city: string; area: string; address: string; cnic: string;
  lastDonationDate: string; availability: string; preferredContact: string; consentContact: boolean; consentMethod: string;
  eligibilityStatus: string; adminNotes: string; campId: string; attended: boolean;
}

export function DonorFormModal({ donor, camps, defaultCampId, onClose, onSaved }: {
  donor?: Donor; camps?: Array<{ id: number; title: string }>; defaultCampId?: number; onClose: () => void; onSaved: (id: number) => void;
}) {
  const { can, toast } = useWelfare();
  const editing = !!donor;
  const [f, setF] = useState<FormState>({
    fullName: donor?.fullName || '', ageYears: donor && !donor.dateOfBirth && donor.age ? String(donor.age) : '', dateOfBirth: donor?.dateOfBirth || '',
    gender: donor?.gender || 'undisclosed', bloodGroup: donor?.bloodGroup || '', phone: donor?.phone || '', phoneCountryCode: '92',
    phoneAlt: donor?.phoneAlt || '', phoneAltCountryCode: '92', email: donor?.email || '', city: donor?.city || 'Lahore', area: donor?.area || '',
    address: donor?.address || '', cnic: '', lastDonationDate: donor?.lastDonationDate || '', availability: donor?.availability || 'available',
    preferredContact: donor?.preferredContact || 'phone', consentContact: donor ? donor.consentContact : true, consentMethod: 'in_person',
    eligibilityStatus: donor?.eligibilityStatus || 'not_assessed', adminNotes: donor?.adminNotes || '', campId: defaultCampId ? String(defaultCampId) : '', attended: !!defaultCampId
  });
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<any[] | null>(null);
  const [created, setCreated] = useState<{ id: number; donorCode: string; accessCode: string; status: string } | null>(null);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { setF(p => ({ ...p, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };

  // Live duplicate check while staff type (phone / CNIC).
  useEffect(() => {
    if (editing) return;
    const digits = f.phone.replace(/\D/g, '');
    if (digits.length < 9 && f.cnic.replace(/\D/g, '').length !== 13) { setDups(null); return; }
    const t = setTimeout(() => {
      api('/api/welfare/donors/check-duplicates', { auth: true, body: { phone: f.phone, phoneCountryCode: f.phoneCountryCode, cnic: f.cnic, fullName: f.fullName, dateOfBirth: f.dateOfBirth } })
        .then(r => setDups(r.duplicates)).catch(() => undefined);
    }, 400);
    return () => clearTimeout(t);
  }, [f.phone, f.cnic, f.phoneCountryCode, editing]);

  async function save(confirmDuplicate = false) {
    setBusy(true);
    try {
      const fd = new FormData();
      const send: Record<string, string> = {
        fullName: f.fullName, gender: f.gender, bloodGroup: f.bloodGroup, phone: f.phone, phoneCountryCode: f.phoneCountryCode,
        phoneAlt: f.phoneAlt, phoneAltCountryCode: f.phoneAltCountryCode, email: f.email, city: f.city, area: f.area, address: f.address,
        lastDonationDate: f.lastDonationDate, availability: f.availability, preferredContact: f.preferredContact,
        consentContact: String(f.consentContact), consentMethod: f.consentMethod, adminNotes: f.adminNotes
      };
      if (f.dateOfBirth) send.dateOfBirth = f.dateOfBirth; else send.ageYears = f.ageYears;
      if (f.cnic) send.cnic = f.cnic;
      if (can('welfare_manage_donors')) send.eligibilityStatus = f.eligibilityStatus;
      if (!editing) {
        if (f.campId) { send.campId = f.campId; send.attended = String(f.attended); }
        if (confirmDuplicate) send.confirmDuplicate = 'true';
      }
      Object.entries(send).forEach(([k, v]) => fd.append(k, v));
      if (photo) fd.append('photo', photo);
      if (editing) {
        await api(`/api/welfare/donors/${donor!.id}`, { auth: true, method: 'PATCH', form: fd });
        toast('Donor updated'); onSaved(donor!.id);
      } else {
        const r = await api('/api/welfare/donors', { auth: true, form: fd });
        setCreated(r); toast(`Donor ${r.donorCode} registered`);
      }
    } catch (err) {
      const ae = err as ApiError;
      if (ae.status === 409 && ae.data?.duplicates) { setDups(ae.data.duplicates); }
      else { setErrors(ae.fields); if (!Object.keys(ae.fields).length) toast(ae.message, 'danger'); }
    } finally { setBusy(false); }
  }

  if (created) {
    return (
      <Modal title="Donor registered" onClose={() => onSaved(created.id)}>
        {created.status === 'pending_review' && <Alert tone="warning">Saved for review because it matches an existing donor. An administrator will merge or approve it.</Alert>}
        <p style={{ marginTop: 12 }}>Give the donor their ID and access code (for example on a slip or by SMS). They need both for Donor self-service on annnmp.com/blood.</p>
        <div className="w-grid" style={{ gap: 10 }}><CopyCode label="Donor ID" value={created.donorCode} /><CopyCode label="Access code" value={created.accessCode} /></div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
          <Button onClick={() => onSaved(created.id)}>Open donor record</Button>
          <Button variant="ghost" onClick={() => { setCreated(null); setF(x => ({ ...x, fullName: '', phone: '', phoneAlt: '', cnic: '', email: '', address: '', area: '', ageYears: '', dateOfBirth: '', bloodGroup: '', adminNotes: '', lastDonationDate: '' })); setPhoto(null); setDups(null); }}>Register another</Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={editing ? `Edit ${donor!.donorCode}` : 'Register a donor'} onClose={onClose} wide>
      <form className="p-form" onSubmit={e => { e.preventDefault(); save(false); }}>
        {dups && dups.length > 0 && (
          <Alert tone="warning" title="Possible duplicate">
            <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
              {dups.map(d => <li key={d.id}><a href={`#/donors/${d.id}`} onClick={onClose}>{d.fullName} ({d.donorCode})</a> — {displayGroup(d.bloodGroup)}, matches on {d.matchedOn.join(', ')}{d.status !== 'active' ? ` · ${d.status}` : ''}</li>)}
            </ul>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {f.campId && dups[0] && <Button type="button" className="w-btn-sm" onClick={async () => {
                try { await api(`/api/welfare/camps/${f.campId}/registrations`, { auth: true, body: { donorId: dups[0].id, attended: f.attended } }); toast(`${dups[0].donorCode} registered for this camp`); onSaved(dups[0].id); }
                catch (e) { toast((e as Error).message, 'danger'); }
              }}>Register existing donor at this camp instead</Button>}
              <Button type="button" variant="ghost" className="w-btn-sm" loading={busy} onClick={() => save(true)}>Save anyway for review</Button>
            </div>
          </Alert>
        )}
        {!editing && camps && camps.length > 0 && (
          <div className="w-grid w-grid-2">
            <Field label="Registered at blood camp"><select value={f.campId} onChange={e => set('campId', e.target.value)}><option value="">Not at a camp (welfare desk / phone)</option>{camps.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field>
            {f.campId && <label className="w-check" style={{ alignSelf: 'end', paddingBottom: 10 }}><input type="checkbox" checked={f.attended} onChange={e => set('attended', e.target.checked)} /><span>Donor is present at the camp now</span></label>}
          </div>
        )}
        <div className="w-grid w-grid-2">
          <Field label="Full name" required error={errors.fullName}><input value={f.fullName} onChange={e => set('fullName', e.target.value)} autoFocus={!editing} /></Field>
          <Field label="Gender"><select value={f.gender} onChange={e => set('gender', e.target.value)}><option value="undisclosed">Not stated</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></Field>
        </div>
        <BloodGroupPicker value={f.bloodGroup} onChange={v => set('bloodGroup', v)} error={errors.bloodGroup} />
        <div className="w-grid w-grid-3">
          <Field label="Age (years)" error={errors.ageYears} hint="or date of birth"><input type="number" min={16} max={75} value={f.ageYears} onChange={e => set('ageYears', e.target.value)} disabled={!!f.dateOfBirth} /></Field>
          <Field label="Date of birth" error={errors.dateOfBirth}><input type="date" value={f.dateOfBirth} onChange={e => set('dateOfBirth', e.target.value)} max={new Date().toISOString().slice(0, 10)} /></Field>
          <Field label="Last donation date" error={errors.lastDonationDate}><input type="date" value={f.lastDonationDate} onChange={e => set('lastDonationDate', e.target.value)} max={new Date().toISOString().slice(0, 10)} /></Field>
        </div>
        <div className="w-grid w-grid-2">
          {editing
            ? <Field label="Mobile number (international format)" required error={errors.phone}><input value={f.phone} onChange={e => set('phone', e.target.value)} /></Field>
            : <PhoneInput label="Mobile number" required value={f.phone} onChange={v => set('phone', v)} code={f.phoneCountryCode} onCodeChange={v => set('phoneCountryCode', v)} error={errors.phone} />}
          {editing
            ? <Field label="Alternative number" error={errors.phoneAlt}><input value={f.phoneAlt} onChange={e => set('phoneAlt', e.target.value)} /></Field>
            : <PhoneInput label="Alternative number" value={f.phoneAlt} onChange={v => set('phoneAlt', v)} code={f.phoneAltCountryCode} onCodeChange={v => set('phoneAltCountryCode', v)} error={errors.phoneAlt} />}
          <Field label="City" error={errors.city}><input value={f.city} onChange={e => set('city', e.target.value)} /></Field>
          <Field label="Residential area" error={errors.area}><input value={f.area} onChange={e => set('area', e.target.value)} /></Field>
        </div>
        <Field label="Address" error={errors.address}><input value={f.address} onChange={e => set('address', e.target.value)} /></Field>
        <div className="w-grid w-grid-3">
          <Field label="Availability"><select value={f.availability} onChange={e => set('availability', e.target.value)}>{Object.entries(AVAILABILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Preferred contact"><select value={f.preferredContact} onChange={e => set('preferredContact', e.target.value)}>{Object.entries(CONTACT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="E-mail" error={errors.email}><input type="email" value={f.email} onChange={e => set('email', e.target.value)} /></Field>
        </div>
        <div className="w-grid w-grid-2">
          <Field label={editing && donor!.hasCnic ? 'Replace CNIC' : 'CNIC'} error={errors.cnic} hint={editing && donor!.hasCnic ? `Stored: ${donor!.cnicMasked}. Leave blank to keep.` : 'Only when operationally necessary. Stored encrypted.'}>
            <input value={f.cnic} onChange={e => set('cnic', e.target.value)} placeholder="35202-1234567-1" autoComplete="off" />
          </Field>
          <Field label="Photograph" error={errors.file} hint="Optional · JPG, PNG or WebP · max 5 MB"><input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setPhoto(e.target.files?.[0] || null)} /></Field>
        </div>
        {can('welfare_manage_donors') && (
          <div className="w-grid w-grid-2">
            <Field label="Screening status" hint="Set only from a hospital or blood bank's screening outcome."><select value={f.eligibilityStatus} onChange={e => set('eligibilityStatus', e.target.value)}>{Object.entries(ELIGIBILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Administrative notes"><textarea value={f.adminNotes} onChange={e => set('adminNotes', e.target.value)} style={{ minHeight: 44 }} /></Field>
          </div>
        )}
        <div className="a-note">
          <label className="w-check"><input type="checkbox" checked={f.consentContact} onChange={e => set('consentContact', e.target.checked)} /><span>Donor consents to be contacted for donation requests</span></label>
          {(!editing || f.consentContact !== donor!.consentContact) && (
            <div style={{ marginTop: 8, maxWidth: 280 }}>
              <Field label="Consent obtained"><select value={f.consentMethod} onChange={e => set('consentMethod', e.target.value)}><option value="in_person">In person</option><option value="phone">By phone</option><option value="whatsapp">WhatsApp</option><option value="web_form">Paper / web form</option></select></Field>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>{editing ? 'Save changes' : 'Register donor'}</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

// ======================================================================== Detail

interface DonorDetailData {
  donor: Donor;
  donations: Array<{ id: number; donated_on: string; units: number; outcome: string; hospital: string | null; request_reference: string | null; camp_title: string | null; request_id: number | null }>;
  matches: Array<{ id: number; status: string; reference: string; request_id: number; blood_group: string; request_status: string; updated_at: string }>;
  camps: Array<{ id: number; camp_id: number; title: string; starts_at: string; attended: number; donated: number; source: string }>;
  consents: Array<{ id: number; consent_type: string; granted: number; method: string; recorded_by_name: string | null; created_at: string }>;
  duplicates: Array<{ id: number; donorCode: string; fullName: string; bloodGroup: string; matchedOn: string[]; status: string }>;
}

export function DonorDetail({ id }: { id: number }) {
  const { can, toast } = useWelfare();
  const [d, setD] = useState<DonorDetailData | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [cnic, setCnic] = useState<string | null>(null);
  const [code, setCode] = useState<{ donorCode: string; accessCode: string } | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [donationOpen, setDonationOpen] = useState(false);
  const load = useCallback(() => api<DonorDetailData>(`/api/welfare/donors/${id}`, { auth: true }).then(x => { setD(x); setError(''); }).catch(e => setError(e.message)), [id]);
  useEffect(() => { load(); setCnic(null); }, [load]);
  const manage = can('welfare_manage_donors');

  async function act(fn: () => Promise<unknown>, msg: string) {
    try { await fn(); toast(msg); load(); } catch (e) { toast((e as Error).message, 'danger'); }
  }

  if (error) return <><a className="p-back" href="#/donors"><ArrowLeft size={16} /> Donor registry</a><Alert tone="danger">{error}</Alert></>;
  if (!d) return <Spinner />;
  const x = d.donor;

  return (
    <>
      <a className="p-back" href="#/donors"><ArrowLeft size={16} /> Donor registry</a>
      <div className="a-detail-head">
        <GroupBadge group={x.bloodGroup} size="lg" />
        <div>
          <h2>{x.fullName}</h2>
          <div className="a-meta">
            <span className="a-mono">{x.donorCode}</span>
            <Badge tone={statusTone(x.status)}>{statusText[x.status] || x.status}</Badge>
            <Badge tone={x.availability === 'available' ? 'success' : 'neutral'}>{AVAILABILITY_LABELS[x.availability]}</Badge>
            {x.consentContact ? <Badge tone="success">Consents to contact</Badge> : <Badge tone="warning">No contact consent</Badge>}
          </div>
        </div>
        {manage && (
          <div className="a-actions">
            <Button variant="ghost" className="w-btn-sm" onClick={() => setEditing(true)}><Pencil size={14} /> Edit</Button>
            <Button variant="ghost" className="w-btn-sm" onClick={() => setDonationOpen(true)}><HandHeart size={14} /> Record donation</Button>
            {x.status === 'pending_review' && <Button className="w-btn-sm" onClick={() => act(() => api(`/api/welfare/donors/${x.id}/status`, { auth: true, body: { action: 'approve' } }), 'Approved as a separate donor')}>Approve as new</Button>}
            {x.status !== 'archived'
              ? <Button variant="ghost" className="w-btn-sm" onClick={() => act(() => api(`/api/welfare/donors/${x.id}/status`, { auth: true, body: { action: 'archive' } }), 'Donor archived')}><Archive size={14} /> Archive</Button>
              : <Button variant="ghost" className="w-btn-sm" onClick={() => act(() => api(`/api/welfare/donors/${x.id}/status`, { auth: true, body: { action: 'restore' } }), 'Donor restored')}><RotateCcw size={14} /> Restore</Button>}
            <Button variant="ghost" className="w-btn-sm" onClick={() => setMergeOpen(true)}><Merge size={14} /> Merge</Button>
            <Button variant="ghost" className="w-btn-sm" onClick={() => act(async () => setCode(await api(`/api/welfare/donors/${x.id}/access-code`, { auth: true, body: {} })), 'New access code issued')}><KeyRound size={14} /> New access code</Button>
          </div>
        )}
      </div>

      {d.duplicates.length > 0 && manage && (
        <div style={{ marginBottom: 14 }}>
          <Alert tone="warning" title="Possible duplicate records">
            {d.duplicates.map(u => <div key={u.id}><a href={`#/donors/${u.id}`}>{u.fullName} ({u.donorCode})</a> — matches on {u.matchedOn.join(', ')} · {u.status}</div>)}
            <div style={{ marginTop: 6 }}>Use <b>Merge</b> to combine the records, keeping donation history.</div>
          </Alert>
        </div>
      )}

      <div className="a-two" style={{ marginTop: 0 }}>
        <div className="a-stack">
          <section className="a-panel">
            <header><h2>Donor details</h2></header>
            <div className="a-panel-body">
              <dl className="a-dl">
                <dt>Mobile</dt><dd>{manage ? <a href={`tel:${x.phone}`}>{x.phone}</a> : x.phone}</dd>
                <dt>Alternative</dt><dd>{x.phoneAlt || '—'}</dd>
                <dt>E-mail</dt><dd>{x.email || '—'}</dd>
                <dt>Preferred contact</dt><dd>{CONTACT_LABELS[x.preferredContact]}</dd>
                <dt>Age / gender</dt><dd>{x.age ?? '—'}{x.dateOfBirth ? ` (born ${fmtDate(x.dateOfBirth)})` : ''} · {x.gender === 'undisclosed' ? 'not stated' : x.gender}</dd>
                <dt>City / area</dt><dd>{[x.city, x.area].filter(Boolean).join(' · ') || '—'}</dd>
                <dt>Address</dt><dd>{x.address || '—'}</dd>
                <dt>CNIC</dt><dd>
                  {!x.hasCnic ? '—' : cnic ? <span className="a-mono">{cnic}</span> : <>{x.cnicMasked}{can('welfare_view_sensitive') && <button className="w-btn w-btn-subtle w-btn-sm" style={{ marginLeft: 8 }} onClick={() => api(`/api/welfare/donors/${x.id}/cnic`, { auth: true }).then(r => setCnic(r.cnic)).catch(e => toast(e.message, 'danger'))}><Eye size={14} /> Reveal (logged)</button>}</>}
                </dd>
                <dt>Photograph</dt><dd>{x.photoFileId ? <Button variant="subtle" className="w-btn-sm" onClick={() => openFile(`/api/welfare/files/${x.photoFileId}`).catch(e => toast(e.message, 'danger'))}><Image size={14} /> View photo</Button> : x.hasPhoto ? '(restricted)' : '—'}</dd>
                <dt>Last donation</dt><dd>{x.lastDonationDate ? fmtDate(x.lastDonationDate) : 'Not recorded'}</dd>
                <dt>Screening status</dt><dd>{ELIGIBILITY_LABELS[x.eligibilityStatus]} <small style={{ color: 'var(--w-muted)' }}>— registration alone never makes a donor eligible</small></dd>
                <dt>Registered</dt><dd>{fmtDate(x.createdAt, true)} via {SOURCE_LABELS[x.registrationSource]}{x.sourceCampTitle ? ` (${x.sourceCampTitle})` : ''}</dd>
                <dt>Consent updated</dt><dd>{fmtDate(x.consentUpdatedAt, true)}</dd>
                {manage && <><dt>Admin notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{x.adminNotes || '—'}</dd></>}
              </dl>
            </div>
          </section>
          {code && <Alert tone="success" title="New access code issued" onClose={() => setCode(null)}><div style={{ marginTop: 6 }}><CopyCode label={`Access code for ${code.donorCode}`} value={code.accessCode} /></div><p style={{ margin: '8px 0 0' }}>The previous code no longer works. Share this one only with the donor.</p></Alert>}
          <section className="a-panel">
            <header><h2><HandHeart size={18} /> Donation history</h2></header>
            {d.donations.length === 0 ? <Empty title="No donations recorded" /> : (
              <div className="a-table-wrap" style={{ border: 0 }}>
                <table className="a-table"><thead><tr><th>Date</th><th>Units</th><th>Outcome</th><th>For</th><th>Hospital</th></tr></thead>
                  <tbody>{d.donations.map(n => (
                    <tr key={n.id}><td>{fmtDate(n.donated_on)}</td><td>{n.units}</td><td>{n.outcome.replace(/_/g, ' ')}</td>
                      <td>{n.request_reference ? <a href={`#/requests/${n.request_id}`}>{n.request_reference}</a> : n.camp_title || 'Walk-in'}</td><td>{n.hospital || '—'}</td></tr>
                  ))}</tbody></table>
              </div>
            )}
          </section>
        </div>
        <div className="a-stack">
          {d.matches.length > 0 && (
            <section className="a-panel">
              <header><h2>Requests contacted for</h2></header>
              <ul className="a-list a-panel-body" style={{ paddingTop: 0, paddingBottom: 0 }}>
                {d.matches.map(m => <li key={m.id}><a href={`#/requests/${m.request_id}`} className="a-mono">{m.reference}</a> · {MATCH_LABELS[m.status]} · <StatusBadge status={m.request_status} /></li>)}
              </ul>
            </section>
          )}
          <section className="a-panel">
            <header><h2>Blood camps</h2></header>
            {d.camps.length === 0 ? <Empty title="Not registered at any camp" /> : (
              <ul className="a-list a-panel-body" style={{ paddingTop: 0, paddingBottom: 0 }}>
                {d.camps.map(c => <li key={c.id}><a href={`#/camps/${c.camp_id}`}>{c.title}</a> · {fmtDate(c.starts_at)}<div className="a-consent"><Badge>{c.source === 'online' ? 'Pre-registered online' : 'Registered on site'}</Badge>{c.attended ? <Badge tone="info">Attended</Badge> : null}{c.donated ? <Badge tone="success">Donated</Badge> : null}</div></li>)}
              </ul>
            )}
          </section>
          {manage && (
            <section className="a-panel">
              <header><h2>Consent history</h2></header>
              <ul className="a-list a-panel-body" style={{ paddingTop: 0, paddingBottom: 0 }}>
                {d.consents.map(c => (
                  <li key={c.id} style={{ fontSize: 14 }}>
                    <Badge tone={c.granted ? 'success' : 'neutral'}>{c.granted ? 'Granted' : 'Withdrawn'}</Badge> {c.consent_type.replace(/_/g, ' ')} · {c.method.replace('_', ' ')}
                    <small style={{ display: 'block', color: 'var(--w-muted)' }}>{fmtDate(c.created_at, true)}{c.recorded_by_name ? ` · ${c.recorded_by_name}` : ' · by donor'}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {can('welfare_manage_settings') && (
            <section className="a-panel">
              <header><h2><ShieldAlert size={18} /> Data erasure</h2></header>
              <div className="a-panel-body">
                <p style={{ fontSize: 14.5, color: 'var(--w-muted)' }}>If the donor asks for their data to be deleted, erase it permanently. Anonymous donation counts are kept for reports.</p>
                <Button variant="danger" className="w-btn-sm" onClick={() => setEraseOpen(true)}>Erase personal data…</Button>
              </div>
            </section>
          )}
        </div>
      </div>

      {editing && <DonorFormModal donor={x} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
      {mergeOpen && <MergeModal donor={x} suggestions={d.duplicates} onClose={() => setMergeOpen(false)} />}
      {eraseOpen && <EraseModal donor={x} onClose={() => setEraseOpen(false)} />}
      {donationOpen && <WalkInDonationModal donor={x} onClose={() => setDonationOpen(false)} onSaved={() => { setDonationOpen(false); load(); }} />}
    </>
  );
}

function MergeModal({ donor, suggestions, onClose }: { donor: Donor; suggestions: DonorDetailData['duplicates']; onClose: () => void }) {
  const { toast } = useWelfare();
  const [target, setTarget] = useState(suggestions.find(s => s.status === 'active')?.id ? String(suggestions.find(s => s.status === 'active')!.id) : '');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Donor[]>([]);
  const [keepNewer, setKeepNewer] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (search.length < 3) { setResults([]); return; }
    const t = setTimeout(() => api(`/api/welfare/donors?status=all&q=${encodeURIComponent(search)}&pageSize=10`, { auth: true }).then(r => setResults(r.donors.filter((x: Donor) => x.id !== donor.id))).catch(() => undefined), 250);
    return () => clearTimeout(t);
  }, [search, donor.id]);
  async function merge() {
    setBusy(true);
    try { const r = await api(`/api/welfare/donors/${donor.id}/merge`, { auth: true, body: { intoId: Number(target), keepNewerDetails: keepNewer } }); toast(`Merged into ${r.donor.donorCode}`); go(`donors/${r.donor.id}`); onClose(); }
    catch (e) { toast((e as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={`Merge ${donor.donorCode} into another record`} onClose={onClose}>
      <div className="p-form" style={{ gap: 14 }}>
        <p style={{ margin: 0 }}>All donations, camp registrations, request history and consent records of <b>{donor.fullName}</b> move to the chosen record. This record is then archived.</p>
        {suggestions.length > 0 && <Field label="Suggested duplicates"><select value={target} onChange={e => setTarget(e.target.value)}><option value="">Choose…</option>{suggestions.map(s => <option key={s.id} value={s.id}>{s.fullName} ({s.donorCode}) — {s.matchedOn.join(', ')}</option>)}</select></Field>}
        <Field label="Or search for a donor"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, donor ID or phone" /></Field>
        {results.length > 0 && <div className="a-list">{results.map(r => <label key={r.id} className="w-check" style={{ padding: '6px 0' }}><input type="radio" name="t" checked={target === String(r.id)} onChange={() => setTarget(String(r.id))} /><span>{r.fullName} · {r.donorCode} · {displayGroup(r.bloodGroup)} · {r.phone}</span></label>)}</div>}
        <label className="w-check"><input type="checkbox" checked={keepNewer} onChange={e => setKeepNewer(e.target.checked)} /><span>Copy this record's name, location, availability and consent onto the kept record</span></label>
        <div style={{ display: 'flex', gap: 8 }}><Button disabled={!target} loading={busy} onClick={merge}><Merge size={15} /> Merge records</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>
      </div>
    </Modal>
  );
}

function EraseModal({ donor, onClose }: { donor: Donor; onClose: () => void }) {
  const { toast } = useWelfare();
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Permanently erase donor data" onClose={onClose}>
      <div className="p-form" style={{ gap: 14 }}>
        <Alert tone="danger" title="This cannot be undone">Name, phone numbers, address, CNIC, photo and notes are deleted. Donation counts stay in reports anonymously.</Alert>
        <Field label={`Type ${donor.donorCode} to confirm`}><input value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="off" /></Field>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="danger" disabled={confirm !== donor.donorCode} loading={busy} onClick={async () => {
            setBusy(true);
            try { await api(`/api/welfare/donors/${donor.id}/erase`, { auth: true, body: { confirm } }); toast('Donor data erased'); go('donors'); }
            catch (e) { toast((e as Error).message, 'danger'); setBusy(false); }
          }}>Erase permanently</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}

function WalkInDonationModal({ donor, onClose, onSaved }: { donor: Donor; onClose: () => void; onSaved: () => void }) {
  const { toast } = useWelfare();
  const [f, setF] = useState({ donatedOn: new Date().toISOString().slice(0, 10), units: '1', hospital: '', outcome: 'completed', notes: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Record donation — ${donor.fullName}`} onClose={onClose}>
      <div className="p-form" style={{ gap: 14 }}>
        <p className="a-disclaimer">For donations linked to a request, record them from the request page so the request history stays complete.</p>
        <div className="w-grid w-grid-2">
          <Field label="Date"><input type="date" value={f.donatedOn} max={new Date().toISOString().slice(0, 10)} onChange={e => setF({ ...f, donatedOn: e.target.value })} /></Field>
          <Field label="Units"><input type="number" min={1} max={4} value={f.units} onChange={e => setF({ ...f, units: e.target.value })} /></Field>
        </div>
        <Field label="Hospital / blood bank"><input value={f.hospital} onChange={e => setF({ ...f, hospital: e.target.value })} /></Field>
        <Field label="Outcome"><select value={f.outcome} onChange={e => setF({ ...f, outcome: e.target.value })}><option value="completed">Donation completed</option><option value="deferred_at_site">Deferred at hospital</option><option value="cancelled">Cancelled</option></select></Field>
        <Field label="Notes"><textarea value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button loading={busy} onClick={async () => {
            setBusy(true);
            try { await api('/api/welfare/donations', { auth: true, body: { ...f, donorId: donor.id } }); toast('Donation recorded'); onSaved(); }
            catch (e) { toast((e as Error).message, 'danger'); setBusy(false); }
          }}>Save donation</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}
