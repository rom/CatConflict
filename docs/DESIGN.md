# Cat Conflict — design and architecture

Cat Conflict is a browser tower-defense game served by a small, hardened Go
server. The whole game — simulation, graphics, music and sound — runs in
the browser. The server delivers the static client and keeps the Top 10
lists. This document explains how the pieces fit together.

```
┌──────────────────────────── browser ────────────────────────────┐
│  index.html + css/  ── DOM: menus, HUD, build ring, settings    │
│  js/main.js         ── app controller, screens, loop, input     │
│   ├─ game.js        ── deterministic simulation (60 Hz)         │
│   ├─ ai.js          ── computer commander (demo mode, tests)    │
│   ├─ levels.js      ── 40 procedurally built, fixed levels      │
│   ├─ render.js      ── Canvas 2D renderer, effects, sprite cache│
│   │   └─ art/       ── vector art: cats, towers, scenery        │
│   ├─ cutscene.js    ── scripted animated films                  │
│   ├─ audio.js       ── WebAudio synth: music + 63 sound effects │
│   ├─ input.js       ── keyboard bindings, gamepads, menu nav    │
│   ├─ settings.js / profile.js ── localStorage                   │
│   ├─ i18n.js + lang/ ── translations: English, Swedish          │
│   └─ api.js / arcade.js ── server API, arcade-launcher bridge   │
└───────────────▲─────────────────────────────────────────────────┘
                │ HTTPS/HTTP: static files, GET/POST /api/…
┌───────────────┴──────────── catconflict (Go) ───────────────────┐
│ cmd/catconflict      flags → config → sandbox → server          │
│ internal/config      defaults < JSON file < env < flags         │
│ internal/server      routes, security headers, rate limits, TLS │
│ internal/store       scores.json (atomic writes, per difficulty)│
│ internal/rules       difficulties, clans, themes, score limits  │
│ internal/sandbox     no_new_privs, caps, Landlock, seccomp      │
│ web/ (embedded)      the client, compiled into the binary       │
└─────────────────────────────────────────────────────────────────┘
```

## Goals that shaped the design

* **Self-contained.** One static binary with the client embedded; no CDN,
  no external fonts, no runtime downloads. Music and sound effects are
  synthesised at runtime, the characters are drawn as vectors, so the game
  ships no image or audio files at all (fonts are the only binary assets).
* **Looks rich at any size.** Everything is drawn from vector paths at the
  device's own pixel density, so a phone and a 4K TV both get crisp art.
* **Strict security.** The page works under a `default-src 'self'` Content
  Security Policy with no inline scripts or styles, and the server confines
  itself with several independent Linux mechanisms (see
  [SECURITY.md](SECURITY.md)).
