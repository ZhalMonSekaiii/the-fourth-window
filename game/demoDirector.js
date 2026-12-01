// THE FOURTH WINDOW — Deterministic ~36.5s Demo Director & Choreography

export const DEMO_DURATION_SEC = 36.5;

export const DEMO_KEYFRAMES = {
  start_campfire: 2.4,
  lantern_stowed: 7.4,
  lantern_lit: 9.0,
  bridge_reflections: 12.6,
  house4_warning: 25.4,
  house4_lightning: 31.45,
  house4_climax: 32.7,
  finale_darkness: 35.9,
};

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

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Timed waypoints aligned cleanly onto world.js LANE_POINTS so the watchman walks
// dead-center down the cobblestones and across the timber arch bridge.
const TRACK_POINTS = [
  // Act 1: Start beside campfire (-13.2, 3.6) and signpost (-9.6, 2.8)
  { t: 0.0, x: -11.2, z: 5.2, ease: 'smooth' },
  { t: 0.75, x: -11.2, z: 5.2, ease: 'linear' },
  { t: 2.4, x: -10.0, z: 4.55, ease: 'smooth' }, // start_campfire (0 / 3, intro radio active)
  { t: 4.9, x: -8.6, z: 3.8, ease: 'linear' }, // dist to Cottage 1 trigger (-5.6, 2.8) = 3.16 -> Wait: keep > 3.4 until 5.3s

  // Act 2: Cross Cottage 1 trigger at t ~ 5.4s -> settle in Cottage 1 yard for lantern stow/lit contrast
  { t: 5.75, x: -6.2, z: 3.0, ease: 'linear' },
  { t: 7.05, x: -3.9, z: 2.05, ease: 'smooth' },
  { t: 9.05, x: -3.9, z: 2.05, ease: 'linear' }, // holds exact spot for lantern_stowed (7.4s) & lantern_lit (9.0s)

  // Act 3: Approach & cross timber arch bridge beside turning waterwheel
  { t: 10.2, x: -1.9, z: 1.18, ease: 'linear' },
  { t: 11.15, x: 0.5, z: 0.2, ease: 'linear' }, // bridgeWest
  { t: 12.6, x: 4.0, z: -0.1, ease: 'linear' }, // bridgeMid -> bridge_reflections (bell tolls ~11.85s at x >= 2.2)
  { t: 14.3, x: 7.5, z: -0.4, ease: 'linear' }, // bridgeEast

  // Act 3b: Past Cottage 2 (2 / 3) and Cottage 3 (3 / 3)
  { t: 16.8, x: 11.0, z: 0.2, ease: 'linear' }, // cottage2 trigger
  { t: 19.1, x: 13.4, z: -0.7, ease: 'linear' },
  { t: 21.1, x: 15.2, z: -1.6, ease: 'linear' }, // cottage3 trigger

  // Act 4: Approach mist gate (x >= 16.8 triggers mist parting + 4/3 crimson + radio warning at t = 22.8s)
  { t: 22.8, x: 16.8, z: -1.82, ease: 'linear' },
  { t: 25.4, x: 18.45, z: -2.02, ease: 'smooth' }, // house4_warning (mist parted, dist to porch 3.0u > 2.4u)
  { t: 26.8, x: 19.2, z: -2.1, ease: 'linear' }, // mistGate

  // Act 5: Step onto House #4 porch at t = 28.4s -> face the glowing fourth door
  { t: 28.4, x: 21.1, z: -2.44, ease: 'smooth' },
  { t: 29.05, x: 21.4, z: -2.5, ease: 'smooth' }, // house4Porch
  { t: 36.5, x: 21.4, z: -2.5, ease: 'linear' },
];

// Fine-tune point index 3 so Cottage 1 trigger (dist <= 3.4 from -5.6, 2.8) crosses cleanly at t ~ 5.45s
// Distance from (-8.95, 4.02) to (-5.6, 2.8) = hypot(3.35, 1.22) = 3.56u (> 3.4u)
TRACK_POINTS[3].t = 5.15;
TRACK_POINTS[3].x = -8.95;
TRACK_POINTS[3].z = 4.02;

function sampleTrackPosition(t) {
  const clampedT = clamp(t, 0, DEMO_DURATION_SEC);
  if (clampedT <= TRACK_POINTS[0].t) {
    return { x: TRACK_POINTS[0].x, z: TRACK_POINTS[0].z };
  }

  for (let i = 0; i < TRACK_POINTS.length - 1; i++) {
    const a = TRACK_POINTS[i];
    const b = TRACK_POINTS[i + 1];
    if (clampedT <= b.t) {
      const span = Math.max(1e-5, b.t - a.t);
      const u = clamp((clampedT - a.t) / span, 0, 1);

      // Pure pause segment
      if (Math.abs(b.x - a.x) < 1e-4 && Math.abs(b.z - a.z) < 1e-4) {
        return { x: a.x, z: a.z };
      }

      const s = b.ease === 'smooth' ? smoothstep(0, 1, u) : u;

      // Gentle Catmull-Rom blend across continuous moving segments,
      // falling back to clean linear/eased interpolation near stops so there is zero overshoot.
      const p0 = TRACK_POINTS[Math.max(0, i - 1)];
      const p3 = TRACK_POINTS[Math.min(TRACK_POINTS.length - 1, i + 2)];
      const prevStopped = Math.hypot(a.x - p0.x, a.z - p0.z) < 0.05;
      const nextStopped = Math.hypot(p3.x - b.x, p3.z - b.z) < 0.05;

      if (prevStopped || nextStopped || i === 0 || i === TRACK_POINTS.length - 2) {
        return {
          x: lerp(a.x, b.x, s),
          z: lerp(a.z, b.z, s),
        };
      }

      // Centripetal-style relaxed Catmull-Rom (tension 0.35) to keep corners graceful on the lane
      const tension = 0.35;
      const m1x = (b.x - p0.x) * tension;
      const m1z = (b.z - p0.z) * tension;
      const m2x = (p3.x - a.x) * tension;
      const m2z = (p3.z - a.z) * tension;

      const s2 = s * s;
      const s3 = s2 * s;
      const h00 = 2 * s3 - 3 * s2 + 1;
      const h10 = s3 - 2 * s2 + s;
      const h01 = -2 * s3 + 3 * s2;
      const h11 = s3 - s2;

      return {
        x: h00 * a.x + h10 * m1x + h01 * b.x + h11 * m2x,
        z: h00 * a.z + h10 * m1z + h01 * b.z + h11 * m2z,
      };
    }
  }

  const last = TRACK_POINTS[TRACK_POINTS.length - 1];
  return { x: last.x, z: last.z };
}

