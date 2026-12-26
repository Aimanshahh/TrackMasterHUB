/**
 * Changes the due date of one or more invoices.
 *
 *   cd backend && node scripts/set-invoice-due-date.mjs 2027-12-10 INV-2026-8F00 INV-2026-14D1 INV-2026-1EF9           (shows what it would do)
 *   cd backend && node scripts/set-invoice-due-date.mjs 2027-12-10 INV-2026-8F00 INV-2026-14D1 INV-2026-1EF9 --apply   (does it)
 */
import 'dotenv/config';
import mongoose from 'mongoose';

import Invoice from '../src/models/Invoice.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const [date, ...refs] = args.filter((a) => a !== '--apply');
const due = new Date(`${date}T12:00:00Z`);
if (!date || Number.isNaN(due.getTime()) || !refs.length) {
  console.log('Usage: node scripts/set-invoice-due-date.mjs YYYY-MM-DD INV-REF [INV-REF ...] [--apply]');
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI);
for (const reference of refs) {
  const invoice = await Invoice.findOne({ reference });
  if (!invoice) { console.log(`${reference}: not found`); continue; }
  console.log(`${reference} (${invoice.customerName}): due ${invoice.dueDate?.toISOString().slice(0, 10) ?? 'not set'} -> ${date}`);
  if (apply) { invoice.dueDate = due; await invoice.save(); }
}
console.log(apply ? 'Done.' : 'Dry run. Add --apply to save.');
await mongoose.disconnect();
process.exit(0);
