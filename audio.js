// «Снежный шар» — sound. Everything here is synthesised: no samples, no dependencies.
//
//   1. DSP helpers      small Float32 building blocks (ping / noise / tone / wavetable ensemble)
//   2. INSTRUMENTS      each renders one note into a buffer once; playback is then very cheap
//   3. CLIPS            drums, one-shot effects and dialogue blips, rendered the same way
//   4. SFX              effects assembled from clips and instrument notes
//   5. TRACKS           the scores, written in a tiny text notation
//   6. Engine           mixer, reverb, voices, look-ahead sequencer (context is injectable)
//   7. audio            the public API

// ───────────────────────────── 1. DSP helpers ─────────────────────────────

const TAU = Math.PI * 2;
const HI = 32000;   // sample rate of bells and effects
const LO = 24000;   // sample rate of soft sustained sounds and basses
const hz = m => 440 * 2 ** ((m - 69) / 12);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Small seeded random generator, so every render of a sound is identical. */
function rng(seed) {
  let s = 2166136261;
  for (const c of String(seed)) s = Math.imul(s ^ c.charCodeAt(0), 16777619);
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Add one exponentially decaying sine (a struck partial, a sparkle, a snow grain). */
function ping(out, sr, t0, f, tau, amp, attack = 0.0007, phase = 0) {
  if (f > sr * 0.46) return;
  const start = Math.max(0, Math.round(t0 * sr));
  const end = Math.min(out.length, start + Math.ceil(tau * 7 * sr));
  const w = TAU * f / sr, r = Math.exp(-1 / (tau * sr)), c = 2 * r * Math.cos(w), r2 = r * r;
  const na = Math.max(1, attack * sr);
  let y1 = Math.sin(phase - w) / r, y2 = Math.sin(phase - 2 * w) / r2;
  for (let i = start, k = 0; i < end; i++, k++) {
    const y = c * y1 - r2 * y2;
    y2 = y1; y1 = y;
    out[i] += k < na ? y * amp * k / na : y * amp;
  }
}

/** Envelope: [attack, tau] = struck, number = swell shaped sin^p. Always ends at zero. */
function envelope(e, t, d) {
  const tail = Math.min(1, (d - t) / 0.012);
  if (typeof e === 'number') return Math.max(0, Math.sin(Math.PI * t / d)) ** e;
  return (t < e[0] ? t / e[0] : Math.exp(-(t - e[0]) / e[1])) * tail;
}

/** Add filtered noise. f0→f1 sweeps the filter; type 0 = low-pass, 1 = band-pass, 2 = high-pass. */
function noise(out, sr, rnd, { t = 0, d, f0, f1 = f0, q = 1, type = 1, a = 1, e = 1 }) {
  const start = Math.round(t * sr), n = Math.min(out.length - start, Math.round(d * sr));
  const k = 1 / q, ratio = f1 / f0;
  let s1 = 0, s2 = 0, g = 0, a1 = 0, env = 0, step = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) {
      g = Math.tan(Math.PI * Math.min(0.45, f0 * ratio ** (i / n) / sr));
      a1 = 1 / (1 + g * (g + k));
      const next = envelope(e, Math.min(d, (i + 16) / sr), d);
      env = i ? env : envelope(e, 0, d);
      step = (next - env) / 16;
    }
    const x = rnd() * 2 - 1;
    const bp = (g * (x - s2) + s1) * a1, lp = s2 + g * bp;
    s1 = 2 * bp - s1; s2 = 2 * lp - s2;
    out[start + i] += (type === 1 ? bp * k : type === 0 ? lp : x - k * bp - lp) * env * a;
    env += step;
  }
}

/** One cycle of a waveform from harmonic amplitudes. Random phases keep it smooth, not buzzy. */
const TABLE = 1024;
function table(harmonics, rnd) {
  const w = new Float32Array(TABLE + 1);
  harmonics.forEach((amp, i) => {
    if (Math.abs(amp) < 1e-4 || i > 480) return;
    const step = TAU * (i + 1) / TABLE, c = 2 * Math.cos(step), ph = rnd ? rnd() * TAU : 0;
    let y1 = Math.sin(ph - step), y2 = Math.sin(ph - 2 * step);
    for (let j = 0; j <= TABLE; j++) { const y = c * y1 - y2; y2 = y1; y1 = y; w[j] += y * amp; }
  });
  return w;
}

/** Harmonic amplitudes for fundamental f from a spectral envelope shape(freq, harmonicNumber). */
function spectrum(f, max, shape) {
  const h = [];
  for (let k = 1; k * f < max; k++) h.push(shape(k * f, k));
  return h.length ? h : [1];
}
/** Vocal-tract style resonances: [[freq, gain, width], ...]. */
const formants = list => (f, k) =>
  list.reduce((s, [c, g, w]) => s + g * Math.exp(-(((f - c) / w) ** 2)), 0.02) / k ** 0.45;

/** Add a gliding tone. h = harmonic amplitudes; k = glide speed (seconds), linear when omitted. */
function tone(out, sr, { t = 0, d, f0, f1 = f0, k = 0, h = [1], a = 1, e = 1, vib = 0, vr = 6 }) {
  const w = table(h), start = Math.round(t * sr), n = Math.min(out.length - start, Math.round(d * sr));
  let ph = 0, inc = 0;
  for (let i = 0; i < n; i++) {
    const s = i / sr;
    if ((i & 7) === 0) {
      const x = k ? 1 - Math.exp(-s / k) : s / d;
      inc = TABLE * f0 * (f1 / f0) ** x * (1 + vib * Math.sin(TAU * vr * s)) / sr;
    }
    const j = ph | 0;
    out[start + i] += (w[j] + (w[j + 1] - w[j]) * (ph - j)) * envelope(e, s, d) * a;
    ph += inc; if (ph >= TABLE) ph -= TABLE;
  }
}

/**
 * Looping ensemble of detuned players with vibrato. `tables` is one waveform, or a [dark, bright]
 * pair blended by `blend(t)`. The end of the loop is cross-faded into its beginning.
 */
function ensemble(sr, f, rnd, { tables, blend, players = 3, stereo = true, cents = 7, vib = 6,
  rate = 5.3, breath = 0, breathQ = 2 }) {
  const N = Math.round(2.3 * sr), S = Math.round(0.5 * sr), F = Math.round(0.4 * sr);
  const chans = [];
  const [ta, tb] = Array.isArray(tables) ? tables : [tables, null];
  for (let c = 0; c < (stereo ? 2 : 1); c++) {
    const x = new Float32Array(N);
    for (let p = 0; p < players; p++) {
      const spread = players > 1 ? (p / (players - 1)) * 2 - 1 : 0;
      const base = f * 2 ** ((spread * cents + (rnd() - 0.5) * cents * 0.6) / 1200);
      const vr = rate * (0.9 + rnd() * 0.2), vp = rnd() * TAU, tp = rnd() * TAU;
      const depth = vib * (0.7 + rnd() * 0.6) * 0.000578;
      let ph = rnd() * TABLE, inc = 0, amp = 1, mix = 0;
      for (let i = 0; i < N; i++) {
        if ((i & 31) === 0) {
          const t = i / sr;
          inc = TABLE * base * (1 + depth * Math.min(1, t * 3) * Math.sin(TAU * vr * t + vp)) / sr;
          amp = 1 + 0.12 * Math.sin(TAU * 0.9 * t + tp);
          mix = tb ? blend(t) : 0;
        }
        const j = ph | 0, r = ph - j;
        let y = ta[j] + (ta[j + 1] - ta[j]) * r;
        if (tb) y += (tb[j] + (tb[j + 1] - tb[j]) * r - y) * mix;
        x[i] += y * amp;
        ph += inc; if (ph >= TABLE) ph -= TABLE;
      }
    }
    if (breath) noise(x, sr, rnd, { d: 2.3, f0: Math.min(f * 2, sr * 0.3), q: breathQ, a: breath, e: 0.0001 });
    for (let i = 0; i < F; i++) {
      const p = i / F * Math.PI / 2, k = N - F + i;
      x[k] = x[k] * Math.cos(p) + x[S - F + i] * Math.sin(p);
    }
    chans.push(x);
  }
  return { sr, chans, loop: [S / sr, N / sr], rms: 0.16 };
}

/** Struck/plucked note from a list of [ratio, amplitude, decay]. */
function struck(sr, secs, f, parts, rnd, knock) {
  const x = new Float32Array(Math.round(secs * sr));
  for (const [r, a, tau] of parts) ping(x, sr, 0, f * r, tau, a, 0.0012, 0);
  if (knock) noise(x, sr, rnd, { d: 0.03, e: [0.0005, 0.006], ...knock });
  const fade = Math.min(x.length, Math.round(0.08 * sr));
  for (let i = 0; i < fade; i++) x[x.length - 1 - i] *= i / fade;
  return { sr, chans: [x], peak: 0.8 };
}

/** Plucked-string partials: a pluck point, a brightness limit and faster decay for high harmonics. */
function pluck(f, { point = 0.2, bright = 2500, tau = 0.4, damp = 0.35, n = 18 }) {
  const parts = [];
  for (let k = 1; k <= n && k * f < 11000; k++) {
    const a = Math.sin(Math.PI * k * point) / k / (1 + (k * f / bright) ** 2);
    parts.push([k * Math.sqrt(1 + 0.00012 * k * k), a, tau / (1 + damp * (k - 1))]);
  }
  return parts;
}

// ───────────────────────────── 2. Instruments ─────────────────────────────
// make(midi, rnd) → buffer data.  grid: semitones between rendered notes (the rest are re-pitched).
// a / r: attack and release;  ring: struck notes sound this long whatever their written length;
// short: sustained sound played as a short bow stroke with this decay.

const saw = max => f => spectrum(f, max, (x, k) =>
  (1 / k) * (1 + 0.5 * Math.exp(-(((x - 480) / 260) ** 2)) + 0.35 * Math.exp(-(((x - 1300) / 500) ** 2)))
  / (1 + (x / 2300) ** 2.4));

const bell = scale => m => Math.max(0.25, (hz(m) / 523) ** -0.45) * scale;

const INST = {
  celesta: { ring: 1.5, r: 0.12, make(m, rnd) {
    const f = hz(m), t = bell(0.55)(m);
    return struck(HI, 1.6, f, [[1, 1, t], [2.004, 0.1, t * 0.5], [3.01, 0.05, t * 0.4], [4.02, 0.24, t * 0.22],
      [6.7, 0.07, t * 0.1], [9.2, 0.04, 0.03]], rnd, { f0: 2400, q: 1, a: 0.25 });
  } },
  musicbox: { ring: 1.9, r: 0.15, make(m, rnd) {
    const f = hz(m), t = bell(0.62)(m);
    return struck(HI, 2, f, [[1, 1, t], [1.0017, 0.35, t * 1.2], [2.001, 0.22, t * 0.6], [3.003, 0.16, t * 0.35],
      [5.42, 0.13, t * 0.2], [8.2, 0.07, t * 0.08]], rnd, { f0: 5200, q: 1.4, a: 0.35 });
  } },
  glock: { ring: 1.7, r: 0.15, make(m, rnd) {
    const f = hz(m), t = bell(0.7)(m);
    return struck(HI, 1.8, f, [[1, 1, t], [2.756, 0.32, t * 0.35], [5.404, 0.2, t * 0.14], [8.93, 0.08, t * 0.06]],
      rnd, { f0: 6500, q: 1.2, a: 0.3 });
  } },
  crystal: { ring: 4.6, r: 0.4, make(m, rnd) {
    const f = hz(m);
    return struck(HI, 4.7, f, [[1, 1, 1.35], [1.0022, 0.45, 1.6], [2, 0.16, 0.9], [2.32, 0.07, 0.5], [4.25, 0.11, 0.3],
      [6.63, 0.07, 0.16], [9.4, 0.04, 0.08]], rnd, { f0: 7000, q: 1.5, a: 0.18 });
  } },
  harp: { ring: 1.5, r: 0.2, make(m, rnd) {
    const f = hz(m);
    return struck(LO, 1.6, f, pluck(f, { point: 0.32, bright: 2600, tau: bell(0.6)(m) }), rnd, { f0: 900, q: 1, a: 0.08 });
  } },
  pizz: { ring: 0.6, r: 0.08, make(m, rnd) {
    const f = hz(m);
    return struck(LO, 0.7, f, pluck(f, { point: 0.17, bright: 1900, tau: 0.17 * (220 / f) ** 0.35, damp: 0.3 }), rnd,
      { d: 0.05, f0: 380, q: 1.2, a: 0.5, e: [0.001, 0.012] });
  } },
  bass: { ring: 0.9, r: 0.07, make(m, rnd) {
    const f = hz(m);
    return struck(LO, 1, f, pluck(f, { point: 0.28, bright: 750, tau: 0.42, damp: 0.22 }), rnd,
      { d: 0.05, f0: 260, q: 1, a: 0.35, e: [0.001, 0.012] });
  } },
  timp: { ring: 1.6, r: 0.2, make(m, rnd) {
    const f = hz(m);
    return struck(LO, 1.7, f, [[1.025, 0.25, 0.05], [1, 1, 0.55], [1.5, 0.55, 0.4], [1.98, 0.35, 0.28], [2.44, 0.2, 0.2],
      [2.9, 0.12, 0.15], [0.55, 0.2, 0.09]], rnd, { d: 0.09, f0: 420, q: 0.8, a: 0.8, e: [0.001, 0.02] });
  } },

  strings: { grid: 3, a: 0.16, r: 0.35, make: (m, rnd) =>
    ensemble(LO, hz(m), rnd, { tables: table(saw(6500)(hz(m)), rnd), cents: 8, vib: 6 }) },
  violins: { use: 'strings', a: 0.06, r: 0.16 },
  spic: { use: 'strings', short: 0.075 },
  choir: { grid: 3, a: 0.3, r: 0.5, make: (m, rnd) =>
    ensemble(LO, hz(m), rnd, { cents: 11, vib: 13, rate: 4.9, breath: 0.12, breathQ: 1,
      tables: table(spectrum(hz(m), 4200, formants([[330, 0.7, 170], [640, 1, 190], [1050, 0.55, 220], [2700, 0.16, 350]])), rnd) }) },
  air: { grid: 3, a: 1.1, r: 1.4, make: (m, rnd) =>
    ensemble(LO, hz(m), rnd, { tables: table([1, 0.28, 0.05, 0.08], rnd), cents: 6, vib: 3, rate: 3.1, breath: 0.45, breathQ: 3 }) },
  flute: { grid: 3, a: 0.05, r: 0.12, make: (m, rnd) =>
    ensemble(LO, hz(m), rnd, { tables: table([1, 0.42, 0.2, 0.06, 0.03], rnd), players: 1, stereo: false, vib: 9, rate: 5.1, breath: 0.35, breathQ: 4 }) },
  clarinet: { grid: 3, a: 0.05, r: 0.12, make: (m, rnd) =>
    ensemble(LO, hz(m), rnd, { tables: table([1, 0.04, 0.5, 0.05, 0.26, 0.06, 0.12, 0.04, 0.05], rnd), players: 1, stereo: false, vib: 3, breath: 0.06 }) },
  horn: { grid: 3, a: 0.07, r: 0.2, make: (m, rnd) => brassy(m, rnd, 420, 1000) },
  brass: { grid: 3, a: 0.03, r: 0.14, make: (m, rnd) => brassy(m, rnd, 700, 2100) },
};

