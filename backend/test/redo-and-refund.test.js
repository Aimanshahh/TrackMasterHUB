import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const rejects = (promise, pattern) => assert.rejects(promise, (e) => pattern.test(e.message));
const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';

let ctx; let billing; let redo; let refunds; let tech; let techUser; let Job; let Invoice; let TechnicianEarning; let ops;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics({ price: 12000 });
  const { default: User } = await import('../src/models/User.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  ({ default: Invoice } = await import('../src/models/Invoice.js'));
  ({ default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js'));
  billing = await import('../src/modules/billing/billing.service.js');
  redo = await import('../src/modules/technician/redo.service.js');
  refunds = await import('../src/modules/refunds/refunds.service.js');
  techUser = await User.create({ name: 'Imran', email: 'imran@example.com', passwordHash: 'a-long-test-password', role: 'technician' });
  tech = await Technician.create({ name: 'Imran', station: 'Rawalpindi', active: true, user: techUser._id, rates: { redo: 400 } });
  ops = { id: ctx.admin._id.toString(), name: 'Ops Person', role: 'operations' };
  await Job.updateOne({ _id: ctx.job._id }, { $set: { deviceImei: '350000000009999', simNumber: '03001110009' } });
});
after(async () => { if (hasDb) await closeTestDb(); });

test('a redo that is our fault is free; the technician confirms it and is paid the redo rate', { skip }, async () => {
  const made = await redo.createRedoJob({ jobId: ctx.job._id.toString(), technicianId: tech._id.toString(), fault: 'company', reason: 'Wire came loose' }, ops);
  assert.equal(made.fault, 'company');
  assert.equal(made.invoiceId, null);
  await rejects(redo.createRedoJob({ jobId: ctx.job._id.toString(), technicianId: tech._id.toString(), fault: 'company', reason: 'again' }, ops), /already open/);
  await rejects(redo.confirmRedo({ id: techUser._id.toString(), name: 'Imran' }, made.id, { workDone: '' }, tech), /what you did/);
  const done = await redo.confirmRedo({ id: techUser._id.toString(), name: 'Imran' }, made.id, { workDone: 'Re-crimped the wire' }, tech);
  assert.equal(done.earned, true);
  const earning = await TechnicianEarning.findOne({ job: made.id });
  assert.equal(earning.type, 'redo');
  assert.equal(earning.amount, 400);
  await rejects(redo.confirmRedo({ id: techUser._id.toString(), name: 'Imran' }, made.id, { workDone: 'again' }, tech), /already confirmed/);
});

test('a redo that is the customer’s fault needs a charge and drafts a redo invoice', { skip }, async () => {
  await rejects(redo.createRedoJob({ jobId: ctx.job._id.toString(), technicianId: tech._id.toString(), fault: 'customer', reason: 'Customer cut the wires' }, ops), /amount to charge/);
  const made = await redo.createRedoJob({ jobId: ctx.job._id.toString(), technicianId: tech._id.toString(), fault: 'customer', reason: 'Customer cut the wires', charge: 1500 }, ops);
  const invoice = await Invoice.findById(made.invoiceId);
  assert.equal(invoice.kind, 'redo');
  assert.equal(invoice.amount, 1500);
  assert.equal(invoice.status, 'draft');
  const cancelled = await redo.cancelRedoJob(made.id, ops);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal((await Invoice.findById(made.invoiceId)).status, 'cancelled');
});

test('refund: operations types the deductions, only the admin approves, and the invoice ends up billing what we keep', { skip }, async () => {
  const draft = await billing.createInvoice({ jobId: ctx.job._id.toString(), amount: 12000 }, ctx.actor);
  const issued = await billing.issueInvoice(draft.id, ctx.actor);
  await billing.recordPayment(issued.id, { amount: 12000, method: 'cash' }, ctx.actor);

  const found = await refunds.searchRefundableInvoices('AYM');
  assert.equal(found[0].received, 12000);

  await rejects(refunds.createRefundRequest({ invoiceId: issued.id, reason: 'Wants out', deductions: [{ label: 'Installation', amount: 13000 }] }, ops), /more than/);
  await rejects(refunds.createRefundRequest({ invoiceId: issued.id, reason: '', deductions: [] }, ops), /why/);
  const request = await refunds.createRefundRequest({
    invoiceId: issued.id, reason: 'Customer sold the vehicle',
    deductions: [{ label: 'Installation charge', amount: 3000 }, { label: 'Removal charge', amount: 1500 }],
  }, ops);
  assert.equal(request.deductionsTotal, 4500);
  assert.equal(request.refundAmount, 7500);
  assert.equal(request.status, 'requested');
  await rejects(refunds.createRefundRequest({ invoiceId: issued.id, reason: 'again', deductions: [] }, ops), /already waiting/);

  const approved = await refunds.approveRefundRequest(request.id, { note: 'ok' }, ctx.actor);
  assert.equal(approved.status, 'approved');
  const after = await Invoice.findById(issued.id);
  assert.equal(after.creditedAmount, 7500);
  assert.equal(after.refundedAmount, 7500);
  const figures = (await import('../src/utils/invoiceMath.js')).invoiceFigures(after);
  assert.equal(figures.netAmount, 4500);
  assert.equal(figures.netReceived, 4500);
  assert.equal(figures.balance, 0);
  assert.equal(figures.refundable, 0);
  await rejects(refunds.approveRefundRequest(request.id, {}, ctx.actor), /already decided/);
});

test('a rejected refund changes nothing on the invoice', { skip }, async () => {
  const { default: Job2 } = await import('../src/models/Job.js');
  const job = await Job2.create({ customer: ctx.customer._id, customerName: 'Basheer Ahmed', requestType: 'new_installation', vehicle: { registration: 'XYZ-1' }, status: 'completed', createdBy: ctx.sales._id, packageKey: 'basic' });
  const draft = await billing.createInvoice({ jobId: job._id.toString(), amount: 8000 }, ctx.actor);
  const issued = await billing.issueInvoice(draft.id, ctx.actor);
  await billing.recordPayment(issued.id, { amount: 8000, method: 'cash' }, ctx.actor);
  const request = await refunds.createRefundRequest({ invoiceId: issued.id, reason: 'Changed mind', deductions: [{ label: 'Installation charge', amount: 2000 }] }, ops);
  await rejects(refunds.rejectRefundRequest(request.id, { note: '' }, ctx.actor), /why/);
  const rejected = await refunds.rejectRefundRequest(request.id, { note: 'Outside the policy' }, ctx.actor);
  assert.equal(rejected.status, 'rejected');
  const unchanged = await Invoice.findById(issued.id);
  assert.equal(unchanged.creditedAmount, 0);
  assert.equal(unchanged.refundedAmount, 0);
});

test('the customer report lists redos, removals and refunds', { skip }, async () => {
  const { getCustomerHistory } = await import('../src/modules/customers/history.service.js');
  const report = await getCustomerHistory(ctx.customer._id.toString(), { id: ctx.admin._id.toString(), role: 'admin' });
  const total = (label) => report.totals.find((row) => row.label === label)?.value;
  assert.equal(total('Redos'), 1);
  assert.equal(total('Refunds paid out'), 1);
  assert.ok(report.installations.some((row) => row.requestType === 'redo' && row.redo?.fault === 'company'));
  assert.equal(report.money.refundRequests.filter((row) => row.status === 'approved').length, 1);
  assert.ok(report.money.invoices.some((invoice) => invoice.kind === 'redo'));
  assert.ok(report.timeline.some((event) => /Redo requested/.test(event.title ?? event.label ?? '')));
});

test('a custom invoice is typed in by hand: it reuses a customer with the same phone or creates one', { skip }, async () => {
  const input = { customerName: 'Walk In', phone: '0345-1112223', registration: 'abc-123', vehicleLabel: 'Corolla', packageName: 'Standard package' };
  await rejects(billing.createInvoice({ manual: { ...input, registration: '' }, amount: 5000 }, ctx.actor), /vehicle number/);
  await rejects(billing.createInvoice({ manual: input }, ctx.actor), /amount/);
  const first = await billing.createInvoice({ manual: input, amount: 5000 }, ctx.actor);
  assert.equal(first.manual, true);
  assert.equal(first.vehicle.registration, 'ABC-123');
  assert.equal(first.packageName, 'Standard package');
  assert.equal(first.customer.name, 'Walk In');
  const second = await billing.createInvoice({ manual: { ...input, customerName: 'Walk In Again', phone: '+92 345 1112223', registration: 'xyz-9' }, amount: 7000 }, ctx.actor);
  assert.equal(second.customer.id, first.customer.id);
  const issued = await billing.issueInvoice(first.id, ctx.actor);
  await billing.recordPayment(issued.id, { amount: 2000, method: 'cash' }, ctx.actor);
});

test('a custom certificate needs no installation, reuses a customer by phone and cannot be reissued', { skip }, async () => {
  const certs = await import('../src/modules/certificates/certificates.service.js');
  const input = { customer: { name: 'Hand Typed', phone: '0301-5550001', cnic: '42101-1111111-1', address: 'Karachi' }, vehicle: { registration: 'zz-1', makeModel: 'Hilux' }, installedAt: '2026-12-02' };
  await rejects(certs.issueCustomCertificate({ ...input, vehicle: { registration: 'zz-1' } }, ctx.actor), /make/);
  const cert = await certs.issueCustomCertificate(input, ctx.actor);
  assert.equal(cert.manual, true);
  assert.equal(cert.vehicle.registration, 'ZZ-1');
  assert.ok(cert.expiresAt > cert.installedAt);
  const again = await certs.issueCustomCertificate({ ...input, customer: { ...input.customer, name: 'Other' } }, ctx.actor);
  assert.equal(again.customerId, cert.customerId);
  await rejects(certs.reissueCertificate(cert.id, { reason: 'typo' }, ctx.actor), /custom certificate/);
  const cancelled = await certs.cancelCertificate(cert.id, { reason: 'typed wrongly' }, ctx.actor);
  assert.equal(cancelled.status, 'cancelled');
});

test('an active certificate can be edited in place and keeps its number; a letterhead PDF renders', { skip }, async () => {
  const certs = await import('../src/modules/certificates/certificates.service.js');
  const { renderCertificatePdf } = await import('../src/modules/certificates/certificate.pdf.js');
  const cert = await certs.issueCustomCertificate({ customer: { name: 'Edit Me', phone: '0302-7770001' }, vehicle: { registration: 'ed-1', makeModel: 'Civic' }, installedAt: '2026-12-02' }, ctx.actor);
  const edited = await certs.editCertificate(cert.id, { customer: { name: 'Edited Name', cnic: '42101-2222222-2' }, vehicle: { registration: 'ed-2', colour: 'Red' }, expiresAt: '2028-01-01' }, ctx.actor);
  assert.equal(edited.number, cert.number);
  assert.equal(edited.customer.name, 'Edited Name');
  assert.equal(edited.vehicle.registration, 'ED-2');
  assert.equal(edited.vehicle.colour, 'Red');
  assert.equal(edited.vehicle.makeModel, 'Civic');
  assert.ok(edited.editedAt);
  await rejects(certs.editCertificate(cert.id, { expiresAt: '2020-01-01' }, ctx.actor), /after the installation/);
  const plain = await renderCertificatePdf(edited);
  const letter = await renderCertificatePdf(edited, { letterhead: true });
  assert.ok(plain.length > 1000 && letter.length > 1000 && plain.length < letter.length);
  await certs.cancelCertificate(cert.id, { reason: 'done testing' }, ctx.actor);
  await rejects(certs.editCertificate(cert.id, {}, ctx.actor), /active/);
});
