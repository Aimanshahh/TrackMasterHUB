/**
 * Moves an AMC payment from one of a customer's vehicles to another (for a payment recorded against the wrong vehicle).
 *
 *   cd backend && node scripts/move-amc-payment.mjs <customerId> <fromPlate> <toPlate>            (shows what it would do)
 *   cd backend && node scripts/move-amc-payment.mjs <customerId> <fromPlate> <toPlate> --apply    (does it)
 */
import 'dotenv/config';
import mongoose from 'mongoose';

import Invoice from '../src/models/Invoice.js';
import Job from '../src/models/Job.js';
import Payment from '../src/models/Payment.js';

const [customerId, fromPlate, toPlate, flag] = process.argv.slice(2);
if (!customerId || !fromPlate || !toPlate) {
  console.log('Usage: node scripts/move-amc-payment.mjs <customerId> <fromPlate> <toPlate> [--apply]');
  process.exit(1);
}
const key = (value) => String(value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

await mongoose.connect(process.env.MONGO_URI);
const jobs = await Job.find({ customer: customerId, requestType: 'new_installation', status: 'completed' });
const from = jobs.find((job) => key(job.vehicle?.registration) === key(fromPlate));
const to = jobs.find((job) => key(job.vehicle?.registration) === key(toPlate));
if (!from || !to) { console.log('Could not find both vehicles on this customer.', { from: Boolean(from), to: Boolean(to) }); process.exit(1); }

const amcPayments = await Payment.find({ customer: customerId, type: 'amc' });
const mine = amcPayments.filter((pay) => String(pay.amcJob) === String(from._id));
console.log(`AMC payments on ${fromPlate}: ${mine.length}`);
for (const pay of mine) console.log(` - ${pay.reference} PKR ${pay.amount} (${pay.receivedAt?.toISOString().slice(0, 10)})`);
if (mine.length !== 1) { console.log('Expected exactly one AMC payment to move; nothing changed.'); process.exit(mine.length ? 1 : 0); }

if (flag !== '--apply') { console.log(`Dry run. Add --apply to move it to ${toPlate}.`); process.exit(0); }

const [pay] = mine;
await Invoice.updateOne({ _id: pay.invoice }, { $set: { job: to._id, jobReference: to.reference, vehicle: { label: to.vehicle?.label ?? '', registration: to.vehicle?.registration ?? '' } } });
await Payment.updateOne({ _id: pay._id }, { $set: { amcJob: to._id } });
console.log(`Moved ${pay.reference} from ${fromPlate} to ${toPlate}.`);
await mongoose.disconnect();
