// Cutscenes: little animated films between levels. Characters are drawn
// large with the same renderer as in the game, walk to their marks, talk in
// speech bubbles with a typewriter effect, and the camera can push in and
// shake. A script is a list of beats; a click or Enter advances.

import { W, H } from './config.js';
import { drawCat } from './art/cats.js';
import { paintBackground, drawCastle } from './art/scenery.js';
import { roundRect, outlinedText, ellipse, star } from './art/paint.js';
import { BOSSES, CLANS, CAST, heroLook } from './roster.js';
import { level as getLevel } from './levels.js';
import { t as tr, tl, getLang } from './i18n.js';

// --- scripts -----------------------------------------------------------------------

function hero(clan) { return { spec: heroLook(clan), name: tr('cut.you') }; }

export function scriptFor(kind, n, profile) {
  const clan = profile.clan || 'tabby';
  const me = profile.name || tr('hero.default');
  const HERO = hero(clan);
  HERO.name = me;
  if (kind === 'intro') {
    return {
      world: 1, level: 1, music: 'cutscene',
      actors: {
        mayor: { spec: CAST.mayor, name: tr('cast.mayor'), x: 520, y: 700, s: 1.6 },
        granny: { spec: CAST.granny, name: tr('cast.granny'), x: 330, y: 720, s: 1.45 },
        hero: { ...HERO, x: -200, y: 730, s: 1.7 },
        tabby: { spec: CLANS.tabby.look, name: tr('cast.tabby'), x: 1150, y: 690, s: 1.3, facing: -1 },
        ginger: { spec: CLANS.ginger.look, name: tr('cast.ginger'), x: 1330, y: 720, s: 1.35, facing: -1 },
        black: { spec: CLANS.black.look, name: tr('cast.hexer'), x: 1480, y: 700, s: 1.3, facing: -1 },
        lion: { spec: BOSSES.lion.look, name: tr('cast.emperor'), x: 2100, y: 640, s: 1.05, facing: -1 },
      },
      beats: [
        { cap: tr('cut.intro.1') },
        { say: 'granny', text: tr('cut.intro.2'), mood: 'happy' },
        { say: 'mayor', text: tr('cut.intro.3'), mood: 'happy' },
        { say: 'tabby', text: tr('cut.intro.4') },
        { say: 'ginger', text: tr('cut.intro.5'), action: 'talk' },
        { cap: tr('cut.intro.6') },
        { move: { lion: 1150 }, roar: true, shake: 1, sfx: 'roar_mega', music: 'boss' },
        { say: 'lion', text: tr('cut.intro.7'), action: 'roar' },
        { say: 'lion', text: tr('cut.intro.8'), action: 'talk' },
        { say: 'granny', text: tr('cut.intro.9'), mood: 'worried', action: 'hurt' },
        { say: 'lion', text: tr('cut.intro.10'), action: 'cheer' },
        { move: { lion: 2200 }, sfx: 'whoosh' },
        { move: { hero: 780 }, sfx: 'meow' },
        { say: 'hero', text: tr('cut.intro.11', { me }), mood: 'angry' },
        { say: 'black', text: tr('cut.intro.12'), action: 'cast' },
        { say: 'hero', text: tr('cut.intro.13'), action: 'cheer' },
      ],
    };
  }
  if (kind === 'world') {
    const lines = tl('cut.world.' + n);
    return {
      world: n, level: (n - 1) * 10 + 1, music: 'cutscene',
      actors: {
        hero: { ...HERO, x: -150, y: 720, s: 1.7 },
        mate: { spec: CLANS[['tabby', 'ginger', 'egyptian', 'calico'][n - 1]].look, name: CLANS[['tabby', 'ginger', 'egyptian', 'calico'][n - 1]].short, x: 1750, y: 730, s: 1.5, facing: -1 },
      },
      beats: [
        { cap: lines[0], move: { hero: 600, mate: 1000 } },
        { say: 'mate', text: lines[1], action: 'talk' },
        { say: 'hero', text: lines[2], mood: 'angry' },
      ],
    };
  }
  if (kind === 'boss') {
    const id = n;
    const b = BOSSES[id];
    const extra = tr(`cut.boss.${id}.extra`);
    const reply = tr(`cut.boss.${id}.reply`);
    const kindTxt = tr(b.kind === 'mini' ? 'kind.miniCaps' : 'kind.' + b.kind);
    return {
      world: Math.min(4, Math.ceil(profile.level / 10) || 1), level: profile.level || 1, music: b.kind === 'mini' ? 'cutscene' : 'boss',
      title: { top: kindTxt, name: b.name, sub: b.title },
      actors: {
        boss: { spec: b.look, name: b.name, x: 2000, y: 740, s: (1.7 * (1 + (b.size - 1) * 0.6)) / b.size, facing: -1 },
        hero: { ...HERO, x: 380, y: 740, s: 1.7 },
      },
      beats: [
        { move: { boss: 1150 }, sfx: b.kind === 'mini' ? 'roar_small' : 'roar_big', shake: b.kind === 'mini' ? 0.3 : 0.8, showTitle: true },
        { say: 'boss', text: b.quote, action: 'roar' },
        { say: 'boss', text: extra, action: 'talk' },
        { say: 'hero', text: reply, mood: 'angry', action: 'cheer' },
      ],
    };
  }
  if (kind === 'ending') {
    return {
      world: 4, level: 40, music: 'credits',
      actors: {
        lion: { spec: BOSSES.lion.look, name: tr('cast.lionel'), x: 1050, y: 720, s: 0.75, facing: -1 },
        hero: { ...HERO, x: 520, y: 740, s: 1.7 },
        mayor: { spec: CAST.mayor, name: tr('cast.mayor'), x: -200, y: 760, s: 1.4 },
        granny: { spec: CAST.granny, name: tr('cast.granny'), x: -300, y: 770, s: 1.3 },
        calico: { spec: CLANS.calico.look, name: tr('cast.partyCat'), x: 1900, y: 760, s: 1.3, facing: -1 },
      },
      beats: [
        { say: 'lion', text: tr('cut.end.1'), mood: 'worried', action: 'dizzy' },
        { say: 'lion', text: tr('cut.end.2'), mood: 'worried' },
        { move: { mayor: 300, granny: 160 }, say: 'granny', text: tr('cut.end.3'), mood: 'happy' },
        { say: 'mayor', text: tr('cut.end.4'), mood: 'happy' },
        { move: { calico: 1350 }, sfx: 'party_horn', confetti: true, say: 'calico', text: tr('cut.end.5'), action: 'cheer' },
        { say: 'hero', text: tr('cut.end.6'), action: 'cheer', confetti: true },
        { cap: tr('cut.end.7'), confetti: true, sfx: 'victory' },
      ],
    };
  }
  return null;
}

