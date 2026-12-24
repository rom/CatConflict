// The application: screens and menus, the game loop, HUD, build menus,
// input, demo mode, cutscenes, music and sound, the Top 10 and settings.

import { W, H, LEVELS, DIFFICULTIES, WORLDS, difficulty } from './config.js';
import { level as getLevel, bossKind, LEVEL_NAMES } from './levels.js';
import { Game, DT } from './game.js';
import { AI } from './ai.js';
import { Renderer } from './render.js';
import { drawCat } from './art/cats.js';
import { CLANS, CLAN_IDS, TOWERS, TOWER_ORDER, ENEMIES, ENEMY_ORDER, BOSSES, heroLook } from './roster.js';
import * as settings from './settings.js';
import * as profile from './profile.js';
import * as api from './api.js';
import * as arcade from './arcade.js';
import * as audio from './audio.js';
import { scriptFor, Cutscene } from './cutscene.js';
import * as input from './input.js';
import { portrait } from './portraits.js';
import { t as tr, N_, locale, liveText, pickLang, setLang, onLang } from './i18n.js';
import { mountFlags, showFlags } from './flags.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// --- state -----------------------------------------------------------------------

const app = {
  cfg: null,
  mode: 'boot', // boot | title | play | cutscene | demo
  stack: [], // open screens, last is on top
  game: null,
  ai: null,
  paused: false,
  speed: 1,
  acc: 0,
  t: 0,
  idle: 0,
  run: null,
  cut: null,
  afterCut: null,
  demoIndex: 0,
  demoT: 0,
  endTimer: -1,
  mapWorld: 1,
  mapLevel: 1,
  topTab: 'all',
  setTab: 'controls',
  lastSubmit: null,
  fps: { n: 0, t: 0 },
  menuItem: 0,
  sellArmed: null,
};
const ui = { hoverSpot: null, selectedSpot: null, selectedTower: null, previewClan: null, heroMarker: null, reduceMotion: false };

const canvas = $('stage');
const renderer = new Renderer(canvas);

// --- boot ------------------------------------------------------------------------

async function boot() {
  app.cfg = await api.getConfig();
  setLang(pickLang(settings.load(app.cfg).lang)); // before the first screen
  mountFlags((code) => settings.set('lang', code));
  onLang(langChanged);
  profile.load();
  settings.applyLook();
  applySettings();
  if (app.cfg.title) document.title = app.cfg.title;
  $('version').textContent = 'v' + (app.cfg.version || 'dev');
  if (app.cfg.motd) { $('motd').textContent = app.cfg.motd; $('motd').hidden = false; }
  document.querySelector('[data-act="quit"]').hidden = !arcade.canExit(app.cfg.exitUrl);
  try { await document.fonts.load('1rem "Lilita One"'); await document.fonts.load('800 1rem Nunito'); } catch { /* fine */ }
  resize();
  bindDom();
  input.onAction(onAction);
  $('loading').hidden = true;
  toTitle();
  requestAnimationFrame(frame);
}

function applySettings() {
  const s = settings.get();
  audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx });
  audio.setMuted(s.muted);
  ui.reduceMotion = !!s.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  renderer.quality = s.quality;
  $('fps').hidden = !s.showFps;
  $('btn-mute').textContent = s.muted ? '🔇' : '🔊';
}

function resize() {
  const r = canvas.getBoundingClientRect();
  renderer.resize(r.width || innerWidth, r.height || innerHeight, window.devicePixelRatio || 1);
  $('rotate-hint').hidden = !(innerHeight > innerWidth && innerWidth < 820);
  if (app.mode === 'play') placeMenus();
}

// --- screens ---------------------------------------------------------------------

const SCREENS = ['title', 'profile', 'map', 'pause', 'result', 'top10', 'settings', 'howto', 'cutscene'];

function showScreens() {
  const top = app.stack[app.stack.length - 1];
  for (const s of SCREENS) $('scr-' + s).hidden = s !== top;
  $('hud').hidden = !(app.mode === 'play' || app.mode === 'demo') || (top && top !== 'pause' && top !== 'result' && top !== 'settings' && top !== 'howto');
  $('demo-tag').hidden = app.mode !== 'demo';
  const flags = !!top && top !== 'cutscene' && app.mode !== 'demo';
  showFlags(flags);
  $('hud').classList.toggle('with-flags', flags);
  if (top && top !== 'cutscene') {
    const root = $('scr-' + top);
    requestAnimationFrame(() => {
      if (root.contains(document.activeElement)) return;
      const first = root.querySelector('.btn.primary:not([hidden])') || input.focusables(root)[0];
      if (first) first.focus({ preventScroll: true });
    });
  }
}

/** Replace the whole stack with one screen (or none, to show the battlefield). */
function setScreen(name) {
  app.stack = name ? [name] : [];
  showScreens();
}

function push(name) {
  app.stack.push(name);
  showScreens();
  enter(name);
}

function back() {
  const top = app.stack.pop();
  if (top === 'settings') applySettings();
  if (!app.stack.length) {
    if (app.mode === 'play') { resume(); return; }
    app.stack = ['title'];
  }
  showScreens();
  if (app.stack[app.stack.length - 1] === 'title') renderTitle();
}

function enter(name) {
  if (name === 'map') renderMap();
  else if (name === 'top10') renderTop();
  else if (name === 'settings') renderSettings();
  else if (name === 'howto') renderHowto();
  else if (name === 'profile') renderProfile();
}

/** Shows everything the code has written in the new language. */
function langChanged() {
  for (const k of Object.keys(hudCache)) delete hudCache[k];
  renderTitle();
  if (app.game && app.mode !== 'title') $('hud-level').textContent = levelTitle(app.game.lv.n);
  delete $('howto-body').dataset.done;
  for (const s of app.stack) {
    if (s === 'profile') renderProfile(pickedClan, $('profile-name').value);
    else if (s === 'pause') pauseInfo();
    else if (s === 'result') resultTexts();
    else enter(s);
  }
  showScreens();
}

const levelTitle = (n) => `${n}. ${tr(LEVEL_NAMES[n - 1])}`;
const rankLine = () => tr('{title} (rank {n})', { title: tr(profile.rankTitle()), n: profile.rank() });

