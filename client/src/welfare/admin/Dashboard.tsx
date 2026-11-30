import React, { useEffect, useState } from 'react';
import { Activity, CalendarDays, CircleCheck, Droplet, HandHeart, Inbox, RefreshCw, Siren, Users, UserCheck, Hourglass } from 'lucide-react';
import { api } from '../shared/api.js';
import { BLOOD_GROUPS, displayGroup, timeAgo } from '../shared/constants.js';
import { Alert, Button, Empty, GroupBadge, Spinner, StatusBadge, UrgencyBadge, go } from '../shared/ui.js';
import { useWelfare } from './context.js';

interface Stats {
  donors: { total: number; available: number; pendingReview: number; newThisMonth: number };
  byGroup: Array<{ bloodGroup: string; total: number; available: number }>;
  requests: { pending: number; emergency: number; inProgress: number; fulfilled: number; total: number };
  donations: { completed: number; thisMonth: number };
  camps: { upcoming: number };
  openRequests: Array<{ id: number; reference: string; blood_group: string; urgency: string; status: string; city: string | null; hospital: string | null; created_at: string; units_required: number | null }>;
  generatedAt: string;
}

function Stat({ label, value, sub, icon, href, blood }: { label: string; value: number; sub?: string; icon: React.ReactNode; href?: string; blood?: boolean }) {
  const inner = (
    <>
      <span className="a-stat-top">{label}{icon}</span>
      <strong>{value.toLocaleString()}</strong>
      {sub && <small>{sub}</small>}
    </>
  );
  return href ? <a className={`a-stat${blood ? ' is-blood' : ''}`} href={href}>{inner}</a> : <div className={`a-stat${blood ? ' is-blood' : ''}`}>{inner}</div>;
}

export function GroupBars({ rows, onPick }: { rows: Array<{ bloodGroup: string; total: number; available: number }>; onPick?: (g: string) => void }) {
  const max = Math.max(1, ...rows.map(r => r.total));
  return (
    <>
      <div className="a-bars" role="list" aria-label="Donors by blood group">
        {BLOOD_GROUPS.map(g => {
          const r = rows.find(x => x.bloodGroup === g) || { total: 0, available: 0 };
          return (
            <button key={g} className="a-bar" role="listitem" onClick={() => onPick?.(g)} title={`Show ${displayGroup(g)} donors`}
              aria-label={`${displayGroup(g)}: ${r.total} registered, ${r.available} available`}>
              <GroupBadge group={g} size="sm" />
              <span className="a-track"><span className="a-fill" style={{ width: `${(r.total / max) * 100}%` }} /><span className="a-fill-2" style={{ width: `${(r.available / max) * 100}%` }} /></span>
              <span className="a-num"><b>{r.available}</b> / {r.total}</span>
            </button>
          );
        })}
      </div>
      <div className="a-legend"><span><i style={{ background: 'var(--w-blood)' }} />Available &amp; consented</span><span><i style={{ background: '#e2b3b5' }} />All registered</span></div>
    </>
  );
}

