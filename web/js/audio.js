/*
 * Cat Conflict — procedural audio engine (music + sound effects).
 *
 * Everything is synthesized live with the WebAudio API: no audio files, no
 * libraries, no workers. Music is composed deterministically from a seed so
 * every one of the 40 levels has its own recognizable tune, with per-world
 * instrument palettes and boss variants. SFX are cartoon-style one-shots.
 *
 * Sections:
 *   1. Constants & state
 *   2. Context & buses (init, volumes, pause)
 *   3. Utilities (rng, node bag, envelopes, tone/noise helpers)
 *   4. Instruments (melodic + percussion)
 *   5. Composer (scales, progressions, motifs, song forms)
 *   6. Arrangement styles (per-world accompaniment renderers)
 *   7. Tracks (title/menu/map/…/level songs)
 *   8. Sequencer (lookahead scheduler, crossfades, intensity layers)
 *   9. Sound effects
 *  10. Public API
 *
 * Usage: call initAudio() from the first user gesture (click/key/touch).
 * Every other call is a safe no-op before that (playMusic is remembered and
 * started on init).
 */

// ===================================================================
// 1. CONSTANTS & STATE
// ===================================================================

const LOOKAHEAD = 0.12;     // seconds scheduled ahead of currentTime
const TICK_MS = 25;         // scheduler period
const XFADE = 1.2;          // default music crossfade
const MAX_VOICES = 24;      // concurrent sfx voices
const NAME_WINDOW = 0.06;   // same-name throttle window (s)
const NAME_MAX = 3;         // max voices of one name per window
const MUSIC_LEVEL = 0.55;   // internal headroom scalers
const SFX_LEVEL = 0.75;
// SFX that should never be dropped by the voice limiter.
const PRIORITY = new Set(['click', 'back', 'error', 'boss_warning', 'victory', 'defeat',
  'level_up', 'wave_start', 'wave_clear', 'life_lost', 'roar_mega']);

let ctx = null;
let masterGain = null, comp = null, musicBus = null, sfxBus = null, reverbIn = null;
let musicSend = null, sfxSend = null;
let noiseBuf = null, shapeCurve = null;
const vols = { master: 0.8, music: 0.6, sfx: 0.85 };
let muted = false;
let userPaused = false;
let intensity = 0.3;
let pendingMusic = null;      // playMusic() requested before initAudio()

const tracks = [];            // active music tracks (current + fading ones)
let current = null;           // current music track
let timer = null;
const songCache = new Map();

let voiceEnds = [];           // end times of active sfx voices
const recentByName = new Map();

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => clamp(+v || 0, 0, 1);
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
const R = Math.random;

// ===================================================================
// 2. CONTEXT & BUSES
// ===================================================================

function safeResume() {
  try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
}

function makeImpulse(sec) {
  const rate = ctx.sampleRate, len = Math.max(1, Math.floor(rate * sec));
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    const pre = Math.floor(rate * 0.012);
    for (let i = 0; i < len; i++) {
      const k = i / len;
      // darker as the tail decays: one-pole lowpass whose cutoff falls
      lp += ((Math.random() * 2 - 1) - lp) * (0.65 - 0.5 * k);
      d[i] = i < pre ? 0 : lp * Math.pow(1 - k, 2.6) * 0.9;
    }
  }
  return buf;
}

function buildGraph() {
  masterGain = ctx.createGain();
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 8;
  comp.ratio.value = 10;
  comp.attack.value = 0.004;
  comp.release.value = 0.22;
  masterGain.connect(comp);
  comp.connect(ctx.destination);

  musicBus = ctx.createGain();
  sfxBus = ctx.createGain();
  musicBus.connect(masterGain);
  sfxBus.connect(masterGain);

  // Shared reverb (generated impulse): bus sends -> HP -> convolver -> master
  reverbIn = ctx.createGain();
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 220;
  const conv = ctx.createConvolver();
  conv.buffer = makeImpulse(1.7);
  const ret = ctx.createGain(); ret.gain.value = 0.8;
  reverbIn.connect(hp); hp.connect(conv); conv.connect(ret); ret.connect(masterGain);
  musicSend = ctx.createGain(); musicSend.gain.value = 0.22;
  sfxSend = ctx.createGain(); sfxSend.gain.value = 0.12;
  musicBus.connect(musicSend); musicSend.connect(reverbIn);
  sfxBus.connect(sfxSend); sfxSend.connect(reverbIn);

  // Shared 2 s white-noise buffer
  const n = Math.floor(ctx.sampleRate * 2);
  noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < n; i++) nd[i] = Math.random() * 2 - 1;

  // Soft-clip curve for grit (roars, explosions)
  shapeCurve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; shapeCurve[i] = Math.tanh(x * 3); }
}

function applyVolumes(tc = 0.05) {
  if (!ctx) return;
  const t = ctx.currentTime;
  masterGain.gain.setTargetAtTime(muted ? 0 : vols.master, t, tc);
  musicBus.gain.setTargetAtTime(vols.music * MUSIC_LEVEL, t, tc);
  sfxBus.gain.setTargetAtTime(vols.sfx * SFX_LEVEL, t, tc);
}

// ===================================================================
// 3. UTILITIES
// ===================================================================

/** Deterministic PRNG (mulberry32). */
function mulberry32(a) {
  a = (a >>> 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A Bag collects the nodes of one note / one sfx voice. When the last
 * source stops, every node is disconnected so the graph never grows.
 */
class Bag {
  constructor() { this.n = []; this.last = null; this.lastT = 0; }
  node(x) { this.n.push(x); return x; }
  src(x, t0, t1, off) {
    if (off !== undefined) x.start(t0, off); else x.start(t0);
    x.stop(t1);
    this.n.push(x);
    if (t1 >= this.lastT) { this.lastT = t1; this.last = x; }
    return x;
  }
  done() {
    const n = this.n;
    if (this.last) this.last.onended = () => { for (const x of n) { try { x.disconnect(); } catch (e) { /* ignore */ } } };
  }
}

const osc = (B, type, f, t0, t1) => {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t0); return B.src(o, t0, t1);
};
const noiseSrc = (B, t0, t1, rate = 1) => {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  if (rate !== 1) s.playbackRate.value = rate;
  return B.src(s, t0, t1, Math.random() * 1.8);
};
const gain = (B, v = 0) => { const g = ctx.createGain(); g.gain.value = v; return B.node(g); };
const filt = (B, type, f, q = 0.707) => {
  const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return B.node(x);
};
const shaper = (B) => { const s = ctx.createWaveShaper(); s.curve = shapeCurve; return B.node(s); };
/** LFO -> depth gain -> target param. Returns the depth gain (automatable). */
const lfo = (B, rate, depth, target, t0, t1, type = 'sine') => {
  const o = osc(B, type, rate, t0, t1); const g = gain(B, depth); o.connect(g); g.connect(target); return g;
};
/** Silent source that keeps a voice's bag alive until t1 (for sfx built from instruments). */
const keep = (B, out, t0, t1) => { const o = osc(B, 'sine', 1, t0, t1); const g = gain(B, 0); o.connect(g); g.connect(out); };

/** Attack-hold-release envelope (release is exponential, click-free). */
function env(p, t, a, peak, hold, rel) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + a);
  if (hold > 0) p.setValueAtTime(peak, t + a + hold);
  p.setTargetAtTime(0, t + a + hold, Math.max(0.005, rel / 5));
  return t + a + hold + rel;
}
/** Percussive envelope. */
function perc(p, t, peak, dec, a = 0.003) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + a);
  p.setTargetAtTime(0, t + a, Math.max(0.003, dec / 5));
  return t + a + dec;
}

/** One oscillator tone with optional glide & lowpass. Returns the oscillator. */
function tn(B, out, t, { type = 'sine', f = 440, f2 = 0, glide = 0, dur = 0.2, vol = 0.3, a = 0.003, hold = 0, lp = 0, q = 0.7, det = 0 } = {}) {
  const end = t + a + hold + dur + 0.05;
  const x = osc(B, type, Math.max(1, f), t, end);
  if (det) x.detune.value = det;
  if (f2) x.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + (glide || (a + hold + dur * 0.7)));
  const g = gain(B);
  let s = x;
  if (lp) { const fl = filt(B, 'lowpass', lp, q); x.connect(fl); s = fl; }
  s.connect(g); g.connect(out);
  if (hold > 0) env(g.gain, t, a, vol, hold, dur); else perc(g.gain, t, vol, dur, a);
  return x;
}
/** Filtered noise burst with optional sweep. Returns the filter. */
function nz(B, out, t, { type = 'bandpass', f = 1000, f2 = 0, q = 0.8, dur = 0.2, vol = 0.3, a = 0.003, hold = 0, rate = 1 } = {}) {
  const end = t + a + hold + dur + 0.05;
  const n = noiseSrc(B, t, end, rate);
  const fl = filt(B, type, f, q);
  if (f2) { fl.frequency.setValueAtTime(f, t); fl.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + a + hold + dur); }
  const g = gain(B);
  n.connect(fl); fl.connect(g); g.connect(out);
  if (hold > 0) env(g.gain, t, a, vol, hold, dur); else perc(g.gain, t, vol, dur, a);
  return fl;
}

// ===================================================================
// 4. INSTRUMENTS
//    melodic: (dest, t, freq, dur, vel, opt)   drums: (dest, t, vel, ...)
// ===================================================================

/** Delayed vibrato helper. */
function vibrato(B, param, f, depth, rate, t, end, delay = 0.15) {
  const g = lfo(B, rate, 0, param, t, end);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(f * depth, t + delay + 0.25);
}

