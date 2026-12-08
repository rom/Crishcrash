# Installation

## Requirements

* **Build:** Go 1.24 or newer. Node.js ≥ 20 is only needed to run the client
  unit tests. No other dependencies: the web client is plain JavaScript that is
  embedded into the binary.
* **Run:** Linux (amd64 or arm64) for the full sandbox; the server also runs on
  other platforms without self‑sandboxing. Landlock needs kernel ≥ 5.13
  (network rules ≥ 6.7, scoping ≥ 6.12); older kernels simply get fewer layers.
* **Play:** any current browser (Chrome, Edge, Firefox, Safari), desktop or
  mobile.

## Build

```bash
make build
```

This runs `CGO_ENABLED=0 go build` and produces the fully static `bin/crishcrash`
with the version from `git describe`. **Always build with `CGO_ENABLED=0`**:
the sandbox applies security settings to every thread with
`syscall.AllThreadsSyscall`, which Go only supports in cgo‑free binaries. A
cgo build still runs but logs that the sandbox could not be applied (or refuses
to start with `sandbox.strict`).

Run the tests:

```bash
make test
```

## Quick start (development)

```bash
make run
```

or

```bash
bin/crishcrash -port 8080 -data-dir ./data
```

Open <http://localhost:8080/>. `-static-dir web` serves the client from disk so
changes to `web/` are visible after a browser reload.

## Change the port

Any of these works (later ones win):

```json
{ "port": 9000 }
```

```bash
CRISHCRASH_PORT=9000 bin/crishcrash
```

```bash
bin/crishcrash -port 9000
```

Use `-listen 127.0.0.1` to bind a single interface (e.g. behind a reverse
proxy). See [configuration.md](configuration.md) for every option.

## HTTPS

### Self‑signed certificate (LAN, testing)

```bash
scripts/gen-selfsigned.sh -d tls -n game.lan -n localhost -i 192.168.1.10
```

```bash
bin/crishcrash -tls -tls-cert tls/fullchain.pem -tls-key tls/privkey.pem -port 8443
```

The script creates a small private CA (`tls/ca.pem`) and a server certificate
signed by it with the requested DNS names / IP addresses (ECDSA P‑256 by
default, `-k rsa` for RSA 3072). Import `ca.pem` into the browser or OS trust
store to avoid the warning.

### Let's Encrypt

```bash
sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com -w /var/lib/crishcrash/acme
```

* Uses **certbot** if installed, otherwise **acme.sh**.
* `-w DIR` (recommended) uses the webroot method. Configure the server to answer
  the challenges itself on its redirect port, so renewals need no downtime:

  ```json
  "port": 443,
  "tls": { "enabled": true,
           "certFile": "/etc/crishcrash/tls/fullchain.pem",
           "keyFile": "/etc/crishcrash/tls/privkey.pem",
           "redirectHttpPort": 80,
           "acmeWebroot": "/var/lib/crishcrash/acme" }
  ```

  Without `-w` certbot runs in standalone mode and needs port 80 to be free.
* A deploy hook (`/etc/letsencrypt/renewal-hooks/deploy/crishcrash.sh`) copies
  renewed certificates atomically to `/etc/crishcrash/tls` (key readable by
  group `crishcrash` only) and sends `SIGHUP` through `systemctl reload`, which
  makes the server re‑read the key pair without dropping connections.
  Alternatively enable `crishcrash-certs-reload.path`, which reloads when
  `fullchain.pem` changes.
* `-s` uses the staging CA for testing.

## Install as a hardened systemd service

```bash
make build
```

```bash
sudo scripts/install.sh
```

The installer

1. creates the system user/group `crishcrash` (no shell, no home),
2. installs `/usr/local/bin/crishcrash`,
3. creates `/etc/crishcrash/config.json` (from `configs/crishcrash.json`,
   `dataDir=/var/lib/crishcrash`) unless it exists, and validates it,
4. creates `/etc/crishcrash/tls` (`root:crishcrash 0750`) and
   `/var/lib/crishcrash` (`crishcrash 0700`),
5. installs `deploy/systemd/crishcrash.service` and the certificate reload units,
6. builds and loads the **SELinux** policy module and labels the port when
   SELinux is enabled (needs `selinux-policy-devel`), or loads the **AppArmor**
   profile when AppArmor is enabled,
7. enables and starts the service.

Afterwards:

```bash
systemctl status crishcrash
```

```bash
journalctl -u crishcrash -f
```

```bash
systemd-analyze security crishcrash.service
```

To listen on 80/443 keep the `CAP_NET_BIND_SERVICE` lines in the unit (the
server drops the capability right after binding); for 8080 you can remove them
and enable `PrivateUsers=yes`. Adjust `SocketBindAllow=` when you use other
ports.

Uninstall (configuration and data are kept):

```bash
sudo scripts/install.sh --uninstall
```

### SELinux only

```bash
sudo deploy/selinux/build.sh 443 80
```

builds `crishcrash.pp` from `crishcrash.te/.fc/.if`, installs it, labels the
given ports `crishcrash_port_t` and restores file contexts. Check with
`ps -eZ | grep crishcrash` (domain `crishcrash_t`) and
`ausearch -m avc -ts recent` for denials.

### AppArmor only

```bash
sudo cp deploy/apparmor/usr.local.bin.crishcrash /etc/apparmor.d/
```

```bash
sudo apparmor_parser -r /etc/apparmor.d/usr.local.bin.crishcrash
```

## Docker

```bash
make docker
```

```bash
docker run --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  -v crishcrash-data:/data -p 8080:8080 crishcrash:dev
```

The image is `FROM scratch` with only the static binary and runs as UID 65532.
Some container runtimes' default seccomp profiles block the Landlock system
calls; the server then logs a warning and continues with the remaining layers.

## Reverse proxy

When running behind nginx/Caddy/HAProxy, bind to localhost and trust the
forwarded client address so rate limiting works per player:

```bash
bin/crishcrash -listen 127.0.0.1 -port 8080 -trust-proxy-headers
```

Only enable `trustProxyHeaders` when the port is not reachable directly.
