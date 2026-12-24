import { formatMoney } from '../../lib/format.js';
import { getAmcStatus } from '../../utils/amcStatus.js';

const sum = (list, pick) => list.reduce((total, item) => total + (Number(pick(item)) || 0), 0);
const vrnKey = (value) => String(value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const round = (value) => Math.round(value * 100) / 100;

/**
 * One row per vehicle: what was billed, what was received and what is left, worked out from the customer's
 * invoices. A vehicle with no invoice and no payment is shown as Not paid at its agreed price.
 */
export function vehiclePaymentRows(jobs, invoices, payments) {
  const isAmc = (invoice) => invoice.kind === 'amc' || payments.some((pay) => pay.type === 'amc' && pay.invoice?.id === invoice.id);
  return jobs
    .filter((job) => job.status === 'completed' && job.requestType === 'new_installation')
    .map((job) => {
      /* Invoices made by hand may not be tied to the installation, so they are matched by the vehicle number too. */
      const key = vrnKey(job.vehicle?.registration);
      const mine = invoices.filter((invoice) => invoice.status !== 'cancelled' && (invoice.job?.id ? invoice.job.id === job.id : Boolean(key) && vrnKey(invoice.vehicle?.registration) === key));
      const amc = mine.filter(isAmc);
      const other = mine.filter((invoice) => !isAmc(invoice) && invoice.kind && invoice.kind !== 'installation');
      const install = mine.filter((invoice) => !isAmc(invoice) && (!invoice.kind || invoice.kind === 'installation'));
      /* Charges and money from multi-vehicle invoices: this vehicle's own lines and its share of each payment. */
      const shared = invoices.filter((invoice) => invoice.consolidated && invoice.status !== 'cancelled');
      const sharedBilled = round(shared.reduce((total, invoice) => total + invoice.lines.filter((line) => line.jobId === job.id).reduce((x, line) => x + line.amount, 0) * (invoice.amount / ((invoice.amount + (invoice.discount ?? 0)) || 1)), 0));
      const sharedPaid = round(payments.reduce((total, pay) => total + ((shared.some((invoice) => invoice.id === pay.invoice?.id) ? pay.allocations : null) ?? []).filter((part) => part.jobId === job.id).reduce((x, part) => x + part.amount, 0), 0));
      const sharedRefs = shared.filter((invoice) => invoice.lines.some((line) => line.jobId === job.id)).map((invoice) => invoice.reference);
      const installed = install.length > 0 || sharedBilled > 0;
      const billed = installed ? round(sum(install, (i) => i.netAmount) + sharedBilled) : (job.quotedPrice ?? null);
      const paid = round(sum(install, (i) => i.netReceived) + sharedPaid);
      const left = billed === null ? null : round(Math.max(0, billed - paid));
      const extraBilled = round(sum(other, (i) => i.netAmount));
      const extraPaid = round(sum(other, (i) => i.netReceived));
      return {
        jobId: job.id,
        reference: job.reference,
        registration: job.vehicle?.registration ?? '',
        label: job.vehicle?.label ?? '',
        installationInvoiced: installed,
        billed,
        paid,
        left,
        state: paid <= 0 ? (billed === null ? 'untracked' : 'unpaid') : left > 0 ? 'partial' : 'paid',
        extraBilled,
        extraLeft: round(Math.max(0, extraBilled - extraPaid)),
        extraCount: other.length,
        amcPaid: round(sum(amc, (i) => i.netReceived)),
        amcExpiry: job.amcExpiryDate ?? null,
        sharedRefs,
      };
    });
}

const LABEL = { paid: 'Paid', partial: 'Part paid', unpaid: 'Not paid', untracked: 'Not recorded' };

export default function VehiclePayments({ rows }) {
  if (!rows.length) return <p className="panel__note">No finished installation yet.</p>;
  const totalLeft = rows.reduce((total, row) => total + (row.left ?? 0) + row.extraLeft, 0);
  const unpaid = rows.filter((row) => row.state === 'unpaid' || (row.left ?? 0) > 0).length;
  const untracked = rows.filter((row) => row.state === 'untracked').length;
  return (
    <div className="table-wrap">
      <table className="ledger">
        <thead>
          <tr><th>Vehicle</th><th>Billed</th><th>Received</th><th>Left</th><th>Status</th><th>Other charges</th><th>AMC</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const amc = getAmcStatus(row.amcExpiry);
            return (
              <tr key={row.jobId}>
                <td><strong>{row.registration || row.reference}</strong><div className="ledger__sub">{row.label}</div>{row.sharedRefs?.length ? <div className="ledger__sub">On invoice {row.sharedRefs.join(', ')}</div> : null}</td>
                <td>{row.billed === null ? 'No price' : formatMoney(row.billed)}</td>
                <td>{formatMoney(row.paid)}</td>
                <td data-due={(row.left ?? 1) > 0}>{row.left === null ? '—' : formatMoney(row.left)}</td>
                <td><span className="pill" style={{ color: row.state === 'paid' ? 'var(--ok, #1a7f37)' : row.state === 'untracked' ? 'var(--muted, #6b7280)' : 'var(--danger, #c62828)', fontWeight: 600 }}>{LABEL[row.state]}</span>{row.state === 'untracked' ? <div className="ledger__sub">No installation price or payment in the Hub</div> : null}</td>
                <td>{row.extraCount ? `${formatMoney(row.extraBilled)}${row.extraLeft > 0 ? ` · ${formatMoney(row.extraLeft)} left` : ' · paid'}` : '—'}</td>
                <td>
                  <span className="pill" style={{ color: row.amcPaid ? 'var(--ok, #1a7f37)' : 'var(--danger, #c62828)', fontWeight: 600 }}>{row.amcPaid ? 'AMC paid' : 'AMC unpaid'}</span>
                  {row.amcPaid ? <div className="ledger__sub">{formatMoney(row.amcPaid)} received</div> : null}
                  {amc.label === 'Unknown' ? <div className="ledger__sub">No expiry on the portal</div> : <div className="ledger__sub">Portal expiry {new Date(row.amcExpiry).toLocaleDateString('en-GB')}{amc.label === 'Expired' ? ' (expired)' : ''}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><td colSpan={7}><strong>{unpaid > 0 ? `${unpaid} vehicle${unpaid === 1 ? '' : 's'} not fully paid${totalLeft > 0 ? ` · still to collect ${formatMoney(totalLeft)}` : ''}` : untracked > 0 ? `${untracked} vehicle${untracked === 1 ? '' : 's'} with no installation price or payment in the Hub (older customer)` : 'Everything is collected.'}</strong></td></tr></tfoot>
      </table>
    </div>
  );
}
