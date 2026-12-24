// Draws a running Game onto the screen canvas: the cached background,
// towers, guards, the hero, invaders (from a sprite cache), projectiles and
// effects, sorted by depth. Also turns simulation events into effects.

import { t as tr, lang } from './i18n.js';
import { W, H } from './config.js';
import { drawCat, prepare } from './art/cats.js';
import { paintBackground, drawAmbient, drawCastle, drawPad } from './art/scenery.js';
import { drawTower, drawRange, platformHeight } from './art/towers.js';
import { ellipse, star, alpha, outlinedText, radial, shade } from './art/paint.js';
import { TOWERS, CLANS, GUARD_LOOK, heroLook } from './roster.js';
import { pointAt } from './levels.js';

// --- sprite cache -------------------------------------------------------------
// Invaders come in crowds. Each one is drawn once per animation frame and
// scale into an offscreen canvas, then stamped with drawImage.

const WALK_FRAMES = 12;
class SpriteCache {
  constructor() {
    this.map = new Map();
    this.scale = 1;
  }
  setScale(s) {
    if (Math.abs(s - this.scale) > 0.01) { this.map.clear(); this.scale = s; }
  }
  get(spec, action, frame) {
    const key = spec.id + '|' + action + '|' + frame;
    let c = this.map.get(key);
    if (c) return c;
    const s = prepare(spec);
    const k = this.scale * (s.size || 1);
    const w = Math.ceil(150 * k), h = Math.ceil((s.balloon ? 210 : 150) * k);
    c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = c.getContext('2d');
    ctx.translate(w / 2, h - 12 * k);
    ctx.scale(this.scale, this.scale);
    const pose = { t: frame * 0.37, seed: 0, blink: false };
    if (action === 'walk') { pose.action = 'walk'; pose.walk = (frame / WALK_FRAMES) * Math.PI * 2; }
    else if (action === 'attack') { pose.action = 'attack'; pose.actionT = frame / 8; pose.mood = 'angry'; }
    else pose.action = 'idle';
    drawCat(ctx, s, pose);
    c.ox = w / 2;
    c.oy = h - 12 * k;
    if (this.map.size > 900) this.map.clear();
    this.map.set(key, c);
    return c;
  }
}

// --- effects -------------------------------------------------------------------

