import * as THREE from './vendor/three.module.min.js';
import { createLighting } from './lighting.js';
import { createWatchman } from './character.js';
import { createWater } from './water.js';
import { createRain } from './rain.js';
import {
  WORLD_WAYPOINTS,
  createWorld,
  getGroundHeight,
  getSurfaceType,
  isWalkable,
} from './world.js';
import { createHud } from './hud.js';
import { createStory } from './story.js';
import {
  DEMO_DURATION_SEC,
  DEMO_KEYFRAMES,
  createDemoDirector,
} from './demoDirector.js';
import { createVoicePlayer } from './voiceSynth.js';
import { createSfxEngine } from './sfxSynth.js';

const params = new URLSearchParams(window.location.search);
const isDemoMode = params.get('demo') === '1' || params.get('demo') === 'true';

const canvas = document.getElementById('game-canvas');
const hudRoot = document.getElementById('hud-root');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
const lighting = createLighting(scene, renderer);
const world = createWorld(scene, { includeSimpleWater: false });
const water = createWater(scene);
const rain = createRain(scene, { getGroundHeight });
const watchman = createWatchman(scene);
const demoDirector = createDemoDirector();

// Lazy Web Audio initialization (unlocks cleanly on first user gesture; headless steps stay silent)
let audioCtx = null;
let realVoicePlayer = null;
let realSfxEngine = null;
let audioUnlocked = false;
let suppressLiveAudio = isDemoMode;
let manualStarted = isDemoMode;

function ensureAudioUnlocked() {
  if (suppressLiveAudio) return;
  if (!audioCtx) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    try {
      audioCtx = new AudioCtor({ sampleRate: 48000 });
      realVoicePlayer = createVoicePlayer(audioCtx);
      realSfxEngine = createSfxEngine(audioCtx);
    } catch (_) {
      audioCtx = null;
      return;
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  if (realSfxEngine && !audioUnlocked) {
    try {
      realSfxEngine.unlock();
      audioUnlocked = true;
    } catch (_) {
      // Ignore unlock failures on headless environments
    }
  }
}

function beginWatchFromInteraction() {
  suppressLiveAudio = false;
  ensureAudioUnlocked();
  if (!isDemoMode && !manualStarted) {
    manualStarted = true;
  }
}

const voiceAdapter = {
  play(lineId, opts) {
    if (suppressLiveAudio || !realVoicePlayer) return null;
    try {
      return realVoicePlayer.play(lineId, opts);
    } catch (_) {
      return null;
    }
  },
  stop() {
    if (realVoicePlayer && typeof realVoicePlayer.stop === 'function') {
      try {
        realVoicePlayer.stop();
      } catch (_) {}
    }
  },
};

const sfxAdapter = {
  trigger(eventName, eventParams) {
    if (suppressLiveAudio || !realSfxEngine) return false;
    try {
      return realSfxEngine.trigger(eventName, eventParams);
    } catch (_) {
      return false;
    }
  },
  setAmbientMix(mix) {
    if (suppressLiveAudio || !realSfxEngine || !audioUnlocked) return;
    try {
      realSfxEngine.setAmbientMix(mix);
    } catch (_) {}
  },
};

const story = createStory({
  voicePlayer: voiceAdapter,
  sfxEngine: sfxAdapter,
});

// True orthographic isometric camera (~35.26 deg pitch, 45 deg yaw SW -> NE)
const ISO_OFFSET = new THREE.Vector3(-28, 28, 28);
const BASE_FRUSTUM_SIZE = 15.2;
const CLIMAX_FRUSTUM_SIZE = 11.4;
let currentFrustumSize = BASE_FRUSTUM_SIZE;

const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.5, 160);

const ISO_FORWARD = new THREE.Vector3(Math.SQRT1_2, 0, -Math.SQRT1_2);
const ISO_RIGHT = new THREE.Vector3(Math.SQRT1_2, 0, Math.SQRT1_2);

