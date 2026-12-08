# Security and hardening

Crish Crash is an internet facing web application, so it is built in layers:
a small attack surface in the application, self‑confinement of the process,
and confinement by the service manager and the mandatory access control system.
Each layer works on its own; together a compromise of the process gains almost
nothing.

## Threat model

* **Untrusted clients** send arbitrary HTTP requests and JSON (oversized,
  malformed, floods, forged scores, script injection in names).
* **A memory‑safety or logic bug** in the server or a dependency could give an
  attacker code execution inside the process; the goal is that this cannot
  read other files, start programs, open outbound connections, gain privileges
  or persist.
* **Cheating** on the top list: the game runs in the browser, so it cannot be
  prevented entirely; it is made unattractive and bounded.

## Layer 1 – application

* Go (memory safe), standard library only plus `golang.org/x/sys`; static
  binary without cgo, built with `-trimpath`.
* Hardened `http.Server`: read, header, write and idle timeouts, header size
  limit, graceful shutdown. TLS 1.2+ (optionally 1.3 only), AEAD + forward
  secrecy suites, post‑quantum hybrid key exchange, HTTP/2, HSTS, HTTP→HTTPS
  redirect.
* Strict **Content‑Security‑Policy** (`default-src 'self'`, no inline scripts
  or styles, no `eval`, no third‑party origins, `frame-ancestors 'none'`,
  `object-src 'none'`, `base-uri 'none'`), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP, CORP,
  `Permissions-Policy` disabling camera, microphone, geolocation, payment, USB.
* API: `application/json` only, body size limit, strict decoding (unknown
  fields and trailing data rejected), only the needed methods, per‑IP token
  bucket rate limiting with bounded memory, no directory listings, no stack
  traces to clients (panics are recovered and logged).
* Scores: HMAC‑signed, single‑use, expiring session tokens bound to the
  difficulty; plausibility check of score vs. play time; bounded list size;
  names sanitised server side and rendered with `textContent` client side
  (no `innerHTML` with data anywhere in the client).
* State files written atomically with mode `0600` in a `0700` directory;
  the token secret is generated from `crypto/rand`.

## Layer 2 – self‑sandboxing (`internal/sandbox`)

Applied after the listening sockets are open and before the first request is
served, to **all threads** of the process:

| Step | Mechanism | Effect |
|------|-----------|--------|
| 1 | `setgroups/setgid/setuid` (if started as root and `user` set) | drops root; verified that root cannot be regained |
| 2 | `RLIMIT_CORE=0`, `PR_SET_DUMPABLE=0` | no core dumps with secrets, no ptrace attach by same‑uid processes |
| 3 | `PR_SET_NO_NEW_PRIVS` | setuid binaries / file capabilities cannot grant privileges |
| 4 | **Landlock** | file system: only the data directory (read/write), TLS files, static dir and ACME webroot (read) are accessible; network (ABI ≥ 4): `bind` only on the configured ports, **all outbound TCP connections denied**; scoping (ABI ≥ 6): no abstract UNIX sockets or signals to processes outside the sandbox |
| 5 | **capabilities** | ambient set cleared, bounding set emptied (when permitted), effective/permitted/inheritable cleared – `CAP_NET_BIND_SERVICE` is gone after binding |
| 6 | **seccomp‑bpf** (`SECCOMP_FILTER_FLAG_TSYNC`) | architecture pinned (other ABIs kill the process, x32 rejected); denied: `execve/execveat`, `ptrace`, `process_vm_*`, module loading, `kexec`, `reboot`, `mount`/new mount API, `pivot_root`, `chroot`, `unshare`, `setns`, `bpf`, `perf_event_open`, `userfaultfd`, keyrings, `io_uring`, handle‑based opens, fanotify, quotas, swap, clock and hostname changes, all set*id/`capset`/`personality` calls, and Landlock itself (the sandbox cannot be changed afterwards) |

Go starts threads before `main`, and most of these attributes are per thread.
The package therefore uses `syscall.AllThreadsSyscall` (requires
`CGO_ENABLED=0`) and seccomp thread synchronisation. Kernels without a
mechanism get a warning; `sandbox.strict` turns that into a startup error.

Verify on a running server:

```bash
grep -E 'NoNewPrivs|Seccomp|Cap(Eff|Prm|Bnd|Amb)' /proc/$(pidof crishcrash)/status
```

should show `NoNewPrivs: 1`, `Seccomp: 2` and all capability masks `0`. The
log line `sandbox active ... landlockABI=N` shows the Landlock ABI that was used.
The test suite (`go test ./internal/sandbox`) runs the sandbox in a child
process and checks that writes outside the allowed directory, `execve` and
`setuid` fail.

## Layer 3 – systemd (`deploy/systemd/crishcrash.service`)

* dedicated system user, `NoNewPrivileges`, `SecureBits=noroot-locked`,
  `UMask=0077`
* only `CAP_NET_BIND_SERVICE` in the bounding/ambient set (remove for ports ≥ 1024)
* `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`,
  `DevicePolicy=closed`, `ProtectProc=invisible`, `ProcSubset=pid`, only
  `/var/lib/crishcrash` writable, `/etc/crishcrash` read‑only, sensitive paths
  inaccessible
* `ProtectKernelTunables/Modules/Logs`, `ProtectControlGroups`, `ProtectClock`,
  `ProtectHostname`, `LockPersonality`, `MemoryDenyWriteExecute`,
  `RestrictRealtime`, `RestrictSUIDSGID`, `RemoveIPC`, `KeyringMode=private`
* `RestrictNamespaces`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`,
  `SocketBindAllow` for the game ports only (optional `IPAddressDeny/Allow`)
* `SystemCallArchitectures=native`, `SystemCallFilter=@system-service` minus
  privileged, mount, debug, module, reboot, swap, raw‑io, clock, obsolete …
* resource limits: `TasksMax`, `MemoryMax`, `CPUQuota`, `LimitNOFILE`,
  `LimitNPROC`, `LimitCORE=0`

Check the result with `systemd-analyze security crishcrash.service`.

## Layer 4 – mandatory access control

* **SELinux** (`deploy/selinux/`): the server runs in its own `crishcrash_t`
  domain. It may read `crishcrash_etc_t` (config) and `crishcrash_cert_t`
  (TLS key, not readable by other services), manage `crishcrash_var_lib_t`,
  bind only `crishcrash_port_t`/HTTP ports and has no rule allowing it to
  execute anything or connect out.
* **AppArmor** (`deploy/apparmor/`): equivalent profile for Debian/Ubuntu/SUSE,
  denying execution of any binary, ptrace and mount.

## Layer 5 – container (optional)

The Docker image is `FROM scratch` (no shell, no libc, no package manager) and
runs as a non‑root UID; run it `--read-only --cap-drop=ALL
--security-opt=no-new-privileges`.

## Operational recommendations

* Use TLS (Let's Encrypt via `scripts/letsencrypt.sh`) and keep HSTS on.
* Keep the binary owned by root and not writable by the service user (the
  installer does this).
* Set `sandbox.strict: true` in production once you have confirmed the kernel
  supports all layers.
* Watch the log for `implausible score rejected` and rate limit events; tune
  `rateLimit` and `maxPointsPerSecond` if needed.
* When running several instances behind a load balancer, give all of them the
  same `game.scoreSecret` and a shared scores file is **not** supported – use
  a single instance for the top list.
