/**
 * THE FOURTH WINDOW — Pure-Math Procedural Horror SFX Synthesizer
 * 48000 Hz | Zero external audio files | Zero recordings | Zero DOM dependencies in math core
 *
 * Every generator returns a deterministic Float32Array at 48000 Hz (peak <= 0.90, zero clipping)
 * and runs identically in browser Web Audio API and Node.js offline video audio rendering.
 */

export const SAMPLE_RATE = 48000;

// ---------------------------------------------------------------------------
// Deterministic PRNG & Math Utilities
// ---------------------------------------------------------------------------
function createRng(seed = 101) {
  let s = (seed >>> 0) || 1;
  return function nextRandom() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// DSP Filters, Reverb, Loop Crossfader & Safe Soft-Knee Limiter
// ---------------------------------------------------------------------------
class Biquad {
  constructor(sr = SAMPLE_RATE) {
    this.sr = sr;
    this.b0 = 1; this.b1 = 0; this.b2 = 0;
    this.a1 = 0; this.a2 = 0;
    this.x1 = 0; this.x2 = 0;
    this.y1 = 0; this.y2 = 0;
  }

  setLowpass(freq, q = 0.7071) {
    const f = clamp(freq, 20, this.sr * 0.45);
    const Q = clamp(q, 0.25, 18);
    const w0 = (2 * Math.PI * f) / this.sr;
    const alpha = Math.sin(w0) / (2 * Q);
    const cosW0 = Math.cos(w0);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cosW0) * 0.5) / a0;
    this.b1 = (1 - cosW0) / a0;
    this.b2 = ((1 - cosW0) * 0.5) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setHighpass(freq, q = 0.7071) {
    const f = clamp(freq, 18, this.sr * 0.45);
    const Q = clamp(q, 0.25, 18);
    const w0 = (2 * Math.PI * f) / this.sr;
    const alpha = Math.sin(w0) / (2 * Q);
    const cosW0 = Math.cos(w0);
    const a0 = 1 + alpha;
    this.b0 = ((1 + cosW0) * 0.5) / a0;
    this.b1 = -(1 + cosW0) / a0;
    this.b2 = ((1 + cosW0) * 0.5) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setBandpass(freq, q = 1.5) {
    const f = clamp(freq, 25, this.sr * 0.45);
    const Q = clamp(q, 0.3, 25);
    const w0 = (2 * Math.PI * f) / this.sr;
    const alpha = Math.sin(w0) / (2 * Q);
    const cosW0 = Math.cos(w0);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

function applySimpleReverb(input, sr = SAMPLE_RATE, wet = 0.28, fbScale = 0.72, damp = 0.38) {
  const n = input.length;
  const out = new Float32Array(n);
  const combTimes = [0.0313, 0.0397, 0.0479, 0.0587];
  const combs = combTimes.map((t, idx) => ({
    buf: new Float32Array(Math.max(16, Math.round(t * sr))),
    pos: 0,
    fb: clamp(fbScale - idx * 0.025, 0.2, 0.88),
    lp: 0,
  }));
  const apBuf = new Float32Array(Math.max(8, Math.round(0.0061 * sr)));
  let apPos = 0;

  for (let i = 0; i < n; i++) {
    const x = input[i];
    let sum = 0;
    for (let c = 0; c < combs.length; c++) {
      const cb = combs[c];
      const d = cb.buf[cb.pos];
      cb.lp = d * (1 - damp) + cb.lp * damp;
      cb.buf[cb.pos] = x + cb.lp * cb.fb;
      cb.pos = (cb.pos + 1) % cb.buf.length;
      sum += d;
    }
    const apDelayed = apBuf[apPos];
    const apIn = sum * 0.25;
    const apV = apIn + apDelayed * 0.62;
    apBuf[apPos] = apV;
    apPos = (apPos + 1) % apBuf.length;
    const diffused = apDelayed - apV * 0.62;
    out[i] = x * (1 - wet * 0.35) + diffused * wet;
  }
  return out;
}

// Seamless equal-power loop crossfade: expects raw length >= targetSamples + overlapSamples
function makeSeamlessLoop(raw, targetSamples, overlapSamples) {
  const out = new Float32Array(targetSamples);
  const ov = Math.min(overlapSamples, Math.floor(targetSamples * 0.25), raw.length - targetSamples);
  for (let i = 0; i < targetSamples; i++) {
    out[i] = raw[i];
  }
  if (ov > 0) {
    for (let i = 0; i < ov; i++) {
      const u = i / ov;
      const fadeIn = Math.sin(u * Math.PI * 0.5);
      const fadeOut = Math.cos(u * Math.PI * 0.5);
      out[i] = raw[i] * fadeIn + raw[targetSamples + i] * fadeOut;
    }
  }
  return out;
}

// DC-block + target peak soft-knee limiter guaranteeing ZERO clipping (peak <= peakMax)
function finalizeSfx(input, peakMax = 0.86, { isLoop = false, fadeInMs = 3, fadeOutMs = 10, normalize = true } = {}) {
  const n = input.length;
  const out = new Float32Array(n);

  // DC blocker (skip strong DC transient on loops by pre-warming from tail)
  let prevX = isLoop && n > 64 ? input[n - 1] : 0;
  let prevY = 0;
  let rawPeak = 0;
  for (let i = 0; i < n; i++) {
    const x = input[i];
    const y = x - prevX + 0.996 * prevY;
    prevX = x;
    prevY = y;
    out[i] = y;
    const a = Math.abs(y);
    if (a > rawPeak) rawPeak = a;
  }

  if (rawPeak < 1e-7) return out;

  const scale = normalize ? (peakMax / rawPeak) : (rawPeak > peakMax ? peakMax / rawPeak : 1.0);
  const ceiling = Math.min(0.89, peakMax);
  const knee = ceiling * 0.86;
  const head = ceiling - knee;

  for (let i = 0; i < n; i++) {
    const v = out[i] * scale;
    const av = Math.abs(v);
    if (av <= knee) {
      out[i] = v;
    } else {
      const compressed = knee + head * Math.tanh((av - knee) / head);
      out[i] = Math.sign(v) * Math.min(ceiling, compressed);
    }
  }

  if (!isLoop) {
    const fi = Math.min(Math.round((fadeInMs / 1000) * SAMPLE_RATE), Math.floor(n / 6));
    const fo = Math.min(Math.round((fadeOutMs / 1000) * SAMPLE_RATE), Math.floor(n / 4));
    for (let i = 0; i < fi; i++) out[i] *= i / fi;
    for (let i = 0; i < fo; i++) out[n - 1 - i] *= i / fo;
  }

  return out;
}

// ---------------------------------------------------------------------------
// 1. Night Rain Bed + Resonant Waterdrop Pings (Seamless Loop)
// ---------------------------------------------------------------------------
export function generateRainLoop(durationSec = 6, seed = 101) {
  const sr = SAMPLE_RATE;
  const targetN = Math.max(sr, Math.round(durationSec * sr));
  const overlapN = Math.round(0.45 * sr);
  const totalN = targetN + overlapN;
  const rng = createRng(seed);
  const raw = new Float32Array(totalN);

  const bedHp = new Biquad(sr); bedHp.setHighpass(220, 0.65);
  const bedLp = new Biquad(sr); bedLp.setLowpass(2600, 0.60);
  const mistBp = new Biquad(sr); mistBp.setBandpass(4600, 0.75);
  const rumbleLp = new Biquad(sr); rumbleLp.setLowpass(170, 0.70);

  // Pink-ish rain noise state
  let b0 = 0, b1 = 0, b2 = 0;

  for (let i = 0; i < totalN; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;
    b0 = 0.997 * b0 + w * 0.029;
    b1 = 0.985 * b1 + w * 0.032;
    b2 = 0.950 * b2 + w * 0.048;
    const pink = (b0 + b1 + b2 + w * 0.18) * 1.45;

    // Periodic gentle night breeze swell (integer cycle over durationSec)
    const wind = 0.86 + 0.14 * Math.sin((2 * Math.PI * t) / durationSec) + 0.06 * Math.sin((4 * Math.PI * t) / durationSec + 1.3);

    const lowWash = bedLp.process(bedHp.process(pink)) * 0.72;
    const fineMist = mistBp.process(w) * 0.28 * wind;
    const softSub = rumbleLp.process(pink) * 0.22;

    raw[i] = (lowWash + fineMist + softSub) * wind;
  }

  // Scatter crisp cobble micro-splashes & resonant waterdrop pings
  const numTicks = Math.round(durationSec * 46);
  for (let k = 0; k < numTicks; k++) {
    const start = Math.floor(rng() * (totalN - 900));
    const tickLen = 120 + Math.floor(rng() * 260);
    const freq = 1800 + rng() * 4400;
    const amp = 0.03 + rng() * 0.055;
    for (let j = 0; j < tickLen; j++) {
      const env = Math.exp((-j / tickLen) * 5.2);
      raw[start + j] += Math.sin((2 * Math.PI * freq * j) / sr) * (0.45 + 0.55 * (rng() * 2 - 1)) * env * amp;
    }
  }

  // Subtle melodic puddle waterdrop pings (upward resonant bubble chirp)
  const numPings = Math.round(durationSec * 5.5);
  for (let k = 0; k < numPings; k++) {
    const start = Math.floor(rng() * (totalN - 2400));
    const pingLen = 700 + Math.floor(rng() * 1100);
    const fStart = 680 + rng() * 980;
    const fEnd = fStart * (1.32 + rng() * 0.35);
    const amp = 0.045 + rng() * 0.065;
    let phase = 0;
    for (let j = 0; j < pingLen; j++) {
      const u = j / pingLen;
      const f = lerp(fStart, fEnd, u * u);
      phase += (2 * Math.PI * f) / sr;
      const env = smoothstep(0, 0.08, u) * Math.exp(-u * 6.0);
      raw[start + j] += Math.sin(phase) * env * amp;
    }
  }

  const looped = makeSeamlessLoop(raw, targetN, overlapN);
  return finalizeSfx(looped, 0.55, { isLoop: true });
}

// ---------------------------------------------------------------------------
// 2. Resonant Cast-Bronze Village Bell (Inharmonic Partials + Eerie Beating)
// ---------------------------------------------------------------------------
export function generateVillageBell(seed = 202) {
  const sr = SAMPLE_RATE;
  const durationSec = 4.9;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  // Heavy cast-bronze minor-third church bell (~208 Hz prime)
  const baseHz = 206 + (rng() - 0.5) * 4;
  const partials = [
    { ratio: 0.500, amp: 0.40, decay: 0.46, beatHz: 0.42 }, // Hum (octave below)
    { ratio: 1.000, amp: 0.78, decay: 0.64, beatHz: 0.78 }, // Prime
    { ratio: 1.188, amp: 0.64, decay: 0.80, beatHz: 1.15 }, // Haunted minor third tierce
    { ratio: 1.504, amp: 0.44, decay: 1.02, beatHz: 1.48 }, // Quint
    { ratio: 2.000, amp: 0.66, decay: 1.12, beatHz: 1.85 }, // Nominal bronze shimmer
    { ratio: 2.512, amp: 0.34, decay: 1.65, beatHz: 2.30 }, // Upper metallic partial
    { ratio: 2.996, amp: 0.25, decay: 2.15, beatHz: 2.75 },
    { ratio: 3.635, amp: 0.18, decay: 2.90, beatHz: 3.20 },
    { ratio: 4.260, amp: 0.13, decay: 3.80, beatHz: 3.90 },
  ];

  // Crisp metallic bronze clapper impact burst
  const strikeBp = new Biquad(sr); strikeBp.setBandpass(2350, 1.5);
  const airLp = new Biquad(sr); airLp.setLowpass(4800, 0.65);

  const phasesA = new Float64Array(partials.length);
  const phasesB = new Float64Array(partials.length);
  for (let p = 0; p < partials.length; p++) {
    phasesA[p] = rng() * 0.2;
    phasesB[p] = rng() * 0.6;
  }

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // Slight impact pitch sag in first 45 ms
    const impactBend = 1.0 + 0.012 * Math.exp(-t * 36);
    const attack = smoothstep(0, 0.004, t);

    let bellSum = 0;
    for (let p = 0; p < partials.length; p++) {
      const part = partials[p];
      const fA = baseHz * part.ratio * impactBend;
      const fB = fA + part.beatHz;
      phasesA[p] += (2 * Math.PI * fA) / sr;
      phasesB[p] += (2 * Math.PI * fB) / sr;
      const env = Math.exp(-t * part.decay);
      bellSum += (Math.sin(phasesA[p]) * 0.62 + Math.sin(phasesB[p]) * 0.38) * part.amp * env;
    }

    // Iron clapper transient
    let clapper = 0;
    if (t < 0.09) {
      const cEnv = Math.exp(-t * 58);
      clapper = strikeBp.process(rng() * 2 - 1) * cEnv * 0.85;
    }

    raw[i] = airLp.process(bellSum * attack * 0.45 + clapper);
  }

  const reverbed = applySimpleReverb(raw, sr, 0.34, 0.78, 0.42);
  return finalizeSfx(reverbed, 0.85, { fadeInMs: 2, fadeOutMs: 120 });
}

// ---------------------------------------------------------------------------
// 3. Sharp Lightning Snap + Rolling Low-Passed Distant Thunder
// ---------------------------------------------------------------------------
export function generateThunderCrack(seed = 303) {
  const sr = SAMPLE_RATE;
  const durationSec = 4.6;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const crackBp = new Biquad(sr); crackBp.setBandpass(2100, 0.85);
  const bodyLp = new Biquad(sr);
  const subLp = new Biquad(sr); subLp.setLowpass(92, 0.75);

  let brown = 0;
  let subPhase = 0;

  // Irregular multi-echo thunder roll peaks across valley
  const rollPeaks = [
    { t0: 0.06, w: 0.14, g: 1.00 },
    { t0: 0.42, w: 0.28, g: 0.72 },
    { t0: 1.05, w: 0.45, g: 0.58 },
    { t0: 1.92, w: 0.62, g: 0.44 },
    { t0: 2.95, w: 0.85, g: 0.26 },
  ];

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const white = rng() * 2 - 1;
    brown = clamp(brown * 0.988 + white * 0.11, -1.5, 1.5);

    // 1. Sharp high-voltage lightning snap + forked double-crack (0..0.32s)
    let crack = 0;
    if (t < 0.36) {
      const snap1 = Math.exp(-t * 28) * smoothstep(0, 0.002, t);
      const snap2 = t > 0.048 ? Math.exp(-(t - 0.048) * 22) * 0.78 : 0;
      const snap3 = t > 0.115 ? Math.exp(-(t - 0.115) * 16) * 0.48 : 0;
      const crackNoise = crackBp.process(white * (1 + 1.8 * Math.abs(white)));
      crack = Math.tanh(crackNoise * 2.2) * (snap1 + snap2 + snap3) * 0.92;
    }

    // 2. Initial sub-bass pressure shockwave
    let shock = 0;
    if (t < 0.65) {
      const fSub = lerp(88, 34, clamp(t / 0.45, 0, 1));
      subPhase += (2 * Math.PI * fSub) / sr;
      shock = Math.sin(subPhase) * Math.exp(-t * 5.2) * smoothstep(0, 0.006, t) * 0.68;
    }

    // 3. Evolving rolling distant thunder rumble
    if (i % 64 === 0) {
      const cutoff = lerp(620, 95, Math.pow(clamp(t / durationSec, 0, 1), 0.7));
      bodyLp.setLowpass(cutoff, 0.85);
    }

    let rollEnv = 0;
    for (let r = 0; r < rollPeaks.length; r++) {
      const pk = rollPeaks[r];
      const dt = t - pk.t0;
      if (dt > -pk.w) {
        const g = Math.exp(-(dt * dt) / (2 * pk.w * pk.w)) * pk.g;
        rollEnv += g;
      }
    }
    rollEnv *= Math.exp(-t * 0.42);

    const rumble = bodyLp.process(brown * 0.72 + white * 0.28) * rollEnv * 1.35;
    const subRumble = subLp.process(brown) * rollEnv * 0.95;

    raw[i] = crack + shock + rumble + subRumble;
  }

  const reverbed = applySimpleReverb(raw, sr, 0.25, 0.74, 0.55);
  return finalizeSfx(reverbed, 0.88, { fadeInMs: 1, fadeOutMs: 180 });
}

// ---------------------------------------------------------------------------
// 4. Surface-Aware Footsteps ('cobble', 'bridge', 'mud', 'porch')
// ---------------------------------------------------------------------------
export function generateFootstep(surface = 'cobble', variant = 0) {
  const sr = SAMPLE_RATE;
  const surf = String(surface || 'cobble').toLowerCase();
  const seed = (variant * 997 + surf.charCodeAt(0) * 31 + surf.length * 13) >>> 0;
  const rng = createRng(seed + 404);

  const pitchVar = 0.92 + rng() * 0.17;
  const durSec = surf === 'porch' ? 0.30 : surf === 'mud' ? 0.28 : 0.25;
  const n = Math.round(durSec * sr);
  const raw = new Float32Array(n);

  if (surf === 'bridge') {
    // Hollow wet wooden timber plank thump + crisp deck knock
    const f1 = 96 * pitchVar;
    const f2 = 188 * pitchVar;
    const f3 = 365 * pitchVar;
    const knockBp = new Biquad(sr); knockBp.setBandpass(760 * pitchVar, 2.2);
    const scuffBp = new Biquad(sr); scuffBp.setBandpass(1950 * pitchVar, 1.4);
    const woodLp = new Biquad(sr); woodLp.setLowpass(1100, 0.8);
    let p1 = 0, p2 = 0, p3 = 0;

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      // Heel impact at 0s, soft toe follow at 0.055s
      const env1 = smoothstep(0, 0.002, t) * Math.exp(-t * 22);
      const env2 = t > 0.052 ? smoothstep(0.052, 0.056, t) * Math.exp(-(t - 0.052) * 30) * 0.48 : 0;

      p1 += (2 * Math.PI * f1 * (1 + 0.14 * Math.exp(-t * 45))) / sr;
      p2 += (2 * Math.PI * f2) / sr;
      p3 += (2 * Math.PI * f3) / sr;

      const hollow = (Math.sin(p1) * 0.72 + Math.sin(p2) * 0.44 + Math.sin(p3) * 0.28) * (env1 + env2);
      const plankKnock = knockBp.process(w) * Math.exp(-t * 68) * 0.95;
      const impactWood = woodLp.process(w) * Math.exp(-t * 54) * 0.55;
      const wetScuff = scuffBp.process(w) * Math.exp(-t * 34) * 0.28;
      raw[i] = hollow * 0.82 + plankKnock + impactWood + wetScuff;
    }
  } else if (surf === 'mud') {
    // Soft damp earth impact + squelchy suction bandpass sweep
    const thudLp = new Biquad(sr); thudLp.setLowpass(180 * pitchVar, 0.9);
    const squelchBp = new Biquad(sr);
    let thudPhase = 0;

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      if (i % 32 === 0) {
        const sqF = lerp(380, 1480, smoothstep(0.03, 0.16, t)) * pitchVar;
        squelchBp.setBandpass(sqF, 3.2);
      }
      thudPhase += (2 * Math.PI * 82 * pitchVar * Math.exp(-t * 5)) / sr;
      const thud = Math.sin(thudPhase) * Math.exp(-t * 28) * 0.52 + thudLp.process(w) * Math.exp(-t * 34) * 0.62;
      const squelchEnv = smoothstep(0.015, 0.055, t) * Math.exp(-Math.max(0, t - 0.045) * 18);
      const squelch = squelchBp.process(w) * squelchEnv * 0.82;
      raw[i] = thud + squelch;
    }
  } else if (surf === 'porch') {
    // Creaky wooden porch board: dry wood knock + short stick-slip timber creak
    const bodyBp = new Biquad(sr); bodyBp.setBandpass(420 * pitchVar, 2.2);
    const highBp = new Biquad(sr); highBp.setBandpass(1150 * pitchVar, 2.5);
    let pKnock = 0;
    let pCreak = 0;

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      pKnock += (2 * Math.PI * 195 * pitchVar) / sr;
      const knock = (Math.sin(pKnock) * 0.55 + bodyBp.process(w) * 0.65) * Math.exp(-t * 42) * smoothstep(0, 0.002, t);

      let creak = 0;
      if (t > 0.025 && t < 0.24) {
        const ct = (t - 0.025) / 0.215;
        const cRate = lerp(112, 68, ct) * pitchVar * (1 + 0.08 * Math.sin(ct * 28));
        pCreak += cRate / sr;
        if (pCreak >= 1) pCreak -= 1;
        const stickSaw = (pCreak * 2 - 1) * Math.exp(-pCreak * 2.2);
        const cEnv = smoothstep(0, 0.18, ct) * (1 - smoothstep(0.65, 1.0, ct));
        creak = (bodyBp.process(stickSaw) * 0.55 + highBp.process(stickSaw) * 0.45) * cEnv * 0.72;
      }
      raw[i] = knock * 0.78 + creak;
    }
  } else {
    // Default 'cobble': crisp wet stone click + boot heel/toe + puddle micro-splash
    const stoneBp = new Biquad(sr); stoneBp.setBandpass(1450 * pitchVar, 1.8);
    const splashBp = new Biquad(sr); splashBp.setBandpass(3600 * pitchVar, 1.2);
    let heelP = 0;

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      heelP += (2 * Math.PI * 138 * pitchVar) / sr;

      const heelEnv = smoothstep(0, 0.0015, t) * Math.exp(-t * 62);
      const toeEnv = t > 0.044 ? smoothstep(0.044, 0.047, t) * Math.exp(-(t - 0.044) * 52) * 0.62 : 0;
      const splashEnv = smoothstep(0.004, 0.016, t) * Math.exp(-t * 26);

      const heelThud = Math.sin(heelP) * Math.exp(-t * 38) * 0.45;
      const stoneClick = stoneBp.process(w) * (heelEnv + toeEnv) * 1.15;
      const wetSplash = splashBp.process(w) * splashEnv * 0.52;
      raw[i] = heelThud + stoneClick + wetSplash;
    }
  }

  return finalizeSfx(raw, 0.72, { fadeInMs: 1, fadeOutMs: 14 });
}

