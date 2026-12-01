// THE FOURTH WINDOW — 5-Act Micro-Story State Machine, Dual Manual Endings & Deterministic Audio Timeline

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
  cottage2: Object.freeze({ x: 11.8, z: 3.8, triggerX: 11.0, triggerZ: 0.2 }),
  cottage3: Object.freeze({ x: 15.6, z: -5.2, triggerX: 15.2, triggerZ: -1.6 }),
  mistGate: Object.freeze({ x: 19.2, z: -2.1 }),
  house4Porch: Object.freeze({ x: 21.4, z: -2.5 }),
  house4: Object.freeze({ x: 24.2, z: -5.4, doorWorldX: 22.8, doorWorldZ: -3.8 }),
});

const FLEE_RADIO_TEXT = 'Watchman. Why is your lantern still on the porch?';

const MANUAL_INSPECT_SPOTS = Object.freeze([
  Object.freeze({
    id: 'note_campfire',
    x: WORLD_WAYPOINTS.campfire.x,
    z: WORLD_WAYPOINTS.campfire.z,
    radius: 3.4,
    prompt: '[E] Inspect campfire',
    text: "Still warm. Tonight's slate lists only three occupied cottages.",
    durationSec: 3.4,
  }),
  Object.freeze({
    id: 'note_signpost',
    x: WORLD_WAYPOINTS.signpost.x,
    z: WORLD_WAYPOINTS.signpost.z,
    radius: 3.4,
    prompt: '[E] Read weathered signpost',
    text: 'Alder Creek. Three cottages east of the mill bridge.',
    durationSec: 3.2,
  }),
  Object.freeze({
    id: 'note_well',
    x: WORLD_WAYPOINTS.well.x,
    z: WORLD_WAYPOINTS.well.z,
    radius: 3.4,
    prompt: '[E] Peer into the well',
    text: 'Dark rainwater below. The bucket rope is swaying with no wind.',
    durationSec: 3.4,
  }),
  Object.freeze({
    id: 'note_cottage1',
    x: WORLD_WAYPOINTS.cottage1.triggerX,
    z: WORLD_WAYPOINTS.cottage1.triggerZ,
    radius: 3.4,
    prompt: '[E] Check first cottage',
    text: 'Warm tallow behind the shutters. All quiet inside.',
    durationSec: 3.0,
  }),
  Object.freeze({
    id: 'note_waterwheel',
    // Anchored at the north abutment overlooking the turning wheel so walking across the bridge reaches it cleanly
    x: 6.2,
    z: -1.5,
    radius: 3.4,
    prompt: '[E] Inspect waterwheel mill',
    text: "The wheel turns in the dark, though the miller's shutters are bolted.",
    durationSec: 3.4,
  }),
  Object.freeze({
    id: 'note_cottage2',
    x: WORLD_WAYPOINTS.cottage2.triggerX,
    z: WORLD_WAYPOINTS.cottage2.triggerZ,
    radius: 3.4,
    prompt: '[E] Check second cottage',
    text: 'Hearth smoke curls into the rain. Second window accounted for.',
    durationSec: 3.0,
  }),
  Object.freeze({
    id: 'note_cottage3',
    x: WORLD_WAYPOINTS.cottage3.triggerX,
    z: WORLD_WAYPOINTS.cottage3.triggerZ,
    radius: 3.4,
    prompt: '[E] Check third cottage',
    text: 'Third cottage lamp burning steady. The lane should end here.',
    durationSec: 3.2,
  }),
]);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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
 * Create the 5-act playable & deterministic micro-story controller.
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

  // Mutable story state
  let act = 1;
  let housesLit = 0;
  let twistActive = false;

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

  // Manual interactive House #4 two-ending state (unused in ?demo=1)
  let act5ChoiceActive = false;
  let choiceStartTime = -1;
  let choiceStartDoorDist = 99;
  let fleeWarningFired = false;
  let endingId = null; // null | 'answered' | 'left_behind'
  let endingStartTime = -1;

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

    act5ChoiceActive = false;
    choiceStartTime = -1;
    choiceStartDoorDist = 99;
    fleeWarningFired = false;
    endingId = null;
    endingStartTime = -1;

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
    const spec = !customText && dialogueLines && dialogueLines[lineId] ? dialogueLines[lineId] : null;
    const preset = presetOverride || (spec ? spec.preset : lineId === 'whisper' ? 'whisper' : 'radio');
    const text = customText || (spec ? spec.text : String(lineId));
    const synthArg = customText ? text : lineId;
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

    // Optional manual inspect diegetic caption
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

  function evaluateManualInspect(px, pz, inspectPressed, elapsedSec) {
    // Ending already triggered: hide all interact prompts
    if (endingId) {
      return { prompt: null, target: null };
    }

    // Act 5 manual choice active: show interactive House #4 doorway / escape prompt
    const dPorch = dist2D(px, pz, WORLD_WAYPOINTS.house4Porch.x, WORLD_WAYPOINTS.house4Porch.z);
    if (act5ChoiceActive) {
      if (dPorch <= 5.5) {
        return {
          prompt: '[E] Step inside   \u00B7   Or flee back across the bridge',
          target: 'house4_choice',
        };
      }
      return {
        prompt: 'Keep running back across the bridge',
        target: 'flee_bridge',
      };
    }

    // House #4 porch prompt before Act 5 triggers
    if (act4Started && !act5Started && dPorch <= 3.8) {
      return { prompt: '[E] Approach the fourth door', target: 'house4' };
    }

    // Find closest landmark within 3.4u so nearby clues (campfire / signpost / well) never conflict
    let bestSpot = null;
    let bestDist = Infinity;
    for (let i = 0; i < MANUAL_INSPECT_SPOTS.length; i++) {
      const spot = MANUAL_INSPECT_SPOTS[i];
      const d = dist2D(px, pz, spot.x, spot.z);
      if (d <= spot.radius && d < bestDist) {
        bestDist = d;
        bestSpot = spot;
      }
    }

    if (bestSpot) {
      if (inspectPressed) {
        // Immediately replace any existing note (active voice transmissions still hold audio priority)
        activeNote = {
          id: bestSpot.id,
          text: bestSpot.text,
          startSec: elapsedSec,
          durationSec: bestSpot.durationSec,
        };
      }
      return { prompt: bestSpot.prompt, target: bestSpot.id };
    }

    return { prompt: null, target: null };
  }

  function computeManualObjective() {
    if (endingId) return null;
    if (act5ChoiceActive) {
      return 'The lantern is out \u00B7 [E] Step inside \u2014 or flee back across the bridge';
    }
    if (act5Started) {
      return 'House four should be empty \u00B7 Watch the doorway';
    }
    if (act4Started) {
      return 'House four should be empty \u00B7 Approach the porch \u2014 or turn back';
    }
    if (housesLit >= 3) {
      return 'All 3 houses accounted for \u00B7 Investigate the mist ahead';
    }
    if (housesLit === 2) {
      return 'Check the third cottage along the east lane (2 / 3 verified)';
    }
    if (housesLit === 1) {
      return 'Cross the mill bridge to the east bank (1 / 3 verified)';
    }
    return 'Patrol northeast along the lane \u00B7 Verify 3 occupied cottages';
  }

  function update(dt, elapsedSimSec, context = {}) {
    const t = Number.isFinite(elapsedSimSec) ? Math.max(0, elapsedSimSec) : lastElapsedSec + (dt || 0);
    lastElapsedSec = t;

    const playerPos = context.playerPos || WORLD_WAYPOINTS.start;
    const px = Number.isFinite(playerPos.x) ? playerPos.x : WORLD_WAYPOINTS.start.x;
    const pz = Number.isFinite(playerPos.z) ? playerPos.z : WORLD_WAYPOINTS.start.z;
    const lanternEquipped =
      typeof context.lanternEquipped === 'boolean' ? context.lanternEquipped : true;
    const inspectPressed = Boolean(context.inspectPressed);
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

    // -----------------------------------------------------------------------
    // Manual Pre-Start Title Veil (!isDemo && !started)
    // Hold Act 1 intro radio until user clicks / presses a key to unlock audio!
    // -----------------------------------------------------------------------
    if (!isDemo && !started) {
      return {
        timeLabel: '03:14 AM',
        housesLit,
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
        fadeOutBlack: 0,
        showStartOverlay: true,
        objectiveText: null,
        ending: null,
        act: 1,
      };
    }

    // -----------------------------------------------------------------------
    // Act 1: Opening radio transmission
    // ?demo=1: exact t >= 0.55s | manual: 0.45s after watchStartedAt (audio unlocked!)
    // -----------------------------------------------------------------------
    const introThresholdPassed = isDemo ? t >= 0.55 : t - watchStartedAt >= 0.45;
    if (!introFired && introThresholdPassed) {
      introFired = true;
      fireVoice('intro', t);
    }

    // -----------------------------------------------------------------------
    // Act 2: Cottage 1 check (within 3.4u of (-5.6, 2.8))
    // -----------------------------------------------------------------------
    const dCottage1 = dist2D(px, pz, WORLD_WAYPOINTS.cottage1.triggerX, WORLD_WAYPOINTS.cottage1.triggerZ);
    if (dCottage1 <= 3.4 && housesLit < 1) {
      housesLit = 1;
      if (act < 2) act = 2;
    }

    // -----------------------------------------------------------------------
    // Act 3: Bridge crossing bronze bell + Cottage 2 & Cottage 3 checks
    // -----------------------------------------------------------------------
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

    // -----------------------------------------------------------------------
    // Act 4: Mist parts, House #4 window glows (4 / 3 twist!), radio warning
    // -----------------------------------------------------------------------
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

    // -----------------------------------------------------------------------
    // Act 5: House #4 porch climax (door creak, lightning silhouette, whisper, lantern dies)
    // -----------------------------------------------------------------------
    const dPorch = dist2D(px, pz, WORLD_WAYPOINTS.house4Porch.x, WORLD_WAYPOINTS.house4Porch.z);
    const triggerAct5Manual = !isDemo && (dPorch <= 2.4 || (inspectPressed && dPorch <= 3.8));
    const triggerAct5Demo = isDemo && (demoPhase === 'act5_porch' || demoPhase === 'finale');

    if (!act5Started && (triggerAct5Manual || triggerAct5Demo)) {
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
    let silhouetteAdvance = 0;
    let ending = null;

    if (act5Started) {
      const a5 = Math.max(0, t - act5StartTime);
      tension = clamp(0.75 + smoothstep(0.0, 2.8, a5) * 0.25, 0, 1);
      cameraZoom = smootherstep(0.0, 2.6, a5);

      // +0.00s: VHF radio static interference burst
      if (!radioStaticFired) {
        radioStaticFired = true;
        fireSfx('radioStatic', { durationSec: 0.9 }, t);
      }

      // +0.45s: Heavy wooden plank door creaks inward over 2.5s
      if (!doorCreakFired && a5 >= 0.45) {
        doorCreakFired = true;
        fireSfx('doorCreak', { durationSec: 2.5 }, t);
      }
      if (a5 >= 0.45) {
        house4DoorOpen = easeDoorOpen((a5 - 0.45) / 2.5);
      }

      // +2.95s: Thunder crack + sub-bass horror sting + double-flicker lightning reveal
      if (!thunderFired && a5 >= 2.95) {
        thunderFired = true;
        fireSfx('thunder', { intensity: 1.0 }, t);
        fireSfx('bassSting', { intensity: 1.0 }, t);
      }
      if (a5 >= 2.95) {
        lightningFlash = evaluateLightningFlash(a5 - 2.95);
      }

      // +3.30s: Deep dark synthetic whisper from inside House #4: "Come inside."
      if (!whisperFired && a5 >= 3.3) {
        whisperFired = true;
        fireVoice('whisper', t);
      }

      // +5.40s: Watchman's lantern sputters violently and dies into rain over 1.9s
      if (!lanternDieFired && a5 >= 5.4) {
        lanternDieFired = true;
        fireSfx('lanternDie', { durationSec: 1.9 }, t);
      }
      if (a5 >= 5.4) {
        lanternDying = clamp((a5 - 5.4) / 1.9, 0, 1);
      }

      if (isDemo) {
        // ?demo=1 keeps exact original finale rain-vignette fade
        if (a5 >= 7.45) {
          fadeOutBlack = smootherstep(7.45, 8.1, a5) * 0.74;
        }
      } else {
        // Manual Mode Interactive Two-Ending Climax (opens at a5 >= 5.2s)
        const dDoor = dist2D(px, pz, WORLD_WAYPOINTS.house4.doorWorldX, WORLD_WAYPOINTS.house4.doorWorldZ);

        if (!act5ChoiceActive && !endingId && a5 >= 5.2) {
          act5ChoiceActive = true;
          choiceStartTime = t;
          choiceStartDoorDist = dDoor;
        }

        if (act5ChoiceActive && !endingId) {
          // Relax tension camera zoom smoothly if the watchman turns and flees back west
          const retreatZoomFactor = smoothstep(16.2, 20.6, px);
          cameraZoom *= retreatZoomFactor;

          const pressedEnterDoor = inspectPressed && dPorch <= 3.8;
          const steppedIntoThreshold =
            choiceStartDoorDist > 1.25
              ? dDoor <= 1.25
              : dDoor <= 1.25 && dDoor < choiceStartDoorDist - 0.15;

          if (pressedEnterDoor || steppedIntoThreshold) {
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
              fireVoice('flee_radio', t, FLEE_RADIO_TEXT, 'radio');
            }
            if (px <= 5.5) {
              // ENDING II: LEFT BEHIND
              endingId = 'left_behind';
              endingStartTime = t;
              act5ChoiceActive = false;
            }
          }
        }

        // Drive ending sequence animations & editorial overlay
        if (endingId === 'answered') {
          const eTime = Math.max(0, t - endingStartTime);
          cameraZoom = 1.0;
          silhouetteAdvance = smootherstep(0.0, 1.32, eTime);
          lightningFlash = Math.max(lightningFlash, evaluateAnsweredStrobe(eTime));
          fadeOutBlack = smootherstep(1.15, 1.88, eTime) * 0.94;
          ending = {
            id: 'answered',
            numeral: 'ENDING I OF II',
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
            numeral: 'ENDING II OF II',
            title: 'LEFT BEHIND',
            epilogue: "You crossed the creek before four o'clock. Behind you, the fourth window went dark.",
            opacity: smootherstep(0.95, 1.85, eTime),
          };
        }
      }
    }

    // Manual inspect prompts (suppressed in demo mode)
    let inspectPrompt = null;
    if (!isDemo) {
      const inspectRes = evaluateManualInspect(px, pz, inspectPressed, t);
      inspectPrompt = inspectRes.prompt;
    }

    // Subtle fade-out controls hint opacity
    let controlsOpacity = 0;
    if (isDemo) {
      // Visible cleanly during opening beat (including t=2.4s start_campfire), fades out before Cottage 1
      controlsOpacity = 0.78 * (1 - smoothstep(3.6, 5.1, t));
    } else if (endingId) {
      controlsOpacity = 0;
    } else {
      const sinceStart = Math.max(0, t - watchStartedAt);
      const movedFromStart = dist2D(px, pz, WORLD_WAYPOINTS.start.x, WORLD_WAYPOINTS.start.z);
      const timeFade = 1 - smoothstep(6.0, 9.5, sinceStart);
      const moveFade = 1 - smoothstep(2.2, 5.2, movedFromStart);
      controlsOpacity = clamp(Math.min(timeFade, moveFade), 0, 1);
    }

    const endingOpacity = ending ? ending.opacity : 0;
    const subtitle = buildSubtitleSnapshot(t, endingOpacity);
    const objectiveText = isDemo ? null : computeManualObjective();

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
      silhouetteAdvance,
      subtitle,
      inspectPrompt,
      controlsOpacity,
      fadeOutBlack,
      showStartOverlay: false,
      objectiveText,
      ending,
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
