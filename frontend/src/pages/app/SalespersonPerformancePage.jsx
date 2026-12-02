import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import Panel from '../../components/app/Panel.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import MonthlyTarget from '../../components/sales/MonthlyTarget.jsx';
import { fetchSalespersonPerformance, setSalespersonTarget } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

function formatDate(value) {
  return value ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)) : '—';
}

function TargetEditor({ id, current, onSaved }) {
  const [value, setValue] = useState(String(current ?? 0));
  const [state, setState] = useState({ busy: false, message: '', error: '' });

  async function save(event) {
    event.preventDefault();
    setState({ busy: true, message: '', error: '' });
    try {
      await setSalespersonTarget(id, Number(value));
      setState({ busy: false, message: 'Target saved.', error: '' });
      onSaved();
    } catch (error) {
      setState({ busy: false, message: '', error: error.message });
    }
  }

  return (
    <form className="target-editor" onSubmit={save}>
      <label className="field">
        <span className="field__label">Installations per month (0 clears the target)</span>
        <input className="input" type="number" inputMode="numeric" min="0" max="1000" step="1" value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <button type="submit" className="btn btn--primary btn--small" disabled={state.busy}>{state.busy ? 'Saving…' : 'Save target'}</button>
      {state.message ? <p className="form-notice" role="status">{state.message}</p> : null}
      {state.error ? <p className="form-alert" role="alert">{state.error}</p> : null}
    </form>
  );
}

