# Arcade: security

The Arcade exposes ten third-party game servers and a chat to the network.
Its job is to keep doing that safely when one of the games, or a player,
misbehaves. This document gives the threat model and the layers of defence,
from the browser down to the kernel. Operation is in [USAGE.md](USAGE.md).
The architecture is in [DESIGN.md](DESIGN.md).

## 1. Threat model

| Asset | Threat |
|-------|--------|
| Player sessions | Theft of the session token (XSS in a game, a leaking cookie), CSRF against the launcher API, impersonation |
| Chat and names | Spam, abuse, spoofed system messages, invisible or bidi characters, oversized payloads |
| Hall of fame | Forged scores, a game sending a huge or hostile JSON response |
| The host | A remotely exploitable bug in a game server or in the launcher, leading to code execution, file access, lateral movement or persistence |
| Other games | A compromised game reading or changing another game's data or the launcher's state |
| Availability | Request floods, slowloris, event stream exhaustion, a crash-looping game, memory exhaustion |
| TLS keys | Key theft through a compromised process |

Out of scope: the games' own anti-cheat (each game validates its own
scores), denial of service at the network level, and a malicious
administrator.

Design principle: **every game is treated as untrusted**, even though it
comes from a known repository. The launcher assumes a game can be fully
compromised and limits what that achieves.

## 2. Layers at a glance

```
 browser   per-game origins · strict CSP · frame-ancestors · postMessage origin checks
           HttpOnly SameSite=Strict __Host- cookie · CSRF header + Origin + Sec-Fetch-Site
 HTTP      Host allow-list · rate limits · body/header limits · timeouts · HSTS · TLS 1.2+
 process   per game: own UID-less sandbox helper → rlimits · no_new_privs · Landlock · seccomp
           launcher: user switch · capabilities dropped · Landlock · seccomp
 service   systemd: ProtectSystem=strict, NoExecPaths, PrivateUsers, SocketBindAllow, syscall filter …
 MAC       SELinux: arcade_t / arcade_game_t with a domain transition   ·   AppArmor: arcade, arcade//game
```

## 3. Browser and HTTP

**Origins.** Each game runs in its own origin (a separate port or
subdomain). A compromised game cannot read the launcher's DOM or storage,
or another game's. The launcher talks to games only through `postMessage`.
Both sides check `event.origin` and `event.source`, and every message is
sent with an explicit target origin.

