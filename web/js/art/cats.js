// The feline renderer. Every character in the game (the defenders, the
// invaders, the hero and the big-cat bosses) is drawn by drawCat() from a
// "spec" (fur, pattern, outfit, hat, weapon...) and a "pose" (time, walk
// phase, action). Cats stand upright like little people: chibi
// proportions, a big expressive head, clothes and props.
//
// Model space: the cat's feet are at (0, 0), up is -y, it faces +x. At
// size 1 a cat is about 100 units tall. The caller sets the transform
// (position, scale, facing); drawCat never touches global state outside
// save()/restore().

import { shade, mix, ink, ellipse, capsule, radial, linear, star, alpha } from './paint.js';

const TAU = Math.PI * 2;

// --- spec helpers ---------------------------------------------------------

/** Fill in derived colours once; returns the same object. */
export function prepare(spec) {
  if (spec._ready) return spec;
  const f = spec.fur;
  spec.furLight = spec.furLight || shade(f, 0.28);
  spec.furDark = spec.furDark || shade(f, -0.28);
  spec.line = spec.line || ink(f);
  spec.belly = spec.belly === undefined ? shade(f, 0.45) : spec.belly;
  spec.muzzle = spec.muzzle || spec.belly || shade(f, 0.5);
  spec.nose = spec.nose || '#e87a8e';
  spec.innerEar = spec.innerEar || mix(spec.nose, f, 0.35);
  spec.eyes = spec.eyes || '#7bd389';
  spec.pattern = spec.pattern || { type: 'none' };
  spec.head = spec.head || 1;
  spec.body = spec.body || 1;
  spec.ears = spec.ears || 'normal';
  spec.tail = spec.tail || 'long';
  spec.id = spec.id || 'cat' + Math.random().toString(36).slice(2);
  spec._ready = true;
  return spec;
}

// --- pose evaluation --------------------------------------------------------

/** Turn a pose into concrete joint angles and offsets. */
function rig(pose) {
  const t = pose.t || 0;
  const r = {
    bob: 0, lean: 0, legA: 0, legB: 0, armA: 0.15, armB: -0.1, head: 0, tail: Math.sin(t * 2.1) * 0.25,
    squash: 1, mouth: pose.mouth || 'closed', blink: false, brow: 0, jump: 0, ears: 0, weaponSwing: 0, throwArm: 0,
  };
  // blinking every few seconds, a different rhythm per cat
  const bt = (t + (pose.seed || 0) * 1.7) % 3.7;
  r.blink = bt < 0.12;
  const action = pose.action || 'idle';
  const a = pose.actionT || 0;
  if (action === 'walk' || action === 'run') {
    const p = pose.walk || 0;
    const amp = action === 'run' ? 0.85 : 0.6;
    r.legA = Math.sin(p) * amp;
    r.legB = -Math.sin(p) * amp;
    r.armA = -Math.sin(p) * amp * 0.9 + 0.1;
    r.armB = Math.sin(p) * amp * 0.9;
    r.bob = -Math.abs(Math.cos(p)) * (action === 'run' ? 5 : 3.2);
    r.lean = action === 'run' ? 0.16 : 0.05;
    r.head = Math.sin(p * 2) * 0.03;
    r.tail = Math.sin(p) * 0.35;
  } else if (action === 'idle' || action === 'talk' || action === 'sit') {
    const br = Math.sin(t * 2.4);
    r.bob = br * 0.9;
    r.squash = 1 + br * 0.012;
    r.armA = 0.18 + br * 0.04;
    r.armB = -0.12 - br * 0.04;
    r.head = Math.sin(t * 0.9) * 0.05;
    if (action === 'talk') {
      r.mouth = Math.sin(t * 18) > 0 ? 'open' : 'smile';
      r.armA = -0.6 + Math.sin(t * 3) * 0.4;
      r.head = Math.sin(t * 4) * 0.06;
    }
  } else if (action === 'attack') {
    // wind up (0..0.4), strike (0.4..0.6), recover
    const s = a < 0.4 ? -a / 0.4 : a < 0.6 ? -1 + ((a - 0.4) / 0.2) * 2.4 : 1.4 - ((a - 0.6) / 0.4) * 1.4;
    r.armA = -0.4 - s * 1.2;
    r.weaponSwing = s;
    r.lean = s * 0.12;
    r.mouth = a > 0.35 && a < 0.75 ? 'open' : 'closed';
    r.brow = 1;
  } else if (action === 'throw') {
    const s = a < 0.45 ? a / 0.45 : 1 - (a - 0.45) / 0.55;
    r.armA = -0.3 - (a < 0.45 ? s * 2.2 : -1.2 + s * 1.2) ;
    r.throwArm = s;
    r.lean = (a < 0.45 ? -0.08 : 0.14) * s;
    r.mouth = a > 0.4 && a < 0.7 ? 'open' : 'smile';
  } else if (action === 'cast') {
    const s = Math.sin(a * Math.PI);
    r.armA = -1.9 * s - 0.2;
    r.armB = -1.2 * s;
    r.bob = -s * 3;
    r.mouth = s > 0.5 ? 'open' : 'closed';
    r.brow = 1;
  } else if (action === 'hurt') {
    r.squash = 0.9;
    r.lean = -0.2;
    r.mouth = 'open';
    r.blink = true;
    r.armA = -1.2;
    r.armB = -1;
  } else if (action === 'cheer') {
    const s = Math.abs(Math.sin(t * 7));
    r.jump = s * 8;
    r.armA = -2.6;
    r.armB = -2.5;
    r.mouth = 'open';
    r.legA = 0.25;
    r.legB = -0.25;
  } else if (action === 'dizzy') {
    r.head = Math.sin(t * 6) * 0.15;
    r.lean = Math.sin(t * 3) * 0.12;
    r.armA = 0.6;
    r.armB = 0.5;
    r.mouth = 'wobble';
    r.dizzy = true;
  } else if (action === 'roar') {
    const s = Math.sin(Math.min(1, a) * Math.PI);
    r.mouth = 'roar';
    r.lean = -0.15 * s;
    r.head = -0.25 * s;
    r.armA = -1.4 * s;
    r.armB = -1.2 * s;
    r.brow = 1;
  }
  if (pose.mood === 'angry') r.brow = 1;
  if (pose.mood === 'worried') r.brow = -1;
  if (pose.mood === 'happy' && r.mouth === 'closed') r.mouth = 'smile';
  if (pose.mouth) r.mouth = pose.mouth;
  if (pose.blink === false) r.blink = false;
  return r;
}

// --- body parts -------------------------------------------------------------