const playerState = {
  x: WORLD_WAYPOINTS.start.x,
  y: getGroundHeight(WORLD_WAYPOINTS.start.x, WORLD_WAYPOINTS.start.z),
  z: WORLD_WAYPOINTS.start.z,
  yaw: 0.72 * Math.PI,
  speed: 0,
  lanternEquipped: true,
};

const cameraTarget = new THREE.Vector3(
  playerState.x + 1.0,
  playerState.y + 0.45,
  playerState.z - 0.75
);
const desiredTarget = cameraTarget.clone();
const house4ClimaxFocus = new THREE.Vector3(22.65, 1.15, -3.75);

let simTime = 0;
let footstepAccum = 0;
let footstepVariant = 0;
let lastStoryState = null;
let cameraOverride = null;
let manualInspectQueued = false;

const keys = new Set();

function isEndingLocked() {
  if (isDemoMode || !lastStoryState) return false;
  return Boolean(lastStoryState.ending) || (lastStoryState.silhouetteAdvance || 0) > 0.01;
}

function resetGame() {
  simTime = 0;
  footstepAccum = 0;
  footstepVariant = 0;
  manualInspectQueued = false;
  cameraOverride = null;
  lastStoryState = null;
  keys.clear();

  if (!isDemoMode) {
    manualStarted = true;
    suppressLiveAudio = false;
    ensureAudioUnlocked();
  }

  playerState.x = WORLD_WAYPOINTS.start.x;
  playerState.z = WORLD_WAYPOINTS.start.z;
  playerState.y = getGroundHeight(playerState.x, playerState.z);
  playerState.yaw = 0.72 * Math.PI;
  playerState.speed = 0;
  playerState.lanternEquipped = true;

  watchman.setLanternEquipped(true);
  watchman.setLanternDying(0);
  watchman.setPose(playerState);

  demoDirector.reset();
  story.reset();
  hud.reset();
  voiceAdapter.stop();

  currentFrustumSize = BASE_FRUSTUM_SIZE;
  cameraTarget.set(playerState.x + 1.0, playerState.y + 0.45, playerState.z - 0.75);
}

const hud = createHud(hudRoot, {
  onStart: () => {
    beginWatchFromInteraction();
  },
  onRestart: () => {
    resetGame();
  },
});

window.addEventListener('pointerdown', () => {
  beginWatchFromInteraction();
});

window.addEventListener('keydown', (e) => {
  beginWatchFromInteraction();
  const code = e.code;

  if (isDemoMode) return;

  if (code === 'KeyR' && !e.repeat) {
    resetGame();
    return;
  }

  if (isEndingLocked()) return;

  // Do NOT swallow WASD / F / E on the first keypress so eager players and automated tests act immediately
  keys.add(code);

  if (code === 'KeyF' && !e.repeat) {
    playerState.lanternEquipped = !playerState.lanternEquipped;
    watchman.setLanternEquipped(playerState.lanternEquipped);
  }
  if (code === 'KeyE' && !e.repeat) {
    manualInspectQueued = true;
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

function applyCamera(target, frustum = currentFrustumSize) {
  const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
  const halfH = frustum * 0.5;
  const halfW = halfH * aspect;
  camera.left = -halfW;
  camera.right = halfW;
  camera.top = halfH;
  camera.bottom = -halfH;
  camera.updateProjectionMatrix();

  camera.position.copy(target).add(ISO_OFFSET);
  camera.lookAt(target);
}

function updateManualMovement(dt) {
  if (!manualStarted || isEndingLocked()) {
    playerState.speed = 0;
    playerState.y = getGroundHeight(playerState.x, playerState.z);
    return;
  }

  let inForward = 0;
  let inRight = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) inForward += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) inForward -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) inRight += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) inRight -= 1;

  const moveVec = new THREE.Vector3()
    .addScaledVector(ISO_FORWARD, inForward)
    .addScaledVector(ISO_RIGHT, inRight);

  if (moveVec.lengthSq() > 0.001) {
    moveVec.normalize();
    const walkSpeed = 3.15;
    const stepX = moveVec.x * walkSpeed * dt;
    const stepZ = moveVec.z * walkSpeed * dt;

    let moved = false;
    if (isWalkable(playerState.x + stepX, playerState.z + stepZ)) {
      playerState.x += stepX;
      playerState.z += stepZ;
      moved = true;
    } else if (isWalkable(playerState.x + stepX, playerState.z)) {
      playerState.x += stepX;
      moved = true;
    } else if (isWalkable(playerState.x, playerState.z + stepZ)) {
      playerState.z += stepZ;
      moved = true;
    }

    const targetYaw = Math.atan2(moveVec.x, moveVec.z);
    let diff = targetYaw - playerState.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    playerState.yaw += diff * Math.min(1, dt * 10.5);
    playerState.speed = moved ? walkSpeed : 0;
  } else {
    playerState.speed = 0;
  }

  playerState.y = getGroundHeight(playerState.x, playerState.z);
}

