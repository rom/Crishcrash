# Configuration

Settings are merged in this order (later wins):

1. built‑in defaults
2. JSON configuration file (`-config FILE`, `-c FILE` or `CRISHCRASH_CONFIG`)
3. environment variables `CRISHCRASH_*`
4. command line flags

Unknown keys in the JSON file are rejected. Durations are Go duration strings
(`"10s"`, `"2m"`) or numbers of seconds.

```bash
crishcrash -config /etc/crishcrash/config.json -print-config
```

prints the effective configuration (secrets masked).

```bash
crishcrash -config /etc/crishcrash/config.json -check-config
```

only validates it. `-version` prints the version, `-h` lists all flags.

Complete examples: [`configs/crishcrash.json`](../configs/crishcrash.json)
(all keys with defaults) and [`configs/production.json`](../configs/production.json).

## Network and HTTP

| JSON key | Flag | Environment | Default | Description |
|----------|------|-------------|---------|-------------|
| `listen` | `-listen` | `CRISHCRASH_LISTEN` | `""` (all) | address to bind, e.g. `127.0.0.1` or `::1` |
| `port` | `-port` | `CRISHCRASH_PORT` | `8080` | TCP port |
| `readTimeout` | `-read-timeout` | `CRISHCRASH_READ_TIMEOUT` | `10s` | whole request read timeout |
| `readHeaderTimeout` | – | – | `5s` | header read timeout (slowloris protection) |
| `writeTimeout` | `-write-timeout` | `CRISHCRASH_WRITE_TIMEOUT` | `30s` | response write timeout |
| `idleTimeout` | `-idle-timeout` | `CRISHCRASH_IDLE_TIMEOUT` | `2m` | keep‑alive idle timeout |
| `shutdownTimeout` | `-shutdown-timeout` | `CRISHCRASH_SHUTDOWN_TIMEOUT` | `10s` | graceful shutdown limit |
| `maxBodyBytes` | `-max-body-bytes` | `CRISHCRASH_MAX_BODY_BYTES` | `8192` | max API request body |
| `maxHeaderBytes` | – | – | `16384` | max request header size |
| `trustProxyHeaders` | `-trust-proxy-headers` | `CRISHCRASH_TRUST_PROXY_HEADERS` | `false` | take client IP from `X-Forwarded-For` / `X-Real-IP` (see below) |
| `rateLimit.requestsPerMinute` | `-rate-limit` | `CRISHCRASH_RATE_LIMIT` | `30` | API requests per minute per IP (0 = off) |
| `rateLimit.burst` | `-rate-burst` | `CRISHCRASH_RATE_BURST` | `10` | burst size |
| `staticDir` | `-static-dir` | `CRISHCRASH_STATIC_DIR` | `""` | serve the client from disk instead of the embedded copy |

With `trustProxyHeaders` on, the client address is the **last** entry of
`X-Forwarded-For` (all header lines are joined in order), i.e. the address your
reverse proxy appended. Earlier entries come from the client and are ignored, so
a forged `X-Forwarded-For` cannot obtain a fresh rate‑limit bucket. If that entry
is missing or not a valid IP, `X-Real-IP` is used, then the TCP peer address.
Your proxy must therefore *append* to `X-Forwarded-For` (nginx
`$proxy_add_x_forwarded_for`, Caddy and HAProxy do by default), and only one
proxy hop is supported. With the option off, only the TCP peer address is used.

## TLS

| JSON key | Flag | Environment | Default | Description |
|----------|------|-------------|---------|-------------|
| `tls.enabled` | `-tls` | `CRISHCRASH_TLS` | `false` | enable HTTPS (HTTP/2 included) |
| `tls.certFile` | `-tls-cert` | `CRISHCRASH_TLS_CERT` | | certificate chain (PEM) |
| `tls.keyFile` | `-tls-key` | `CRISHCRASH_TLS_KEY` | | private key (PEM) |
| `tls.minVersion` | `-tls-min-version` | `CRISHCRASH_TLS_MIN_VERSION` | `1.2` | `1.2` or `1.3` |
| `tls.hsts` | `-hsts` | `CRISHCRASH_HSTS` | `true` | send `Strict-Transport-Security` |
| `tls.redirectHttpPort` | `-redirect-http-port` | `CRISHCRASH_REDIRECT_HTTP_PORT` | `0` | plain HTTP port redirecting to HTTPS |
| `tls.acmeWebroot` | `-acme-webroot` | `CRISHCRASH_ACME_WEBROOT` | | serve `/.well-known/acme-challenge/` from this directory on the redirect port |

