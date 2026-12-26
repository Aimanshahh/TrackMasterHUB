import { useEffect, useState } from 'react';

import { fetchPaymentProofBlob, uploadPaymentProof } from '../../lib/api.js';

/** Shrinks a screenshot to a JPEG under the server limit. */
export async function shrinkImage(file) {
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Only JPG, JPEG or PNG screenshots can be uploaded.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length < 900000) return url;
  }
  throw new Error('That screenshot is too large to upload.');
}

/** A payment screenshot, loaded with the signed-in session. */
export function ProofImage({ proof }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true; let url = '';
    fetchPaymentProofBlob(proof.id).then((blob) => { if (alive) { url = URL.createObjectURL(blob); setSrc(url); } }).catch(() => {});
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [proof.id]);
  return (
    <figure className="redo-photo">
      {src ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={proof.name} loading="lazy" /></a> : <div className="redo-photo__blank">Loading…</div>}
      <figcaption>{proof.uploadedByName}{proof.uploadedAt ? ` · ${new Date(proof.uploadedAt).toLocaleDateString()}` : ''}</figcaption>
    </figure>
  );
}

/** Picks and uploads payment screenshots. Calls onChange with the staged proof records. */
export default function ProofPicker({ technicianId, paymentId, proofs, onChange, label = 'Payment screenshots (JPG or PNG)' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function add(event) {
    const files = [...event.target.files];
    event.target.value = '';
    setBusy(true); setError('');
    try {
      const added = [];
      for (const file of files) added.push(await uploadPaymentProof(technicianId, { name: file.name, dataUrl: await shrinkImage(file), paymentId }));
      onChange([...proofs, ...added]);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="field-field">
      <span>{label}</span>
      <input type="file" accept="image/jpeg,image/png" multiple onChange={add} disabled={busy} />
      {busy ? <small>Uploading…</small> : null}
      {error ? <small role="alert" style={{ color: 'crimson' }}>{error}</small> : null}
      {proofs.length ? <div className="redo-photos">{proofs.map((proof) => <ProofImage key={proof.id} proof={proof} />)}</div> : null}
    </div>
  );
}
