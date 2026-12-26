/** Shared operational reference values for the operations workspace. */

export const JOB_STATUS_OPTIONS = [
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

export const COMPLAINT_STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'waiting_customer', label: 'Waiting for customer' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
  { value: 'pending_redo', label: 'Pending REDO scheduling' },
  { value: 'redo_scheduled', label: 'REDO scheduled' },
  { value: 'redo_in_progress', label: 'REDO in progress' },
  { value: 'redo_review', label: 'REDO report to review' },
];

/** The statuses Operations may set by hand; resolving and REDO have their own buttons. */
export const COMPLAINT_MANUAL_STATUSES = COMPLAINT_STATUS_OPTIONS.filter((option) => ['open', 'assigned', 'in_progress', 'waiting_customer', 'closed'].includes(option.value));

export const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

export const COMPLAINT_CATEGORIES = ['Installation', 'Device', 'Tracking', 'Billing', 'Service', 'Other'];

export const STOCK_STATUS_OPTIONS = [
  { value: 'in_stock', label: 'In stock' },
  { value: 'assigned', label: 'With technician' },
  { value: 'out_of_service', label: 'Out of service' },
];

export function statusTone(status) {
  if (['completed', 'resolved', 'closed'].includes(status)) return 'done';
  if (['in_progress', 'scheduled', 'waiting_customer', 'redo_scheduled', 'redo_in_progress', 'pending_scheduling'].includes(status)) return 'active';
  if (['cancelled', 'out_of_service'].includes(status)) return 'muted';
  if (['assigned', 'pending_redo', 'redo_review'].includes(status)) return 'info';
  return 'idle';
}

export function priorityTone(priority) {
  if (priority === 'urgent' || priority === 'high') return 'high';
  if (priority === 'low') return 'muted';
  return 'idle';
}

export function formatDay(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

export function formatDayTime(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function requestTypeLabel(type) {
  return type === 'follow_up' ? 'Follow-up' : 'New installation';
}

/** Whole days since a date, never negative. */
export function daysSince(value) {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000));
}

export function waitingLabel(days) {
  if (days <= 0) return 'Today';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}