// ---------------------------------------------------------------------------
// 5. Metallic Oil-Lantern Latch Click + Soft Oil Flame Whoosh
// ---------------------------------------------------------------------------
export function generateLanternClick(equip = true) {
  const sr = SAMPLE_RATE;
  const durationSec = 0.34;
  const n = Math.round(durationSec * sr);
  const rng = createRng(equip ? 505 : 506);
  const raw = new Float32Array(n);

  const flameBp = new Biquad(sr);
  const metalBp = new Biquad(sr); metalBp.setBandpass(equip ? 2950 : 2150, 3.2);

  // Inharmonic wrought-iron latch partials
  const ironFreqs = equip ? [1520, 2680, 4180] : [1180, 2140, 3360];
  const ironP = new Float64Array(3);

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;

    // Dual mechanical latch click (t=0.004 and t=0.034)
    const c1 = t >= 0.002 ? Math.exp(-(t - 0.002) * 125) * smoothstep(0.002, 0.0035, t) : 0;
    const c2 = t >= 0.032 ? Math.exp(-(t - 0.032) * 145) * smoothstep(0.032, 0.0335, t) * 0.85 : 0;
    const clickEnv = c1 + c2;

    let ironRing = 0;
    for (let k = 0; k < 3; k++) {
      ironP[k] += (2 * Math.PI * ironFreqs[k]) / sr;
      ironRing += Math.sin(ironP[k]) * (0.52 - k * 0.14);
    }
    const latch = (ironRing * 0.45 + metalBp.process(w) * 0.65) * clickEnv;

    // Oil flame catch whoosh (equip) or damped hood air puff (stow)
    if (i % 32 === 0) {
      if (equip) {
        const f = lerp(260, 880, Math.sin(clamp((t - 0.04) / 0.24, 0, 1) * Math.PI));
        flameBp.setBandpass(f, 1.3);
      } else {
        const f = lerp(680, 180, clamp(t / 0.18, 0, 1));
        flameBp.setBandpass(f, 1.1);
      }
    }

    let whoosh = 0;
    if (equip && t > 0.035) {
      const wt = (t - 0.035) / 0.28;
      const wEnv = smoothstep(0, 0.22, wt) * Math.exp(-wt * 3.4);
      whoosh = flameBp.process(w) * wEnv * 0.58;
    } else if (!equip && t > 0.02) {
      const wt = (t - 0.02) / 0.18;
      const wEnv = smoothstep(0, 0.12, wt) * Math.exp(-wt * 6.5);
      whoosh = flameBp.process(w) * wEnv * 0.42;
    }

    raw[i] = latch * 0.82 + whoosh;
  }

  return finalizeSfx(raw, 0.78, { fadeInMs: 1, fadeOutMs: 18 });
}

