import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import ExcelJS from 'exceljs';

import { classifyActivity, splitPhones } from '../src/modules/imports/master.js';
import { parseUpload } from '../src/modules/imports/parse.js';
import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const MASTER = ['Source Row', 'Primary Customer', 'Primary Contact', 'Secondary Contact', 'Relation', 'Agent', 'Package', 'Rate', 'VRN', 'Vehicle Make', 'Vehicle Model', 'Device IMEI', 'Installation Date', 'Annual charges', 'Review Flag', 'Review Note'];
const ACTIVITY = ['DATE', 'ACTIVE SHEET', 'CUSTOMER NAME', 'CUSTOMER NUMBER', 'VRN', 'REMARKS', 'Match Status', 'Matched Master Row'];

async function workbook() {
  const wb = new ExcelJS.Workbook();
  const m = wb.addWorksheet('Vehicle Master');
  m.addRow(MASTER);
  m.addRow([2, 'Zeeshan Ali', '0300-5551111 / 0321-5552222', '', '', 'Agent One', 'BASIC', 5000, 'LEB-1', 'Toyota', 'Corolla', '', '2025-01-10', '', '', '']);
  m.addRow([3, 'Zeeshan Ali', '03005551111', '', '', 'Agent One', 'PREMIUM', 9000, 'LEB-1', 'Toyota', 'Corolla', '', '', '', '', '']);
  m.addRow([4, 'No Plate Person', '03335553333', '', '', '', '', '', '', '', '', '', '', '', 'REVIEW', 'check the address']);
  const a = wb.addWorksheet('Activity History');
  a.addRow(ACTIVITY);
  a.addRow(['March 4, 2025', 'REDO', 'Zeeshan Ali', '0300-5551111', 'LEB-1', 'wire fixed', 'MATCHED', 2]);
  a.addRow(['March 9, 2025', 'REMOVAL', 'Ghost', '', 'XXX-9', '', 'UNMATCHED', '']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('activity kinds and phone lists are read sensibly', () => {
  assert.equal(classifyActivity('REDO').kind, 'redo');
  assert.equal(classifyActivity('Removal for transfer').kind, 'removal');
  assert.equal(splitPhones('0300-5551111 / 0321-5552222').first, '0300-5551111');
});

test('a two-sheet master workbook is recognised', async () => {
  const up = await parseUpload(await workbook(), 'master.xlsx');
  assert.equal(up.kind, 'trackmaster-master');
  assert.equal(up.rows.length, 3);
  assert.equal(up.activity.length, 2);
});

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
let svc;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  svc = await import('../src/modules/imports/imports.service.js');
});
after(async () => { if (hasDb) await closeTestDb(); });

test('master import creates customers, keeps repeat plates as history and attaches dated activity', { skip }, async () => {
  const actor = { id: ctx.admin._id.toString(), role: 'admin' };
  const up = await svc.createBatchFromUpload(await workbook(), 'master.xlsx', actor);
  const pre = await svc.previewBatch(up.batch.id, { mapping: up.batch.mapping, options: { onExisting: 'attach' } });
  assert.equal(pre.batch.summary.errors, 0);
  assert.equal(pre.batch.summary.needsReview, 1);
  assert.equal(pre.batch.summary.activity.onVehicle, 1);
  assert.equal(pre.batch.summary.activity.notAttached, 1);

  await svc.confirmBatch(up.batch.id, { previewHash: pre.batch.previewHash }, actor);
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: TimelineEvent } = await import('../src/models/TimelineEvent.js');
  assert.equal(await Customer.countDocuments({ name: 'Zeeshan Ali' }), 1);
  assert.equal(await Job.countDocuments({ 'legacy.imported': true }), 1);
  assert.ok(await TimelineEvent.countDocuments({ kind: 'redo' }) >= 1);

  const csv = await svc.batchActivityReportCsv(up.batch.id);
  assert.match(csv.csv, /Ghost|XXX-9/);
});

