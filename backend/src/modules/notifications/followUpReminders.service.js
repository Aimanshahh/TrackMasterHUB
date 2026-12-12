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

const NUDGE_HOUR = 15;
const NUDGE_LAST_HOUR = 20;
const SUMMARY_HOUR = 17;
const SUMMARY_LAST_HOUR = 22;

/** One alert per salesperson and time slot per day, so running this often (or after a restart) never repeats it. */
async function alreadySent(userId, day, slot) {
  const slotFilter = slot === 'morning'
    ? { $or: [{ 'meta.slot': 'morning' }, { 'meta.slot': { $exists: false } }] }
    : { 'meta.slot': slot };
  return Notification.exists({ user: userId, type: 'followup.reminder', 'meta.day': day, ...slotFilter });
}

/**
 * The follow-up alerts, all on the shop clock:
 *  - 9:00 morning digest: what is due today and what is overdue, with names;
 *  - 15:00 nudge: only for people who got the digest and still have follow-ups open;
 *  - 17:00 manager/admin summary: which salespeople are carrying overdue follow-ups.
 * Safe to call as often as you like.
 */
async function sendFollowUpReminders(now = new Date()) {
  const { day, hour, startOfToday, startOfTomorrow } = shopClock(now);
  if (hour < REMINDER_HOUR) return { skipped: 'before reminder time', sent: 0 };

  const owners = await Customer.distinct('owner', { followUp: { $ne: null, $lt: startOfTomorrow } });
  if (!owners.length) return { sent: 0 };

  const salespeople = await User.find({ _id: { $in: owners }, role: 'salesperson', active: { $ne: false } }).select('_id name');
  let sent = 0;

  for (const person of salespeople) {
    const morningDone = await alreadySent(person._id, day, 'morning');
    const wantsNudge = hour >= NUDGE_HOUR && hour < NUDGE_LAST_HOUR && morningDone && !(await alreadySent(person._id, day, 'afternoon'));
    if (morningDone && !wantsNudge) continue;
    const slot = morningDone ? 'afternoon' : 'morning';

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
      title: slot === 'morning' ? `Follow-ups: ${parts.join(', ')}` : `Still open: ${parts.join(', ')}`,
      body: slot === 'morning'
        ? `${names}${due.length > 3 ? ` and ${due.length - 3} more` : ''}`
        : `Call ${names}${due.length > 3 ? ` and ${due.length - 3} more` : ''} before the day ends, or move the date.`,
      link: '/salesperson/follow-ups',
      meta: { day, slot },
    });
    sent += 1;
  }

  /* Managers and admins: one summary of who is behind, from 17:00. */
  if (hour >= SUMMARY_HOUR && hour < SUMMARY_LAST_HOUR) {
    const behind = await Customer.aggregate([
      { $match: { followUp: { $ne: null, $lt: startOfToday } } },
      { $group: { _id: '$owner', overdue: { $sum: 1 } } },
    ]);
    if (behind.length) {
      const people = await User.find({ _id: { $in: behind.map((row) => row._id) }, role: 'salesperson', active: { $ne: false } }).select('name');
      const nameOf = new Map(people.map((person) => [person._id.toString(), person.name]));
      const lines = behind
        .filter((row) => nameOf.has(String(row._id)))
        .sort((a, b) => b.overdue - a.overdue)
        .map((row) => `${nameOf.get(String(row._id))} ${row.overdue}`);
      const total = behind.reduce((sum, row) => sum + (nameOf.has(String(row._id)) ? row.overdue : 0), 0);
      if (lines.length) {
        const bosses = await User.find({ role: { $in: ['manager', 'admin'] }, active: { $ne: false } }).select('_id role');
        for (const boss of bosses) {
          if (await Notification.exists({ user: boss._id, type: 'followup.summary', 'meta.day': day })) continue;
          await notifyUser({
            userId: boss._id,
            type: 'followup.summary',
            title: `Overdue follow-ups: ${total} across ${lines.length} salesperson${lines.length === 1 ? '' : 's'}`,
            body: `${lines.slice(0, 5).join(', ')}${lines.length > 5 ? ` and ${lines.length - 5} more` : ''}`,
            link: boss.role === 'admin' ? '/admin' : '/manager',
            meta: { day },
          });
          sent += 1;
        }
      }
    }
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