function toast(text, sub, ms = 2400) {
  const t = $('toast');
  t.hidden = true;
  t.textContent = text;
  if (sub) t.append(el('small', '', sub));
  void t.offsetWidth; // restart the animation
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

// --- title -----------------------------------------------------------------------

function toTitle() {
  app.mode = 'title';
  app.paused = false;
  app.idle = 0;
  app.endTimer = -1;
  closeMenus();
  startBackdrop();
  setScreen('title');
  renderTitle();
  audio.playMusic('title', { fade: 1.2 });
}

/** A silent AI battle runs behind the title and the menus. */
function startBackdrop() {
  const picks = [3, 7, 12, 16, 22, 27, 34];
  const n = picks[Math.floor(Math.random() * picks.length)];
  app.game = new Game({ level: n, difficulty: 'easy', profile: { stamina: n, strength: n, clan: profile.get().clan || 'tabby', rank: 3 }, demo: true, seed: Date.now() & 0xffff });
  app.ai = new AI(app.game, { skill: 0.9 });
  app.speed = 1;
  // fast-forward a bit so there is something to see
  for (let i = 0; i < 60 * 25; i++) { app.ai.update(DT); app.game.step(); }
  app.game.drainEvents();
}

function renderTitle() {
  const p = profile.get();
  const chip = $('profile-chip');
  chip.textContent = '';
  if (profile.exists()) {
    const c = el('canvas');
    chip.append(c);
    const info = el('div');
    info.append(el('b', '', p.name || tr('Commander')), el('small', '', `${tr(profile.rankTitle())} · ${tr('Rank {n}', { n: profile.rank() })} · ⭐ ${profile.totalStars()}`));
    chip.append(info);
    requestAnimationFrame(() => portrait(c, heroLook(p.clan), 'head'));
  } else {
    chip.append(el('small', '', tr('New recruit? Press Play to choose your clan!')));
  }
}

// --- profile / clan --------------------------------------------------------------

let pickedClan = null;
function renderProfile(clan = profile.get().clan || 'tabby', name = profile.get().name || '') {
  pickedClan = clan;
  const grid = $('clan-grid');
  grid.textContent = '';
  for (const id of CLAN_IDS) {
    const c = CLANS[id];
    const b = el('button', 'clan' + (id === pickedClan ? ' sel' : ''));
    b.type = 'button';
    b.dataset.clan = id;
    const cv = el('canvas');
    b.append(cv, el('b', '', tr(c.name)), el('small', '', tr(c.blurb)));
    b.addEventListener('click', () => {
      pickedClan = id;
      for (const x of grid.children) x.classList.toggle('sel', x.dataset.clan === id);
      audio.sfx('meow', { pitch: 0.9 + Math.random() * 0.3 });
    });
    grid.append(b);
    requestAnimationFrame(() => portrait(cv, heroLook(id), 'full', { action: id === pickedClan ? 'cheer' : 'idle' }));
  }
  $('profile-name').value = name;
}

function profileOk() {
  const p = profile.get();
  const name = $('profile-name').value.trim().slice(0, 16) || 'Captain Whiskers';
  p.name = name;
  p.clan = pickedClan || 'tabby';
  if (!p.created) p.created = Date.now();
  profile.save();
  audio.sfx('level_up');
  app.stack.pop();
  if (!p.seenIntro && settings.get().cutscenes) {
    p.seenIntro = true;
    profile.save();
    playCutscenes([scriptFor('intro', 1, p)], () => { setScreen('title'); toTitleMusic(); push('map'); });
  } else if (!app.stack.length) {
    setScreen('title');
    push('map');
  } else {
    showScreens();
    enter(app.stack[app.stack.length - 1]);
  }
}

function toTitleMusic() { audio.playMusic('title', { fade: 1 }); }

// --- level map -------------------------------------------------------------------

function unlockedMax() {
  return app.cfg.unlockAllLevels ? LEVELS : Math.max(1, profile.get().unlocked || 1);
}

function renderMap() {
  const p = profile.get();
  const max = unlockedMax();
  if (app.mapLevel > max) app.mapLevel = max;
  if (!renderMap.opened) { app.mapLevel = Math.min(max, Math.max(1, max)); app.mapWorld = Math.ceil(app.mapLevel / 10); renderMap.opened = true; }
  audio.playMusic('map', { fade: 1 });
  $('map-title').textContent = tr('{name}\'s campaign', { name: p.name || tr('Commander') });
  const ms = $('map-stats');
  ms.textContent = '';
  ms.append(el('span', '', `🎖️ ${rankLine()}`), el('span', '', `✨ ${p.xp} XP`), el('span', '', `💚 ${tr('Stamina {n}', { n: p.stamina })}`), el('span', '', `💪 ${tr('Strength {n}', { n: p.strength })}`), el('span', '', `⭐ ${profile.totalStars()}/${LEVELS * 3}`));
  const tabs = $('world-tabs');
  tabs.textContent = '';
  WORLDS.forEach((w, i) => {
    const b = el('button', 'tab' + (app.mapWorld === i + 1 ? ' active' : ''), `${i + 1}. ${tr(w.name)}`);
    b.addEventListener('click', () => { app.mapWorld = i + 1; app.mapLevel = Math.min(max, i * 10 + 1); renderMap(); audio.sfx('page_turn'); });
    tabs.append(b);
  });
  const grid = $('level-grid');
  grid.textContent = '';
  const diff = settings.get().difficulty;
  for (let n = (app.mapWorld - 1) * 10 + 1; n <= app.mapWorld * 10; n++) {
    const kind = bossKind(n);
    const b = el('button', 'lvl' + (kind ? ' ' + kind : '') + (n > max ? ' locked' : '') + (n === app.mapLevel ? ' sel' : ''));
    b.type = 'button';
    b.append(document.createTextNode(String(n)));
    const st = profile.starsFor(n, diff);
    b.append(el('small', '', '★'.repeat(st) + '☆'.repeat(3 - st)));
    if (kind) b.append(el('span', 'tag', kind === 'mega' ? '👑' : kind === 'boss' ? '💀' : '😼'));
    b.title = levelTitle(n);
    b.addEventListener('click', () => {
      if (n > max) { audio.sfx('error'); b.title = tr('Win level {n} first!', { n: n - 1 }); return; }
      if (app.mapLevel === n) { startRun(n); return; }
      app.mapLevel = n;
      audio.sfx('click');
      renderMap();
      grid.querySelector('.sel')?.focus();
    });
    grid.append(b);
  }
  // level info
  const lv = getLevel(app.mapLevel);
  const info = $('level-info');
  info.textContent = '';
  const cv = el('canvas');
  info.append(cv);
  const txt = el('div');
  txt.append(el('b', '', levelTitle(lv.n)));
  const bosses = lv.bosses.map((id) => tr(BOSSES[id].name)).join(', ');
  txt.append(el('div', '', `${tr(WORLDS[lv.world - 1].name)} · ${tr('{n} waves', { n: lv.waves.length })} · ${lv.roads.length > 1 ? tr('{n} roads', { n: lv.roads.length }) : tr('1 road')}`));
  if (bosses) txt.append(el('div', '', `⚠️ ${lv.boss === 'mega' ? tr('MEGA BOSS') : lv.boss === 'boss' ? tr('BOSS') : tr('Mini boss')}: ${bosses}`));
  const unlocks = TOWER_ORDER.filter((c) => TOWERS[c].unlock === lv.n);
  if (unlocks.length) txt.append(el('div', '', `🆕 ${tr('New tower: {names}', { names: unlocks.map((c) => tr(CLANS[c].name)).join(', ') })}`));
  info.append(txt);
  const bossSpec = lv.bosses.length ? BOSSES[lv.bosses[lv.bosses.length - 1]].look : null;
  requestAnimationFrame(() => portrait(cv, bossSpec || ENEMIES[pickEnemyFor(lv.n)].look, 'head', { mood: 'angry' }));
  // difficulty row
  const row = $('diff-row');
  row.textContent = '';
  for (const d of DIFFICULTIES) {
    const b = el('button', 'diff' + (d.id === diff ? ' active' : ''), `${d.emoji} ${tr(d.name)}`);
    b.title = tr(d.blurb);
    b.addEventListener('click', () => { settings.set('difficulty', d.id); audio.sfx('click'); renderMap(); row.querySelector('.active')?.focus(); });
    row.append(b);
  }
}

function pickEnemyFor(n) {
  const list = ENEMY_ORDER.filter((id) => ENEMIES[id].from <= n);
  return list[list.length - 1] || 'kitten';
}

// --- runs and levels -------------------------------------------------------------

function startRun(n) {
  const diff = settings.get().difficulty;
  app.run = { difficulty: diff, from: n, score: 0, levels: 0, stars: 0, start: performance.now(), clan: profile.get().clan || 'tabby', last: n, submitted: false };
  startLevel(n);
}

function cutscenesFor(n) {
  if (!settings.get().cutscenes) return [];
  const p = profile.get();
  p.seenCuts = p.seenCuts || {};
  const out = [];
  const w = Math.ceil(n / 10);
  if (n === (w - 1) * 10 + 1 && w > 1 && !p.seenCuts['world' + w]) {
    p.seenCuts['world' + w] = 1;
    out.push(scriptFor('world', w, p));
  }
  const lv = getLevel(n);
  if (lv.bosses.length && !p.seenCuts['L' + n]) {
    p.seenCuts['L' + n] = 1;
    out.push(scriptFor('boss', lv.bosses[lv.bosses.length - 1], { ...p, level: n }));
  }
  profile.save();
  return out;
}

function startLevel(n, skipCuts) {
  const cuts = skipCuts ? [] : cutscenesFor(n);
  if (cuts.length) { playCutscenes(cuts, () => startLevel(n, true)); return; }
  const p = profile.get();
  app.mode = 'play';
  app.run.last = n;
  app.game = new Game({ level: n, difficulty: app.run.difficulty, profile: { stamina: p.stamina, strength: p.strength, clan: p.clan || 'tabby', rank: profile.rank() } });
  app.ai = null;
  app.paused = false;
  app.speed = 1;
  app.acc = 0;
  app.endTimer = -1;
  app.levelStart = performance.now();
  closeMenus();
  ui.heroMarker = null;
  setScreen(null);
  $('btn-speed').textContent = '1×';
  heroCard();
  const lv = app.game.lv;
  $('hud-level').textContent = levelTitle(n);
  audio.playMusic({ kind: 'level', level: n, world: lv.world, boss: lv.boss || false }, { fade: 1.5, intensity: 0.25 });
  toast(tr('Level {n}', { n }), tr(lv.name), 2600);
  canvas.focus?.();
}

function heroCard() {
  const p = profile.get();
  $('hero-name').textContent = p.name || 'Captain Whiskers';
  portrait($('hero-portrait'), heroLook(app.game.hero.clan), 'head');
}

function pause() {
  if (app.mode !== 'play' || app.paused || app.game.state === 'won' || app.game.state === 'lost') return;
  app.paused = true;
  closeMenus();
  pauseInfo();
  setScreen('pause');
  audio.pauseAll();
  audio.sfx('click');
}

function pauseInfo() {
  const g = app.game;
  $('pause-info').textContent = `${tr('Level {n}', { n: g.lv.n })} · ${tr('wave {n}/{total}', { n: Math.max(0, g.waveIndex + 1), total: g.lv.waves.length })} · ${tr(difficulty(app.run.difficulty).name)}`;
}

function resume() {
  app.paused = false;
  setScreen(null);
  audio.resumeAll();
}

function levelOver(won) {
  const g = app.game;
  const run = app.run;
  const res = { won, n: g.lv.n, stars: g.stars || 0, score: g.score, kills: g.kills, lives: g.lives, maxLives: g.maxLives, early: g.earlyBonus, bonus: g.levelBonus || 0 };
  if (won) {
    run.score += g.score;
    run.levels++;
    run.stars += res.stars;
    res.reward = g.rewards();
    res.change = profile.recordWin(g.lv.n, run.difficulty, res.stars, res.reward);
  } else {
    run.score += g.score;
    profile.recordLoss();
  }
  const p = profile.get();
  if (run.score > (p.bestRun || 0)) { p.bestRun = run.score; profile.save(); }
  if (won && g.lv.n === LEVELS && settings.get().cutscenes) {
    playCutscenes([scriptFor('ending', 40, p)], () => { app.mode = 'play'; showResult(res, true); });
    return;
  }
  showResult(res, !won || g.lv.n === LEVELS);
}

function showResult(res, runOver, ended = false) {
  app.lastResult = res;
  app.runOver = runOver;
  app.runEnded = ended;
  const run = app.run;
  app.paused = true;
  closeMenus();
  setScreen('result');
  audio.playMusic(res.won ? 'victory' : 'defeat', { fade: 0.6 });
  drawResultArt(res);
  const st = $('result-stars');
  st.textContent = '';
  for (let i = 0; i < 3; i++) {
    const s = el('span', i < res.stars ? 'on' : '', '⭐');
    s.style.animationDelay = (0.25 + i * 0.3) + 's';
    st.append(s);
    if (i < res.stars) setTimeout(() => audio.sfx('star', { pitch: 1 + i * 0.12 }), 250 + i * 300);
  }
  if (res.won && res.change.rankUp) setTimeout(() => audio.sfx('level_up'), 1200);
  // submit form only when the run is over
  const form = $('submit-form');
  form.hidden = !(runOver && run.score > 0 && app.cfg.allowScores && !run.submitted);
  liveText($('submit-msg'), null);
  $('submit-btn').disabled = false;
  $('submit-name').value = profile.get().name || '';
  resultTexts();
  if (!form.hidden) requestAnimationFrame(() => $('submit-name').focus());
}

/** Title, numbers and buttons of the result screen, in the current language. */
function resultTexts() {
  const res = app.lastResult, run = app.run;
  $('result-title').textContent = app.runEnded ? tr('Run ended')
    : res.won ? (res.n === LEVELS ? tr('THE EMPEROR IS NAPPING!') : [tr('Victory!'), tr('Purr-fect!'), tr('Claw-some!'), tr('Meow-velous!')][res.n % 4])
      : [tr('The castle fell!'), tr('Cat-astrophe!'), tr('Hiss-terical defeat!')][res.n % 3];
  const lines = $('result-lines');
  lines.textContent = '';
  const add = (a, b, cls) => { const x = el('span', cls, a), y = el('span', cls, b); lines.append(x, y); };
  add(tr('Level'), levelTitle(res.n));
  add(tr('Invaders napped'), String(res.kills));
  add(tr('Lives left'), `${res.lives}/${res.maxLives}`);
  if (res.early) add(tr('Early-call bonus'), '+' + res.early);
  if (res.won) add(tr('Level bonus'), '+' + res.bonus);
  add(tr('Level score'), res.score.toLocaleString(locale()));
  add(tr('Run total'), run.score.toLocaleString(locale()), 'total');
  const gains = $('result-gains');
  gains.textContent = '';
  if (res.won) {
    gains.append(el('div', 'gain', `✨ +${res.reward.xp} XP`), el('div', 'gain', `💚 ${tr('+{n} stamina', { n: res.reward.stamina })}`), el('div', 'gain', `💪 ${tr('+{n} strength', { n: res.reward.strength })}`));
    if (res.change.rankUp) gains.append(el('div', 'gain', `🎖️ ${tr('Rank {n}: {title}!', { n: res.change.rank, title: tr(profile.rankTitle(res.change.rank)) })}`));
  }
  const menu = $('result-menu');
  menu.textContent = '';
  const btn = (label, fn, primary) => {
    const b = el('button', 'btn' + (primary ? ' primary' : ''), label);
    b.type = 'button';
    b.addEventListener('click', () => { audio.sfx('click'); fn(); });
    menu.append(b);
    return b;
  };
  if (res.won && res.n < LEVELS && !app.runOver) {
    btn('▶ ' + tr('Next level'), () => startLevel(res.n + 1), true);
    btn('🏁 ' + tr('End run'), () => { showResult({ ...res }, true); });
  } else if (!res.won) {
    btn('↻ ' + tr('Try again'), () => { startRun(res.n); }, $('submit-form').hidden);
  }
  btn('🗺️ ' + tr('Level map'), () => { leaveToMap(); });
  btn('🏆 ' + tr('Top 10'), () => { push('top10'); });
}

function leaveToMap() {
  app.run = null;
  toTitle();
  push('map');
}

async function submitScore(e) {
  e.preventDefault();
  const run = app.run;
  if (!run || run.submitted) return;
  const name = $('submit-name').value.trim().slice(0, app.cfg.maxNameLength || 16);
  if (!name) return;
  $('submit-btn').disabled = true;
  liveText($('submit-msg'), () => tr('Sending…'));
  const entry = {
    name, score: run.score, level: run.last, difficulty: run.difficulty, clan: run.clan, stars: run.stars,
    durationSec: Math.round((performance.now() - run.start) / 1000), demo: false,
  };
  const r = await api.submitScore(entry);
  if (r && r.ok) {
    run.submitted = true;
    app.lastSubmit = { name, score: run.score, difficulty: run.difficulty };
    liveText($('submit-msg'), () => (r.rank ? tr('You placed #{rank}! 🎉', { rank: r.rank }) : tr('Saved — but not quite Top 10 material yet.')));
    audio.sfx(r.rank && r.rank <= 10 ? 'party_horn' : 'coin');
    if (!profile.get().name) { profile.get().name = name; profile.save(); }
    setTimeout(() => { $('submit-form').hidden = true; }, 1600);
  } else {
    liveText($('submit-msg'), () => (r && r.error ? tr(r.error) : tr('Could not reach the scoreboard.')));
    $('submit-btn').disabled = false;
    audio.sfx('error');
  }
}

function endRunNow() {
  // from the pause menu: count the current level as lost
  if (app.mode !== 'play' || !app.game) return;
  app.run.score += app.game.score;
  showResult({ won: false, n: app.game.lv.n, stars: 0, score: app.game.score, kills: app.game.kills, lives: app.game.lives, maxLives: app.game.maxLives, early: app.game.earlyBonus, bonus: 0 }, true, true);
}

function drawResultArt(res) {
  const c = $('result-art');
  const ctx = c.getContext('2d');
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = c.clientWidth || 420, h = c.clientHeight || 200;
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const t0 = performance.now();
  const lv = getLevel(res.n);
  const foe = lv.bosses.length ? BOSSES[lv.bosses[lv.bosses.length - 1]].look : ENEMIES[pickEnemyFor(res.n)].look;
  const hero = heroLook(profile.get().clan || 'tabby');
  cancelAnimationFrame(drawResultArt.raf);
  const loop = () => {
    if ($('scr-result').hidden) return;
    const t = (performance.now() - t0) / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const k = c.height / 200;
    ctx.setTransform(k, 0, 0, k, (c.width - 420 * k) / 2, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(210, 186, 190, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    const fs = 1 / (foe.size || 1);
    ctx.save();
    ctx.translate(res.won ? 300 : 290, 184);
    ctx.scale(fs * 1.15, fs * 1.15);
    drawCat(ctx, foe, { t, action: res.won ? 'dizzy' : 'cheer', actionT: t % 1, facing: -1, mood: res.won ? 'worried' : 'happy', dizzy: res.won });
    ctx.restore();
    ctx.save();
    ctx.translate(res.won ? 120 : 130, 184);
    ctx.scale(1.15, 1.15);
    drawCat(ctx, hero, { t, action: res.won ? 'cheer' : 'dizzy', actionT: t % 1, facing: 1, mood: res.won ? 'happy' : 'worried', dizzy: !res.won });
    ctx.restore();
    drawResultArt.raf = requestAnimationFrame(loop);
  };
  loop();
}

// --- cutscenes ---------------------------------------------------------------------

function playCutscenes(list, then) {
  if (!list.length) { then(); return; }
  const [first, ...rest] = list;
  const prevMode = app.mode;
  app.mode = 'cutscene';
  app.cutPrev = prevMode;
  closeMenus();
  app.cut = new Cutscene(first);
  app.cut.onSfx = (n) => audio.sfx(n, n === 'typewriter' ? { vol: 0.35 } : {});
  app.cut.onMusic = (m) => audio.playMusic(m, { fade: 0.8 });
  audio.playMusic(first.music || 'cutscene', { fade: 1 });
  app.afterCut = () => playCutscenes(rest, then);
  app.cutAuto = prevMode === 'demo';
  setScreen('cutscene');
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

function endCutscene() {
  const fn = app.afterCut;
  app.cut = null;
  app.afterCut = null;
  if (fn) fn();
}

function cutNext() {
  if (!app.cut) return;
  app.cut.next();
  audio.sfx('click', { vol: 0.4 });
}

// --- demo mode ---------------------------------------------------------------------

const DEMO_LEVELS = [5, 13, 20, 24, 30, 36, 40, 10, 17, 28];

function startDemo() {
  const n = DEMO_LEVELS[app.demoIndex++ % DEMO_LEVELS.length];
  app.run = null;
  const go = () => {
    app.mode = 'demo';
    app.game = new Game({ level: n, difficulty: 'easy', profile: { stamina: n * 1.2, strength: n * 1.2, clan: CLAN_IDS[app.demoIndex % CLAN_IDS.length], rank: 1 + Math.floor(n / 4) }, demo: true, seed: Date.now() & 0xffff });
    app.ai = new AI(app.game, { skill: 1 });
    app.paused = false;
    app.speed = 1;
    app.demoT = 0;
    app.endTimer = -1;
    closeMenus();
    setScreen(null);
    $('hud-level').textContent = levelTitle(n);
    $('btn-speed').textContent = '1×';
    heroCard();
    $('hero-name').textContent = tr('Demo commander');
    audio.playMusic({ kind: 'level', level: n, world: app.game.lv.world, boss: app.game.lv.boss || false }, { fade: 1.2, intensity: 0.4 });
    toast(tr('DEMO'), tr('Level {n}: {name}', { n, name: tr(app.game.lv.name) }));
    showScreens();
  };
  const lv = getLevel(n);
  if (lv.bosses.length && settings.get().cutscenes) {
    app.mode = 'demo';
    playCutscenes([scriptFor('boss', lv.bosses[lv.bosses.length - 1], { ...profile.get(), level: n })], go);
  } else go();
}

function demoNext() {
  // between demo levels, show the Top 10 for a moment
  app.mode = 'demo';
  app.paused = true;
  push('top10');
  app.demoTopT = 8;
}

function stopDemo() {
  if (app.mode !== 'demo' && !(app.mode === 'cutscene' && app.cutPrev === 'demo')) return false;
  app.cut = null;
  app.afterCut = null;
  app.demoTopT = 0;
  toTitle();
  return true;
}

// --- the frame loop ----------------------------------------------------------------

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  app.t += dt;
  input.pollPads(settings.get().gamepad);
  try {
    tick(dt);
  } catch (err) {
    console.error(err);
  }
  // FPS
  const f = app.fps;
  f.n++;
  f.t += dt;
  if (f.t >= 0.5) {
    if (settings.get().showFps) $('fps').textContent = Math.round(f.n / f.t) + ' fps';
    f.n = 0;
    f.t = 0;
  }
  requestAnimationFrame(frame);
}

function tick(dt) {
  if (app.mode === 'cutscene' && app.cut) {
    app.cut.update(dt);
    if (app.cutAuto && app.cut.current && app.cut.beatT > 2.6 && app.cut.typed >= (app.cut.current.text || '').length) app.cut.next();
    app.cut.draw(renderer.ctx, renderer.scale, renderer.ox, renderer.oy);
    $('cut-caption').textContent = app.cut.caption();
    if (app.cut.done) endCutscene();
    return;
  }
  const g = app.game;
  if (!g) return;
  // idle timer on the title screen starts the demo
  if (app.mode === 'title') {
    const top = app.stack[app.stack.length - 1];
    if (top === 'title' && app.cfg.demoIdle > 0) {
      app.idle += dt;
      if (app.idle > app.cfg.demoIdle) { app.idle = 0; startDemo(); return; }
    } else app.idle = 0;
  }
  if (app.mode === 'demo' && app.demoTopT > 0) {
    app.demoTopT -= dt;
    if (app.demoTopT <= 0) startDemo();
  }
  const running = !app.paused;
  if (running) {
    if (app.mode === 'play') heroKeys(dt);
    app.acc += dt * app.speed;
    let steps = 0;
    while (app.acc >= DT && steps < 12) {
      if (app.ai) app.ai.update(DT);
      else if (settings.get().autoWaves && g.state === 'playing' && !g.enemies.length && g.canCallWave()) g.nextWave();
      g.step();
      app.acc -= DT;
      steps++;
    }
    if (steps >= 12) app.acc = 0;
    for (const ev of g.drainEvents()) onGameEvent(ev, g);
    if (app.mode === 'demo') {
      app.demoT += dt;
      if (app.demoT > 20 && app.speed === 1) { app.speed = 2; $('btn-speed').textContent = '2×'; }
      if ((g.state === 'won' || g.state === 'lost' || app.demoT > 150) && app.endTimer < 0) app.endTimer = 2.5;
    }
    if (app.endTimer >= 0) {
      app.endTimer -= dt;
      if (app.endTimer < 0) {
        if (app.mode === 'play') levelOver(g.state === 'won');
        else if (app.mode === 'demo') demoNext();
      }
    }
  }
  if (ui.heroMarker) ui.heroMarker.t -= dt;
  renderer.draw(g, ui, running ? dt : 0, app.t);
  if (app.mode === 'play' || app.mode === 'demo') hud(g);
  if (app.menuOpen) placeMenus();
  // music follows the action
  if (running && (app.mode === 'play' || app.mode === 'demo')) {
    const x = g.bossOnField ? 1 : g.state === 'ready' ? 0.25 : g.enemies.length ? 0.7 : 0.4;
    if (x !== app.intensity) { app.intensity = x; audio.setMusicIntensity(x); }
  }
}

function heroKeys() {
  if (app.menuOpen && input.pad.active && (input.pad.x || input.pad.y)) return;
  const h = app.game.hero;
  let dx = (input.isHeld('right') ? 1 : 0) - (input.isHeld('left') ? 1 : 0);
  let dy = (input.isHeld('down') ? 1 : 0) - (input.isHeld('up') ? 1 : 0);
  if (!app.menuOpen) { dx += input.pad.x; dy += input.pad.y; }
  if (dx || dy) {
    const l = Math.hypot(dx, dy);
    app.game.moveHero(h.x + (dx / l) * 60, h.y + (dy / l) * 60);
    app.keyMoved = true;
  } else if (app.keyMoved) {
    app.keyMoved = false;
    app.game.moveHero(h.x, h.y);
  }
}

// --- game events -> sound, toasts ----------------------------------------------------

const SHOT = { tabby: 'yarn_throw', ginger: 'hairball_lob', black: 'magic_zap' };
const ROAR = { mini: 'roar_small', boss: 'roar_big', mega: 'roar_mega' };

function onGameEvent(ev, g) {
  renderer.handle(ev, g);
  const pan = ev.x != null ? Math.max(-0.8, Math.min(0.8, (ev.x / W - 0.5) * 1.4)) : 0;
  const s = (name, o = {}) => audio.sfx(name, { pan, ...o });
  switch (ev.type) {
    case 'build': s('build'); s('meow', { delay: 0.25, vol: 0.6, pitch: 0.9 + Math.random() * 0.4 }); break;
    case 'upgrade': s('upgrade'); break;
    case 'sell': s('sell'); break;
    case 'error': s('error'); if (app.mode === 'play') bump('hud-gold'); break;
    case 'ability': s('hero_ability'); break;
    case 'early': s('coins'); break;
    case 'wave':
      s(ev.boss ? 'boss_warning' : 'wave_start');
      if (app.mode === 'play' || app.mode === 'demo') toast(ev.index === ev.total - 1 ? tr('Final wave!') : tr('Wave {n}', { n: ev.index + 1 }), ev.boss ? tr('Something BIG is coming…') : null, 1800);
      break;
    case 'boss':
      s(ROAR[ev.kind] || 'roar_big');
      toast(tr(ev.name), '“' + tr(ev.quote) + '”', 3600);
      break;
    case 'death':
      if (ev.boss) { s('explosion'); s('yowl', { delay: 0.1 }); s('confetti', { delay: 0.3 }); }
      else { s('enemy_die', { vol: 0.55 }); if (Math.random() < 0.25) s('meow_small', { vol: 0.5, pitch: 0.9 + Math.random() * 0.5 }); }
      break;
    case 'explode': s(ev.small ? 'explosion_small' : 'explosion', { vol: ev.small ? 0.4 : 0.7 }); break;
    case 'hit': s(ev.kind === 'hex' ? 'hit_magic' : ev.armor ? 'hit_armor' : 'hit', { vol: 0.35 }); break;
    case 'dodge': s('whoosh', { vol: 0.6 }); break;
    case 'sunbeam': s('sun_beam'); break;
    case 'spray': s('milk_spray', { vol: 0.55 }); break;
    case 'confetti': s('party_horn', { vol: 0.6 }); break;
    case 'shot': if (SHOT[ev.clan]) s(SHOT[ev.clan], { vol: 0.4 }); break;
    case 'melee': s('hit', { vol: 0.25, pitch: 1.3 }); break;
    case 'heroHit': s('hero_attack', { vol: 0.5 }); break;
    case 'heroDown': s('hero_hurt'); break;
    case 'heroUp': s('meow'); break;
    case 'guardDown': s('squeak', { vol: 0.6 }); break;
    case 'guardUp': s('bell', { vol: 0.4 }); break;
    case 'leak': s('life_lost'); if (app.mode === 'play') bump('hud-lives'); break;
    case 'heal': s('heal', { vol: 0.5 }); break;
    case 'leap': s('boing'); break;
    case 'dash': s('dash'); break;
    case 'steal': s('coins'); toast(tr('Yoink!'), tr('The puma stole {n} 🐟', { n: ev.amount }), 1600); break;
    case 'slam': s('thud'); break;
    case 'stealth': s('whoosh'); break;
    case 'summon': s('roar_small'); break;
    case 'frost': s('freeze'); break;
    case 'roar': s('roar_mega'); break;
    case 'phase': s('cymbal'); s('roar_mega', { delay: 0.2 }); toast(tr('Phase {n}!', { n: ev.phase }), tr('The Emperor calls his royal guard!'), 2400); break;
    case 'won': s('victory'); app.endTimer = 1.8; break;
    case 'lost': s('defeat'); app.endTimer = 1.6; break;
    default: break;
  }
}

function bump(id) {
  const p = $(id).parentElement;
  p.classList.remove('bump');
  void p.offsetWidth;
  p.classList.add('bump');
}

// --- HUD -----------------------------------------------------------------------------

const hudCache = {};
function setText(id, v) {
  if (hudCache[id] === v) return;
  hudCache[id] = v;
  $(id).textContent = v;
}

function hud(g) {
  setText('hud-lives', String(g.lives));
  setText('hud-gold', String(Math.floor(g.gold)));
  setText('hud-wave', `${Math.max(0, g.waveIndex + 1)}/${g.lv.waves.length}`);
  setText('hud-score', ((app.run ? app.run.score : 0) + g.score).toLocaleString(locale()));
  // wave button
  const wb = $('btn-wave');
  const can = g.canCallWave() && app.mode === 'play';
  wb.classList.toggle('off', !can);
  wb.disabled = !can;
  const bonus = Math.round(Math.max(0, g.waveTimer) * 1.5);
  setText('wave-label', g.state === 'ready' ? tr('Start!') : can ? `+${bonus} 🐟` : '…');
  const frac = g.state === 'ready' ? 1 : Math.max(0, Math.min(1, g.waveTimer / 22));
  const off = String(Math.round(120 * (1 - frac)));
  if (hudCache.ring !== off) { hudCache.ring = off; $('wave-ring').style.strokeDashoffset = off; }
  wb.hidden = app.mode === 'demo';
  // boss bar
  const b = g.bossOnField;
  $('bossbar').hidden = !b;
  if (b) {
    setText('boss-name', `${tr(b.def.name)} — ${tr(b.def.title)}`);
    $('boss-fill').style.width = Math.max(0, (b.hp / b.maxHp) * 100).toFixed(1) + '%';
  }
  // hero
  const h = g.hero;
  $('hero-hp').style.width = (h.dead > 0 ? 0 : Math.max(0, h.hp / h.maxHp) * 100).toFixed(1) + '%';
  setText('hero-stats', h.dead > 0 ? `${tr('Respawning…')} ${Math.ceil(h.dead)}` : `${tr('Rank {n}', { n: h.rank })} · ⚔️ ${Math.round(h.dmg)} · ❤️ ${Math.round(h.maxHp)}`);
  setText('ability-cd', h.ability > 0 ? String(Math.ceil(h.ability)) : '');
}

// --- build and tower menus -------------------------------------------------------------

function closeMenus() {
  ui.selectedSpot = null;
  ui.selectedTower = null;
  ui.previewClan = null;
  app.menuOpen = null;
  app.sellArmed = null;
  $('buildmenu').hidden = true;
  $('towermenu').hidden = true;
}

function selectSpot(i) {
  const g = app.game;
  const spot = g.towerSpots[i];
  if (!spot) return;
  closeMenus();
  ui.selectedSpot = i;
  if (spot.tower) {
    ui.selectedTower = spot.tower;
    openTowerMenu(spot.tower);
  } else {
    openBuildMenu(i);
  }
  audio.sfx('click', { vol: 0.5 });
}

function ringPos(i, n, r) {
  const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
  return [Math.cos(a) * r, Math.sin(a) * r];
}

function openBuildMenu(i) {
  const g = app.game;
  const m = $('buildmenu');
  m.textContent = '';
  const n = TOWER_ORDER.length;
  app.menuOpen = 'build';
  app.menuItem = Math.max(0, Math.min(n - 1, app.menuItem));
  TOWER_ORDER.forEach((clan, k) => {
    const def = TOWERS[clan];
    const locked = def.unlock > g.lv.n;
    const b = el('button', 'bm-item' + (locked ? ' locked' : ''));
    b.type = 'button';
    b.dataset.clan = clan;
    const [x, y] = ringPos(k, n, 5.6);
    b.style.left = x + 'rem';
    b.style.top = y + 'rem';
    const cv = el('canvas');
    b.append(cv);
    b.append(el('span', 'cost', locked ? tr('Lv {n}', { n: def.unlock }) : `${def.cost[0]} 🐟`));
    const key = (settings.get().keys['tower' + (k + 1)] || [])[0];
    if (key) b.append(el('span', 'key', settings.keyName(key)));
    b.addEventListener('pointerenter', () => { app.menuItem = k; buildTip(); });
    b.addEventListener('click', (e) => { e.stopPropagation(); tryBuild(clan); });
    m.append(b);
    requestAnimationFrame(() => portrait(cv, CLANS[clan].look, 'head'));
  });
  const tip = el('div', 'bm-tip');
  tip.style.top = '8rem';
  m.append(tip);
  m.hidden = false;
  placeMenus();
  buildTip();
}

function buildTip() {
  const m = $('buildmenu');
  if (m.hidden) return;
  const clan = TOWER_ORDER[app.menuItem];
  ui.previewClan = clan;
  const g = app.game;
  [...m.querySelectorAll('.bm-item')].forEach((b, k) => {
    b.classList.toggle('kb', k === app.menuItem);
    const def = TOWERS[b.dataset.clan];
    b.classList.toggle('poor', g.gold < def.cost[0]);
  });
  const tip = m.querySelector('.bm-tip');
  const c = CLANS[clan], def = TOWERS[clan];
  tip.textContent = '';
  tip.append(el('b', '', tr(c.name)), document.createTextNode(def.unlock > g.lv.n ? `${tr('Unlocks at level {n}.', { n: def.unlock })} ${tr(c.blurb)}` : `${tr(c.blurb)} (${def.cost[0]} 🐟)`));
}

function tryBuild(clan) {
  const g = app.game;
  if (ui.selectedSpot == null) return;
  const def = TOWERS[clan];
  if (def.unlock > g.lv.n) { audio.sfx('error'); toast(tr('Locked'), tr('{name} join at level {n}', { name: tr(CLANS[clan].name), n: def.unlock }), 1600); return; }
  const i = ui.selectedSpot;
  if (g.build(i, clan)) {
    closeMenus();
    for (const ev of g.drainEvents()) onGameEvent(ev, g);
  } else {
    for (const ev of g.drainEvents()) onGameEvent(ev, g);
    toast(tr('Not enough fish!'), tr('{name} costs {n} 🐟', { name: tr(CLANS[clan].short), n: def.cost[0] }), 1400);
  }
}

function openTowerMenu(t) {
  const g = app.game;
  const m = $('towermenu');
  m.textContent = '';
  app.menuOpen = 'tower';
  const cost = g.upgradeCost(t);
  const up = el('button', 'bm-item act' + (cost != null && g.gold < cost ? ' poor' : '') + (cost == null ? ' locked' : ''), cost == null ? '★' : '⬆️');
  up.type = 'button';
  up.append(el('span', 'cost', cost == null ? tr('MAX') : `${cost} 🐟`));
  const k1 = (settings.get().keys.upgrade || [])[0];
  if (k1) up.append(el('span', 'key', settings.keyName(k1)));
  up.style.left = '0rem';
  up.style.top = '-5rem';
  up.addEventListener('click', (e) => { e.stopPropagation(); doUpgrade(); });
  const sell = el('button', 'bm-item act', app.sellArmed === t ? '❓' : '💰');
  sell.type = 'button';
  sell.append(el('span', 'cost', `+${g.sellValue(t)} 🐟`));
  const k2 = (settings.get().keys.sell || [])[0];
  if (k2) sell.append(el('span', 'key', settings.keyName(k2)));
  sell.style.left = '0rem';
  sell.style.top = '5rem';
  sell.addEventListener('click', (e) => { e.stopPropagation(); doSell(); });
  const tip = el('div', 'bm-tip');
  const c = CLANS[t.clan];
  const st = TOWERS[t.clan].levels[t.level - 1];
  tip.append(el('b', '', `${tr(c.name)} · ${tr('level {n}', { n: t.level })}`), document.createTextNode(towerStats(t.clan, st)));
  tip.style.top = '7.4rem';
  m.append(up, sell, tip);
  m.hidden = false;
  placeMenus();
}

function towerStats(clan, st) {
  const parts = [];
  if (st.dmg) parts.push(`⚔️ ${st.dmg}`);
  if (st.dps) parts.push(`🔥 ${st.dps}/s`);
  if (st.rate) parts.push(`⏱ ${st.rate}s`);
  if (st.range) parts.push(`🎯 ${st.range}`);
  if (st.guards) parts.push(`🛡️ ${tr('{n} guards', { n: st.guards })}`);
  if (st.splash) parts.push(`💥 ${tr('splash')}`);
  if (st.slow) parts.push(`❄️ ${tr('slow {n}%', { n: Math.round(st.slow * 100) })}`);
  if (st.buffDmg) parts.push(`🎉 ${tr('+{n}% dmg', { n: Math.round(st.buffDmg * 100) })}`);
  if (TOWERS[clan].air) parts.push('🪂 ' + tr('hits flyers'));
  return parts.join(' · ');
}

function doUpgrade() {
  const t = ui.selectedTower;
  if (!t) return;
  const g = app.game;
  if (g.upgradeCost(t) == null) { audio.sfx('error'); return; }
  g.upgrade(t);
  for (const ev of g.drainEvents()) onGameEvent(ev, g);
  openTowerMenu(t);
}

function doSell() {
  const t = ui.selectedTower;
  if (!t) return;
  if (settings.get().confirmSell && app.sellArmed !== t) {
    app.sellArmed = t;
    openTowerMenu(t);
    audio.sfx('hover');
    return;
  }
  const g = app.game;
  g.sell(t);
  for (const ev of g.drainEvents()) onGameEvent(ev, g);
  closeMenus();
}

function placeMenus() {
  if (!app.menuOpen || !app.game || ui.selectedSpot == null) return;
  const s = app.game.towerSpots[ui.selectedSpot];
  const p = renderer.toScreen(s.x, s.y - 20);
  const r = canvas.getBoundingClientRect();
  const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const margin = 7.6 * fs;
  const x = Math.max(margin, Math.min(r.width - margin, p.x));
  const y = Math.max(margin, Math.min(r.height - margin, p.y));
  const m = $(app.menuOpen === 'build' ? 'buildmenu' : 'towermenu');
  m.style.left = x + 'px';
  m.style.top = y + 'px';
}

function cycleSpot(dir) {
  const g = app.game;
  const spots = g.towerSpots.map((s, i) => i).sort((a, b) => g.towerSpots[a].x - g.towerSpots[b].x || g.towerSpots[a].y - g.towerSpots[b].y);
  let k = spots.indexOf(ui.selectedSpot);
  k = k < 0 ? (dir > 0 ? 0 : spots.length - 1) : (k + dir + spots.length) % spots.length;
  selectSpot(spots[k]);
}

function spotAt(wx, wy) {
  let best = null, bd = 48;
  for (const s of app.game.towerSpots) {
    const d = Math.hypot(s.x - wx, (s.y - 12 - wy) * 0.9);
    if (d < bd) { bd = d; best = s.i; }
  }
  return best;
}

// --- pointer input on the battlefield ------------------------------------------------------

function onPointerDown(e) {
  activity();
  if (app.mode === 'demo') { stopDemo(); return; }
  if (app.mode === 'cutscene') { cutNext(); return; }
  if (app.mode !== 'play' || app.paused) return;
  const r = canvas.getBoundingClientRect();
  const w = renderer.toWorld(e.clientX - r.left, e.clientY - r.top);
  const i = spotAt(w.x, w.y);
  if (i != null) {
    if (ui.selectedSpot === i) closeMenus(); else selectSpot(i);
    return;
  }
  if (app.menuOpen) { closeMenus(); return; }
  const g = app.game;
  if (w.x > 0 && w.x < W && w.y > 0 && w.y < H) {
    g.moveHero(w.x, w.y);
    ui.heroMarker = { x: w.x, y: w.y, t: 0.8 };
    audio.sfx('click', { vol: 0.3, pitch: 1.4 });
  }
}

function onPointerMove(e) {
  if (app.mode !== 'play') return;
  const r = canvas.getBoundingClientRect();
  const w = renderer.toWorld(e.clientX - r.left, e.clientY - r.top);
  ui.hoverSpot = spotAt(w.x, w.y);
  canvas.style.cursor = ui.hoverSpot != null ? 'pointer' : 'crosshair';
}

// --- keyboard / gamepad actions ----------------------------------------------------------

function activity() {
  app.idle = 0;
  audio.initAudio();
}

function topScreen() { return app.stack[app.stack.length - 1]; }

function onAction(a, down, e) {
  if (!down) return;
  activity();
  // demo: any key leaves
  if (app.mode === 'demo' || (app.mode === 'cutscene' && app.cutPrev === 'demo')) {
    if (e && ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft'].includes(e.code)) return;
    stopDemo();
    return;
  }
  if (a === 'mute') { toggleMute(); return; }
  if (a === 'fullscreen') { toggleFullscreen(); return; }
  if (app.mode === 'cutscene') {
    if (a === 'key:Enter' || a === 'ability' || a === 'pad:a' || a === 'key:NumpadEnter') cutNext();
    else if (a === 'pause' || a === 'pad:b' || a === 'key:Backspace') { audio.sfx('back'); endCutsceneAll(); }
    return;
  }
  const top = topScreen();
  if (top) { menuAction(a, top, e); return; }
  if (app.mode !== 'play') return;
  const g = app.game;
  switch (a) {
    case 'pause': if (app.menuOpen && e && e.code === 'Escape') closeMenus(); else pause(); break;
    case 'ability': if (g.heroAbility()) { for (const ev of g.drainEvents()) onGameEvent(ev, g); } else audio.sfx('error', { vol: 0.4 }); break;
    case 'wave': callWave(); break;
    case 'speed': cycleSpeed(); break;
    case 'nextSpot': if (e) e.preventDefault(); cycleSpot(1); break;
    case 'prevSpot': cycleSpot(-1); break;
    case 'upgrade': doUpgrade(); break;
    case 'sell': doSell(); break;
    case 'pad:a':
      if (app.menuOpen === 'build') tryBuild(TOWER_ORDER[app.menuItem]);
      else if (app.menuOpen === 'tower') doUpgrade();
      else selectNearestSpot();
      break;
    case 'key:Enter':
      if (app.menuOpen === 'build') tryBuild(TOWER_ORDER[app.menuItem]);
      break;
    case 'pad:b': if (app.menuOpen) closeMenus(); else if (g.heroAbility()) for (const ev of g.drainEvents()) onGameEvent(ev, g); break;
    case 'pad:left': case 'stick:left':
      if (app.menuOpen === 'build') { app.menuItem = (app.menuItem + TOWER_ORDER.length - 1) % TOWER_ORDER.length; buildTip(); }
      break;
    case 'pad:right': case 'stick:right':
      if (app.menuOpen === 'build') { app.menuItem = (app.menuItem + 1) % TOWER_ORDER.length; buildTip(); }
      break;
    case 'pad:up': case 'stick:up': if (app.menuOpen === 'tower') doUpgrade(); break;
    case 'pad:down': case 'stick:down': if (app.menuOpen === 'tower') doSell(); break;
    default:
      if (a.startsWith('tower')) {
        const k = parseInt(a.slice(5), 10) - 1;
        if (ui.selectedSpot == null || app.menuOpen !== 'build') { selectNearestSpot(true); }
        if (app.menuOpen === 'build') { app.menuItem = k; buildTip(); tryBuild(TOWER_ORDER[k]); }
      }
  }
}

function selectNearestSpot(freeOnly) {
  const g = app.game, h = g.hero;
  let best = null, bd = Infinity;
  for (const s of g.towerSpots) {
    if (freeOnly && s.tower) continue;
    const d = Math.hypot(s.x - h.x, s.y - h.y);
    if (d < bd) { bd = d; best = s.i; }
  }
  if (best != null) selectSpot(best);
}

function endCutsceneAll() {
  // skip: jump past the rest of the chain
  if (!app.cut) return;
  app.cut.done = true;
}

function menuAction(a, top, e) {
  const root = $('scr-' + top);
  const dir = { up: 'up', down: 'down', left: 'left', right: 'right', 'pad:up': 'up', 'pad:down': 'down', 'pad:left': 'left', 'pad:right': 'right', 'stick:up': 'up', 'stick:down': 'down', 'stick:left': 'left', 'stick:right': 'right' }[a];
  if (dir) {
    // keyboard arrows only navigate when they are not typing into a field
    if (e) e.preventDefault();
    input.navigate(root, dir);
    audio.sfx('hover', { vol: 0.3 });
    return;
  }
  if (a === 'pad:a') { const f = document.activeElement; if (f && root.contains(f)) f.click(); return; }
  if (a === 'pause' || a === 'pad:b' || a === 'key:Backspace') {
    if (top === 'title') return;
    if (top === 'result') return;
    if (top === 'pause') { resume(); return; }
    if (app.mode === 'demo') { stopDemo(); return; }
    audio.sfx('back');
    back();
  }
  if (a === 'ability' && top === 'title' && e && e.code === 'Space') { /* Space on a focused button clicks it natively */ }
}

function callWave() {
  const g = app.game;
  if (!g.canCallWave()) { audio.sfx('error', { vol: 0.4 }); return; }
  g.nextWave();
  for (const ev of g.drainEvents()) onGameEvent(ev, g);
}

function cycleSpeed() {
  app.speed = app.speed >= 3 ? 1 : app.speed + 1;
  $('btn-speed').textContent = app.speed + '×';
  audio.sfx('click');
}

function toggleMute() {
  const s = settings.get();
  settings.set('muted', !s.muted);
  applySettings();
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

// --- DOM wiring ------------------------------------------------------------------------

function bindDom() {
  addEventListener('resize', resize);
  addEventListener('orientationchange', () => setTimeout(resize, 200));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (app.mode === 'play' && !app.paused) pause();
      audio.pauseAll();
    } else if (!app.paused || app.mode !== 'play') {
      audio.resumeAll();
    }
  });
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, () => audio.initAudio(), { passive: true });
  addEventListener('pointerdown', () => { app.idle = 0; }, { passive: true });
  addEventListener('pointermove', () => { app.idle = 0; }, { passive: true });
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  $('scr-cutscene').addEventListener('click', (e) => {
    if (e.target.closest('[data-act]')) return;
    if (app.cutPrev === 'demo') { stopDemo(); return; }
    cutNext();
  });
  $('demo-tag').addEventListener('click', () => stopDemo());
  $('hud').addEventListener('pointerdown', (e) => { if (app.mode === 'demo') { e.stopPropagation(); stopDemo(); } });
  $('btn-speed').addEventListener('click', cycleSpeed);
  $('btn-mute').addEventListener('click', toggleMute);
  $('btn-pause').addEventListener('click', pause);
  $('btn-wave').addEventListener('click', callWave);
  $('btn-ability').addEventListener('click', () => {
    const g = app.game;
    if (app.mode === 'play' && g.heroAbility()) for (const ev of g.drainEvents()) onGameEvent(ev, g);
  });
  $('submit-form').addEventListener('submit', submitScore);
  $('set-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    app.setTab = b.dataset.tab;
    renderSettings();
    audio.sfx('page_turn');
  });
  $('screens').addEventListener('mouseover', (e) => {
    const b = e.target.closest('.btn, .lvl, .clan, .tab, .diff');
    if (b && b !== app.lastHover) { app.lastHover = b; audio.sfx('hover', { vol: 0.25 }); }
  });
  $('screens').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    activity();
    const act = b.dataset.act;
    if (act !== 'back') audio.sfx('click');
    switch (act) {
      case 'play':
        if (!profile.exists()) push('profile'); else push('map');
        break;
      case 'map': if (!profile.exists()) push('profile'); else push('map'); break;
      case 'top10': push('top10'); break;
      case 'settings': push('settings'); break;
      case 'howto': push('howto'); break;
      case 'demo': startDemo(); break;
      case 'quit': arcade.exitGame(app.cfg.exitUrl); break;
      case 'back':
        audio.sfx('back');
        if (app.mode === 'demo') { stopDemo(); break; }
        back();
        break;
      case 'profile-ok': profileOk(); break;
      case 'title': back(); break;
      case 'start': startRun(app.mapLevel); break;
      case 'resume': resume(); break;
      case 'restart': app.run.score = Math.max(0, app.run.score); startLevel(app.game.lv.n, true); break;
      case 'endrun': endRunNow(); break;
      case 'tomap': audio.resumeAll(); leaveToMap(); break;
      case 'skip': endCutsceneAll(); break;
      default: break;
    }
  });
}

