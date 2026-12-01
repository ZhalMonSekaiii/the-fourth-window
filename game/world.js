import * as THREE from './vendor/three.module.min.js';

export const WATER_LEVEL = -0.55;

export const WORLD_WAYPOINTS = {
  start: { x: -11.2, z: 5.2 },
  campfire: { x: -13.2, z: 3.6 },
  signpost: { x: -9.6, z: 2.8 },
  well: { x: -10.0, z: 7.6 },
  cottage1: { x: -6.2, z: -0.6, triggerX: -5.6, triggerZ: 2.8 },
  bridgeWest: { x: 0.5, z: 0.2 },
  bridgeMid: { x: 4.0, z: -0.1 },
  bridgeEast: { x: 7.5, z: -0.4 },
  waterwheel: { x: 6.4, z: -4.2 },
  cottage2: { x: 11.8, z: 3.8, triggerX: 11.0, triggerZ: 0.2 },
  cottage3: { x: 15.6, z: -5.2, triggerX: 15.2, triggerZ: -1.6 },
  mistGate: { x: 19.2, z: -2.1 },
  house4Porch: { x: 21.4, z: -2.5 },
  house4: { x: 24.2, z: -5.4, doorWorldX: 22.8, doorWorldZ: -3.8 },
};

// Bridge geometry constants
export const BRIDGE_START = { x: 0.35, z: 0.21 };
export const BRIDGE_END = { x: 7.65, z: -0.41 };
const BRIDGE_DX = BRIDGE_END.x - BRIDGE_START.x;
const BRIDGE_DZ = BRIDGE_END.z - BRIDGE_START.z;
const BRIDGE_LEN = Math.hypot(BRIDGE_DX, BRIDGE_DZ);
const BRIDGE_DIR_X = BRIDGE_DX / BRIDGE_LEN;
const BRIDGE_DIR_Z = BRIDGE_DZ / BRIDGE_LEN;
const BRIDGE_PERP_X = -BRIDGE_DIR_Z;
const BRIDGE_PERP_Z = BRIDGE_DIR_X;
export const BRIDGE_YAW = Math.atan2(-BRIDGE_DZ, BRIDGE_DX);
export const BRIDGE_HALF_WIDTH = 1.28;

// Lane spline control points from campfire/start all the way to House #4 porch
const LANE_POINTS = [
  new THREE.Vector2(-13.8, 4.4),
  new THREE.Vector2(-11.2, 5.2),
  new THREE.Vector2(-8.6, 3.8),
  new THREE.Vector2(-5.6, 2.8),
  new THREE.Vector2(-2.2, 1.3),
  new THREE.Vector2(0.5, 0.2),
  new THREE.Vector2(4.0, -0.1),
  new THREE.Vector2(7.5, -0.4),
  new THREE.Vector2(11.0, 0.2),
  new THREE.Vector2(13.4, -0.7),
  new THREE.Vector2(15.2, -1.6),
  new THREE.Vector2(19.2, -2.1),
  new THREE.Vector2(21.4, -2.5),
  new THREE.Vector2(22.6, -3.6),
];

const laneCurve = new THREE.SplineCurve(LANE_POINTS);
const LANE_SAMPLES = laneCurve.getPoints(160);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function riverCenterX(z) {
  return 4.0 + Math.sin(z * 0.14) * 1.4;
}

export function riverHalfWidth(z) {
  const millBulge = 0.55 * Math.exp(-Math.pow((z + 4.2) / 3.2, 2));
  return 2.65 + millBulge;
}

export function getBridgeParams(x, z) {
  const rx = x - BRIDGE_START.x;
  const rz = z - BRIDGE_START.z;
  const along = rx * BRIDGE_DIR_X + rz * BRIDGE_DIR_Z;
  const perp = rx * BRIDGE_PERP_X + rz * BRIDGE_PERP_Z;
  const u = along / BRIDGE_LEN;
  return { u, along, perp };
}

export function isOnBridge(x, z, halfWidth = BRIDGE_HALF_WIDTH) {
  const { u, perp } = getBridgeParams(x, z);
  return u >= -0.02 && u <= 1.02 && Math.abs(perp) <= halfWidth;
}

export function getBridgeDeckHeight(x, z) {
  const { u } = getBridgeParams(x, z);
  const cu = clamp(u, 0, 1);
  return 0.24 + 0.94 * Math.sin(cu * Math.PI);
}

