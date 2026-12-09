import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, CalendarDays, ChevronDown, ChevronRight, Clock, Droplet, HandHeart, Hospital, MapPin, Phone, Search,
  ShieldCheck, Siren, Tent, UserRoundPlus, CircleCheck, Building2, UserCheck, MessageCircle
} from 'lucide-react';
import { api, ApiError } from '../shared/api.js';
import { displayGroup, fmtDate, URGENCY_LABELS, AVAILABILITY_LABELS } from '../shared/constants.js';
import {
  Alert, BloodGroupPicker, Button, CopyCode, Empty, Field, GroupBadge, PhoneInput, Spinner, StatusBadge, useHashRoute
} from '../shared/ui.js';
import { closePendingTab, donorMessage, openPendingTab, requestMessage, sendPendingTab, whatsappLink } from '../shared/whatsapp.js';

const fullPhone = (cc: string, n: string) => (n.trim().startsWith('+') ? n.trim() : `+${cc} ${n.trim().replace(/^0+/, '')}`);

/** Shown on confirmation screens: WhatsApp opened automatically, or a button when the browser blocked it. */
function WhatsAppHandOff({ link, opened, what }: { link: string; opened: boolean; what: string }) {
  return (
    <div className="p-wa">
      <MessageCircle size={22} aria-hidden="true" />
      <div>
        <strong>{opened ? 'WhatsApp has opened with your details' : `Send your ${what} on WhatsApp`}</strong>
        <p>{opened
          ? 'Press Send in WhatsApp so the welfare team sees it straight away. If WhatsApp did not open, use the button.'
          : 'Your details are saved. Tap the button and press Send so the welfare team sees it straight away.'}</p>
        <a className="w-btn p-wa-btn" href={link} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden="true" /> {opened ? 'Open WhatsApp again' : 'Send on WhatsApp'}</a>
      </div>
    </div>
  );
}

type Errors = Record<string, string>;

const TITLES: Record<string, string> = {
  '': 'Blood Donor Portal', request: 'Request Blood', donor: 'Become a Donor', camps: 'Blood Camps', track: 'Track a Request', 'my-donor': 'Donor Self-Service'
};

function useTitle(t: string) {
  useEffect(() => { document.title = `${t} | Naveed Medical Welfare Association`; }, [t]);
}