const I = {
  // ---- leads -------------------------------------------------------
  kazoo(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.15;
    const x = osc(B, 'sawtooth', f * 0.93, t, end);
    x.frequency.exponentialRampToValueAtTime(f, t + 0.06);
    lfo(B, 5 + R(), f * 0.013, x.frequency, t, end);
    const g = gain(B), b1 = filt(B, 'bandpass', 680, 2.5), b2 = filt(B, 'bandpass', 1550, 4);
    const lp = filt(B, 'lowpass', 2600, 0.8), lg = gain(B, 0.3), bg = gain(B, 1.6);
    x.connect(b1); x.connect(b2); x.connect(lp);
    b1.connect(bg); b2.connect(bg); bg.connect(g); lp.connect(lg); lg.connect(g); g.connect(d);
    env(g.gain, t, 0.025, 0.32 * v, Math.max(0, dur - 0.025), 0.1);
    B.done();
  },
  clarinet(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.15;
    const x = osc(B, 'square', f, t, end);
    vibrato(B, x.frequency, f, 0.009, 5.2, t, end);
    const lp = filt(B, 'lowpass', Math.min(f * 4, 3000), 1.1), g = gain(B);
    x.connect(lp); lp.connect(g); g.connect(d);
    env(g.gain, t, 0.035, 0.2 * v, Math.max(0, dur - 0.035), 0.09);
    B.done();
  },
  whistle(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.15;
    const x = osc(B, 'sine', f * 0.96, t, end);
    x.frequency.exponentialRampToValueAtTime(f, t + 0.05);
    vibrato(B, x.frequency, f, 0.012, 5.8, t, end, 0.1);
    const g = gain(B);
    x.connect(g);
    const n = noiseSrc(B, t, end), nb = filt(B, 'bandpass', f, 9), ng = gain(B, 0.35);
    n.connect(nb); nb.connect(ng); ng.connect(g);
    g.connect(d);
    env(g.gain, t, 0.03, 0.26 * v, Math.max(0, dur - 0.03), 0.08);
    B.done();
  },
  trumpet(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.15;
    const x = osc(B, 'sawtooth', f * 0.97, t, end), y = osc(B, 'square', f * 0.97, t, end);
    x.frequency.exponentialRampToValueAtTime(f, t + 0.04); y.frequency.exponentialRampToValueAtTime(f, t + 0.04);
    vibrato(B, x.frequency, f, 0.008, 5.5, t, end, 0.2);
    const yg = gain(B, 0.2), lp = filt(B, 'lowpass', 400, 1), pk = filt(B, 'peaking', 1400, 1.2), g = gain(B);
    pk.gain.value = 6;
    const top = Math.min(f * 7, 5000);
    lp.frequency.setValueAtTime(f * 1.5, t); lp.frequency.linearRampToValueAtTime(top, t + 0.05);
    lp.frequency.setTargetAtTime(top * 0.6, t + 0.06, 0.15);
    x.connect(lp); y.connect(yg); yg.connect(lp); lp.connect(pk); pk.connect(g); g.connect(d);
    env(g.gain, t, 0.03, 0.17 * v, Math.max(0, dur - 0.03), 0.1);
    B.done();
  },
  brass(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.2;
    const a = osc(B, 'sawtooth', f * 1.003, t, end), b = osc(B, 'sawtooth', f * 0.997, t, end);
    const lp = filt(B, 'lowpass', 300, 1.2), g = gain(B);
    const top = Math.min(f * (3 + 5 * v), 5000), lf = lp.frequency;
    lf.setValueAtTime(f * 1.2, t); lf.linearRampToValueAtTime(top, t + 0.05); lf.setTargetAtTime(top * 0.55, t + 0.06, 0.15);
    a.connect(lp); b.connect(lp); lp.connect(g); g.connect(d);
    env(g.gain, t, 0.03, 0.13 * v, Math.max(0, dur - 0.03), 0.14);
    B.done();
  },
  trombone(d, t, f, dur, v = 0.8, wob = false) {
    const B = new Bag(), end = t + dur + 0.25;
    const x = osc(B, 'sawtooth', f * 0.95, t, end);
    x.frequency.exponentialRampToValueAtTime(f, t + 0.09);
    const lp = filt(B, 'lowpass', 400, 4), g = gain(B);
    lp.frequency.setValueAtTime(350, t); lp.frequency.linearRampToValueAtTime(1500, t + 0.15);
    lp.frequency.linearRampToValueAtTime(700, t + dur);
    if (wob) {
      const vg = lfo(B, 5.2, 0, x.frequency, t, end); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.05, t + dur);
      const wg = lfo(B, 5.2, 0, lp.frequency, t, end); wg.gain.setValueAtTime(0, t); wg.gain.linearRampToValueAtTime(600, t + dur * 0.5);
    }
    x.connect(lp); lp.connect(g); g.connect(d);
    env(g.gain, t, 0.05, 0.3 * v, Math.max(0, dur - 0.05), 0.2);
    B.done();
  },
  accordion(d, t, f, dur, v = 0.7) {
    const B = new Bag(), end = t + dur + 0.12;
    const a = osc(B, 'square', f * 1.004, t, end), b = osc(B, 'square', f * 0.996, t, end);
    const c = osc(B, 'sawtooth', f * 2.003, t, end), cg = gain(B, 0.25);
    const lp = filt(B, 'lowpass', Math.min(2600, f * 6), 0.9), g = gain(B);
    a.connect(lp); b.connect(lp); c.connect(cg); cg.connect(lp); lp.connect(g); g.connect(d);
    env(g.gain, t, 0.035, 0.1 * v, Math.max(0, dur - 0.035), 0.08);
    B.done();
  },
  oud(d, t, f, dur, v = 0.8) {
    const B = new Bag(), dec = clamp(dur + 0.3, 0.35, 1.2), end = t + dec + 0.05;
    const x = osc(B, 'sawtooth', f * 1.015, t, end), y = osc(B, 'square', f * 0.998, t, end), yg = gain(B, 0.25);
    x.frequency.exponentialRampToValueAtTime(f, t + 0.035);
    const lp = filt(B, 'lowpass', 4000, 2), g = gain(B);
    lp.frequency.setValueAtTime(Math.min(f * 12, 6000), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(f * 1.4, 250), t + dec * 0.7);
    x.connect(lp); y.connect(yg); yg.connect(lp); lp.connect(g); g.connect(d);
    perc(g.gain, t, 0.3 * v, dec, 0.002);
    nz(B, d, t, { f: 2500, q: 1.5, dur: 0.03, vol: 0.07 * v, a: 0.001 });
    B.done();
  },
  ney(d, t, f, dur, v = 0.7) {
    const B = new Bag(), end = t + dur + 0.25;
    const x = osc(B, 'triangle', f * 0.97, t, end), s = osc(B, 'sine', f * 2, t, end), sg = gain(B, 0.12);
    x.frequency.linearRampToValueAtTime(f, t + 0.08);
    vibrato(B, x.frequency, f, 0.012, 4.8, t, end, 0.2);
    const n = noiseSrc(B, t, end), nb = filt(B, 'bandpass', f * 2, 3), ng = gain(B, 0.3), g = gain(B);
    x.connect(g); s.connect(sg); sg.connect(g); n.connect(nb); nb.connect(ng); ng.connect(g); g.connect(d);
    env(g.gain, t, 0.08, 0.27 * v, Math.max(0, dur - 0.08), 0.18);
    B.done();
  },
  // ---- mallets / plucks -----------------------------------------------
  pizz(d, t, f, dur, v = 0.6) {
    const B = new Bag(), dec = Math.min(0.5, 0.18 + dur * 0.5), end = t + dec + 0.05;
    const x = osc(B, 'triangle', f, t, end), y = osc(B, 'sawtooth', f * 1.002, t, end), yg = gain(B, 0.35);
    const lp = filt(B, 'lowpass', 2000, 1), g = gain(B);
    lp.frequency.setValueAtTime(Math.min(f * 10, 9000), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(f * 1.5, 200), t + dec);
    x.connect(lp); y.connect(yg); yg.connect(lp); lp.connect(g); g.connect(d);
    perc(g.gain, t, 0.33 * v, dec, 0.003);
    B.done();
  },
  xylo(d, t, f, dur, v = 0.6) {
    const B = new Bag(), end = t + 0.6, g = gain(B), g2 = gain(B);
    osc(B, 'sine', f, t, end).connect(g); osc(B, 'sine', f * 3.93, t, end).connect(g2);
    g.connect(d); g2.connect(d);
    perc(g.gain, t, 0.32 * v, 0.5, 0.002); perc(g2.gain, t, 0.1 * v, 0.12, 0.001);
    B.done();
  },
  glock(d, t, f, dur, v = 0.6) {
    const B = new Bag(), end = t + 1.4;
    [[1, 0.26, 1.3], [2.76, 0.09, 0.5], [5.4, 0.05, 0.25]].forEach(([r, a, dc]) => {
      const g = gain(B); osc(B, 'sine', f * r, t, end).connect(g); g.connect(d); perc(g.gain, t, a * v, dc, 0.001);
    });
    B.done();
  },
  celesta(d, t, f, dur, v = 0.6) {
    const B = new Bag(), end = t + 1.0;
    [[1, 0.26, 0.9], [2, 0.065, 0.5], [3.01, 0.03, 0.3]].forEach(([r, a, dc]) => {
      const g = gain(B); osc(B, 'sine', f * r, t, end).connect(g); g.connect(d); perc(g.gain, t, a * v, dc, 0.002);
    });
    B.done();
  },
  marimba(d, t, f, dur, v = 0.6) {
    const B = new Bag(), end = t + 0.65, g = gain(B), g2 = gain(B);
    osc(B, 'sine', f, t, end).connect(g); osc(B, 'sine', f * 4, t, end).connect(g2);
    g.connect(d); g2.connect(d);
    perc(g.gain, t, 0.3 * v, 0.55, 0.006); perc(g2.gain, t, 0.05 * v, 0.08, 0.002);
    B.done();
  },
  // ---- bass ---------------------------------------------------------------
  walkbass(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.2;
    const x = osc(B, 'triangle', f, t, end), s = osc(B, 'sine', f, t, end);
    const lp = filt(B, 'lowpass', 900, 1), g = gain(B), G = g.gain;
    lp.frequency.setValueAtTime(1400, t); lp.frequency.setTargetAtTime(450, t, 0.08);
    x.connect(lp); s.connect(lp); lp.connect(g); g.connect(d);
    G.setValueAtTime(0, t); G.linearRampToValueAtTime(0.29 * v, t + 0.006);
    G.setTargetAtTime(0.15 * v, t + 0.006, 0.12); G.setTargetAtTime(0, t + dur, 0.03);
    B.done();
  },
  tuba(d, t, f, dur, v = 0.8) {
    const B = new Bag(), end = t + dur + 0.15;
    const x = osc(B, 'sawtooth', f, t, end), s = osc(B, 'sine', f, t, end), sg = gain(B, 0.5);
    const lp = filt(B, 'lowpass', f * 2, 2), g = gain(B), lf = lp.frequency;
    lf.setValueAtTime(f * 1.2, t); lf.linearRampToValueAtTime(Math.min(f * 6, 1400), t + 0.04); lf.setTargetAtTime(f * 3, t + 0.04, 0.08);
    x.connect(lp); lp.connect(g); s.connect(sg); sg.connect(g); g.connect(d);
    env(g.gain, t, 0.03, 0.3 * v, Math.max(0, dur - 0.03), 0.08);
    B.done();
  },
  strings(d, t, f, dur, v = 0.7) {
    const B = new Bag(), end = t + dur + 0.15;
    const a = osc(B, 'sawtooth', f, t, end), b = osc(B, 'sawtooth', f * 1.005, t, end);
    const lp = filt(B, 'lowpass', 800, 1), g = gain(B);
    a.connect(lp); b.connect(lp); lp.connect(g); g.connect(d);
    env(g.gain, t, 0.02, 0.15 * v, Math.max(0, dur - 0.02), 0.1);
    B.done();
  },
  // ---- pads -------------------------------------------------------------
  drone(d, t, f, dur, v = 0.5) {
    const B = new Bag(), end = t + dur + 0.6;
    const a = osc(B, 'sawtooth', f, t, end), b = osc(B, 'sawtooth', f * 1.5, t, end), c = osc(B, 'sawtooth', f * 1.004, t, end);
    const bg = gain(B, 0.5), lp = filt(B, 'lowpass', 420, 1.5), g = gain(B);
    lfo(B, 0.25, 150, lp.frequency, t, end);
    a.connect(lp); c.connect(lp); b.connect(bg); bg.connect(lp); lp.connect(g); g.connect(d);
    env(g.gain, t, 0.35, 0.14 * v, Math.max(0, dur - 0.35), 0.5);
    B.done();
  },
  choir(d, t, f, dur, v = 0.5) {   // "ooh" formant pad
    const B = new Bag(), end = t + dur + 0.6;
    const a = osc(B, 'sawtooth', f, t, end), b = osc(B, 'sawtooth', f * 1.006, t, end);
    lfo(B, 4.5, f * 0.006, a.frequency, t, end);
    const f1 = filt(B, 'bandpass', 380, 4), f2 = filt(B, 'bandpass', 850, 6), lp = filt(B, 'lowpass', 900, 0.7);
    const fg = gain(B, 2.2), lg = gain(B, 0.25), g = gain(B);
    a.connect(f1); b.connect(f1); a.connect(f2); b.connect(f2); a.connect(lp);
    f1.connect(fg); f2.connect(fg); fg.connect(g); lp.connect(lg); lg.connect(g); g.connect(d);
    env(g.gain, t, 0.3, 0.12 * v, Math.max(0, dur - 0.3), 0.5);
    B.done();
  },
  organ(d, t, f, dur, v = 0.7) {
    const B = new Bag(), end = t + dur + 0.25, g = gain(B);
    [[1, 0.5], [2, 0.35], [3, 0.2], [4, 0.14]].forEach(([r, a]) => { const h = gain(B, a); osc(B, 'sine', f * r, t, end).connect(h); h.connect(g); });
    g.connect(d);
    env(g.gain, t, 0.008, 0.2 * v, Math.max(0, dur - 0.01), 0.18);
    B.done();
  },
  // ---- percussion (dest, t, vel, ...) ----------------------------------
  kick(d, t, v = 0.8) {
    const B = new Bag();
    tn(B, d, t, { f: 150, f2: 42, glide: 0.12, dur: 0.4, vol: 0.85 * v, a: 0.002 });
    nz(B, d, t, { type: 'highpass', f: 3000, dur: 0.012, vol: 0.1 * v, a: 0.001 });
    B.done();
  },
  snare(d, t, v = 0.6) {
    const B = new Bag();
    nz(B, d, t, { f: 1900, q: 0.8, dur: 0.18, vol: 0.5 * v });
    nz(B, d, t, { type: 'highpass', f: 5000, dur: 0.1, vol: 0.25 * v });
    tn(B, d, t, { type: 'triangle', f: 190, f2: 160, dur: 0.1, vol: 0.35 * v });
    B.done();
  },
  brush(d, t, v = 0.5, len = 0.3) {
    const B = new Bag();
    nz(B, d, t, { f: 3600, q: 0.6, dur: len * 0.6, vol: 0.3 * v, a: len * 0.45 });
    B.done();
  },
  hat(d, t, v = 0.4, open = false) {
    const B = new Bag();
    nz(B, d, t, { type: 'highpass', f: 7500, dur: open ? 0.3 : 0.05, vol: 0.3 * v, a: 0.001 });
    B.done();
  },
  ride(d, t, v = 0.4) {
    const B = new Bag();
    nz(B, d, t, { f: 7000, q: 1.2, dur: 0.35, vol: 0.3 * v, a: 0.001 });
    tn(B, d, t, { f: 3100, dur: 0.25, vol: 0.025 * v });
    tn(B, d, t, { f: 4870, dur: 0.2, vol: 0.018 * v });
    B.done();
  },
  clap(d, t, v = 0.5) {
    const B = new Bag();
    nz(B, d, t, { f: 1300, q: 1.2, dur: 0.15, vol: 1.1 * v });
    nz(B, d, t + 0.011, { f: 1250, q: 1.2, dur: 0.02, vol: 0.8 * v, a: 0.001 });
    nz(B, d, t + 0.022, { f: 1350, q: 1.2, dur: 0.02, vol: 0.8 * v, a: 0.001 });
    B.done();
  },
  shaker(d, t, v = 0.3) {
    const B = new Bag();
    nz(B, d, t, { type: 'highpass', f: 5500, dur: 0.05, vol: 0.2 * v, a: 0.015 });
    B.done();
  },
  tamb(d, t, v = 0.3) {
    const B = new Bag();
    nz(B, d, t, { f: 8000, q: 2, dur: 0.12, vol: 0.4 * v, a: 0.001 });
    tn(B, d, t, { f: 5300, dur: 0.1, vol: 0.02 * v }); tn(B, d, t, { f: 7100, dur: 0.08, vol: 0.015 * v });
    B.done();
  },
  doum(d, t, v = 0.8) {
    const B = new Bag();
    tn(B, d, t, { f: 98, f2: 64, glide: 0.15, dur: 0.38, vol: 0.7 * v });
    nz(B, d, t, { type: 'lowpass', f: 300, dur: 0.05, vol: 0.3 * v });
    B.done();
  },
  tek(d, t, v = 0.6) {
    const B = new Bag();
    nz(B, d, t, { f: 3200, q: 1.5, dur: 0.05, vol: 0.65 * v, a: 0.001 });
    tn(B, d, t, { type: 'triangle', f: 820, dur: 0.03, vol: 0.15 * v, a: 0.001 });
    B.done();
  },
  ka(d, t, v = 0.4) {
    const B = new Bag();
    nz(B, d, t, { f: 2600, q: 1.5, dur: 0.035, vol: 0.5 * v, a: 0.001 });
    B.done();
  },
  zill(d, t, v = 0.4) {
    const B = new Bag();
    [[2650, 1.0], [3980, 0.6], [5620, 0.4]].forEach(([f, dc]) => tn(B, d, t, { f, dur: dc, vol: 0.075 * v, a: 0.001 }));
    B.done();
  },
  crash(d, t, v = 0.5) {
    const B = new Bag();
    nz(B, d, t, { type: 'highpass', f: 4500, dur: 1.6, vol: 0.25 * v, a: 0.002 });
    nz(B, d, t, { f: 9000, q: 1, dur: 0.8, vol: 0.12 * v, a: 0.002 });
    B.done();
  },
  tom(d, t, v = 0.6, f = 110) {
    const B = new Bag();
    tn(B, d, t, { f: f * 1.4, f2: f, glide: 0.08, dur: 0.32, vol: 0.55 * v });
    nz(B, d, t, { type: 'lowpass', f: 600, dur: 0.04, vol: 0.18 * v });
    B.done();
  },
  wood(d, t, v = 0.4, f = 900) {
    const B = new Bag();
    tn(B, d, t, { f, dur: 0.06, vol: 0.3 * v, a: 0.001 }); tn(B, d, t, { f: f * 2.4, dur: 0.03, vol: 0.1 * v, a: 0.001 });
    B.done();
  },
  frame(d, t, v = 0.6) {
    const B = new Bag();
    tn(B, d, t, { f: 72, f2: 54, glide: 0.2, dur: 0.45, vol: 0.5 * v });
    nz(B, d, t, { type: 'lowpass', f: 500, dur: 0.1, vol: 0.15 * v });
    B.done();
  },
  timpani(d, t, f, dur, v = 0.7) {
    const B = new Bag();
    tn(B, d, t, { f: f * 1.06, f2: f, glide: 0.1, dur: 1.4, vol: 0.55 * v, a: 0.004 });
    tn(B, d, t, { f: f * 1.5, dur: 0.5, vol: 0.14 * v, a: 0.004 });
    nz(B, d, t, { type: 'lowpass', f: 400, dur: 0.08, vol: 0.3 * v });
    B.done();
  },
};

