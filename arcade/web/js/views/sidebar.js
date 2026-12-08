import { html, useState, useRef, useEffect } from '../lib.js';
import { state, set, toast, gameById } from '../store.js';
import { api } from '../api.js';
import { clock, initials, ago } from '../util.js';

function Avatar({ p }) {
  return html`<span class="avatar" style=${{ '--c': p.color }}>${initials(p.name)}</span>`;
}

export function Online() {
  const on = state.online;
  return html`
    <div class="online">
      <h3>Online <span class="count">${on.length}</span></h3>
      <ul>
        ${on.map((p) => {
          const g = p.game && gameById(p.game);
          return html`
            <li class=${state.me && p.name === state.me.name ? 'me' : ''}>
              <${Avatar} p=${p} />
              <span class="pn">${p.name}</span>
              <span class="pg">${g ? html`<i style=${{ background: g.color }}></i>${g.title}` : 'in the lobby'}</span>
            </li>`;
        })}
      </ul>
    </div>`;
}

export function Chat({ compact }) {
  const [text, setText] = useState('');
  const list = useRef();
  const max = (state.config && state.config.chatMaxLength) || 280;
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.chat.length]);
  async function send(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    try {
      await api.chat(t);
      setText('');
    } catch (x) {
      toast(x.message, 'error');
    }
  }
  if (state.config && !state.config.chat) return null;
  return html`
    <div class=${'chat' + (compact ? ' compact' : '')}>
      <h3>Lobby chat</h3>
      <ol class="msgs" ref=${list} aria-live="polite">
        ${state.chat.map((m) => html`
          <li class=${'msg msg-' + m.kind} key=${m.id}>
            ${m.kind === 'chat'
              ? html`<span class="t">${clock(m.time)}</span><b style=${{ color: m.color }}>${m.from}</b> ${m.text}`
              : html`<span class="t">${clock(m.time)}</span><em>${m.text}</em>`}
          </li>`)}
      </ol>
      <form class="say" onSubmit=${send}>
        <input value=${text} maxlength=${max} placeholder="Say something nice…" aria-label="Chat message"
          onInput=${(e) => setText(e.target.value)} />
        <button class="btn small" disabled=${!text.trim()} aria-label="Send">➤</button>
      </form>
    </div>`;
}

export function Sidebar() {
  return html`
    <aside class=${'sidebar' + (state.sidebar ? '' : ' hidden')}>
      <${Online} />
      <${Chat} />
    </aside>`;
}

export { ago };