class FX {
  constructor() { this.list = []; }
  add(o) { this.list.push({ t: 0, ...o }); }
  update(dt) {
    for (const p of this.list) {
      p.t += dt;
      if (p.vx != null) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.g || 0) * dt; }
    }
    this.list = this.list.filter((p) => p.t < p.life);
  }
  burst(x, y, n, colors, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = (o.speed || 120) * (0.4 + Math.random() * 0.8);
      this.add({ kind: o.kind || 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.7 - (o.up || 60), g: o.g ?? 260, life: (o.life || 0.6) * (0.6 + Math.random() * 0.6), c: colors[i % colors.length], r: (o.size || 3) * (0.6 + Math.random() * 0.8), rot: Math.random() * 6 });
    }
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = new SpriteCache();
    this.fx = new FX();
    this.bg = null;
    this.bgKey = '';
    this.shake = 0;
    this.flash = 0;
    this.banner = null;
    this.quality = 'high';
    this.scale = 1;
    this.ox = 0;
    this.oy = 0;
  }

  /** Fit the 1600x900 world into the canvas (letterboxed), at device resolution. */
  resize(cssW, cssH, dpr) {
    const maxDpr = this.quality === 'low' ? 1 : this.quality === 'medium' ? 1.5 : 2.5;
    const d = Math.min(dpr, maxDpr);
    this.canvas.width = Math.round(cssW * d);
    this.canvas.height = Math.round(cssH * d);
    const s = Math.min(this.canvas.width / W, this.canvas.height / H);
    this.scale = s;
    this.ox = (this.canvas.width - W * s) / 2;
    this.oy = (this.canvas.height - H * s) / 2;
    this.dpr = d;
    this.sprites.setScale(s);
    this.bgKey = '';
  }

  /** Screen (CSS px) -> world coordinates. */
  toWorld(cx, cy) {
    return { x: (cx * this.dpr - this.ox) / this.scale, y: (cy * this.dpr - this.oy) / this.scale };
  }
  toScreen(x, y) {
    return { x: (x * this.scale + this.ox) / this.dpr, y: (y * this.scale + this.oy) / this.dpr };
  }

  background(lv) {
    const key = lv.n + ':' + this.canvas.width + 'x' + this.canvas.height + ':' + lang();
    if (this.bgKey === key) return this.bg;
    const w = Math.ceil(W * this.scale), h = Math.ceil(H * this.scale);
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = c.getContext('2d');
    ctx.scale(this.scale, this.scale);
    paintBackground(ctx, lv);
    this.bg = c;
    this.bgKey = key;
    return c;
  }

  // --- events -> effects ---------------------------------------------------------

  handle(ev, g) {
    const fx = this.fx;
    switch (ev.type) {
      case 'death':
        fx.add({ kind: 'poof', x: ev.x, y: ev.y - 20, life: 0.5, r: ev.boss ? 60 : 24 });
        fx.add({ kind: 'ghost', x: ev.x, y: ev.y, life: 1.4, spec: ev.e.def.look, size: ev.e.size, facing: ev.e.facing });
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 50 * ev.e.size, vx: 0, vy: -40, life: 1, text: '+' + ev.bounty + ' 🐟', c: '#ffe066', size: 18 });
        if (ev.boss) { this.shake = 0.8; fx.burst(ev.x, ev.y - 40, 60, ['#ffe066', '#ff8fab', '#5ec8ff', '#fff'], { speed: 320, size: 5, life: 1.4, kind: 'confetti' }); }
        break;
      case 'explode':
        fx.add({ kind: 'boom', x: ev.x, y: ev.y, life: 0.55, r: ev.r });
        fx.burst(ev.x, ev.y - 10, ev.small ? 6 : 14, ['#ff9f1c', '#ffbf69', '#6b4a2a', '#ffe066'], { speed: 200, size: 4 });
        if (!ev.small) this.shake = Math.max(this.shake, 0.15);
        break;
      case 'hit':
        fx.burst(ev.x, ev.y, 4, ev.kind === 'hex' ? ['#b388ff', '#e0c3ff'] : ev.armor ? ['#ddd', '#ffe066'] : ['#ff8fab', '#ffffff'], { speed: 90, size: 2.5, life: 0.35 });
        if (ev.armor) fx.add({ kind: 'text', x: ev.x, y: ev.y - 10, vx: 0, vy: -30, life: 0.6, text: tr('CLANG'), c: '#dfe6ee', size: 12 });
        break;
      case 'dodge':
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 50, vx: 0, vy: -40, life: 0.8, text: tr('Miss! Hi-yah!'), c: '#ffffff', size: 14 });
        break;
      case 'sunbeam':
        fx.add({ kind: 'sunbeam', x: ev.x, y: ev.y, life: 0.6 });
        break;
      case 'spray':
        fx.add({ kind: 'spray', x: ev.from.x, y: ev.from.y - platformHeight('white', ev.from.level) - 30, tx: ev.x, ty: ev.y - 20, life: 0.45 });
        break;
      case 'confetti':
        fx.burst(ev.x, ev.y - 30, 26, ['#ff5fa2', '#ffe066', '#5ec8ff', '#7dff7a', '#ffffff'], { speed: 200, size: 4, life: 1.1, kind: 'confetti', g: 160 });
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 70, vx: 0, vy: -30, life: 0.9, text: tr('PARTY!'), c: '#ff5fa2', size: 16 });
        break;
      case 'ability':
        fx.add({ kind: 'ring', x: ev.x, y: ev.y, life: 0.7, r: ev.r, c: '#ffd23f' });
        fx.burst(ev.x, ev.y - 30, 30, ['#ffd23f', '#ffffff', '#ff8c42'], { speed: 260, size: 4 });
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 110, vx: 0, vy: -25, life: 1.2, text: tr('CLAW FURY!'), c: '#ffd23f', size: 26 });
        this.shake = 0.3;
        break;
      case 'slam':
      case 'roar':
      case 'frost':
        fx.add({ kind: 'ring', x: ev.x, y: ev.y, life: 0.9, r: ev.r, c: ev.type === 'frost' ? '#8ad1ff' : '#ff6b3d' });
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 140, vx: 0, vy: -20, life: 1.4, text: ev.type === 'slam' ? tr('¡BODY SLAM!') : ev.type === 'frost' ? tr('BRRRR!') : tr('ROOOAAARRR!'), c: '#ffffff', size: 30 });
        this.shake = 0.6;
        break;
      case 'leap':
      case 'dash':
        fx.burst(ev.x, ev.y, 16, ['#c9a46c', '#e8d2a6'], { speed: 140, size: 6, kind: 'dust', g: -20, life: 0.9 });
        break;
      case 'steal':
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 120, vx: 0, vy: -30, life: 1.2, text: '-' + ev.amount + ' 🐟 ' + tr('Yoink!'), c: '#ff6b6b', size: 18 });
        break;
      case 'stealth':
        fx.burst(ev.x, ev.y - 40, 20, ['#2a2236', '#5b1d6b'], { speed: 80, size: 8, kind: 'dust', g: -30, life: 1 });
        break;
      case 'summon':
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 150, vx: 0, vy: -20, life: 1.2, text: tr('TROOPS, ATTACK!'), c: '#ffe066', size: 22 });
        break;
      case 'phase':
        this.flash = 0.6;
        this.shake = 1;
        break;
      case 'heal':
        fx.add({ kind: 'ring', x: ev.x, y: ev.y, life: 0.6, r: 100, c: '#7dff7a' });
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 60, vx: 0, vy: -30, life: 0.8, text: '+♥', c: '#7dff7a', size: 16 });
        break;
      case 'leak':
        this.flash = Math.max(this.flash, 0.35);
        this.shake = Math.max(this.shake, 0.3);
        fx.add({ kind: 'text', x: Math.min(ev.x, W - 120), y: ev.y - 60, vx: 0, vy: -30, life: 1.2, text: '-' + ev.lives + ' ♥', c: '#ff4d6d', size: 22 });
        break;
      case 'build':
      case 'upgrade':
        fx.burst(ev.x, ev.y - 20, 18, ['#e8d2a6', '#c9a46c', '#ffffff'], { speed: 150, size: 5, kind: 'dust', g: 60, life: 0.7 });
        if (ev.type === 'upgrade') fx.burst(ev.x, ev.y - 50, 14, ['#ffe066', '#ffffff'], { speed: 180, size: 4, kind: 'star', life: 0.9 });
        break;
      case 'sell':
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 40, vx: 0, vy: -40, life: 1, text: '+' + ev.value + ' 🐟', c: '#ffe066', size: 18 });
        fx.add({ kind: 'poof', x: ev.x, y: ev.y - 20, life: 0.5, r: 40 });
        break;
      case 'early':
        fx.add({ kind: 'text', x: 120, y: 160, vx: 0, vy: -20, life: 1.5, text: tr('Early bonus +{n} 🐟', { n: ev.bonus }), c: '#ffe066', size: 22 });
        break;
      case 'heroDown':
        fx.add({ kind: 'text', x: ev.x, y: ev.y - 80, vx: 0, vy: -20, life: 1.5, text: tr('Ouch! Respawning…'), c: '#ffffff', size: 18 });
        fx.add({ kind: 'poof', x: ev.x, y: ev.y - 20, life: 0.6, r: 40 });
        break;
      case 'melee':
      case 'heroHit':
        fx.add({ kind: 'slash', x: ev.x, y: ev.y, life: 0.25, rot: Math.random() * 3 });
        break;
      default:
        break;
    }
  }

  // --- frame ---------------------------------------------------------------------

  draw(g, ui, dt, t) {
    const ctx = this.ctx;
    this.fx.update(dt);
    this.shake = Math.max(0, this.shake - dt);
    this.flash = Math.max(0, this.flash - dt);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#120a1c';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    let sx = 0, sy = 0;
    if (this.shake > 0 && !ui.reduceMotion) {
      sx = (Math.random() - 0.5) * 14 * this.shake;
      sy = (Math.random() - 0.5) * 14 * this.shake;
    }
    const bg = this.background(g.lv);
    ctx.drawImage(bg, this.ox + sx * this.scale, this.oy + sy * this.scale);
    ctx.setTransform(this.scale, 0, 0, this.scale, this.ox + sx * this.scale, this.oy + sy * this.scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    drawAmbient(ctx, g.lv, t);

    // empty build pads and the hovered spot
    for (const s of g.towerSpots) {
      if (s.tower) continue;
      drawPad(ctx, s.x, s.y, ui.hoverSpot === s.i || ui.selectedSpot === s.i, t, true);
    }
    // range preview
    if (ui.selectedTower) {
      const tw = ui.selectedTower;
      const st = TOWERS[tw.clan].levels[tw.level - 1];
      drawRange(ctx, tw.clan === 'grey' ? tw.rally.x : tw.x, tw.clan === 'grey' ? tw.rally.y : tw.y, st.range, CLANS[tw.clan].color);
    } else if (ui.previewClan && ui.selectedSpot != null) {
      const s = g.towerSpots[ui.selectedSpot];
      drawRange(ctx, s.x, s.y, TOWERS[ui.previewClan].levels[0].range, CLANS[ui.previewClan].color);
    }

    // depth-sorted drawables
    const list = [];
    for (const tw of g.towers) list.push({ y: tw.y, f: () => this.drawTowerAndBeam(ctx, g, tw, t, ui) });
    for (const gd of g.guards) if (gd.dead <= 0) list.push({ y: gd.y, f: () => this.drawUnit(ctx, GUARD_LOOK, gd, t, 0.55, gd.hp / gd.maxHp) });
    const h = g.hero;
    if (h.dead <= 0) list.push({ y: h.y, f: () => this.drawHero(ctx, g, h, t, ui) });
    for (const e of g.enemies) list.push({ y: e.y + (e.flying ? 40 : 0), f: () => this.drawEnemy(ctx, e, t) });
    list.push({ y: g.lv.castle.y + 10, f: () => drawCastle(ctx, g.lv.castle.x, g.lv.castle.y, t, g.lv.world, 1 - g.lives / g.maxLives) });
    for (const p of this.fx.list) if (p.kind === 'ghost') list.push({ y: p.y, f: () => this.drawGhost(ctx, p) });
    list.sort((a, b) => a.y - b.y);
    for (const d of list) d.f();

    // beams on top (iron towers)
    for (const tw of g.towers) if (tw.beamTarget && !tw.beamTarget.dead) this.drawBeam(ctx, tw, t);
    for (const s of g.shots) this.drawShot(ctx, s, t);
    this.drawFx(ctx, t);
    // hero move marker
    if (ui.heroMarker && ui.heroMarker.t > 0) {
      const m = ui.heroMarker;
      ctx.strokeStyle = `rgba(255,210,63,${m.t})`;
      ctx.lineWidth = 3;
      ellipse(ctx, m.x, m.y, 22 * (1.4 - m.t * 0.4), 9 * (1.4 - m.t * 0.4));
      ctx.stroke();
    }
    ctx.restore();

    // screen flash
    if (this.flash > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(255,60,80,${this.flash * 0.35})`;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  drawTowerAndBeam(ctx, g, tw, t, ui) {
    drawTower(ctx, tw, t, { showAura: tw.clan === 'calico', auraR: TOWERS.calico.levels[tw.level - 1].range });
    if (tw.buff > 0) {
      ctx.fillStyle = '#ff5fa2';
      ctx.font = '14px "Lilita One", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('♪', tw.x + 26, tw.y - platformHeight(tw.clan, tw.level) - 40 + Math.sin(t * 4 + tw.id) * 4);
    }
    if (ui.selectedTower === tw) {
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 3;
      ellipse(ctx, tw.x, tw.y + 4, 46, 18);
      ctx.stroke();
    }
  }

  drawBeam(ctx, tw, t) {
    const e = tw.beamTarget;
    const x1 = tw.x + 16 * tw.facing, y1 = tw.y - platformHeight('iron', tw.level) - 50;
    const x2 = e.x, y2 = e.y - (e.flying ? 70 : 30) * e.size;
    const heat = Math.min(1, tw.beamT / 2.5);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(255,60,60,${0.35 + heat * 0.3})`;
    ctx.lineWidth = 7 + heat * 6 + Math.sin(t * 40) * 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,230,230,0.95)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // the famous red dot
    ctx.fillStyle = radial(ctx, 'dot', 0, 0, 0, 0, 0, 1, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,40,40,0.9)'], [1, 'rgba(255,40,40,0)']]);
    ctx.translate(x2, y2);
    ctx.scale(12 + heat * 8, 12 + heat * 8);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, 6.28);
    ctx.fill();
    ctx.restore();
  }

  drawUnit(ctx, spec, u, t, scale, hpFrac) {
    ctx.save();
    ctx.translate(u.x, u.y);
    ctx.fillStyle = 'rgba(30,20,10,0.25)';
    ellipse(ctx, 0, 2, 16, 6);
    ctx.fill();
    ctx.scale(scale, scale);
    const pose = { t: t + (u.id || 0), action: u.action === 'walk' ? 'walk' : u.action, walk: u.walk, actionT: u.actionT, facing: u.facing, seed: u.id || 0 };
    drawCat(ctx, spec, pose);
    ctx.restore();
    if (hpFrac < 1) this.hpBar(ctx, u.x, u.y - 66, 30, hpFrac, '#7dff7a');
  }

  drawHero(ctx, g, h, t, ui) {
    const spec = this._heroSpec && this._heroSpec.clan === h.clan ? this._heroSpec.look : (this._heroSpec = { clan: h.clan, look: heroLook(h.clan) }).look;
    ctx.save();
    ctx.translate(h.x, h.y);
    // a golden selection ring marks the commander
    ctx.strokeStyle = `rgba(255,210,63,${0.55 + Math.sin(t * 4) * 0.25})`;
    ctx.lineWidth = 3;
    ellipse(ctx, 0, 2, 26, 10);
    ctx.stroke();
    ctx.scale(0.78, 0.78);
    drawCat(ctx, spec, { t, action: h.action, walk: h.walk, actionT: h.actionT, facing: h.facing, seed: 7, mood: 'angry' });
    ctx.restore();
    this.hpBar(ctx, h.x, h.y - 100, 44, h.hp / h.maxHp, '#ffd23f');
    // ability ready glow
    if (h.ability <= 0 && g.state === 'playing') {
      ctx.fillStyle = `rgba(255,210,63,${0.4 + Math.sin(t * 6) * 0.3})`;
      star(ctx, h.x + 26, h.y - 104, 7, 3, 5);
      ctx.fill();
    }
  }

  drawEnemy(ctx, e, t) {
    const look = e.def.look;
    const hidden = e.hidden > 0;
    ctx.save();
    ctx.translate(e.x, e.y);
    // shadow (flyers cast it far below)
    ctx.fillStyle = 'rgba(30,20,10,0.25)';
    ellipse(ctx, 0, 2, 18 * e.size, 7 * e.size);
    ctx.fill();
    if (e.flying) ctx.translate(0, -40 + Math.sin(t * 2 + e.id) * 5);
    if (hidden) ctx.globalAlpha = 0.25;
    if (e.boss) {
      // big cats are drawn live, at full detail
      ctx.save();
      const action = e.stun > 0 ? 'dizzy' : e.blocker ? 'attack' : (e.dash > 0 ? 'run' : 'walk');
      const act = e.blocker ? ((t * 0.9) % 1) : 0;
      drawCat(ctx, look, { t: t + e.id, action, walk: e.walk, actionT: act, facing: e.facing, seed: e.id, mood: 'angry' });
      ctx.restore();
      if (e.flash > 0) {
        ctx.globalAlpha = 0.5;
        ctx.globalCompositeOperation = 'lighter';
        drawCat(ctx, look, { t: t + e.id, action: 'walk', walk: e.walk, facing: e.facing, seed: e.id });
      }
    } else {
      const blocked = !!e.blocker && e.stun <= 0;
      const action = blocked ? 'attack' : 'walk';
      const frame = blocked ? Math.floor(((t * 1.4 + e.id * 0.13) % 1) * 8) : Math.floor(((e.walk / (Math.PI * 2)) % 1 + 1) % 1 * WALK_FRAMES);
      const img = this.sprites.get(look, e.stun > 0 ? 'idle' : action, e.stun > 0 ? 0 : frame);
      const k = 1 / this.scale;
      ctx.scale(e.facing === -1 ? -k : k, k);
      ctx.drawImage(img, -img.ox, -img.oy);
      if (e.flash > 0) {
        ctx.globalAlpha = (hidden ? 0.25 : 1) * 0.55;
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(img, -img.ox, -img.oy);
      }
    }
    ctx.restore();
    const top = e.y - (e.flying ? 40 : 0) - 112 * e.size * (look.head || 1) * 0.92;
    // status effects
    if (e.slowT > 0) {
      ctx.fillStyle = 'rgba(160,220,255,0.55)';
      ellipse(ctx, e.x, e.y - 2, 20 * e.size, 7 * e.size);
      ctx.fill();
      ctx.fillStyle = '#e8f7ff';
      for (let k = 0; k < 3; k++) { star(ctx, e.x - 12 + k * 12, e.y - 4 - (k % 2) * 6, 3, 1, 6); ctx.fill(); }
    }
    if (e.curseT > 0) {
      ctx.fillStyle = '#b388ff';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('💀', e.x + 18 * e.size, top + 6 + Math.sin(t * 5) * 2);
    }
    if (e.burnT > 0) {
      ctx.fillStyle = `rgba(255,${140 + Math.random() * 60},40,0.8)`;
      ellipse(ctx, e.x + (Math.random() - 0.5) * 16, e.y - 30 * e.size - Math.random() * 20, 4, 7);
      ctx.fill();
    }
    if (e.stun > 0) {
      for (let k = 0; k < 3; k++) {
        const a = t * 6 + (k * Math.PI * 2) / 3;
        ctx.fillStyle = '#ffe066';
        star(ctx, e.x + Math.cos(a) * 14 * e.size, top + 10 + Math.sin(a) * 4, 4, 1.8, 5);
        ctx.fill();
      }
    }
    if (!hidden && (e.hp < e.maxHp || e.boss)) this.hpBar(ctx, e.x, top, e.boss ? 80 : 34 * Math.max(0.8, e.size), e.hp / e.maxHp, e.boss ? '#ff4d6d' : '#7dff7a', e.armor > 0.3);
  }

  hpBar(ctx, x, y, w, f, col, armored) {
    ctx.fillStyle = 'rgba(20,10,20,0.75)';
    ctx.fillRect(x - w / 2 - 1.5, y - 1.5, w + 3, 7);
    ctx.fillStyle = f > 0.5 ? col : f > 0.25 ? '#ffd23f' : '#ff4d4d';
    ctx.fillRect(x - w / 2, y, w * Math.max(0, f), 4);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(x - w / 2, y, w * Math.max(0, f), 1.5);
    if (armored) {
      ctx.fillStyle = '#c9d3dd';
      ctx.beginPath();
      ctx.moveTo(x - w / 2 - 9, y - 2);
      ctx.lineTo(x - w / 2 - 3, y - 2);
      ctx.lineTo(x - w / 2 - 3, y + 3);
      ctx.lineTo(x - w / 2 - 6, y + 6);
      ctx.lineTo(x - w / 2 - 9, y + 3);
      ctx.closePath();
      ctx.fill();
    }
  }

  drawShot(ctx, s, t) {
    ctx.save();
    ctx.translate(s.x, s.y);
    switch (s.kind) {
      case 'yarn': {
        ctx.rotate(s.spin);
        ctx.fillStyle = ['#e04f6b', '#5ec8ff', '#ffe066'][(s.tower && s.tower.level - 1) || 0];
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, 6.28);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0.5, 2.5);
        ctx.moveTo(-5, 1);
        ctx.lineTo(5, -1);
        ctx.stroke();
        // trailing thread
        ctx.strokeStyle = ctx.fillStyle;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-10, 6, -18, 2);
        ctx.stroke();
        break;
      }
      case 'hairball':
      case 'cluster': {
        ctx.rotate(s.spin);
        const r = s.kind === 'cluster' ? 5 : 9;
        ctx.fillStyle = radial(ctx, 'hairball', -2, -2, 1, 0, 0, 10, [[0, '#ffbf69'], [1, '#c45a10']]);
        ctx.beginPath();
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * 6.28, rr = r + (k % 2) * 2.5;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#7a3a10';
        ctx.lineWidth = 1;
        ctx.stroke();
        // fuse spark
        ctx.fillStyle = Math.random() < 0.5 ? '#ffe066' : '#ff4d4d';
        ctx.beginPath();
        ctx.arc(r, -r, 2.5, 0, 6.28);
        ctx.fill();
        break;
      }
      case 'hex': {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = radial(ctx, 'hex', 0, 0, 0, 0, 0, 14, [[0, 'rgba(230,210,255,1)'], [0.4, 'rgba(155,93,229,0.8)'], [1, 'rgba(155,93,229,0)']]);
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, 6.28);
        ctx.fill();
        ctx.rotate(t * 8);
        ctx.fillStyle = '#ffffff';
        star(ctx, 0, 0, 5, 2, 4);
        ctx.fill();
        break;
      }
      default:
        break;
    }
    ctx.restore();
  }

  drawGhost(ctx, p) {
    const k = p.t / p.life;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - k) * 0.7;
    ctx.translate(p.x + Math.sin(k * 12) * 8, p.y - k * 90);
    ctx.scale(0.5 * p.size, 0.5 * p.size);
    // halo + wings, then a pale little cat soul
    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 4;
    ellipse(ctx, 2, -112, 16, 5);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sx * 6, -48);
      ctx.quadraticCurveTo(sx * 40, -76 + Math.sin(p.t * 30) * 8, sx * 44, -40);
      ctx.quadraticCurveTo(sx * 24, -44, sx * 6, -38);
      ctx.fill();
    }
    ctx.globalAlpha *= 0.85;
    drawCat(ctx, ghostSpec(p.spec), { t: p.t, action: 'idle', facing: p.facing, closedEyes: true, mouth: 'smile' });
    ctx.restore();
  }

  drawFx(ctx, t) {
    for (const p of this.fx.list) {
      const k = p.t / p.life;
      switch (p.kind) {
        case 'spark':
        case 'dust':
        case 'confetti':
        case 'star':
          ctx.save();
          ctx.globalAlpha = 1 - k;
          ctx.translate(p.x, p.y);
          if (p.kind === 'confetti') {
            ctx.rotate(p.rot + p.t * 8);
            ctx.fillStyle = p.c;
            ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
          } else if (p.kind === 'star') {
            ctx.fillStyle = p.c;
            star(ctx, 0, 0, p.r * 1.4, p.r * 0.6, 5);
            ctx.fill();
          } else {
            ctx.fillStyle = p.c;
            ctx.beginPath();
            ctx.arc(0, 0, p.r * (p.kind === 'dust' ? 1 + k * 1.5 : 1), 0, 6.28);
            ctx.fill();
          }
          ctx.restore();
          break;
        case 'text':
          ctx.save();
          ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
          outlinedText(ctx, p.text, p.x, p.y, p.size * (k < 0.15 ? 0.6 + k * 2.7 : 1), p.c);
          ctx.restore();
          break;
        case 'poof':
          ctx.save();
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = '#f4efe6';
          for (let i = 0; i < 7; i++) {
            const a = (i / 7) * 6.28;
            const d = p.r * (0.4 + k * 0.8);
            ctx.beginPath();
            ctx.arc(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d * 0.6, p.r * 0.45 * (1 - k * 0.4), 0, 6.28);
            ctx.fill();
          }
          ctx.restore();
          break;
        case 'boom': {
          ctx.save();
          ctx.globalAlpha = 1 - k;
          const r = p.r * (0.5 + k * 0.7);
          ctx.fillStyle = radial(ctx, 'boom', 0, 0, 0, 0, 0, 1, [[0, 'rgba(255,255,220,1)'], [0.35, 'rgba(255,190,60,0.95)'], [0.7, 'rgba(230,80,30,0.7)'], [1, 'rgba(120,40,20,0)']]);
          ctx.translate(p.x, p.y - 10);
          ctx.scale(r, r * 0.7);
          ctx.beginPath();
          ctx.arc(0, 0, 1, 0, 6.28);
          ctx.fill();
          ctx.restore();
          ctx.save();
          ctx.globalAlpha = (1 - k) * 0.8;
          outlinedText(ctx, 'KA-PURR!', p.x, p.y - 40 - k * 20, 16, '#ffe066', '#7a2e10');
          ctx.restore();
          break;
        }
        case 'ring':
          ctx.save();
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = p.c;
          ctx.lineWidth = 6 * (1 - k) + 1;
          ellipse(ctx, p.x, p.y, p.r * (0.2 + k * 0.8), (p.r * (0.2 + k * 0.8)) / 1.15);
          ctx.stroke();
          ctx.restore();
          break;
        case 'sunbeam': {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const a = Math.sin(k * Math.PI);
          const grad = ctx.createLinearGradient(p.x, 0, p.x, p.y);
          grad.addColorStop(0, 'rgba(255,240,150,0)');
          grad.addColorStop(1, `rgba(255,220,90,${0.85 * a})`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(p.x - 10, 0);
          ctx.lineTo(p.x + 10, 0);
          ctx.lineTo(p.x + 26 * a, p.y);
          ctx.lineTo(p.x - 26 * a, p.y);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = `rgba(255,255,200,${a})`;
          ellipse(ctx, p.x, p.y, 34 * a, 12 * a);
          ctx.fill();
          ctx.restore();
          break;
        }
        case 'spray': {
          ctx.save();
          const n = 12;
          for (let i = 0; i < n; i++) {
            const f = Math.min(1, k * 2 - i / n / 2);
            if (f <= 0) continue;
            const x = p.x + (p.tx - p.x) * f + Math.sin(i * 7) * 10 * f;
            const y = p.y + (p.ty - p.y) * f - Math.sin(f * Math.PI) * 30 + Math.cos(i * 5) * 8 * f;
            ctx.fillStyle = `rgba(255,255,255,${0.9 * (1 - k)})`;
            ctx.beginPath();
            ctx.arc(x, y, 4 + (i % 3), 0, 6.28);
            ctx.fill();
          }
          ctx.fillStyle = `rgba(230,245,255,${0.6 * (1 - k)})`;
          ellipse(ctx, p.tx, p.ty + 20, 60 * k + 10, 22 * k + 4);
          ctx.fill();
          ctx.restore();
          break;
        }
        case 'slash':
          ctx.save();
          ctx.globalAlpha = 1 - k;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          for (let i = -1; i <= 1; i++) {
            ctx.beginPath();
            ctx.moveTo(-14, i * 6 - 10);
            ctx.lineTo(14, i * 6 + 10);
            ctx.stroke();
          }
          ctx.restore();
          break;
        default:
          break;
      }
    }
  }
}

const ghosts = new Map();
function ghostSpec(spec) {
  let g = ghosts.get(spec.id);
  if (!g) {
    g = { ...spec, id: 'ghost-' + spec.id, fur: '#f4f6ff', furLight: '#ffffff', furDark: '#c8cfee', pattern: { type: 'none' }, belly: '#ffffff', outfit: { type: 'none' }, hat: null, weapon: null, balloon: null, backpack: null, cape: null, _ready: false, line: '#9aa3d0' };
    ghosts.set(spec.id, g);
  }
  return g;
}

export { pointAt, shade, alpha };