// --- Top 10 ----------------------------------------------------------------------------

async function renderTop() {
  const tabs = $('top-tabs');
  tabs.textContent = '';
  for (const d of [{ id: 'all', name: N_('All'), emoji: '🌍' }, ...DIFFICULTIES]) {
    const b = el('button', 'tab' + (app.topTab === d.id ? ' active' : ''), `${d.emoji} ${tr(d.name)}`);
    b.addEventListener('click', () => { app.topTab = d.id; renderTop(); audio.sfx('page_turn'); });
    tabs.append(b);
  }
  const list = $('toplist');
  list.textContent = '';
  list.append(el('li', 'empty', tr('Fetching the hall of fame…')));
  const tab = app.topTab;
  let entries = null;
  try { entries = await api.getScores(tab, 10); } catch { entries = null; }
  if (tab !== app.topTab) return;
  list.textContent = '';
  const r = entries;
  entries = entries || [];
  if (!entries.length) {
    list.append(el('li', 'empty', r ? tr('No scores yet — be the first legend!') : tr('The scoreboard is napping (offline).')));
    return;
  }
  const me = app.lastSubmit;
  for (const en of entries.slice(0, 10)) {
    const li = el('li', me && me.name === en.name && me.score === en.score ? 'me' : '');
    const clan = CLANS[en.clan];
    li.append(el('span', 'nm', `${en.name}`));
    li.append(el('span', 'meta', `${clan ? tr(clan.short) + ' · ' : ''}${tr('lvl {n}', { n: en.level })} · ${difficulty(en.difficulty).emoji} ⭐${en.stars || 0}${en.date ? ' · ' + String(en.date).slice(0, 10) : ''}`));
    li.append(el('span', 'sc', Number(en.score).toLocaleString(locale())));
    list.append(li);
  }
}

