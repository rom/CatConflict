// Level backgrounds: the ground of each world, the road, scenery props and
// the castle the cats defend. A background is painted once per level (and
// per screen size) into an offscreen canvas; only small animated details
// are drawn every frame.

import { W, H } from '../config.js';
import { shade, alpha, ellipse, roundRect, radial, linear, hash, star } from './paint.js';
import { rng } from '../rng.js';
import { t as tr } from '../i18n.js';

export const THEMES = {
  1: { ground: '#7cb85a', ground2: '#5f9c45', road: '#c9a46c', roadEdge: '#8a6a3c', roadDetail: '#b08a52', sky: '#a8dcff' },
  2: { ground: '#d9c49a', ground2: '#c4ab7c', road: '#8a6a4a', roadEdge: '#5a4128', roadDetail: '#6e5236', sky: '#9fd3f5' },
  3: { ground: '#f0cf8a', ground2: '#e0b868', road: '#d9b27a', roadEdge: '#a8834e', roadDetail: '#c49c62', sky: '#ffd9a0' },
  4: { ground: '#d8b45a', ground2: '#c49a3e', road: '#b9673a', roadEdge: '#7a3e1e', roadDetail: '#a35530', sky: '#ffc98a' },
};

// --- ground --------------------------------------------------------------------

function ground(ctx, lv) {
  const th = THEMES[lv.world];
  const r = rng(lv.seed * 3);
  ctx.fillStyle = linear(ctx, 'ground' + lv.world, 0, 0, 0, H, [[0, shade(th.ground, 0.08)], [1, shade(th.ground, -0.08)]]);
  ctx.fillRect(0, 0, W, H);
  // big soft patches
  for (let i = 0; i < 40; i++) {
    const x = r() * W, y = r() * H, rr = 60 + r() * 160;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
    const c = r() < 0.5 ? th.ground2 : shade(th.ground, 0.12);
    g.addColorStop(0, alpha(c, 0.5));
    g.addColorStop(1, alpha(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  if (lv.world === 1 || lv.world === 4) {
    // grass blades
    for (let i = 0; i < 2600; i++) {
      const x = r() * W, y = r() * H;
      const h = 4 + r() * 7;
      ctx.strokeStyle = r() < 0.5 ? shade(th.ground, -0.22) : shade(th.ground, 0.2);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 1, y - h * 0.6, x + (r() - 0.5) * 4, y - h);
      ctx.stroke();
    }
    if (lv.world === 1) {
      // tiny flowers in the lawn
      for (let i = 0; i < 90; i++) {
        const x = r() * W, y = r() * H;
        ctx.fillStyle = r.pick(['#fff', '#ffe066', '#ff8fab', '#c9b6ff']);
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(x + Math.cos(a) * 2.2, y + Math.sin(a) * 2.2, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#f4a300';
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (lv.world === 2) {
    // boardwalk planks under everything, with nails and knots
    for (let y = 0; y < H; y += 34) {
      let x = (y / 34) % 2 ? -60 : 0;
      while (x < W) {
        const len = 140 + r() * 120;
        const c = shade(th.ground, (r() - 0.5) * 0.12);
        ctx.fillStyle = c;
        ctx.fillRect(x, y, len, 33);
        ctx.strokeStyle = shade(th.ground, -0.35);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, len - 1, 32);
        ctx.strokeStyle = alpha(shade(th.ground, -0.3), 0.35);
        ctx.lineWidth = 1;
        for (let k = 0; k < 3; k++) {
          ctx.beginPath();
          const yy = y + 6 + r() * 22;
          ctx.moveTo(x + 4, yy);
          ctx.bezierCurveTo(x + len * 0.3, yy + (r() - 0.5) * 6, x + len * 0.6, yy + (r() - 0.5) * 6, x + len - 4, yy);
          ctx.stroke();
        }
        ctx.fillStyle = '#5a4a3a';
        for (const nx of [x + 6, x + len - 6]) for (const ny of [y + 7, y + 26]) { ctx.beginPath(); ctx.arc(nx, ny, 1.5, 0, Math.PI * 2); ctx.fill(); }
        x += len;
      }
    }
    // water at the top and bottom edges
    for (const [y0, y1] of [[0, 70], [H - 26, H]]) {
      ctx.fillStyle = linear(ctx, 'sea' + y0, 0, y0, 0, y1, [[0, '#3aa0d8'], [1, '#1f6fa8']]);
      ctx.fillRect(0, y0, W, y1 - y0);
    }
  } else if (lv.world === 3) {
    // wind ripples in the sand
    ctx.strokeStyle = alpha(shade(th.ground, -0.25), 0.4);
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 320; i++) {
      const x = r() * W, y = r() * H, l = 20 + r() * 50;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + l / 2, y - 5, x + l, y);
      ctx.stroke();
    }
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = alpha(shade(th.ground, r() < 0.5 ? -0.3 : 0.3), 0.5);
      ctx.fillRect(r() * W, r() * H, 2, 2);
    }
  }
  if (lv.world === 4) {
    // dry cracks
    ctx.strokeStyle = alpha(shade(th.ground, -0.4), 0.3);
    ctx.lineWidth = 1;
    for (let i = 0; i < 60; i++) {
      let x = r() * W, y = r() * H;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 30; y += (r() - 0.5) * 30; ctx.lineTo(x, y); }
      ctx.stroke();
    }
  }
}

// --- roads -----------------------------------------------------------------------

function roadPath(ctx, road) {
  ctx.beginPath();
  const p = road.points;
  ctx.moveTo(p[0].x, p[0].y);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i].x, p[i].y);
  ctx.lineTo(p[p.length - 1].x, p[p.length - 1].y);
}