**Launcher CSP:**

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:;
font-src 'self'; connect-src 'self'; media-src 'self' data:; manifest-src 'self';
frame-src <exactly the game origins>; base-uri 'none'; form-action 'none';
frame-ancestors 'none'; object-src 'none'
```

The policy has no inline scripts, no `eval`, no third-party hosts and no
fonts or scripts from CDNs. Everything is embedded in the binary. Other
headers on the launcher:

- `X-Frame-Options: DENY`;
- `X-Content-Type-Options: nosniff`;
- `Referrer-Policy: no-referrer`;
- `Cross-Origin-Opener-Policy: same-origin`;
- `Cross-Origin-Resource-Policy: same-origin`;
- a restrictive `Permissions-Policy`;
- HSTS with TLS.

**Games in frames.** The gateway removes `X-Frame-Options`. It rewrites only
the `frame-ancestors` directive of a game's CSP, to the launcher origin, so
a game can be framed by the arcade and by nobody else (clickjacking).
Every other CSP directive of the game is kept. The iframe gets only
`gamepad`, `fullscreen` and `autoplay`.

**Session.** The session is a 256-bit random token, stored server-side only
as SHA-256. The cookie is `HttpOnly`, `SameSite=Strict` and `Path=/`, and
with TLS it is `Secure` with a `__Host-` prefix, so it cannot be scoped to a
subdomain. Cookies are not isolated by port, so in port routing the gateway
removes the launcher cookie from every request to a game. It also drops
any `Set-Cookie` a game sends with the launcher's cookie name, so a game
can neither read nor plant (fixate) the session.

**CSRF.** Every state-changing API call must carry `X-Arcade: 1`. That
header cannot be sent cross-origin without a CORS preflight, which is never
granted. A present `Origin` must equal the launcher origin, which excludes
the game origins on the same host. `Sec-Fetch-Site` must be `same-origin`
or `none`. Admin endpoints use a bearer token instead of cookies and are
exempt.

**DNS rebinding.** With `publicHost` or subdomain routing, requests whose
`Host` is not the configured name (or a subdomain of it) are refused with
421. Loopback names are allowed for local administration.

**Limits:**

- a per-IP token bucket for the API (`rateLimit`), a separate one for
  joining, and one for admin requests;
- chat messages per player per minute;
- a cap on concurrent event streams;
- request bodies capped at 16 KiB by default;
- headers capped at 16 KiB;
- `ReadHeaderTimeout` against slowloris, plus idle timeouts;
- HTML rewriting capped at 8 MiB per page;
- score responses read with a size limit and a 5 s timeout.

**Client IPs.** `X-Forwarded-For` is ignored unless `trustProxyHeaders` is
set. When it is set, the *last* entry is used (the one your proxy added).
The gateway also replaces a client-supplied `X-Forwarded-For` before it
reaches a game, because the games rate limit by it.

**Admin API.** It is disabled unless `access.adminTokenFile` is set. The
token file is refused when it is world-readable. The token is compared in
constant time. Every admin request first takes a token from a per-IP
bucket (30 per minute), so guessing is throttled whatever the outcome.

**Input hygiene:**

- Names are limited to letters, digits, spaces, `-` and `_`, 2–16
  characters, unique without case, and reserved names are refused.
- Chat and score names lose control and Unicode format characters (bidi
  overrides, zero-width), whitespace is collapsed and the length is capped.
- The UI renders text only through Preact, never through `innerHTML`.
- JSON is decoded with strict size limits, and the configuration with
  unknown fields rejected.

**TLS.** TLS 1.2 is the minimum (1.3 configurable), with Go's modern
default cipher suites. Certificates are reloaded on SIGHUP without a
restart. The HTTP port only redirects to HTTPS and serves the ACME
webroot.

## 4. Process sandbox

The arcade confines itself and confines every game **separately**. The
code lives in `internal/sandbox` and `internal/arcade/spawn`.

### The launcher

After all listeners are open, the launcher applies the following in
order:

1. **User switch.** When started as root, it switches to `sandbox.user`
   (`arcade`). The user switch is verified: a later `setuid(0)` must fail.
2. **Capabilities.** It drops all capabilities from every set, including
   the bounding set, and the ambient set is cleared.
3. **`no_new_privs`.** Exec can never gain privileges again (setuid
   binaries, file capabilities).
4. **Landlock (ABI 1–7).** The configuration and secrets are already loaded
   by then. The file system is reduced to:
   - read: the TLS files (for reloads), the ACME webroot and a few system
     files;
   - read and write: its data directory;
   - execute: its own binary and the games directory.

   TCP bind is limited to the configured ports, and TCP connect to the
   loopback ports of the games (ABI ≥ 4). On ABI ≥ 6, abstract Unix sockets
   are scoped. Signal scoping is left off, because the launcher must signal
   its children.
5. **seccomp-bpf.** These syscalls fail with EPERM:
   - `ptrace`, `process_vm_*`, `kcmp`, `pidfd_getfd`;
   - mounts and namespaces;
   - `bpf`, `perf_event_open`, `userfaultfd`;
   - keyrings;
   - io_uring;
   - kernel modules, kexec and reboot;
   - clock and host-name changes;
   - all `set*id` calls and `capset`.

   The filter checks the architecture first. `execve` and the Landlock
   calls stay allowed, because the launcher must start games.

### Each game

A game is never started directly. The launcher runs itself as
`arcade __sandbox-exec`. That helper receives a spec in one environment
variable, applies the confinement below and only then `execve`s the game:

- **rlimits:**
  - `RLIMIT_CORE=0`, so no core dumps leak memory;
  - `RLIMIT_FSIZE=256 MiB`;
  - optional `RLIMIT_AS` (`sandbox.gameMemoryMB`);
  - `RLIMIT_NOFILE` (`sandbox.gameOpenFiles`).
- **`no_new_privs`** and no capabilities.
- **Landlock:**

  | Access | Allowed |
  |--------|---------|
  | read | the game's own install directory, plus `/etc/localtime`, `/usr/share/zoneinfo` and `/etc/mime.types` |
  | read and write | only `dataDir/games/<id>` |
  | execute | only the game binary itself |
  | bind | only its own loopback port |
  | connect | **no TCP connection at all** (ABI ≥ 4) |

  A compromised game cannot read the launcher's sessions, the TLS key,
  other games' data or the rest of the system. It cannot call home, attack
  internal services or scan the network.
- **seccomp:** the same deny list as the launcher.
- **Environment:** a minimal environment (`PATH`, `HOME`=data dir,
  `LANG`, `TZ` and the variables configured for the game). The launcher's
  secrets are never inherited.
- **Process group and `Pdeathsig=SIGKILL`:** the game dies with the
  launcher and is stopped as a group. Its output goes into a bounded log
  ring, not to a file it could fill.
- **Startup checks:** the configuration is refused when a game's command
  is not a file inside `gamesDir/<id>`. Arguments come only from the
  configuration, and placeholders are expanded without a shell.

Landlock and seccomp are inherited across `execve` and cannot be removed,
so the game runs inside the box from its first instruction.

When the kernel lacks Landlock, the sandbox logs a warning and continues
with the layers it has. Set `sandbox.strict: true` to refuse to start
instead.

## 5. systemd

`deploy/arcade/systemd/arcade.service` adds a second, independent box
around the launcher and all games. `systemd-analyze security arcade.service` rates it **1.3 "OK"** (lower is
better; a typical unhardened service scores 9.6).

| Setting | Effect |
|---------|--------|
| `User=arcade`, `PrivateUsers=yes`, `CapabilityBoundingSet=` (empty), `NoNewPrivileges=yes`, `SecureBits=noroot-locked` | no root, no capabilities, not even inside a user namespace |
| `ProtectSystem=strict`, `ReadWritePaths=/var/lib/arcade`, `ProtectHome=yes`, `InaccessiblePaths=…`, `PrivateTmp=yes` | read-only OS. The only writable place is the state directory. |
| `NoExecPaths=/`, `ExecPaths=/usr/local/bin/arcade /usr/local/lib/arcade/games` | nothing else can be executed: no shell, no curl, no interpreter |
| `PrivateDevices=yes`, `DevicePolicy=closed`, `ProtectKernel*`, `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`, `ProtectProc=invisible`, `ProcSubset=pid` | no devices, no kernel knobs, no view of other processes |
| `RestrictNamespaces=yes`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `PrivateIPC=yes` | no namespace tricks, no raw or netlink sockets |
| `SocketBindDeny=any` + `SocketBindAllow=` 80, 443, 8080, 8081-8099, 19100-19199 | even with a bug, no other port can be bound |
| `SystemCallFilter=@system-service` minus `@privileged @mount @debug @raw-io @module @clock …` | syscall allow-list at the service level |
| `MemoryDenyWriteExecute=yes`, `LockPersonality=yes`, `RestrictRealtime=yes`, `RestrictSUIDSGID=yes`, `RemoveIPC=yes` | no W^X violations, personality or RT tricks |
| `MemoryMax=3G`, `TasksMax=1024`, `CPUQuota=400%`, `LimitNOFILE`, `LimitCORE=0` | a runaway game cannot take the host down |
| `KillMode=mixed`, `TimeoutStopSec=30s` | the launcher stops the games cleanly, and systemd kills stragglers |

The TLS key lives in `/etc/arcade/tls` (`root:arcade`, `0640`). The service
can read it but not write it. `arcade-certs-reload.path` reloads the
service when the certificate changes.

## 6. SELinux

`deploy/arcade/selinux/` (built and loaded by `build.sh`, which the
installer calls) defines **two domains**:

| Domain | Entered by | May |
|--------|------------|-----|
| `arcade_t` | systemd running `/usr/local/bin/arcade` (`arcade_exec_t`) | bind `arcade_port_t` (and http ports), connect to `arcade_game_port_t`; read `arcade_etc_t` and `arcade_cert_t`; manage `arcade_var_lib_t`; create game data directories; execute itself; signal games |
| `arcade_game_t` | automatic transition when `arcade_t` executes a game binary (`arcade_game_exec_t`) | bind `arcade_game_port_t` only; read `arcade_game_file_t`; manage its `arcade_game_data_t` |

Games get no outbound network and no execution of other files. They cannot
read `arcade_var_lib_t`, `arcade_cert_t` or `arcade_etc_t`, and a
`neverallow` rule guards this. The unit runs with `NoNewPrivileges`, so the
transition is permitted explicitly with `nnp_transition`. The ports are
labelled by `build.sh`, which defaults to 8080-8099 public and 19100-19199
for the games:

```bash
sudo deploy/arcade/selinux/build.sh 8080-8099 19100-19199
```

```bash
ps -eZ | grep arcade_
```

The second command should show the launcher as `arcade_t` and the games
as `arcade_game_t`.

## 7. AppArmor

On Debian, Ubuntu and SUSE, `deploy/arcade/apparmor/usr.local.bin.arcade`
holds the profile `arcade` with the child profile `arcade//game`:

- The launcher profile allows its configuration, its TLS files, its state
  and executing itself.
- Game binaries are executed with `Cx -> game`.
- The game profile allows reading `/usr/local/lib/arcade/games/**`, writing
  `/var/lib/arcade/games/*/**`, and TCP. It denies all execution, the
  launcher's state and keys, ptrace and mount.

## 8. Build and supply chain

- `CGO_ENABLED=0`: static binaries with no libc and no loader. This is also
  required for `AllThreadsSyscall` in the sandbox.
- `-trimpath` and `-buildvcs=false` for reproducible builds.
- The UI has no npm dependencies. Preact and htm are vendored as reviewed
  ES modules with their licences in `arcade/web/vendor/LICENSES.txt`, and
  fonts are bundled. No third-party request leaves a player's browser.
- `scripts/build-games.sh`:
  - accepts only `https` repository URLs (or the local repository);
  - can pin a `ref` per game;
  - refuses to run as root;
  - installs each game atomically.
- The installer copies games as root-owned, read-only files. The service
  cannot modify its own code.

## 9. Operating securely

- Prefer subdomain routing with TLS (`scripts/arcade-letsencrypt.sh -W`) on
  the internet. Use port routing on a LAN.
- Set `publicHost` so foreign `Host` headers are refused.
- Set `trustProxyHeaders` only behind your own reverse proxy.
- Use `access.passphraseFile` for private events.
- Keep the admin token secret. Rotate it by replacing
  `/etc/arcade/admin.token` and restarting.
- Rebuild games regularly (`scripts/build-games.sh -u`) to pick up their
  security fixes, and check `journalctl -u arcade`.
- Watch `systemd-analyze security arcade.service` after changing the unit.

## 10. Reporting

Please report vulnerabilities privately to the repository owner (GitHub
security advisory) rather than in a public issue.