function EmergencyGuidance({ helpline }: { helpline?: string | null }) {
  return (
    <div className="p-guidance" role="note">
      <Siren size={22} aria-hidden="true" />
      <div>
        <strong>In a life-threatening emergency, do not wait for us.</strong>
        <p>Contact the treating hospital or the nearest blood bank immediately — they can arrange blood directly. The welfare team coordinates volunteer donors but cannot guarantee that blood will be available.
          Welfare desk: <a href={`tel:${(helpline || '03719228224').replace(/[^\d+]/g, '')}`}>{helpline || '03719228224'}</a>. License No: 05-352-0063-143422P.</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Hub

function Hub({ helpline }: { helpline: string | null }) {
  useTitle('Blood Donor Portal');
  return (
    <>
      <section className="p-hero">
        <div className="p-kicker">Naveed Medical Welfare Association</div>
        <h1 tabIndex={-1}>Blood Donor Portal</h1>
        <p>Connecting patients in need with registered volunteer donors in Lahore and beyond. Every request is reviewed by the welfare team.</p>
        <div className="p-hero-actions">
          <a className="w-btn w-btn-blood" href="#/request"><Droplet size={18} aria-hidden="true" /> Request blood</a>
          <a className="w-btn w-btn-ghost" href="#/donor"><UserRoundPlus size={18} aria-hidden="true" /> Become a donor</a>
        </div>
      </section>

      <div className="p-actions">
        <a className="p-action is-blood" href="#/request">
          <span className="p-ico"><Droplet size={24} aria-hidden="true" /></span>
          <h2>Request blood</h2>
          <p>Only the blood group and a contact number are needed. No account required.</p>
          <span className="p-go">Start a request <ChevronRight size={16} aria-hidden="true" /></span>
        </a>
        <a className="p-action" href="#/donor">
          <span className="p-ico"><HandHeart size={24} aria-hidden="true" /></span>
          <h2>Become a donor</h2>
          <p>Join the registry and choose whether the welfare team may contact you when your group is needed.</p>
          <span className="p-go">Register <ChevronRight size={16} aria-hidden="true" /></span>
        </a>
        <a className="p-action" href="#/camps">
          <span className="p-ico"><Tent size={24} aria-hidden="true" /></span>
          <h2>Blood camps</h2>
          <p>Upcoming donation camps, locations and timings, and summaries of completed camps.</p>
          <span className="p-go">View camps <ChevronRight size={16} aria-hidden="true" /></span>
        </a>
        <a className="p-action" href="#/track">
          <span className="p-ico"><Search size={24} aria-hidden="true" /></span>
          <h2>Track a request</h2>
          <p>Check the progress of your request with its reference number and tracking code.</p>
          <span className="p-go">Track <ChevronRight size={16} aria-hidden="true" /></span>
        </a>
      </div>

      <EmergencyGuidance helpline={helpline} />

      <h2 className="p-section-title">How it works</h2>
      <ol className="p-steps">
        <li><b>Submit a request</b>Blood group and contact number — add hospital and details if you can.</li>
        <li><b>Welfare team reviews</b>A coordinator checks the request and searches registered donors.</li>
        <li><b>Donors are contacted</b>Only donors who agreed to be contacted are called. Nobody's number is published.</li>
        <li><b>Connection with consent</b>Contact details are shared only when both the donor and requester agree.</li>
        <li><b>Hospital confirms</b>The hospital or blood bank screens the donor and confirms medical suitability.</li>
      </ol>

      <h2 className="p-section-title">Already a donor?</h2>
      <p className="p-lead">Update your availability, record your last donation, respond to a request, or stop being contacted at any time.</p>
      <a className="w-btn w-btn-ghost" href="#/my-donor"><UserCheck size={18} aria-hidden="true" /> Donor self-service</a>
    </>
  );
}

// ------------------------------------------------------------------ Request blood

interface RequestForm {
  bloodGroup: string; contactPhone: string; contactCountryCode: string; requesterName: string; patientName: string;
  hospital: string; city: string; area: string; unitsRequired: string; requiredBy: string; urgency: string; reason: string;
  remarks: string; consentShare: boolean; website: string;
}

const emptyRequest: RequestForm = {
  bloodGroup: '', contactPhone: '', contactCountryCode: '92', requesterName: '', patientName: '', hospital: '', city: 'Lahore',
  area: '', unitsRequired: '', requiredBy: '', urgency: 'routine', reason: '', remarks: '', consentShare: true, website: ''
};

function RequestBlood({ helpline, whatsapp }: { helpline: string | null; whatsapp: string | null }) {
  useTitle('Request Blood');
  const [f, setF] = useState<RequestForm>(emptyRequest);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ reference: string; trackingCode: string; waLink: string; waOpened: boolean } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const set = <K extends keyof RequestForm>(k: K, v: RequestForm[K]) => { setF(p => ({ ...p, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Errors = {};
    if (!f.bloodGroup) local.bloodGroup = 'Choose the required blood group';
    if (f.contactPhone.replace(/\D/g, '').length < 7) local.contactPhone = 'Enter a contact number the welfare team can call';
    if (file && file.size > 5 * 1024 * 1024) local.file = 'File is larger than 5 MB';
    if (Object.keys(local).length) { setErrors(local); top.current?.scrollIntoView({ behavior: 'smooth' }); return; }
    setBusy(true); setError('');
    const pending = openPendingTab();
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, v]) => fd.append(k, typeof v === 'boolean' ? String(v) : v));
      if (file) fd.append('document', file);
      const res = await api<{ reference: string; trackingCode: string }>('/api/welfare/public/requests', { form: fd });
      const waLink = whatsappLink(whatsapp, requestMessage({ ...f, reference: res.reference, phone: fullPhone(f.contactCountryCode, f.contactPhone) }));
      setDone({ ...res, waLink, waOpened: sendPendingTab(pending, waLink) });
      window.scrollTo(0, 0);
    } catch (err) {
      closePendingTab(pending);
      const ae = err as ApiError;
      setErrors(ae.fields || {});
      setError(ae.message);
      top.current?.scrollIntoView({ behavior: 'smooth' });
    } finally { setBusy(false); }
  }

  if (done) {
    return (
      <>
        <a className="p-back" href="#/"><ArrowLeft size={16} aria-hidden="true" /> Blood Donor Portal</a>
        <div className="p-card p-success">
          <div className="p-tick"><CircleCheck size={34} aria-hidden="true" /></div>
          <h1 tabIndex={-1}>Your request has been received</h1>
          <p className="p-lead" style={{ margin: '0 auto' }}>The welfare team has been notified and will call you on the number you gave. Keep your phone nearby.</p>
          <div className="p-ref" aria-label={`Request reference ${done.reference}`}>{done.reference}</div>
          <div className="p-success-grid">
            <WhatsAppHandOff link={done.waLink} opened={done.waOpened} what="request" />
            <CopyCode label="Tracking code — keep this private" value={done.trackingCode} />
            <Alert tone="warning" title="Save these details now">You need the reference and tracking code to check progress online. We cannot show the tracking code again.</Alert>
            <EmergencyGuidance helpline={helpline} />
            <p style={{ color: 'var(--w-muted)', fontSize: 14.5 }}>Submitting a request does not guarantee that blood or a donor will be available. Any donation must be screened and approved by the hospital or blood bank.</p>
          </div>
          <div className="p-hero-actions" style={{ justifyContent: 'center' }}>
            <a className="w-btn w-btn-primary" href={`#/track?ref=${encodeURIComponent(done.reference)}`}>Track this request</a>
            <button className="w-btn w-btn-ghost" onClick={() => { setDone(null); setF(emptyRequest); setFile(null); }}>Submit another request</button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <a className="p-back" href="#/"><ArrowLeft size={16} aria-hidden="true" /> Blood Donor Portal</a>
      <div className="p-page-head" ref={top}>
        <div className="p-kicker" style={{ color: 'var(--w-blood)' }}>Request blood</div>
        <h1 tabIndex={-1}>Who needs blood?</h1>
        <p className="p-lead">Only two things are required. Add more details if you have them — it helps the team find a donor faster.</p>
      </div>
      <div className="p-layout">
        <form className="p-card p-form" onSubmit={submit} noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          <BloodGroupPicker value={f.bloodGroup} onChange={v => set('bloodGroup', v)} error={errors.bloodGroup} label="Required blood group" />
          <PhoneInput label="Contact number" required value={f.contactPhone} onChange={v => set('contactPhone', v)} code={f.contactCountryCode}
            onCodeChange={v => set('contactCountryCode', v)} error={errors.contactPhone} hint="The welfare team will call this number. It is never shown publicly." />

          <details className="p-more">
            <summary><span>Add more details <small>(optional)</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
            <div className="p-more-body">
              <fieldset className="w-field">
                <legend>Urgency</legend>
                <div className="p-urgency">
                  {(['routine', 'urgent', 'emergency'] as const).map(u => (
                    <label key={u} className={`${f.urgency === u ? 'is-on' : ''}${u === 'emergency' ? ' is-emergency' : ''}`}>
                      <input type="radio" name="urgency" value={u} checked={f.urgency === u} onChange={() => set('urgency', u)} />{URGENCY_LABELS[u]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="w-grid w-grid-2">
                <Field label="Your name" error={errors.requesterName}><input value={f.requesterName} onChange={e => set('requesterName', e.target.value)} maxLength={120} autoComplete="name" /></Field>
                <Field label="Patient name" error={errors.patientName}><input value={f.patientName} onChange={e => set('patientName', e.target.value)} maxLength={120} /></Field>
              </div>
              <Field label="Hospital or blood bank" error={errors.hospital}><input value={f.hospital} onChange={e => set('hospital', e.target.value)} maxLength={160} placeholder="e.g. Mayo Hospital, Lahore" /></Field>
              <div className="w-grid w-grid-2">
                <Field label="City" error={errors.city}><input value={f.city} onChange={e => set('city', e.target.value)} maxLength={80} autoComplete="address-level2" /></Field>
                <Field label="Area" error={errors.area}><input value={f.area} onChange={e => set('area', e.target.value)} maxLength={120} placeholder="e.g. Islampura" /></Field>
              </div>
              <div className="w-grid w-grid-2">
                <Field label="Units (bags) required" error={errors.unitsRequired}><input type="number" min={1} max={20} inputMode="numeric" value={f.unitsRequired} onChange={e => set('unitsRequired', e.target.value)} /></Field>
                <Field label="Required by (date and time)" error={errors.requiredBy}><input type="datetime-local" value={f.requiredBy} onChange={e => set('requiredBy', e.target.value)} /></Field>
              </div>
              <Field label="Reason for blood requirement" error={errors.reason} hint="e.g. surgery, thalassaemia, delivery, accident"><input value={f.reason} onChange={e => set('reason', e.target.value)} maxLength={300} /></Field>
              <Field label="Additional remarks" error={errors.remarks}><textarea value={f.remarks} onChange={e => set('remarks', e.target.value)} maxLength={1000} /></Field>
              <Field label="Supporting medical document" error={errors.file || errors.document} hint="Optional. PDF, JPG, PNG or WebP up to 5 MB. Visible only to authorised welfare staff.">
                <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e => { setFile(e.target.files?.[0] || null); setErrors(x => ({ ...x, file: '' })); }} />
              </Field>
            </div>
          </details>

          <label className="w-check">
            <input type="checkbox" checked={f.consentShare} onChange={e => set('consentShare', e.target.checked)} />
            <span>I agree that, if a donor agrees to help, the welfare team may share my contact number with that donor.</span>
          </label>
          <div className="w-hp" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={e => set('website', e.target.value)} /></label></div>

          <div className="p-submit">
            <Button variant="blood" type="submit" loading={busy}><Droplet size={18} aria-hidden="true" /> Submit request</Button>
            <small>By submitting you agree the welfare team may store these details to coordinate donors. We do not guarantee blood availability.</small>
          </div>
        </form>
        <aside className="p-side">
          <EmergencyGuidance helpline={helpline} />
          <div className="p-card">
            <h3><ShieldCheck size={18} aria-hidden="true" /> Your privacy</h3>
            <ul>
              <li>Your number is seen only by authorised welfare staff.</li>
              <li>Donor numbers are never published.</li>
              <li>Contacts are exchanged only with both sides' consent.</li>
            </ul>
          </div>
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Track

interface TrackResult {
  reference: string; bloodGroup: string; urgency: string; unitsRequired: number | null; hospital: string | null; city: string | null;
  submittedAt: string; status: string; statusLabel: string; statusText: string; canCancel: boolean; consentShare: boolean;
  timeline: Array<{ status: string; label: string; at: string }>; helpline: string | null;
}

function Track({ query }: { query: URLSearchParams }) {
  useTitle('Track a Request');
  const [ref, setRef] = useState(query.get('ref') || '');
  const [code, setCode] = useState('');
  const [usePhone, setUsePhone] = useState(false);
  const [phone, setPhone] = useState('');
  const [cc, setCc] = useState('92');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<TrackResult | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const creds = () => usePhone ? { reference: ref, phone, countryCode: cc } : { reference: ref, trackingCode: code };

  async function lookup(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true); setError('');
    try { setResult(await api<TrackResult>('/api/welfare/public/requests/track', { body: creds() })); }
    catch (err) { setResult(null); setError((err as ApiError).message); }
    finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true);
    try { await api('/api/welfare/public/requests/cancel', { body: creds() }); setConfirmCancel(false); await lookup(); }
    catch (err) { setError((err as ApiError).message); setBusy(false); }
  }
  async function toggleConsent(v: boolean) {
    try { await api('/api/welfare/public/requests/consent', { body: { ...creds(), consentShare: v } }); setResult(r => r && { ...r, consentShare: v }); }
    catch (err) { setError((err as ApiError).message); }
  }

  return (
    <>
      <a className="p-back" href="#/"><ArrowLeft size={16} aria-hidden="true" /> Blood Donor Portal</a>
      <div className="p-page-head">
        <div className="p-kicker">Track a request</div>
        <h1 tabIndex={-1}>Check request progress</h1>
        <p className="p-lead">Enter the reference you received (for example NMW-1042) and your tracking code — or the contact number used on the request.</p>
      </div>
      <div className="p-layout">
        <div>
          <form className="p-card p-form" onSubmit={lookup}>
            {error && <Alert tone="danger">{error}</Alert>}
            <Field label="Request reference" required><input value={ref} onChange={e => setRef(e.target.value.toUpperCase())} placeholder="NMW-1042" autoCapitalize="characters" required maxLength={20} /></Field>
            {usePhone
              ? <PhoneInput label="Contact number used on the request" required value={phone} onChange={setPhone} code={cc} onCodeChange={setCc} />
              : <Field label="Tracking code" required><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="8 characters" autoCapitalize="characters" autoComplete="off" required maxLength={12} /></Field>}
            <button type="button" className="w-btn w-btn-subtle w-btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setUsePhone(!usePhone)}>
              {usePhone ? 'Use tracking code instead' : 'Lost the code? Use your contact number'}
            </button>
            <div className="p-submit"><Button type="submit" loading={busy}><Search size={18} aria-hidden="true" /> Track request</Button></div>
          </form>

          {result && (
            <div className="p-card" aria-live="polite">
              <div className="a-detail-head" style={{ marginBottom: 8 }}>
                <GroupBadge group={result.bloodGroup} size="lg" />
                <div>
                  <h2 className="a-mono" style={{ fontSize: 24 }}>{result.reference}</h2>
                  <div className="a-meta"><StatusBadge status={result.status} /><span>{URGENCY_LABELS[result.urgency]}</span>{result.unitsRequired ? <span>{result.unitsRequired} unit(s)</span> : null}</div>
                </div>
              </div>
              <p><strong>{result.statusLabel}.</strong> {result.statusText}</p>
              <dl className="a-dl">
                <dt>Submitted</dt><dd>{fmtDate(result.submittedAt, true)}</dd>
                {result.hospital && <><dt>Hospital</dt><dd>{result.hospital}</dd></>}
                {result.city && <><dt>City</dt><dd>{result.city}</dd></>}
              </dl>
              <h3 style={{ fontSize: 16, margin: '18px 0 6px' }}>Progress</h3>
              <ol className="p-timeline">
                {result.timeline.map((t, i) => (
                  <li key={i} className={i === result.timeline.length - 1 ? 'is-current' : ''}><b>{t.label}</b><small>{fmtDate(t.at, true)}</small></li>
                ))}
              </ol>
              {result.canCancel && (
                <>
                  <label className="w-check" style={{ margin: '8px 0 14px' }}>
                    <input type="checkbox" checked={result.consentShare} onChange={e => toggleConsent(e.target.checked)} />
                    <span>The welfare team may share my contact number with a donor who agrees to help.</span>
                  </label>
                  {!confirmCancel
                    ? <Button variant="danger" onClick={() => setConfirmCancel(true)}>Cancel this request</Button>
                    : <Alert tone="warning" title="Cancel this request?">
                        <p style={{ margin: '4px 0 10px' }}>Do this if blood is no longer needed. The welfare team will stop searching.</p>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <Button variant="danger" loading={busy} onClick={cancel}>Yes, cancel request</Button>
                          <Button variant="ghost" onClick={() => setConfirmCancel(false)}>Keep it open</Button>
                        </div>
                      </Alert>}
                </>
              )}
            </div>
          )}
        </div>
        <aside className="p-side"><EmergencyGuidance helpline={result?.helpline} /></aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Donor registration

interface DonorForm {
  fullName: string; dobMode: 'age' | 'dob'; ageYears: string; dateOfBirth: string; gender: string; bloodGroup: string;
  phone: string; phoneCountryCode: string; phoneAlt: string; phoneAltCountryCode: string; email: string; city: string; area: string;
  address: string; cnic: string; lastDonationDate: string; availability: string; preferredContact: string;
  consentContact: boolean; acceptPrivacy: boolean; website: string;
}
const emptyDonor: DonorForm = {
  fullName: '', dobMode: 'age', ageYears: '', dateOfBirth: '', gender: 'undisclosed', bloodGroup: '', phone: '', phoneCountryCode: '92',
  phoneAlt: '', phoneAltCountryCode: '92', email: '', city: 'Lahore', area: '', address: '', cnic: '', lastDonationDate: '',
  availability: 'available', preferredContact: 'phone', consentContact: true, acceptPrivacy: false, website: ''
};

interface Camp { id: number; title: string; description: string | null; organizer: string | null; venue: string; address: string | null; city: string | null;
  starts_at: string; ends_at: string | null; status: string; registration_open: number; contact_phone: string | null; summary?: string | null;
  units_collected?: number | null; donors_attended?: number; target_donors?: number | null }

function DonorRegistration({ camp, onBack, whatsapp }: { camp?: Camp | null; onBack?: () => void; whatsapp: string | null }) {
  useTitle(camp ? `Register for ${camp.title}` : 'Become a Donor');
  const [f, setF] = useState<DonorForm>(emptyDonor);
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ donorCode: string; accessCode: string; waLink: string; waOpened: boolean } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const set = <K extends keyof DonorForm>(k: K, v: DonorForm[K]) => { setF(p => ({ ...p, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Errors = {};
    if (f.fullName.trim().length < 2) local.fullName = 'Enter your full name';
    if (!f.bloodGroup) local.bloodGroup = 'Choose your blood group';
    if (f.phone.replace(/\D/g, '').length < 7) local.phone = 'Enter your mobile number';
    if (!f.acceptPrivacy) local.acceptPrivacy = 'Please confirm to continue';
    if (Object.keys(local).length) { setErrors(local); top.current?.scrollIntoView({ behavior: 'smooth' }); return; }
    setBusy(true); setError('');
    const pending = openPendingTab();
    try {
      const fd = new FormData();
      const { dobMode, ...rest } = f;
      Object.entries(rest).forEach(([k, v]) => {
        if (dobMode === 'age' && k === 'dateOfBirth') return;
        if (dobMode === 'dob' && k === 'ageYears') return;
        fd.append(k, typeof v === 'boolean' ? String(v) : v);
      });
      if (photo) fd.append('photo', photo);
      const res = await api<{ donorCode: string; accessCode: string }>(camp ? `/api/welfare/public/camps/${camp.id}/register` : '/api/welfare/public/donors', { form: fd });
      const waLink = whatsappLink(whatsapp, donorMessage({ ...f, donorCode: res.donorCode, phone: fullPhone(f.phoneCountryCode, f.phone), campTitle: camp?.title }));
      setDone({ ...res, waLink, waOpened: sendPendingTab(pending, waLink) });
      window.scrollTo(0, 0);
    } catch (err) {
      closePendingTab(pending);
      const ae = err as ApiError;
      setErrors(ae.fields || {}); setError(ae.message);
      top.current?.scrollIntoView({ behavior: 'smooth' });
    } finally { setBusy(false); }
  }

  const back = onBack
    ? <button className="p-back w-btn-link" style={{ background: 'none', border: 0, cursor: 'pointer', font: 'inherit', padding: 0 }} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Blood camps</button>
    : <a className="p-back" href="#/"><ArrowLeft size={16} aria-hidden="true" /> Blood Donor Portal</a>;

  if (done) {
    return (
      <>
        {back}
        <div className="p-card p-success">
          <div className="p-tick"><CircleCheck size={34} aria-hidden="true" /></div>
          <h1 tabIndex={-1}>Thank you for registering{camp ? ' for the camp' : ''}</h1>
          <p className="p-lead" style={{ margin: '0 auto' }}>Your details are with the welfare team. Registration does not mean you are medically eligible — the hospital or blood bank screens every donor before donation.</p>
          <div className="p-ref">{done.donorCode}</div>
          <div className="p-success-grid">
            <WhatsAppHandOff link={done.waLink} opened={done.waOpened} what="registration" />
            <CopyCode label="Your donor access code — keep it private" value={done.accessCode} />
            <Alert tone="info" title="Use these to manage your registration">With your donor ID and access code you can change your availability, record your last donation, or stop being contacted at any time from Donor self-service.</Alert>
          </div>
          <div className="p-hero-actions" style={{ justifyContent: 'center' }}>
            <a className="w-btn w-btn-primary" href="#/my-donor">Open donor self-service</a>
            <a className="w-btn w-btn-ghost" href="#/">Back to portal</a>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {back}
      <div className="p-page-head" ref={top}>
        <div className="p-kicker">{camp ? 'Blood camp registration' : 'Become a donor'}</div>
        <h1 tabIndex={-1}>{camp ? camp.title : 'Join the donor registry'}</h1>
        <p className="p-lead">{camp ? `${camp.venue} · ${fmtDate(camp.starts_at, true)}` : 'Registered donors are contacted by the welfare team only when their blood group is needed — and only if they agree.'}</p>
      </div>
      <div className="p-layout">
        <form className="p-card p-form" onSubmit={submit} noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Full name" required error={errors.fullName}><input value={f.fullName} onChange={e => set('fullName', e.target.value)} autoComplete="name" maxLength={120} /></Field>
          <BloodGroupPicker value={f.bloodGroup} onChange={v => set('bloodGroup', v)} error={errors.bloodGroup} label="Your blood group" />
          <div className="w-grid w-grid-2">
            <div className={`w-field${errors.ageYears || errors.dateOfBirth ? ' has-error' : ''}`}>
              {f.dobMode === 'age' ? <>
                <label htmlFor="donor-age">Age (years)</label>
                <input id="donor-age" type="number" inputMode="numeric" min={16} max={75} value={f.ageYears} onChange={e => set('ageYears', e.target.value)} />
                <button type="button" className="w-linkbtn" onClick={() => set('dobMode', 'dob')}>Enter date of birth instead</button>
              </> : <>
                <label htmlFor="donor-dob">Date of birth</label>
                <input id="donor-dob" type="date" value={f.dateOfBirth} max={new Date().toISOString().slice(0, 10)} onChange={e => set('dateOfBirth', e.target.value)} />
                <button type="button" className="w-linkbtn" onClick={() => set('dobMode', 'age')}>Enter age in years instead</button>
              </>}
              {(errors.ageYears || errors.dateOfBirth) && <small className="w-error" role="alert">{errors.ageYears || errors.dateOfBirth}</small>}
            </div>
            <Field label="Gender" error={errors.gender}>
              <select value={f.gender} onChange={e => set('gender', e.target.value)}>
                <option value="undisclosed">Prefer not to say</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
              </select>
            </Field>
          </div>
          <div className="w-grid w-grid-2">
            <PhoneInput label="Mobile number" required value={f.phone} onChange={v => set('phone', v)} code={f.phoneCountryCode} onCodeChange={v => set('phoneCountryCode', v)} error={errors.phone} />
            <PhoneInput label="Alternative number" value={f.phoneAlt} onChange={v => set('phoneAlt', v)} code={f.phoneAltCountryCode} onCodeChange={v => set('phoneAltCountryCode', v)} error={errors.phoneAlt} />
          </div>
          <div className="w-grid w-grid-2">
            <Field label="City" error={errors.city}><input value={f.city} onChange={e => set('city', e.target.value)} autoComplete="address-level2" maxLength={80} /></Field>
            <Field label="Residential area" error={errors.area}><input value={f.area} onChange={e => set('area', e.target.value)} placeholder="e.g. Islampura" maxLength={120} /></Field>
          </div>

          <details className="p-more">
            <summary><span>More details <small>(optional)</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
            <div className="p-more-body">
              <Field label="Address" error={errors.address} hint="Only authorised welfare staff can see this."><textarea value={f.address} onChange={e => set('address', e.target.value)} maxLength={300} autoComplete="street-address" /></Field>
              <div className="w-grid w-grid-2">
                <Field label="Last donation date" error={errors.lastDonationDate}><input type="date" value={f.lastDonationDate} max={new Date().toISOString().slice(0, 10)} onChange={e => set('lastDonationDate', e.target.value)} /></Field>
                <Field label="Availability" error={errors.availability}>
                  <select value={f.availability} onChange={e => set('availability', e.target.value)}>
                    {Object.entries(AVAILABILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
              </div>
              <div className="w-grid w-grid-2">
                <Field label="Preferred contact method" error={errors.preferredContact}>
                  <select value={f.preferredContact} onChange={e => set('preferredContact', e.target.value)}>
                    <option value="phone">Phone call</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option><option value="email">E-mail</option>
                  </select>
                </Field>
                <Field label="E-mail" error={errors.email}><input type="email" value={f.email} onChange={e => set('email', e.target.value)} autoComplete="email" maxLength={120} /></Field>
              </div>
              <Field label="CNIC" error={errors.cnic} hint="Optional — only if the welfare team asks for it. Stored encrypted.">
                <input value={f.cnic} onChange={e => set('cnic', e.target.value)} placeholder="35202-1234567-1" inputMode="numeric" maxLength={15} autoComplete="off" />
              </Field>
              <Field label="Photograph" error={errors.file} hint="Optional. JPG, PNG or WebP up to 5 MB. Private to welfare staff.">
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setPhoto(e.target.files?.[0] || null)} />
              </Field>
            </div>
          </details>

          <label className="w-check">
            <input type="checkbox" checked={f.consentContact} onChange={e => set('consentContact', e.target.checked)} />
            <span>The welfare team may contact me when someone needs my blood group. I can withdraw this at any time.</span>
          </label>
          <div>
            <label className="w-check">
              <input type="checkbox" checked={f.acceptPrivacy} onChange={e => set('acceptPrivacy', e.target.checked)} aria-invalid={errors.acceptPrivacy ? true : undefined} />
              <span>I agree that Naveed Medical Welfare Association may store these details to coordinate blood donations. My number is never published.</span>
            </label>
            {errors.acceptPrivacy && <small className="w-error" role="alert">{errors.acceptPrivacy}</small>}
          </div>
          <div className="w-hp" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={e => set('website', e.target.value)} /></label></div>
          <div className="p-submit">
            <Button type="submit" loading={busy}><HandHeart size={18} aria-hidden="true" /> {camp ? 'Register for camp' : 'Register as donor'}</Button>
            <small>Registration does not confirm medical eligibility. The hospital or blood bank screens every donor.</small>
          </div>
        </form>
        <aside className="p-side">
          <div className="p-card">
            <h3><Droplet size={18} aria-hidden="true" /> Before you donate</h3>
            <ul>
              <li>Donors are usually 18–60 years old and in good health.</li>
              <li>Whole-blood donations are usually spaced at least three months apart.</li>
              <li>The hospital or blood bank checks your eligibility on the day.</li>
            </ul>
          </div>
          <div className="p-card">
            <h3><ShieldCheck size={18} aria-hidden="true" /> You stay in control</h3>
            <p>Change your availability or stop being contacted any time from Donor self-service with your donor ID and access code.</p>
          </div>
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Donor self-service

interface SelfView { donorCode: string; fullName: string; bloodGroup: string; city: string | null; availability: string; consentContact: boolean; lastDonationDate: string | null; preferredContact: string; status: string }

function DonorSelfService() {
  useTitle('Donor Self-Service');
  const [creds, setCreds] = useState({ donorCode: '', accessCode: '' });
  const [me, setMe] = useState<SelfView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [draft, setDraft] = useState<Partial<SelfView>>({});
  const [respond, setRespond] = useState({ reference: '', willing: true, consentShare: true });

  async function signIn(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const v = await api<SelfView>('/api/welfare/public/donors/self', { body: creds }); setMe(v); setDraft(v); }
    catch (err) { setError((err as ApiError).message); }
    finally { setBusy(false); }
  }
  async function save(patch: Record<string, unknown>, msg: string) {
    setBusy(true); setError(''); setSaved('');
    try { const v = await api<SelfView>('/api/welfare/public/donors/self/update', { body: { ...creds, ...patch } }); setMe(v); setDraft(v); setSaved(msg); }
    catch (err) { setError((err as ApiError).message); }
    finally { setBusy(false); }
  }
  async function sendResponse(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setSaved('');
    try { await api('/api/welfare/public/donors/self/respond', { body: { ...creds, ...respond } }); setSaved('Thank you — the welfare team has been notified of your response.'); setRespond({ reference: '', willing: true, consentShare: true }); }
    catch (err) { setError((err as ApiError).message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <a className="p-back" href="#/"><ArrowLeft size={16} aria-hidden="true" /> Blood Donor Portal</a>
      <div className="p-page-head">
        <div className="p-kicker">Donor self-service</div>
        <h1 tabIndex={-1}>{me ? `Hello, ${me.fullName.split(' ')[0]}` : 'Manage your registration'}</h1>
        <p className="p-lead">{me ? 'Keep your availability up to date so the welfare team only calls when you can help.' : 'Sign in with the donor ID and access code you received when you registered. Lost them? Call the welfare desk.'}</p>
      </div>
      {error && <div style={{ marginBottom: 14 }}><Alert tone="danger" onClose={() => setError('')}>{error}</Alert></div>}
      {saved && <div style={{ marginBottom: 14 }}><Alert tone="success" onClose={() => setSaved('')}>{saved}</Alert></div>}
      {!me ? (
        <form className="p-card p-form" style={{ maxWidth: 520 }} onSubmit={signIn}>
          <Field label="Donor ID" required><input value={creds.donorCode} onChange={e => setCreds({ ...creds, donorCode: e.target.value.toUpperCase() })} placeholder="NMW-D-10001" required maxLength={20} /></Field>
          <Field label="Access code" required><input value={creds.accessCode} onChange={e => setCreds({ ...creds, accessCode: e.target.value.toUpperCase() })} autoComplete="off" required maxLength={12} /></Field>
          <div className="p-submit"><Button type="submit" loading={busy}>Sign in</Button></div>
        </form>
      ) : (
        <div className="p-layout">
          <div>
            <div className="p-card">
              <div className="a-detail-head">
                <GroupBadge group={me.bloodGroup} size="lg" />
                <div><h2 className="a-mono" style={{ fontSize: 22 }}>{me.donorCode}</h2><div className="a-meta"><span>{me.status}</span>{me.city && <span>· {me.city}</span>}</div></div>
              </div>
              <div className="p-form">
                <Field label="Availability">
                  <select value={draft.availability} onChange={e => setDraft({ ...draft, availability: e.target.value })}>
                    {Object.entries(AVAILABILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <div className="w-grid w-grid-2">
                  <Field label="Last donation date"><input type="date" value={draft.lastDonationDate || ''} max={new Date().toISOString().slice(0, 10)} onChange={e => setDraft({ ...draft, lastDonationDate: e.target.value })} /></Field>
                  <Field label="Preferred contact">
                    <select value={draft.preferredContact} onChange={e => setDraft({ ...draft, preferredContact: e.target.value })}>
                      <option value="phone">Phone call</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option><option value="email">E-mail</option>
                    </select>
                  </Field>
                </div>
                <div className="p-submit"><Button loading={busy} onClick={() => save({ availability: draft.availability, lastDonationDate: draft.lastDonationDate || '', preferredContact: draft.preferredContact }, 'Your details were updated.')}>Save changes</Button></div>
              </div>
            </div>
            <div className="p-card">
              <h2 style={{ fontSize: 19, marginBottom: 6 }}>Contact consent</h2>
              {me.consentContact
                ? <><p>You have agreed to be contacted when your blood group is needed.</p><Button variant="danger" loading={busy} onClick={() => save({ consentContact: false }, 'You will no longer be contacted for donation requests.')}>Stop contacting me</Button></>
                : <><p>You are <strong>not</strong> being contacted for donation requests.</p><Button variant="primary" loading={busy} onClick={() => save({ consentContact: true }, 'Thank you — the welfare team may contact you again.')}>Allow the team to contact me</Button></>}
            </div>
          </div>
          <aside className="p-side">
            <form className="p-card p-form" onSubmit={sendResponse}>
              <h3><Hospital size={18} aria-hidden="true" /> Respond to a request</h3>
              <p>If the welfare team asked you to help with a request, enter its reference here.</p>
              <Field label="Request reference" required><input value={respond.reference} onChange={e => setRespond({ ...respond, reference: e.target.value.toUpperCase() })} placeholder="NMW-1042" required maxLength={20} /></Field>
              <label className="w-check"><input type="radio" name="willing" checked={respond.willing} onChange={() => setRespond({ ...respond, willing: true })} /><span>I am willing and available to donate</span></label>
              <label className="w-check"><input type="radio" name="willing" checked={!respond.willing} onChange={() => setRespond({ ...respond, willing: false })} /><span>I cannot help this time</span></label>
              {respond.willing && <label className="w-check"><input type="checkbox" checked={respond.consentShare} onChange={e => setRespond({ ...respond, consentShare: e.target.checked })} /><span>The team may share my number with the requester</span></label>}
              <Button type="submit" loading={busy}>Send response</Button>
            </form>
            <button className="w-btn w-btn-ghost" onClick={() => { setMe(null); setCreds({ donorCode: '', accessCode: '' }); }}>Sign out</button>
          </aside>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ Camps

function CampCard({ c, onRegister }: { c: Camp; onRegister?: () => void }) {
  const d = new Date(c.starts_at);
  return (
    <article className="p-camp">
      <div className="p-camp-date">
        <div className="p-camp-cal" aria-hidden="true"><span>{d.toLocaleString('en', { month: 'short' }).toUpperCase()}</span><b>{d.getDate()}</b></div>
        <div><h3>{c.title}</h3>{c.status === 'ongoing' && <span className="w-badge w-tone-success">Happening now</span>}</div>
      </div>
      <div className="p-camp-meta">
        <span><Clock size={15} aria-hidden="true" />{fmtDate(c.starts_at, true)}{c.ends_at ? ` – ${new Date(c.ends_at).toLocaleTimeString('en-PK', { hour: 'numeric', minute: '2-digit' })}` : ''}</span>
        <span><MapPin size={15} aria-hidden="true" />{c.venue}{c.address ? `, ${c.address}` : ''}{c.city ? `, ${c.city}` : ''}</span>
        {c.organizer && <span><Building2 size={15} aria-hidden="true" />{c.organizer}</span>}
        {c.contact_phone && <span><Phone size={15} aria-hidden="true" /><a href={`tel:${c.contact_phone.replace(/[^\d+]/g, '')}`}>{c.contact_phone}</a></span>}
      </div>
      {c.description && <p style={{ color: 'var(--w-muted)', fontSize: 14.5, margin: 0 }}>{c.description}</p>}
      {c.summary !== undefined && c.status === 'completed' ? (
        <div className="a-note">
          {c.summary || 'Camp completed.'}
          <small>{c.donors_attended ? `${c.donors_attended} donors attended` : ''}{c.units_collected ? ` · ${c.units_collected} units collected` : ''}</small>
        </div>
      ) : onRegister && c.registration_open ? (
        <button className="w-btn w-btn-primary" onClick={onRegister}><UserRoundPlus size={17} aria-hidden="true" /> Register to donate</button>
      ) : c.status !== 'completed' ? <span className="w-badge w-tone-neutral">Walk-in registration at the venue</span> : null}
    </article>
  );
}

function Camps({ whatsapp }: { whatsapp: string | null }) {
  useTitle('Blood Camps');
  const [data, setData] = useState<{ upcoming: Camp[]; completed: Camp[] } | null>(null);
  const [error, setError] = useState('');
  const [registering, setRegistering] = useState<Camp | null>(null);
  useEffect(() => { api('/api/welfare/public/camps').then(setData).catch(e => setError(e.message)); }, []);
  if (registering) return <DonorRegistration camp={registering} onBack={() => setRegistering(null)} whatsapp={whatsapp} />;
  return (
    <>
      <a className="p-back" href="#/"><ArrowLeft size={16} aria-hidden="true" /> Blood Donor Portal</a>
      <div className="p-page-head">
        <div className="p-kicker">Blood camps</div>
        <h1 tabIndex={-1}>Donation camps</h1>
        <p className="p-lead">Join a Naveed Medical Welfare blood camp. Pre-register online or walk in on the day — every camp registration joins the central donor registry.</p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <Spinner label="Loading camps…" />}
      {data && (
        <>
          <h2 className="p-section-title" style={{ marginTop: 10 }}>Upcoming camps</h2>
          {data.upcoming.length
            ? <div className="p-camps">{data.upcoming.map(c => <CampCard key={c.id} c={c} onRegister={() => { setRegistering(c); window.scrollTo(0, 0); }} />)}</div>
            : <div className="p-card"><Empty icon={<CalendarDays size={36} aria-hidden="true" />} title="No camps are scheduled right now">New camps are announced here. You can still <a href="#/donor">register as a donor</a> today.</Empty></div>}
          {data.completed.length > 0 && (
            <>
              <h2 className="p-section-title">Completed camps</h2>
              <div className="p-camps">{data.completed.map(c => <CampCard key={c.id} c={c} />)}</div>
            </>
          )}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ Shell

export function PublicApp() {
  const { path, query } = useHashRoute();
  const page = path[0] || '';
  const [helpline, setHelpline] = useState<string | null>(null);
  const [whatsapp, setWhatsapp] = useState<string | null>(null);
  const [fresh, setFresh] = useState(0); // re-clicking the current menu item starts a new, empty form
  const main = useRef<HTMLElement>(null);
  useEffect(() => { api('/api/welfare/public/meta').then(m => { setHelpline(m.helpline); setWhatsapp(m.whatsappNumber || null); }).catch(() => { /* offline-safe */ }); }, []);
  useEffect(() => { window.scrollTo(0, 0); main.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }); }, [page]);
  const nav: Array<[string, string]> = [['request', 'Request blood'], ['donor', 'Become a donor'], ['camps', 'Blood camps'], ['track', 'Track request']];

  return (
    <>
      <header className="p-top">
        <a className="p-brand" href="/"><i aria-hidden="true">✚</i><span>Naveed Medical <strong>Complex</strong><small>Naveed Medical Welfare Association</small></span></a>
        <nav className="p-nav" aria-label="Blood portal navigation">
          <a href="#/" aria-current={page === '' ? 'page' : undefined}>Blood portal</a>
          {nav.map(([k, l]) => <a key={k} href={`#/${k}`} aria-current={page === k ? 'page' : undefined} onClick={() => { if (page === k) setFresh(n => n + 1); }}>{l}</a>)}
        </nav>
      </header>
      <main className="p-main" id="main" ref={main} tabIndex={-1} key={`${page}:${fresh}`}>
        {page === '' && <Hub helpline={helpline} />}
        {page === 'request' && <RequestBlood helpline={helpline} whatsapp={whatsapp} />}
        {page === 'track' && <Track query={query} />}
        {page === 'donor' && <DonorRegistration whatsapp={whatsapp} />}
        {page === 'my-donor' && <DonorSelfService />}
        {page === 'camps' && <Camps whatsapp={whatsapp} />}
        {!(page in TITLES) && <Empty title="Page not found"><a href="#/">Go to the Blood Donor Portal</a></Empty>}
      </main>
      <footer className="p-foot">
        <span><b>Naveed Medical Welfare Association</b> · Naveed Medical Complex, Islampura, Lahore</span>
        <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}><a href="/">Home</a><a href="/pharmacy/">Pharmacy</a><a href="/welfare/">Welfare staff login</a></span>
      </footer>
    </>
  );
}

export { displayGroup };