// ---------------------------------------------------------------------------
// 6. Creaking Wet Timber Waterwheel + Paddle Churn (Seamless Loop)
// ---------------------------------------------------------------------------
export function generateWaterwheelCreak(durationSec = 4, seed = 606) {
  const sr = SAMPLE_RATE;
  const targetN = Math.max(sr, Math.round(durationSec * sr));
  const overlapN = Math.round(0.40 * sr);
  const totalN = targetN + overlapN;
  const rng = createRng(seed);
  const raw = new Float32Array(totalN);

  const waterHp = new Biquad(sr); waterHp.setHighpass(190, 0.7);
  const waterLp = new Biquad(sr); waterLp.setLowpass(2450, 0.65);
  const woodRes1 = new Biquad(sr); woodRes1.setBandpass(185, 3.8);
  const woodRes2 = new Biquad(sr); woodRes2.setBandpass(460, 4.2);

  let creakPhase = 0;
  let pink = 0;

  for (let i = 0; i < totalN; i++) {
    const t = i / sr;
    const cyclePhase = (t / durationSec) % 1; // 1 full wheel beat cycle per durationSec
    const w = rng() * 2 - 1;
    pink = 0.82 * pink + 0.18 * w;

    // 4 heavy paddles dipping per loop cycle -> rhythmic churning water surge
    const paddleWave = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * cyclePhase), 1.6);
    const waterFlow = waterLp.process(waterHp.process(pink * 0.68 + w * 0.32)) * paddleWave * 0.62;

    // Slow wet-axle timber groan twice per cycle
    const groanWindow1 = Math.exp(-Math.pow((cyclePhase - 0.24) / 0.095, 2));
    const groanWindow2 = Math.exp(-Math.pow((cyclePhase - 0.74) / 0.085, 2)) * 0.82;
    const groanEnv = groanWindow1 + groanWindow2;

    let groan = 0;
    if (groanEnv > 0.01) {
      const slipFreq = lerp(52, 92, groanEnv) * (1 + 0.07 * Math.sin(t * 23));
      creakPhase += slipFreq / sr;
      if (creakPhase >= 1) creakPhase -= 1;
      const stickSlip = (creakPhase * 2 - 1) * Math.exp(-creakPhase * 2.4);
      groan = (woodRes1.process(stickSlip) * 0.75 + woodRes2.process(stickSlip) * 0.45) * groanEnv * 1.15;
    }

    raw[i] = waterFlow + groan;
  }

  const looped = makeSeamlessLoop(raw, targetN, overlapN);
  return finalizeSfx(looped, 0.62, { isLoop: true });
}

