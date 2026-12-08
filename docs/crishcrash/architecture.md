# Architecture

Crish Crash is a single, statically linked Go binary that serves a browser
game. The game itself runs entirely in the browser (plain ES modules, Canvas 2D
and Web Audio); the server delivers the client, keeps the top‑10 list and
confines itself with the Linux security features available on the host.

```
 Browser                                          crishcrash (Go, static, CGO_ENABLED=0)
┌──────────────────────────────────────┐          ┌──────────────────────────────────────────┐
│ index.html + css/style.css           │  HTTPS   │ net/http (HTTP/1.1 + HTTP/2, TLS 1.2/1.3) │
│ js/main.js ── App (boot, frame loop) │ ───────► │  ├─ security headers (CSP, HSTS, …)       │
│  ├─ game.js     turn flow, rules     │          │  ├─ in‑memory static files (gzip, ETag)   │
│  ├─ board.js    pure board logic     │  JSON    │  ├─ /api/config     client settings       │
│  ├─ renderer.js Canvas renderer      │ ───────► │  ├─ /api/session    HMAC session token    │
│  ├─ sprites.js  procedural sprites   │          │  ├─ /api/scores     top list (GET/POST)   │
│  ├─ audio.js    Web Audio synth      │          │  └─ /healthz                              │
│  ├─ music.js    12+1 songs, jingles  │          │ rate limiter (token bucket per IP)        │
│  ├─ levels.js   12 levels, 6 diffs   │          │ scores.Store → scores.json (atomic write) │
│  ├─ ui.js       DOM screens & HUD    │          │ sandbox: setuid → no_new_privs → Landlock │
│  ├─ input.js    pointer & keyboard   │          │          → drop caps → seccomp‑bpf        │
│  ├─ settings.js localStorage         │          └──────────────────────────────────────────┘
│  └─ api.js      fetch wrapper        │                 ▲ systemd sandbox, SELinux / AppArmor
└──────────────────────────────────────┘                 │ (outer layers, see security.md)
```

## Repository layout