/** Brass gets brighter as it speaks: blend from a dark waveform to a bright one. */
function brassy(m, rnd, dark, bright) {
  const f = hz(m), wave = cut => table(spectrum(f, 7000, x => 1 / (1 + (x / cut) ** 2.6) * Math.min(1, x / 300)));
  return ensemble(LO, f, rnd, { tables: [wave(dark), wave(bright)], players: 3, stereo: false, cents: 5, vib: 4, rate: 4.8,
    blend: t => Math.min(1, t / 0.07) * (0.72 + 0.28 * Math.exp(-t / 0.25)) });
}

// ───────────────────────────── 3. Clips ─────────────────────────────
// Rendered one-shots. s = seconds, n = random variants, g = level, st = stereo (rendered twice).
// draw receives P (ping), N (noise), T (tone) already bound to the output, and a random source.

const CLIPS = {
  // ── percussion for the music ──
  sleigh: { s: 0.4, n: 3, g: 0.5, draw({ P, N, R }) {
    for (let i = 0; i < 26; i++) P(R() * 0.05 * (i % 3), 4200 + R() * 7600, 0.025 + R() * 0.07, 0.3 + R() * 0.5);
    N({ d: 0.2, f0: 7600, q: 0.9, a: 0.9, e: [0.004, 0.04] });
  } },
  kick: { s: 0.4, g: 0.9, draw({ N, T }) {
    T({ d: 0.38, f0: 125, f1: 50, k: 0.035, h: [1, 0.12], e: [0.002, 0.1] });
    N({ d: 0.03, f0: 1200, type: 0, a: 0.25, e: [0.001, 0.006] });
  } },
  brush: { s: 0.3, n: 3, g: 0.4, draw({ N }) { N({ d: 0.28, f0: 3600, f1: 2600, q: 0.7, e: [0.012, 0.055] }); } },
  snare: { s: 0.35, n: 2, g: 0.6, draw({ N, P }) {
    N({ d: 0.3, f0: 2900, q: 0.5, e: [0.001, 0.06] });
    P(0, 188, 0.045, 0.5); P(0, 331, 0.03, 0.3);
  } },
  taiko: { s: 0.9, n: 2, g: 0.95, draw({ N, T }) {
    T({ d: 0.85, f0: 118, f1: 62, k: 0.05, h: [1, 0.3, 0.1], e: [0.002, 0.2] });
    N({ d: 0.12, f0: 700, q: 0.7, a: 0.6, e: [0.001, 0.02] });
  } },
  shaker: { s: 0.12, n: 3, g: 0.25, draw({ N }) { N({ d: 0.11, f0: 7000, q: 0.9, e: [0.018, 0.02] }); } },
  crash: { s: 2.2, g: 0.55, st: true, draw({ N, P, R }) {
    N({ d: 2.2, f0: 7000, f1: 4500, q: 0.4, e: [0.002, 0.5] });
    for (let i = 0; i < 24; i++) P(0, 2300 + R() * 8000, 0.2 + R() * 0.5, 0.05);
  } },
  swell: { s: 1.5, g: 0.45, st: true, draw({ N }) {
    N({ d: 1.5, f0: 2500, f1: 8000, q: 0.5, e: [1.42, 0.03] });
  } },

  // ── interface ──
  click: { s: 0.14, n: 2, g: 0.5, draw({ P, N }) {
    P(0, 1180, 0.012, 0.8); P(0, 2637, 0.03, 0.35); P(0.002, 3951, 0.02, 0.15); N({ d: 0.02, f0: 2600, a: 0.4, e: [0.0005, 0.004] });
  } },
  hover: { s: 0.09, g: 0.16, draw({ P }) { P(0, 2093, 0.014, 0.8, 0.003); P(0, 4186, 0.008, 0.2, 0.003); } },
  tick: { s: 0.16, g: 0.55, draw({ P, N }) {
    P(0, 1568, 0.03, 0.8); P(0, 784, 0.022, 0.5); P(0, 4000, 0.01, 0.2); N({ d: 0.015, f0: 3000, a: 0.3, e: [0.0005, 0.003] });
  } },
  pop: { s: 0.16, n: 3, g: 0.6, draw({ T, N, R }) {
    T({ d: 0.12, f0: 330 + R() * 60, f1: 950, h: [1, 0.15], e: [0.002, 0.028] }); N({ d: 0.02, f0: 1800, a: 0.35, e: [0.0005, 0.004] });
  } },

  // ── moving about ──
  jump: { s: 0.34, n: 2, g: 0.42, draw({ T, N }) {
    T({ d: 0.28, f0: 260, f1: 620, h: [1, 0.2, 0.06], e: [0.012, 0.075] }); N({ d: 0.3, f0: 900, f1: 2600, q: 1, a: 0.6, e: 1.5 });
  } },
  land: { s: 0.36, n: 3, g: 0.55, draw({ T, N, P, R }) {
    T({ d: 0.2, f0: 150, f1: 62, k: 0.03, e: [0.002, 0.045] }); N({ d: 0.3, f0: 1500, f1: 500, q: 0.6, a: 0.7, e: [0.003, 0.05] });
    for (let i = 0; i < 40; i++) P(R() * 0.12, 1400 + R() * 3600, 0.0015 + R() * 0.002, 0.25 * R());
  } },
  step: { s: 0.22, n: 6, g: 0.19, draw({ N, P, R }) {
    const len = 0.1 + R() * 0.06;                       // dry snow: a cluster of tiny cracks in two waves
    for (let i = 0; i < 110; i++) {
      const x = R(), t = x * len, w = Math.sin(Math.PI * x) * (0.6 + 0.4 * Math.sin(x * 9));
      P(t, 1100 + R() * 3400, 0.001 + R() * 0.0025, w * R() * 0.6);
    }
    N({ d: len + 0.05, f0: 900 + R() * 400, q: 0.8, a: 0.5, e: 1.6 });
  } },
  slide: { s: 0.7, n: 2, g: 0.32, st: true, draw({ N }) {
    N({ d: 0.7, f0: 1300, f1: 3200, q: 0.8, e: 1.2 }); N({ d: 0.65, f0: 380, f1: 700, q: 0.8, a: 0.5, e: 1.2 });
  } },
  roll: { s: 0.6, n: 3, g: 0.45, draw({ N, P, R }) {
    N({ d: 0.6, f0: 230, f1: 170, q: 0.8, type: 0, a: 2.2, e: 0.8 }); N({ d: 0.6, f0: 1100, q: 0.7, a: 0.35, e: 1 });
    for (let i = 0; i < 90; i++) { const x = R(); P(x * 0.55, 700 + R() * 2600, 0.002, 0.35 * R() * Math.sin(Math.PI * x)); }
  } },
  whoosh: { s: 0.7, n: 2, g: 0.45, st: true, draw({ N }) {
    N({ d: 0.4, f0: 500, f1: 2600, q: 1.3, e: 1.4 }); N({ t: 0.2, d: 0.5, f0: 2600, f1: 600, q: 1.1, a: 0.9, e: 1.4 });
  } },

  // ── magic ──
  glint: { s: 1.1, n: 2, g: 0.3, st: true, draw({ P, R }) {   // a pinch of fairy dust
    for (let i = 0; i < 26; i++) { const x = R(); P(x * 0.6, 2093 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][R() * 8 | 0] / 12), 0.05 + R() * 0.12, 0.5 * (1 - x) + 0.1); }
  } },
  wave: { s: 2.5, g: 0.62, st: true, draw({ N, P, T, R }) {
    N({ d: 1.7, f0: 260, f1: 4200, q: 0.8, a: 1, e: 1.7 }); N({ t: 0.7, d: 1.8, f0: 5200, f1: 1500, q: 0.7, a: 0.55, e: 1.3 });
    T({ d: 1.5, f0: 65, f1: 98, h: [1, 0.4, 0.2], a: 0.35, e: 1.5 });
    const scale = [0, 2, 4, 7, 9];
    for (let i = 0; i < 80; i++) {
      const x = R() ** 0.8, k = Math.floor(x * 13 + R() * 4);
      P(0.35 + x * 1.7, 784 * 2 ** ((scale[k % 5] + 12 * (k / 5 | 0)) / 12), 0.06 + R() * 0.16, 0.16 * (0.4 + R()));
    }
  } },
  shine: { s: 1, g: 0.4, st: true, draw({ N }) { N({ d: 1, f0: 1800, f1: 7500, q: 1, e: 1.5 }); } },
  glass: { s: 1.3, n: 3, g: 0.45, draw({ P, N, R }) {
    const f = 1568 * (1 + (R() - 0.5) * 0.01);
    [[1, 1, 0.3], [1.003, 0.4, 0.34], [2.32, 0.4, 0.16], [4.25, 0.25, 0.08], [6.3, 0.12, 0.04]].forEach(([r, a, t]) => P(0, f * r, t, a));
    N({ d: 0.02, f0: 6000, a: 0.3, e: [0.0005, 0.003] });
  } },
  shake: { s: 1.5, n: 2, g: 0.6, st: true, draw({ N, P, R }) {
    N({ d: 1.4, f0: 170, f1: 120, q: 0.9, type: 0, a: 2.6, e: 0.7 });
    for (let k = 0; k < 6; k++) {                           // slosh, slosh, with the glass ringing
      N({ t: k * 0.2, d: 0.34, f0: k % 2 ? 1500 : 800, f1: k % 2 ? 800 : 1700, q: 1.2, a: 0.55, e: 1.5 });
      P(k * 0.2 + R() * 0.03, 1100 * (1 + R() * 0.03), 0.16, 0.2); P(k * 0.2 + R() * 0.03, 2590, 0.1, 0.13);
    }
    for (let i = 0; i < 50; i++) P(R() * 1.3, 2500 + R() * 5000, 0.01 + R() * 0.05, 0.12 * R());
  } },
  bells: { s: 0.9, n: 3, g: 0.5, st: true, draw({ N, P, R }) {
    for (let k = 0; k < 5; k++) {
      const t = k * 0.13 + R() * 0.02, v = k % 2 ? 0.6 : 1;
      for (let i = 0; i < 22; i++) P(t + R() * 0.03, 3600 + R() * 7000, 0.03 + R() * 0.09, v * (0.2 + 0.4 * R()));
      N({ t, d: 0.14, f0: 7600, q: 0.9, a: 0.5 * v, e: [0.004, 0.03] });
    }
  } },

  // ── hits and presents ──
  bonk: { s: 0.5, n: 2, g: 0.6, draw({ T, P, N, R }) {
    T({ d: 0.22, f0: 420, f1: 170, k: 0.03, h: [1, 0.25, 0.1], e: [0.001, 0.05] });
    [1720, 2890, 4310, 5870].forEach((f, i) => P(0.004, f * (1 + R() * 0.02), 0.09 - i * 0.015, 0.3 - i * 0.05));
    N({ d: 0.04, f0: 2400, a: 0.4, e: [0.0005, 0.008] });
    for (let i = 0; i < 14; i++) P(0.05 + R() * 0.25, 3000 + R() * 5000, 0.012, 0.15 * R());
  } },
  puff: { s: 0.3, n: 2, g: 0.35, draw({ N, T }) {
    N({ d: 0.26, f0: 1300, f1: 500, q: 0.6, e: [0.006, 0.05] }); T({ d: 0.14, f0: 240, f1: 120, k: 0.03, a: 0.5, e: [0.002, 0.035] });
  } },
  paper: { s: 0.62, n: 3, g: 0.5, st: true, draw({ N, P, R }) {
    let t = 0;
    while (t < 0.5) { const d = 0.03 + R() * 0.09; N({ t, d, f0: 1800 + R() * 3500, f1: 2500 + R() * 3500, q: 0.8, a: 0.4 + R() * 0.6, e: 0.9 }); t += d * (0.5 + R() * 0.5); }
    for (let i = 0; i < 160; i++) P(R() * 0.55, 1800 + R() * 6500, 0.0008 + R() * 0.0015, 0.6 * R() ** 2);
  } },
  thunk: { s: 0.3, n: 2, g: 0.6, draw({ T, N, P, R }) {
    T({ d: 0.2, f0: 210, f1: 88, k: 0.022, h: [1, 0.2], e: [0.001, 0.045] }); N({ d: 0.09, f0: 1400, f1: 700, q: 0.7, a: 0.7, e: [0.001, 0.018] });
    for (let i = 0; i < 24; i++) P(R() * 0.06, 1500 + R() * 3000, 0.002, 0.3 * R());
  } },

  // ── fireworks ──
  firewhistle: { s: 1, n: 3, g: 0.3, draw({ T, N, R }) {
    const f = 620 + R() * 240;
    T({ d: 0.95, f0: f, f1: f * 2.7, h: [1, 0.12, 0.05], a: 0.7, vib: 0.012, vr: 17, e: 0.9 }); N({ d: 0.98, f0: 1800, f1: 4200, q: 1, a: 0.6, e: 0.8 });
  } },
  boom: { s: 2, n: 3, g: 0.95, st: true, draw({ T, N, R }) {
    T({ d: 0.9, f0: 105 + R() * 25, f1: 40, k: 0.09, h: [1, 0.35, 0.15], e: [0.002, 0.2] });
    N({ d: 0.35, f0: 2600, f1: 500, type: 0, q: 0.6, a: 1.1, e: [0.001, 0.05] });
    N({ d: 2, f0: 700, f1: 130, type: 0, q: 0.6, a: 0.9, e: [0.01, 0.42] });
  } },
  crackle: { s: 1.5, n: 3, g: 0.42, st: true, draw({ P, R }) {
    for (let i = 0; i < 130; i++) {
      const x = R() ** 1.3, f = 1800 + R() * 5500;
      P(x * 1.35, f, 0.0015 + R() * 0.004, (1 - x * 0.8) * R() ** 1.5, 0.0003);
      if (i % 5 === 0) P(x * 1.35, 3000 + R() * 4000, 0.06, 0.07 * (1 - x));
    }
  } },

  // ── voices ──
  laugh: { s: 1.25, g: 0.6, draw({ T, N }) {
    [0, 0.36, 0.72].forEach((t, i) => {
      const f = 142 - i * 12, a = 1 - i * 0.12;
      N({ t, d: 0.12, f0: 900, q: 0.8, a: 0.45 * a, e: 1 });
      T({ t: t + 0.055, d: 0.32, f0: f * 1.08, f1: f * 0.82, a, vib: 0.01, h: spectrum(f, 3600, formants([[440, 1, 130], [800, 0.55, 140], [2400, 0.1, 300]])), e: [0.03, 0.12] });
    });
  } },
  voice_ded: blip(108, 0.12, [[[500, 1, 140], [900, 0.6, 160], [2300, 0.12, 300]], [[430, 1, 120], [760, 0.6, 130], [2300, 0.1, 300]]], 0.92, 0.5),
  voice_sneg: blip(350, 0.1, [[[480, 1, 200], [1900, 0.22, 300], [2900, 0.1, 300]], [[720, 1, 220], [1300, 0.35, 260], [2900, 0.1, 300]]], 1.1, 0.34),
  voice_snowman: blip(178, 0.12, [[[380, 1, 120], [900, 0.8, 200], [2500, 0.12, 300]], [[650, 1, 150], [1150, 0.7, 200], [2500, 0.15, 300]]], 1.35, 0.44),
  voice_master: blip(232, 0.062, [[[300, 0.6, 90], [1050, 1, 170], [2350, 0.5, 260]], [[330, 0.6, 90], [1700, 0.8, 220], [2600, 0.5, 260]]], 1.04, 0.36),
  voice_hero: blip(288, 0.085, [[[620, 1, 200], [1500, 0.5, 300], [2900, 0.2, 350]], [[460, 1, 170], [2000, 0.45, 300], [3000, 0.2, 350]]], 1.12, 0.38),
};

