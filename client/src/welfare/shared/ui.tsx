import React, { useEffect, useId, useState } from 'react';
import { CircleCheck, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { BLOOD_GROUPS, COUNTRY_CODES, displayGroup, STATUS_LABELS, STATUS_TONE } from './constants.js';

export function Field({ label, hint, error, required, children, id }: {
  label: string; hint?: React.ReactNode; error?: string; required?: boolean; children: React.ReactElement<any>; id?: string;
}) {
  const auto = useId();
  const fid = id || auto;
  const child = React.cloneElement(children, {
    id: fid,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${fid}-err` : hint ? `${fid}-hint` : undefined
  });
  return (
    <div className={`w-field${error ? ' has-error' : ''}`}>
      <label htmlFor={fid}>{label}{required && <span className="w-req" aria-hidden="true"> *</span>}</label>
      {child}
      {hint && !error && <small id={`${fid}-hint`} className="w-hint">{hint}</small>}
      {error && <small id={`${fid}-err`} className="w-error" role="alert">{error}</small>}
    </div>
  );
}

export function Button({ variant = 'primary', loading, children, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'blood' | 'ghost' | 'subtle' | 'danger'; loading?: boolean;
}) {
  return (
    <button {...rest} className={`w-btn w-btn-${variant} ${className}`} disabled={rest.disabled || loading} aria-busy={loading || undefined}>
      {loading && <LoaderCircle className="w-spin" size={16} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div className="w-loading" role="status"><LoaderCircle className="w-spin" size={22} aria-hidden="true" /><span>{label}</span></div>;
}

export function Alert({ tone = 'info', title, children, onClose }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title?: string; children?: React.ReactNode; onClose?: () => void }) {
  const Icon = tone === 'success' ? CircleCheck : tone === 'info' ? Info : TriangleAlert;
  return (
    <div className={`w-alert w-alert-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden="true" />
      <div>{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
      {onClose && <button className="w-icon-btn" onClick={onClose} aria-label="Dismiss"><X size={16} /></button>}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: React.ReactNode; title: string; children?: React.ReactNode }) {
  return <div className="w-empty">{icon}<strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function GroupBadge({ group, size = 'md' }: { group: string; size?: 'sm' | 'md' | 'lg' }) {
  return <span className={`w-group w-group-${size}`} aria-label={`Blood group ${displayGroup(group)}`}>{displayGroup(group)}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`w-badge w-tone-${STATUS_TONE[status] || 'neutral'}`}>{STATUS_LABELS[status] || status}</span>;
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'info' | 'progress' | 'success' | 'danger' | 'warning' | 'blood'; children: React.ReactNode }) {
  return <span className={`w-badge w-tone-${tone}`}>{children}</span>;
}

export function UrgencyBadge({ urgency }: { urgency: string }) {
  const tone = urgency === 'emergency' ? 'blood' : urgency === 'urgent' ? 'warning' : 'neutral';
  return <span className={`w-badge w-tone-${tone}${urgency === 'emergency' ? ' w-pulse' : ''}`}>{urgency === 'emergency' ? 'Emergency' : urgency === 'urgent' ? 'Urgent' : 'Routine'}</span>;
}

/** Large, tap-friendly blood group picker (radio group). */
export function BloodGroupPicker({ value, onChange, error, name = 'bloodGroup', label = 'Blood group' }: {
  value: string; onChange: (v: string) => void; error?: string; name?: string; label?: string;
}) {
  const id = useId();
  return (
    <fieldset className={`w-field w-groups-field${error ? ' has-error' : ''}`} aria-describedby={error ? `${id}-err` : undefined}>
      <legend>{label}<span className="w-req" aria-hidden="true"> *</span></legend>
      <div className="w-groups" role="radiogroup" aria-label={label}>
        {BLOOD_GROUPS.map(g => (
          <label key={g} className={`w-group-opt${value === g ? ' is-on' : ''}`}>
            <input type="radio" name={name} value={g} checked={value === g} onChange={() => onChange(g)} />
            <span>{displayGroup(g)}</span>
          </label>
        ))}
      </div>
      {error && <small id={`${id}-err`} className="w-error" role="alert">{error}</small>}
    </fieldset>
  );
}

export function PhoneInput({ label, value, onChange, code, onCodeChange, error, required, hint, autoFocus }: {
  label: string; value: string; onChange: (v: string) => void; code: string; onCodeChange: (v: string) => void;
  error?: string; required?: boolean; hint?: string; autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className={`w-field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>{label}{required && <span className="w-req" aria-hidden="true"> *</span>}</label>
      <div className="w-phone">
        <select aria-label="Country code" value={code} onChange={e => onCodeChange(e.target.value)}>
          {COUNTRY_CODES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
        </select>
        <input id={id} type="tel" inputMode="tel" autoComplete="tel-national" placeholder={code === '92' ? '0300 1234567' : 'Phone number'}
          value={value} onChange={e => onChange(e.target.value)} required={required} autoFocus={autoFocus}
          aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined} maxLength={20} />
      </div>
      {hint && !error && <small id={`${id}-hint`} className="w-hint">{hint}</small>}
      {error && <small id={`${id}-err`} className="w-error" role="alert">{error}</small>}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="w-modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`w-modal${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button className="w-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        <div className="w-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function CopyCode({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="w-code">
      <span className="w-code-label">{label}</span>
      <strong>{value}</strong>
      <button type="button" className="w-btn w-btn-subtle w-btn-sm" onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ }
      }}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** Simple hash router: "#/donors/12?x=1" -> { path: ['donors','12'], query } */
export function useHashRoute() {
  const parse = () => {
    const raw = window.location.hash.replace(/^#\/?/, '');
    const [p, q] = raw.split('?');
    return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q || '') };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (path: string) => { window.location.hash = path.startsWith('#') ? path : `#/${path.replace(/^\//, '')}`; };
