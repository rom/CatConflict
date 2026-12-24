// The commander's profile: clan, name, XP, rank, stamina, strength and
// progress through the forty levels (stars per difficulty).

import { LEVELS } from './config.js';
import { N_ } from './i18n.js';

const KEY = 'catconflict.profile.v1';

const EMPTY = {
  name: '', clan: '', xp: 0, stamina: 0, strength: 0, unlocked: 1, stars: {}, wins: 0, losses: 0,
  bestRun: 0, seenIntro: false, seenCuts: {}, created: 0,
};

let p = null;

export function load() {
  try { p = { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { p = { ...EMPTY }; }
  return p;
}

export function get() {
  return p || load();
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

export function exists() {
  return !!get().clan;
}

export function reset() {
  p = { ...EMPTY, created: Date.now() };
  save();
}

/** Rank grows with the square root of XP; titles are suitably silly. */
export function rank(xp = get().xp) {
  return Math.floor(Math.sqrt(xp / 120)) + 1;
}

const TITLES = [N_('Kitten Cadet'), N_('Yarn Private'), N_('Whisker Corporal'), N_('Scratch Sergeant'), N_('Pounce Lieutenant'), N_('Purr Captain'), N_('Major Meowser'), N_('Colonel Clawsome'), N_('Brigadier Fluff'), N_('General Floof'), N_('Field Marshal Mittens'), N_('Supreme Cat Commander')];
export function rankTitle(r = rank()) {
  return TITLES[Math.min(TITLES.length - 1, Math.floor((r - 1) / 2))];
}

export function xpForRank(r) {
  return (r - 1) * (r - 1) * 120;
}

export function starsFor(level, diff) {
  const s = get().stars[level];
  if (!s) return 0;
  if (diff) return s[diff] || 0;
  return Math.max(0, ...Object.values(s));
}

export function totalStars() {
  let n = 0;
  for (let i = 1; i <= LEVELS; i++) n += starsFor(i);
  return n;
}

/** Record a won level and grow the commander. Returns what changed. */
export function recordWin(level, diff, stars, reward) {
  const pr = get();
  const before = rank(pr.xp);
  pr.stars[level] = pr.stars[level] || {};
  pr.stars[level][diff] = Math.max(pr.stars[level][diff] || 0, stars);
  pr.unlocked = Math.max(pr.unlocked, Math.min(LEVELS, level + 1));
  pr.xp += reward.xp;
  pr.stamina += reward.stamina;
  pr.strength += reward.strength;
  pr.wins++;
  save();
  return { rankUp: rank(pr.xp) > before, rank: rank(pr.xp) };
}

export function recordLoss() {
  get().losses++;
  save();
}
