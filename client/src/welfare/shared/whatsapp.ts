// WhatsApp hand-off for the public portal. After a request or registration is saved, WhatsApp
// opens with the details already typed: the WhatsApp app on phones, WhatsApp Web on computers.
// The person only has to press Send. The record is already stored in the database either way.

export const DEFAULT_WHATSAPP_NUMBER = '+923034099880';

export const isMobileDevice = () =>
  /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)); // iPadOS reports as Mac

export function whatsappLink(number: string | null | undefined, text: string): string {
  const digits = (number || DEFAULT_WHATSAPP_NUMBER).replace(/\D/g, '');
  const msg = encodeURIComponent(text);
  return isMobileDevice()
    ? `https://wa.me/${digits}?text=${msg}`
    : `https://web.whatsapp.com/send?phone=${digits}&text=${msg}`;
}

/**
 * Browsers only allow a new tab while handling the click, but the link is known only after the
 * server answers. So open a placeholder tab during the click and point it at WhatsApp later.
 * Returns null when the browser blocks it — the confirmation screen then shows a button instead.
 */
export function openPendingTab(): Window | null {
  try {
    const w = window.open('', '_blank');
    if (!w) return null;
    w.document.title = 'Opening WhatsApp…';
    w.document.body.innerHTML =
      '<p style="font:18px system-ui,sans-serif;padding:32px;color:#143a30">Opening WhatsApp…</p>';
    return w;
  } catch {
    return null;
  }
}

export function sendPendingTab(w: Window | null, link: string): boolean {
  if (!w || w.closed) return false;
  try {
    w.location.href = link;
    return true;
  } catch {
    return false;
  }
}

export const closePendingTab = (w: Window | null) => { try { w?.close(); } catch { /* ignore */ } };

const line = (label: string, v: string | null | undefined) => (v && String(v).trim() ? `${label}: ${String(v).trim()}` : null);

export function requestMessage(r: {
  reference: string; bloodGroup: string; urgency: string; unitsRequired: string; patientName: string; requesterName: string;
  hospital: string; city: string; area: string; requiredBy: string; reason: string; phone: string; remarks: string;
}): string {
  const site = window.location.origin;
  return [
    `${r.urgency === 'emergency' ? '🚨 EMERGENCY ' : ''}Blood request ${r.reference}`,
    line('Blood group', r.bloodGroup.replace('-', '−')),
    line('Urgency', r.urgency.charAt(0).toUpperCase() + r.urgency.slice(1)),
    line('Units needed', r.unitsRequired),
    line('Patient', r.patientName),
    line('Requester', r.requesterName),
    line('Contact', r.phone),
    line('Hospital / blood bank', r.hospital),
    line('Location', [r.area, r.city].filter(Boolean).join(', ')),
    line('Needed by', r.requiredBy.replace('T', ' ')),
    line('Reason', r.reason),
    line('Remarks', r.remarks),
    '',
    `Submitted on ${site}/blood/ — staff dashboard: ${site}/welfare/`
  ].filter(x => x !== null).join('\n');
}

export function donorMessage(d: {
  donorCode: string; fullName: string; bloodGroup: string; phone: string; city: string; area: string; consentContact: boolean; campTitle?: string;
}): string {
  return [
    `New blood donor registration ${d.donorCode}`,
    line('Name', d.fullName),
    line('Blood group', d.bloodGroup.replace('-', '−')),
    line('Mobile', d.phone),
    line('Location', [d.area, d.city].filter(Boolean).join(', ')),
    line('Blood camp', d.campTitle),
    `May be contacted for requests: ${d.consentContact ? 'Yes' : 'No'}`,
    '',
    `Registered on ${window.location.origin}/blood/`
  ].filter(x => x !== null).join('\n');
}
