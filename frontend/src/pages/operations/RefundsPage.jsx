import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../../context/auth.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import {
  approveRefundRequest, createRefundRequest, fetchRefundRequests, rejectRefundRequest, searchRefundInvoices,
} from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';

const STATUS = { requested: ['Waiting for admin', 'active'], approved: ['Approved', 'done'], rejected: ['Rejected', 'muted'] };
const PRESETS = ['Installation charge', 'Removal charge', 'Other charge'];

/** Operations picks the invoice, types what the company keeps, and the rest is the refund. */
function NewRefundDrawer({ onClose, onDone }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState(null);
  const [lines, setLines] = useState([{ label: 'Installation charge', amount: '' }, { label: 'Removal charge', amount: '' }]);
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (picked || q.trim().length < 2) { setFound([]); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchRefundInvoices(q.trim(), { signal: controller.signal })
        .then((payload) => setFound(payload.data ?? []))
        .catch((err) => { if (err.name !== 'AbortError') setError(err.message); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [q, picked]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const kept = lines.reduce((sum, line) => sum + (Number(line.amount) > 0 ? Number(line.amount) : 0), 0);
  const limit = picked ? Math.min(picked.received, picked.netAmount) : 0;
  const refund = picked ? picked.received - kept : 0;
  const tooMuch = kept > limit;
  const update = (index, patch) => setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  async function save() {
    setBusy(true); setError('');
    try {
      await createRefundRequest({
        invoiceId: picked.id, reason, method,
        deductions: lines.filter((line) => line.label.trim() || line.amount).map((line) => ({ label: line.label, amount: Number(line.amount) })),
      });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close refund form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="refund-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Refund</p>
            <h2 className="drawer__title" id="refund-title">Request a refund</h2>
            <p className="drawer__subtitle">List what the company keeps. The rest goes back to the customer once the admin approves.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={(event) => { event.preventDefault(); if (picked && !tooMuch && reason.trim().length >= 3) save(); }}>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {!picked ? (
            <>
              <div className="drawer__section-label">Invoice</div>
              <label className="field">
                <span className="field__label">Customer name, phone, registration or invoice number</span>
                <input className="input" value={q} onChange={(event) => setQ(event.target.value)} autoFocus />
              </label>
              {found.map((invoice) => (
                <div className="panel__note" key={invoice.id}>
                  <strong>{invoice.reference}</strong> · {invoice.customerName}{invoice.registration ? ` · ${invoice.registration}` : ''}<br />
                  Billed {formatMoney(invoice.netAmount)} · company holds {formatMoney(invoice.received)}<br />
                  {invoice.refundPending
                    ? <span className="ops-cell-muted">A refund is already waiting for approval on this invoice.</span>
                    : <button type="button" className="ops-link" onClick={() => setPicked(invoice)}>Select this invoice</button>}
                </div>
              ))}
              {!found.length && q.trim().length >= 2 ? <p className="field__hint">No issued invoice with money received matches.</p> : null}
            </>
          ) : (
            <>
              <div className="panel__note">
                <strong>{picked.reference}</strong> · {picked.customerName}{picked.registration ? ` · ${picked.registration}` : ''}<br />
                The company is holding <strong>{formatMoney(picked.received)}</strong> on this invoice.<br />
                <button type="button" className="ops-link" onClick={() => setPicked(null)}>Choose a different invoice</button>
              </div>

              <div className="drawer__section-label">What the company keeps</div>
              {lines.map((line, index) => (
                <div className="refund-line" key={index}>
                  <input className="input" aria-label="Deduction name" value={line.label} onChange={(event) => update(index, { label: event.target.value })} placeholder="Charge name" />
                  <input className="input" aria-label="Deduction amount" type="number" inputMode="decimal" min="0" value={line.amount} onChange={(event) => update(index, { amount: event.target.value })} placeholder="Amount" />
                  <button type="button" className="ops-link" onClick={() => setLines((current) => current.filter((_, i) => i !== index))} aria-label="Remove this line">Remove</button>
                </div>
              ))}
              <div className="refund-presets">
                {PRESETS.map((label) => <button key={label} type="button" className="ops-link" onClick={() => setLines((current) => [...current, { label, amount: '' }])}>+ {label}</button>)}
              </div>

              <dl className="refund-sum">
                <div><dt>Held on this invoice</dt><dd>{formatMoney(picked.received)}</dd></div>
                <div><dt>Company keeps</dt><dd>{formatMoney(kept)}</dd></div>
                <div className={tooMuch ? 'is-bad' : 'is-total'}><dt>Goes back to the customer</dt><dd>{tooMuch ? 'Deductions are too high' : formatMoney(refund)}</dd></div>
              </dl>

              <label className="field">
                <span className="field__label">Why is the customer being refunded?</span>
                <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={400} />
              </label>
              <label className="field">
                <span className="field__label">How will the money go back</span>
                <select className="input" value={method} onChange={(event) => setMethod(event.target.value)}>
                  <option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="jazzcash">JazzCash</option><option value="easypaisa">Easypaisa</option><option value="cheque">Cheque</option><option value="other">Other</option>
                </select>
              </label>
            </>
          )}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={busy || !picked || tooMuch || reason.trim().length < 3}>{busy ? 'Sending…' : 'Send for approval'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function RefundsPage() {
  useDocumentTitle('Refunds');
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canRequest = user?.role === 'admin' || user?.role === 'operations';
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });
  const [creating, setCreating] = useState(false);
  const [deciding, setDeciding] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetchRefundRequests()
      .then((payload) => setState({ status: 'ready', rows: payload.data ?? [], error: null }))
      .catch((error) => setState({ status: 'error', rows: [], error: error.message }));
  }, []);
  useEffect(load, [load]);

  async function decide() {
    setBusy(true);
    try {
      if (deciding.action === 'approve') await approveRefundRequest(deciding.row.id, { note });
      else await rejectRefundRequest(deciding.row.id, { note });
      setDeciding(null); setNote(''); load();
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="inventory-toolbar">
        <p>When a customer wants their money back, Operations lists what the company keeps (installation charge, removal charge and so on). Only the admin can approve. Approval credits the invoice and records the refund, and the settlement can be printed for the customer.</p>
        <div className="inventory-toolbar__actions">
          {canRequest ? <button type="button" className="btn btn--primary btn--small" onClick={() => setCreating(true)}>Request a refund</button> : null}
        </div>
      </div>
      {state.error ? <p className="app-notice app-notice--error" role="alert">{state.error}</p> : null}
      {state.status === 'loading' ? <p className="data-state" role="status">Loading refunds…</p> : null}
      {state.status === 'ready' && !state.rows.length ? <div className="app-empty"><h2>No refund requests yet</h2><p>Use “Request a refund” when a customer asks for their money back.</p></div> : null}

      <ul className="refund-cards">
        {state.rows.map((row) => (
          <li className="refund-card" key={row.id}>
            <header>
              <div><strong>{row.customer.name}</strong><span>{row.reference} · {row.invoice.reference}{row.vehicle.registration ? ` · ${row.vehicle.registration}` : ''}</span></div>
              <span className="ops-status" data-tone={STATUS[row.status][1]}>{STATUS[row.status][0]}</span>
            </header>
            <dl>
              <div><dt>Held</dt><dd>{formatMoney(row.receivedAmount)}</dd></div>
              <div><dt>Company keeps</dt><dd>{formatMoney(row.deductionsTotal)}</dd></div>
              <div className="is-total"><dt>Refund</dt><dd>{formatMoney(row.refundAmount)}</dd></div>
            </dl>
            <p className="refund-card__lines">{row.deductions.length ? row.deductions.map((line) => `${line.label} ${formatMoney(line.amount)}`).join(' · ') : 'No deductions'}</p>
            <p className="refund-card__reason">{row.reason}<small> · asked by {row.requestedByName || '—'} on {formatDateTime(row.createdAt)}</small></p>
            {row.decidedByName ? <p className="refund-card__reason"><small>{row.status === 'approved' ? 'Approved' : 'Rejected'} by {row.decidedByName} on {formatDateTime(row.decidedAt)}{row.decisionNote ? ` · ${row.decisionNote}` : ''}</small></p> : null}
            <footer>
              {row.status === 'approved' ? <Link className="ops-link" to={`/refunds/${row.id}/print`}>Print settlement</Link> : null}
              {row.status === 'requested' && isAdmin ? (
                <>
                  <button type="button" className="btn btn--primary btn--small" onClick={() => { setDeciding({ row, action: 'approve' }); setNote(''); }}>Approve</button>
                  <button type="button" className="btn btn--outline btn--small" onClick={() => { setDeciding({ row, action: 'reject' }); setNote(''); }}>Reject</button>
                </>
              ) : null}
              {row.status === 'requested' && !isAdmin ? <small>Waiting for the admin to approve.</small> : null}
            </footer>
          </li>
        ))}
      </ul>

      {deciding ? (
        <div className="drawer-root" role="presentation">
          <button type="button" className="drawer-backdrop" onClick={() => setDeciding(null)} aria-label="Close" />
          <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="decide-title">
            <header className="drawer__head">
              <div><p className="drawer__eyebrow">Refund {deciding.row.reference}</p><h2 className="drawer__title" id="decide-title">{deciding.action === 'approve' ? 'Approve this refund' : 'Reject this refund'}</h2></div>
              <button type="button" className="drawer__close" onClick={() => setDeciding(null)} aria-label="Close">×</button>
            </header>
            <form className="drawer__form" onSubmit={(event) => { event.preventDefault(); decide(); }}>
              <p className="panel__note">{deciding.action === 'approve'
                ? `${formatMoney(deciding.row.refundAmount)} goes back to ${deciding.row.customer.name}; the company keeps ${formatMoney(deciding.row.deductionsTotal)}. A credit note and a refund are recorded on ${deciding.row.invoice.reference}.`
                : 'The invoice is left exactly as it is.'}</p>
              <label className="field">
                <span className="field__label">{deciding.action === 'approve' ? 'Note (optional)' : 'Why is it rejected?'}</span>
                <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={400} autoFocus />
              </label>
              <footer className="drawer__foot">
                <button type="button" className="btn btn--outline" onClick={() => setDeciding(null)} disabled={busy}>Cancel</button>
                <button type="submit" className="btn btn--primary" disabled={busy || (deciding.action === 'reject' && note.trim().length < 3)}>{busy ? 'Saving…' : deciding.action === 'approve' ? 'Approve refund' : 'Reject'}</button>
              </footer>
            </form>
          </section>
        </div>
      ) : null}

      {creating ? <NewRefundDrawer onClose={() => setCreating(false)} onDone={() => { setCreating(false); load(); }} /> : null}
    </>
  );
}
