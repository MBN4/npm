import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft, CircleCheck, FileText, Hospital, Inbox, MessageSquare, Phone, Plus, RefreshCw, Search, Share2, UserCheck, UserPlus, Users, X, HandHeart
} from 'lucide-react';
import { api, ApiError, openFile } from '../shared/api.js';
import {
  BLOOD_GROUPS, CONTACT_LABELS, displayGroup, ELIGIBILITY_LABELS, fmtDate, MATCH_LABELS, STATUS_LABELS, timeAgo, URGENCY_LABELS
} from '../shared/constants.js';
import {
  Alert, Badge, BloodGroupPicker, Button, Empty, Field, GroupBadge, Modal, PhoneInput, Spinner, StatusBadge, UrgencyBadge, go, CopyCode
} from '../shared/ui.js';
import { useWelfare } from './context.js';

export interface RequestRow {
  id: number; reference: string; bloodGroup: string; contactPhone: string; requesterName: string | null; patientName: string | null;
  hospital: string | null; city: string | null; area: string | null; unitsRequired: number | null; requiredBy: string | null;
  urgency: string; reason: string | null; remarks: string | null; documentFileId: number | null; status: string; statusLabel: string;
  assignedTo: number | null; assignedName: string | null; requesterConsentShare: boolean; requesterConsentAt: string | null;
  source: string; firstResponseAt: string | null; closedAt: string | null; anonymized: boolean; createdAt: string; updatedAt: string;
  matchCount?: number; confirmedCount?: number;
}

export function useStaffList() {
  const [staff, setStaff] = useState<Array<{ id: number; full_name: string; role_name: string; is_active: number }>>([]);
  useEffect(() => { api('/api/welfare/staff', { auth: true }).then(r => setStaff(r.staff.filter((s: any) => s.is_active))).catch(() => undefined); }, []);
  return staff;
}

// ======================================================================== List

