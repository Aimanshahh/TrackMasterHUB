/**
 * The one rule set for what each finished installation has been billed, has paid and still owes.
 * Used by the API and by the web app, so it takes both database records and API JSON and must stay
 * free of Node and browser only imports.
 */
import { invoiceFigures, round2 } from './invoiceMath.js';

export const idOf = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (value._id) return String(value._id);
  if (typeof value.toHexString === 'function') return value.toHexString();
  return String(value.id ?? '');
};

export const vrnKey = (value) => String(value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

const lineJob = (entry) => String(entry.jobId || idOf(entry.job));
const total = (list, pick) => round2(list.reduce((sum, item) => sum + (Number(pick(item)) || 0), 0));

/** AMC invoices, including older ones known only by an AMC payment against them. */
export function amcInvoiceIds(payments) {
  return new Set(payments.filter((pay) => pay.type === 'amc').map((pay) => idOf(pay.invoice)));
}

/**
 * One vehicle's part of a multi-vehicle invoice. AMC lines are kept apart, and money received
 * covers the other charges first and AMC last.
 */
export function consolidatedShare(invoice, jobId, payments) {
  const lines = invoice.lines ?? [];
  const mine = lines.filter((line) => lineJob(line) === jobId);
  const subtotal = total(lines, (line) => line.amount);
  const figures = invoiceFigures(invoice);
  const factor = subtotal ? figures.netAmount / subtotal : 0;
  const billed = round2(total(mine.filter((line) => line.type !== 'amc'), (line) => line.amount) * factor);
  const amcBilled = round2(total(mine.filter((line) => line.type === 'amc'), (line) => line.amount) * factor);
  const invoiceId = idOf(invoice);
  const allocated = total(
    payments.filter((pay) => idOf(pay.invoice) === invoiceId),
    (pay) => total((pay.allocations ?? []).filter((part) => lineJob(part) === jobId), (part) => part.amount),
  );
  const received = figures.paid ? round2(allocated * (figures.netReceived / figures.paid)) : 0;
  const amcCovered = round2(Math.max(0, Math.min(amcBilled, received - billed)));
  return { included: mine.length > 0, billed, amcBilled, paid: round2(received - amcCovered), amcPaid: amcCovered };
}

/**
 * Rows for ONE customer's finished installations, newest first.
 * Each invoice is counted once. An invoice not tied to a vehicle is matched by vehicle number; a redo,
 * removal or other charge that matches no vehicle goes on the oldest new (not imported) one.
 */
export function installationRows(jobs, invoices, payments) {
  const finished = jobs
    .filter((job) => job.status === 'completed' && job.requestType === 'new_installation')
    .sort((a, b) => new Date(b.completedAt ?? 0) - new Date(a.completedAt ?? 0));
  if (!finished.length) return [];

  const live = invoices.filter((invoice) => invoice.status !== 'cancelled');
  const shared = live.filter((invoice) => invoice.consolidated);
  const amcIds = amcInvoiceIds(payments);
  const isAmc = (invoice) => invoice.kind === 'amc' || amcIds.has(idOf(invoice));

  const owned = new Map(finished.map((job) => [idOf(job), []]));
  const loose = [];
  for (const invoice of live.filter((item) => !item.consolidated)) {
    const jobId = idOf(invoice.job);
    const key = vrnKey(invoice.vehicle?.registration);
    const match = jobId
      ? finished.find((job) => idOf(job) === jobId)
      : key && finished.find((job) => vrnKey(job.vehicle?.registration) === key);
    if (match) owned.get(idOf(match)).push(invoice);
    else if (!jobId && !isAmc(invoice) && invoice.kind && invoice.kind !== 'installation') loose.push(invoice);
  }
  if (loose.length) {
    const home = [...finished].reverse().find((job) => !job.legacy?.imported) ?? finished.at(-1);
    owned.get(idOf(home)).push(...loose);
  }

  return finished.map((job) => {
    const jobId = idOf(job);
    const mine = owned.get(jobId);
    const amc = mine.filter(isAmc);
    const install = mine.filter((invoice) => !isAmc(invoice) && (!invoice.kind || invoice.kind === 'installation'));
    const other = mine.filter((invoice) => !isAmc(invoice) && invoice.kind && invoice.kind !== 'installation');

    const parts = shared.map((invoice) => ({ invoice, ...consolidatedShare(invoice, jobId, payments) })).filter((part) => part.included);
    const sharedBilled = total(parts, (part) => part.billed);
    const installationInvoiced = install.length > 0 || sharedBilled > 0;
    const billed = installationInvoiced
      ? round2(total(install, (invoice) => invoiceFigures(invoice).netAmount) + sharedBilled)
      : (job.quotedPrice ?? null);
    const paid = round2(total(install, (invoice) => invoiceFigures(invoice).netReceived) + total(parts, (part) => part.paid));
    const left = billed === null ? null : round2(Math.max(0, billed - paid));

    const charges = other.map((invoice) => ({
      invoiceId: idOf(invoice),
      kind: invoice.kind,
      hasVehicle: Boolean(idOf(invoice.job)),
      balance: invoiceFigures(invoice).balance,
    }));

    /* Database records carry the ids; API JSON carries `kind`. */
    const removal = job.deviceRemoval?.kind
      ?? (job.deviceRemoval?.transferredTo ? 'transferred' : job.deviceRemoval?.removal ? 'removed' : null);

    return {
      jobId,
      reference: job.reference,
      registration: job.vehicle?.registration ?? '',
      label: job.vehicle?.label ?? '',
      completedAt: job.completedAt ?? null,
      removal,
      installationInvoiced,
      billed,
      paid,
      left,
      state: billed === null ? (paid > 0 ? 'paid' : 'untracked') : left > 0 ? (paid > 0 ? 'partial' : 'unpaid') : 'paid',
      extraBilled: total(other, (invoice) => invoiceFigures(invoice).netAmount),
      extraPaid: total(other, (invoice) => invoiceFigures(invoice).netReceived),
      extraLeft: total(charges, (charge) => charge.balance),
      extraCount: other.length,
      charges: charges.filter((charge) => charge.balance > 0),
      amcPaid: round2(total(amc, (invoice) => invoiceFigures(invoice).netReceived) + total(parts, (part) => part.amcPaid)),
      amcExpiry: job.amcExpiryDate ?? null,
      sharedRefs: parts.map((part) => part.invoice.reference),
    };
  });
}

/** A removed or transferred vehicle only stays on payment screens while money is owed on it. */
export const stillRelevant = (row) => !row.removal || (row.left ?? 0) > 0 || row.extraLeft > 0;
