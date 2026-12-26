import { useState } from 'react';
import { Link } from 'react-router-dom';

import { formatDay } from '../../app/operations.js';
import CustomerPaymentDrawer from '../../components/billing/CustomerPaymentDrawer.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { announcePaymentsChanged, usePendingPayments } from '../../hooks/usePendingPayments.js';
import { recordCustomerPayment } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

const STATES = { unpaid: 'Not paid', partial: 'Part paid', untracked: 'Not recorded' };
const AGES = [['0-2', '0 to 2 days'], ['3-7', '3 to 7 days'], ['8-14', '8 to 14 days'], ['15+', '15 days or more']];
const NO_FILTERS = { q: '', salesperson: '', state: '', age: '' };

export default function ManagerPendingPaymentsPage() {
  useDocumentTitle('Pending payments');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [paying, setPaying] = useState(null);
  const pending = usePendingPayments(filters);
  const totals = pending.meta?.totals;
  const filtered = Object.values(filters).some(Boolean);
  const update = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));

  async function save(input) {
    await recordCustomerPayment(paying.customerId, input);
    pending.refresh();
    announcePaymentsChanged();
  }

  return (
    <div className="pending-payments">
      {totals ? (
        <dl className="pending-totals">
          <div className="pending-totals__main"><dt>Total to collect</dt><dd>{formatMoney(totals.toCollect)}</dd></div>
          <div><dt>Customers</dt><dd>{totals.customers}</dd></div>
          <div><dt>Vehicles</dt><dd>{totals.vehicles}</dd></div>
          <div><dt>Oldest</dt><dd>{totals.oldestDays} days</dd></div>
        </dl>
      ) : null}

      <div className="ledger-toolbar ledger-toolbar--payments">
        <div className="ledger-toolbar__search">
          <input className="input" aria-label="Search pending payments" placeholder="Customer, phone or vehicle number…" value={filters.q} onChange={update('q')} />
        </div>
        <label className="ledger-toolbar__field">
          <span>Salesperson</span>
          <select className="input" value={filters.salesperson} onChange={update('salesperson')}>
            <option value="">Everyone</option>
            {(pending.meta?.salespeople ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        <label className="ledger-toolbar__field">
          <span>Status</span>
          <select className="input" value={filters.state} onChange={update('state')}>
            <option value="">Any status</option>
            {Object.entries(STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="ledger-toolbar__field">
          <span>Age</span>
          <select className="input" value={filters.age} onChange={update('age')}>
            <option value="">Any age</option>
            {AGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {filtered ? <button type="button" className="sp-text-btn" onClick={() => setFilters(NO_FILTERS)}>Clear</button> : null}
      </div>

      {pending.error ? <p className="app-notice app-notice--error" role="alert">Pending payments could not be loaded: {pending.error}</p> : null}
      {pending.status === 'loading' ? <p className="data-state" role="status">Loading pending payments…</p> : null}
      {pending.status === 'ready' && pending.rows.length === 0 ? (
        <div className="app-empty">
          <h2>{filtered ? 'Nothing matches these filters' : 'Everything is collected'}</h2>
          <p>{filtered ? 'Clear the filters to see every pending payment.' : 'No new installation has money still to collect.'}</p>
        </div>
      ) : null}

      {pending.rows.length > 0 ? (
        <div className="ledger-scroll">
          <table className="ledger">
            <thead>
              <tr><th>Customer</th><th>Vehicle</th><th>Salesperson</th><th>Billed</th><th>Received</th><th>Left</th><th>Other charges left</th><th>Installed</th><th>Days pending</th><th>Status</th><th><span className="ledger__sr">Action</span></th></tr>
            </thead>
            <tbody>
              {pending.rows.map((row) => (
                <tr key={row.jobId}>
                  <td><Link className="ledger__link" to={`/manager/customers/${row.customerId}`}>{row.customerName}</Link><span className="ledger__sub">{row.phone}</span></td>
                  <td><span className="ledger__strong">{row.registration || row.reference}</span><span className="ledger__sub">{[row.label, row.removal === 'removed' ? 'Removed' : row.removal ? 'Transferred' : ''].filter(Boolean).join(' · ')}</span></td>
                  <td>{row.salesperson?.name ?? 'Unassigned'}</td>
                  <td>{row.billed === null ? 'No price' : formatMoney(row.billed)}</td>
                  <td>{formatMoney(row.paid)}</td>
                  <td>{row.left === null ? '—' : formatMoney(row.left)}</td>
                  <td>{row.extraLeft > 0 ? formatMoney(row.extraLeft) : '—'}</td>
                  <td>{formatDay(row.completedAt)}</td>
                  <td>{row.daysPending}</td>
                  <td><span className="pending-chip" data-state={row.state}>{STATES[row.state]}</span></td>
                  <td><button type="button" className="btn btn--outline btn--small" onClick={() => setPaying(row)}>Record payment</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {paying ? <CustomerPaymentDrawer key={paying.jobId} customer={{ name: paying.customerName }} rows={[paying]} open onClose={() => setPaying(null)} onSubmit={save} /> : null}
    </div>
  );
}