function roads(ctx, lv) {
  const th = THEMES[lv.world];
  const r = rng(lv.seed * 5);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // shadow, edge, body
  for (const road of lv.roads) {
    roadPath(ctx, road);
    ctx.strokeStyle = 'rgba(40,20,10,0.25)';
    ctx.lineWidth = 98;
    ctx.stroke();
  }
  for (const road of lv.roads) {
    roadPath(ctx, road);
    ctx.strokeStyle = th.roadEdge;
    ctx.lineWidth = 88;
    ctx.stroke();
  }
  for (const road of lv.roads) {
    roadPath(ctx, road);
    ctx.strokeStyle = th.road;
    ctx.lineWidth = 76;
    ctx.stroke();
  }
  // surface detail along the road
  for (const road of lv.roads) {
    const pts = road.points;
    for (let i = 0; i < pts.length; i += lv.world === 2 ? 4 : 3) {
      const q = pts[i];
      const nx = Math.cos(q.a + Math.PI / 2), ny = Math.sin(q.a + Math.PI / 2);
      if (lv.world === 2) {
        // planks across the road
        ctx.strokeStyle = (i / 4) % 2 ? shade(th.road, -0.15) : shade(th.road, 0.08);
        ctx.lineWidth = 15;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(q.x + nx * 36, q.y + ny * 36);
        ctx.lineTo(q.x - nx * 36, q.y - ny * 36);
        ctx.stroke();
        ctx.fillStyle = '#3a2a1a';
        ctx.beginPath();
        ctx.arc(q.x + nx * 30, q.y + ny * 30, 1.4, 0, Math.PI * 2);
        ctx.arc(q.x - nx * 30, q.y - ny * 30, 1.4, 0, Math.PI * 2);
        ctx.fill();
      } else if (lv.world === 3) {
        if (i % 6) continue;
        // paving slabs
        for (let s = -1; s <= 1; s++) {
          const ox = q.x + nx * s * 22 + (r() - 0.5) * 3, oy = q.y + ny * s * 22;
          ctx.save();
          ctx.translate(ox, oy);
          ctx.rotate(q.a);
          roundRect(ctx, -10, -10, 20, 20, 3);
          ctx.fillStyle = shade(th.road, (r() - 0.5) * 0.15);
          ctx.fill();
          ctx.strokeStyle = shade(th.road, -0.3);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }
      } else {
        // pebbles and ruts
        if (r() < 0.55) {
          const o = (r() - 0.5) * 62;
          ctx.fillStyle = shade(th.road, r() < 0.5 ? -0.18 : 0.18);
          ellipse(ctx, q.x + nx * o, q.y + ny * o, 2 + r() * 3, 1.5 + r() * 2, r() * 3);
          ctx.fill();
        }
        if (i % 9 === 0) {
          ctx.strokeStyle = alpha(th.roadEdge, 0.25);
          ctx.lineWidth = 3;
          for (const o of [-16, 16]) {
            ctx.beginPath();
            ctx.moveTo(q.x + nx * o, q.y + ny * o);
            const q2 = pts[Math.min(pts.length - 1, i + 6)];
            ctx.lineTo(q2.x + Math.cos(q2.a + Math.PI / 2) * o, q2.y + Math.sin(q2.a + Math.PI / 2) * o);
            ctx.stroke();
          }
        }
      }
    }
    ctx.lineCap = 'round';
  }
  // grass tufts / stones along the edges
  for (const road of lv.roads) {
    const pts = road.points;
    for (let i = 0; i < pts.length; i += 7) {
      const q = pts[i];
      for (const s of [-1, 1]) {
        if (r() < 0.4) continue;
        const nx = Math.cos(q.a + Math.PI / 2) * s, ny = Math.sin(q.a + Math.PI / 2) * s;
        const x = q.x + nx * (43 + r() * 4), y = q.y + ny * (43 + r() * 4);
        if (lv.world === 1 || lv.world === 4) {
          ctx.strokeStyle = shade(THEMES[lv.world].ground, -0.25);
          ctx.lineWidth = 1.6;
          for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            ctx.moveTo(x + k * 2 - 3, y);
            ctx.lineTo(x + k * 3 - 6 + r() * 2, y - 6 - r() * 5);
            ctx.stroke();
          }
        } else {
          ctx.fillStyle = shade(th.roadEdge, (r() - 0.5) * 0.3);
          ellipse(ctx, x, y, 4 + r() * 4, 3 + r() * 2);
          ctx.fill();
        }
      }
    }
  }
  // the entrance: a scrappy gang sign where the invaders come in
  for (const road of lv.roads) {
    const p = road.points.find((q) => q.x > 20) || road.points[0];
    signpost(ctx, Math.max(40, p.x + 20), p.y - 62, tr('sign.pride'), '#7a2e1a');
  }
}

