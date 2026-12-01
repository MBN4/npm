import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, ChartColumn, Inbox, LayoutDashboard, LogOut, Menu, ScrollText, Settings, ShieldCheck, Tent, Users, UserRoundPlus, ExternalLink
} from 'lucide-react';
import { api, ApiError, setUnauthorizedHandler, tokenStore } from '../shared/api.js';
import { timeAgo } from '../shared/constants.js';
import { Alert, Button, Field, Spinner, useHashRoute } from '../shared/ui.js';
import { Ctx, Me, WelfareCtx } from './context.js';
import { Dashboard } from './Dashboard.js';
import { RequestsPage, RequestDetail } from './Requests.js';
import { DonorsPage, DonorDetail } from './Donors.js';
import { CampsPage, CampDetail } from './Camps.js';
import { ReportsPage } from './Reports.js';
import { StaffPage, SettingsPage, AuditPage } from './Administration.js';

function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = await api<{ token: string }>('/api/auth/login', { body: { username, password } });
      tokenStore.set(res.token);
      try {
        await api('/api/welfare/me', { auth: true });
      } catch (err) {
        tokenStore.set(null);
        throw (err as ApiError).status === 403 ? new Error('This account does not have access to the welfare dashboard.') : err;
      }
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }
  return (
    <div className="a-login">
      <form className="a-login-card" onSubmit={submit}>
        <a className="p-brand" href="/blood/"><i aria-hidden="true">✚</i><span>Naveed Medical <strong>Welfare</strong><small>Blood donation coordination</small></span></a>
        <h1>Staff sign in</h1>
        <p>Restricted to authorised welfare staff. All activity is logged.</p>
        <div className="p-form" style={{ marginTop: 16 }}>
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Username"><input value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" required autoFocus /></Field>
          <Field label="Password"><input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          <Button type="submit" loading={busy}>Sign in</Button>
          <a href="/blood/" style={{ fontSize: 14 }}>← Back to the public Blood Donor Portal</a>
        </div>
      </form>
    </div>
  );
}

interface Notification { id: number; event: string; title: string; body: string | null; severity: string; entity: string | null; entity_id: number | null; created_at: string; is_read: number }

function Notifications({ onClose, onChange }: { onClose: () => void; onChange: () => void }) {
  const [items, setItems] = useState<Notification[] | null>(null);
  const load = useCallback(() => api<{ notifications: Notification[] }>('/api/welfare/notifications', { auth: true }).then(r => setItems(r.notifications)).catch(() => setItems([])), []);
  useEffect(() => { load(); }, [load]);
  async function markAll() { await api('/api/welfare/notifications/read', { auth: true, body: {} }); load(); onChange(); }
  async function open(n: Notification) {
    if (!n.is_read) await api('/api/welfare/notifications/read', { auth: true, body: { ids: [n.id] } }).catch(() => undefined);
    onChange(); onClose();
    if (n.entity && n.entity_id) window.location.hash = `#/${n.entity}s/${n.entity_id}`;
  }
  return (
    <div className="a-pop" role="dialog" aria-label="Notifications">
      <header><strong>Notifications</strong><button className="w-btn w-btn-subtle w-btn-sm" onClick={markAll}>Mark all read</button></header>
      {!items ? <Spinner /> : items.length === 0 ? <div className="w-empty"><strong>All caught up</strong><p>New requests, donor registrations and reminders appear here.</p></div> :
        items.map(n => (
          <a key={n.id} href={n.entity && n.entity_id ? `#/${n.entity}s/${n.entity_id}` : '#/'} className={`a-notif${n.is_read ? '' : ' is-unread'}`} onClick={e => { e.preventDefault(); open(n); }}>
            <span className={`a-sev is-${n.severity}`} aria-hidden="true" />
            <span><b>{n.title}</b>{n.body && <small style={{ display: 'block' }}>{n.body}</small>}<small>{timeAgo(n.created_at)}</small></span>
          </a>
        ))}
    </div>
  );
}