function stepSimulation(dt, renderFrame = true) {
  const clampedDt = Math.min(Math.max(dt, 0), 0.1);
  simTime += clampedDt;

  let demoFrame = null;
  let inspectNow = manualInspectQueued;
  manualInspectQueued = false;

  if (isDemoMode) {
    demoFrame = demoDirector.update(simTime);
    playerState.x = demoFrame.x;
    playerState.z = demoFrame.z;
    playerState.y = getGroundHeight(playerState.x, playerState.z);
    playerState.yaw = demoFrame.facingYaw;
    playerState.speed = demoFrame.speed;

    if (demoFrame.lanternCommand !== playerState.lanternEquipped) {
      playerState.lanternEquipped = demoFrame.lanternCommand;
      watchman.setLanternEquipped(playerState.lanternEquipped);
    }
    inspectNow = Boolean(demoFrame.inspectPressed);
  } else {
    updateManualMovement(clampedDt);
  }

  // Advance 5-act story state machine & deterministic audio timeline
  const storyState = story.update(clampedDt, simTime, {
    playerPos: { x: playerState.x, y: playerState.y, z: playerState.z },
    lanternEquipped: playerState.lanternEquipped,
    inspectPressed: inspectNow,
    isDemo: isDemoMode,
    demoPhase: demoFrame ? demoFrame.demoPhase : null,
    started: manualStarted,
  });
  lastStoryState = storyState;

  // Surface-aware footsteps synced to walk speed
  if (playerState.speed > 0.35) {
    footstepAccum += clampedDt * (playerState.speed / 1.48);
    if (footstepAccum >= 1.0) {
      footstepAccum -= 1.0;
      const surface = getSurfaceType(playerState.x, playerState.z);
      const variant = footstepVariant++ % 4;
      sfxAdapter.trigger('footstep', { surface, variant });
      story.logSfx('footstep', { surface, variant }, Math.round(simTime * 1000));
    }
  } else {
    footstepAccum = Math.min(footstepAccum, 0.55);
  }

  // Update watchman pose, lantern stow/equip blend, and finale lantern dying sputter
  watchman.setLanternDying(storyState.lanternDying || 0);
  watchman.setPose(playerState);
  watchman.update(clampedDt, simTime);
  const lanternState = watchman.getLanternState();

  // Ambient SFX mix dynamically tracks river/waterwheel proximity, lantern flame & House #4 tension
  const distWheel = Math.hypot(
    playerState.x - WORLD_WAYPOINTS.waterwheel.x,
    playerState.z - WORLD_WAYPOINTS.waterwheel.z
  );
  const wheelMix = Math.max(0, 1 - distWheel / 14.0) * 0.55;
  sfxAdapter.setAmbientMix({
    rain: 0.42,
    lantern: lanternState.blend * 0.28,
    waterwheel: wheelMix,
    tension: (storyState.tension || 0) * 0.52,
  });

  // Update 3D world: waterwheel, mist parting, campfire, cottage windows, House #4 door & advancing silhouette
  world.update(clampedDt, simTime, {
    house4DoorOpen: storyState.house4DoorOpen,
    lightningFlash: storyState.lightningFlash,
    mistParting: storyState.mistParting,
    silhouetteAdvance: storyState.silhouetteAdvance || 0,
    twistActive: storyState.twistActive,
  });

  // Camera framing: identical in ?demo=1; in manual mode eases zoom back out if player flees west for Ending II
  const porchDist = Math.hypot(
    playerState.x - WORLD_WAYPOINTS.house4Porch.x,
    playerState.z - WORLD_WAYPOINTS.house4Porch.z
  );
  const proximityZoomWeight = isDemoMode
    ? 1.0
    : THREE.MathUtils.clamp(1.0 - (porchDist - 2.6) / 3.4, 0, 1);
  const zoom = (storyState.cameraZoom || 0) * proximityZoomWeight;
  currentFrustumSize = THREE.MathUtils.lerp(BASE_FRUSTUM_SIZE, CLIMAX_FRUSTUM_SIZE, zoom);

  if (cameraOverride) {
    desiredTarget.copy(cameraOverride);
  } else {
    const demoOffX = demoFrame && demoFrame.cameraLookOffset ? demoFrame.cameraLookOffset.x : 0;
    const demoOffZ = demoFrame && demoFrame.cameraLookOffset ? demoFrame.cameraLookOffset.z : 0;
    desiredTarget.set(
      playerState.x + 0.95 + demoOffX,
      playerState.y + 0.45,
      playerState.z - 0.70 + demoOffZ
    );
    if (zoom > 0.001) {
      desiredTarget.lerp(house4ClimaxFocus, zoom * 0.86);
    }
  }

  const camAlpha = 1 - Math.exp(-clampedDt * 5.6);
  cameraTarget.lerp(desiredTarget, camAlpha);

  lighting.update(clampedDt, simTime, {
    targetPos: new THREE.Vector3(playerState.x, playerState.y, playerState.z),
    lightningFlash: storyState.lightningFlash,
    tension: storyState.tension,
    lanternLitFactor: lanternState.blend,
  });

  applyCamera(cameraTarget, currentFrustumSize);

  const reflectionLights = world.getReflectionLights(lanternState);
  water.update(clampedDt, simTime, {
    lights: reflectionLights,
    camera,
    lightningFlash: storyState.lightningFlash,
    fogColor: lighting.fog.color,
    fogDensity: lighting.fog.density,
  });

  rain.update(clampedDt, simTime, {
    focusPos: cameraTarget,
    lanternState,
    lightningFlash: storyState.lightningFlash,
    camera,
  });

  // Update minimal diegetic HUD, compass, kinetic editorial subtitles, Chladni canvas & manual start/objective/endings
  hud.update(clampedDt, simTime, {
    timeLabel: storyState.timeLabel,
    housesLit: storyState.housesLit,
    housesTotal: storyState.housesTotal,
    twistActive: storyState.twistActive,
    compassYawRad: playerState.yaw - Math.PI * 0.75,
    controlsOpacity: storyState.controlsOpacity,
    inspectPrompt: storyState.inspectPrompt,
    fadeOutBlack: storyState.fadeOutBlack,
    subtitle: storyState.subtitle,
    showStartOverlay: Boolean(storyState.showStartOverlay),
    objectiveText: storyState.objectiveText ?? null,
    ending: storyState.ending ?? null,
  });

  if (renderFrame) {
    renderer.render(scene, camera);
  }
}

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  applyCamera(cameraTarget, currentFrustumSize);
  renderer.render(scene, camera);
});