* **Plays well with the arcade launcher.** Start-up flags, health check,
  score API and the exit message follow the
  [arcadelauncher](https://github.com/rom/arcadelauncher) contract.

## The client

### Coordinate system and rendering

The battlefield is a fixed logical world of **1600 × 900** units. The
renderer fits it into the canvas with letterboxing (`Renderer.resize`): the
canvas backing store is `css size × devicePixelRatio` (capped by the
*Graphics quality* setting: 1×, 1.5× or 2.5×), and one transform scales
world units to device pixels. Pointer coordinates go back through
`toWorld()`. Because nothing is a bitmap, a 4K TV simply draws the same
paths with a bigger scale.

Each frame (`Renderer.draw`):

1. blits the cached **background** (ground texture, roads, props — painted
   once per level and size into an offscreen canvas);
2. draws ambient animation (waves, butterflies, gulls), build pads and range
   previews;
3. depth-sorts towers, guards, the hero, invaders, bosses and the castle by
   their `y` and draws them;
4. draws projectiles, beams and particle effects, and a red flash when a
   life is lost.

Normal invaders are numerous, so they are drawn through a **sprite cache**:
each (character, action, animation frame) is rendered once into an
offscreen canvas at the current scale (12 walk frames, 8 attack frames) and
then stamped. Bosses, the hero and towers are few and are drawn live with
full detail every frame. The gradient cache in `art/paint.js` keeps
gradients in model space, so repeated characters cost little.

### The character renderer (`art/cats.js`)

Every cat — clans, invaders, big-cat bosses, the hero and the cutscene cast
— comes from one parametric renderer, `drawCat(ctx, spec, pose)`:

* **spec** describes the character: fur and pattern (tabby stripes,
  spots, rosettes, calico patches, tuxedo, Siamese points, mummy bandages),
  eyes and pupils, ear shape, tail, head size, outfit (tunic, robe, toga,
  gi, coat, tracksuit, armour…), hat (helmet with plume, wizard hat, crown,
  nemes, chef's toque…), face accessories (monocle, eyepatch, luchador mask,
  sunglasses, moustache), weapon, cape, balloon or jetpack.
* **pose** gives time and action — `idle, walk, run, talk, sit, attack,
  throw, cast, hurt, cheer, dizzy, roar` — plus mood (angry, worried,
  happy). `rig()` turns the pose into joint angles, squash-and-stretch,
  blinking, breathing and tail swish.

Draw order (far limbs, torso, near arm, head, raised arm with weapon) keeps
paws and weapons in front of faces correctly, and mirroring handles facing.

### The simulation (`game.js`)

`Game` is a pure, DOM-free simulation stepped at a fixed **60 Hz**
(`DT = 1/60`). The game loop accumulates real time × game speed (1×–3×)
and runs as many steps as needed. It owns towers, guards, the hero,
invaders, projectiles, waves, fish (money), lives and score, and reports
everything noteworthy as **events** (`build`, `hit`, `death`, `explode`,
`boss`, `leak`, `won`, …). The renderer turns events into effects, the
controller into sounds and toasts. Randomness comes from a seeded
generator (`rng.js`, mulberry32), so a level plays the same way for the
same inputs — useful for the headless balance tests.

Towers per clan (level 1–3 each):

| Clan | Role | Unlock |
| --- | --- | --- |
| Tabby Yarnslingers | fast single shots, multishot at level 3, hits flyers | 1 |
| Grey Guard Barracks | trains guards that block and melee invaders | 1 |
| Ginger Grenadiers | hairball mortar, splash; cluster bombs at 3 | 2 |
| Black Cat Hexers | magic bolts ignore armour, curse (more damage taken), chain | 4 |
| White Milk Frosties | milk spray slows; freezes at 3 | 6 |
| Iron Cat Laser Mechs | continuous beam, damage ramps up, pierces armour | 9 |
| Sphinx Sun Priests | huge sunbeams, bonus fish, burning at 3 | 13 |
| Calico Party Cats | buff nearby towers' damage and speed; confetti stuns | 17 |

Invaders (12 types: kittens, alley toms, sphynx, persian tanks, dodging
Siamese ninjas, flying Scottish-fold balloonists, Maine-coon brutes, fast
Bengals, healing Ragdoll medics, chonks, mummies that unravel into kittens,
jetpack toms) and nine big-cat bosses, each with a signature ability:

| Boss | Kind | Ability |
| --- | --- | --- |
| Sir Lynx-a-Lot | mini | leaps past blockers |
| Leopold von Spots (leopard) | mini | regenerates |
| Turbo Chita (cheetah) | boss | dashes |
| Puma | mini | steals fish |
| El Jaguar Grande | boss | body-slams, stunning towers |
| Panther | mini | turns invisible |
| General Stripes (tiger) | boss | summons reinforcements |
| Snow leopard | mini | frost blast freezes nearby towers |
| Emperor Lionel (lion) | **mega** | roars, three phases with royal guards |

**Difficulty** scales invader health and speed, starting fish, lives,
bounty and the score multiplier (super easy ×0.5 … insane ×3).

**Progression.** Winning a level gives XP (rank and silly rank titles),
**stamina** (+1, or +2/+3 for boss levels: more lives and hero health)
and **strength** (hero damage and a small tower bonus). Stars (1–3) depend
on lives kept. Progress is stored per browser in `localStorage`.

### Levels (`levels.js`)

The 40 levels are generated procedurally but **deterministically** from the
level number, so they are the same for every player and every visit:

* a self-avoiding walk on a 16 × 9 grid gives the road; corners are
  rounded and the path resampled every 4 units; from level 14 many levels
  get a second road that merges into the first before the castle;
* build pads are placed along the roads and scored by how much road they
  cover; props (trees, crates, pyramids, baobabs…) fill the rest by world;
* waves are made from a budget that grows with the level, mixing the
  world's favourite invaders, flyers and bosses. Bosses come every few
  levels, real bosses at **10, 20, 30**, and the **mega boss at 40**.

Four worlds: Backyard Alleys (1–10), Fishmarket Docks (11–20), Desert of
the Pharaoh Cats (21–30), Savannah of the Lion (31–40).

Balance was tuned with a headless run of `Game` + `AI` over all levels and
difficulties; the AI wins everything on easy, nearly everything on normal,
and struggles from hard upwards, as intended.

### Cutscenes (`cutscene.js`)

Short films use the same renderer: actors walk to marks, talk in speech
bubbles with a typewriter effect, the camera slowly pushes in, shakes on
roars, letterbox bars frame the shot and boss title cards slam in. Scripts
are plain data (`beats` with `say`, `move`, `shake`, `sfx`, `music`, …).
There is an intro, a film for each new world, one for each boss level and
an ending after level 40. They can be skipped or turned off in Settings.

### Audio (`audio.js`)

All sound is generated with the Web Audio API — no sample files:

* **Music** is composed procedurally from a per-track seed: a different
  piece for every level (tempo, scale, instruments and groove vary with the
  world), plus title, map, cutscene, victory, defeat and boss themes. An
  *intensity* parameter adds layers when waves or bosses are on the field.
* **63 sound effects** (meows, hisses, roars, yarn throws, explosions,
  coins, UI clicks…) are synthesised with oscillators, noise and
  envelopes, with voice limiting so big battles don't clip.

Audio starts on the first user gesture (browser autoplay rules) and pauses
when the tab is hidden.

### Input and accessibility

* Mouse and touch: tap a pad to open the radial **build ring**, a tower to
  upgrade/sell, anywhere else to move the hero.
* Keyboard: every action can be rebound in Settings (two keys per action).
* Gamepads (Gamepad API): stick/D-pad, A/B/X/Y, bumpers, Start/Back; menus
  support spatial navigation for TV use.
* Themes (classic, midnight, candy, desert, jungle, high contrast), custom
  accent colour, interface scale, reduced motion, screen shake and FPS
  display. The interface is sized in `rem` from a viewport-based root
  font size, so it scales from phones to 4K.

### Languages (i18n)

All user-visible text goes through `t(key, {vars})` from `js/i18n.js`:

* **UI strings** live in `js/lang/en.js` (the reference) and one file per
  language (`js/lang/sv.js`). Values use `{name}` placeholders; lists
  (result titles, tips, world-intro lines) are one entry with lines
  separated by `|`, read with `tl()`.
* **Game data** (clan, invader and boss names, blurbs, titles and quotes,
  the 40 level names, difficulties, worlds, key actions, themes and rank
  titles) keep their English text in the data modules. `i18n.js` snapshots
  it at start-up (`DATA_EN`) and, on every language change, relabels those
  objects in place from the dictionary (`clan.tabby.name`, `boss.lion.quote`,
  `level.17`, `rank.3`…). The rest of the code keeps reading
  `CLANS.tabby.name`; levels expose `name` as a getter.
* **Static HTML** carries `data-i18n` (text), `data-i18n-title`,
  `data-i18n-placeholder` and `data-i18n-aria` attributes, applied by
  `applyDom()`.
* **Canvas text** (floating battle texts, signposts, the castle's label,
  the milk tanks) uses `t()` too; the cached level backgrounds include the
  language in their cache key, and long translations are squeezed to fit.
* Numbers go through `num()` (`toLocaleString` for the language), so
  Swedish shows `12 345`.
* Missing keys fall back to English, then to the key, with one console
  warning, so a half-done translation never breaks the game.

Choosing the language: `settings.language` (`auto` by default) →
`navigator.languages` → the server's `defaultLanguage` (sent in
`/api/config` together with the list of `languages`) → English. Switching
calls `setLang()`, which relabels the data, re-applies the HTML and tells
`main.js` to redraw whatever screen is open — no reload needed.

