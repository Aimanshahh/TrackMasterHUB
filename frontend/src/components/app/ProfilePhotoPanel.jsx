import { useState } from 'react';

import { useAuth } from '../../context/auth.js';
import { saveProfilePhoto } from '../../lib/api.js';

/** Crops the middle square and shrinks it, so a large phone photo uploads quickly. */
async function toSquare(file, size = 256) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size, size);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    throw new Error('That file could not be read as a picture. Choose a JPG or PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function ProfilePhotoPanel() {
  const { user, refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(makePhoto) {
    setBusy(true);
    setError('');
    try {
      await saveProfilePhoto(await makePhoto());
      await refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function choose(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) save(() => toSquare(file));
  }

  return (
    <section className="sp-block">
      <header className="sp-block__head"><h3>Profile picture</h3></header>
      <div className="profile-photo">
        <span className="profile-photo__preview">
          {user?.photo ? <img src={user.photo} alt="Your profile picture" /> : (user?.name ?? '?').trim().charAt(0).toUpperCase()}
        </span>
        <label className="btn btn--outline btn--small">
          {busy ? 'Saving…' : user?.photo ? 'Change picture' : 'Add picture'}
          <input type="file" accept="image/*" hidden disabled={busy} onChange={choose} />
        </label>
        {user?.photo ? <button type="button" className="sp-text-btn" disabled={busy} onClick={() => save(async () => null)}>Remove</button> : null}
      </div>
      {error ? <p className="form-alert" role="alert">{error}</p> : null}
    </section>
  );
}