function drawTail(ctx, s, r, pose, lw) {
  const t = pose.t || 0;
  ctx.save();
  ctx.translate(-12 * s.body, -24);
  ctx.rotate(-0.4 + r.tail);
  const type = s.tail;
  const len = type === 'short' ? 0.55 : type === 'bob' ? 0.3 : 1;
  const thick = type === 'fluffy' ? 7.5 : type === 'bob' ? 7 : type === 'tufted' ? 4.2 : 5.2;
  const wave = Math.sin(t * 2.6 + 1) * 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-18 * len, 2, -24 * len, -18 * len + wave * 0.3, -20 * len + wave * 0.5, -34 * len);
  };
  path();
  ctx.strokeStyle = s.line;
  ctx.lineWidth = thick * 2 + lw * 2;
  ctx.stroke();
  path();
  ctx.strokeStyle = s.tailColor || s.fur;
  ctx.lineWidth = thick * 2;
  ctx.stroke();
  // rings / stripes on the tail
  const pt = s.pattern.type;
  if (pt === 'stripes' || pt === 'tabby' || pt === 'rosettes' || pt === 'spots') {
    ctx.strokeStyle = s.pattern.color;
    ctx.lineWidth = thick * 2 - 1;
    ctx.setLineDash([3.2, 5]);
    path();
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // tip
  const tx = -20 * len + wave * 0.5, ty = -34 * len;
  if (type === 'tufted') {
    ellipse(ctx, tx, ty - 3, 7, 9, 0.3);
    ctx.fillStyle = s.mane ? s.mane.color2 || s.mane.color : s.furDark;
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = s.line;
    ctx.stroke();
  } else if (s.tailTip || pt === 'points' || pt === 'stripes' || pt === 'rosettes') {
    ctx.beginPath();
    ctx.arc(tx, ty, thick * 0.95, 0, TAU);
    ctx.fillStyle = s.tailTip || s.pattern.color;
    ctx.fill();
  }
  if (type === 'fluffy') {
    // soft fur fringe
    ctx.strokeStyle = s.furLight;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      const k = i / 6;
      ctx.beginPath();
      ctx.moveTo(-18 * k * len + 2, -20 * k * len - 2);
      ctx.lineTo(-18 * k * len - 4, -20 * k * len - 6);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawLeg(ctx, s, angle, x, far, lw) {
  const hipY = -20;
  const len = 18 * (s.legs || 1);
  const fx = x + Math.sin(angle) * len;
  const fy = hipY + Math.cos(angle) * len;
  const fur = far ? s.furDark : s.fur;
  capsule(ctx, x, hipY, fx, fy - 3, 6.5 * s.body, 5.5);
  ctx.fillStyle = s.outfit && s.outfit.pants ? (far ? shade(s.outfit.pants, -0.25) : s.outfit.pants) : fur;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = s.line;
  ctx.stroke();
  // paw / boot
  const boot = s.outfit && s.outfit.boots;
  ellipse(ctx, fx + 3, fy - 2, 8, 5);
  const pawCol = boot || (s.pattern.type === 'socks' || s.pattern.type === 'tux' ? '#fbf7f0' : fur);
  ctx.fillStyle = far ? shade(pawCol, -0.2) : pawCol;
  ctx.fill();
  ctx.stroke();
  if (!boot && !far) {
    // toe beans hints
    ctx.strokeStyle = alpha(s.line, 0.6);
    ctx.lineWidth = lw * 0.6;
    ctx.beginPath();
    ctx.moveTo(fx + 6, fy - 4);
    ctx.lineTo(fx + 6, fy - 1);
    ctx.moveTo(fx + 9, fy - 4);
    ctx.lineTo(fx + 9, fy - 1.5);
    ctx.stroke();
  }
}

function drawTorso(ctx, s, r, lw) {
  const w = 17 * s.body;
  ctx.save();
  // bean-shaped torso (kept as a Path2D: the outline is stroked after
  // the clothes have been painted inside it)
  const torso = new Path2D();
  torso.moveTo(-w, -22);
  torso.bezierCurveTo(-w - 3, -40, -w * 0.6, -54, 0, -54);
  torso.bezierCurveTo(w * 0.7, -54, w + 3, -42, w, -22);
  torso.bezierCurveTo(w * 0.8, -14, -w * 0.8, -14, -w, -22);
  torso.closePath();
  ctx.fillStyle = radial(ctx, s.id + 'torso', 4, -42, 2, 0, -34, 26 * s.body, [[0, s.furLight], [0.7, s.fur], [1, s.furDark]]);
  ctx.fill(torso);
  ctx.save();
  ctx.clip(torso);
  // belly patch
  if (s.belly) {
    ellipse(ctx, 6 * s.body, -32, 10 * s.body, 15);
    ctx.fillStyle = s.belly;
    ctx.fill();
    // chest fluff
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI * 0.15 + (i / 6) * Math.PI * 0.7;
      const rr = i % 2 ? 9 : 13;
      ctx.lineTo(6 + Math.cos(a) * rr * 0.8, -50 + Math.sin(a) * rr * 0.6);
    }
    ctx.fill();
  }
  bodyPattern(ctx, s, w);
  drawOutfit(ctx, s, w, lw);
  ctx.restore();
  ctx.lineWidth = lw;
  ctx.strokeStyle = s.line;
  ctx.stroke(torso);
  ctx.restore();
}

function bodyPattern(ctx, s, w) {
  const p = s.pattern;
  if (!p || p.type === 'none' || p.type === 'socks') return;
  ctx.fillStyle = p.color;
  ctx.strokeStyle = p.color;
  if (p.type === 'tabby' || p.type === 'stripes') {
    ctx.lineCap = 'round';
    ctx.lineWidth = p.type === 'stripes' ? 3.6 : 2.6;
    for (let i = 0; i < 4; i++) {
      const y = -46 + i * 7.5;
      ctx.beginPath();
      ctx.moveTo(-w - 2, y);
      ctx.quadraticCurveTo(-w * 0.4, y + 3, -w * 0.1 + i, y - 1);
      ctx.stroke();
    }
  } else if (p.type === 'spots' || p.type === 'rosettes') {
    const pts = [[-10, -44], [-4, -36], [-12, -30], [-6, -25], [2, -47], [-14, -38], [10, -40], [9, -27]];
    for (const [x, y] of pts) {
      if (p.type === 'spots') {
        ellipse(ctx, x * s.body, y, 2.1, 2.4);
        ctx.fill();
      } else {
        ctx.lineWidth = 1.6;
        ellipse(ctx, x * s.body, y, 3.2, 2.6, 0.4);
        ctx.setLineDash([3, 1.6]);
        ctx.stroke();
        ctx.setLineDash([]);
        if (p.color2) {
          ctx.fillStyle = p.color2;
          ellipse(ctx, x * s.body, y, 1.6, 1.3);
          ctx.fill();
          ctx.fillStyle = p.color;
        }
      }
    }
  } else if (p.type === 'bandage') {
    wraps(ctx, p, -60, -10, 40);
  } else if (p.type === 'calico') {
    ctx.fillStyle = p.color;
    ellipse(ctx, -10, -42, 9, 7, 0.3);
    ctx.fill();
    ctx.fillStyle = p.color2;
    ellipse(ctx, -6, -26, 8, 6, -0.4);
    ctx.fill();
    ellipse(ctx, 12, -46, 6, 5);
    ctx.fill();
  } else if (p.type === 'tux') {
    ctx.fillStyle = '#fbf7f0';
    ellipse(ctx, 7, -32, 9, 17);
    ctx.fill();
  } else if (p.type === 'points') {
    ctx.fillStyle = alpha(p.color, 0.35);
    ellipse(ctx, -14, -30, 8, 16);
    ctx.fill();
  }
}

function drawOutfit(ctx, s, w, lw) {
  const o = s.outfit;
  if (!o || o.type === 'none') return;
  const c = o.color, trim = o.trim || shade(c, -0.3);
  ctx.lineWidth = lw * 0.8;
  ctx.strokeStyle = shade(c, -0.55);
  if (o.type === 'tunic' || o.type === 'robe' || o.type === 'toga' || o.type === 'gi' || o.type === 'coat' || o.type === 'tracksuit' || o.type === 'apron' || o.type === 'armor' || o.type === 'vest' || o.type === 'dress') {
    const top = o.type === 'vest' ? -50 : o.type === 'apron' ? -44 : -54;
    ctx.beginPath();
    if (o.type === 'toga') {
      ctx.moveTo(-w - 4, -30);
      ctx.lineTo(w * 0.2, -56);
      ctx.lineTo(w + 4, -48);
      ctx.lineTo(w + 4, -12);
      ctx.lineTo(-w - 4, -12);
    } else if (o.type === 'apron') {
      ctx.moveTo(-2, top);
      ctx.lineTo(w * 0.9, top);
      ctx.lineTo(w + 3, -12);
      ctx.lineTo(-6, -12);
    } else {
      ctx.rect(-w - 5, top, w * 2 + 10, 50);
    }
    ctx.fillStyle = linear(ctx, s.id + 'outfit' + o.type, 0, -54, 0, -14, [[0, shade(c, 0.18)], [1, shade(c, -0.18)]]);
    ctx.fill();
    ctx.stroke();
    if (o.type === 'vest') {
      // open front showing belly
      ctx.beginPath();
      ctx.moveTo(4, top);
      ctx.lineTo(12, -16);
      ctx.lineTo(w + 6, -16);
      ctx.lineTo(w + 6, top);
      ctx.fillStyle = s.belly || s.fur;
      ctx.fill();
      ctx.stroke();
    }
    if (o.type === 'gi' || o.type === 'robe' || o.type === 'coat') {
      // lapels
      ctx.beginPath();
      ctx.moveTo(-2, -54);
      ctx.lineTo(10, -30);
      ctx.lineTo(14, -54);
      ctx.strokeStyle = trim;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }
    if (o.type === 'tracksuit') {
      ctx.strokeStyle = trim;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-w - 4, -40);
      ctx.lineTo(w + 4, -40);
      ctx.moveTo(8, -54);
      ctx.lineTo(8, -14);
      ctx.stroke();
    }
    if (o.type === 'armor') {
      // plates with rivets and a shine
      ctx.strokeStyle = shade(c, -0.45);
      ctx.lineWidth = 1.3;
      for (const y of [-44, -34, -24]) {
        ctx.beginPath();
        ctx.moveTo(-w - 4, y);
        ctx.quadraticCurveTo(0, y + 4, w + 4, y);
        ctx.stroke();
      }
      ctx.fillStyle = shade(c, 0.5);
      for (const [x, y] of [[-8, -48], [10, -48], [-10, -30], [12, -30]]) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ellipse(ctx, 8, -44, 3, 7, 0.3);
      ctx.fill();
      if (o.emblem) {
        ctx.fillStyle = o.emblem;
        star(ctx, 4, -38, 5, 2.4, 5);
        ctx.fill();
      }
    }
    if (o.type === 'dress') {
      ctx.fillStyle = trim;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.arc(-w + i * 9, -14, 3, Math.PI, 0);
        ctx.fill();
      }
    }
    if (o.type === 'toga' || o.type === 'robe') {
      ctx.strokeStyle = trim;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-w - 4, -16);
      ctx.lineTo(w + 4, -16);
      ctx.stroke();
    }
  }
  if (o.collar) {
    // egyptian broad collar / fancy necklace
    ctx.save();
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(2, -58, 10 + k * 3.2, Math.PI * 0.15, Math.PI * 0.85);
      ctx.strokeStyle = [o.collar, '#2a8fbd', '#f4c542'][k % 3];
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.restore();
  }
  if (o.belt) {
    ctx.fillStyle = o.belt;
    ctx.fillRect(-w - 5, -25, w * 2 + 10, 4.5);
    ctx.fillStyle = '#f4d35e';
    ctx.fillRect(4, -26, 6, 6.5);
    ctx.strokeStyle = '#7a5a12';
    ctx.lineWidth = 1;
    ctx.strokeRect(4, -26, 6, 6.5);
  }
  if (o.badge) {
    ctx.fillStyle = o.badge;
    star(ctx, 9, -44, 3.6, 1.6, 5);
    ctx.fill();
  }
}

