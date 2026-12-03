import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import logoUrl from '../../assets/brand/trackmaster-logo.png';
import { BUSINESS, BUSINESS_DETAILS_INCOMPLETE } from '../../content/business.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { fetchRefundRequest } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import '../../styles/invoice-print.css';

const day = (value) => (value ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)) : '—');

/** The itemised statement for a refund: what was paid, what the company keeps and why, and what goes back. */
export default function RefundSettlementPrintPage() {
  const { refundId } = useParams();
  const [state, setState] = useState({ status: 'loading', row: null, error: null });
  useDocumentTitle(state.row ? `Refund settlement ${state.row.reference}` : 'Refund settlement');

  useEffect(() => {
    const controller = new AbortController();
    fetchRefundRequest(refundId, { signal: controller.signal })
      .then((payload) => setState({ status: 'ready', row: payload.data, error: null }))
      .catch((error) => { if (error.name !== 'AbortError') setState({ status: 'error', row: null, error: error.message }); });
    return () => controller.abort();
  }, [refundId]);

  if (state.status === 'loading') return <p className="inv-state" role="status">Loading document…</p>;
  if (state.status === 'error') return <div className="inv-state" role="alert"><p>The document could not be opened: {state.error}</p><button type="button" className="btn btn--outline" onClick={() => window.history.back()}>Go back</button></div>;
  const { row } = state;

  return (
    <div className="inv-shell">
      <div className="inv-toolbar">
        <button type="button" className="btn btn--outline btn--small" onClick={() => window.history.back()}>← Back</button>
        <div className="inv-toolbar__right">
          <span className="inv-toolbar__hint">Choose “Save as PDF” in the print window to download a PDF.</span>
          <button type="button" className="btn btn--primary btn--small" onClick={() => window.print()}>Print / Save as PDF</button>
        </div>
      </div>
      {BUSINESS_DETAILS_INCOMPLETE ? <p className="inv-warning">Shop address, phone and tax number are still placeholders. Update <code>frontend/src/content/business.js</code> before giving this to a customer.</p> : null}
      <article className="inv-sheet" data-tone="paid">
        <header className="inv-head">
          <div className="inv-brand">
            <img src={logoUrl} alt="" className="inv-logo" />
            <div>
              <strong className="inv-brand__name">{BUSINESS.legalName.startsWith('TODO') ? BUSINESS.name : BUSINESS.legalName}</strong>
              <span>{BUSINESS.address}</span>
              <span>{BUSINESS.phone} · {BUSINESS.email}</span>
              <span>Tax / registration no.: {BUSINESS.taxNumber}</span>
            </div>
          </div>
          <div className="inv-title"><h1>Refund settlement</h1><p className="inv-ref">{row.reference}</p></div>
        </header>

        <section className="inv-meta">
          <div><h2>Customer</h2><p className="inv-strong">{row.customer.name}</p>{row.vehicle.registration ? <p>{[row.vehicle.label, row.vehicle.registration].filter(Boolean).join(' · ')}</p> : null}</div>
          <dl>
            <div><dt>Date</dt><dd>{day(row.decidedAt ?? row.createdAt)}</dd></div>
            <div><dt>Against invoice</dt><dd>{row.invoice.reference}</dd></div>
            {row.removalReference ? <div><dt>Removal job</dt><dd>{row.removalReference}</dd></div> : null}
            <div><dt>Approved by</dt><dd>{row.decidedByName || '—'}</dd></div>
          </dl>
        </section>

        <table className="inv-lines">
          <thead><tr><th scope="col">Description</th><th scope="col" className="inv-num">Amount</th></tr></thead>
          <tbody>
            <tr><td><span className="inv-strong">Amount received from the customer</span></td><td className="inv-num">{formatMoney(row.receivedAmount)}</td></tr>
            {row.deductions.map((line) => <tr key={line.label}><td>Less: {line.label}</td><td className="inv-num">−{formatMoney(line.amount)}</td></tr>)}
            <tr><td><span className="inv-strong">Refunded to the customer</span></td><td className="inv-num"><span className="inv-strong">{formatMoney(row.refundAmount)}</span></td></tr>
          </tbody>
        </table>

        <footer className="inv-foot">
          <p>Reason: {row.reason}. The charges above are kept by the company. The refunded amount was paid back to the customer by {row.method.replace(/_/g, ' ')}.</p>
          <div className="inv-sign"><span>Customer signature</span><span>Authorised signature</span></div>
        </footer>
      </article>
      <p className="inv-back no-print"><Link to="/">Return to the app</Link></p>
    </div>
  );
}
