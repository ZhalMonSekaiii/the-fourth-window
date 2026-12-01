/**
 * THE FOURTH WINDOW — Pure-Math Klatt-Inspired Formant Speech Synthesizer
 * 48000 Hz | Zero external audio files | Zero TTS APIs | Zero DOM dependencies in math core
 *
 * Runs identically in browser Web Audio API and headless Node.js for deterministic offline
 * WAV rendering and 60fps Chladni resonance telemetry synchronization.
 */

export const SAMPLE_RATE = 48000;

export const DIALOGUE_LINES = Object.freeze({
  intro: Object.freeze({
    id: 'intro',
    preset: 'radio',
    text: 'Watchman. Only three houses are occupied tonight.',
  }),
  warning: Object.freeze({
    id: 'warning',
    preset: 'radio',
    text: 'Wait. House four is empty. Do not open the door.',
  }),
  whisper: Object.freeze({
    id: 'whisper',
    preset: 'whisper',
    text: 'Come inside.',
  }),
  checkFirst: Object.freeze({
    id: 'checkFirst',
    preset: 'radio',
    text: 'Check all three occupied cottages first, Watchman.',
  }),
  blackout: Object.freeze({
    id: 'blackout',
    preset: 'radio',
    text: 'Watchman. Cottage one just went dark. Go back across the bridge.',
  }),
  flee: Object.freeze({
    id: 'flee',
    preset: 'radio',
    text: 'Watchman. Why is your lantern still on the porch?',
  }),
});

// ---------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createRng(seed = 1337) {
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
// Hand-Verified Pronunciation Lexicon (ARPAbet + primary/secondary stress)
// Covers every word in all dialogue lines plus atmospheric English fallback words.
// ---------------------------------------------------------------------------
const PRONUNCIATION_DICT = Object.freeze({
  // Line 1: "Watchman. Only three houses are occupied tonight."
  watchman: ['W', 'AA1', 'CH', 'M', 'AH0', 'N'],
  only: ['OW1', 'N', 'L', 'IY0'],
  three: ['TH', 'R', 'IY1'],
  houses: ['HH', 'AW1', 'Z', 'IH0', 'Z'],
  are: ['AA1', 'R'],
  occupied: ['AA1', 'K', 'Y', 'AH0', 'P', 'AY2', 'D'],
  tonight: ['T', 'AH0', 'N', 'AY1', 'T'],

  // Line 2: "Wait. House four is empty. Do not open the door."
  wait: ['W', 'EY1', 'T'],
  house: ['HH', 'AW1', 'S'],
  four: ['F', 'AO1', 'R'],
  is: ['IH0', 'Z'],
  empty: ['EH1', 'M', 'P', 'T', 'IY0'],
  do: ['D', 'UW1'],
  not: ['N', 'AA1', 'T'],
  open: ['OW1', 'P', 'AH0', 'N'],
  the: ['DH', 'AH0'],
  door: ['D', 'AO1', 'R'],

  // Line 3: "Come inside."
  come: ['K', 'AH1', 'M'],
  inside: ['IH0', 'N', 'S', 'AY1', 'D'],

  // Additional thematic vocabulary for arbitrary prompts/tests
  fourth: ['F', 'AO1', 'R', 'TH'],
  window: ['W', 'IH1', 'N', 'D', 'OW0'],
  lantern: ['L', 'AE1', 'N', 'T', 'ER0', 'N'],
  night: ['N', 'AY1', 'T'],
  rain: ['R', 'EY1', 'N'],
  bridge: ['B', 'R', 'IH1', 'JH'],
  river: ['R', 'IH1', 'V', 'ER0'],
  village: ['V', 'IH1', 'L', 'IH0', 'JH'],
  light: ['L', 'AY1', 'T'],
  lights: ['L', 'AY1', 'T', 'S'],
  dark: ['D', 'AA1', 'R', 'K'],
  here: ['HH', 'IH1', 'R'],
  there: ['DH', 'EH1', 'R'],
  who: ['HH', 'UW1'],
  what: ['W', 'AH1', 'T'],
  where: ['W', 'EH1', 'R'],
  stay: ['S', 'T', 'EY1'],
  out: ['AW1', 'T'],
  in: ['IH1', 'N'],
  one: ['W', 'AH1', 'N'],
  two: ['T', 'UW1'],
  five: ['F', 'AY1', 'V'],
  no: ['N', 'OW1'],
  yes: ['Y', 'EH1', 'S'],
  hello: ['HH', 'AH0', 'L', 'OW1'],
  listen: ['L', 'IH1', 'S', 'AH0', 'N'],
  stop: ['S', 'T', 'AA1', 'P'],
  run: ['R', 'AH1', 'N'],
  away: ['AH0', 'W', 'EY1'],
  you: ['Y', 'UW1'],
  your: ['Y', 'AO1', 'R'],
  we: ['W', 'IY1'],
  they: ['DH', 'EY1'],
  it: ['IH1', 'T'],
  and: ['AE1', 'N', 'D'],
  to: ['T', 'UW0'],
  of: ['AH0', 'V'],
  a: ['AH0'],
  on: ['AA1', 'N'],
  at: ['AE1', 'T'],
  from: ['F', 'R', 'AH1', 'M'],
  with: ['W', 'IH1', 'DH'],
  cold: ['K', 'OW1', 'L', 'D'],
  mist: ['M', 'IH1', 'S', 'T'],
  shadow: ['SH', 'AE1', 'D', 'OW0'],
  voice: ['V', 'OY1', 'S'],
  // Manual patrol radio lines (checkFirst, blackout, flee)
  check: ['CH', 'EH1', 'K'],
  all: ['AO1', 'L'],
  cottage: ['K', 'AA1', 'T', 'IH0', 'JH'],
  cottages: ['K', 'AA1', 'T', 'IH0', 'JH', 'IH0', 'Z'],
  first: ['F', 'ER1', 'S', 'T'],
  just: ['JH', 'AH1', 'S', 'T'],
  went: ['W', 'EH1', 'N', 'T'],
  go: ['G', 'OW1'],
  back: ['B', 'AE1', 'K'],
  across: ['AH0', 'K', 'R', 'AO1', 'S'],
  why: ['W', 'AY1'],
  still: ['S', 'T', 'IH1', 'L'],
  porch: ['P', 'AO1', 'R', 'CH'],
  bolt: ['B', 'OW1', 'L', 'T'],
  iron: ['AY1', 'ER0', 'N'],
  storm: ['S', 'T', 'AO1', 'R', 'M'],
  sealed: ['S', 'IY1', 'L', 'D'],
  hollow: ['HH', 'AA1', 'L', 'OW0'],
  mill: ['M', 'IH1', 'L'],
  bench: ['B', 'EH1', 'N', 'CH'],
  windowpane: ['W', 'IH1', 'N', 'D', 'OW0', 'P', 'EY2', 'N'],
});

