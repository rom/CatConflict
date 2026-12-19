// Small painting helpers shared by every drawing module: colour maths,
// path shapes and a gradient cache. Everything here is pure canvas 2D, so
// the art scales to any resolution (phones up to 4K TVs) without blurring.

/** Parse #rgb / #rrggbb into [r, g, b]. */
export function rgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}

const shadeCache = new Map();
/** Lighten (amt > 0) or darken (amt < 0) a colour; amt in -1..1. */
export function shade(hex, amt) {
  const key = hex + amt;
  let v = shadeCache.get(key);
  if (v) return v;
  const [r, g, b] = rgb(hex);
  v = amt >= 0
    ? toHex(r + (255 - r) * amt, g + (255 - g) * amt, b + (255 - b) * amt)
    : toHex(r * (1 + amt), g * (1 + amt), b * (1 + amt));
  shadeCache.set(key, v);
  return v;
}

/** Mix two colours, t in 0..1. */
export function mix(a, b, t) {
  const A = rgb(a), B = rgb(b);
  return toHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

/** rgba() string from a hex colour. */
export function alpha(hex, a) {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** Outline colour for a fill: a darker, slightly saturated version. */
export function ink(hex) {
  return shade(hex, -0.62);
}

export function ellipse(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.abs(rx), Math.abs(ry), rot, 0, Math.PI * 2);
}

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A limb: a capsule from (x1,y1) to (x2,y2) with radii r1 and r2. */
export function capsule(ctx, x1, y1, x2, y2, r1, r2 = r1) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const p = Math.PI / 2;
  ctx.beginPath();
  ctx.arc(x1, y1, r1, a + p, a - p);
  ctx.arc(x2, y2, r2, a - p, a + p);
  ctx.closePath();
}

/** Fill the current path, then stroke it with the given outline. */
export function fillStroke(ctx, fill, stroke, lw) {
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

/** A star / burst polygon. */
export function star(ctx, x, y, r1, r2, n, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? r2 : r1;
    const a = rot + (i * Math.PI) / n;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

// Gradients are created in local (model) coordinates and reused: the
// context transform applies to them when they are used, so one gradient
// object serves every instance of a character at any position and scale.
const gradCache = new Map();
export function radial(ctx, key, x0, y0, r0, x1, y1, r1, stops) {
  let g = gradCache.get(key);
  if (!g) {
    g = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
    for (const [o, c] of stops) g.addColorStop(o, c);
    if (gradCache.size > 4000) gradCache.clear();
    gradCache.set(key, g);
  }
  return g;
}
export function linear(ctx, key, x0, y0, x1, y1, stops) {
  let g = gradCache.get(key);
  if (!g) {
    g = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const [o, c] of stops) g.addColorStop(o, c);
    if (gradCache.size > 4000) gradCache.clear();
    gradCache.set(key, g);
  }
  return g;
}

/** Deterministic hash noise in 0..1 for an integer seed. */
export function hash(n) {
  n = (n ^ 61) ^ (n >>> 16);
  n = (n + (n << 3)) | 0;
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967296;
}

/** Soft drop shadow ellipse on the ground. */
export function groundShadow(ctx, x, y, rx, ry, a = 0.28) {
  ctx.save();
  ctx.fillStyle = `rgba(20,12,30,${a})`;
  ellipse(ctx, x, y, rx, ry);
  ctx.fill();
  ctx.restore();
}

/** Text with an outline, used for floating numbers and labels. */
export function outlinedText(ctx, text, x, y, size, fill, stroke = '#2a1630', align = 'center', font = 'Lilita One') {
  ctx.font = `${size}px "${font}", "Trebuchet MS", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, size * 0.18);
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}
