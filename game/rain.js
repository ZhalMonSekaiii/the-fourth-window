import * as THREE from './vendor/three.module.min.js';
import { WATER_LEVEL } from './world.js';

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const RAIN_STREAK_VERTEX = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aSpeed;
  attribute float aLength;
  attribute float aWidth;
  attribute float aAlpha;

  uniform float uTime;
  uniform vec3 uFocusPos;
  uniform vec3 uBoxSize;
  uniform vec3 uWindDir;
  uniform vec3 uCamRight;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;

    vec3 travel = uWindDir * (uTime * aSpeed);
    vec3 rel = aOffset + travel - uFocusPos;
    rel = mod(rel + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 headWorld = uFocusPos + rel;
    headWorld.y = mod(aOffset.y + travel.y, uBoxSize.y) - 0.6;

    vec3 streakAxis = normalize(uWindDir);
    vec3 sideAxis = normalize(cross(streakAxis, normalize(cameraPosition - headWorld)));
    if (length(sideAxis) < 0.001) sideAxis = uCamRight;

    vec3 worldPos = headWorld
      + sideAxis * (position.x * aWidth)
      - streakAxis * (position.y * aLength);

    vWorldPos = worldPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const RAIN_STREAK_FRAGMENT = /* glsl */ `
  uniform vec3 uLanternPos;
  uniform float uLanternIntensity;
  uniform float uLightningFlash;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vWorldPos;

  void main() {
    float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float edgeSoft = smoothstep(0.0, 0.55, across);
    float lengthFade = smoothstep(1.0, 0.12, vUv.y) * smoothstep(0.0, 0.08, vUv.y);

    vec3 coolRain = vec3(0.64, 0.80, 0.96);
    vec3 warmRain = vec3(1.0, 0.82, 0.55);

    float dLantern = length(vWorldPos - uLanternPos);
    float lanternCatch = smoothstep(7.5, 0.8, dLantern) * clamp(uLanternIntensity / 6.5, 0.0, 1.2);
    vec3 col = mix(coolRain, warmRain, clamp(lanternCatch * 0.85, 0.0, 0.9));
    col = mix(col, vec3(0.92, 0.97, 1.0), uLightningFlash * 0.72);

    float alpha = edgeSoft * lengthFade * vAlpha * (0.58 + lanternCatch * 0.45 + uLightningFlash * 0.42);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const SPLASH_VERTEX = /* glsl */ `
  attribute vec3 aCenter;
  attribute float aPhase;
  attribute float aScale;

  uniform float uTime;

  varying vec2 vUv;
  varying float vLife;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    float life = fract(uTime * 3.1 + aPhase);
    vLife = life;

    // Delicate wet micro-splash ticks (~6-13cm diameter, never oversized circles!)
    float size = (0.04 + life * 0.15) * aScale;
    vec3 worldPos = aCenter + vec3(position.x * size, 0.0, position.z * size);
    vWorldPos = worldPos;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPLASH_FRAGMENT = /* glsl */ `
  uniform vec3 uLanternPos;
  uniform float uLanternIntensity;
  uniform float uLightningFlash;

  varying vec2 vUv;
  varying float vLife;
  varying vec3 vWorldPos;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    // Razor-thin micro ripple + crisp central droplet impact glint
    float ring = smoothstep(0.96, 0.78, r) * smoothstep(0.60, 0.80, r);
    float bead = smoothstep(0.28, 0.0, r) * smoothstep(0.45, 0.0, vLife);
    float shape = max(ring * 0.72, bead);
    float fade = pow(1.0 - vLife, 1.4) * smoothstep(0.0, 0.12, vLife);

    float dLantern = length(vWorldPos - uLanternPos);
    float warmFactor = smoothstep(6.5, 1.0, dLantern) * clamp(uLanternIntensity / 6.5, 0.0, 1.0);

    vec3 col = mix(vec3(0.56, 0.74, 0.90), vec3(1.0, 0.78, 0.48), warmFactor * 0.75);
    col = mix(col, vec3(0.92, 0.97, 1.0), uLightningFlash * 0.6);

    float alpha = shape * fade * (0.24 + warmFactor * 0.20 + uLightningFlash * 0.22);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createRain(scene, { getGroundHeight }) {
  const group = new THREE.Group();
  scene.add(group);

  const rng = createRng(7721);

  // 1. 2,100 Slanted GPU Rain Streaks via InstancedBufferGeometry quad ribbons
  const STREAK_COUNT = 2100;
  const baseQuad = new THREE.PlaneGeometry(1, 1, 1, 1);
  baseQuad.translate(0, 0.5, 0);

  const streakGeom = new THREE.InstancedBufferGeometry();
  streakGeom.index = baseQuad.index;
  streakGeom.attributes.position = baseQuad.attributes.position;
  streakGeom.attributes.uv = baseQuad.attributes.uv;

  const boxW = 36;
  const boxH = 18;
  const boxD = 36;

  const offsets = new Float32Array(STREAK_COUNT * 3);
  const speeds = new Float32Array(STREAK_COUNT);
  const lengths = new Float32Array(STREAK_COUNT);
  const widths = new Float32Array(STREAK_COUNT);
  const alphas = new Float32Array(STREAK_COUNT);

  for (let i = 0; i < STREAK_COUNT; i++) {
    offsets[i * 3] = (rng() - 0.5) * boxW;
    offsets[i * 3 + 1] = rng() * boxH;
    offsets[i * 3 + 2] = (rng() - 0.5) * boxD;
    speeds[i] = 13.5 + rng() * 5.5;
    lengths[i] = 0.68 + rng() * 0.64;
    widths[i] = 0.018 + rng() * 0.013;
    alphas[i] = 0.36 + rng() * 0.44;
  }

  streakGeom.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  streakGeom.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
  streakGeom.setAttribute('aLength', new THREE.InstancedBufferAttribute(lengths, 1));
  streakGeom.setAttribute('aWidth', new THREE.InstancedBufferAttribute(widths, 1));
  streakGeom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));
  streakGeom.instanceCount = STREAK_COUNT;

  const windDir = new THREE.Vector3(0.24, -1.0, -0.14).normalize();
  const streakUniforms = {
    uTime: { value: 0 },
    uFocusPos: { value: new THREE.Vector3(-11.2, 0.2, 5.2) },
    uBoxSize: { value: new THREE.Vector3(boxW, boxH, boxD) },
    uWindDir: { value: windDir },
    uCamRight: { value: new THREE.Vector3(Math.SQRT1_2, 0, Math.SQRT1_2) },
    uLanternPos: { value: new THREE.Vector3(-11.2, 1.1, 5.2) },
    uLanternIntensity: { value: 7.0 },
    uLightningFlash: { value: 0 },
  };

  const streakMat = new THREE.ShaderMaterial({
    vertexShader: RAIN_STREAK_VERTEX,
    fragmentShader: RAIN_STREAK_FRAGMENT,
    uniforms: streakUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const streakMesh = new THREE.Mesh(streakGeom, streakMat);
  streakMesh.frustumCulled = false;
  streakMesh.renderOrder = 8;
  group.add(streakMesh);

  // 2. 220 Subtle Micro Ground Rain Splash Ticks (unit 1x1 quad, delicate wet flecks!)
  const SPLASH_COUNT = 220;
  const splashQuad = new THREE.PlaneGeometry(1, 1, 1, 1);
  splashQuad.rotateX(-Math.PI / 2);

  const splashGeom = new THREE.InstancedBufferGeometry();
  splashGeom.index = splashQuad.index;
  splashGeom.attributes.position = splashQuad.attributes.position;
  splashGeom.attributes.uv = splashQuad.attributes.uv;

  const splashCenters = new Float32Array(SPLASH_COUNT * 3);
  const splashPhases = new Float32Array(SPLASH_COUNT);
  const splashScales = new Float32Array(SPLASH_COUNT);
  const splashRelXZ = [];

  for (let i = 0; i < SPLASH_COUNT; i++) {
    const rx = (rng() - 0.5) * 24;
    const rz = (rng() - 0.5) * 22;
    splashRelXZ.push([rx, rz]);
    splashPhases[i] = rng();
    splashScales[i] = 0.72 + rng() * 0.55;
  }

  const centerAttr = new THREE.InstancedBufferAttribute(splashCenters, 3);
  splashGeom.setAttribute('aCenter', centerAttr);
  splashGeom.setAttribute('aPhase', new THREE.InstancedBufferAttribute(splashPhases, 1));
  splashGeom.setAttribute('aScale', new THREE.InstancedBufferAttribute(splashScales, 1));
  splashGeom.instanceCount = SPLASH_COUNT;

  const splashUniforms = {
    uTime: { value: 0 },
    uLanternPos: { value: new THREE.Vector3(-11.2, 1.1, 5.2) },
    uLanternIntensity: { value: 7.0 },
    uLightningFlash: { value: 0 },
  };

  const splashMat = new THREE.ShaderMaterial({
    vertexShader: SPLASH_VERTEX,
    fragmentShader: SPLASH_FRAGMENT,
    uniforms: splashUniforms,
    transparent: true,
    depthWrite: false,
  });

  const splashMesh = new THREE.Mesh(splashGeom, splashMat);
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 3;
  group.add(splashMesh);

  let lastAnchorX = Infinity;
  let lastAnchorZ = Infinity;

  function refreshSplashPositions(anchorX, anchorZ) {
    const gx = Math.round(anchorX * 0.5) * 2.0;
    const gz = Math.round(anchorZ * 0.5) * 2.0;
    if (gx === lastAnchorX && gz === lastAnchorZ) return;
    lastAnchorX = gx;
    lastAnchorZ = gz;

    for (let i = 0; i < SPLASH_COUNT; i++) {
      const [rx, rz] = splashRelXZ[i];
      const wx = gx + rx;
      const wz = gz + rz;
      const groundY = getGroundHeight ? getGroundHeight(wx, wz) : 0.22;
      const wy = Math.max(groundY, WATER_LEVEL) + 0.04;
      splashCenters[i * 3] = wx;
      splashCenters[i * 3 + 1] = wy;
      splashCenters[i * 3 + 2] = wz;
    }
    centerAttr.needsUpdate = true;
  }

  refreshSplashPositions(-11.2, 5.2);

  function update(_dt, elapsed, state = {}) {
    streakUniforms.uTime.value = elapsed;
    splashUniforms.uTime.value = elapsed;

    const focus = state.focusPos;
    if (focus) {
      streakUniforms.uFocusPos.value.copy(focus);
      refreshSplashPositions(focus.x, focus.z);
    }

    const ls = state.lanternState;
    if (ls) {
      streakUniforms.uLanternPos.value.copy(ls.position);
      streakUniforms.uLanternIntensity.value = ls.intensity;
      splashUniforms.uLanternPos.value.copy(ls.position);
      splashUniforms.uLanternIntensity.value = ls.intensity;
    }

    const flash = state.lightningFlash || 0;
    streakUniforms.uLightningFlash.value = flash;
    splashUniforms.uLightningFlash.value = flash;
  }

  return { group, update };
}