// ===================================================================
// 5. COMPOSER
// ===================================================================

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  phrygianDom: [0, 1, 4, 5, 7, 8, 10],
  doubleHarmonic: [0, 1, 4, 5, 7, 8, 11],
};
const MINOR = new Set(['dorian', 'aeolian', 'harmonicMinor']);
const EXOTIC = new Set(['phrygianDom', 'doubleHarmonic']);

// 8-bar chord progressions as scale degrees (0 = tonic). Bar 8 is replaced
// by the section's cadence chord.
const PROG = {
  majA: [[0, 5, 1, 4, 0, 5, 1, 4], [0, 3, 0, 4, 0, 3, 4, 4], [0, 0, 3, 3, 0, 4, 0, 4], [0, 2, 3, 4, 0, 2, 3, 4], [0, 5, 3, 4, 0, 5, 3, 4], [0, 3, 4, 0, 5, 3, 4, 4]],
  majB: [[3, 3, 0, 0, 1, 1, 4, 4], [5, 1, 4, 0, 5, 1, 4, 4], [3, 4, 2, 5, 1, 4, 0, 4], [5, 5, 3, 3, 0, 0, 4, 4]],
  minA: [[0, 5, 3, 4, 0, 5, 3, 4], [0, 3, 0, 4, 0, 3, 5, 4], [0, 0, 5, 4, 0, 0, 3, 4], [0, 0, 3, 3, 5, 5, 4, 4]],
  minB: [[5, 5, 3, 3, 0, 0, 4, 4], [3, 4, 0, 5, 3, 5, 4, 4], [5, 3, 0, 4, 5, 3, 1, 4]],
  exoA: [[0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 0, 6, 0, 1, 6, 0], [0, 0, 3, 0, 1, 1, 0, 0], [0, 3, 1, 0, 0, 3, 1, 0]],
  exoB: [[3, 3, 1, 0, 6, 6, 1, 1], [1, 1, 0, 0, 3, 1, 0, 1], [3, 1, 3, 1, 6, 1, 0, 1]],
};

// Motif rhythms: [startStep, lengthSteps]. 16-step (4/4) and 12-step (6/8) bars.
const RHY16 = [
  [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4]],
  [[0, 3], [3, 1], [4, 4], [8, 3], [11, 1], [12, 4]],
  [[0, 4], [4, 2], [6, 2], [8, 6], [14, 2]],
  [[2, 2], [4, 2], [6, 2], [8, 4], [12, 4]],
  [[0, 2], [2, 1], [3, 1], [4, 2], [6, 2], [8, 8]],
  [[0, 6], [6, 2], [8, 2], [10, 2], [12, 4]],
  [[0, 2], [4, 2], [6, 2], [8, 2], [10, 6]],
  [[0, 1], [1, 1], [2, 2], [4, 4], [10, 2], [12, 4]],
];
const RESP16 = [
  [[0, 2], [2, 2], [4, 8]], [[4, 2], [6, 2], [8, 8]], [[0, 4], [4, 4], [8, 8]],
  [[2, 2], [4, 2], [6, 2], [8, 8]], [[0, 2], [2, 2], [4, 2], [6, 2], [8, 8]],
];
const RHY16_EXO = [[[0, 6], [6, 1], [7, 1], [8, 8]], [[0, 1], [1, 1], [2, 6], [8, 2], [10, 2], [12, 4]], [[0, 4], [4, 1], [5, 1], [6, 2], [8, 8]]];
const RHY12 = [
  [[0, 4], [4, 2], [6, 4], [10, 2]], [[0, 2], [2, 2], [4, 2], [6, 6]], [[0, 6], [6, 2], [8, 2], [10, 2]],
  [[0, 3], [3, 1], [4, 2], [6, 4], [10, 2]], [[0, 4], [4, 2], [6, 2], [8, 2], [10, 2]], [[2, 2], [4, 2], [6, 4], [10, 2]],
];
const RESP12 = [[[0, 2], [2, 2], [4, 2], [6, 6]], [[0, 4], [4, 2], [6, 6]], [[0, 6], [6, 6]], [[2, 2], [4, 2], [6, 6]]];
const CAD16 = [[[0, 4, 2], [4, 4, 1], [8, 8, 0]], [[0, 2, 4], [2, 2, 2], [4, 4, 1], [8, 8, 0]], [[0, 6, 2], [6, 2, 1], [8, 8, 0]]];
const CAD12 = [[[0, 4, 2], [4, 2, 1], [6, 6, 0]], [[0, 2, 4], [2, 2, 2], [4, 2, 1], [6, 6, 0]]];

// Counter-melody arpeggio shapes (chord-tone indices, 3 = 7th/octave)
const ARPS = [[0, 1, 2, 1, 0, 1, 2, 1], [0, 2, 1, 2, 0, 2, 1, 2], [2, 1, 0, 1, 2, 1, 0, 1], [0, 1, 2, 3, 2, 1, 0, 1], [0, 2, 3, 2, 1, 2, 0, 2]];

/** Scale degree -> MIDI (degree may be negative or > 6). */
const md = (s, d) => s.root + 12 * Math.floor(d / 7) + s.scale[((d % 7) + 7) % 7];
/** Fold a MIDI note into the octave starting at lo. */
const fold = (m, lo) => lo + (((m - lo) % 12) + 12) % 12;
const bassM = (s, deg) => fold(md(s, deg), 36);
function voicing(s, deg, n = 3, lo = 55) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(fold(md(s, deg + 2 * k), lo));
  return out;
}

function snapChord(a, c, sev) {
  const r = ((a - c) % 7 + 7) % 7;
  if (r === 0 || r === 2 || r === 4 || (sev && r === 6)) return a;
  return r === 6 ? a + 1 : a - 1;
}

/** Turn chord-relative motif notes into MIDI notes over a chord. */
function realize(s, notes, deg) {
  const half = s.spb / 2;
  return notes.map((n) => {
    let a = deg + n.d;
    while (a > 9) a -= 7;
    while (a < -2) a += 7;
    const strong = n.st % half === 0;
    if (strong || n.len >= s.spb / 4) a = snapChord(a, deg, s.seventh);
    return { st: n.st, len: n.len, m: md(s, a) + 12, v: strong ? 0.95 : 0.78 };
  });
}

function makeMotif(rng, pool) {
  const r = pool[Math.floor(rng() * pool.length)];
  let d = [0, 2, 4][Math.floor(rng() * 3)];
  const moves = [-1, 1, -1, 1, 2, -2, 0, 1, -1, 3, -3, 2];
  return r.map(([st, len]) => {
    const n = { st, len, d };
    d = clamp(d + moves[Math.floor(rng() * moves.length)], -3, 8);
    return n;
  });
}
const seqM = (m, k) => m.map((n) => ({ ...n, d: n.d + k }));
const varyM = (m, rng) => m.map((n, i) => (i >= m.length - 2 ? { ...n, d: n.d + [-2, -1, 1, 2][Math.floor(rng() * 4)] } : n));

/** World / mood palettes. */
const WORLDS = {
  1: { // Backyard Alleys: jazzy swing / ragtime
    style: 'swing', spb: 16, bpm: [118, 142], swing: [0.4, 0.66], modes: ['major', 'major', 'mixolydian', 'dorian'],
    bossMode: 'harmonicMinor', leads: ['kazoo', 'clarinet'], resps: ['xylo', 'pizz', 'clarinet', 'kazoo'], half: 4, seventh: true,
  },
  2: { // Fishmarket Docks: sea shanty 6/8
    style: 'shanty', spb: 12, bpm: [58, 72], modes: ['major', 'dorian', 'aeolian', 'mixolydian'],
    bossMode: 'harmonicMinor', leads: ['accordion', 'whistle'], resps: ['glock', 'accordion', 'whistle'], half: 4,
  },
  3: { // Desert of the Pharaoh Cats
    style: 'desert', spb: 16, bpm: [92, 116], modes: ['phrygianDom', 'doubleHarmonic'],
    bossMode: 'doubleHarmonic', leads: ['oud', 'ney'], resps: ['ney', 'oud'], half: 1,
  },
  4: { // Savannah Palace of the Lion: epic-comic orchestral
    style: 'savannah', spb: 16, bpm: [100, 126], modes: ['major', 'major', 'aeolian', 'dorian'],
    bossMode: 'harmonicMinor', leads: ['trumpet', 'brass'], resps: ['marimba', 'glock', 'kazoo'], half: 4,
  },
  cutscene: {
    style: 'underscore', spb: 16, bpm: [78, 86], modes: ['lydian', 'major'],
    bossMode: 'aeolian', leads: ['celesta'], resps: ['glock', 'pizz'], half: 4, seventh: true,
  },
};
const RESP_OCT = { glock: 12, xylo: 12, celesta: 12, marimba: 0, pizz: 0 };

function baseSong(o) {
  const s = Object.assign({
    seed: 1, style: 'swing', spb: 16, swing: 0, root: 48, scale: SCALES.major, seventh: false,
    leadI: I.kazoo, respI: I.xylo, respOct: 0, counterPat: 0, compVar: 0, drumVar: 0, bossLvl: 0,
    len: 32, loop: true, loopStart: 0, floor: 0, cap: 1, lead: [], resp: [], chords: [],
  }, o);
  s.beatSteps = s.spb === 12 ? 6 : 4;
  s.stepDur = 60 / s.bpm / s.beatSteps;
  s.beat = s.beatSteps * s.stepDur;
  s.barDur = s.spb * s.stepDur;
  return s;
}

