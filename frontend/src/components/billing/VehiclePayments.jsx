import { installationRows } from '../../../../backend/src/utils/paymentRules.js';
import { formatMoney } from '../../lib/format.js';
import { amcToneColor, getAmcPaymentView } from '../../utils/amcStatus.js';

/** One row per vehicle, from the same rules the server uses. */
export function vehiclePaymentRows(jobs, invoices, payments) {
  return installationRows(jobs, invoices, payments);
}

const LABEL = { paid: 'Paid', partial: 'Part paid', unpaid: 'Not paid', untracked: 'Not recorded' };

export default function VehiclePayments({ rows }) {
  if (!rows.length) return <p className="panel__note">No finished installation yet.</p>;
  const totalLeft = rows.reduce((total, row) => total + (row.left ?? 0) + row.extraLeft, 0);
  const unpaid = rows.filter((row) => (row.left ?? 0) + row.extraLeft > 0).length;
  const untracked = rows.filter((row) => row.state === 'untracked').length;
  return (
    <div className="table-wrap">
      <table className="ledger">
        <thead>
          <tr><th>Vehicle</th><th>Billed</th><th>Received</th><th>Left</th><th>Status</th><th>Other charges</th><th>AMC</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const amc = getAmcPaymentView(row.amcPaid, row.amcExpiry);
            return (
              <tr key={row.jobId}>
                <td><strong>{row.registration || row.reference}</strong><div className="ledger__sub">{row.label}</div>{row.sharedRefs?.length ? <div className="ledger__sub">On invoice {row.sharedRefs.join(', ')}</div> : null}</td>
                <td>{row.billed === null ? 'No price' : formatMoney(row.billed)}</td>
                <td>{formatMoney(row.paid)}</td>
                <td data-due={(row.left ?? 1) > 0}>{row.left === null ? '—' : formatMoney(row.left)}</td>
                <td><span className="pill" style={{ color: row.state === 'paid' ? 'var(--ok, #1a7f37)' : row.state === 'untracked' ? 'var(--muted, #6b7280)' : 'var(--danger, #c62828)', fontWeight: 600 }}>{LABEL[row.state]}</span>{row.state === 'untracked' ? <div className="ledger__sub">No installation price or payment in the Hub</div> : null}</td>
                <td>{row.extraCount ? `${formatMoney(row.extraBilled)}${row.extraLeft > 0 ? ` · ${formatMoney(row.extraLeft)} left` : ' · paid'}` : '—'}</td>
                <td>
                  <span className="pill" style={{ color: amcToneColor[amc.tone], fontWeight: 600 }}>{amc.text}</span>
                  {row.amcPaid ? <div className="ledger__sub">{formatMoney(row.amcPaid)} received</div> : null}
                  {amc.detail ? <div className="ledger__sub">{amc.detail}</div> : null}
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
