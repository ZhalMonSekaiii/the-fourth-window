import * as THREE from './vendor/three.module.min.js';

function createSoftGlowTexture(innerRgba, midRgba) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.32, midRgba);
  grad.addColorStop(0.7, 'rgba(255, 118, 30, 0.14)');
  grad.addColorStop(1, 'rgba(255, 118, 30, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWatchman(scene) {
  const root = new THREE.Group();
  scene.add(root);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Materials — weathered slate-indigo wool, oiled leather, wrought iron, warm glass
  const cloakMat = new THREE.MeshStandardMaterial({
    color: 0x2d4158,
    roughness: 0.82,
    metalness: 0.06,
  });
  const mantleMat = new THREE.MeshStandardMaterial({
    color: 0x3e5672,
    roughness: 0.76,
    metalness: 0.08,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x2a211d,
    roughness: 0.72,
    metalness: 0.12,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0x9b7c46,
    roughness: 0.42,
    metalness: 0.75,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x262d36,
    roughness: 0.55,
    metalness: 0.68,
  });
  const shadowFaceMat = new THREE.MeshStandardMaterial({
    color: 0x0e151f,
    roughness: 0.95,
  });
  const scarfMat = new THREE.MeshStandardMaterial({
    color: 0x3b4859,
    roughness: 0.88,
  });

  // Legs & boots
  function makeLeg(side) {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.12, 0.52, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.068, 0.42, 8), leatherMat);
    thigh.position.y = -0.21;
    thigh.castShadow = true;
    legPivot.add(thigh);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.14, 0.22), leatherMat);
    boot.position.set(0, -0.45, 0.03);
    boot.castShadow = true;
    legPivot.add(boot);
    return legPivot;
  }

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  bodyPivot.add(leftLeg);
  bodyPivot.add(rightLeg);

  // Lower flared watchman greatcoat
  const lowerCoat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.43, 0.86, 12), cloakMat);
  lowerCoat.position.y = 0.62;
  lowerCoat.castShadow = true;
  lowerCoat.receiveShadow = true;
  bodyPivot.add(lowerCoat);

  // Upper torso coat
  const upperTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.48, 10), cloakMat);
  upperTorso.position.y = 1.18;
  upperTorso.castShadow = true;
  upperTorso.receiveShadow = true;
  bodyPivot.add(upperTorso);

  // Leather belt & brass buckle
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.265, 0.275, 0.09, 12), leatherMat);
  belt.position.y = 0.96;
  bodyPivot.add(belt);

  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.06), brassMat);
  buckle.position.set(0, 0.96, 0.26);
  bodyPivot.add(buckle);

  // Rain capelet / shoulder mantle catching moonlight rim
  const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.37, 0.34, 12), mantleMat);
  mantle.position.y = 1.28;
  mantle.castShadow = true;
  mantle.receiveShadow = true;
  bodyPivot.add(mantle);

  // High wool collar / scarf
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.055, 8, 12), scarfMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.44;
  bodyPivot.add(collar);

  // Deep sculpted hood + shadowed interior face
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.56, 0.01);
  bodyPivot.add(headGroup);

  const hoodCrown = new THREE.Mesh(new THREE.SphereGeometry(0.215, 12, 10), mantleMat);
  hoodCrown.scale.set(0.96, 1.06, 1.12);
  hoodCrown.castShadow = true;
  headGroup.add(hoodCrown);

  const hoodPeak = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.34, 8), cloakMat);
  hoodPeak.position.set(0, 0.04, -0.18);
  hoodPeak.rotation.x = -Math.PI * 0.44;
  hoodPeak.castShadow = true;
  headGroup.add(hoodPeak);

  const faceRecess = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), shadowFaceMat);
  faceRecess.position.set(0, -0.02, 0.08);
  headGroup.add(faceRecess);

  // Right arm (holds weathered walking staff/cane at side)
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.28, 1.32, 0.02);
  bodyPivot.add(rightArmPivot);

  const rightSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.082, 0.48, 8), cloakMat);
  rightSleeve.position.set(0.02, -0.22, 0.02);
  rightSleeve.rotation.z = 0.08;
  rightSleeve.castShadow = true;
  rightArmPivot.add(rightSleeve);

  const rightGlove = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 8), leatherMat);
  rightGlove.position.set(0.04, -0.46, 0.04);
  rightArmPivot.add(rightGlove);

  // Left arm holding glass-and-iron oil lantern (extended slightly forward & outward)
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.28, 1.32, 0.04);
  bodyPivot.add(leftArmPivot);

  const leftSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.084, 0.44, 8), cloakMat);
  leftSleeve.position.set(-0.04, -0.17, 0.13);
  leftSleeve.rotation.x = -0.62;
  leftSleeve.rotation.z = -0.14;
  leftSleeve.castShadow = true;
  leftArmPivot.add(leftSleeve);

  const leftGlove = new THREE.Mesh(new THREE.SphereGeometry(0.064, 8, 8), leatherMat);
  leftGlove.position.set(-0.08, -0.34, 0.28);
  leftArmPivot.add(leftGlove);

  // Ornate glass-and-iron oil lantern dangling from left glove
  const lanternPivot = new THREE.Group();
  lanternPivot.position.set(-0.08, -0.36, 0.30);
  leftArmPivot.add(lanternPivot);

  const bailRing = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.01, 6, 12), brassMat);
  bailRing.position.y = -0.02;
  lanternPivot.add(bailRing);

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.115, 0.085, 6), ironMat);
  lanternCap.position.y = -0.09;
  lanternCap.castShadow = true;
  lanternPivot.add(lanternCap);

  const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.118, 0.06, 6), ironMat);
  lanternBase.position.y = -0.35;
  lanternBase.castShadow = true;
  lanternPivot.add(lanternBase);

  // 4 wrought-iron corner struts around glass chamber
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.24, 5), ironMat);
    strut.position.set(Math.cos(a) * 0.088, -0.22, Math.sin(a) * 0.088);
    lanternPivot.add(strut);
  }

  // Glowing amber glass housing
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffd089,
    emissive: 0xff9e3b,
    emissiveIntensity: 3.2,
    roughness: 0.22,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
  });
  const glassChamber = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.072, 0.21, 6), glassMat);
  glassChamber.position.y = -0.22;
  lanternPivot.add(glassChamber);

  // Inner bright wick flame teardrop
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xfff3cf });
  const flameMesh = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.095, 6), flameMat);
  flameMesh.position.y = -0.23;
  lanternPivot.add(flameMesh);

  // Soft additive warm amber bloom halo sprite around lantern
  const haloTex = createSoftGlowTexture('rgba(255, 232, 175, 0.88)', 'rgba(255, 158, 59, 0.42)');
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.82,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.position.set(0, -0.22, 0);
  haloSprite.scale.set(1.45, 1.45, 1);
  lanternPivot.add(haloSprite);

  // Primary warm amber PointLight + lower wet-ground warm bounce fill
  const lanternLight = new THREE.PointLight(0xff9b38, 7.6, 17.5, 1.42);
  lanternLight.position.set(0, -0.22, 0);
  lanternPivot.add(lanternLight);

  const groundBounceLight = new THREE.PointLight(0xff7d26, 2.35, 8.8, 1.65);
  groundBounceLight.position.set(0, -0.58, 0.12);
  lanternPivot.add(groundBounceLight);

  // Floating warm ember particles trailing from lantern in world space
  const EMBER_COUNT = 18;
  const emberPositions = new Float32Array(EMBER_COUNT * 3);
  const emberData = [];
  for (let i = 0; i < EMBER_COUNT; i++) {
    emberData.push({
      age: (i / EMBER_COUNT) * 1.4,
      life: 0.9 + (i % 5) * 0.18,
      vx: ((i * 37 % 11) / 11 - 0.5) * 0.22,
      vy: 0.45 + ((i * 23 % 9) / 9) * 0.35,
      vz: ((i * 53 % 11) / 11 - 0.5) * 0.22,
      x: 0,
      y: -10,
      z: 0,
    });
  }
  const emberGeom = new THREE.BufferGeometry();
  emberGeom.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
  const emberMat = new THREE.PointsMaterial({
    color: 0xffb34e,
    size: 0.085,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const emberPoints = new THREE.Points(emberGeom, emberMat);
  emberPoints.frustumCulled = false;
  scene.add(emberPoints);

  // Animation state
  let lanternEquipped = true;
  let lanternBlend = 1.0; // 1 = lit & raised, 0 = stowed under cloak
  let lanternDying = 0.0; // 0 = healthy, 1 = extinguished
  let lanternOil = 1.0; // 1 = full oil (default for ?demo=1), < 0.25 dims toward emergency ember
  let walkPhase = 0.0;
  let currentSpeed = 0.0;
  let currentIntensity = 5.4;
  const lanternWorldPos = new THREE.Vector3();

  function setPose({ x, y, z, yaw, speed = 0 }) {
    root.position.set(x, y, z);
    if (yaw !== undefined) root.rotation.y = yaw;
    currentSpeed = speed;
  }

  function setLanternEquipped(equipped) {
    lanternEquipped = Boolean(equipped);
  }

  function setLanternDying(progress) {
    lanternDying = THREE.MathUtils.clamp(progress, 0, 1);
  }

  function setLanternOil(oil01) {
    lanternOil = THREE.MathUtils.clamp(Number.isFinite(oil01) ? oil01 : 1.0, 0, 1);
  }

  function update(dt, elapsed) {
    // Smooth stow/equip transition (~0.32s)
    const targetBlend = lanternEquipped ? 1.0 : 0.0;
    const blendStep = Math.min(1, dt * 6.2);
    lanternBlend += (targetBlend - lanternBlend) * blendStep;
    if (Math.abs(targetBlend - lanternBlend) < 0.002) lanternBlend = targetBlend;

    // Ease-out curve for crisp arm & lantern motion
    const easedBlend = lanternBlend * lanternBlend * (3 - 2 * lanternBlend);

    // Walk cycle stride, body bob, cloak sway, and arm swing
    const moveFactor = THREE.MathUtils.clamp(currentSpeed / 3.2, 0, 1.2);
    walkPhase += dt * (2.6 + moveFactor * 6.8);
    const stride = Math.sin(walkPhase) * moveFactor;
    const bob = Math.abs(Math.sin(walkPhase)) * 0.055 * moveFactor;
    const idleBreath = Math.sin(elapsed * 1.9) * 0.012;

    bodyPivot.position.y = bob + idleBreath;
    bodyPivot.rotation.z = Math.sin(walkPhase) * 0.03 * moveFactor;
    bodyPivot.rotation.x = 0.05 * moveFactor;

    leftLeg.rotation.x = stride * 0.52;
    rightLeg.rotation.x = -stride * 0.52;
    rightArmPivot.rotation.x = stride * 0.42;

    // Left lantern arm lowers & tucks neatly when stowed, extends forward when lit
    const raisedArmX = -0.14 - stride * 0.14;
    const stowedArmX = 0.56 + stride * 0.25;
    leftArmPivot.rotation.x = THREE.MathUtils.lerp(stowedArmX, raisedArmX, easedBlend);
    leftArmPivot.rotation.z = THREE.MathUtils.lerp(0.24, -0.06, easedBlend);

    // Natural lantern pendulum swing counter to stride
    lanternPivot.rotation.x = -leftArmPivot.rotation.x * 0.72 + Math.cos(walkPhase) * 0.11 * moveFactor;
    lanternPivot.rotation.z = -Math.sin(walkPhase) * 0.09 * moveFactor + Math.sin(elapsed * 2.1) * 0.03;
    const visScale = THREE.MathUtils.lerp(0.22, 1.0, easedBlend);
    lanternPivot.scale.setScalar(visScale);
    lanternPivot.visible = easedBlend > 0.03;

    // Multi-harmonic organic oil flame flicker
    const flicker =
      1.0 +
      Math.sin(elapsed * 7.3) * 0.075 +
      Math.sin(elapsed * 13.7 + 1.1) * 0.045 +
      Math.sin(elapsed * 23.1 + 2.4) * 0.025;

    // Dying sputter & fade curve for Act 5 finale
    let dyingFactor = 1.0;
    if (lanternDying > 0) {
      if (lanternDying < 0.72) {
        const u = lanternDying / 0.72;
        const sputter =
          0.5 + 0.5 * Math.sin(elapsed * 29.0 + Math.sin(elapsed * 11.0) * 3.0);
        const deepDrop = Math.sin(elapsed * 43.0) > 0.55 ? 0.16 : 1.0;
        dyingFactor = THREE.MathUtils.clamp((1.0 - u * 0.65) * (0.35 + 0.65 * sputter) * deepDrop, 0.06, 1.15);
      } else {
        const u = (lanternDying - 0.72) / 0.28;
        dyingFactor = Math.max(0, Math.pow(1.0 - u, 2.2) * 0.42);
      }
    }

    // Low-oil dimming & tighter anxious flicker below 25% oil (1.0 when full — ?demo=1 untouched)
    let oilFactor = 1.0;
    let oilFlicker = flicker;
    if (lanternOil < 0.25) {
      const lowU = THREE.MathUtils.clamp(lanternOil / 0.25, 0, 1);
      const lowSmooth = lowU * lowU * (3 - 2 * lowU);
      oilFactor = THREE.MathUtils.lerp(0.22, 1.0, lowSmooth);
      const lowStress = 1.0 - lowU;
      const tightJitter =
        Math.sin(elapsed * 27.5) * 0.14 +
        Math.sin(elapsed * 41.3 + 0.8) * 0.09;
      oilFlicker = Math.max(0.45, flicker + tightJitter * lowStress);
    }

    const totalLit = easedBlend * dyingFactor * oilFactor;
    currentIntensity = 7.6 * oilFlicker * totalLit;
    lanternLight.intensity = currentIntensity;
    groundBounceLight.intensity = 2.35 * oilFlicker * totalLit;

    glassMat.emissiveIntensity = 3.5 * oilFlicker * totalLit;
    glassMat.color.setHex(totalLit > 0.05 ? 0xffd089 : 0x3b4856);
    flameMesh.visible = totalLit > 0.04;
    flameMesh.scale.set(
      0.85 + 0.18 * oilFlicker,
      (0.8 + 0.28 * oilFlicker) * Math.max(0.2, totalLit),
      0.85 + 0.18 * oilFlicker
    );
    haloMat.opacity = 0.86 * totalLit * (0.9 + 0.12 * oilFlicker);
    haloSprite.scale.setScalar((1.62 + 0.18 * oilFlicker) * (0.72 + 0.28 * oilFactor));

    // Update world position for reflection lights & ember spawning
    root.updateMatrixWorld(true);
    glassChamber.getWorldPosition(lanternWorldPos);

    // Update rising lantern embers
    emberMat.opacity = 0.82 * totalLit;
    const posArr = emberGeom.attributes.position.array;
    for (let i = 0; i < EMBER_COUNT; i++) {
      const e = emberData[i];
      e.age += dt;
      if (e.age >= e.life) {
        e.age = 0;
        e.x = lanternWorldPos.x + (Math.sin(elapsed * 19.3 + i * 3.1) * 0.09);
        e.y = lanternWorldPos.y + 0.08;
        e.z = lanternWorldPos.z + (Math.cos(elapsed * 17.1 + i * 2.7) * 0.09);
      } else {
        e.x += (e.vx + Math.sin(elapsed * 2.8 + i) * 0.12) * dt;
        e.y += e.vy * dt;
        e.z += (e.vz - 0.14) * dt;
      }
      if (totalLit < 0.05) {
        posArr[i * 3] = 0;
        posArr[i * 3 + 1] = -20;
        posArr[i * 3 + 2] = 0;
      } else {
        posArr[i * 3] = e.x;
        posArr[i * 3 + 1] = e.y;
        posArr[i * 3 + 2] = e.z;
      }
    }
    emberGeom.attributes.position.needsUpdate = true;
  }

  function getLanternState() {
    const lowScale = lanternOil < 0.25
      ? THREE.MathUtils.lerp(0.22, 1.0, THREE.MathUtils.clamp(lanternOil / 0.25, 0, 1))
      : 1.0;
    return {
      position: lanternWorldPos.clone(),
      intensity: currentIntensity,
      color: [1.0, 0.61, 0.22],
      equipped: lanternEquipped,
      blend: lanternBlend * (1.0 - lanternDying) * lowScale,
      oil: lanternOil,
    };
  }

  return {
    group: root,
    setPose,
    setLanternEquipped,
    setLanternDying,
    setLanternOil,
    update,
    getLanternState,
  };
}
