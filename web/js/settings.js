// Player settings (keys, audio, look, gameplay) kept in localStorage.

import { t, N_ } from './i18n.js';

const KEY = 'catconflict.settings.v1';

export const ACTIONS = [
  { id: 'up', label: N_('Move hero up'), def: ['ArrowUp', 'KeyW'] },
  { id: 'down', label: N_('Move hero down'), def: ['ArrowDown', 'KeyS'] },
  { id: 'left', label: N_('Move hero left'), def: ['ArrowLeft', 'KeyA'] },
  { id: 'right', label: N_('Move hero right'), def: ['ArrowRight', 'KeyD'] },
  { id: 'ability', label: N_('Hero ability (Claw Fury)'), def: ['Space'] },
  { id: 'wave', label: N_('Next wave'), def: ['KeyN'] },
  { id: 'speed', label: N_('Game speed'), def: ['KeyF'] },
  { id: 'pause', label: N_('Pause'), def: ['KeyP', 'Escape'] },
  { id: 'prevSpot', label: N_('Previous build spot'), def: ['KeyQ'] },
  { id: 'nextSpot', label: N_('Next build spot'), def: ['KeyE', 'Tab'] },
  { id: 'upgrade', label: N_('Upgrade tower'), def: ['KeyU'] },
  { id: 'sell', label: N_('Sell tower'), def: ['KeyX'] },
  { id: 'tower1', label: N_('Build Tabby'), def: ['Digit1'] },
  { id: 'tower2', label: N_('Build Grey'), def: ['Digit2'] },
  { id: 'tower3', label: N_('Build Ginger'), def: ['Digit3'] },
  { id: 'tower4', label: N_('Build Black'), def: ['Digit4'] },
  { id: 'tower5', label: N_('Build White'), def: ['Digit5'] },
  { id: 'tower6', label: N_('Build Iron'), def: ['Digit6'] },
  { id: 'tower7', label: N_('Build Egyptian'), def: ['Digit7'] },
  { id: 'tower8', label: N_('Build Calico'), def: ['Digit8'] },
  { id: 'mute', label: N_('Mute'), def: ['KeyM'] },
  { id: 'fullscreen', label: N_('Fullscreen'), def: ['F11', 'KeyG'] },
];

const DEFAULTS = {
  lang: '', // en | sv | '' = as the browser
  keys: Object.fromEntries(ACTIONS.map((a) => [a.id, a.def.slice()])),
  master: 0.9, music: 0.7, sfx: 0.8, muted: false,
  theme: null, accent: '', uiScale: 1, quality: 'high', reduceMotion: false, showFps: false, shake: true,
  difficulty: null, autoWaves: false, damageNumbers: true, confirmSell: false, cutscenes: true, gamepad: true,
};

let state = null;

export function load(serverDefaults = {}) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; }
  state = { ...DEFAULTS, ...saved, keys: { ...DEFAULTS.keys, ...(saved.keys || {}) } };
  if (saved.music == null && serverDefaults.musicVolume != null) state.music = serverDefaults.musicVolume / 100;
  if (saved.sfx == null && serverDefaults.sfxVolume != null) state.sfx = serverDefaults.sfxVolume / 100;
  if (!state.theme) state.theme = serverDefaults.defaultTheme || 'classic';
  if (!state.difficulty) state.difficulty = serverDefaults.defaultDifficulty || 'normal';
  return state;
}

export function get() {
  return state || load();
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
}

export function set(k, v) {
  get()[k] = v;
  save();
}

export function resetKeys() {
  get().keys = JSON.parse(JSON.stringify(DEFAULTS.keys));
  save();
}

/** Which action a KeyboardEvent.code triggers (first match). */
export function actionFor(code) {
  const keys = get().keys;
  for (const a of ACTIONS) if ((keys[a.id] || []).includes(code)) return a.id;
  return null;
}

export function keyName(code) {
  if (!code) return '—';
  const named = { ArrowUp: t('Up'), ArrowDown: t('Down'), ArrowLeft: t('Left'), ArrowRight: t('Right'), Space: t('Space'), Escape: 'Esc' };
  return named[code] || code.replace(/^Key/, '').replace(/^Digit/, '');
}

export const THEMES = [
  { id: 'classic', name: N_('Classic'), swatch: 'linear-gradient(135deg,#fff6e5 50%,#ff7b1c 50%)' },
  { id: 'midnight', name: N_('Midnight'), swatch: 'linear-gradient(135deg,#1d2340 50%,#7a5cff 50%)' },
  { id: 'candy', name: N_('Candy'), swatch: 'linear-gradient(135deg,#fff0f8 50%,#ff5fa2 50%)' },
  { id: 'desert', name: N_('Desert'), swatch: 'linear-gradient(135deg,#fbf0d6 50%,#1f5fa8 50%)' },
  { id: 'jungle', name: N_('Jungle'), swatch: 'linear-gradient(135deg,#eef8e0 50%,#f08a24 50%)' },
  { id: 'high-contrast', name: N_('High contrast'), swatch: 'linear-gradient(135deg,#000 50%,#ffe600 50%)' },
];

/** Apply theme, accent colour, UI scale and motion settings to the document. */
export function applyLook() {
  const s = get();
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  if (s.accent) {
    root.style.setProperty('--accent', s.accent);
    root.style.setProperty('--accent-top', s.accent);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-top');
  }
  root.style.setProperty('--ui-scale', String(s.uiScale || 1));
  root.classList.toggle('reduce-motion', !!s.reduceMotion);
}