function drawArm(ctx, s, angle, far, lw, holding, r) {
  const sx = far ? -9 * s.body : 10 * s.body;
  const sy = -44;
  const len = 18;
  const hx = sx + Math.sin(angle) * len;
  const hy = sy + Math.cos(angle) * len;
  const sleeve = s.outfit && s.outfit.sleeves !== false && s.outfit.type && s.outfit.type !== 'none' && s.outfit.type !== 'apron' && s.outfit.type !== 'vest' && s.outfit.type !== 'toga';
  let col = sleeve ? s.outfit.color : s.fur;
  if (far) col = shade(col, -0.22);
  capsule(ctx, sx, sy, hx, hy, 5.2, 4.2);
  ctx.fillStyle = col;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = s.line;
  ctx.stroke();
  // paw
  ctx.beginPath();
  ctx.arc(hx, hy, 4.8, 0, TAU);
  const pawCol = s.outfit && s.outfit.gloves ? s.outfit.gloves : s.pattern.type === 'socks' || s.pattern.type === 'tux' ? '#fbf7f0' : s.fur;
  ctx.fillStyle = far ? shade(pawCol, -0.2) : pawCol;
  ctx.fill();
  ctx.stroke();
  if (holding && s.weapon) drawWeapon(ctx, s, hx, hy, angle, lw, r);
  return { hx, hy };
}

function armHand(s, angle) {
  return { hx: 10 * s.body + Math.sin(angle) * 18, hy: -44 + Math.cos(angle) * 18 };
}