/** Procedurally compose a 32-bar AABA song from a seed and palette. */
function genSong(P, seed, o = {}) {
  const rng = mulberry32(seed);
  const pick = (a) => a[Math.floor(rng() * a.length)];
  // Consume randomness in a fixed order so boss variants keep the same tune.
  let mode = pick(P.modes);
  const root = 48 + Math.floor(rng() * 8);
  let bpm = P.bpm[0] + rng() * (P.bpm[1] - P.bpm[0]);
  const swing = P.swing ? P.swing[0] + rng() * (P.swing[1] - P.swing[0]) : 0;
  const leadName = pick(P.leads);
  let respName = pick(P.resps);
  if (respName === leadName) respName = P.resps.find((n) => n !== leadName) || respName;
  const counterPat = Math.floor(rng() * ARPS.length), compVar = Math.floor(rng() * 4), drumVar = Math.floor(rng() * 4);
  const exo = P.style === 'desert';
  const pool = P.spb === 12 ? RHY12 : exo ? RHY16.concat(RHY16_EXO) : RHY16;
  const rpool = P.spb === 12 ? RESP12 : RESP16;
  const cad = pick(P.spb === 12 ? CAD12 : CAD16).map(([st, len, d]) => ({ st, len, d }));
  const A = makeMotif(rng, pool), Rm = makeMotif(rng, rpool), Bm = makeMotif(rng, pool), RB = makeMotif(rng, rpool);
  const Av = varyM(A, rng), Rv = varyM(Rm, rng), Bv = varyM(Bm, rng), RBv = varyM(RB, rng);
  const seqK = pick([1, -1, 2]);
  const pA = rng(), pB = rng();

  const bossLvl = o.bossLvl || 0;
  if (bossLvl) { mode = P.bossMode; bpm *= 1 + 0.07 * bossLvl; }
  if (o.bpm) bpm = o.bpm;
  bpm += o.bpmAdd || 0;
  const fam = EXOTIC.has(mode) ? 'exo' : MINOR.has(mode) ? 'min' : 'maj';
  const progA = PROG[fam + 'A'][Math.floor(pA * PROG[fam + 'A'].length)];
  const progB = PROG[fam + 'B'][Math.floor(pB * PROG[fam + 'B'].length)];

  const s = baseSong({
    seed, style: P.style, spb: P.spb, bpm, swing, root, scale: SCALES[mode], seventh: !!P.seventh && !bossLvl,
    leadI: I[leadName], respI: I[respName], respOct: RESP_OCT[respName] || 0, leadName,
    counterPat, compVar, drumVar, bossLvl, floor: o.floor || 0, cap: o.cap === undefined ? 1 : o.cap,
  });
  // AABA form, 8 bars per section; B is call (lead) & response (2nd instrument)
  const sections = [
    { prog: progA, last: P.half, kind: 'A' }, { prog: progA, last: 0, kind: 'A' },
    { prog: progB, last: P.half, kind: 'B' }, { prog: progA, last: 0, kind: 'A' },
  ];
  const planA = [A, seqM(A, seqK), A, Rm, A, seqM(A, seqK), Rv, cad];
  const planB = [Bm, null, seqM(Bm, seqK), null, Bm, null, Bv, cad];
  const respB = [null, RB, null, RBv, null, RB, null, null];
  for (const sec of sections) {
    for (let i = 0; i < 8; i++) {
      const deg = i === 7 ? sec.last : sec.prog[i];
      s.chords.push([{ deg, st: 0, len: s.spb }]);
      const L = sec.kind === 'A' ? planA[i] : planB[i];
      const Rr = sec.kind === 'B' ? respB[i] : null;
      s.lead.push(L ? realize(s, L, deg) : []);
      s.resp.push(Rr ? realize(s, Rr, deg) : []);
    }
  }
  return s;
}

/** Song from explicit bars: notes [st,len,midi], chords number | [d1,d2] (half bars). */
function fixedSong(o, leadBars, respBars, chordBars, tr = 0) {
  const s = baseSong(Object.assign({}, o, { root: (o.root || 48) + tr }));
  const toNotes = (bar) => (bar || []).map(([st, len, m]) => ({ st, len, m: m + tr, v: st % (s.spb / 2) === 0 ? 0.95 : 0.8 }));
  s.lead = leadBars.map(toNotes);
  s.resp = respBars.map(toNotes);
  s.chords = chordBars.map((c) => (Array.isArray(c)
    ? [{ deg: c[0], st: 0, len: s.spb / 2 }, { deg: c[1], st: s.spb / 2, len: s.spb / 2 }]
    : [{ deg: c, st: 0, len: s.spb }]));
  s.len = s.lead.length;
  return s;
}

// ===================================================================
// 6. ARRANGEMENT STYLES — accompaniment per bar
//    R = { s, b, bi, sec, rng, sd, spb, T(step), ev(layer, step, fn), chordAt(step) }
// ===================================================================

function counterArp(R, inst, lo, v, layer = 'counter', every = 2) {
  const { s } = R, pat = ARPS[s.counterPat % ARPS.length];
  for (let i = 0, st = 0; st < s.spb; i++, st += every) {
    const c = R.chordAt(st), k = pat[i % pat.length];
    const m = fold(k === 3 && !s.seventh ? md(s, c.deg) : md(s, c.deg + 2 * k), lo);
    R.ev(layer, st, (t, d) => inst(d, t, mtof(m), R.sd * every * 1.1, v * (i % 2 ? 0.8 : 1)));
  }
}
function chordHit(R, layer, st, inst, lenSteps, v, n = 3, lo = 55, strum = 0) {
  const c = R.chordAt(st);
  voicing(R.s, c.deg, n, lo).forEach((m, i) => R.ev(layer, st, (t, d) => inst(d, t + i * strum, mtof(m), lenSteps * R.sd, v)));
}
function padBar(R, inst, v, lo = 55, layer = 'core') {
  for (const c of R.s.chords[R.b]) {
    voicing(R.s, c.deg, 3, lo).forEach((m) => R.ev(layer, c.st, (t, d) => inst(d, t, mtof(m), c.len * R.sd + 0.05, v)));
  }
}
function organHit(R, st, v, lenSteps) {
  const c = R.chordAt(st), root = bassM(R.s, c.deg);
  [root, root + 12, ...voicing(R.s, c.deg, 3, 55)].forEach((m) => R.ev('core', st, (t, d) => I.organ(d, t, mtof(m), lenSteps * R.sd, v)));
}

const STYLES = {
  // World 1 — swing: walking bass, pizzicato comping, brushes & ride, xylophone
  swing(R) {
    const { s, bi, rng, ev } = R;
    for (let bt = 0; bt < 4; bt++) {
      const st = bt * 4, c = R.chordAt(st), nc = R.chordAt(st + 4);
      let m;
      if (bt === 0 || c.st === st) m = bassM(s, c.deg);
      else if (bt === 3 || (nc.st === st + 4 && nc.deg !== c.deg)) m = bassM(s, nc.deg) + (rng() < 0.5 ? 1 : -1);
      else m = bassM(s, c.deg + (bt === 1 ? 2 : 4));
      const inst = s.bossLvl ? I.tuba : I.walkbass;
      ev('core', st, (t, d) => inst(d, t, mtof(m), s.beat * 0.85, 0.85));
    }
    const hits = [[4, 12], [0, 6], [4, 10, 12], [2, 8]][s.compVar % 4];
    for (const st of hits) chordHit(R, 'core', st, I.pizz, 2, 0.42, s.seventh ? 4 : 3, 55, 0.012);
    [[0, 0.5], [4, 0.6], [6, 0.35], [8, 0.5], [12, 0.6], [14, 0.35]].forEach(([st, v]) => ev('core', st, (t, d) => I.ride(d, t, v)));
    ev('core', 4, (t, d) => I.hat(d, t, 0.25)); ev('core', 12, (t, d) => I.hat(d, t, 0.25));
    // drums layer: brushes + feathered kick
    ev('drums', 4, (t, d) => I.brush(d, t, 0.6, s.beat)); ev('drums', 12, (t, d) => I.brush(d, t, 0.6, s.beat));
    ev('drums', 0, (t, d) => I.kick(d, t, 0.45)); ev('drums', 8, (t, d) => I.kick(d, t, 0.4));
    if (rng() < 0.4) ev('drums', 14, (t, d) => I.snare(d, t, 0.15));
    if (bi === 7) [12, 13, 14, 15].forEach((st, i) => ev('drums', st, (t, d) => I.snare(d, t, 0.25 + i * 0.1)));
    // extra: backbeat, woodblock gags, crash
    ev('extra', 4, (t, d) => I.snare(d, t, 0.42)); ev('extra', 12, (t, d) => I.snare(d, t, 0.42));
    for (let i = 0; i < 2; i++) { const st = [2, 6, 10, 14][Math.floor(rng() * 4)], f = 700 + Math.floor(rng() * 3) * 250; ev('extra', st, (t, d) => I.wood(d, t, 0.35, f)); }
    if (bi === 0) ev('extra', 0, (t, d) => I.crash(d, t, 0.35));
    counterArp(R, I.xylo, 72, 0.33);
  },

  // World 2 — shanty 6/8: tuba oom-pah, accordion, tambourine stomp-clap, glockenspiel
  shanty(R) {
    const { s, bi, rng, ev } = R;
    const c0 = R.chordAt(0), c6 = R.chordAt(6);
    ev('core', 0, (t, d) => I.tuba(d, t, mtof(bassM(s, c0.deg)), s.stepDur * 4.5, 0.9));
    const m6 = c6.st === 6 ? bassM(s, c6.deg) : bassM(s, c0.deg + 4);
    ev('core', 6, (t, d) => I.tuba(d, t, mtof(m6), s.stepDur * 3.5, 0.75));
    if (bi === 7 || rng() < 0.3) {
      const nm = bassM(s, R.chordAt(12).deg) - 1;
      ev('core', 10, (t, d) => I.tuba(d, t, mtof(nm), s.stepDur * 1.6, 0.6));
    }
    for (const st of [2, 4, 8, 10]) chordHit(R, 'core', st, I.accordion, 1.5, 0.45);
    [0, 2, 4, 6, 8, 10].forEach((st) => ev('core', st, (t, d) => I.tamb(d, t, st % 6 === 0 ? 0.4 : 0.22)));
    const kp = [[0, 6], [0, 4, 6], [0, 6, 8], [0, 6]][s.drumVar % 4], cp = [[4, 10], [10], [4, 10], [3, 9]][s.drumVar % 4];
    kp.forEach((st) => ev('drums', st, (t, d) => I.kick(d, t, 0.75)));
    cp.forEach((st) => ev('drums', st, (t, d) => I.clap(d, t, 0.45)));
    if (bi === 0) ev('extra', 0, (t, d) => I.crash(d, t, 0.35));
    [2, 4, 8, 10].forEach((st) => ev('extra', st, (t, d) => I.hat(d, t, 0.3)));
    if (bi === 7) [6, 8, 10].forEach((st, i) => ev('extra', st, (t, d) => I.tom(d, t, 0.5, 150 - i * 25)));
    counterArp(R, I.glock, 76, 0.32);
  },

  // World 3 — desert: drone, oud bass, darbuka, finger cymbals, ney/oud counter
  desert(R) {
    const { s, bi, rng, ev } = R;
    const tonic = fold(s.root, 48);
    ev('core', 0, (t, d) => I.drone(d, t, mtof(tonic - 12), s.barDur + 0.3, 0.8));
    const c = R.chordAt(0);
    [[0, 0, 0.8], [6, 0, 0.55], [8, 4, 0.7], [12, rng() < 0.5 ? 1 : 0, 0.5]].forEach(([st, k, v]) => {
      const m = bassM(s, c.deg + k);
      ev('core', st, (t, d) => I.oud(d, t, mtof(m), s.stepDur * 3, v));
    });
    [3, 7, 11, 15].forEach((st) => ev('core', st, (t, d) => I.ka(d, t, 0.25)));
    if (bi % 2 === 0) ev('core', 0, (t, d) => I.zill(d, t, 0.5));
    const pats = ['D.T...T.D...T...', 'D.D...T.D...T...', 'D.T...D.D...T...', 'D.TkTkT.D.kkT.k.'];
    const pat = pats[s.drumVar % pats.length];
    for (let st = 0; st < 16; st++) {
      const ch = pat[st];
      if (ch === 'D') ev('drums', st, (t, d) => I.doum(d, t, 0.8));
      else if (ch === 'T') ev('drums', st, (t, d) => I.tek(d, t, 0.6));
      else if (ch === 'k') ev('drums', st, (t, d) => I.ka(d, t, 0.4));
    }
    ev('extra', 0, (t, d) => I.frame(d, t, 0.6)); ev('extra', 8, (t, d) => I.frame(d, t, 0.45));
    [0, 2, 4, 6, 8, 10, 12, 14].forEach((st) => ev('extra', st, (t, d) => I.tamb(d, t, 0.2)));
    if (bi === 7) for (let st = 8; st < 16; st++) ev('extra', st, (t, d) => I.ka(d, t, 0.25 + (st - 8) * 0.05));
    if (s.leadName === 'ney') counterArp(R, I.oud, 62, 0.4);
    else [[0, 2], [8, 1]].forEach(([st, k]) => {
      const cc = R.chordAt(st), m = fold(md(s, cc.deg + 2 * k), 67);
      ev('counter', st, (t, d) => I.ney(d, t, mtof(m), s.stepDur * 7.5, 0.45));
    });
  },

  // World 4 — savannah: choir, low strings, marimba ostinato, tribal toms, timpani, brass stabs
  savannah(R) {
    const { s, bi, ev } = R;
    padBar(R, I.choir, 0.55, 57);
    const step = s.bossLvl ? 2 : 4;
    for (let st = 0; st < 16; st += step) {
      const c = R.chordAt(st), m = bassM(s, c.deg) + (s.bossLvl && st % 4 === 2 ? 12 : 0);
      ev('core', st, (t, d) => I.strings(d, t, mtof(m), s.stepDur * step * 0.8, 0.8));
    }
    if (s.bossLvl) ev('core', 0, (t, d) => I.tuba(d, t, mtof(bassM(s, R.chordAt(0).deg)), s.beat * 1.5, 0.7));
    counterArp(R, I.marimba, 60, 0.35, 'core');
    [0, 2, 4, 6, 8, 10, 12, 14].forEach((st) => ev('core', st, (t, d) => I.shaker(d, t, 0.3)));
    ev('drums', 0, (t, d) => I.kick(d, t, 0.8)); ev('drums', 8, (t, d) => I.kick(d, t, 0.7));
    const toms = ['L..L..M.L.M.H.M.', 'L.M.L..HL.M.L.H.', 'L..M..L.H..M..L.', 'L.L.M...L.L.H.M.'][s.drumVar % 4];
    for (let st = 0; st < 16; st++) {
      const f = { L: 85, M: 120, H: 165 }[toms[st]];
      if (f) ev('drums', st, (t, d) => I.tom(d, t, 0.45, f));
    }
    if (bi % 2 === 0) { const m = fold(md(s, R.chordAt(0).deg), 41); ev('drums', 0, (t, d) => I.timpani(d, t, mtof(m), 1, 0.7)); }
    [[0, 0.6], [6, 0.45], [10, 0.5]].forEach(([st, v]) => chordHit(R, 'extra', st, I.brass, 1.6, v, 3, 60));
    ev('extra', 4, (t, d) => I.snare(d, t, 0.5)); ev('extra', 12, (t, d) => I.snare(d, t, 0.5));
    if (bi === 0) ev('extra', 0, (t, d) => I.crash(d, t, 0.4));
    if (bi === 7) [12, 13, 14, 15].forEach((st, i) => ev('drums', st, (t, d) => I.tom(d, t, 0.4 + i * 0.1, 170 - i * 25)));
    [[0, 2], [8, 1]].forEach(([st, k]) => {
      const c = R.chordAt(st), m = fold(md(s, c.deg + 2 * k), 64);
      ev('counter', st, (t, d) => I.brass(d, t, mtof(m), s.stepDur * 7.5, 0.4));
    });
  },

  // Cutscene underscore: soft choir, pizz bass, celesta sparkles, shaker
  underscore(R) {
    const { s, ev, rng } = R;
    padBar(R, I.choir, 0.35, 55);
    const c = R.chordAt(0);
    ev('core', 0, (t, d) => I.pizz(d, t, mtof(bassM(s, c.deg)), 0.6, 0.7));
    if (rng() < 0.5) ev('core', 8, (t, d) => I.pizz(d, t, mtof(bassM(s, R.chordAt(8).deg + 4)), 0.5, 0.5));
    counterArp(R, I.celesta, 72, 0.25);
    [0, 4, 8, 12].forEach((st) => ev('drums', st, (t, d) => I.shaker(d, t, 0.2)));
    ev('drums', 0, (t, d) => I.kick(d, t, 0.25));
  },

  // Victory: fanfare (bars 0-1) then a gentle afterglow loop
  jingle(R) {
    const { s, b, ev } = R;
    if (b === 0) {
      for (let st = 0; st < 8; st++) ev('core', st, (t, d) => I.timpani(d, t, mtof(43), 1, 0.2 + st * 0.06));
      ev('core', 8, (t, d) => I.crash(d, t, 0.5)); ev('core', 8, (t, d) => I.kick(d, t, 0.9));
      chordHit(R, 'core', 8, I.brass, 8, 0.8, 3, 60);
      ev('core', 8, (t, d) => I.strings(d, t, mtof(36), s.stepDur * 8, 0.9));
    } else if (b === 1) {
      chordHit(R, 'core', 4, I.brass, 12, 0.7, 3, 60);
      ev('core', 4, (t, d) => I.timpani(d, t, mtof(36), 1, 0.8)); ev('core', 4, (t, d) => I.crash(d, t, 0.45));
      ev('core', 4, (t, d) => I.strings(d, t, mtof(36), s.stepDur * 12, 0.9));
    } else {
      padBar(R, I.choir, 0.3, 55);
      counterArp(R, I.glock, 72, 0.22, 'core', 4);
      ev('core', 0, (t, d) => I.pizz(d, t, mtof(bassM(s, R.chordAt(0).deg)), 0.6, 0.6));
    }
  },

  // Defeat: sad trombone (lead) with a sorry tuba and a final plop
  defeat(R) {
    const { s, b, ev } = R;
    if (b === 0) [0, 4, 8, 12].forEach((st, i) => ev('core', st, (t, d) => I.tuba(d, t, mtof(43 - i), s.stepDur * 3, 0.5)));
    else { ev('core', 10, (t, d) => I.kick(d, t, 0.6)); ev('core', 10, (t, d) => I.tom(d, t, 0.4, 70)); }
  },
};