`scripts/check-i18n.mjs` (`make check-i18n`, part of `make all`) loads the
real modules in Node and fails if a language lacks a key, has an unknown
one, or differs from English in its `{placeholders}` or number of `|`
lines; it also checks that every literal key used in the code and the HTML
exists. **Adding a language** = copy `lang/sv.js` to `lang/xx.js`,
translate the values, add it to `LANGS` and `DICTS` in `i18n.js` and to
`rules.Languages` in Go, then run `make check-i18n`.

### Screens and modes

`main.js` keeps a small stack of DOM screens (title, clan choice, level
map, pause, result, Top 10, settings, how-to-play, cutscene) over the
canvas. Modes: `title` (an AI battle runs silently behind the menu),
`play`, `cutscene` and `demo`. After `demoIdle` seconds on the title
screen — or via the Demo button — the **demo mode** plays curated levels
(including boss intros) with the AI and shows the Top 10 between them; any
key, tap or button returns to the title.

A *run* is a sequence of levels played in a row from the map. Its score
accumulates; when the run ends (defeat, ending, or *End run*) the player
may submit it to the Top 10.

## The server

* `cmd/catconflict` parses the configuration, opens the listeners, applies
  the sandbox and serves until SIGTERM/SIGINT; SIGHUP reloads TLS
  certificates.
