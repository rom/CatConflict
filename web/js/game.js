// The simulation: towers, guards, the hero, invaders, projectiles, waves,
// fish (money), lives and score. It knows nothing about the DOM or the
// canvas; it reports what happened as events that the renderer turns into
// effects and the audio module into sounds. Fixed time step (1/60 s).

import { level as getLevel, pointAt, hpScale } from './levels.js';
import { ENEMIES, BOSSES, TOWERS, CLANS } from './roster.js';
import { difficulty, CLAN_BONUS } from './config.js';
import { rng } from './rng.js';

export const DT = 1 / 60;
const WAVE_GAP = 22; // seconds between waves when nobody calls them early

let uid = 1;

export class Game {
  /**
   * @param {object} o  {level, difficulty, profile:{stamina,strength,clan,rank}, demo}
   */
  constructor(o) {
    this.lv = getLevel(o.level);
    this.diff = difficulty(o.difficulty);
    this.profile = o.profile || { stamina: 0, strength: 0, clan: 'tabby', rank: 1 };
    this.demo = !!o.demo;
    this.r = rng(this.lv.seed * 31 + (o.seed || 1));
    this.time = 0;
    this.gold = Math.round(this.lv.gold * this.diff.gold);
    this.maxLives = this.diff.lives + Math.floor((this.profile.stamina || 0) / 6);
    this.lives = this.maxLives;
    this.score = 0;
    this.kills = 0;
    this.earlyBonus = 0;
    this.enemies = [];
    this.towers = [];
    this.guards = [];
    this.shots = [];
    this.events = [];
    this.waveIndex = -1; // -1: waiting for the player to start
    this.waveTimer = 0;
    this.spawnQueue = [];
    this.state = 'ready'; // ready | playing | won | lost
    this.bossOnField = null;
    this.strengthMul = 1 + Math.min(0.6, (this.profile.strength || 0) * 0.01);
    this.towerSpots = this.lv.spots.map((s, i) => ({ ...s, i, tower: null }));
    const mid = pointAt(this.lv.roads[0], this.lv.roads[0].length * 0.55);
    const st = this.profile.stamina || 0, sg = this.profile.strength || 0;
    this.hero = {
      x: mid.x, y: mid.y - 30, tx: mid.x, ty: mid.y - 30, hp: 140 + st * 12, maxHp: 140 + st * 12,
      dmg: 14 + sg * 2.6, rate: 0.75, cd: 0, ability: 0, abilityMax: 22, dead: 0, facing: 1, target: null,
      action: 'idle', actionT: 0, walk: 0, regen: 3 + st * 0.25, rank: this.profile.rank || 1, clan: this.profile.clan || 'tabby',
    };
    this.stats = { built: 0, upgrades: 0, sold: 0, leaked: 0 };
  }

  emit(type, data) {
    this.events.push({ type, ...data });
  }

  // --- player actions -----------------------------------------------------------

  canBuild(clan, n) {
    const t = TOWERS[clan];
    return t && n >= t.unlock;
  }

  build(spotIndex, clan) {
    const spot = this.towerSpots[spotIndex];
    if (!spot || spot.tower || this.state === 'won' || this.state === 'lost') return false;
    const def = TOWERS[clan];
    if (!def || !this.canBuild(clan, this.lv.n)) return false;
    const cost = def.cost[0];
    if (this.gold < cost) { this.emit('error', { reason: 'gold' }); return false; }
    this.gold -= cost;
    const t = {
      id: uid++, clan, level: 1, x: spot.x, y: spot.y, spot: spotIndex, cd: 0.4, aim: 0, action: 'idle', actionT: 0,
      spent: cost, stun: 0, buff: 0, beamTarget: null, beamT: 0, facing: 1, built: this.time, guardsLeft: 0,
    };
    if (def.barracks) {
      t.rally = this.nearestRoadPoint(spot.x, spot.y);
      this.spawnGuards(t, true);
    }
    spot.tower = t;
    this.towers.push(t);
    this.stats.built++;
    this.emit('build', { x: t.x, y: t.y, clan });
    return true;
  }

  upgradeCost(t) {
    const def = TOWERS[t.clan];
    return t.level < 3 ? def.cost[t.level] : null;
  }

  upgrade(t) {
    const cost = this.upgradeCost(t);
    if (cost == null) return false;
    if (this.gold < cost) { this.emit('error', { reason: 'gold' }); return false; }
    this.gold -= cost;
    t.spent += cost;
    t.level++;
    if (TOWERS[t.clan].barracks) this.spawnGuards(t, false);
    this.stats.upgrades++;
    this.emit('upgrade', { x: t.x, y: t.y, clan: t.clan, level: t.level });
    return true;
  }