function getDemoPhase(t) {
  if (t < 5.2) return 'act1_start';
  if (t < 6.2) return 'act2_cottage1';
  if (t < 9.2) return 'act2_lantern_test';
  if (t < 14.5) return 'act3_bridge';
  if (t < 22.8) return 'act3_cottages';
  if (t < 28.4) return 'act4_warning';
  if (t < 33.8) return 'act5_porch';
  return 'finale';
}

function computeTargetFacing(t, pos, vx, vz, speed) {
  // At House #4 porch (t >= 28.0s), smoothly lock watchman's gaze directly onto the fourth door (22.8, -3.8)
  const doorDx = 22.8 - pos.x;
  const doorDz = -3.8 - pos.z;
  const doorYaw = Math.atan2(doorDx, doorDz);

  if (t >= 28.6) {
    return doorYaw;
  }

  // While stopped in Cottage 1 yard (7.05s..9.05s), face gently toward lane / Cottage 1 corner
  // so watchman cloak, lantern glow, and Cottage 1 warm window compose cleanly
  if (t >= 6.95 && t <= 9.15 && speed < 0.15) {
    return Math.atan2(3.8, -1.7);
  }

  // Starting beat at campfire (0..0.85s): look down the cobblestone lane toward the village
  if (t < 0.85 && speed < 0.12) {
    return Math.atan2(2.6, -1.35);
  }

  if (speed > 0.08) {
    const moveYaw = Math.atan2(vx, vz);
    if (t > 27.6) {
      const blend = smoothstep(27.6, 28.6, t);
      let diff = doorYaw - moveYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      return moveYaw + diff * blend;
    }
    return moveYaw;
  }

  // Fallback look-ahead along path
  const ahead = sampleTrackPosition(Math.min(DEMO_DURATION_SEC, t + 0.35));
  const adx = ahead.x - pos.x;
  const adz = ahead.z - pos.z;
  if (Math.hypot(adx, adz) > 0.01) {
    return Math.atan2(adx, adz);
  }
  return doorYaw;
}

/**
 * Create the deterministic ~36.5s demo choreography director.
 */
export function createDemoDirector() {
  let lastYaw = Math.atan2(2.6, -1.35);

  function reset() {
    lastYaw = Math.atan2(2.6, -1.35);
  }

  function update(elapsedSimSec) {
    const t = clamp(Number.isFinite(elapsedSimSec) ? elapsedSimSec : 0, 0, DEMO_DURATION_SEC);
    const pos = sampleTrackPosition(t);

    // Central-difference velocity so walk cycle & footsteps are completely smooth
    const h = 0.04;
    const prev = sampleTrackPosition(Math.max(0, t - h));
    const next = sampleTrackPosition(Math.min(DEMO_DURATION_SEC, t + h));
    const span = Math.min(DEMO_DURATION_SEC, t + h) - Math.max(0, t - h);
    const vx = span > 1e-4 ? (next.x - prev.x) / span : 0;
    const vz = span > 1e-4 ? (next.z - prev.z) / span : 0;
    const speed = Math.hypot(vx, vz);

    const rawYaw = computeTargetFacing(t, pos, vx, vz, speed);
    lastYaw = rawYaw;

    // Lantern choreography: stowed at t = 6.2s so darkness visibly swallows Cottage 1's yard,
    // then re-equipped at t = 8.1s before approaching the bridge!
    const lanternCommand = !(t >= 6.2 && t < 8.1);

    // Subtle hero camera look-offset biasing toward House #4 doorway during Act 4/5
    // and toward waterwheel/river during bridge crossing
    const bridgeBias = smoothstep(10.8, 12.2, t) * (1 - smoothstep(13.4, 14.8, t));
    const house4Bias = smootherstep(24.0, 29.2, t);
    const cameraLookOffset = {
      x: bridgeBias * 0.45 + house4Bias * 1.15,
      z: bridgeBias * -0.95 + house4Bias * -1.25,
    };

    return {
      x: pos.x,
      z: pos.z,
      vx,
      vz,
      speed,
      facingYaw: lastYaw,
      isMoving: speed > 0.08,
      lanternCommand,
      inspectPressed: false,
      demoPhase: getDemoPhase(t),
      cameraLookOffset,
      finished: t >= DEMO_DURATION_SEC - 1e-4,
      progress: clamp(t / DEMO_DURATION_SEC, 0, 1),
      durationSec: DEMO_DURATION_SEC,
    };
  }

  return {
    update,
    reset,
    keyframes: DEMO_KEYFRAMES,
    durationSec: DEMO_DURATION_SEC,
  };
}