export function getLaneCenterDistance(x, z) {
  let minD2 = Infinity;
  for (let i = 0; i < LANE_SAMPLES.length; i++) {
    const p = LANE_SAMPLES[i];
    const dx = x - p.x;
    const dz = z - p.y;
    const d2 = dx * dx + dz * dz;
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

const FLAT_PADS = [
  { x: -12.0, z: 4.5, rInner: 3.2, rOuter: 5.5, targetY: 0.22 },
  { x: -10.0, z: 7.6, rInner: 1.5, rOuter: 3.0, targetY: 0.22 },
  { x: -6.2, z: -0.6, rInner: 3.0, rOuter: 5.2, targetY: 0.24 },
  { x: 7.6, z: -4.4, rInner: 1.8, rOuter: 3.4, targetY: 0.22 },
  { x: 11.8, z: 3.8, rInner: 3.0, rOuter: 5.2, targetY: 0.24 },
  { x: 15.6, z: -5.2, rInner: 3.0, rOuter: 5.2, targetY: 0.24 },
  { x: 24.2, z: -5.4, rInner: 3.4, rOuter: 6.0, targetY: 0.22 },
  { x: 21.4, z: -2.5, rInner: 1.8, rOuter: 3.5, targetY: 0.22 },
];

export function getTerrainHeight(x, z) {
  const n1 = Math.sin(x * 0.17 + 0.4) * Math.cos(z * 0.19 - 0.3) * 0.28;
  const n2 = Math.sin(x * 0.31 - z * 0.27) * 0.12;
  const ridge = smoothstep(7.5, 16.0, Math.abs(z)) * 1.15;
  const edgeRise = smoothstep(23.0, 32.0, Math.abs(x - 4.0)) * 0.9;
  let y = 0.24 + n1 + n2 + ridge + edgeRise;

  const laneDist = getLaneCenterDistance(x, z);
  const laneWeight = 1.0 - smoothstep(1.2, 3.6, laneDist);
  y = y * (1 - laneWeight) + 0.22 * laneWeight;

  for (let i = 0; i < FLAT_PADS.length; i++) {
    const pad = FLAT_PADS[i];
    const d = Math.hypot(x - pad.x, z - pad.z);
    const w = 1.0 - smoothstep(pad.rInner, pad.rOuter, d);
    if (w > 0) {
      y = y * (1 - w) + pad.targetY * w;
    }
  }

  const rx = x - riverCenterX(z);
  const halfW = riverHalfWidth(z);
  const bankFactor = smoothstep(halfW - 0.8, halfW + 1.9, Math.abs(rx));
  const riverFloor = -1.42 + 0.08 * Math.sin(z * 0.45 + x * 0.3);
  y = riverFloor * (1 - bankFactor) + y * bankFactor;

  return y;
}

export function getGroundHeight(x, z) {
  if (isOnBridge(x, z, BRIDGE_HALF_WIDTH)) {
    return Math.max(getTerrainHeight(x, z), getBridgeDeckHeight(x, z));
  }
  return getTerrainHeight(x, z);
}

export function getSurfaceType(x, z) {
  if (isOnBridge(x, z, BRIDGE_HALF_WIDTH)) return 'bridge';
  const dPorch = Math.hypot(x - WORLD_WAYPOINTS.house4Porch.x, z - WORLD_WAYPOINTS.house4Porch.z);
  if (dPorch < 2.15) return 'porch';
  const laneDist = getLaneCenterDistance(x, z);
  if (laneDist <= 1.55) return 'cobble';
  return 'mud';
}

const OBSTACLE_CIRCLES = [
  { x: -13.2, z: 3.6, r: 1.08 },
  { x: -10.0, z: 7.6, r: 1.15 },
  { x: -9.6, z: 2.8, r: 0.35 },
  { x: -6.2, z: -0.6, r: 2.45 },
  { x: 7.6, z: -4.4, r: 1.85 },
  { x: 6.1, z: -4.2, r: 1.1 },
  { x: 11.8, z: 3.8, r: 2.45 },
  { x: 15.6, z: -5.2, r: 2.45 },
  { x: 24.2, z: -5.4, r: 2.55 },
];

export function isWalkable(x, z) {
  if (x < -17.5 || x > 25.5 || z < -11.0 || z > 12.0) return false;

  if (isOnBridge(x, z, BRIDGE_HALF_WIDTH + 0.5)) {
    return isOnBridge(x, z, BRIDGE_HALF_WIDTH - 0.24);
  }

  const rx = Math.abs(x - riverCenterX(z));
  if (rx < riverHalfWidth(z) + 0.15) return false;

  for (let i = 0; i < OBSTACLE_CIRCLES.length; i++) {
    const o = OBSTACLE_CIRCLES[i];
    if (Math.hypot(x - o.x, z - o.z) < o.r) return false;
  }
  return true;
}

// ---------- Procedural Canvas Textures (Zero External Assets) ----------

function makeCanvasTexture(width, height, drawFn, repeatX = 1, repeatY = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function createProceduralTextures() {
  const rng = createRng(4049);

  // Weathered damp plaster stucco
  const plasterTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#999287';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1200; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const r = 2 + rng() * 14;
      const shade = 122 + Math.floor(rng() * 44);
      ctx.fillStyle = `rgba(${shade}, ${shade - 5}, ${shade - 12}, 0.14)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Subtle vertical rain stains + lower damp moss wash
    const mossGrad = ctx.createLinearGradient(0, h * 0.65, 0, h);
    mossGrad.addColorStop(0, 'rgba(34, 48, 42, 0)');
    mossGrad.addColorStop(1, 'rgba(28, 42, 38, 0.55)');
    ctx.fillStyle = mossGrad;
    ctx.fillRect(0, h * 0.65, w, h * 0.35);

    ctx.strokeStyle = 'rgba(42, 46, 52, 0.25)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 16; i++) {
      ctx.beginPath();
      const sx = rng() * w;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx + (rng() - 0.5) * 14, h * (0.3 + rng() * 0.6));
      ctx.stroke();
    }
  });

  // Damp reed thatch roof texture
  const thatchTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#53493e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1800; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const len = 14 + rng() * 34;
      const warm = 68 + Math.floor(rng() * 48);
      ctx.strokeStyle = `rgba(${warm + 14}, ${warm + 6}, ${warm - 6}, 0.58)`;
      ctx.lineWidth = 1 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rng() - 0.5) * 4, y + len);
      ctx.stroke();
    }
    // Horizontal layered thatch tiers
    for (let y = 32; y < h; y += 44) {
      ctx.fillStyle = 'rgba(20, 26, 34, 0.34)';
      ctx.fillRect(0, y, w, 6);
    }
    // Damp moss streaks
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = 'rgba(46, 74, 62, 0.24)';
      ctx.beginPath();
      ctx.ellipse(rng() * w, rng() * h, 10 + rng() * 18, 4 + rng() * 8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 2, 2);

  // Dark weathered oak timber grain
  const woodTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#31261e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      const y = rng() * h;
      const shade = 26 + Math.floor(rng() * 36);
      ctx.strokeStyle = `rgba(${shade + 12}, ${shade + 4}, ${shade - 4}, 0.45)`;
      ctx.lineWidth = 1 + rng() * 2.2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.33, y + (rng() - 0.5) * 8, w * 0.66, y + (rng() - 0.5) * 8, w, y);
      ctx.stroke();
    }
    // Plank joints
    for (let p = 0; p < 4; p++) {
      ctx.fillStyle = 'rgba(10, 12, 16, 0.55)';
      ctx.fillRect(0, p * 64, w, 2.5);
    }
  });

  // Fieldstone masonry texture
  const stoneTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#2a333e';
    ctx.fillRect(0, 0, w, h);
    const rows = 8;
    const rowH = h / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 26;
      for (let x = -32; x < w + 32; x += 52) {
        const bw = 46 + (rng() - 0.5) * 8;
        const shade = 58 + Math.floor(rng() * 36);
        ctx.fillStyle = `rgb(${shade - 4}, ${shade + 2}, ${shade + 10})`;
        ctx.fillRect(x + offset + 2, r * rowH + 2, bw - 4, rowH - 4);
      }
    }
  }, 2, 1);

  // Signpost carved arrow board texture
  const signTex = makeCanvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#3c2f24';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(20, 16, 12, 0.45)';
    for (let y = 6; y < h; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y + (rng() - 0.5) * 3);
      ctx.stroke();
    }
    ctx.fillStyle = '#d9cfb8';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VILLAGE  >', w * 0.5, h * 0.52);
  });

  // Soft radial amber glow sprite texture
  const glowTex = makeCanvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255, 224, 152, 0.92)');
    g.addColorStop(0.32, 'rgba(255, 148, 48, 0.45)');
    g.addColorStop(0.7, 'rgba(255, 96, 24, 0.12)');
    g.addColorStop(1, 'rgba(255, 96, 24, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });

  // Soft smoke puff sprite texture
  const smokeTex = makeCanvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 6, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(165, 186, 208, 0.52)');
    g.addColorStop(0.55, 'rgba(116, 140, 166, 0.22)');
    g.addColorStop(1, 'rgba(90, 112, 138, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });

  return { plasterTex, thatchTex, woodTex, stoneTex, signTex, glowTex, smokeTex };
}

// ---------- Terrain & Wet Cobblestones ----------

function buildTerrainMesh() {
  const width = 68;
  const depth = 46;
  const segX = 160;
  const segZ = 110;
  const geom = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color(0x2d465a);
  const cHill = new THREE.Color(0x253b4f);
  const cMud = new THREE.Color(0x263544);
  const cBed = new THREE.Color(0x142434);
  const cLaneBed = new THREE.Color(0x3a4a5b);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + 5.0;
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setXYZ(i, x, y, z);

    const rx = Math.abs(x - riverCenterX(z));
    const halfW = riverHalfWidth(z);
    const laneDist = getLaneCenterDistance(x, z);
    const micro = 0.92 + 0.08 * Math.sin(x * 1.3 + z * 0.9) * Math.cos(x * 0.6 - z * 1.1);

    if (y < -0.35) {
      tmp.copy(cBed).lerp(cMud, smoothstep(-1.35, -0.35, y));
    } else {
      tmp.copy(cGrass).lerp(cHill, smoothstep(0.32, 1.3, y));
      const bankWet = 1.0 - smoothstep(halfW - 0.1, halfW + 1.5, rx);
      tmp.lerp(cMud, bankWet * 0.78);
      const laneW = 1.0 - smoothstep(0.9, 1.85, laneDist);
      if (rx > halfW + 0.2) {
        tmp.lerp(cLaneBed, laneW * 0.85);
      }
      tmp.multiplyScalar(micro);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78, // Slightly wet night earth catching lantern & moon pools
    metalness: 0.06,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false; // Zero terrain self-shadow diagonal moire!
  return mesh;
}

function buildCobblestoneLane() {
  const rng = createRng(1337);
  const sampleCount = 96;
  const pts = laneCurve.getSpacedPoints(sampleCount);
  const stoneData = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const next = pts[Math.min(i + 1, pts.length - 1)];
    const tx = next.x - p.x;
    const tz = next.y - p.y;
    const len = Math.hypot(tx, tz) || 1;
    const perpX = -tz / len;
    const perpZ = tx / len;
    const baseYaw = Math.atan2(tx, tz);

    // Skip cobbles across the river/bridge span
    if (isOnBridge(p.x, p.y, BRIDGE_HALF_WIDTH + 0.55)) continue;
    if (Math.abs(p.x - riverCenterX(p.y)) < riverHalfWidth(p.y) + 0.35) continue;

    // 4-5 cobbles across the lane width
    const across = 5;
    for (let j = 0; j < across; j++) {
      const frac = (j / (across - 1)) - 0.5; // -0.5..+0.5
      if (Math.abs(frac) > 0.42 && rng() < 0.35) continue; // Organic weathered edge
      const lateral = frac * 2.15 + (rng() - 0.5) * 0.24;
      const along = (rng() - 0.5) * 0.22;
      const sx = p.x + perpX * lateral + (tx / len) * along;
      const sz = p.y + perpZ * lateral + (tz / len) * along;
      const sy = getTerrainHeight(sx, sz);
      if (sy < 0.05) continue;

      stoneData.push({
        x: sx,
        y: sy + 0.022,
        z: sz,
        yaw: baseYaw + (rng() - 0.5) * 0.38,
        sx: 0.26 + rng() * 0.20,
        sy: 0.055 + rng() * 0.025,
        sz: 0.22 + rng() * 0.16,
        tint: 0.78 + rng() * 0.34,
      });
    }
  }

  const stoneGeom = new THREE.BoxGeometry(1, 1, 1);
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x7a8b9d,
    roughness: 0.34, // Wet rain-slicked cobbles catching warm amber lantern glints
    metalness: 0.10,
  });

  const inst = new THREE.InstancedMesh(stoneGeom, stoneMat, stoneData.length);
  inst.receiveShadow = true;
  inst.castShadow = false;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < stoneData.length; i++) {
    const d = stoneData[i];
    dummy.position.set(d.x, d.y, d.z);
    dummy.rotation.set((rng() - 0.5) * 0.05, d.yaw, (rng() - 0.5) * 0.05);
    dummy.scale.set(d.sx, d.sy, d.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    const warmShift = (i % 7 === 0) ? 0.04 : 0;
    color.setRGB(
      clamp((0.36 + warmShift) * d.tint, 0, 1),
      clamp(0.41 * d.tint, 0, 1),
      clamp(0.47 * d.tint, 0, 1)
    );
    inst.setColorAt(i, color);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

  return inst;
}

// ---------- Calm Stage 2 Water Placeholder (upgraded to custom ShaderMaterial in Stage 3) ----------

function buildCalmWaterPlane() {
  const geom = new THREE.PlaneGeometry(14, 46, 24, 64);
  geom.rotateX(-Math.PI / 2);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i);
    const z = pos.getZ(i);
    pos.setXYZ(i, riverCenterX(z) + localX, WATER_LEVEL, z);
  }
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x0f2030,
    roughness: 0.24,
    metalness: 0.35,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// ---------- Detailed Timber Arch Bridge ----------

function buildTimberBridge(tex) {
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({
    map: tex.stoneTex,
    color: 0x62707e,
    roughness: 0.88,
  });
  const plankMat = new THREE.MeshStandardMaterial({
    map: tex.woodTex,
    color: 0x5c4738,
    roughness: 0.48, // Wet wood deck glinting under lantern
    metalness: 0.06,
  });
  const beamMat = new THREE.MeshStandardMaterial({
    map: tex.woodTex,
    color: 0x3b2d23,
    roughness: 0.72,
  });

  // Rough stone abutments
  for (const end of [BRIDGE_START, BRIDGE_END]) {
    const abut = new THREE.Mesh(
      new THREE.BoxGeometry(1.45, 1.65, BRIDGE_HALF_WIDTH * 2.35),
      stoneMat
    );
    abut.position.set(end.x, -0.32, end.z);
    abut.rotation.y = BRIDGE_YAW;
    abut.castShadow = true;
    abut.receiveShadow = true;
    group.add(abut);

    // Stone cap coping
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 0.16, BRIDGE_HALF_WIDTH * 2.48),
      stoneMat
    );
    cap.position.set(end.x, 0.32, end.z);
    cap.rotation.y = BRIDGE_YAW;
    cap.receiveShadow = true;
    group.add(cap);
  }

  // Individual weathered timber deck planks + arched side stringer beams
  const plankCount = 24;
  for (let i = 0; i <= plankCount; i++) {
    const u = i / plankCount;
    const x = BRIDGE_START.x + BRIDGE_DX * u;
    const z = BRIDGE_START.z + BRIDGE_DZ * u;
    const y = getBridgeDeckHeight(x, z);
    const slope = (0.94 * Math.PI * Math.cos(u * Math.PI)) / BRIDGE_LEN;

    const plank = new THREE.Mesh(
      new THREE.BoxGeometry(BRIDGE_LEN / plankCount - 0.02, 0.11, BRIDGE_HALF_WIDTH * 2.04),
      plankMat
    );
    plank.position.set(x, y - 0.055, z);
    plank.rotation.y = BRIDGE_YAW;
    plank.rotation.z = Math.atan(slope);
    plank.castShadow = true;
    plank.receiveShadow = true;
    group.add(plank);
  }

  // Arched under-truss stringers & diagonal struts
  const trussSteps = 10;
  for (const side of [-1, 1]) {
    let prevArch = null;
    for (let i = 0; i <= trussSteps; i++) {
      const u = i / trussSteps;
      const cx = BRIDGE_START.x + BRIDGE_DX * u + BRIDGE_PERP_X * side * (BRIDGE_HALF_WIDTH - 0.12);
      const cz = BRIDGE_START.z + BRIDGE_DZ * u + BRIDGE_PERP_Z * side * (BRIDGE_HALF_WIDTH - 0.12);
      const cy = getBridgeDeckHeight(cx, cz) - 0.24;
      const pt = new THREE.Vector3(cx, cy, cz);
      if (prevArch) {
        const dv = new THREE.Vector3().subVectors(pt, prevArch);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(dv.length() + 0.06, 0.22, 0.16), beamMat);
        beam.position.copy(prevArch).addScaledVector(dv, 0.5);
        beam.rotation.y = BRIDGE_YAW;
        beam.rotation.z = Math.atan2(dv.y, Math.hypot(dv.x, dv.z));
        beam.castShadow = true;
        group.add(beam);
      }
      prevArch = pt;
    }
  }

  // Chamfered handrail posts + double horizontal rails + cross braces
  const postCount = 6;
  for (const side of [-1, 1]) {
    let prevTop = null;
    let prevMid = null;
    for (let i = 0; i <= postCount; i++) {
      const u = i / postCount;
      const cx = BRIDGE_START.x + BRIDGE_DX * u + BRIDGE_PERP_X * side * (BRIDGE_HALF_WIDTH - 0.08);
      const cz = BRIDGE_START.z + BRIDGE_DZ * u + BRIDGE_PERP_Z * side * (BRIDGE_HALF_WIDTH - 0.08);
      const cy = getBridgeDeckHeight(cx, cz);

      const postH = (i === 0 || i === postCount) ? 1.08 : 0.92;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, postH, 0.15), beamMat);
      post.position.set(cx, cy + postH * 0.45, cz);
      post.rotation.y = BRIDGE_YAW;
      post.castShadow = true;
      group.add(post);

      const postCap = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.07, 0.19), beamMat);
      postCap.position.set(cx, cy + postH * 0.92, cz);
      postCap.rotation.y = BRIDGE_YAW;
      group.add(postCap);

      const topPt = new THREE.Vector3(cx, cy + 0.80, cz);
      const midPt = new THREE.Vector3(cx, cy + 0.44, cz);
      if (prevTop) {
        for (const [a, b, thick] of [[prevTop, topPt, 0.10], [prevMid, midPt, 0.07]]) {
          const dv = new THREE.Vector3().subVectors(b, a);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(dv.length() + 0.04, thick, thick), beamMat);
          rail.position.copy(a).addScaledVector(dv, 0.5);
          rail.rotation.y = BRIDGE_YAW;
          rail.rotation.z = Math.atan2(dv.y, Math.hypot(dv.x, dv.z));
          rail.castShadow = true;
          group.add(rail);
        }
      }
      prevTop = topPt;
      prevMid = midPt;
    }
  }

  return group;
}

// ---------- Stylized Half-Timbered Thatched Cottage Builder ----------

function createWindowAssembly(w, h, mats, glowTex, amberColor = 0xff9e3b, glowIntensity = 2.6) {
  const winGroup = new THREE.Group();

  // Outer timber frame
  const frameDepth = 0.15;
  const frameThick = 0.075;
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, frameThick, frameDepth), mats.timber);
  topBar.position.y = h / 2 + frameThick / 2;
  winGroup.add(topBar);

  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.09, frameDepth + 0.08), mats.timber);
  sill.position.set(0, -h / 2 - 0.04, 0.03);
  winGroup.add(sill);

  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(frameThick, h, frameDepth), mats.timber);
    jamb.position.x = sx * (w / 2 + frameThick / 2);
    winGroup.add(jamb);
  }

  // Glowing warm amber recessed window pane
  const paneMat = new THREE.MeshStandardMaterial({
    color: 0xffd699,
    emissive: amberColor,
    emissiveIntensity: glowIntensity,
    roughness: 0.25,
    metalness: 0.0,
  });
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paneMat);
  pane.position.z = 0.02;
  winGroup.add(pane);

  // 4-pane window mullions
  const vMul = new THREE.Mesh(new THREE.BoxGeometry(0.042, h, 0.05), mats.timber);
  vMul.position.z = 0.045;
  winGroup.add(vMul);

  const hMul = new THREE.Mesh(new THREE.BoxGeometry(w, 0.042, 0.05), mats.timber);
  hMul.position.z = 0.045;
  winGroup.add(hMul);

  // Wooden exterior shutters slightly ajar
  for (const sx of [-1, 1]) {
    const shutter = new THREE.Mesh(new THREE.BoxGeometry(w * 0.44, h + 0.02, 0.045), mats.shutter);
    shutter.position.set(sx * (w * 0.76), 0, 0.08);
    shutter.rotation.y = sx * -0.28;
    shutter.castShadow = true;
    winGroup.add(shutter);
  }

  // Soft warm additive window glow halo
  const haloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: amberColor,
    transparent: true,
    opacity: 0.48,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.position.set(0, 0, 0.25);
  halo.scale.set(2.35, 2.35, 1);
  winGroup.add(halo);

  return { winGroup, paneMat, haloMat };
}

function createChimneySmokeEmitter(worldPos, smokeTex) {
  const puffs = [];
  const group = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const mat = new THREE.SpriteMaterial({
      map: smokeTex,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    group.add(sprite);
    puffs.push({
      sprite,
      mat,
      phase: i / 6,
      driftSeed: i * 1.7 + worldPos.x * 0.3,
    });
  }
  return { group, origin: worldPos.clone(), puffs };
}

function buildCottage(cfg, tex, mats, shared) {
  const { x, z, rotY = 0, scale = 1.0, isHouse4 = false, cottageId = 0, chimneySide = 1, sideWindows = ['left'] } = cfg;
  const group = new THREE.Group();
  const baseY = getTerrainHeight(x, z);
  group.position.set(x, baseY, z);
  group.rotation.y = rotY;
  group.scale.setScalar(scale);

  const W = isHouse4 ? 4.4 : 4.2;
  const D = isHouse4 ? 3.8 : 3.5;
  const H = isHouse4 ? 3.18 : 2.65;
  const plinthH = 0.42;

  // Stone foundation plinth (with doorway cutout on House #4)
  if (!isHouse4) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.28, plinthH, D + 0.28), mats.stone);
    plinth.position.y = plinthH * 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);
  } else {
    const plinthBack = new THREE.Mesh(new THREE.BoxGeometry(W + 0.28, plinthH, D + 0.28), mats.stone);
    plinthBack.position.y = plinthH * 0.26;
    plinthBack.scale.y = 0.52;
    plinthBack.castShadow = true;
    plinthBack.receiveShadow = true;
    group.add(plinthBack);
  }

  let house4Rig = null;

  if (!isHouse4) {
    // Standard cottages 1, 2, 3: solid plaster core with timber beams & warm windows
    const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), mats.plaster);
    body.position.y = plinthH + H * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Front wooden door with iron strap hinges & small porch awning
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.98, 0.14), mats.door);
    door.position.set(0, plinthH + 0.99, D * 0.5 + 0.04);
    door.castShadow = true;
    group.add(door);

    const doorFrameTop = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.16, 0.24), mats.timber);
    doorFrameTop.position.set(0, plinthH + 2.04, D * 0.5 + 0.07);
    group.add(doorFrameTop);

    // Small timber porch hood over door
    const hoodRoof = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.12, 0.85), mats.thatch);
    hoodRoof.position.set(0, plinthH + 2.24, D * 0.5 + 0.36);
    hoodRoof.rotation.x = 0.28;
    hoodRoof.castShadow = true;
    group.add(hoodRoof);

    // Stone porch step
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.24, 0.78), mats.stone);
    step.position.set(0, 0.12, D * 0.5 + 0.42);
    step.receiveShadow = true;
    step.castShadow = true;
    group.add(step);
  } else {
    // HERO HOUSE #4: Genuine hollow doorway + backlit interior reveal + inward-swinging plank door + tall silhouette!
    const doorW = 1.48;
    const doorH = 2.68;
    const sideWallW = (W - doorW) * 0.5;
    const wallThick = 0.24;
    const wallBase = 0.22;

    // Back wall
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, wallThick), mats.plaster);
    backWall.position.set(0, wallBase + H * 0.5, -D * 0.5 + wallThick * 0.5);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    group.add(backWall);

    // Left & right exterior walls
    for (const sx of [-1, 1]) {
      const sWall = new THREE.Mesh(new THREE.BoxGeometry(wallThick, H, D), mats.plaster);
      sWall.position.set(sx * (W * 0.5 - wallThick * 0.5), wallBase + H * 0.5, 0);
      sWall.castShadow = true;
      sWall.receiveShadow = true;
      group.add(sWall);

      // Front wall flanking segments (leaving genuine hollow opening in center!)
      const fSeg = new THREE.Mesh(new THREE.BoxGeometry(sideWallW, H, wallThick), mats.plaster);
      fSeg.position.set(sx * (doorW * 0.5 + sideWallW * 0.5), wallBase + H * 0.5, D * 0.5 - wallThick * 0.5);
      fSeg.castShadow = true;
      fSeg.receiveShadow = true;
      group.add(fSeg);
    }

    // Front transom lintel above doorway
    const lintelH = H - doorH;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.08, lintelH, wallThick), mats.plaster);
    lintel.position.set(0, wallBase + doorH + lintelH * 0.5, D * 0.5 - wallThick * 0.5);
    lintel.castShadow = true;
    group.add(lintel);

    // Recessed interior room with luminous backlit hallway backdrop & floor right behind the silhouette
    const interiorDarkMat = new THREE.MeshStandardMaterial({
      color: 0x0b121c,
      roughness: 0.94,
    });
    const interiorGlowFloorMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c3b,
      emissive: 0x9ecbff,
      emissiveIntensity: 0.0,
      roughness: 0.78,
    });
    const interiorBackdropMat = new THREE.MeshStandardMaterial({
      color: 0x203246,
      emissive: 0xbadcff,
      emissiveIntensity: 0.0,
      roughness: 0.85,
    });

    const intFloor = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.4, D - 0.4), interiorGlowFloorMat);
    intFloor.rotation.x = -Math.PI / 2;
    intFloor.position.set(0, wallBase + 0.02, 0);
    intFloor.receiveShadow = true;
    group.add(intFloor);

    // Backlit interior partition plane placed right behind the silhouette along the 35-deg sightline
    const intBack = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.5, H - 0.12), interiorBackdropMat);
    intBack.position.set(0, wallBase + H * 0.5, 0.22);
    group.add(intBack);

    const intCeiling = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.4, D - 0.4), interiorDarkMat);
    intCeiling.rotation.x = Math.PI / 2;
    intCeiling.position.set(0, wallBase + H - 0.04, 0);
    group.add(intCeiling);

    // Heavy timber doorway jambs & lintel beam
    for (const sx of [-1, 1]) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.14, doorH + 0.06, 0.34), mats.timber);
      jamb.position.set(sx * (doorW * 0.5 + 0.05), wallBase + doorH * 0.5, D * 0.5 - 0.08);
      jamb.castShadow = true;
      group.add(jamb);
    }
    const headerBeam = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.34, 0.18, 0.38), mats.timber);
    headerBeam.position.set(0, wallBase + doorH + 0.07, D * 0.5 - 0.06);
    headerBeam.castShadow = true;
    group.add(headerBeam);

    // Real wooden plank door on pivot hinge opening INWARD (rotation.y: 0 -> +1.28 rad)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-doorW * 0.5 + 0.02, wallBase, D * 0.5 - 0.10);
    group.add(doorPivot);

    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(doorW - 0.04, doorH - 0.04, 0.10), mats.door);
    doorPanel.position.set((doorW - 0.04) * 0.5, (doorH - 0.04) * 0.5, 0);
    doorPanel.castShadow = true;
    doorPanel.receiveShadow = true;
    doorPivot.add(doorPanel);

    // Iron door strap hinges + pull ring
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1c222a, roughness: 0.5, metalness: 0.72 });
    for (const hy of [0.58, 2.02]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.13), ironMat);
      strap.position.set(0.28, hy, 0);
      doorPivot.add(strap);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.014, 6, 12), ironMat);
    ring.position.set(doorW - 0.24, 1.15, 0.08);
    doorPivot.add(ring);

    // Wide worn wooden porch platform & steps (no low porch roof so camera looks cleanly inside!)
    const porchDeck = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.22, 1.15), mats.door);
    porchDeck.position.set(0, 0.11, D * 0.5 + 0.52);
    porchDeck.receiveShadow = true;
    porchDeck.castShadow = true;
    group.add(porchDeck);

    // TALL MOTIONLESS PITCH-DARK HUMAN SILHOUETTE INSIDE HOUSE #4
    // Placed cleanly at z=1.32 inside the open threshold so full head, neck, shoulders & arms sit below the 35-deg lintel ray!
    const silhouetteGroup = new THREE.Group();
    silhouetteGroup.position.set(0.10, wallBase, 1.32);
    group.add(silhouetteGroup);

    // Unlit pitch-dark void matte guarantees razor-sharp figure-ground contrast even at peak lightning!
    const voidMat = new THREE.MeshBasicMaterial({ color: 0x05080d });

    // Distinct legs / lower coat hem
    const coatSkirt = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.27, 0.92, 10), voidMat);
    coatSkirt.position.y = 0.46;
    silhouetteGroup.add(coatSkirt);

    // Gaunt narrow torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.58, 10), voidMat);
    torso.position.y = 1.16;
    silhouetteGroup.add(torso);

    // Broad eerie squared shoulders
    const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.18, 0.22), voidMat);
    shoulders.position.y = 1.46;
    silhouetteGroup.add(shoulders);

    // Long hanging arms slightly spaced off torso so bright doorway backlight slices between arms & waist
    for (const ax of [-0.34, 0.34]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.044, 0.88, 7), voidMat);
      arm.position.set(ax, 1.02, 0.01);
      arm.rotation.z = ax < 0 ? -0.08 : 0.08;
      silhouetteGroup.add(arm);
    }

    // Slender elongated neck
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.078, 0.18, 8), voidMat);
    neck.position.y = 1.62;
    silhouetteGroup.add(neck);

    // Distinct tilted human head (top at y ~ 2.02 -> 0.46u headroom clear under 35-deg lintel ray!)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.165, 14, 12), voidMat);
    head.scale.set(0.88, 1.22, 0.94);
    head.position.set(0, 1.85, 0.02);
    head.rotation.z = 0.11; // Subtle uncanny head tilt
    silhouetteGroup.add(head);

    // Faint pinpoint cold eye glints (only visible once door opens wide)
    const eyeMat = new THREE.MeshBasicMaterial({
      color: 0xe6f4ff,
      transparent: true,
      opacity: 0.0,
    });
    const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.019, 6, 6), eyeMat);
    leftEye.position.set(-0.052, 1.87, 0.162);
    const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.019, 6, 6), eyeMat);
    rightEye.position.set(0.052, 1.88, 0.162);
    silhouetteGroup.add(leftEye);
    silhouetteGroup.add(rightEye);

    // Backlight PointLight behind silhouette + warm-eerie threshold spill light onto porch steps
    const interiorFlashLight = new THREE.PointLight(0xcbe8ff, 0, 10.5, 1.35);
    interiorFlashLight.position.set(0, 1.85, 0.65);
    group.add(interiorFlashLight);

    const interiorSeepLight = new THREE.PointLight(0xff8442, 0, 8.2, 1.5);
    interiorSeepLight.position.set(0, 1.15, 1.65);
    group.add(interiorSeepLight);

    house4Rig = {
      doorPivot,
      silhouetteGroup,
      eyeMat,
      interiorBackdropMat,
      interiorGlowFloorMat,
      interiorFlashLight,
      interiorSeepLight,
      windowPanes: [],
      windowLights: [],
    };
  }

  // Dark oak half-timbered corner posts, horizontal beams & diagonal knee braces
  const beamBaseY = isHouse4 ? 0.22 : plinthH;
  const cornerX = W * 0.5 + 0.02;
  const cornerZ = D * 0.5 + 0.02;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, H + 0.06, 0.18), mats.timber);
      post.position.set(sx * cornerX, beamBaseY + H * 0.5, sz * cornerZ);
      post.castShadow = true;
      group.add(post);
    }
  }
  // Eaves & mid-height timber band beams
  for (const by of [beamBaseY + H - 0.08, beamBaseY + 0.06]) {
    const fBeam = new THREE.Mesh(new THREE.BoxGeometry(W + 0.24, 0.16, 0.18), mats.timber);
    fBeam.position.set(0, by, cornerZ);
    group.add(fBeam);
    const bBeam = fBeam.clone();
    bBeam.position.z = -cornerZ;
    group.add(bBeam);

    for (const sx of [-1, 1]) {
      const sBeam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, D + 0.24), mats.timber);
      sBeam.position.set(sx * cornerX, by, 0);
      group.add(sBeam);
    }
  }
  // Diagonal half-timber knee braces on front corners
  for (const sx of [-1, 1]) {
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.92, 0.12), mats.timber);
    brace.position.set(sx * (W * 0.5 - 0.28), beamBaseY + H - 0.42, cornerZ + 0.02);
    brace.rotation.z = sx * -0.74;
    group.add(brace);
  }

  // Steep overhanging thatched gabled roof
  const eaveY = beamBaseY + H - 0.05;
  const roofShape = new THREE.Shape();
  const roofHalfW = W * 0.5 + 0.62;
  const roofPeakH = isHouse4 ? 2.42 : 2.24;
  roofShape.moveTo(-roofHalfW, -0.18);
  roofShape.lineTo(0, roofPeakH);
  roofShape.lineTo(roofHalfW, -0.18);
  roofShape.lineTo(roofHalfW - 0.28, -0.28);
  roofShape.lineTo(0, roofPeakH - 0.34);
  roofShape.lineTo(-roofHalfW + 0.28, -0.28);
  roofShape.closePath();

  // Solid gable fill triangle
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-W * 0.5, 0);
  gableShape.lineTo(0, roofPeakH - 0.26);
  gableShape.lineTo(W * 0.5, 0);
  gableShape.closePath();
  const gableGeom = new THREE.ExtrudeGeometry(gableShape, { depth: D, bevelEnabled: false });
  gableGeom.translate(0, 0, -D * 0.5);
  const gableMesh = new THREE.Mesh(gableGeom, mats.plaster);
  gableMesh.position.y = eaveY;
  gableMesh.castShadow = true;
  gableMesh.receiveShadow = true;
  group.add(gableMesh);

  // Thick thatched roof mantle overhanging front & back
  const roofDepth = D + 1.05;
  const roofGeom = new THREE.ExtrudeGeometry(roofShape, { depth: roofDepth, bevelEnabled: false });
  roofGeom.translate(0, 0, -roofDepth * 0.5);
  const roofMesh = new THREE.Mesh(roofGeom, mats.thatch);
  roofMesh.position.y = eaveY;
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  group.add(roofMesh);

  // Ridge beam + crossed gable finials
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, roofDepth + 0.18), mats.timber);
  ridge.position.set(0, eaveY + roofPeakH - 0.04, 0);
  group.add(ridge);

  for (const fz of [-roofDepth * 0.5 - 0.02, roofDepth * 0.5 + 0.02]) {
    for (const ang of [-0.52, 0.52]) {
      const finial = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.78, 0.11), mats.timber);
      finial.position.set(0, eaveY + roofPeakH + 0.08, fz);
      finial.rotation.z = ang;
      group.add(finial);
    }
  }

  // Tapered fieldstone chimney + clay pot + smoke emitter
  const chimX = chimneySide * (W * 0.30);
  const chimZ = -D * 0.18;
  const chim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.44, 2.55, 4), mats.stone);
  chim.position.set(chimX, eaveY + roofPeakH * 0.65, chimZ);
  chim.rotation.y = Math.PI / 4;
  chim.castShadow = true;
  group.add(chim);

  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.36, 8), mats.stone);
  pot.position.set(chimX, eaveY + roofPeakH * 0.65 + 1.4, chimZ);
  group.add(pot);

  // Compute world position of chimney top for smoke wisps
  group.updateMatrixWorld(true);
  const chimWorld = new THREE.Vector3(chimX, eaveY + roofPeakH * 0.65 + 1.65, chimZ).applyMatrix4(group.matrixWorld);
  shared.smokeEmitters.push(createChimneySmokeEmitter(chimWorld, tex.smokeTex));

  // Glowing multi-pane warm amber windows + real warm ground-pooling PointLights
  const winSpecs = [
    { lx: -W * 0.32, ly: beamBaseY + 1.48, lz: D * 0.5 + 0.03, ry: 0, addLight: true },
    { lx: W * 0.32, ly: beamBaseY + 1.48, lz: D * 0.5 + 0.03, ry: 0, addLight: !isHouse4 },
  ];
  if (sideWindows.includes('left')) {
    winSpecs.push({ lx: -W * 0.5 - 0.03, ly: beamBaseY + 1.48, lz: 0.15, ry: -Math.PI / 2, addLight: true });
  }
  if (sideWindows.includes('right')) {
    winSpecs.push({ lx: W * 0.5 + 0.03, ly: beamBaseY + 1.48, lz: 0.15, ry: Math.PI / 2, addLight: true });
  }

  const winAmber = isHouse4 ? 0xff8629 : 0xff9e3b;
  for (const ws of winSpecs) {
    const win = createWindowAssembly(0.78, 0.86, mats, tex.glowTex, winAmber, isHouse4 ? 2.9 : 2.5);
    win.winGroup.position.set(ws.lx, ws.ly, ws.lz);
    win.winGroup.rotation.y = ws.ry;
    group.add(win.winGroup);

    shared.windowGlows.push({
      paneMat: win.paneMat,
      haloMat: win.haloMat,
      baseEmissive: isHouse4 ? 2.9 : 2.5,
      phase: x * 0.5 + ws.lx * 1.3,
      isHouse4,
      cottageId,
    });

    if (house4Rig) house4Rig.windowPanes.push(win.paneMat);

    if (ws.addLight) {
      const outNormal = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), ws.ry);
      const pLight = new THREE.PointLight(winAmber, isHouse4 ? 4.4 : 3.9, 11.4, 1.48);
      pLight.position.set(
        ws.lx + outNormal.x * 0.85,
        ws.ly - 0.12,
        ws.lz + outNormal.z * 0.85
      );
      group.add(pLight);

      const lightWorld = pLight.position.clone().applyMatrix4(group.matrixWorld);
      shared.windowLights.push({
        light: pLight,
        baseIntensity: isHouse4 ? 4.4 : 3.9,
        phase: x * 0.7 + ws.lz,
        worldPos: lightWorld,
        isHouse4,
        cottageId,
      });
      if (house4Rig) house4Rig.windowLights.push(pLight);
    }
  }

  return { group, house4Rig };
}

// ---------- Starting Campfire with A-Frame Spit, Cauldron & Rising Sparks ----------

function buildCampfire(tex, mats, shared) {
  const cf = WORLD_WAYPOINTS.campfire;
  const cfY = getTerrainHeight(cf.x, cf.z);
  const group = new THREE.Group();
  group.position.set(cf.x, cfY, cf.z);

  // Ring of 11 irregular mossy hearth stones
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const r = 0.74 + (i % 2) * 0.06;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), mats.stone);
    stone.position.set(Math.cos(a) * r, 0.11, Math.sin(a) * r);
    stone.scale.set(1.15, 0.68, 0.95);
    stone.rotation.set(i * 0.5, a, i * 0.3);
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);
  }

  // Glowing ember ash bed
  const emberBedMat = new THREE.MeshStandardMaterial({
    color: 0x3b180c,
    emissive: 0xff4e14,
    emissiveIntensity: 1.9,
    roughness: 0.9,
  });
  const emberBed = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.66, 0.14, 12), emberBedMat);
  emberBed.position.y = 0.06;
  group.add(emberBed);

  // Crisscrossed charred firewood logs
  const charredMat = new THREE.MeshStandardMaterial({ color: 0x241a15, roughness: 0.92 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI + 0.2;
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 1.05, 7), charredMat);
    log.position.set(Math.cos(a) * 0.12, 0.16, Math.sin(a) * 0.12);
    log.rotation.z = Math.PI / 2 - 0.22;
    log.rotation.y = a;
    log.castShadow = true;
    group.add(log);
  }

  // A-frame timber spit poles + horizontal crossbar
  for (const side of [-1, 1]) {
    for (const splay of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.056, 1.85, 6), mats.timber);
      pole.position.set(side * 0.94, 0.84, splay * 0.32);
      pole.rotation.x = splay * -0.34;
      pole.rotation.z = side * 0.08;
      pole.castShadow = true;
      group.add(pole);
    }
  }
  const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.25, 7), mats.timber);
  crossbar.position.set(0, 1.56, 0);
  crossbar.rotation.z = Math.PI / 2;
  crossbar.castShadow = true;
  group.add(crossbar);

  // Iron chain & hanging cast-iron cauldron
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x1e242c,
    roughness: 0.52,
    metalness: 0.72,
  });
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.54, 6), ironMat);
  chain.position.set(0, 1.28, 0);
  group.add(chain);

  const cauldron = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 10), ironMat);
  cauldron.scale.set(1.04, 0.86, 1.04);
  cauldron.position.set(0, 0.80, 0);
  cauldron.castShadow = true;
  group.add(cauldron);

  const cauldronRim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.04, 8, 14), ironMat);
  cauldronRim.rotation.x = Math.PI / 2;
  cauldronRim.position.set(0, 1.04, 0);
  group.add(cauldronRim);

  // Animated multi-layered flickering flames
  const outerFlameMat = new THREE.MeshBasicMaterial({ color: 0xff781f });
  const innerFlameMat = new THREE.MeshBasicMaterial({ color: 0xffe08a });

  const flames = [];
  const flameOffsets = [
    [0, 0, 0.24, 0.58, innerFlameMat],
    [-0.14, 0.08, 0.17, 0.44, outerFlameMat],
    [0.15, -0.07, 0.16, 0.42, outerFlameMat],
    [0.04, 0.14, 0.14, 0.36, outerFlameMat],
  ];
  for (let i = 0; i < flameOffsets.length; i++) {
    const [fx, fz, rad, h, fm] = flameOffsets[i];
    const cone = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 7), fm);
    cone.position.set(fx, 0.14 + h * 0.45, fz);
    group.add(cone);
    flames.push({ mesh: cone, baseY: 0.14 + h * 0.45, phase: i * 1.9 });
  }

  // Warm additive glow sprite
  const fireHaloMat = new THREE.SpriteMaterial({
    map: tex.glowTex,
    color: 0xff8c2b,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const fireHalo = new THREE.Sprite(fireHaloMat);
  fireHalo.position.set(0, 0.42, 0);
  fireHalo.scale.set(2.4, 2.2, 1);
  group.add(fireHalo);

  // Real warm flickering campfire PointLight
  const fireLight = new THREE.PointLight(0xff862d, 7.2, 15.8, 1.4);
  fireLight.position.set(0, 0.85, 0);
  group.add(fireLight);

  // 26 rising glowing fire sparks
  const SPARK_COUNT = 26;
  const sparkPos = new Float32Array(SPARK_COUNT * 3);
  const sparkData = [];
  for (let i = 0; i < SPARK_COUNT; i++) {
    sparkData.push({
      age: (i / SPARK_COUNT) * 1.8,
      life: 1.1 + (i % 6) * 0.22,
      angle: i * 2.399,
      radius: 0.12 + (i % 5) * 0.07,
      speedY: 0.85 + (i % 4) * 0.28,
    });
  }
  const sparkGeom = new THREE.BufferGeometry();
  sparkGeom.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = new THREE.PointsMaterial({
    color: 0xffbe5c,
    size: 0.09,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkPoints = new THREE.Points(sparkGeom, sparkMat);
  group.add(sparkPoints);

  shared.campfireRig = {
    worldPos: new THREE.Vector3(cf.x, cfY + 0.85, cf.z),
    fireLight,
    fireHalo,
    fireHaloMat,
    emberBedMat,
    flames,
    sparkGeom,
    sparkData,
  };

  return group;
}

// ---------- Signpost, Wooden Well Sweep, Barrels, Crates, Fences, Boulders ----------

function buildVillageProps(tex, mats) {
  const group = new THREE.Group();
  const rng = createRng(9091);

  const ironMat = new THREE.MeshStandardMaterial({ color: 0x222831, roughness: 0.55, metalness: 0.68 });

  // 1. Weathered Directional Signpost (-9.6, 2.8)
  const sp = WORLD_WAYPOINTS.signpost;
  const spY = getTerrainHeight(sp.x, sp.z);
  const signGroup = new THREE.Group();
  signGroup.position.set(sp.x, spY, sp.z);

  const spBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.28, 7), mats.stone);
  spBase.position.y = 0.14;
  signGroup.add(spBase);

  const spPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 2.35, 7), mats.timber);
  spPost.position.y = 1.18;
  spPost.castShadow = true;
  signGroup.add(spPost);

  const signBoardMat = new THREE.MeshStandardMaterial({ map: tex.signTex, roughness: 0.78 });
  const board1 = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.28, 0.07), signBoardMat);
  board1.position.set(0.32, 1.92, -0.14);
  board1.rotation.y = 0.42;
  board1.rotation.z = -0.04;
  board1.castShadow = true;
  signGroup.add(board1);

  const board2 = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.24, 0.07), mats.door);
  board2.position.set(-0.26, 1.56, 0.16);
  board2.rotation.y = -0.65;
  board2.rotation.z = 0.06;
  board2.castShadow = true;
  signGroup.add(board2);

  // Small pinned pale notice on post
  const paper = new THREE.Mesh(
    new THREE.PlaneGeometry(0.22, 0.28),
    new THREE.MeshStandardMaterial({ color: 0xcfc4ac, roughness: 0.85, side: THREE.DoubleSide })
  );
  paper.position.set(-0.08, 1.12, 0.09);
  paper.rotation.y = -0.65;
  signGroup.add(paper);
  group.add(signGroup);

  // 2. Wooden Well Sweep with Hanging Bucket (-10.0, 7.6)
  const wl = WORLD_WAYPOINTS.well;
  const wlY = getTerrainHeight(wl.x, wl.z);
  const wellGroup = new THREE.Group();
  wellGroup.position.set(wl.x, wlY, wl.z);

  const curbOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.94, 0.92, 12), mats.stone);
  curbOuter.position.y = 0.46;
  curbOuter.castShadow = true;
  curbOuter.receiveShadow = true;
  wellGroup.add(curbOuter);

  const curbLip = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.11, 8, 14), mats.stone);
  curbLip.rotation.x = Math.PI / 2;
  curbLip.position.y = 0.92;
  wellGroup.add(curbLip);

  const wellWater = new THREE.Mesh(
    new THREE.CircleGeometry(0.72, 12),
    new THREE.MeshStandardMaterial({ color: 0x0d1c2b, roughness: 0.18, metalness: 0.4 })
  );
  wellWater.rotation.x = -Math.PI / 2;
  wellWater.position.y = 0.68;
  wellGroup.add(wellWater);

  // Stout timber A-posts supporting shingled roof
  for (const sx of [-0.78, 0.78]) {
    const wPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.95, 0.14), mats.timber);
    wPost.position.set(sx, 1.38, 0);
    wPost.castShadow = true;
    wellGroup.add(wPost);
  }
  const winchAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.65, 8), mats.door);
  winchAxle.rotation.z = Math.PI / 2;
  winchAxle.position.set(0, 1.68, 0);
  wellGroup.add(winchAxle);

  const crank = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.06), ironMat);
  crank.position.set(0.96, 1.68, 0.08);
  wellGroup.add(crank);

  const rope = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, 0.68, 6),
    new THREE.MeshStandardMaterial({ color: 0x7b6b52, roughness: 0.9 })
  );
  rope.position.set(0, 1.34, 0);
  wellGroup.add(rope);

  // Hanging iron-hooped wooden bucket
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.28, 9), mats.door);
  bucket.position.set(0, 0.98, 0);
  bucket.castShadow = true;
  wellGroup.add(bucket);

  const bucketHoop = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.014, 6, 12), ironMat);
  bucketHoop.rotation.x = Math.PI / 2;
  bucketHoop.position.set(0, 1.04, 0);
  wellGroup.add(bucketHoop);

  // Gabled well roof
  const wellRoofShape = new THREE.Shape();
  wellRoofShape.moveTo(-1.12, 0);
  wellRoofShape.lineTo(0, 0.78);
  wellRoofShape.lineTo(1.12, 0);
  wellRoofShape.closePath();
  const wellRoofGeom = new THREE.ExtrudeGeometry(wellRoofShape, { depth: 1.95, bevelEnabled: false });
  wellRoofGeom.translate(0, 0, -0.975);
  const wellRoof = new THREE.Mesh(wellRoofGeom, mats.thatch);
  wellRoof.position.y = 2.25;
  wellRoof.rotation.y = Math.PI / 2;
  wellRoof.castShadow = true;
  wellGroup.add(wellRoof);
  group.add(wellGroup);

  // 3. Iron-Hooped Barrels & Slatted Crates clusters
  function addBarrel(bx, bz, tilt = 0) {
    const by = getTerrainHeight(bx, bz);
    const bGroup = new THREE.Group();
    bGroup.position.set(bx, by, bz);
    bGroup.rotation.z = tilt;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.68, 10), mats.door);
    body.position.y = 0.34;
    body.castShadow = true;
    body.receiveShadow = true;
    bGroup.add(body);
    for (const hy of [0.16, 0.52]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.242, 0.015, 6, 12), ironMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = hy;
      bGroup.add(hoop);
    }
    group.add(bGroup);
  }

  function addCrate(cx, cz, size = 0.56, rotY = 0) {
    const cy = getTerrainHeight(cx, cz);
    const cGroup = new THREE.Group();
    cGroup.position.set(cx, cy + size * 0.5, cz);
    cGroup.rotation.y = rotY;
    const box = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mats.door);
    box.castShadow = true;
    box.receiveShadow = true;
    cGroup.add(box);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(size + 0.04, 0.08, size + 0.04), mats.timber);
    trim.position.y = size * 0.36;
    cGroup.add(trim);
    group.add(cGroup);
  }

  // Clutter placements (clear of walkable corridor)
  addBarrel(-8.3, 0.9, 0.04);
  addBarrel(-8.7, 1.4, -0.03);
  addCrate(-3.9, 0.8, 0.58, 0.35);
  addBarrel(-0.9, -0.9, 0.02);
  addBarrel(9.3, 2.6, 0.03);
  addCrate(9.7, 3.2, 0.54, -0.24);
  addBarrel(13.2, -4.1, 0.02);
  addCrate(17.9, -4.4, 0.56, 0.45);
  addBarrel(-12.2, 6.4, -0.02);

  // 4. Gnarled Split-Rail Wooden Fences
  function addFenceRun(points) {
    for (let i = 0; i < points.length; i++) {
      const [px, pz] = points[i];
      const py = getTerrainHeight(px, pz);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.98, 6), mats.timber);
      post.position.set(px, py + 0.46, pz);
      post.rotation.z = (rng() - 0.5) * 0.14;
      post.castShadow = true;
      group.add(post);

      if (i > 0) {
        const [ax, az] = points[i - 1];
        const ay = getTerrainHeight(ax, az);
        const p1 = new THREE.Vector3(ax, ay, az);
        const p2 = new THREE.Vector3(px, py, pz);
        const dv = new THREE.Vector3().subVectors(p2, p1);
        const len = dv.length();
        const yaw = Math.atan2(-dv.z, dv.x);
        for (const ry of [0.34, 0.72]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.075, 0.06), mats.timber);
          rail.position.copy(p1).addScaledVector(dv, 0.5);
          rail.position.y += ry;
          rail.rotation.y = yaw;
          rail.castShadow = true;
          group.add(rail);
        }
      }
    }
  }

  addFenceRun([[-14.5, 1.8], [-12.2, 1.3], [-10.0, 0.9]]);
  addFenceRun([[-2.8, 4.2], [-1.0, 3.2], [0.2, 2.2]]);
  addFenceRun([[8.4, -2.1], [10.4, -2.6], [12.3, -3.2]]);

  // 5. Mossy Riverside Boulders
  const boulderSpots = [
    [-0.1, 2.4, 0.65], [0.6, -2.5, 0.78], [1.2, -5.8, 0.85], [1.6, 4.2, 0.72],
    [7.4, 2.1, 0.68], [8.1, -2.0, 0.55], [7.9, 5.1, 0.82], [6.6, -6.4, 0.76],
    [-15.6, 5.8, 0.62], [18.2, 1.2, 0.74], [20.6, -6.5, 0.84],
  ];
  const mossStoneMat = new THREE.MeshStandardMaterial({
    color: 0x3b4a52,
    roughness: 0.86,
    metalness: 0.04,
  });
  for (const [bx, bz, sc] of boulderSpots) {
    const by = getTerrainHeight(bx, bz);
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(sc, 1), mossStoneMat);
    rock.position.set(bx, by + sc * 0.32, bz);
    rock.scale.set(1.25, 0.68, 1.05);
    rock.rotation.set(rng() * 1.4, rng() * 3.1, rng() * 1.4);
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
  }

  return group;
}

// ---------- Full Watermill Building, Sluice Flume & Spraying Waterwheel ----------

function buildWatermill(tex, mats, shared) {
  const group = new THREE.Group();
  const millY = getTerrainHeight(7.6, -4.4);
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x242c36, roughness: 0.48, metalness: 0.72 });

  const millBase = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.62, 3.0), mats.stone);
  millBase.position.set(7.6, millY + 0.22, -4.4);
  millBase.castShadow = true;
  millBase.receiveShadow = true;
  group.add(millBase);

  const millHouse = new THREE.Mesh(new THREE.BoxGeometry(2.55, 2.42, 2.75), mats.plaster);
  millHouse.position.set(7.6, millY + 1.68, -4.4);
  millHouse.castShadow = true;
  millHouse.receiveShadow = true;
  group.add(millHouse);

  // Corner timber framing on millhouse
  for (const sx of [-1.29, 1.29]) {
    for (const sz of [-1.39, 1.39]) {
      const mp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.46, 0.16), mats.timber);
      mp.position.set(7.6 + sx, millY + 1.68, -4.4 + sz);
      mp.castShadow = true;
      group.add(mp);
    }
  }

  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.42, 1.85, 4), mats.thatch);
  roof.position.set(7.6, millY + 3.70, -4.4);
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  group.add(roof);

  // Timber water raceway / sluice flume feeding water over the top of the spinning wheel
  const flumeBed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.56), mats.timber);
  flumeBed.position.set(6.45, millY + 1.65, -4.2);
  flumeBed.rotation.z = 0.08;
  flumeBed.castShadow = true;
  group.add(flumeBed);
  for (const fz of [-0.26, 0.26]) {
    const flumeSide = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.24, 0.07), mats.timber);
    flumeSide.position.set(6.45, millY + 1.75, -4.2 + fz);
    flumeSide.rotation.z = 0.08;
    group.add(flumeSide);
  }
  const flumeWater = new THREE.Mesh(
    new THREE.BoxGeometry(2.05, 0.06, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x3f6a8a, roughness: 0.16, metalness: 0.35 })
  );
  flumeWater.position.set(6.42, millY + 1.73, -4.2);
  flumeWater.rotation.z = 0.08;
  group.add(flumeWater);

  // Support trestle anchored into riverbed beneath wheel hub
  const trestle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.2, 0.22), mats.timber);
  trestle.position.set(5.55, -0.35, -4.2);
  trestle.castShadow = true;
  group.add(trestle);

  // Glowing warm mill window facing southwest toward bridge & water!
  const millWin = createWindowAssembly(0.68, 0.74, mats, tex.glowTex, 0xff9a38, 2.9);
  millWin.winGroup.position.set(7.6, millY + 1.72, -3.0);
  group.add(millWin.winGroup);

  // Hanging warm dock lantern on mill corner casting golden river reflections
  const dockBracket = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.07, 0.07), ironMat);
  dockBracket.position.set(6.45, millY + 1.95, -3.05);
  group.add(dockBracket);

  const dockLantern = new THREE.Mesh(
    new THREE.CylinderGeometry(0.10, 0.09, 0.24, 6),
    new THREE.MeshStandardMaterial({
      color: 0xffd796,
      emissive: 0xff9a34,
      emissiveIntensity: 3.4,
      roughness: 0.25,
    })
  );
  dockLantern.position.set(6.24, millY + 1.74, -3.05);
  group.add(dockLantern);

  const dockHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: tex.glowTex,
      color: 0xff9e3b,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  dockHalo.position.copy(dockLantern.position);
  dockHalo.scale.set(1.65, 1.65, 1);
  group.add(dockHalo);

  const millLight = new THREE.PointLight(0xff9634, 4.4, 12.2, 1.48);
  millLight.position.set(6.35, millY + 1.55, -2.75);
  group.add(millLight);

  shared.windowLights.push({
    light: millLight,
    baseIntensity: 4.4,
    phase: 4.2,
    worldPos: millLight.position.clone(),
    isHouse4: false,
    riverPriority: true,
  });

  // Wooden spoked waterwheel plunging into river at (6.05, 0.25, -4.2)
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(6.05, 0.25, -4.2);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.25, 10), mats.timber);
  hub.rotation.z = Math.PI / 2;
  wheelPivot.add(hub);

  const hubBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.14, 10), ironMat);
  hubBand.rotation.z = Math.PI / 2;
  wheelPivot.add(hubBand);

  for (const offsetX of [-0.30, 0.30]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.10, 8, 24), mats.timber);
    rim.rotation.y = Math.PI / 2;
    rim.position.x = offsetX;
    rim.castShadow = true;
    wheelPivot.add(rim);
  }

  const paddleCount = 12;
  for (let i = 0; i < paddleCount; i++) {
    const a = (i / paddleCount) * Math.PI * 2;
    if (i % 2 === 0) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.11, 3.0, 0.10), mats.timber);
      spoke.rotation.x = a;
      spoke.castShadow = true;
      wheelPivot.add(spoke);
    }
    const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.38), mats.door);
    paddle.position.set(0, Math.sin(a) * 1.52, Math.cos(a) * 1.52);
    paddle.rotation.x = -a;
    paddle.castShadow = true;
    wheelPivot.add(paddle);
  }

  group.add(wheelPivot);

  // Animated waterwheel paddle spray & dripping droplets
  const SPRAY_COUNT = 44;
  const sprayPos = new Float32Array(SPRAY_COUNT * 3);
  const sprayData = [];
  for (let i = 0; i < SPRAY_COUNT; i++) {
    sprayData.push({
      age: (i / SPRAY_COUNT) * 0.9,
      life: 0.55 + (i % 5) * 0.14,
      sideX: ((i % 7) / 6 - 0.5) * 0.72,
      vz: 0.8 + (i % 4) * 0.35,
      vy: 0.35 + (i % 6) * 0.18,
    });
  }
  const sprayGeom = new THREE.BufferGeometry();
  sprayGeom.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
  const sprayMat = new THREE.PointsMaterial({
    color: 0xa7cce8,
    size: 0.10,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
  });
  const sprayPoints = new THREE.Points(sprayGeom, sprayMat);
  sprayPoints.position.set(6.05, -0.35, -4.2);
  group.add(sprayPoints);

  return { group, wheelPivot, sprayGeom, sprayData };
}

// ---------- Swaying Pines, Silver Birches & Riverbank Reeds ----------

function createBirchBarkTexture() {
  const rng = createRng(5521);
  return makeCanvasTexture(128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#9aa7b4';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 65; i++) {
      const y = rng() * h;
      const bw = 14 + rng() * 48;
      const bh = 2 + rng() * 4;
      ctx.fillStyle = `rgba(28, 38, 48, ${0.42 + rng() * 0.38})`;
      ctx.fillRect(rng() * w, y, bw, bh);
    }
    const baseGrad = ctx.createLinearGradient(0, h * 0.72, 0, h);
    baseGrad.addColorStop(0, 'rgba(30, 42, 48, 0)');
    baseGrad.addColorStop(1, 'rgba(26, 36, 44, 0.75)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);
  });
}

function buildVegetation(mats) {
  const group = new THREE.Group();
  const rng = createRng(6011);
  const pineMat = new THREE.MeshStandardMaterial({ color: 0x264454, roughness: 0.88 });
  const pineMatHi = new THREE.MeshStandardMaterial({ color: 0x345b70, roughness: 0.84 });
  const birchBarkMat = new THREE.MeshStandardMaterial({
    map: createBirchBarkTexture(),
    color: 0xc2d0de,
    roughness: 0.78,
  });
  const birchLeafMat = new THREE.MeshStandardMaterial({
    color: 0x2c4b5a,
    roughness: 0.84,
  });

  // Pines placed strictly clear of all SW->NE camera sightlines!
  const pineSpots = [
    [-16.4, 0.6, 1.18],
    [-18.6, 2.8, 1.08],
    [-12.2, -4.0, 1.15],
    [-3.2, -5.8, 1.24],
    [-0.4, -6.8, 1.04],
    [1.8, 6.2, 1.0],
    [10.2, -7.8, 1.25],
    [15.8, 7.4, 1.08],
    [19.4, -8.8, 1.28],
    [24.5, 2.8, 1.02],
    [27.2, -1.6, 1.18],
    [27.8, -8.4, 1.24],
  ];

  const swayTrees = [];
  for (let i = 0; i < pineSpots.length; i++) {
    const [tx, tz, sc] = pineSpots[i];
    const ty = getTerrainHeight(tx, tz);
    const tGroup = new THREE.Group();
    tGroup.position.set(tx, ty, tz);
    tGroup.scale.setScalar(sc);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.55, 7), mats.timber);
    trunk.position.y = 0.77;
    trunk.castShadow = true;
    tGroup.add(trunk);

    const crown = new THREE.Group();
    crown.position.y = 1.4;
    tGroup.add(crown);

    const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.32, 2.05, 8), pineMat);
    c1.position.y = 0.85;
    c1.castShadow = true;
    crown.add(c1);

    const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.02, 1.85, 8), pineMatHi);
    c2.position.y = 1.85;
    c2.castShadow = true;
    crown.add(c2);

    const c3 = new THREE.Mesh(new THREE.ConeGeometry(0.68, 1.45, 7), pineMat);
    c3.position.y = 2.82;
    c3.castShadow = true;
    crown.add(c3);

    group.add(tGroup);
    swayTrees.push({ crown, phase: i * 1.37, amp: 0.036 });
  }

  // Slender silver-birch trees adding pale vertical folklore contrast (clear of sightlines!)
  const birchSpots = [
    [-14.6, -1.8, 1.06],
    [-2.4, -3.5, 0.96],
    [-0.6, 5.5, 0.95],
    [9.4, -6.2, 1.12],
    [13.6, 6.2, 1.0],
    [18.8, 2.2, 1.05],
    [22.4, -8.2, 1.14],
  ];
  for (let i = 0; i < birchSpots.length; i++) {
    const [bx, bz, sc] = birchSpots[i];
    const by = getTerrainHeight(bx, bz);
    const bGroup = new THREE.Group();
    bGroup.position.set(bx, by, bz);
    bGroup.scale.setScalar(sc);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.145, 3.1, 8), birchBarkMat);
    trunk.position.y = 1.55;
    trunk.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.04;
    trunk.castShadow = true;
    bGroup.add(trunk);

    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 1.55, 6), birchBarkMat);
    fork.position.set(0.24, 2.65, 0.08);
    fork.rotation.z = -0.34;
    fork.castShadow = true;
    bGroup.add(fork);

    const crown = new THREE.Group();
    crown.position.y = 2.75;
    bGroup.add(crown);

    const puffs = [
      [0, 0.85, 0, 0.95],
      [-0.55, 0.45, 0.25, 0.68],
      [0.52, 0.58, -0.18, 0.72],
      [0.12, 1.48, 0.1, 0.62],
    ];
    for (const [px, py, pz, r] of puffs) {
      const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), birchLeafMat);
      leaf.position.set(px, py, pz);
      leaf.scale.set(1.15, 0.82, 1.05);
      leaf.castShadow = true;
      crown.add(leaf);
    }

    group.add(bGroup);
    swayTrees.push({ crown, phase: i * 2.13 + 0.9, amp: 0.048 });
  }

  // Swaying riverbank reeds & cattails lining both banks of the S-curve river
  const reedMat = new THREE.MeshStandardMaterial({ color: 0x2c4b4e, roughness: 0.82 });
  const reedHeadMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.9 });
  const reedClumps = [];

  for (let z = -10.5; z <= 9.5; z += 1.35) {
    // Skip right on the bridge abutments
    if (Math.abs(z) < 1.55) continue;
    for (const side of [-1, 1]) {
      // Skip right on top of the waterwheel itself
      if (side === 1 && z > -5.5 && z < -2.6) continue;
      if (rng() < 0.22) continue;

      const cx = riverCenterX(z) + side * (riverHalfWidth(z) - 0.12 + (rng() - 0.5) * 0.42);
      const cz = z + (rng() - 0.5) * 0.6;
      const cy = Math.max(getTerrainHeight(cx, cz), WATER_LEVEL - 0.08);
      const clump = new THREE.Group();
      clump.position.set(cx, cy, cz);

      const bladeCount = 5 + Math.floor(rng() * 4);
      for (let b = 0; b < bladeCount; b++) {
        const h = 0.62 + rng() * 0.65;
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.032, h, 4), reedMat);
        const ang = (b / bladeCount) * Math.PI * 2 + rng() * 0.5;
        const rad = rng() * 0.22;
        blade.position.set(Math.cos(ang) * rad, h * 0.48, Math.sin(ang) * rad);
        blade.rotation.z = (rng() - 0.5) * 0.26;
        blade.rotation.x = (rng() - 0.5) * 0.26;
        clump.add(blade);

        if (b === 0 && rng() < 0.55) {
          const head = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.22, 6), reedHeadMat);
          head.position.set(blade.position.x, h * 0.85, blade.position.z);
          clump.add(head);
        }
      }
      group.add(clump);
      reedClumps.push({ group: clump, phase: z * 0.9 + side * 1.4 });
    }
  }

  return { group, swayTrees, reedClumps };
}

// ---------- Low Drifting Ground Mist + Act 4 Parting Mist Gate (x = 18.4..21.5) ----------

function createMistTexture() {
  const rng = createRng(8842);
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 18; i++) {
      const cx = w * (0.24 + rng() * 0.52);
      const cy = h * (0.24 + rng() * 0.52);
      const r = w * (0.20 + rng() * 0.26);
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      g.addColorStop(0, 'rgba(155, 186, 214, 0.24)');
      g.addColorStop(0.55, 'rgba(122, 154, 186, 0.11)');
      g.addColorStop(1, 'rgba(92, 124, 158, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function buildMistSystem() {
  const group = new THREE.Group();
  const mistTex = createMistTexture();

  // 1. Ambient low drifting mist sheets over river channel & village hollows
  const ambientMistSpecs = [
    { x: 4.1, y: WATER_LEVEL + 0.16, z: 3.4, sx: 8.5, sz: 7.5, op: 0.22, speed: 0.35, phase: 0.2 },
    { x: 3.6, y: WATER_LEVEL + 0.20, z: -2.6, sx: 9.0, sz: 7.8, op: 0.24, speed: 0.28, phase: 1.8 },
    { x: 3.2, y: WATER_LEVEL + 0.18, z: -7.5, sx: 8.8, sz: 7.0, op: 0.22, speed: 0.32, phase: 3.1 },
    { x: -10.5, y: 0.42, z: 1.2, sx: 9.2, sz: 7.2, op: 0.15, speed: 0.22, phase: 2.4 },
    { x: -2.2, y: 0.44, z: 4.8, sx: 8.4, sz: 6.8, op: 0.16, speed: 0.24, phase: 4.5 },
    { x: 11.8, y: 0.44, z: -2.4, sx: 8.8, sz: 7.0, op: 0.17, speed: 0.25, phase: 5.2 },
  ];

  const ambientPlanes = [];
  for (const s of ambientMistSpecs) {
    const mat = new THREE.MeshBasicMaterial({
      map: mistTex,
      color: 0x82a9cc,
      transparent: true,
      opacity: s.op,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.sx, s.sz), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(s.x, s.y, s.z);
    mesh.renderOrder = 4;
    group.add(mesh);
    ambientPlanes.push({ mesh, mat, baseX: s.x, baseZ: s.z, baseOp: s.op, speed: s.speed, phase: s.phase });
  }

  // 2. Hero Act 4 Parting Mist Gate shrouding House #4 around x = 18.5..21.5
  const gatePlanes = [];
  const gateSpecs = [
    // side: -1 parts toward NW (-X, -Z), +1 parts toward SE (+X, +Z)
    { x: 19.3, y: 1.05, z: -2.4, sx: 6.8, sy: 4.6, side: -1, op: 0.56, phase: 0.3 },
    { x: 19.7, y: 1.15, z: -1.6, sx: 6.8, sy: 4.8, side: 1, op: 0.56, phase: 1.7 },
    { x: 20.6, y: 1.35, z: -3.2, sx: 7.2, sy: 5.0, side: -1, op: 0.48, phase: 2.9 },
    { x: 21.0, y: 1.25, z: -2.0, sx: 7.2, sy: 4.8, side: 1, op: 0.48, phase: 4.1 },
    { x: 19.9, y: 0.52, z: -2.2, sx: 8.2, sy: 6.8, side: 0, op: 0.34, phase: 5.4, flat: true },
  ];

  for (const g of gateSpecs) {
    const mat = new THREE.MeshBasicMaterial({
      map: mistTex,
      color: 0x8cb3d6,
      transparent: true,
      opacity: g.op,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(g.sx, g.sy), mat);
    if (g.flat) {
      mesh.rotation.x = -Math.PI / 2;
    } else {
      // Face SW directly toward our isometric camera
      mesh.rotation.y = -Math.PI * 0.25;
    }
    mesh.position.set(g.x, g.y, g.z);
    mesh.renderOrder = 6;
    group.add(mesh);
    gatePlanes.push({
      mesh,
      mat,
      baseX: g.x,
      baseY: g.y,
      baseZ: g.z,
      side: g.side,
      baseOp: g.op,
      phase: g.phase,
    });
  }

  return { group, mistTex, ambientPlanes, gatePlanes };
}

// ---------- Hollow Stalker 3D Entity (Manual Act II/III Hunter — hidden in ?demo=1) ----------

function buildHollowStalker(mistTex, glowTex) {
  const root = new THREE.Group();
  root.visible = false;

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const cloakMat = new THREE.MeshStandardMaterial({
    color: 0x080e16,
    roughness: 0.94,
    metalness: 0.05,
    transparent: true,
    opacity: 0.96,
  });
  const mantleMat = new THREE.MeshStandardMaterial({
    color: 0x101c2a,
    roughness: 0.88,
    metalness: 0.08,
    transparent: true,
    opacity: 0.94,
  });

  // Tall tattered dark-cloaked lower skirt (~2.38u overall stature — looms over watchman)
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.44, 1.32, 10), cloakMat);
  skirt.position.y = 0.72;
  skirt.castShadow = true;
  bodyPivot.add(skirt);

  // Tattered floating coat strips around hem
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const strip = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.62, 5), cloakMat);
    strip.position.set(Math.cos(a) * 0.32, 0.36, Math.sin(a) * 0.32);
    strip.rotation.x = Math.PI;
    bodyPivot.add(strip);
  }

  // Gaunt elongated upper torso & hunched cowl shoulders
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.19, 0.68, 10), cloakMat);
  torso.position.y = 1.56;
  torso.castShadow = true;
  bodyPivot.add(torso);

  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.42, 0.38, 10), mantleMat);
  cowl.position.y = 1.80;
  cowl.castShadow = true;
  bodyPivot.add(cowl);

  // Long uncanny articulated reaching arms
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.34, 1.82, 0.04);
  bodyPivot.add(leftArmPivot);
  const leftArm = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.036, 1.06, 7), cloakMat);
  leftArm.position.set(-0.02, -0.52, 0.04);
  leftArm.rotation.z = -0.07;
  leftArmPivot.add(leftArm);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.34, 1.82, 0.04);
  bodyPivot.add(rightArmPivot);
  const rightArm = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.036, 1.06, 7), cloakMat);
  rightArm.position.set(0.02, -0.52, 0.04);
  rightArm.rotation.z = 0.07;
  rightArmPivot.add(rightArm);

  // Hooded gaunt tilted head + cold-pale glowing eyes
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 2.12, 0.06);
  bodyPivot.add(headGroup);

  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), mantleMat);
  hood.scale.set(0.92, 1.24, 1.08);
  hood.castShadow = true;
  headGroup.add(hood);

  const hoodTail = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 7), cloakMat);
  hoodTail.position.set(0, 0.06, -0.20);
  hoodTail.rotation.x = -Math.PI * 0.46;
  headGroup.add(hoodTail);

  const eyeMat = new THREE.MeshBasicMaterial({
    color: 0xdaf2ff,
    transparent: true,
    opacity: 0.95,
  });
  const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), eyeMat);
  leftEye.position.set(-0.058, 0.01, 0.20);
  const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), eyeMat);
  rightEye.position.set(0.058, 0.02, 0.20);
  headGroup.add(leftEye);
  headGroup.add(rightEye);

  const eyeHaloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0x9ad4ff,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const eyeHalo = new THREE.Sprite(eyeHaloMat);
  eyeHalo.position.set(0, 0.01, 0.22);
  eyeHalo.scale.set(0.55, 0.28, 1);
  headGroup.add(eyeHalo);

  // Dark swirling shadow-mist aura ring trailing at its feet
  const footMistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    color: 0x162638,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const footMist = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.3), footMistMat);
  footMist.rotation.x = -Math.PI / 2;
  footMist.position.y = 0.07;
  footMist.renderOrder = 5;
  root.add(footMist);

  const outerMistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    color: 0x4b7499,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const outerMist = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 2.9), outerMistMat);
  outerMist.rotation.x = -Math.PI / 2;
  outerMist.position.y = 0.14;
  outerMist.renderOrder = 5;
  root.add(outerMist);

  // Subtle cold eerie aura PointLight so the Stalker silhouette reads clearly in rain-soaked dark
  const auraLight = new THREE.PointLight(0x5b92bf, 0, 5.8, 1.75);
  auraLight.position.set(0, 1.55, 0.28);
  root.add(auraLight);

  return {
    root,
    bodyPivot,
    leftArmPivot,
    rightArmPivot,
    headGroup,
    footMist,
    outerMist,
    cloakMat,
    mantleMat,
    eyeMat,
    eyeHaloMat,
    footMistMat,
    outerMistMat,
    auraLight,
  };
}

// ---------- Waterwheel Mill Bench & Iron Storm-Bolt Pickup Prop (7.55, y, -2.55) ----------

function buildMillBoltPickup(mats, tex) {
  const bx = 7.55;
  const bz = -2.55;
  const by = getTerrainHeight(bx, bz);

  // Complete pickup assembly (hidden when !boltVisible so ?demo=1 stays 100% pixel-identical!)
  const group = new THREE.Group();
  group.position.set(bx, by, bz);
  group.rotation.y = 0.14;
  group.visible = false;

  // Weathered timber mill bench supporting the iron storm-bolt
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.10, 0.44), mats.door);
  seat.position.y = 0.46;
  seat.castShadow = true;
  seat.receiveShadow = true;
  group.add(seat);

  for (const lx of [-0.46, 0.46]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.46, 0.36), mats.timber);
    leg.position.set(lx, 0.23, 0);
    leg.castShadow = true;
    group.add(leg);
  }

  // Heavy forged Iron Storm-Bolt resting atop the bench
  const ironBoltMat = new THREE.MeshStandardMaterial({
    color: 0x9cb1c7,
    emissive: 0x2b4560,
    emissiveIntensity: 0.45,
    roughness: 0.26,
    metalness: 0.88,
  });

  const boltGroup = new THREE.Group();
  boltGroup.position.set(0, 0.56, 0.02);
  boltGroup.rotation.y = -0.22;
  group.add(boltGroup);

  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.72, 8), ironBoltMat);
  bar.rotation.z = Math.PI / 2;
  bar.castShadow = true;
  boltGroup.add(bar);

  for (const sx of [-0.18, 0.18]) {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.16), ironBoltMat);
    bracket.position.set(sx, -0.01, 0);
    boltGroup.add(bracket);
  }

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.022, 6, 12), ironBoltMat);
  handle.position.set(0.32, 0.04, 0.05);
  handle.rotation.x = Math.PI * 0.35;
  boltGroup.add(handle);

  // Subtle pale moonlight metallic glint sprite + soft cool-silver highlight light
  const glintMat = new THREE.SpriteMaterial({
    map: tex.glowTex,
    color: 0xc2e2ff,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glintSprite = new THREE.Sprite(glintMat);
  glintSprite.position.set(0.12, 0.68, 0.04);
  glintSprite.scale.set(0.95, 0.95, 1);
  group.add(glintSprite);

  const glintLight = new THREE.PointLight(0xaad2f5, 1.55, 3.8, 1.7);
  glintLight.position.set(0, 0.92, 0.18);
  group.add(glintLight);

  return { group, ironBoltMat, glintMat, glintSprite, glintLight };
}

export function createWorld(scene, options = {}) {
  const { includeSimpleWater = false } = options;
  const group = new THREE.Group();
  scene.add(group);

  const tex = createProceduralTextures();
  const mats = {
    plaster: new THREE.MeshStandardMaterial({ map: tex.plasterTex, color: 0xc9c2b5, roughness: 0.86 }),
    thatch: new THREE.MeshStandardMaterial({ map: tex.thatchTex, color: 0x908272, roughness: 0.90 }),
    timber: new THREE.MeshStandardMaterial({ map: tex.woodTex, color: 0x523e30, roughness: 0.78 }),
    door: new THREE.MeshStandardMaterial({ map: tex.woodTex, color: 0x6b503c, roughness: 0.72 }),
    shutter: new THREE.MeshStandardMaterial({ map: tex.woodTex, color: 0x3b4954, roughness: 0.80 }),
    stone: new THREE.MeshStandardMaterial({ map: tex.stoneTex, color: 0x8291a1, roughness: 0.86 }),
  };

  const shared = {
    windowGlows: [],
    windowLights: [],
    smokeEmitters: [],
    campfireRig: null,
  };

  group.add(buildTerrainMesh());
  group.add(buildCobblestoneLane());

  let waterMesh = null;
  if (includeSimpleWater) {
    waterMesh = buildCalmWaterPlane();
    group.add(waterMesh);
  }

  group.add(buildTimberBridge(tex));

  // 4 Distinct Village Cottages (tagged by cottageId for Act II blackout & Ending III snuff-out)
  const c1 = buildCottage({
    x: WORLD_WAYPOINTS.cottage1.x,
    z: WORLD_WAYPOINTS.cottage1.z,
    rotY: 0.12,
    scale: 1.0,
    cottageId: 1,
    chimneySide: 1,
    sideWindows: ['left'],
  }, tex, mats, shared);
  group.add(c1.group);

  const c2 = buildCottage({
    x: WORLD_WAYPOINTS.cottage2.x,
    z: WORLD_WAYPOINTS.cottage2.z,
    rotY: -0.56 * Math.PI,
    scale: 0.98,
    cottageId: 2,
    chimneySide: -1,
    sideWindows: ['right'], // Faces SW directly toward camera!
  }, tex, mats, shared);
  group.add(c2.group);

  const c3 = buildCottage({
    x: WORLD_WAYPOINTS.cottage3.x,
    z: WORLD_WAYPOINTS.cottage3.z,
    rotY: 0.08,
    scale: 1.02,
    cottageId: 3,
    chimneySide: 1,
    sideWindows: ['left'],
  }, tex, mats, shared);
  group.add(c3.group);

  const c4 = buildCottage({
    x: WORLD_WAYPOINTS.house4.x,
    z: WORLD_WAYPOINTS.house4.z,
    rotY: -0.24 * Math.PI,
    scale: 1.06,
    isHouse4: true,
    cottageId: 4,
    chimneySide: -1,
    sideWindows: ['left'],
  }, tex, mats, shared);
  group.add(c4.group);
  const house4Rig = c4.house4Rig;

  const watermill = buildWatermill(tex, mats, shared);
  group.add(watermill.group);

  group.add(buildCampfire(tex, mats, shared));
  group.add(buildVillageProps(tex, mats));

  const vegetation = buildVegetation(mats);
  group.add(vegetation.group);

  const mist = buildMistSystem();
  group.add(mist.group);

  const stalkerRig = buildHollowStalker(mist.mistTex, tex.glowTex);
  group.add(stalkerRig.root);

  const boltPickupRig = buildMillBoltPickup(mats, tex);
  group.add(boltPickupRig.group);

  // Add smoke puff groups into scene root (world coordinates)
  for (const em of shared.smokeEmitters) {
    group.add(em.group);
  }

  const warmAmberColor = new THREE.Color(0xff9632);
  const house4CrimsonColor = new THREE.Color(0xff5e2e);
  const litPaneColor = new THREE.Color(0xffd699);
  const darkPaneColor = new THREE.Color(0x1b2938);
  const eerieWarmBackColor = new THREE.Color(0xdc7636);
  const icyFlashBackColor = new THREE.Color(0xc2e2ff);
  const backGlowCol = new THREE.Color();
  const tmpColor = new THREE.Color();

  let cottage1LitSmooth = 1.0;
  let house4LitSmooth = 1.0;
  let mistBlockedSmooth = 0.0;

  function update(dt, elapsed, state = {}) {
    const house4DoorOpen = clamp(state.house4DoorOpen || 0, 0, 1);
    const lightningFlash = clamp(state.lightningFlash || 0, 0, 1);
    const mistParting = clamp(state.mistParting || 0, 0, 1);
    const silhouetteAdvance = clamp(state.silhouetteAdvance || 0, 0, 1);
    const twistActive = Boolean(state.twistActive);
    const targetCottage1Lit = state.cottage1Lit !== undefined ? clamp(state.cottage1Lit, 0, 1) : 1.0;
    const targetHouse4Lit = state.house4Lit !== undefined ? clamp(state.house4Lit, 0, 1) : 1.0;
    const mistGateBlocked = Boolean(state.mistGateBlocked);
    const stalkerState = state.stalker || null;
    const boltVisible = Boolean(state.boltVisible);

    // Crisp smooth transitions for Act II blackout, Ending III snuff-out, and blocked mist thickening
    const litStep = Math.min(1, dt * 11.0);
    cottage1LitSmooth += (targetCottage1Lit - cottage1LitSmooth) * litStep;
    if (Math.abs(targetCottage1Lit - cottage1LitSmooth) < 0.005) cottage1LitSmooth = targetCottage1Lit;

    house4LitSmooth += (targetHouse4Lit - house4LitSmooth) * litStep;
    if (Math.abs(targetHouse4Lit - house4LitSmooth) < 0.005) house4LitSmooth = targetHouse4Lit;

    const targetBlocked = mistGateBlocked ? 1.0 : 0.0;
    mistBlockedSmooth += (targetBlocked - mistBlockedSmooth) * Math.min(1, dt * 4.5);
    if (Math.abs(targetBlocked - mistBlockedSmooth) < 0.004) mistBlockedSmooth = targetBlocked;

    // Turning waterwheel & animated spray droplets
    watermill.wheelPivot.rotation.x -= dt * 0.68;
    const spArrWheel = watermill.sprayGeom.attributes.position.array;
    for (let i = 0; i < watermill.sprayData.length; i++) {
      const d = watermill.sprayData[i];
      d.age += dt;
      if (d.age >= d.life) d.age -= d.life;
      const p = d.age / d.life;
      spArrWheel[i * 3] = d.sideX + Math.sin(elapsed * 4.0 + i) * 0.08;
      spArrWheel[i * 3 + 1] = 0.05 + d.vy * p - 1.65 * p * p;
      spArrWheel[i * 3 + 2] = 0.85 + d.vz * p;
    }
    watermill.sprayGeom.attributes.position.needsUpdate = true;

    // Gentle night wind sway on pines, silver birches & riverbank reeds
    for (let i = 0; i < vegetation.swayTrees.length; i++) {
      const t = vegetation.swayTrees[i];
      t.crown.rotation.z = Math.sin(elapsed * 1.45 + t.phase) * t.amp;
      t.crown.rotation.x = Math.cos(elapsed * 1.15 + t.phase * 0.7) * (t.amp * 0.65);
    }
    for (let i = 0; i < vegetation.reedClumps.length; i++) {
      const r = vegetation.reedClumps[i];
      r.group.rotation.z = Math.sin(elapsed * 2.2 + r.phase) * 0.095;
      r.group.rotation.x = Math.cos(elapsed * 1.7 + r.phase * 0.8) * 0.06;
    }

    // Low drifting ambient mist + smooth Act 4 mist-gate parting
    for (const m of mist.ambientPlanes) {
      m.mesh.position.x = m.baseX + Math.sin(elapsed * m.speed + m.phase) * 0.95;
      m.mesh.position.z = m.baseZ + Math.cos(elapsed * m.speed * 0.75 + m.phase) * 0.75;
      m.mat.opacity = m.baseOp * (0.85 + 0.15 * Math.sin(elapsed * 0.6 + m.phase)) * (1.0 + lightningFlash * 0.35);
    }
    const easedPart = mistParting * mistParting * (3 - 2 * mistParting);
    const blockShiftX = -1.15 * mistBlockedSmooth;
    const blockOpBoost = 1.0 + 0.48 * mistBlockedSmooth;
    for (const g of mist.gatePlanes) {
      const spread = easedPart * 4.6 * g.side;
      // Spread perpendicular to SW->NE approach along (+0.707, +0.707)
      g.mesh.position.x = g.baseX + blockShiftX + spread * Math.SQRT1_2 + Math.sin(elapsed * 0.45 + g.phase) * 0.35;
      g.mesh.position.z = g.baseZ + spread * Math.SQRT1_2 + Math.cos(elapsed * 0.38 + g.phase) * 0.35;
      g.mat.opacity = Math.min(0.88, g.baseOp * blockOpBoost * (1.0 - easedPart * 0.88) * (1.0 + lightningFlash * 0.3));
      g.mesh.visible = g.mat.opacity > 0.015;
    }

    // Animate campfire flames, flickering glow & rising sparks
    const cf = shared.campfireRig;
    if (cf) {
      const cfFlicker =
        1.0 +
        Math.sin(elapsed * 8.4) * 0.10 +
        Math.sin(elapsed * 15.2 + 0.7) * 0.06 +
        Math.sin(elapsed * 24.7 + 1.9) * 0.03;

      cf.fireLight.intensity = 7.2 * cfFlicker;
      cf.emberBedMat.emissiveIntensity = 1.7 + 0.35 * cfFlicker;
      cf.fireHaloMat.opacity = 0.68 * (0.88 + 0.14 * cfFlicker);
      cf.fireHalo.scale.set(2.3 + 0.2 * cfFlicker, 2.1 + 0.25 * cfFlicker, 1);

      for (const fl of cf.flames) {
        const pulse = 0.82 + 0.28 * Math.sin(elapsed * 12.5 + fl.phase);
        fl.mesh.scale.set(0.9 + 0.14 * pulse, pulse, 0.9 + 0.14 * pulse);
        fl.mesh.position.y = fl.baseY + (pulse - 1) * 0.12;
      }

      const spArr = cf.sparkGeom.attributes.position.array;
      for (let i = 0; i < cf.sparkData.length; i++) {
        const s = cf.sparkData[i];
        s.age += dt;
        if (s.age >= s.life) s.age -= s.life;
        const p = s.age / s.life;
        const swirl = s.angle + p * 3.2;
        const rad = s.radius * (1 + p * 1.6);
        spArr[i * 3] = Math.cos(swirl) * rad + p * 0.35;
        spArr[i * 3 + 1] = 0.22 + p * s.speedY * 2.15;
        spArr[i * 3 + 2] = Math.sin(swirl) * rad - p * 0.22;
      }
      cf.sparkGeom.attributes.position.needsUpdate = true;
    }

    // Subtle organic candle flicker on cottage windows + Act II Cottage 1 blackout + House #4 twist/snuff
    for (const wg of shared.windowGlows) {
      const litScale = wg.cottageId === 1 ? cottage1LitSmooth : (wg.isHouse4 ? house4LitSmooth : 1.0);
      const f = 1.0 + Math.sin(elapsed * 3.7 + wg.phase) * 0.05 + Math.sin(elapsed * 7.9 + wg.phase) * 0.03;
      wg.paneMat.emissiveIntensity = wg.baseEmissive * f * litScale;
      wg.paneMat.color.copy(darkPaneColor).lerp(litPaneColor, litScale);
      wg.haloMat.opacity = 0.48 * litScale;
      if (wg.isHouse4) {
        tmpColor.copy(warmAmberColor).lerp(house4CrimsonColor, twistActive ? 0.55 : 0.12);
        wg.paneMat.emissive.copy(tmpColor);
        wg.haloMat.color.copy(tmpColor);
      }
    }
    for (const wl of shared.windowLights) {
      const litScale = wl.cottageId === 1 ? cottage1LitSmooth : (wl.isHouse4 ? house4LitSmooth : 1.0);
      const f = 1.0 + Math.sin(elapsed * 3.7 + wl.phase) * 0.06;
      wl.light.intensity = wl.baseIntensity * f * litScale;
      if (wl.isHouse4) {
        tmpColor.copy(warmAmberColor).lerp(house4CrimsonColor, twistActive ? 0.48 : 0.1);
        wl.light.color.copy(tmpColor);
      }
    }

    // Rising chimney smoke wisps
    for (const em of shared.smokeEmitters) {
      for (const puff of em.puffs) {
        const p = (puff.phase + elapsed * 0.22) % 1.0;
        const driftX = Math.sin(elapsed * 0.9 + puff.driftSeed) * 0.25 + p * 1.45;
        const driftZ = Math.cos(elapsed * 0.8 + puff.driftSeed) * 0.18 - p * 0.85;
        puff.sprite.position.set(em.origin.x + driftX, em.origin.y + p * 3.1, em.origin.z + driftZ);
        const sc = 0.42 + p * 1.35;
        puff.sprite.scale.set(sc, sc, 1);
        puff.mat.opacity = Math.sin(p * Math.PI) * 0.24;
      }
    }

    // House #4 inward-hinged door & high-contrast backlit silhouette reveal (snuffs cleanly on Ending III SEALED)
    if (house4Rig) {
      const easedDoor = house4DoorOpen * house4DoorOpen * (3 - 2 * house4DoorOpen);
      house4Rig.doorPivot.rotation.y = easedDoor * 1.28;

      // Eerie amber-to-icy-lightning backlit doorway interior behind the pitch-dark silhouette
      backGlowCol.copy(eerieWarmBackColor).lerp(icyFlashBackColor, clamp(lightningFlash * 1.35, 0, 1));

      const backEmissive = easedDoor * (0.68 + lightningFlash * 2.15) * house4LitSmooth;
      house4Rig.interiorBackdropMat.emissive.copy(backGlowCol);
      house4Rig.interiorBackdropMat.emissiveIntensity = backEmissive;

      house4Rig.interiorGlowFloorMat.emissive.copy(backGlowCol);
      house4Rig.interiorGlowFloorMat.emissiveIntensity = easedDoor * (0.45 + lightningFlash * 1.65) * house4LitSmooth;

      house4Rig.interiorFlashLight.intensity = lightningFlash * 14.0 * (0.2 + 0.8 * easedDoor) * house4LitSmooth;
      house4Rig.interiorSeepLight.intensity = (easedDoor * 2.4 + lightningFlash * 1.8) * house4LitSmooth;

      // Ending I ('answered'): silhouette glides smoothly out through the open doorway toward the porch
      const easedAdv = silhouetteAdvance * silhouetteAdvance * (3 - 2 * silhouetteAdvance);
      house4Rig.silhouetteGroup.position.set(
        0.10 - easedAdv * 0.08,
        0.22 - easedAdv * 0.02,
        1.32 + easedAdv * 1.33
      );
      house4Rig.silhouetteGroup.scale.setScalar(1.0 + easedAdv * 0.12);
      house4Rig.silhouetteGroup.rotation.x = easedAdv * 0.08;

      // Subtle cold pinpoint eye reflection once door opens wide (intensifies when advancing)
      const eyeVis = smoothstep(0.45, 0.88, easedDoor) * (0.45 + 0.55 * lightningFlash) * house4LitSmooth;
      house4Rig.eyeMat.opacity = Math.max(eyeVis, easedAdv * 0.96);
    }

    // Hollow Stalker 3D hunter (manual Act II/III only — strictly hidden in ?demo=1)
    if (stalkerState && stalkerState.visible && (stalkerState.opacity ?? 1) > 0.02) {
      const sx = Number.isFinite(stalkerState.x) ? stalkerState.x : 2.4;
      const sz = Number.isFinite(stalkerState.z) ? stalkerState.z : -3.6;
      const sy = Math.max(getGroundHeight(sx, sz), WATER_LEVEL + 0.05);
      const sOp = clamp(stalkerState.opacity ?? 1, 0, 1);
      const ag = clamp(stalkerState.agitation ?? 0, 0, 1);

      stalkerRig.root.visible = true;
      stalkerRig.root.position.set(sx, sy, sz);
      if (Number.isFinite(stalkerState.yaw)) {
        stalkerRig.root.rotation.y = stalkerState.yaw;
      }

      // Eerie swaying stride & hungry forward lean as agitation rises
      const swayFreq = 2.4 + ag * 2.2;
      stalkerRig.bodyPivot.position.y = Math.sin(elapsed * swayFreq) * 0.065;
      stalkerRig.bodyPivot.rotation.z = Math.sin(elapsed * swayFreq * 0.65) * (0.055 + ag * 0.045);
      stalkerRig.bodyPivot.rotation.x = 0.05 + ag * 0.14;
      stalkerRig.headGroup.rotation.z = 0.12 + Math.sin(elapsed * 1.9) * 0.08;

      const reach = -0.15 - ag * 0.52;
      stalkerRig.leftArmPivot.rotation.x = reach + Math.sin(elapsed * swayFreq) * 0.18;
      stalkerRig.rightArmPivot.rotation.x = reach - Math.sin(elapsed * swayFreq) * 0.18;

      stalkerRig.footMist.rotation.z = elapsed * 0.55;
      stalkerRig.outerMist.rotation.z = -elapsed * 0.35;

      stalkerRig.cloakMat.opacity = 0.96 * sOp;
      stalkerRig.mantleMat.opacity = 0.94 * sOp;
      stalkerRig.eyeMat.opacity = (0.72 + 0.28 * Math.sin(elapsed * 5.2)) * sOp;
      stalkerRig.eyeHaloMat.opacity = (0.34 + ag * 0.36) * sOp;
      stalkerRig.footMistMat.opacity = 0.62 * sOp;
      stalkerRig.outerMistMat.opacity = (0.24 + ag * 0.20) * sOp;
      stalkerRig.auraLight.intensity = (1.15 + ag * 1.05) * sOp;
    } else {
      stalkerRig.root.visible = false;
      stalkerRig.auraLight.intensity = 0;
    }

    // Iron Storm-Bolt pickup prop on Waterwheel Mill bench (manual Act III only — hidden in ?demo=1)
    boltPickupRig.group.visible = boltVisible;
    if (boltVisible) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.4);
      boltPickupRig.ironBoltMat.emissiveIntensity = 0.38 + pulse * 0.36;
      boltPickupRig.glintMat.opacity = 0.42 + pulse * 0.38;
      boltPickupRig.glintSprite.scale.setScalar(0.84 + pulse * 0.28);
      boltPickupRig.glintLight.intensity = 1.25 + pulse * 0.65;
    } else {
      boltPickupRig.glintLight.intensity = 0;
    }
  }

  function getReflectionLights(lanternState = null) {
    const lights = [];
    // Slot 0: Watchman's moving amber lantern (always highest priority on river!)
    if (lanternState && lanternState.intensity > 0.08) {
      lights.push({
        x: lanternState.position.x,
        y: lanternState.position.y,
        z: lanternState.position.z,
        r: lanternState.color[0],
        g: lanternState.color[1],
        b: lanternState.color[2],
        intensity: lanternState.intensity * 1.15,
        radius: 15.0,
      });
    }
    // Prioritize active lit windows closest to the river channel (drops dark Cottage 1 / snuffed House 4!)
    const sortedWindows = shared.windowLights
      .filter((wl) => wl.light.intensity > 0.05)
      .sort((a, b) => {
        const da = Math.abs(a.worldPos.x - riverCenterX(a.worldPos.z));
        const db = Math.abs(b.worldPos.x - riverCenterX(b.worldPos.z));
        return da - db;
      });
    for (let i = 0; i < sortedWindows.length && lights.length < 7; i++) {
      const wl = sortedWindows[i];
      lights.push({
        x: wl.worldPos.x,
        y: wl.worldPos.y,
        z: wl.worldPos.z,
        r: wl.light.color.r,
        g: wl.light.color.g,
        b: wl.light.color.b,
        intensity: wl.light.intensity,
        radius: wl.riverPriority ? 13.5 : 11.5,
      });
    }
    if (shared.campfireRig && lights.length < 8) {
      lights.push({
        x: shared.campfireRig.worldPos.x,
        y: shared.campfireRig.worldPos.y,
        z: shared.campfireRig.worldPos.z,
        r: 1.0,
        g: 0.52,
        b: 0.18,
        intensity: shared.campfireRig.fireLight.intensity,
        radius: 11.0,
      });
    }
    return lights;
  }

  return {
    group,
    waterMesh,
    wheelPivot: watermill.wheelPivot,
    house4DoorPivot: house4Rig ? house4Rig.doorPivot : null,
    update,
    getReflectionLights,
  };
}
