// A computer commander. It plays the demo mode and the balance tests: it
// builds a mix of towers on the spots that cover the most road, upgrades
// them, steers the hero to the front line and uses the special ability.

import { TOWERS, TOWER_ORDER } from './roster.js';

export class AI {
  constructor(game, opts = {}) {
    this.g = game;
    this.think = 0;
    this.skill = opts.skill ?? 1; // 0..1: lower is sloppier
    this.callEarly = opts.callEarly ?? true;
    this.order = game.towerSpots.map((s, i) => i).sort((a, b) => game.towerSpots[b].cover - game.towerSpots[a].cover);
    this.plan = this.makePlan();
  }

  makePlan() {
    const g = this.g, n = g.lv.n;
    const avail = TOWER_ORDER.filter((c) => TOWERS[c].unlock <= n);
    // a cycle that mixes damage types, with barracks early to hold the line
    const pref = ['tabby', 'grey', 'ginger', 'black', 'tabby', 'white', 'iron', 'ginger', 'egyptian', 'black', 'calico', 'iron', 'tabby', 'egyptian', 'ginger', 'iron', 'black', 'calico'];
    return pref.filter((c) => avail.includes(c));
  }

  update(dt) {
    const g = this.g;
    if (g.state === 'ready') { g.nextWave(); return; }
    if (g.state !== 'playing') return;
    this.think -= dt;
    this.heroUpdate();
    if (this.think > 0) return;
    this.think = 0.6 + (1 - this.skill) * 1.5;
    // build on the best free spot, or upgrade the most useful tower
    const free = this.order.filter((i) => !g.towerSpots[i].tower);
    const built = g.towers.length;
    const next = this.plan[built % this.plan.length];
    const upg = g.towers.filter((t) => t.level < 3).sort((a, b) => g.towerSpots[b.spot].cover - g.towerSpots[a.spot].cover)[0];
    const wantBuild = free.length && (built < 4 || !upg || g.gold >= TOWERS[next].cost[0] && built < 6 + g.waveIndex * 1.2);
    if (wantBuild && g.gold >= TOWERS[next].cost[0]) {
      // barracks next to the road's middle, others where they see most road
      g.build(free[0], next);
    } else if (upg && g.gold >= g.upgradeCost(upg)) {
      g.upgrade(upg);
    } else if (!free.length && upg == null && this.callEarly && g.canCallWave() && g.enemies.length < 4) {
      g.nextWave();
    }
    if (this.callEarly && g.canCallWave() && g.enemies.length === 0 && g.waveTimer < 12 && g.lives === g.maxLives) g.nextWave();
  }

  heroUpdate() {
    const g = this.g, h = g.hero;
    if (h.dead > 0) return;
    // stand in front of the invader that has come furthest, but not alone at the gate
    let lead = null, lp = -1;
    for (const e of g.enemies) {
      if (e.dead || e.flying) continue;
      const p = e.dist / e.road.length;
      if (p > lp) { lp = p; lead = e; }
    }
    if (lead && (Math.hypot(lead.x - h.tx, lead.y - h.ty) > 50)) {
      if (h.hp > h.maxHp * 0.3) g.moveHero(lead.x + 25, lead.y);
    }
    if (h.ability <= 0) {
      let n = 0;
      for (const e of g.enemies) if (!e.dead && Math.hypot(e.x - h.x, e.y - h.y) < 150) n += e.boss ? 4 : 1;
      if (n >= 4) g.heroAbility();
    }
  }
}
