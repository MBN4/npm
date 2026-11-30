import { useEffect, useState } from 'react';
import { Download, Printer, RefreshCw, Lock } from 'lucide-react';
import { api, downloadFile } from '../shared/api.js';
import { displayGroup, fmtDate } from '../shared/constants.js';
import { Alert, Button, Empty, Spinner } from '../shared/ui.js';
import { useWelfare } from './context.js';
import { GroupBars } from './Dashboard.js';

type Row = Record<string, any>;
interface Report {
  from: string; to: string; generatedAt: string;
  donorsByGroup: Row[]; donorsByCity: Row[]; donorsByArea: Row[]; donorsBySource: Row[];
  requestsDaily: Row[]; requestsMonthly: Row[]; requestsByStatus: Row[]; requestsByGroup: Row[];
  responseTimes: Row[]; donations: Row[]; camps: Row[];
  totals: { requests: number; fulfilled: number; pending: number; donations: number; new_donors: number };
}

/** Single-series horizontal bar list: one hue, value printed as text, native tooltip on hover. */
function HBars({ rows, label = 'label', value = 'total', unit = '', format }: { rows: Row[]; label?: string; value?: string; unit?: string; format?: (r: Row) => string }) {
  if (!rows.length) return <Empty title="No data for this period" />;
  const max = Math.max(1, ...rows.map(r => Number(r[value]) || 0));
  return (
    <div className="a-bars" role="list">
      {rows.map((r, i) => (
        <div key={i} className="a-bar" role="listitem" style={{ gridTemplateColumns: 'minmax(90px, 32%) 1fr 64px', cursor: 'default' }} title={`${format ? format(r) : r[label]}: ${r[value]}${unit}`}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{format ? format(r) : r[label]}</span>
          <span className="a-track"><span className="a-fill-2" style={{ width: `${((Number(r[value]) || 0) / max) * 100}%`, background: 'var(--w-green)' }} /></span>
          <span className="a-num"><b>{r[value] ?? 0}</b>{unit}</span>
        </div>
      ))}
    </div>
  );
}

/** Columns over time for one measure (requests per day / month). */
function Columns({ rows: raw, from, to, value = 'total', label = 'label' }: { rows: Row[]; from: string; to: string; value?: string; label?: string }) {
  if (!raw.length) return <Empty title="No requests in this period" />;
  // One column per calendar day in the range, zero-filled, so gaps in demand stay visible.
  const byDay = new Map(raw.map(r => [r[label], r]));
  const rows: Row[] = [];
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z') && rows.length < 400; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    rows.push(byDay.get(k) || { [label]: k, [value]: 0, fulfilled: 0 });
  }
  const max = Math.max(1, ...rows.map(r => Number(r[value]) || 0));
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 140, borderBottom: '1px solid var(--w-line)', paddingTop: 16 }} role="img"
      aria-label={`Requests over time, peak ${max}`}>
      {rows.map((r, i) => (
        <div key={i} title={`${r[label]}: ${r[value]} request(s)${r.fulfilled != null ? `, ${r.fulfilled} fulfilled` : ''}`}
          style={{ flex: 1, minWidth: 3, height: `${Math.max(2, ((Number(r[value]) || 0) / max) * 100)}%`, background: 'var(--w-blood)', borderRadius: '4px 4px 0 0' }} />
      ))}
    </div>
  );
}