// ---------------------------------------------------------------------------
// 7. Physical Stick-Slip Friction Wooden Door Creak (House #4 Inward Hinge)
// ---------------------------------------------------------------------------
export function generateDoorCreak(durationSec = 2.6, seed = 707) {
  const sr = SAMPLE_RATE;
  const n = Math.max(Math.round(0.4 * sr), Math.round(durationSec * sr));
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  // Wooden door panel + iron hinge resonant body formants (higher woody-creak modes!)
  const body1 = new Biquad(sr); body1.setBandpass(285, 5.4);
  const body2 = new Biquad(sr); body2.setBandpass(760, 6.2);
  const body3 = new Biquad(sr); body3.setBandpass(1520, 6.8);
  const body4 = new Biquad(sr); body4.setBandpass(2640, 5.2);
  const hingeScrape = new Biquad(sr); hingeScrape.setBandpass(3250, 2.6);
  const subWood = new Biquad(sr); subWood.setBandpass(145, 3.2);

  let slipPhase = 0;
  let slipImpulse = 0;
  let strain = 1.0;
  let jitterHold = 1.0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const u = t / durationSec;
    const w = rng() * 2 - 1;

    // Realistic jerky haunted door hinge profile:
    // 0.00-0.14: iron latch unseats + slow dry individual clicks (20-40 Hz)
    // 0.14-0.54: heavy wood catches into rising raspy hinge squeal (180-460 Hz -> 260 Hz)
    // 0.54-0.64: tense silent hitch/catch
    // 0.64-0.96: eerie descending groan & dry stutter-ticks as door settles wide open
    let targetHz = 28;
    let activeEnv = 0;
    if (u < 0.14) {
      const k = u / 0.14;
      targetHz = lerp(19, 44, k * k);
      activeEnv = smoothstep(0.01, 0.06, u) * 0.65;
    } else if (u < 0.54) {
      const k = (u - 0.14) / 0.40;
      const arch = Math.sin(k * Math.PI);
      targetHz = 115 + 310 * Math.pow(arch, 0.85) + 55 * Math.sin(k * Math.PI * 3.1);
      activeEnv = smoothstep(0.12, 0.19, u) * (1 - smoothstep(0.49, 0.55, u)) * 1.0;
    } else if (u < 0.63) {
      targetHz = 32;
      activeEnv = 0.08;
    } else {
      const k = (u - 0.63) / 0.37;
      targetHz = lerp(320, 24, Math.pow(k, 0.72)) + 34 * Math.sin(k * Math.PI * 4.5) * (1 - k);
      activeEnv = smoothstep(0.62, 0.67, u) * (1 - smoothstep(0.88, 1.0, u)) * 0.86;
    }

    const wobble = 1.0 + 0.085 * Math.sin(2 * Math.PI * 5.4 * t) + 0.045 * Math.sin(2 * Math.PI * 14.3 * t);
    const instHz = clamp(targetHz * wobble * jitterHold, 14, 580);

    slipPhase += instHz / sr;
    if (slipPhase >= 1.0) {
      slipPhase -= 1.0;
      // Sharp asymmetric stick-slip impulse + slight per-cycle hysteresis jitter (authentic rusty iron!)
      strain = 0.68 + rng() * 0.52;
      jitterHold = 0.88 + rng() * 0.24;
      slipImpulse = strain;
    }
    // Ultra-fast transient spike per slip event -> sounds like discrete wooden ticks at low Hz
    // and raspy harmonic creak at high Hz!
    const exc = slipImpulse + w * slipImpulse * 0.28;
    slipImpulse *= 0.84;

    // Pass sharp stick-slip spikes through hollow wooden door formants
    const doorWood =
      subWood.process(exc) * 0.26 +
      body1.process(exc) * 0.64 +
      body2.process(exc) * 1.05 +
      body3.process(exc) * 0.88 +
      body4.process(exc) * 0.48;

    const rustyScrape = hingeScrape.process(w) * (0.12 + 0.26 * clamp(instHz / 400, 0, 1));

    // Initial wooden door latch unseat click at t ~ 0.025s
    let latchPop = 0;
    if (t > 0.018 && t < 0.072) {
      const lt = t - 0.018;
      latchPop = (Math.sin(2 * Math.PI * 310 * lt) * 0.5 + body3.process(w) * 0.4) * Math.exp(-lt * 92) * 0.65;
    }

    raw[i] = (doorWood + rustyScrape) * activeEnv + latchPop;
  }

  const reverbed = applySimpleReverb(raw, sr, 0.30, 0.68, 0.42);
  return finalizeSfx(reverbed, 0.84, { fadeInMs: 3, fadeOutMs: 50, normalize: true });
}

// ---------------------------------------------------------------------------
// 8. Deep Sub-Bass Impact + Bowed-Metal Horror Sting (Lightning Reveal)
// ---------------------------------------------------------------------------
export function generateBassSting(seed = 808) {
  const sr = SAMPLE_RATE;
  const durationSec = 3.2;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const metalBp = new Biquad(sr); metalBp.setBandpass(1180, 1.8);

  // Bowed-metal dissonant waterphone cluster
  const metalFreqs = [534, 756, 1118, 1582, 2245];
  const metalPhases = new Float64Array(metalFreqs.length);
  let subPhase = 0;
  let impactPhase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;

    // 1. Massive cinematic sub-bass drop (96 Hz -> 34 Hz)
    const subFreq = 34 + 62 * Math.exp(-t * 3.8);
    subPhase += (2 * Math.PI * subFreq) / sr;
    const subEnv = smoothstep(0, 0.008, t) * Math.exp(-t * 0.95);
    const subHit = Math.tanh(Math.sin(subPhase) * 1.65) * subEnv * 0.85;

    // 2. Sharp low-mid chest thump at t=0
    impactPhase += (2 * Math.PI * lerp(170, 52, clamp(t / 0.12, 0, 1))) / sr;
    const punch = Math.sin(impactPhase) * Math.exp(-t * 24) * 0.58;

    // 3. Eerie bowed-metal horror overtone shriek swelling immediately after impact
    const bowEnv = smoothstep(0.01, 0.16, t) * Math.exp(-Math.max(0, t - 0.12) * 1.05);
    const bend = 1.0 - 0.045 * smoothstep(0.15, 2.2, t) + 0.009 * Math.sin(2 * Math.PI * 4.8 * t);
    let metalSum = 0;
    for (let k = 0; k < metalFreqs.length; k++) {
      const drift = bend * (1 + (k % 2 === 0 ? 1 : -1) * 0.018 * t);
      metalPhases[k] += (2 * Math.PI * metalFreqs[k] * drift) / sr;
      // Bowed metallic saw-sine hybrid
      const s = Math.sin(metalPhases[k]) + 0.35 * Math.sin(2 * metalPhases[k]);
      metalSum += s * (0.28 / (1 + k * 0.35));
    }
    const bowScrape = metalBp.process(w) * bowEnv * 0.16;

    raw[i] = subHit + punch + (metalSum * 0.65 + bowScrape) * bowEnv;
  }

  const reverbed = applySimpleReverb(raw, sr, 0.36, 0.80, 0.36);
  return finalizeSfx(reverbed, 0.88, { fadeInMs: 2, fadeOutMs: 120 });
}

