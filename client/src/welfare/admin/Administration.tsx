import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, ScrollText, ShieldCheck, Settings, Bell, Archive } from 'lucide-react';
import { api, ApiError } from '../shared/api.js';
import { fmtDate } from '../shared/constants.js';
import { Alert, Badge, Button, Empty, Field, Modal, Spinner } from '../shared/ui.js';
import { useWelfare } from './context.js';
import { Pager } from './Requests.js';

const ROLE_NAMES = ['Welfare Super Admin', 'Welfare Admin', 'Welfare Staff'];

// ======================================================================== Staff & permissions

interface StaffRow { id: number; username: string; full_name: string; email: string | null; phone: string | null; is_active: number; role_name: string; created_at: string }

export function StaffPage() {
  const { toast, me } = useWelfare();
  const [staff, setStaff] = useState<StaffRow[] | null>(null);
  const [roles, setRoles] = useState<{ roles: Array<{ id: number; name: string; description: string; permissions: string[] }>; permissions: Array<{ code: string; description: string }> } | null>(null);
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<StaffRow | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api('/api/welfare/staff', { auth: true }).then(r => setStaff(r.staff)).catch(e => setError(e.message));
    api('/api/welfare/roles', { auth: true }).then(setRoles).catch(e => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function patch(u: StaffRow, body: Record<string, unknown>, msg: string) {
    try { await api(`/api/welfare/staff/${u.id}`, { auth: true, method: 'PATCH', body }); toast(msg); load(); }
    catch (e) { toast((e as Error).message, 'danger'); }
  }
  async function toggle(roleId: number, perms: string[], code: string, on: boolean) {
    const next = on ? [...perms, code] : perms.filter(p => p !== code);
    try { await api(`/api/welfare/roles/${roleId}/permissions`, { auth: true, method: 'PUT', body: { permissions: next } }); toast('Permissions updated'); load(); }
    catch (e) { toast((e as Error).message, 'danger'); }
  }

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!staff || !roles) return <Spinner />;
  return (
    <>
      <section className="a-panel">
        <header><h2><ShieldCheck size={18} /> Welfare staff accounts</h2><Button className="w-btn-sm" onClick={() => setAdding(true)}><Plus size={15} /> Add staff member</Button></header>
        <div className="a-table-wrap" style={{ border: 0, borderRadius: 0 }}>
          <table className="a-table">
            <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {staff.map(u => {
                const welfareRole = ROLE_NAMES.includes(u.role_name);
                return (
                  <tr key={u.id}>
                    <td><strong>{u.full_name}</strong><span className="a-sub">{u.email || ''}</span></td>
                    <td className="a-mono">{u.username}</td>
                    <td>{welfareRole && u.id !== me.user.id
                      ? <select className="w-input" style={{ minHeight: 36, padding: '4px 8px', maxWidth: 220 }} value={u.role_name} aria-label={`Role of ${u.full_name}`} onChange={e => patch(u, { roleName: e.target.value }, 'Role updated')}>{ROLE_NAMES.map(r => <option key={r}>{r}</option>)}</select>
                      : <>{u.role_name}{!welfareRole && <span className="a-sub">Managed in pharmacy admin</span>}</>}</td>
                    <td>{u.is_active ? <Badge tone="success">Active</Badge> : <Badge>Deactivated</Badge>}</td>
                    <td>{welfareRole && u.id !== me.user.id && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <Button variant="ghost" className="w-btn-sm" onClick={() => setResetFor(u)}><KeyRound size={14} /> Reset password</Button>
                        <Button variant={u.is_active ? 'danger' : 'subtle'} className="w-btn-sm" onClick={() => patch(u, { isActive: !u.is_active }, u.is_active ? 'Account deactivated' : 'Account reactivated')}>{u.is_active ? 'Deactivate' : 'Reactivate'}</Button>
                      </div>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="a-panel" style={{ marginTop: 16 }}>
        <header><h2>Role permissions</h2><small style={{ color: 'var(--w-muted)' }}>Enforced on the server for every request</small></header>
        <div className="a-perm-grid">
          <table className="a-table">
            <thead><tr><th>Permission</th>{roles.roles.map(r => <th key={r.id}>{r.name.replace('Welfare ', '')}</th>)}</tr></thead>
            <tbody>
              {roles.permissions.map(p => (
                <tr key={p.code}>
                  <td>{p.description}<span className="a-sub a-mono">{p.code}</span></td>
                  {roles.roles.map(r => {
                    const on = r.permissions.includes(p.code);
                    const locked = p.code === 'welfare_access' || (r.name === 'Welfare Super Admin' && p.code === 'welfare_manage_settings');
                    return <td key={r.id}><input type="checkbox" style={{ width: 18, height: 18 }} checked={on} disabled={locked} aria-label={`${r.name}: ${p.description}`} onChange={e => toggle(r.id, r.permissions, p.code, e.target.checked)} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="a-panel-body" style={{ fontSize: 14, color: 'var(--w-muted)' }}>The pharmacy <b>Admin</b> account is the system Super Administrator and always has every welfare permission.</div>
      </section>

      {adding && <AddStaffModal onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
      {resetFor && <ResetPasswordModal user={resetFor} onClose={() => setResetFor(null)} />}
    </>
  );
}

function AddStaffModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useWelfare();
  const [f, setF] = useState({ fullName: '', username: '', email: '', phone: '', password: '', roleName: 'Welfare Staff' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF(p => ({ ...p, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api('/api/welfare/staff', { auth: true, body: f }); toast('Staff account created'); onSaved(); }
    catch (err) { setErrors((err as ApiError).fields); if (!Object.keys((err as ApiError).fields).length) toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="Add welfare staff member" onClose={onClose}>
      <form className="p-form" onSubmit={save}>
        <Field label="Full name" required error={errors.fullName}><input value={f.fullName} onChange={e => set('fullName', e.target.value)} /></Field>
        <div className="w-grid w-grid-2">
          <Field label="Username" required error={errors.username}><input value={f.username} onChange={e => set('username', e.target.value)} autoComplete="off" /></Field>
          <Field label="Role" required error={errors.roleName}><select value={f.roleName} onChange={e => set('roleName', e.target.value)}>{ROLE_NAMES.map(r => <option key={r}>{r}</option>)}</select></Field>
          <Field label="E-mail" error={errors.email} hint="Receives assignment alerts"><input type="email" value={f.email} onChange={e => set('email', e.target.value)} /></Field>
          <Field label="Phone" error={errors.phone}><input value={f.phone} onChange={e => set('phone', e.target.value)} /></Field>
        </div>
        <Field label="Initial password" required error={errors.password} hint="At least 10 characters with letters and numbers. Ask them to change it after first sign-in."><input type="password" value={f.password} onChange={e => set('password', e.target.value)} autoComplete="new-password" /></Field>
        <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>Create account</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: StaffRow; onClose: () => void }) {
  const { toast } = useWelfare();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Reset password — ${user.full_name}`} onClose={onClose}>
      <form className="p-form" onSubmit={async e => {
        e.preventDefault(); setBusy(true);
        try { await api(`/api/welfare/staff/${user.id}`, { auth: true, method: 'PATCH', body: { password: pw } }); toast('Password reset'); onClose(); }
        catch (x) { setErr((x as ApiError).fields.password || (x as Error).message); }
        finally { setBusy(false); }
      }}>
        <Field label="New password" error={err} hint="At least 10 characters with letters and numbers."><input type="password" value={pw} onChange={e => { setPw(e.target.value); setErr(''); }} autoComplete="new-password" /></Field>
        <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>Reset password</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

// ======================================================================== Settings

const EVENTS: Array<[string, string]> = [
  ['request_new', 'New blood requests'], ['request_emergency', 'Emergency requests'], ['donor_new', 'New donor registrations'],
  ['donor_confirmed', 'Donor confirmations'], ['request_pending', 'Pending-request reminders'], ['camp_upcoming', 'Upcoming blood camps'],
  ['request_status', 'Request status changes']
];

export function SettingsPage() {
  const { toast } = useWelfare();
  const [s, setS] = useState<Record<string, string> | null>(null);
  const [channels, setChannels] = useState<{ email: boolean; webhook: boolean; encryptionKeyConfigured: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [retention, setRetention] = useState<{ dryRun: boolean; requests: number } | null>(null);
  useEffect(() => { api('/api/welfare/settings', { auth: true }).then(r => { setS(r.settings); setChannels(r.channels); }).catch(e => toast(e.message, 'danger')); }, []);
  if (!s || !channels) return <Spinner />;
  const events = (s.email_events || '').split(',').filter(Boolean);
  const set = (k: string, v: string) => setS({ ...s, [k]: v });

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api('/api/welfare/settings', { auth: true, method: 'PUT', body: s }); toast('Settings saved'); }
    catch (err) { toast((err as Error).message, 'danger'); }
    finally { setBusy(false); }
  }
  async function runRetention(dryRun: boolean) {
    try { setRetention(await api('/api/welfare/retention/run', { auth: true, body: { dryRun } })); if (!dryRun) toast('Retention policy applied'); }
    catch (err) { toast((err as Error).message, 'danger'); }
  }

  return (
    <form className="a-stack" onSubmit={save}>
      <section className="a-panel">
        <header><h2><Bell size={18} /> Notifications</h2></header>
        <div className="a-panel-body p-form">
          <Alert tone={channels.email ? 'success' : 'warning'} title={channels.email ? 'E-mail delivery is configured' : 'E-mail delivery is not configured'}>
            {channels.email ? 'Alerts are e-mailed through the configured provider.' : 'In-dashboard notifications work now. To also send e-mail, set RESEND_API_KEY on the server (see docs/WELFARE_DEPLOYMENT.md).'}
            {channels.webhook ? ' A WhatsApp/SMS gateway webhook is configured.' : ''}
          </Alert>
          <Field label="Alert e-mail recipients" hint="Comma-separated. Alerts contain the reference, blood group, urgency and city only — never phone numbers or names."><input value={s.notify_emails} onChange={e => set('notify_emails', e.target.value)} placeholder="welfare@annnmp.com, coordinator@example.com" /></Field>
          <fieldset className="w-field"><legend>Send e-mail for</legend>
            <div className="w-grid w-grid-2" style={{ gap: 8 }}>
              {EVENTS.map(([k, l]) => <label key={k} className="w-check"><input type="checkbox" checked={events.includes(k)} onChange={e => set('email_events', (e.target.checked ? [...events, k] : events.filter(x => x !== k)).join(','))} /><span>{l}</span></label>)}
            </div>
          </fieldset>
          <div className="w-grid w-grid-2">
            <Field label="Remind about unreviewed requests after (hours)"><input type="number" min={1} max={168} value={s.pending_reminder_hours} onChange={e => set('pending_reminder_hours', e.target.value)} /></Field>
            <Field label="Public welfare helpline" hint="Shown on the public portal next to emergency guidance."><input value={s.emergency_helpline} onChange={e => set('emergency_helpline', e.target.value)} placeholder="e.g. 0345 4142863" /></Field>
          </div>
          <Field label="WhatsApp number for new requests and donor registrations" hint="After someone submits a request or registers, WhatsApp opens on their phone (or WhatsApp Web on a computer) with the details typed out to this number. They press Send."><input value={s.whatsapp_number || ''} onChange={e => set('whatsapp_number', e.target.value)} placeholder="+92 303 4099880" style={{ maxWidth: 320 }} /></Field>
        </div>
      </section>
      <section className="a-panel">
        <header><h2><Settings size={18} /> Matching</h2></header>
        <div className="a-panel-body">
          <Field label="Hide donors who donated within (days)" hint="Administrative hint only. Hospitals decide actual eligibility."><input type="number" min={0} max={365} value={s.donation_interval_days} onChange={e => set('donation_interval_days', e.target.value)} style={{ maxWidth: 200 }} /></Field>
        </div>
      </section>
      <section className="a-panel">
        <header><h2><Archive size={18} /> Data retention</h2></header>
        <div className="a-panel-body p-form">
          {!channels.encryptionKeyConfigured && <Alert tone="warning">WELFARE_DATA_KEY is not set; CNIC encryption is using a key derived from JWT_SECRET. Set a dedicated key before collecting CNICs (see deployment guide).</Alert>}
          <Field label="Anonymise requester details this many months after a request closes" hint="Runs automatically every day. Statistics are kept."><input type="number" min={3} max={120} value={s.request_retention_months} onChange={e => set('request_retention_months', e.target.value)} style={{ maxWidth: 200 }} /></Field>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Button type="button" variant="ghost" className="w-btn-sm" onClick={() => runRetention(true)}>Preview</Button>
            {retention?.dryRun && retention.requests > 0 && <Button type="button" variant="danger" className="w-btn-sm" onClick={() => runRetention(false)}>Anonymise {retention.requests} request(s) now</Button>}
            {retention && <span style={{ color: 'var(--w-muted)', fontSize: 14 }}>{retention.dryRun ? `${retention.requests} request(s) are past the retention period.` : `${retention.requests} request(s) anonymised.`}</span>}
          </div>
          <small style={{ color: 'var(--w-muted)' }}>Donor erasure requests are handled from the donor's record (Data erasure).</small>
        </div>
      </section>
      <div><Button type="submit" loading={busy}>Save settings</Button></div>
    </form>
  );
}

// ======================================================================== Audit

export function AuditPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ entries: any[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/api/welfare/audit?page=${page}`, { auth: true }).then(setData).catch(e => setError(e.message)); }, [page]);
  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Spinner />;
  return (
    <section className="a-panel">
      <header><h2><ScrollText size={18} /> Welfare audit log</h2><small style={{ color: 'var(--w-muted)' }}>Every change, sensitive view and export</small></header>
      {data.entries.length === 0 ? <Empty title="No audit entries yet" /> : (
        <div className="a-table-wrap" style={{ border: 0, borderRadius: 0 }}>
          <table className="a-table">
            <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Details</th><th>IP</th></tr></thead>
            <tbody>{data.entries.map(e => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.created_at, true)}</td>
                <td>{e.user_name || <span style={{ color: 'var(--w-faint)' }}>Public</span>}</td>
                <td><span className="a-mono">{e.action.replace(/^WELFARE_/, '')}</span></td>
                <td>{e.entity.replace(/^WELFARE_/, '').toLowerCase()} {e.entity_id || ''}</td>
                <td style={{ maxWidth: 340, fontSize: 13, color: 'var(--w-muted)', overflowWrap: 'anywhere' }}>{e.new_values ? e.new_values.slice(0, 200) : ''}</td>
                <td className="a-mono">{e.ip_address || ''}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="a-panel-body" style={{ paddingTop: 0 }}><Pager page={page} total={data.total} pageSize={data.pageSize} onPage={setPage} /></div>
    </section>
  );
}
