import { useEffect, useState } from 'react';

import { fetchRedoPhotoBlob } from '../../lib/api.js';

/** Loads a REDO photo with the signed-in session (a plain <img src> would not carry the token). */
export default function RedoPhoto({ photo, onRemove }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let url = '';
    let alive = true;
    fetchRedoPhotoBlob(photo.id).then((blob) => {
      if (!alive) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }).catch(() => {});
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [photo.id]);
  return (
    <figure className="redo-photo">
      {src ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`${photo.label} photo`} loading="lazy" /></a> : <div className="redo-photo__blank">Loading…</div>}
      <figcaption>{photo.label}{onRemove ? <> · <button type="button" className="ops-link" onClick={() => onRemove(photo)}>Remove</button></> : null}</figcaption>
    </figure>
  );
}