// ---------------------------------------------------------------------------
// 9. Dark Harmonic Tension Drone (House #4 Proximity Swell — Seamless Loop)
// ---------------------------------------------------------------------------
export function generateTensionDrone(durationSec = 6, seed = 909) {
  const sr = SAMPLE_RATE;
  const targetN = Math.max(sr, Math.round(durationSec * sr));
  const overlapN = Math.round(0.55 * sr);
  const totalN = targetN + overlapN;
  const rng = createRng(seed);
  const raw = new Float32Array(totalN);

  // Use integer cycles across durationSec for perfectly phase-locked harmonic beating
  const snapHz = (hz) => Math.max(1, Math.round(hz * durationSec)) / durationSec;
  const fRoot = snapHz(46.25);     // Deep F#1
  const fTritone = snapHz(65.41);  // Unsettling C2 tritone
  const fOct = snapHz(92.50);      // F#2
  const fMinor2 = snapHz(98.00);   // Dissonant minor-2nd rub (G2)
  const fFifth = snapHz(138.59);   // C#3 (audible on mobile speakers)
  const fHigh = snapHz(196.00);    // G3 eerie upper tension harmonic

  const windBp1 = new Biquad(sr); windBp1.setBandpass(330, 5.2);
  const windBp2 = new Biquad(sr); windBp2.setBandpass(670, 5.8);

  for (let i = 0; i < totalN; i++) {
    const t = i / sr;
    const lfo = 0.68 + 0.32 * Math.sin((2 * Math.PI * t) / durationSec);
    const lfo2 = 0.62 + 0.38 * Math.cos((4 * Math.PI * t) / durationSec + 0.8);

    const drone =
      Math.sin(2 * Math.PI * fRoot * t) * 0.46 +
      Math.sin(2 * Math.PI * fTritone * t) * 0.25 * lfo +
      Math.sin(2 * Math.PI * fOct * t) * 0.22 +
      Math.sin(2 * Math.PI * fMinor2 * t) * 0.14 * lfo2 +
      Math.sin(2 * Math.PI * fFifth * t) * 0.12 * lfo +
      Math.sin(2 * Math.PI * fHigh * t) * 0.08 * lfo2;

    const w = rng() * 2 - 1;
    const hollowAir = (windBp1.process(w) * 0.62 * lfo + windBp2.process(w) * 0.38 * lfo2);

    raw[i] = Math.tanh(drone * 1.25) * 0.64 + hollowAir * 0.55;
  }

  const looped = makeSeamlessLoop(raw, targetN, overlapN);
  return finalizeSfx(looped, 0.58, { isLoop: true, normalize: true });
}

// ---------------------------------------------------------------------------
// 10. Oil-Lantern Wick Crackle & Warm Flame Flutter (Seamless Loop)
// ---------------------------------------------------------------------------
export function generateLanternCrackleLoop(durationSec = 4, seed = 1010) {
  const sr = SAMPLE_RATE;
  const targetN = Math.max(sr, Math.round(durationSec * sr));
  const overlapN = Math.round(0.30 * sr);
  const totalN = targetN + overlapN;
  const rng = createRng(seed);
  const raw = new Float32Array(totalN);

  const flameLp = new Biquad(sr); flameLp.setLowpass(340, 0.7);
  const flameHp = new Biquad(sr); flameHp.setHighpass(75, 0.7);

  for (let i = 0; i < totalN; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;
    const flicker = 0.75 + 0.25 * Math.sin((2 * Math.PI * 3 * t) / durationSec) + 0.14 * Math.sin((2 * Math.PI * 7 * t) / durationSec + 1.1);
    raw[i] = flameHp.process(flameLp.process(w)) * 0.28 * flicker;
  }

  // Sparse crisp hot-oil wick crackles & micro pops
  const numPops = Math.round(durationSec * 9);
  for (let k = 0; k < numPops; k++) {
    const start = Math.floor(rng() * (totalN - 480));
    const len = 45 + Math.floor(rng() * 140);
    const f = 1900 + rng() * 3800;
    const amp = 0.08 + rng() * 0.18;
    for (let j = 0; j < len; j++) {
      const env = Math.exp((-j / len) * 6.5);
      raw[start + j] += (Math.sin((2 * Math.PI * f * j) / sr) * 0.55 + (rng() * 2 - 1) * 0.45) * env * amp;
    }
  }

  const looped = makeSeamlessLoop(raw, targetN, overlapN);
  return finalizeSfx(looped, 0.42, { isLoop: true });
}

// ---------------------------------------------------------------------------
// 11. Intense VHF Radio Static Interference Spike (House #4 Porch)
// ---------------------------------------------------------------------------
export function generateRadioStaticSpike(durationSec = 0.9, seed = 1111) {
  const sr = SAMPLE_RATE;
  const n = Math.max(Math.round(0.2 * sr), Math.round(durationSec * sr));
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const hp = new Biquad(sr); hp.setHighpass(380, 0.8);
  const lp = new Biquad(sr); lp.setLowpass(3050, 0.85);
  const peak = new Biquad(sr); peak.setBandpass(1820, 1.6);

  let hetPhase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const u = t / durationSec;
    const w = rng() * 2 - 1;

    // Harsh VHF burst envelope with 3 sharp signal drop-out stutters
    const baseEnv = smoothstep(0, 0.025, u) * (1 - smoothstep(0.84, 1.0, u));
    const stutter = (u > 0.24 && u < 0.31) || (u > 0.52 && u < 0.59) || (u > 0.74 && u < 0.79) ? 0.12 : 1.0;

    // Sweeping RF heterodyne interference whistle
    const hetHz = 1650 + 680 * Math.sin(u * Math.PI * 2.4) - 420 * u;
    hetPhase += (2 * Math.PI * hetHz) / sr;
    const het = Math.sin(hetPhase) * 0.24;

    // Crackle bursts
    const crackle = rng() < 0.012 ? (rng() * 2 - 1) * 3.2 : 0;
    const band = lp.process(hp.process(w + crackle));
    const grit = Math.tanh((band * 1.45 + peak.process(w) * 0.65 + het) * 1.85);

    // Crisp squelch cutoff pop near end
    let pop = 0;
    if (u > 0.92 && u < 0.97) {
      const pu = (u - 0.92) / 0.05;
      pop = Math.sin(Math.PI * pu) * (Math.sin(2 * Math.PI * 980 * t) * 0.35 + w * 0.35);
    }

    raw[i] = grit * baseEnv * stutter * 0.85 + pop * 0.55;
  }

  return finalizeSfx(raw, 0.72, { fadeInMs: 2, fadeOutMs: 12, normalize: true });
}

// ---------------------------------------------------------------------------
// 12. Lantern Flame Sputter & Extinguish (Act 5 Finale Climax)
// ---------------------------------------------------------------------------
export function generateLanternDie(durationSec = 1.9, seed = 1212) {
  const sr = SAMPLE_RATE;
  const n = Math.max(Math.round(0.4 * sr), Math.round(durationSec * sr));
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const hissBp = new Biquad(sr);
  const flameLp = new Biquad(sr); flameLp.setLowpass(420, 0.7);
  let ironP = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const u = t / durationSec;
    const w = rng() * 2 - 1;

    // Sputtering oil flame fighting to stay alive (0..0.68)
    const sputterMod = u < 0.68
      ? Math.max(0, Math.sin(t * 24) * Math.sin(t * 9.5 + 0.6)) * (1 - u * 0.4)
      : 0;
    const flameStruggle = flameLp.process(w) * sputterMod * 0.62;

    // Sharp wet sizzle/hiss as the flame finally dies (0.58..0.92)
    if (i % 48 === 0) {
      const hHz = lerp(2900, 720, clamp((u - 0.58) / 0.36, 0, 1));
      hissBp.setBandpass(hHz, 1.3);
    }
    const hissEnv = smoothstep(0.56, 0.64, u) * Math.exp(-Math.max(0, u - 0.62) * 8.5);
    const extinguishHiss = hissBp.process(w) * hissEnv * 0.92;

    // Faint cold iron housing cooling ping right at death
    ironP += (2 * Math.PI * 1640) / sr;
    const coldPing = u > 0.64 ? Math.sin(ironP) * Math.exp(-(u - 0.64) * 14) * 0.14 : 0;

    raw[i] = flameStruggle + extinguishHiss + coldPing;
  }

  return finalizeSfx(raw, 0.76, { fadeInMs: 4, fadeOutMs: 65 });
}

