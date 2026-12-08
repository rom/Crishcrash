// Thin client for the server JSON API. Every call degrades gracefully when
// the server is unreachable (the game is fully playable offline).

async function req(method, path, body) {
  const opt = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const r = await fetch(path, opt);
  let data = null;
  try {
    data = await r.json();
  } catch {
    data = null;
  }
  if (!r.ok) throw new Error((data && data.error) || `HTTP ${r.status}`);
  return data;
}

export const api = {
  config: () => req('GET', '/api/config'),
  session: (difficulty) => req('POST', '/api/session', { difficulty }),
  top: (difficulty = 'all') => req('GET', `/api/scores?difficulty=${encodeURIComponent(difficulty)}`),
  submit: (entry) => req('POST', '/api/scores', entry),
};
