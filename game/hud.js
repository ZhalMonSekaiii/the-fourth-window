// THE FOURTH WINDOW — Minimal Diegetic HUD & Live 2D Chladni Resonance Engine

const CHLADNI_CSS_SIZE = 56;
const CHLADNI_BACKING_SIZE = 112; // 2x DPR internal backing pixels for razor sharpness
const CHLADNI_PARTICLE_COUNT = 280;
const CHLADNI_FIELD_GRID = 32;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function nextRand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function evaluateChladni(x, y, n, m) {
  const nPi = n * Math.PI;
  const mPi = m * Math.PI;
  return (
    Math.cos(nPi * x) * Math.cos(mPi * y) -
    Math.cos(mPi * x) * Math.cos(nPi * y)
  );
}

/**
 * Deterministic 2D Chladni nodal plate simulator driven directly by live speech formants.
 */
class ChladniResonator {
  constructor(canvas) {
    this.canvas = canvas;
    this.canvas.width = CHLADNI_BACKING_SIZE;
    this.canvas.height = CHLADNI_BACKING_SIZE;
    this.ctx = canvas.getContext('2d');

    this.n = 2.0;
    this.m = 4.0;
    this.energy = 0.0;
    this.voiced = 0.0;
    this.whisperMix = 0.0;
    this.angle = 0.18;
    this.phaseTime = 0.0;

    this.particles = [];
    this.reset();
  }

  reset() {
    this.rng = mulberry32(0x4f555254); // 'FOUR' deterministic seed
    this.n = 2.0;
    this.m = 4.0;
    this.energy = 0.0;
    this.voiced = 0.0;
    this.whisperMix = 0.0;
    this.angle = 0.18;
    this.phaseTime = 0.0;

    this.particles.length = 0;
    for (let i = 0; i < CHLADNI_PARTICLE_COUNT; i++) {
      const r = Math.sqrt(this.rng()) * 0.9;
      const theta = this.rng() * Math.PI * 2;
      this.particles.push({
        x: Math.cos(theta) * r,
        y: Math.sin(theta) * r,
        vx: 0,
        vy: 0,
        homeX: Math.cos(theta) * r,
        homeY: Math.sin(theta) * r,
        size: 0.72 + this.rng() * 0.62,
        tone: 0.72 + this.rng() * 0.28,
      });
    }
  }