// ---------------------------------------------------------------------------
// 13. Eerie Muffled 3-Knock on Wet Timber from Inside a Closed Door
// ---------------------------------------------------------------------------
export function generateDoorKnock(seed = 1313) {
  const sr = SAMPLE_RATE;
  const durationSec = 1.42;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  // Solid oak door panel acoustic modes (muffled through thick timber)
  const woodBodyBp = new Biquad(sr); woodBodyBp.setBandpass(360, 2.4);
  const muffleLp = new Biquad(sr); muffleLp.setLowpass(690, 0.78);
  const knocks = [
    { t0: 0.04, gain: 0.96, pitch: 1.00 },
    { t0: 0.37, gain: 0.86, pitch: 1.04 },
    { t0: 0.72, gain: 1.08, pitch: 0.97 },
  ];

  let p1 = 0, p2 = 0, p3 = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;
    let knockSum = 0;

    for (let k = 0; k < knocks.length; k++) {
      const kn = knocks[k];
      const dt = t - kn.t0;
      if (dt >= 0 && dt < 0.28) {
        const pitchBend = 1.0 + 0.16 * Math.exp(-dt * 55);
        const f1 = 114 * kn.pitch * pitchBend;
        const f2 = 236 * kn.pitch * pitchBend;
        const f3 = 448 * kn.pitch;
        const envMain = smoothstep(0, 0.0025, dt) * Math.exp(-dt * 26);
        const envHigh = smoothstep(0, 0.0018, dt) * Math.exp(-dt * 48);

        // Phase-reset per knock using dt directly for crisp deterministic wood thump
        const modes =
          Math.sin(2 * Math.PI * f1 * dt) * 0.74 * envMain +
          Math.sin(2 * Math.PI * f2 * dt) * 0.48 * envMain +
          Math.sin(2 * Math.PI * f3 * dt) * 0.24 * envHigh;
        const knuckleSlap = woodBodyBp.process(w) * Math.exp(-dt * 64) * 0.95;
        knockSum += (modes + knuckleSlap) * kn.gain;
      }
    }

    // Subtle heavy door rattle after final knock
    p1 += (2 * Math.PI * 84) / sr;
    p2 += (2 * Math.PI * 162) / sr;
    p3 += (2 * Math.PI * 310) / sr;
    const rattleDt = t - 0.735;
    const rattle = rattleDt > 0 && rattleDt < 0.18
      ? (Math.sin(p1) * 0.35 + Math.sin(p2) * 0.22 + Math.sin(p3) * 0.12) * Math.exp(-rattleDt * 24) * 0.22
      : 0;

    raw[i] = muffleLp.process(knockSum + rattle);
  }

  const reverbed = applySimpleReverb(raw, sr, 0.34, 0.72, 0.54);
  return finalizeSfx(reverbed, 0.84, { fadeInMs: 2, fadeOutMs: 65, normalize: true });
}

// ---------------------------------------------------------------------------
// 14. Heavy Oak Door Slam + Heavy Iron Storm-Bolt Metallic Clank
// ---------------------------------------------------------------------------
export function generateDoorSlam(seed = 1414) {
  const sr = SAMPLE_RATE;
  const durationSec = 1.65;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const whooshBp = new Biquad(sr); whooshBp.setBandpass(420, 0.9);
  const slamWoodBp = new Biquad(sr); slamWoodBp.setBandpass(280, 1.4);
  const frameCrackBp = new Biquad(sr); frameCrackBp.setBandpass(1180, 1.6);
  const boltSlideBp = new Biquad(sr); boltSlideBp.setBandpass(2550, 2.4);

  // Heavy wrought-iron storm-bolt inharmonic bar partials
  const ironPartials = [
    { hz: 785,  amp: 0.56, dec: 18 },
    { hz: 1415, amp: 0.48, dec: 24 },
    { hz: 2340, amp: 0.40, dec: 32 },
    { hz: 3580, amp: 0.28, dec: 44 },
    { hz: 4860, amp: 0.16, dec: 58 },
  ];

  let subPhase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;

    // 1. Brief heavy air whoosh as oak door swings shut (0..0.06s)
    const whooshEnv = t < 0.065 ? Math.sin((t / 0.065) * Math.PI) * 0.34 : 0;
    const whoosh = whooshBp.process(w) * whooshEnv;

    // 2. Massive oak doorframe slam at t = 0.055s + secondary latch shudder at 0.105s
    let slam = 0;
    const dtSlam = t - 0.055;
    if (dtSlam >= 0 && dtSlam < 0.55) {
      const fSub = 34 + 62 * Math.exp(-dtSlam * 16);
      subPhase += (2 * Math.PI * fSub) / sr;
      const subThud = Math.tanh(Math.sin(subPhase) * 1.8) * Math.exp(-dtSlam * 11) * smoothstep(0, 0.002, dtSlam) * 1.05;
      const woodSlab =
        (Math.sin(2 * Math.PI * 142 * dtSlam) * 0.55 + Math.sin(2 * Math.PI * 308 * dtSlam) * 0.32) *
        Math.exp(-dtSlam * 22);
      const impactNoise =
        (slamWoodBp.process(w) * 1.25 * Math.exp(-dtSlam * 28) +
         frameCrackBp.process(w) * 0.85 * Math.exp(-dtSlam * 52));
      const bounceDt = t - 0.108;
      const bounce = bounceDt > 0 && bounceDt < 0.12
        ? Math.sin(2 * Math.PI * 190 * bounceDt) * Math.exp(-bounceDt * 42) * 0.32
        : 0;
      slam = subThud + woodSlab + impactNoise + bounce;
    }

    // 3. Heavy iron storm-bolt sliding across bracket (0.21..0.37s) + twin iron clanks (0.36s, 0.44s)
    let bolt = 0;
    if (t >= 0.21 && t <= 0.39) {
      const u = (t - 0.21) / 0.18;
      const slideEnv = smoothstep(0, 0.18, u) * (1 - smoothstep(0.75, 1.0, u));
      bolt += boltSlideBp.process(w) * slideEnv * 0.42;
    }

    const clanks = [
      { t0: 0.36, gain: 0.92, pitch: 1.00 },
      { t0: 0.44, gain: 0.64, pitch: 1.09 },
    ];
    for (let c = 0; c < clanks.length; c++) {
      const cl = clanks[c];
      const dtC = t - cl.t0;
      if (dtC >= 0 && dtC < 0.42) {
        const atk = smoothstep(0, 0.0012, dtC);
        let ironRing = 0;
        for (let p = 0; p < ironPartials.length; p++) {
          const ip = ironPartials[p];
          ironRing += Math.sin(2 * Math.PI * ip.hz * cl.pitch * dtC) * ip.amp * Math.exp(-dtC * ip.dec);
        }
        const clankHit = boltSlideBp.process(w) * Math.exp(-dtC * 95) * 0.72;
        bolt += (ironRing * 0.65 + clankHit) * atk * cl.gain;
      }
    }

    raw[i] = whoosh + slam + bolt;
  }

  const reverbed = applySimpleReverb(raw, sr, 0.24, 0.66, 0.46);
  return finalizeSfx(reverbed, 0.88, { fadeInMs: 1, fadeOutMs: 65, normalize: true });
}