// --- settings ------------------------------------------------------------------------

function row(label, control) {
  const r = el('div', 'set-row');
  const l = el('label', '', label);
  r.append(l, control);
  return r;
}

function checkbox(key, onChange) {
  const c = el('input');
  c.type = 'checkbox';
  c.checked = !!settings.get()[key];
  c.addEventListener('change', () => { settings.set(key, c.checked); applySettings(); onChange?.(); });
  return c;
}

function slider(key, min, max, step, onChange) {
  const c = el('input');
  c.type = 'range';
  c.min = min;
  c.max = max;
  c.step = step;
  c.value = settings.get()[key];
  c.addEventListener('input', () => { settings.set(key, parseFloat(c.value)); applySettings(); onChange?.(); });
  return c;
}

function select(key, opts, onChange) {
  const c = el('select');
  for (const [v, label] of opts) {
    const o = el('option', '', label);
    o.value = v;
    c.append(o);
  }
  c.value = settings.get()[key];
  c.addEventListener('change', () => { settings.set(key, c.value); applySettings(); onChange?.(); });
  return c;
}

function renderSettings() {
  for (const b of $('set-tabs').children) b.classList.toggle('active', b.dataset.tab === app.setTab);
  const body = $('set-body');
  body.textContent = '';
  const s = settings.get();
  const tab = app.setTab;
  if (tab === 'controls') {
    for (const a of settings.ACTIONS) {
      const wrap = el('div', 'keys');
      for (let i = 0; i < 2; i++) {
        const k = el('button', 'keycap', settings.keyName((s.keys[a.id] || [])[i]));
        k.type = 'button';
        k.addEventListener('click', () => {
          k.classList.add('wait');
          k.textContent = tr('press a key…');
          input.captureNextKey((code) => {
            const keys = s.keys[a.id] = (s.keys[a.id] || []).slice();
            if (code === 'Backspace' || code === 'Delete') keys.splice(i, 1);
            else {
              // a key can only do one thing
              for (const other of settings.ACTIONS) s.keys[other.id] = (s.keys[other.id] || []).filter((c) => c !== code);
              s.keys[a.id] = s.keys[a.id] || [];
              s.keys[a.id][i] = code;
              s.keys[a.id] = s.keys[a.id].filter(Boolean);
            }
            settings.save();
            audio.sfx('pop');
            renderSettings();
          });
        });
        wrap.append(k);
      }
      body.append(row(tr(a.label), wrap));
    }
    const reset = el('button', 'btn small', tr('Reset to defaults'));
    reset.type = 'button';
    reset.addEventListener('click', () => { settings.resetKeys(); renderSettings(); audio.sfx('boing'); });
    const note = el('p', 'set-wide', tr('Click a key box, then press the new key (Backspace clears). Gamepads: stick/D-pad move the hero, A selects & builds, B ability/back, X upgrade, Y speed, LB/RB cycle build spots, Start pauses, Back calls the next wave.'));
    body.append(note, reset);
  } else if (tab === 'audio') {
    const test = () => { clearTimeout(test.t); test.t = setTimeout(() => audio.sfx('meow'), 120); };
    body.append(row(tr('Master volume'), slider('master', 0, 1, 0.05, test)));
    body.append(row(tr('Music volume'), slider('music', 0, 1, 0.05)));
    body.append(row(tr('Sound effects volume'), slider('sfx', 0, 1, 0.05, test)));
    body.append(row(tr('Mute everything'), checkbox('muted', () => { $('btn-mute').textContent = settings.get().muted ? '🔇' : '🔊'; })));
  } else if (tab === 'look') {
    const sw = el('div', 'swatches');
    for (const th of settings.THEMES) {
      const b = el('button', 'swatch' + (s.theme === th.id ? ' active' : ''), tr(th.name));
      b.type = 'button';
      b.style.background = th.swatch;
      b.addEventListener('click', () => { settings.set('theme', th.id); settings.applyLook(); renderSettings(); audio.sfx('pop'); });
      sw.append(b);
    }
    body.append(row(tr('Theme'), sw));
    const acc = el('div', 'keys');
    const col = el('input');
    col.type = 'color';
    col.value = s.accent || '#ff7b1c';
    col.addEventListener('input', () => { settings.set('accent', col.value); settings.applyLook(); });
    const clr = el('button', 'btn small', tr('Theme default'));
    clr.type = 'button';
    clr.addEventListener('click', () => { settings.set('accent', ''); settings.applyLook(); renderSettings(); });
    acc.append(col, clr);
    body.append(row(tr('Accent colour'), acc));
    body.append(row(tr('Interface size'), slider('uiScale', 0.7, 1.6, 0.05, () => { settings.applyLook(); placeMenus(); })));
    body.append(row(tr('Graphics quality'), select('quality', [['low', tr('Low (fast)')], ['medium', tr('Medium')], ['high', tr('High (crisp on 4K)')]], resize)));
    body.append(row(tr('Reduce motion'), checkbox('reduceMotion', () => settings.applyLook())));
    body.append(row(tr('Screen shake'), checkbox('shake')));
    body.append(row(tr('Show FPS'), checkbox('showFps')));
  } else if (tab === 'game') {
    body.append(row(tr('Default difficulty'), select('difficulty', DIFFICULTIES.map((d) => [d.id, `${d.emoji} ${tr(d.name)}`]))));
    body.append(row(tr('Auto-call waves when the field is clear'), checkbox('autoWaves')));
    body.append(row(tr('Confirm before selling'), checkbox('confirmSell')));
    body.append(row(tr('Play cutscenes'), checkbox('cutscenes')));
    body.append(row(tr('Gamepad support'), checkbox('gamepad')));
  } else if (tab === 'profile') {
    const p = profile.get();
    const name = el('input');
    name.maxLength = 16;
    name.value = p.name || '';
    name.addEventListener('change', () => { p.name = name.value.trim().slice(0, 16); profile.save(); });
    body.append(row(tr('Commander name'), name));
    const clan = el('select');
    for (const id of CLAN_IDS) { const o = el('option', '', tr(CLANS[id].name)); o.value = id; clan.append(o); }
    clan.value = p.clan || 'tabby';
    clan.addEventListener('change', () => { p.clan = clan.value; profile.save(); });
    body.append(row(tr('Clan'), clan));
    body.append(el('p', 'set-wide', `${rankLine()} · ${p.xp} XP · ${tr('stamina {a} · strength {b} · {wins} wins / {losses} losses · best run {best}', { a: p.stamina, b: p.strength, wins: p.wins, losses: p.losses, best: (p.bestRun || 0).toLocaleString(locale()) })} · ⭐ ${profile.totalStars()}`));
    const replay = el('button', 'btn small', '🎬 ' + tr('Replay the intro'));
    replay.type = 'button';
    replay.addEventListener('click', () => {
      if (app.mode === 'play') return;
      playCutscenes([scriptFor('intro', 1, profile.get())], () => { toTitle(); });
    });
    const reset = el('button', 'btn small', '🗑️ ' + tr('Reset all progress'));
    reset.type = 'button';
    reset.addEventListener('click', () => {
      if (reset.dataset.armed) {
        profile.reset();
        renderMap.opened = false;
        audio.sfx('poof');
        renderSettings();
      } else {
        reset.dataset.armed = '1';
        reset.textContent = tr('Really? Click again to erase everything');
      }
    });
    const rowb = el('div', 'row');
    rowb.append(replay, reset);
    body.append(rowb);
  }
}

