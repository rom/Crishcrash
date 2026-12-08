# Crish Crash

A sparkling match‑three game for the browser, served by a small, hardened Go
server.

Line up **gems, metals, stones and coloured boulders**, create blasters, bombs
and prisms, break ice, smash stone blocks, open cages, defuse time bombs and
collect **fruits, candy and cookies** that give points, health, extra lives,
moves, shields, multipliers and power‑ups.

<p align="center">
  <img src="docs/images/gameplay.webp" alt="Level 3, Sapphire Lagoon: a cascade scores +180 next to a line blaster, a prism, a donut, a golden cookie and a strawberry" width="900">
</p>

* 12 levels with their own backgrounds and music, 6 difficulty levels
  (Super Easy → Insane)
* procedurally generated high‑resolution graphics, particles and animations;
  synthesized music and sound effects (no asset files)
* top 10 list (overall and per difficulty)
* settings: themes, palettes incl. colour‑blind safe, keyboard bindings,
  volumes, animation speed, reduced motion …
* responsive layout for desktops, tablets and phones, in portrait and landscape
* mouse, touch and full keyboard control
* configuration via JSON file, environment and command line (including the port)
* HTTPS with self‑signed or Let's Encrypt certificates (hot reload)
* Linux hardening: Landlock, seccomp‑bpf, capability dropping, no_new_privs,
  hardened systemd unit, SELinux module, AppArmor profile

## Screenshots

| Title screen | Top 10 |
| :---: | :---: |
| ![Title screen with the difficulty picker](docs/images/title.webp) | ![Top 10 list, filterable by difficulty](docs/images/top10.webp) |
| **Level select** | **Fruits, candy and cookies** |
| ![Level select with stars earned per level](docs/images/levels.webp) | ![Help page listing the bonus treats and what they do](docs/images/treats.webp) |
| **Retro Arcade theme, Insane, level 12** | **Candy theme with the colour‑blind palette and symbols** |
| ![Level 12 in the Retro Arcade theme: ice, stone blocks, cages and ticking time bombs](docs/images/theme-retro.webp) | ![Level 5 in the Candy theme with colour-blind palette and shape symbols](docs/images/theme-candy-colorblind.webp) |
| **Settings** | |
| ![Settings: sound, themes, graphics and key bindings](docs/images/settings.webp) | |

### Phones and tablets

The layout adapts to the screen. Wide screens get a sidebar. Portrait phones
and tablets get a compact status bar above the board and a power‑up row below
it. Phones in landscape get a slim status column on the left and a vertical
power‑up strip on the right, so the board keeps the full height. The layout
also keeps clear of the notch and home indicator.

<p align="center">
  <img src="docs/images/phone-title.webp" alt="Title screen on a phone" width="220">
  &nbsp;
  <img src="docs/images/phone-game.webp" alt="Level 6 on a phone in portrait" width="220">
  &nbsp;
  <img src="docs/images/tablet-game.webp" alt="Level 10 on a tablet in portrait" width="300">
</p>
<p align="center">
  <img src="docs/images/phone-landscape.webp" alt="Level 9 on a phone in landscape" width="600">
</p>

## Quick start

```bash
make build
```

```bash
bin/crishcrash -port 8080
```

Open <http://localhost:8080/>.

## The Arcade

This repository also contains the **Arcade**: one launcher for Crish Crash and
nine more games, with a shared menu, a shared hall of fame, chat, an online
list and one set of keyboard and gamepad controls for every game. Each game
runs as its own sandboxed process in its own browser origin.

<p align="center">
  <img src="docs/images/arcade-games.webp" alt="The Arcade launcher: game picker, controls, online list and lobby chat" width="900">
</p>

```bash
make arcade
```

```bash
make games
```

```bash
make run-arcade
```

Then open <http://localhost:8080/>. The Arcade has its own documentation:
[usage](docs/USAGE.md), [design](docs/DESIGN.md) and
[security](docs/SECURITY.md).

## Documentation

See [docs/](docs/README.md). Crish Crash: [usage](docs/crishcrash/usage.md),
[game design](docs/crishcrash/design.md),
[installation](docs/crishcrash/installation.md),
[configuration](docs/crishcrash/configuration.md),
[architecture](docs/crishcrash/architecture.md) and
[security](docs/crishcrash/security.md).

## Tests

```bash
make test
```

runs `go vet`, the Go tests (including a real sandbox test in a child process)
and the node tests for the board logic.
