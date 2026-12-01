// THE FOURTH WINDOW — Micro-Story State Machine
// ?demo=1: 100% locked ~36.5s deterministic 5-act showcase (zero gameplay/HUD regressions)
// Manual mode (/): Tense 3-5 min 4-Act horror patrol with oil, Hollow Stalker stealth,
// Cottage 1 blackout, optional Iron Storm-Bolt, and 3 real endings.

import * as VoiceSynth from './voiceSynth.js';

export const WORLD_WAYPOINTS = Object.freeze({
  start: Object.freeze({ x: -11.2, z: 5.2 }),
  campfire: Object.freeze({ x: -13.2, z: 3.6 }),
  signpost: Object.freeze({ x: -9.6, z: 2.8 }),
  well: Object.freeze({ x: -10.0, z: 7.6 }),
  cottage1: Object.freeze({ x: -6.2, z: -0.6, triggerX: -5.6, triggerZ: 2.8 }),
  bridgeWest: Object.freeze({ x: 0.5, z: 0.2 }),
  bridgeMid: Object.freeze({ x: 4.0, z: -0.1 }),
  bridgeEast: Object.freeze({ x: 7.5, z: -0.4 }),
  waterwheel: Object.freeze({ x: 6.4, z: -4.2 }),
  millBench: Object.freeze({ x: 7.55, z: -2.55 }),
  cottage2: Object.freeze({ x: 11.8, z: 3.8, triggerX: 11.0, triggerZ: 0.2 }),
  cottage3: Object.freeze({ x: 15.6, z: -5.2, triggerX: 15.2, triggerZ: -1.6 }),
  mistGate: Object.freeze({ x: 19.2, z: -2.1 }),
  house4Porch: Object.freeze({ x: 21.4, z: -2.5 }),
  house4: Object.freeze({ x: 24.2, z: -5.4, doorWorldX: 22.8, doorWorldZ: -3.8 }),
});

const MANUAL_RADIO_FALLBACK = Object.freeze({
  checkFirst: 'Check all three occupied cottages first, Watchman.',
  blackout: 'Watchman. Cottage one just went dark. Go back across the bridge.',
  flee: 'Watchman. Why is your lantern still on the porch?',
});

// Safe walkable lane polyline matching world.js LANE_POINTS for guaranteed-safe Stalker knockback
const SAFE_LANE_POLY = Object.freeze([
  Object.freeze({ x: -11.2, z: 5.2 }),
  Object.freeze({ x: -8.6, z: 3.8 }),
  Object.freeze({ x: -5.6, z: 2.8 }),
  Object.freeze({ x: -2.2, z: 1.3 }),
  Object.freeze({ x: 0.5, z: 0.2 }),
  Object.freeze({ x: 4.0, z: -0.1 }),
  Object.freeze({ x: 7.5, z: -0.4 }),
  Object.freeze({ x: 11.0, z: 0.2 }),
  Object.freeze({ x: 13.4, z: -0.7 }),
  Object.freeze({ x: 15.2, z: -1.6 }),
  Object.freeze({ x: 16.8, z: -1.82 }),
]);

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

function smootherstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function dist2D(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

// Compute a guaranteed-walkable knockback point `distance` units along SAFE_LANE_POLY away from Stalker
function computeSafeLaneKnockback(px, pz, stalkerX, distance = 3.2) {
  let segLens = [];
  let totalLen = 0;
  for (let i = 0; i < SAFE_LANE_POLY.length - 1; i++) {
    const l = dist2D(
      SAFE_LANE_POLY[i].x,
      SAFE_LANE_POLY[i].z,
      SAFE_LANE_POLY[i + 1].x,
      SAFE_LANE_POLY[i + 1].z
    );
    segLens.push(l);
    totalLen += l;
  }

  // Project player onto closest point along SAFE_LANE_POLY
  let bestS = 0;
  let bestDistSq = Infinity;
  let accum = 0;
  for (let i = 0; i < SAFE_LANE_POLY.length - 1; i++) {
    const a = SAFE_LANE_POLY[i];
    const b = SAFE_LANE_POLY[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 1e-6 ? clamp(((px - a.x) * dx + (pz - a.z) * dz) / lenSq, 0, 1) : 0;
    const qx = a.x + dx * u;
    const qz = a.z + dz * u;
    const dSq = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestS = accum + u * segLens[i];
    }
    accum += segLens[i];
  }

  // Push away from Stalker along the lane
  const dir = px >= stalkerX ? 1 : -1;
  const targetS = clamp(bestS + dir * distance, 0.5, totalLen - 0.5);

  let walk = 0;
  for (let i = 0; i < SAFE_LANE_POLY.length - 1; i++) {
    const segLen = segLens[i];
    if (targetS <= walk + segLen || i === SAFE_LANE_POLY.length - 2) {
      const u = segLen > 1e-6 ? clamp((targetS - walk) / segLen, 0, 1) : 0;
      const a = SAFE_LANE_POLY[i];
      const b = SAFE_LANE_POLY[i + 1];
      return {
        x: lerp(a.x, b.x, u),
        z: lerp(a.z, b.z, u),
      };
    }
    walk += segLen;
  }
  return { x: WORLD_WAYPOINTS.start.x, z: WORLD_WAYPOINTS.start.z };
}

// Physical stick-slip door creak curve: slow latch breakaway, steady heavy swing, eerie settle
function easeDoorOpen(u) {
  const t = clamp(u, 0, 1);
  const base = smootherstep(0, 1, t);
  const stickSlip = -0.022 * Math.sin(t * Math.PI * 5.0) * (1 - t);
  return clamp(base + stickSlip, 0, 1);
}

// Sharp lightning bolt + quick double-flicker + eerie secondary sheet-lightning pulse
// so both primary strike (t5 + 3.05s = 31.45s) and whisper climax peak (t5 + 4.30s = 32.70s)
// cleanly illuminate the tall motionless silhouette inside House #4's open doorway.
function evaluateLightningFlash(dtSinceStrike) {
  if (dtSinceStrike < 0 || dtSinceStrike > 2.25) return 0;

  let intensity = 0;
  // Primary blinding strike (0.00s .. 0.24s)
  if (dtSinceStrike < 0.08) {
    intensity = Math.max(intensity, smoothstep(0.0, 0.075, dtSinceStrike));
  } else if (dtSinceStrike < 0.24) {
    intensity = Math.max(intensity, 1.0 - 0.48 * ((dtSinceStrike - 0.08) / 0.16));
  }

  // Sharp double-flicker rebound (0.20s .. 0.62s)
  if (dtSinceStrike >= 0.2 && dtSinceStrike < 0.62) {
    const rebound =
      dtSinceStrike < 0.29
        ? smoothstep(0.2, 0.29, dtSinceStrike) * 0.84
        : 0.84 * Math.exp(-(dtSinceStrike - 0.29) * 5.2);
    intensity = Math.max(intensity, rebound);
  }

  // Secondary eerie sheet-lightning shimmer during "Come inside." (0.95s .. 2.15s, peaks ~0.68 at 1.32s / t=32.70s)
  if (dtSinceStrike >= 0.95 && dtSinceStrike <= 2.15) {
    const rise = smoothstep(0.95, 1.28, dtSinceStrike);
    const fall = Math.exp(-Math.max(0, dtSinceStrike - 1.36) * 3.4);
    intensity = Math.max(intensity, 0.68 * rise * fall);
  }

  return clamp(intensity, 0, 1);
}

// Shock strobe lightning envelope during manual Ending I ('answered') as the silhouette advances
function evaluateAnsweredStrobe(eTime) {
  if (eTime < 0 || eTime > 1.6) return 0;
  let flash = 0;
  if (eTime < 0.28) {
    flash = Math.max(flash, smoothstep(0, 0.06, eTime) * Math.exp(-Math.max(0, eTime - 0.07) * 6.5));
  }
  if (eTime >= 0.3 && eTime < 0.72) {
    flash = Math.max(
      flash,
      0.86 * smoothstep(0.3, 0.36, eTime) * Math.exp(-Math.max(0, eTime - 0.37) * 6.0)
    );
  }
  if (eTime >= 0.76 && eTime < 1.35) {
    flash = Math.max(
      flash,
      0.74 * smoothstep(0.76, 0.85, eTime) * Math.exp(-Math.max(0, eTime - 0.88) * 5.0)
    );
  }
  return clamp(flash, 0, 1);
}

// Fallback telemetry sampler if custom voiceSynth omits sampleTelemetry
function fallbackSampleTelemetry(utterance, elapsedMs) {
  if (!utterance || elapsedMs < 0 || elapsedMs > (utterance.durationMs || 0) + 50) {
    return { activeWordIndex: -1, energy: 0, f1: 480, f2: 1420, f3: 2450, voiced: false };
  }
  const words = utterance.words || [];
  let activeWordIndex = -1;
  for (let i = 0; i < words.length; i++) {
    if (elapsedMs >= words[i].startMs) {
      activeWordIndex = i;
    } else {
      break;
    }
  }
  const frames = utterance.envelopeFrames || [];
  if (frames.length === 0) {
    return { activeWordIndex, energy: 0, f1: 480, f2: 1420, f3: 2450, voiced: false };
  }
  const idx = clamp(Math.floor((elapsedMs / 1000) * 60), 0, frames.length - 1);
  const f = frames[idx];
  return {
    activeWordIndex,
    energy: f.energy || 0,
    f1: f.f1 || 480,
    f2: f.f2 || 1420,
    f3: f.f3 || 2450,
    voiced: Boolean(f.voiced),
  };
}

/**
 * Create the micro-story controller for both ?demo=1 and 4-Act manual patrol mode.
 */
export function createStory(options = {}) {
  const voicePlayer = options.voicePlayer || null;
  const sfxEngine = options.sfxEngine || null;
  const synthesizeUtterance = options.synthesizeUtterance || VoiceSynth.synthesizeUtterance;
  const dialogueLines = options.DIALOGUE_LINES || VoiceSynth.DIALOGUE_LINES;
  const sampleTelemetry =
    options.sampleTelemetry ||
    (voicePlayer && typeof voicePlayer.sampleTelemetry === 'function'
      ? voicePlayer.sampleTelemetry
      : VoiceSynth.sampleTelemetry || fallbackSampleTelemetry);
  const autoLanternSfx = options.autoLanternSfx !== false;

  // Cache synthesized utterances so deterministic headless stepping never re-synthesizes on reset
  const utteranceCache = new Map();

  function getCachedUtterance(lineIdOrText, presetOverride = null) {
    const spec = dialogueLines && dialogueLines[lineIdOrText] ? dialogueLines[lineIdOrText] : null;
    const text = spec ? spec.text : String(lineIdOrText);
    const preset = presetOverride || (spec ? spec.preset : 'radio');
    const cacheKey = `${preset}|${text}`;
    if (utteranceCache.has(cacheKey)) {
      return utteranceCache.get(cacheKey);
    }
    let utt = null;
    if (voicePlayer && typeof voicePlayer.getUtterance === 'function') {
      utt = voicePlayer.getUtterance(spec ? lineIdOrText : text, { preset });
    } else if (typeof synthesizeUtterance === 'function') {
      utt = synthesizeUtterance(text, { preset });
    }
    if (utt) {
      utteranceCache.set(cacheKey, utt);
    }
    return utt;
  }

  // Shared core story state
  let act = 1;
  let housesLit = 0;
  let twistActive = false;
  let timeLabel = '03:14 AM';

  let watchStartedAt = -1;
  let introFired = false;
  let bellFired = false;
  let act4Started = false;
  let act4StartTime = -1;
  let warningFired = false;

  let act5Started = false;
  let act5StartTime = -1;
  let radioStaticFired = false;
  let doorCreakFired = false;
  let thunderFired = false;
  let whisperFired = false;
  let lanternDieFired = false;

  // Manual 4-Act Patrol state (strictly inert when isDemo === true)
  let manualAct = 1; // 1: Inspect 3 houses | 2: Blackout & Stalker | 3: Relight, Bolt & House 4 | 4: Porch & 3 Endings
  let checked = { 1: false, 2: false, 3: false };
  let cottage1Lit = 1;
  let house4Lit = 1;
  let act3RelightTime = -1;
  let act3Awakened = false;
  let act3Unlocked = false;
  let mistBlockedRemindAt = -999;

  // Lantern oil & optional Iron Storm-Bolt (manual only)
  let lanternOil = 1.0;
  let boltVisible = false;
  let hasBolt = false;

  // Hollow Stalker state (manual Act II & III only)
  let stalkerVisible = false;
  let stalkerX = 2.4;
  let stalkerZ = -3.6;
  let stalkerYaw = 0;
  let stalkerOpacity = 0;
  let stalkerAgitation = 0;
  let stalkerCooldown = 0;
  let heartbeatTimer = 0;
  let stalkerCatchTime = -999;
  let knockbackTarget = null;

  // Manual Act IV interactive 3-ending state (unused in ?demo=1)
  let act5ChoiceActive = false;
  let choiceStartTime = -1;
  let choiceStartDoorDist = 99;
  let fleeWarningFired = false;
  let endingId = null; // null | 'answered' | 'left_behind' | 'sealed'
  let endingStartTime = -1;
  let sealedKnock1Fired = false;
  let sealedKnock2Fired = false;
  let sealedSnuffApplied = false;

  let lastElapsedSec = 0;
  let lastLanternEquipped = null;
  let lastLanternLogMs = -9999;

  // Active voice subtitle playback tracker (simulation-clock anchored for 100% deterministic sync)
  let activeVoice = null; // { id, preset, text, startSec, utterance }

  // Brief manual inspect note (non-voiced, replaced immediately on new [E] inspect)
  let activeNote = null; // { id, text, startSec, durationSec }

  // Deterministic monotonic audio event timeline
  let audioTimeline = [];

  function reset() {
    act = 1;
    housesLit = 0;
    twistActive = false;
    timeLabel = '03:14 AM';

    watchStartedAt = -1;
    introFired = false;
    bellFired = false;
    act4Started = false;
    act4StartTime = -1;
    warningFired = false;

    act5Started = false;
    act5StartTime = -1;
    radioStaticFired = false;
    doorCreakFired = false;
    thunderFired = false;
    whisperFired = false;
    lanternDieFired = false;

    manualAct = 1;
    checked = { 1: false, 2: false, 3: false };
    cottage1Lit = 1;
    house4Lit = 1;
    act3RelightTime = -1;
    act3Awakened = false;
    act3Unlocked = false;
    mistBlockedRemindAt = -999;

    lanternOil = 1.0;
    boltVisible = false;
    hasBolt = false;

    stalkerVisible = false;
    stalkerX = 2.4;
    stalkerZ = -3.6;
    stalkerYaw = 0;
    stalkerOpacity = 0;
    stalkerAgitation = 0;
    stalkerCooldown = 0;
    heartbeatTimer = 0;
    stalkerCatchTime = -999;
    knockbackTarget = null;

    act5ChoiceActive = false;
    choiceStartTime = -1;
    choiceStartDoorDist = 99;
    fleeWarningFired = false;
    endingId = null;
    endingStartTime = -1;
    sealedKnock1Fired = false;
    sealedKnock2Fired = false;
    sealedSnuffApplied = false;

    lastElapsedSec = 0;
    lastLanternEquipped = null;
    lastLanternLogMs = -9999;

    activeVoice = null;
    activeNote = null;
    audioTimeline = [];

    if (voicePlayer && typeof voicePlayer.stop === 'function') {
      voicePlayer.stop();
    }
  }

  function showNote(id, text, elapsedSec, durationSec = 3.4) {
    activeNote = {
      id,
      text,
      startSec: elapsedSec,
      durationSec,
    };
  }

  function logSfx(id, params = {}, explicitTimeMs = null) {
    const timeMs =
      Number.isFinite(explicitTimeMs) ? Math.round(explicitTimeMs) : Math.round(lastElapsedSec * 1000);
    if (id === 'lanternClick') {
      lastLanternLogMs = timeMs;
    }
    audioTimeline.push({
      timeMs,
      type: 'sfx',
      id,
      params: params && typeof params === 'object' ? { ...params } : {},
    });
  }

  function fireSfx(id, params = {}, elapsedSec = lastElapsedSec) {
    const timeMs = Math.round(elapsedSec * 1000);
    if (sfxEngine && typeof sfxEngine.trigger === 'function') {
      sfxEngine.trigger(id, params);
    }
    logSfx(id, params, timeMs);
  }

  function fireVoice(lineId, elapsedSec, customText = null, presetOverride = null) {
    const hasSpec = !customText && dialogueLines && dialogueLines[lineId];
    const spec = hasSpec ? dialogueLines[lineId] : null;
    const fallbackText = !spec && MANUAL_RADIO_FALLBACK[lineId] ? MANUAL_RADIO_FALLBACK[lineId] : null;
    const preset = presetOverride || (spec ? spec.preset : lineId === 'whisper' ? 'whisper' : 'radio');
    const text = customText || (spec ? spec.text : fallbackText || String(lineId));
    const synthArg = spec ? lineId : text;
    const utterance = getCachedUtterance(synthArg, preset);

    if (voicePlayer && typeof voicePlayer.play === 'function') {
      voicePlayer.play(synthArg, { preset });
    }

    activeVoice = {
      id: lineId,
      preset,
      text,
      startSec: elapsedSec,
      utterance,
    };

    const words =
      utterance && Array.isArray(utterance.words)
        ? utterance.words.map((w) => ({ word: w.word, startMs: w.startMs, endMs: w.endMs }))
        : [];
    const durationMs = utterance && Number.isFinite(utterance.durationMs) ? utterance.durationMs : 2500;

    audioTimeline.push({
      timeMs: Math.round(elapsedSec * 1000),
      type: 'voice',
      id: lineId,
      preset,
      text,
      words,
      durationMs,
    });
  }

  function buildSubtitleSnapshot(elapsedSec, endingOpacity = 0) {
    const endFade = clamp(1 - endingOpacity * 1.4, 0, 1);

    if (activeVoice) {
      const elapsedMs = (elapsedSec - activeVoice.startSec) * 1000;
      const utt = activeVoice.utterance;
      const durationMs = utt && Number.isFinite(utt.durationMs) ? utt.durationMs : 2600;
      const holdTailMs = activeVoice.preset === 'whisper' ? 750 : 620;
      const fadeOutMs = 420;
      const totalVisibleMs = durationMs + holdTailMs + fadeOutMs;

      if (elapsedMs >= 0 && elapsedMs <= totalVisibleMs) {
        const fadeIn = smoothstep(0, 170, elapsedMs);
        const fadeOut =
          elapsedMs > durationMs + holdTailMs
            ? 1 - smoothstep(durationMs + holdTailMs, totalVisibleMs, elapsedMs)
            : 1;
        const opacity = clamp(fadeIn * fadeOut * endFade, 0, 1);

        const tel = utt
          ? sampleTelemetry(utt, elapsedMs)
          : { activeWordIndex: -1, energy: 0, f1: 480, f2: 1420, f3: 2450, voiced: false };

        const words = utt && Array.isArray(utt.words) ? utt.words : [];
        const finished = elapsedMs > durationMs + 40;

        return {
          id: activeVoice.id,
          preset: activeVoice.preset,
          text: activeVoice.text,
          words,
          activeWordIndex: finished ? words.length - 1 : tel.activeWordIndex,
          finished,
          opacity,
          elapsedMs,
          durationMs,
          telemetry: {
            energy: finished ? 0 : tel.energy,
            f1: tel.f1,
            f2: tel.f2,
            f3: tel.f3,
            voiced: finished ? false : Boolean(tel.voiced),
          },
        };
      }
      if (elapsedMs > totalVisibleMs) {
        activeVoice = null;
      }
    }

    // Optional manual inspect / gameplay cue caption
    if (activeNote) {
      const age = elapsedSec - activeNote.startSec;
      if (age >= 0 && age <= activeNote.durationSec) {
        const fadeIn = smoothstep(0, 0.16, age);
        const fadeOut =
          age > activeNote.durationSec - 0.45
            ? 1 - smoothstep(activeNote.durationSec - 0.45, activeNote.durationSec, age)
            : 1;
        const words = activeNote.text.split(/\s+/).map((word) => ({ word }));
        return {
          id: activeNote.id,
          preset: 'radio',
          text: activeNote.text,
          words,
          activeWordIndex: words.length - 1,
          finished: true,
          opacity: clamp(fadeIn * fadeOut * endFade, 0, 1),
          elapsedMs: age * 1000,
          durationMs: activeNote.durationSec * 1000,
          telemetry: { energy: 0.02, f1: 480, f2: 1420, f3: 2450, voiced: false },
        };
      }
      activeNote = null;
    }

    return null;
  }

  function countChecked() {
    return (checked[1] ? 1 : 0) + (checked[2] ? 1 : 0) + (checked[3] ? 1 : 0);
  }

  function triggerAct2Blackout(t) {
    manualAct = 2;
    act = 2;
    cottage1Lit = 0;
    housesLit = 2;
    timeLabel = '03:22 AM';

    fireSfx('bell', { volume: 0.8 }, t);
    fireVoice('blackout', t);

    // Activate Hollow Stalker near the misty mill/bridge edge
    stalkerX = 2.4;
    stalkerZ = -3.6;
    stalkerYaw = Math.atan2(WORLD_WAYPOINTS.cottage3.triggerX - stalkerX, WORLD_WAYPOINTS.cottage3.triggerZ - stalkerZ);
    stalkerOpacity = 0.05;
    stalkerAgitation = 0.25;
    stalkerCooldown = 0;
    stalkerVisible = true;
    heartbeatTimer = 0.35;
  }

  function evaluateManualInteract(px, pz, inspectPressed, elapsedSec) {
    if (endingId) {
      return null;
    }

    const dPorch = dist2D(px, pz, WORLD_WAYPOINTS.house4Porch.x, WORLD_WAYPOINTS.house4Porch.z);

    // Act IV House #4 interactive 3-ending choice prompt
    if (act5ChoiceActive) {
      if (dPorch <= 5.5) {
        if (hasBolt) {
          return '[Q] Slam & bolt the door   \u00B7   [E] Step inside   \u00B7   Or flee';
        }
        return '[E] Step inside   \u00B7   Or flee back across the bridge';
      }
      return 'Keep running back across the bridge';
    }

    // House #4 porch prompt once mist gate unlocked and before Act 5 triggers
    if (act3Unlocked && !act5Started && dPorch <= 3.8) {
      return '[E] Approach the fourth door';
    }

    // Collect candidate interactive points within 3.5u and pick closest
    const candidates = [];

    // Cottage 1 (Act I inspection OR Act II blackout relight OR post-relight clue)
    const dC1 = dist2D(px, pz, WORLD_WAYPOINTS.cottage1.triggerX, WORLD_WAYPOINTS.cottage1.triggerZ);
    if (dC1 <= 3.5) {
      if (manualAct === 2 && cottage1Lit === 0) {
        candidates.push({
          dist: dC1,
          prompt: '[E] Investigate dark Cottage 1',
          onInteract: () => {
            manualAct = 3;
            act = 3;
            act3RelightTime = elapsedSec;
            timeLabel = '03:29 AM';
            cottage1Lit = 1;
            housesLit = 3;
            boltVisible = true;
            fireSfx('knock', { volume: 0.9 }, elapsedSec);
            showNote(
              'note_cottage1_relight',
              "Knocking from inside... Note on the sill: 'Miller left the iron storm-bolt on the mill bench.'",
              elapsedSec,
              4.6
            );
          },
        });
      } else {
        candidates.push({
          dist: dC1,
          prompt: checked[1] ? '[E] Check first cottage' : '[E] Inspect Cottage 1 (verify)',
          onInteract: () => {
            const wasNew = !checked[1];
            checked[1] = true;
            if (manualAct === 1) {
              housesLit = countChecked();
            }
            if (manualAct === 1 && checked[1] && checked[2] && checked[3]) {
              triggerAct2Blackout(elapsedSec);
            } else {
              showNote(
                'note_cottage1',
                wasNew
                  ? 'First cottage verified. Warm tallow behind the shutters — all quiet inside.'
                  : 'Warm tallow behind the shutters. All quiet inside.',
                elapsedSec,
                3.2
              );
            }
          },
        });
      }
    }

    // Cottage 2
    const dC2 = dist2D(px, pz, WORLD_WAYPOINTS.cottage2.triggerX, WORLD_WAYPOINTS.cottage2.triggerZ);
    if (dC2 <= 3.5) {
      candidates.push({
        dist: dC2,
        prompt: checked[2] ? '[E] Check second cottage' : '[E] Inspect Cottage 2 (verify)',
        onInteract: () => {
          const wasNew = !checked[2];
          checked[2] = true;
          if (manualAct === 1) {
            housesLit = countChecked();
          }
          if (manualAct === 1 && checked[1] && checked[2] && checked[3]) {
            triggerAct2Blackout(elapsedSec);
          } else {
            showNote(
              'note_cottage2',
              wasNew
                ? 'Second cottage verified. Hearth smoke curls into the rain.'
                : 'Hearth smoke curls into the rain. Second window accounted for.',
              elapsedSec,
              3.2
            );
          }
        },
      });
    }

    // Cottage 3
    const dC3 = dist2D(px, pz, WORLD_WAYPOINTS.cottage3.triggerX, WORLD_WAYPOINTS.cottage3.triggerZ);
    if (dC3 <= 3.5) {
      candidates.push({
        dist: dC3,
        prompt: checked[3] ? '[E] Check third cottage' : '[E] Inspect Cottage 3 (verify)',
        onInteract: () => {
          const wasNew = !checked[3];
          checked[3] = true;
          if (manualAct === 1) {
            housesLit = countChecked();
          }
          if (manualAct === 1 && checked[1] && checked[2] && checked[3]) {
            triggerAct2Blackout(elapsedSec);
          } else {
            showNote(
              'note_cottage3',
              wasNew
                ? 'Third cottage verified. Every occupied house on tonight\u2019s slate accounted for.'
                : 'Third cottage lamp burning steady. The lane should end here.',
              elapsedSec,
              3.2
            );
          }
        },
      });
    }

    // Waterwheel Mill bench (Iron Storm-Bolt pickup in Act III + lantern oil refill + lore)
    const dMill = dist2D(px, pz, WORLD_WAYPOINTS.millBench.x, WORLD_WAYPOINTS.millBench.z);
    if (dMill <= 3.5) {
      const needsOil = lanternOil < 0.92;
      if (boltVisible && !hasBolt) {
        candidates.push({
          dist: dMill - 0.6, // prioritize visible storm-bolt pickup
          prompt: needsOil
            ? '[E] Take iron storm-bolt & refill oil'
            : '[E] Take iron storm-bolt from mill bench',
          onInteract: () => {
            hasBolt = true;
            boltVisible = false;
            fireSfx('lanternClick', { equip: true }, elapsedSec);
            if (lanternOil < 0.92) {
              lanternOil = 1.0;
              fireSfx('oilRefill', { volume: 0.85 }, elapsedSec);
            }
            showNote(
              'note_bolt_taken',
              'Heavy iron storm-bolt taken. Enough to bar the fourth door from outside.',
              elapsedSec,
              4.2
            );
          },
        });
      } else {
        candidates.push({
          dist: dMill,
          prompt: needsOil ? '[E] Refill lantern oil at mill cask' : '[E] Inspect waterwheel mill',
          onInteract: () => {
            if (lanternOil < 0.92) {
              lanternOil = 1.0;
              fireSfx('oilRefill', { volume: 0.85 }, elapsedSec);
              showNote(
                'note_mill_oil',
                "Lantern oil refilled at the mill cask. The wheel turns in the dark, though the miller's shutters are bolted.",
                elapsedSec,
                3.6
              );
            } else {
              showNote(
                'note_waterwheel',
                "The wheel turns in the dark, though the miller's shutters are bolted.",
                elapsedSec,
                3.4
              );
            }
          },
        });
      }
    }

    // Campfire (oil refill + lore)
    const dCamp = dist2D(px, pz, WORLD_WAYPOINTS.campfire.x, WORLD_WAYPOINTS.campfire.z);
    if (dCamp <= 3.5) {
      const needsOil = lanternOil < 0.92;
      candidates.push({
        dist: dCamp,
        prompt: needsOil ? '[E] Refill lantern oil at campfire' : '[E] Inspect campfire',
        onInteract: () => {
          if (lanternOil < 0.92) {
            lanternOil = 1.0;
            fireSfx('oilRefill', { volume: 0.85 }, elapsedSec);
            showNote(
              'note_campfire_oil',
              "Lantern oil topped up beside the embers. Tonight's slate lists only three occupied cottages.",
              elapsedSec,
              3.6
            );
          } else {
            showNote(
              'note_campfire',
              "Still warm. Tonight's slate lists only three occupied cottages.",
              elapsedSec,
              3.4
            );
          }
        },
      });
    }

    // Signpost
    const dSign = dist2D(px, pz, WORLD_WAYPOINTS.signpost.x, WORLD_WAYPOINTS.signpost.z);
    if (dSign <= 3.4) {
      candidates.push({
        dist: dSign,
        prompt: '[E] Read weathered signpost',
        onInteract: () => {
          showNote(
            'note_signpost',
            'Alder Creek. Three cottages east of the mill bridge.',
            elapsedSec,
            3.2
          );
        },
      });
    }

    // Well
    const dWell = dist2D(px, pz, WORLD_WAYPOINTS.well.x, WORLD_WAYPOINTS.well.z);
    if (dWell <= 3.4) {
      candidates.push({
        dist: dWell,
        prompt: '[E] Peer into the well',
        onInteract: () => {
          showNote(
            'note_well',
            'Dark rainwater below. The bucket rope is swaying with no wind.',
            elapsedSec,
            3.4
          );
        },
      });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.dist - b.dist);
    const best = candidates[0];
    if (inspectPressed) {
      best.onInteract();
    }
    return best.prompt;
  }

  function updateStalker(dt, t, px, pz, lanternEquipped) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.05);
    const activePhase = !endingId && !act5Started && (manualAct === 2 || manualAct === 3);

    if (!activePhase) {
      stalkerVisible = false;
      stalkerOpacity = Math.max(0, stalkerOpacity - safeDt * 2.5);
      stalkerAgitation = 0;
      return { proximity: 0, catchFlash: 0 };
    }

    // Cooldown reset after catch
    if (stalkerCooldown > 0) {
      stalkerCooldown = Math.max(0, stalkerCooldown - safeDt);
      stalkerVisible = false;
      stalkerOpacity = Math.max(0, stalkerOpacity - safeDt * 3.0);
      stalkerAgitation = 0;
      if (stalkerCooldown <= 0) {
        // Re-emerge softly ahead/north in the mist (~9u away, never on top of player)
        const aheadDir = manualAct === 2 ? -1 : 1;
        stalkerX = clamp(px + aheadDir * 8.5, -8.5, 16.8);
        stalkerZ = clamp(pz - 3.6, -5.2, 2.2);
        stalkerOpacity = 0.08;
        stalkerVisible = true;
      }
      const catchAge = t - stalkerCatchTime;
      const catchFlash = catchAge >= 0 && catchAge < 0.55 ? 0.75 * Math.exp(-catchAge * 6.5) : 0;
      return { proximity: 0, catchFlash };
    }

    stalkerVisible = true;
    const isLit = lanternEquipped && lanternOil > 0.05;
    const dx = px - stalkerX;
    const dz = pz - stalkerZ;
    const dist = Math.hypot(dx, dz);

    if (isLit) {
      // Hunts lit lantern flame along village corridor
      const speed = 1.82;
      if (dist > 0.05) {
        stalkerX = clamp(stalkerX + (dx / dist) * speed * safeDt, -9.5, 18.5);
        stalkerZ = clamp(stalkerZ + (dz / dist) * speed * safeDt, -6.2, 6.2);
        stalkerYaw = Math.atan2(dx, dz);
      }
      const prox = clamp(1 - (dist - 1.45) / 8.05, 0, 1);
      stalkerOpacity = lerp(stalkerOpacity, 0.94, 1 - Math.exp(-safeDt * 4.5));
      stalkerAgitation = lerp(stalkerAgitation, 0.35 + prox * 0.65, 1 - Math.exp(-safeDt * 6.0));

      // Rhythmic heartbeat SFX when Stalker closes inside 9.5u
      if (dist <= 9.5) {
        heartbeatTimer -= safeDt;
        if (heartbeatTimer <= 0) {
          fireSfx('heartbeat', { volume: clamp(0.32 + prox * 0.58, 0.25, 0.95) }, t);
          heartbeatTimer = lerp(0.95, 0.52, prox);
        }
      } else {
        heartbeatTimer = Math.min(heartbeatTimer, 0.35);
      }

      // Fair non-softlocking catch setback at <= 1.45u while lantern is lit
      if (dist <= 1.45) {
        stalkerCatchTime = t;
        lanternOil = Math.max(0, lanternOil - 0.26);
        fireSfx('stalkerLunge', { volume: 0.92 }, t);
        showNote(
          'note_stalker_caught',
          'It hunts your lantern flame! Press [F] to hide in the dark.',
          t,
          4.2
        );
        knockbackTarget = computeSafeLaneKnockback(px, pz, stalkerX, 3.2);
        stalkerCooldown = 9.0;
        stalkerVisible = false;
        stalkerOpacity = 0;
        stalkerAgitation = 0;
        return { proximity: 0, catchFlash: 0.75 };
      }

      const catchAge = t - stalkerCatchTime;
      const catchFlash = catchAge >= 0 && catchAge < 0.55 ? 0.75 * Math.exp(-catchAge * 6.5) : 0;
      return { proximity: prox, catchFlash };
    }

    // Stealth counterplay: lantern stowed [F] -> Stalker slows & drifts harmlessly north into fog
    const driftTargetX = clamp(stalkerX + (stalkerX >= px ? 1.8 : -1.8), -9.5, 18.5);
    const driftTargetZ = clamp(Math.min(-4.8, pz - 4.4), -6.2, -3.2);
    const ddx = driftTargetX - stalkerX;
    const ddz = driftTargetZ - stalkerZ;
    const dLen = Math.hypot(ddx, ddz);
    const slowSpeed = 0.65;
    if (dLen > 0.08) {
      stalkerX = clamp(stalkerX + (ddx / dLen) * slowSpeed * safeDt, -9.5, 18.5);
      stalkerZ = clamp(stalkerZ + (ddz / dLen) * slowSpeed * safeDt, -6.2, 6.2);
      stalkerYaw = Math.atan2(ddx, ddz);
    }
    stalkerOpacity = lerp(stalkerOpacity, 0.36, 1 - Math.exp(-safeDt * 3.5));
    stalkerAgitation = lerp(stalkerAgitation, 0.14, 1 - Math.exp(-safeDt * 4.0));
    heartbeatTimer = Math.max(heartbeatTimer, 0.65);

    const mutedProx = clamp(1 - (dist - 1.5) / 8.0, 0, 1) * 0.25;
    const catchAge = t - stalkerCatchTime;
    const catchFlash = catchAge >= 0 && catchAge < 0.55 ? 0.75 * Math.exp(-catchAge * 6.5) : 0;
    return { proximity: mutedProx, catchFlash };
  }

  function computeManualObjective() {
    if (endingId) return null;
    if (act5ChoiceActive) {
      if (hasBolt) {
        return 'You have the iron bolt \u00B7 [Q] Seal the door \u2014 [E] Step inside \u2014 or flee';
      }
      return 'The lantern is out \u00B7 [E] Step inside \u2014 or flee back across the bridge';
    }
    if (act5Started) {
      return 'House four should be empty \u00B7 Watch the doorway';
    }
    if (manualAct === 3) {
      if (!act3Awakened) {
        return 'Cottage one relit \u00B7 Miller left an iron storm-bolt on the mill bench';
      }
      if (!hasBolt) {
        return 'House four is lit \u00B7 Grab the iron bolt at the mill bench \u2014 or face the porch';
      }
      return "Iron bolt secured \u00B7 Approach House four's porch \u2014 press [F] to hide";
    }
    if (manualAct === 2) {
      return 'Cottage one went dark \u00B7 Cross back west \u2014 press [F] to hide from the Stalker';
    }

    // Act I mandatory 3-house verification
    const done = countChecked();
    if (done === 0) {
      return 'Patrol northeast along the lane \u00B7 Press [E] to verify 3 occupied cottages';
    }
    if (done === 1) {
      if (!checked[1]) return 'Check Cottage 1 on the west bank (1 / 3 verified)';
      return 'Cross the mill bridge to inspect the east cottages (1 / 3 verified)';
    }
    if (done === 2) {
      if (!checked[1]) return 'Return west to verify Cottage 1 (2 / 3 verified)';
      if (!checked[2]) return 'Inspect Cottage 2 east of the bridge (2 / 3 verified)';
      return 'Inspect Cottage 3 further east along the lane (2 / 3 verified)';
    }
    return 'All 3 houses accounted for \u00B7 Investigate the mist ahead';
  }

  // -------------------------------------------------------------------------
  // LOCKED ?demo=1 UPDATE PATH (100% identical to verified Stage 4 showcase)
  // -------------------------------------------------------------------------
  function updateDemo(t, px, pz, demoPhase) {
    // Act 1: Opening radio transmission at t >= 0.55s
    if (!introFired && t >= 0.55) {
      introFired = true;
      fireVoice('intro', t);
    }

    // Act 2: Cottage 1 proximity check
    const dCottage1 = dist2D(px, pz, WORLD_WAYPOINTS.cottage1.triggerX, WORLD_WAYPOINTS.cottage1.triggerZ);
    if (dCottage1 <= 3.4 && housesLit < 1) {
      housesLit = 1;
      if (act < 2) act = 2;
    }

    // Act 3: Bridge crossing bell + Cottage 2 & Cottage 3 checks
    if (!bellFired && px >= 2.2) {
      bellFired = true;
      if (act < 3) act = 3;
      fireSfx('bell', { volume: 0.72 }, t);
    }

    const dCottage2 = dist2D(px, pz, WORLD_WAYPOINTS.cottage2.triggerX, WORLD_WAYPOINTS.cottage2.triggerZ);
    if (dCottage2 <= 3.4 && housesLit < 2) {
      housesLit = 2;
      if (act < 3) act = 3;
    }

    const dCottage3 = dist2D(px, pz, WORLD_WAYPOINTS.cottage3.triggerX, WORLD_WAYPOINTS.cottage3.triggerZ);
    if (dCottage3 <= 3.4 && housesLit < 3) {
      housesLit = 3;
      if (act < 3) act = 3;
    }

    // Act 4: Mist parts, House #4 awakens (4 / 3), radio warning
    if (!act4Started && (px >= 16.8 || demoPhase === 'act4_warning' || demoPhase === 'act5_porch')) {
      act4Started = true;
      act4StartTime = t;
      act = 4;
      housesLit = 4;
      twistActive = true;
      if (!warningFired) {
        warningFired = true;
        fireVoice('warning', t);
      }
    }

    const act4Elapsed = act4Started ? Math.max(0, t - act4StartTime) : 0;
    const mistParting = act4Started ? smootherstep(0.0, 2.4, act4Elapsed) : 0;
    let tension = act4Started ? smoothstep(0.0, 3.2, act4Elapsed) * 0.75 : 0;

    // Act 5: House #4 porch climax
    if (!act5Started && (demoPhase === 'act5_porch' || demoPhase === 'finale')) {
      if (!act4Started) {
        act4Started = true;
        act4StartTime = t;
        housesLit = 4;
        twistActive = true;
      }
      act5Started = true;
      act5StartTime = t;
      act = 5;
    }

    let cameraZoom = 0;
    let house4DoorOpen = 0;
    let lightningFlash = 0;
    let lanternDying = 0;
    let fadeOutBlack = 0;

    if (act5Started) {
      const a5 = Math.max(0, t - act5StartTime);
      tension = clamp(0.75 + smoothstep(0.0, 2.8, a5) * 0.25, 0, 1);
      cameraZoom = smootherstep(0.0, 2.6, a5);

      if (!radioStaticFired) {
        radioStaticFired = true;
        fireSfx('radioStatic', { durationSec: 0.9 }, t);
      }
      if (!doorCreakFired && a5 >= 0.45) {
        doorCreakFired = true;
        fireSfx('doorCreak', { durationSec: 2.5 }, t);
      }
      if (a5 >= 0.45) {
        house4DoorOpen = easeDoorOpen((a5 - 0.45) / 2.5);
      }
      if (!thunderFired && a5 >= 2.95) {
        thunderFired = true;
        fireSfx('thunder', { intensity: 1.0 }, t);
        fireSfx('bassSting', { intensity: 1.0 }, t);
      }
      if (a5 >= 2.95) {
        lightningFlash = evaluateLightningFlash(a5 - 2.95);
      }
      if (!whisperFired && a5 >= 3.3) {
        whisperFired = true;
        fireVoice('whisper', t);
      }
      if (!lanternDieFired && a5 >= 5.4) {
        lanternDieFired = true;
        fireSfx('lanternDie', { durationSec: 1.9 }, t);
      }
      if (a5 >= 5.4) {
        lanternDying = clamp((a5 - 5.4) / 1.9, 0, 1);
      }
      if (a5 >= 7.45) {
        fadeOutBlack = smootherstep(7.45, 8.1, a5) * 0.74;
      }
    }

    const controlsOpacity = 0.78 * (1 - smoothstep(3.6, 5.1, t));
    const subtitle = buildSubtitleSnapshot(t, 0);

    return {
      timeLabel: '03:14 AM',
      housesLit,
      housesTotal: 3,
      twistActive,
      mistParting,
      house4DoorOpen,
      lightningFlash,
      tension,
      cameraZoom,
      lanternDying,
      silhouetteAdvance: 0,
      subtitle,
      inspectPrompt: null,
      controlsOpacity,
      controlsHintText: null,
      fadeOutBlack,
      showStartOverlay: false,
      objectiveText: null,
      ending: null,
      oilPercent: null,
      lanternOil: 1.0,
      hasBolt: false,
      boltVisible: false,
      cottage1Lit: 1,
      house4Lit: 1,
      mistGateBlocked: false,
      stalker: { visible: false, x: 2.4, z: -3.6, yaw: 0, opacity: 0, agitation: 0 },
      stalkerProximity: 0,
      knockbackTarget: null,
      act,
    };
  }

  // -------------------------------------------------------------------------
  // MAIN UPDATE ENTRYPOINT
  // -------------------------------------------------------------------------
  function update(dt, elapsedSimSec, context = {}) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.05);
    const t = Number.isFinite(elapsedSimSec) ? Math.max(0, elapsedSimSec) : lastElapsedSec + safeDt;
    lastElapsedSec = t;

    const playerPos = context.playerPos || WORLD_WAYPOINTS.start;
    const px = Number.isFinite(playerPos.x) ? playerPos.x : WORLD_WAYPOINTS.start.x;
    const pz = Number.isFinite(playerPos.z) ? playerPos.z : WORLD_WAYPOINTS.start.z;
    const lanternEquipped =
      typeof context.lanternEquipped === 'boolean' ? context.lanternEquipped : true;
    const inspectPressed = Boolean(context.inspectPressed);
    const sealPressed = Boolean(context.sealPressed);
    const isDemo = Boolean(context.isDemo);
    const demoPhase = context.demoPhase || '';
    const started = isDemo ? true : typeof context.started === 'boolean' ? context.started : true;

    if (started && watchStartedAt < 0) {
      watchStartedAt = isDemo ? 0 : t;
    }

    // Auto-log lantern toggle SFX if lanternEquipped changed and main.js didn't already log it
    if (lastLanternEquipped !== null && lanternEquipped !== lastLanternEquipped) {
      const nowMs = Math.round(t * 1000);
      if (autoLanternSfx && Math.abs(nowMs - lastLanternLogMs) > 60) {
        fireSfx('lanternClick', { equip: lanternEquipped }, t);
      }
    }
    lastLanternEquipped = lanternEquipped;

    // 1. Locked ?demo=1 path
    if (isDemo) {
      return updateDemo(t, px, pz, demoPhase);
    }

    // 2. Manual Pre-Start Title Veil (!started)
    if (!started) {
      return {
        timeLabel: '03:14 AM',
        housesLit: 0,
        housesTotal: 3,
        twistActive: false,
        mistParting: 0,
        house4DoorOpen: 0,
        lightningFlash: 0,
        tension: 0,
        cameraZoom: 0,
        lanternDying: 0,
        silhouetteAdvance: 0,
        subtitle: null,
        inspectPrompt: null,
        controlsOpacity: 0,
        controlsHintText: null,
        fadeOutBlack: 0,
        showStartOverlay: true,
        objectiveText: null,
        ending: null,
        oilPercent: null,
        lanternOil: 1.0,
        hasBolt: false,
        boltVisible: false,
        cottage1Lit: 1,
        house4Lit: 1,
        mistGateBlocked: true,
        stalker: { visible: false, x: 2.4, z: -3.6, yaw: 0, opacity: 0, agitation: 0 },
        stalkerProximity: 0,
        knockbackTarget: null,
        act: 1,
      };
    }

    // 3. Manual Act I..IV Horror Patrol Loop
    if (!introFired && t - watchStartedAt >= 0.45) {
      introFired = true;
      fireVoice('intro', t);
    }

    // Distant bronze bell on first bridge crossing
    if (!bellFired && px >= 2.2) {
      bellFired = true;
      fireSfx('bell', { volume: 0.72 }, t);
    }

    // Lantern oil burns steadily when lit during patrol (pauses when stowed [F] or at House #4 finale)
    if (!act5Started && !endingId && lanternEquipped && lanternOil > 0) {
      lanternOil = Math.max(0, lanternOil - 0.0085 * safeDt);
    }

    // Mist gate blocked until Cottage 1 blackout is resolved (Act III awakened)
    const mistGateBlocked = !act3Unlocked;
    if (mistGateBlocked && px >= 17.0 && t - mistBlockedRemindAt >= 6.5) {
      mistBlockedRemindAt = t;
      if (manualAct === 1) {
        fireVoice('checkFirst', t);
      } else if (manualAct === 2) {
        showNote(
          'note_mist_blocked_act2',
          'The mist will not yield. Cottage one went dark — go back across the bridge.',
          t,
          3.8
        );
      }
    }

    // Act III delayed House #4 awakening (+1.8s after Cottage 1 relight)
    if (manualAct === 3 && !act3Awakened && act3RelightTime >= 0 && t - act3RelightTime >= 1.8) {
      act3Awakened = true;
      act3Unlocked = true;
      act4Started = true;
      act4StartTime = t;
      act = 4;
      housesLit = 4;
      twistActive = true;
      fireSfx('bell', { volume: 0.78 }, t);
      if (!warningFired) {
        warningFired = true;
        fireVoice('warning', t);
      }
      // Reposition Stalker east for one final tense stealth encounter on the approach to House #4
      stalkerX = 12.8;
      stalkerZ = -4.4;
      stalkerYaw = Math.atan2(px - stalkerX, pz - stalkerZ);
      stalkerCooldown = 0;
      stalkerOpacity = 0.1;
      stalkerVisible = true;
    }

    // Single-frame knockback pulse: cleared before updating Stalker so catch triggers a crisp one-shot impulse
    knockbackTarget = null;

    const act4Elapsed = act4Started ? Math.max(0, t - act4StartTime) : 0;
    const mistParting = act3Unlocked ? smootherstep(0.0, 2.4, act4Elapsed) : 0;
    let tension = manualAct === 2 ? 0.45 : act3Unlocked ? 0.55 + smoothstep(0.0, 3.2, act4Elapsed) * 0.25 : 0;

    // House #4 porch trigger (only once mist gate unlocked in Act III)
    const dPorch = dist2D(px, pz, WORLD_WAYPOINTS.house4Porch.x, WORLD_WAYPOINTS.house4Porch.z);
    if (act3Unlocked && !act5Started && (dPorch <= 2.4 || (inspectPressed && dPorch <= 3.8))) {
      act5Started = true;
      act5StartTime = t;
      manualAct = 4;
      act = 5;
      timeLabel = '03:33 AM';
      stalkerVisible = false;
      stalkerOpacity = 0;
      stalkerAgitation = 0;
      knockbackTarget = null;
    }

    // Update Hollow Stalker (Act II & Act III)
    const stalkerRes = updateStalker(safeDt, t, px, pz, lanternEquipped);
    const stalkerProximity = stalkerRes.proximity;
    tension = clamp(Math.max(tension, stalkerProximity * 0.88), 0, 1);

    let cameraZoom = 0;
    let house4DoorOpen = 0;
    let lightningFlash = stalkerRes.catchFlash;
    let lanternDying = 0;
    let fadeOutBlack = 0;
    let silhouetteAdvance = 0;
    let ending = null;

    // Act IV House #4 porch sequence + 3 Interactive Endings
    if (act5Started) {
      const a5 = Math.max(0, t - act5StartTime);
      tension = clamp(0.75 + smoothstep(0.0, 2.8, a5) * 0.25, 0, 1);
      cameraZoom = smootherstep(0.0, 2.6, a5);

      if (!radioStaticFired) {
        radioStaticFired = true;
        fireSfx('radioStatic', { durationSec: 0.9 }, t);
      }
      if (!doorCreakFired && a5 >= 0.45) {
        doorCreakFired = true;
        fireSfx('doorCreak', { durationSec: 2.5 }, t);
      }
      if (a5 >= 0.45) {
        house4DoorOpen = easeDoorOpen((a5 - 0.45) / 2.5);
      }
      if (!thunderFired && a5 >= 2.95) {
        thunderFired = true;
        fireSfx('thunder', { intensity: 1.0 }, t);
        fireSfx('bassSting', { intensity: 1.0 }, t);
      }
      if (a5 >= 2.95) {
        lightningFlash = Math.max(lightningFlash, evaluateLightningFlash(a5 - 2.95));
      }
      if (!whisperFired && a5 >= 3.3) {
        whisperFired = true;
        fireVoice('whisper', t);
      }
      if (!lanternDieFired && a5 >= 5.4) {
        lanternDieFired = true;
        fireSfx('lanternDie', { durationSec: 1.9 }, t);
      }
      if (a5 >= 5.4) {
        lanternDying = clamp((a5 - 5.4) / 1.9, 0, 1);
      }

      const dDoor = dist2D(px, pz, WORLD_WAYPOINTS.house4.doorWorldX, WORLD_WAYPOINTS.house4.doorWorldZ);
      if (!act5ChoiceActive && !endingId && a5 >= 5.2) {
        act5ChoiceActive = true;
        choiceStartTime = t;
        choiceStartDoorDist = dDoor;
      }

      if (act5ChoiceActive && !endingId) {
        const retreatZoomFactor = smoothstep(16.2, 20.6, px);
        cameraZoom *= retreatZoomFactor;

        const pressedSealDoor = sealPressed && hasBolt && dPorch <= 3.8;
        const pressedEnterDoor = inspectPressed && dPorch <= 3.8;
        const steppedIntoThreshold =
          choiceStartDoorDist > 1.25
            ? dDoor <= 1.25
            : dDoor <= 1.25 && dDoor < choiceStartDoorDist - 0.15;

        if (pressedSealDoor) {
          // ENDING III: SEALED
          endingId = 'sealed';
          endingStartTime = t;
          act5ChoiceActive = false;
          fireSfx('doorSlam', { intensity: 1.0 }, t);
        } else if (pressedEnterDoor || steppedIntoThreshold) {
          // ENDING I: ANSWERED
          endingId = 'answered';
          endingStartTime = t;
          act5ChoiceActive = false;
          fireSfx('bassSting', { intensity: 1.0 }, t);
          fireSfx('radioStatic', { durationSec: 0.9 }, t);
        } else {
          // Fleeing west toward the timber bridge
          if (!fleeWarningFired && px <= 15.0) {
            fleeWarningFired = true;
            fireSfx('bell', { volume: 0.82 }, t);
            fireVoice('flee', t);
          }
          if (px <= 5.5) {
            // ENDING II: LEFT BEHIND
            endingId = 'left_behind';
            endingStartTime = t;
            act5ChoiceActive = false;
          }
        }
      }

      // Drive active ending choreography
      if (endingId === 'answered') {
        const eTime = Math.max(0, t - endingStartTime);
        cameraZoom = 1.0;
        silhouetteAdvance = smootherstep(0.0, 1.32, eTime);
        lightningFlash = Math.max(lightningFlash, evaluateAnsweredStrobe(eTime));
        fadeOutBlack = smootherstep(1.15, 1.88, eTime) * 0.94;
        ending = {
          id: 'answered',
          numeral: 'ENDING I OF III',
          title: 'ANSWERED',
          epilogue: 'At dawn, four lanterns were found burning on the river road.',
          opacity: smootherstep(1.55, 2.35, eTime),
        };
      } else if (endingId === 'left_behind') {
        const eTime = Math.max(0, t - endingStartTime);
        cameraZoom = 0;
        fadeOutBlack = smootherstep(0.15, 1.35, eTime) * 0.92;
        ending = {
          id: 'left_behind',
          numeral: 'ENDING II OF III',
          title: 'LEFT BEHIND',
          epilogue: "You crossed the creek before four o'clock. Behind you, the fourth window went dark.",
          opacity: smootherstep(0.95, 1.85, eTime),
        };
      } else if (endingId === 'sealed') {
        const eTime = Math.max(0, t - endingStartTime);
        cameraZoom = 1.0;
        // Slam door violently shut over 0.26s
        house4DoorOpen = 1 - smoothstep(0.0, 0.26, eTime);
        // Sharp lightning flash on the iron bolt slam
        const slamFlash =
          eTime < 0.45
            ? 0.88 * smoothstep(0, 0.06, eTime) * Math.exp(-Math.max(0, eTime - 0.08) * 6.0)
            : 0;
        lightningFlash = Math.max(lightningFlash, slamFlash);

        // Furious muffled knocking from behind the bolted door
        if (!sealedKnock1Fired && eTime >= 0.55) {
          sealedKnock1Fired = true;
          fireSfx('knock', { volume: 1.0 }, t);
        }
        if (!sealedKnock2Fired && eTime >= 1.02) {
          sealedKnock2Fired = true;
          fireSfx('knock', { volume: 0.72 }, t);
        }

        // +1.35s: House #4 windows & backlight snuff out -> dawn breaks at 04:00 AM!
        if (eTime >= 1.35) {
          house4Lit = 1 - smoothstep(1.35, 1.72, eTime);
          if (!sealedSnuffApplied) {
            sealedSnuffApplied = true;
            housesLit = 3;
            twistActive = false;
            timeLabel = '04:00 AM';
            tension = 0.15;
          }
        }

        fadeOutBlack = smootherstep(1.85, 2.75, eTime) * 0.9;
        ending = {
          id: 'sealed',
          numeral: 'ENDING III OF III',
          title: 'SEALED',
          epilogue: 'Iron held till first light. At 04:00 AM, only three chimneys smoked along Alder Creek.',
          opacity: smootherstep(2.15, 2.95, eTime),
        };
      }
    }

    // Evaluate contextual [E] inspect/refill/pickup prompts
    const inspectPrompt = evaluateManualInteract(px, pz, inspectPressed, t);

    // Subtle fade-out controls hint
    let controlsOpacity = 0;
    const controlsHintText = hasBolt
      ? '[WASD] Move \u00B7 [F] Lantern \u00B7 [E] Inspect \u00B7 [Q] Bolt'
      : null;
    if (!endingId) {
      const sinceStart = Math.max(0, t - watchStartedAt);
      const movedFromStart = dist2D(px, pz, WORLD_WAYPOINTS.start.x, WORLD_WAYPOINTS.start.z);
      const timeFade = 1 - smoothstep(6.5, 10.0, sinceStart);
      const moveFade = 1 - smoothstep(2.5, 5.5, movedFromStart);
      controlsOpacity = clamp(Math.min(timeFade, moveFade), 0, 1);
    }

    const endingOpacity = ending ? ending.opacity : 0;
    const subtitle = buildSubtitleSnapshot(t, endingOpacity);
    const objectiveText = computeManualObjective();

    return {
      timeLabel,
      housesLit,
      housesTotal: 3,
      twistActive,
      mistParting,
      house4DoorOpen,
      lightningFlash,
      tension,
      cameraZoom,
      lanternDying,
      silhouetteAdvance,
      subtitle,
      inspectPrompt,
      controlsOpacity,
      controlsHintText,
      fadeOutBlack,
      showStartOverlay: false,
      objectiveText,
      ending,
      oilPercent: Math.round(lanternOil * 100),
      lanternOil,
      hasBolt,
      boltVisible,
      cottage1Lit,
      house4Lit,
      mistGateBlocked,
      stalker: {
        visible: stalkerVisible,
        x: stalkerX,
        z: stalkerZ,
        yaw: stalkerYaw,
        opacity: stalkerOpacity,
        agitation: stalkerAgitation,
      },
      stalkerProximity,
      knockbackTarget: knockbackTarget ? { x: knockbackTarget.x, z: knockbackTarget.z } : null,
      act,
    };
  }

  function getAudioTimeline() {
    return audioTimeline.map((ev) => ({
      ...ev,
      words: ev.words ? ev.words.map((w) => ({ ...w })) : undefined,
      params: ev.params ? { ...ev.params } : undefined,
    }));
  }

  return {
    update,
    reset,
    logSfx,
    getAudioTimeline,
  };
}
