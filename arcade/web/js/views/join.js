import { html, useState, useRef, useEffect } from '../lib.js';
import { api } from '../api.js';
import { state, set } from '../store.js';
import { sfx } from '../sfx.js';

export function Join({ onJoined }) {
  const [name, setName] = useState(localStorage.getItem('arcade.lastName') || '');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef();
  useEffect(() => ref.current && ref.current.focus(), []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api.join(name, pass);
      localStorage.setItem('arcade.lastName', r.player.name);
      sfx.coin();
      set({ me: r.player });
      onJoined();
    } catch (x) {
      setErr(x.message);
      sfx.back();
    } finally {
      setBusy(false);
    }
  }

  return html`
    <div class="join">
      <div class="join-card">
        <div class="logo big">
          <span class="logo-word">ARCADE</span>
          <span class="logo-sub">${state.games.length || 10} games · one cabinet</span>
        </div>
        <form onSubmit=${submit} autocomplete="off">
          <label for="pname">Choose your player name</label>
          <input id="pname" ref=${ref} maxlength="16" value=${name} placeholder="e.g. Pixel Pilot"
            onInput=${(e) => setName(e.target.value)} spellcheck="false" />
          ${state.needPassphrase && html`
            <label for="ppass">Arcade passphrase</label>
            <input id="ppass" type="password" value=${pass} onInput=${(e) => setPass(e.target.value)} />`}
          ${err && html`<p class="error" role="alert">${err}</p>`}
          <button class="btn coin" disabled=${busy || name.trim().length < 2}>
            <span class="coin-dot"></span> Insert coin
          </button>
          <p class="hint">2–16 letters, digits, spaces, - or _. Your name is shown to other players.</p>
        </form>
      </div>
    </div>`;
}
