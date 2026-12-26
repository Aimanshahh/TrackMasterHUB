import { useState } from 'react';

import ProofPicker, { ProofImage } from './ProofPicker.jsx';
import { cancelTechnicianPayment, markTechnicianPaymentPaid } from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';

const KIND = { account: 'Account payment', individual: 'Individual installation', bulk: 'Bulk installation' };
const STATUS = { paid: 'Paid', pending: 'Pending', cancelled: 'Cancelled' };

function Row({ payment, technicianId, reload }) {
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (work) => { setBusy(true); setError(''); try { await work(); setExtra([]); await reload(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const proofs = [...payment.proofs, ...extra];

  return (
    <>
      <tr>
        <td><button type="button" className="field-link-button" onClick={() => setOpen((o) => !o)}>{payment.reference}</button>{payment.referenceNumber ? <span className="field-table__muted"> · {payment.referenceNumber}</span> : null}</td>
        <td>{KIND[payment.kind] ?? payment.kind}</td>
        <td><strong>{formatMoney(payment.amount)}</strong></td>
        <td>{payment.methodLabel}</td>
        <td><span className={`field-chip${payment.status === 'paid' ? '' : ' field-chip--plain'}`}>{STATUS[payment.status] ?? payment.status}</span></td>
        <td className="field-table__muted">{formatDateTime(payment.paidAt)}</td>
        <td className="field-table__muted">{payment.recordedByName || '—'} · {proofs.length} proof{proofs.length === 1 ? '' : 's'}</td>
      </tr>
      {open ? (
        <tr><td colSpan={7}>
          {payment.lines.length ? (
            <>
              <p><strong>{payment.lines.length} vehicle{payment.lines.length === 1 ? '' : 's'}</strong> — installation earnings {formatMoney(payment.installationTotal)}</p>
              {payment.slabs.length ? <ul>{payment.slabs.map((s, i) => <li key={i}>Vehicles {s.from}–{s.to ?? 'rest'} at {formatMoney(s.rate)}{s.remarks ? ` (${s.remarks})` : ''}</li>)}</ul> : null}
              <ul>{payment.lines.map((l) => <li key={l.earning}>{l.position}. {l.registration || '—'}{l.station ? ` · ${l.station}` : ''} — {formatMoney(l.rate)}{l.overridden ? ' (own rate)' : ''}</li>)}</ul>
              {payment.additions.map((a, i) => <p key={`a${i}`}>+ {a.category} {formatMoney(a.amount)} — {a.reason} <small>({a.addedByName}, {formatDateTime(a.addedAt)})</small></p>)}
              {payment.deductions.map((a, i) => <p key={`d${i}`}>− {a.category} {formatMoney(a.amount)} — {a.reason}{a.remarks ? ` (${a.remarks})` : ''} <small>({a.addedByName}, {formatDateTime(a.addedAt)})</small></p>)}
            </>
          ) : null}
          {payment.remarks ? <p>Remarks: {payment.remarks}</p> : null}
          {proofs.length ? <div className="redo-photos">{proofs.map((p) => <ProofImage key={p.id} proof={p} />)}</div> : <p className="field-note">No screenshot uploaded.</p>}
          {payment.status !== 'cancelled' ? <ProofPicker technicianId={technicianId} paymentId={payment.id} proofs={extra} onChange={setExtra} label="Add more screenshots" /> : null}
          {payment.status === 'pending' ? (
            <div className="field-row">
              <button type="button" className="btn btn--primary btn--small" disabled={busy} onClick={() => act(() => markTechnicianPaymentPaid(payment.id, {}))}>Mark as paid</button>
              <button type="button" className="btn btn--outline btn--small" disabled={busy} onClick={() => window.confirm('Cancel this pending payment? Its installations become payable again.') && act(() => cancelTechnicianPayment(payment.id))}>Cancel payment</button>
            </div>
          ) : null}
          {error ? <p className="field-message field-message--error" role="alert">{error}</p> : null}
        </td></tr>
      ) : null}
    </>
  );
}

/** Every payment made to a technician, with its breakdown and screenshots. */
export default function PaymentHistory({ payments, technicianId, reload }) {
  if (!payments.length) return <p className="field-note">No payment has been recorded for this technician yet.</p>;
  return (
    <div className="field-table-wrap">
      <table className="field-table">
        <thead><tr><th>Reference</th><th>Type</th><th>Amount</th><th>Method</th><th>Status</th><th>Date</th><th>Recorded by</th></tr></thead>
        <tbody>{payments.map((p) => <Row key={p.id} payment={p} technicianId={technicianId} reload={reload} />)}</tbody>
      </table>
    </div>
  );
}
