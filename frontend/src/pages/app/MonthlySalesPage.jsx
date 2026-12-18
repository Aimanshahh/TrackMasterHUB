import { useEffect, useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { fetchMonthlySales } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Sales each month, by salesperson, with the totals. Shared by the manager and the admin. */
export default function MonthlySalesPage() {
  useDocumentTitle('Monthly sales');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [state, setState] = useState({ status: 'loading', data: null, error: null });

  useEffect(() => {
    const controller = new AbortController();
    setState((current) => ({ ...current, status: 'loading', error: null }));
    fetchMonthlySales(year, { signal: controller.signal })
      .then((payload) => setState({ status: 'ready', data: payload.data, error: null }))
      .catch((error) => { if (error.name !== 'AbortError') setState({ status: 'error', data: null, error: error.message }); });
    return () => controller.abort();
  }, [year]);

  const data = state.data;
  const thisMonth = new Date().getMonth();
  const isThisYear = data && data.year === new Date().getFullYear();

  return (
    <div className="invoices-page">
      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Sales by month</h2>
            <p className="panel__meta">
              {data ? `${data.totals.sales} sales in ${data.year} · ${formatMoney(data.totals.value)} in total` : 'Every sale, counted in the month it was made'}
            </p>
          </div>
          <label className="field" style={{ minWidth: 140 }}>
            <span className="field__label">Year</span>
            <select className="input" value={year} onChange={(event) => setYear(event.target.value)}>
              {(data?.years ?? [Number(year)]).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>

        {state.status === 'loading' && !data ? <p className="data-state" role="status">Loading sales…</p> : null}
        {state.error ? <p className="form-alert" role="alert">{state.error}</p> : null}

        {data ? (
          data.people.length === 0 ? <p className="panel__note">No sales were recorded in {data.year}.</p> : (
            <div className="table-wrap">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Salesperson</th>
                    {SHORT.map((label, index) => <th key={label} style={isThisYear && index === thisMonth ? { background: 'rgba(0,0,0,.05)' } : undefined}>{label}</th>)}
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((person) => (
                    <tr key={person.id}>
                      <td><strong>{person.name}</strong></td>
                      {person.months.map((month, index) => (
                        <td key={SHORT[index]} style={isThisYear && index === thisMonth ? { background: 'rgba(0,0,0,.05)' } : undefined}>
                          {month.sales ? <><strong>{month.sales}</strong><div className="ledger__sub">{formatMoney(month.value)}</div></> : <span className="ledger__sub">—</span>}
                        </td>
                      ))}
                      <td><strong>{person.sales}</strong><div className="ledger__sub">{formatMoney(person.value)}</div></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><strong>All salespeople</strong></td>
                    {data.months.map((month) => (
                      <td key={month.month}>{month.sales ? <><strong>{month.sales}</strong><div className="ledger__sub">{formatMoney(month.value)}</div></> : <span className="ledger__sub">—</span>}</td>
                    ))}
                    <td><strong>{data.totals.sales}</strong><div className="ledger__sub">{formatMoney(data.totals.value)}</div></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        ) : null}
        <p className="panel__note">Each cell shows the number of sales, with their value below. Cancelled sales and imported old vehicles are not counted.</p>
      </section>
    </div>
  );
}
