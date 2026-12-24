// The forty levels. Each level is generated from its number: a winding
// road (or two) across a 16x9 grid, build spots along the road, scenery and
// the waves of invaders. Generation is deterministic, so level 17 is always
// the same level 17.

import { W, H, LEVELS } from './config.js';
import { N_ } from './i18n.js';
import { rng } from './rng.js';
import { ENEMIES, BOSSES } from './roster.js';

const COLS = 16, ROWS = 9, CELL = 100;

export const LEVEL_NAMES = [
  N_('Sunbeam Lane'), N_('Garbage Can Gulch'), N_('Picket Fence Pass'), N_('Laundry Line Lookout'), N_('Lynx at the Gate'),
  N_('Flowerpot Plaza'), N_('The Sleeping Dog Detour'), N_('Spots Before Your Eyes'), N_('Mailbox Mayhem'), N_('Turbo Chita\'s Sprint'),
  N_('Smelly Pier'), N_('Crate Expectations'), N_('Tuna Tuesday'), N_('Net Profit'), N_('Puma Pete\'s Heist'),
  N_('Lighthouse Lane'), N_('Barnacle Boulevard'), N_('Return of the Tufts'), N_('Seagull Squabble'), N_('El Jaguar Grande\'s Ring'),
  N_('Sandbox of Doom'), N_('Pyramid Scheme'), N_('Oasis Optional'), N_('Riddles of the Sphinx'), N_('Velvet Shadows'),
  N_('Valley of the Cat Kings'), N_('Mummy\'s Nap Time'), N_('Scarab Shuffle'), N_('The Great Litterbox Dunes'), N_('General Stripes Attacks'),
  N_('Golden Grasslands'), N_('Acacia Ambush'), N_('Watering Hole Wars'), N_('Termite Towers'), N_('Snow in the Savannah?!'),
  N_('Stampede Street'), N_('The Roaring Ridge'), N_('Big Cat Reunion'), N_('Gates of the Lion Palace'), N_('Emperor Lionel\'s Last Stand'),
];

// Which big cat shows up where. 'boss' levels end with a big boss, 'mini'
// levels with a smaller one; later levels bring old foes back as escorts.
const BOSS_PLAN = {
  5: ['lynx'], 8: ['leopard'], 10: ['cheetah'], 15: ['puma'], 18: ['lynx', 'leopard'], 20: ['jaguar'],
  25: ['panther'], 28: ['puma', 'leopard'], 30: ['tiger'], 33: ['cheetah'], 35: ['snowleopard'], 38: ['panther', 'snowleopard', 'puma'],
  39: ['jaguar'], 40: ['lion'],
};

export function bossKind(n) {
  if (n === 40) return 'mega';
  if (n % 10 === 0) return 'boss';
  return BOSS_PLAN[n] ? 'mini' : false;
}

// --- roads ------------------------------------------------------------------

function walk(r, opt, occupied) {
  // A self-avoiding walk from the left edge to the right edge. Cells next to
  // earlier parts of the road are refused, so roads never touch themselves
  // and there is grass between parallel stretches for towers.
  for (let attempt = 0; attempt < 400; attempt++) {
    const cells = [];
    const occ = new Set(occupied);
    let c = 0, row = opt.startRow ?? r.int(1, ROWS - 2);
    let dir = 'R';
    const key = (x, y) => x + ',' + y;
    const near = (x, y) => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        if (occ.has(key(x + dx, y + dy))) return true;
      }
      return false;
    };
    cells.push([c, row]);
    occ.add(key(c, row));
    let ok = true, steps = 0;
    while (c < COLS - 1 && steps++ < 200) {
      // choose a direction and a run length
      let choices;
      if (dir === 'R') choices = [['U', opt.turn], ['D', opt.turn], ['R', 1]];
      else if (dir === 'L') choices = [['U', 1], ['D', 1]];
      else choices = [['R', 1.2], ['L', opt.back]];
      const total = choices.reduce((a, b) => a + b[1], 0);
      let pick = r() * total, nd = choices[0][0];
      for (const [d, w] of choices) { if ((pick -= w) <= 0) { nd = d; break; } }
      const len = nd === 'R' ? r.int(opt.hmin, opt.hmax) : nd === 'L' ? r.int(2, 3) : r.int(opt.vmin, opt.vmax);
      const dx = nd === 'R' ? 1 : nd === 'L' ? -1 : 0, dy = nd === 'D' ? 1 : nd === 'U' ? -1 : 0;
      const run = [];
      let x = c, y = row, good = true;
      for (let i = 0; i < len; i++) {
        x += dx;
        y += dy;
        if (y < 1 || y > ROWS - 1 || x < 0 || x > COLS - 1 || occ.has(key(x, y))) { good = false; break; }
        // only the cell we just left may touch the new one
        const prev = i === 0 ? [c, row] : run[i - 1];
        const saved = occ.has(key(prev[0], prev[1]));
        occ.delete(key(prev[0], prev[1]));
        const before = i === 0 ? cells[cells.length - 2] : i === 1 ? [c, row] : run[i - 2];
        if (before) occ.delete(key(before[0], before[1]));
        const bad = near(x, y);
        if (saved) occ.add(key(prev[0], prev[1]));
        if (before) occ.add(key(before[0], before[1]));
        if (bad) { good = false; break; }
        run.push([x, y]);
        occ.add(key(x, y));
      }
      if (!good || run.length === 0) {
        for (const [x2, y2] of run) occ.delete(key(x2, y2));
        if (steps > 120) { ok = false; break; }
        continue;
      }
      // a vertical run must be followed by a horizontal one
      cells.push(...run);
      [c, row] = run[run.length - 1];
      dir = nd;
    }
    if (!ok || c < COLS - 1) continue;
    if (cells.length < opt.minLen || cells.length > opt.maxLen) continue;
    if (opt.endRow != null && row !== opt.endRow) continue;
    return cells;
  }
  return null;
}

