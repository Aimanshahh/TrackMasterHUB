import { useCallback, useState } from 'react';

const KEY = 'tm-letterhead-paper';

/**
 * "Print on letterhead paper": leave out the logo, header and footer because the paper
 * already carries them. The choice is remembered on this browser only.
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