// --- how to play -----------------------------------------------------------------------

function renderHowto() {
  const root = $('howto-body');
  if (root.dataset.done) { drawHowtoArt(root); return; }
  root.dataset.done = '1';
  root.textContent = '';
  root.append(el('h1', '', '📖 ' + tr('How to play')));
  const p1 = el('p');
  p1.textContent = tr('The big cats want your castle\'s cushions. Invaders march along the road from the left; stop them before they reach the cardboard fortress on the right. Each one that gets through costs lives — lose them all and it\'s nap time for your kingdom.');
  root.append(p1);
  const ul = el('ul');
  const tips = [
    tr('Click / tap an empty stone pad to build a tower. Click a tower to upgrade or sell it.'),
    tr('Click / tap anywhere else to send your hero there. Press Space (or the 🐾 button) for Claw Fury.'),
    tr('Call the next wave early (N / ⚔️ button) for bonus fish.'),
    tr('Your clan\'s towers hit 15% harder. Winning levels earns XP, stamina (more lives and hero health) and strength (hero damage).'),
    tr('Bosses come every few levels; true bosses at 10, 20 and 30, and the MEGA boss at level 40.'),
    tr('Keyboard: Q/E or Tab cycle build spots, 1–8 build, U upgrade, X sell, F speed, P/Esc pause. Everything can be rebound in Settings. Gamepads work too.'),
  ];
  for (const tip of tips) ul.append(el('li', '', tip));
  root.append(ul);
  const section = (title, items) => {
    root.append(el('h2', '', title));
    const cols = el('div', 'cols');
    for (const it of items) {
      const u = el('div', 'unit');
      const cv = el('canvas');
      cv.dataset.spec = it.key;
      const t = el('div');
      t.append(el('b', '', it.name), el('small', '', it.text));
      u.append(cv, t);
      cols.append(u);
    }
    root.append(cols);
  };
  section(tr('Your clans (towers)'), TOWER_ORDER.map((c) => ({ key: 'clan:' + c, name: tr(CLANS[c].name), text: `${tr(CLANS[c].blurb)} ${tr('Joins at level {n}.', { n: TOWERS[c].unlock })}` })));
  section(tr('Invaders'), ENEMY_ORDER.map((id) => ({ key: 'enemy:' + id, name: tr(ENEMIES[id].name), text: enemyBlurb(ENEMIES[id]) })));
  section(tr('Big-cat bosses'), Object.keys(BOSSES).map((id) => ({ key: 'boss:' + id, name: tr(BOSSES[id].name), text: `${tr(BOSSES[id].title)} — ${BOSSES[id].kind === 'mega' ? tr('MEGA BOSS') : BOSSES[id].kind === 'boss' ? tr('Boss') : tr('Mini boss')}.` })));
  const r = el('div', 'row');
  const b = el('button', 'btn primary', '← ' + tr('Back'));
  b.dataset.act = 'back';
  r.append(b);
  root.append(r);
  drawHowtoArt(root);
}