export function AdminApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [checking, setChecking] = useState(true);
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const [unread, setUnread] = useState(0);
  const [pending, setPending] = useState(0);
  const [toastMsg, setToast] = useState<{ msg: string; tone: 'success' | 'danger' | 'info' } | null>(null);
  const { path, query } = useHashRoute();
  const toastTimer = useRef<number | undefined>(undefined);

  const loadMe = useCallback(async () => {
    if (!tokenStore.get()) {
      // Opened from the pharmacy admin panel (same site): reuse that sign-in once. The server
      // still checks the welfare permission, so a pharmacy user without it sees the login screen.
      let pharmacyToken: string | null = null;
      try { pharmacyToken = localStorage.getItem('nmp_token'); } catch { /* storage blocked */ }
      if (pharmacyToken && new URLSearchParams(window.location.search).get('from') === 'pharmacy') {
        tokenStore.set(pharmacyToken);
        try {
          setMe(await api<Me>('/api/welfare/me', { auth: true }));
          window.history.replaceState(null, '', '/welfare/' + window.location.hash);
          setChecking(false); return;
        }
        catch { tokenStore.set(null); }
      }
      setMe(null); setChecking(false); return;
    }
    try { setMe(await api<Me>('/api/welfare/me', { auth: true })); }
    catch { tokenStore.set(null); setMe(null); }
    finally { setChecking(false); }
  }, []);

  useEffect(() => { setUnauthorizedHandler(() => setMe(null)); loadMe(); }, [loadMe]);

  const refreshBadges = useCallback(() => {
    if (!tokenStore.get()) return;
    api<{ unread: number }>('/api/welfare/notifications', { auth: true }).then(r => setUnread(r.unread)).catch(() => undefined);
    api<any>('/api/welfare/stats', { auth: true }).then(r => setPending(r.requests.pending + r.requests.emergency)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!me) return;
    refreshBadges();
    const t = window.setInterval(refreshBadges, 30000);
    return () => window.clearInterval(t);
  }, [me, refreshBadges]);

  useEffect(() => { setMenu(false); setBell(false); window.scrollTo(0, 0); }, [path.join('/')]);
  useEffect(() => {
    const names: Record<string, string> = { requests: 'Blood requests', donors: 'Donor registry', camps: 'Blood camps', reports: 'Reports', staff: 'Staff', settings: 'Settings', audit: 'Audit log' };
    document.title = `${names[path[0]] || 'Dashboard'} | NMWA Welfare`;
  }, [path.join('/')]);

  const ctx = useMemo<WelfareCtx | null>(() => me && ({
    me,
    can: (p: string) => me.permissions.includes(p),
    toast: (msg, tone = 'success') => {
      setToast({ msg, tone });
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 4000);
    },
    refreshBadges
  }), [me, refreshBadges]);

  if (checking) return <Spinner label="Checking your session…" />;
  if (!me || !ctx) return <Login onDone={loadMe} />;

  const page = path[0] || 'dashboard';
  const can = ctx.can;
  const nav: Array<{ key: string; label: string; icon: React.ReactNode; show: boolean; count?: number }> = [
    { key: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} />, show: true },
    { key: 'requests', label: 'Blood requests', icon: <Inbox size={18} />, show: true, count: pending },
    { key: 'donors', label: 'Donor registry', icon: <Users size={18} />, show: can('welfare_manage_donors') || can('welfare_register_donors') },
    { key: 'camps', label: 'Blood camps', icon: <Tent size={18} />, show: true },
    { key: 'reports', label: 'Reports', icon: <ChartColumn size={18} />, show: can('welfare_view_reports') || can('welfare_export_pii') }
  ];
  const adminNav = [
    { key: 'staff', label: 'Staff & permissions', icon: <ShieldCheck size={18} />, show: can('welfare_manage_settings') },
    { key: 'settings', label: 'Settings', icon: <Settings size={18} />, show: can('welfare_manage_settings') },
    { key: 'audit', label: 'Audit log', icon: <ScrollText size={18} />, show: can('welfare_view_audit') }
  ].filter(n => n.show);

  const titles: Record<string, string> = {
    dashboard: 'Dashboard', requests: path[1] ? 'Blood request' : 'Blood requests', donors: path[1] ? 'Donor record' : 'Donor registry',
    camps: path[1] ? 'Blood camp' : 'Blood camps', reports: 'Reports & analytics', staff: 'Staff & permissions', settings: 'Settings', audit: 'Audit log'
  };

  let content: React.ReactNode;
  const id = Number(path[1]);
  switch (page) {
    case 'dashboard': content = <Dashboard />; break;
    case 'requests': content = path[1] ? <RequestDetail id={id} /> : <RequestsPage query={query} />; break;
    case 'donors': content = path[1] ? <DonorDetail id={id} /> : <DonorsPage query={query} />; break;
    case 'camps': content = path[1] ? <CampDetail id={id} /> : <CampsPage />; break;
    case 'reports': content = <ReportsPage />; break;
    case 'staff': content = <StaffPage />; break;
    case 'settings': content = <SettingsPage />; break;
    case 'audit': content = <AuditPage />; break;
    default: content = <Alert tone="warning">Page not found.</Alert>;
  }

  async function logout() {
    tokenStore.set(null);
    setMe(null);
  }

  return (
    <Ctx.Provider value={ctx}>
      <div className="a-shell">
        {menu && <div className="a-scrim" onClick={() => setMenu(false)} />}
        <aside className={`a-side${menu ? ' is-open' : ''}`} aria-label="Welfare navigation">
          <a className="p-brand" href="#/"><i aria-hidden="true">✚</i><span>Naveed Medical <strong>Welfare</strong><small>Blood donation coordination</small></span></a>
          <nav className="a-nav">
            {nav.filter(n => n.show).map(n => (
              <a key={n.key} href={`#/${n.key === 'dashboard' ? '' : n.key}`} aria-current={page === n.key ? 'page' : undefined}>
                {n.icon}{n.label}{n.count ? <span className="a-count" aria-label={`${n.count} pending`}>{n.count}</span> : null}
              </a>
            ))}
            {(can('welfare_register_donors') || can('welfare_manage_donors')) && (
              <a href="#/donors?new=1"><UserRoundPlus size={18} />Register donor</a>
            )}
            {adminNav.length > 0 && <div className="a-nav-label">Administration</div>}
            {adminNav.map(n => <a key={n.key} href={`#/${n.key}`} aria-current={page === n.key ? 'page' : undefined}>{n.icon}{n.label}</a>)}
            <div className="a-nav-label">Public site</div>
            <a href="/blood/" target="_blank" rel="noopener"><ExternalLink size={18} />Blood Donor Portal</a>
          </nav>
          <div className="a-side-foot">
            <b>{me.user.fullName}</b>{me.user.roleName}
            <div><button className="w-btn w-btn-ghost w-btn-sm" onClick={logout}><LogOut size={15} /> Sign out</button></div>
          </div>
        </aside>
        <div className="a-main">
          <header className="a-top">
            <button className="w-icon-btn a-menu-btn" onClick={() => setMenu(true)} aria-label="Open menu"><Menu size={20} /></button>
            <h1>{titles[page] || 'Welfare'}</h1>
            <button className="w-icon-btn a-bell" onClick={() => setBell(!bell)} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={bell}>
              <Bell size={20} />{unread > 0 && <span className="a-dot">{unread > 99 ? '99+' : unread}</span>}
            </button>
            {bell && <Notifications onClose={() => setBell(false)} onChange={refreshBadges} />}
          </header>
          <main className="a-content" id="main">
            {toastMsg && <div style={{ position: 'fixed', bottom: 18, right: 18, zIndex: 60, maxWidth: 420 }}><Alert tone={toastMsg.tone} onClose={() => setToast(null)}>{toastMsg.msg}</Alert></div>}
            {content}
          </main>
        </div>
      </div>
    </Ctx.Provider>
  );
}