Send `SIGHUP` (`systemctl reload crishcrash`) to reload the certificate and key.
Only modern AEAD cipher suites with forward secrecy are enabled for TLS 1.2;
X25519MLKEM768 (post‑quantum hybrid), X25519, P‑256 and P‑384 are offered.

## Storage and logging

| JSON key | Flag | Environment | Default | Description |
|----------|------|-------------|---------|-------------|
| `dataDir` | `-data-dir` | `CRISHCRASH_DATA_DIR` | `./data` | persistent data (top list, token secret) |
| `scoresFile` | `-scores-file` | `CRISHCRASH_SCORES_FILE` | `<dataDir>/scores.json` | top list file |
| `logLevel` | `-log-level` | `CRISHCRASH_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `logFormat` | `-log-format` | `CRISHCRASH_LOG_FORMAT` | `text` | `text` or `json` |
| `accessLog` | `-access-log` | `CRISHCRASH_ACCESS_LOG` | `false` | log every request |

## Game

| JSON key | Flag | Environment | Default | Description |
|----------|------|-------------|---------|-------------|
| `game.defaultDifficulty` | `-default-difficulty` | `CRISHCRASH_DEFAULT_DIFFICULTY` | `normal` | `super-easy`, `easy`, `normal`, `hard`, `super-hard`, `insane` (players can change it) |
| `game.defaultTheme` | `-default-theme` | `CRISHCRASH_DEFAULT_THEME` | `midnight` | `midnight`, `aurora`, `candy`, `ocean`, `forest`, `retro`, `contrast` |
| `game.maxNameLength` | `-max-name-length` | `CRISHCRASH_MAX_NAME_LENGTH` | `16` | max player name length |
| `game.topN` | `-top-n` | `CRISHCRASH_TOP_N` | `10` | entries shown in the top list |
| `game.maxScoresStored` | `-max-scores` | `CRISHCRASH_MAX_SCORES` | `500` | entries kept on disk |
| `game.maxPointsPerSecond` | `-max-points-per-second` | `CRISHCRASH_MAX_POINTS_PER_SECOND` | `2500` | plausibility limit for submitted scores |
| `game.scoreSecret` | `-score-secret` | `CRISHCRASH_SCORE_SECRET` | generated | HMAC key for session tokens (set it when running several instances) |
| `game.motd` | `-motd` | `CRISHCRASH_MOTD` | | message on the title screen |

## Sandbox

| JSON key | Flag | Environment | Default | Description |
|----------|------|-------------|---------|-------------|
| `sandbox.enabled` | `-sandbox` | `CRISHCRASH_SANDBOX` | `true` | master switch |
| `sandbox.landlock` | `-sandbox-landlock` | `CRISHCRASH_SANDBOX_LANDLOCK` | `true` | file system / network / scope restrictions |
| `sandbox.seccomp` | `-sandbox-seccomp` | `CRISHCRASH_SANDBOX_SECCOMP` | `true` | system call filter |
| `sandbox.dropCapabilities` | `-sandbox-drop-caps` | `CRISHCRASH_SANDBOX_DROP_CAPS` | `true` | drop all capabilities after binding |
| `sandbox.noNewPrivs` | `-sandbox-no-new-privs` | `CRISHCRASH_SANDBOX_NO_NEW_PRIVS` | `true` | `PR_SET_NO_NEW_PRIVS` |
| `sandbox.user` | `-user` | `CRISHCRASH_USER` | | user to switch to after binding when started as root |
| `sandbox.group` | `-group` | `CRISHCRASH_GROUP` | user's group | group for the switch |
| `sandbox.extraReadPaths` | – | – | `[]` | additional read‑only paths for Landlock |
| `sandbox.strict` | `-sandbox-strict` | `CRISHCRASH_SANDBOX_STRICT` | `false` | refuse to start if a mechanism is unavailable |

## Client settings

Player settings are stored in the browser (`localStorage`) and changed in the
in‑game **Settings** dialog: player name, music and effects volume, music
on/off, mute, theme (7), piece palette (classic, vivid, pastel, colour‑blind
safe), symbols on pieces, animation speed, particle amount, screen shake,
reduced motion, automatic hints, FPS counter and all keyboard bindings (two
keys per action). The server only provides the initial default difficulty and
theme.