  sellValue(t) {
    return Math.floor(t.spent * 0.6);
  }

  sell(t) {
    const v = this.sellValue(t);
    this.gold += v;
    this.towers = this.towers.filter((x) => x !== t);
    this.guards = this.guards.filter((g) => g.tower !== t);
    for (const e of this.enemies) if (e.blocker && e.blocker.tower === t) e.blocker = null;
    this.towerSpots[t.spot].tower = null;
    this.stats.sold++;
    this.emit('sell', { x: t.x, y: t.y, value: v });
    return v;
  }

  moveHero(x, y) {
    const h = this.hero;
    if (h.dead > 0) return;
    h.tx = Math.max(30, Math.min(1570, x));
    h.ty = Math.max(110, Math.min(880, y));
    h.target = null;
  }

  heroAbility() {
    const h = this.hero;
    if (h.dead > 0 || h.ability > 0 || this.state !== 'playing') return false;
    h.ability = h.abilityMax;
    h.action = 'cast';
    h.actionT = 0;
    const R = 150;
    let n = 0;
    for (const e of this.enemies) {
      if (e.dead || Math.hypot(e.x - h.x, e.y - h.y) > R) continue;
      this.damage(e, h.dmg * 4.5, 'magic', null);
      e.stun = Math.max(e.stun, e.boss ? 0.6 : 2);
      n++;
    }
    this.emit('ability', { x: h.x, y: h.y, r: R, n });
    return true;
  }

  /** Start the first wave, or call the next one early for a bonus. */
  nextWave() {
    if (this.state === 'ready') {
      this.state = 'playing';
      this.launchWave();
      return true;
    }
    if (this.state !== 'playing' || this.waveIndex >= this.lv.waves.length - 1) return false;
    if (this.spawnQueue.length) return false;
    const bonus = Math.round(Math.max(0, this.waveTimer) * 1.5);
    this.gold += bonus;
    this.earlyBonus += bonus;
    this.score += bonus;
    this.launchWave();
    if (bonus) this.emit('early', { bonus });
    return true;
  }

  canCallWave() {
    return this.state === 'ready' || (this.state === 'playing' && !this.spawnQueue.length && this.waveIndex < this.lv.waves.length - 1);
  }

  // --- internals ------------------------------------------------------------------