export function RequestsPage({ query }: { query: URLSearchParams }) {
  const { can } = useWelfare();
  const [view, setView] = useState(query.get('view') || 'open');
  const [filters, setFilters] = useState({ q: '', bloodGroup: '', urgency: query.get('urgency') || '', status: '', city: '', assigned: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ requests: RequestRow[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    const p = new URLSearchParams({ view, page: String(page), pageSize: '25' });
    Object.entries(filters).forEach(([k, v]) => v && p.set(k, v));
    api(`/api/welfare/requests?${p}`, { auth: true }).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [view, filters, page]);
  useEffect(() => { const t = setTimeout(load, filters.q ? 250 : 0); return () => clearTimeout(t); }, [load]);
  useEffect(() => { const t = window.setInterval(load, 45000); return () => window.clearInterval(t); }, [load]);
  const setF = (k: keyof typeof filters, v: string) => { setFilters(f => ({ ...f, [k]: v })); setPage(1); };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="a-tabs" role="tablist" aria-label="Request view">
          {[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={view === k} onClick={() => { setView(k); setPage(1); }}>{l}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="subtle" className="w-btn-sm" onClick={load}><RefreshCw size={15} /> Refresh</Button>
          {can('welfare_manage_requests') && <Button className="w-btn-sm" onClick={() => setCreating(true)}><Plus size={15} /> Log phone request</Button>}
        </div>
      </div>
      <div className="a-toolbar">
        <div className="w-field is-search"><label htmlFor="rq">Search</label><input id="rq" placeholder="Reference, patient, hospital or phone" value={filters.q} onChange={e => setF('q', e.target.value)} /></div>
        <div className="w-field"><label htmlFor="rg">Blood group</label><select id="rg" value={filters.bloodGroup} onChange={e => setF('bloodGroup', e.target.value)}><option value="">All groups</option>{BLOOD_GROUPS.map(g => <option key={g} value={g}>{displayGroup(g)}</option>)}</select></div>
        <div className="w-field"><label htmlFor="ru">Urgency</label><select id="ru" value={filters.urgency} onChange={e => setF('urgency', e.target.value)}><option value="">Any</option>{Object.entries(URGENCY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="w-field"><label htmlFor="rs">Status</label><select id="rs" value={filters.status} onChange={e => setF('status', e.target.value)}><option value="">Any status</option>{Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="w-field"><label htmlFor="rc">City</label><input id="rc" value={filters.city} onChange={e => setF('city', e.target.value)} placeholder="Any city" /></div>
        {can('welfare_view_all_requests') && <div className="w-field"><label htmlFor="ra">Assigned</label><select id="ra" value={filters.assigned} onChange={e => setF('assigned', e.target.value)}><option value="">Anyone</option><option value="me">Me</option><option value="none">Unassigned</option></select></div>}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!data ? <Spinner /> : data.requests.length === 0 ? (
        <div className="a-panel"><Empty icon={<Inbox size={36} />} title="No requests match">{can('welfare_view_all_requests') ? 'Try a different filter, or wait for new requests from the website.' : 'Only requests assigned to you are shown.'}</Empty></div>
      ) : (
        <>
          <div className="a-table-wrap">
            <table className="a-table">
              <thead><tr><th>Reference</th><th>Group</th><th>Urgency</th><th>Status</th><th>Hospital / location</th><th>Donors</th><th>Assigned</th><th>Received</th></tr></thead>
              <tbody>
                {data.requests.map(r => (
                  <tr key={r.id} className={`is-click${r.urgency === 'emergency' && !r.closedAt ? ' is-emergency' : ''}`} tabIndex={0} onClick={() => go(`requests/${r.id}`)} onKeyDown={e => { if (e.key === 'Enter') go(`requests/${r.id}`); }}>
                    <td><span className="a-mono">{r.reference}</span><span className="a-sub">{r.patientName || r.requesterName || '—'}</span></td>
                    <td><GroupBadge group={r.bloodGroup} size="sm" />{r.unitsRequired ? <span className="a-sub">{r.unitsRequired} unit(s)</span> : null}</td>
                    <td><UrgencyBadge urgency={r.urgency} /></td>
                    <td><StatusBadge status={r.status} /></td>
                    <td>{r.hospital || '—'}<span className="a-sub">{[r.area, r.city].filter(Boolean).join(', ')}</span></td>
                    <td>{r.confirmedCount ? <Badge tone="success">{r.confirmedCount} confirmed</Badge> : r.matchCount ? <Badge tone="progress">{r.matchCount} shortlisted</Badge> : '—'}</td>
                    <td>{r.assignedName || <span style={{ color: 'var(--w-faint)' }}>Unassigned</span>}</td>
                    <td title={fmtDate(r.createdAt, true)}>{timeAgo(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={data.total} pageSize={data.pageSize} onPage={setPage} />
        </>
      )}
      {creating && <NewRequestModal onClose={() => setCreating(false)} />}
    </>
  );
}

export function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="a-pager">
      <span>{total.toLocaleString()} record{total === 1 ? '' : 's'} · page {page} of {pages}</span>
      <div>
        <Button variant="ghost" className="w-btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button variant="ghost" className="w-btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

function NewRequestModal({ onClose }: { onClose: () => void }) {
  const { toast } = useWelfare();
  const [f, setF] = useState({ bloodGroup: '', contactPhone: '', contactCountryCode: '92', requesterName: '', patientName: '', hospital: '', city: 'Lahore', area: '', unitsRequired: '', requiredBy: '', urgency: 'routine', reason: '', remarks: '', consentShare: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: number; reference: string; trackingCode: string } | null>(null);
  const set = (k: string, v: unknown) => { setF(p => ({ ...p, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const r = await api('/api/welfare/requests', { auth: true, body: f }); setDone(r); toast(`Request ${r.reference} created`); }
    catch (err) { setErrors((err as ApiError).fields); if (!Object.keys((err as ApiError).fields).length) toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  if (done) {
    return (
      <Modal title={`Request ${done.reference} created`} onClose={onClose}>
        <p>Read the tracking code to the caller so they can follow the request on annnmp.com/blood.</p>
        <CopyCode label="Tracking code" value={done.trackingCode} />
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}><Button onClick={() => go(`requests/${done.id}`)}>Open request</Button><Button variant="ghost" onClick={onClose}>Close</Button></div>
      </Modal>
    );
  }
  return (
    <Modal title="Log a blood request received by phone" onClose={onClose} wide>
      <form className="p-form" onSubmit={save}>
        <BloodGroupPicker value={f.bloodGroup} onChange={v => set('bloodGroup', v)} error={errors.bloodGroup} label="Required blood group" />
        <div className="w-grid w-grid-2">
          <PhoneInput label="Caller's contact number" required value={f.contactPhone} onChange={v => set('contactPhone', v)} code={f.contactCountryCode} onCodeChange={v => set('contactCountryCode', v)} error={errors.contactPhone} />
          <Field label="Urgency"><select value={f.urgency} onChange={e => set('urgency', e.target.value)}>{Object.entries(URGENCY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Requester name" error={errors.requesterName}><input value={f.requesterName} onChange={e => set('requesterName', e.target.value)} /></Field>
          <Field label="Patient name" error={errors.patientName}><input value={f.patientName} onChange={e => set('patientName', e.target.value)} /></Field>
          <Field label="Hospital or blood bank" error={errors.hospital}><input value={f.hospital} onChange={e => set('hospital', e.target.value)} /></Field>
          <Field label="Units required" error={errors.unitsRequired}><input type="number" min={1} max={20} value={f.unitsRequired} onChange={e => set('unitsRequired', e.target.value)} /></Field>
          <Field label="City" error={errors.city}><input value={f.city} onChange={e => set('city', e.target.value)} /></Field>
          <Field label="Area" error={errors.area}><input value={f.area} onChange={e => set('area', e.target.value)} /></Field>
          <Field label="Required by" error={errors.requiredBy}><input type="datetime-local" value={f.requiredBy} onChange={e => set('requiredBy', e.target.value)} /></Field>
          <Field label="Reason" error={errors.reason}><input value={f.reason} onChange={e => set('reason', e.target.value)} /></Field>
        </div>
        <Field label="Remarks" error={errors.remarks}><textarea value={f.remarks} onChange={e => set('remarks', e.target.value)} /></Field>
        <label className="w-check"><input type="checkbox" checked={f.consentShare} onChange={e => set('consentShare', e.target.checked)} /><span>Caller agreed (verbally) that their number may be shared with a donor who agrees to help</span></label>
        <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>Create request</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

// ======================================================================== Detail

interface Match {
  id: number; donorId: number; donorCode: string; fullName: string; bloodGroup: string; city: string | null; area: string | null; phone: string;
  preferredContact: string; lastDonationDate: string | null; availability: string; consentContact: boolean; eligibilityStatus: string;
  status: string; donorConsentShare: boolean; donorConsentAt: string | null; contactSharedAt: string | null; sharedByName: string | null; notes: string | null;
}

interface Detail {
  request: RequestRow; allowedStatuses: string[]; canWork: boolean;
  history: Array<{ id: number; from_label: string | null; to_label: string; note: string | null; changed_by_name: string | null; created_at: string }>;
  notes: Array<{ id: number; note: string; created_by_name: string | null; created_at: string }>;
  matches: Match[];
  donations: Array<{ id: number; donor_code: string; full_name: string; donated_on: string; units: number; outcome: string; hospital: string | null }>;
  consents: Array<{ id: number; subject_type: string; consent_type: string; granted: number; method: string; recorded_by_name: string | null; created_at: string }>;
}

export function RequestDetail({ id }: { id: number }) {
  const { can, toast, refreshBadges } = useWelfare();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [statusTo, setStatusTo] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [shared, setShared] = useState<any>(null);
  const [donationFor, setDonationFor] = useState<Match | null>(null);
  const [consentModal, setConsentModal] = useState<{ kind: 'donor' | 'requester'; match?: Match } | null>(null);
  const [editing, setEditing] = useState(false);
  const staff = useStaffList();

  const load = useCallback(() => api<Detail>(`/api/welfare/requests/${id}`, { auth: true }).then(x => { setD(x); setError(''); }).catch(e => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  async function act(key: string, fn: () => Promise<unknown>, okMsg?: string) {
    setBusy(key);
    try { await fn(); if (okMsg) toast(okMsg); await load(); refreshBadges(); }
    catch (err) { toast((err as Error).message, 'danger'); }
    finally { setBusy(''); }
  }

  if (error) return <><a className="p-back" href="#/requests"><ArrowLeft size={16} /> Requests</a><Alert tone="danger">{error}</Alert></>;
  if (!d) return <Spinner />;
  const r = d.request;
  const closed = ['fulfilled', 'cancelled', 'closed_unavailable'].includes(r.status);

  return (
    <>
      <a className="p-back" href="#/requests"><ArrowLeft size={16} /> Requests</a>
      <div className="a-detail-head">
        <GroupBadge group={r.bloodGroup} size="lg" />
        <div>
          <h2 className="a-mono">{r.reference}</h2>
          <div className="a-meta"><StatusBadge status={r.status} /><UrgencyBadge urgency={r.urgency} />{r.unitsRequired && <span>{r.unitsRequired} unit(s)</span>}<span>· received {fmtDate(r.createdAt, true)} via {r.source}</span></div>
        </div>
        <div className="a-actions">
          {can('welfare_manage_requests') && !r.anonymized && <Button variant="ghost" className="w-btn-sm" onClick={() => setEditing(true)}>Edit details</Button>}
        </div>
      </div>
      {r.anonymized && <Alert tone="info">Personal details on this request were removed by the data-retention policy.</Alert>}

      <div className="a-two" style={{ marginTop: 0 }}>
        <div className="a-stack">
          <section className="a-panel">
            <header><h2><Hospital size={18} /> Request details</h2></header>
            <div className="a-panel-body">
              <dl className="a-dl">
                <dt>Contact number</dt><dd>{r.contactPhone ? <a href={`tel:${r.contactPhone}`}><Phone size={14} style={{ verticalAlign: -2 }} /> {r.contactPhone}</a> : '—'}</dd>
                <dt>Requester</dt><dd>{r.requesterName || '—'}</dd>
                <dt>Patient</dt><dd>{r.patientName || '—'}</dd>
                <dt>Hospital / blood bank</dt><dd>{r.hospital || '—'}</dd>
                <dt>Location</dt><dd>{[r.area, r.city].filter(Boolean).join(', ') || '—'}</dd>
                <dt>Required by</dt><dd>{r.requiredBy ? fmtDate(r.requiredBy, true) : '—'}</dd>
                <dt>Reason</dt><dd>{r.reason || '—'}</dd>
                <dt>Remarks</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.remarks || '—'}</dd>
                <dt>Document</dt><dd>{r.documentFileId ? <Button variant="subtle" className="w-btn-sm" onClick={() => openFile(`/api/welfare/files/${r.documentFileId}`).catch(e => toast(e.message, 'danger'))}><FileText size={15} /> Open document</Button> : '—'}</dd>
                <dt>Requester consent</dt><dd>
                  {r.requesterConsentShare ? <Badge tone="success">Agrees to share contact</Badge> : <Badge tone="warning">No consent to share contact</Badge>}
                  {d.canWork && !closed && <button className="w-btn w-btn-subtle w-btn-sm" style={{ marginLeft: 8 }} onClick={() => setConsentModal({ kind: 'requester' })}>Record consent</button>}
                </dd>
              </dl>
            </div>
          </section>

          <MatchesPanel d={d} busy={busy} closed={closed}
            onStatus={(m, status) => act(`m${m.id}`, () => api(`/api/welfare/matches/${m.id}`, { auth: true, method: 'PATCH', body: { status } }), `${m.donorCode}: ${MATCH_LABELS[status]}`)}
            onRemove={m => act(`m${m.id}`, () => api(`/api/welfare/matches/${m.id}`, { auth: true, method: 'DELETE' }), 'Removed from shortlist')}
            onConsent={m => setConsentModal({ kind: 'donor', match: m })}
            onShare={m => act(`m${m.id}`, async () => setShared(await api(`/api/welfare/matches/${m.id}/share`, { auth: true, body: {} })))}
            onDonation={m => setDonationFor(m)}
          />

          {d.canWork && !closed && <Suggestions requestId={r.id} onAdded={() => { load(); refreshBadges(); }} />}
        </div>

        <div className="a-stack">
          {d.canWork && (
            <section className="a-panel">
              <header><h2>Update status</h2></header>
              <div className="a-panel-body p-form" style={{ gap: 12 }}>
                {d.allowedStatuses.length === 0 ? <p style={{ margin: 0, color: 'var(--w-muted)' }}>No further status changes are available.</p> : (
                  <>
                    <Field label="Move to">
                      <select value={statusTo} onChange={e => setStatusTo(e.target.value)}>
                        <option value="">Choose a status…</option>
                        {d.allowedStatuses.map(s => {
                          const why = statusBlocker(s, d.matches);
                          return <option key={s} value={s} disabled={!!why}>{STATUS_LABELS[s]}{why ? ` — ${why}` : ''}</option>;
                        })}
                      </select>
                    </Field>
                    <Field label="Note (optional)"><textarea value={statusNote} onChange={e => setStatusNote(e.target.value)} placeholder="e.g. Hospital confirmed the transfusion" style={{ minHeight: 64 }} /></Field>
                    <Button disabled={!statusTo} loading={busy === 'status'} onClick={() => act('status', () => api(`/api/welfare/requests/${r.id}/status`, { auth: true, body: { status: statusTo, note: statusNote } }), `Status updated to ${STATUS_LABELS[statusTo]}`).then(() => { setStatusTo(''); setStatusNote(''); })}>Update status</Button>
                  </>
                )}
              </div>
            </section>
          )}

          <section className="a-panel">
            <header><h2><UserCheck size={18} /> Assigned staff</h2></header>
            <div className="a-panel-body">
              {can('welfare_manage_requests') ? (
                <Field label="Assigned to">
                  <select value={r.assignedTo ?? ''} onChange={e => act('assign', () => api(`/api/welfare/requests/${r.id}/assign`, { auth: true, body: { userId: e.target.value ? Number(e.target.value) : null } }), 'Assignment updated')}>
                    <option value="">Unassigned</option>
                    {staff.map(s => <option key={s.id} value={s.id}>{s.full_name} ({s.role_name})</option>)}
                  </select>
                </Field>
              ) : <p style={{ margin: 0 }}>{r.assignedName || 'Unassigned'}</p>}
            </div>
          </section>

          <section className="a-panel">
            <header><h2><MessageSquare size={18} /> Notes</h2></header>
            <div className="a-panel-body">
              {d.canWork && (
                <form onSubmit={e => { e.preventDefault(); if (note.trim()) act('note', () => api(`/api/welfare/requests/${r.id}/notes`, { auth: true, body: { note } }), 'Note added').then(() => setNote('')); }} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                  <textarea className="w-input" aria-label="New note" value={note} onChange={e => setNote(e.target.value)} placeholder="Add a coordination note…" style={{ minHeight: 64 }} />
                  <Button className="w-btn-sm" variant="subtle" type="submit" loading={busy === 'note'} disabled={!note.trim()} style={{ alignSelf: 'flex-start' }}>Add note</Button>
                </form>
              )}
              {d.notes.length === 0 ? <small style={{ color: 'var(--w-muted)' }}>No notes yet.</small> :
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{d.notes.map(n => <div key={n.id} className="a-note" style={{ whiteSpace: 'pre-wrap' }}>{n.note}<small>{n.created_by_name || 'System'} · {fmtDate(n.created_at, true)}</small></div>)}</div>}
            </div>
          </section>

          <section className="a-panel">
            <header><h2>Status history</h2></header>
            <div className="a-panel-body">
              <ol className="p-timeline">
                {d.history.map((h, i) => (
                  <li key={h.id} className={i === d.history.length - 1 ? 'is-current' : ''}>
                    <b>{h.to_label}</b>
                    <small>{fmtDate(h.created_at, true)} · {h.changed_by_name || (h.from_label ? 'System' : 'Public website')}</small>
                    {h.note && <small style={{ display: 'block' }}>{h.note}</small>}
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {d.consents.length > 0 && (
            <section className="a-panel">
              <header><h2>Consent records</h2></header>
              <ul className="a-list a-panel-body" style={{ paddingTop: 0, paddingBottom: 0 }}>
                {d.consents.map(c => (
                  <li key={c.id} style={{ fontSize: 14 }}>
                    <Badge tone={c.granted ? 'success' : 'neutral'}>{c.granted ? 'Granted' : 'Withdrawn'}</Badge>{' '}
                    {c.subject_type === 'donor' ? 'Donor' : 'Requester'} · {c.consent_type.replace(/_/g, ' ')} · {c.method.replace('_', ' ')}
                    <small style={{ display: 'block', color: 'var(--w-muted)' }}>{fmtDate(c.created_at, true)}{c.recorded_by_name ? ` · ${c.recorded_by_name}` : ''}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {shared && (
        <Modal title="Contacts released" onClose={() => setShared(null)}>
          <Alert tone="success" title="Both parties have consented.">This release has been recorded in the audit log.</Alert>
          <div className="w-grid w-grid-2" style={{ marginTop: 14 }}>
            <div className="a-note"><strong>Donor {shared.donor.donorCode}</strong><div>{shared.donor.name}</div><a href={`tel:${shared.donor.phone}`}>{shared.donor.phone}</a><small>Prefers {CONTACT_LABELS[shared.donor.preferredContact] || shared.donor.preferredContact}</small></div>
            <div className="a-note"><strong>Requester</strong><div>{shared.requester.name || '—'}</div><a href={`tel:${shared.requester.phone}`}>{shared.requester.phone}</a><small>{shared.requester.hospital || ''}</small></div>
          </div>
          <p className="a-disclaimer" style={{ marginTop: 14 }}>{shared.reminder}</p>
        </Modal>
      )}
      {consentModal && <ConsentModal kind={consentModal.kind} match={consentModal.match} requestId={r.id} current={consentModal.kind === 'requester' ? r.requesterConsentShare : !!consentModal.match?.donorConsentShare} onClose={() => setConsentModal(null)} onSaved={() => { setConsentModal(null); load(); }} />}
      {donationFor && <DonationModal match={donationFor} request={r} onClose={() => setDonationFor(null)} onSaved={() => { setDonationFor(null); load(); }} />}
      {editing && <EditRequestModal r={r} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
    </>
  );
}

/** Mirrors the server's rules so the list never offers a status that would be refused. */
function statusBlocker(status: string, matches: Match[]): string | null {
  if (status === 'donor_confirmed' && !matches.some(m => ['confirmed', 'contact_shared', 'donated'].includes(m.status))) return 'confirm a donor first';
  if (status === 'contact_shared' && !matches.some(m => m.contactSharedAt)) return 'share contacts on a donor first';
  return null;
}

function MatchesPanel({ d, busy, closed, onStatus, onRemove, onConsent, onShare, onDonation }: {
  d: Detail; busy: string; closed: boolean; onStatus: (m: Match, s: string) => void; onRemove: (m: Match) => void; onConsent: (m: Match) => void; onShare: (m: Match) => void; onDonation: (m: Match) => void;
}) {
  const { can } = useWelfare();
  return (
    <section className="a-panel">
      <header><h2><Users size={18} /> Donor coordination</h2><small style={{ color: 'var(--w-muted)' }}>{d.matches.length} shortlisted</small></header>
      <div className="a-panel-body" style={{ paddingTop: 4 }}>
        {d.matches.length === 0 ? <Empty title="No donors shortlisted yet">{d.canWork && !closed ? 'Use the suggestions below to shortlist matching donors.' : ''}</Empty> : (
          <ul className="a-list">
            {d.matches.map(m => {
              const working = busy === `m${m.id}`;
              const canShare = can('welfare_share_contacts') && ['confirmed', 'willing'].includes(m.status) && m.donorConsentShare && d.request.requesterConsentShare;
              return (
                <li key={m.id} className="a-match">
                  <GroupBadge group={m.bloodGroup} size="md" />
                  <div style={{ minWidth: 0 }}>
                    <a href={`#/donors/${m.donorId}`}><strong>{m.fullName}</strong></a> <span className="a-mono" style={{ color: 'var(--w-muted)' }}>{m.donorCode}</span>
                    <div style={{ fontSize: 14, color: 'var(--w-muted)' }}>
                      {d.canWork ? <a href={`tel:${m.phone}`}>{m.phone}</a> : m.phone} · prefers {CONTACT_LABELS[m.preferredContact]} · {[m.area, m.city].filter(Boolean).join(', ') || 'location n/a'} · last donated {m.lastDonationDate ? fmtDate(m.lastDonationDate) : 'never recorded'}
                    </div>
                    <div className="a-consent">
                      <Badge tone={['confirmed', 'contact_shared', 'donated', 'willing'].includes(m.status) ? 'success' : ['declined', 'unreachable', 'withdrawn'].includes(m.status) ? 'neutral' : 'progress'}>{MATCH_LABELS[m.status]}</Badge>
                      <Badge tone={m.donorConsentShare ? 'success' : 'warning'}>{m.donorConsentShare ? 'Donor consents to share' : 'No donor share consent'}</Badge>
                      {m.eligibilityStatus !== 'not_assessed' && <Badge tone="info">{ELIGIBILITY_LABELS[m.eligibilityStatus]}</Badge>}
                      {m.contactSharedAt && <Badge tone="success">Shared {fmtDate(m.contactSharedAt, true)}{m.sharedByName ? ` by ${m.sharedByName}` : ''}</Badge>}
                    </div>
                  </div>
                  {d.canWork && !closed && (
                    <div className="a-match-actions">
                      {['shortlisted', 'unreachable'].includes(m.status) && <Button variant="subtle" className="w-btn-sm" loading={working} onClick={() => onStatus(m, 'contacted')}><Phone size={14} /> Contacted</Button>}
                      {['contacted', 'shortlisted', 'willing'].includes(m.status) && <Button variant="primary" className="w-btn-sm" loading={working} onClick={() => onStatus(m, 'confirmed')}><CircleCheck size={14} /> Confirmed</Button>}
                      {['contacted', 'shortlisted'].includes(m.status) && <Button variant="ghost" className="w-btn-sm" onClick={() => onStatus(m, 'unreachable')}>Unreachable</Button>}
                      {['contacted', 'shortlisted', 'willing', 'confirmed'].includes(m.status) && <Button variant="ghost" className="w-btn-sm" onClick={() => onStatus(m, 'declined')}>Declined</Button>}
                      {!['declined', 'donated', 'withdrawn'].includes(m.status) && <Button variant="ghost" className="w-btn-sm" onClick={() => onConsent(m)}>Share consent</Button>}
                      {can('welfare_share_contacts') && ['confirmed', 'willing', 'contact_shared'].includes(m.status) && (
                        <Button variant="blood" className="w-btn-sm" disabled={!canShare && m.status !== 'contact_shared'} loading={working} onClick={() => onShare(m)}
                          title={!m.donorConsentShare ? 'Donor consent needed' : !d.request.requesterConsentShare ? 'Requester consent needed' : ''}>
                          <Share2 size={14} /> {m.status === 'contact_shared' ? 'Show contacts' : 'Share contacts'}
                        </Button>
                      )}
                      {['confirmed', 'contact_shared', 'willing'].includes(m.status) && <Button variant="subtle" className="w-btn-sm" onClick={() => onDonation(m)}><HandHeart size={14} /> Record donation</Button>}
                      {!m.contactSharedAt && m.status === 'shortlisted' && <button className="w-icon-btn" aria-label={`Remove ${m.fullName}`} onClick={() => onRemove(m)}><X size={16} /></button>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {d.donations.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <strong style={{ fontSize: 14 }}>Recorded donations</strong>
            {d.donations.map(x => <div key={x.id} className="a-note" style={{ marginTop: 6 }}>{x.full_name} ({x.donor_code}) · {fmtDate(x.donated_on)} · {x.units} unit(s) · {x.outcome.replace(/_/g, ' ')}{x.hospital ? ` · ${x.hospital}` : ''}</div>)}
          </div>
        )}
      </div>
    </section>
  );
}

function Suggestions({ requestId, onAdded }: { requestId: number; onAdded: () => void }) {
  const { toast } = useWelfare();
  const [opts, setOpts] = useState({ scope: 'city', compatible: false, recent: false });
  const [data, setData] = useState<any>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setData(null);
    api(`/api/welfare/requests/${requestId}/suggestions?scope=${opts.scope}&compatible=${opts.compatible}&recent=${opts.recent}`, { auth: true })
      .then(setData).catch(e => setData({ error: e.message }));
  }, [requestId, opts]);
  useEffect(() => { load(); }, [load]);
  async function add(ids: number[] = sel) {
    setBusy(true);
    try { const r = await api(`/api/welfare/requests/${requestId}/matches`, { auth: true, body: { donorIds: ids } }); toast(`${r.added} donor(s) shortlisted`); setSel([]); onAdded(); load(); }
    catch (err) { toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <section className="a-panel">
      <header>
        <h2><Search size={18} /> Suggested donors</h2>
        <Button className="w-btn-sm a-wide-only" disabled={!sel.length} loading={busy} onClick={() => add()}><UserPlus size={15} /> Shortlist {sel.length || ''}</Button>
      </header>
      <div className="a-panel-body">
        <div className="a-toolbar" style={{ marginBottom: 10 }}>
          <div className="w-field"><label htmlFor="sc">Search area</label>
            <select id="sc" value={opts.scope} onChange={e => setOpts({ ...opts, scope: e.target.value })}><option value="area">Same area</option><option value="city">Same city</option><option value="all">All cities</option></select>
          </div>
          <label className="w-check" style={{ alignSelf: 'center' }}><input type="checkbox" checked={opts.compatible} onChange={e => setOpts({ ...opts, compatible: e.target.checked })} /><span>Include compatible groups</span></label>
          <label className="w-check" style={{ alignSelf: 'center' }}><input type="checkbox" checked={opts.recent} onChange={e => setOpts({ ...opts, recent: e.target.checked })} /><span>Include recent donors</span></label>
        </div>
        {!data ? <Spinner label="Finding donors…" /> : data.error ? <Alert tone="danger">{data.error}</Alert> : (
          <>
            <p className="a-disclaimer">{data.disclaimer}</p>
            {data.donors.length === 0 ? <Empty icon={<Users size={32} />} title="No matching donors">Only active, available donors who consented to be contacted are suggested. Widen the search area or include compatible groups.</Empty> : (
              <>
              <ul className="a-cards a-narrow-only">
                {data.donors.map((x: any) => (
                  <li key={x.id} className="a-card">
                    <GroupBadge group={x.bloodGroup} size="md" />
                    <div style={{ minWidth: 0 }}>
                      <a href={`#/donors/${x.id}`}><strong>{x.fullName}</strong></a>
                      <span className="a-sub a-mono">{x.donorCode}{!x.exactGroup ? ' · compatible group' : ''}</span>
                      <span className="a-sub">{[x.area, x.city].filter(Boolean).join(', ') || 'Location not given'} · {x.proximity}</span>
                      <span className="a-sub">Last donation: {x.lastDonationDate ? fmtDate(x.lastDonationDate) : 'never recorded'}</span>
                    </div>
                    <Button className="w-btn-sm a-card-action" loading={busy} onClick={() => add([x.id])}><UserPlus size={15} /> Shortlist</Button>
                  </li>
                ))}
              </ul>
              <div className="a-table-wrap a-wide-only" style={{ marginTop: 10 }}>
                <table className="a-table">
                  <thead><tr><th><span className="w-sr">Select</span></th><th>Donor</th><th>Group</th><th>Location</th><th>Last donation</th><th>Donations</th></tr></thead>
                  <tbody>
                    {data.donors.map((x: any) => (
                      <tr key={x.id}>
                        <td><input type="checkbox" aria-label={`Select ${x.fullName}`} checked={sel.includes(x.id)} onChange={e => setSel(s => e.target.checked ? [...s, x.id] : s.filter(i => i !== x.id))} style={{ width: 18, height: 18 }} /></td>
                        <td><a href={`#/donors/${x.id}`}>{x.fullName}</a><span className="a-sub a-mono">{x.donorCode}</span></td>
                        <td><GroupBadge group={x.bloodGroup} size="sm" />{!x.exactGroup && <span className="a-sub">compatible</span>}</td>
                        <td>{[x.area, x.city].filter(Boolean).join(', ') || '—'}<span className="a-sub">{x.proximity}</span></td>
                        <td>{x.lastDonationDate ? fmtDate(x.lastDonationDate) : 'Never recorded'}</td>
                        <td>{x.donationCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function ConsentModal({ kind, match, requestId, current, onClose, onSaved }: { kind: 'donor' | 'requester'; match?: Match; requestId: number; current: boolean; onClose: () => void; onSaved: () => void }) {
  const { toast } = useWelfare();
  const [granted, setGranted] = useState(!current);
  const [method, setMethod] = useState('phone');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      if (kind === 'donor' && match) await api(`/api/welfare/matches/${match.id}`, { auth: true, method: 'PATCH', body: { donorConsentShare: granted, consentMethod: method } });
      else await api(`/api/welfare/requests/${requestId}/requester-consent`, { auth: true, body: { granted, method, note } });
      toast('Consent recorded'); onSaved();
    } catch (err) { toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={kind === 'donor' ? `Donor consent — ${match?.fullName}` : 'Requester consent'} onClose={onClose}>
      <div className="p-form" style={{ gap: 14 }}>
        <p style={{ margin: 0 }}>{kind === 'donor' ? 'Did the donor agree that their contact number may be given to the requester?' : 'Did the requester agree that their contact number may be given to a confirmed donor?'}</p>
        <label className="w-check"><input type="radio" checked={granted} onChange={() => setGranted(true)} /><span>Yes — consent given</span></label>
        <label className="w-check"><input type="radio" checked={!granted} onChange={() => setGranted(false)} /><span>No — consent refused or withdrawn</span></label>
        <Field label="How was consent obtained?"><select value={method} onChange={e => setMethod(e.target.value)}><option value="phone">Phone call</option><option value="in_person">In person</option><option value="whatsapp">WhatsApp message</option></select></Field>
        {kind === 'requester' && <Field label="Note (optional)"><input value={note} onChange={e => setNote(e.target.value)} /></Field>}
        <div style={{ display: 'flex', gap: 8 }}><Button loading={busy} onClick={save}>Record consent</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>
      </div>
    </Modal>
  );
}

function DonationModal({ match, request, onClose, onSaved }: { match: Match; request: RequestRow; onClose: () => void; onSaved: () => void }) {
  const { toast } = useWelfare();
  const [f, setF] = useState({ donatedOn: new Date().toISOString().slice(0, 10), units: '1', hospital: request.hospital || '', outcome: 'completed', notes: '' });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api('/api/welfare/donations', { auth: true, body: { ...f, donorId: match.donorId, requestId: request.id } }); toast('Donation recorded'); onSaved(); }
    catch (err) { toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={`Record donation — ${match.fullName}`} onClose={onClose}>
      <div className="p-form" style={{ gap: 14 }}>
        <p className="a-disclaimer">Record a donation only after the hospital or blood bank has screened the donor and confirmed it took place.</p>
        <div className="w-grid w-grid-2">
          <Field label="Date"><input type="date" value={f.donatedOn} max={new Date().toISOString().slice(0, 10)} onChange={e => setF({ ...f, donatedOn: e.target.value })} /></Field>
          <Field label="Units"><input type="number" min={1} max={4} value={f.units} onChange={e => setF({ ...f, units: e.target.value })} /></Field>
        </div>
        <Field label="Hospital / blood bank"><input value={f.hospital} onChange={e => setF({ ...f, hospital: e.target.value })} /></Field>
        <Field label="Outcome"><select value={f.outcome} onChange={e => setF({ ...f, outcome: e.target.value })}><option value="completed">Donation completed</option><option value="deferred_at_site">Deferred at hospital (not eligible)</option><option value="cancelled">Cancelled</option></select></Field>
        <Field label="Notes"><textarea value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field>
        <div style={{ display: 'flex', gap: 8 }}><Button loading={busy} onClick={save}>Save donation</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>
      </div>
    </Modal>
  );
}

function EditRequestModal({ r, onClose, onSaved }: { r: RequestRow; onClose: () => void; onSaved: () => void }) {
  const { toast } = useWelfare();
  const [f, setF] = useState({ bloodGroup: r.bloodGroup, contactPhone: r.contactPhone, contactCountryCode: '', requesterName: r.requesterName || '', patientName: r.patientName || '', hospital: r.hospital || '', city: r.city || '', area: r.area || '', unitsRequired: r.unitsRequired ? String(r.unitsRequired) : '', requiredBy: r.requiredBy || '', urgency: r.urgency, reason: r.reason || '', remarks: r.remarks || '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF(p => ({ ...p, [k]: v }));
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api(`/api/welfare/requests/${r.id}`, { auth: true, method: 'PATCH', body: { ...f, contactCountryCode: f.contactCountryCode || '92' } }); toast('Request updated'); onSaved(); }
    catch (err) { setErrors((err as ApiError).fields); toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={`Edit ${r.reference}`} onClose={onClose} wide>
      <form className="p-form" onSubmit={save}>
        <BloodGroupPicker value={f.bloodGroup} onChange={v => set('bloodGroup', v)} error={errors.bloodGroup} />
        <div className="w-grid w-grid-2">
          <Field label="Contact number (international format)" error={errors.contactPhone}><input value={f.contactPhone} onChange={e => set('contactPhone', e.target.value)} /></Field>
          <Field label="Urgency"><select value={f.urgency} onChange={e => set('urgency', e.target.value)}>{Object.entries(URGENCY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Requester name" error={errors.requesterName}><input value={f.requesterName} onChange={e => set('requesterName', e.target.value)} /></Field>
          <Field label="Patient name" error={errors.patientName}><input value={f.patientName} onChange={e => set('patientName', e.target.value)} /></Field>
          <Field label="Hospital" error={errors.hospital}><input value={f.hospital} onChange={e => set('hospital', e.target.value)} /></Field>
          <Field label="Units" error={errors.unitsRequired}><input type="number" min={1} max={20} value={f.unitsRequired} onChange={e => set('unitsRequired', e.target.value)} /></Field>
          <Field label="City" error={errors.city}><input value={f.city} onChange={e => set('city', e.target.value)} /></Field>
          <Field label="Area" error={errors.area}><input value={f.area} onChange={e => set('area', e.target.value)} /></Field>
          <Field label="Required by" error={errors.requiredBy}><input type="datetime-local" value={f.requiredBy} onChange={e => set('requiredBy', e.target.value)} /></Field>
          <Field label="Reason" error={errors.reason}><input value={f.reason} onChange={e => set('reason', e.target.value)} /></Field>
        </div>
        <Field label="Remarks" error={errors.remarks}><textarea value={f.remarks} onChange={e => set('remarks', e.target.value)} /></Field>
        <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>Save changes</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

