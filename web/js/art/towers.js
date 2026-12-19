// Towers: a structure per clan that gets grander with each upgrade, with
// the clan's cat standing on top and acting (throwing, casting, cheering).

import { drawCat } from './cats.js';
import { CLANS } from '../roster.js';
import { shade, ellipse, roundRect, linear, radial, star, alpha } from './paint.js';
import { t as tr } from '../i18n.js';

const looks = {};
function towerLook(clan, level) {
  const key = clan + level;
  if (looks[key]) return looks[key];
  const base = CLANS[clan].look;
  const l = { ...base, id: 'tw-' + key };
  // level 3 cats earn a little cape: veterans of the clan
  if (level === 3 && !l.cape) l.cape = { color: CLANS[clan].color, trim: '#f4d35e' };
  looks[key] = l;
  return l;
}

function stonework(ctx, x, y, w, h, col, seed) {
  ctx.fillStyle = linear(ctx, 'stone' + col, x, 0, x + w, 0, [[0, shade(col, 0.12)], [0.6, col], [1, shade(col, -0.25)]]);
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = shade(col, -0.45);
  ctx.lineWidth = 1;
  for (let row = 0, yy = y + h; yy > y; row++, yy -= 9) {
    ctx.beginPath();
    ctx.moveTo(x, yy);
    ctx.lineTo(x + w, yy);
    ctx.stroke();
    for (let xx = x + ((row + seed) % 2 ? 6 : 13); xx < x + w; xx += 14) {
      ctx.beginPath();
      ctx.moveTo(xx, yy);
      ctx.lineTo(xx, Math.max(y, yy - 9));
      ctx.stroke();
    }
  }
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function woodwork(ctx, x, y, w, h, col) {
  ctx.fillStyle = col;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = shade(col, -0.45);
  ctx.lineWidth = 1.2;
  for (let xx = x + 7; xx < x + w; xx += 8) {
    ctx.beginPath();
    ctx.moveTo(xx, y);
    ctx.lineTo(xx, y + h);
    ctx.stroke();
  }
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function banner(ctx, x, y, col, t, len = 22) {
  const w = Math.sin(t * 3 + x) * 3;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(x - 6, y);
  ctx.lineTo(x + 6, y);
  ctx.lineTo(x + 6 + w * 0.3, y + len);
  ctx.lineTo(x + w * 0.5, y + len - 6);
  ctx.lineTo(x - 6 + w * 0.3, y + len);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = shade(col, -0.5);
  ctx.lineWidth = 1;
  ctx.stroke();
}

function flag(ctx, x, y, col, t) {
  ctx.strokeStyle = '#4a3a2a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - 30);
  ctx.stroke();
  const w = Math.sin(t * 5 + x);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(x, y - 30);
  ctx.quadraticCurveTo(x + 10, y - 33 + w * 2, x + 20, y - 28 + w * 3);
  ctx.lineTo(x + 20, y - 18 + w * 3);
  ctx.quadraticCurveTo(x + 10, y - 22 + w * 2, x, y - 19);
  ctx.fill();
}

/** Height of the platform the cat stands on. */
export function platformHeight(clan, level) {
  return { tabby: 34, grey: 20, ginger: 28, black: 44, white: 32, iron: 34, egyptian: 38, calico: 22 }[clan] + (level - 1) * 8;
}

/** Draw a tower at (x, y) (the centre of its pad). */
export function drawTower(ctx, tw, t, opts = {}) {
  const { clan, level } = tw;
  const col = CLANS[clan].color;
  const ph = platformHeight(clan, level);
  ctx.save();
  ctx.translate(tw.x, tw.y);
  // ground shadow
  ctx.fillStyle = 'rgba(30,20,10,0.3)';
  ellipse(ctx, 4, 6, 44, 16);
  ctx.fill();
  const w = 52 + level * 4;
  const x0 = -w / 2, top = -ph;
  switch (clan) {
    case 'tabby': {
      // a wooden lookout on stilts with yarn baskets
      ctx.strokeStyle = '#5a3a1a';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x0 + 6, 4);
      ctx.lineTo(x0 + 10, top);
      ctx.moveTo(-x0 - 6, 4);
      ctx.lineTo(-x0 - 10, top);
      ctx.moveTo(x0 + 8, -ph * 0.4);
      ctx.lineTo(-x0 - 8, -ph * 0.7);
      ctx.stroke();
      woodwork(ctx, x0, top - 8, w, 12, level === 3 ? '#a8743e' : '#b98a52');
      for (const bx of [x0 + 6, -x0 - 16]) {
        ctx.fillStyle = '#8a5a2b';
        roundRect(ctx, bx, top - 20, 12, 12, 3);
        ctx.fill();
        ctx.fillStyle = ['#e04f6b', '#5ec8ff', '#ffe066'][level - 1];
        ctx.beginPath();
        ctx.arc(bx + 6, top - 20, 5, 0, 6.28);
        ctx.fill();
      }
      if (level >= 2) flag(ctx, -x0 - 4, top - 8, col, t);
      break;
    }
    case 'grey': {
      // barracks: a tent (1), a timber fort (2), a stone keep (3)
      if (level === 1) {
        ctx.fillStyle = '#9aa7b4';
        ctx.beginPath();
        ctx.moveTo(-34, 2);
        ctx.lineTo(0, -46);
        ctx.lineTo(34, 2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#4a5260';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#3a404a';
        ctx.beginPath();
        ctx.moveTo(-8, 2);
        ctx.lineTo(0, -22);
        ctx.lineTo(8, 2);
        ctx.fill();
      } else {
        const c = level === 2 ? '#a8743e' : '#a9b4c2';
        if (level === 2) woodwork(ctx, -34, -40, 68, 42, c); else stonework(ctx, -36, -48, 72, 50, c, 1);
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = shade(c, 0.05);
          ctx.fillRect(-36 + k * 20, (level === 2 ? -40 : -48) - 9, 12, 9);
        }
        ctx.fillStyle = '#2a2a30';
        ctx.beginPath();
        ctx.arc(0, -10, 11, Math.PI, 0);
        ctx.lineTo(11, 2);
        ctx.lineTo(-11, 2);
        ctx.fill();
        banner(ctx, -24, level === 2 ? -36 : -44, '#d64545', t);
        banner(ctx, 24, level === 2 ? -36 : -44, '#d64545', t);
      }
      flag(ctx, level === 1 ? 0 : 30, level === 1 ? -44 : level === 2 ? -48 : -56, '#d64545', t);
      ctx.restore();
      return; // the guards are drawn as units, not on the tower
    }
    case 'ginger': {
      // sandbag bunker with a fish-can mortar
      const bag = (bx, by) => {
        ellipse(ctx, bx, by, 11, 6);
        ctx.fillStyle = '#c9b082';
        ctx.fill();
        ctx.strokeStyle = '#7a6a4a';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      };
      for (let row = 0; row < 2 + level; row++) {
        for (let k = -2; k <= 2; k++) bag(k * 16 + (row % 2 ? 8 : 0), -row * 9);
      }
      // mortar tube
      ctx.save();
      ctx.translate(16, top - 6);
      ctx.rotate(-0.6 - (tw.action === 'throw' ? Math.sin(tw.actionT * Math.PI) * 0.2 : 0));
      ctx.fillStyle = linear(ctx, 'mortar' + level, -7, 0, 7, 0, [[0, '#5c6b3a'], [0.5, '#8a9a5a'], [1, '#3a4628']]);
      roundRect(ctx, -7, -26 - level * 3, 14, 30 + level * 3, 3);
      ctx.fill();
      ctx.strokeStyle = '#2a3018';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#2a3018';
      ellipse(ctx, 0, -26 - level * 3, 7, 2.5);
      ctx.fill();
      ctx.restore();
      if (level === 3) flag(ctx, -30, -22, col, t);
      break;
    }
    case 'black': {
      // a crooked spooky spire with a glowing crystal
      const c = level === 1 ? '#5a5068' : level === 2 ? '#4a3f5c' : '#3a2f4c';
      ctx.fillStyle = linear(ctx, 'spire' + level, -20, 0, 20, 0, [[0, shade(c, 0.2)], [1, shade(c, -0.3)]]);
      ctx.beginPath();
      ctx.moveTo(-24, 2);
      ctx.lineTo(-18, top + 4);
      ctx.lineTo(18, top);
      ctx.lineTo(24, 2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#1a1424';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(-6, top + 14, 5, 8);
      ctx.fillRect(4, top + 24, 5, 8);
      ctx.fillStyle = '#2a2236';
      ctx.fillRect(-26, top - 4, 52, 8);
      // floating crystals
      for (let k = 0; k < level; k++) {
        const a = t * 1.5 + (k * Math.PI * 2) / level;
        const cx = Math.cos(a) * 30, cy = top - 30 + Math.sin(a * 1.3) * 6;
        ctx.fillStyle = radial(ctx, 'crys', 0, 0, 0, 0, 0, 12, [[0, 'rgba(179,136,255,0.8)'], [1, 'rgba(179,136,255,0)']]);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, 6.28);
        ctx.fill();
        ctx.fillStyle = '#c9a8ff';
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(4, 0);
        ctx.lineTo(0, 7);
        ctx.lineTo(-4, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'white': {
      // a milk tank tower (a giant milk carton at level 3)
      if (level < 3) {
        ctx.fillStyle = linear(ctx, 'tank', -24, 0, 24, 0, [[0, '#dfe8f0'], [0.4, '#ffffff'], [1, '#a9b8c6']]);
        roundRect(ctx, -24, top - 4, 48, ph + 6, 10);
        ctx.fill();
        ctx.strokeStyle = '#6a7d90';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#4ea3e0';
        ctx.fillRect(-24, top + ph * 0.45, 48, 8);
        ctx.fillStyle = '#fff';
        ctx.font = '10px "Lilita One", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tr('sign.milk'), 0, top + ph * 0.45 + 7, 44);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-26, top, 52, ph + 2);
        ctx.fillStyle = '#4ea3e0';
        ctx.fillRect(-26, top + 10, 52, 14);
        ctx.strokeStyle = '#6a7d90';
        ctx.lineWidth = 2;
        ctx.strokeRect(-26, top, 52, ph + 2);
        ctx.fillStyle = '#fff';
        ctx.font = '11px "Lilita One", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tr('sign.mooilk'), 0, top + 21, 48);
      }
      // frosty drips
      ctx.fillStyle = 'rgba(200,235,255,0.9)';
      for (let k = 0; k < 4; k++) { ellipse(ctx, -16 + k * 11, top + 2, 3, 5 + (k % 2) * 3); ctx.fill(); }
      break;
    }
    case 'iron': {
      // a mech platform on hydraulic legs
      ctx.strokeStyle = '#3a404a';
      ctx.lineWidth = 6;
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(sx * 24, 4);
        ctx.lineTo(sx * 18, -ph * 0.5);
        ctx.lineTo(sx * 12, top);
        ctx.stroke();
      }
      ctx.fillStyle = linear(ctx, 'mech', 0, top - 10, 0, top + 10, [[0, '#9aa7b4'], [1, '#4a5260']]);
      roundRect(ctx, x0, top - 10, w, 14, 5);
      ctx.fill();
      ctx.strokeStyle = '#2b2d42';
      ctx.lineWidth = 2;
      ctx.stroke();
      // warning stripes
      ctx.save();
      roundRect(ctx, x0, top - 10, w, 14, 5);
      ctx.clip();
      ctx.fillStyle = '#ffd23f';
      for (let k = -6; k < 10; k++) {
        ctx.beginPath();
        ctx.moveTo(x0 + k * 10, top + 4);
        ctx.lineTo(x0 + k * 10 + 5, top + 4);
        ctx.lineTo(x0 + k * 10 + 10, top - 10);
        ctx.lineTo(x0 + k * 10 + 5, top - 10);
        ctx.fill();
      }
      ctx.restore();
      // blinking lamps
      ctx.fillStyle = Math.sin(t * 6) > 0 ? '#ff4d4d' : '#7a2020';
      ctx.beginPath();
      ctx.arc(x0 + 6, top - 12, 3, 0, 6.28);
      ctx.fill();
      if (level >= 2) {
        ctx.fillStyle = '#5ec8ff';
        ctx.beginPath();
        ctx.arc(-x0 - 6, top - 12, 3, 0, 6.28);
        ctx.fill();
      }
      break;
    }
    case 'egyptian': {
      // a stepped pyramid shrine with a sun disc
      for (let k = 0; k < 3; k++) {
        const ww = 64 - k * 16;
        const hh = ph / 3;
        ctx.fillStyle = linear(ctx, 'step' + k, -ww / 2, 0, ww / 2, 0, [[0, '#f0d090'], [1, '#c49a52']]);
        ctx.fillRect(-ww / 2, -hh * (k + 1), ww, hh);
        ctx.strokeStyle = '#7a5a2a';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-ww / 2, -hh * (k + 1), ww, hh);
      }
      // hieroglyph cat
      ctx.fillStyle = '#1f5fa8';
      ctx.fillRect(-16, -ph / 3 + 3, 4, 6);
      ctx.fillRect(12, -ph / 3 + 3, 4, 6);
      const glow = 0.6 + Math.sin(t * 2) * 0.2;
      ctx.save();
      ctx.translate(-26, top - 26);
      ctx.fillStyle = radial(ctx, 'sun', 0, 0, 0, 0, 0, 16, [[0, `rgba(255,220,90,${glow})`], [1, 'rgba(255,220,90,0)']]);
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, 6.28);
      ctx.fill();
      ctx.fillStyle = '#f4c542';
      ctx.beginPath();
      ctx.arc(0, 0, 6 + level, 0, 6.28);
      ctx.fill();
      ctx.restore();
      if (level >= 2) { banner(ctx, -28, -ph * 0.66, '#1f5fa8', t, 16); banner(ctx, 28, -ph * 0.66, '#1f5fa8', t, 16); }
      break;
    }
    case 'calico': {
      // a party stage with a disco ball
      ctx.fillStyle = linear(ctx, 'stage', 0, top, 0, 2, [[0, '#ff7fbf'], [1, '#a03a7a']]);
      roundRect(ctx, x0, top, w, ph + 2, 6);
      ctx.fill();
      ctx.strokeStyle = '#5a1a4a';
      ctx.lineWidth = 2;
      ctx.stroke();
      // bulbs
      for (let k = 0; k < 6; k++) {
        const on = Math.sin(t * 8 + k * 1.3) > 0;
        ctx.fillStyle = on ? ['#ffe066', '#5ec8ff', '#7dff7a'][k % 3] : '#6a3a5a';
        ctx.beginPath();
        ctx.arc(x0 + 6 + k * ((w - 12) / 5), top + 5, 2.5, 0, 6.28);
        ctx.fill();
      }
      // disco ball on a pole
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-x0 - 4, top);
      ctx.lineTo(-x0 - 4, top - 46);
      ctx.stroke();
      ctx.save();
      ctx.translate(-x0 - 4, top - 52);
      ctx.fillStyle = radial(ctx, 'disco', -2, -2, 1, 0, 0, 8, [[0, '#ffffff'], [1, '#8a8aa8']]);
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, 6.28);
      ctx.fill();
      ctx.strokeStyle = 'rgba(60,60,90,0.6)';
      ctx.lineWidth = 0.7;
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(-8, k * 3);
        ctx.lineTo(8, k * 3);
        ctx.stroke();
      }
      ctx.restore();
      // aura when buffing
      if (opts.showAura) {
        ctx.strokeStyle = `rgba(255,95,162,${0.25 + Math.sin(t * 3) * 0.1})`;
        ctx.setLineDash([8, 8]);
        ctx.lineWidth = 3;
        ellipse(ctx, 0, 0, opts.auraR, opts.auraR / 1.15);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      break;
    }
    default:
      break;
  }
  // level pips
  for (let k = 0; k < level; k++) {
    ctx.fillStyle = '#ffd23f';
    star(ctx, -10 + k * 10, 14, 4.5, 2, 5);
    ctx.fill();
    ctx.strokeStyle = '#7a5a12';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // the cat on top
  ctx.save();
  ctx.translate(clan === 'egyptian' ? 6 : 0, top - (clan === 'tabby' || clan === 'iron' ? 8 : 0));
  ctx.scale(0.62, 0.62);
  const action = tw.stun > 0 ? 'dizzy' : tw.action !== 'idle' ? tw.action : clan === 'calico' ? 'cheer' : 'idle';
  drawCat(ctx, towerLook(clan, level), { t: t + tw.id, action, actionT: tw.actionT, facing: tw.facing || 1, seed: tw.id, mood: action === 'idle' ? null : 'angry' });
  ctx.restore();
  if (tw.stun > 0) {
    // stars circling a stunned tower
    for (let k = 0; k < 3; k++) {
      const a = t * 5 + (k * Math.PI * 2) / 3;
      ctx.fillStyle = '#ffe066';
      star(ctx, Math.cos(a) * 18, top - 70 + Math.sin(a) * 5, 5, 2, 5);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Range indicator. */
export function drawRange(ctx, x, y, r, col) {
  ctx.save();
  ctx.fillStyle = alpha(col, 0.12);
  ctx.strokeStyle = alpha(col, 0.7);
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 6]);
  ellipse(ctx, x, y, r, r / 1.15);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