function drawWeapon(ctx, s, hx, hy, angle, lw, r) {
  const w = s.weapon;
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(-angle + Math.PI / 2 - 0.5 + (w.type === 'sword' || w.type === 'club' ? 0 : 0.3));
  ctx.lineWidth = lw;
  ctx.lineJoin = 'round';
  const c = w.color || '#c9d3dd';
  switch (w.type) {
    case 'sword': {
      ctx.beginPath();
      ctx.moveTo(-2, -2);
      ctx.lineTo(-2, -30);
      ctx.lineTo(0, -35);
      ctx.lineTo(2, -30);
      ctx.lineTo(2, -2);
      ctx.closePath();
      ctx.fillStyle = linear(ctx, 'sword' + c, -2, 0, 2, 0, [[0, shade(c, 0.5)], [1, shade(c, -0.2)]]);
      ctx.fill();
      ctx.strokeStyle = shade(c, -0.6);
      ctx.stroke();
      ctx.fillStyle = '#c99a2e';
      ctx.fillRect(-6, -3, 12, 3);
      ctx.strokeRect(-6, -3, 12, 3);
      break;
    }
    case 'spear':
    case 'staff':
    case 'scepter': {
      ctx.strokeStyle = shade(w.shaft || '#8a5a2b', -0.5);
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(0, 12);
      ctx.lineTo(0, -34);
      ctx.stroke();
      ctx.strokeStyle = w.shaft || '#8a5a2b';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      if (w.type === 'spear') {
        ctx.beginPath();
        ctx.moveTo(-4, -32);
        ctx.lineTo(0, -44);
        ctx.lineTo(4, -32);
        ctx.closePath();
        ctx.fillStyle = c;
        ctx.fill();
        ctx.lineWidth = lw;
        ctx.strokeStyle = shade(c, -0.6);
        ctx.stroke();
      } else {
        const gem = w.gem || '#9b5de5';
        const glow = radial(ctx, 'staffglow' + gem, 0, -38, 0, 0, -38, 12, [[0, alpha(gem, 0.9)], [1, alpha(gem, 0)]]);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, -38, 12 + Math.sin((r && r.t) || 0) * 1, 0, TAU);
        ctx.fill();
        if (w.type === 'scepter') {
          ctx.fillStyle = '#f4c542';
          star(ctx, 0, -38, 8, 3.5, 6);
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#7a5a12';
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(0, -38, 4.2, 0, TAU);
        ctx.fillStyle = shade(gem, 0.3);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = shade(gem, -0.5);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(-1.4, -39.5, 1.2, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'club':
    case 'fish': {
      if (w.type === 'fish') {
        ctx.save();
        ctx.rotate(-0.2);
        ellipse(ctx, 0, -16, 6, 15);
        ctx.fillStyle = linear(ctx, 'fishw', -6, 0, 6, 0, [[0, '#9fc6d8'], [1, '#5d8aa8']]);
        ctx.fill();
        ctx.strokeStyle = '#2e4b5e';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -30);
        ctx.lineTo(-6, -38);
        ctx.lineTo(6, -38);
        ctx.closePath();
        ctx.fillStyle = '#7aa7bf';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1b1b1b';
        ctx.beginPath();
        ctx.arc(2, -6, 1.4, 0, TAU);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.moveTo(-2, 2);
        ctx.lineTo(-5, -26);
        ctx.quadraticCurveTo(0, -34, 5, -26);
        ctx.lineTo(2, 2);
        ctx.closePath();
        ctx.fillStyle = w.color || '#8a5a2b';
        ctx.fill();
        ctx.strokeStyle = shade(w.color || '#8a5a2b', -0.55);
        ctx.stroke();
      }
      break;
    }
    case 'shield': {
      ctx.rotate(0.6);
      ellipse(ctx, 4, -4, 10, 12);
      ctx.fillStyle = linear(ctx, 'shield' + c, -6, -16, 14, 8, [[0, shade(c, 0.35)], [1, shade(c, -0.25)]]);
      ctx.fill();
      ctx.strokeStyle = shade(c, -0.6);
      ctx.stroke();
      ctx.fillStyle = w.emblem || '#f4d35e';
      // paw print emblem
      ctx.beginPath();
      ctx.arc(4, -2, 3.2, 0, TAU);
      ctx.fill();
      for (const [x, y] of [[0, -8], [4, -9.5], [8, -8]]) {
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'slingshot': {
      ctx.strokeStyle = '#6b3f1d';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(0, -6);
      ctx.lineTo(-5, -14);
      ctx.moveTo(0, -6);
      ctx.lineTo(5, -14);
      ctx.stroke();
      ctx.strokeStyle = '#d64545';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-5, -14);
      ctx.lineTo(0, -10 + ((r && r.throwArm) || 0) * 6);
      ctx.lineTo(5, -14);
      ctx.stroke();
      break;
    }
    case 'yarn': {
      ctx.beginPath();
      ctx.arc(0, -4, 6.5, 0, TAU);
      ctx.fillStyle = w.color || '#e04f6b';
      ctx.fill();
      ctx.strokeStyle = shade(w.color || '#e04f6b', -0.5);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      for (let i = -2; i <= 2; i++) {
        ctx.moveTo(-5, -4 + i * 2.2);
        ctx.quadraticCurveTo(0, -8 + i * 2.2, 5, -4 + i * 2.2);
      }
      ctx.strokeStyle = shade(w.color || '#e04f6b', 0.3);
      ctx.stroke();
      break;
    }
    case 'wrench': {
      ctx.strokeStyle = '#5c6670';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(0, -16);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -19, 5, 0.6, Math.PI * 2 - 0.6 + Math.PI);
      ctx.stroke();
      break;
    }
    case 'bottle': {
      // milk bottle
      ctx.beginPath();
      ctx.moveTo(-5, 4);
      ctx.lineTo(-5, -10);
      ctx.quadraticCurveTo(-5, -14, -2, -16);
      ctx.lineTo(-2, -21);
      ctx.lineTo(2, -21);
      ctx.lineTo(2, -16);
      ctx.quadraticCurveTo(5, -14, 5, -10);
      ctx.lineTo(5, 4);
      ctx.closePath();
      ctx.fillStyle = '#fdfdfd';
      ctx.fill();
      ctx.strokeStyle = '#7d8fa3';
      ctx.stroke();
      ctx.fillStyle = '#4ea3e0';
      ctx.fillRect(-5, -6, 10, 4);
      break;
    }
    case 'pointer': {
      // laser pointer
      ctx.fillStyle = '#2b2f36';
      ctx.fillRect(-2, -14, 4, 16);
      ctx.fillStyle = '#e63946';
      ctx.beginPath();
      ctx.arc(0, -15, 1.8, 0, TAU);
      ctx.fill();
      break;
    }
    case 'ankh': {
      ctx.strokeStyle = '#f4c542';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(0, -12);
      ctx.moveTo(-6, -12);
      ctx.lineTo(6, -12);
      ctx.stroke();
      ellipse(ctx, 0, -18, 3.8, 5.5);
      ctx.stroke();
      break;
    }
    case 'horn': {
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(-3, -12);
      ctx.lineTo(4, -24);
      ctx.lineTo(10, -20);
      ctx.closePath();
      ctx.fillStyle = '#ff5fa2';
      ctx.fill();
      ctx.strokeStyle = '#7a1f49';
      ctx.stroke();
      ctx.fillStyle = '#ffe066';
      ctx.fillRect(-1, -14, 3, 3);
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

// --- the head -------------------------------------------------------------

function drawEar(ctx, s, x, near, lw, earTwitch) {
  ctx.save();
  ctx.translate(x, -18);
  ctx.rotate((near ? 0.25 : -0.32) + earTwitch);
  const type = s.ears;
  let h = 17, w = 10;
  if (type === 'big') { h = 22; w = 12; }
  if (type === 'round') { h = 11; w = 11; }
  if (type === 'tufts') { h = 19; w = 9.5; }
  if (type === 'fold') { h = 9; w = 10; }
  ctx.beginPath();
  if (type === 'round') {
    ctx.arc(0, -4, w, Math.PI, 0);
    ctx.closePath();
  } else if (type === 'fold') {
    ctx.moveTo(-w, 2);
    ctx.quadraticCurveTo(-w, -h, w * 0.4, -h + 2);
    ctx.quadraticCurveTo(w, -h + 6, w * 0.8, 2);
    ctx.closePath();
  } else {
    ctx.moveTo(-w, 2);
    ctx.quadraticCurveTo(-w * 0.5, -h * 0.6, 0, -h);
    ctx.quadraticCurveTo(w * 0.55, -h * 0.55, w, 2);
    ctx.closePath();
  }
  ctx.fillStyle = near ? s.fur : s.furDark;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = s.line;
  ctx.stroke();
  // ear points (siamese, lynx...)
  if (s.pattern.type === 'points' || s.earTips) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = s.earTips || s.pattern.color;
    ctx.fillRect(-w, -h, w * 2, h * 0.55);
    ctx.restore();
  }
  if (type === 'round' && s.earSpot) {
    ctx.fillStyle = s.earSpot;
    ctx.beginPath();
    ctx.arc(0, -6, 4.5, 0, TAU);
    ctx.fill();
  }
  // inner ear with fur wisps
  if (type !== 'fold') {
    ctx.beginPath();
    if (type === 'round') ctx.arc(0, -3, w * 0.55, Math.PI, 0);
    else {
      ctx.moveTo(-w * 0.55, 0);
      ctx.quadraticCurveTo(-w * 0.25, -h * 0.5, 0, -h * 0.72);
      ctx.quadraticCurveTo(w * 0.3, -h * 0.45, w * 0.55, 0);
    }
    ctx.closePath();
    ctx.fillStyle = near ? s.innerEar : shade(s.innerEar, -0.2);
    ctx.fill();
    ctx.strokeStyle = s.furLight;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-w * 0.4, 0);
    ctx.lineTo(-w * 0.05, -h * 0.4);
    ctx.moveTo(0, 0);
    ctx.lineTo(w * 0.1, -h * 0.45);
    ctx.moveTo(w * 0.4, 0);
    ctx.lineTo(w * 0.2, -h * 0.35);
    ctx.stroke();
  }
  if (type === 'tufts') {
    ctx.strokeStyle = '#1d1712';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -h);
    ctx.quadraticCurveTo(2, -h - 6, -1, -h - 10);
    ctx.stroke();
  }
  ctx.restore();
}

function drawEye(ctx, s, x, y, rx, ry, r, near, lookX) {
  // white of the eye
  ellipse(ctx, x, y, rx, ry);
  ctx.fillStyle = '#fffdf6';
  ctx.fill();
  ctx.save();
  ctx.clip();
  // iris with a radial gradient
  const ix = x + lookX * rx * 0.25 + rx * 0.1, iy = y + ry * 0.05;
  ellipse(ctx, ix, iy, rx * 0.82, ry * 0.88);
  ctx.fillStyle = radial(ctx, s.id + 'iris' + (near ? 1 : 0), 0, 0, 0, 0, 0, 1, [[0, shade(s.eyes, 0.45)], [0.6, s.eyes], [1, shade(s.eyes, -0.45)]]);
  ctx.save();
  ctx.translate(ix, iy);
  ctx.scale(rx * 0.82, ry * 0.88);
  ctx.fill();
  ctx.restore();
  // pupil
  if (s.pupil === 'round') ellipse(ctx, ix + 0.5, iy, rx * 0.42, ry * 0.46);
  else ellipse(ctx, ix + 0.5, iy, rx * (r.brow > 0 ? 0.16 : 0.24), ry * 0.72);
  ctx.fillStyle = '#16121a';
  ctx.fill();
  // highlights (two sparkles make the cartoon look alive)
  ctx.fillStyle = '#ffffff';
  ellipse(ctx, ix - rx * 0.25, iy - ry * 0.35, rx * 0.26, ry * 0.2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(ix + rx * 0.3, iy + ry * 0.35, rx * 0.12, 0, TAU);
  ctx.fill();
  // upper lid shadow
  ctx.fillStyle = 'rgba(40,20,40,0.18)';
  ellipse(ctx, x, y - ry * 0.95, rx * 1.2, ry * 0.45);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = '#2a1b22';
  ellipse(ctx, x, y, rx, ry);
  ctx.stroke();
}

function drawHead(ctx, s, r, pose, lw) {
  const t = pose.t || 0;
  const hs = s.head;
  ctx.save();
  ctx.translate(2, -68);
  ctx.rotate(r.head);
  ctx.scale(hs, hs);
  const earTwitch = Math.sin(t * 1.3 + (pose.seed || 0)) > 0.97 ? 0.15 : 0;

  // lion mane behind everything
  if (s.mane) {
    const m = s.mane;
    ctx.save();
    const spikes = 18;
    ctx.beginPath();
    for (let i = 0; i <= spikes * 2; i++) {
      const a = (i / (spikes * 2)) * TAU;
      const rr = i % 2 ? 30 : 40 + Math.sin(t * 2 + i) * 1.2;
      ctx.lineTo(-3 + Math.cos(a) * rr, 4 + Math.sin(a) * rr * 0.95);
    }
    ctx.closePath();
    ctx.fillStyle = radial(ctx, s.id + 'mane', -2, 2, 10, -2, 4, 42, [[0, m.color], [0.75, m.color], [1, m.color2 || shade(m.color, -0.3)]]);
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = shade(m.color2 || m.color, -0.55);
    ctx.stroke();
    // mane strands
    ctx.strokeStyle = shade(m.color, 0.25);
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      ctx.beginPath();
      ctx.moveTo(-3 + Math.cos(a) * 24, 4 + Math.sin(a) * 23);
      ctx.lineTo(-3 + Math.cos(a + 0.12) * 35, 4 + Math.sin(a + 0.12) * 33);
      ctx.stroke();
    }
    ctx.restore();
  }

  // far ear, then the head shape, then the near ear on top
  drawEar(ctx, s, -14, false, lw, 0);
  if (!s.hat || !s.hat.coversEars) drawEar(ctx, s, 10, true, lw, earTwitch + r.ears);

  // head with cheek fluff
  ctx.beginPath();
  const W = 27, H = 23;
  ctx.moveTo(-W, -2);
  ctx.bezierCurveTo(-W, -H - 2, W, -H - 2, W, -2);
  // near cheek fluff (zig-zag)
  ctx.lineTo(W + 3, 6);
  ctx.lineTo(W - 1, 8);
  ctx.lineTo(W + 1, 13);
  ctx.quadraticCurveTo(W - 6, 20, 10, 21);
  ctx.quadraticCurveTo(0, 23, -10, 21);
  ctx.quadraticCurveTo(-W + 5, 20, -W - 1, 13);
  ctx.lineTo(-W + 1, 9);
  ctx.lineTo(-W - 3, 6);
  ctx.closePath();
  ctx.fillStyle = radial(ctx, s.id + 'head', 6, -10, 3, 0, 0, 32, [[0, s.furLight], [0.65, s.fur], [1, s.furDark]]);
  ctx.fill();
  ctx.save();
  ctx.clip();
  headPattern(ctx, s);
  // muzzle area
  ellipse(ctx, 9, 11, 13, 9);
  ctx.fillStyle = s.muzzle;
  ctx.fill();
  if (s.pattern.type === 'points') {
    ctx.fillStyle = alpha(s.pattern.color, 0.85);
    ellipse(ctx, 9, 8, 14, 12);
    ctx.fill();
  }
  ctx.restore();
  ctx.lineWidth = lw;
  ctx.strokeStyle = s.line;
  ctx.stroke();

  if (s.hat && s.hat.coversEars) drawEar(ctx, s, 10, true, lw, earTwitch);

  // fur strands on the forehead
  ctx.strokeStyle = alpha(s.line, 0.35);
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-18, -12);
  ctx.lineTo(-22, -9);
  ctx.moveTo(-20, 2);
  ctx.lineTo(-24, 4);
  ctx.stroke();

  // eyes
  const lookX = pose.lookX || 0;
  const eyeY = -1;
  if (r.dizzy) {
    ctx.strokeStyle = '#2a1b22';
    ctx.lineWidth = 1.6;
    for (const [ex, rr] of [[-5, 5], [14, 6.5]]) {
      ctx.beginPath();
      for (let i = 0; i < 20; i++) {
        const a = i * 0.7 + t * 8;
        const d = (i / 20) * rr;
        ctx.lineTo(ex + Math.cos(a) * d, eyeY + Math.sin(a) * d);
      }
      ctx.stroke();
    }
  } else if (r.blink || pose.closedEyes) {
    ctx.strokeStyle = '#2a1b22';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-9, eyeY);
    ctx.quadraticCurveTo(-5, eyeY + 3, -1, eyeY);
    ctx.moveTo(8, eyeY);
    ctx.quadraticCurveTo(14, eyeY + 3.5, 20, eyeY);
    ctx.stroke();
  } else {
    drawEye(ctx, s, -5, eyeY, 4.6, 6.6, r, false, lookX);
    drawEye(ctx, s, 14, eyeY, 6.2, 7.8, r, true, lookX);
  }
  // brows: angry cats look determined, worried ones lift them
  if (r.brow || s.brows) {
    const b = r.brow || s.brows;
    ctx.strokeStyle = s.browColor || s.line;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (b > 0) {
      ctx.moveTo(-10, -11);
      ctx.lineTo(-1, -8);
      ctx.moveTo(8, -9);
      ctx.lineTo(19, -13);
    } else {
      ctx.moveTo(-10, -9);
      ctx.lineTo(-1, -12);
      ctx.moveTo(8, -13);
      ctx.lineTo(19, -10);
    }
    ctx.stroke();
  }
  // cheetah tear marks
  if (s.tearMarks) {
    ctx.strokeStyle = '#1d1712';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(10, 6);
    ctx.quadraticCurveTo(9, 12, 6, 16);
    ctx.stroke();
  }

  // nose
  ctx.beginPath();
  ctx.moveTo(14, 7);
  ctx.lineTo(21, 7);
  ctx.quadraticCurveTo(18, 12, 17.5, 12);
  ctx.quadraticCurveTo(17, 12, 14, 7);
  ctx.fillStyle = s.nose;
  ctx.fill();
  ctx.strokeStyle = shade(s.nose, -0.5);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ellipse(ctx, 16.5, 8, 1.6, 0.9);
  ctx.fill();

  // mouth
  ctx.strokeStyle = '#2a1b22';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  const m = r.mouth;
  if (m === 'open' || m === 'roar') {
    const big = m === 'roar' ? 1.6 : 1;
    ctx.beginPath();
    ctx.moveTo(11, 13);
    ctx.quadraticCurveTo(17.5, 13 + 12 * big, 24, 13);
    ctx.closePath();
    ctx.fillStyle = '#5a1a2a';
    ctx.fill();
    ctx.stroke();
    // tongue
    ctx.beginPath();
    ctx.ellipse(17.5, 13 + 7 * big, 3.5 * big, 2.4 * big, 0, 0, TAU);
    ctx.fillStyle = '#ff7d93';
    ctx.fill();
    // fangs
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(13, 13.3);
    ctx.lineTo(14.2, 16.5 * (big > 1 ? 1.15 : 1));
    ctx.lineTo(15.4, 13.3);
    ctx.moveTo(20, 13.3);
    ctx.lineTo(21.2, 16.5 * (big > 1 ? 1.15 : 1));
    ctx.lineTo(22.4, 13.3);
    ctx.fill();
  } else if (m === 'smile') {
    ctx.beginPath();
    ctx.moveTo(12, 13);
    ctx.quadraticCurveTo(15, 18, 17.5, 13);
    ctx.quadraticCurveTo(20, 18, 23, 13);
    ctx.stroke();
  } else if (m === 'wobble') {
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) ctx.lineTo(12 + i * 1.4, 15 + Math.sin(i * 1.6 + t * 10) * 1.2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(17.5, 12);
    ctx.lineTo(17.5, 14);
    ctx.moveTo(13, 14);
    ctx.quadraticCurveTo(15, 16, 17.5, 14);
    ctx.quadraticCurveTo(20, 16, 22, 14);
    ctx.stroke();
  }
  // whiskers
  if (s.whiskers !== false) {
    ctx.strokeStyle = s.whiskerColor || 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 0.9;
    const wv = Math.sin(t * 3) * 0.6;
    ctx.beginPath();
    for (const [dy, len] of [[-1, 15], [2, 16], [5, 14]]) {
      ctx.moveTo(23, 10 + dy * 0.4);
      ctx.quadraticCurveTo(31, 9 + dy + wv, 23 + len, 8 + dy * 1.8 + wv);
      ctx.moveTo(6, 11 + dy * 0.4);
      ctx.quadraticCurveTo(-1, 10 + dy, 6 - len * 0.6, 9 + dy * 1.8);
    }
    ctx.stroke();
  }
  // face accessories
  const f = s.face || {};
  if (f.blush) {
    ctx.fillStyle = 'rgba(255,120,150,0.35)';
    ellipse(ctx, 22, 6, 4, 2.4);
    ctx.fill();
    ellipse(ctx, -4, 7, 3, 2);
    ctx.fill();
  }
  if (f.eyepatch) {
    ctx.fillStyle = '#1b1b1b';
    ellipse(ctx, 14, -1, 7.5, 8.5);
    ctx.fill();
    ctx.strokeStyle = '#1b1b1b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-24, -12);
    ctx.lineTo(8, -4);
    ctx.moveTo(20, -6);
    ctx.lineTo(27, -9);
    ctx.stroke();
  }
  if (f.scar) {
    ctx.strokeStyle = '#8b3a3a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-10, -12);
    ctx.lineTo(-2, 6);
    ctx.moveTo(-8, -6);
    ctx.lineTo(-4, -7);
    ctx.moveTo(-6, 0);
    ctx.lineTo(-2, -1);
    ctx.stroke();
  }
  if (f.monocle) {
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(14, -1, 9, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = 'rgba(200,230,255,0.2)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14, 8);
    ctx.quadraticCurveTo(18, 22, 10, 28);
    ctx.stroke();
  }
  if (f.glasses) {
    ctx.strokeStyle = f.glasses;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(14, -1, 8, 0, TAU);
    ctx.moveTo(-0.5, -1);
    ctx.arc(-5, -1, 6, 0, TAU);
    ctx.moveTo(1, -2);
    ctx.lineTo(6, -2);
    ctx.stroke();
  }
  if (f.sunglasses) {
    ctx.fillStyle = '#121418';
    ctx.beginPath();
    ctx.moveTo(-12, -6);
    ctx.lineTo(24, -7);
    ctx.lineTo(22, 3);
    ctx.quadraticCurveTo(14, 7, 8, 1);
    ctx.lineTo(3, 1);
    ctx.quadraticCurveTo(-4, 6, -10, 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(12, -5, 6, 1.6);
  }
  if (f.mustache) {
    ctx.fillStyle = f.mustache;
    ctx.beginPath();
    ctx.moveTo(17, 12);
    ctx.quadraticCurveTo(26, 10, 31, 6);
    ctx.quadraticCurveTo(28, 15, 17, 14);
    ctx.quadraticCurveTo(8, 15, 5, 7);
    ctx.quadraticCurveTo(9, 11, 17, 12);
    ctx.fill();
  }
  if (f.mask) {
    // luchador mask over the eyes
    ctx.save();
    ctx.fillStyle = f.mask;
    ctx.beginPath();
    ctx.moveTo(-24, -10);
    ctx.quadraticCurveTo(5, -18, 26, -9);
    ctx.lineTo(26, 5);
    ctx.quadraticCurveTo(16, 9, 8, 4);
    ctx.quadraticCurveTo(-4, 9, -24, 4);
    ctx.closePath();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fill();
    ctx.strokeStyle = f.maskTrim || '#ffd23f';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
    drawEye(ctx, s, -5, eyeY, 4.2, 5.6, r, false, lookX);
    drawEye(ctx, s, 14, eyeY, 5.6, 6.8, r, true, lookX);
  }
  if (s.hat) drawHat(ctx, s, s.hat, lw, t);
  ctx.restore();
}

// mummy wrappings: overlapping slanted strips with frayed edges
function wraps(ctx, p, y0, y1, w) {
  ctx.save();
  for (let y = y0, i = 0; y < y1; y += 6.5, i++) {
    const tilt = i % 2 ? 4 : -4;
    ctx.beginPath();
    ctx.moveTo(-w, y - tilt);
    ctx.lineTo(w, y + tilt);
    ctx.lineTo(w, y + tilt + 4.6);
    ctx.lineTo(-w, y - tilt + 4.6);
    ctx.closePath();
    ctx.fillStyle = i % 3 ? p.color : shade(p.color, 0.25);
    ctx.fill();
    ctx.strokeStyle = shade(p.color, -0.35);
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }
  ctx.restore();
}

function headPattern(ctx, s) {
  const p = s.pattern;
  if (!p || p.type === 'none' || p.type === 'socks') return;
  if (p.type === 'bandage') {
    wraps(ctx, p, -30, 0, 34);
    return;
  }
  ctx.fillStyle = p.color;
  ctx.strokeStyle = p.color;
  ctx.lineCap = 'round';
  if (p.type === 'tabby') {
    // the classic "M" on the forehead
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-4, -10);
    ctx.lineTo(0, -19);
    ctx.lineTo(4, -12);
    ctx.lineTo(8, -20);
    ctx.lineTo(12, -11);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-24, -4);
    ctx.lineTo(-14, -2);
    ctx.moveTo(-25, 3);
    ctx.lineTo(-15, 3);
    ctx.moveTo(26, 2);
    ctx.lineTo(22, 2);
    ctx.stroke();
  } else if (p.type === 'stripes') {
    ctx.lineWidth = 2.8;
    for (const [x1, y1, x2, y2] of [[2, -22, 3, -13], [-6, -21, -4, -12], [10, -21, 9, -13], [-26, -6, -16, -4], [-26, 2, -17, 3], [27, -2, 22, 0], [27, 6, 23, 6]]) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  } else if (p.type === 'spots' || p.type === 'rosettes') {
    for (const [x, y, rr] of [[-12, -14, 1.8], [-4, -18, 1.6], [4, -16, 1.5], [12, -18, 1.5], [-20, -6, 1.8], [-18, 4, 1.6], [24, -8, 1.4]]) {
      ellipse(ctx, x, y, rr, rr * 1.1);
      ctx.fill();
    }
  } else if (p.type === 'calico') {
    ctx.fillStyle = p.color;
    ellipse(ctx, -14, -12, 13, 11, 0.4);
    ctx.fill();
    ctx.fillStyle = p.color2;
    ellipse(ctx, 16, -16, 10, 8, -0.3);
    ctx.fill();
  } else if (p.type === 'tux') {
    ctx.fillStyle = '#fbf7f0';
    ctx.beginPath();
    ctx.moveTo(8, -8);
    ctx.lineTo(18, 30);
    ctx.lineTo(-2, 30);
    ctx.closePath();
    ctx.fill();
  }
}

