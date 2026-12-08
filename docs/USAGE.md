# Arcade: usage

The Arcade puts ten browser games in one cabinet. You get one menu, one
player name, one chat, one hall of fame and one set of controls for all of
them. The launcher is a single Go binary. It starts every game server,
keeps it running, shows it in a frame and takes over again when you leave
the game.

<p align="center">
  <img src="images/arcade-games.webp" alt="The Arcade: game picker with the Crish Crash hero, controls, online list and lobby chat" width="900">
</p>

See also [DESIGN.md](DESIGN.md) (how it works) and
[SECURITY.md](SECURITY.md) (threat model and hardening).

| Game | Genre | Source |
|------|-------|--------|
| Crish Crash | Match three | this repository |
| Dashing Boulders | Action puzzle | [rom/Dashing-bolders](https://github.com/rom/Dashing-bolders) |
| Pax Max | Maze | [rom/Paxmax](https://github.com/rom/Paxmax) |
| Stars 'n' Asteroids | Shooter | [rom/Stars_n_Asteroids](https://github.com/rom/Stars_n_Asteroids) |
| Tetrox | Falling blocks | [rom/Tetrox](https://github.com/rom/Tetrox) |
| Wizard Pinball | Pinball | [rom/Wizard_Pinball](https://github.com/rom/Wizard_Pinball) |
| Lords of the Lowlands | Strategy | [rom/Lords_of_the_Lowlands](https://github.com/rom/Lords_of_the_Lowlands) |
| Star Defender | Shooter | [rom/Star_Defender](https://github.com/rom/Star_Defender) |
| Star Invaders | Shooter | [rom/Star_invaders](https://github.com/rom/Star_invaders) |
| Rivets 'n' Ruin | Shooter | [rom/rivets_n_ruin](https://github.com/rom/rivets_n_ruin) |

---

## 1. Quick start

Requirements: Linux, Go (`GOTOOLCHAIN=auto` fetches the version each game
needs), git and make.

```bash
make arcade
```

```bash
make games
```

```bash
make run-arcade
```

- `make arcade` builds `bin/arcade`.
- `make games` clones and builds the ten games into `./games`.
- `make run-arcade` starts the launcher on <http://127.0.0.1:8080>.

Open that address, choose a player name and press **Insert coin**.

`make games` runs `scripts/build-games.sh`. It reads the `source` block of
every game in `configs/arcade.json`, clones the repository into
`build/games-src`, runs the game's build command and installs the result
into `games/<id>/`. Each game is swapped in atomically. Useful options:

```bash
scripts/build-games.sh -u tetrox paxmax
```

Here `-u` fetches updates first, and the trailing IDs limit the build to
those games. Run `scripts/build-games.sh -h` for all options.

## 2. Playing

### The lobby

| Area | What it does |
|------|--------------|
| **Games** | The big hero shows the selected game: description, controls, the arcade record and its state (ready, starting, crashed, unavailable). The rail at the bottom lists all games. |
| **Hall of Fame** | Best scores of every game and the arcade champions. A gold medal is worth 3 points, silver 2 and bronze 1. |
| **Settings** | Player name, the shared key mapping, gamepad, leaving games, look and sound. |
| **Online** | Who is in the arcade and what they are playing. |
| **Lobby chat** | Chat with everyone. System lines announce new records and who started which game. |

Keyboard and gamepad work everywhere in the menu:

| Input | Action |
|-------|--------|
| ← → (D-pad, stick) | choose a game |
| Enter (A) | play the selected game |
| Q / E (LB / RB) | switch tab |
| Esc (B) | back |

### In a game

The game fills the window. A slim bar at the top appears when you move the
mouse there. It holds the way back, the game title, chat and full screen.

| Input | Action |
|-------|--------|
| **Hold Esc** (0.9 s by default) | back to the arcade. A ring fills while you hold, so a short Esc still reaches the game (pause, close dialog). |
| **Select + Start** on a gamepad (hold) | back to the arcade |
| **F9** or the gamepad **Home** button | arcade menu: resume, chat, full screen, exit |

<p align="center">
  <img src="images/arcade-menu.webp" alt="The arcade menu over a game: resume, open chat, full screen, exit" width="640">
</p>

When a round ends, the game submits its score to its own server as usual.
The launcher notices this, refreshes the hall of fame for that game and
shows a **round over** panel: your score, the arcade record and buttons to
play again or go back. If you do nothing, it returns to the arcade after 20
seconds. The delay is set in Settings, and 0 turns the countdown off.

### Shared input settings

<p align="center">
  <img src="images/arcade-settings.webp" alt="Settings: player, key mapping with presets, gamepad, leaving a game, look and sound" width="900">
</p>

The arcade has ten virtual buttons: **Up, Down, Left, Right, A, B, X, Y,
Start, Select**. Every game declares which of its keys each button means.
For example, A is Space in Tetrox and B is H (hint) in Crish Crash. You bind
your physical keys to the buttons once, and every game receives the key it
expects:

- **Game defaults**: no remapping. Each game uses its own keys.
- **Arcade layout**: WASD or arrows to move, J/K/L/I for A/B/X/Y, Enter for
  Start, Backspace for Select.
- **Left-handed**: IJKL to move, F/D/S/E for A/B/X/Y, Space for Start, Tab
  for Select.
- **Add key**: bind any key to a button yourself. Keys you do not bind keep
  working as the game defines them.

**Gamepads** work in every game. Pax Max and Wizard Pinball read the gamepad
themselves. For all other games the arcade turns the gamepad into the same
virtual buttons, and so into the game's keys. Settings has a pad tester and
a stick dead zone slider.

Settings are stored in your browser (localStorage of the launcher origin).
They follow you into every game without the game knowing about them.

## 3. Configuration

All options can be set in a JSON file (`-config`), as `ARCADE_*`
environment variables or as flags. Flags win over environment variables,
which win over the file. Unknown JSON keys are errors, so a typo never goes
unnoticed.

```bash
bin/arcade -config configs/arcade.json -check-config
```

```bash
bin/arcade -config configs/arcade.json -print-config
```

The first command validates the configuration and the second prints the
effective one.

| Key | Flag / env | Default | Meaning |
|-----|------------|---------|---------|
| `address` | `-address` / `ARCADE_ADDRESS` | `127.0.0.1` | listen address of all public ports. Use `0.0.0.0` or `::` for the LAN. |
| `port` | `-port` / `ARCADE_PORT` | `8080` | launcher port |
| `publicHost` | | | host name players use. When set, other `Host` headers are refused (DNS rebinding protection). |
| `publicPort` | | | port players use, if a proxy or NAT changes it |
| `routing.mode` | `-routing` / `ARCADE_ROUTING` | `port` | `port` or `subdomain` (see below) |
| `routing.basePort` | `-base-port` / `ARCADE_BASE_PORT` | `8081` | first public game port (port routing) |
| `routing.domain` | `-domain` / `ARCADE_DOMAIN` | | base domain (subdomain routing) |
| `routing.internalBasePort` | | `19100` | loopback ports of the game servers |
| `dataDir` | `-data-dir` / `ARCADE_DATA_DIR` | `data/arcade` | launcher state. Game data lives in `dataDir/games/<id>`. |
| `gamesDir` | `-games-dir` / `ARCADE_GAMES_DIR` | `games` | the built games (`gamesDir/<id>/...`) |
| `tls.*` | `-tls -tls-cert -tls-key` | off | `enabled`, `certFile`, `keyFile`, `minVersion` (1.2 or 1.3), `redirectHttpPort`, `acmeWebroot`, `hsts` |
| `trustProxyHeaders` | | `false` | take the client IP from `X-Forwarded-For` (last entry). Only behind your own reverse proxy. |
| `rateLimit` | | 600/min, burst 120 | per client IP, for the API |
| `access.passphrase` / `access.passphraseFile` | | | require a passphrase to join (LAN party, club night) |
| `access.adminTokenFile` | | | enables the moderation API. The file must not be world readable. |
| `access.sessionTTL` | | `720h` | how long a player name stays reserved without visits |
| `access.reservedNames` | | admin, arcade, ... | names nobody may take |
| `chat.*` | | on | `enabled`, `history`, `maxLength`, `perMinute`, `maxStreams`, `persistToDisk` |
| `scores.pollInterval` | | `60s` | how often the hall of fame reads the games' score tables |
| `scores.keepPerGame` | | `50` | entries kept per game |
| `sandbox.*` | `-no-sandbox` | all on | see [SECURITY.md](SECURITY.md) |
| `logLevel` / `logFormat` | `-log-level` | `info` / `text` | `json` for log shippers |

### Routing: one origin per game

Every game runs in its own browser origin, so its storage, cookies and
scripts are isolated from the launcher and from each other.

- **`port` (default):** the launcher is on `:8080`, Crish Crash on `:8081`,
  Dashing Boulders on `:8082`, and so on. This needs no DNS and works on a
  LAN or `localhost`. Open the port range in your firewall.
- **`subdomain`:** the launcher is on `arcade.example.com`, and the games on
  `crishcrash.arcade.example.com`, `tetrox.arcade.example.com`, and so on.
  Everything goes through one port (443), which is ideal on the internet.
  It needs a wildcard DNS record (`*.arcade.example.com`) and a certificate
  that covers the subdomains (section 5).

### Adding or changing a game

Each entry of `games` describes one game:

```jsonc
{
  "id": "tetrox",                       // [a-z][a-z0-9-]*, also the subdomain
  "title": "Tetrox", "tagline": "...", "description": "...",
  "genre": "Puzzle", "color": "#7c5cff", "cover": "tetrox.jpg",
  "command": "tetrox",                  // relative to gamesDir/<id>/
  "args": ["-listen", "{address}", "-port", "{port}", "-data-dir", "{data}"],
  "healthPath": "/healthz",             // any status < 500 counts as up
  "idleStop": "30m",                    // optional: stop when nobody played for 30 min
  "highScores": {
    "paths": ["/api/scores"],           // read over loopback, merged
    "list": "scores",                   // dotted path to the array, "*" flattens objects
    "name": "name", "score": "score", "date": "date", "detail": "level",
    "submitPath": "/api/scores"         // POSTs here mean "round over"
  },
  "keys": { "up": "ArrowUp", "a": "Space", "start": "Enter", "select": "Escape" },
  "nativeGamepad": false,
  "controls": [{ "keys": "← →", "action": "Move" }],
  "source": { "repo": "https://github.com/rom/Tetrox", "build": "make build", "install": ["bin/tetrox:tetrox"] }
}
```

The `args` placeholders are `{address}` (always 127.0.0.1), `{port}` (the
game's loopback port), `{data}` (its private data directory), `{dir}` (its
install directory) and `{id}`.

A game that runs elsewhere can be listed with `"mode": "external"` and
`"upstream": "host:port"`. The launcher then only proxies to it and checks
its health.

## 4. Installing as a service

```bash
make arcade games
```

```bash
sudo scripts/arcade-install.sh -b bin/arcade -g games
```

The installer:

- creates the system user `arcade`;
- installs `/usr/local/bin/arcade`, and the games read-only to
  `/usr/local/lib/arcade/games`;
- writes `/etc/arcade/config.json` (state in `/var/lib/arcade`) and a random
  moderation token in `/etc/arcade/admin.token`;
- installs `deploy/arcade/systemd/arcade.service` together with a path unit
  that reloads the certificate;
- loads the SELinux module or the AppArmor profiles;
- starts the service.

```bash
systemctl status arcade
```

```bash
journalctl -u arcade -f
```

```bash
sudo systemctl reload arcade
```

```bash
systemd-analyze security arcade.service
```

In order, these commands show the service status, follow the logs, reload
the TLS certificate and print the exposure score.

The unit has no capabilities by default. To listen on 80/443 directly:

- add `CAP_NET_BIND_SERVICE` to `CapabilityBoundingSet=` and
  `AmbientCapabilities=`;
- set `PrivateUsers=no`.

The launcher drops the capability after binding. Alternatively, keep 8080
and put a reverse proxy in front of it.

Uninstall with `sudo scripts/arcade-install.sh --uninstall`. Configuration
and data are kept.

## 5. HTTPS

### Self-signed (LAN, testing)

```bash
scripts/arcade-selfsigned.sh -o tls/arcade
```

```bash
scripts/arcade-selfsigned.sh -o tls/arcade -s arcade.lan
```

```bash
bin/arcade -config configs/arcade.json -tls -tls-cert tls/arcade/fullchain.pem -tls-key tls/arcade/privkey.pem
```

The first command covers localhost, the host name, 127.0.0.1 and ::1. The
second covers subdomain routing: `arcade.lan` and `*.arcade.lan`. The third
starts the launcher with the certificate.

The script creates a private CA (`ca.pem`, valid for 10 years) and a server
certificate (valid for 397 days, the longest browsers accept). Import
`ca.pem` into your browser or OS trust store once. Running the script again
reuses the CA, so renewed certificates are trusted at once. In port routing
one certificate covers every game port, because certificates are not bound
to ports.

### Let's Encrypt

```bash
sudo scripts/arcade-letsencrypt.sh -d arcade.example.com -m you@example.com -w /var/lib/arcade/acme
```

```bash
sudo scripts/arcade-letsencrypt.sh -d arcade.example.com -g -m you@example.com
```

```bash
sudo scripts/arcade-letsencrypt.sh -d arcade.example.com -W -p dns-cloudflare -P /root/.secrets/cloudflare.ini
```

The first command uses port routing (one name, http-01 through the running
launcher). The second uses subdomain routing with one name per game, read
from the configuration. The third uses subdomain routing with a wildcard,
which needs a dns-01 plugin.

The script uses certbot, or acme.sh when certbot is missing. It installs
the certificate into `/etc/arcade/tls`, with the key readable by the group
`arcade` only. It adds a deploy hook that copies renewed certificates
atomically and reloads the arcade. Players are not disconnected, because
SIGHUP only swaps the certificate. With `-w`, set
`"tls": {"redirectHttpPort": 80, "acmeWebroot": "/var/lib/arcade/acme"}`.
The launcher then answers the HTTP challenges itself and redirects
everything else to HTTPS.

## 6. Moderation API

The moderation API is enabled when `access.adminTokenFile` is set (the
installer does this). Send the token as a bearer token. The API is rate
limited per IP whether the token is right or not.

```bash
TOKEN=$(sudo cat /etc/arcade/admin.token)
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/api/admin/status
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" -d '{"text":"Tournament starts at 8!"}' http://127.0.0.1:8080/api/admin/announce
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" -d '{"name":"Troll","muted":true}' http://127.0.0.1:8080/api/admin/mute
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" -d '{"name":"Troll","minutes":60}' http://127.0.0.1:8080/api/admin/kick
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" -X POST http://127.0.0.1:8080/api/admin/chat/clear
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/api/admin/games/tetrox/logs
```

```bash
curl -s -H "Authorization: Bearer $TOKEN" -X POST http://127.0.0.1:8080/api/admin/games/tetrox/restart
```

In order, these commands:

- read the token;
- show the status of games, players and streams;
- post an announcement;
- mute a player;
- kick a player, which also blocks the name for 60 minutes;
- clear the chat;
- show the last 300 output lines of a game;
- restart a game.

## 7. Troubleshooting

| Symptom | Check |
|---------|-------|
| A game shows "starting" forever | `curl …/api/admin/games/<id>/logs`. Is the binary in `gamesDir/<id>/`? Run `scripts/build-games.sh <id>`. |
| A game shows "unavailable" | It crashed 5 times in 2 minutes. The launcher retries after 2 minutes. The logs say why. |
| The game frame stays empty | The game port is blocked by a firewall, or `publicHost` differs from the name in the address bar. |
| "unknown host" (421) | You opened the arcade under a name other than `publicHost`. |
| No scores in the hall of fame | The game's score API must answer on loopback. Check `highScores.paths` with `curl http://127.0.0.1:19104/api/scores`. |
| log says `landlock not supported or disabled by the kernel` | The kernel is older than 5.13 or Landlock is not in the `lsm=` list. The launcher continues without it unless `sandbox.strict` is set. |