/** Dialogue blip: a tiny sung vowel with a bend. Variants alternate vowels. */
function blip(f, d, vowels, bend, g) {
  return { s: d + 0.02, n: 4, g, draw({ T, N, i }) {
    T({ d, f0: f, f1: f * bend, h: spectrum(f, 4200, formants(vowels[i % vowels.length])), e: [0.008, d * 0.45] });
    if (i > 1) N({ d: 0.02, f0: 2600, a: 0.12, e: [0.001, 0.006] });
  } };
}

for (const [name, c] of Object.entries(CLIPS)) {
  INST[name] = { clip: true, n: c.n || 1, make(i) {
    const chans = [];
    for (let ch = 0; ch < (c.st ? 2 : 1); ch++) {
      const x = new Float32Array(Math.round(c.s * HI)), R = rng(name + i + '/' + ch);
      c.draw({ i, R, P: (...a) => ping(x, HI, ...a), N: o => noise(x, HI, R, o), T: o => tone(x, HI, o) });
      let px = 0, py = 0;                                    // remove DC / sub-sonics
      for (let j = 0; j < x.length; j++) { const y = x[j] - px + 0.995 * py; px = x[j]; py = y; x[j] = y; }
      const fade = 200;
      for (let j = 0; j < fade; j++) x[x.length - 1 - j] *= j / fade;
      chans.push(x);
    }
    return { sr: HI, chans, peak: c.g };
  } };
}

// ───────────────────────────── 4. Sound effects ─────────────────────────────
// Parts: [instrument or clip, midi note, start, length, velocity, pan]. Notes are written in G and
// follow the key of the current music. A clip with the same name needs no entry here.
// duck: lower the music by this factor for `for` seconds.  wet: reverb send.

const SFX = {
  flake: { wet: 0.4, parts: () => [['crystal', 86, 0, 0.5, 0.34], ['glock', 98, 0.015, 0.3, 0.1]] },
  star: { wet: 0.7, duck: 0.5, for: 2, parts: () => [
    ...[67, 71, 74, 79, 83, 86, 91].map((m, i) => ['harp', m, i * 0.055, 1.4, 0.3 + i * 0.03, i / 8 - 0.4]),
    ...[79, 83, 86, 91, 95].map((m, i) => ['glock', m, 0.3 + i * 0.09, 1.6, 0.34, 0.4 - i / 6]),
    ['crystal', 91, 0.76, 3, 0.4], ['crystal', 86, 0.76, 3, 0.26], ['choir', 67, 0.25, 1.4, 0.4], ['choir', 71, 0.25, 1.4, 0.34],
    ['choir', 74, 0.25, 1.4, 0.34], ['shine', 0, 0, 1, 0.5], ['glint', 0, 0.7, 1, 0.9]] },
  wave: { wet: 0.5, duck: 0.6, for: 2.2, parts: () => [['wave', 0, 0, 1, 1], ['choir', 67, 0.5, 1.2, 0.3], ['choir', 74, 0.5, 1.2, 0.3], ['choir', 79, 0.8, 1, 0.22]] },
  giftcatch: { wet: 0.25, parts: () => [['puff', 0, 0, 1, 0.8], ['pizz', 74, 0, 0.4, 0.45], ['glock', 86, 0.05, 0.8, 0.3], ['glock', 91, 0.11, 0.8, 0.28]] },
  gold: { wet: 0.4, parts: () => [['glock', 91, 0, 1, 0.38], ['glock', 98, 0.07, 1.2, 0.4], ['crystal', 95, 0.07, 1.4, 0.22], ['glint', 0, 0.06, 1, 0.8]] },
  giftopen: { wet: 0.35, parts: () => [['paper', 0, 0, 1, 1], ['pop', 0, 0.5, 1, 0.9], ['glint', 0, 0.54, 1, 0.9],
    ...[79, 83, 86, 91].map((m, i) => ['celesta', m, 0.54 + i * 0.06, 1, 0.4])] },
  snapin: { wet: 0.2, parts: () => [['thunk', 0, 0, 1, 1], ['celesta', 79, 0.05, 0.6, 0.36], ['celesta', 86, 0.12, 0.9, 0.4]] },
  wrong: { wet: 0.25, parts: () => [['clarinet', 66, 0, 0.13, 0.42], ['clarinet', 62, 0.17, 0.26, 0.4], ['pizz', 54, 0, 0.4, 0.5], ['pizz', 50, 0.17, 0.4, 0.5]] },
  right: { wet: 0.3, parts: () => [['celesta', 79, 0, 0.6, 0.45], ['celesta', 83, 0.08, 0.6, 0.45], ['celesta', 86, 0.16, 1, 0.5], ['glock', 91, 0.16, 1, 0.18]] },
  go: { wet: 0.35, parts: () => [...[67, 71, 74, 79].map(m => ['brass', m, 0, 0.26, 0.3]), ['glock', 91, 0, 1.2, 0.36], ['glock', 86, 0, 1, 0.26], ['sleigh', 0, 0, 1, 0.7], ['kick', 0, 0, 1, 0.5]] },
  ring: { wet: 0.5, parts: () => [['whoosh', 0, 0, 1, 0.45], ['crystal', 79, 0, 1.2, 0.34], ['crystal', 86, 0.04, 1.2, 0.3], ['glock', 91, 0.08, 1, 0.24]] },
  hang: { wet: 0.4, parts: () => [['glass', 0, 0, 1, 0.9], ['pizz', 79, 0, 0.3, 0.2]] },
  perfect: { wet: 0.5, duck: 0.7, for: 1.1, parts: () => [...[79, 83, 86, 91, 95, 98].map((m, i) => ['glock', m, i * 0.06, 1.4, 0.3, i / 5 - 0.5]),
    ...[67, 71, 74].map(m => ['violins', m, 0.25, 0.6, 0.3]), ['glint', 0, 0.3, 1, 0.9]] },
  portal: { wet: 0.8, duck: 0.6, for: 1.6, parts: () => [['wave', 0, 0, 1, 0.55],
    ...[67, 69, 71, 73, 74, 78, 79, 83, 85, 86, 90, 91].map((m, i) => ['harp', m, i * 0.075, 1.2, 0.34, Math.sin(i) * 0.6]),
    ['choir', 62, 0.1, 1.3, 0.34], ['choir', 69, 0.1, 1.3, 0.3], ['choir', 73, 0.3, 1.1, 0.28]] },
  teleport: { wet: 0.7, parts: () => [['shine', 0, 0, 1, 0.8], ['whoosh', 0, 0.15, 1, 0.5], ...[91, 86, 83, 79, 86, 91, 98].map((m, i) => ['celesta', m, i * 0.06, 0.8, 0.34, i / 4 - 0.7])] },
  firework: { wet: 0.5, parts: () => {
    const v = 0.8 + Math.random() * 0.4, p = (Math.random() - 0.5) * 0.5;
    return [['firewhistle', 0, 0, 1, 0.8, p], ['boom', 0, 0.92, 1, v * 0.8, p], ['crackle', 0, 1.1, 1, v, p], ['glint', 0, 1.15, 1, 0.5, p]];
  } },
  bells: { wet: 0.25 }, boom: { wet: 0.5 }, shake: { wet: 0.35 }, whoosh: { wet: 0.2 }, laugh: { wet: 0.25 }, bonk: { wet: 0.15 },
  firewhistle: { wet: 0.4 }, slide: { wet: 0.1 }, step: { wet: 0.04 }, tick: { wet: 0.2 }, pop: { wet: 0.12 }, jump: { wet: 0.1 }, land: { wet: 0.08 },
  fanfare: { wet: 0.55, duck: 0.35, for: 2.2, parts: () => [
    ...[0, 0.14, 0.28].flatMap(t => [62, 67, 71].map(m => ['brass', m, t, 0.1, 0.3])),
    ...[64, 67, 72].map(m => ['brass', m, 0.44, 0.24, 0.32]), ...[66, 69, 74].map(m => ['brass', m, 0.72, 0.2, 0.33]),
    ...[55, 62, 67, 71, 79].map(m => ['brass', m, 0.96, 0.95, 0.3]), ...[67, 74, 79].map(m => ['strings', m, 0.9, 1, 0.34]),
    ['timp', 43, 0, 0.3, 0.5], ['timp', 38, 0.44, 0.3, 0.5], ['timp', 38, 0.72, 0.3, 0.5], ['timp', 43, 0.96, 1.2, 0.8], ['crash', 0, 0.96, 1, 0.5],
    ...[91, 95, 98, 103].map((m, i) => ['glock', m, 0.98 + i * 0.07, 1.2, 0.26])] },
};
export const SFX_NAMES = ['click', 'hover', 'jump', 'land', 'step', 'slide', 'flake', 'star', 'wave', 'giftcatch', 'gold', 'bonk',
  'giftopen', 'roll', 'pop', 'snapin', 'wrong', 'right', 'tick', 'go', 'ring', 'whoosh', 'bells', 'hang', 'perfect', 'portal',
  'firework', 'firewhistle', 'boom', 'shake', 'fanfare', 'teleport', 'laugh'];
