import { useEffect, useRef, useState } from 'react';

const ITEMS = [
  { key: 'shezz', title: 'Fetch from Shezz', hint: 'Bring in the devices Shezz handed to each technician' },
  { key: 'check', title: 'Check against portal', hint: 'Find devices already on a vehicle or missing from the Hub' },
  { key: 'logins', title: 'Match customer logins', hint: 'Read each customer\'s real login from the portal by IMEI' },
  { key: 'fitted', title: 'Review fitted devices', hint: 'Send test-name devices back to technician stock' },
];

/** One button that holds the stock-sync actions. */
export default function SyncMenu({ onPick }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onClick(event) { if (root.current && !root.current.contains(event.target)) setOpen(false); }
    function onKey(event) { if (event.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="sync-menu" ref={root}>
      <button type="button" className="btn btn--outline btn--small" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Sync devices <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="sync-menu__list" role="menu">
          {ITEMS.map((item) => (
            <button key={item.key} type="button" role="menuitem" className="sync-menu__item" onClick={() => { setOpen(false); onPick(item.key); }}>
              <strong>{item.title}</strong>
              <small>{item.hint}</small>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