/** Boss flavour: dramatic organ hits, heavier drums, timpani rolls. */
function bossLayer(R) {
  const { s, bi, ev } = R, lvl = s.bossLvl;
  if (bi === 0) organHit(R, 0, 0.6, s.spb / 2);
  if (bi === 3 || bi === 7 || (lvl === 3 && bi === 5)) {
    const hs = s.spb === 12 ? [6, 8, 10] : [8, 11, 14];
    hs.forEach((st, i) => organHit(R, st, 0.4 + i * 0.12, 2.5));
  }
  for (let st = 0; st < s.spb; st += s.beatSteps) ev('drums', st, (t, d) => I.kick(d, t, 0.75));
  if (lvl >= 2) {
    const m = fold(md(s, R.chordAt(0).deg), 41);
    ev('drums', 0, (t, d) => I.timpani(d, t, mtof(m), 1, 0.75));
    if (bi === 0) ev('drums', 0, (t, d) => I.crash(d, t, 0.45));
  }
  if (lvl === 3) {
    if (bi === 7) for (let st = s.spb / 2; st < s.spb; st++) ev('drums', st, (t, d) => I.timpani(d, t, mtof(43), 1, 0.25 + (st % 8) * 0.07));
    if (s.style !== 'savannah') padBar(R, I.choir, 0.5, 57);
  }
  if (bi === 7 && lvl >= 1) ev('extra', s.spb - 2, (t, d) => I.snare(d, t, 0.6));
}

// ===================================================================
// 7. TRACKS
// ===================================================================

// Main theme (C major, 16-step bars, MIDI). A-section hook = bars 1-4.
const THEME = {
  A: [
    [[0, 2, 67], [2, 2, 72], [4, 3, 76], [7, 1, 74], [8, 2, 72], [10, 2, 76], [12, 4, 79]],
    [[0, 3, 81], [3, 1, 79], [4, 2, 77], [6, 2, 76], [8, 6, 74]],
    [[0, 2, 67], [2, 2, 72], [4, 3, 76], [7, 1, 74], [8, 2, 72], [10, 2, 76], [12, 4, 81]],
    [[0, 3, 79], [3, 1, 77], [4, 2, 76], [6, 2, 74], [8, 8, 72]],
    [[0, 2, 76], [2, 2, 77], [4, 4, 79], [8, 2, 81], [10, 2, 79], [12, 4, 76]],
    [[0, 2, 77], [2, 2, 76], [4, 4, 74], [8, 4, 71], [12, 4, 67]],
    [[0, 2, 69], [2, 2, 72], [4, 2, 77], [6, 2, 81], [8, 6, 79], [14, 2, 77]],
    [[0, 4, 76], [4, 4, 74], [8, 8, 71]],
  ],
  A2end: [[0, 4, 74], [4, 4, 76], [8, 8, 72]],
  chA: [0, [3, 4], 0, [4, 0], 0, 4, 3, 4],
  B: [
    [[0, 4, 81], [4, 2, 79], [6, 2, 77], [8, 8, 76]], null,
    [[0, 4, 79], [4, 2, 77], [6, 2, 76], [8, 8, 74]], null,
    [[0, 4, 81], [4, 2, 79], [6, 2, 77], [8, 8, 76]], null,
    [[0, 2, 79], [2, 2, 77], [4, 2, 76], [6, 2, 74], [8, 4, 72], [12, 4, 74]],
    [[0, 3, 79], [3, 1, 81], [4, 4, 79], [8, 4, 71], [12, 4, 74]],
  ],
  Bresp: [null,
    [[0, 2, 72], [2, 2, 74], [4, 2, 76], [6, 2, 72], [8, 4, 77], [12, 4, 76]], null,
    [[0, 2, 71], [2, 2, 72], [4, 2, 74], [6, 2, 71], [8, 4, 67], [12, 4, 74]], null,
    [[0, 2, 77], [2, 2, 79], [4, 2, 81], [6, 2, 84], [8, 8, 81]], null, null],
  chB: [5, 3, 4, 4, 5, 3, 1, 4],
};

function themeSong(o) {
  const A2 = THEME.A.slice(0, 7).concat([THEME.A2end]);
  const chA2 = THEME.chA.slice(0, 7).concat([[4, 0]]);
  const none = new Array(8).fill(null);
  const lead = [...THEME.A, ...A2, ...THEME.B, ...A2];
  const resp = [...none, ...none, ...THEME.Bresp, ...none];
  const ch = [...THEME.chA, ...chA2, ...THEME.chB, ...chA2];
  return fixedSong(Object.assign({ root: 48, scale: SCALES.major, counterPat: 3, compVar: 0, drumVar: 0 }, o), lead, resp, ch, o.tr || 0);
}

function buildSong(track) {
  if (typeof track === 'string') {
    switch (track) {
      case 'title': return themeSong({ seed: 11, style: 'savannah', bpm: 128, leadI: I.trumpet, respI: I.kazoo, floor: 0.55 });
      case 'map': return themeSong({ seed: 12, style: 'swing', bpm: 96, swing: 0.5, tr: -7, leadI: I.clarinet, respI: I.xylo, respOct: 12, seventh: true, compVar: 1, floor: 0.1, cap: 0.55 });
      case 'credits': return themeSong({ seed: 13, style: 'swing', bpm: 150, swing: 0.6, tr: -10, leadI: I.kazoo, respI: I.xylo, respOct: 12, seventh: true, floor: 0.85 });
      case 'menu': return genSong(WORLDS[1], 4242, { bpm: 108, floor: 0.2, cap: 0.65 });
      case 'cutscene': return genSong(WORLDS.cutscene, 777, { floor: 0, cap: 0.45 });
      case 'victory': return fixedSong({ seed: 14, style: 'jingle', bpm: 132, leadI: I.trumpet, loop: true, loopStart: 2, floor: 1 },
        [[[0, 2, 67], [2, 2, 72], [4, 2, 76], [6, 2, 79], [8, 8, 84]], [[0, 3, 81], [3, 1, 83], [4, 12, 84]], [], [], [], []],
        [], [0, [3, 0], 0, 3, 0, 4]);
      case 'defeat': return fixedSong({ seed: 15, style: 'defeat', bpm: 92, leadI: (d, t, f, dur, v) => I.trombone(d, t, f, dur, v, dur > 1.2), loop: false, floor: 1 },
        [[[0, 4, 63], [4, 4, 62], [8, 4, 61], [12, 20, 60]], []], [], [0, 0]);
      default: return null;
    }
  }
  if (track && track.kind === 'level') {
    const level = clamp(Math.round(track.level) || 1, 1, 40);
    const world = clamp(Math.round(track.world) || Math.ceil(level / 10), 1, 4);
    const bl = { mini: 1, boss: 2, mega: 3 }[track.boss] || (track.boss === true ? 2 : 0);
    return genSong(WORLDS[world], level * 7919 + world * 104729, {
      bossLvl: bl, bpmAdd: ((level - 1) % 10) * 1.2, floor: [0, 0.4, 0.55, 0.65][bl],
    });
  }
  return null;
}

function trackId(track) {
  if (typeof track === 'string') return track;
  if (track && track.kind === 'level') {
    const level = clamp(Math.round(track.level) || 1, 1, 40);
    return `level-${level}-${track.world || Math.ceil(level / 10)}-${track.boss || 'none'}`;
  }
  return null;
}

// ===================================================================
// 8. SEQUENCER
// ===================================================================

const LAYERS = ['core', 'drums', 'counter', 'extra'];