const VOICES = ['ded', 'sneg', 'snowman', 'master', 'hero'];
const MEMORY_NOTES = [72, 77, 79, 81];   // C5 F5 G5 A5

// ───────────────────────────── 5. Scores ─────────────────────────────

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pitchClass = s => (STEP[s[0]] + (s[1] === '#' ? 1 : s[1] === 'b' ? -1 : 0) + 12) % 12;
const midiOf = s => { const m = /^([A-G][#b]?)(\d)$/.exec(s); return 12 * (+m[2] + 1) + STEP[m[1][0]] + (m[1][1] === '#' ? 1 : m[1][1] === 'b' ? -1 : 0); };
const QUALITY = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], add9: [0, 4, 7, 14], 6: [0, 4, 7, 9], sus: [0, 5, 7] };

/** 'D7/F#' → { root, bass, tones (pitch classes) } */
function chordOf(name) {
  const [main, slash] = name.split('/'), [, r, q] = /^([A-G][#b]?)(.*)$/.exec(main), root = pitchClass(r);
  return { root, bass: slash ? pitchClass(slash) : root, tones: QUALITY[q].map(i => (root + i) % 12) };
}

/**
 * A score being written. Text notation: 'C5:1 E5 G5:.5 -:1 | C4+E4:2' = note:beats (length carries
 * over), '-' rest, '+' chord, '|' bar line (only checked). Chords: 'Em C D/F#,D7' = one per bar,
 * commas split a bar evenly.
 */
class Score {
  constructor(name, { bpm, bar, key = 0, human = 1, channels }) {
    Object.assign(this, { name, bpm, bar, key, human, channels, events: [], errors: [], beats: 0 });
  }
  add(ch, t, midi, dur, v = 1) {
    if (!this.channels[ch]) this.errors.push('no channel ' + ch);
    this.events.push({ ch, t, midi, dur, v });
  }
  /** Melody. oct / up transpose; legato scales note lengths. Notes on the bar start are leaned on. */
  line(ch, bar, text, { v = 1, oct = 0, up = 0, legato = 1, pickup = 0 } = {}) {
    let t = bar * this.bar - pickup, dur = 1;
    for (const tok of text.replace(/\|/g, ' | ').trim().split(/\s+/)) {
      if (tok === '|') { if (Math.abs(t / this.bar - Math.round(t / this.bar)) > 1e-6) this.errors.push(`${this.name}/${ch}: bar line at beat ${t}`); continue; }
      const [n, d] = tok.split(':');
      if (d) dur = +d;
      if (n !== '-') {
        const pos = ((t % this.bar) + this.bar) % this.bar, lean = pos === 0 ? 1.08 : pos % 1 ? 0.88 : 1;
        for (const one of n.split('+')) this.add(ch, t, midiOf(one) + 12 * oct + up, dur * legato, v * lean);
      }
      t += dur;
    }
    return this;
  }
  /** Walk a progression: fn(chord, startBeat, beats, barIndex). */
  chords(bar, prog, fn, up = 0) {
    prog.trim().split(/\s+/).filter(x => x !== '|').forEach((cell, i) => {
      const names = cell.split(','), len = this.bar / names.length;
      names.forEach((n, j) => {
        const c = chordOf(n), shift = p => (p + up + 24) % 12;
        fn({ root: shift(c.root), bass: shift(c.bass), tones: c.tones.map(shift) }, (bar + i) * this.bar + j * len, len, bar + i);
      });
    });
    return this;
  }
  /** Sustained chords: each tone goes to the octave nearest `center`, which leads the voices smoothly. */
  pad(ch, bar, prog, { center = 62, v = 0.5, up = 0, max = 4, legato = 1 } = {}) {
    return this.chords(bar, prog, (c, t, len) => c.tones.slice(0, max).forEach(p => this.add(ch, t, near(p, center), len * legato, v)), up);
  }
  /** Rhythm on chords. hits: [[beat, what, length, velocity]]; what = 'r' root, '5' fifth, 'o' octave, 'c' chord. */
  comp(ch, bar, prog, hits, { low = 38, center = 62, up = 0, v = 1 } = {}) {
    return this.chords(bar, prog, (c, t, len) => {
      const root = above(c.bass, low), fifth = above(c.tones[2], root);
      for (const [b, what, d, vel = 1] of hits) {
        if (b >= len) continue;
        if (what === 'c') c.tones.slice(0, 3).forEach(p => this.add(ch, t + b, near(p, center), d, vel * v));
        else this.add(ch, t + b, what === 'r' ? root : what === 'o' ? root + 12 : fifth > low + 14 ? fifth - 12 : fifth, d, vel * v);
      }
    }, up);
  }
  /** Broken chords: indexes into the stacked chord tones starting at `low`. */
  arp(ch, bar, prog, steps, step, { low = 60, v = 0.5, up = 0, dur = step } = {}) {
    return this.chords(bar, prog, (c, t, len) => {
      const n = c.tones.length, stack = c.tones.map(p => above(p, low)).sort((a, b) => a - b);
      for (let i = 0; i * step < len - 1e-6; i++) {
        const k = steps[i % steps.length];
        if (k !== null && k !== undefined) this.add(ch, t + i * step, stack[k % n] + 12 * (k / n | 0), dur, v * (i ? 0.88 : 1));
      }
    }, up);
  }
  /** Drum pattern, one character per `step`: '.' silent, '1'..'9' velocity. */
  drums(ch, bar, bars, pattern, step = 0.5, v = 1) {
    const p = pattern.replace(/[\s|]/g, '');
    for (let i = 0; i * step < bars * this.bar - 1e-6; i++) {
      const c = p[i % p.length];
      if (c !== '.') this.add(ch, bar * this.bar + i * step, 0, step, v * c / 9);
    }
    return this;
  }
  /** Close the loop at `bars`; pickups before bar 0 wrap to the end. */
  end(bars) {
    this.beats = bars * this.bar;
    for (const e of this.events) e.t = ((e.t % this.beats) + this.beats) % this.beats;
    this.events.sort((a, b) => a.t - b.t);
    return this;
  }
}
const near = (pc, center) => { const m = Math.floor(center / 12) * 12 + pc; return m - center > 6 ? m - 12 : center - m > 6 ? m + 12 : m; };
const above = (pc, low) => low + (((pc - low) % 12) + 12) % 12;

// Channels: instrument, gain, pan, reverb send. `layer` / `until` gate them in the adaptive score.
const SCORES = {
  // Original waltz in D: a music box alone, then the orchestra breathes in around it.
  title() {
    const s = new Score('title', { bpm: 126, bar: 3, key: 7, channels: {
      box: { inst: 'musicbox', g: 0.5, pan: 0.08, wet: 0.45 }, low: { inst: 'celesta', g: 0.24, pan: -0.25, wet: 0.35 },
      bass: { inst: 'bass', g: 0.42, wet: 0.1 }, harp: { inst: 'harp', g: 0.24, pan: -0.4, wet: 0.45 },
      str: { inst: 'strings', g: 0.3, pan: -0.1, wet: 0.4 }, vln: { inst: 'violins', g: 0.36, pan: -0.2, wet: 0.45 },
      flute: { inst: 'flute', g: 0.2, pan: 0.3, wet: 0.45 }, choir: { inst: 'choir', g: 0.06, wet: 0.6 },
      glock: { inst: 'glock', g: 0.16, pan: 0.45, wet: 0.6 }, sleigh: { inst: 'sleigh', g: 0.13, pan: 0.35, wet: 0.3 } } });
    const A1 = 'F#5:2 A5:1 | E5:2 A5:1 | D5:1 F#5 A5 | B5:2 A5:1 | A5 F#5 D5 | G5:2 F#5:1 | E5:3 | E5:1 F#5 G5';
    const A2 = 'F#5:2 A5:1 | E5:2 A5:1 | D5:1 F#5 A5 | D6:2 B5:1 | B5 G5 E5 | C#5 E5 G5 | F#5 E5 D5 | D5:3';
    const B = 'B5:2 D6:1 | C#6:2 B5:1 | A5:2 C#6:1 | B5:2 F#5:1 | G5 B5 D6 | D6 Bb5 G5 | A5:2 F#5:1 | E5 F#5 G5';
    const pA1 = 'D A/C# Bm7 G D Em7 A7 A7', pA2 = 'D A/C# Bm7 G Em7 A7 D D', pB = 'G A F#m Bm G Gm D/A A7';
    const waltz = [[1, 'c', 0.8, 0.8], [2, 'c', 0.8, 0.65]];
    [[A1, pA1], [A2, pA2], [B, pB], [A2, pA2]].forEach(([mel, prog], i) => {
      const a = i * 8, b = 32 + a;
      s.line('box', a, mel, { v: 0.85 }).comp('low', a, prog, waltz, { center: 66, v: 0.6 });
      s.comp('bass', a, prog, [[0, 'r', 2.4, i ? 0.7 : 0.45]]);
      if (i) s.pad('str', a, prog, { center: 61, v: i === 2 ? 0.62 : 0.5, max: 3 });
      if (i === 2) s.pad('choir', a, prog, { center: 66, v: 0.55, max: 3 }).arp('harp', a, prog, [0, 1, 2, 3, 4, 5], 0.5, { low: 55, v: 0.6 });
      if (i === 3) s.arp('glock', a, prog, [null, null, 3, null, 4, null], 0.5, { low: 74, v: 0.5 });
      // second time: strings sing the tune, music box sparkles above
      s.line('vln', b, mel, { v: 0.75, oct: i === 2 ? 0 : -1 }).line('box', b, mel, { v: 0.6, oct: i === 1 ? 1 : 0 });
      s.comp('bass', b, prog, [[0, 'r', 2, 0.9], [2, '5', 0.9, 0.4]]).comp('low', b, prog, waltz, { center: 66, v: 0.5 });
      s.pad('str', b, prog, { center: 59, v: 0.65 }).arp('harp', b, prog, [0, 2, 3, 4, 3, 2], 0.5, { low: 52, v: 0.65 });
      s.drums('sleigh', b, 8, '7..4.4', 0.5, 0.8);
      if (i >= 2) s.pad('choir', b, prog, { center: 66, v: 0.7, max: 3 });
      if (i !== 2) s.arp('glock', b, prog, [3, null, 4, null, 5, null], 0.5, { low: 74, v: i === 3 ? 0.6 : 0.4 });
    });
    s.line('flute', 40, 'A5:3 | C#6 | D6 | B5 | G5:2 B5:1 | A5:2 G5:1 | F#5:3 | F#5', { v: 0.6 });
    s.line('flute', 48, 'G5:3 | E5 | F#5 | D5 | B5 | Bb5 | A5 | C#5', { v: 0.6 });
    return s.end(64);
  },

  // The world map. Layer 0 is a frozen sugar-plum dance in E minor; every returned star thaws it towards G major.
  explore() {
    const s = new Score('explore', { bpm: 104, bar: 4, key: 0, channels: {
      cel: { inst: 'celesta', g: 0.42, pan: 0.15, wet: 0.6, until: 2 }, cold: { inst: 'air', g: 0.17, wet: 0.7, until: 3 },
      drip: { inst: 'harp', g: 0.17, pan: -0.35, wet: 0.65, until: 2 }, deep: { inst: 'clarinet', g: 0.14, pan: -0.3, wet: 0.5, until: 1 },
      bass: { inst: 'bass', g: 0.4, wet: 0.1, layer: 1 }, pizz: { inst: 'pizz', g: 0.3, pan: -0.25, wet: 0.3, layer: 1 },
      str: { inst: 'strings', g: 0.3, pan: -0.05, wet: 0.4, layer: 2 },
      sleigh: { inst: 'sleigh', g: 0.16, pan: 0.35, wet: 0.25, layer: 3 }, flute: { inst: 'flute', g: 0.25, pan: 0.12, wet: 0.35, layer: 3 },
      box: { inst: 'musicbox', g: 0.26, pan: 0.2, wet: 0.45, layer: 3 }, twirl: { inst: 'celesta', g: 0.15, pan: -0.4, wet: 0.5, layer: 3 },
      horn: { inst: 'horn', g: 0.26, pan: -0.3, wet: 0.45, layer: 4 }, kick: { inst: 'kick', g: 0.32, wet: 0.05, layer: 4 },
      brush: { inst: 'brush', g: 0.26, pan: 0.1, wet: 0.2, layer: 4 }, vln: { inst: 'violins', g: 0.3, pan: -0.2, wet: 0.4, layer: 5 },
      brass: { inst: 'brass', g: 0.16, pan: 0.25, wet: 0.4, layer: 5 }, choir: { inst: 'choir', g: 0.06, wet: 0.55, layer: 5 },
      timp: { inst: 'timp', g: 0.36, pan: 0.1, wet: 0.35, layer: 5 }, glock: { inst: 'glock', g: 0.15, pan: 0.4, wet: 0.5, layer: 5 } } });
    const pA = 'Em C G D/F# Em C Am7 B7', pA2 = 'Em C G D/F# C D7 G G', pB = 'C D Bm Em C A7/C# D B7';
    const form = [pA, pA2, pB, pA2];
    // layer 0: staccato celesta with the tell-tale chromatic neighbour notes
    const frozen = [
      'G5:.25 E5 G5:.5 F#5 D#5 E5:1 -:1 | E5:.25 C5 E5:.5 D5 B4 C5:1 -:1 | B5:.25 G5 B5:.5 A5 F#5 G5:1 -:1 | A5:.5 - F#5 - D5:1 -:1 |' +
      'G5:.25 E5 G5:.5 F#5 D#5 E5:1 -:1 | C6:.5 B5 C6 G5 E5:1 -:1 | E5:.5 C5 D5 B4 C5:1 -:1 | D#5:.5 F#5 A5 F#5 B5:1 -:1',
      'G5:.25 E5 G5:.5 F#5 D#5 E5:1 -:1 | E5:.25 C5 E5:.5 D5 B4 C5:1 -:1 | B5:.25 G5 B5:.5 A5 F#5 G5:1 -:1 | A5:.5 C6 A5 F#5 D5:1 -:1 |' +
      'E5:.5 G5 C6 G5 E5:1 -:1 | F#5:.5 A5 C6 A5 F#5:1 -:1 | G5:.25 D5 G5:.5 F#5 C#5 D5:1 -:1 | -:2 B5:.5 - G5 -',
      'G5:.5 G5 -:1 E5:.5 E5 -:1 | F#5:.5 F#5 -:1 D5:.5 D5 -:1 | F#5:.5 F#5 -:1 D5:.5 D5 -:1 | E5:.5 G5 B5 G5 E5:1 -:1 |' +
      'E6:.5 E6 -:1 C6:.5 C6 -:1 | C#6:.5 C#6 -:1 A5:.5 A5 -:1 | C6:.5 A5 F#5 A5 D5:1 -:1 | B5:.5 A5 F#5 D#5 B4:1 -:1'];
    const tune = [
      'B4:.5 E5 G5:1 F#5:.5 E5 G5:1 | E5:1.5 D5:.5 C5:1 E5 | D5:.5 G5 B5:1 A5:.5 G5 B5:1 | A5:3 -:1 |' +
      'B4:.5 E5 G5:1 F#5:.5 E5 G5:1 | C6:1 B5:.5 A5 G5:1 E5 | C5:.5 E5 A5:1 G5:.5 F#5 E5:1 | F#5:1.5 A5:.5 B5:2',
      'B4:.5 E5 G5:1 F#5:.5 E5 G5:1 | E5:1.5 D5:.5 C5:1 E5 | D5:.5 G5 B5:1 A5:.5 G5 B5:1 | A5:1 B5:.5 A5 F#5:1 D5 |' +
      'E5:.5 G5 C6:1 B5:.5 A5 G5:1 | F#5:.5 A5 D6:1 C6:.5 B5 A5:1 | G5:1.5 B5:.5 A5 G5 F#5 A5 | G5:3 -:1',
      'E5:2 G5:1 C6 | A5:2 F#5:1 A5 | B5:2 F#5:1 D5 | E5:3 -:1 | E5:1 G5 C6 E6 | E6:1.5 C#6:.5 A5:2 | D6:1.5 C6:.5 A5:1 F#5 | B5:3 -:1'];
    const counter = [
      'E4:2 G4 | G4:3 E4:1 | D4:2 G4 | F#4 A4 | B4 G4 | E4 G4 | A4 C5 | B4 A4',
      'E4:2 G4 | G4:3 E4:1 | D4:2 G4 | F#4 A4 | G4 E4 | A4 F#4 | B4 D5 | B4:1 A4 G4:2',
      'G4:4 | F#4 | F#4:2 D4 | G4 B4 | C5 G4 | A4 C#5 | D5 A4 | A4 F#4'];
    form.forEach((prog, i) => {
      const a = i * 8, k = i === 3 ? 1 : i, last = i === 3;
      s.line('cel', a, frozen[k], { v: 0.8 });
      s.pad('cold', a, prog, { center: 69, v: 0.5, max: 2, legato: 1.1 });
      s.arp('drip', a, prog, [0, null, null, null, 2, null, null, null], 0.5, { low: 64, v: 0.6, dur: 1.5 });
      s.comp('bass', a, prog, [[0, 'r', 1, 0.85], [2, '5', 1, 0.65]]).comp('pizz', a, prog, [[1, 'c', 0.4, 0.55], [3, 'c', 0.4, 0.5]], { center: 62 });
      s.pad('str', a, prog, { center: 60, v: 0.55 });
      s.drums('sleigh', a, 8, '8.5.8.55', 0.5, 0.8);
      s.line('flute', a, tune[k], { v: 0.8, legato: 0.92 }).line('box', a, tune[k], { v: 0.7, oct: last ? 1 : 0 });
      s.arp('twirl', a, prog, i === 2 ? [0, 1, 2, 3, 4, 3, 2, 1] : [null, 2, null, 3, null, 4, null, 3], 0.5, { low: 67, v: 0.6 });
      s.line('horn', a, counter[k], { v: 0.7, legato: 0.95 });
      s.drums('kick', a, 8, '8...7... | 8..57...', 0.5).drums('brush', a, 8, '..7...7. | ..7...74', 0.5);
      s.line('vln', a, tune[k], { v: 0.8, oct: i === 2 ? 0 : -1 }).pad('choir', a, prog, { center: 67, v: 0.6, max: 3 });
      s.comp('brass', a, prog, i === 2 ? [[0, 'c', 3.5, 0.6]] : [[0, 'c', 0.7, 0.75], [2.5, 'c', 0.4, 0.6]], { center: 60 });
      s.comp('timp', a, prog, [[0, 'r', 1, 0.7]], { low: 40 }).line('glock', a, tune[k], { v: 0.6, oct: 1 });
    });
    // bass clarinet: the descending chromatic sigh that leads into each half-cadence
    [7, 15, 23, 31].forEach(b => s.line('deep', b, 'E4:.5 D4 C#4 C4 | B3:2.5', { pickup: 2, v: 0.8 }));
    s.line('timp', 15, '-:3 D3:.25 D3 D3 D3', { v: 0.5 }).line('timp', 31, '-:3 D3:.25 D3 D3 D3', { v: 0.55 });
    return s.end(32);
  },

  // J. L. Pierpont, "Jingle Bells" (1857): chorus – verse – big chorus.
  catch() {
    const s = new Score('catch', { bpm: 160, bar: 4, key: 0, human: 0.6, channels: {
      bell: { inst: 'glock', g: 0.34, pan: 0.15, wet: 0.35 }, cel: { inst: 'celesta', g: 0.26, pan: -0.15, wet: 0.3 },
      vln: { inst: 'violins', g: 0.3, pan: -0.2, wet: 0.3 }, clar: { inst: 'clarinet', g: 0.24, pan: 0.2, wet: 0.25 },
      str: { inst: 'strings', g: 0.24, wet: 0.35 }, bass: { inst: 'bass', g: 0.5, wet: 0.05 }, pizz: { inst: 'pizz', g: 0.34, pan: -0.3, wet: 0.2 },
      brass: { inst: 'brass', g: 0.2, pan: 0.25, wet: 0.3 }, kick: { inst: 'kick', g: 0.42 }, brush: { inst: 'brush', g: 0.36, pan: 0.08, wet: 0.12 },
      snare: { inst: 'snare', g: 0.2, wet: 0.2 }, sleigh: { inst: 'sleigh', g: 0.26, pan: 0.3, wet: 0.15 }, crash: { inst: 'crash', g: 0.16, wet: 0.3 } } });
    const hook = 'B4:1 B4 B4:2 | B4:1 B4 B4:2 | B4:1 D5 G4:1.5 A4:.5 | B4:4 | C5:1 C5 C5:1.5 C5:.5 | C5:1 B4 B4 B4:.5 B4 |';
    const chorus = hook + 'B4:1 A4 A4 B4 | A4:2 D5 |' + hook + 'D5:1 D5 C5 A4 | G4:4';
    const verse = 'D4:1 B4 A4 G4 | D4:3 D4:.5 D4 | D4:1 B4 A4 G4 | E4:4 | E4:1 C5 B4 A4 | F#4:4 | D5:1 D5 C5 A4 | B4:4 |' +
      'D4:1 B4 A4 G4 | D4:4 | D4:1 B4 A4 G4 | E4:3 E4:1 | E4 C5 B4 A4 | D5 D5 D5 D5 | E5 D5 C5 A4 | G4:2 D5';
    const pC = 'G G G G C G A7 D7 G G G G C G D7 G', pV = 'G G G C Am D7 D7 G G G G C Am D7 D7 G';
    const oom = [[0, 'r', 0.8, 1], [2, '5', 0.8, 0.85]], pah = [[1, 'c', 0.35, 0.8], [3, 'c', 0.35, 0.75]];
    const drive = [[0, 'r', 0.5, 1], [1, 'r', 0.4, 0.55], [2, '5', 0.5, 0.9], [3, 'r', 0.4, 0.55], [3.5, '5', 0.4, 0.5]];
    // chorus
    s.line('bell', 0, chorus, { v: 0.9, oct: 1 }).line('cel', 0, chorus, { v: 0.8, oct: 1 }).line('vln', 0, chorus, { v: 0.6, legato: 0.8 });
    s.comp('bass', 0, pC, drive).comp('pizz', 0, pC, pah, { center: 64 }).pad('str', 0, pC, { center: 59, v: 0.4, max: 3 });
    // verse: lighter, clarinet and pizzicato
    s.line('clar', 16, verse, { v: 0.85, legato: 0.88 }).line('cel', 16, verse, { v: 0.75, oct: 1 });
    s.comp('bass', 16, pV, oom).comp('pizz', 16, pV, pah, { center: 64, v: 0.9 }).pad('str', 24, 'G G G C Am D7 D7 G', { center: 62, v: 0.5, max: 3 });
    // big chorus
    s.line('bell', 32, chorus, { v: 1, oct: 1 }).line('vln', 32, chorus, { v: 0.85, oct: 1, legato: 0.85 }).line('cel', 32, chorus, { v: 0.6, oct: 1 });
    s.comp('bass', 32, pC, drive).pad('str', 32, pC, { center: 60, v: 0.55 }).comp('pizz', 32, pC, pah, { center: 64, v: 0.8 });
    s.comp('brass', 32, pC, [[0, 'c', 0.35, 0.8], [1.5, 'c', 0.3, 0.6], [2.5, 'c', 0.35, 0.65]], { center: 62 });
    s.drums('sleigh', 0, 48, '9464 8464', 0.5, 0.9);
    s.drums('kick', 0, 16, '9...8..4', 0.5).drums('kick', 16, 16, '8...7...', 0.5, 0.8).drums('kick', 32, 16, '9..48.4.', 0.5);
    s.drums('brush', 0, 48, '..8...8.', 0.5).drums('snare', 32, 16, '..8...83', 0.5).drums('snare', 15, 1, '....5678', 0.5).drums('snare', 31, 1, '..445678', 0.5);
    s.drums('crash', 0, 1, '8.......', 0.5).drums('crash', 32, 1, '9.......', 0.5).drums('crash', 40, 1, '7.......', 0.5);
    return s.end(48);
  },

  // Memory game: only air, so that the four crystal notes stay clear. Every chord contains or agrees with C F G A.
  melody() {
    const s = new Score('melody', { bpm: 60, bar: 8, key: -2, channels: {
      air: { inst: 'air', g: 0.2, wet: 0.7 }, choir: { inst: 'choir', g: 0.03, wet: 0.8 }, low: { inst: 'strings', g: 0.09, wet: 0.5 } } });
    const prog = 'Fadd9 Dm7 Bbmaj7 Fadd9/C';
    s.pad('air', 0, prog, { center: 60, v: 0.6, legato: 1.05 }).pad('choir', 0, prog, { center: 57, v: 0.6, max: 3 });
    s.comp('low', 0, prog, [[0, 'r', 7.8, 0.8]], { low: 41 });
    return s.end(4);
  },

  // M. Leontovych, "Shchedryk" (1916), G minor, 3/4. Quiet flight → climb → open sky.
  flight() {
    const s = new Score('flight', { bpm: 186, bar: 3, key: 3, human: 0.5, channels: {
      cel: { inst: 'celesta', g: 0.34, pan: 0.2, wet: 0.4 }, bell: { inst: 'glock', g: 0.22, pan: 0.35, wet: 0.45 },
      spic: { inst: 'spic', g: 0.5, pan: -0.25, wet: 0.3 }, vln: { inst: 'violins', g: 0.34, pan: -0.15, wet: 0.4 },
      str: { inst: 'strings', g: 0.27, wet: 0.4 }, bass: { inst: 'bass', g: 0.44, wet: 0.08 }, cello: { inst: 'spic', g: 0.5, pan: 0.2, wet: 0.25 },
      brass: { inst: 'brass', g: 0.26, pan: 0.2, wet: 0.4 }, horn: { inst: 'horn', g: 0.3, pan: -0.25, wet: 0.45 }, choir: { inst: 'choir', g: 0.06, wet: 0.6 },
      taiko: { inst: 'taiko', g: 0.34, wet: 0.25 }, snare: { inst: 'snare', g: 0.14, pan: 0.1, wet: 0.25 }, timp: { inst: 'timp', g: 0.4, wet: 0.35 },
      sleigh: { inst: 'sleigh', g: 0.14, pan: 0.4, wet: 0.2 }, crash: { inst: 'crash', g: 0.2, wet: 0.4 }, swell: { inst: 'swell', g: 0.22, wet: 0.4 } } });
    const cell = 'Bb4:1 A4:.5 Bb4 G4:1 |', four = cell.repeat(4), hi = 'D5:1 C5:.5 D5 Bb4:1 |'.repeat(4);
    const peal = 'G5:1 G5:.5 G5 F5 Eb5 | D5:1 D5:.5 D5 C5 Bb4 | C5:1 C5:.5 C5 D5 C5 | G4:1 G4:.5 G4 G4:1 |';
    const climb = 'D4:.5 E4 F#4 G4 A4 Bb4 | C5:1 D5:.5 C5 Bb4:1 |';
    const fall = 'Gm Gm/F Eb Gm/D', pPeal = 'Cm Gm Cm Gm', pSky = 'Eb F Gm Gm/Bb Eb F D7 D7';
    const gallop = [[0, 'r', 0.5, 1], [1, 'r', 0.3, 0.6], [1.5, 'r', 0.3, 0.6], [2, '5', 0.4, 0.8]];
    // 0–7: the four-note cell, already moving
    s.line('cel', 0, four + four, { v: 0.8, oct: 1 }).line('spic', 0, four + four, { v: 0.6 });
    s.comp('cello', 0, 'Gm Gm Gm Gm', gallop, { low: 43, v: 0.45 }).comp('cello', 4, fall, gallop, { low: 43, v: 0.6 });
    s.comp('bass', 4, fall, [[0, 'r', 2, 0.8]]).drums('sleigh', 0, 16, '7.4.4.', 0.5, 0.8).drums('taiko', 4, 4, '6.....', 0.5);
    // 8–15: bells answer a third above
    s.line('spic', 8, four + four, { v: 0.75 }).line('cel', 8, hi + hi, { v: 0.8, oct: 1 }).line('bell', 12, hi, { v: 0.6, oct: 1 });
    s.comp('cello', 8, fall + ' ' + fall, gallop, { low: 43, v: 0.75 }).comp('bass', 8, fall + ' ' + fall, [[0, 'r', 2, 0.9]]);
    s.pad('str', 8, fall + ' ' + fall, { center: 60, v: 0.5, max: 3 }).drums('taiko', 8, 8, '7..4..', 0.5).drums('snare', 12, 4, '5.4456', 0.5, 0.7);
    s.drums('swell', 15, 1, '..8...', 0.5);
    // 16–23: "Oh, how they pound" — tune in the violins, cell underneath
    s.line('vln', 16, peal + peal, { v: 0.85, legato: 0.9 }).line('bell', 16, peal + peal, { v: 0.75, oct: 1 }).line('spic', 16, four + four, { v: 0.7 });
    s.comp('cello', 16, pPeal + ' ' + pPeal, gallop, { low: 43, v: 0.85 }).comp('bass', 16, pPeal + ' ' + pPeal, [[0, 'r', 1.8, 1], [2, '5', 0.8, 0.6]]);
    s.pad('horn', 16, pPeal + ' ' + pPeal, { center: 57, v: 0.6, max: 3 }).drums('taiko', 16, 8, '9..5.4', 0.5).drums('snare', 16, 8, '6.4463', 0.5).drums('crash', 16, 1, '9.....', 0.5);
    // 24–31: climbing over a D pedal
    for (let i = 0; i < 4; i++) {
      const b = 24 + i * 2, v = 0.6 + i * 0.12;
      s.line('vln', b, climb, { v }).line('horn', b, climb, { v: v * 0.8, oct: -1 }).line('cel', b, climb, { v, oct: 1 });
      if (i > 1) s.line('brass', b, climb, { v: v * 0.8 });
      s.comp('cello', b, 'D7 Gm/D', gallop, { low: 43, v }).comp('bass', b, 'D7 Gm/D', [[0, 'r', 1, v], [1, 'r', 1, v * 0.7], [2, 'r', 1, v * 0.7]]);
      s.pad('str', b, 'D7 Gm/D', { center: 60, v: v * 0.7, max: 3 }).drums('taiko', b, 2, i > 1 ? '8.5.5.' : '7.....', 0.5).drums('snare', b, 2, '445556', 0.5, v);
    }
    s.line('timp', 30, 'D3:.5 D3 D3 D3 D3 D3 | D3 D3 D3 D3 D3 D3', { v: 0.6 }).drums('swell', 31, 1, '..9...', 0.5);
    // 32–63: open sky — the cell in the bells while horns and choir soar
    const sky = 'G4:3 | A4 | Bb4:2 C5:1 | D5:3 | Eb5:2 D5:1 | C5:2 A4:1 | F#4:3 | A4';
    const sky2 = 'G4:3 | A4 | Bb4:2 C5:1 | D5:3 | G5:2 F5:1 | F5:2 C5:1 | D5:3 | D5:2 C5:1';
    const cellSky = cell.repeat(6) + 'A4:1 G4:.5 A4 F#4:1 |'.repeat(2);
    [32, 40, 48, 56].forEach((b, i) => {
      const big = i !== 2, v = i === 2 ? 0.65 : 0.9;
      s.line('spic', b, cellSky, { v: 0.8, oct: i === 3 ? 1 : 0 }).line('cel', b, cellSky, { v: 0.75, oct: 1 });
      if (big) s.line('bell', b, cellSky, { v: 0.65, oct: 1 });
      s.line(i === 2 ? 'vln' : 'horn', b, i % 2 ? sky2 : sky, { v }).pad('str', b, pSky, { center: 60, v: big ? 0.65 : 0.5, max: 3 });
      if (big) s.pad('choir', b, pSky, { center: 65, v: 0.65, max: 3 });
      if (i % 2) s.line('brass', b, sky2, { v: 0.75 }).line('vln', b, sky2, { v: 0.7, oct: i === 3 ? 1 : 0 });
      s.comp('cello', b, pSky, gallop, { low: 43, v: 0.85 }).comp('bass', b, pSky, [[0, 'r', 1.8, 1], [2, '5', 0.8, 0.65]]);
      s.drums('taiko', b, 8, big ? '9..5.5' : '7.....', 0.5).drums('snare', b, 8, big ? '6.4464' : '3.3333', 0.5).drums('sleigh', b, 8, '8.5.5.', 0.5);
      if (big) s.comp('timp', b, pSky, [[0, 'r', 1.5, 0.7]], { low: 41 }).drums('crash', b, 1, '9.....', 0.5);
    });
    s.drums('swell', 55, 1, '..8...', 0.5);
    return s.end(64);
  },

  // L. Bekman, «В лесу родилась ёлочка» (1905), in F: three verses by the fire.
  tree() {
    const s = new Score('tree', { bpm: 108, bar: 4, key: -2, channels: {
      box: { inst: 'musicbox', g: 0.44, pan: 0.1, wet: 0.4 }, flute: { inst: 'flute', g: 0.32, pan: 0.15, wet: 0.35 }, clar: { inst: 'clarinet', g: 0.2, pan: -0.25, wet: 0.35 },
      harp: { inst: 'harp', g: 0.28, pan: -0.35, wet: 0.35 }, pizz: { inst: 'pizz', g: 0.32, pan: -0.2, wet: 0.25 }, bass: { inst: 'bass', g: 0.44, wet: 0.08 },
      str: { inst: 'strings', g: 0.33, wet: 0.4 }, vln: { inst: 'violins', g: 0.36, pan: -0.15, wet: 0.4 }, choir: { inst: 'choir', g: 0.05, wet: 0.55 },
      glock: { inst: 'glock', g: 0.18, pan: 0.35, wet: 0.45 }, sleigh: { inst: 'sleigh', g: 0.17, pan: 0.35, wet: 0.2 }, brush: { inst: 'brush', g: 0.2, wet: 0.15 } } });
    const tune = 'C4:1 | A4 A4 G4 A4 | F4 C4 C4 C4 | A4 A4 Bb4 G4 | C5:3 C4:1 | D4 D4 Bb4 Bb4 | A4 G4 F4 C4 | A4 A4 G4 A4 | F4:3';
    const third = 'F4:2 E4 | C4:3 -:1 | F4:2 E4 | E4:3 -:1 | D4:2 F4 | C4:2 D4 | F4 E4 | C4:3';           // inner voice
    const prog = 'F F F,C7 C Bb F F,C7 F', rich = 'F Dm F,C7 C7/E Bb F/A,Dm Gm7,C7 F';
    const oom = [[0, 'r', 1, 0.8], [2, '5', 1, 0.6]], pah = [[1, 'c', 0.4, 0.6], [3, 'c', 0.4, 0.55]], half = [[0, 'r', 1, 0.85]];
    const flow = [0, 1, 2, 3, 4, 3, 2, 1];
    s.arp('harp', 0, 'F Bb F C7', flow, 0.5, { low: 53, v: 0.6 }).line('box', 0, 'C6:1 A5 F5:2 | D6:1 Bb5 F5:2 | A5:1 G5 F5 E5 | G5:2 -', { v: 0.65 });
    s.pad('str', 2, 'F C7', { center: 60, v: 0.4, max: 3 }).comp('bass', 0, 'F Bb F C7', half, { v: 0.6 });
    // 1: music box and harp
    s.line('box', 4, tune, { pickup: 1, oct: 1, v: 0.9 }).arp('harp', 4, prog, flow, 0.5, { low: 53, v: 0.65 }).comp('bass', 4, prog, half);
    s.pad('str', 8, 'Bb F F,C7 F', { center: 60, v: 0.45, max: 3 });
    // 2: flute, pizzicato
    s.line('flute', 12, tune, { pickup: 1, oct: 1, v: 0.75, legato: 0.92 }).line('clar', 12, third, { v: 0.7 }).comp('bass', 12, prog, oom).comp('pizz', 12, prog, pah, { center: 62 });
    s.pad('str', 12, prog, { center: 58, v: 0.45, max: 3 }).drums('sleigh', 12, 8, '7.4.6.4.', 0.5, 0.7).arp('glock', 12, prog, [null, null, null, null, null, null, 3, 4], 0.5, { low: 72, v: 0.5 });
    // bridge
    s.line('box', 20, 'F5:1 G5 A5 Bb5 | C6 A5 C6:2 | D6:1 C6 Bb5 A5 | G5:2 -', { v: 0.75 }).arp('harp', 20, 'Bb F/A Gm7 C7', flow, 0.5, { low: 53, v: 0.7 });
    s.pad('str', 20, 'Bb F/A Gm7 C7', { center: 60, v: 0.6 }).comp('bass', 20, 'Bb F/A Gm7 C7', oom).drums('sleigh', 20, 4, '6...5...', 0.5, 0.7);
    // 3: everyone around the tree
    s.line('vln', 24, tune, { pickup: 1, v: 0.85 }).line('box', 24, tune, { pickup: 1, oct: 1, v: 0.85 }).line('flute', 24, tune, { pickup: 1, oct: 1, v: 0.5 }).line('glock', 24, tune, { pickup: 1, oct: 1, v: 0.6 });
    s.pad('str', 24, rich, { center: 58, v: 0.6 }).pad('choir', 24, rich, { center: 65, v: 0.7, max: 3 }).comp('bass', 24, rich, oom, { v: 1.1 }).comp('pizz', 24, rich, pah, { center: 62, v: 0.8 });
    s.arp('harp', 24, rich, flow, 0.5, { low: 53, v: 0.6 }).drums('sleigh', 24, 8, '8.5.7.55', 0.5, 0.8).drums('brush', 24, 8, '..6...6.', 0.5);
    return s.end(32);
  },

  // "We Wish You a Merry Christmas" (traditional), 3/4: G major, then up a tone to A.
  finale() {
    const s = new Score('finale', { bpm: 140, bar: 3, key: 0, human: 0.7, channels: {
      brass: { inst: 'brass', g: 0.28, pan: 0.12, wet: 0.4 }, horn: { inst: 'horn', g: 0.26, pan: -0.3, wet: 0.45 }, vln: { inst: 'violins', g: 0.3, pan: -0.2, wet: 0.4 },
      str: { inst: 'strings', g: 0.27, wet: 0.4 }, choir: { inst: 'choir', g: 0, wet: 0.6 }, bell: { inst: 'glock', g: 0.26, pan: 0.3, wet: 0.45 },
      cel: { inst: 'celesta', g: 0.24, pan: -0.3, wet: 0.4 }, flute: { inst: 'flute', g: 0.2, pan: 0.25, wet: 0.4 }, bass: { inst: 'bass', g: 0.46, wet: 0.1 }, cello: { inst: 'spic', g: 0.34, pan: 0.2, wet: 0.3 },
      timp: { inst: 'timp', g: 0.46, wet: 0.35 }, snare: { inst: 'snare', g: 0.16, pan: 0.1, wet: 0.25 }, kick: { inst: 'kick', g: 0.34 },
      sleigh: { inst: 'sleigh', g: 0.2, pan: 0.35, wet: 0.2 }, crash: { inst: 'crash', g: 0.24, wet: 0.4 }, swell: { inst: 'swell', g: 0.24, wet: 0.4 } } });
    const wish = 'D4:1 | G4 G4:.5 A4 G4 F#4 | E4:1 E4 E4 | A4 A4:.5 B4 A4 G4 | F#4:1 D4 D4 | B4 B4:.5 C5 B4 A4 | G4:1 E4 D4:.5 D4 | E4:1 A4 F#4 | G4:2';
    const good = 'D4:1 | G4 G4 G4 | F#4:2 F#4:1 | G4 F#4 E4 | D4:2 A4:1 | B4 A4 G4 | D5 D4 D4:.5 D4 | E4:1 A4 F#4 | G4:2';
    const pW = 'G C A7 D B7 Em C,D7,D7 G', pG = 'G D A7 D G G C,D7,D7 G';
    const descant = 'B5:3 | G5 | C#6 | A5 | D#6 | B5 | C6:1 A5 D6 | B5:3';
    const oom = [[0, 'r', 1, 1], [1, '5', 0.5, 0.5], [2, '5', 0.5, 0.5]], pah = [[1, 'c', 0.5, 0.7], [2, 'c', 0.5, 0.65]];
    [[wish, pW, 0], [good, pG, 0], [wish, pW, 0], [wish, pW, 2], [good, pG, 2], [wish, pW, 2]].forEach(([mel, prog, up], i) => {
      const b = i * 8, soft = i === 1 || i === 4, top = i === 5;
      const o = { pickup: 1, up };
      if (soft) {
        s.line('flute', b, mel, { ...o, oct: 1, v: 0.75 }).line('cel', b, mel, { ...o, oct: 1, v: 0.8 }).line('vln', b, mel, { ...o, v: 0.75 }).line('horn', b, mel, { ...o, oct: -1, v: 0.5 });
        s.arp('cel', b, prog, [2, 3, 4, 5, 4, 3], 0.5, { low: 67, v: 0.3, up });
      } else {
        s.line('brass', b, mel, { ...o, v: 0.85, legato: 0.88 }).line('vln', b, mel, { ...o, oct: 1, v: 0.8 }).line('bell', b, mel, { ...o, oct: 1, v: 0.8 }).line('horn', b, mel, { ...o, oct: -1, v: 0.6 });
        s.comp('cello', b, prog, [[0, 'r', 0.4, 0.9], [1, 'c', 0.3, 0.6], [1.5, 'c', 0.3, 0.45], [2, 'c', 0.3, 0.6]], { low: 45, center: 57, up });
      }
      if (i === 2 || top) s.line('flute', b, descant, { v: 0.6, up });
      s.pad('choir', b, prog, { center: 66, v: soft ? 0.55 : 0.75, max: 3, up }).pad('str', b, prog, { center: 59, v: soft ? 0.5 : 0.6, max: 3, up });
      s.comp('bass', b, prog, oom, { up }).comp('timp', b, prog, soft ? [[0, 'r', 1, 0.4]] : [[0, 'r', 1, 0.85]], { low: 41, up });
      s.drums('sleigh', b, 8, '8.6.64', 0.5, soft ? 0.7 : 1).drums('kick', b, 8, '9.....', 0.5, soft ? 0.6 : 1).drums('snare', b, 8, soft ? '..3.3.' : '..6.65', 0.5);
      if (!soft) s.drums('crash', b, 1, top ? '9.....' : '7.....', 0.5);
      s.drums('swell', b + 7, 1, '..6...', 0.5, i % 3 === 1 || i === 2 ? 1 : 0.6);
    });
    s.line('timp', 23, '-:1 E3:.5 E3 E3 E3', { v: 0.7 }).line('timp', 47, '-:1 D3:.5 D3 D3 D3', { v: 0.7 });
    s.pad('horn', 23, 'G,G,E7', { center: 56, v: 0.4 }).pad('horn', 47, 'A,A,D7', { center: 56, v: 0.4 });
    return s.end(48);
  },
};
export const TRACK_NAMES = Object.keys(SCORES);
const TRIM = { title: 1, explore: 1, catch: 1, melody: 1, flight: 1, tree: 1, finale: 1 };

// ───────────────────────────── 6. Engine ─────────────────────────────

const AHEAD = 0.25, TICK = 50, MAX_VOICES = 40, FADE = 1;

/** The whole synth on any BaseAudioContext. With `live: false` it renders on demand and is ticked by hand. */
export class Engine {
  constructor(ctx, { live = true, output = ctx.destination } = {}) {
    this.ctx = ctx; this.live = live;
    this.cache = new Map(); this.queue = []; this.voices = new Set();
    this.scores = {}; this.track = null; this.layer = 0;
    this.stats = { peakVoices: 0, stolen: 0, skipped: 0, renders: 0, slowest: ['', 0], bytes: 0 };

    // music / effects → glue compressor → soft ceiling → volume → speakers;  hall reverb in parallel
    const G = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
    this.volume = G(1); this.mute = G(1);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -9; comp.knee.value = 6; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.18;
    const drive = G(0.38), ceiling = ctx.createWaveShaper();   // ±2 of head-room mapped to the curve, never above 0.95
    ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * 2, a = Math.abs(x), knee = 0.7;
      return Math.sign(x) * (a < knee ? a : knee + 0.25 * Math.tanh((a - knee) / 0.25));
    });
    this.master = G(1);
    this.master.connect(comp); comp.connect(drive); drive.connect(ceiling);
    ceiling.connect(this.volume); this.volume.connect(this.mute); this.mute.connect(output);

    this.hall = ctx.createConvolver(); this.hall.normalize = false; this.hall.buffer = this.impulse(live && navigator.hardwareConcurrency <= 4 ? 1.7 : 2.3);
    this.hall.connect(this.master);
    this.musicDry = G(1); this.musicDry.connect(this.master); this.musicWet = G(1); this.musicWet.connect(this.hall);
    this.sfxDry = G(1); this.sfxDry.connect(this.master); this.sfxWet = G(1); this.sfxWet.connect(this.hall);
  }

  /** Concert hall: a few early reflections, then noise whose highs die first. */
  impulse(secs) {
    const sr = this.ctx.sampleRate, n = Math.round(secs * sr), buf = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const x = buf.getChannelData(c), R = rng('hall' + c), pre = Math.round(0.018 * sr), k = Math.exp(-6.2 / n);
      let lp = 0, hp = 0, env = 1, energy = 0;
      for (let i = pre; i < n; i++) {
        const damp = 0.62 - 0.5 * Math.min(1, (i - pre) / (n * 0.7));
        lp += (R() * 2 - 1 - lp) * damp; hp += (lp - hp) * 0.02;
        x[i] = (lp - hp) * env * Math.min(1, (i - pre) / (0.03 * sr) + 0.15); env *= k;
      }
      for (let e = 0; e < 9; e++) x[Math.round((0.011 + 0.07 * R()) * sr)] += (R() < 0.5 ? -1 : 1) * (0.9 - e * 0.07);
      for (let i = 0; i < n; i++) energy += x[i] * x[i];
      const g = 0.9 / Math.sqrt(energy);
      for (let i = 0; i < n; i++) x[i] *= i > n - 500 ? g * (n - i) / 500 : g;
    }
    return buf;
  }

  // ── rendered notes ──

  keyFor(name, midi) {
    const def = INST[name], src = def.use || name, base = INST[src];
    if (base.clip) return [src, Math.random() * base.n | 0];
    return [src, base.grid ? Math.round(midi / base.grid) * base.grid : Math.round(midi)];
  }
  has(src, key) { return this.cache.has(src + ':' + key); }
  buffer(src, key) {
    const id = src + ':' + key;
    let hit = this.cache.get(id);
    if (hit) return hit;
    const t0 = performance.now(), d = INST[src].make(key, rng(id)), n = d.chans[0].length;
    let peak = 1e-9, sum = 0;
    for (const x of d.chans) for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; sum += a * a; }
    const g = d.rms ? Math.min(d.rms / Math.sqrt(sum / n / d.chans.length), 0.9 / peak) : d.peak / peak;
    const audio = this.ctx.createBuffer(d.chans.length, n, d.sr);
    d.chans.forEach((x, c) => { const out = audio.getChannelData(c); for (let i = 0; i < n; i++) out[i] = x[i] * g || 0; });
    hit = { audio, loop: d.loop };
    this.cache.set(id, hit);
    const ms = performance.now() - t0, st = this.stats;
    st.renders++; st.bytes += n * 4 * d.chans.length; if (ms > st.slowest[1]) st.slowest = [id, ms];
    return hit;
  }
  /** Ask for a note to be rendered in the background. */
  want(src, key, urgent) { if (!this.has(src, key)) this.queue[urgent ? 'unshift' : 'push']([src, key]); }
  wantAll(name) { const b = INST[name]; for (let i = 0; i < b.n; i++) this.want(name, i); }
  /** Background rendering in slices of a few milliseconds. */
  work() {
    if (this.working || !this.live) return;
    this.working = true;
    const slice = () => {
      const end = performance.now() + 5;
      do {
        const job = this.queue.shift();
        if (!job) { this.working = false; return; }
        try { this.buffer(...job); } catch { /* a single failed note must not stop the music */ }
      } while (performance.now() < end);
      setTimeout(slice, 8);
    };
    setTimeout(slice, 0);
  }

  // ── voices ──

  /** Play one note into `out`. Returns the voice, or null when it had to be skipped. */
  play(name, midi, t, dur, v, out, { rate = 1, music = null, done } = {}) {
    const ctx = this.ctx, def = INST[name], [src, key] = this.keyFor(name, midi);
    if (music && this.live && !this.has(src, key)) {
      if (performance.now() > this.renderUntil) { this.stats.skipped++; this.want(src, key, true); this.work(); return null; }
    }
    if (this.voices.size >= MAX_VOICES) this.steal(t);
    const { audio, loop } = this.buffer(src, key);
    const node = ctx.createBufferSource(), g = ctx.createGain();
    node.buffer = audio;
    const speed = rate * (INST[src].clip ? 1 : 2 ** ((midi - key) / 12));
    node.playbackRate.value = clamp(speed, 0.1, 8);
    const p = g.gain;
    let end;
    if (def.short) {                                         // short bow stroke
      p.setValueAtTime(0, t); p.linearRampToValueAtTime(v, t + 0.012); p.setTargetAtTime(0, t + 0.03, def.short); end = t + 0.03 + def.short * 6;
    } else if (loop) {                                       // sustained
      const a = Math.min(def.a, Math.max(0.03, dur * 0.6)), hold = Math.max(t + a, t + dur);
      p.setValueAtTime(0, t); p.linearRampToValueAtTime(v, t + a); p.setValueAtTime(v, hold); p.linearRampToValueAtTime(0, hold + def.r); end = hold + def.r;
    } else {                                                 // struck or one-shot
      p.setValueAtTime(v, t);
      const natural = audio.duration / speed;
      end = t + natural;
      if (def.ring && !(music === null)) {
        const cut = Math.max(dur * 1.6, def.ring * 0.62);    // let bells ring, but not for ever
        if (cut + def.r < natural) { p.setValueAtTime(v, t + cut); p.linearRampToValueAtTime(0, t + cut + def.r); end = t + cut + def.r; }
      }
    }
    if (loop) { node.loop = true; node.loopStart = loop[0]; node.loopEnd = loop[1]; }
    node.connect(g); g.connect(out);
    node.start(t, loop && name !== 'brass' && name !== 'horn' ? Math.random() * 0.4 : 0);
    node.stop(end + 0.02);
    const voice = { node, g, t, end, music };
    node.onended = () => { this.voices.delete(voice); node.disconnect(); g.disconnect(); if (done) done(); };
    this.voices.add(voice);
    if (this.voices.size > this.stats.peakVoices) this.stats.peakVoices = this.voices.size;
    return voice;
  }
  /** Too many voices: fade out the music note that has sounded longest (else the oldest effect). */
  steal() {
    let old = null;
    for (const v of this.voices) if (!v.dying && (!old || (!!v.music > !!old.music) || (!!v.music === !!old.music && v.t < old.t))) old = v;
    if (old) { this.stats.stolen++; this.kill(old, 0.03); }
  }
  kill(v, tail) {
    const now = this.ctx.currentTime;
    v.dying = true; this.voices.delete(v);
    try {
      if (v.t > now) v.g.gain.cancelScheduledValues(0), v.g.gain.setValueAtTime(0, now), v.node.stop(now + 0.01);
      else { hold(v.g.gain, now); v.g.gain.linearRampToValueAtTime(0, now + tail); v.node.stop(now + tail + 0.01); }
    } catch { /* already finished */ }
  }

  // ── music ──

  score(name) { return this.scores[name] || (this.scores[name] = SCORES[name]()); }

  music(name) {
    const old = this.track, now = this.ctx.currentTime;
    if (old && old.name === name) return;
    if (old) {
      this.track = null;
      for (const g of [old.dry, old.wet]) { hold(g.gain, now); g.gain.linearRampToValueAtTime(0, now + FADE); }
      const tidy = () => {
        for (const v of [...this.voices]) if (v.music === old) this.kill(v, 0.02);
        setTimeout(() => { old.dry.disconnect(); old.wet.disconnect(); for (const c of Object.values(old.ch)) c.nodes.forEach(n => n.disconnect()); }, 200);
      };
      if (this.live) setTimeout(tidy, FADE * 1000 + 100); else old.tidyAt = now + FADE + 0.05, (this.fading || (this.fading = [])).push([old.tidyAt, tidy]);
    }
    if (!name || !SCORES[name]) return;
    const score = this.score(name), ctx = this.ctx;
    const tr = { name, score, ch: {}, dry: ctx.createGain(), wet: ctx.createGain(), i: 0, loop: 0, start: null, asked: now };
    tr.dry.gain.value = tr.wet.gain.value = 0;
    tr.dry.connect(this.musicDry); tr.wet.connect(this.musicWet);
    for (const [id, c] of Object.entries(score.channels)) {
      const g = ctx.createGain(), send = ctx.createGain(), pan = panner(ctx, c.pan || 0);
      g.gain.value = this.active(c) ? c.g : 0; send.gain.value = c.wet || 0;
      g.connect(pan); pan.connect(tr.dry); pan.connect(send); send.connect(tr.wet);
      tr.ch[id] = { def: c, g, nodes: [g, pan, send] };
    }
    this.track = tr;
    if (this.live) {                                         // queue its notes, earliest (and audible) first
      const seen = new Set(), first = [], later = [];
      for (const e of score.events) {
        const inst = INST[score.channels[e.ch].inst];
        const jobs = inst.clip ? Array.from({ length: inst.n }, (_, i) => [score.channels[e.ch].inst, i]) : [this.keyFor(score.channels[e.ch].inst, e.midi)];
        for (const j of jobs) {
          const id = j.join(':');
          if (seen.has(id) || this.has(...j)) continue;
          seen.add(id); (this.active(score.channels[e.ch]) ? first : later).push(j);
          if (e.t < 8 && this.active(score.channels[e.ch])) (tr.need || (tr.need = [])).push(j);
        }
      }
      this.queue = [...first, ...this.queue, ...later];
      this.work();
    }
    this.tick();
  }

  active(c) { return this.layer >= (c.layer || 0) && this.layer <= (c.until ?? 9); }

  layers(n) {
    n = clamp(Math.round(n) || 0, 0, 5);
    if (n === this.layer) return;
    this.layer = n;
    const tr = this.track, now = this.ctx.currentTime;
    if (!tr) return;
    for (const c of Object.values(tr.ch)) if (c.def.layer || c.def.until !== undefined) {
      hold(c.g.gain, now); c.g.gain.linearRampToValueAtTime(this.active(c.def) ? c.def.g : 0, now + 1.5);
    }
  }

  /** Look-ahead scheduler: call about every 50 ms. Late notes are skipped, never bunched up. */
  tick() {
    const now = this.ctx.currentTime, tr = this.track;
    if (this.fading) this.fading = this.fading.filter(([t, f]) => t > now || f());
    if (!tr) return;
    this.renderUntil = performance.now() + 8;
    if (tr.start === null) {                                 // wait (briefly) for the opening notes to be rendered
      if (this.live && tr.need && performance.now() < (tr.deadline || (tr.deadline = performance.now() + 2500)) && tr.need.some(j => !this.has(...j))) return;
      tr.start = now + 0.08;
      for (const g of [tr.dry, tr.wet]) { g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(TRIM[tr.name], now + (tr.name === 'melody' ? 1.2 : 0.5)); }
    }
    const { events, beats, bpm, human } = tr.score, spb = 60 / bpm;
    for (let guard = 0; guard < 5000; guard++) {
      const e = events[tr.i], t = tr.start + (tr.loop * beats + e.t) * spb;
      if (t > now + AHEAD) break;
      if (++tr.i >= events.length) { tr.i = 0; tr.loop++; }
      if (t < now - 0.03) continue;
      const c = tr.ch[e.ch];
      if (!this.active(c.def)) continue;
      const when = Math.max(now, t + (Math.random() - 0.5) * 0.014 * human + (INST[c.def.inst].a > 0.1 ? -0.02 : 0));
      this.play(c.def.inst, e.midi, when, e.dur * spb, e.v * (1 + (Math.random() - 0.5) * 0.16), c.g, { music: tr });
    }
  }

  // ── effects ──

  /** One effect: all its parts share a pan / reverb strip which disappears with the last of them. */
  strip(parts, { v = 1, pitch = 1, pan = 0, wet = 0.15, up = 0 }) {
    const ctx = this.ctx, now = ctx.currentTime, bus = ctx.createGain(), send = ctx.createGain(), pans = panner(ctx, pan);
    bus.gain.value = v; send.gain.value = wet;
    bus.connect(pans); pans.connect(this.sfxDry); pans.connect(send); send.connect(this.sfxWet);
    const extra = [];
    let left = parts.length;
    const done = () => { if (--left <= 0) [bus, pans, send, ...extra].forEach(n => n.disconnect()); };
    for (const [name, midi, t, dur, vel, p] of parts) {
      let out = bus;
      if (p) { out = panner(ctx, p); out.connect(bus); extra.push(out); }
      this.play(name, midi + up, now + t, dur, vel, out, { rate: pitch, done });
    }
  }
  sfx(name, { v = 1, pitch = 1, pan = 0 } = {}) {
    const def = SFX[name] || {};
    if (!def.parts && !CLIPS[name]) return;
    const parts = def.parts ? def.parts() : [[name, 0, 0, 1, 1]];
    const vary = name === 'step' || name === 'land' || name === 'roll' ? 0.88 + Math.random() * 0.24 : 1;
    const key = this.track ? this.track.score.key : 0;      // bells stay in tune with the music
    this.strip(parts, { v: clamp(v, 0, 2), pitch: clamp(pitch || 1, 0.25, 4) * vary, pan, wet: def.wet, up: key > 6 ? key - 12 : key });
    if (def.duck) for (const g of [this.musicDry.gain, this.musicWet.gain]) {
      const now = this.ctx.currentTime;
      hold(g, now); g.linearRampToValueAtTime(def.duck, now + 0.08); g.setValueAtTime(def.duck, now + def.for * 0.7); g.linearRampToValueAtTime(1, now + def.for + 0.4);
    }
  }
  note(i, v = 1) { this.strip([['crystal', MEMORY_NOTES[clamp(i | 0, 0, 3)], 0, 4.5, 0.62]], { v, wet: 0.6, pan: (i - 1.5) * 0.25 }); }
  voice(kind) { if (VOICES.includes(kind)) this.strip([['voice_' + kind, 0, 0, 1, 1]], { pitch: 0.92 + Math.random() * 0.17, wet: 0.08 }); }

  /** Render the common effects while nothing else is happening. */
  warm() {
    for (const n of ['click', 'hover', 'step', 'jump', 'land', 'pop', 'slide']) this.wantAll(n);
    for (const m of MEMORY_NOTES) this.want('crystal', m);
    for (const k of VOICES) this.wantAll('voice_' + k);
    for (const n of Object.keys(CLIPS)) this.wantAll(n);
    this.work();
  }
}