* `internal/config` merges built-in defaults, a JSON file (with `//`
  comments), `CATCONFLICT_*` environment variables and flags, and
  validates the result (`-check-config`, `-print-config`).
* `internal/server`
  * `GET /` — the embedded client (or `-static-dir` for development) with
    ETags and caching rules;
  * `GET /healthz` — `ok` (used by systemd checks and the arcade launcher);
  * `GET /api/config` — game defaults for the client (title, motd, default
    difficulty/theme, volumes, demo idle time, unlock-all, exit URL…);
  * `GET /api/scores?difficulty=all|<id>&limit=N` — Top lists;
  * `POST /api/scores` — submit a run: JSON only, ≤ 4 KiB, same-origin,
    rate-limited per client, scores plausibility-checked against level and
    difficulty, demo runs rejected.
  * Security headers on every response (CSP, `nosniff`, `no-referrer`,
    CORP/COOP, Permissions-Policy, HSTS with TLS).
* `internal/store` keeps `scores.json` in the data directory, written
  atomically (temp file + rename, mode 0600), best `maxScores` per
  difficulty.
* `internal/sandbox` — see [SECURITY.md](SECURITY.md).

## Arcade launcher integration

The launcher starts the game with `-listen`, `-port`, `-data-dir` and
`-trusted-proxies`, waits for `/healthz`, frames it in an `<iframe>` and
injects its bridge script. The client detects that it is framed and:

* shows **⏏ Back to arcade** on the title screen, which posts
  `{source: 'arcade-bridge', type: 'exit', reason: 'menu'}` to the parent;
* leaves the bridge's own shortcuts alone (hold Esc to leave, F9 menu, key
  remapping, boss key);
* submits scores as a JSON body with a top-level `score`, which the bridge
  reads for its round-over panel.

`deploy/arcade/catalog-entry.json` is the launcher's catalog entry and
`deploy/arcade/cat-conflict.jpg` its cover image.

## Repository layout

```
cmd/catconflict/       main program
internal/…             config, rules, store, server, sandbox (+ tests)
web/                   the client (embedded with go:embed)
  js/  js/art/  css/  fonts/
configs/               example configuration
deploy/systemd|selinux|apparmor|arcade
scripts/               certificates, install, uninstall
docs/                  this documentation
```
