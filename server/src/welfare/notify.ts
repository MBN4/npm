// Welfare notifications: always stored for the dashboard bell; optionally e-mailed
// (Resend HTTP API) and/or posted to a webhook (for an authorised WhatsApp/SMS gateway).
// Outbound messages never contain phone numbers, CNIC, addresses or names - only the
// reference, blood group, urgency and city, plus a link to the private dashboard.
import type Database from 'better-sqlite3';

export type WelfareEvent =
  | 'request_new' | 'request_emergency' | 'donor_new' | 'donor_confirmed'
  | 'request_pending' | 'camp_upcoming' | 'request_status' | 'donor_duplicate' | 'request_assigned';

export interface NotifyInput {
  event: WelfareEvent;
  title: string;
  body?: string;
  severity?: 'info' | 'warning' | 'critical';
  entity?: 'request' | 'donor' | 'camp';
  entityId?: number;
  targetUserId?: number | null;
}

export function getSetting(db: Database.Database, key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM welfare_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

export function notify(db: Database.Database, n: NotifyInput): number {
  const r = db.prepare(`
    INSERT INTO welfare_notifications (event, title, body, severity, entity, entity_id, target_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(n.event, n.title, n.body ?? null, n.severity ?? 'info', n.entity ?? null, n.entityId ?? null, n.targetUserId ?? null);
  const id = Number(r.lastInsertRowid);
  // Fire and forget: a slow mail provider must never block a public form submission.
  void dispatchExternal(db, id, n).catch(err => {
    console.error('[welfare] notification dispatch failed:', err?.message || err);
  });
  return id;
}

async function dispatchExternal(db: Database.Database, id: number, n: NotifyInput): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  const results: string[] = [];
  const emailEvents = getSetting(db, 'email_events').split(',').map(s => s.trim());
  let recipients = getSetting(db, 'notify_emails').split(',').map(s => s.trim()).filter(Boolean);
  if (n.targetUserId) {
    const u = db.prepare('SELECT email FROM users WHERE id = ? AND is_active = 1').get(n.targetUserId) as { email?: string } | undefined;
    recipients = u?.email ? [u.email] : [];
  }
  const siteUrl = (process.env.WELFARE_PUBLIC_URL || 'https://annnmp.com').replace(/\/$/, '');
  const link = n.entity && n.entityId ? `${siteUrl}/welfare/#/${n.entity}s/${n.entityId}` : `${siteUrl}/welfare/`;

  if (process.env.RESEND_API_KEY && recipients.length && emailEvents.includes(n.event === 'donor_duplicate' ? 'donor_new' : n.event)) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.WELFARE_EMAIL_FROM || 'NMWA Blood Portal <welfare@annnmp.com>',
        to: recipients,
        subject: `[NMWA] ${n.title}`,
        text: `${n.title}\n\n${n.body || ''}\n\nOpen the welfare dashboard: ${link}\n\n— Naveed Medical Welfare Association`
      })
    });
    results.push(res.ok ? 'email:sent' : `email:failed ${res.status}`);
  } else {
    results.push('email:skipped');
  }

  if (process.env.WELFARE_WEBHOOK_URL) {
    const res = await fetch(process.env.WELFARE_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.WELFARE_WEBHOOK_SECRET ? { 'X-Welfare-Secret': process.env.WELFARE_WEBHOOK_SECRET } : {})
      },
      body: JSON.stringify({ event: n.event, title: n.title, body: n.body, severity: n.severity, link })
    });
    results.push(res.ok ? 'webhook:sent' : `webhook:failed ${res.status}`);
  }
  db.prepare('UPDATE welfare_notifications SET email_status = ? WHERE id = ?').run(results.join(' '), id);
}

/** Periodic reminders: requests left in "New" too long, and camps starting within 48 hours. */
export function runWelfareReminders(db: Database.Database): { pending: number; camps: number } {
  const hours = Math.max(1, Number(getSetting(db, 'pending_reminder_hours', '6')) || 6);
  const stale = db.prepare(`
    SELECT id, reference, blood_group, urgency, city FROM welfare_requests
    WHERE status = 'new' AND reminder_sent_at IS NULL
      AND created_at <= datetime('now', ?)
  `).all(`-${hours} hours`) as Array<{ id: number; reference: string; blood_group: string; urgency: string; city: string | null }>;
  for (const r of stale) {
    notify(db, {
      event: 'request_pending',
      title: `Request ${r.reference} (${r.blood_group}) is still waiting for review`,
      body: `No one has reviewed this ${r.urgency} request in over ${hours} hours.${r.city ? ' City: ' + r.city + '.' : ''}`,
      severity: r.urgency === 'emergency' ? 'critical' : 'warning',
      entity: 'request',
      entityId: r.id
    });
    db.prepare('UPDATE welfare_requests SET reminder_sent_at = CURRENT_TIMESTAMP WHERE id = ?').run(r.id);
  }

  const camps = db.prepare(`
    SELECT id, title, venue, starts_at FROM welfare_camps
    WHERE status = 'upcoming' AND reminder_sent_at IS NULL
      AND datetime(starts_at) <= datetime('now', '+48 hours') AND datetime(starts_at) >= datetime('now')
  `).all() as Array<{ id: number; title: string; venue: string; starts_at: string }>;
  for (const c of camps) {
    notify(db, {
      event: 'camp_upcoming',
      title: `Blood camp "${c.title}" starts soon`,
      body: `${c.venue} · ${c.starts_at.replace('T', ' ')}`,
      entity: 'camp',
      entityId: c.id
    });
    db.prepare('UPDATE welfare_camps SET reminder_sent_at = CURRENT_TIMESTAMP WHERE id = ?').run(c.id);
  }
  return { pending: stale.length, camps: camps.length };
}