// ---------------------------------------------------------------------------
// 15. Tense Low Sub-Bass Double Lub-Dub Heartbeat (Stalker Proximity)
// ---------------------------------------------------------------------------
export function generateHeartbeat(seed = 1515) {
  const sr = SAMPLE_RATE;
  const durationSec = 0.58;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const bloodLp = new Biquad(sr); bloodLp.setLowpass(140, 0.85);
  let pLub = 0;
  let pDub = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;
    const lowNoise = bloodLp.process(w);

    // LUB (systolic deep thump at t = 0.012s)
    let lub = 0;
    const dt1 = t - 0.012;
    if (dt1 >= 0 && dt1 < 0.20) {
      const f1 = 36 + 40 * Math.exp(-dt1 * 24);
      pLub += (2 * Math.PI * f1) / sr;
      const env1 = smoothstep(0, 0.012, dt1) * Math.exp(-dt1 * 21);
      // Add subtle 2nd/3rd chest harmonic so pulse reads clearly on mobile/laptop speakers too
      lub = (Math.sin(pLub) * 0.88 + Math.sin(pLub * 2.0) * 0.24 + lowNoise * 0.35) * env1;
    }

    // DUB (tighter diastolic echo at t = 0.202s)
    let dub = 0;
    const dt2 = t - 0.202;
    if (dt2 >= 0 && dt2 < 0.19) {
      const f2 = 44 + 48 * Math.exp(-dt2 * 28);
      pDub += (2 * Math.PI * f2) / sr;
      const env2 = smoothstep(0, 0.010, dt2) * Math.exp(-dt2 * 25);
      dub = (Math.sin(pDub) * 0.72 + Math.sin(pDub * 2.0) * 0.22 + lowNoise * 0.28) * env2;
    }

    raw[i] = Math.tanh((lub + dub) * 1.35);
  }

  return finalizeSfx(raw, 0.84, { fadeInMs: 2, fadeOutMs: 28, normalize: true });
}

// ---------------------------------------------------------------------------
// 16. Brief Lamp-Oil Pour + Warm Wick Catch Hiss (Campfire/Lantern Refill)
// ---------------------------------------------------------------------------
export function generateOilRefill(seed = 1616) {
  const sr = SAMPLE_RATE;
  const durationSec = 1.18;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  const pourBp = new Biquad(sr);
  const hissBp = new Biquad(sr);

  // Smooth continuous oil pour stream (0.02..0.64s) + warm wick flare (0.72..1.12s)
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;

    if (i % 48 === 0) {
      // Reservoir resonance rises gently as oil fills the brass font
      const fillFrac = clamp((t - 0.02) / 0.62, 0, 1);
      pourBp.setBandpass(lerp(820, 1850, fillFrac), 1.45);
      const hissFrac = clamp((t - 0.72) / 0.38, 0, 1);
      hissBp.setBandpass(lerp(480, 1280, Math.sin(hissFrac * Math.PI)), 1.25);
    }

    let pour = 0;
    if (t >= 0.02 && t <= 0.66) {
      const u = (t - 0.02) / 0.64;
      const glugMod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 9.5 * t);
      const env = smoothstep(0, 0.08, u) * (1 - smoothstep(0.84, 1.0, u));
      pour = pourBp.process(w) * env * glugMod * 0.56;
    }

    // Tiny metal cap latch click at t = 0.67s
    let capClick = 0;
    const dtCap = t - 0.67;
    if (dtCap >= 0 && dtCap < 0.04) {
      const cEnv = smoothstep(0, 0.001, dtCap) * Math.exp(-dtCap * 130);
      capClick = (Math.sin(2 * Math.PI * 2420 * dtCap) * 0.5 + Math.sin(2 * Math.PI * 3920 * dtCap) * 0.35) * cEnv * 0.65;
    }

    // Warm reviving oil-wick flame hiss (0.72..1.12s)
    let wickHiss = 0;
    if (t >= 0.72 && t <= 1.14) {
      const u = (t - 0.72) / 0.42;
      const env = smoothstep(0, 0.18, u) * Math.exp(-Math.max(0, u - 0.16) * 4.4);
      wickHiss = hissBp.process(w) * env * 0.78;
    }

    raw[i] = pour + capClick + wickHiss;
  }

  // Upward resonant liquid oil glug droplets during fill (0.05..0.60s)
  const numBubbles = 14;
  for (let b = 0; b < numBubbles; b++) {
    const frac = b / (numBubbles - 1);
    const startSec = 0.05 + frac * 0.53 + (rng() - 0.5) * 0.018;
    const start = Math.max(0, Math.floor(startSec * sr));
    const len = 520 + Math.floor(rng() * 680);
    const fStart = lerp(380, 740, frac) * (0.92 + rng() * 0.16);
    const fEnd = fStart * (1.42 + rng() * 0.28);
    const amp = 0.16 + rng() * 0.14;
    let ph = 0;
    for (let j = 0; j < len && start + j < n; j++) {
      const u = j / len;
      ph += (2 * Math.PI * lerp(fStart, fEnd, u * u)) / sr;
      const env = smoothstep(0, 0.10, u) * Math.exp(-u * 5.2);
      raw[start + j] += Math.sin(ph) * env * amp;
    }
  }

  // 4 delicate hot-wick ignition crackles during flame catch (0.75..1.00s)
  for (let c = 0; c < 4; c++) {
    const start = Math.floor((0.75 + c * 0.062 + rng() * 0.025) * sr);
    const len = 65 + Math.floor(rng() * 80);
    const freq = 2200 + rng() * 2600;
    for (let j = 0; j < len && start + j < n; j++) {
      const env = Math.exp((-j / len) * 6.5);
      raw[start + j] += Math.sin((2 * Math.PI * freq * j) / sr) * env * 0.26;
    }
  }

  return finalizeSfx(raw, 0.76, { fadeInMs: 3, fadeOutMs: 35, normalize: true });
}

// ---------------------------------------------------------------------------
// 17. Chilling Wet Scrape + Dark Breath Burst (Hollow Stalker Lunge Catch)
// ---------------------------------------------------------------------------
export function generateStalkerLunge(seed = 1717) {
  const sr = SAMPLE_RATE;
  const durationSec = 1.52;
  const n = Math.round(durationSec * sr);
  const rng = createRng(seed);
  const raw = new Float32Array(n);

  // Dark monstrous throat formant filters for hollow breath snarl
  const f1Bp = new Biquad(sr); f1Bp.setBandpass(295, 3.4);
  const f2Bp = new Biquad(sr); f2Bp.setBandpass(710, 4.0);
  const f3Bp = new Biquad(sr); f3Bp.setBandpass(1520, 4.4);
  const scrapeBp = new Biquad(sr);
  const wetSnapBp = new Biquad(sr); wetSnapBp.setBandpass(2950, 2.1);

  let subPhase = 0;
  let growlPhase = 0;
  let scrapePhase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng() * 2 - 1;

    // 1. Sudden visceral sub-bass lunge shock (0..0.48s)
    let subHit = 0;
    if (t < 0.50) {
      const fSub = 36 + 64 * Math.exp(-t * 10.5);
      subPhase += (2 * Math.PI * fSub) / sr;
      subHit = Math.tanh(Math.sin(subPhase) * 1.75) * smoothstep(0, 0.005, t) * Math.exp(-t * 5.2) * 0.85;
    }

    // 2. Jagged wet claw/stone scrape screech (0.00..0.42s)
    let scrape = 0;
    if (t < 0.44) {
      const u = t / 0.44;
      const sHz = lerp(480, 1780, Math.pow(u, 0.65)) * (1 + 0.09 * Math.sin(t * 48));
      if (i % 32 === 0) {
        scrapeBp.setBandpass(clamp(sHz * 1.15, 450, 3200), 3.6);
      }
      scrapePhase += (sHz * 0.24) / sr;
      if (scrapePhase >= 1) scrapePhase -= 1;
      const jagged = ((scrapePhase * 2 - 1) * 0.65 + w * 0.55) * (0.75 + 0.25 * Math.sin(t * 85));
      const sEnv = smoothstep(0, 0.02, u) * Math.exp(-Math.max(0, u - 0.14) * 3.8);
      scrape = (scrapeBp.process(jagged) * 1.1 + wetSnapBp.process(w) * 0.45) * sEnv;
    }

    // 3. Monstrous dark hollow breath burst (0.08..1.25s)
    let breath = 0;
    if (t >= 0.07) {
      const bt = t - 0.07;
      const growlHz = lerp(62, 43, clamp(bt / 0.85, 0, 1));
      growlPhase += (2 * Math.PI * growlHz) / sr;
      const raspMod = 0.58 + 0.42 * Math.tanh(Math.sin(growlPhase) * 2.4);
      const bEnv = smoothstep(0, 0.065, bt) * Math.exp(-Math.max(0, bt - 0.09) * 2.55);
      const airExc = (w * 0.78 + Math.sin(growlPhase) * 0.34) * raspMod;
      breath = (f1Bp.process(airExc) * 0.85 + f2Bp.process(airExc) * 0.92 + f3Bp.process(airExc) * 0.52) * bEnv * 1.35;
    }

    raw[i] = subHit + scrape + breath;
  }

  const reverbed = applySimpleReverb(raw, sr, 0.32, 0.74, 0.42);
  return finalizeSfx(reverbed, 0.88, { fadeInMs: 2, fadeOutMs: 75, normalize: true });
}

