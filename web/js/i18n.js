// Internationalisation. Every user-visible text goes through t(key, vars).
//
// - UI strings live in lang/en.js (the reference) and lang/<code>.js.
// - Game data (clan, invader and boss names, level names, difficulties,
//   worlds, key actions, themes and rank titles) keeps its English text in
//   the data modules. The English text is snapshotted at start-up and the
//   data objects are re-labelled in place when the language changes, so the
//   rest of the game simply reads CLANS.tabby.name and gets the right text.
// - Static HTML uses data-i18n="key" (textContent), data-i18n-title,
//   data-i18n-placeholder and data-i18n-aria attributes.
//
// Missing keys fall back to English, then to the key itself, so a half
// finished translation never breaks the game. tools/check-i18n.mjs checks
// that every language has exactly the keys and {placeholders} of English.

import en from './lang/en.js';
import sv from './lang/sv.js';
import { CLANS, ENEMIES, BOSSES } from './roster.js';
import { DIFFICULTIES, WORLDS } from './config.js';
import { LEVEL_NAMES } from './levels.js';
import { ACTIONS, THEMES } from './settings.js';
import { TITLES } from './profile.js';

export const LANGS = [
  { id: 'en', name: 'English', locale: 'en-GB', flag: '🇬🇧' },
  { id: 'sv', name: 'Svenska', locale: 'sv-SE', flag: '🇸🇪' },
];
const DICTS = { en, sv };

let lang = 'en';
let dict = en;
const listeners = new Set();

// --- data texts ------------------------------------------------------------------

/** [key, object, field] for every translatable data text. */
export function dataFields() {
  const out = [];
  for (const [id, c] of Object.entries(CLANS)) for (const f of ['name', 'short', 'blurb']) out.push([`clan.${id}.${f}`, c, f]);
  for (const [id, e] of Object.entries(ENEMIES)) out.push([`enemy.${id}.name`, e, 'name']);
  for (const [id, b] of Object.entries(BOSSES)) for (const f of ['name', 'title', 'quote']) out.push([`boss.${id}.${f}`, b, f]);
  LEVEL_NAMES.forEach((_, i) => out.push([`level.${i + 1}`, LEVEL_NAMES, i]));
  for (const d of DIFFICULTIES) for (const f of ['name', 'blurb']) out.push([`diff.${d.id}.${f}`, d, f]);
  for (const w of WORLDS) for (const f of ['name', 'blurb']) out.push([`world.${w.id}.${f}`, w, f]);
  for (const a of ACTIONS) out.push([`action.${a.id}`, a, 'label']);
  for (const th of THEMES) out.push([`theme.${th.id}`, th, 'name']);
  TITLES.forEach((_, i) => out.push([`rank.${i + 1}`, TITLES, i]));
  return out;
}

const FIELDS = dataFields();
/** The English data texts, keyed like the dictionaries. */
export const DATA_EN = Object.fromEntries(FIELDS.map(([k, o, f]) => [k, o[f]]));

function relabel() {
  for (const [k, o, f] of FIELDS) o[f] = dict[k] ?? DATA_EN[k];
}

// --- lookup ----------------------------------------------------------------------

/** Translate key, replacing {name} placeholders from vars. */
export function t(key, vars) {
  let s = dict[key] ?? en[key] ?? DATA_EN[key];
  if (s == null) {
    if (!t.warned?.has(key)) { (t.warned ||= new Set()).add(key); console.warn('i18n: missing key', key); }
    return key;
  }
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, v) => (vars[v] != null ? String(vars[v]) : m));
  return s;
}

/** A string list stored as one entry with lines separated by '|'. */
export function tl(key, vars) {
  return t(key, vars).split('|');
}

export function getLang() { return lang; }
export function locale() { return (LANGS.find((l) => l.id === lang) || LANGS[0]).locale; }

/** Format a number for the current language (1 234 in Swedish, 1,234 in English). */
export function num(n) {
  return Number(n || 0).toLocaleString(locale());
}

/** Resolve 'auto' to a language we have, from the browser's preferences. */
export function resolve(pref, serverDefault) {
  if (pref && DICTS[pref]) return pref;
  for (const l of navigator.languages || [navigator.language || '']) {
    const code = String(l).toLowerCase().split('-')[0];
    if (DICTS[code]) return code;
  }
  if (serverDefault && DICTS[serverDefault]) return serverDefault;
  return 'en';
}

export function setLang(id) {
  if (!DICTS[id]) id = 'en';
  lang = id;
  dict = DICTS[id];
  relabel();
  document.documentElement.lang = id;
  applyDom(document);
  for (const fn of listeners) fn(id);
}

export function onChange(fn) { listeners.add(fn); }

/** Translate the static HTML: data-i18n, -title, -placeholder and -aria. */
export function applyDom(root) {
  for (const e of root.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
  for (const e of root.querySelectorAll('[data-i18n-title]')) e.title = t(e.dataset.i18nTitle);
  for (const e of root.querySelectorAll('[data-i18n-placeholder]')) e.placeholder = t(e.dataset.i18nPlaceholder);
  for (const e of root.querySelectorAll('[data-i18n-aria]')) e.setAttribute('aria-label', t(e.dataset.i18nAria));
}

export const DICTIONARIES = DICTS;
