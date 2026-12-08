// JSON API client of the launcher. Every state changing request carries the
// X-Arcade header the server requires (CSRF protection).
async function req(method, path, body) {
  const opt = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' };
  if (method !== 'GET') opt.headers['X-Arcade'] = '1';
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const r = await fetch(path, opt);
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  if (!r.ok) {
    const e = new Error((data && data.error) || `HTTP ${r.status}`);
    e.status = r.status;
    e.data = data;
    throw e;
  }
  return data;
}

export const api = {
  config: () => req('GET', '/api/config'),
  me: () => req('GET', '/api/me'),
  join: (name, passphrase) => req('POST', '/api/session', { name, passphrase }),
  rename: (name) => req('POST', '/api/me', { name }),
  logout: () => req('POST', '/api/logout', {}),
  games: () => req('GET', '/api/games'),
  scores: () => req('GET', '/api/scores'),
  chat: (text) => req('POST', '/api/chat', { text }),
  presence: (game) => req('POST', '/api/presence', { game }),
  start: (id) => req('POST', `/api/games/${encodeURIComponent(id)}/start`, {}),
  played: (id) => req('POST', `/api/games/${encodeURIComponent(id)}/played`, {}),
};