/** Freeze a parameter at its present value so that a new ramp starts smoothly. */
function hold(p, now) {
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now);
  else { const v = p.value; p.cancelScheduledValues(now); p.setValueAtTime(v, now); }
}
function panner(ctx, pan) {
  if (!ctx.createStereoPanner) return ctx.createGain();
  const p = ctx.createStereoPanner(); p.pan.value = clamp(pan || 0, -1, 1); return p;
}

// ───────────────────────────── 7. Public API ─────────────────────────────

let engine = null, timer = 0, wokenAt = 0, hidden = false, volume = 1, wantedTrack = null, wantedLayers = 0;

/** Sound must never break the game: any failure is reported once and ignored. */
let warned = false;
function safely(fn) {
  try { return fn(); } catch (err) { if (!warned) { warned = true; console.warn('audio:', err); } }
}
const withEngine = fn => { if (engine) safely(fn); };
function wake() {
  const { ctx } = engine;
  wokenAt = performance.now();
  if (ctx.state !== 'running' && ctx.state !== 'closed') Promise.resolve(ctx.resume()).catch(() => {});
  if (!timer) timer = setInterval(() => safely(() => engine.tick()), TICK);
}
// a context needs a moment to start: let the very click that woke it be heard
const audible = () => engine && !hidden && (engine.ctx.state === 'running' || performance.now() - wokenAt < 400);