function signpost(ctx, x, y, text, col) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#6b4a2a';
  ctx.fillRect(-2.5, 0, 5, 26);
  roundRect(ctx, -30, -14, 60, 20, 4);
  ctx.fillStyle = '#e8d2a6';
  ctx.fill();
  ctx.strokeStyle = '#5a3a1a';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.font = '12px "Lilita One", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, -4, 54);
  ctx.restore();
}

// --- props -----------------------------------------------------------------------

function trunk(ctx, x, y, w, h, col) {
  ctx.fillStyle = linear(ctx, 'trunk' + col, x - w, 0, x + w, 0, [[0, shade(col, 0.15)], [1, shade(col, -0.3)]]);
  ctx.beginPath();
  ctx.moveTo(x - w, y);
  ctx.quadraticCurveTo(x - w * 0.6, y - h * 0.5, x - w * 0.5, y - h);
  ctx.lineTo(x + w * 0.5, y - h);
  ctx.quadraticCurveTo(x + w * 0.6, y - h * 0.5, x + w, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = shade(col, -0.5);
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function blob(ctx, x, y, rr, col, n, r) {
  // a leafy canopy built from overlapping lit circles
  const parts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    parts.push([x + Math.cos(a) * rr * 0.55 * (0.7 + r() * 0.5), y + Math.sin(a) * rr * 0.4 * (0.7 + r() * 0.5), rr * (0.45 + r() * 0.2)]);
  }
  parts.push([x, y, rr * 0.6]);
  ctx.fillStyle = shade(col, -0.45);
  for (const [px, py, pr] of parts) { ctx.beginPath(); ctx.arc(px, py + 3, pr + 2.5, 0, Math.PI * 2); ctx.fill(); }
  for (const [px, py, pr] of parts) {
    ctx.fillStyle = radial(ctx, 'leaf' + col, -0.3, -0.4, 0.05, 0, 0, 1, [[0, shade(col, 0.35)], [0.7, col], [1, shade(col, -0.2)]]);
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(pr, pr);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // leaf flecks
  for (let i = 0; i < n * 3; i++) {
    const a = r() * Math.PI * 2, d = r() * rr * 0.8;
    ctx.fillStyle = alpha(shade(col, r() < 0.5 ? 0.4 : -0.3), 0.6);
    ellipse(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, 3, 1.8, a);
    ctx.fill();
  }
}

/** Text on a prop that reads the right way round on flipped props and
 * shrinks to fit maxW (translations can be longer than the English). */
function propText(ctx, p, text, x, y, maxW) {
  ctx.save();
  ctx.translate(x, y);
  if (p.flip) ctx.scale(-1, 1);
  ctx.textAlign = 'center';
  const w = ctx.measureText(text).width;
  if (w > maxW) ctx.scale(maxW / w, 1);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawProp(ctx, p, world) {
  const r = rng(p.seed);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(p.s * (p.flip ? -1 : 1), p.s);
  // contact shadow
  ctx.fillStyle = 'rgba(30,20,10,0.22)';
  const shadowW = { tree: 46, acacia: 60, baobab: 50, pyramid: 70, palm: 30, doghouse: 40, laundry: 50 }[p.kind] || 20;
  ellipse(ctx, 4, 2, shadowW, shadowW * 0.32);
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2;
  switch (p.kind) {
    case 'tree':
      trunk(ctx, 0, 0, 9, 46, '#7a5230');
      blob(ctx, 0, -70, 44, '#4f9a3a', 7, r);
      if (r() < 0.5) {
        // apples
        for (let i = 0; i < 5; i++) { ctx.fillStyle = '#e63946'; ctx.beginPath(); ctx.arc((r() - 0.5) * 60, -70 + (r() - 0.5) * 40, 3.5, 0, Math.PI * 2); ctx.fill(); }
      }
      break;
    case 'bush':
      blob(ctx, 0, -14, 22, '#3f8f3a', 5, r);
      for (let i = 0; i < 4; i++) { ctx.fillStyle = r.pick(['#ff8fab', '#fff', '#ffe066']); ctx.beginPath(); ctx.arc((r() - 0.5) * 30, -14 + (r() - 0.5) * 16, 2.6, 0, Math.PI * 2); ctx.fill(); }
      break;
    case 'flowers':
      for (let i = 0; i < 6; i++) {
        const fx = (r() - 0.5) * 30, fh = 10 + r() * 12;
        ctx.strokeStyle = '#3f7f2a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(fx, 0);
        ctx.lineTo(fx, -fh);
        ctx.stroke();
        const c = r.pick(['#ff5d8f', '#ffd23f', '#9b5de5', '#ff8c42', '#fff']);
        for (let k = 0; k < 5; k++) { const a = (k / 5) * 6.28; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(fx + Math.cos(a) * 3, -fh + Math.sin(a) * 3, 2.6, 0, 6.28); ctx.fill(); }
        ctx.fillStyle = '#f4a300';
        ctx.beginPath();
        ctx.arc(fx, -fh, 1.8, 0, 6.28);
        ctx.fill();
      }
      break;
    case 'trashcan': {
      ctx.fillStyle = linear(ctx, 'can', -14, 0, 14, 0, [[0, '#8d99ae'], [0.4, '#dfe6ee'], [1, '#5c677d']]);
      ctx.beginPath();
      ctx.moveTo(-13, 0);
      ctx.lineTo(-15, -34);
      ctx.lineTo(15, -34);
      ctx.lineTo(13, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#3a4150';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      for (const y of [-10, -22]) { ctx.beginPath(); ctx.moveTo(-14, y); ctx.lineTo(14, y); ctx.stroke(); }
      // lid tilted, with a fish skeleton peeking out
      ctx.save();
      ctx.translate(0, -36);
      ctx.rotate(-0.25);
      ellipse(ctx, 0, 0, 17, 5);
      ctx.fillStyle = '#aab4c3';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#eee';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(4, -36);
      ctx.lineTo(16, -44);
      for (let k = 0; k < 3; k++) { ctx.moveTo(7 + k * 3, -38 - k * 2); ctx.lineTo(9 + k * 3, -34 - k * 2); }
      ctx.stroke();
      break;
    }
    case 'fence':
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 12 - 4, 0);
        ctx.lineTo(i * 12 - 4, -26);
        ctx.lineTo(i * 12, -31);
        ctx.lineTo(i * 12 + 4, -26);
        ctx.lineTo(i * 12 + 4, 0);
        ctx.closePath();
        ctx.fillStyle = '#f7f3ea';
        ctx.fill();
        ctx.strokeStyle = '#9a8f7a';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.fillStyle = '#e7e0d0';
      ctx.fillRect(-30, -20, 60, 4);
      ctx.fillRect(-30, -9, 60, 4);
      break;
    case 'pot':
      ctx.fillStyle = '#c8643c';
      ctx.beginPath();
      ctx.moveTo(-11, -18);
      ctx.lineTo(11, -18);
      ctx.lineTo(8, 0);
      ctx.lineTo(-8, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#7a3a1e';
      ctx.stroke();
      ctx.fillRect(-13, -22, 26, 5);
      blob(ctx, 0, -28, 12, '#5fae4a', 4, r);
      ctx.fillStyle = '#ff5d8f';
      ctx.beginPath();
      ctx.arc(0, -34, 4, 0, 6.28);
      ctx.fill();
      break;
    case 'mailbox':
      ctx.fillStyle = '#6b4a2a';
      ctx.fillRect(-2.5, -26, 5, 26);
      roundRect(ctx, -12, -40, 24, 15, 6);
      ctx.fillStyle = '#3a6ea5';
      ctx.fill();
      ctx.strokeStyle = '#1e3a5a';
      ctx.stroke();
      ctx.fillStyle = '#e63946';
      ctx.fillRect(10, -46, 3, 10);
      break;
    case 'rock':
    case 'dune':
      if (p.kind === 'dune') {
        ctx.fillStyle = linear(ctx, 'dune', 0, -30, 0, 0, [[0, '#f7dca0'], [1, '#d9b06a']]);
        ctx.beginPath();
        ctx.moveTo(-60, 0);
        ctx.quadraticCurveTo(-10, -40, 50, 0);
        ctx.fill();
        break;
      }
      ctx.fillStyle = linear(ctx, 'rock' + world, -14, -20, 14, 0, [[0, world === 4 ? '#c9a27a' : '#b8b8b8'], [1, world === 4 ? '#7a5a3a' : '#6e6e6e']]);
      ctx.beginPath();
      ctx.moveTo(-16, 0);
      ctx.lineTo(-12, -12);
      ctx.lineTo(-2, -18);
      ctx.lineTo(10, -14);
      ctx.lineTo(16, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      break;
    case 'doghouse': {
      // with a very sleepy dog (Zzz)
      ctx.fillStyle = '#b5523b';
      ctx.fillRect(-28, -34, 56, 34);
      ctx.strokeStyle = '#5a2418';
      ctx.lineWidth = 2;
      ctx.strokeRect(-28, -34, 56, 34);
      ctx.beginPath();
      ctx.moveTo(-34, -32);
      ctx.lineTo(0, -58);
      ctx.lineTo(34, -32);
      ctx.closePath();
      ctx.fillStyle = '#6b3a2a';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -10, 12, Math.PI, 0);
      ctx.lineTo(12, 0);
      ctx.lineTo(-12, 0);
      ctx.fillStyle = '#2a1410';
      ctx.fill();
      // dog snout + floppy ear
      ellipse(ctx, 4, -6, 8, 6);
      ctx.fillStyle = '#c8955a';
      ctx.fill();
      ellipse(ctx, 10, -6, 3, 2.4);
      ctx.fillStyle = '#222';
      ctx.fill();
      ctx.fillStyle = '#5a2418';
      ctx.font = '12px "Lilita One", sans-serif';
      propText(ctx, p, tr('sign.rex'), 0, -40, 30);
      break;
    }
    case 'laundry':
      ctx.strokeStyle = '#6b4a2a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-44, 0);
      ctx.lineTo(-44, -60);
      ctx.moveTo(44, 0);
      ctx.lineTo(44, -60);
      ctx.stroke();
      ctx.strokeStyle = '#ddd';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-44, -56);
      ctx.quadraticCurveTo(0, -46, 44, -56);
      ctx.stroke();
      for (const [x, c, w] of [[-28, '#ff8fab', 16], [-6, '#5ec8ff', 20], [18, '#ffe066', 14]]) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(x - w / 2, -52);
        ctx.lineTo(x + w / 2, -52);
        ctx.lineTo(x + w / 2 + 2, -30);
        ctx.lineTo(x - w / 2 - 2, -30);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = shade(c, -0.4);
        ctx.stroke();
      }
      break;
    case 'crate':
      ctx.fillStyle = '#c9a06a';
      ctx.fillRect(-16, -30, 32, 30);
      ctx.strokeStyle = '#6b4a2a';
      ctx.lineWidth = 2;
      ctx.strokeRect(-16, -30, 32, 30);
      ctx.beginPath();
      ctx.moveTo(-16, -30);
      ctx.lineTo(16, 0);
      ctx.moveTo(-16, -15);
      ctx.lineTo(16, -15);
      ctx.stroke();
      ctx.fillStyle = '#3a6ea5';
      ctx.font = '9px "Lilita One", sans-serif';
      propText(ctx, p, tr('sign.tuna'), 0, -19, 30);
      break;
    case 'barrel':
      ctx.fillStyle = linear(ctx, 'barrel', -13, 0, 13, 0, [[0, '#7a4a22'], [0.45, '#b77a40'], [1, '#5a3418']]);
      ellipse(ctx, 0, -16, 13, 17);
      ctx.fill();
      ctx.strokeStyle = '#3a2410';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 2.5;
      for (const y of [-26, -6]) { ctx.beginPath(); ctx.moveTo(-12, y); ctx.lineTo(12, y); ctx.stroke(); }
      break;
    case 'net':
      ctx.strokeStyle = '#6b6b5a';
      ctx.lineWidth = 1;
      for (let i = -4; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 5, 0);
        ctx.quadraticCurveTo(i * 4, -12, i * 3, -20);
        ctx.stroke();
      }
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.ellipse(0, -k * 5, 20 - k * 3, 3, 0, 0, 6.28); ctx.stroke(); }
      ctx.fillStyle = '#ff7b1c';
      ctx.beginPath();
      ctx.arc(-14, -4, 4, 0, 6.28);
      ctx.fill();
      break;
    case 'anchor':
      ctx.strokeStyle = '#4a4f5a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, -36);
      ctx.lineTo(0, -4);
      ctx.moveTo(-9, -28);
      ctx.lineTo(9, -28);
      ctx.moveTo(-14, -12);
      ctx.quadraticCurveTo(0, 4, 14, -12);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -40, 4, 0, 6.28);
      ctx.stroke();
      break;
    case 'rope':
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.ellipse(0, -k * 3, 16 - k * 2, 7 - k, 0, 0, 6.28);
        ctx.strokeStyle = '#c9a46c';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      break;
    case 'post':
    case 'lamp':
      ctx.fillStyle = p.kind === 'lamp' ? '#2b2d42' : '#6b4a2a';
      ctx.fillRect(-4, -48, 8, 48);
      if (p.kind === 'lamp') {
        ctx.fillStyle = '#ffe680';
        ctx.beginPath();
        ctx.arc(0, -54, 7, 0, 6.28);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,230,128,0.25)';
        ctx.beginPath();
        ctx.arc(0, -54, 18, 0, 6.28);
        ctx.fill();
      } else {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(0, -50, 6, 0, 6.28);
        ctx.fill();
      }
      break;
    case 'fishpile':
      for (let i = 0; i < 6; i++) {
        const fx = (i % 3) * 10 - 10, fy = -Math.floor(i / 3) * 6 - 4;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate((r() - 0.5) * 0.6);
        ellipse(ctx, 0, 0, 9, 4);
        ctx.fillStyle = r.pick(['#8fb9d0', '#b5c9d6', '#e08a6a']);
        ctx.fill();
        ctx.strokeStyle = '#2e4b5e';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-9, 0);
        ctx.lineTo(-14, -4);
        ctx.lineTo(-14, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    case 'gull':
      ellipse(ctx, 0, -10, 10, 7);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = '#777';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(8, -18, 5, 0, 6.28);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffb000';
      ctx.beginPath();
      ctx.moveTo(12, -18);
      ctx.lineTo(19, -16);
      ctx.lineTo(12, -15);
      ctx.fill();
      ctx.fillStyle = '#999';
      ellipse(ctx, -3, -11, 7, 4);
      ctx.fill();
      break;
    case 'buoy':
      ctx.fillStyle = '#e63946';
      ellipse(ctx, 0, -10, 10, 10);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(-10, -13, 20, 6);
      break;
    case 'palm': {
      ctx.strokeStyle = '#8a6a3a';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(8, -40, 2, -84);
      ctx.stroke();
      ctx.strokeStyle = '#6b4a22';
      ctx.lineWidth = 1;
      for (let k = 0; k < 10; k++) { ctx.beginPath(); ctx.moveTo(-3 + k * 0.4, -k * 8); ctx.lineTo(4 + k * 0.4, -k * 8 - 2); ctx.stroke(); }
      for (let k = 0; k < 7; k++) {
        const a = -Math.PI / 2 + (k - 3) * 0.55;
        ctx.save();
        ctx.translate(2, -86);
        ctx.rotate(a + Math.PI / 2);
        ctx.fillStyle = k % 2 ? '#3f8f3a' : '#56a83f';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(14, -10, 40, 6);
        ctx.quadraticCurveTo(16, 0, 0, 4);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#6b4a22';
      for (const [cx, cy] of [[-3, -82], [5, -80]]) { ctx.beginPath(); ctx.arc(cx, cy, 4, 0, 6.28); ctx.fill(); }
      break;
    }
    case 'pyramid':
      ctx.beginPath();
      ctx.moveTo(-70, 0);
      ctx.lineTo(0, -80);
      ctx.lineTo(20, 0);
      ctx.closePath();
      ctx.fillStyle = '#e8c27a';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(20, 0);
      ctx.lineTo(0, -80);
      ctx.lineTo(60, -4);
      ctx.closePath();
      ctx.fillStyle = '#c49a52';
      ctx.fill();
      ctx.strokeStyle = alpha('#7a5a2a', 0.5);
      ctx.lineWidth = 1;
      for (let k = 1; k < 8; k++) {
        const y = -k * 10;
        ctx.beginPath();
        ctx.moveTo(-70 + k * 8.75, y);
        ctx.lineTo(20 - k * 2.5, y);
        ctx.lineTo(60 - k * 7.5, y - 0.5);
        ctx.stroke();
      }
      // a cat-ear capstone, of course
      ctx.fillStyle = '#f4c542';
      ctx.beginPath();
      ctx.moveTo(-6, -74);
      ctx.lineTo(-4, -88);
      ctx.lineTo(0, -80);
      ctx.lineTo(4, -88);
      ctx.lineTo(6, -74);
      ctx.fill();
      break;
    case 'obelisk':
      ctx.fillStyle = linear(ctx, 'obel', -8, 0, 8, 0, [[0, '#d9b97a'], [1, '#9a7a42']]);
      ctx.beginPath();
      ctx.moveTo(-9, 0);
      ctx.lineTo(-6, -60);
      ctx.lineTo(0, -68);
      ctx.lineTo(6, -60);
      ctx.lineTo(9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#6b4a22';
      ctx.stroke();
      ctx.fillStyle = '#6b4a22';
      for (let k = 0; k < 4; k++) { ctx.fillRect(-2, -50 + k * 11, 4, 5); }
      break;
    case 'statue': {
      // a seated cat statue (like the great cat goddess)
      ctx.fillStyle = '#2b2b33';
      ctx.fillRect(-14, -8, 28, 8);
      ctx.beginPath();
      ctx.moveTo(-10, -8);
      ctx.quadraticCurveTo(-12, -30, -4, -38);
      ctx.lineTo(-6, -50);
      ctx.lineTo(-1, -44);
      ctx.lineTo(4, -44);
      ctx.lineTo(8, -50);
      ctx.lineTo(7, -38);
      ctx.quadraticCurveTo(12, -26, 10, -8);
      ctx.closePath();
      ctx.fillStyle = '#3a3a44';
      ctx.fill();
      ctx.fillStyle = '#f4c542';
      ctx.fillRect(-5, -34, 12, 2);
      ctx.beginPath();
      ctx.arc(-1, -40, 1, 0, 6.28);
      ctx.arc(4, -40, 1, 0, 6.28);
      ctx.fill();
      break;
    }
    case 'cactus':
      ctx.fillStyle = '#4f9a3a';
      roundRect(ctx, -6, -40, 12, 40, 6);
      ctx.fill();
      roundRect(ctx, -18, -28, 8, 16, 4);
      ctx.fill();
      roundRect(ctx, 10, -32, 8, 14, 4);
      ctx.fill();
      ctx.strokeStyle = '#2f6a22';
      ctx.stroke();
      break;
    case 'urn':
      ctx.fillStyle = '#c8643c';
      ctx.beginPath();
      ctx.moveTo(-6, -30);
      ctx.quadraticCurveTo(-16, -16, -8, 0);
      ctx.lineTo(8, 0);
      ctx.quadraticCurveTo(16, -16, 6, -30);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#1f5fa8';
      ctx.fillRect(-11, -18, 22, 4);
      break;
    case 'bones':
    case 'skull':
      ctx.fillStyle = '#f3ead6';
      ctx.strokeStyle = '#a89a7a';
      ctx.lineWidth = 1;
      if (p.kind === 'skull') {
        ellipse(ctx, 0, -8, 8, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#333';
        ctx.beginPath();
        ctx.arc(-3, -8, 1.8, 0, 6.28);
        ctx.arc(3, -8, 1.8, 0, 6.28);
        ctx.fill();
      } else {
        // a fish skeleton
        ctx.strokeStyle = '#f3ead6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-16, -4);
        ctx.lineTo(12, -4);
        for (let k = 0; k < 5; k++) { ctx.moveTo(-10 + k * 5, -10); ctx.lineTo(-10 + k * 5, 2); }
        ctx.stroke();
        ellipse(ctx, 15, -4, 5, 4);
        ctx.fill();
      }
      break;
    case 'acacia':
    case 'baobab':
      if (p.kind === 'baobab') {
        trunk(ctx, 0, 0, 22, 60, '#9a7a62');
        blob(ctx, 0, -70, 30, '#6a9a3a', 5, r);
      } else {
        ctx.strokeStyle = '#5a3a22';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-4, -30, 10, -60);
        ctx.moveTo(4, -30);
        ctx.quadraticCurveTo(-18, -44, -26, -62);
        ctx.stroke();
        // the flat umbrella canopy
        ctx.fillStyle = '#3f6a2a';
        ellipse(ctx, 0, -64, 66, 14);
        ctx.fill();
        ctx.fillStyle = '#5f8f3a';
        ellipse(ctx, -4, -68, 58, 11);
        ctx.fill();
        ctx.fillStyle = '#7aa84a';
        ellipse(ctx, -10, -72, 36, 6);
        ctx.fill();
      }
      break;
    case 'grass':
      ctx.strokeStyle = '#a0812a';
      ctx.lineWidth = 1.6;
      for (let k = 0; k < 9; k++) {
        ctx.beginPath();
        ctx.moveTo((k - 4) * 2.5, 0);
        ctx.quadraticCurveTo((k - 4) * 3, -14, (k - 4) * 5 + (r() - 0.5) * 4, -24 - r() * 8);
        ctx.stroke();
      }
      break;
    case 'termite':
      ctx.fillStyle = linear(ctx, 'termite', -12, 0, 12, 0, [[0, '#c27a4a'], [1, '#7a4a2a']]);
      ctx.beginPath();
      ctx.moveTo(-16, 0);
      ctx.quadraticCurveTo(-12, -30, -4, -50);
      ctx.quadraticCurveTo(0, -56, 4, -48);
      ctx.quadraticCurveTo(10, -30, 16, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#5a3418';
      ctx.stroke();
      break;
    default:
      break;
  }
  ctx.restore();
}

// --- the castle ---------------------------------------------------------------------

/** The cats' home: a cardboard-box fortress full of cushions. */
export function drawCastle(ctx, x, y, t, world, damage = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(30,20,10,0.28)';
  ellipse(ctx, 0, 6, 90, 22);
  ctx.fill();
  const box = '#c9965a', boxDark = '#9a6a3a';
  // towers: two boxes standing up
  for (const sx of [-46, 46]) {
    ctx.fillStyle = linear(ctx, 'boxside', sx - 20, 0, sx + 20, 0, [[0, shade(box, 0.1)], [1, boxDark]]);
    ctx.fillRect(sx - 22, -110, 44, 110);
    ctx.strokeStyle = '#5a3a1a';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx - 22, -110, 44, 110);
    // cardboard flaps as battlements
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = shade(box, 0.05);
      ctx.fillRect(sx - 22 + k * 16, -122, 12, 12);
      ctx.strokeRect(sx - 22 + k * 16, -122, 12, 12);
    }
    // "THIS SIDE UP" arrows
    ctx.strokeStyle = '#5a3a1a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, -40);
    ctx.lineTo(sx, -64);
    ctx.moveTo(sx - 6, -58);
    ctx.lineTo(sx, -64);
    ctx.lineTo(sx + 6, -58);
    ctx.stroke();
    // window with a cat looking out
    ctx.fillStyle = '#2a1a10';
    ctx.beginPath();
    ctx.arc(sx, -86, 9, Math.PI, 0);
    ctx.lineTo(sx + 9, -78);
    ctx.lineTo(sx - 9, -78);
    ctx.fill();
    ctx.fillStyle = '#ffd23f';
    const blink = Math.sin(t * 0.7 + sx) > 0.96;
    if (!blink) {
      ctx.beginPath();
      ctx.arc(sx - 3.5, -84, 1.6, 0, 6.28);
      ctx.arc(sx + 3.5, -84, 1.6, 0, 6.28);
      ctx.fill();
    }
  }
  // the gate box in the middle
  ctx.fillStyle = linear(ctx, 'boxfront', 0, -80, 0, 0, [[0, shade(box, 0.15)], [1, box]]);
  ctx.fillRect(-28, -78, 56, 78);
  ctx.strokeStyle = '#5a3a1a';
  ctx.strokeRect(-28, -78, 56, 78);
  ctx.fillStyle = '#4a2a14';
  ctx.beginPath();
  ctx.arc(0, -26, 16, Math.PI, 0);
  ctx.lineTo(16, 0);
  ctx.lineTo(-16, 0);
  ctx.fill();
  // a cushion pile peeking over the top
  for (const [cx, c] of [[-12, '#ff8fab'], [10, '#5ec8ff'], [0, '#ffe066']]) {
    ctx.fillStyle = c;
    roundRect(ctx, cx - 14, -92 + (cx === 0 ? -6 : 0), 28, 14, 7);
    ctx.fill();
    ctx.strokeStyle = shade(c, -0.4);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  // label
  ctx.fillStyle = '#5a3a1a';
  ctx.font = '11px "Lilita One", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(tr('sign.fragile'), 0, -56, 84);
  // flag with a paw print
  const wave = Math.sin(t * 4);
  ctx.strokeStyle = '#5a3a1a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(46, -122);
  ctx.lineTo(46, -168);
  ctx.stroke();
  ctx.fillStyle = '#e63946';
  ctx.beginPath();
  ctx.moveTo(46, -168);
  ctx.quadraticCurveTo(62, -172 + wave * 3, 78, -166 + wave * 4);
  ctx.lineTo(78, -146 + wave * 4);
  ctx.quadraticCurveTo(62, -152 + wave * 3, 46, -148);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(61, -156 + wave * 3, 4, 0, 6.28);
  ctx.fill();
  for (const [dx, dy] of [[-4, -6], [0, -8], [4, -6]]) { ctx.beginPath(); ctx.arc(61 + dx, -156 + dy + wave * 3, 1.8, 0, 6.28); ctx.fill(); }
  if (damage > 0) {
    // scorch marks when lives are lost
    ctx.fillStyle = `rgba(40,20,10,${Math.min(0.5, damage * 0.6)})`;
    for (const [dx, dy] of [[-40, -40], [30, -70], [-10, -20], [50, -30]]) {
      ellipse(ctx, dx, dy, 12, 8);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** An empty build spot: a stone pad with a paw print. */
export function drawPad(ctx, x, y, hover, t, canAfford) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(30,20,10,0.25)';
  ellipse(ctx, 0, 4, 40, 16);
  ctx.fill();
  ellipse(ctx, 0, 0, 38, 15);
  ctx.fillStyle = linear(ctx, 'pad', 0, -15, 0, 15, [[0, '#d8d2c4'], [1, '#9a9282']]);
  ctx.fill();
  ctx.strokeStyle = '#5c5648';
  ctx.lineWidth = 2;
  ctx.stroke();
  // stones
  ctx.strokeStyle = 'rgba(80,70,60,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-20, -8);
  ctx.lineTo(-14, 10);
  ctx.moveTo(14, -12);
  ctx.lineTo(20, 8);
  ctx.moveTo(-5, -15);
  ctx.lineTo(-3, -5);
  ctx.stroke();
  // paw print
  ctx.fillStyle = hover ? '#ffd23f' : 'rgba(90,80,70,0.55)';
  ellipse(ctx, 0, 2, 7, 4.5);
  ctx.fill();
  for (const [dx, dy] of [[-7, -4], [-2.5, -7], [2.5, -7], [7, -4]]) {
    ellipse(ctx, dx, dy, 2.4, 1.8);
    ctx.fill();
  }
  if (hover) {
    ctx.strokeStyle = canAfford ? `rgba(255,210,63,${0.6 + Math.sin(t * 6) * 0.3})` : 'rgba(230,57,70,0.8)';
    ctx.lineWidth = 3;
    ellipse(ctx, 0, 0, 44, 19);
    ctx.stroke();
  }
  ctx.restore();
}

// --- the whole background -------------------------------------------------------------

export function paintBackground(ctx, lv) {
  ctx.save();
  ground(ctx, lv);
  roads(ctx, lv);
  // props behind the play area are part of the static picture
  for (const p of lv.props) drawProp(ctx, p, lv.world);
  // a soft vignette
  const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(20,10,30,0.35)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

/** Animated details on top of the static background (water, birds, dust). */
export function drawAmbient(ctx, lv, t) {
  if (lv.world === 2) {
    // waves on the water bands
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2;
    for (const y0 of [30, 54, H - 14]) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) {
        const y = y0 + Math.sin(x * 0.03 + t * 2 + y0) * 3;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }
  // butterflies / flies / sparkles depending on the world
  const n = 6;
  for (let i = 0; i < n; i++) {
    const s = hash(i * 977 + lv.n);
    const x = ((s * W + t * (20 + s * 30)) % (W + 100)) - 50;
    const y = 140 + hash(i * 131 + lv.n) * (H - 200) + Math.sin(t * 2 + i) * 20;
    const flap = Math.sin(t * 18 + i) * 0.8;
    ctx.save();
    ctx.translate(x, y);
    if (lv.world === 1 || lv.world === 4) {
      ctx.fillStyle = ['#ffd23f', '#ff8fab', '#9b5de5', '#5ec8ff'][i % 4];
      for (const sx of [-1, 1]) {
        ctx.save();
        ctx.scale(sx * (0.4 + Math.abs(flap) * 0.6), 1);
        ellipse(ctx, 4, -2, 5, 4, 0.4);
        ctx.fill();
        ctx.restore();
      }
    } else if (lv.world === 2) {
      // seagull silhouette
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-10, flap * 4);
      ctx.quadraticCurveTo(-5, -4, 0, 0);
      ctx.quadraticCurveTo(5, -4, 10, flap * 4);
      ctx.stroke();
    } else {
      // heat shimmer sparkles
      ctx.fillStyle = 'rgba(255,255,220,0.7)';
      star(ctx, 0, 0, 3 + flap, 1, 4);
      ctx.fill();
    }
    ctx.restore();
  }
}
