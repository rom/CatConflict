# 🐾 Cat Conflict

**Paws. Claws. Total war.** A quirky tower-defense game: rival cat clans
defend their cardboard castle against waves of alley cats, mummies,
jetpack toms and big-cat bosses, from Sir Lynx-a-Lot to Emperor Lionel
himself. It runs in any modern browser — phone, tablet, desktop or 4K TV —
served by a small, hardened Go server.

![Title screen](docs/images/title.jpg)

## Features

* **8 cat clans as towers**: Tabby Yarnslingers, Grey Guard Barracks,
  Ginger Grenadiers, Black Cat Hexers, White Milk Frosties, Iron Cat Laser
  Mechs, Sphinx Sun Priests and Calico Party Cats, each upgradable three
  times. Your own clan's towers fight 15% harder.
* **40 levels in 4 worlds** — Backyard Alleys, Fishmarket Docks, Desert of
  the Pharaoh Cats and the Savannah of the Lion — with 12 kinds of invaders.
* **Big-cat bosses**: lynx, leopard, cheetah, puma, jaguar, panther, tiger
  and snow leopard, each with a signature trick; big bosses at levels 10,
  20 and 30 and the **mega boss, Emperor Lionel, at level 40**.
* **A hero** to steer around the battlefield, with the *Claw Fury* special.
* **Progression**: XP and silly ranks, plus **stamina** and **strength**
  that grow with every level you win; stars for every level and difficulty.
* **Six difficulties**: super easy, easy, normal, hard, super hard, insane.
* **Detailed vector characters** with walk, attack, cast, cheer, dizzy and
  roar animations, and **animated cutscenes** with speech bubbles.
* **Procedural music for every level** and 63 synthesised sound effects —
  no audio files at all.
* **Top 10** lists per difficulty, a **demo mode** (also starts when idle),
  rebindable keys, gamepad support, six colour themes, accent colour,
  interface scaling, reduced motion and more in **Settings**.
* **English and Swedish** (*Svenska*): picked from the browser, switchable
  any time from the title screen or *Settings → Gameplay*; adding a language
  is one file (see [DESIGN.md](docs/DESIGN.md#languages-i18n)).
* **Responsive**: crisp at any resolution from phones to 4K TVs.
* **Hardened server**: Landlock, seccomp, no capabilities, strict CSP,
  systemd sandboxing, SELinux and AppArmor policies.
* **Arcade-ready**: integrates with
  [arcadelauncher](https://github.com/rom/arcadelauncher) — starts, scores
  and exits cleanly back to the launcher.

## Screenshots

| | |
| --- | --- |
| ![A level in progress on the docks](docs/images/gameplay.jpg) | ![Building a tower from the clan ring](docs/images/build-menu.jpg) |
| *Fishmarket Docks: the hero and the clans hold the line* | *Tap a pad to pick a clan tower* |
| ![A boss fight](docs/images/boss-fight.jpg) | ![A cutscene with Emperor Lionel](docs/images/cutscene.jpg) |
| *Boss fight* | *Cutscene before the mega boss* |
| ![The level map](docs/images/level-map.jpg) | ![The Top 10](docs/images/top10.jpg) |
| *40 levels, 4 worlds, 6 difficulties* | *Top 10 per difficulty* |
| ![Settings](docs/images/settings.jpg) | ![On a phone](docs/images/phone.jpg) |
| *Themes, keys, audio and more* | *Phones and tablets work too* |

### På svenska

The game follows the browser's language; the 🌐 button on the title screen
switches between English and Swedish at any time.

| | |
| --- | --- |
| ![Bygga torn på kajerna](docs/images/sv-gameplay.jpg) | ![El Jaguar Grande i en mellansekvens](docs/images/sv-cutscene.jpg) |
| *Fyrgränd: välj ett klantorn i byggringen* | *El Jaguar Grande hälsar på* |
| ![Bankartan](docs/images/sv-level-map.jpg) | ![Så spelar du](docs/images/sv-howto.jpg) |
| *Bankartan: 40 banor, 4 världar* | *Så spelar du* |

## Quick start

```bash
make build
./bin/catconflict -port 8080
```

Then open <http://localhost:8080/>. Every option can be set with a flag, an
environment variable (`CATCONFLICT_PORT=9000`) or a JSON configuration file
(`-config configs/catconflict.json`); `catconflict -h` lists them all.

Certificates: `scripts/gen-selfsigned.sh` (self-signed) or
`scripts/letsencrypt.sh` (Let's Encrypt). Install as a hardened systemd
service with `sudo scripts/install.sh`.

## Documentation

* [docs/USAGE.md](docs/USAGE.md) — installation, configuration, TLS,
  arcade launcher, controls
* [docs/DESIGN.md](docs/DESIGN.md) — design and architecture
* [docs/SECURITY.md](docs/SECURITY.md) — hardening and security model

## Development

```bash
make dev        # serve web/ from disk: edit the client, reload the browser
make test vet check-js check-i18n
```

The server is Go 1.24 with a single dependency (`golang.org/x/sys`); the
client is plain JavaScript modules and Canvas 2D with no build step.

## License

GPL-3.0 — see [LICENSE](LICENSE). The bundled fonts (Lilita One, Nunito)
are under the SIL Open Font License, see `web/fonts/`.