  nearestRoadPoint(x, y) {
    let best = null, bd = 1e9;
    for (const road of this.lv.roads) {
      for (let i = 0; i < road.points.length; i += 2) {
        const p = road.points[i];
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bd && p.x > 40 && p.x < 1500) { bd = d; best = { x: p.x, y: p.y }; }
      }
    }
    return best || { x, y };
  }

  spawnGuards(t, fresh) {
    const st = TOWERS[t.clan].levels[t.level - 1];
    const have = this.guards.filter((g) => g.tower === t);
    for (const g of have) { g.maxHp = st.hp; g.hp = Math.max(g.hp, st.hp * 0.6); }
    for (let i = have.length; i < st.guards; i++) {
      const a = (i / st.guards) * Math.PI * 2;
      const hx = t.rally.x + Math.cos(a) * 22, hy = t.rally.y + Math.sin(a) * 14;
      this.guards.push({
        id: uid++, tower: t, slot: i, x: fresh ? t.x : t.x, y: fresh ? t.y : t.y, hx, hy, hp: st.hp, maxHp: st.hp, dead: 0,
        cd: 0, target: null, facing: 1, action: 'walk', actionT: 0, walk: 0,
      });
    }
  }

  launchWave() {
    this.waveIndex++;
    const wave = this.lv.waves[this.waveIndex];
    for (const g of wave.groups) {
      for (let i = 0; i < g.count; i++) {
        this.spawnQueue.push({ at: this.time + g.delay + i * g.gap, type: g.type, boss: g.boss, road: g.path });
      }
    }
    this.spawnQueue.sort((a, b) => a.at - b.at);
    this.waveTimer = WAVE_GAP;
    const hasBoss = wave.groups.some((g) => g.boss);
    this.emit('wave', { index: this.waveIndex, total: this.lv.waves.length, boss: hasBoss });
  }

  spawn(type, boss, roadIndex, at) {
    const def = boss ? BOSSES[type] : ENEMIES[type];
    const road = this.lv.roads[Math.min(roadIndex || 0, this.lv.roads.length - 1)];
    const scale = boss ? (1 + 0.006 * this.lv.n) : hpScale(this.lv.n, this.waveIndex);
    const hp = Math.round(def.hp * scale * this.diff.hp);
    const e = {
      id: uid++, type, def, boss: !!boss, kind: boss ? def.kind : null, hp, maxHp: hp, road, dist: at || 0,
      speed: def.speed * this.diff.speed * (0.94 + this.r() * 0.12), armor: def.armor || 0,
      off: (this.r() - 0.5) * 22, x: -100, y: -100, facing: 1, walk: this.r() * 6, slow: 0, slowT: 0, curse: 0, curseT: 0,
      stun: 0, burnT: 0, flying: !!def.flying, blocker: null, atkCd: 0, flash: 0, dead: false, ability: 3 + this.r() * 3,
      hidden: 0, dash: 0, healCd: 2, size: def.size || 1, phase: 1,
      atk: boss ? Math.round(def.hp * 0.012) : Math.max(3, Math.round(def.hp * 0.035)),
    };
    this.place(e);
    this.enemies.push(e);
    if (boss) {
      this.bossOnField = e;
      this.emit('boss', { id: type, kind: def.kind, name: def.name, quote: def.quote, e });
    }
    return e;
  }

  place(e) {
    const p = pointAt(e.road, e.dist);
    const nx = Math.cos(p.a + Math.PI / 2), ny = Math.sin(p.a + Math.PI / 2);
    const nxp = p.x + nx * e.off, nyp = p.y + ny * e.off;
    if (Math.abs(nxp - e.x) > 0.05) e.facing = nxp >= e.x ? 1 : -1;
    e.x = nxp;
    e.y = nyp;
  }

  progress(e) {
    return e.dist / e.road.length;
  }

  damage(e, amount, kind, tower) {
    if (e.dead) return 0;
    if (kind !== 'magic' && kind !== 'true') amount *= 1 - e.armor * (tower && tower.pierce != null ? 1 - tower.pierce : 1);
    if (e.curseT > 0) amount *= 1 + e.curse;
    e.hp -= amount;
    e.flash = 0.12;
    if (e.hp <= 0) this.kill(e, tower);
    return amount;
  }

  kill(e, tower) {
    if (e.dead) return;
    e.dead = true;
    e.hp = 0;
    let bounty = Math.round(e.def.bounty * this.diff.bounty * (1 + 0.045 * this.lv.n));
    if (tower && tower.clan === 'egyptian') bounty = Math.round(bounty * (1 + TOWERS.egyptian.levels[tower.level - 1].bonus));
    this.gold += bounty;
    this.score += bounty * 2;
    this.kills++;
    this.emit('death', { x: e.x, y: e.y, type: e.type, boss: e.boss, kind: e.kind, bounty, e });
    if (e.def.splits) {
      for (let i = 0; i < 2; i++) {
        const k = this.spawn(e.def.splits, false, 0, Math.max(0, e.dist - 10 - i * 14));
        k.road = e.road;
        k.dist = Math.max(0, e.dist - 6 - i * 14);
        this.place(k);
      }
    }
    if (e.boss && this.bossOnField === e) this.bossOnField = null;
  }

  // --- the step --------------------------------------------------------------------

  step() {
    if (this.state !== 'playing') {
      this.time += DT;
      this.updateHero(true);
      return;
    }
    this.time += DT;
    // spawning and the wave clock
    while (this.spawnQueue.length && this.spawnQueue[0].at <= this.time) {
      const s = this.spawnQueue.shift();
      this.spawn(s.type, s.boss, s.road);
    }
    if (!this.spawnQueue.length && this.waveIndex < this.lv.waves.length - 1) {
      this.waveTimer -= DT;
      if (this.waveTimer <= 0) this.launchWave();
    }
    this.updateEnemies();
    this.updateTowers();
    this.updateGuards();
    this.updateHero(false);
    this.updateShots();
    this.enemies = this.enemies.filter((e) => !e.dead);
    // end of the level
    if (this.lives <= 0 && this.state === 'playing') {
      this.state = 'lost';
      this.emit('lost', {});
    } else if (this.waveIndex >= this.lv.waves.length - 1 && !this.spawnQueue.length && !this.enemies.length) {
      this.finish();
    }
  }

  finish() {
    this.state = 'won';
    const ratio = this.lives / this.maxLives;
    this.stars = ratio >= 0.95 ? 3 : ratio >= 0.5 ? 2 : 1;
    const livesBonus = this.lives * 150;
    const starBonus = this.stars * 1000;
    const bossBonus = this.lv.boss === 'mega' ? 5000 : this.lv.boss === 'boss' ? 2500 : this.lv.boss === 'mini' ? 1000 : 0;
    this.levelBonus = livesBonus + starBonus + bossBonus;
    this.score = Math.round((this.score + this.levelBonus) * this.diff.score);
    this.emit('won', { stars: this.stars, score: this.score });
  }

  updateEnemies() {
    for (const e of this.enemies) {
      if (e.dead) continue;
      e.flash = Math.max(0, e.flash - DT);
      if (e.slowT > 0) e.slowT -= DT; else e.slow = 0;
      if (e.curseT > 0) e.curseT -= DT;
      if (e.hidden > 0) e.hidden -= DT;
      if (e.burnT > 0) {
        e.burnT -= DT;
        this.damage(e, e.burnDps * DT, 'magic', null);
        if (e.dead) continue;
      }
      if (e.stun > 0) { e.stun -= DT; continue; }
      this.enemyAbility(e);
      if (e.dead) continue;
      // blocked by a guard or the hero: fight
      if (e.blocker) {
        const b = e.blocker;
        if (b.dead || b.hp <= 0 || Math.hypot(b.x - e.x, b.y - e.y) > 60) e.blocker = null;
        else {
          e.atkCd -= DT;
          e.facing = b.x >= e.x ? 1 : -1;
          if (e.atkCd <= 0) {
            e.atkCd = e.boss ? 1.1 : 1.2;
            e.attackAt = this.time;
            b.hp -= e.atk * (1 - (b.armor || 0));
            if (b.hp <= 0) this.guardDown(b);
          }
          continue;
        }
      }
      let sp = e.speed * (1 - e.slow);
      if (e.dash > 0) { e.dash -= DT; sp *= 3.6; }
      e.dist += sp * DT;
      e.walk += sp * DT * 0.18;
      if (e.dist >= e.road.length) {
        e.dead = true;
        const cost = e.kind === 'mega' ? this.lives : e.def.lives || 1;
        this.lives = Math.max(0, this.lives - cost);
        this.stats.leaked++;
        this.emit('leak', { x: e.x, y: e.y, lives: cost, boss: e.boss });
        if (e.boss && this.bossOnField === e) this.bossOnField = null;
        continue;
      }
      this.place(e);
    }
  }

  enemyAbility(e) {
    const d = e.def;
    if (d.healer) {
      e.healCd -= DT;
      if (e.healCd <= 0) {
        e.healCd = 3;
        let any = false;
        for (const o of this.enemies) {
          if (o.dead || o === e || o.hp >= o.maxHp || Math.hypot(o.x - e.x, o.y - e.y) > 100) continue;
          o.hp = Math.min(o.maxHp, o.hp + o.maxHp * (o.boss ? 0.02 : 0.1));
          any = true;
        }
        if (any) this.emit('heal', { x: e.x, y: e.y });
      }
    }
    if (!e.boss) return;
    e.ability -= DT;
    const ab = d.ability;
    // the emperor changes phases as he takes damage
    if (ab === 'emperor') {
      const frac = e.hp / e.maxHp;
      if (e.phase === 1 && frac < 0.66) { e.phase = 2; this.emperorPhase(e); }
      else if (e.phase === 2 && frac < 0.33) { e.phase = 3; e.speed *= 1.35; this.emperorPhase(e); }
    }
    if (e.ability > 0) return;
    switch (ab) {
      case 'leap':
        e.ability = 7;
        e.dist = Math.min(e.road.length - 40, e.dist + 110);
        e.blocker = null;
        this.place(e);
        this.emit('leap', { x: e.x, y: e.y });
        break;
      case 'regen':
        e.ability = 1;
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.012);
        break;
      case 'dash':
        e.ability = 6;
        e.dash = 1.1;
        e.blocker = null;
        this.emit('dash', { x: e.x, y: e.y });
        break;
      case 'steal': {
        e.ability = 5;
        const s = Math.min(this.gold, 6 + Math.floor(this.lv.n / 3));
        this.gold -= s;
        if (s > 0) this.emit('steal', { x: e.x, y: e.y, amount: s });
        break;
      }
      case 'slam':
        e.ability = 8;
        this.stunTowers(e.x, e.y, 210, 2.5);
        this.emit('slam', { x: e.x, y: e.y, r: 210 });
        break;
      case 'stealth':
        e.ability = 7;
        e.hidden = 2.2;
        e.blocker = null;
        this.emit('stealth', { x: e.x, y: e.y });
        break;
      case 'summon':
        e.ability = 7;
        for (let i = 0; i < 3; i++) {
          const m = this.spawn(this.lv.n >= 30 ? 'mainecoon' : 'alley', false, 0);
          m.road = e.road;
          m.dist = Math.max(0, e.dist - 30 - i * 25);
          this.place(m);
        }
        this.emit('summon', { x: e.x, y: e.y });
        break;
      case 'frost':
        e.ability = 9;
        this.stunTowers(e.x, e.y, 180, 1.8);
        this.emit('frost', { x: e.x, y: e.y, r: 180 });
        break;
      case 'emperor':
        e.ability = e.phase === 3 ? 6 : 9;
        this.stunTowers(e.x, e.y, 260, 1.6);
        this.emit('roar', { x: e.x, y: e.y, r: 260 });
        break;
      default:
        e.ability = 99;
    }
  }

  emperorPhase(e) {
    this.emit('phase', { x: e.x, y: e.y, phase: e.phase });
    const court = e.phase === 2 ? ['puma', 'panther'] : ['cheetah', 'jaguar'];
    court.forEach((id, i) => {
      const b = this.spawn(id, true, i % this.lv.roads.length);
      b.dist = 0;
      this.place(b);
    });
    this.bossOnField = e;
    e.stun = 1.2;
  }

  stunTowers(x, y, r, t) {
    for (const tw of this.towers) if (Math.hypot(tw.x - x, tw.y - y) < r) tw.stun = Math.max(tw.stun, t);
  }

  guardDown(g) {
    if (g === this.hero) {
      g.dead = 9;
      g.hp = 0;
      this.emit('heroDown', { x: g.x, y: g.y });
    } else {
      g.dead = 8;
      g.hp = 0;
      this.emit('guardDown', { x: g.x, y: g.y });
    }
    for (const e of this.enemies) if (e.blocker === g) e.blocker = null;
    g.target = null;
  }

  /** Towers deal more damage with the hero's strength, their own clan and party buffs. */
  towerMul(t) {
    let m = this.strengthMul;
    if (t.clan === this.hero.clan) m *= 1 + CLAN_BONUS;
    if (t.buff) m *= 1 + t.buff;
    return m;
  }

  inRange(t, e, range) {
    if (e.dead || e.hidden > 0) return false;
    const dy = (e.y - t.y) * 1.15; // a slightly flattened circle feels right in this perspective
    return (e.x - t.x) * (e.x - t.x) + dy * dy <= range * range;
  }

  pickTarget(t, range, air, mode = 'first') {
    let best = null, bv = -1;
    for (const e of this.enemies) {
      if (e.flying && !air) continue;
      if (!this.inRange(t, e, range)) continue;
      const v = mode === 'strong' ? e.hp : this.progress(e);
      if (v > bv) { bv = v; best = e; }
    }
    return best;
  }

  updateTowers() {
    // party buffs first
    for (const t of this.towers) t.buff = 0;
    for (const c of this.towers) {
      if (c.clan !== 'calico' || c.stun > 0) continue;
      const st = TOWERS.calico.levels[c.level - 1];
      for (const t of this.towers) {
        if (t === c || t.clan === 'calico') continue;
        if (Math.hypot(t.x - c.x, t.y - c.y) <= st.range) t.buff = Math.max(t.buff, st.buffDmg);
      }
    }
    for (const t of this.towers) {
      if (t.action !== 'idle') {
        t.actionT += DT * 2.2;
        if (t.actionT >= 1) { t.action = 'idle'; t.actionT = 0; }
      }
      if (t.stun > 0) { t.stun -= DT; t.beamTarget = null; continue; }
      const def = TOWERS[t.clan];
      const st = def.levels[t.level - 1];
      const rateMul = 1 - (t.buff ? TOWERS.calico.levels[0].buffRate + t.buff * 0.3 : 0);
      if (def.barracks) {
        // retrain fallen guards
        for (const g of this.guards) {
          if (g.tower !== t || g.dead <= 0) continue;
          g.dead -= DT;
          if (g.dead <= 0) { g.dead = 0; g.hp = g.maxHp; g.x = t.x; g.y = t.y; this.emit('guardUp', { x: t.x, y: t.y }); }
        }
        continue;
      }
      if (def.beam) {
        const target = t.beamTarget && this.inRange(t, t.beamTarget, st.range) && !t.beamTarget.dead ? t.beamTarget : this.pickTarget(t, st.range, true);
        if (target !== t.beamTarget) t.beamT = 0;
        t.beamTarget = target;
        if (target) {
          t.beamT += DT;
          t.facing = target.x >= t.x ? 1 : -1;
          // the beam heats up: more damage the longer it stays on one target
          const heat = 1 + Math.min(1, t.beamT / 2.5);
          this.damage(target, st.dps * DT * heat * this.towerMul(t), 'laser', { pierce: st.pierce, clan: 'iron', level: t.level });
        }
        continue;
      }
      t.cd -= DT;
      if (def.support) {
        if (st.confetti && t.cd <= 0) {
          const e = this.pickTarget(t, st.range, false);
          if (e) {
            t.cd = st.confetti * rateMul;
            t.action = 'throw';
            t.actionT = 0;
            for (const o of this.enemies) {
              if (Math.hypot(o.x - e.x, o.y - e.y) < 70 && !o.flying) {
                this.damage(o, 12 * t.level * this.towerMul(t), 'magic', t);
                if (st.stun && !o.boss) o.stun = Math.max(o.stun, st.stun);
              }
            }
            this.emit('confetti', { x: e.x, y: e.y, from: t });
          }
        }
        continue;
      }
      if (t.cd > 0) continue;
      const mode = t.clan === 'egyptian' ? 'strong' : 'first';
      const target = this.pickTarget(t, st.range, def.air, mode);
      if (!target) continue;
      t.cd = st.rate * rateMul;
      t.facing = target.x >= t.x ? 1 : -1;
      t.action = t.clan === 'black' || t.clan === 'egyptian' ? 'cast' : 'throw';
      t.actionT = 0;
      const dmg = st.dmg * this.towerMul(t);
      switch (t.clan) {
        case 'tabby': {
          const targets = [target];
          if (st.multishot) {
            const other = this.enemies.find((e) => e !== target && this.inRange(t, e, st.range) && (!e.flying || def.air));
            if (other) targets.push(other);
          }
          for (const e of targets) this.shoot('yarn', t, e, dmg, { speed: 620 });
          this.emit('shot', { clan: 'tabby', x: t.x, y: t.y });
          break;
        }
        case 'ginger':
          this.lob(t, target, dmg, st.splash, st.cluster);
          this.emit('shot', { clan: 'ginger', x: t.x, y: t.y });
          break;
        case 'black':
          this.shoot('hex', t, target, dmg, { speed: 480, magic: true, curse: st.curse, chain: st.chain || 0 });
          this.emit('shot', { clan: 'black', x: t.x, y: t.y });
          break;
        case 'white': {
          // a spray cone: everything near the target gets slowed
          let hit = 0;
          for (const e of this.enemies) {
            if (e.dead || Math.hypot(e.x - target.x, e.y - target.y) > 75) continue;
            this.damage(e, dmg, 'magic', t);
            const slow = e.boss ? st.slow * 0.5 : st.slow;
            e.slow = Math.max(e.slow, slow);
            e.slowT = Math.max(e.slowT, st.slowTime);
            if (st.freeze && !e.boss && this.r() < st.freeze) e.stun = Math.max(e.stun, 1.2);
            hit++;
          }
          this.emit('spray', { from: t, x: target.x, y: target.y, n: hit });
          break;
        }
        case 'egyptian':
          this.damage(target, dmg, 'magic', t);
          if (st.burn && !target.dead) { target.burnT = 3; target.burnDps = dmg * 0.12; }
          for (const e of this.enemies) {
            if (e !== target && !e.dead && Math.hypot(e.x - target.x, e.y - target.y) < 45) this.damage(e, dmg * 0.4, 'magic', t);
          }
          this.emit('sunbeam', { x: target.x, y: target.y, from: t });
          break;
        default:
          break;
      }
    }
  }

  shoot(kind, t, e, dmg, o) {
    this.shots.push({ kind, x: t.x + 12 * t.facing, y: t.y - 72, target: e, tx: e.x, ty: e.y, dmg, tower: t, life: 2.5, spin: 0, ...o });
  }

  lob(t, e, dmg, splash, cluster) {
    // aim where the target will be when the hairball lands
    const flight = 0.95;
    const lead = e.speed * (1 - e.slow) * flight;
    const p = pointAt(e.road, Math.min(e.road.length, e.dist + lead));
    this.shots.push({ kind: 'hairball', x: t.x + 10 * t.facing, y: t.y - 80, sx: t.x + 10 * t.facing, sy: t.y - 80, tx: p.x, ty: p.y, t: 0, dur: flight, dmg, splash, cluster, tower: t, spin: 0 });
  }

  updateShots() {
    const keep = [];
    for (const s of this.shots) {
      s.spin += DT * 12;
      if (s.kind === 'hairball' || s.kind === 'cluster') {
        s.t += DT;
        const k = Math.min(1, s.t / s.dur);
        s.x = s.sx + (s.tx - s.sx) * k;
        s.y = s.sy + (s.ty - s.sy) * k - Math.sin(k * Math.PI) * (s.kind === 'cluster' ? 60 : 150);
        if (k >= 1) {
          this.explode(s);
          continue;
        }
        keep.push(s);
        continue;
      }
      const e = s.target;
      if (e && !e.dead) { s.tx = e.x; s.ty = e.y - (e.flying ? 70 : 30) * e.size; }
      const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.hypot(dx, dy);
      const step = s.speed * DT;
      s.life -= DT;
      if (d <= step + 4 || s.life <= 0) {
        if (e && !e.dead) this.hitShot(s, e);
        continue;
      }
      s.x += (dx / d) * step;
      s.y += (dy / d) * step;
      s.angle = Math.atan2(dy, dx);
      keep.push(s);
    }
    this.shots = keep;
  }

  hitShot(s, e) {
    if (e.def.dodge && !s.magic && this.r() < e.def.dodge) {
      this.emit('dodge', { x: e.x, y: e.y });
      return;
    }
    this.damage(e, s.dmg, s.magic ? 'magic' : 'physical', s.tower);
    if (s.curse && !e.dead) { e.curse = s.curse; e.curseT = 3; }
    this.emit('hit', { kind: s.kind, x: e.x, y: e.y - 30 * e.size, armor: e.armor > 0.3 && !s.magic });
    if (s.chain > 0) {
      const next = this.enemies.find((o) => !o.dead && o !== e && Math.hypot(o.x - e.x, o.y - e.y) < 130);
      if (next) this.shots.push({ ...s, x: e.x, y: e.y - 30, target: next, chain: s.chain - 1, dmg: s.dmg * 0.7, life: 1.5 });
    }
  }

  explode(s) {
    let n = 0;
    for (const e of this.enemies) {
      if (e.dead || e.flying) continue;
      const d = Math.hypot(e.x - s.tx, e.y - s.ty);
      if (d > s.splash) continue;
      this.damage(e, s.dmg * (d < s.splash * 0.4 ? 1 : 0.6), 'physical', s.tower);
      n++;
    }
    this.emit('explode', { x: s.tx, y: s.ty, r: s.splash, small: s.kind === 'cluster' });
    if (s.cluster) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + this.r();
        this.shots.push({ kind: 'cluster', sx: s.tx, sy: s.ty, x: s.tx, y: s.ty, tx: s.tx + Math.cos(a) * 55, ty: s.ty + Math.sin(a) * 35, t: 0, dur: 0.45, dmg: s.dmg * 0.35, splash: s.splash * 0.55, tower: s.tower, spin: 0 });
      }
    }
  }

  updateGuards() {
    for (const g of this.guards) {
      if (g.dead > 0) continue;
      const t = g.tower;
      const st = TOWERS.grey.levels[t.level - 1];
      g.armor = st.armor;
      if (g.action !== 'walk' && g.action !== 'idle') {
        g.actionT += DT * 2.5;
        if (g.actionT >= 1) { g.action = 'idle'; g.actionT = 0; }
      }
      // pick an enemy near the rally point
      if (!g.target || g.target.dead || g.target.flying || Math.hypot(g.target.x - t.rally.x, g.target.y - t.rally.y) > st.range * 0.75) {
        g.target = null;
        let best = null, bd = 1e9;
        for (const e of this.enemies) {
          if (e.dead || e.flying || e.hidden > 0) continue;
          const dr = Math.hypot(e.x - t.rally.x, e.y - t.rally.y);
          if (dr > st.range * 0.7) continue;
          const taken = e.blocker && e.blocker !== g;
          const d = Math.hypot(e.x - g.x, e.y - g.y) + (taken ? 120 : 0);
          if (d < bd) { bd = d; best = e; }
        }
        g.target = best;
      }
      let tx = g.hx, ty = g.hy;
      if (g.target) {
        const e = g.target;
        tx = e.x - 20 * (e.facing || 1);
        ty = e.y;
        if (!e.blocker && Math.hypot(e.x - g.x, e.y - g.y) < 34) e.blocker = g;
      }
      const dx = tx - g.x, dy = ty - g.y, d = Math.hypot(dx, dy);
      if (d > 3) {
        const sp = 95 * DT;
        g.x += (dx / d) * Math.min(d, sp);
        g.y += (dy / d) * Math.min(d, sp);
        g.facing = dx >= 0 ? 1 : -1;
        g.walk += sp * 0.18;
        if (g.action === 'idle') g.action = 'walk';
      } else if (g.action === 'walk') g.action = 'idle';
      g.cd -= DT;
      if (g.target && Math.hypot(g.target.x - g.x, g.target.y - g.y) < 40 && g.cd <= 0) {
        g.cd = st.rate;
        g.facing = g.target.x >= g.x ? 1 : -1;
        g.action = 'attack';
        g.actionT = 0;
        this.damage(g.target, st.dmg * this.strengthMul, 'physical', t);
        this.emit('melee', { x: g.target.x, y: g.target.y - 20 });
      }
      if (!g.target && g.hp < g.maxHp) g.hp = Math.min(g.maxHp, g.hp + g.maxHp * 0.05 * DT);
    }
  }

  updateHero(idleOnly) {
    const h = this.hero;
    if (h.action !== 'walk' && h.action !== 'idle') {
      h.actionT += DT * 2.4;
      if (h.actionT >= 1) { h.action = 'idle'; h.actionT = 0; }
    }
    if (h.dead > 0) {
      h.dead -= DT;
      if (h.dead <= 0) {
        h.dead = 0;
        h.hp = h.maxHp;
        const p = this.lv.castle;
        h.x = p.x - 60;
        h.y = p.y;
        h.tx = h.x;
        h.ty = h.y;
        this.emit('heroUp', { x: h.x, y: h.y });
      }
      return;
    }
    if (h.ability > 0) h.ability = Math.max(0, h.ability - DT);
    // walk to the ordered point
    const dx = h.tx - h.x, dy = h.ty - h.y, d = Math.hypot(dx, dy);
    if (d > 3) {
      const sp = 125 * DT;
      h.x += (dx / d) * Math.min(d, sp);
      h.y += (dy / d) * Math.min(d, sp);
      h.facing = dx >= 0 ? 1 : -1;
      h.walk += sp * 0.16;
      if (h.action === 'idle') h.action = 'walk';
    } else if (h.action === 'walk') h.action = 'idle';
    if (idleOnly) return;
    // fight anything close
    if (!h.target || h.target.dead || Math.hypot(h.target.x - h.x, h.target.y - h.y) > 90) {
      h.target = null;
      let bd = 80;
      for (const e of this.enemies) {
        if (e.dead || e.hidden > 0) continue;
        const dd = Math.hypot(e.x - h.x, e.y - h.y);
        if (dd < bd) { bd = dd; h.target = e; }
      }
    }
    if (h.target) {
      const e = h.target;
      if (!e.flying && !e.blocker && Math.hypot(e.x - h.x, e.y - h.y) < 40) e.blocker = h;
      h.cd -= DT;
      if (h.cd <= 0 && Math.hypot(e.x - h.x, e.y - h.y) < 70) {
        h.cd = h.rate;
        h.facing = e.x >= h.x ? 1 : -1;
        h.action = 'attack';
        h.actionT = 0;
        this.damage(e, h.dmg * (e.flying ? 0.6 : 1), 'physical', null);
        this.emit('heroHit', { x: e.x, y: e.y - 25 });
      }
    } else if (h.hp < h.maxHp) h.hp = Math.min(h.maxHp, h.hp + h.regen * DT);
    if (h.hp <= 0 && !h.dead) this.guardDown(h);
  }

  /** XP, stamina and strength earned by winning this level. */
  rewards() {
    const boss = this.lv.boss;
    return {
      xp: Math.round(120 + this.lv.n * 25 + this.score / 20 + (this.stars || 0) * 40),
      stamina: boss === 'mega' || boss === 'boss' ? 3 : boss === 'mini' ? 2 : 1,
      strength: boss === 'mega' || boss === 'boss' ? 3 : boss === 'mini' ? 2 : 1,
    };
  }

  drainEvents() {
    const ev = this.events;
    this.events = [];
    return ev;
  }
}

export { CLANS };