/** Cell centres -> a smooth polyline sampled every few pixels. */
function smooth(cells) {
  const pts = cells.map(([c, r]) => [c * CELL + CELL / 2, r * CELL + CELL / 2 + 10]);
  // extend off-screen at the start and into the castle at the end
  pts.unshift([pts[0][0] - 160, pts[0][1]]);
  const last = pts[pts.length - 1];
  pts.push([W + 40, last[1]]);
  // simplify to corners
  const corners = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const d1x = b[0] - a[0], d1y = b[1] - a[1], d2x = c[0] - b[0], d2y = c[1] - b[1];
    if (Math.sign(d1x) !== Math.sign(d2x) || Math.sign(d1y) !== Math.sign(d2y)) corners.push(b);
  }
  corners.push(pts[pts.length - 1]);
  // rounded corners with quadratic curves
  const out = [];
  const R = 46;
  const push = (x, y) => {
    const p = out[out.length - 1];
    if (p && Math.hypot(p[0] - x, p[1] - y) < 0.01) return;
    out.push([x, y]);
  };
  push(corners[0][0], corners[0][1]);
  for (let i = 1; i < corners.length - 1; i++) {
    const a = corners[i - 1], b = corners[i], c = corners[i + 1];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const r1 = Math.min(R, l1 / 2), r2 = Math.min(R, l2 / 2);
    const p1 = [b[0] - ((b[0] - a[0]) / l1) * r1, b[1] - ((b[1] - a[1]) / l1) * r1];
    const p2 = [b[0] + ((c[0] - b[0]) / l2) * r2, b[1] + ((c[1] - b[1]) / l2) * r2];
    push(p1[0], p1[1]);
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      const x = (1 - t) * (1 - t) * p1[0] + 2 * (1 - t) * t * b[0] + t * t * p2[0];
      const y = (1 - t) * (1 - t) * p1[1] + 2 * (1 - t) * t * b[1] + t * t * p2[1];
      push(x, y);
    }
  }
  push(corners[corners.length - 1][0], corners[corners.length - 1][1]);
  // resample evenly
  const samples = [];
  let acc = 0;
  for (let i = 0; i < out.length - 1; i++) {
    const [x1, y1] = out[i], [x2, y2] = out[i + 1];
    const l = Math.hypot(x2 - x1, y2 - y1);
    let d = samples.length ? (samples.length * 4 - acc) : 0;
    for (; d <= l; d += 4) {
      const t = d / l;
      samples.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, a: Math.atan2(y2 - y1, x2 - x1) });
    }
    acc += l;
  }
  return { points: samples, step: 4, length: (samples.length - 1) * 4, corners: out };
}

/** Join road b onto road a where they first meet (or near the castle). */
function merge(b, a) {
  const P = b.points, Q = a.points;
  let cut = -1, join = -1;
  for (let i = Math.floor(P.length * 0.3); i < P.length && cut < 0; i++) {
    for (let j = Math.floor(Q.length * 0.25); j < Q.length; j += 2) {
      if (Math.hypot(P[i].x - Q[j].x, P[i].y - Q[j].y) < 30) { cut = i; join = j; break; }
    }
  }
  const pts = [];
  if (cut < 0) {
    cut = P.findIndex((p) => p.x >= W - 260);
    join = Q.findIndex((q) => q.x >= W - 120);
    if (cut < 0) cut = P.length - 1;
    if (join < 0) join = Q.length - 1;
    pts.push(...P.slice(0, cut));
    const p = P[cut], q = Q[join];
    const l = Math.hypot(q.x - p.x, q.y - p.y), steps = Math.max(1, Math.round(l / 4));
    const ang = Math.atan2(q.y - p.y, q.x - p.x);
    for (let k = 0; k < steps; k++) pts.push({ x: p.x + ((q.x - p.x) * k) / steps, y: p.y + ((q.y - p.y) * k) / steps, a: ang });
  } else pts.push(...P.slice(0, cut));
  pts.push(...Q.slice(join));
  return { points: pts, step: 4, length: (pts.length - 1) * 4, merged: true };
}