// --- player ----------------------------------------------------------------------

export class Cutscene {
  constructor(script) {
    this.s = script;
    this.lv = getLevel(script.level || 1);
    this.beat = -1;
    this.t = 0;
    this.typed = 0;
    this.done = false;
    this.shake = 0;
    this.confetti = [];
    this.titleT = -1;
    this.actors = {};
    for (const [k, a] of Object.entries(script.actors)) {
      this.actors[k] = { ...a, tx: a.x, walk: 0, action: 'idle', facing: a.facing || 1 };
    }
    this.bg = null;
    this.bgKey = '';
    this.onSfx = null;
    this.onMusic = null;
    this.next();
  }

  get current() { return this.s.beats[this.beat]; }

  next() {
    const cur = this.current;
    if (cur && cur.text && this.typed < cur.text.length) { this.typed = cur.text.length; return; }
    this.beat++;
    if (this.beat >= this.s.beats.length) { this.done = true; return; }
    const b = this.current;
    this.typed = 0;
    this.beatT = 0;
    for (const a of Object.values(this.actors)) a.action = 'idle';
    if (b.move) for (const [k, x] of Object.entries(b.move)) this.actors[k].tx = x;
    if (b.say) this.actors[b.say].action = b.action || 'talk';
    if (b.shake) this.shake = b.shake;
    if (b.sfx && this.onSfx) this.onSfx(b.sfx);
    if (b.music && this.onMusic) this.onMusic(b.music);
    if (b.showTitle) this.titleT = 0;
    if (b.confetti) this.burst();
  }

