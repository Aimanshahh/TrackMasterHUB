import Notification from '../../models/Notification.js';
import User from '../../models/User.js';
import { listPendingPayments } from '../manager/manager.service.js';
import { shopClock } from './followUpReminders.service.js';
import { notifyUser } from './notifications.service.js';

const REMINDER_HOUR = 10;
const WAIT_MS = 48 * 60 * 60 * 1000;
const TYPE = 'payment.pending';

const rupees = (value) => `Rs ${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** Rows a salesperson should be reminded about: money is owed and the installation is 48 hours old. */
async function dueRows(now, salesperson) {
  const { data } = await listPendingPayments(salesperson ? { salesperson } : {}, now);
  return data.filter((row) => row.remindUserId && row.totalLeft > 0 && now - new Date(row.completedAt) >= WAIT_MS);
}

/** One entry per customer, oldest first (the rows already come oldest first). */
function byCustomer(rows) {
  const map = new Map();
  for (const row of rows) {
    const entry = map.get(row.customerId) ?? { name: row.customerName, amount: 0, days: row.daysPending };
    entry.amount = Math.round((entry.amount + row.totalLeft) * 100) / 100;
    map.set(row.customerId, entry);
  }
  return [...map.values()];
}

/** One alert per salesperson per shop day, from 10:00, until everything is paid. Safe to call as often as you like. */
async function sendPaymentReminders(now = new Date()) {
  const { day, hour } = shopClock(now);
  if (hour < REMINDER_HOUR) return { skipped: 'before reminder time', sent: 0 };

  const people = [...new Set((await dueRows(now)).map((row) => row.remindUserId))];
  let sent = 0;
  for (const userId of people) {
    if (!(await User.exists({ _id: userId, role: 'salesperson', active: { $ne: false } }))) continue;
    if (await Notification.exists({ user: userId, type: TYPE, 'meta.day': day })) continue;

    /* Read the balances again so a payment recorded a moment ago is never chased. */
    const owing = byCustomer((await dueRows(now, userId)).filter((row) => row.remindUserId === userId));
    if (!owing.length) continue;
    const total = owing.reduce((sum, item) => sum + item.amount, 0);

    await notifyUser({
      userId,
      type: TYPE,
      title: `${owing.length} customer${owing.length === 1 ? ' still owes' : 's still owe'} ${rupees(Math.round(total * 100) / 100)}`,
      body: owing.slice(0, 3).map((item) => `${item.name.slice(0, 60)}: ${rupees(item.amount)}, ${item.days} days`).join('; '),
      link: '/salesperson/sales',
      meta: { day },
    });
    sent += 1;
  }
  return { sent };
}

let timer;
let running = false;

function startPaymentReminders() {
  if (timer) return;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await sendPaymentReminders();
    } catch (error) {
      console.error('[trackmaster-hub-api] payment reminders failed:', error.message);
    } finally {
      running = false;
    }
  };
  setTimeout(run, 45 * 1000).unref?.();
  timer = setInterval(run, 5 * 60 * 1000);
  timer.unref?.();
}

export { sendPaymentReminders, startPaymentReminders };
