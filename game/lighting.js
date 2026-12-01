import * as THREE from './vendor/three.module.min.js';

export const NIGHT_PALETTE = {
  skyHex: 0x112236,
  fogHex: 0x13263c,
  fogClimaxHex: 0x0c1a2c,
  moonHex: 0x7ca7d6,
  hemiSkyHex: 0x4b77a8,
  hemiGroundHex: 0x1d334b,
  rimFillHex: 0x5280b3,
  lightningHex: 0xd8ecff,
};

export function createLighting(scene, renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;
  renderer.shadowMap.enabled = true;
  // Three.js r187 recommends PCFShadowMap (PCFSoftShadowMap is deprecated)
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const baseBg = new THREE.Color(NIGHT_PALETTE.skyHex);
  const climaxBg = new THREE.Color(NIGHT_PALETTE.fogClimaxHex);
  const flashBg = new THREE.Color(0x233b56);
  const tmpBg = new THREE.Color();

  scene.background = baseBg.clone();
  const fog = new THREE.FogExp2(NIGHT_PALETTE.fogHex, 0.0155);
  scene.fog = fog;

  // Hemisphere fill keeps midnight slate-teal forms crisp and prevents pure #000000 crush
  const hemiLight = new THREE.HemisphereLight(
    NIGHT_PALETTE.hemiSkyHex,
    NIGHT_PALETTE.hemiGroundHex,
    1.18
  );
  scene.add(hemiLight);

  // Cool-blue back-rim fill sculpts roof ridges, bridge railings, and watchman silhouette
  const backRim = new THREE.DirectionalLight(NIGHT_PALETTE.rimFillHex, 0.64);
  backRim.position.set(18, 15, -20);
  scene.add(backRim);

  // Primary pale moonlight directional light with texel-snapped 2048x2048 shadow frustum
  const moonLight = new THREE.DirectionalLight(NIGHT_PALETTE.moonHex, 1.88);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);

  const shadowHalfExtent = 24;
  moonLight.shadow.camera.left = -shadowHalfExtent;
  moonLight.shadow.camera.right = shadowHalfExtent;
  moonLight.shadow.camera.top = shadowHalfExtent;
  moonLight.shadow.camera.bottom = -shadowHalfExtent;
  moonLight.shadow.camera.near = 2;
  moonLight.shadow.camera.far = 82;
  moonLight.shadow.bias = -0.0004;
  moonLight.shadow.normalBias = 0.045;
  moonLight.shadow.radius = 2.4;

  const moonOffset = new THREE.Vector3(-15, 27, 11);
  scene.add(moonLight);
  scene.add(moonLight.target);

  // Precompute orthogonal light-space basis vectors for crisp texel snapping
  const lightDir = moonOffset.clone().normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const lightRight = new THREE.Vector3().crossVectors(worldUp, lightDir).normalize();
  const lightUp = new THREE.Vector3().crossVectors(lightDir, lightRight).normalize();
  const texelSize = (shadowHalfExtent * 2) / 2048;

  // Cool-white lightning flash directional rig (#d8ecff)
  const lightningLight = new THREE.DirectionalLight(NIGHT_PALETTE.lightningHex, 0);
  lightningLight.position.set(-20, 16, 20);
  scene.add(lightningLight);
  scene.add(lightningLight.target);

  const snappedTarget = new THREE.Vector3();

  function update(_dt, _elapsed, state = {}) {
    const targetPos = state.targetPos || new THREE.Vector3(-11.2, 0.2, 5.2);
    const lightningFlash = THREE.MathUtils.clamp(state.lightningFlash || 0, 0, 1);
    const tension = THREE.MathUtils.clamp(state.tension || 0, 0, 1);
    const lanternLitFactor = state.lanternLitFactor !== undefined
      ? THREE.MathUtils.clamp(state.lanternLitFactor, 0, 1)
      : 1;

    // Snap directional shadow target to shadow-map texel grid to prevent swimming / moire
    const rx = Math.round(targetPos.dot(lightRight) / texelSize) * texelSize;
    const ry = Math.round(targetPos.dot(lightUp) / texelSize) * texelSize;
    const rz = targetPos.dot(lightDir);
    snappedTarget
      .copy(lightRight).multiplyScalar(rx)
      .addScaledVector(lightUp, ry)
      .addScaledVector(lightDir, rz);

    moonLight.target.position.copy(snappedTarget);
    moonLight.position.copy(snappedTarget).add(moonOffset);
    moonLight.target.updateMatrixWorld();

    lightningLight.target.position.copy(targetPos);
    lightningLight.position.copy(targetPos).add(new THREE.Vector3(-18, 13, 18));
    lightningLight.target.updateMatrixWorld();

    // Subtle atmosphere darkening when lantern is stowed or tension rises near House #4
    const stowDip = 1.0 - (1.0 - lanternLitFactor) * 0.28;
    const tensionDip = 1.0 - tension * 0.16;

    // High-contrast horror lightning: crisp rim highlights without washing dark shadows into flat grey
    hemiLight.intensity = (1.18 * stowDip * tensionDip) + lightningFlash * 0.42;
    moonLight.intensity = (1.88 * (0.84 + 0.16 * lanternLitFactor) * tensionDip) + lightningFlash * 0.52;
    backRim.intensity = (0.64 * stowDip) + lightningFlash * 0.58;
    lightningLight.intensity = lightningFlash * 2.65;

    renderer.toneMappingExposure =
      (1.22 - (1.0 - lanternLitFactor) * 0.14 - tension * 0.05) + lightningFlash * 0.08;

    tmpBg.copy(baseBg).lerp(climaxBg, tension * 0.78).lerp(flashBg, lightningFlash * 0.36);
    scene.background.copy(tmpBg);
    fog.color.copy(tmpBg);
    fog.density = 0.0155 + tension * 0.0046 - lightningFlash * 0.0025;
  }

  return {
    moonLight,
    hemiLight,
    backRim,
    lightningLight,
    fog,
    update,
  };
}