  burst() {
    for (let i = 0; i < 120; i++) {
      this.confetti.push({ x: Math.random() * W, y: -20 - Math.random() * 300, vx: (Math.random() - 0.5) * 60, vy: 120 + Math.random() * 120, r: Math.random() * 6, c: ['#ff5fa2', '#ffe066', '#5ec8ff', '#7dff7a', '#fff'][i % 5] });
    }
  }

  caption() {
    const b = this.current;
    if (!b) return '';
    if (b.cap) return b.cap;
    return '';
  }

  update(dt) {
    this.t += dt;
    this.beatT = (this.beatT || 0) + dt;
    this.shake = Math.max(0, this.shake - dt);
    if (this.titleT >= 0) this.titleT += dt;
    const b = this.current;
    if (b && b.text) {
      const before = Math.floor(this.typed);
      this.typed = Math.min(b.text.length, this.typed + dt * 45);
      if (Math.floor(this.typed) !== before && Math.floor(this.typed) % 3 === 0 && this.onSfx) this.onSfx('typewriter');
    }
    for (const a of Object.values(this.actors)) {
      const d = a.tx - a.x;
      if (Math.abs(d) > 2) {
        const sp = Math.sign(d) * Math.min(Math.abs(d), 420 * dt);
        a.x += sp;
        a.walk += Math.abs(sp) * 0.06;
        a.facing = d > 0 ? 1 : -1;
        a.moving = true;
      } else {
        if (a.moving && a.spec && a.facing !== (a.homeFacing ?? a.facing)) { /* keep */ }
        a.moving = false;
      }
    }
    for (const c of this.confetti) { c.x += c.vx * dt; c.y += c.vy * dt; c.r += dt * 4; }
    this.confetti = this.confetti.filter((c) => c.y < H + 20);
  }