/** Position on a road at distance d (px). */
export function pointAt(path, d) {
  const i = Math.max(0, Math.min(path.points.length - 1, d / path.step));
  const i0 = Math.floor(i), i1 = Math.min(path.points.length - 1, i0 + 1), f = i - i0;
  const a = path.points[i0], b = path.points[i1];
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, a: a.a };
}

function distToPaths(paths, x, y) {
  let best = 1e9;
  for (const p of paths) for (let i = 0; i < p.points.length; i += 2) {
    const q = p.points[i];
    const d = (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y);
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function placeSpots(r, paths, count) {
  const spots = [];
  const tryAdd = (x, y) => {
    if (x < 70 || x > W - 150 || y < 150 || y > H - 40) return false;
    const d = distToPaths(paths, x, y);
    if (d < 74 || d > 135) return false;
    for (const s of spots) if (Math.hypot(s.x - x, s.y - y) < 112) return false;
    spots.push({ x: Math.round(x), y: Math.round(y) });
    return true;
  };
  for (let pass = 0; pass < 3 && spots.length < count; pass++) {
    for (const p of paths) {
      for (let d = 140 + pass * 40; d < p.length - 80; d += 110 + r() * 40) {
        const q = pointAt(p, d);
        const side = r() < 0.5 ? 1 : -1;
        for (const sd of [side, -side]) {
          const off = 85 + r() * 25;
          if (tryAdd(q.x + Math.cos(q.a + Math.PI / 2) * off * sd, q.y + Math.sin(q.a + Math.PI / 2) * off * sd)) break;
        }
        if (spots.length >= count) break;
      }
    }
  }
  // how much road each spot covers decides how useful it is (used by the demo AI)
  for (const s of spots) {
    s.cover = 0;
    for (const p of paths) for (let i = 0; i < p.points.length; i += 5) {
      const q = p.points[i];
      if (Math.hypot(q.x - s.x, q.y - s.y) < 180) s.cover++;
    }
  }
  return spots;
}

function placeProps(r, world, paths, spots) {
  const props = [];
  const kinds = {
    1: ['tree', 'tree', 'bush', 'bush', 'flowers', 'flowers', 'trashcan', 'fence', 'pot', 'mailbox', 'rock', 'doghouse', 'laundry'],
    2: ['crate', 'crate', 'barrel', 'barrel', 'net', 'anchor', 'rope', 'post', 'fishpile', 'gull', 'lamp', 'buoy'],
    3: ['palm', 'palm', 'pyramid', 'obelisk', 'statue', 'rock', 'rock', 'cactus', 'urn', 'bones', 'dune'],
    4: ['acacia', 'acacia', 'grass', 'grass', 'grass', 'rock', 'rock', 'termite', 'bush', 'skull', 'baobab'],
  }[world];
  let tries = 0;
  while (props.length < 52 && tries++ < 3000) {
    const x = r.range(20, W - 20), y = r.range(110, H - 10);
    const kind = r.pick(kinds);
    const big = kind === 'pyramid' || kind === 'tree' || kind === 'acacia' || kind === 'baobab' || kind === 'palm' || kind === 'doghouse' || kind === 'laundry';
    const clear = big ? 95 : 55;
    if (distToPaths(paths, x, y) < clear) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < (big ? 95 : 62))) continue;
    if (x > W - 230 && Math.abs(y - paths[0].points[paths[0].points.length - 1].y) < 170) continue; // castle
    if (props.some((p) => Math.hypot(p.x - x, p.y - y) < (big ? 90 : 46))) continue;
    props.push({ kind, x: Math.round(x), y: Math.round(y), s: 0.8 + r() * 0.45, flip: r() < 0.5, seed: Math.floor(r() * 1e6) });
  }
  props.sort((a, b) => a.y - b.y);
  return props;
}

// --- waves --------------------------------------------------------------------

export function hpScale(n, wave) {
  return (1 + 0.065 * (n - 1) + 0.0016 * (n - 1) * (n - 1)) * (1 + 0.04 * wave);
}

