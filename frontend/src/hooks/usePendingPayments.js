import { useCallback, useEffect, useState } from 'react';

import { fetchPendingPayments } from '../lib/api.js';

const CHANGED = 'pending-payments-changed';
export const announcePaymentsChanged = () => window.dispatchEvent(new Event(CHANGED));

export function usePendingPayments({ q, salesperson, state, age }) {
  const [result, setResult] = useState({ status: 'loading', rows: [], meta: null, error: null });
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const payload = await fetchPendingPayments({ q, salesperson, state, age }, { signal: controller.signal });
        setResult({ status: 'ready', rows: payload.data, meta: payload.meta, error: null });
      } catch (error) {
        if (error.name !== 'AbortError') setResult((previous) => ({ ...previous, status: 'error', error: error.message }));
      }
    }, q ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [q, salesperson, state, age, version]);

  return { ...result, refresh };
}

/** Number of vehicles still owing, for the menu badge. */
export function usePendingPaymentCount(enabled) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const load = () => fetchPendingPayments().then((payload) => setCount(payload.meta.openVehicles)).catch(() => {});
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    window.addEventListener(CHANGED, load);
    return () => { clearInterval(timer); window.removeEventListener(CHANGED, load); };
  }, [enabled]);

  return count;
}