  draw(ctx, scale, ox, oy) {
    // background: the level's battlefield, dimmed, as a stage
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const key = this.lv.n + ':' + ctx.canvas.width + 'x' + ctx.canvas.height + ':' + getLang();
    if (this.bgKey !== key) {
      const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(Math.ceil(W * scale), Math.ceil(H * scale)) : Object.assign(document.createElement('canvas'), { width: Math.ceil(W * scale), height: Math.ceil(H * scale) });
      const g = c.getContext('2d');
      g.scale(scale, scale);
      paintBackground(g, this.lv);
      this.bg = c;
      this.bgKey = key;
    }
    const sx = this.shake > 0 ? (Math.random() - 0.5) * 20 * this.shake : 0;
    const sy = this.shake > 0 ? (Math.random() - 0.5) * 20 * this.shake : 0;
    // slow camera push-in
    const zoom = 1.04 + Math.min(1, this.t / 30) * 0.05;
    ctx.setTransform(scale * zoom, 0, 0, scale * zoom, ox - (W * scale * (zoom - 1)) / 2 + sx * scale, oy - (H * scale * (zoom - 1)) / 2 + sy * scale);
    ctx.drawImage(this.bg, 0, 0, W, H);
    ctx.fillStyle = 'rgba(20,10,30,0.25)';
    ctx.fillRect(0, 0, W, H);
    if (this.s.world === 1 && this.s.level === 1) drawCastle(ctx, 1500, 520, this.t, 1);
    // actors, back to front
    const list = Object.entries(this.actors).sort((a, b) => a[1].y - b[1].y);
    const b = this.current;
    for (const [k, a] of list) {
      if (a.x < -400 || a.x > W + 500) continue;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.fillStyle = 'rgba(20,10,10,0.3)';
      ellipse(ctx, 0, 4, 34 * a.s * (a.spec.size || 1), 10 * a.s);
      ctx.fill();
      ctx.scale(a.s, a.s);
      const speaking = b && b.say === k;
      const action = a.moving ? 'walk' : a.action;
      drawCat(ctx, a.spec, { t: this.t + a.x * 0.01, action, walk: a.walk, actionT: (this.beatT % 1.2) / 1.2, facing: a.facing, seed: k.length, mood: speaking ? b.mood : null });
      ctx.restore();
    }
    // speech bubble
    if (b && b.say && b.text) {
      const a = this.actors[b.say];
      const text = b.text.slice(0, Math.floor(this.typed));
      this.bubble(ctx, a, text, a.name || '');
    }
    // confetti
    for (const c of this.confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.r);
      ctx.fillStyle = c.c;
      ctx.fillRect(-5, -2.5, 10, 5);
      ctx.restore();
    }
    // letterbox bars
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const bar = ctx.canvas.height * 0.09;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, bar);
    ctx.fillRect(0, ctx.canvas.height - bar, ctx.canvas.width, bar);
    // boss title card
    if (this.s.title && this.titleT >= 0) {
      const tt = this.titleT;
      const k = Math.min(1, tt * 2);
      const out = tt > 3.2 ? Math.max(0, 1 - (tt - 3.2) * 2) : 1;
      if (out > 0) {
        ctx.setTransform(scale, 0, 0, scale, ox, oy);
        ctx.save();
        ctx.globalAlpha = out;
        ctx.translate(W / 2 + (1 - k) * -900, 230);
        ctx.rotate(-0.04);
        ctx.fillStyle = 'rgba(180,20,40,0.92)';
        ctx.fillRect(-520, -70, 1040, 150);
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(-520, -76, 1040, 8);
        ctx.fillRect(-520, 80, 1040, 8);
        outlinedText(ctx, this.s.title.top, 0, -38, 30, '#ffd23f', '#3a0010');
        outlinedText(ctx, this.s.title.name, 0, 10, 56, '#ffffff', '#3a0010');
        outlinedText(ctx, this.s.title.sub, 0, 56, 24, '#ffe9c2', '#3a0010');
        ctx.restore();
      }
    }
  }

  bubble(ctx, a, text, name) {
    const s = a.s * (a.spec.size || 1);
    const headY = a.y - 175 * s * (a.spec.head || 1);
    const maxW = 560;
    ctx.font = '26px "Nunito", sans-serif';
    ctx.font = '800 26px "Nunito", sans-serif';
    const words = this.current.text.split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW - 40 && line) { lines.push(line); line = w; } else line = test;
    }
    lines.push(line);
    const bw = Math.min(maxW, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 44);
    const bh = lines.length * 32 + 52;
    let bx = a.x - bw / 2 + (a.facing === -1 ? -60 : 60);
    bx = Math.max(20, Math.min(W - bw - 20, bx));
    const by = Math.max(140, headY - bh - 30); // clear of the letterbox bar (incl. camera push-in) and the name tag
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    roundRect(ctx, bx + 6, by + 8, bw, bh, 26);
    ctx.fill();
    roundRect(ctx, bx, by, bw, bh, 26);
    ctx.fillStyle = '#fffdf6';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3a2240';
    ctx.stroke();
    // tail towards the speaker
    const tx = Math.max(bx + 30, Math.min(bx + bw - 30, a.x));
    ctx.beginPath();
    ctx.moveTo(tx - 16, by + bh - 2);
    ctx.lineTo(a.x + (a.facing === -1 ? -10 : 10), Math.max(by + bh + 26, Math.min(headY + 20, by + bh + 50)));
    ctx.lineTo(tx + 16, by + bh - 2);
    ctx.closePath();
    ctx.fillStyle = '#fffdf6';
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(tx - 14, by + bh - 6, 28, 6);
    // name tag
    ctx.font = '22px "Lilita One", sans-serif';
    const nw = ctx.measureText(name).width + 28;
    roundRect(ctx, bx + 22, by - 18, nw, 34, 17);
    ctx.fillStyle = '#ff7b1c';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#3a2240';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, bx + 36, by - 1);
    // text (typed so far)
    ctx.font = '800 26px "Nunito", sans-serif';
    ctx.fillStyle = '#3a2240';
    let left = text.length;
    lines.forEach((l, i) => {
      const part = l.slice(0, Math.max(0, left));
      left -= l.length + 1;
      ctx.fillText(part, bx + 22, by + 42 + i * 32);
    });
    if (this.typed >= this.current.text.length && Math.sin(this.t * 6) > 0) {
      ctx.fillStyle = '#ff7b1c';
      star(ctx, bx + bw - 26, by + bh - 22, 8, 3.5, 5);
      ctx.fill();
    }
    ctx.restore();
  }
}
