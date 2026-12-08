import { html, useState, useEffect } from '../lib.js';
import { state, set, toast } from '../store.js';
import { api } from '../api.js';
import { BUTTONS, BUTTON_LABELS, PRESETS, effectiveRemap, keyLabel, saveSettings } from '../settings.js';

export function update(patch) {
  const s = { ...state.settings, ...patch };
  saveSettings(s);
  set({ settings: s });
}

function KeyBinder() {
  const s = state.settings;
  const remap = effectiveRemap(s);
  const [listen, setListen] = useState(null);
  useEffect(() => {
    if (!listen) return;
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') { setListen(null); return; }
      const next = { ...effectiveRemap(state.settings) };
      next[e.code] = listen;
      update({ preset: 'off', remap: next });
      setListen(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listen]);
  const keysFor = (b) => Object.keys(remap).filter((k) => remap[k] === b);
  const unbind = (code) => {
    const next = { ...effectiveRemap(state.settings) };
    delete next[code];
    update({ preset: 'off', remap: next });
  };
  return html`
    <div class="binds">
      ${BUTTONS.map((b) => html`
        <div class="bind-row">
          <span class="bname">${BUTTON_LABELS[b]}</span>
          <span class="bkeys">
            ${keysFor(b).length === 0 && html`<span class="small">game default</span>`}
            ${keysFor(b).map((k) => html`<button class="kbd x" title="Remove" onClick=${() => unbind(k)}>${keyLabel(k)} ✕</button>`)}
          </span>
          <button class=${'btn small' + (listen === b ? ' listening' : '')} onClick=${() => setListen(listen === b ? null : b)}>
            ${listen === b ? 'Press a key… (Esc cancels)' : '+ Add key'}
          </button>
        </div>`)}
    </div>`;
}

function PadTester() {
  const [pads, setPads] = useState([]);
  useEffect(() => {
    let raf;
    const loop = () => {
      const ps = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
      setPads(ps.map((p) => ({ id: p.id, mapping: p.mapping, buttons: p.buttons.map((b) => b.pressed), axes: [...p.axes] })));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  if (pads.length === 0) return html`<p class="small">No gamepad detected. Connect one and press any button.</p>`;
  return pads.map((p) => html`
    <div class="pad">
      <div class="small">${p.id} ${p.mapping === 'standard' ? '' : '(non-standard mapping)'}</div>
      <div class="pad-buttons">${p.buttons.map((on, i) => html`<span class=${on ? 'on' : ''}>${i}</span>`)}</div>
      <div class="pad-axes">${p.axes.slice(0, 4).map((a) => html`<span><i style=${{ transform: `translateX(${a * 100}%)` }}></i></span>`)}</div>
    </div>`);
}

export function Settings() {
  const s = state.settings;
  const [name, setName] = useState(state.me ? state.me.name : '');
  async function rename(e) {
    e.preventDefault();
    try {
      const r = await api.rename(name);
      set({ me: r.player });
      localStorage.setItem('arcade.lastName', r.player.name);
      toast('Name changed to ' + r.player.name, 'ok');
    } catch (x) {
      toast(x.message, 'error');
    }
  }
  async function logout() {
    await api.logout().catch(() => {});
    location.reload();
  }
  const Toggle = ({ k, label, hint }) => html`
    <label class="toggle">
      <input type="checkbox" checked=${!!s[k]} onChange=${(e) => update({ [k]: e.target.checked })} />
      <span class="sw"></span><span>${label}${hint && html`<small>${hint}</small>`}</span>
    </label>`;

  return html`
    <section class="settings">
      <h1>Settings</h1>
      <div class="set-grid">
        <div class="panel">
          <h2>Player</h2>
          <form class="row" onSubmit=${rename}>
            <input value=${name} maxlength="16" onInput=${(e) => setName(e.target.value)} aria-label="Player name" />
            <button class="btn small">Rename</button>
          </form>
          <button class="btn small ghost" onClick=${logout}>Leave the arcade</button>
        </div>

        <div class="panel wide">
          <h2>Keyboard</h2>
          <p class="small">One mapping for all games. Bind physical keys to arcade buttons, and every game receives the key it expects.
          Keys you do not bind keep working as each game defines them.</p>
          <div class="row presets">
            ${Object.entries(PRESETS).map(([k, p]) => html`
              <button class=${'btn small' + (s.preset === k && Object.keys(s.remap).length === 0 ? ' active' : '')}
                onClick=${() => update({ preset: k, remap: {} })}>${p.label}</button>`)}
          </div>
          <${KeyBinder} />
        </div>

        <div class="panel">
          <h2>Gamepad</h2>
          <${Toggle} k="gamepad" label="Gamepad support for every game" hint="Translated to key presses for games without native support" />
          <label class="slider"><span>Stick dead zone <b>${Math.round(s.deadzone * 100)}%</b></span>
            <input type="range" min="0.1" max="0.8" step="0.05" value=${s.deadzone} onInput=${(e) => update({ deadzone: Number(e.target.value) })} />
          </label>
          <p class="small">D-pad / left stick: directions · A B X Y · Start · Select. <b>Select + Start</b> (hold): back to the arcade. <b>Home</b>: arcade menu.</p>
          <${PadTester} />
        </div>

        <div class="panel">
          <h2>Leaving a game</h2>
          <label class="slider"><span>Hold <kbd>Esc</kbd> for <b>${(s.exitHold / 1000).toFixed(1)} s</b> to exit</span>
            <input type="range" min="400" max="2500" step="100" value=${s.exitHold} onInput=${(e) => update({ exitHold: Number(e.target.value) })} />
          </label>
          <label class="slider"><span>After a round, return to the arcade in <b>${s.autoReturn ? s.autoReturn + ' s' : 'never'}</b></span>
            <input type="range" min="0" max="60" step="5" value=${s.autoReturn} onInput=${(e) => update({ autoReturn: Number(e.target.value) })} />
          </label>
          <p class="small"><kbd>F9</kbd> opens the arcade menu inside any game.</p>
        </div>

        <div class="panel">
          <h2>Look & sound</h2>
          <${Toggle} k="motion" label="Animations" hint="Animated background and transitions" />
          <${Toggle} k="crt" label="CRT effect" hint="Scanlines and a soft vignette" />
          <${Toggle} k="sound" label="Menu sounds" />
          <label class="slider"><span>Volume <b>${Math.round(s.volume * 100)}%</b></span>
            <input type="range" min="0" max="1" step="0.05" value=${s.volume} onInput=${(e) => update({ volume: Number(e.target.value) })} />
          </label>
        </div>
      </div>
      <p class="small version">Arcade ${state.config && state.config.version}</p>
    </section>`;
}
