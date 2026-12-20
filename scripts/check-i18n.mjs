#!/usr/bin/env node
// Checks the translations in web/js/lang: every language must have exactly
// the keys of English (UI strings in lang/en.js plus the data texts from the
// game modules) with the same {placeholders} and the same number of
// '|'-separated lines. Run with: node scripts/check-i18n.mjs [--dump]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DICTIONARIES, DATA_EN } from '../web/js/i18n.js';

const en = { ...DICTIONARIES.en, ...DATA_EN };
if (process.argv.includes('--dump')) { console.log(JSON.stringify(en, null, 1)); process.exit(0); }
const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const lines = (s) => String(s).split('|').length;
let bad = 0;
const fail = (msg) => { bad++; console.error('check-i18n: ' + msg); };
for (const [lang, dict] of Object.entries(DICTIONARIES)) {
  if (lang === 'en') continue;
  for (const k of Object.keys(en)) {
    if (!(k in dict)) { fail(`${lang}: missing ${k}`); continue; }
    if (vars(dict[k]) !== vars(en[k])) fail(`${lang}: ${k} placeholders {${vars(dict[k])}} != {${vars(en[k])}}`);
    if (lines(dict[k]) !== lines(en[k])) fail(`${lang}: ${k} has ${lines(dict[k])} lines, English ${lines(en[k])}`);
    if (!String(dict[k]).trim()) fail(`${lang}: ${k} is empty`);
  }
  for (const k of Object.keys(dict)) if (!(k in en)) fail(`${lang}: unknown key ${k}`);
}
// every literal key used in the code must exist
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const root = new URL('../web/', import.meta.url).pathname;
for (const f of walk(join(root, 'js')).filter((f) => f.endsWith('.js') && !f.includes('/lang/'))) {
  for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:tr?|tl)\('([\w.-]+)'\s*[,)]/g)) if (!(m[1] in en)) fail(`${f}: unknown key ${m[1]}`);
}
for (const m of readFileSync(join(root, 'index.html'), 'utf8').matchAll(/data-i18n(?:-\w+)?="([^"]+)"/g)) if (!(m[1] in en)) fail(`index.html: unknown key ${m[1]}`);
for (const k of Object.keys(DICTIONARIES.en)) if (k in DATA_EN) fail(`en: ${k} duplicates a data text`);
if (bad) { console.error(`check-i18n: ${bad} problem(s)`); process.exit(1); }
console.log(`check-i18n: ok (${Object.keys(en).length} keys × ${Object.keys(DICTIONARIES).length} languages)`);