const statusLabel = (value) => String(value ?? '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function SalespersonPerformancePage() {
  const { id } = useParams();
  useDocumentTitle('Salesperson performance');
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchSalespersonPerformance(id, { signal: controller.signal })
      .then((payload) => setState({ status: 'ready', data: payload.data, error: null }))
      .catch((error) => { if (error.name !== 'AbortError') setState({ status: 'error', data: null, error: error.message }); });
    return () => controller.abort();
  }, [id, reloadKey]);

  if (state.status === 'loading') return <p className="data-state" role="status">Loading salesperson profile…</p>;
  if (state.error) return <p className="app-notice app-notice--error" role="alert">{state.error}</p>;

  const { salesperson, metrics, recent, target, breakdowns } = state.data;
  const initials = salesperson.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('');
  const attention = [
    { label: 'Follow-ups overdue', value: metrics.overdueFollowUps },
    { label: 'Approvals waiting', value: metrics.pendingApprovals },
    { label: 'Open complaints', value: metrics.openComplaints },
  ];
  const needsAttention = attention.some((item) => item.value > 0);
  const stages = [
    ['completed', 'Completed', metrics.completedRequests],
    ['open', 'In progress', metrics.openRequests],
    ['other', 'Other', Math.max(0, metrics.totalRequests - metrics.completedRequests - metrics.openRequests)],
  ];
  const completionRate = metrics.totalRequests ? Math.round((metrics.completedRequests / metrics.totalRequests) * 100) : 0;
  const approvalRate = metrics.approvals ? Math.round((metrics.approved / metrics.approvals) * 100) : null;

  return (
    <div className="sp-page">
      <Link className="backlink" to="/admin/users">← Team accounts</Link>

      <section className="sp-head">
        <div className="sp-head__avatar" aria-hidden="true">{initials || '•'}</div>
        <div className="sp-head__who">
          <p className="app-page-head__eyebrow">Salesperson record</p>
          <h2>{salesperson.name}</h2>
          <p>
            <span className={`sp-pill ${salesperson.active ? 'sp-pill--ok' : 'sp-pill--off'}`}>{salesperson.active ? 'Active' : 'Inactive'}</span>
            <span>{salesperson.email}</span>
            <span>Joined {formatDate(salesperson.createdAt)}</span>
          </p>
        </div>
        <div className="sp-head__stats">
          <div><strong>{formatMoney(metrics.quotedRevenue)}</strong><span>Sales value{metrics.quotedDeals ? ` · ${metrics.quotedDeals} deals` : ''}</span></div>
          <div><strong>{metrics.completedRequests}</strong><span>Installations completed</span></div>
          <div><strong>{metrics.customers}</strong><span>Customers handled</span></div>
        </div>
      </section>

      <div className="sp-layout">
        <div className="sp-main">
          <Panel heading="Installation pipeline">
            {metrics.totalRequests ? (
              <div className="sp-pad">
                <div className="sp-bar" role="img" aria-label={`${metrics.completedRequests} completed, ${metrics.openRequests} in progress of ${metrics.totalRequests}`}>
                  {stages.map(([key, , count]) => (count ? <i key={key} className={`sp-bar__${key}`} style={{ flexGrow: count }} /> : null))}
                </div>
                <ul className="sp-legend">
                  {stages.map(([key, label, count]) => <li key={key}><i className={`sp-bar__${key}`} />{label}<strong>{count}</strong></li>)}
                  <li className="sp-legend__rate">{completionRate}% completed</li>
                </ul>
              </div>
            ) : <p className="panel__note">No installation requests yet.</p>}
            <div className="users-table-wrap"><table className="users-table"><thead><tr><th>Reference</th><th>Customer</th><th>Status</th><th className="sp-num">Value</th></tr></thead><tbody>
              {recent.jobs.length ? recent.jobs.map((row) => (
                <tr key={row.id}><td>{row.reference}</td><td>{row.customerName || '—'}</td><td><span className="status-badge">{statusLabel(row.status)}</span></td><td className="sp-num">{row.quotedPrice != null ? formatMoney(row.quotedPrice) : '—'}</td></tr>
              )) : <tr><td colSpan="4" className="sp-empty">Nothing yet.</td></tr>}
            </tbody></table></div>
          </Panel>

          <Panel heading="Recent customers">
            <div className="users-table-wrap"><table className="users-table"><thead><tr><th>Customer</th><th>Package</th><th>Added</th></tr></thead><tbody>
              {recent.customers.length ? recent.customers.map((row) => (
                <tr key={row.id}><td><strong>{row.name}</strong><small>{row.phone || 'No phone'}</small></td><td>{row.packageKey ? statusLabel(row.packageKey) : '—'}</td><td>{formatDate(row.createdAt)}</td></tr>
              )) : <tr><td colSpan="3" className="sp-empty">No customers yet.</td></tr>}
            </tbody></table></div>
          </Panel>
        </div>

        <aside className="sp-side">
          <Panel heading="Monthly installation target">
            <MonthlyTarget target={target} />
            {!target?.monthly ? <p className="panel__note">No target is set yet, so this salesperson sees no progress bar.</p> : null}
            <TargetEditor id={salesperson.id} current={target?.monthly} onSaved={() => setReloadKey((key) => key + 1)} />
          </Panel>

          <Panel heading="Needs attention">
            <ul className="sp-attn">
              {attention.map((item) => (
                <li key={item.label} data-hot={item.value > 0}><span>{item.label}</span><strong>{item.value}</strong></li>
              ))}
            </ul>
            {!needsAttention ? <p className="panel__note">Nothing is waiting on this salesperson.</p> : null}
            <dl className="sp-facts">
              <div><dt>Follow-ups planned</dt><dd>{metrics.followUps}</dd></div>
              <div><dt>Approvals accepted</dt><dd>{metrics.approved} of {metrics.approvals}{approvalRate != null ? ` (${approvalRate}%)` : ''}</dd></div>
              <div><dt>Complaints raised</dt><dd>{metrics.complaints}</dd></div>
            </dl>
          </Panel>

          <Panel heading="Recent activity">
            {recent.activity.length ? (
              <ol className="sp-timeline">
                {recent.activity.slice(0, 6).map((row, index) => <li key={`${row.type}-${row.createdAt}-${index}`}><strong>{row.label}</strong><span>{row.description}</span><time>{formatDate(row.createdAt)}</time></li>)}
              </ol>
            ) : <p className="panel__note">No activity recorded yet.</p>}
          </Panel>
        </aside>
      </div>
    </div>
  );
}
