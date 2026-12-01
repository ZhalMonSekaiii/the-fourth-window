import * as THREE from './vendor/three.module.min.js';
import { WATER_LEVEL, riverCenterX, riverHalfWidth } from './world.js';

const MAX_LIGHTS = 8;

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;
  varying float vBankDist;

  void main() {
    vec3 pos = position;
    float swell =
      sin(pos.z * 0.95 - uTime * 1.85 + pos.x * 0.55) * 0.018 +
      cos(pos.z * 1.75 - uTime * 2.5 - pos.x * 1.05) * 0.010;
    pos.y += swell;

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;

    float center = 4.0 + sin(worldPos.z * 0.14) * 1.4;
    float halfW = 2.65 + 0.55 * exp(-pow((worldPos.z + 4.2) / 3.2, 2.0));
    vBankDist = abs(worldPos.x - center) / max(halfW, 0.5);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uViewDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uLightningFlash;
  uniform vec3 uWheelPos;
  uniform int uLightCount;
  uniform vec3 uLightPos[${MAX_LIGHTS}];
  uniform vec3 uLightColor[${MAX_LIGHTS}];
  uniform float uLightIntensity[${MAX_LIGHTS}];
  uniform float uLightRadius[${MAX_LIGHTS}];

  varying vec3 vWorldPos;
  varying float vBankDist;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }

  vec2 hash22(vec2 p) {
    float n = hash21(p);
    return vec2(n, hash21(p + vec2(19.37, 47.13)));
  }

  // Multi-octave directional downstream ripples (+z current, eased ~20% for glassy sheen)
  vec2 waterRippleGrad(vec2 p, float t) {
    vec2 g = vec2(0.0);

    float a1 = p.x * 1.9 + p.y * 2.4 - t * 2.3;
    g += vec2(1.9, 2.4) * cos(a1) * 0.038;

    float a2 = -p.x * 3.3 + p.y * 3.9 - t * 3.2;
    g += vec2(-3.3, 3.9) * cos(a2) * 0.025;

    float a3 = p.x * 5.8 - p.y * 5.2 - t * 4.4;
    g += vec2(5.8, -5.2) * cos(a3) * 0.016;

    float a4 = p.x * 9.5 + p.y * 8.8 - t * 6.0;
    g += vec2(9.5, 8.8) * cos(a4) * 0.009;

    return g;
  }

  // Seamless 3x3 neighbor raindrop ripples across 2 rotated scales — ZERO square grid seams!
  vec3 rainRings(vec2 xz, float t) {
    vec2 totalGrad = vec2(0.0);
    float ringHighlight = 0.0;

    mat2 rot1 = mat2(0.866, -0.5, 0.5, 0.866);
    mat2 rot2 = mat2(0.643, 0.766, -0.766, 0.643);

    for (int layer = 0; layer < 2; layer++) {
      vec2 uv = (layer == 0)
        ? (rot1 * xz) * 0.88 + vec2(3.1, 7.4)
        : (rot2 * xz) * 1.42 + vec2(-11.7, 5.2);
      float speed = (layer == 0) ? 0.92 : 1.28;
      vec2 baseCell = floor(uv);

      for (int ox = -1; ox <= 1; ox++) {
        for (int oy = -1; oy <= 1; oy++) {
          vec2 cell = baseCell + vec2(float(ox), float(oy));
          vec2 h2 = hash22(cell + float(layer) * 53.1);
          float h3 = hash21(cell * 1.37 + float(layer) * 19.7);

          // Sparse natural raindrop cadence: only ~45% of cells active at a given instant
          float cycle = t * speed + h3 * 9.31;
          float phase = fract(cycle);
          float cycleId = floor(cycle);
          if (hash21(cell + cycleId * 7.13) > 0.48) continue;

          vec2 dropPos = cell + vec2(0.18, 0.18) + h2 * 0.64;
          vec2 d = uv - dropPos;
          float dist = length(d);
          float maxR = 0.42;
          float radius = phase * maxR;
          float band = abs(dist - radius);
          float env = (1.0 - phase) * (1.0 - phase) * smoothstep(0.0, 0.07, phase);
          float ring = exp(-band * 46.0) * env;

          if (dist > 0.002 && ring > 0.002) {
            vec2 dir = d / dist;
            totalGrad += dir * sin((dist - radius) * 32.0) * ring * 0.16;
            ringHighlight += ring * 0.28;
          }
        }
      }
    }

    return vec3(totalGrad, min(ringHighlight, 0.75));
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    vec2 waveG = waterRippleGrad(xz, uTime);
    vec3 rain = rainRings(xz, uTime);

    // Waterwheel turbulence & swirling downstream wake around (6.05, -0.55, -4.2)
    vec2 toWheel = xz - uWheelPos.xz;
    float wheelDist = length(toWheel);
    float downstream = max(0.0, toWheel.y);
    float wakeCross = abs(toWheel.x + sin(downstream * 1.6 - uTime * 3.5) * 0.18);
    float wheelWake = exp(-pow(wakeCross / (0.65 + downstream * 0.28), 2.0)) *
                      exp(-downstream * 0.42) *
                      smoothstep(-0.9, 0.15, toWheel.y);
    float wheelCore = exp(-wheelDist * 0.95);
    float wheelTurb = clamp(wheelCore + wheelWake * 0.85, 0.0, 1.0);

    vec2 wheelChop = vec2(
      sin(xz.x * 10.5 + uTime * 7.8),
      cos(xz.y * 11.5 - uTime * 8.6)
    ) * wheelTurb * 0.26;

    vec2 totalG = waveG + rain.xy + wheelChop;
    vec3 N = normalize(vec3(-totalG.x, 1.0, -totalG.y));
    vec3 V = normalize(uViewDir);

    // Schlick Fresnel in linear HDR space
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.06 + 0.72 * pow(1.0 - ndv, 3.0);

    // Deep linear midnight-teal water body (stays rich dark #081826 - #122a3f after ACES)
    vec3 deepWater = vec3(0.006, 0.018, 0.032);
    vec3 shallowTint = vec3(0.014, 0.034, 0.052);
    vec3 baseCol = mix(deepWater, shallowTint, smoothstep(0.55, 1.05, vBankDist));

    // Subtle moonlit slate-blue sky reflection (linear HDR values)
    vec3 moonSky = vec3(0.055, 0.112, 0.185) + vec3(0.28, 0.38, 0.52) * uLightningFlash;
    vec3 moonDir = normalize(vec3(-0.42, 0.78, 0.36));
    vec3 Hmoon = normalize(moonDir + V);
    float moonSpec = pow(max(dot(N, Hmoon), 0.0), 72.0) * (0.26 + uLightningFlash * 0.95);

    vec3 col = mix(baseCol, moonSky, fresnel * 0.58);
    col += vec3(0.20, 0.34, 0.50) * moonSpec;

    // Delicate glinting raindrop rings on dark water
    col += vec3(0.10, 0.18, 0.28) * rain.z * (0.45 + uLightningFlash * 0.85);

    // Real-time delicate shimmering broken reflections from up to 8 dynamic lights!
    vec3 refAccum = vec3(0.0);
    vec2 viewXZ = normalize(V.xz);
    vec2 perpXZ = vec2(-viewXZ.y, viewXZ.x);

    for (int i = 0; i < ${MAX_LIGHTS}; i++) {
      if (i >= uLightCount) break;
      vec3 lp = uLightPos[i];
      float lint = uLightIntensity[i];
      if (lint <= 0.05) continue;

      // Normalize light punch cleanly into linear HDR range with warm golden-amber hue
      float power = min(lint, 7.5) / 6.5;
      vec3 lcol = uLightColor[i];
      vec3 linearLCol = mix(pow(clamp(lcol, 0.0, 1.0), vec3(1.75)), vec3(1.0, 0.62, 0.16), 0.42);
      float lrad = min(max(uLightRadius[i], 4.0), 11.5);

      vec3 toLight = lp - vWorldPos;
      float horizDist = length(toLight.xz);
      float dist3d = length(toLight);
      float radialMask = smoothstep(lrad * 1.05, 0.8, horizDist);
      if (radialMask <= 0.001) continue;

      float atten = radialMask / (1.0 + 0.16 * dist3d * dist3d);

      // Narrow mirrored reflection ribbon elongated gently toward camera, broken into discrete horizontal shimmer bars!
      vec2 deltaXZ = vWorldPos.xz - lp.xz;
      float alongView = dot(deltaXZ, viewXZ);
      float acrossView = dot(deltaXZ, perpXZ);

      // Wave-broken shimmer bars with DARK water troughs between bright golden dashes
      float barWave = sin(vWorldPos.z * 6.8 - uTime * 3.6 + totalG.x * 20.0 + float(i) * 1.9);
      float barWave2 = cos(vWorldPos.x * 4.5 + vWorldPos.z * 9.2 - uTime * 5.1 + totalG.y * 14.0);
      float brokenBars = pow(clamp(0.5 + 0.5 * barWave, 0.0, 1.0), 2.4) * (0.45 + 0.55 * clamp(0.5 + 0.5 * barWave2, 0.0, 1.0));

      float lateralW = 0.42 + max(0.0, alongView) * 0.14 + abs(totalG.x) * 0.9;
      float ribbon = exp(-pow(acrossView / lateralW, 2.0)) *
                     exp(-pow((alongView - 1.2) / 3.1, 2.0)) *
                     smoothstep(-1.2, 0.25, alongView);

      // Sharp wave-facet specular sparkle toward light
      vec3 L = normalize(toLight + vec3(0.0, 0.8, 0.0));
      vec3 H = normalize(L + V);
      float spec = pow(max(dot(N, H), 0.0), 42.0);

      // Combine: very faint ambient water pool + crisp broken amber shimmer ribbons + sharp glints
      float contrib = power * (
        atten * 0.16 +
        ribbon * brokenBars * radialMask * 0.58 +
        spec * atten * 0.85
      );
      refAccum += linearLCol * contrib;
    }

    // Smooth HDR shoulder compression guarantees rich luminous amber-gold (NEVER blown-out lava!)
    vec3 compressedRef = refAccum / (vec3(1.0) + refAccum * 1.15);
    col += compressedRef;

    // Waterwheel churning foam & frothy downstream wake + delicate shore foam
    float f1 = sin(xz.x * 9.5 + uTime * 5.4) * cos(xz.y * 8.8 - uTime * 6.9);
    float f2 = sin(xz.x * 16.5 - xz.y * 14.0 + uTime * 9.6);
    float churnMask = smoothstep(0.18, 0.78, wheelTurb * (0.82 + 0.42 * f1 + 0.24 * f2));
    float wheelFoam = clamp(churnMask * 0.72, 0.0, 0.78);

    float shoreNoise = 0.5 + 0.5 * sin(xz.y * 4.8 - uTime * 2.4 + xz.x * 3.3);
    float shoreFoam = smoothstep(0.86, 1.04, vBankDist) * (0.10 + 0.09 * shoreNoise);

    // Foam color in linear HDR space (cool pale moonlit froth softly picking up nearby warm light)
    vec3 foamCol = vec3(0.18, 0.29, 0.39) + compressedRef * 0.45 + vec3(0.25, 0.32, 0.40) * uLightningFlash;
    col = mix(col, foamCol, clamp(wheelFoam + shoreFoam, 0.0, 0.76));

    // Exponential distance fog matching scene.fog (uFogColor is already linear in Three.js Color)
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 0.96);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createWater(scene) {
  const width = 12.0;
  const length = 48.0;
  const geom = new THREE.PlaneGeometry(width, length, 48, 160);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i);
    const z = pos.getZ(i);
    const worldX = riverCenterX(z) + localX * (riverHalfWidth(z) / 2.65);
    pos.setXYZ(i, worldX, WATER_LEVEL, z);
  }
  geom.computeVertexNormals();

  const lightPos = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3());
  const lightColor = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3());
  const lightIntensity = new Float32Array(MAX_LIGHTS);
  const lightRadius = new Float32Array(MAX_LIGHTS);

  const uniforms = {
    uTime: { value: 0 },
    uViewDir: { value: new THREE.Vector3(-1, 1, 1).normalize() },
    uFogColor: { value: new THREE.Color(0x13263c) },
    uFogDensity: { value: 0.0155 },
    uLightningFlash: { value: 0 },
    uWheelPos: { value: new THREE.Vector3(6.05, WATER_LEVEL, -4.2) },
    uLightCount: { value: 0 },
    uLightPos: { value: lightPos },
    uLightColor: { value: lightColor },
    uLightIntensity: { value: lightIntensity },
    uLightRadius: { value: lightRadius },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: true,
    toneMapped: true,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = 1;
  scene.add(mesh);

  const tmpCamDir = new THREE.Vector3();

  function update(_dt, elapsed, state = {}) {
    uniforms.uTime.value = elapsed;
    uniforms.uLightningFlash.value = state.lightningFlash || 0;

    if (state.fogColor) uniforms.uFogColor.value.copy(state.fogColor);
    if (state.fogDensity !== undefined) uniforms.uFogDensity.value = state.fogDensity;

    if (state.camera) {
      state.camera.getWorldDirection(tmpCamDir);
      uniforms.uViewDir.value.copy(tmpCamDir).negate().normalize();
    }

    const lights = state.lights || [];
    const count = Math.min(lights.length, MAX_LIGHTS);
    uniforms.uLightCount.value = count;
    for (let i = 0; i < MAX_LIGHTS; i++) {
      if (i < count) {
        const l = lights[i];
        lightPos[i].set(l.x, l.y, l.z);
        lightColor[i].set(l.r, l.g, l.b);
        lightIntensity[i] = l.intensity;
        lightRadius[i] = l.radius || 10.0;
      } else {
        lightIntensity[i] = 0;
      }
    }
  }

  return { mesh, uniforms, update };
}