// ---------------------------------------------------------------------------
// Rule-Based Grapheme-to-Phoneme (G2P) Fallback for Arbitrary English Text
// ---------------------------------------------------------------------------
function graphemeToPhonemes(rawWord) {
  const clean = rawWord.toLowerCase().replace(/[^a-z']/g, '');
  if (!clean) return [];
  if (PRONUNCIATION_DICT[clean]) {
    return PRONUNCIATION_DICT[clean].slice();
  }

  const out = [];
  let i = 0;
  let stressed = false;
  const n = clean.length;
  const isVowelChar = (c) => c === 'a' || c === 'e' || c === 'i' || c === 'o' || c === 'u' || c === 'y';

  const markStress = (base) => {
    if (!stressed) {
      stressed = true;
      return `${base}1`;
    }
    return `${base}0`;
  };

  while (i < n) {
    const rest = clean.slice(i);
    const ch = clean[i];
    const next = clean[i + 1] || '';
    const next2 = clean[i + 2] || '';

    // Common multi-letter suffixes & clusters
    if (rest === 'tion' || rest === 'sion') {
      out.push('SH', 'AH0', 'N');
      i += 4;
      continue;
    }
    if (rest.startsWith('igh')) {
      out.push(markStress('AY'));
      i += 3;
      continue;
    }
    if (rest.startsWith('tch')) {
      out.push('CH');
      i += 3;
      continue;
    }
    if (rest.startsWith('ough')) {
      out.push(markStress('AO'));
      i += 4;
      continue;
    }
    if (rest.startsWith('th')) {
      out.push(i === 0 && (clean === 'this' || clean === 'that' || clean === 'them' || clean === 'then') ? 'DH' : 'TH');
      i += 2;
      continue;
    }
    if (rest.startsWith('sh')) {
      out.push('SH');
      i += 2;
      continue;
    }
    if (rest.startsWith('ch')) {
      out.push('CH');
      i += 2;
      continue;
    }
    if (rest.startsWith('ph')) {
      out.push('F');
      i += 2;
      continue;
    }
    if (rest.startsWith('wh')) {
      out.push('W');
      i += 2;
      continue;
    }
    if (rest.startsWith('ng')) {
      out.push('NG');
      i += 2;
      continue;
    }
    if (rest.startsWith('ck')) {
      out.push('K');
      i += 2;
      continue;
    }
    if (rest.startsWith('qu')) {
      out.push('K', 'W');
      i += 2;
      continue;
    }
    if (rest.startsWith('kn') && i === 0) {
      out.push('N');
      i += 2;
      continue;
    }
    if (rest.startsWith('wr') && i === 0) {
      out.push('R');
      i += 2;
      continue;
    }

    // Vowel digraphs & diphthongs
    if (rest.startsWith('ee') || rest.startsWith('ea')) {
      out.push(markStress('IY'));
      i += 2;
      continue;
    }
    if (rest.startsWith('oo')) {
      out.push(markStress('UW'));
      i += 2;
      continue;
    }
    if (rest.startsWith('ou') || rest.startsWith('ow')) {
      out.push(markStress(rest.startsWith('ow') && i + 2 === n ? 'OW' : 'AW'));
      i += 2;
      continue;
    }
    if (rest.startsWith('oi') || rest.startsWith('oy')) {
      out.push(markStress('OY'));
      i += 2;
      continue;
    }
    if (rest.startsWith('ai') || rest.startsWith('ay')) {
      out.push(markStress('EY'));
      i += 2;
      continue;
    }
    if (rest.startsWith('oa')) {
      out.push(markStress('OW'));
      i += 2;
      continue;
    }
    if (rest.startsWith('au') || rest.startsWith('aw')) {
      out.push(markStress('AO'));
      i += 2;
      continue;
    }
    if (rest.startsWith('ie')) {
      out.push(markStress('AY'));
      i += 2;
      continue;
    }
    if (rest.startsWith('ar')) {
      out.push(markStress('AA'), 'R');
      i += 2;
      continue;
    }
    if (rest.startsWith('or')) {
      out.push(markStress('AO'), 'R');
      i += 2;
      continue;
    }
    if (rest.startsWith('er') || rest.startsWith('ir') || rest.startsWith('ur')) {
      out.push(markStress('ER'));
      i += 2;
      continue;
    }

    // Silent final 'e'
    if (ch === 'e' && i === n - 1 && n > 2) {
      i += 1;
      continue;
    }

    // Magic-e long vowels (VCe pattern)
    const magicE = next && !isVowelChar(next) && next2 === 'e' && i + 2 === n - 1;
    if (ch === 'a') {
      out.push(markStress(magicE ? 'EY' : 'AE'));
      i += 1;
      continue;
    }
    if (ch === 'e') {
      out.push(markStress(magicE ? 'IY' : 'EH'));
      i += 1;
      continue;
    }
    if (ch === 'i') {
      out.push(markStress(magicE ? 'AY' : 'IH'));
      i += 1;
      continue;
    }
    if (ch === 'o') {
      out.push(markStress(magicE ? 'OW' : 'AA'));
      i += 1;
      continue;
    }
    if (ch === 'u') {
      out.push(markStress(magicE ? 'UW' : 'AH'));
      i += 1;
      continue;
    }
    if (ch === 'y') {
      if (i === 0) out.push('Y');
      else if (i === n - 1) out.push('IY0');
      else out.push(markStress('IH'));
      i += 1;
      continue;
    }

    // Double consonants collapse
    if (ch === next && !isVowelChar(ch)) {
      i += 1;
    }

    switch (ch) {
      case 'b': out.push('B'); break;
      case 'c': out.push(next === 'e' || next === 'i' || next === 'y' ? 'S' : 'K'); break;
      case 'd': out.push('D'); break;
      case 'f': out.push('F'); break;
      case 'g': out.push(next === 'e' || next === 'i' || next === 'y' ? 'JH' : 'G'); break;
      case 'h': out.push('HH'); break;
      case 'j': out.push('JH'); break;
      case 'k': out.push('K'); break;
      case 'l': out.push('L'); break;
      case 'm': out.push('M'); break;
      case 'n': out.push('N'); break;
      case 'p': out.push('P'); break;
      case 'r': out.push('R'); break;
      case 's': out.push(i === n - 1 && n > 2 && isVowelChar(clean[i - 1]) ? 'Z' : 'S'); break;
      case 't': out.push('T'); break;
      case 'v': out.push('V'); break;
      case 'w': out.push('W'); break;
      case 'x': out.push('K', 'S'); break;
      case 'z': out.push('Z'); break;
      default: break;
    }
    i += 1;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Klatt Acoustic Phoneme Table (Adult Male Baritone Vocal Tract Targets)
// f:  [F1, F2, F3, F4, F5] in Hz
// bw: [B1, B2, B3, B4, B5] in Hz
// fEnd: diphthong target [F1..F5]
// ---------------------------------------------------------------------------
const PHONEME_SPECS = Object.freeze({
  // Monophthong vowels
  IY: { type: 'vowel', dur: 112, f: [285, 2260, 2960, 3550, 4200], bw: [55, 95, 160, 220, 260], av: 1.0, af: 0, ah: 0.03 },
  IH: { type: 'vowel', dur: 82,  f: [410, 1940, 2620, 3500, 4150], bw: [65, 95, 150, 220, 260], av: 0.96, af: 0, ah: 0.04 },
  EH: { type: 'vowel', dur: 94,  f: [550, 1820, 2540, 3500, 4150], bw: [75, 100, 150, 220, 260], av: 0.98, af: 0, ah: 0.04 },
  AE: { type: 'vowel', dur: 110, f: [680, 1710, 2460, 3450, 4150], bw: [85, 110, 160, 220, 260], av: 1.0, af: 0, ah: 0.04 },
  AA: { type: 'vowel', dur: 115, f: [730, 1120, 2460, 3450, 4150], bw: [90, 100, 150, 220, 260], av: 1.0, af: 0, ah: 0.03 },
  AO: { type: 'vowel', dur: 118, f: [530, 870,  2420, 3400, 4100], bw: [80, 90,  150, 220, 260], av: 1.0, af: 0, ah: 0.03 },
  AH: { type: 'vowel', dur: 74,  f: [540, 1260, 2460, 3450, 4150], bw: [80, 105, 155, 220, 260], av: 0.90, af: 0, ah: 0.04 },
  UW: { type: 'vowel', dur: 114, f: [315, 860,  2280, 3350, 4050], bw: [60, 85,  145, 220, 260], av: 0.98, af: 0, ah: 0.03 },
  UH: { type: 'vowel', dur: 88,  f: [440, 1040, 2340, 3400, 4100], bw: [70, 90,  150, 220, 260], av: 0.95, af: 0, ah: 0.04 },
  ER: { type: 'vowel', dur: 108, f: [485, 1340, 1680, 3320, 4050], bw: [75, 105, 135, 220, 260], av: 0.96, af: 0, ah: 0.04 },

  // Diphthongs (smooth formant trajectories f -> fEnd)
  OW: {
    type: 'diphthong', dur: 146,
    f:    [475, 910,  2400, 3400, 4100],
    fEnd: [325, 720,  2280, 3350, 4050],
    bw:   [75,  90,   150,  220,  260],
    av: 1.0, af: 0, ah: 0.03,
  },
  AW: {
    type: 'diphthong', dur: 158,
    f:    [735, 1210, 2480, 3450, 4150],
    fEnd: [365, 800,  2320, 3380, 4080],
    bw:   [85,  100,  150,  220,  260],
    av: 1.0, af: 0, ah: 0.03,
  },
  AY: {
    type: 'diphthong', dur: 160,
    f:    [735, 1240, 2500, 3460, 4150],
    fEnd: [340, 2140, 2820, 3520, 4180],
    bw:   [85,  100,  155,  220,  260],
    av: 1.0, af: 0, ah: 0.03,
  },
  EY: {
    type: 'diphthong', dur: 150,
    f:    [520, 1840, 2580, 3480, 4150],
    fEnd: [310, 2230, 2900, 3540, 4200],
    bw:   [70,  95,   150,  220,  260],
    av: 1.0, af: 0, ah: 0.03,
  },
  OY: {
    type: 'diphthong', dur: 156,
    f:    [520, 880,  2420, 3400, 4100],
    fEnd: [340, 2100, 2800, 3500, 4180],
    bw:   [75,  95,   150,  220,  260],
    av: 1.0, af: 0, ah: 0.03,
  },

  // Glides & Liquids
  W: { type: 'liquid', dur: 74, f: [305, 630,  2240, 3350, 4050], bw: [65, 85,  145, 220, 260], av: 0.86, af: 0, ah: 0.03 },
  Y: { type: 'liquid', dur: 66, f: [290, 2240, 2950, 3550, 4200], bw: [60, 95,  155, 220, 260], av: 0.86, af: 0, ah: 0.03 },
  L: { type: 'liquid', dur: 72, f: [370, 1080, 2660, 3480, 4150], bw: [75, 110, 160, 220, 260], av: 0.84, af: 0, ah: 0.03 },
  R: { type: 'liquid', dur: 82, f: [410, 1260, 1620, 3320, 4050], bw: [75, 105, 130, 220, 260], av: 0.88, af: 0, ah: 0.03 },

  // Nasals (low nasal murmur + oral anti-formant notch)
  M:  { type: 'nasal', dur: 72, f: [265, 1050, 2280, 3350, 4050], bw: [65, 180, 220, 250, 280], av: 0.44, an: 0.72, nasalZero: 920,  af: 0, ah: 0.01 },
  N:  { type: 'nasal', dur: 70, f: [275, 1620, 2560, 3420, 4100], bw: [65, 180, 220, 250, 280], av: 0.44, an: 0.72, nasalZero: 1480, af: 0, ah: 0.01 },
  NG: { type: 'nasal', dur: 78, f: [280, 1950, 2650, 3450, 4120], bw: [65, 190, 220, 250, 280], av: 0.42, an: 0.70, nasalZero: 1900, af: 0, ah: 0.01 },

  // Aspirate (formants dynamically copied from following vowel)
  HH: { type: 'aspirate', dur: 74, f: [540, 1300, 2460, 3450, 4150], bw: [120, 150, 210, 260, 300], av: 0.04, af: 0.08, ah: 0.92, fricHz: 1500, fricQ: 1.4 },

  // Voiceless Fricatives (tuned with clear articulation inside and above radio band)
  S:  { type: 'fricative', dur: 102, f: [340, 1750, 2720, 3550, 4250], bw: [160, 180, 220, 260, 300], av: 0, af: 0.95, ah: 0.06, fricHz: 3850, fricQ: 2.3, fricHz2: 2650, fricQ2: 3.1, fricMix2: 0.42 },
  SH: { type: 'fricative', dur: 106, f: [340, 1920, 2620, 3500, 4200], bw: [150, 170, 210, 260, 300], av: 0, af: 0.96, ah: 0.08, fricHz: 2550, fricQ: 2.2, fricHz2: 3550, fricQ2: 2.5, fricMix2: 0.45 },
  F:  { type: 'fricative', dur: 94,  f: [350, 1280, 2460, 3450, 4150], bw: [170, 190, 220, 260, 300], av: 0, af: 0.68, ah: 0.14, fricHz: 2200, fricQ: 1.1, fricHz2: 3900, fricQ2: 1.5, fricMix2: 0.50 },
  TH: { type: 'fricative', dur: 88,  f: [350, 1520, 2550, 3460, 4150], bw: [170, 190, 220, 260, 300], av: 0, af: 0.66, ah: 0.16, fricHz: 2350, fricQ: 1.2, fricHz2: 4100, fricQ2: 1.7, fricMix2: 0.48 },

  // Voiced Fricatives
  Z:  { type: 'voiced_fricative', dur: 84, f: [320, 1700, 2680, 3520, 4220], bw: [120, 150, 200, 250, 290], av: 0.56, af: 0.72, ah: 0.04, fricHz: 3750, fricQ: 2.2, fricHz2: 2580, fricQ2: 2.8, fricMix2: 0.44 },
  V:  { type: 'voiced_fricative', dur: 78, f: [330, 1240, 2440, 3420, 4120], bw: [120, 150, 200, 250, 290], av: 0.58, af: 0.48, ah: 0.08, fricHz: 2100, fricQ: 1.1, fricHz2: 3600, fricQ2: 1.6, fricMix2: 0.45 },
  DH: { type: 'voiced_fricative', dur: 64, f: [340, 1480, 2540, 3450, 4140], bw: [120, 150, 200, 250, 290], av: 0.60, af: 0.44, ah: 0.08, fricHz: 2250, fricQ: 1.2, fricHz2: 3800, fricQ2: 1.7, fricMix2: 0.42 },

  // Stops (expanded into closure + burst + VOT aspiration sub-segments)
  P: { type: 'stop', voiced: false, closureMs: 56, burstMs: 14, votMs: 36, f: [260, 820,  2200, 3350, 4050], bw: [120, 160, 200, 250, 290], burstHz: 950,  burstQ: 1.4, burstAmp: 0.85 },
  T: { type: 'stop', voiced: false, closureMs: 54, burstMs: 14, votMs: 42, f: [270, 1800, 2720, 3520, 4200], bw: [120, 160, 200, 250, 290], burstHz: 2950, burstQ: 1.8, burstAmp: 0.96 },
  K: { type: 'stop', voiced: false, closureMs: 58, burstMs: 16, votMs: 44, f: [280, 1980, 2450, 3450, 4150], bw: [120, 160, 200, 250, 290], burstHz: 1880, burstQ: 2.1, burstAmp: 0.95 },

  B: { type: 'stop', voiced: true,  closureMs: 48, burstMs: 12, votMs: 12, f: [240, 820,  2200, 3350, 4050], bw: [100, 150, 200, 250, 290], burstHz: 850,  burstQ: 1.4, burstAmp: 0.68 },
  D: { type: 'stop', voiced: true,  closureMs: 48, burstMs: 12, votMs: 14, f: [250, 1780, 2700, 3500, 4180], bw: [100, 150, 200, 250, 290], burstHz: 2750, burstQ: 1.8, burstAmp: 0.78 },
  G: { type: 'stop', voiced: true,  closureMs: 50, burstMs: 14, votMs: 16, f: [260, 1960, 2440, 3440, 4140], bw: [100, 150, 200, 250, 290], burstHz: 1780, burstQ: 2.0, burstAmp: 0.75 },

  // Affricates (closure + burst + frication)
  CH: { type: 'affricate', voiced: false, closureMs: 48, burstMs: 14, fricMs: 68, f: [300, 1920, 2640, 3500, 4200], bw: [130, 160, 200, 250, 290], burstHz: 2650, burstQ: 2.0, burstAmp: 0.92, fricHz: 2650, fricQ: 2.2, fricHz2: 3600, fricQ2: 2.4, fricMix2: 0.45 },
  JH: { type: 'affricate', voiced: true,  closureMs: 42, burstMs: 12, fricMs: 56, f: [280, 1900, 2620, 3480, 4180], bw: [120, 150, 200, 250, 290], burstHz: 2450, burstQ: 2.0, burstAmp: 0.74, fricHz: 2500, fricQ: 2.1, fricHz2: 3400, fricQ2: 2.3, fricMix2: 0.42 },

  // Silence / pause
  SIL: { type: 'silence', dur: 60, f: [500, 1500, 2500, 3500, 4150], bw: [120, 150, 200, 250, 290], av: 0, af: 0, ah: 0 },
});

function splitPhonemeStress(token) {
  const m = /^([A-Z]+)([012])?$/.exec(token);
  if (!m) return { base: 'AH', stress: 0 };
  return { base: m[1], stress: m[2] ? Number(m[2]) : 0 };
}

function isVowelLike(base) {
  const spec = PHONEME_SPECS[base];
  return spec && (spec.type === 'vowel' || spec.type === 'diphthong' || spec.type === 'liquid');
}

// ---------------------------------------------------------------------------
// Text -> Segment Timeline Builder (with Exact Word Timestamps & Prosody)
// ---------------------------------------------------------------------------
function buildSpeechTimeline(text, options = {}) {
  const preset = options.preset || 'radio';
  const isWhisper = preset === 'whisper';

  // Rate scale: whisper is slower and more deliberate; radio is crisp watchman dispatch pace
  const rateScale = options.rateScale || (isWhisper ? 0.80 : 1.06);
  const durMul = 1 / rateScale;

  // Base F0 (Hz): baritone dispatcher ~114 Hz, whisper ~0.62x (~71 Hz)
  const baseF0 = (options.baseF0 || 114) * (options.pitchScale || (isWhisper ? 0.62 : 1.0));

  const rawTokens = text.trim().split(/\s+/).filter(Boolean);
  const segments = [];
  const words = [];

  // Leading buffer: radio has squelch click-in before speech starts; whisper has brief dark breath lead-in
  const leadMs = isWhisper ? 85 : 145;
  let cursorMs = leadMs;

  if (leadMs > 0) {
    segments.push({
      kind: 'silence',
      wordIndex: -1,
      startMs: 0,
      endMs: leadMs,
      fStart: [500, 1500, 2500, 3500, 4150],
      fEnd:   [500, 1500, 2500, 3500, 4150],
      bw:     [120, 150, 200, 250, 290],
      av: 0, af: 0, ah: 0, an: 0,
      f0Start: baseF0, f0End: baseF0,
      voicedFlag: false,
    });
  }

  // Group into clauses split by punctuation for natural pitch declination & cadence
  const wordMeta = rawTokens.map((raw, idx) => {
    const punctMatch = /([.,!?;:]+)$/.exec(raw);
    const punct = punctMatch ? punctMatch[1] : '';
    const phonemes = graphemeToPhonemes(raw);
    return { raw, punct, phonemes, idx };
  });

  // Compute clause boundaries for natural pitch arc
  let clauseStartIdx = 0;
  const clauseInfo = new Array(wordMeta.length);
  for (let wi = 0; wi < wordMeta.length; wi++) {
    const endsClause = /[.,!?;:]/.test(wordMeta[wi].punct) || wi === wordMeta.length - 1;
    if (endsClause) {
      const len = wi - clauseStartIdx + 1;
      for (let k = clauseStartIdx; k <= wi; k++) {
        clauseInfo[k] = {
          posInClause: len > 1 ? (k - clauseStartIdx) / (len - 1) : 0.5,
          isClauseEnd: k === wi,
          isQuestion: wordMeta[wi].punct.includes('?'),
          isPeriod: wordMeta[wi].punct.includes('.'),
          clauseLen: len,
        };
      }
      clauseStartIdx = wi + 1;
    }
  }

  for (let wi = 0; wi < wordMeta.length; wi++) {
    const wm = wordMeta[wi];
    const ci = clauseInfo[wi];
    const phList = wm.phonemes;
    const wordStartMs = cursorMs;

    // Slight pitch declination over the clause, subtle rise on first content word, downward cadence on period
    const clauseDecline = lerp(1.06, 0.86, ci.posInClause);

    for (let pi = 0; pi < phList.length; pi++) {
      const { base, stress } = splitPhonemeStress(phList[pi]);
      const spec = PHONEME_SPECS[base] || PHONEME_SPECS.AH;
      const nextToken = pi + 1 < phList.length ? splitPhonemeStress(phList[pi + 1]).base : null;
      const prevToken = pi > 0 ? splitPhonemeStress(phList[pi - 1]).base : null;
      const nextSpec = nextToken ? PHONEME_SPECS[nextToken] : null;
      const isFinalInWord = pi === phList.length - 1;
      const isPhraseFinal = isFinalInWord && ci.isClauseEnd;

      // Stress and final-lengthening multipliers
      let stressMul = 1.0;
      if (stress === 1) stressMul = 1.18;
      else if (stress === 2) stressMul = 1.07;
      else if (spec.type === 'vowel') stressMul = 0.84;

      const phraseFinalMul = isPhraseFinal ? 1.24 : (isFinalInWord ? 1.06 : 1.0);
      const whisperVowelMul = isWhisper && (spec.type === 'vowel' || spec.type === 'diphthong') ? 1.18 : 1.0;

      // Pitch target for this phoneme
      let pitchFactor = clauseDecline;
      if (stress === 1) pitchFactor *= isWhisper ? 1.05 : 1.13;
      else if (stress === 2) pitchFactor *= 1.05;
      else pitchFactor *= 0.96;

      let f0Start = baseF0 * pitchFactor;
      let f0End = f0Start * (isPhraseFinal ? (ci.isQuestion ? 1.16 : 0.80) : 0.96);
      if (isWhisper && ci.isClauseEnd && pi >= phList.length - 2) {
        f0End = f0Start * 0.78;
      }

      if (spec.type === 'stop') {
        const closureDur = Math.round(spec.closureMs * durMul * (isPhraseFinal ? 1.15 : 1.0));
        const burstDur = Math.round(spec.burstMs * durMul);
        // Initial or stressed voiceless stops get full VOT aspiration; word-final stops get crisp short release
        const hasFollowingVowel = nextToken && isVowelLike(nextToken);
        const rawVot = hasFollowingVowel ? spec.votMs : (isFinalInWord ? Math.round(spec.votMs * 0.52) : Math.round(spec.votMs * 0.35));
        const votDur = Math.max(8, Math.round(rawVot * durMul));

        // Coarticulate velar K/G toward following vowel F2
        const fLocus = spec.f.slice();
        if ((base === 'K' || base === 'G') && nextSpec && isVowelLike(nextToken)) {
          fLocus[1] = lerp(fLocus[1], nextSpec.f[1], 0.45);
        }
        const fNext = (nextSpec && isVowelLike(nextToken)) ? nextSpec.f.slice() : fLocus.slice();

        // 1. Closure
        segments.push({
          kind: 'closure',
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + closureDur,
          fStart: fLocus,
          fEnd: fLocus,
          bw: spec.bw.slice(),
          av: spec.voiced ? 0.16 : 0.0,
          af: 0,
          ah: 0,
          an: 0,
          f0Start: f0Start * 0.92,
          f0End: f0Start * 0.88,
          voicedFlag: Boolean(spec.voiced),
          isVoiceBar: Boolean(spec.voiced),
        });
        cursorMs += closureDur;

        // 2. Release burst
        segments.push({
          kind: 'burst',
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + burstDur,
          fStart: fLocus,
          fEnd: fNext,
          bw: spec.bw.slice(),
          av: spec.voiced ? 0.25 : 0.0,
          af: spec.burstAmp,
          ah: spec.voiced ? 0.12 : 0.38,
          an: 0,
          fricHz: spec.burstHz,
          fricQ: spec.burstQ,
          fricHz2: spec.burstHz * 1.42,
          fricQ2: 1.6,
          fricMix2: 0.35,
          f0Start,
          f0End,
          voicedFlag: false,
        });
        cursorMs += burstDur;

        // 3. VOT / Aspiration (filtered through following vowel formants!)
        segments.push({
          kind: 'vot',
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + votDur,
          fStart: fLocus,
          fEnd: fNext,
          bw: [110, 140, 190, 240, 280],
          av: spec.voiced ? 0.55 : 0.05,
          af: 0.12,
          ah: spec.voiced ? 0.22 : 0.72,
          an: 0,
          fricHz: spec.burstHz,
          fricQ: 1.4,
          f0Start,
          f0End,
          voicedFlag: Boolean(spec.voiced),
        });
        cursorMs += votDur;
      } else if (spec.type === 'affricate') {
        const closureDur = Math.round(spec.closureMs * durMul);
        const burstDur = Math.round(spec.burstMs * durMul);
        const fricDur = Math.round(spec.fricMs * durMul);
        const fLocus = spec.f.slice();

        segments.push({
          kind: 'closure',
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + closureDur,
          fStart: fLocus,
          fEnd: fLocus,
          bw: spec.bw.slice(),
          av: spec.voiced ? 0.18 : 0,
          af: 0, ah: 0, an: 0,
          f0Start, f0End,
          voicedFlag: Boolean(spec.voiced),
          isVoiceBar: Boolean(spec.voiced),
        });
        cursorMs += closureDur;

        segments.push({
          kind: 'burst',
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + burstDur,
          fStart: fLocus,
          fEnd: fLocus,
          bw: spec.bw.slice(),
          av: spec.voiced ? 0.32 : 0,
          af: spec.burstAmp,
          ah: 0.2,
          an: 0,
          fricHz: spec.burstHz,
          fricQ: spec.burstQ,
          fricHz2: spec.fricHz2,
          fricQ2: spec.fricQ2,
          fricMix2: spec.fricMix2,
          f0Start, f0End,
          voicedFlag: false,
        });
        cursorMs += burstDur;

        segments.push({
          kind: 'fricative',
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + fricDur,
          fStart: fLocus,
          fEnd: fLocus,
          bw: spec.bw.slice(),
          av: spec.voiced ? 0.48 : 0,
          af: 0.90,
          ah: 0.10,
          an: 0,
          fricHz: spec.fricHz,
          fricQ: spec.fricQ,
          fricHz2: spec.fricHz2,
          fricQ2: spec.fricQ2,
          fricMix2: spec.fricMix2,
          f0Start, f0End,
          voicedFlag: Boolean(spec.voiced),
        });
        cursorMs += fricDur;
      } else {
        // Vowel, Diphthong, Liquid, Nasal, Aspirate, or Fricative
        const dur = Math.max(36, Math.round(spec.dur * stressMul * phraseFinalMul * whisperVowelMul * durMul));
        let fStart = spec.f.slice();
        let fEnd = (spec.fEnd ? spec.fEnd : spec.f).slice();

        // HH inherits the following vowel's vocal-tract shape!
        if (spec.type === 'aspirate' && nextSpec) {
          fStart = nextSpec.f.slice();
          fEnd = nextSpec.f.slice();
        }
        // Subtle rhotic coarticulation when a vowel precedes R ("four", "door", "are")
        if ((spec.type === 'vowel') && nextToken === 'R') {
          fEnd = [lerp(fStart[0], 450, 0.25), lerp(fStart[1], 1220, 0.35), lerp(fStart[2], 1720, 0.55), fStart[3], fStart[4]];
        }
        // Subtle nasal coarticulation after or before N/M
        const nasalTouch = (prevToken === 'N' || prevToken === 'M' || nextToken === 'N' || nextToken === 'M') && spec.type === 'vowel';

        segments.push({
          kind: spec.type,
          phoneme: base,
          wordIndex: wi,
          startMs: cursorMs,
          endMs: cursorMs + dur,
          fStart,
          fEnd,
          bw: spec.bw.slice(),
          av: spec.av || 0,
          af: spec.af || 0,
          ah: spec.ah || 0,
          an: spec.an || (nasalTouch ? 0.08 : 0),
          nasalZero: spec.nasalZero || 0,
          fricHz: spec.fricHz || 2800,
          fricQ: spec.fricQ || 1.8,
          fricHz2: spec.fricHz2 || 0,
          fricQ2: spec.fricQ2 || 1.8,
          fricMix2: spec.fricMix2 || 0,
          f0Start,
          f0End,
          voicedFlag: (spec.av || 0) >= 0.35,
          isDiphthong: spec.type === 'diphthong',
        });
        cursorMs += dur;
      }
    }

    const wordEndMs = Math.max(wordStartMs + 40, cursorMs);
    words.push({
      word: wm.raw,
      startMs: Math.round(wordStartMs * 10) / 10,
      endMs: Math.round(wordEndMs * 10) / 10,
    });

    // Inter-word / punctuation pause
    if (wi < wordMeta.length - 1) {
      let gapMs = isWhisper ? 135 : 42;
      if (wm.punct.includes('.') || wm.punct.includes('!') || wm.punct.includes('?')) {
        gapMs = isWhisper ? 320 : 275;
      } else if (wm.punct.includes(',') || wm.punct.includes(';') || wm.punct.includes(':')) {
        gapMs = isWhisper ? 200 : 155;
      }
      gapMs = Math.round(gapMs * durMul);
      const lastSeg = segments[segments.length - 1];
      segments.push({
        kind: 'silence',
        wordIndex: -1,
        startMs: cursorMs,
        endMs: cursorMs + gapMs,
        fStart: lastSeg ? lastSeg.fEnd.slice() : [500, 1500, 2500, 3500, 4150],
        fEnd:   lastSeg ? lastSeg.fEnd.slice() : [500, 1500, 2500, 3500, 4150],
        bw:     [120, 150, 200, 250, 290],
        av: 0, af: 0, ah: 0, an: 0,
        f0Start: baseF0 * 0.85,
        f0End: baseF0 * 0.85,
        voicedFlag: false,
      });
      cursorMs += gapMs;
    }
  }

  // Trailing tail: radio squelch click-out (~175 ms) or whisper dark-room reverb tail (~540 ms)
  const tailMs = isWhisper ? 540 : 185;
  const lastSeg = segments[segments.length - 1];
  segments.push({
    kind: 'silence',
    wordIndex: -1,
    startMs: cursorMs,
    endMs: cursorMs + tailMs,
    fStart: lastSeg ? lastSeg.fEnd.slice() : [500, 1500, 2500, 3500, 4150],
    fEnd:   lastSeg ? lastSeg.fEnd.slice() : [500, 1500, 2500, 3500, 4150],
    bw:     [120, 150, 200, 250, 290],
    av: 0, af: 0, ah: 0, an: 0,
    f0Start: baseF0 * 0.80,
    f0End: baseF0 * 0.78,
    voicedFlag: false,
  });
  cursorMs += tailMs;

  return {
    segments,
    words,
    totalMs: cursorMs,
    leadMs,
    tailMs,
    speechEndMs: cursorMs - tailMs,
  };
}

// ---------------------------------------------------------------------------
// DSP Building Blocks (All-Pole Klatt Resonator, Biquads, Schroeder Reverb)
// ---------------------------------------------------------------------------
class KlattResonator {
  constructor(sr = SAMPLE_RATE) {
    this.sr = sr;
    this.a = 1;
    this.b = 0;
    this.c = 0;
    this.y1 = 0;
    this.y2 = 0;
  }

  setParams(freq, bw) {
    const f = clamp(freq, 60, this.sr * 0.44);
    const b = clamp(bw, 30, 1800);
    const r = Math.exp((-Math.PI * b) / this.sr);
    this.c = -(r * r);
    this.b = 2 * r * Math.cos((2 * Math.PI * f) / this.sr);
    this.a = 1 - this.b - this.c;
  }

  process(x) {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class BiquadFilter {
  constructor(sr = SAMPLE_RATE) {
    this.sr = sr;
    this.b0 = 1; this.b1 = 0; this.b2 = 0;
    this.a1 = 0; this.a2 = 0;
    this.x1 = 0; this.x2 = 0;
    this.y1 = 0; this.y2 = 0;
  }

  setBandpass(freq, q) {
    const f = clamp(freq, 40, this.sr * 0.45);
    const Q = clamp(q, 0.3, 20);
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

  setNotch(freq, q) {
    const f = clamp(freq, 80, this.sr * 0.45);
    const Q = clamp(q, 0.4, 15);
    const w0 = (2 * Math.PI * f) / this.sr;
    const alpha = Math.sin(w0) / (2 * Q);
    const cosW0 = Math.cos(w0);
    const a0 = 1 + alpha;
    this.b0 = 1 / a0;
    this.b1 = (-2 * cosW0) / a0;
    this.b2 = 1 / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setLowpass(freq, q = 0.7071) {
    const f = clamp(freq, 40, this.sr * 0.45);
    const Q = clamp(q, 0.3, 12);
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
    const f = clamp(freq, 20, this.sr * 0.45);
    const Q = clamp(q, 0.3, 12);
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

  setPeaking(freq, q, gainDb) {
    const f = clamp(freq, 40, this.sr * 0.45);
    const Q = clamp(q, 0.3, 12);
    const A = Math.pow(10, gainDb / 40);
    const w0 = (2 * Math.PI * f) / this.sr;
    const alpha = Math.sin(w0) / (2 * Q);
    const cosW0 = Math.cos(w0);
    const a0 = 1 + alpha / A;
    this.b0 = (1 + alpha * A) / a0;
    this.b1 = (-2 * cosW0) / a0;
    this.b2 = (1 - alpha * A) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha / A) / a0;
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

// Smooth Rosenberg-C / LF-inspired glottal flow derivative pulse
// Produces rich, warm upper harmonics with realistic -12 dB/oct rolloff and zero harsh buzz
function glottalDerivativePulse(phi, openQuotient = 0.58) {
  const oq = clamp(openQuotient, 0.35, 0.85);
  const tp = oq * 0.70;
  if (phi < tp) {
    // Gentle rising positive lobe
    const u = phi / tp;
    return Math.sin(Math.PI * u) * 0.62;
  }
  if (phi < oq) {
    // Sharper negative glottal closing excitation (the main acoustic driver of formants)
    const u = (phi - tp) / (oq - tp);
    const s = Math.sin(Math.PI * u);
    return -1.45 * s * s;
  }
  // Brief smooth return phase toward zero
  const u = (phi - oq) / (1 - oq);
  return 0.14 * Math.exp(-u * 6.5);
}

// Multi-tap Schroeder dark-room reverb for the haunted interior voice inside House #4
function applyDarkRoomReverb(input, sr = SAMPLE_RATE, wetMix = 0.38) {
  const n = input.length;
  const out = new Float32Array(n);

  // Early reflections (wooden room walls & floor)
  const erDelays = [Math.round(0.0135 * sr), Math.round(0.0241 * sr), Math.round(0.0368 * sr)];
  const erGains = [0.28, -0.21, 0.15];

  // 4 mutually-prime damped comb filters
  const combTimes = [0.0297, 0.0371, 0.0439, 0.0523];
  const combFb = [0.78, 0.76, 0.75, 0.73];
  const combs = combTimes.map((t, idx) => ({
    buf: new Float32Array(Math.max(16, Math.round(t * sr))),
    pos: 0,
    fb: combFb[idx],
    lp: 0,
    damp: 0.34,
  }));

  // 2 cascaded allpass diffusers
  const apTimes = [0.0053, 0.0019];
  const allpasses = apTimes.map((t) => ({
    buf: new Float32Array(Math.max(8, Math.round(t * sr))),
    pos: 0,
    g: 0.66,
  }));

  for (let i = 0; i < n; i++) {
    const x = input[i];
    let er = 0;
    for (let e = 0; e < erDelays.length; e++) {
      const idx = i - erDelays[e];
      if (idx >= 0) er += input[idx] * erGains[e];
    }

    let combSum = 0;
    for (let c = 0; c < combs.length; c++) {
      const cb = combs[c];
      const delayed = cb.buf[cb.pos];
      // One-pole lowpass damping inside comb feedback for warm dark interior acoustics
      cb.lp = delayed * (1 - cb.damp) + cb.lp * cb.damp;
      cb.buf[cb.pos] = x + cb.lp * cb.fb;
      cb.pos = (cb.pos + 1) % cb.buf.length;
      combSum += delayed;
    }
    let wet = combSum * 0.25 + er * 0.55;

    for (let a = 0; a < allpasses.length; a++) {
      const ap = allpasses[a];
      const delayed = ap.buf[ap.pos];
      const v = wet + delayed * ap.g;
      ap.buf[ap.pos] = v;
      ap.pos = (ap.pos + 1) % ap.buf.length;
      wet = delayed - v * ap.g;
    }

    out[i] = x * (1 - wetMix * 0.45) + wet * wetMix;
  }

  return out;
}

// Walkie-talkie VHF radio chain: squelch click-in, 340-2900 Hz bandpass, warm tanh drive, VHF static floor, squelch click-out
function applyRadioPreset(speechBuf, leadMs, speechEndMs, sr, rng) {
  const n = speechBuf.length;
  const out = new Float32Array(n);

  // Two cascaded 2-pole HPFs at 340 Hz + 2-pole LPF at 2900 Hz + secondary gentle LPF at 3200 Hz
  // Keeps >90% spectral energy inside 340-2900 Hz while keeping consonants sharp and readable.
  const hp1 = new BiquadFilter(sr); hp1.setHighpass(340, 0.72);
  const hp2 = new BiquadFilter(sr); hp2.setHighpass(340, 0.72);
  const lp1 = new BiquadFilter(sr); lp1.setLowpass(2880, 0.78);
  const lp2 = new BiquadFilter(sr); lp2.setLowpass(3200, 0.65);
  const presence = new BiquadFilter(sr); presence.setPeaking(1920, 1.05, 4.3);

  // Dedicated VHF static bandpass filter (520-2550 Hz)
  const staticHp = new BiquadFilter(sr); staticHp.setHighpass(480, 0.75);
  const staticLp = new BiquadFilter(sr); staticLp.setLowpass(2550, 0.75);

  const leadSamples = Math.round((leadMs / 1000) * sr);
  const speechEndSample = Math.round((speechEndMs / 1000) * sr);

  // Measure speech RMS first to calibrate radio drive and static floor accurately
  let sqSum = 0;
  let activeCount = 0;
  for (let i = leadSamples; i < Math.min(n, speechEndSample); i++) {
    const v = speechBuf[i];
    if (Math.abs(v) > 0.008) {
      sqSum += v * v;
      activeCount++;
    }
  }
  const speechRms = Math.sqrt(sqSum / Math.max(1, activeCount)) || 0.1;
  const preDrive = 0.24 / speechRms;

  let envFollow = 0;
  const envAtk = Math.exp(-1 / (0.006 * sr));
  const envRel = Math.exp(-1 / (0.095 * sr));

  for (let i = 0; i < n; i++) {
    const tSec = i / sr;
    const tMs = tSec * 1000;

    // 1. Speech through 340-2900 Hz bandpass + presence + warm tanh saturation
    let s = speechBuf[i] * preDrive;
    s = hp1.process(s);
    s = hp2.process(s);
    s = presence.process(s);
    s = lp1.process(s);
    s = lp2.process(s);

    // Subtle analog compander / tanh soft saturation
    const driven = Math.tanh(s * 1.95) / Math.tanh(1.95);
    const absS = Math.abs(driven);
    envFollow = absS > envFollow ? envAtk * envFollow + (1 - envAtk) * absS : envRel * envFollow + (1 - envRel) * absS;

    // 2. Realistic VHF radio static floor (lightly ducked by speech, bursts on squelch in/out)
    let rawNoise = (rng() * 2 - 1);
    // Occasional faint RF micro-crackle impulse
    if (rng() < 0.00055) {
      rawNoise += (rng() * 2 - 1) * 4.2;
    }
    const bandNoise = staticLp.process(staticHp.process(rawNoise));

    // Carrier gate envelope: active from squelch-in (12ms) until squelch-out snap (n - 35ms)
    const gateEndMs = (n / sr) * 1000 - 38;
    const carrierOpen = smoothstep(8, 18, tMs) * (1 - smoothstep(gateEndMs - 8, gateEndMs + 4, tMs));

    // Slow VHF flutter
    const rfFlutter = 0.85 + 0.15 * Math.sin(2 * Math.PI * 3.4 * tSec + 0.6 * Math.sin(2 * Math.PI * 1.1 * tSec));
    const duck = 1.0 - clamp(envFollow * 1.35, 0, 0.55);
    let staticGain = 0.042 * rfFlutter * duck;

    // 3. Squelch click-in (PTT carrier snap + subtle 1180 Hz short chirp + short static burst)
    let squelch = 0;
    if (tMs >= 4 && tMs <= 22) {
      // Crisp PTT mechanical/carrier click
      const u = (tMs - 4) / 18;
      const env = Math.exp(-u * 6.5) * Math.sin(Math.PI * clamp(u * 2.5, 0, 1));
      squelch += (Math.sin(2 * Math.PI * 1650 * tSec) * 0.5 + (rng() * 2 - 1) * 0.5) * env * 0.42;
    }
    if (tMs >= 16 && tMs <= 76) {
      // Subtle 1180 Hz walkie-talkie squelch chirp
      const u = (tMs - 16) / 60;
      const env = smoothstep(0, 0.16, u) * (1 - smoothstep(0.75, 1.0, u));
      squelch += Math.sin(2 * Math.PI * 1180 * tSec) * env * 0.19;
      staticGain += 0.095 * env;
    }
    if (tMs >= 76 && tMs <= 135) {
      const u = (tMs - 76) / 59;
      staticGain += 0.055 * (1 - u);
    }

    // 4. Squelch click-out (brief static tail + sharp squelch snap)
    const outStartMs = speechEndMs + 18;
    if (tMs >= outStartMs && tMs <= gateEndMs + 12) {
      const u = clamp((tMs - outStartMs) / Math.max(20, gateEndMs - outStartMs), 0, 1);
      // Brief rising static burst right before squelch closes
      staticGain += 0.115 * Math.sin(Math.PI * Math.min(1, u * 1.05));
      if (tMs >= gateEndMs - 24 && tMs <= gateEndMs + 4) {
        const snapU = (tMs - (gateEndMs - 24)) / 28;
        const snapEnv = Math.sin(Math.PI * clamp(snapU, 0, 1));
        squelch += (Math.sin(2 * Math.PI * 960 * tSec) * 0.14 + (rng() * 2 - 1) * 0.28) * snapEnv;
      }
    }

    out[i] = driven * 0.92 + bandNoise * staticGain * carrierOpen + squelch;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Peak Normalization + Transparent Soft-Knee Peak Limiter (Zero Clipping)
// ---------------------------------------------------------------------------
function normalizeAndLimit(samples, sr, targetActiveRmsDb = -14.2, peakCeiling = 0.88) {
  const n = samples.length;
  const out = new Float32Array(n);

  // 1. DC blocker
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < n; i++) {
    const x = samples[i];
    const y = x - prevX + 0.996 * prevY;
    prevX = x;
    prevY = y;
    out[i] = y;
  }

  // 2. Measure active RMS (samples above -40 dBFS relative to peak)
  let rawPeak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(out[i]);
    if (a > rawPeak) rawPeak = a;
  }
  if (rawPeak < 1e-7) return out;

  const gate = rawPeak * 0.04;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = out[i];
    if (Math.abs(v) >= gate) {
      sumSq += v * v;
      count++;
    }
  }
  const activeRms = Math.sqrt(sumSq / Math.max(1, count)) || rawPeak * 0.25;
  const targetRms = Math.pow(10, targetActiveRmsDb / 20);
  const gain = clamp(targetRms / activeRms, 0.1, 18.0);

  // 3. Apply gain + smooth soft-knee saturation limiter strictly capped at peakCeiling
  const knee = peakCeiling * 0.76;
  const headroom = peakCeiling - knee;
  for (let i = 0; i < n; i++) {
    const v = out[i] * gain;
    const av = Math.abs(v);
    if (av <= knee) {
      out[i] = v;
    } else {
      const excess = (av - knee) / headroom;
      const compressed = knee + headroom * Math.tanh(excess);
      out[i] = Math.sign(v) * Math.min(peakCeiling, compressed);
    }
  }

  // 4. Micro edge fades (4 ms in, 8 ms out) to guarantee zero boundary click
  const fadeIn = Math.min(Math.round(0.004 * sr), Math.floor(n / 8));
  const fadeOut = Math.min(Math.round(0.008 * sr), Math.floor(n / 6));
  for (let i = 0; i < fadeIn; i++) {
    out[i] *= i / fadeIn;
  }
  for (let i = 0; i < fadeOut; i++) {
    out[n - 1 - i] *= i / fadeOut;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Core Utterance Synthesizer (Pure Math, Identical in Node & Browser)
// ---------------------------------------------------------------------------
export function synthesizeUtterance(textOrId, options = {}) {
  const lineSpec = typeof textOrId === 'string' && DIALOGUE_LINES[textOrId] ? DIALOGUE_LINES[textOrId] : null;
  const text = lineSpec ? lineSpec.text : String(textOrId || '').trim();
  const id = options.id || (lineSpec ? lineSpec.id : null);
  const preset = options.preset || (lineSpec ? lineSpec.preset : 'radio');
  const isWhisper = preset === 'whisper';

  // Deterministic seed derived from text + preset
  let seed = options.seed || 2166136261;
  const seedKey = `${preset}:${text}`;
  for (let i = 0; i < seedKey.length; i++) {
    seed = Math.imul(seed ^ seedKey.charCodeAt(i), 16777619) >>> 0;
  }
  const rng = createRng(seed);

  const timeline = buildSpeechTimeline(text, { ...options, preset });
  const totalSamples = Math.max(1, Math.round((timeline.totalMs / 1000) * SAMPLE_RATE));
  const rawBuf = new Float32Array(totalSamples);

  // 5 cascaded Klatt vocal-tract formant resonators (F1..F5)
  const cascade = [
    new KlattResonator(SAMPLE_RATE),
    new KlattResonator(SAMPLE_RATE),
    new KlattResonator(SAMPLE_RATE),
    new KlattResonator(SAMPLE_RATE),
    new KlattResonator(SAMPLE_RATE),
  ];

  // Nasal murmur pole (265 Hz) + oral anti-formant notch
  const nasalPole = new KlattResonator(SAMPLE_RATE);
  nasalPole.setParams(265, 75);
  const nasalNotch = new BiquadFilter(SAMPLE_RATE);
  nasalNotch.setNotch(1150, 2.5);

  // Dual parallel frication noise resonators for crisp s/sh/f/th/ch/t/k
  const fricBp1 = new BiquadFilter(SAMPLE_RATE);
  const fricBp2 = new BiquadFilter(SAMPLE_RATE);
  // Subtle spectral tilt lowpass on glottal excitation
  const glottalTilt = new BiquadFilter(SAMPLE_RATE);
  glottalTilt.setLowpass(isWhisper ? 1350 : 2800, 0.65);

  // Voice-bar lowpass for voiced stop closures (b, d, g)
  const voiceBarLp = new BiquadFilter(SAMPLE_RATE);
  voiceBarLp.setLowpass(240, 0.8);

  // Smoothly tracked formant & amplitude state (coarticulation)
  const curF = [500, 1500, 2500, 3500, 4150];
  const curBw = [90, 110, 160, 220, 260];
  let curAv = 0;
  let curAf = 0;
  let curAh = 0;
  let curAn = 0;
  let curF0 = isWhisper ? 71 : 114;

  // Frame telemetry capture (~60 fps: 16.6667 ms step)
  const frameStepMs = 1000 / 60;
  const frameCount = Math.max(1, Math.ceil(timeline.totalMs / frameStepMs));
  const frameTargets = new Array(frameCount);
  for (let fi = 0; fi < frameCount; fi++) {
    frameTargets[fi] = { f1: 500, f2: 1500, f3: 2500, voiced: false };
  }

  let glottalPhase = 0;
  let prevRad = 0;
  let pinkState = 0;
  let segIdx = 0;
  const segs = timeline.segments;

  // Update filter coefficients every 48 samples (1 ms) for buttery coarticulation
  const ctrlStep = 48;
  let nextFrameIdx = 0;

  for (let i = 0; i < totalSamples; i++) {
    const tMs = (i / SAMPLE_RATE) * 1000;

    while (segIdx < segs.length - 1 && tMs >= segs[segIdx].endMs) {
      segIdx++;
    }
    const seg = segs[segIdx];
    const segDur = Math.max(1, seg.endMs - seg.startMs);
    const localT = clamp((tMs - seg.startMs) / segDur, 0, 1);

    if (i % ctrlStep === 0) {
      // Diphthongs hold slightly on onset then glide smoothly across 20%..88%
      const glideT = seg.isDiphthong ? smoothstep(0.18, 0.88, localT) : localT;
      const targetF0 = lerp(seg.f0Start, seg.f0End, localT);

      // Faster parameter snap on bursts/stops, smooth coarticulation on vowels/liquids
      const isTransient = seg.kind === 'burst' || seg.kind === 'closure';
      const fAlpha = isTransient ? 0.55 : 0.14;
      const ampAlpha = isTransient ? 0.62 : 0.24;

      for (let k = 0; k < 5; k++) {
        const tf = lerp(seg.fStart[k], seg.fEnd[k], glideT);
        curF[k] += (tf - curF[k]) * fAlpha;
        curBw[k] += (seg.bw[k] - curBw[k]) * fAlpha;
        cascade[k].setParams(curF[k], curBw[k]);
      }

      // Segment envelope shaping (clean attack/release on consonants & silence boundaries)
      let segEnv = 1.0;
      if (seg.kind === 'burst') {
        segEnv = Math.exp(-localT * 3.2) * smoothstep(0, 0.12, localT);
      } else if (seg.kind === 'fricative' || seg.kind === 'voiced_fricative') {
        segEnv = smoothstep(0, 0.16, localT) * (1 - 0.35 * smoothstep(0.82, 1.0, localT));
      } else if (seg.kind === 'vowel' || seg.kind === 'diphthong') {
        segEnv = smoothstep(0, 0.08, localT) * (1 - 0.12 * smoothstep(0.88, 1.0, localT));
      }

      curAv += (seg.av * segEnv - curAv) * ampAlpha;
      curAf += (seg.af * segEnv - curAf) * ampAlpha;
      curAh += (seg.ah * segEnv - curAh) * ampAlpha;
      curAn += ((seg.an || 0) * segEnv - curAn) * ampAlpha;
      curF0 += (targetF0 - curF0) * 0.12;

      if (seg.nasalZero > 0) {
        nasalNotch.setNotch(seg.nasalZero, 2.2);
      }
      if (seg.af > 0.01) {
        fricBp1.setBandpass(seg.fricHz || 2800, seg.fricQ || 1.8);
        if (seg.fricHz2 > 0) {
          fricBp2.setBandpass(seg.fricHz2, seg.fricQ2 || 1.8);
        }
      }
    }

    // Record exact formant targets at each 60fps telemetry tick
    while (nextFrameIdx < frameCount && tMs >= nextFrameIdx * frameStepMs) {
      const whisperResonant = isWhisper && (curAv > 0.18 || curAh > 0.25);
      frameTargets[nextFrameIdx] = {
        f1: Math.round(curF[0]),
        f2: Math.round(curF[1]),
        f3: Math.round(curF[2]),
        voiced: seg.voicedFlag || whisperResonant,
      };
      nextFrameIdx++;
    }

    // Organic eerie pitch micro-flutter + subtle cycle jitter
    const tSec = i / SAMPLE_RATE;
    const flutter = 1.0 + 0.0065 * Math.sin(2 * Math.PI * 5.3 * tSec) + 0.004 * Math.sin(2 * Math.PI * 11.7 * tSec);
    const jitter = 1.0 + (rng() - 0.5) * 0.008;
    const instF0 = clamp(curF0 * flutter * jitter, 42, 340);

    glottalPhase += instF0 / SAMPLE_RATE;
    if (glottalPhase >= 1) glottalPhase -= 1;

    // White and warm pink-tinted breath noise
    const white = rng() * 2 - 1;
    pinkState = 0.72 * pinkState + 0.28 * white;

    // Glottal pulse excitation
    const openQ = isWhisper ? 0.72 : 0.58;
    const glottalRaw = glottalDerivativePulse(glottalPhase, openQ);
    const glottal = glottalTilt.process(glottalRaw);

    // Whisper preset blends 45% dark low-pitched voiced glottal + 55% breathy formant whisper noise
    let tractInput = 0;
    if (isWhisper) {
      const breathNoise = (pinkState * 0.65 + white * 0.35) * (0.85 + 0.25 * Math.sin(Math.PI * glottalPhase));
      const voicePart = glottal * curAv * 0.52;
      const whisperPart = breathNoise * (curAv * 0.62 + curAh * 0.85);
      tractInput = voicePart + whisperPart;
    } else {
      const aspMod = 1.0 + 0.28 * Math.sin(Math.PI * glottalPhase);
      tractInput = glottal * curAv * 0.92 + (pinkState * 0.55 + white * 0.45) * curAh * 0.52 * aspMod;
    }

    // Pass vocal excitation through 5-formant cascade
    let vocal = tractInput;
    for (let k = 0; k < 5; k++) {
      vocal = cascade[k].process(vocal);
    }

    // Apply nasal anti-formant notch & add low nasal murmur during M/N/NG
    if (curAn > 0.02) {
      const notched = nasalNotch.process(vocal);
      const murmur = nasalPole.process(glottal * curAn * (isWhisper ? 0.55 : 0.95));
      vocal = lerp(vocal, notched * 0.55 + murmur * 0.75, clamp(curAn * 1.15, 0, 1));
    }

    // Voiced stop closure voice-bar
    if (seg.isVoiceBar && curAv > 0.01) {
      vocal = voiceBarLp.process(glottal * curAv * 0.9);
    }

    // Lip radiation (+6 dB/oct 1st-order differentiator)
    const radiated = vocal - 0.955 * prevRad;
    prevRad = vocal;

    // Parallel frication & plosive burst noise branch
    let fricOut = 0;
    if (curAf > 0.005) {
      let f1Out = fricBp1.process(white);
      if (seg.fricHz2 > 0 && seg.fricMix2 > 0) {
        const f2Out = fricBp2.process(white);
        f1Out = f1Out * (1 - seg.fricMix2) + f2Out * seg.fricMix2;
      }
      // Subtle voicing modulation on voiced fricatives (Z, V, DH)
      const voiceMod = curAv > 0.15 ? (0.72 + 0.28 * glottalRaw) : 1.0;
      fricOut = f1Out * curAf * (isWhisper ? 0.62 : 0.78) * voiceMod;
    }

    rawBuf[i] = radiated * 0.78 + fricOut;
  }

  // Apply preset acoustic environment
  let processed;
  if (isWhisper) {
    // Warm dark interior room shape + Schroeder dark-room reverb
    const darkShelf = new BiquadFilter(SAMPLE_RATE);
    darkShelf.setLowpass(3600, 0.65);
    const subWarm = new BiquadFilter(SAMPLE_RATE);
    subWarm.setHighpass(65, 0.707);
    const shaped = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) {
      shaped[i] = darkShelf.process(subWarm.process(rawBuf[i]));
    }
    const reverbed = applyDarkRoomReverb(shaped, SAMPLE_RATE, 0.44);
    processed = normalizeAndLimit(reverbed, SAMPLE_RATE, -11.8, 0.87);
  } else if (preset === 'radio') {
    const radioed = applyRadioPreset(rawBuf, timeline.leadMs, timeline.speechEndMs, SAMPLE_RATE, rng);
    processed = normalizeAndLimit(radioed, SAMPLE_RATE, -11.9, 0.87);
  } else {
    processed = normalizeAndLimit(rawBuf, SAMPLE_RATE, -12.4, 0.87);
  }

  // Compute exact 60fps envelopeFrames from final processed waveform + tracked formants
  const samplesPerFrame = SAMPLE_RATE / 60;
  const envelopeFrames = new Array(frameCount);
  let maxLocalRms = 1e-6;
  const localRmsArr = new Float32Array(frameCount);

  for (let fi = 0; fi < frameCount; fi++) {
    const startS = Math.floor(fi * samplesPerFrame);
    const endS = Math.min(totalSamples, Math.ceil((fi + 1) * samplesPerFrame));
    let sumSq = 0;
    const len = Math.max(1, endS - startS);
    for (let s = startS; s < endS; s++) {
      const v = processed[s];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / len);
    localRmsArr[fi] = rms;
    if (rms > maxLocalRms) maxLocalRms = rms;
  }

  // Smooth energy slightly for clean visual Chladni responsiveness
  let smoothEnergy = 0;
  for (let fi = 0; fi < frameCount; fi++) {
    const norm = clamp(localRmsArr[fi] / Math.max(0.18, maxLocalRms), 0, 1);
    const perceptual = Math.pow(norm, 0.68);
    smoothEnergy = perceptual > smoothEnergy
      ? smoothEnergy * 0.25 + perceptual * 0.75
      : smoothEnergy * 0.55 + perceptual * 0.45;
    const ft = frameTargets[fi] || frameTargets[frameTargets.length - 1];
    envelopeFrames[fi] = {
      timeMs: Math.round(fi * frameStepMs * 100) / 100,
      energy: Math.round(smoothEnergy * 1000) / 1000,
      f1: ft.f1,
      f2: ft.f2,
      f3: ft.f3,
      voiced: ft.voiced && smoothEnergy > 0.08,
    };
  }

  const durationMs = Math.round((processed.length / SAMPLE_RATE) * 1000 * 100) / 100;

  return {
    id,
    text,
    preset,
    samples: processed,
    sampleRate: SAMPLE_RATE,
    durationMs,
    words: timeline.words,
    envelopeFrames,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Telemetry Sampler (60fps Kinetic Subtitles + Chladni Sync)
// ---------------------------------------------------------------------------
export function sampleTelemetry(utterance, elapsedMs) {
  if (!utterance || typeof elapsedMs !== 'number' || Number.isNaN(elapsedMs)) {
    return { activeWordIndex: -1, energy: 0, f1: 500, f2: 1500, f3: 2500, voiced: false };
  }

  const { words = [], envelopeFrames = [], durationMs = 0 } = utterance;
  if (elapsedMs < 0 || elapsedMs > durationMs + 50 || envelopeFrames.length === 0) {
    return { activeWordIndex: -1, energy: 0, f1: 500, f2: 1500, f3: 2500, voiced: false };
  }

  // Active word index: stays cleanly latched to the latest begun word through short inter-word gaps
  let activeWordIndex = -1;
  if (words.length > 0 && elapsedMs >= words[0].startMs) {
    const lastEnd = words[words.length - 1].endMs;
    if (elapsedMs <= Math.max(durationMs, lastEnd + 220)) {
      for (let i = 0; i < words.length; i++) {
        if (elapsedMs >= words[i].startMs) {
          activeWordIndex = i;
        } else {
          break;
        }
      }
    }
  }

  // Interpolate envelopeFrames at 60fps
  const framePos = clamp((elapsedMs / 1000) * 60, 0, envelopeFrames.length - 1);
  const idx0 = Math.floor(framePos);
  const idx1 = Math.min(envelopeFrames.length - 1, idx0 + 1);
  const frac = framePos - idx0;

  const f0 = envelopeFrames[idx0];
  const f1 = envelopeFrames[idx1];

  return {
    activeWordIndex,
    energy: lerp(f0.energy, f1.energy, frac),
    f1: lerp(f0.f1, f1.f1, frac),
    f2: lerp(f0.f2, f1.f2, frac),
    f3: lerp(f0.f3, f1.f3, frac),
    voiced: frac < 0.5 ? f0.voiced : f1.voiced,
  };
}

// ---------------------------------------------------------------------------
// Live Browser Web Audio Player Wrapper
// ---------------------------------------------------------------------------
export function createVoicePlayer(audioCtx) {
  const cache = new Map();
  let activeSource = null;
  let activeGain = null;
  let masterVolume = 0.92;

  function resolveKey(lineIdOrText, options = {}) {
    const lineSpec = typeof lineIdOrText === 'string' && DIALOGUE_LINES[lineIdOrText] ? DIALOGUE_LINES[lineIdOrText] : null;
    const text = lineSpec ? lineSpec.text : String(lineIdOrText || '').trim();
    const preset = options.preset || (lineSpec ? lineSpec.preset : 'radio');
    return `${preset}|${options.pitchScale || ''}|${options.rateScale || ''}|${text}`;
  }

  function getUtterance(lineIdOrText, options = {}) {
    const key = resolveKey(lineIdOrText, options);
    let utt = cache.get(key);
    if (!utt) {
      utt = synthesizeUtterance(lineIdOrText, options);
      cache.set(key, utt);
    }
    return utt;
  }

  function stop() {
    if (activeSource) {
      try {
        activeSource.stop();
        activeSource.disconnect();
      } catch (_) {
        // Ignore already-stopped source
      }
      activeSource = null;
    }
    if (activeGain) {
      try {
        activeGain.disconnect();
      } catch (_) {
        // Ignore
      }
      activeGain = null;
    }
  }

  function play(lineIdOrText, options = {}) {
    const utterance = getUtterance(lineIdOrText, options);
    if (options.interrupt !== false) {
      stop();
    }

    let startedAtCtxSec = null;
    if (audioCtx && audioCtx.state !== 'closed' && typeof audioCtx.createBuffer === 'function') {
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      const buffer = audioCtx.createBuffer(1, utterance.samples.length, utterance.sampleRate);
      buffer.getChannelData(0).set(utterance.samples);

      const src = audioCtx.createBufferSource();
      src.buffer = buffer;

      const gainNode = audioCtx.createGain();
      const vol = typeof options.volume === 'number' ? options.volume : masterVolume;
      gainNode.gain.setValueAtTime(vol, audioCtx.currentTime);

      src.connect(gainNode);
      gainNode.connect(options.destination || audioCtx.destination);

      const startAt = audioCtx.currentTime + (options.delaySec || 0);
      startedAtCtxSec = startAt;
      src.start(startAt);

      activeSource = src;
      activeGain = gainNode;
      src.onended = () => {
        if (activeSource === src) {
          activeSource = null;
          activeGain = null;
        }
      };
    }

    return {
      utterance,
      stop,
      getElapsedMs: () => {
        if (startedAtCtxSec !== null && audioCtx) {
          return Math.max(0, (audioCtx.currentTime - startedAtCtxSec) * 1000);
        }
        return 0;
      },
    };
  }

  return {
    play,
    stop,
    getUtterance,
    sampleTelemetry,
    setVolume(v) {
      masterVolume = clamp(v, 0, 1.5);
      if (activeGain && audioCtx) {
        activeGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.03);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Standard 16-bit Signed Mono PCM RIFF/WAVE Encoder (Node & Browser)
// ---------------------------------------------------------------------------
export function encodeWavMono16(samples, sampleRate = SAMPLE_RATE) {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true);  // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true);  // NumChannels = 1 (Mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true);  // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = clamp(samples[i], -1, 1);
    const int16 = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    view.setInt16(offset, clamp(int16, -32768, 32767), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}