| Path | Purpose |
|------|---------|
| `cmd/crishcrash/` | `main`: configuration, logger, state, listeners, sandbox, signals |
| `internal/config/` | configuration model, defaults, JSON file + env + flag loading, validation |
| `internal/server/` | HTTP handlers, middleware, static file cache, TLS, tokens, rate limiting |
| `internal/scores/` | persistent top list with atomic file replacement, name sanitising |
| `internal/sandbox/` | Landlock, seccomp, capabilities, no_new_privs, privilege drop |
| `web/` | the browser client, embedded into the binary with `go:embed` |
| `test/` | node unit tests for the pure board logic |
| `configs/` | example configuration files |
| `deploy/` | systemd units, SELinux policy module, AppArmor profile |
| `scripts/` | certificates (self‑signed, Let's Encrypt), installer |

## Server

### Start‑up sequence (`cmd/crishcrash/main.go`)

1. **Configuration** – `config.Load` merges *defaults < JSON file < `CRISHCRASH_*`
   environment < command line flags* and `Validate` checks it (unknown JSON keys
   are errors, so typos are caught).
2. **State** – the data directory is created (`0700`), the HMAC secret for game
   session tokens is read or generated (`secret.key`, `0600`) and the score
   store is loaded.
3. **Warm‑up** – lazily initialised runtime tables that read system files
   (MIME types, local time zone) are initialised while those files are still
   reachable.
4. **Listeners** – the main port and, optionally, the HTTP→HTTPS redirect port
   are bound *before* privileges are dropped, so ports below 1024 work with
   `CAP_NET_BIND_SERVICE` only.
5. **Sandbox** – `sandbox.Apply` confines the process (see
   [security.md](security.md)). From here on the process can only read its
   static/TLS files, write its data directory, accept connections on its
   ports and run the system calls a web server needs.
6. **Serve** – `Server.Serve` runs until SIGINT/SIGTERM and then shuts down
   gracefully. SIGHUP reloads the TLS key pair (used by certificate renewal).

### HTTP layer

* `GET /` and other files: served from an in‑memory cache built at start‑up
  (pre‑compressed with gzip, strong ETags, `Cache-Control`). With
  `-static-dir` files are served from disk instead (development).
* `GET /api/config`: difficulties, themes and server defaults for the client.
* `POST /api/session {"difficulty"}` → `{"token"}`: starts a game session.
* `GET /api/scores?difficulty=all|<id>`: top N entries.
* `POST /api/scores {"token","name","score","level","difficulty"}`: submits a
  score, returns the rank and the current list.
* `GET /healthz`: liveness probe.

Every response carries a strict Content‑Security‑Policy (`script-src 'self'`,
no inline code, no third‑party origins), `X-Content-Type-Options`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP/CORP and a
restrictive `Permissions-Policy`; HSTS is added with TLS. API bodies are size
limited, strictly decoded (unknown fields and trailing data rejected) and
must be `application/json`. API calls are rate limited per client IP.

### Session tokens and score validation

The game logic runs on the client, so the server cannot fully prevent cheating;
it makes naive forgery hard and keeps the list sane:

* `POST /api/session` returns `base64url(nonce‖start‖difficulty‖HMAC‑SHA256)`.
* A submission must carry a valid, unexpired (12 h), **unused** token whose
  difficulty matches, and the score must be plausible for the elapsed time
  (`maxPointsPerSecond`).
* Names are sanitised (control/format characters, markup characters removed,
  whitespace collapsed, length limited); the client additionally renders all
  remote text with `textContent`.

### Persistence

`scores.Store` keeps the list sorted in memory and rewrites `scores.json` on
every change via *temp file → fsync → rename* in the same directory, so a crash
never leaves a half written file. The number of stored entries is bounded
(`maxScoresStored`).

## Client

The client is dependency free: no framework, bundler or build step is needed –
the browser loads the ES modules directly, which also keeps the CSP strict.

* **`board.js`** – pure logic, no DOM: layout parsing, initial fill without
  matches, run detection, grouping runs into L/T/+ shapes, special creation,
  chain reactions (row/column blasters, bombs, prisms, combos), obstacles (ice,
  stone blocks, cages), time bombs, gravity with diagonal sliding around fixed
  obstacles, move search and shuffling. It returns *event lists* (cleared
  pieces, fired blasts, cracked ice, …) instead of drawing anything, so it is
  unit tested with `node --test`.
* **`game.js`** – the turn state machine: swap → resolve → animate events →
  gravity → cascade → bonus effects → time bombs → health drain → goal check →
  win/lose. Scoring, lives, health, shield, multipliers, power‑ups and bonus
  effects live here.
* **`anim.js`** – promise based tweens and timers driven by the frame clock,
  so `await`‑style animation sequences pause with the game. Clearing the tween
  list abandons running sequences (used when restarting or quitting mid‑turn).
* **`renderer.js` / `sprites.js`** – every graphic is painted procedurally with
  Canvas 2D paths and gradients into offscreen canvases (rebuilt when cell size,
  device pixel ratio, palette or theme change) and composited per frame
  together with animated backgrounds, particles, beams, shock waves, floating
  texts, screen shake and flashes.
* **`audio.js` / `music.js`** – a Web Audio synthesizer (oscillators, filters,
  envelopes, a generated‑impulse reverb, noise drums) and a look‑ahead
  sequencer. Each level has its own song (key, mode, tempo, progression,
  instruments, groove; melodies generated from a seed). Sound effects are
  synthesized on demand.
* **`ui.js`** – screens, HUD, dialogs and toasts using a tiny hyperscript
  helper; dynamic text is always set via `textContent`.
* **`settings.js`** – themes, palettes, key bindings, volumes etc. in
  `localStorage`; per‑difficulty level progress.

### Turn flow

```
trySwap(a,b) ─► canSwap? ─no─► "invalid" sound
     │yes
 animate swap ─► special combo? ─yes─► events
     │no                                 │
 resolveMatches ─null─► (free swap?) ─no─► swap back, health penalty
     │events                             │
 moves-- , maybe queue a bonus treat     │
 playEvents ◄────────────────────────────┘
 cascade: gravity → resolveMatches → playEvents … (chain multiplier)
          → collected bonus effects (may blast → cascade again)
 endTurn: time bombs tick/explode → health drain → multiplier countdown
          → goals done? win : health 0 / moves 0? lose : no moves? shuffle
```
