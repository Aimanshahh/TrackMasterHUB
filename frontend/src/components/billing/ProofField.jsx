import { useState } from 'react';

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const LIMIT = 450 * 1024;

/** Shrinks a screenshot until it fits the size limit, so a phone photo or full-screen capture never gets refused. */
async function fitImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('That image could not be read.'));
      element.src = url;
    });
    let scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', attempt < 3 ? 0.82 : 0.65);
      if (dataUrl.length * 0.75 <= LIMIT) return dataUrl;
      scale *= 0.75;
    }
    throw new Error('That image is too large. Please use a smaller screenshot.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Optional payment screenshot. `value` is { name, mimeType, dataUrl } or null. */
export default function ProofField({ value, onChange, label = 'Payment screenshot' }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function pick(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError(null);
    if (!file) return;
    if (!TYPES.includes(file.type)) return setError('Please choose a JPG, PNG or WebP image.');
    setBusy(true);
    try {
      const dataUrl = file.size <= LIMIT && file.type !== 'image/webp' ? await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('That image could not be read.'));
        reader.readAsDataURL(file);
      }) : await fitImage(file);
      onChange({ name: file.name, mimeType: dataUrl.slice(5, dataUrl.indexOf(';')), dataUrl });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="field field--full">
      <span className="field__label">{label} <i>Optional</i></span>
      {value ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <img src={value.dataUrl} alt="Payment screenshot" style={{ height: 64, borderRadius: 6, border: '1px solid var(--line, #ddd)' }} />
          <span className="field__hint">{value.name}</span>
          <button type="button" className="btn btn--outline btn--small" onClick={() => onChange(null)}>Remove</button>
        </div>
      ) : (
        <input className="input" type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} disabled={busy} />
      )}
      {busy ? <span className="field__hint">Preparing the image…</span> : null}
      {error ? <span className="field__hint" style={{ color: 'var(--danger, #c62828)' }}>{error}</span> : <span className="field__hint">A screenshot of the transfer or receipt. You can skip it.</span>}
    </div>
  );
}
