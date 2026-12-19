// Keyboard and gamepad input. Keys are mapped to actions through the
// player's bindings (settings.js). Gamepads are read with the Gamepad API
// and turned into the same actions, so the game is playable on a TV with a
// controller. Menus get arrow / D-pad navigation between buttons.

import { actionFor } from './settings.js';

const held = new Set();
let handler = () => {};
let capture = null; // key binder: next key goes here

export function onAction(fn) { handler = fn; }
export function captureNextKey(fn) { capture = fn; }
export function isHeld(action) { return held.has(action); }

window.addEventListener('keydown', (e) => {
  if (capture) {
    e.preventDefault();
    const fn = capture;
    capture = null;
    fn(e.code);
    return;
  }
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) {
    if (e.code === 'Escape') t.blur();
    return;
  }
  const a = actionFor(e.code);
  if (a) {
    if (['up', 'down', 'left', 'right', 'ability', 'nextSpot'].includes(a) || e.code === 'Space') e.preventDefault();
    held.add(a);
    handler(a, true, e);
  } else {
    handler('key:' + e.code, true, e);
  }
});
window.addEventListener('keyup', (e) => {
  const a = actionFor(e.code);
  if (a) { held.delete(a); handler(a, false, e); }
});
window.addEventListener('blur', () => held.clear());

// --- gamepad -------------------------------------------------------------------

const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, back: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };
const padPrev = {};
export const pad = { x: 0, y: 0, active: false };

/** Poll gamepads once per frame; emits actions on button edges. */
export function pollPads(enabled) {
  pad.x = 0;
  pad.y = 0;
  if (!enabled || !navigator.getGamepads) return;
  const pads = navigator.getGamepads();
  const now = {};
  for (const gp of pads) {
    if (!gp || !gp.connected) continue;
    pad.active = true;
    const b = (i) => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
    for (const [k, i] of Object.entries(PAD)) if (b(i)) now[k] = true;
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    if (Math.abs(ax) > 0.25) pad.x = ax;
    if (Math.abs(ay) > 0.25) pad.y = ay;
    if (now.left) pad.x = -1;
    if (now.right) pad.x = 1;
    if (now.up) pad.y = -1;
    if (now.down) pad.y = 1;
  }
  const edge = (k) => now[k] && !padPrev[k];
  const map = { a: 'pad:a', b: 'pad:b', x: 'upgrade', y: 'speed', lb: 'prevSpot', rb: 'nextSpot', start: 'pause', back: 'wave', up: 'pad:up', down: 'pad:down', left: 'pad:left', right: 'pad:right' };
  for (const k of Object.keys(map)) if (edge(k)) handler(map[k], true, null);
  // sticks also navigate menus, with a repeat delay
  const dir = pad.y < -0.6 ? 'up' : pad.y > 0.6 ? 'down' : pad.x < -0.6 ? 'left' : pad.x > 0.6 ? 'right' : null;
  const t = performance.now();
  if (dir && !['up', 'down', 'left', 'right'].some((d) => now[d])) {
    if (padPrev.stick !== dir || t - (padPrev.stickT || 0) > 280) {
      handler('stick:' + dir, true, null);
      padPrev.stickT = t;
    }
  }
  padPrev.stick = dir;
  for (const k of Object.keys(PAD)) padPrev[k] = !!now[k];
}

// --- spatial navigation between visible buttons -----------------------------------

export function focusables(root) {
  return [...root.querySelectorAll('button, input, select, [tabindex="0"]')].filter((el) => !el.disabled && el.offsetParent !== null && !el.closest('[hidden]'));
}

/** Move focus in a direction to the nearest control in that direction. */
export function navigate(root, dir) {
  const els = focusables(root);
  if (!els.length) return;
  const cur = document.activeElement;
  if (!els.includes(cur)) { els[0].focus(); return; }
  const r0 = cur.getBoundingClientRect();
  const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
  let best = null, bd = Infinity;
  for (const el of els) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const dx = x - cx, dy = y - cy;
    const ok = dir === 'up' ? dy < -4 : dir === 'down' ? dy > 4 : dir === 'left' ? dx < -4 : dx > 4;
    if (!ok) continue;
    const main = dir === 'up' || dir === 'down' ? Math.abs(dy) : Math.abs(dx);
    const cross = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
    const d = main + cross * 2.2;
    if (d < bd) { bd = d; best = el; }
  }
  if (best) best.focus();
}
