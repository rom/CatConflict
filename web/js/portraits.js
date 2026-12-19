// Small canvases with character portraits for menus, the HUD and the
// build ring. Drawn with the same vector renderer at the canvas' pixel size.

import { drawCat } from './art/cats.js';

const copies = new Map();
function flat(spec) {
  let c = copies.get(spec.id);
  if (!c) {
    c = { ...spec, size: 1, balloon: null, id: spec.id + '-portrait', _ready: false };
    copies.set(spec.id, c);
  }
  return c;
}

/**
 * Draw a portrait into a canvas element.
 * mode 'head' frames the face, 'full' the whole body.
 */
export function portrait(canvas, spec, mode = 'head', pose = {}) {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || canvas.width, cssH = canvas.clientHeight || canvas.height;
  const w = Math.max(16, Math.round(cssW * dpr)), h = Math.max(16, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const s = flat(spec);
  if (mode === 'head') {
    const k = (Math.min(w, h) / 72) / (spec.head || 1);
    ctx.translate(w / 2 - 4 * k, h * 0.56 + 68 * k * (spec.head || 1) * 0.98);
    ctx.scale(k, k);
  } else {
    const k = Math.min(w / 110, h / 135);
    ctx.translate(w / 2, h * 0.94);
    ctx.scale(k, k);
  }
  drawCat(ctx, s, { t: pose.t || 1.2, action: pose.action || 'idle', blink: false, facing: 1, mood: pose.mood, actionT: pose.actionT || 0, walk: pose.walk || 0 });
}