function layerTargets(x) {
  return { core: 1, drums: smooth((x - 0.12) / 0.3), counter: smooth((x - 0.42) / 0.3), extra: smooth((x - 0.72) / 0.25) };
}

function applyIntensity(tr, instant = false) {
  const now = ctx.currentTime;
  const x = clamp(intensity, tr.song.floor, tr.song.cap);
  const tg = layerTargets(x);
  for (const k of LAYERS) {
    const L = tr.layers[k];
    if (tg[k] <= 0.001 && L.target > 0.001) L.zeroSince = now;
    L.target = tg[k];
    if (instant) { L.node.gain.cancelScheduledValues(now); L.node.gain.setValueAtTime(tg[k], now); } else L.node.gain.setTargetAtTime(tg[k], now, 0.6);
  }
}

function makeTrack(id, song, fade) {
  const now = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, now);
  out.gain.linearRampToValueAtTime(1, now + Math.max(0.02, fade));
  out.connect(musicBus);
  const layers = {};
  for (const k of LAYERS) {
    const g = ctx.createGain(); g.gain.value = 0; g.connect(out);
    layers[k] = { node: g, target: 0, zeroSince: -10 };
  }
  const tr = { id, song, out, layers, bar: 0, nextBar: now + 0.08, queue: [], stopAt: 0, killAt: 0, finished: false, dead: false };
  applyIntensity(tr, true);
  return tr;
}

function fadeOutTrack(tr, sec) {
  if (tr.stopAt) return;
  const now = ctx.currentTime, g = tr.out.gain;
  const v = g.value;
  g.cancelScheduledValues(now); g.setValueAtTime(v, now); g.linearRampToValueAtTime(0, now + sec);
  tr.stopAt = now + sec;
  tr.killAt = now + sec + 3;
}

function killTrack(tr) {
  tr.dead = true;
  tr.queue.length = 0;
  try { tr.out.disconnect(); } catch (e) { /* ignore */ }
  const i = tracks.indexOf(tr); if (i >= 0) tracks.splice(i, 1);
  if (current === tr) current = null;
}

/** Compose one bar of a track into its event queue. */
function composeBar(tr) {
  const s = tr.song;
  let b = tr.bar;
  if (b >= s.len) {
    if (!s.loop) { tr.finished = true; tr.killAt = tr.nextBar + 4; return; }
    b = s.loopStart + ((b - s.loopStart) % (s.len - s.loopStart));
  }
  const t0 = tr.nextBar, sd = s.stepDur, spb = s.spb;
  const T = (st) => t0 + st * sd + (s.swing && st % 4 === 2 ? s.swing * sd : 0);
  const Rr = {
    s, b, bi: b % 8, sec: Math.floor(b / 8) % 4, t0, sd, spb, T,
    rng: mulberry32(s.seed * 31 + b * 977 + 11),
    ev(layer, st, fn) { tr.queue.push({ t: T(st), layer, fn }); },
    chordAt(st) {
      if (st >= spb) return (s.chords[(b + 1) % s.len] || s.chords[b])[0];
      const cs = s.chords[b] || s.chords[0];
      let c = cs[0];
      for (const x of cs) if (x.st <= st) c = x;
      return c;
    },
  };
  for (const n of s.lead[b] || []) Rr.ev('core', n.st, (t, d) => s.leadI(d, t, mtof(n.m), n.len * sd * 0.92, n.v));
  for (const n of s.resp[b] || []) Rr.ev('core', n.st, (t, d) => s.respI(d, t, mtof(n.m + s.respOct), n.len * sd * 0.9, n.v * 0.9));
  STYLES[s.style](Rr);
  if (s.bossLvl) bossLayer(Rr);
  tr.queue.sort((a, c) => a.t - c.t);
  tr.nextBar += spb * sd;
  tr.bar++;
}

function pumpTrack(tr, now, horizon) {
  if (tr.killAt && now > tr.killAt) { killTrack(tr); return; }
  const s = tr.song;
  // Resync after long stalls (e.g. throttled background tab)
  if (tr.nextBar < now - 0.3) {
    while (tr.nextBar < now) { tr.nextBar += s.barDur; tr.bar++; }
    tr.queue.length = 0;
  }
  while (!tr.finished && tr.nextBar < horizon && (!tr.stopAt || tr.nextBar < tr.stopAt)) composeBar(tr);
  const q = tr.queue;
  let i = 0;
  while (i < q.length && q[i].t < horizon) {
    const e = q[i++];
    if (e.t < now - 0.05) continue;
    if (tr.stopAt && e.t >= tr.stopAt) continue;
    const L = tr.layers[e.layer];
    if (L.target <= 0.001 && now - L.zeroSince > 1.5) continue; // muted layer: skip for CPU
    try { e.fn(Math.max(e.t, now), L.node); } catch (err) { /* never break the loop */ }
  }
  if (i) q.splice(0, i);
}

function tick() {
  timer = null;
  if (!ctx) return;
  const now = ctx.currentTime, horizon = now + LOOKAHEAD;
  for (const tr of tracks.slice()) if (!tr.dead) pumpTrack(tr, now, horizon);
  if (tracks.length) timer = setTimeout(tick, TICK_MS);
}

function ensureTimer() { if (!timer && tracks.length) timer = setTimeout(tick, 0); }

// ===================================================================
// 9. SOUND EFFECTS — each (B, out, t, pitch) builds a voice
// ===================================================================

/** Cartoon meow: pitch contour + gliding vowel formants ("mi-AOW"). */
function meow(B, o, t, p, { base = 560, dur = 0.55, vol = 0.5, angry = false, yowl = false } = {}) {
  base *= p * (0.9 + R() * 0.22);
  dur *= 0.85 + R() * 0.3;
  const end = t + dur + 0.12, pk = t + dur * (0.22 + R() * 0.18);
  const x = osc(B, 'sawtooth', base * 0.75, t, end), fq = x.frequency;
  fq.exponentialRampToValueAtTime(base * (1.18 + R() * 0.2), pk);
  if (yowl) { fq.exponentialRampToValueAtTime(base * 0.9, t + dur * 0.5); fq.exponentialRampToValueAtTime(base * 1.25, t + dur * 0.72); }
  fq.exponentialRampToValueAtTime(base * (0.6 + R() * 0.12), t + dur);
  lfo(B, 5 + R() * 2.5, base * (yowl ? 0.06 : 0.022), fq, t, end);
  const g = gain(B), am = gain(B, angry ? 0.7 : 1);
  // formants glide i/ee -> a/ah -> ow
  const vow = [[320, 850, 650, 8, 2.6], [2300, 1350, 1000, 10, 1.6], [3100, 2700, 2450, 12, 0.8]];
  for (const [f0, f1, f2, q, l] of vow) {
    const bp = filt(B, 'bandpass', f0 * (0.95 + R() * 0.1), q), fg = gain(B, l), ff = bp.frequency;
    ff.setValueAtTime(f0, t); ff.linearRampToValueAtTime(f1, pk + dur * 0.08); ff.linearRampToValueAtTime(f2, t + dur);
    x.connect(bp); bp.connect(fg); fg.connect(g);
  }
  const body = filt(B, 'lowpass', 1200, 0.7), bg = gain(B, 0.1);
  x.connect(body); body.connect(bg); bg.connect(g);
  g.connect(am); am.connect(o);
  const G = g.gain;
  G.setValueAtTime(0, t); G.linearRampToValueAtTime(vol * 0.55, t + 0.04); G.linearRampToValueAtTime(vol, pk);
  G.setValueAtTime(vol, t + dur * 0.7); G.linearRampToValueAtTime(0, t + dur);
  if (angry) {
    lfo(B, 30 + R() * 8, 0.3, am.gain, t, end, 'triangle');
    nz(B, o, t, { type: 'highpass', f: 3000, dur: dur * 0.4, vol: vol * 0.15, a: 0.03, hold: dur * 0.3 });
  }
}

/** Big-cat roar: FM/AM rumbling saw + distortion + formants + noise. */
function roar(B, o, t, p, { f = 95, dur = 1.3, vol = 0.6, sub = false } = {}) {
  f *= p * (0.92 + R() * 0.16);
  dur *= 0.9 + R() * 0.2;
  const end = t + dur + 0.15;
  const x = osc(B, 'sawtooth', f * 0.7, t, end), fq = x.frequency;
  fq.exponentialRampToValueAtTime(f * 1.2, t + dur * 0.25); fq.exponentialRampToValueAtTime(f * 0.65, t + dur);
  lfo(B, 22 + R() * 12, f * 0.3, fq, t, end, 'square');
  lfo(B, 6 + R() * 3, f * 0.08, fq, t, end);
  const sh = shaper(B), lp = filt(B, 'lowpass', 900, 0.8), f1 = filt(B, 'bandpass', 520 * p, 2.5), f2 = filt(B, 'bandpass', 1100 * p, 3);
  const fg = gain(B, 1.4), g = gain(B), am = gain(B, 0.7);
  lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(1800, t + dur * 0.25); lp.frequency.linearRampToValueAtTime(450, t + dur);
  x.connect(sh); sh.connect(lp); sh.connect(f1); sh.connect(f2);
  lp.connect(g); f1.connect(fg); f2.connect(fg); fg.connect(g);
  const n = noiseSrc(B, t, end, 0.7), nb = filt(B, 'bandpass', 700 * p, 0.8), ng = gain(B, 0.4);
  n.connect(nb); nb.connect(ng); ng.connect(g);
  lfo(B, 13 + R() * 6, 0.3, am.gain, t, end);
  g.connect(am); am.connect(o);
  const G = g.gain;
  G.setValueAtTime(0, t); G.linearRampToValueAtTime(vol, t + 0.12); G.linearRampToValueAtTime(vol * 0.8, t + dur * 0.7); G.linearRampToValueAtTime(0, t + dur);
  if (sub) tn(B, o, t, { f: f * 0.5, f2: f * 0.35, dur: dur * 0.6, vol: vol * 0.6, a: 0.1, hold: dur * 0.4 });
}

function whoosh(B, o, t, p, dur = 0.4, vol = 0.45) {
  const end = t + dur + 0.05, n = noiseSrc(B, t, end), bp = filt(B, 'bandpass', 300, 1.2), g = gain(B);
  bp.frequency.setValueAtTime(300 * p, t); bp.frequency.exponentialRampToValueAtTime(2200 * p, t + dur * 0.5); bp.frequency.exponentialRampToValueAtTime(500 * p, t + dur);
  n.connect(bp); bp.connect(g); g.connect(o);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.5); g.gain.linearRampToValueAtTime(0, t + dur);
}
function coin(B, o, t, p, v = 0.25) {
  tn(B, o, t, { type: 'square', f: 988 * p, dur: 0.02, hold: 0.06, vol: v, lp: 6000 });
  tn(B, o, t + 0.07, { type: 'square', f: 1319 * p, dur: 0.3, vol: v, lp: 6000 });
}
function explode(B, o, t, p, big) {
  const sh = shaper(B); sh.connect(o);
  nz(B, sh, t, { type: 'lowpass', f: 3200 * p, f2: 160, q: 0.8, dur: big ? 1.1 : 0.45, vol: big ? 0.9 : 0.7, a: 0.004 });
  tn(B, sh, t, { f: (big ? 110 : 160) * p, f2: 32, glide: big ? 0.5 : 0.25, dur: big ? 0.6 : 0.3, vol: 0.9 });
  if (big) {
    nz(B, o, t + 0.05, { type: 'lowpass', f: 900, f2: 120, dur: 1.5, vol: 0.35, a: 0.05 });
    for (let i = 0; i < 3; i++) tn(B, o, t + 0.15 + R() * 0.4, { type: 'square', f: 200 + R() * 400, f2: 80, dur: 0.06, vol: 0.07, lp: 1500 });
  }
}
function arp(B, o, t, p, notes, gap, { type = 'square', dur = 0.12, vol = 0.12, base = 523.25, lp = 3500 } = {}) {
  notes.forEach((s, i) => tn(B, o, t + i * gap, { type, f: base * Math.pow(2, s / 12) * p, dur, vol, lp }));
}