function makeWaves(r, n, paths) {
  const world = Math.ceil(n / 10);
  const count = Math.min(13, 5 + Math.floor(n / 5));
  const pool = Object.entries(ENEMIES).filter(([, e]) => e.from <= n).map(([id]) => id);
  const flyers = pool.filter((id) => ENEMIES[id].flying);
  const ground = pool.filter((id) => !ENEMIES[id].flying);
  // the world's flavour: favour some invaders
  const favour = { 1: ['kitten', 'alley', 'sphynx'], 2: ['persian', 'siamese', 'scottish', 'mainecoon'], 3: ['mummy', 'bengal', 'sphynx', 'ragdoll'], 4: ['chonk', 'jetcat', 'mainecoon', 'bengal'] }[world];
  const waves = [];
  for (let w = 0; w < count; w++) {
    const groups = [];
    const budget = (14 + w * 5.5 + n * 1.6) * (1 + w / count);
    let spent = 0, delay = 0;
    const ngroups = 1 + Math.min(3, Math.floor((w + n / 6) / 3));
    for (let g = 0; g < ngroups; g++) {
      let type;
      if (flyers.length && w > 1 && r() < 0.18) type = r.pick(flyers);
      else if (r() < 0.45) {
        const fav = favour.filter((id) => pool.includes(id) && !ENEMIES[id].flying);
        type = fav.length ? r.pick(fav) : r.pick(ground);
      } else type = r.pick(ground);
      // the newest invader gets a debut in the first waves of its level
      const newest = ground.filter((id) => ENEMIES[id].from === n || ENEMIES[id].from === n - 1);
      if (newest.length && w === 1 && g === 0) type = newest[0];
      const e = ENEMIES[type];
      const cost = Math.max(1, e.hp / 30);
      const share = (budget - spent) / (ngroups - g);
      const num = Math.max(1, Math.min(type === 'kitten' ? 26 : 16, Math.round(share / cost)));
      spent += num * cost;
      const gap = Math.max(0.35, Math.min(2.2, 26 / e.speed * (e.hp > 250 ? 1.6 : 1)));
      groups.push({ type, count: num, gap, delay, path: paths > 1 ? (g % paths) : 0 });
      delay += num * gap * (0.45 + r() * 0.4);
    }
    waves.push({ groups });
  }
  // big cats
  const bosses = BOSS_PLAN[n];
  if (bosses) {
    const last = waves[waves.length - 1];
    let delay = last.groups.reduce((m, g) => Math.max(m, g.delay + g.count * g.gap), 0) + 3;
    bosses.forEach((b, i) => {
      last.groups.push({ type: b, boss: true, count: 1, gap: 1, delay: delay + i * 9, path: paths > 1 ? i % paths : 0 });
    });
    if (n === 40) {
      // the emperor brings his whole court one last time
      const pre = waves[waves.length - 2];
      pre.groups.push({ type: 'tiger', boss: true, count: 1, gap: 1, delay: 4, path: 0 });
    }
  }
  return waves;
}

// --- the level ------------------------------------------------------------------

const cache = new Map();

export function level(n) {
  if (cache.has(n)) return cache.get(n);
  const r = rng(0xca7 + n * 7919);
  const world = Math.ceil(n / 10);
  const k = (n - 1) % 10;
  const twoRoads = n >= 14 && (n % 3 !== 0 || n % 10 === 0);
  const opt = {
    turn: 0.9 + k * 0.08, back: k >= 4 ? 0.25 : 0, hmin: 1, hmax: k < 3 ? 4 : 3, vmin: 2, vmax: 4,
    minLen: 20 + Math.min(10, k), maxLen: 42,
  };
  let cells = walk(r, opt, []);
  if (!cells) cells = walk(r, { ...opt, back: 0, minLen: 16 }, []);
  const roads = [smooth(cells)];
  if (twoRoads) {
    // the second road starts elsewhere on the left edge and merges into the
    // first one, so every invader ends up at the castle gate
    const start = cells[0][1] <= 4 ? r.int(6, 8) : r.int(1, 2);
    const c2 = walk(r, { ...opt, back: 0, startRow: start, minLen: 14, maxLen: 40 }, []);
    if (c2) roads.push(merge(smooth(c2), roads[0]));
  }
  const spots = placeSpots(r, roads, Math.min(18, 11 + Math.floor(n / 5)));
  const props = placeProps(r, world, roads, spots);
  const end = roads[0].points[roads[0].points.length - 1];
  const lv = {
    n, world, name: LEVEL_NAMES[n - 1], roads, spots, props,
    castle: { x: W - 70, y: Math.max(200, Math.min(H - 120, end.y)) },
    waves: makeWaves(r, n, roads.length),
    boss: bossKind(n), bosses: BOSS_PLAN[n] || [],
    gold: 280 + Math.min(520, n * 14),
    seed: 0xca7 + n,
  };
  cache.set(n, lv);
  return lv;
}

export function allLevels() {
  const out = [];
  for (let i = 1; i <= LEVELS; i++) out.push(level(i));
  return out;
}

export function bossInfo(id) {
  return BOSSES[id];
}