// ---------- Deterministic Verification & Video Capture Hooks ----------

window.__DEMO_KEYFRAMES__ = DEMO_KEYFRAMES;

window.__stepFrame = (dt = 1 / 60) => {
  const prevSuppress = suppressLiveAudio;
  suppressLiveAudio = true;
  stepSimulation(dt, true);
  suppressLiveAudio = prevSuppress;
  return simTime;
};

window.__advanceTo = (targetSec, dt = 1 / 60) => {
  const prevSuppress = suppressLiveAudio;
  suppressLiveAudio = true;
  while (simTime + 1e-6 < targetSec) {
    const step = Math.min(dt, targetSec - simTime);
    const isLast = simTime + step + 1e-6 >= targetSec;
    stepSimulation(step, isLast);
  }
  suppressLiveAudio = prevSuppress;
  return simTime;
};

window.__getAudioTimeline = () => story.getAudioTimeline();

window.__exportFullDemoTimeline = (dt = 1 / 60) => {
  const simDirector = createDemoDirector();
  const simStory = createStory({ voicePlayer: null, sfxEngine: null });
  let t = 0;
  let stepAcc = 0;
  let stepVar = 0;
  while (t <= DEMO_DURATION_SEC + 0.15) {
    const df = simDirector.update(t);
    const y = getGroundHeight(df.x, df.z);
    simStory.update(dt, t, {
      playerPos: { x: df.x, y, z: df.z },
      lanternEquipped: df.lanternCommand,
      inspectPressed: Boolean(df.inspectPressed),
      isDemo: true,
      demoPhase: df.demoPhase,
      started: true,
    });
    if (df.speed > 0.35) {
      stepAcc += dt * (df.speed / 1.48);
      if (stepAcc >= 1.0) {
        stepAcc -= 1.0;
        const surface = getSurfaceType(df.x, df.z);
        simStory.logSfx('footstep', { surface, variant: stepVar++ % 4 }, Math.round(t * 1000));
      }
    } else {
      stepAcc = Math.min(stepAcc, 0.55);
    }
    t += dt;
  }
  return {
    durationSec: DEMO_DURATION_SEC,
    keyframes: { ...DEMO_KEYFRAMES },
    audioTimeline: simStory.getAudioTimeline(),
  };
};

