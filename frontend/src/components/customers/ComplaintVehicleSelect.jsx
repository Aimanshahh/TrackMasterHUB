import { useEffect, useState } from 'react';

import { fetchComplaintVehicles } from '../../lib/api.js';

/** The vehicle a complaint is about. Loads the customer's installed vehicles; a vehicle is required. */
export default function ComplaintVehicleSelect({ customerId, value, onChange }) {
  const [vehicles, setVehicles] = useState([]);
  const [state, setState] = useState('idle');

  useEffect(() => {
    if (!customerId) {
      setVehicles([]);
      setState('idle');
      return undefined;
    }
    const controller = new AbortController();
    setState('loading');
    fetchComplaintVehicles(customerId, { signal: controller.signal })
      .then((payload) => {
        const list = payload?.data ?? [];
        setVehicles(list);
        setState('ready');
        if (list.length === 1) onChange(list[0].id);
        else if (!list.some((vehicle) => vehicle.id === value)) onChange('');
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') setState('error');
      });
    return () => controller.abort();
  }, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <label className="field field--full">
      <span className="field__label">Vehicle <i>Required</i></span>
      <select className="input" required value={value} onChange={(event) => onChange(event.target.value)} disabled={!customerId || state === 'loading'}>
        <option value="">{!customerId ? 'Select a customer first' : state === 'loading' ? 'Loading vehicles…' : 'Select the vehicle'}</option>
        {vehicles.map((vehicle) => (
          <option key={vehicle.id} value={vehicle.id}>{vehicle.registration || 'No plate'}{vehicle.label ? ` · ${vehicle.label}` : ''}</option>
        ))}
      </select>
      {state === 'ready' && vehicles.length === 0 ? <span className="field__hint">This customer has no installed vehicle yet, so a complaint cannot be logged.</span> : null}
      {state === 'error' ? <span className="field__hint">The vehicles could not be loaded.</span> : null}
    </label>
  );
}
