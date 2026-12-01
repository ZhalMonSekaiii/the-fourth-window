/**
 * THE FOURTH WINDOW — Offline 48 kHz Voice & SFX Verification Harness
 * Synthesizes dialogue and SFX WAVs under capture/audio_verify/ and computes
 * exact peak, RMS, clipping, FFT spectral band energy, and word-timing metrics.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SAMPLE_RATE as VOICE_SAMPLE_RATE,
  DIALOGUE_LINES,
  synthesizeUtterance,
  createVoicePlayer,
  sampleTelemetry,
  encodeWavMono16,
} from '../game/voiceSynth.js';

import {
  SAMPLE_RATE as SFX_SAMPLE_RATE,
  generateRainLoop,
  generateVillageBell,
  generateThunderCrack,
  generateFootstep,
  generateLanternClick,
  generateWaterwheelCreak,
  generateDoorCreak,
  generateBassSting,
  generateTensionDrone,
  generateLanternCrackleLoop,
  generateRadioStaticSpike,
  generateLanternDie,
  createSfxEngine,
} from '../game/sfxSynth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'capture', 'audio_verify');

fs.mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Pure-JS Radix-2 Cooley-Tukey FFT for Exact Welch Spectral Band Analysis
// ---------------------------------------------------------------------------
function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function analyzeSamples(samples, sr = VOICE_SAMPLE_RATE) {
  const n = samples.length;
  let peak = 0;
  let sumSq = 0;
  let clippedSamples = 0;
  let zeroCrossings = 0;

  for (let i = 0; i < n; i++) {
    const v = samples[i];
    const av = Math.abs(v);
    if (av > peak) peak = av;
    if (av >= 0.999) clippedSamples++;
    sumSq += v * v;
    if (i > 0 && ((samples[i - 1] >= 0 && v < 0) || (samples[i - 1] < 0 && v >= 0))) {
      zeroCrossings++;
    }
  }

  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const peakDbfs = peak > 1e-12 ? 20 * Math.log10(peak) : -120;
  const rmsDbfs = rms > 1e-12 ? 20 * Math.log10(rms) : -120;

  // Active-segment RMS (samples above -40 dB relative to peak)
  const activeGate = peak * 0.04;
  let activeSq = 0;
  let activeCount = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(samples[i]) >= activeGate) {
      activeSq += samples[i] * samples[i];
      activeCount++;
    }
  }
  const activeRms = Math.sqrt(activeSq / Math.max(1, activeCount));
  const activeRmsDbfs = activeRms > 1e-12 ? 20 * Math.log10(activeRms) : -120;

  // Welch PSD across 2048-sample Hann windows (50% overlap)
  const fftSize = 2048;
  const hop = fftSize >> 1;
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const psd = new Float64Array(fftSize >> 1);
  let frames = 0;

  for (let start = 0; start + fftSize <= n; start += hop) {
    for (let i = 0; i < fftSize; i++) {
      re[i] = samples[start + i] * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let k = 1; k < fftSize >> 1; k++) {
      psd[k] += re[k] * re[k] + im[k] * im[k];
    }
    frames++;
  }

  let eLow = 0;
  let eSpeech = 0;
  let eHigh = 0;
  let weightedFreq = 0;
  let totalSpec = 0;

  if (frames > 0) {
    const binHz = sr / fftSize;
    for (let k = 1; k < fftSize >> 1; k++) {
      const f = k * binHz;
      const p = psd[k] / frames;
      totalSpec += p;
      weightedFreq += f * p;
      if (f < 340) eLow += p;
      else if (f <= 2900) eSpeech += p;
      else eHigh += p;
    }
  }

  const invSpec = totalSpec > 1e-18 ? 1 / totalSpec : 0;
  const durationMs = Math.round((n / sr) * 1000 * 100) / 100;
  const zcrHz = Math.round((zeroCrossings / Math.max(1e-6, n / sr)) * 0.5 * 10) / 10;

  return {
    sampleCount: n,
    sampleRate: sr,
    durationMs,
    peakAmplitude: Math.round(peak * 10000) / 10000,
    peakDbfs: Math.round(peakDbfs * 100) / 100,
    rmsDbfs: Math.round(rmsDbfs * 100) / 100,
    activeRmsDbfs: Math.round(activeRmsDbfs * 100) / 100,
    clippedSamples,
    zeroCrossingRateHz: zcrHz,
    spectral: {
      below340HzRatio: Math.round(eLow * invSpec * 10000) / 10000,
      speechBand340to2900HzRatio: Math.round(eSpeech * invSpec * 10000) / 10000,
      above2900HzRatio: Math.round(eHigh * invSpec * 10000) / 10000,
      centroidHz: Math.round(weightedFreq * invSpec * 10) / 10,
    },
  };
}

function validateWords(utterance) {
  const expectedWords = utterance.text.trim().split(/\s+/).filter(Boolean);
  const issues = [];
  const words = utterance.words || [];

  if (words.length !== expectedWords.length) {
    issues.push(`Word count mismatch: got ${words.length}, expected ${expectedWords.length}`);
  }

  let prevEnd = -1;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.word !== expectedWords[i]) {
      issues.push(`Word[${i}] text mismatch: "${w.word}" vs "${expectedWords[i]}"`);
    }
    if (!(w.startMs >= 0 && w.endMs > w.startMs && w.endMs <= utterance.durationMs + 1)) {
      issues.push(`Word[${i}] "${w.word}" invalid bounds [${w.startMs}, ${w.endMs}] vs duration ${utterance.durationMs}`);
    }
    if (prevEnd >= 0 && w.startMs < prevEnd - 0.01) {
      issues.push(`Word[${i}] "${w.word}" overlaps previous word (${w.startMs} < ${prevEnd})`);
    }
    prevEnd = w.endMs;
  }

  // Verify telemetry sampling at key points
  const midMs = utterance.durationMs * 0.45;
  const telMid = sampleTelemetry(utterance, midMs);
  if (telMid.activeWordIndex < 0) {
    issues.push(`Telemetry activeWordIndex was -1 at mid-utterance (${midMs.toFixed(1)}ms)`);
  }
  if (!(telMid.f1 > 100 && telMid.f2 > telMid.f1 && telMid.f3 > telMid.f2)) {
    issues.push(`Formant ordering invalid at mid-utterance: f1=${telMid.f1}, f2=${telMid.f2}, f3=${telMid.f3}`);
  }

  return {
    wordCount: words.length,
    monotonic: issues.length === 0,
    issues,
    words,
    envelopeFrameCount: utterance.envelopeFrames.length,
    midSampleTelemetry: telMid,
  };
}

function mixInto(dest, src, offsetSamples, gain = 1.0) {
  for (let i = 0; i < src.length; i++) {
    const idx = offsetSamples + i;
    if (idx >= 0 && idx < dest.length) {
      dest[idx] += src[i] * gain;
    }
  }
}

function softLimitBuffer(buf, ceiling = 0.89) {
  const out = new Float32Array(buf.length);
  const knee = ceiling * 0.82;
  const head = ceiling - knee;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    const av = Math.abs(v);
    if (av <= knee) out[i] = v;
    else out[i] = Math.sign(v) * Math.min(ceiling, knee + head * Math.tanh((av - knee) / head));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Synthesize & Verify All 3 Dialogue Lines + Concatenated dialogue_test.wav
// ---------------------------------------------------------------------------
const lineOrder = ['intro', 'warning', 'whisper'];
const durationTargets = {
  intro: [3000, 4200],
  warning: [3200, 4600],
  whisper: [1400, 2200],
};

const utterances = {};
const dialogueReport = {};
const failures = [];

for (const id of lineOrder) {
  const line = DIALOGUE_LINES[id];
  const utt = synthesizeUtterance(id);
  utterances[id] = utt;

  const wavBytes = encodeWavMono16(utt.samples, VOICE_SAMPLE_RATE);
  const wavPath = path.join(OUT_DIR, `${id}.wav`);
  fs.writeFileSync(wavPath, wavBytes);

  const metrics = analyzeSamples(utt.samples, VOICE_SAMPLE_RATE);
  const wordCheck = validateWords(utt);

  const [minDur, maxDur] = durationTargets[id];
  const durOk = metrics.durationMs >= minDur && metrics.durationMs <= maxDur;
  const clipOk = metrics.clippedSamples === 0 && metrics.peakAmplitude <= 0.90;
  const rmsOk = metrics.rmsDbfs >= -20 && metrics.rmsDbfs <= -10 && metrics.activeRmsDbfs >= -17 && metrics.activeRmsDbfs <= -11;
  const bandOk = line.preset === 'radio'
    ? metrics.spectral.speechBand340to2900HzRatio >= 0.72
    : metrics.spectral.speechBand340to2900HzRatio >= 0.40;

  if (!durOk) failures.push(`${id}: duration ${metrics.durationMs}ms outside [${minDur}, ${maxDur}]`);
  if (!clipOk) failures.push(`${id}: peak=${metrics.peakAmplitude}, clipped=${metrics.clippedSamples}`);
  if (!rmsOk) failures.push(`${id}: RMS out of target (rms=${metrics.rmsDbfs} dBFS, active=${metrics.activeRmsDbfs} dBFS)`);
  if (!bandOk) failures.push(`${id}: speech band ratio low (${metrics.spectral.speechBand340to2900HzRatio})`);
  if (!wordCheck.monotonic) failures.push(`${id}: word timing issues: ${wordCheck.issues.join('; ')}`);

  dialogueReport[id] = {
    text: line.text,
    preset: line.preset,
    wavFile: `capture/audio_verify/${id}.wav`,
    wavBytes: wavBytes.byteLength,
    metrics,
    wordTiming: wordCheck,
    checks: { durOk, clipOk, rmsOk, bandOk, wordsOk: wordCheck.monotonic },
  };
}

// Concatenate intro + 0.6s gap + warning + 0.6s gap + whisper into dialogue_test.wav
const gapSamples = Math.round(0.6 * VOICE_SAMPLE_RATE);
const totalDialogueSamples =
  utterances.intro.samples.length + gapSamples +
  utterances.warning.samples.length + gapSamples +
  utterances.whisper.samples.length;

const concatDialogue = new Float32Array(totalDialogueSamples);
let cursor = 0;
for (let i = 0; i < lineOrder.length; i++) {
  const s = utterances[lineOrder[i]].samples;
  concatDialogue.set(s, cursor);
  cursor += s.length + gapSamples;
}

const dialogueTestBytes = encodeWavMono16(concatDialogue, VOICE_SAMPLE_RATE);
fs.writeFileSync(path.join(OUT_DIR, 'dialogue_test.wav'), dialogueTestBytes);
const dialogueTestMetrics = analyzeSamples(concatDialogue, VOICE_SAMPLE_RATE);
if (dialogueTestMetrics.clippedSamples > 0 || dialogueTestMetrics.peakAmplitude > 0.90) {
  failures.push(`dialogue_test.wav clipping/peak violation: peak=${dialogueTestMetrics.peakAmplitude}`);
}

// Test arbitrary fallback G2P synthesis
const fallbackUtt = synthesizeUtterance('Cold mist drifts over the quiet river.', { preset: 'radio' });
const fallbackMetrics = analyzeSamples(fallbackUtt.samples, VOICE_SAMPLE_RATE);
const fallbackWords = validateWords(fallbackUtt);
if (fallbackMetrics.clippedSamples > 0 || !fallbackWords.monotonic) {
  failures.push('Fallback G2P utterance failed checks');
}

// ---------------------------------------------------------------------------
// 2. Synthesize & Verify All Individual SFX Generators + sfx_test.wav Showcase
// ---------------------------------------------------------------------------
const sfxClips = {
  rainLoop: generateRainLoop(6, 101),
  villageBell: generateVillageBell(202),
  thunderCrack: generateThunderCrack(303),
  footstepCobble0: generateFootstep('cobble', 0),
  footstepCobble1: generateFootstep('cobble', 1),
  footstepBridge0: generateFootstep('bridge', 0),
  footstepBridge1: generateFootstep('bridge', 1),
  footstepMud0: generateFootstep('mud', 0),
  footstepPorch0: generateFootstep('porch', 0),
  lanternEquip: generateLanternClick(true),
  lanternStow: generateLanternClick(false),
  waterwheelCreak: generateWaterwheelCreak(4, 606),
  doorCreak: generateDoorCreak(2.6, 707),
  bassSting: generateBassSting(808),
  tensionDrone: generateTensionDrone(6, 909),
  lanternCrackle: generateLanternCrackleLoop(4, 1010),
  radioStaticSpike: generateRadioStaticSpike(0.9, 1111),
  lanternDie: generateLanternDie(1.9, 1212),
};

const sfxReport = {};
for (const [name, buf] of Object.entries(sfxClips)) {
  const m = analyzeSamples(buf, SFX_SAMPLE_RATE);
  const ok = m.clippedSamples === 0 && m.peakAmplitude <= 0.90 && m.peakAmplitude > 0.05;
  if (!ok) {
    failures.push(`SFX ${name} failed: peak=${m.peakAmplitude}, clipped=${m.clippedSamples}`);
  }
  sfxReport[name] = { metrics: m, ok };
}

// Build cohesive SFX showcase WAV:
// 0.0s rain bed preview (subtle underneath whole showcase)
// 0.3s village bell
// 3.8s cobble footsteps (x2) vs 4.8s bridge footsteps (x2)
// 5.9s lantern stow -> 6.5s lantern equip
// 7.2s door creak (2.6s)
// 10.1s thunder + bass sting layered climax
// 13.6s radio static spike
// 14.8s lantern die -> ends cleanly at 17.0s
const showcaseDurSec = 17.0;
const showcaseRaw = new Float32Array(Math.round(showcaseDurSec * SFX_SAMPLE_RATE));

// Tile rain bed lightly underneath
for (let offset = 0; offset < showcaseRaw.length; offset += sfxClips.rainLoop.length) {
  mixInto(showcaseRaw, sfxClips.rainLoop, offset, 0.20);
}
// Fade rain bed in & out cleanly
const sr = SFX_SAMPLE_RATE;
for (let i = 0; i < Math.round(0.25 * sr); i++) showcaseRaw[i] *= i / (0.25 * sr);
for (let i = 0; i < Math.round(0.40 * sr); i++) showcaseRaw[showcaseRaw.length - 1 - i] *= i / (0.40 * sr);

mixInto(showcaseRaw, sfxClips.villageBell, Math.round(0.30 * sr), 0.72);
mixInto(showcaseRaw, sfxClips.footstepCobble0, Math.round(3.80 * sr), 0.78);
mixInto(showcaseRaw, sfxClips.footstepCobble1, Math.round(4.28 * sr), 0.78);
mixInto(showcaseRaw, sfxClips.footstepBridge0, Math.round(4.90 * sr), 0.82);
mixInto(showcaseRaw, sfxClips.footstepBridge1, Math.round(5.38 * sr), 0.82);
mixInto(showcaseRaw, sfxClips.lanternStow, Math.round(6.00 * sr), 0.80);
mixInto(showcaseRaw, sfxClips.lanternEquip, Math.round(6.55 * sr), 0.82);
mixInto(showcaseRaw, sfxClips.doorCreak, Math.round(7.25 * sr), 0.84);
mixInto(showcaseRaw, sfxClips.thunderCrack, Math.round(10.10 * sr), 0.78);
mixInto(showcaseRaw, sfxClips.bassSting, Math.round(10.15 * sr), 0.74);
mixInto(showcaseRaw, sfxClips.radioStaticSpike, Math.round(13.65 * sr), 0.75);
mixInto(showcaseRaw, sfxClips.lanternDie, Math.round(14.80 * sr), 0.80);

const showcaseBuf = softLimitBuffer(showcaseRaw, 0.89);
const sfxTestBytes = encodeWavMono16(showcaseBuf, SFX_SAMPLE_RATE);
fs.writeFileSync(path.join(OUT_DIR, 'sfx_test.wav'), sfxTestBytes);
const sfxTestMetrics = analyzeSamples(showcaseBuf, SFX_SAMPLE_RATE);
if (sfxTestMetrics.clippedSamples > 0 || sfxTestMetrics.peakAmplitude > 0.90) {
  failures.push(`sfx_test.wav clipping/peak violation: peak=${sfxTestMetrics.peakAmplitude}`);
}

// ---------------------------------------------------------------------------
// 3. Headless Null-AudioContext API Smoke Test
// ---------------------------------------------------------------------------
const nullVoicePlayer = createVoicePlayer(null);
const played = nullVoicePlayer.play('intro');
const telCheck = nullVoicePlayer.sampleTelemetry(played.utterance, 1200);
if (telCheck.activeWordIndex < 0) {
  failures.push('createVoicePlayer(null) telemetry smoke test failed');
}
const nullSfx = createSfxEngine(null);
nullSfx.unlock();
nullSfx.setAmbientMix({ rain: 0.7, lantern: 0.5, waterwheel: 0.3, tension: 0.2 });
nullSfx.trigger('bell');
nullSfx.trigger('footstep', { surface: 'bridge' });
nullSfx.dispose();

// ---------------------------------------------------------------------------
// 4. Write capture/audio_verify/audio_report.json & Summary Output
// ---------------------------------------------------------------------------
const report = {
  generatedAt: new Date().toISOString(),
  sampleRate: VOICE_SAMPLE_RATE,
  passed: failures.length === 0,
  failures,
  dialogue: dialogueReport,
  dialogueTestConcat: {
    wavFile: 'capture/audio_verify/dialogue_test.wav',
    wavBytes: dialogueTestBytes.byteLength,
    metrics: dialogueTestMetrics,
  },
  fallbackG2PTest: {
    text: fallbackUtt.text,
    metrics: fallbackMetrics,
    wordCount: fallbackWords.wordCount,
    monotonic: fallbackWords.monotonic,
  },
  sfxTestShowcase: {
    wavFile: 'capture/audio_verify/sfx_test.wav',
    wavBytes: sfxTestBytes.byteLength,
    metrics: sfxTestMetrics,
  },
  sfxGenerators: sfxReport,
};

const reportPath = path.join(OUT_DIR, 'audio_report.json');
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('=== THE FOURTH WINDOW — AUDIO VERIFICATION REPORT ===');
for (const id of lineOrder) {
  const r = dialogueReport[id];
  const m = r.metrics;
  console.log(
    `[VOICE ${id.padEnd(7)} | ${r.preset.padEnd(7)}] dur=${m.durationMs.toFixed(0)}ms  peak=${m.peakAmplitude.toFixed(4)} (${m.peakDbfs.toFixed(2)} dBFS)  ` +
    `rms=${m.rmsDbfs.toFixed(2)} dBFS (active ${m.activeRmsDbfs.toFixed(2)} dBFS)  clip=${m.clippedSamples}  ` +
    `band340-2900=${(m.spectral.speechBand340to2900HzRatio * 100).toFixed(1)}%  words=${r.wordTiming.wordCount} monotonic=${r.wordTiming.monotonic}`
  );
  console.log('   words:', r.wordTiming.words.map((w) => `${w.word}[${w.startMs.toFixed(0)}-${w.endMs.toFixed(0)}]`).join(' '));
}
console.log(
  `[CONCAT dialogue_test.wav] dur=${dialogueTestMetrics.durationMs.toFixed(0)}ms  peak=${dialogueTestMetrics.peakAmplitude.toFixed(4)}  ` +
  `rms=${dialogueTestMetrics.rmsDbfs.toFixed(2)} dBFS  clip=${dialogueTestMetrics.clippedSamples}`
);
console.log(
  `[SHOWCASE sfx_test.wav]   dur=${sfxTestMetrics.durationMs.toFixed(0)}ms  peak=${sfxTestMetrics.peakAmplitude.toFixed(4)}  ` +
  `rms=${sfxTestMetrics.rmsDbfs.toFixed(2)} dBFS  clip=${sfxTestMetrics.clippedSamples}`
);
console.log(`SFX generators checked: ${Object.keys(sfxReport).length} (all clip-free: ${Object.values(sfxReport).every((x) => x.ok)})`);
console.log(`Report written: ${reportPath}`);

if (failures.length > 0) {
  console.error('VERIFICATION FAILURES:');
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}
console.log('ALL AUDIO VERIFICATION CHECKS PASSED.');
