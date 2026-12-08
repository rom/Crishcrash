# Crish Crash

A sparkling match‑three game for the browser, served by a small, hardened Go
server.

Line up **gems, metals, stones and coloured boulders**, create blasters, bombs
and prisms, break ice, smash stone blocks, open cages, defuse time bombs and
collect **fruits, candy and cookies** that give points, health, extra lives,
moves, shields, multipliers and power‑ups.

* 12 levels with their own backgrounds and music, 6 difficulty levels
  (Super Easy → Insane)
* procedurally generated high‑resolution graphics, particles and animations;
  synthesized music and sound effects (no asset files)
* top 10 list (overall and per difficulty)
* settings: themes, palettes incl. colour‑blind safe, keyboard bindings,
  volumes, animation speed, reduced motion …
* mouse, touch and full keyboard control
* configuration via JSON file, environment and command line (including the port)
* HTTPS with self‑signed or Let's Encrypt certificates (hot reload)
* Linux hardening: Landlock, seccomp‑bpf, capability dropping, no_new_privs,
  hardened systemd unit, SELinux module, AppArmor profile

## Quick start

```bash
make build
```

```bash
bin/crishcrash -port 8080
```

Open <http://localhost:8080/>.

## Documentation

See [docs/](docs/README.md): [usage](docs/usage.md), [game design](docs/design.md),
[installation](docs/installation.md), [configuration](docs/configuration.md),
[architecture](docs/architecture.md) and [security](docs/security.md).

## Tests

```bash
make test
```

runs `go vet`, the Go tests (including a real sandbox test in a child process)
and the node tests for the board logic.
