# Arcade: design

This document describes how the Arcade turns ten independent browser games
into one cabinet with a shared menu, chat, hall of fame and input settings,
without changing the games. Usage is in [USAGE.md](USAGE.md). Hardening is
in [SECURITY.md](SECURITY.md).

## 1. Goals and constraints

- **No changes to the games.** Each game is its own repository, written in
  Go with a browser client. The games have their own servers, score APIs,
  key bindings and (sometimes) gamepad code. The arcade must work with them
  as they are, and keep working when they are updated.
- **One experience.** The arcade has one name per player, one chat and one
  list of who is online. It has one hall of fame, one key mapping and
  gamepad support for every game, and it always offers a way back to the
  menu.
- **Isolation.** A broken or compromised game must not reach the launcher's
  sessions, the other games or the host.
- **First impression.** The launcher is what visitors see first, so it must
  look and feel like a polished arcade cabinet on a TV with a gamepad, on a
  laptop and on a phone.
- **Simple operations.** One static binary, one JSON file, no database, no
  build step for the UI.

## 2. Architecture

```
                         browser
   ┌───────────────────────────────────────────────────────────┐
   │  launcher UI  (Preact, origin A = :8080)                  │
   │   ├─ menu, hall of fame, settings, chat, online  ◄── SSE  │
   │   └─ <iframe src=origin B>  ◄── postMessage ──►  bridge.js│
   │                                  game client (origin B)   │
   └───────────┬────────────────────────────┬──────────────────┘
               │ :8080                      │ :8081..8090  (or <id>.domain)
   ┌───────────▼────────────────────────────▼──────────────────┐
   │ arcade (one Go process)                                   │
   │  server ── hub (sessions, presence, chat, SSE)            │
   │    │    ── halloffame (polls score APIs, medals)          │
   │    │    ── static UI (embedded)                           │
   │  gateway[i] ── reverse proxy, header rewrite,             │
   │    │           bridge injection                           │
   │  supervisor ── start / health / restart / idle stop       │
   └────┬──────────────────────────────────────────────────────┘
        │ fork+exec "arcade __sandbox-exec" (Landlock, seccomp, rlimits)
        ▼            exec
   game servers on 127.0.0.1:19100..19109, each with its own data directory
```

The packages, all under `internal/arcade/`, form a reusable engine layer.
None of them knows about a particular game: the catalog in
`configs/arcade.json` is the only place where the ten games are described.

| Package | Responsibility |
|---------|----------------|
| `config` | Loads the configuration (JSON, `ARCADE_*` env vars, flags), validates it strictly and computes the origins and ports of every game. |
| `spawn` | Starts a game: the launcher re-executes itself as `arcade __sandbox-exec`. That helper sets rlimits, Landlock and seccomp for this one game, then `execve`s the game binary. |
| `supervisor` | Lifecycle of each game: `stopped → starting → running`, health checks, restart with back-off (1, 2, 4, 8 s), `failed` after 5 crashes in 2 minutes with a retry 2 minutes later, idle stop, on-demand start, a log ring of 300 lines and a clean shutdown (SIGTERM to the process group, SIGKILL after 5 s). |
| `gateway` | The reverse proxy of one game (section 4). |
| `hub` | Player sessions, names, presence, chat, moderation, the server-sent event stream and persistence. |
| `halloffame` | Reads each game's own score API over loopback, maps the JSON to `{name, score, detail, date}`, merges, keeps the history, announces records and computes medals. |
| `server` | HTTP routing, the launcher API, security headers, CSRF and rate limits, TLS with hot reload, and the HTTP→HTTPS redirect with the ACME webroot. |
| `arcade/web` | The launcher UI and the bridge script, embedded with `go:embed`. |

`cmd/arcade/main.go` wires the packages together. It loads and checks the
configuration, creates the state directories and opens all listeners.
Then it applies the sandbox to itself, starts the games and serves.

## 3. One origin per game

Games use absolute paths (`/api/scores`, `/assets/...`), keep settings in
localStorage and sometimes set cookies. They cannot share an origin with
the launcher or with each other. They also must not, for security reasons:
a game must not be able to read the launcher's session or another game's
data.

So every game gets its own origin:

- **Port routing** (default): `http://host:8081`, `http://host:8082`, … are
  separate origins, so the games need no DNS and no path rewriting.
- **Subdomain routing**: `https://tetrox.arcade.example.com`. One listener
  on 443 dispatches by `Host`.

The browser enforces the isolation. The launcher frames each game in an
`<iframe>`. Its CSP allows exactly the game origins as `frame-src`, and the
two sides talk only through `postMessage`, which both sides check against
the expected origin.

Cookies are not isolated by port. In port routing a game could therefore
receive the launcher's session cookie. The gateway strips that cookie from
every request and drops any `Set-Cookie` that uses its name.
`SameSite=Strict`, `HttpOnly` and CSRF checks that depend on the origin
protect the launcher API as well (see [SECURITY.md](SECURITY.md)).

## 4. The gateway

Each game's public listener is a `gateway.Handler` around
`httputil.ReverseProxy`:

**Requests**
- keep the public `Host`, because games build URLs and check `Origin`
  against it;
- add `X-Forwarded-For`/`-Proto`. Unless `trustProxyHeaders` is set, any
  address the client claims is replaced by the real one, because games rate
  limit by it;
- remove the launcher cookie;
- for page loads (`Sec-Fetch-Dest: document|iframe`), remove `If-None-Match`,
  `If-Modified-Since` and `Accept-Encoding`. Pages are rewritten, so they
  must never come back as a 304 or in an unknown encoding;
- start a stopped game on demand (`Ensure`), and show a styled
  "starting…" page with `Retry-After` while it boots.

**Responses**
- `X-Frame-Options` is removed and CSP `frame-ancestors` is rewritten to
  the launcher origin. It is added when missing. Every other CSP directive
  of the game stays as it is;
- `Cross-Origin-Opener-Policy` is removed (meaningless in a frame);
- HTML pages (gzip or identity, up to 8 MiB) get
  `<script src="/__arcade/bridge.js">` as the first child of `<head>`, so
  the bridge runs before any game script. `ETag`, `Last-Modified` and
  `Content-Length` are removed, and `Cache-Control: no-store` is set;
- everything else streams through unchanged. `FlushInterval: -1` keeps
  server-sent events and long polls live, and WebSocket upgrades pass
  through.

`/__arcade/bridge.js` is reserved on every game origin. It is the bridge
script with a small per-game configuration prepended: launcher origin, key
map, score submit path and whether the game has native gamepad support. It
is served from the game's own origin, so the game's own CSP (`script-src
'self'`) allows it.

## 5. The bridge

`arcade/web/bridge/bridge.js` runs inside every game. It is the only code
the arcade adds to a game, and it is small and defensive. It does nothing
when the page is not framed by the launcher.

| Direction | Message | Meaning |
|-----------|---------|---------|
| game → launcher | `hello`, `ready` | the bridge is loaded / the DOM is ready |
| game → launcher | `exitProgress {progress, via}` | Esc or Select+Start is being held. The launcher draws the ring. |
| game → launcher | `exit` | held long enough: go back to the arcade |
| game → launcher | `menu` | F9 or the gamepad Home button: open the arcade menu |
| game → launcher | `gameover {score, accepted}` | the game submitted a score |
| launcher → game | `settings` | key remap, gamepad on/off, dead zone, exit hold time |
| launcher → game | `focus`, `release` | give the game keyboard focus / release all synthetic keys |

Messages are posted with an explicit target origin and accepted only from
`window.parent` with the expected origin and a `source` tag.

**Leaving a game.** Esc is a real key in most games (pause, close a dialog),
so the arcade cannot take it over. The bridge lets Esc through to the game
and starts a timer at the same moment. A tap reaches the game normally.
Holding it for 0.9 s (configurable) fills the ring and exits. On a gamepad,
holding Select+Start does the same.

**Detecting the end of a round.** Every game already POSTs finished rounds
to its own score API. The bridge wraps `fetch` and `XMLHttpRequest`. When a
POST to the game's `submitPath` completes, it reports `gameover` with the
score read from the request body. The launcher then asks the hall of fame
to refresh that game (rate limited to once per 3 s per game). It shows the
round-over panel, with the auto-return countdown, once the game has had a
moment to show its own result screen. The bridge never changes the request
and never reads the response body.

**Input layer.** The arcade defines ten virtual buttons (up, down, left,
right, a, b, x, y, start, select):

1. The player maps physical keys to buttons once (Settings). The presets
   are game defaults, arcade layout and left-handed.
2. Every game maps buttons to its own `KeyboardEvent.code`s (`keys` in the
   catalog).
3. The bridge listens in the capture phase. When a pressed key is mapped,
   it stops the original event and dispatches a synthetic `keydown`/`keyup`
   with the game's `key`, `code` and `keyCode` on the focused element.
   Unmapped keys pass untouched.
4. For games without `nativeGamepad`, the bridge polls the Gamepad API and
   turns the D-pad, the left stick (with the dead zone) and the face
   buttons into the same virtual buttons. Games that read the gamepad
   themselves (Pax Max, Wizard Pinball) get no synthetic events, so input
   is not doubled.
5. Keys still held are released when the game loses focus, the menu opens
   or the player leaves, so no key gets stuck "down".

## 6. Players, presence and chat

There are no accounts. A player chooses a name (2–16 letters, digits,
spaces, `-` or `_`, compared without case) and receives a random 256-bit
session token in an `HttpOnly`, `SameSite=Strict` cookie (`__Host-`
prefixed with TLS). The hub stores only the SHA-256 of the token. Sessions
expire after `sessionTTL` without visits, which frees the name.

The launcher opens one `EventSource` (`/api/events`). The hub publishes
these events on it:

- `hello`: the initial state;
- `presence`: who is online and what they play;
- `chat`;
- `game`: a supervisor state change;
- `scores`: the hall of fame changed;
- `kicked` and `chatCleared`.