const clips = new Map();
const duck = (v) => withEngine(() => { const t = engine.ctx.currentTime; for (const g of [engine.musicDry.gain, engine.musicWet.gain]) g.setTargetAtTime(v, t, 0.12); });
export const audio = {
  muted: false,

  init() {
    safely(() => {
      if (!engine) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        engine = new Engine(new Ctx({ latencyHint: 'interactive' }));
        engine.volume.gain.value = volume;
        engine.mute.gain.value = this.muted ? 0 : 1;
        engine.layer = wantedLayers;
        if (wantedTrack) engine.music(wantedTrack);
        engine.warm();
      }
      hidden = false;
      wake();
    });
  },
  setMuted(on) {
    this.muted = !!on;
    withEngine(() => { const now = engine.ctx.currentTime, g = engine.mute.gain; hold(g, now); g.linearRampToValueAtTime(on ? 0 : 1, now + 0.2); });
  },
  setVolume(x) {
    volume = clamp(+x || 0, 0, 1);
    withEngine(() => { const now = engine.ctx.currentTime, g = engine.volume.gain; hold(g, now); g.linearRampToValueAtTime(volume, now + 0.05); });
  },
  suspend() {
    hidden = true; this.tape?.el.pause();
    withEngine(() => { clearInterval(timer); timer = 0; Promise.resolve(engine.ctx.suspend()).catch(() => {}); });
  },
  resume() { hidden = false; withEngine(wake); this.tape?.el.play().catch(() => {}); },

  music(name = null) { this.stopSong(); wantedTrack = name; withEngine(() => engine.music(name)); },
  // a real recorded song instead of the score; if it cannot play, the given track goes on
  song(url, fallback) {
    this.music(null); const el = new Audio(url); el.loop = true; const back = () => { if (this.tape?.el === el) this.music(fallback); };
    this.tape = { el }; el.onerror = back;
    withEngine(() => { const g = engine.ctx.createGain(); g.gain.value = 0.75; engine.ctx.createMediaElementSource(el).connect(g); g.connect(engine.musicDry); this.tape.g = g; }); el.play().catch(back);
  },
  stopSong() { const t = this.tape; if (!t) return; this.tape = null; safely(() => { t.g?.gain.setTargetAtTime(0, engine.ctx.currentTime, 0.25); }); setTimeout(() => t.el.pause(), 1200); },
  layers(n) { wantedLayers = clamp(Math.round(n) || 0, 0, 5); withEngine(() => engine.layers(wantedLayers)); },
  // effects are dropped while the context is asleep, otherwise they would all sound at once on waking
  sfx(name, options) { if (audible()) safely(() => engine.sfx(name, options)); },
  note(i, v = 1) { if (audible()) safely(() => engine.note(i, v)); },
  voice(kind) { if (audible()) safely(() => engine.voice(kind)); },

  // recorded lines: one at a time, the music steps back while somebody speaks
  talk: true,
  async speak(url, v = 1) {
    this.hush(); if (!this.talk || !audible()) return; const token = (this.token = {});
    try { let b = clips.get(url); if (!b) { b = await engine.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); clips.set(url, b); } if (this.token !== token || !audible()) return;
      const s = engine.ctx.createBufferSource(), g = engine.ctx.createGain(); s.buffer = b; g.gain.value = v; s.connect(g); g.connect(engine.sfxDry); s.start(); this.clip = { s, g }; duck(0.42); s.onended = () => { if (this.clip?.s === s) { this.clip = null; duck(1); } };
    } catch { /* a missing clip is not a reason to stop the game */ }
  },
  hush() { this.token = null; const c = this.clip; if (!c) return; this.clip = null; safely(() => { const t = engine.ctx.currentTime; c.g.gain.setTargetAtTime(0, t, 0.03); c.s.stop(t + 0.15); duck(1); }); },
  preload(url) { if (engine && this.talk && !clips.has(url)) fetch(url).then((r) => r.arrayBuffer()).then((a) => engine.ctx.decodeAudioData(a)).then((b) => clips.set(url, b)).catch(() => {}); },

  /** For debugging: voices, renders, memory. */
  get stats() { return engine ? { ...engine.stats, voices: engine.voices.size, state: engine.ctx.state, track: engine.track && engine.track.name } : null; },
};