// ---------------------------------------------------------------------------
// Live Browser Web Audio Engine (Zero-Crash in Headless / Suspended Contexts)
// ---------------------------------------------------------------------------
export function createSfxEngine(audioCtx) {
  let unlocked = false;
  let disposed = false;
  let masterVolume = 0.85;
  let masterGain = null;

  const ambientNodes = {
    rain: null,
    lantern: null,
    waterwheel: null,
    tension: null,
  };
  const desiredMix = {
    rain: 0,
    lantern: 0,
    waterwheel: 0,
    tension: 0,
  };

  const bufferCache = new Map();
  const footstepCounter = { cobble: 0, bridge: 0, mud: 0, porch: 0 };

  function hasAudio() {
    return !disposed && audioCtx && audioCtx.state !== 'closed' && typeof audioCtx.createBuffer === 'function';
  }

  function ensureMaster() {
    if (!hasAudio()) return null;
    if (!masterGain) {
      masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(masterVolume, audioCtx.currentTime);
      masterGain.connect(audioCtx.destination);
    }
    return masterGain;
  }

  function toAudioBuffer(samples) {
    const buf = audioCtx.createBuffer(1, samples.length, SAMPLE_RATE);
    buf.getChannelData(0).set(samples);
    return buf;
  }

  function getCachedBuffer(key, generatorFn) {
    let buf = bufferCache.get(key);
    if (!buf) {
      buf = toAudioBuffer(generatorFn());
      bufferCache.set(key, buf);
    }
    return buf;
  }

  function startAmbientChannel(name, generatorFn) {
    if (!hasAudio() || ambientNodes[name]) return;
    const master = ensureMaster();
    if (!master) return;

    const src = audioCtx.createBufferSource();
    src.buffer = getCachedBuffer(`ambient:${name}`, generatorFn);
    src.loop = true;

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(desiredMix[name] || 0, audioCtx.currentTime);

    src.connect(gain);
    gain.connect(master);
    src.start();

    ambientNodes[name] = { src, gain };
  }

  function unlock() {
    if (!hasAudio()) return false;
    if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      audioCtx.resume().catch(() => {});
    }
    if (!unlocked) {
      unlocked = true;
      ensureMaster();
      startAmbientChannel('rain', () => generateRainLoop(6, 101));
      startAmbientChannel('lantern', () => generateLanternCrackleLoop(4, 1010));
      startAmbientChannel('waterwheel', () => generateWaterwheelCreak(4, 606));
      startAmbientChannel('tension', () => generateTensionDrone(6, 909));
    }
    return true;
  }

  function setAmbientMix(mix = {}) {
    const channels = ['rain', 'lantern', 'waterwheel', 'tension'];
    const scales = { rain: 0.42, lantern: 0.24, waterwheel: 0.36, tension: 0.46 };

    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      if (typeof mix[ch] === 'number' && !Number.isNaN(mix[ch])) {
        const target = clamp(mix[ch], 0, 1.5) * scales[ch];
        desiredMix[ch] = target;
        const node = ambientNodes[ch];
        if (node && hasAudio()) {
          node.gain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.14);
        }
      }
    }
  }

  function playBuffer(buffer, volume = 0.8, pan = 0) {
    if (!hasAudio() || !buffer) return null;
    const master = ensureMaster();
    if (!master) return null;

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(clamp(volume, 0, 1.5), audioCtx.currentTime);
    src.connect(gain);

    if (typeof audioCtx.createStereoPanner === 'function' && pan !== 0) {
      const panner = audioCtx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(pan, -1, 1), audioCtx.currentTime);
      gain.connect(panner);
      panner.connect(master);
    } else {
      gain.connect(master);
    }

    src.start();
    return src;
  }

  function trigger(eventName, params = {}) {
    if (!hasAudio()) return false;
    if (!unlocked) unlock();

    const vol = typeof params.volume === 'number' ? params.volume : null;
    const pan = typeof params.pan === 'number' ? params.pan : 0;

    switch (eventName) {
      case 'bell': {
        const buf = getCachedBuffer('sfx:bell', () => generateVillageBell(202));
        playBuffer(buf, vol ?? 0.56, pan);
        return true;
      }
      case 'thunder': {
        const buf = getCachedBuffer('sfx:thunder', () => generateThunderCrack(303));
        playBuffer(buf, vol ?? 0.88, pan);
        return true;
      }
      case 'footstep': {
        const surface = ['cobble', 'bridge', 'mud', 'porch'].includes(params.surface) ? params.surface : 'cobble';
        const variant = typeof params.variant === 'number'
          ? (Math.abs(Math.floor(params.variant)) % 4)
          : (footstepCounter[surface]++ % 4);
        const buf = getCachedBuffer(`sfx:step:${surface}:${variant}`, () => generateFootstep(surface, variant));
        playBuffer(buf, vol ?? 0.42, pan);
        return true;
      }
      case 'lanternClick': {
        const equip = params.equip !== false;
        const buf = getCachedBuffer(`sfx:lantern:${equip ? 'on' : 'off'}`, () => generateLanternClick(equip));
        playBuffer(buf, vol ?? 0.62, pan);
        return true;
      }
      case 'doorCreak': {
        const dur = typeof params.durationSec === 'number' ? clamp(params.durationSec, 0.8, 5.0) : 2.6;
        const key = `sfx:doorCreak:${dur.toFixed(2)}`;
        const buf = getCachedBuffer(key, () => generateDoorCreak(dur, 707));
        playBuffer(buf, vol ?? 0.78, pan);
        return true;
      }
      case 'bassSting': {
        const buf = getCachedBuffer('sfx:bassSting', () => generateBassSting(808));
        playBuffer(buf, vol ?? 0.86, pan);
        return true;
      }
      case 'radioStatic': {
        const dur = typeof params.durationSec === 'number' ? clamp(params.durationSec, 0.3, 3.0) : 0.9;
        const key = `sfx:radioStatic:${dur.toFixed(2)}`;
        const buf = getCachedBuffer(key, () => generateRadioStaticSpike(dur, 1111));
        playBuffer(buf, vol ?? 0.68, pan);
        return true;
      }
      case 'lanternDie': {
        const buf = getCachedBuffer('sfx:lanternDie', () => generateLanternDie(1.9, 1212));
        playBuffer(buf, vol ?? 0.72, pan);
        return true;
      }
      case 'knock': {
        const buf = getCachedBuffer('sfx:knock', () => generateDoorKnock(1313));
        playBuffer(buf, vol ?? 0.78, pan);
        return true;
      }
      case 'doorSlam': {
        const buf = getCachedBuffer('sfx:doorSlam', () => generateDoorSlam(1414));
        playBuffer(buf, vol ?? 0.90, pan);
        return true;
      }
      case 'heartbeat': {
        const buf = getCachedBuffer('sfx:heartbeat', () => generateHeartbeat(1515));
        playBuffer(buf, vol ?? 0.76, pan);
        return true;
      }
      case 'oilRefill': {
        const buf = getCachedBuffer('sfx:oilRefill', () => generateOilRefill(1616));
        playBuffer(buf, vol ?? 0.72, pan);
        return true;
      }
      case 'stalkerLunge': {
        const buf = getCachedBuffer('sfx:stalkerLunge', () => generateStalkerLunge(1717));
        playBuffer(buf, vol ?? 0.88, pan);
        return true;
      }
      default:
        return false;
    }
  }

  function setMasterVolume(v) {
    masterVolume = clamp(v, 0, 1.5);
    if (masterGain && hasAudio()) {
      masterGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.04);
    }
  }

  function dispose() {
    disposed = true;
    for (const ch of Object.keys(ambientNodes)) {
      const node = ambientNodes[ch];
      if (node) {
        try {
          node.src.stop();
          node.src.disconnect();
          node.gain.disconnect();
        } catch (_) {
          // Ignore
        }
        ambientNodes[ch] = null;
      }
    }
    if (masterGain) {
      try {
        masterGain.disconnect();
      } catch (_) {
        // Ignore
      }
      masterGain = null;
    }
    bufferCache.clear();
  }

  return {
    unlock,
    setAmbientMix,
    trigger,
    setMasterVolume,
    dispose,
  };
}
