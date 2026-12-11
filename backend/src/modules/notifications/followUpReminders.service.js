import Customer from '../../models/Customer.js';
import Notification from '../../models/Notification.js';
import User from '../../models/User.js';
import { notifyUser } from './notifications.service.js';

/** Pakistan has no daylight saving, so the shop day is simply UTC+5. */
const OFFSET_MS = 5 * 60 * 60 * 1000;
const REMINDER_HOUR = 9;

function shopClock(now = new Date()) {
  const local = new Date(now.getTime() + OFFSET_MS);
  const day = local.toISOString().slice(0, 10);
  const startOfTomorrow = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - OFFSET_MS);
  const startOfToday = new Date(startOfTomorrow.getTime() - 24 * 60 * 60 * 1000);
  return { day, hour: local.getUTCHours(), startOfToday, startOfTomorrow };
}

/**
 * One alert per salesperson for the follow-ups that are due today or already overdue.
 * Safe to call as often as you like: a salesperson is told once per day.
 */
async function sendFollowUpReminders(now = new Date()) {
  const { day, hour, startOfToday, startOfTomorrow } = shopClock(now);
  if (hour < REMINDER_HOUR) return { skipped: 'before reminder time', sent: 0 };

  const owners = await Customer.distinct('owner', { followUp: { $ne: null, $lt: startOfTomorrow } });
  if (!owners.length) return { sent: 0 };

  const salespeople = await User.find({ _id: { $in: owners }, role: 'salesperson', active: { $ne: false } }).select('_id');
  let sent = 0;

  for (const person of salespeople) {
    const already = await Notification.exists({ user: person._id, type: 'followup.reminder', 'meta.day': day });
    if (already) continue;

    const due = await Customer.find({ owner: person._id, followUp: { $ne: null, $lt: startOfTomorrow } }).sort({ followUp: 1 }).limit(200).select('name followUp');
    if (!due.length) continue;

    const today = due.filter((customer) => customer.followUp >= startOfToday);
    const overdue = due.length - today.length;
    const names = due.slice(0, 3).map((customer) => customer.name).join(', ');
    const parts = [];
    if (today.length) parts.push(`${today.length} due today`);
    if (overdue) parts.push(`${overdue} overdue`);

    await notifyUser({
      userId: person._id,
      type: 'followup.reminder',
      title: `Follow-ups: ${parts.join(', ')}`,
      body: `${names}${due.length > 3 ? ` and ${due.length - 3} more` : ''}`,
      link: '/salesperson/follow-ups',
      meta: { day },
    });
    sent += 1;
  }
  return { sent };
}

let timer;

/** Checks every few minutes; the once-a-day rule above means a restart never sends twice. */
function startFollowUpReminders() {
  if (timer) return;
  const run = () => sendFollowUpReminders().catch((error) => console.error('[trackmaster-hub-api] follow-up reminders failed:', error.message));
  setTimeout(run, 30 * 1000).unref?.();
  timer = setInterval(run, 5 * 60 * 1000);
  timer.unref?.();
}

export { sendFollowUpReminders, startFollowUpReminders, shopClock };