window.__setPlayerPos = (x, z, yaw = playerState.yaw) => {
  playerState.x = x;
  playerState.z = z;
  playerState.y = getGroundHeight(x, z);
  playerState.yaw = yaw;
  cameraOverride = null;
  cameraTarget.set(x + 0.95, playerState.y + 0.45, z - 0.70);
  const prevSuppress = suppressLiveAudio;
  suppressLiveAudio = true;
  stepSimulation(1 / 60, true);
  suppressLiveAudio = prevSuppress;
};

window.__setCameraView = (x, z, nextFrustum = BASE_FRUSTUM_SIZE) => {
  currentFrustumSize = nextFrustum;
  cameraOverride = new THREE.Vector3(x, getGroundHeight(x, z) + 0.5, z);
  cameraTarget.copy(cameraOverride);
  const prevSuppress = suppressLiveAudio;
  suppressLiveAudio = true;
  stepSimulation(1 / 60, true);
  suppressLiveAudio = prevSuppress;
};

window.__getGameState = () => ({
  stage: 4,
  isDemoMode,
  started: manualStarted,
  simTime,
  playerPos: { x: playerState.x, y: playerState.y, z: playerState.z },
  lanternEquipped: playerState.lanternEquipped,
  lanternBlend: watchman.getLanternState().blend,
  surfaceType: getSurfaceType(playerState.x, playerState.z),
  walkable: isWalkable(playerState.x, playerState.z),
  story: lastStoryState
    ? {
        act: lastStoryState.act,
        housesLit: lastStoryState.housesLit,
        twistActive: lastStoryState.twistActive,
        mistParting: lastStoryState.mistParting,
        house4DoorOpen: lastStoryState.house4DoorOpen,
        lightningFlash: lastStoryState.lightningFlash,
        cameraZoom: lastStoryState.cameraZoom,
        lanternDying: lastStoryState.lanternDying,
        silhouetteAdvance: lastStoryState.silhouetteAdvance || 0,
        showStartOverlay: Boolean(lastStoryState.showStartOverlay),
        objectiveText: lastStoryState.objectiveText ?? null,
        ending: lastStoryState.ending ? lastStoryState.ending.id : null,
      }
    : null,
});

// Initial deterministic frame at t = 0
stepSimulation(1 / 60, true);
window.__GAME_READY__ = true;

let lastRaf = performance.now();
function animate(now) {
  const dt = Math.min((now - lastRaf) / 1000, 0.05);
  lastRaf = now;
  if (!isDemoMode) {
    stepSimulation(dt, true);
  }
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