const SFX = {
  meow: (B, o, t, p) => meow(B, o, t, p),
  meow_small: (B, o, t, p) => meow(B, o, t, p, { base: 850, dur: 0.32, vol: 0.42 }),
  meow_big: (B, o, t, p) => meow(B, o, t, p, { base: 300, dur: 0.85, vol: 0.6 }),
  meow_angry: (B, o, t, p) => meow(B, o, t, p, { base: 470, dur: 0.6, vol: 0.6, angry: true }),
  yowl: (B, o, t, p) => meow(B, o, t, p, { base: 620, dur: 1.15, vol: 0.5, yowl: true }),
  hiss(B, o, t, p) {
    nz(B, o, t, { type: 'highpass', f: 2500 * p, q: 0.7, dur: 0.25, vol: 0.45, a: 0.04, hold: 0.35 });
    nz(B, o, t, { f: 6000 * p, q: 1.5, dur: 0.2, vol: 0.3, a: 0.02, hold: 0.3 });
  },
  purr(B, o, t, p) {
    const dur = 1.3, end = t + dur + 0.1;
    const n = noiseSrc(B, t, end, 0.5), lp = filt(B, 'lowpass', 380 * p, 1.5), am = gain(B, 0.5), g = gain(B);
    lfo(B, 24 * p, 0.5, am.gain, t, end);
    const s = osc(B, 'sawtooth', 50 * p, t, end), sl = filt(B, 'lowpass', 180, 1), sg = gain(B, 0.35);
    n.connect(lp); lp.connect(am); s.connect(sl); sl.connect(sg); sg.connect(am); am.connect(g); g.connect(o);
    const G = g.gain;
    G.setValueAtTime(0, t); G.linearRampToValueAtTime(0.8, t + 0.25); G.linearRampToValueAtTime(0.35, t + 0.6);
    G.linearRampToValueAtTime(0.9, t + 0.85); G.linearRampToValueAtTime(0, t + dur);
  },
  roar_small: (B, o, t, p) => roar(B, o, t, p, { f: 150, dur: 0.7, vol: 0.55 }),
  roar_big: (B, o, t, p) => roar(B, o, t, p, { f: 92, dur: 1.3, vol: 0.65, sub: true }),
  roar_mega(B, o, t, p) {
    roar(B, o, t, p, { f: 58, dur: 2.2, vol: 0.6, sub: true });
    roar(B, o, t + 0.06, p, { f: 87, dur: 2.0, vol: 0.4 });
    tn(B, o, t, { f: 60 * p, f2: 30, dur: 1.2, vol: 0.6 });
    nz(B, o, t, { type: 'lowpass', f: 400, dur: 1.0, vol: 0.3, a: 0.2, hold: 0.6 });
  },
  yarn_throw(B, o, t, p) {
    whoosh(B, o, t, p, 0.3, 0.35);
    tn(B, o, t + 0.22, { type: 'triangle', f: 320 * p, f2: 180 * p, dur: 0.12, vol: 0.3 });
  },
  hairball_lob(B, o, t, p) {
    nz(B, o, t, { f: 900 * p, q: 2, dur: 0.06, vol: 0.45 });
    nz(B, o, t + 0.1, { f: 700 * p, q: 2, dur: 0.08, vol: 0.5 });
    tn(B, o, t + 0.2, { f: 420 * p, f2: 140 * p, dur: 0.25, vol: 0.45 });
    nz(B, o, t + 0.2, { type: 'lowpass', f: 600, dur: 0.15, vol: 0.2 });
  },
  explosion: (B, o, t, p) => explode(B, o, t, p, true),
  explosion_small: (B, o, t, p) => explode(B, o, t, p, false),
  magic_zap(B, o, t, p) {
    const x = tn(B, o, t, { type: 'square', f: 600 * p, f2: 2400 * p, glide: 0.18, dur: 0.3, vol: 0.12, lp: 4000 });
    lfo(B, 30, 200, x.frequency, t, t + 0.4);
    for (let i = 0; i < 5; i++) tn(B, o, t + 0.04 * i, { f: (1800 + R() * 2200) * p, dur: 0.15, vol: 0.08 });
  },
  curse(B, o, t, p) {
    const x = tn(B, o, t, { type: 'sawtooth', f: 620 * p, f2: 140 * p, glide: 0.7, dur: 0.4, vol: 0.18, lp: 1500, a: 0.02, hold: 0.4 });
    lfo(B, 9, 25, x.frequency, t, t + 0.9);
    tn(B, o, t, { type: 'sawtooth', f: 660 * p, f2: 150 * p, glide: 0.7, dur: 0.4, vol: 0.12, lp: 1200, a: 0.02, hold: 0.4, det: -30 });
    tn(B, o, t, { f: 90 * p, dur: 0.5, vol: 0.3, a: 0.1, hold: 0.3 });
  },
  milk_spray(B, o, t, p) {
    const f = nz(B, o, t, { f: 2600 * p, q: 1.5, dur: 0.3, vol: 0.45, a: 0.02, hold: 0.15 });
    lfo(B, 18, 900, f.frequency, t, t + 0.6);
    for (let i = 0; i < 4; i++) tn(B, o, t + 0.05 + i * 0.08 + R() * 0.04, { f: (500 + R() * 500) * p, f2: (900 + R() * 600) * p, dur: 0.06, vol: 0.12 });
  },
  laser(B, o, t, p) {
    tn(B, o, t, { type: 'square', f: 1800 * p, f2: 200 * p, glide: 0.22, dur: 0.25, vol: 0.14, lp: 5000 });
    tn(B, o, t, { type: 'sawtooth', f: 1200 * p, f2: 150 * p, glide: 0.22, dur: 0.25, vol: 0.07, lp: 3000 });
  },
  sun_beam(B, o, t, p) {
    [523, 659, 784, 1047].forEach((f, i) => {
      const x = tn(B, o, t + i * 0.03, { f: f * p, dur: 0.4, vol: 0.08, a: 0.15, hold: 0.25 });
      lfo(B, 7 + i, f * 0.01, x.frequency, t, t + 0.9);
    });
    nz(B, o, t, { type: 'highpass', f: 6000, dur: 0.4, vol: 0.1, a: 0.2, hold: 0.2 });
  },
  confetti(B, o, t, p) {
    nz(B, o, t, { f: 1500, q: 0.8, dur: 0.12, vol: 0.4 });
    for (let i = 0; i < 10; i++) { const f = (1500 + R() * 3000) * p; tn(B, o, t + 0.05 + R() * 0.5, { f, f2: f * 1.3, dur: 0.04, vol: 0.07 }); }
  },
  party_horn(B, o, t, p) {
    const x = tn(B, o, t, { type: 'sawtooth', f: 380 * p, f2: 430 * p, glide: 0.4, dur: 0.1, vol: 0.3, a: 0.02, hold: 0.4, lp: 1800, q: 3 });
    lfo(B, 24, 15, x.frequency, t, t + 0.6);
    tn(B, o, t + 0.05, { f: 900 * p, f2: 1500 * p, glide: 0.3, dur: 0.1, vol: 0.08, hold: 0.25 });
  },
  coin: (B, o, t, p) => coin(B, o, t, p),
  coins(B, o, t, p) { for (let i = 0; i < 4; i++) coin(B, o, t + i * 0.06 + R() * 0.03, p * (0.94 + R() * 0.12), 0.16); },
  build(B, o, t, p) {
    for (let i = 0; i < 3; i++) {
      tn(B, o, t + i * 0.13, { type: 'triangle', f: (220 + R() * 40) * p, f2: 120, dur: 0.09, vol: 0.45 });
      nz(B, o, t + i * 0.13, { f: 1500, q: 1, dur: 0.04, vol: 0.3 });
    }
    tn(B, o, t + 0.42, { f: 1568 * p, dur: 0.5, vol: 0.15 }); tn(B, o, t + 0.42, { f: 2350 * p, dur: 0.3, vol: 0.06 });
  },
  upgrade(B, o, t, p) {
    arp(B, o, t, p, [0, 4, 7, 12, 16], 0.055);
    [12, 16, 19].forEach((s) => tn(B, o, t + 0.3, { type: 'triangle', f: 523.25 * Math.pow(2, s / 12) * p, dur: 0.5, vol: 0.08 }));
  },
  sell(B, o, t, p) {
    tn(B, o, t, { type: 'square', f: 1319 * p, dur: 0.02, hold: 0.06, vol: 0.2, lp: 6000 });
    tn(B, o, t + 0.08, { type: 'square', f: 880 * p, dur: 0.25, vol: 0.2, lp: 6000 });
    nz(B, o, t + 0.08, { type: 'highpass', f: 6000, dur: 0.3, vol: 0.15 });
  },
  hit(B, o, t, p) {
    nz(B, o, t, { f: 1200 * p, dur: 0.08, vol: 0.45 });
    tn(B, o, t, { f: 180 * p, f2: 70, dur: 0.12, vol: 0.5 });
  },
  hit_armor(B, o, t, p) {
    [820, 1370, 2150, 3300].forEach((f) => tn(B, o, t, { f: f * p * (0.95 + R() * 0.1), dur: 0.3, vol: 0.09 }));
    nz(B, o, t, { type: 'highpass', f: 3000, dur: 0.05, vol: 0.3 });
    tn(B, o, t, { type: 'square', f: 300 * p, dur: 0.04, vol: 0.1 });
  },
  hit_magic(B, o, t, p) {
    tn(B, o, t, { f: 1200 * p, f2: 2400 * p, dur: 0.15, vol: 0.2 });
    tn(B, o, t, { type: 'triangle', f: 2400 * p, dur: 0.4, vol: 0.08 });
    nz(B, o, t, { type: 'highpass', f: 6000, dur: 0.15, vol: 0.1 });
  },
  enemy_die(B, o, t, p) {
    const x = tn(B, o, t, { f: 1100 * p * (0.9 + R() * 0.2), f2: 230 * p, glide: 0.38, dur: 0.12, hold: 0.3, vol: 0.22 });
    lfo(B, 12, 40, x.frequency, t, t + 0.5);
    nz(B, o, t + 0.32, { f: 900, f2: 300, q: 0.7, dur: 0.3, vol: 0.35, a: 0.02 });
  },
  poof(B, o, t, p) {
    nz(B, o, t, { f: 900 * p, f2: 300, q: 0.7, dur: 0.35, vol: 0.45, a: 0.02 });
    tn(B, o, t, { f: 200 * p, f2: 90, dur: 0.2, vol: 0.2 });
  },
  life_lost(B, o, t, p) {
    tn(B, o, t, { type: 'square', f: 392 * p, dur: 0.06, hold: 0.12, vol: 0.18, lp: 1800 });
    const x = tn(B, o, t + 0.22, { type: 'square', f: 370 * p, f2: 300 * p, glide: 0.5, dur: 0.2, hold: 0.35, vol: 0.18, lp: 1500 });
    lfo(B, 6, 10, x.frequency, t + 0.22, t + 0.9);
    tn(B, o, t + 0.22, { f: 110, f2: 50, dur: 0.25, vol: 0.4 });
  },
  wave_start(B, o, t, p) {
    I.trumpet(o, t, 392 * p, 0.12, 0.9); I.trumpet(o, t + 0.15, 523.25 * p, 0.45, 1);
    I.trumpet(o, t + 0.15, 659.25 * p, 0.45, 0.6);
    I.kick(o, t + 0.15, 0.8); I.crash(o, t + 0.15, 0.3);
    keep(B, o, t, t + 0.9);
  },
  wave_clear(B, o, t, p) {
    [0, 4, 7, 12].forEach((s, i) => I.glock(o, t + i * 0.08, 1046.5 * Math.pow(2, s / 12) * p, 0.5, 0.9));
    I.crash(o, t + 0.24, 0.25);
    keep(B, o, t, t + 1.6);
  },
  victory(B, o, t, p) {
    [[0, 392], [0.12, 523.25], [0.24, 659.25]].forEach(([dt, f]) => I.trumpet(o, t + dt, f * p, 0.1, 0.9));
    I.trumpet(o, t + 0.36, 784 * p, 0.7, 1); I.trumpet(o, t + 0.36, 1046.5 * p, 0.7, 0.7);
    I.timpani(o, t + 0.36, 98, 1, 0.8); I.crash(o, t + 0.36, 0.4);
    keep(B, o, t, t + 1.8);
  },
  defeat(B, o, t, p) {
    [311, 294, 277].forEach((f, i) => I.trombone(o, t + i * 0.4, f * p, 0.32, 0.9));
    I.trombone(o, t + 1.2, 262 * p, 1.3, 0.9, true);
    keep(B, o, t, t + 2.8);
  },
  click(B, o, t, p) {
    tn(B, o, t, { f: 1800 * p, dur: 0.03, vol: 0.22 });
    nz(B, o, t, { type: 'highpass', f: 4000, dur: 0.01, vol: 0.1, a: 0.001 });
  },
  hover: (B, o, t, p) => { tn(B, o, t, { f: 1100 * p, dur: 0.04, vol: 0.07, a: 0.005 }); },
  back: (B, o, t, p) => { tn(B, o, t, { type: 'triangle', f: 700 * p, f2: 480 * p, dur: 0.09, vol: 0.22 }); },
  error(B, o, t, p) {
    tn(B, o, t, { type: 'square', f: 160 * p, dur: 0.05, hold: 0.08, vol: 0.18, lp: 1200 });
    tn(B, o, t + 0.15, { type: 'square', f: 150 * p, dur: 0.05, hold: 0.1, vol: 0.18, lp: 1200 });
  },
  level_up(B, o, t, p) {
    arp(B, o, t, p, [0, 4, 7, 12, 16, 19, 24], 0.05, { type: 'triangle', vol: 0.15 });
    [24, 28, 31].forEach((s) => I.glock(o, t + 0.38, 523.25 * Math.pow(2, s / 12) / 2 * p, 0.6, 0.8));
    nz(B, o, t + 0.38, { type: 'highpass', f: 7000, dur: 0.5, vol: 0.08, a: 0.05 });
    keep(B, o, t, t + 1.8);
  },
  xp(B, o, t, p) {
    tn(B, o, t, { f: 1300 * p, f2: 1900 * p, dur: 0.1, vol: 0.14 });
    tn(B, o, t + 0.05, { f: 2600 * p, dur: 0.1, vol: 0.06 });
  },
  hero_attack(B, o, t, p) {
    whoosh(B, o, t, p * 1.3, 0.16, 0.4);
    SFX.hit(B, o, t + 0.12, p);
  },
  hero_ability(B, o, t, p) {
    tn(B, o, t, { type: 'sawtooth', f: 200 * p, f2: 1200 * p, glide: 0.35, dur: 0.05, hold: 0.32, vol: 0.12, lp: 2500 });
    explode(B, o, t + 0.36, p * 1.2, false);
    for (let i = 0; i < 4; i++) tn(B, o, t + 0.36 + i * 0.05, { f: (2000 + R() * 2000) * p, dur: 0.2, vol: 0.06 });
  },
  hero_hurt(B, o, t, p) {
    meow(B, o, t, p, { base: 380, dur: 0.25, vol: 0.5 });
    tn(B, o, t, { f: 120, f2: 50, dur: 0.2, vol: 0.4 });
  },
  boss_warning(B, o, t, p) {
    for (let i = 0; i < 6; i++) {
      tn(B, o, t + i * 0.25, { type: 'sawtooth', f: (i % 2 ? 460 : 620) * p, dur: 0.05, hold: 0.19, vol: 0.13, lp: 2000, a: 0.01 });
      if (i % 2 === 0) tn(B, o, t + i * 0.25, { f: 80, f2: 40, dur: 0.3, vol: 0.5 });
    }
  },
  boss_step(B, o, t, p) {
    tn(B, o, t, { f: 55 * p, f2: 30, dur: 0.5, vol: 0.8 });
    nz(B, o, t, { type: 'lowpass', f: 200, dur: 0.3, vol: 0.4 });
    nz(B, o, t + 0.05, { f: 3000, dur: 0.1, vol: 0.05 });
  },
  star(B, o, t, p) {
    [[0, 1568, 0.15], [0.08, 2093, 0.13], [0.16, 3136, 0.1]].forEach(([dt, f, v]) => tn(B, o, t + dt, { f: f * p, dur: 0.8, vol: v }));
    for (let i = 0; i < 4; i++) tn(B, o, t + 0.2 + R() * 0.3, { f: (4000 + R() * 2000) * p, dur: 0.1, vol: 0.03 });
  },
  freeze(B, o, t, p) {
    for (let i = 0; i < 6; i++) tn(B, o, t + i * 0.04, { f: (2000 + i * 400 + R() * 300) * p, dur: 0.4, vol: 0.06 });
    nz(B, o, t, { type: 'highpass', f: 5000, f2: 2000, dur: 0.6, vol: 0.2, a: 0.01 });
    for (let i = 0; i < 5; i++) nz(B, o, t + 0.1 + R() * 0.4, { type: 'highpass', f: 4000, dur: 0.01, vol: 0.12, a: 0.001 });
  },
  heal(B, o, t, p) {
    arp(B, o, t, p, [0, 4, 7, 12, 16, 19], 0.06, { type: 'triangle', dur: 0.6, vol: 0.11, base: 392 });
    nz(B, o, t, { type: 'highpass', f: 8000, dur: 0.3, vol: 0.05, a: 0.2, hold: 0.2 });
  },
  splash(B, o, t, p) {
    nz(B, o, t, { type: 'lowpass', f: 3000 * p, f2: 400, dur: 0.5, vol: 0.5, a: 0.005 });
    for (let i = 0; i < 4; i++) { const f = (300 + R() * 500) * p; tn(B, o, t + 0.05 + R() * 0.3, { f, f2: f * 1.8, dur: 0.06, vol: 0.12 }); }
  },
  whoosh: (B, o, t, p) => whoosh(B, o, t, p, 0.4, 0.5),
  dash(B, o, t, p) {
    whoosh(B, o, t, p * 1.4, 0.22, 0.45);
    tn(B, o, t, { f: 400 * p, f2: 1200 * p, dur: 0.15, vol: 0.1 });
  },
  thud(B, o, t, p) {
    tn(B, o, t, { f: 120 * p, f2: 45, dur: 0.3, vol: 0.7 });
    nz(B, o, t, { type: 'lowpass', f: 400, dur: 0.12, vol: 0.3 });
  },
  bell(B, o, t, p) {
    [[1, 1.6, 0.15], [2, 1, 0.08], [2.76, 0.8, 0.06], [5.4, 0.4, 0.03]].forEach(([r, d, v]) => tn(B, o, t, { f: 880 * r * p, dur: d, vol: v, a: 0.001 }));
  },
  drumroll(B, o, t, p) {
    const dur = 1.2, end = t + dur + 0.1;
    const n = noiseSrc(B, t, end), bp = filt(B, 'bandpass', 1900 * p, 0.8), am = gain(B, 0.5), g = gain(B);
    lfo(B, 22, 0.5, am.gain, t, end);
    n.connect(bp); bp.connect(am); am.connect(g); g.connect(o);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + dur); g.gain.linearRampToValueAtTime(0, t + dur + 0.05);
    I.snare(o, t + dur, 0.9); I.crash(o, t + dur, 0.5);
    keep(B, o, t, t + dur + 1.7);
  },
  cymbal(B, o, t) { I.crash(o, t, 0.8); keep(B, o, t, t + 1.7); },
  boing(B, o, t, p) {
    const x = tn(B, o, t, { f: 180 * p, f2: 280 * p, glide: 0.5, dur: 0.35, hold: 0.15, vol: 0.35 });
    const g = lfo(B, 14, 80 * p, x.frequency, t, t + 0.6);
    g.gain.setValueAtTime(80 * p, t); g.gain.linearRampToValueAtTime(0, t + 0.5);
  },
  squeak(B, o, t, p) {
    tn(B, o, t, { f: 1900 * p, f2: 2600 * p, dur: 0.07, vol: 0.2, a: 0.01 });
    tn(B, o, t + 0.1, { f: 2100 * p, f2: 2800 * p, dur: 0.07, vol: 0.18, a: 0.01 });
  },
  pop(B, o, t, p) {
    tn(B, o, t, { f: 700 * p, f2: 150 * p, glide: 0.05, dur: 0.07, vol: 0.4 });
    nz(B, o, t, { type: 'highpass', f: 2000, dur: 0.015, vol: 0.2, a: 0.001 });
  },
  fish_slap(B, o, t, p) {
    nz(B, o, t, { f: 1400 * p, q: 0.7, dur: 0.07, vol: 0.7, a: 0.001 });
    tn(B, o, t, { f: 160 * p, f2: 90, dur: 0.1, vol: 0.4 });
    tn(B, o, t + 0.08, { f: 300 * p, f2: 600 * p, dur: 0.08, vol: 0.15 });
  },
  typewriter(B, o, t, p) {
    tn(B, o, t, { type: 'square', f: (1600 + R() * 600) * p, dur: 0.015, vol: 0.05, lp: 3000, a: 0.001 });
    nz(B, o, t, { type: 'highpass', f: 3500, dur: 0.012, vol: 0.12, a: 0.001 });
  },
  page_turn(B, o, t, p) {
    nz(B, o, t, { f: 1200 * p, f2: 4000 * p, q: 0.8, dur: 0.2, vol: 0.25, a: 0.05 });
    nz(B, o, t + 0.15, { type: 'highpass', f: 3000, dur: 0.06, vol: 0.12, a: 0.005 });
  },
};