function enemyBlurb(d) {
  const bits = [`❤️ ${d.hp}`, `👟 ${d.speed}`];
  if (d.armor) bits.push(`🛡️ ${Math.round(d.armor * 100)}%`);
  if (d.flying) bits.push('🎈 ' + tr('flies'));
  if (d.dodge) bits.push('🥋 ' + tr('dodges'));
  if (d.healer) bits.push('💖 ' + tr('heals friends'));
  if (d.splits) bits.push('🧻 ' + tr('unravels into kittens'));
  bits.push(tr('from level {n}', { n: d.from }));
  return bits.join(' · ');
}

function drawHowtoArt(root) {
  requestAnimationFrame(() => {
    for (const cv of root.querySelectorAll('canvas[data-spec]')) {
      const [k, id] = cv.dataset.spec.split(':');
      const spec = k === 'clan' ? CLANS[id].look : k === 'enemy' ? ENEMIES[id].look : BOSSES[id].look;
      portrait(cv, spec, 'head', { mood: k === 'clan' ? 'happy' : 'angry' });
    }
  });
}

// test automation hook (?debug): exposes the app state for scripted checks
if (new URLSearchParams(location.search).has('debug')) window.catconflict = { app, ui, renderer, startLevel, startRun, showResult, levelOver };

// keep the canvas pointer cursor sensible
canvas.style.cursor = 'crosshair';
canvas.tabIndex = -1;

boot().catch((err) => {
  console.error(err);
  $('loading').textContent = tr('Oops, the cats knocked something over. Please reload.');
});