export function Dashboard() {
  const { can, me } = useWelfare();
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    api<Stats>('/api/welfare/stats', { auth: true }).then(x => { setS(x); setError(''); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(() => { load(); const t = window.setInterval(load, 60000); return () => window.clearInterval(t); }, []);

  if (error && !s) return <Alert tone="danger" title="Could not load the dashboard">{error}</Alert>;
  if (!s) return <Spinner />;
  const viewAll = can('welfare_view_all_requests');

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 22 }}>Assalam-o-Alaikum, {me.user.fullName.split(' ')[0]}</h2>
          <small style={{ color: 'var(--w-muted)' }}>Live figures from the welfare database · updated {timeAgo(s.generatedAt)}{viewAll ? '' : ' · request figures show requests assigned to you'}</small>
        </div>
        <Button variant="subtle" className="w-btn-sm" onClick={load} loading={loading}><RefreshCw size={15} /> Refresh</Button>
      </div>

      <div className="a-stats">
        <Stat label="Emergency requests" value={s.requests.emergency} sub="Open, marked emergency" icon={<Siren size={18} />} href="#/requests?urgency=emergency" blood />
        <Stat label="Pending requests" value={s.requests.pending} sub="New or under review" icon={<Inbox size={18} />} href="#/requests?view=open" />
        <Stat label="In progress" value={s.requests.inProgress} sub="Searching to scheduled" icon={<Activity size={18} />} href="#/requests?view=open" />
        <Stat label="Fulfilled requests" value={s.requests.fulfilled} sub={`of ${s.requests.total} total`} icon={<CircleCheck size={18} />} href="#/requests?view=closed" />
        <Stat label="Registered donors" value={s.donors.total} sub={`${s.donors.newThisMonth} new this month`} icon={<Users size={18} />} href={can('welfare_register_donors') || can('welfare_manage_donors') ? '#/donors' : undefined} />
        <Stat label="Available donors" value={s.donors.available} sub="Available and consented" icon={<UserCheck size={18} />} href={can('welfare_register_donors') || can('welfare_manage_donors') ? '#/donors?availability=available&consent=yes' : undefined} />
        <Stat label="Completed donations" value={s.donations.completed} sub={`${s.donations.thisMonth} this month`} icon={<HandHeart size={18} />} />
        <Stat label="Upcoming camps" value={s.camps.upcoming} icon={<CalendarDays size={18} />} href="#/camps" />
      </div>

      {s.donors.pendingReview > 0 && can('welfare_manage_donors') && (
        <div style={{ marginTop: 14 }}>
          <Alert tone="warning" title={`${s.donors.pendingReview} donor registration(s) need review`}>
            Possible duplicates were held back from the registry. <a href="#/donors?status=pending_review">Review and merge them</a>.
          </Alert>
        </div>
      )}

      <div className="a-two">
        <section className="a-panel">
          <header><h2><Hourglass size={18} /> Open requests</h2><a className="w-btn w-btn-ghost w-btn-sm" href="#/requests">All requests</a></header>
          {s.openRequests.length === 0
            ? <Empty icon={<Droplet size={34} />} title="No open requests">{viewAll ? 'New requests from annnmp.com appear here instantly.' : 'Requests assigned to you will appear here.'}</Empty>
            : (
              <div className="a-table-wrap" style={{ border: 0, borderRadius: 0 }}>
                <table className="a-table">
                  <thead><tr><th>Request</th><th>Group</th><th>Urgency</th><th>Status</th><th>Received</th></tr></thead>
                  <tbody>
                    {s.openRequests.map(r => (
                      <tr key={r.id} className={`is-click${r.urgency === 'emergency' ? ' is-emergency' : ''}`} onClick={() => go(`requests/${r.id}`)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') go(`requests/${r.id}`); }}>
                        <td><span className="a-mono">{r.reference}</span><span className="a-sub">{[r.hospital, r.city].filter(Boolean).join(' · ') || '—'}</span></td>
                        <td><GroupBadge group={r.blood_group} size="sm" /></td>
                        <td><UrgencyBadge urgency={r.urgency} /></td>
                        <td><StatusBadge status={r.status} /></td>
                        <td>{timeAgo(r.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
        <section className="a-panel">
          <header><h2><Droplet size={18} /> Donors by blood group</h2></header>
          <div className="a-panel-body">
            {s.donors.total === 0
              ? <Empty title="No donors registered yet">Donors who register on the website or at camps appear here.</Empty>
              : <GroupBars rows={s.byGroup} onPick={g => (can('welfare_register_donors') || can('welfare_manage_donors')) && go(`donors?bloodGroup=${encodeURIComponent(g)}`)} />}
          </div>
        </section>
      </div>
    </>
  );
}