// ===================================================================
// 10. PUBLIC API
// ===================================================================

// Per-effect loudness trims (measured offline so effects sit at similar levels).
const SFX_TRIM = {
  laser: 3, magic_zap: 2.5, confetti: 2.5, hit_magic: 2, poof: 2.5, xp: 2, click: 1.5, back: 1.5, hover: 1.5,
  page_turn: 1.8, typewriter: 1.5, hit: 1.6, hit_armor: 1.6, freeze: 1.5, splash: 1.8, squeak: 1.4, pop: 1.4,
  cymbal: 2, fish_slap: 1.4, yarn_throw: 1.5, dash: 1.3, bell: 1.5,
};

export const SFX_NAMES = Object.freeze(Object.keys(SFX));

/** Create/resume the AudioContext. Idempotent; call from a user gesture. */
export function initAudio() {
  if (ctx) {
    if (!userPaused && ctx.state === 'suspended') safeResume();
    return;
  }
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) {
    try { ctx = new AC(); } catch (e2) { ctx = null; return; }
  }
  try {
    buildGraph();
  } catch (e) { ctx = null; return; }
  applyVolumes(0.01);
  // iOS/Safari unlock: play a 1-sample silent buffer inside the gesture
  try {
    const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource();
    s.buffer = b; s.connect(ctx.destination); s.start(0);
  } catch (e) { /* ignore */ }
  if (!userPaused) safeResume(); else { try { ctx.suspend(); } catch (e) { /* ignore */ } }
  if (pendingMusic) { const [tk, op] = pendingMusic; pendingMusic = null; playMusic(tk, op); }
}

/** Set any subset of {master, music, sfx} (0..1). Smoothly ramped. */
export function setVolumes(v = {}) {
  for (const k of ['master', 'music', 'sfx']) if (v && typeof v[k] === 'number' && isFinite(v[k])) vols[k] = clamp01(v[k]);
  applyVolumes();
}
export function getVolumes() { return { master: vols.master, music: vols.music, sfx: vols.sfx }; }
export function setMuted(b) { muted = !!b; applyVolumes(); }
export function isMuted() { return muted; }

/**
 * Play a music track with a crossfade. track: 'title' | 'menu' | 'map' |
 * 'victory' | 'defeat' | 'cutscene' | 'credits' |
 * {kind:'level', level:1..40, world:1..4, boss:false|'mini'|'boss'|'mega'}.
 * opts: {fade (s), intensity (0..1)}
 */
export function playMusic(track, opts = {}) {
  opts = opts || {};
  if (!ctx) { pendingMusic = [track, opts]; return; }
  const id = trackId(track);
  if (!id) return;
  if (current && current.id === id && !current.stopAt && !current.finished) return;
  let song = songCache.get(id);
  if (!song) { song = buildSong(track); if (!song) return; songCache.set(id, song); }
  if (typeof opts.intensity === 'number') intensity = clamp01(opts.intensity);
  const fade = typeof opts.fade === 'number' ? Math.max(0, opts.fade) : XFADE;
  if (current) fadeOutTrack(current, Math.max(0.05, fade));
  current = makeTrack(id, song, fade);
  tracks.push(current);
  ensureTimer();
}

export function stopMusic(fadeSec = 1) {
  pendingMusic = null;
  if (!ctx || !current) return;
  fadeOutTrack(current, Math.max(0.02, +fadeSec || 0.02));
  current = null;
}

/** 0..1 — adds/removes drum, counter-melody and extra layers smoothly. */
export function setMusicIntensity(x) {
  intensity = clamp01(x);
  if (!ctx) return;
  for (const tr of tracks) if (!tr.stopAt && !tr.dead) applyIntensity(tr);
}

/** Play a sound effect. opts: {vol=1, pan=-1..1, pitch=1, delay=0} */
export function sfx(name, opts = {}) {
  if (!ctx || userPaused) return;
  const fn = SFX[name];
  if (!fn) return;
  opts = opts || {};
  const now = ctx.currentTime;
  // same-name throttle
  let rec = recentByName.get(name);
  if (!rec) { rec = []; recentByName.set(name, rec); }
  while (rec.length && rec[0] < now - NAME_WINDOW) rec.shift();
  if (rec.length >= NAME_MAX) return;
  // global voice limit
  voiceEnds = voiceEnds.filter((e) => e > now);
  if (voiceEnds.length >= MAX_VOICES && !PRIORITY.has(name)) return;
  rec.push(now);
  const vol = (typeof opts.vol === 'number' ? clamp(opts.vol, 0, 2) : 1) * (SFX_TRIM[name] || 1);
  const pitch = typeof opts.pitch === 'number' && opts.pitch > 0 ? clamp(opts.pitch, 0.25, 4) : 1;
  const pan = typeof opts.pan === 'number' ? clamp(opts.pan, -1, 1) : 0;
  const t = now + 0.005 + Math.max(0, +opts.delay || 0);
  const B = new Bag();
  try {
    const out = gain(B, vol);
    if (pan && ctx.createStereoPanner) {
      const pn = B.node(ctx.createStereoPanner()); pn.pan.value = pan; out.connect(pn); pn.connect(sfxBus);
    } else out.connect(sfxBus);
    fn(B, out, t, pitch);
  } catch (e) { /* never throw into game code */ }
  B.done();
  voiceEnds.push(B.lastT || t + 0.5);
}

/** Game pause / hidden tab: suspend the whole context. */
export function pauseAll() {
  userPaused = true;
  if (ctx) { try { const p = ctx.suspend(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ } }
}
export function resumeAll() {
  userPaused = false;
  if (ctx) safeResume();
}
