# Cat Conflict — installation and usage

* [Quick start](#quick-start)
* [Building](#building)
* [Running and configuration](#running-and-configuration)
* [TLS certificates](#tls-certificates)
* [Installing as a hardened service](#installing-as-a-hardened-service)
* [Arcade launcher](#arcade-launcher)
* [Playing](#playing)
* [Troubleshooting](#troubleshooting)

## Quick start

Requirements: Go 1.24 or newer, `make`, and a modern browser (Chrome,
Edge, Firefox, Safari; desktop, phone, tablet or TV).

```bash
git clone https://github.com/rom/CatConflict.git
cd CatConflict
make build
./bin/catconflict -port 8080
```

Open <http://localhost:8080/> and press **Play**. Scores are kept in
`./data/scores.json`.

## Building

| Command | What it does |
| --- | --- |
| `make build` | builds `bin/catconflict` (static, `CGO_ENABLED=0`, web client embedded) |
| `make test` | Go unit tests |
| `make vet` | `go vet` + `gofmt` check |
| `make check-js` | syntax check of every client module (`node --check`) |
| `make check-i18n` | every translation has exactly the keys and `{placeholders}` of English |
| `make run` | builds and runs on 127.0.0.1:8080 (`make run PORT=9000`) |
| `make dev` | runs with `-static-dir web` (edit the client and reload the browser) |
| `make release` | cross-builds linux/amd64 and linux/arm64 binaries into `dist/` with `SHA256SUMS` |
| `make install` | runs `scripts/install.sh` (see below) |
| `make clean` | removes build output |

The binary is built with `CGO_ENABLED=0`; the sandbox needs this.

## Running and configuration

Settings come from, in increasing priority:

1. built-in defaults,
2. a JSON configuration file (`-config FILE` or `CATCONFLICT_CONFIG`;
   `//` line comments allowed — see `configs/catconflict.json`),
3. environment variables `CATCONFLICT_<NAME>`,
4. command-line flags.

```bash
catconflict -config /etc/catconflict/catconflict.json -check-config   # validate
catconflict -config /etc/catconflict/catconflict.json -print-config   # effective result
catconflict -version
```

### All options

| Flag | JSON key | Default | Meaning |
| --- | --- | --- | --- |
| `-listen` | `listen` | `0.0.0.0` | address to listen on (`127.0.0.1` = local only, `::` = all) |
| `-port` | `port` | `8080` | **game port** |
| `-trusted-proxies` | `trustedProxies` | | IPs/CIDRs whose `X-Forwarded-For` is trusted |
| `-frame-ancestors` | `frameAncestors` | `'self'` | origins allowed to frame the game (CSP) |
| `-tls-cert`, `-tls-key` | `tlsCert`, `tlsKey` | | PEM certificate chain and key: enables HTTPS |
| `-http-redirect-port` | `httpRedirectPort` | `0` | with TLS: HTTP port that redirects to HTTPS |
| `-acme-webroot` | `acmeWebroot` | | serves `/.well-known/acme-challenge/` on the redirect port |
| `-data-dir` | `dataDir` | `data` | where `scores.json` lives |
| `-static-dir` | `staticDir` | | serve the client from disk (development) |
| `-log-level` | `logLevel` | `info` | `debug`, `info`, `warn`, `error` |
| `-log-format` | `logFormat` | `text` | `text` or `json` |
| `-allow-scores` | `allowScores` | `true` | `false` makes the Top 10 read-only |
| `-max-scores` | `maxScores` | `100` | entries kept per difficulty |
| `-rate-limit` | `rateLimit` | `20` | API requests/second per client (burst 4×) |
| `-score-rate-limit` | `scoreRateLimit` | `6` | score submissions/minute per client |
| `-score-burst` | `scoreBurst` | `3` | submissions allowed in a burst |
| `-title` | `title` | `Cat Conflict` | name shown in the browser |
| `-motd` | `motd` | | message on the title screen (≤ 200 chars) |
| `-default-difficulty` | `defaultDifficulty` | `normal` | `super-easy`, `easy`, `normal`, `hard`, `super-hard`, `insane` |
| `-default-theme` | `defaultTheme` | `classic` | `classic`, `midnight`, `candy`, `desert`, `jungle`, `high-contrast` |
| `-default-language` | `defaultLanguage` | `auto` | `auto`, `en`, `sv` — used when the browser prefers no language the game has |
| `-demo-idle` | `demoIdle` | `45` | seconds idle on the title screen before the demo (0 = never) |
| `-unlock-all-levels` | `unlockAllLevels` | `false` | all 40 levels playable from the start |
| `-music-volume` | `musicVolume` | `70` | default music volume 0–100 |
| `-sfx-volume` | `sfxVolume` | `80` | default effects volume 0–100 |
| `-exit-url` | `exitUrl` | | where *Quit* goes outside the arcade (empty = no Quit) |
| `-sandbox` | `sandbox` | `true` | master switch for the built-in sandbox |
| `-sandbox-strict` | `sandboxStrict` | `false` | refuse to start if a mechanism is unavailable |
| `-landlock`, `-seccomp`, `-drop-caps`, `-no-new-privs` | same, camelCase | `true` | individual sandbox mechanisms |
| `-user`, `-group` | `user`, `group` | | when started as root: drop to this user after binding |

Every flag also works as an environment variable, e.g.
`CATCONFLICT_PORT=9000 CATCONFLICT_MOTD="LAN party tonight!" catconflict`.

Players' own choices (difficulty, theme, language, volumes, keys…) are saved in their
browser and override the server defaults.

Signals: `SIGTERM`/`SIGINT` shut down gracefully, `SIGHUP` reloads the TLS
certificate and key.

### Changing the port

```bash
catconflict -port 9000                 # flag
CATCONFLICT_PORT=9000 catconflict      # environment
# or "port": 9000 in the configuration file
```

Ports below 1024 need `CAP_NET_BIND_SERVICE` (see the comments in
`deploy/systemd/catconflict.service`) or a firewall redirect. Under
systemd also adjust `SocketBindAllow=`, and with SELinux label the port:
`sudo deploy/selinux/build.sh -p 9000`.

## TLS certificates

### Self-signed (LAN, testing)

```bash
sudo scripts/gen-selfsigned.sh -n game.lan,192.168.1.20
# -> /etc/catconflict/tls/cert.pem and key.pem (as a normal user: ./tls/)
```

Options: `-d DIR`, repeatable `-n NAMES`, `--days N` (default 397), `-f`
to replace. Then configure:

```json
"tlsCert": "/etc/catconflict/tls/cert.pem",
"tlsKey":  "/etc/catconflict/tls/key.pem",
"port": 8443,
"httpRedirectPort": 8080
```

Browsers warn once until you accept or import the certificate.

### Let's Encrypt

```bash
# 1. start the server with TLS (self-signed first) and the redirect port on 80
#    ("port": 443, "httpRedirectPort": 80, "acmeWebroot": "/var/lib/catconflict/acme")
# 2. request the certificate through the running server (no downtime):
sudo scripts/letsencrypt.sh -d game.example.org -m you@example.org
```

The script uses `certbot --webroot` by default (or `--standalone`),
installs the certificate into `/etc/catconflict/tls/`, adds a renewal
deploy hook and reloads the service. `--staging` tests against the staging
CA. Port 80 must be reachable from the internet. Enable the watcher that
reloads the server whenever the files change:

```bash
sudo systemctl enable --now catconflict-certs-reload.path
```

## Installing as a hardened service

```bash
make build
sudo scripts/install.sh            # --help for options, -n for a dry run
sudo systemctl status catconflict
```

`install.sh` creates the `catconflict` system user, installs the binary to
`/usr/local/bin`, the configuration to `/etc/catconflict/catconflict.json`
(kept if it exists), the documentation to
`/usr/local/share/doc/catconflict/`, the systemd units, and the SELinux
module or AppArmor profile. It is safe to run again for upgrades.
`scripts/uninstall.sh` removes it again (`--purge` also removes
configuration and scores).

Afterwards:

```bash
sudoedit /etc/catconflict/catconflict.json
sudo systemctl restart catconflict
journalctl -u catconflict -f
systemd-analyze security catconflict.service
```

See [SECURITY.md](SECURITY.md) for what each layer does.

### Behind a reverse proxy

Put the proxy's address in `trustedProxies` so rate limits see the real
client address, and proxy everything (`/`, `/api/`, `/healthz`) to the
game. Example (nginx):

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

## Arcade launcher

Cat Conflict plugs into [arcadelauncher](https://github.com/rom/arcadelauncher):

1. Build and install the binary where the launcher can run it
   (`catconflict` in its `PATH`, or as described in its documentation).
2. Add `deploy/arcade/catalog-entry.json` to the launcher's catalog and copy
   `deploy/arcade/cat-conflict.jpg` to its cover images (`img/covers/`).

The launcher starts the game with
`-listen {address} -port {port} -data-dir {data} -trusted-proxies 127.0.0.1/32,::1/128`,
waits for `/healthz` and opens it in a frame. Inside the arcade:

* **⏏ Back to arcade** appears on the title screen; the launcher's own
  "hold Esc" and F9 menu also work.
* Scores are submitted to the game's own Top 10, and the launcher picks
  them up through `highScores` in the catalog entry.
* Gamepads are handled natively by the game (`nativeGamepad: true`).

Standalone, *Quit* is only shown when `exitUrl` is set.

## Playing

* **Goal:** stop the invaders walking along the road before they reach
  your cardboard castle. Each one that gets in costs lives.
* **Build:** click/tap a stone pad → pick a clan tower from the ring.
  Click a tower to upgrade (3 levels) or sell it.
* **Hero:** click/tap the ground to move your hero; **Space** (🐾) unleashes
  *Claw Fury*.
* **Waves:** **N** (⚔️) calls the next wave early for bonus fish.
* **Progress:** win levels to unlock the next ones, earn stars, XP and
  ranks; stamina gives more lives and hero health, strength more damage.
  Bosses every few levels, big bosses at 10/20/30, the mega boss at 40.
* **Top 10:** when a run ends (defeat, the finale or *End run*) you can
  submit its total score.
* **Demo:** the Demo button, or idling on the title screen, lets the
  computer play; press anything to stop it.

Default keys (all rebindable in *Settings → Controls*):

| Action | Keys | Gamepad |
| --- | --- | --- |
| Move hero | arrows / WASD | left stick / D-pad |
| Claw Fury | Space | B |
| Select / build | click, Q/E/Tab to cycle spots, 1–8 to build | LB/RB, A |
| Upgrade / sell | U / X | X / D-pad down in tower menu |
| Next wave | N | Back |
| Speed 1×/2×/3× | F | Y |
| Pause | P / Esc | Start |
| Mute | M | |
| Fullscreen | F11 / G | |

### Language

The game speaks **English** and **Swedish**. On the first visit it follows
the browser's preferred languages (`sv-SE`, `sv-FI`… → Swedish); if none
matches it uses the server's `defaultLanguage`, and English after that.
Players switch with the 🌐 button on the title screen (it cycles through
the languages) or under *Settings → Gameplay → Language*, where
*Automatic* goes back to following the browser. The choice is remembered
in the browser. Everything is translated: menus, the HUD, tips, unit and
boss names, level names, cutscene dialogue and even the painted signs on
the battlefield. Player names and Top 10 entries are shown as entered.

Settings also offer audio volumes, six colour themes plus an accent
colour, interface size, graphics quality, reduced motion, screen shake, FPS
counter, auto-waves, sell confirmation, cutscenes on/off, gamepad on/off,
and profile management (name, clan, reset).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `bind: permission denied` | port < 1024 without `CAP_NET_BIND_SERVICE`, or not in `SocketBindAllow=` / SELinux label |
| `sandbox: … not supported` | old kernel: run without `-sandbox-strict`, or disable that mechanism |
| `this binary was built with cgo` | rebuild with `make build` (`CGO_ENABLED=0`) |
| scores are not accepted | `allowScores` is false, the request is cross-origin, or rate-limited (HTTP 429) |
| no sound | browsers start audio after the first click/key; check *Settings → Audio* and the mute button |
| slow on an old device | *Settings → Look → Graphics quality: Low* |
| game in a frame shows a blank page | add the framing site to `frameAncestors` |
