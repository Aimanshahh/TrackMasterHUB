import { useCallback, useState } from 'react';

const KEY = 'tm-letterhead-v2';

/**
 * Letterhead on = leave a clear band at the top and bottom (for pre-printed paper).
 * Off (the default) = the normal layout. Remembered on this browser only.
 */
export function useLetterhead() {
  const [on, setOn] = useState(() => {
    try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; }
  });
  const choose = useCallback((value) => {
    setOn(value);
    try { window.localStorage.setItem(KEY, value ? '1' : '0'); } catch { /* the choice just is not remembered */ }
  }, []);
  return [on, choose];
}