function drawHat(ctx, s, h, lw, t) {
  const c = h.color || '#c0392b';
  const trim = h.trim || shade(c, -0.3);
  ctx.save();
  ctx.lineWidth = lw;
  ctx.strokeStyle = shade(c, -0.6);
  ctx.lineJoin = 'round';
  switch (h.type) {
    case 'helmet': {
      ctx.beginPath();
      ctx.arc(0, -6, 27, Math.PI * 1.02, Math.PI * 1.98);
      ctx.lineTo(28, -2);
      ctx.lineTo(-28, -2);
      ctx.closePath();
      ctx.fillStyle = linear(ctx, 'helm' + c, 0, -32, 0, -2, [[0, shade(c, 0.45)], [1, shade(c, -0.25)]]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = trim;
      ctx.fillRect(-28, -6, 56, 5);
      ctx.strokeRect(-28, -6, 56, 5);
      if (h.plume) {
        ctx.fillStyle = h.plume;
        ctx.beginPath();
        ctx.moveTo(-2, -32);
        ctx.quadraticCurveTo(-26, -52 + Math.sin(t * 3) * 2, -30, -24);
        ctx.quadraticCurveTo(-18, -38, 2, -30);
        ctx.fill();
        ctx.strokeStyle = shade(h.plume, -0.5);
        ctx.stroke();
      }
      if (h.horns) {
        ctx.fillStyle = '#f3e9d2';
        for (const sx of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * 20, -18);
          ctx.quadraticCurveTo(sx * 38, -24, sx * 36, -42);
          ctx.quadraticCurveTo(sx * 30, -28, sx * 14, -24);
          ctx.fill();
          ctx.stroke();
        }
      }
      // shine
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ellipse(ctx, 8, -24, 7, 3, -0.3);
      ctx.fill();
      break;
    }
    case 'wizard': {
      ctx.beginPath();
      ctx.moveTo(-26, -12);
      ctx.quadraticCurveTo(-6, -24, 2, -60);
      ctx.quadraticCurveTo(14 + Math.sin(t * 2) * 3, -54, 22, -64);
      ctx.quadraticCurveTo(12, -30, 26, -12);
      ctx.closePath();
      ctx.fillStyle = linear(ctx, 'wiz' + c, -20, -60, 20, -10, [[0, shade(c, 0.25)], [1, shade(c, -0.3)]]);
      ctx.fill();
      ctx.stroke();
      ellipse(ctx, 0, -12, 33, 6);
      ctx.fillStyle = shade(c, -0.1);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = h.trim || '#f4d35e';
      star(ctx, 6, -32, 5, 2.2, 5);
      ctx.fill();
      star(ctx, -6, -22, 3, 1.3, 5);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(12, -46, 1.8, 0, TAU);
      ctx.fill();
      break;
    }
    case 'crown': {
      ctx.beginPath();
      ctx.moveTo(-18, -14);
      ctx.lineTo(-20, -36);
      ctx.lineTo(-10, -26);
      ctx.lineTo(0, -42);
      ctx.lineTo(10, -26);
      ctx.lineTo(20, -36);
      ctx.lineTo(18, -14);
      ctx.closePath();
      ctx.fillStyle = linear(ctx, 'crown', 0, -42, 0, -14, [[0, '#fff2a8'], [0.5, '#f4c542'], [1, '#b8860b']]);
      ctx.fill();
      ctx.strokeStyle = '#6b4a05';
      ctx.stroke();
      for (const [x, y, col] of [[-10, -19, '#e63946'], [0, -20, '#4361ee'], [10, -19, '#2a9d8f'], [0, -40, '#e63946']]) {
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, TAU);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ctx.arc(x - 0.8, y - 0.8, 0.8, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'headband': {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-27, -10);
      ctx.quadraticCurveTo(0, -18, 27, -10);
      ctx.lineTo(27, -4);
      ctx.quadraticCurveTo(0, -12, -27, -4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // flapping ties
      ctx.beginPath();
      ctx.moveTo(-26, -7);
      ctx.quadraticCurveTo(-36, -10 + Math.sin(t * 9) * 3, -44, -4 + Math.sin(t * 9 + 1) * 4);
      ctx.lineTo(-42, 0 + Math.sin(t * 9 + 1) * 4);
      ctx.quadraticCurveTo(-34, -4, -26, -4);
      ctx.fill();
      ctx.stroke();
      if (h.emblem) {
        ctx.fillStyle = h.emblem;
        ctx.beginPath();
        ctx.arc(4, -10, 3.4, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'nemes': {
      // pharaoh head-cloth with stripes
      ctx.beginPath();
      ctx.moveTo(-28, 14);
      ctx.lineTo(-30, -8);
      ctx.quadraticCurveTo(-26, -30, 0, -30);
      ctx.quadraticCurveTo(26, -30, 28, -8);
      ctx.lineTo(26, 4);
      ctx.lineTo(20, -8);
      ctx.lineTo(-18, -8);
      ctx.lineTo(-20, 16);
      ctx.closePath();
      ctx.fillStyle = '#f4c542';
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = h.color || '#1f5fa8';
      ctx.lineWidth = 3;
      for (let i = -32; i < 30; i += 7) {
        ctx.beginPath();
        ctx.moveTo(i, -34);
        ctx.quadraticCurveTo(i + 2, -10, i - 4, 20);
        ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = '#6b4a05';
      ctx.lineWidth = lw;
      ctx.stroke();
      // cobra / scarab
      ctx.fillStyle = '#f4c542';
      ellipse(ctx, 4, -27, 3.5, 5);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'bandana':
    case 'pirate': {
      ctx.beginPath();
      ctx.moveTo(-27, -6);
      ctx.quadraticCurveTo(-24, -28, 2, -28);
      ctx.quadraticCurveTo(26, -28, 27, -8);
      ctx.closePath();
      ctx.fillStyle = c;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      for (const [x, y] of [[-12, -18], [0, -22], [12, -17], [-4, -12]]) {
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, TAU);
        ctx.fill();
      }
      if (h.type === 'pirate') {
        ctx.fillStyle = '#1d1d24';
        ctx.beginPath();
        ctx.moveTo(-34, -10);
        ctx.quadraticCurveTo(0, -48, 34, -10);
        ctx.quadraticCurveTo(0, -22, -34, -10);
        ctx.fill();
        ctx.strokeStyle = '#000';
        ctx.stroke();
        ctx.fillStyle = '#f5f5f5';
        ctx.beginPath();
        ctx.arc(0, -26, 3.5, 0, TAU);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(-24, -8);
        ctx.lineTo(-36, -2 + Math.sin(t * 7) * 2);
        ctx.lineTo(-30, 4);
        ctx.closePath();
        ctx.fillStyle = c;
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'tophat': {
      ellipse(ctx, 0, -16, 26, 5);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.rect(-15, -46, 30, 30);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = trim;
      ctx.fillRect(-15, -24, 30, 5);
      break;
    }
    case 'chef': {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#9aa5b1';
      for (const [x, y, rr] of [[-10, -32, 10], [4, -38, 12], [14, -28, 9]]) {
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillRect(-16, -26, 32, 12);
      ctx.strokeRect(-16, -26, 32, 12);
      break;
    }
    case 'beret':
    case 'party': {
      if (h.type === 'party') {
        ctx.beginPath();
        ctx.moveTo(-12, -18);
        ctx.lineTo(4, -54);
        ctx.lineTo(16, -18);
        ctx.closePath();
        ctx.fillStyle = c;
        ctx.fill();
        ctx.stroke();
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = trim;
        ctx.lineWidth = 3;
        for (let i = 0; i < 5; i++) {
          ctx.beginPath();
          ctx.moveTo(-14, -20 - i * 9);
          ctx.lineTo(20, -28 - i * 9);
          ctx.stroke();
        }
        ctx.restore();
        ctx.fillStyle = '#ffe066';
        ctx.beginPath();
        ctx.arc(4, -55, 4, 0, TAU);
        ctx.fill();
      } else {
        ellipse(ctx, -2, -18, 26, 9, -0.12);
        ctx.fillStyle = c;
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-2, -27);
        ctx.lineTo(0, -32);
        ctx.stroke();
      }
      break;
    }
    case 'hood': {
      ctx.beginPath();
      ctx.moveTo(-30, 18);
      ctx.quadraticCurveTo(-36, -34, 0, -34);
      ctx.quadraticCurveTo(34, -34, 30, 0);
      ctx.lineTo(24, -6);
      ctx.quadraticCurveTo(0, -24, -22, -6);
      ctx.lineTo(-24, 18);
      ctx.closePath();
      ctx.fillStyle = c;
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'goggles': {
      ctx.fillStyle = '#5c4033';
      ctx.fillRect(-27, -16, 54, 5);
      for (const x of [-4, 12]) {
        ctx.beginPath();
        ctx.arc(x, -16, 6.5, 0, TAU);
        ctx.fillStyle = '#b08d57';
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, -16, 4.3, 0, TAU);
        ctx.fillStyle = h.lens || '#7fdbff';
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.beginPath();
        ctx.arc(x - 1.5, -17.5, 1.3, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'sweatband': {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-27, -12);
      ctx.quadraticCurveTo(0, -20, 27, -12);
      ctx.lineTo(27, -5);
      ctx.quadraticCurveTo(0, -13, -27, -5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = trim;
      ctx.fillRect(-27, -10, 54, 1.6);
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

// --- extras ---------------------------------------------------------------

function drawCape(ctx, s, r, pose, lw) {
  const c = s.cape;
  const t = pose.t || 0;
  const flap = Math.sin(t * 3) * 3 + (pose.action === 'walk' || pose.action === 'run' ? 6 : 0);
  ctx.beginPath();
  ctx.moveTo(-6, -56);
  ctx.quadraticCurveTo(-24 - flap, -34, -28 - flap * 1.4, -8);
  ctx.lineTo(-20 - flap, -4);
  ctx.lineTo(-12 - flap * 0.6, -9);
  ctx.lineTo(-4, -4);
  ctx.quadraticCurveTo(0, -30, 10, -56);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, 'cape' + c.color, -24, -50, 6, -4, [[0, shade(c.color, 0.15)], [1, shade(c.color, -0.35)]]);
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = shade(c.color, -0.6);
  ctx.stroke();
  if (c.trim) {
    ctx.strokeStyle = c.trim;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-28 - flap * 1.4, -8);
    ctx.lineTo(-20 - flap, -4);
    ctx.lineTo(-12 - flap * 0.6, -9);
    ctx.lineTo(-4, -4);
    ctx.stroke();
  }
}

function drawBalloon(ctx, s, pose) {
  const t = pose.t || 0;
  const sway = Math.sin(t * 1.6) * 4;
  const c = s.balloon;
  ctx.strokeStyle = '#555';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(6, -54);
  ctx.quadraticCurveTo(10 + sway, -80, 6 + sway, -112);
  ctx.stroke();
  ctx.save();
  ctx.translate(6 + sway, -128);
  ctx.rotate(sway * 0.02);
  ellipse(ctx, 0, 0, 15, 18);
  ctx.fillStyle = radial(ctx, 'balloon' + c, -5, -7, 1, 0, 0, 19, [[0, shade(c, 0.55)], [0.5, c], [1, shade(c, -0.35)]]);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = shade(c, -0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-3, 18);
  ctx.lineTo(3, 18);
  ctx.lineTo(0, 22);
  ctx.closePath();
  ctx.fillStyle = c;
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ellipse(ctx, -6, -8, 3, 5, 0.5);
  ctx.fill();
  ctx.restore();
}

function drawBackpack(ctx, s, lw) {
  const b = s.backpack;
  ctx.save();
  ctx.translate(-18 * s.body, -42);
  if (b.type === 'jetpack' || b.type === 'tank') {
    ctx.fillStyle = linear(ctx, 'tank', -6, 0, 6, 0, [[0, '#8d99ae'], [0.5, '#dfe6ee'], [1, '#6c7a89']]);
    ctx.beginPath();
    ctx.rect(-7, -8, 12, 24);
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#2b2d42';
    ctx.stroke();
    ctx.fillStyle = b.color || '#e63946';
    ctx.fillRect(-7, -2, 12, 4);
  } else {
    // mortar tube / sack
    ctx.fillStyle = b.color || '#8a5a2b';
    ellipse(ctx, -2, 4, 9, 13);
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = shade(b.color || '#8a5a2b', -0.6);
    ctx.stroke();
  }
  ctx.restore();
}

// --- main entry ---------------------------------------------------------------

/**
 * Draw a cat. The context must already be translated to the cat's feet and
 * scaled; pose.facing (-1 or 1) mirrors it.
 */
export function drawCat(ctx, spec, pose = {}) {
  const s = prepare(spec);
  const r = rig(pose);
  r.t = pose.t || 0;
  const lw = (pose.lineWidth || 2.2) / (s.size || 1);
  ctx.save();
  if (s.size && s.size !== 1) ctx.scale(s.size, s.size);
  if (pose.facing === -1) ctx.scale(-1, 1);
  ctx.translate(0, -r.jump);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (s.balloon) drawBalloon(ctx, s, pose);

  // whole-body lean and breathing squash pivot at the feet
  ctx.rotate(r.lean);
  ctx.scale(1 / Math.sqrt(r.squash), r.squash);

  if (s.cape) {
    ctx.save();
    ctx.translate(0, r.bob);
    drawCape(ctx, s, r, pose, lw);
    ctx.restore();
  }
  if (s.tail !== 'none') {
    ctx.save();
    ctx.translate(0, r.bob * 0.5);
    drawTail(ctx, s, r, pose, lw);
    ctx.restore();
  }
  // far limbs
  drawLeg(ctx, s, r.legB, -5 * s.body, true, lw);
  ctx.save();
  ctx.translate(0, r.bob);
  if (s.backpack) drawBackpack(ctx, s, lw);
  drawArm(ctx, s, r.armB, true, lw, !!(s.weapon && s.weapon.offHand), r);
  ctx.restore();
  // near leg, body, head, near arm
  drawLeg(ctx, s, r.legA, 6 * s.body, false, lw);
  ctx.save();
  ctx.translate(0, r.bob);
  drawTorso(ctx, s, r, lw);
  // a raised arm (casting, cheering, striking) is drawn over the head,
  // a lowered one under the chin
  const raised = Math.abs(r.armA) > 1.25;
  const holding = !!(s.weapon && !s.weapon.offHand);
  if (!raised) drawArm(ctx, s, r.armA, false, lw, false, r);
  ctx.save();
  ctx.translate(0, r.bob * 0.3);
  drawHead(ctx, s, r, pose, lw);
  ctx.restore();
  if (raised) drawArm(ctx, s, r.armA, false, lw, holding, r);
  else if (holding) {
    // the weapon stays in front of the face; redraw the paw over its grip
    const h = armHand(s, r.armA);
    drawWeapon(ctx, s, h.hx, h.hy, r.armA, lw, r);
    ctx.beginPath();
    ctx.arc(h.hx, h.hy, 4.8, 0, TAU);
    const pawCol = s.outfit && s.outfit.gloves ? s.outfit.gloves : s.pattern.type === 'socks' || s.pattern.type === 'tux' ? '#fbf7f0' : s.fur;
    ctx.fillStyle = pawCol;
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = s.line;
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

/** Where the cat's "hand" (throwing point) roughly is, in model units. */
export function handPoint(spec) {
  const s = prepare(spec);
  const k = s.size || 1;
  return { x: 18 * k, y: -62 * k };
}

/** A white flash overlay or ghost-like death: draw the cat fading upward with a halo. */
export function drawGhost(ctx, spec, t) {
  const s = prepare(spec);
  ctx.save();
  ctx.globalAlpha = Math.max(0, 1 - t) * 0.75;
  ctx.translate(Math.sin(t * 9) * 6, -t * 70);
  // halo
  ctx.strokeStyle = '#ffe066';
  ctx.lineWidth = 3;
  ellipse(ctx, 2 * (s.size || 1), -102 * (s.size || 1) * s.head, 14, 4);
  ctx.stroke();
  ctx.scale(s.size || 1, s.size || 1);
  // wings
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx * 4, -48);
    ctx.quadraticCurveTo(sx * 30, -70 + Math.sin(t * 30) * 6, sx * 34, -44);
    ctx.quadraticCurveTo(sx * 20, -46, sx * 4, -40);
    ctx.fill();
  }
  ctx.restore();
}