A player counts as online while at least one stream is open. Starting a
game posts a system line ("Ada started playing Tetrox"), and a new arcade
record posts "🏆 …". Chat text is cleaned: control and format characters
are removed (including bidi overrides and zero-width characters),
whitespace is collapsed and the length is capped. Each player may send
`chat.perMinute` messages per minute. Moderators can mute, kick (which also
blocks the name for a while), announce and clear.

State is saved to `hub.json` every 30 s and on shutdown, by atomic rename.
It holds the sessions (hashes only), the chat (optional) and the active
kicks.

## 7. Hall of fame

The games keep their own high-score tables. Each validates submissions in
its own way: replays, rate limits, plausibility checks. The arcade does not
invent a second source of truth. It *reads* the tables:

- `highScores.paths` are fetched over loopback (with the game's public
  `Host`), every `scores.pollInterval` and right after a `gameover`. Only
  games that are running are polled, so idle games are not woken up.
- A small extractor maps any JSON shape. `list` is a dotted path to the
  array, and `*` flattens objects such as `{"tables": {"easy": [...],
  "hard": [...]}}`. `name`, `score`, `date` and `detail` are dotted paths
  inside an entry. Numbers can be numbers or strings, and dates can be
  RFC 3339, Unix seconds or Unix milliseconds. Names and details are
  cleaned like chat text.
- New entries are merged with what the arcade has seen before, so a game
  that prunes or resets its list does not erase the arcade's history. Each
  game keeps `keepPerGame` entries, sorted by score (`ascending` for
  time-based games).
- A new #1 that replaces an earlier #1 posts a chat line. Medals use each
  player's best entry per game: gold 3 points, silver 2, bronze 1. Champions
  are ranked by points, then golds, then name.

## 8. Launcher UI

**Framework.** Preact 10 with hooks and htm (tagged templates instead of
JSX). They are vendored as ES modules in `arcade/web/vendor`, about 15 KB
in total. There is no bundler, no npm install and no build step: the files
in `arcade/web` are what the browser loads, embedded into the binary.
`-static-dir arcade/web` serves them from disk during development. A tiny
global store (`store.js`) with `useStore()` re-renders on change, which is
plenty for this amount of state.

| File | Purpose |
|------|---------|
| `js/app.js` | shell, top bar, tabs, event stream, play/exit flow |
| `js/views/join.js` | "insert coin" screen |
| `js/views/games.js` | hero, cover art, game rail |
| `js/views/fame.js` | podium and per-game tables |
| `js/views/settings.js` | key binder, presets, pad tester, toggles |
| `js/views/sidebar.js` | online list and chat (also used in game) |
| `js/views/player.js` | game frame, hold-to-exit ring, game bar, F9 menu, round-over panel |
| `js/nav.js` | keyboard and gamepad navigation of the menu |
| `js/bg.js` | the animated synthwave background (canvas) |
| `js/sfx.js` | UI sounds synthesized with WebAudio (no audio files) |
| `js/settings.js` | input and look settings in localStorage |

**Visual design.** The look is a synthwave arcade at night: a canvas with
a starfield, a striped sun and a perspective grid scrolling towards the
viewer. Over it sit glass panels (`backdrop-filter`) with neon edges in each
game's own accent colour. The display face is Orbitron and the text face
is Inter. Both are bundled variable fonts under the OFL, so nothing is
loaded from third parties. Each game's cover art and accent colour drive
the hero, the rail and the glow. Details:

- an optional CRT effect (scanlines and vignette);
- "reduce motion" support (a still background, no transitions);
- UI sounds that can be switched off;
- a layout that turns the sidebar into a drawer below 900 px.

**Controls.** The menu is fully usable with keyboard and gamepad (D-pad,
A/B, bumpers for tabs), so the arcade works on a TV. The focus ring follows
the selection, and the selected card scrolls into view.

## 9. Lifecycle and failure handling

- At start the supervisor launches every managed game. In parallel the
  launcher serves at once: the hero shows "starting" until the health check
  passes.
- A crash restarts the game with back-off. After 5 crashes in 2 minutes the
  game is `failed`: the UI shows "unavailable", the gateway answers 503, and
  the watchdog tries again after 2 minutes. Opening a failed game also
  retries it.
- `idleStop` stops games nobody played for a while. The next visit starts
  them again (the gateway waits up to `startTimeout`).
- On SIGTERM the launcher stops all games: SIGTERM to each process group,
  then SIGKILL after 5 s. It then saves the hub and exits. The children
  also have `Pdeathsig=SIGKILL`, so they never outlive a crashed launcher.
- SIGHUP reloads the TLS certificate without dropping connections.

## 10. Adding a game

A game fits the arcade if:

- it is an HTTP server that takes a listen address and port;
- it can keep its data in a given directory;
- it serves its client from `/`;
- ideally it has a JSON score list and a POST endpoint for new scores.

Add a catalog entry (see [USAGE.md](USAGE.md#adding-or-changing-a-game))
with a `source` block, drop a 960×600 cover into `arcade/web/img/covers/`,
and run `scripts/build-games.sh <id>`. Nothing in the Go code or the UI is
specific to any game.
