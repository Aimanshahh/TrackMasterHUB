const DAY_MS = 86_400_000;

export function getAmcStatus(expiryDate, trackingStatus = '', now = new Date()) {
  if (expiryDate === null || expiryDate === undefined || expiryDate === '') {
    return { label: 'Unknown', color: 'gray', daysRemaining: null, daysExpired: null, expiryDate: null };
  }

  const expiry = new Date(expiryDate);
  if (Number.isNaN(expiry.getTime()) || /^0{4}-0{2}-0{2}/.test(String(expiryDate))) {
    return { label: 'Unknown', color: 'gray', daysRemaining: null, daysExpired: null, expiryDate: null };
  }

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  expiry.setHours(0, 0, 0, 0);
  const daysExpired = Math.floor((today.getTime() - expiry.getTime()) / DAY_MS);
  const daysRemaining = Math.max(0, -daysExpired);
  const result = (label, color) => ({ label, color, daysRemaining, daysExpired: Math.max(0, daysExpired), expiryDate: expiry.toISOString() });

  if (daysExpired > 0) return result('Expired', 'red');
  if (['inactive', 'unknown', 'not_tracked'].includes(trackingStatus)) return result('Active (No Tracker)', 'orange');
  if (daysRemaining < 30) return result('Expiring Soon', 'yellow');
  return result('Active', 'green');
}

/** What the payment screens say about AMC money. "Unpaid" is used only once the cover has expired. */
export function getAmcPaymentView(amcPaid, expiryDate, now = new Date()) {
  const amc = getAmcStatus(expiryDate, '', now);
  const date = amc.expiryDate ? new Date(amc.expiryDate).toLocaleDateString('en-GB') : '';
  const detail = !date ? '' : amc.label === 'Expired' ? `Expired ${date}` : `Valid until ${date}`;

  if (amcPaid > 0) return { text: 'AMC paid', tone: 'green', detail };
  if (amc.label === 'Unknown') return { text: 'AMC expiry not set', tone: 'gray', detail: '' };
  if (amc.label === 'Expired') return { text: 'AMC unpaid', tone: 'red', detail };
  return { text: amc.label, tone: amc.label === 'Expiring Soon' ? 'amber' : 'green', detail };
}

export const amcToneColor = { green: 'var(--ok, #1a7f37)', gray: 'var(--muted, #6b7280)', red: 'var(--danger, #c62828)', amber: '#9a6700' };
