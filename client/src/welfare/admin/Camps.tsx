import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, Clock, MapPin, Pencil, Plus, Tent, UserRoundPlus, Search, Building2 } from 'lucide-react';
import { api, ApiError } from '../shared/api.js';
import { displayGroup, fmtDate } from '../shared/constants.js';
import { Alert, Badge, Button, Empty, Field, GroupBadge, Modal, Spinner, go } from '../shared/ui.js';
import { useWelfare } from './context.js';
import { DonorFormModal, Donor } from './Donors.js';

interface Camp {
  id: number; title: string; description: string | null; organizer: string | null; venue: string; address: string | null; city: string | null;
  starts_at: string; ends_at: string | null; status: string; registration_open: number; target_donors: number | null; contact_phone: string | null;
  summary: string | null; units_collected: number | null; registrations?: number; attended?: number; donated?: number;
}

const campTone = (s: string) => (s === 'ongoing' ? 'success' : s === 'upcoming' ? 'info' : s === 'completed' ? 'neutral' : s === 'cancelled' ? 'danger' : 'warning') as any;
const campLabel: Record<string, string> = { draft: 'Draft (hidden)', upcoming: 'Upcoming', ongoing: 'Ongoing', completed: 'Completed', cancelled: 'Cancelled' };

export function CampsPage() {
  const { can } = useWelfare();
  const [camps, setCamps] = useState<Camp[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Camp | 'new' | null>(null);
  const load = useCallback(() => api('/api/welfare/camps', { auth: true }).then(r => setCamps(r.camps)).catch(e => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <p style={{ margin: 0, color: 'var(--w-muted)' }}>Upcoming and ongoing camps are listed on the public portal. Every camp registration goes into the central donor registry.</p>
        {can('welfare_manage_camps') && <Button className="w-btn-sm" onClick={() => setEditing('new')}><Plus size={15} /> New camp</Button>}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!camps ? <Spinner /> : camps.length === 0 ? (
        <div className="a-panel"><Empty icon={<Tent size={36} />} title="No blood camps yet">{can('welfare_manage_camps') ? 'Create a camp to publish it on annnmp.com and register donors on the day.' : 'Camps created by welfare administrators appear here.'}</Empty></div>
      ) : (
        <div className="p-camps">
          {camps.map(c => (
            <article key={c.id} className="p-camp" style={{ cursor: 'pointer' }} onClick={() => go(`camps/${c.id}`)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') go(`camps/${c.id}`); }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><h3>{c.title}</h3><Badge tone={campTone(c.status)}>{campLabel[c.status]}</Badge></div>
              <div className="p-camp-meta">
                <span><Clock size={15} />{fmtDate(c.starts_at, true)}</span>
                <span><MapPin size={15} />{c.venue}{c.city ? `, ${c.city}` : ''}</span>
                {c.organizer && <span><Building2 size={15} />{c.organizer}</span>}
              </div>
              <div className="a-consent">
                <Badge tone="info">{c.registrations} registered</Badge><Badge tone="progress">{c.attended} attended</Badge><Badge tone="success">{c.donated} donated</Badge>
                {c.target_donors ? <Badge>target {c.target_donors}</Badge> : null}
              </div>
            </article>
          ))}
        </div>
      )}
      {editing && <CampModal camp={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={id => { setEditing(null); go(`camps/${id}`); }} />}
    </>
  );
}

function CampModal({ camp, onClose, onSaved }: { camp: Camp | null; onClose: () => void; onSaved: (id: number) => void }) {
  const { toast } = useWelfare();
  const [f, setF] = useState({
    title: camp?.title || '', description: camp?.description || '', organizer: camp?.organizer || 'Naveed Medical Welfare Association',
    venue: camp?.venue || '', address: camp?.address || '', city: camp?.city || 'Lahore', startsAt: camp?.starts_at || '', endsAt: camp?.ends_at || '',
    status: camp?.status || 'upcoming', registrationOpen: camp ? !!camp.registration_open : true, targetDonors: camp?.target_donors ? String(camp.target_donors) : '',
    contactPhone: camp?.contact_phone || '', summary: camp?.summary || '', unitsCollected: camp?.units_collected != null ? String(camp.units_collected) : ''
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => { setF(p => ({ ...p, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      if (camp) { await api(`/api/welfare/camps/${camp.id}`, { auth: true, method: 'PATCH', body: f }); toast('Camp updated'); onSaved(camp.id); }
      else { const r = await api('/api/welfare/camps', { auth: true, body: f }); toast('Camp created'); onSaved(r.id); }
    } catch (err) { setErrors((err as ApiError).fields); toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={camp ? `Edit ${camp.title}` : 'New blood camp'} onClose={onClose} wide>
      <form className="p-form" onSubmit={save}>
        <div className="w-grid w-grid-2">
          <Field label="Title" required error={errors.title}><input value={f.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Islampura Community Blood Drive" /></Field>
          <Field label="Organising institution" error={errors.organizer}><input value={f.organizer} onChange={e => set('organizer', e.target.value)} /></Field>
          <Field label="Venue" required error={errors.venue}><input value={f.venue} onChange={e => set('venue', e.target.value)} /></Field>
          <Field label="City" error={errors.city}><input value={f.city} onChange={e => set('city', e.target.value)} /></Field>
          <Field label="Starts" required error={errors.startsAt}><input type="datetime-local" value={f.startsAt} onChange={e => set('startsAt', e.target.value)} /></Field>
          <Field label="Ends" error={errors.endsAt}><input type="datetime-local" value={f.endsAt} onChange={e => set('endsAt', e.target.value)} /></Field>
          <Field label="Address" error={errors.address}><input value={f.address} onChange={e => set('address', e.target.value)} /></Field>
          <Field label="Public contact number" error={errors.contactPhone}><input value={f.contactPhone} onChange={e => set('contactPhone', e.target.value)} /></Field>
          <Field label="Status"><select value={f.status} onChange={e => set('status', e.target.value)}>{Object.entries(campLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Target donors" error={errors.targetDonors}><input type="number" min={1} value={f.targetDonors} onChange={e => set('targetDonors', e.target.value)} /></Field>
        </div>
        <Field label="Description (public)" error={errors.description}><textarea value={f.description} onChange={e => set('description', e.target.value)} /></Field>
        <label className="w-check"><input type="checkbox" checked={f.registrationOpen} onChange={e => set('registrationOpen', e.target.checked)} /><span>Allow online pre-registration on the public portal</span></label>
        {(f.status === 'completed' || camp?.summary) && (
          <div className="w-grid w-grid-2">
            <Field label="Completion summary (public)" error={errors.summary}><textarea value={f.summary} onChange={e => set('summary', e.target.value)} placeholder="e.g. Thank you to 64 donors from Islampura…" /></Field>
            <Field label="Units collected" error={errors.unitsCollected}><input type="number" min={0} value={f.unitsCollected} onChange={e => set('unitsCollected', e.target.value)} /></Field>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>{camp ? 'Save camp' : 'Create camp'}</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

interface Registration { id: number; donor_id: number; donor_code: string; full_name: string; blood_group: string; phone: string; city: string | null; area: string | null; attended: number; donated: number; source: string; registered_by_name: string | null; created_at: string; donor_status: string }

export function CampDetail({ id }: { id: number }) {
  const { can, toast } = useWelfare();
  const [data, setData] = useState<{ camp: Camp; registrations: Registration[] } | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [finding, setFinding] = useState(false);
  const [filter, setFilter] = useState('');
  const load = useCallback(() => api(`/api/welfare/camps/${id}`, { auth: true }).then(d => { setData(d); setError(''); }).catch(e => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const deskAllowed = can('welfare_register_donors') || can('welfare_manage_camps');

  async function mark(r: Registration, patch: { attended?: boolean; donated?: boolean }) {
    try { await api(`/api/welfare/camps/${id}/registrations/${r.id}`, { auth: true, method: 'PATCH', body: patch }); load(); }
    catch (e) { toast((e as Error).message, 'danger'); }
  }

  if (error) return <><a className="p-back" href="#/camps"><ArrowLeft size={16} /> Blood camps</a><Alert tone="danger">{error}</Alert></>;
  if (!data) return <Spinner />;
  const c = data.camp;
  const regs = data.registrations.filter(r => !filter || `${r.full_name} ${r.donor_code} ${r.phone} ${r.blood_group}`.toLowerCase().includes(filter.toLowerCase()));
  const counts = { total: data.registrations.length, attended: data.registrations.filter(r => r.attended).length, donated: data.registrations.filter(r => r.donated).length };

  return (
    <>
      <a className="p-back" href="#/camps"><ArrowLeft size={16} /> Blood camps</a>
      <div className="a-detail-head">
        <div className="p-camp-cal" aria-hidden="true"><span>{new Date(c.starts_at).toLocaleString('en', { month: 'short' }).toUpperCase()}</span><b>{new Date(c.starts_at).getDate()}</b></div>
        <div>
          <h2>{c.title}</h2>
          <div className="a-meta"><Badge tone={campTone(c.status)}>{campLabel[c.status]}</Badge><span>{fmtDate(c.starts_at, true)}</span><span>· {c.venue}{c.city ? `, ${c.city}` : ''}</span>{c.registration_open ? <Badge tone="info">Online registration open</Badge> : null}</div>
        </div>
        <div className="a-actions">
          {can('welfare_manage_camps') && <Button variant="ghost" className="w-btn-sm" onClick={() => setEditing(true)}><Pencil size={14} /> Edit camp</Button>}
          {deskAllowed && c.status !== 'cancelled' && <Button variant="ghost" className="w-btn-sm" onClick={() => setFinding(true)}><Search size={14} /> Add existing donor</Button>}
          {deskAllowed && c.status !== 'cancelled' && <Button className="w-btn-sm" onClick={() => setRegistering(true)}><UserRoundPlus size={14} /> Register new donor</Button>}
        </div>
      </div>
      <div className="a-stats" style={{ marginBottom: 16 }}>
        <div className="a-stat"><span className="a-stat-top">Registered<CalendarDays size={18} /></span><strong>{counts.total}</strong>{c.target_donors ? <small>target {c.target_donors}</small> : null}</div>
        <div className="a-stat"><span className="a-stat-top">Attended</span><strong>{counts.attended}</strong></div>
        <div className="a-stat is-blood"><span className="a-stat-top">Donated</span><strong>{counts.donated}</strong>{c.units_collected != null ? <small>{c.units_collected} units reported</small> : null}</div>
      </div>
      {c.description && <p style={{ color: 'var(--w-muted)' }}>{c.description}</p>}
      {c.summary && <div className="a-note" style={{ marginBottom: 14 }}><strong>Public summary</strong><div>{c.summary}</div></div>}

      <section className="a-panel">
        <header>
          <h2>Camp desk — registrations</h2>
          <input className="w-input" style={{ maxWidth: 260, minHeight: 38 }} placeholder="Filter by name, ID or phone" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter registrations" />
        </header>
        {regs.length === 0 ? <Empty title="No registrations yet">{deskAllowed ? 'Register donors as they arrive. Existing donors are detected automatically by phone or CNIC.' : ''}</Empty> : (
          <div className="a-table-wrap" style={{ border: 0, borderRadius: 0 }}>
            <table className="a-table">
              <thead><tr><th>Donor</th><th>Group</th><th>Phone</th><th>Registered</th><th>Attended</th><th>Donated</th></tr></thead>
              <tbody>
                {regs.map(r => (
                  <tr key={r.id}>
                    <td><a href={`#/donors/${r.donor_id}`}>{r.full_name}</a><span className="a-sub a-mono">{r.donor_code}{r.donor_status === 'pending_review' ? ' · needs review' : ''}</span></td>
                    <td><GroupBadge group={r.blood_group} size="sm" /></td>
                    <td className="a-mono">{r.phone}</td>
                    <td>{r.source === 'online' ? 'Online' : 'On site'}<span className="a-sub">{r.registered_by_name || ''}</span></td>
                    <td><input type="checkbox" aria-label={`${r.full_name} attended`} checked={!!r.attended} disabled={!deskAllowed} onChange={e => mark(r, { attended: e.target.checked })} style={{ width: 20, height: 20 }} /></td>
                    <td><input type="checkbox" aria-label={`${r.full_name} donated`} checked={!!r.donated} disabled={!deskAllowed} onChange={e => mark(r, { donated: e.target.checked })} style={{ width: 20, height: 20, accentColor: 'var(--w-blood)' }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="a-disclaimer" style={{ marginTop: 12 }}>Tick “Donated” only after the collecting blood bank has screened and bled the donor. This records the donation and updates the donor's last donation date.</p>

      {editing && <CampModal camp={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
      {registering && <DonorFormModal camps={[{ id: c.id, title: c.title }]} defaultCampId={c.id} onClose={() => setRegistering(false)} onSaved={() => { setRegistering(false); load(); }} />}
      {finding && <FindDonorModal campId={c.id} onClose={() => setFinding(false)} onAdded={() => { setFinding(false); load(); }} />}
    </>
  );
}

function FindDonorModal({ campId, onClose, onAdded }: { campId: number; onClose: () => void; onAdded: () => void }) {
  const { toast } = useWelfare();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Donor[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 3) { setRows(null); return; }
    const t = setTimeout(() => api(`/api/welfare/donors?status=all&q=${encodeURIComponent(q)}&pageSize=15`, { auth: true }).then(r => setRows(r.donors)).catch(() => setRows([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  async function add(d: Donor) {
    try {
      const r = await api(`/api/welfare/camps/${campId}/registrations`, { auth: true, body: { donorId: d.id, attended: true } });
      toast(r.alreadyRegistered ? `${d.donorCode} was already registered` : `${d.donorCode} registered at this camp`); onAdded();
    } catch (e) { toast((e as Error).message, 'danger'); }
  }
  return (
    <Modal title="Add an existing donor to this camp" onClose={onClose}>
      <Field label="Search by name, donor ID or phone"><input value={q} onChange={e => setQ(e.target.value)} autoFocus /></Field>
      <div style={{ marginTop: 12 }}>
        {rows === null ? <small style={{ color: 'var(--w-muted)' }}>Type at least 3 characters.</small> : rows.length === 0 ? <Empty title="No donors found" /> : (
          <ul className="a-list">{rows.map(d => (
            <li key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <GroupBadge group={d.bloodGroup} size="sm" />
              <span style={{ flex: 1 }}>{d.fullName}<span className="a-sub a-mono">{d.donorCode} · {d.phone} · {displayGroup(d.bloodGroup)}</span></span>
              <Button className="w-btn-sm" onClick={() => add(d)}>Add</Button>
            </li>
          ))}</ul>
        )}
      </div>
    </Modal>
  );
}