function Table({ head, rows }: { head: Array<[string, string]>; rows: Row[] }) {
  if (!rows.length) return null;
  return (
    <div className="a-table-wrap" style={{ marginTop: 12 }}>
      <table className="a-table">
        <thead><tr>{head.map(([, h]) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{head.map(([k]) => <td key={k}>{r[k] ?? '—'}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const EXPORTS: Array<{ type: string; label: string; pii?: boolean }> = [
  { type: 'donors_by_group', label: 'Donors by blood group' },
  { type: 'donors_by_location', label: 'Donors by location' },
  { type: 'requests_daily', label: 'Requests per day' },
  { type: 'requests_monthly', label: 'Requests per month' },
  { type: 'response_times', label: 'Response times' },
  { type: 'donations_monthly', label: 'Donations per month' },
  { type: 'camp_performance', label: 'Camp performance' },
  { type: 'donor_registry', label: 'Donor registry (personal data)', pii: true },
  { type: 'donation_history', label: 'Donation history (personal data)', pii: true },
  { type: 'requests_register', label: 'Requests register (personal data)', pii: true }
];

export function ReportsPage() {
  const { can, toast } = useWelfare();
  const today = new Date().toISOString().slice(0, 10);
  const [range, setRange] = useState({ from: new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10), to: today });
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [exp, setExp] = useState({ type: 'donors_by_group', format: 'xlsx' });
  const [busy, setBusy] = useState(false);
  const canView = can('welfare_view_reports');
  const load = () => {
    if (!canView) return;
    setR(null);
    api<Report>(`/api/welfare/reports?from=${range.from}&to=${range.to}`, { auth: true }).then(x => { setR(x); setError(''); }).catch(e => setError(e.message));
  };
  useEffect(load, [range.from, range.to]);
  const allowed = EXPORTS.filter(e => (e.pii ? can('welfare_export_pii') : canView));
  useEffect(() => { if (allowed.length && !allowed.some(a => a.type === exp.type)) setExp(x => ({ ...x, type: allowed[0].type })); }, [allowed.length]);

  async function doExport() {
    setBusy(true);
    try { await downloadFile(`/api/welfare/reports/export?type=${exp.type}&format=${exp.format}&from=${range.from}&to=${range.to}`, `${exp.type}.${exp.format}`); toast('Export downloaded'); }
    catch (e) { toast((e as Error).message, 'danger'); }
    finally { setBusy(false); }
  }

  return (
    <>
      <div className="a-print-head"><h2>Naveed Medical Welfare Association — Blood donation report</h2><div>{fmtDate(range.from)} to {fmtDate(range.to)} · generated {fmtDate(r?.generatedAt, true)}</div></div>
      <div className="a-toolbar a-noprint">
        <div className="w-field"><label htmlFor="rf">From</label><input id="rf" type="date" value={range.from} max={range.to} onChange={e => setRange({ ...range, from: e.target.value })} /></div>
        <div className="w-field"><label htmlFor="rt">To</label><input id="rt" type="date" value={range.to} min={range.from} max={today} onChange={e => setRange({ ...range, to: e.target.value })} /></div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[['30 days', 29], ['90 days', 89], ['12 months', 364]].map(([l, d]) => (
            <Button key={l as string} variant="subtle" className="w-btn-sm" onClick={() => setRange({ from: new Date(Date.now() - (d as number) * 86400000).toISOString().slice(0, 10), to: today })}>{l}</Button>
          ))}
          <Button variant="subtle" className="w-btn-sm" onClick={load}><RefreshCw size={14} /> Refresh</Button>
          {canView && <Button variant="ghost" className="w-btn-sm" onClick={() => window.print()}><Printer size={14} /> Print / save as PDF</Button>}
        </div>
      </div>

      {allowed.length > 0 && (
        <section className="a-panel a-noprint" style={{ marginBottom: 16 }}>
          <header><h2><Download size={18} /> Export</h2>{!can('welfare_export_pii') && <small style={{ color: 'var(--w-muted)', display: 'flex', gap: 5, alignItems: 'center' }}><Lock size={13} /> Personal-data exports need extra permission</small>}</header>
          <div className="a-panel-body a-toolbar" style={{ marginBottom: 0 }}>
            <div className="w-field is-search"><label htmlFor="et">Report</label><select id="et" value={exp.type} onChange={e => setExp({ ...exp, type: e.target.value })}>{allowed.map(a => <option key={a.type} value={a.type}>{a.label}</option>)}</select></div>
            <div className="w-field"><label htmlFor="ef">Format</label><select id="ef" value={exp.format} onChange={e => setExp({ ...exp, format: e.target.value })}><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV</option></select></div>
            <Button loading={busy} onClick={doExport}><Download size={15} /> Download</Button>
          </div>
          {EXPORTS.find(e => e.type === exp.type)?.pii && <div className="a-panel-body" style={{ paddingTop: 0 }}><Alert tone="warning">This file contains personal information. The export is recorded in the audit log — store it securely and delete it when no longer needed.</Alert></div>}
        </section>
      )}

      {!canView ? <Alert tone="info">Your role can export personal-data reports but not view analytics.</Alert> : error ? <Alert tone="danger">{error}</Alert> : !r ? <Spinner /> : (
        <>
          <div className="a-stats">
            <div className="a-stat"><span className="a-stat-top">Requests</span><strong>{r.totals.requests}</strong><small>in period</small></div>
            <div className="a-stat"><span className="a-stat-top">Fulfilled</span><strong>{r.totals.fulfilled}</strong><small>{r.totals.requests ? Math.round((r.totals.fulfilled / r.totals.requests) * 100) : 0}% of requests</small></div>
            <div className="a-stat"><span className="a-stat-top">Still open</span><strong>{r.totals.pending}</strong></div>
            <div className="a-stat is-blood"><span className="a-stat-top">Donations</span><strong>{r.totals.donations}</strong></div>
            <div className="a-stat"><span className="a-stat-top">New donors</span><strong>{r.totals.new_donors}</strong></div>
          </div>

          <div className="a-two">
            <section className="a-panel"><header><h2>Requests per day</h2></header><div className="a-panel-body">
              <Columns rows={r.requestsDaily} from={r.from} to={r.to} />
              <small style={{ color: 'var(--w-muted)' }}>Hover a column for the day's count · {fmtDate(r.from)} → {fmtDate(r.to)}</small>
              <Table head={[['label', 'Month'], ['total', 'Requests'], ['fulfilled', 'Fulfilled'], ['emergency', 'Emergency']]} rows={r.requestsMonthly} />
            </div></section>
            <section className="a-panel"><header><h2>Donor distribution by blood group</h2></header><div className="a-panel-body">
              <GroupBars rows={r.donorsByGroup.map(x => ({ bloodGroup: x.label, total: x.total, available: x.available }))} />
            </div></section>
          </div>

          <div className="a-two">
            <section className="a-panel"><header><h2>Requests by status</h2></header><div className="a-panel-body"><HBars rows={r.requestsByStatus} /></div></section>
            <section className="a-panel"><header><h2>Requests by blood group</h2></header><div className="a-panel-body">
              <HBars rows={r.requestsByGroup} format={x => displayGroup(x.label)} />
              <Table head={[['label', 'Group'], ['total', 'Requests'], ['fulfilled', 'Fulfilled']]} rows={r.requestsByGroup.map(x => ({ ...x, label: displayGroup(x.label) }))} />
            </div></section>
          </div>

          <div className="a-two">
            <section className="a-panel"><header><h2>Donors by city</h2></header><div className="a-panel-body"><HBars rows={r.donorsByCity} /></div></section>
            <section className="a-panel"><header><h2>Top donor areas</h2></header><div className="a-panel-body"><HBars rows={r.donorsByArea.slice(0, 12)} format={x => `${x.label} (${x.city})`} /></div></section>
          </div>

          <div className="a-two">
            <section className="a-panel"><header><h2>Request response times</h2></header><div className="a-panel-body">
              {r.responseTimes.length === 0 ? <Empty title="No reviewed requests in this period" /> :
                <Table head={[['label', 'Urgency'], ['total', 'Requests'], ['avg_first_response_min', 'Avg. first response (min)'], ['avg_hours_to_fulfil', 'Avg. hours to fulfil']]} rows={r.responseTimes} />}
            </div></section>
            <section className="a-panel"><header><h2>Donation history</h2></header><div className="a-panel-body">
              <HBars rows={r.donations} />
              <Table head={[['label', 'Month'], ['total', 'Donations'], ['units', 'Units'], ['at_camps', 'At camps'], ['for_requests', 'For requests']]} rows={r.donations} />
            </div></section>
          </div>

          <section className="a-panel" style={{ marginTop: 16 }}><header><h2>Camp performance</h2></header><div className="a-panel-body">
            {r.camps.length === 0 ? <Empty title="No camps in this period" /> :
              <Table head={[['label', 'Camp'], ['venue', 'Venue'], ['date', 'Date'], ['status', 'Status'], ['target_donors', 'Target'], ['registrations', 'Registered'], ['attended', 'Attended'], ['donations', 'Donations'], ['new_donors', 'New donors']]}
                rows={r.camps.map(c => ({ ...c, date: fmtDate(c.starts_at) }))} />}
          </div></section>
          <section className="a-panel" style={{ marginTop: 16 }}><header><h2>Registration sources</h2></header><div className="a-panel-body">
            <HBars rows={r.donorsBySource} format={x => ({ website: 'Website', camp: 'Blood camp', staff: 'Welfare desk', phone: 'Phone' } as Record<string, string>)[x.label] || x.label} />
          </div></section>
        </>
      )}
    </>
  );
}