test('robocalls are tied to a customer by main or secondary number, and re-linked later', { skip }, async () => {
  const { recordCall, relinkCalls } = await import('../src/modules/calls/calls.service.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: CallLog } = await import('../src/models/CallLog.js');
  await recordCall({ call_id: 'early-1', call_to: '+92 345 7770001', status: 'answered' });
  assert.equal((await CallLog.findOne({ callId: 'early-1' })).customer, null);
  const c = await Customer.create({ name: 'Late Customer', phone: '0345-7770001', owner: ctx.admin._id });
  await recordCall({ call_id: 'sec-1', call_to: '03459990002', status: 'no_answer' });
  await Customer.updateOne({ _id: c._id }, { $set: { 'briefing.secondaryPhone': '0345-9990002' } });
  await CallLog.updateOne({ callId: 'sec-1' }, { $set: { customer: null } });
  assert.ok((await relinkCalls()) >= 2);
  assert.equal(String((await CallLog.findOne({ callId: 'early-1' })).customer), String(c._id));
  assert.equal(String((await CallLog.findOne({ callId: 'sec-1' })).customer), String(c._id));
});

test('customers can be counted and filtered by year, and an import can be undone', { skip }, async () => {
  const { customerYears, buildFilter } = await import('../src/modules/customers/customers.service.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: ImportBatch } = await import('../src/models/ImportBatch.js');
  const zeeshan = await Customer.findOne({ name: 'Zeeshan Ali' });
  assert.equal(new Date(zeeshan.registeredAt).getUTCFullYear(), 2025);
  const years = await customerYears();
  assert.ok(years.find((y) => y.year === 2025)?.count >= 1);
  const inYear = await Customer.find(await buildFilter({ year: '2025' }));
  assert.ok(inYear.some((c) => c.name === 'Zeeshan Ali'));
  assert.ok(!(await Customer.find(await buildFilter({ year: '2019' }))).some((c) => c.name === 'Zeeshan Ali'));

  const batch = await ImportBatch.findOne({ kind: 'trackmaster-master' });
  const out = await svc.undoBatch(batch.id);
  assert.ok(out.customers >= 2);
  assert.equal(await Customer.countDocuments({ 'legacy.batch': batch._id }), 0);
  assert.equal(await Job.countDocuments({ 'legacy.batch': batch._id }), 0);
  assert.equal((await ImportBatch.findById(batch.id)).status, 'undone');
});

test('duplicate imported customers are merged, and imported data can be reset without touching hand-made records', { skip }, async () => {
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Job } = await import('../src/models/Job.js');
  const mk = () => Customer.create({ name: 'Twice Imported', phone: '0344-1112223', owner: ctx.admin._id, legacy: { imported: true } });
  const a = await mk();
  const b = await mk();
  for (const c of [a, b]) {
    await Job.create({ customer: c._id, customerName: c.name, phone: c.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'DUP-1' }, createdBy: ctx.admin._id, legacy: { imported: true } });
  }
  const done = await svc.removeImportDuplicates();
  assert.equal(done.customersRemoved, 1);
  assert.equal(done.vehiclesRemoved, 1);
  assert.equal(await Customer.countDocuments({ name: 'Twice Imported' }), 1);
  assert.equal(await Job.countDocuments({ 'vehicle.registration': 'DUP-1' }), 1);

  const hand = await Customer.create({ name: 'Hand Made', phone: '0300-9998887', owner: ctx.admin._id });
  const reset = await svc.resetImportedData();
  assert.ok(reset.customers >= 1);
  assert.equal(await Customer.countDocuments({ 'legacy.imported': true }), 0);
  assert.ok(await Customer.findById(hand._id));
});

test('older imported customers get their installation year filled in from their vehicles', { skip }, async () => {
  const { backfillRegisteredAt } = await import('../src/modules/customers/customers.service.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Job } = await import('../src/models/Job.js');
  const c = await Customer.create({ name: 'Old Import', phone: '0301-4445556', owner: ctx.admin._id, legacy: { imported: true } });
  await Job.create({ customer: c._id, customerName: c.name, phone: c.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'OLD-1' }, completedAt: new Date(Date.UTC(2024, 5, 1)), createdBy: ctx.admin._id, legacy: { imported: true } });
  await Job.create({ customer: c._id, customerName: c.name, phone: c.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'OLD-2' }, completedAt: new Date(Date.UTC(2023, 2, 1)), createdBy: ctx.admin._id, legacy: { imported: true } });
  assert.ok(await backfillRegisteredAt() >= 1);
  assert.equal(new Date((await Customer.findById(c._id)).registeredAt).getUTCFullYear(), 2023);
});

test('an import that stopped partway is marked failed so clean-up is not blocked', { skip }, async () => {
  const { default: ImportBatch } = await import('../src/models/ImportBatch.js');
  const b = await ImportBatch.create({ fileName: 'stuck.xlsx', fileType: 'xlsx', status: 'importing', rowCount: 1, headers: [], rows: [], createdBy: ctx.admin._id });
  await ImportBatch.collection.updateOne({ _id: b._id }, { $set: { updatedAt: new Date(Date.now() - 10 * 60 * 1000) } });
  await svc.resetImportedData();
  assert.equal((await ImportBatch.findById(b._id)).status, 'undone');
});