  step(dt, telemetry, isWhisper, stalkerStatic = 0) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.05);
    this.phaseTime += safeDt;

    const rawEnergy = telemetry ? clamp(telemetry.energy || 0, 0, 1) : 0;
    const rawVoiced = telemetry
      ? typeof telemetry.voiced === 'boolean'
        ? telemetry.voiced
          ? 1
          : 0
        : clamp(telemetry.voiced || 0, 0, 1)
      : 0;
    const f1 = telemetry && Number.isFinite(telemetry.f1) ? telemetry.f1 : 480;
    const f2 = telemetry && Number.isFinite(telemetry.f2) ? telemetry.f2 : 1420;
    const f3 = telemetry && Number.isFinite(telemetry.f3) ? telemetry.f3 : 2450;

    // Map formants to authentic Chladni harmonic mode numbers (n, m)
    const f1Norm = clamp((f1 - 240) / 620, 0, 1);
    const f2Norm = clamp((f2 - 760) / 1640, 0, 1);
    const f3Norm = clamp((f3 - 1900) / 1300, 0, 1);

    let targetN = 1.6 + f1Norm * 3.1;
    let targetM = 2.5 + f2Norm * 4.3;
    if (Math.abs(targetM - targetN) < 0.85) {
      targetM = targetN + (targetN > 3.4 ? -0.95 : 0.95);
    }

    const staticStir = clamp(stalkerStatic || 0, 0, 1);
    const modeAlpha = 1 - Math.exp(-safeDt * 12.0);
    const envAlpha = 1 - Math.exp(-safeDt * 18.0);
    this.n = lerp(this.n, targetN, modeAlpha);
    this.m = lerp(this.m, targetM, modeAlpha);
    this.energy = lerp(this.energy, Math.max(rawEnergy, staticStir * 0.24), envAlpha);
    this.voiced = lerp(this.voiced, rawVoiced, envAlpha);
    this.whisperMix = lerp(
      this.whisperMix,
      isWhisper ? 1 : staticStir * 0.42,
      1 - Math.exp(-safeDt * 10.0)
    );

    const targetAngle = 0.14 + (f3Norm - 0.5) * 0.55 + Math.sin(this.phaseTime * 0.7) * 0.06;
    this.angle = lerp(this.angle, targetAngle, 1 - Math.exp(-safeDt * 5.0));

    const cosA = Math.cos(this.angle);
    const sinA = Math.sin(this.angle);
    const n = this.n;
    const m = this.m;
    const energy = this.energy;
    const voiced = this.voiced;

    // Active excitation pushes grains quickly onto nodal curves C(x, y) = 0
    const active = energy > 0.035;
    const eps = 0.014;
    const attractStrength = active
      ? (0.16 + 0.52 * voiced) * (0.35 + 0.95 * energy)
      : 0.0;
    const jitterScale = active
      ? (0.045 + (1 - voiced) * 0.095) * energy + staticStir * 0.045
      : 0.005 + staticStir * 0.025;
    const relaxHome = active ? 0.015 : 0.75;
    const damping = active ? 0.62 : 0.82;

    const particles = this.particles;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      if (active) {
        // Rotate particle into nodal plate frame
        const rx = p.x * cosA - p.y * sinA;
        const ry = p.x * sinA + p.y * cosA;

        const cVal = evaluateChladni(rx, ry, n, m);
        const dCx = (evaluateChladni(rx + eps, ry, n, m) - evaluateChladni(rx - eps, ry, n, m)) / (2 * eps);
        const dCy = (evaluateChladni(rx, ry + eps, n, m) - evaluateChladni(rx, ry - eps, n, m)) / (2 * eps);
        const gradSq = dCx * dCx + dCy * dCy + 0.08;

        // Steepest descent of 0.5 * C(x,y)^2 in plate space
        const stepRx = -(cVal * dCx) / gradSq;
        const stepRy = -(cVal * dCy) / gradSq;

        // Rotate gradient step back to disc space
        const gx = stepRx * cosA + stepRy * sinA;
        const gy = -stepRx * sinA + stepRy * cosA;

        // Antinode agitation: grains far from nodal lines vibrate harder until trapped
        const antinode = clamp(Math.abs(cVal), 0, 1.35);
        const jx = (this.rng() - 0.5) * 2 * jitterScale * (0.35 + antinode);
        const jy = (this.rng() - 0.5) * 2 * jitterScale * (0.35 + antinode);

        p.vx = (p.vx + gx * attractStrength * safeDt * 18 + jx) * damping;
        p.vy = (p.vy + gy * attractStrength * safeDt * 18 + jy) * damping;
      } else {
        // Resting static dust between transmissions
        const driftX = (this.rng() - 0.5) * 2 * jitterScale;
        const driftY = (this.rng() - 0.5) * 2 * jitterScale;
        p.vx = (p.vx + (p.homeX - p.x) * relaxHome * safeDt * 4 + driftX) * damping;
        p.vy = (p.vy + (p.homeY - p.y) * relaxHome * safeDt * 4 + driftY) * damping;
      }

      p.x += p.vx;
      p.y += p.vy;

      // Soft circular plate boundary containment
      const rSq = p.x * p.x + p.y * p.y;
      if (rSq > 0.865) {
        const r = Math.sqrt(rSq);
        const scale = 0.91 / r;
        p.x *= scale;
        p.y *= scale;
        p.vx *= -0.35;
        p.vy *= -0.35;
      }
    }
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;

    const S = CHLADNI_BACKING_SIZE;
    const half = S * 0.5;
    const plateR = half - 5;

    ctx.clearRect(0, 0, S, S);

    const w = this.whisperMix;
    const e = this.energy;

    // Color interpolation: monochrome ivory-silver (#e2e9f0) -> high-luminance coral-crimson (#ff7e73)
    const pr = Math.round(lerp(226, 255, w));
    const pg = Math.round(lerp(233, 126, w));
    const pb = Math.round(lerp(240, 115, w));

    // Hot nodal core highlight (warm ivory -> luminous pale coral #ffd6cf on whisper)
    const hr = Math.round(lerp(248, 255, w));
    const hg = Math.round(lerp(245, 214, w));
    const hb = Math.round(lerp(238, 207, w));

    // Soft circular dark plate backing (no hard box; deeper contrast behind luminous crimson)
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, plateR + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(8, 15, 24, ${lerp(0.54 + w * 0.16, 0.74 + w * 0.1, e).toFixed(3)})`;
    ctx.fill();
    ctx.clip();

    // Subtle crimson ambient plate bloom during whisper so disc never vanishes against dark roofs
    if (w > 0.05) {
      const glow = ctx.createRadialGradient(half, half, 4, half, half, plateR);
      glow.addColorStop(0, `rgba(255, 96, 84, ${(w * (0.14 + 0.18 * e)).toFixed(3)})`);
      glow.addColorStop(0.7, `rgba(255, 76, 66, ${(w * (0.06 + 0.1 * e)).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255, 76, 66, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, S, S);
    }

    const cosA = Math.cos(this.angle);
    const sinA = Math.sin(this.angle);

    // Faint continuous nodal field glow underneath sand particles for crisp mobile compression legibility
    if (e > 0.03) {
      const cell = (plateR * 2) / CHLADNI_FIELD_GRID;
      const whisperBoost = 1 + w * 0.65;
      const baseGlowAlpha = (0.1 + 0.18 * this.voiced) * clamp(e * 1.35, 0, 1) * whisperBoost;

      for (let gy = 0; gy < CHLADNI_FIELD_GRID; gy++) {
        const ny = ((gy + 0.5) / CHLADNI_FIELD_GRID) * 2 - 1;
        for (let gx = 0; gx < CHLADNI_FIELD_GRID; gx++) {
          const nx = ((gx + 0.5) / CHLADNI_FIELD_GRID) * 2 - 1;
          if (nx * nx + ny * ny > 0.92) continue;

          const rx = nx * cosA - ny * sinA;
          const ry = nx * sinA + ny * cosA;
          const absC = Math.abs(evaluateChladni(rx, ry, this.n, this.m));
          if (absC < 0.24) {
            const nodalIntensity = 1 - absC / 0.24;
            const alpha = clamp(nodalIntensity * nodalIntensity * baseGlowAlpha, 0, 0.42);
            if (alpha > 0.012) {
              ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${alpha.toFixed(3)})`;
              ctx.fillRect(
                half + nx * plateR - cell * 0.55,
                half + ny * plateR - cell * 0.55,
                cell * 1.15,
                cell * 1.15
              );
            }
          }
        }
      }
    }

    // Render crisp vibrating Chladni grains with hot luminous nodal cores
    const particles = this.particles;
    const energyVis = clamp(e * (1.35 + w * 0.45), 0, 1);
    const baseParticleAlpha = lerp(0.46 + w * 0.16, 0.98, energyVis);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const cx = half + p.x * (plateR - 2.5);
      const cy = half + p.y * (plateR - 2.5);
      const radius = p.size * lerp(0.92 + w * 0.12, 1.2 + w * 0.16, energyVis);
      const alpha = clamp(baseParticleAlpha * p.tone, 0.24, 0.99);

      // Highlight particles seated directly on nodal lines with bright hot core tint
      let useHot = false;
      if (e > 0.06 && p.tone > 0.84) {
        const rx = p.x * cosA - p.y * sinA;
        const ry = p.x * sinA + p.y * cosA;
        useHot = Math.abs(evaluateChladni(rx, ry, this.n, this.m)) < 0.22;
      }

      if (useHot) {
        ctx.fillStyle = `rgba(${hr}, ${hg}, ${hb}, ${alpha.toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${alpha.toFixed(3)})`;
      }
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Subtle circular hairline plate ring + 4 delicate calibration ticks
    const ringAlpha = lerp(0.32 + w * 0.26, 0.72 + w * 0.2, clamp(e * 1.25, 0, 1));
    ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, ${clamp(ringAlpha, 0, 0.95).toFixed(3)})`;
    ctx.lineWidth = w > 0.5 ? 1.55 : 1.25;
    ctx.beginPath();
    ctx.arc(half, half, plateR + 1.5, 0, Math.PI * 2);
    ctx.stroke();

    // Delicate outer cardinal registration notches
    const notchAlpha = lerp(0.24 + w * 0.24, 0.58 + w * 0.2, e);
    ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, ${clamp(notchAlpha, 0, 0.9).toFixed(3)})`;
    ctx.lineWidth = 1.2;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) * 0.5;
      const r0 = plateR + 1.8;
      const r1 = plateR + 4.5;
      ctx.beginPath();
      ctx.moveTo(half + Math.cos(a) * r0, half + Math.sin(a) * r0);
      ctx.lineTo(half + Math.cos(a) * r1, half + Math.sin(a) * r1);
      ctx.stroke();
    }
  }
}

function buildCompassSvg() {
  const ticks = [];
  for (let i = 0; i < 12; i++) {
    const deg = i * 30;
    const isCardinal = i % 3 === 0;
    const rOuter = 27.5;
    const rInner = isCardinal ? 23.0 : 25.0;
    const rad = ((deg - 90) * Math.PI) / 180;
    const x1 = (32 + Math.cos(rad) * rInner).toFixed(2);
    const y1 = (32 + Math.sin(rad) * rInner).toFixed(2);
    const x2 = (32 + Math.cos(rad) * rOuter).toFixed(2);
    const y2 = (32 + Math.sin(rad) * rOuter).toFixed(2);
    const stroke = isCardinal ? 'rgba(245, 239, 230, 0.72)' : 'rgba(159, 176, 194, 0.34)';
    const width = isCardinal ? '1.15' : '0.75';
    ticks.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}" />`);
  }

  return `
    <svg class="hud-compass-svg" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
      <circle cx="32" cy="32" r="28" fill="rgba(8, 15, 24, 0.28)" stroke="rgba(181, 154, 110, 0.42)" stroke-width="1" />
      <circle cx="32" cy="32" r="23.2" fill="none" stroke="rgba(159, 176, 194, 0.16)" stroke-width="0.6" />
      <g class="hud-compass-dial">
        ${ticks.join('')}
        <text x="32" y="16.5" text-anchor="middle" fill="#b59a6e" font-family="Bahnschrift, Segoe UI, sans-serif" font-size="8.5" font-weight="600" letter-spacing="0.06em">N</text>
        <polygon points="32,19 34.4,32 32,29.6 29.6,32" fill="#f5efe6" opacity="0.92" />
        <polygon points="32,45 34.1,32 32,34.4 29.9,32" fill="#6b7c90" opacity="0.65" />
      </g>
      <circle cx="32" cy="32" r="1.9" fill="#b59a6e" />
      <polygon points="32,1.6 34.2,5.1 29.8,5.1" fill="#f5efe6" opacity="0.8" />
    </svg>
  `;
}

/**
 * Create the minimal diegetic HUD mounted inside #hud-root.
 * @param {HTMLElement} rootElement
 * @param {{ onStart?: () => void, onRestart?: () => void }} [callbacks]
 */
export function createHud(rootElement, callbacks = {}) {
  const root = rootElement || document.getElementById('hud-root');
  if (!root) {
    throw new Error('createHud requires a valid rootElement (#hud-root)');
  }

  let onStartCb = typeof callbacks.onStart === 'function' ? callbacks.onStart : null;
  let onRestartCb = typeof callbacks.onRestart === 'function' ? callbacks.onRestart : null;

  root.innerHTML = '';

  // 1. Top-left minimal watchman readout + subtle diegetic objective + fade-out controls hint
  const watchmanWrap = document.createElement('div');
  watchmanWrap.className = 'hud-watchman';

  const readoutLine = document.createElement('div');
  readoutLine.className = 'hud-readout-line';

  const timeEl = document.createElement('span');
  timeEl.className = 'hud-time';
  timeEl.textContent = '03:14 AM';

  const sepEl = document.createElement('span');
  sepEl.className = 'hud-sep';
  sepEl.textContent = '\u00B7';

  const housesGroup = document.createElement('span');
  housesGroup.className = 'hud-houses-group';

  const housesLabel = document.createElement('span');
  housesLabel.className = 'hud-houses-label';
  housesLabel.textContent = 'HOUSES LIT:';

  const housesCount = document.createElement('span');
  housesCount.className = 'hud-houses-count';
  housesCount.textContent = '0 / 3';

  housesGroup.append(housesLabel, housesCount);

  // Manual-only tabular oil meter (hidden when oilPercent is null, keeping ?demo=1 untouched)
  const oilGroup = document.createElement('span');
  oilGroup.className = 'hud-oil-group';

  const oilSep = document.createElement('span');
  oilSep.className = 'hud-sep';
  oilSep.textContent = '\u00B7';

  const oilLabel = document.createElement('span');
  oilLabel.className = 'hud-oil-label';
  oilLabel.textContent = 'OIL';

  const oilValue = document.createElement('span');
  oilValue.className = 'hud-oil-value';
  oilValue.textContent = '100%';

  oilGroup.append(oilSep, oilLabel, oilValue);

  // Manual-only Iron Storm-Bolt indicator (hidden when hasBolt is false)
  const boltGroup = document.createElement('span');
  boltGroup.className = 'hud-bolt-group';

  const boltSep = document.createElement('span');
  boltSep.className = 'hud-sep';
  boltSep.textContent = '\u00B7';

  const boltTag = document.createElement('span');
  boltTag.className = 'hud-bolt-tag';
  boltTag.textContent = 'IRON BOLT';

  boltGroup.append(boltSep, boltTag);

  readoutLine.append(timeEl, sepEl, housesGroup, oilGroup, boltGroup);

  const objectiveEl = document.createElement('div');
  objectiveEl.className = 'hud-objective';

  const controlsEl = document.createElement('div');
  controlsEl.className = 'hud-controls';
  controlsEl.innerHTML =
    '<span class="hud-key">[WASD]</span> Move' +
    '<span class="hud-ctrl-sep">\u00B7</span>' +
    '<span class="hud-key">[F]</span> Lantern' +
    '<span class="hud-ctrl-sep">\u00B7</span>' +
    '<span class="hud-key">[E]</span> Inspect';

  watchmanWrap.append(readoutLine, objectiveEl, controlsEl);

  // 2. Top-right clean diegetic compass rose
  const compassWrap = document.createElement('div');
  compassWrap.className = 'hud-compass';
  compassWrap.innerHTML = buildCompassSvg();
  const compassDial = compassWrap.querySelector('.hud-compass-dial');

  // 3. Optional subtle manual inspect prompt
  const interactEl = document.createElement('div');
  interactEl.className = 'hud-interact';

  // 4. Bottom-center kinetic editorial subtitles + live 56x56 Chladni resonance canvas
  const captionStage = document.createElement('div');
  captionStage.className = 'hud-caption-stage';

  const captionInner = document.createElement('div');
  captionInner.className = 'hud-caption-inner';

  const chladniWrap = document.createElement('div');
  chladniWrap.className = 'hud-chladni-wrap';

  const chladniCanvas = document.createElement('canvas');
  chladniCanvas.className = 'hud-chladni-canvas';
  chladniCanvas.width = CHLADNI_BACKING_SIZE;
  chladniCanvas.height = CHLADNI_BACKING_SIZE;
  chladniCanvas.style.width = `${CHLADNI_CSS_SIZE}px`;
  chladniCanvas.style.height = `${CHLADNI_CSS_SIZE}px`;
  chladniWrap.appendChild(chladniCanvas);

  const subtitleTextEl = document.createElement('p');
  subtitleTextEl.className = 'hud-subtitle-text';

  captionInner.append(chladniWrap, subtitleTextEl);
  captionStage.appendChild(captionInner);

  // 5. Stalker proximity creeping vignette + Finale dark rain-vignette fade overlay
  const stalkerVignette = document.createElement('div');
  stalkerVignette.className = 'hud-stalker-vignette';

  const fadeOverlay = document.createElement('div');
  fadeOverlay.className = 'hud-fade-overlay';

  // 6. Manual mode clean editorial start overlay (never visible in ?demo=1)
  const startOverlay = document.createElement('div');
  startOverlay.className = 'hud-start-overlay';

  const startTitle = document.createElement('h1');
  startTitle.className = 'hud-start-title';
  startTitle.textContent = 'THE FOURTH WINDOW';

  const startRule = document.createElement('div');
  startRule.className = 'hud-start-rule';

  const startPremise = document.createElement('p');
  startPremise.className = 'hud-start-premise';
  startPremise.textContent = '03:14 AM. Only three houses are occupied tonight.';

  const startCue = document.createElement('button');
  startCue.type = 'button';
  startCue.className = 'hud-start-cue';
  startCue.textContent = 'Click or press any key to begin your watch (sound on)';

  startOverlay.append(startTitle, startRule, startPremise, startCue);

  function handleStartClick(ev) {
    if (ev && typeof ev.stopPropagation === 'function') {
      ev.stopPropagation();
    }
    if (typeof onStartCb === 'function') {
      onStartCb();
    }
  }
  if (typeof startOverlay.addEventListener === 'function') {
    startOverlay.addEventListener('click', handleStartClick);
  }

  // 7. Manual mode editorial two-ending overlay (never visible in ?demo=1)
  const endingOverlay = document.createElement('div');
  endingOverlay.className = 'hud-ending-overlay';

  const endingGameTitle = document.createElement('div');
  endingGameTitle.className = 'hud-ending-game-title';
  endingGameTitle.textContent = 'THE FOURTH WINDOW';

  const endingHeading = document.createElement('h2');
  endingHeading.className = 'hud-ending-heading';

  const endingRule = document.createElement('div');
  endingRule.className = 'hud-ending-rule';

  const endingEpilogue = document.createElement('p');
  endingEpilogue.className = 'hud-ending-epilogue';

  const endingRestartBtn = document.createElement('button');
  endingRestartBtn.type = 'button';
  endingRestartBtn.className = 'hud-ending-restart';
  endingRestartBtn.textContent = 'Begin the watch again [R]';

  endingOverlay.append(endingGameTitle, endingHeading, endingRule, endingEpilogue, endingRestartBtn);

  function handleRestartClick(ev) {
    if (ev && typeof ev.stopPropagation === 'function') {
      ev.stopPropagation();
    }
    if (typeof onRestartCb === 'function') {
      onRestartCb();
    }
  }
  if (typeof endingRestartBtn.addEventListener === 'function') {
    endingRestartBtn.addEventListener('click', handleRestartClick);
  }

  root.append(
    watchmanWrap,
    compassWrap,
    interactEl,
    captionStage,
    stalkerVignette,
    fadeOverlay,
    startOverlay,
    endingOverlay
  );

  const chladni = new ChladniResonator(chladniCanvas);

  // Cached DOM state to minimize reflows
  let lastTimeLabel = '03:14 AM';
  let lastHousesKey = '0/3';
  let lastTwist = false;
  let lastOilKey = 'null';
  let lastHasBolt = false;
  let lastControlsText = null;
  let lastObjectiveText = null;
  let objectiveOpacity = 0;
  let lastSubtitleKey = '';
  let lastPreset = 'radio';
  let lastActiveWordIndex = -2;
  let wordSpans = [];
  let smoothedYaw = 0;
  let yawInitialized = false;
  let lastPrompt = null;
  let promptOpacity = 0;
  let startOverlayOpacity = 0;
  let startOverlayInitialized = false;
  let lastEndingKey = '';
  let smoothedStalkerVignette = 0;

  function buildWordSpans(subtitle) {
    subtitleTextEl.innerHTML = '';
    wordSpans = [];

    const wordEntries =
      Array.isArray(subtitle.words) && subtitle.words.length > 0
        ? subtitle.words
        : String(subtitle.text || '')
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .map((word) => ({ word }));

    for (let i = 0; i < wordEntries.length; i++) {
      const span = document.createElement('span');
      span.className = 'hud-word';
      span.textContent = wordEntries[i].word;
      subtitleTextEl.appendChild(span);
      wordSpans.push(span);

      if (i < wordEntries.length - 1) {
        subtitleTextEl.appendChild(document.createTextNode(' '));
      }
    }
    lastActiveWordIndex = -2;
  }

  function applyWordHighlights(activeWordIndex, finishedLine) {
    if (activeWordIndex === lastActiveWordIndex && !finishedLine) return;
    lastActiveWordIndex = activeWordIndex;

    for (let i = 0; i < wordSpans.length; i++) {
      const span = wordSpans[i];
      const isSpoken = finishedLine || (activeWordIndex >= 0 && i < activeWordIndex);
      const isActive = !finishedLine && i === activeWordIndex;

      if (isActive) {
        span.className = 'hud-word is-active';
      } else if (isSpoken) {
        span.className = 'hud-word is-spoken';
      } else {
        span.className = 'hud-word';
      }
    }
  }

  function reset() {
    chladni.reset();
    lastSubtitleKey = '';
    lastActiveWordIndex = -2;
    lastOilKey = 'null';
    oilGroup.classList.toggle('is-visible', false);
    oilGroup.classList.toggle('is-low', false);
    oilGroup.classList.toggle('is-critical', false);
    lastHasBolt = false;
    boltGroup.classList.toggle('is-visible', false);
    lastControlsText = null;
    lastObjectiveText = null;
    objectiveOpacity = 0;
    objectiveEl.textContent = '';
    objectiveEl.classList.toggle('is-visible', false);
    objectiveEl.classList.toggle('is-urgent', false);
    objectiveEl.style.opacity = '0';
    wordSpans = [];
    subtitleTextEl.innerHTML = '';
    captionStage.style.opacity = '0';
    stalkerVignette.style.opacity = '0';
    smoothedStalkerVignette = 0;
    fadeOverlay.style.opacity = '0';
    interactEl.style.opacity = '0';
    promptOpacity = 0;
    startOverlayOpacity = 0;
    startOverlayInitialized = false;
    startOverlay.style.opacity = '0';
    startOverlay.classList.toggle('is-active', false);
    lastEndingKey = '';
    endingOverlay.style.opacity = '0';
    endingOverlay.classList.toggle('is-interactive', false);
    endingOverlay.classList.toggle('is-answered', false);
    endingOverlay.classList.toggle('is-sealed', false);
    yawInitialized = false;
  }

  function update(dt, elapsed, hudState = {}) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.05);
    const safeElapsed = Number.isFinite(elapsed) ? elapsed : 0;

    if (typeof hudState.onStartClick === 'function') {
      onStartCb = hudState.onStartClick;
    }
    if (typeof hudState.onRestartClick === 'function') {
      onRestartCb = hudState.onRestartClick;
    }

    // 1. Top-left watchman readout
    const timeLabel = hudState.timeLabel || '03:14 AM';
    if (timeLabel !== lastTimeLabel) {
      timeEl.textContent = timeLabel;
      lastTimeLabel = timeLabel;
    }

    const housesLit = Number.isFinite(hudState.housesLit) ? hudState.housesLit : 0;
    const housesTotal = Number.isFinite(hudState.housesTotal) ? hudState.housesTotal : 3;
    const housesKey = `${housesLit}/${housesTotal}`;
    if (housesKey !== lastHousesKey) {
      housesCount.textContent = `${housesLit} / ${housesTotal}`;
      lastHousesKey = housesKey;
    }

    const twistActive = Boolean(hudState.twistActive || housesLit > housesTotal);
    if (twistActive !== lastTwist) {
      housesCount.classList.toggle('is-twist', twistActive);
      lastTwist = twistActive;
    }

    // Controlled deterministic crimson flicker/pulse (stays legible on any paused frame)
    if (twistActive) {
      const slowPulse = 0.5 + 0.5 * Math.sin(safeElapsed * 4.2);
      const microFlicker =
        Math.sin(safeElapsed * 23.0) * Math.sin(safeElapsed * 37.3) > 0.72 ? -0.14 : 0;
      const twistOpacity = clamp(0.84 + slowPulse * 0.16 + microFlicker, 0.74, 1.0);
      housesCount.style.opacity = twistOpacity.toFixed(3);
    } else if (housesCount.style.opacity !== '') {
      housesCount.style.opacity = '';
    }

    // 1a. Manual-only tabular Oil % & Iron Bolt badges (strictly hidden in ?demo=1)
    const oilVal = Number.isFinite(hudState.oilPercent) ? clamp(Math.round(hudState.oilPercent), 0, 100) : null;
    const oilKey = oilVal === null ? 'null' : String(oilVal);
    if (oilKey !== lastOilKey) {
      if (oilVal === null) {
        oilGroup.classList.toggle('is-visible', false);
        oilGroup.classList.toggle('is-low', false);
        oilGroup.classList.toggle('is-critical', false);
      } else {
        oilValue.textContent = `${oilVal}%`;
        oilGroup.classList.toggle('is-visible', true);
        oilGroup.classList.toggle('is-low', oilVal < 30 && oilVal > 10);
        oilGroup.classList.toggle('is-critical', oilVal <= 10);
      }
      lastOilKey = oilKey;
    }

    const hasBolt = Boolean(hudState.hasBolt);
    if (hasBolt !== lastHasBolt) {
      boltGroup.classList.toggle('is-visible', hasBolt);
      lastHasBolt = hasBolt;
    }

    // 1b. Subtle diegetic objective line (manual mode only; null in ?demo=1 so layout stays untouched)
    const objectiveText = hudState.objectiveText || null;
    if (objectiveText) {
      if (objectiveText !== lastObjectiveText) {
        objectiveEl.textContent = objectiveText;
        lastObjectiveText = objectiveText;
      }
      objectiveEl.classList.toggle('is-visible', true);
      objectiveEl.classList.toggle('is-urgent', twistActive);
      objectiveOpacity = clamp(objectiveOpacity + safeDt * 4.2, 0, 1);
      objectiveEl.style.opacity = objectiveOpacity.toFixed(3);
    } else {
      objectiveOpacity = clamp(objectiveOpacity - safeDt * 5.0, 0, 1);
      objectiveEl.style.opacity = objectiveOpacity.toFixed(3);
      if (objectiveOpacity <= 0.01) {
        objectiveEl.classList.toggle('is-visible', false);
        lastObjectiveText = null;
      }
    }

    // 2. Subtle fade-out controls hint (optional override via controlsHintText)
    const customControls = typeof hudState.controlsHintText === 'string' ? hudState.controlsHintText : null;
    if (customControls !== lastControlsText) {
      if (customControls) {
        controlsEl.textContent = customControls;
      } else {
        controlsEl.innerHTML =
          '<span class="hud-key">[WASD]</span> Move' +
          '<span class="hud-ctrl-sep">\u00B7</span>' +
          '<span class="hud-key">[F]</span> Lantern' +
          '<span class="hud-ctrl-sep">\u00B7</span>' +
          '<span class="hud-key">[E]</span> Inspect';
      }
      lastControlsText = customControls;
    }
    const controlsOpacity = clamp(
      Number.isFinite(hudState.controlsOpacity) ? hudState.controlsOpacity : 1,
      0,
      1
    );
    controlsEl.style.opacity = controlsOpacity.toFixed(3);

    // 3. Top-right diegetic compass rose synced smoothly to compassYawRad
    const targetYaw = Number.isFinite(hudState.compassYawRad)
      ? hudState.compassYawRad
      : Number.isFinite(hudState.playerYaw)
      ? hudState.playerYaw
      : 0;

    if (!yawInitialized) {
      smoothedYaw = targetYaw;
      yawInitialized = true;
    } else {
      // Shortest angular distance
      let delta = targetYaw - smoothedYaw;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      smoothedYaw += delta * (1 - Math.exp(-safeDt * 12));
    }

    if (compassDial) {
      const deg = ((-smoothedYaw * 180) / Math.PI).toFixed(2);
      compassDial.style.transform = `rotate(${deg}deg)`;
    }

    // 4. Optional subtle manual inspect prompt
    const promptText = hudState.inspectPrompt || null;
    if (promptText) {
      if (promptText !== lastPrompt) {
        interactEl.textContent = promptText;
        lastPrompt = promptText;
      }
      promptOpacity = clamp(promptOpacity + safeDt * 5.0, 0, 1);
    } else {
      promptOpacity = clamp(promptOpacity - safeDt * 6.0, 0, 1);
    }
    interactEl.style.opacity = promptOpacity.toFixed(3);
    interactEl.style.transform = `translateX(-50%) translateY(${((1 - promptOpacity) * 4).toFixed(2)}px)`;

    // 5. Bottom-center kinetic editorial subtitles + live 56x56 Chladni disc
    const stalkerProx = clamp(
      Number.isFinite(hudState.stalkerProximity) ? hudState.stalkerProximity : 0,
      0,
      1
    );
    const stalkerStatic = stalkerProx > 0.2 ? clamp((stalkerProx - 0.2) / 0.8, 0, 1) : 0;

    const subtitle = hudState.subtitle || null;
    const subOpacity = subtitle
      ? clamp(Number.isFinite(subtitle.opacity) ? subtitle.opacity : 1, 0, 1)
      : 0;
    const isWhisper = Boolean(subtitle && subtitle.preset === 'whisper');

    if (subtitle && subOpacity > 0.005) {
      const subKey = `${subtitle.id || ''}|${subtitle.text || ''}`;
      if (subKey !== lastSubtitleKey) {
        buildWordSpans(subtitle);
        lastSubtitleKey = subKey;
      }

      const preset = isWhisper ? 'whisper' : 'radio';
      if (preset !== lastPreset) {
        captionStage.classList.toggle('is-whisper', isWhisper);
        lastPreset = preset;
      }

      const activeIdx = Number.isFinite(subtitle.activeWordIndex) ? subtitle.activeWordIndex : -1;
      const finishedLine = Boolean(subtitle.finished);
      applyWordHighlights(activeIdx, finishedLine);

      captionStage.style.opacity = subOpacity.toFixed(3);
      chladni.step(safeDt, subtitle.telemetry || null, isWhisper, stalkerStatic);
      chladni.render();
    } else {
      captionStage.style.opacity = '0';
      // Gently settle grains toward resting static dust when hidden
      chladni.step(safeDt, null, false, stalkerStatic);
    }

    // 5b. Creeping red-slate Stalker vignette pulse when stalkerProximity > 0.2 (0 in ?demo=1)
    const heartbeatWave = 0.78 + 0.22 * Math.sin(safeElapsed * (4.2 + stalkerStatic * 5.2));
    const targetVig = stalkerStatic * heartbeatWave * 0.92;
    smoothedStalkerVignette = lerp(
      smoothedStalkerVignette,
      targetVig,
      1 - Math.exp(-safeDt * 8.0)
    );
    stalkerVignette.style.opacity =
      smoothedStalkerVignette > 0.004 ? smoothedStalkerVignette.toFixed(3) : '0';

    // 6. Finale dark rain-vignette fade overlay
    const fadeVal = clamp(Number.isFinite(hudState.fadeOutBlack) ? hudState.fadeOutBlack : 0, 0, 1);
    fadeOverlay.style.opacity = fadeVal.toFixed(3);

    // 7. Manual start overlay (instant mount on manual launch, smooth fade out once started)
    const showStart = Boolean(hudState.showStartOverlay);
    if (!startOverlayInitialized) {
      startOverlayOpacity = showStart ? 1 : 0;
      startOverlayInitialized = true;
    } else if (showStart) {
      startOverlayOpacity = clamp(startOverlayOpacity + safeDt * 4.0, 0, 1);
    } else {
      startOverlayOpacity = clamp(startOverlayOpacity - safeDt * 3.8, 0, 1);
    }
    startOverlay.style.opacity = startOverlayOpacity.toFixed(3);
    startOverlay.classList.toggle('is-active', showStart && startOverlayOpacity > 0.1);

    // 8. Manual editorial three-ending overlay
    const ending = hudState.ending || null;
    if (ending && Number.isFinite(ending.opacity) && ending.opacity > 0.005) {
      const endingKey = `${ending.id || ''}|${ending.numeral || ''}|${ending.title || ''}|${ending.epilogue || ''}`;
      if (endingKey !== lastEndingKey) {
        endingHeading.textContent = `${ending.numeral || ''} \u2014 ${ending.title || ''}`;
        endingEpilogue.textContent = ending.epilogue || '';
        endingOverlay.classList.toggle('is-answered', ending.id === 'answered');
        endingOverlay.classList.toggle('is-sealed', ending.id === 'sealed');
        lastEndingKey = endingKey;
      }
      const endOp = clamp(ending.opacity, 0, 1);
      endingOverlay.style.opacity = endOp.toFixed(3);
      endingOverlay.classList.toggle('is-interactive', endOp > 0.5);
    } else {
      endingOverlay.style.opacity = '0';
      endingOverlay.classList.toggle('is-interactive', false);
    }
  }

  function destroy() {
    if (typeof startOverlay.removeEventListener === 'function') {
      startOverlay.removeEventListener('click', handleStartClick);
    }
    if (typeof endingRestartBtn.removeEventListener === 'function') {
      endingRestartBtn.removeEventListener('click', handleRestartClick);
    }
    root.innerHTML = '';
  }

  return {
    update,
    reset,
    destroy,
  };
}
