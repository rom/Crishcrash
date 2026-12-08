// A tiny global store: components subscribe with useStore() and re-render
// on every change. The app's state is small, so this is plenty.
import { useEffect, useReducer } from './lib.js';

export const state = {
  config: null,
  me: null,
  needPassphrase: false,
  games: [],
  online: [],
  chat: [],
  scores: null,
  view: 'games', // games | fame | settings | play
  selected: 0,
  playing: null, // game object while a game is open
  connected: false,
  toasts: [],
  unread: 0,
  sidebar: true,
};

const subs = new Set();

export function set(patch) {
  Object.assign(state, typeof patch === 'function' ? patch(state) : patch);
  subs.forEach((f) => f());
}

export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    subs.add(force);
    force(); // catch up on any change made between render and subscribe
    return () => subs.delete(force);
  }, []);
  return state;
}

let toastId = 0;
export function toast(text, kind = 'info', ms = 4200) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts, { id, text, kind }].slice(-4) }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms);
}

export function gameById(id) {
  return state.games.find((g) => g.id === id);
}
