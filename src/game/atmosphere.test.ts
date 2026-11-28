import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  DEFAULT_RENDER_DISTANCE,
  HUD_THROTTLE_MS,
  MAX_RENDER_DISTANCE,
  MAX_WIND_SHIELD,
  MIN_RENDER_DISTANCE,
  NEAR_TREE_SHADOW_DIST,
  PERF_STATS_INTERVAL_MS,
  RESOURCE_REBUILD_MOVE_DIST,
  SKY_DOME_RADIUS,
  WIND_PHASE_WRAP,
  clampRenderDistance,
  computeBlizzardStrength,
  computeBreathColdStrength,
  computeCinematicSunDirection,
  computeEmberPulse,
  computeFirstPersonHandMotion,
  computeFrostIntensity,
  computeHearthFlicker,
  computeHearthLightState,
  computeHearthVisualParams,
  computeHeightFogParams,
  computeHypothermiaTremor,
  computeRenderDistanceParams,
  computeToneMappingExposure,
  computeWeatherFogDensity,
  computeWindAudioVolume,
  computeWindChillDrain,
  computeWindShaderStrength,
  computeWorldLowpassCutoffHz,
  createInitialWeatherCursor,
  createInitialWeatherState,
  createWindSmootherState,
  getHearthParticleBudget,
  getRenderQualityConfig,
  shouldRebuildResourceInstances,
  snapDirectionalShadowTarget,
  stepWeatherState,
  stepWindSmoother,
} from './atmosphere';
import { ensureGeometryBVH, raycastBVHFirstHit } from './bvh';
import { createGraniteClusterGeo, createMergedPineTreeGeo, createMergedPineTreeMat } from './models';
import { createSharedWinterShaderUniforms } from './winterShaders';
import {
  CRAFT_RECIPES,
  HEARTH_EXCLUSION_RADIUS,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  ITEMS,
  PLAYER_SKINS,
  WATER_BODIES,
  getHotbarKeyLabel,
  groundHeightAt,
  isInsideStructureExclusion,
  isValidPlayerSkinId,
  resolvePlayerSkin,
  stepPlayerMovement,
  waterDepthAt,
} from '../shared/gameTypes';

test('hearth particle budgets respect strict Low (<=25) and Medium (45..60) caps', () => {
  const low = getHearthParticleBudget('low');
  const med = getHearthParticleBudget('medium');
  const high = getHearthParticleBudget('high');

  assert.ok(low.total <= 25, `low budget ${low.total} must be <= 25`);
  assert.ok(low.coreFlames > 0 && low.outerFlames > 0 && low.sparks > 0 && low.smoke > 0 && low.steam > 0);
  assert.ok(med.total >= 45 && med.total <= 60, `medium budget ${med.total} must be within 45..60`);
  assert.ok(high.total >= med.total && high.total <= 72);
  assert.equal(low.total, low.coreFlames + low.outerFlames + low.sparks + low.smoke + low.steam);
  assert.equal(med.total, med.coreFlames + med.outerFlames + med.sparks + med.smoke + med.steam);
});

test('render quality presets and render distance slider keep sky dome strictly inside camera.far', () => {
  const low = getRenderQualityConfig('low');
  const med = getRenderQualityConfig('medium');
  const high = getRenderQualityConfig('high');

  assert.equal(low.dprCap, 1.0);
  assert.equal(med.dprCap, 1.15);
  assert.equal(high.dprCap, 1.25);
  assert.equal(low.shadowMapSize, 512);
  assert.equal(med.shadowMapSize, 1024);
  assert.equal(high.shadowMapSize, 1536);
  assert.equal(med.shadowFrustumHalf, 42);
  assert.equal(high.shadowFrustumHalf, 42);
  assert.ok(low.shadowFrustumHalf >= 28 && low.shadowFrustumHalf <= 42);

  assert.equal(clampRenderDistance(10), MIN_RENDER_DISTANCE);
  assert.equal(clampRenderDistance(500), MAX_RENDER_DISTANCE);
  assert.equal(clampRenderDistance(Number.NaN), DEFAULT_RENDER_DISTANCE);

  for (const dist of [40, 65, 85, 120, 160]) {
    for (const q of ['low', 'medium', 'high'] as const) {
      const p = computeRenderDistanceParams(dist, q);
      const effectiveSkyRadius = SKY_DOME_RADIUS * p.skyScale;
      assert.ok(
        effectiveSkyRadius < p.cameraFar - 6,
        `sky radius (${effectiveSkyRadius}) must stay strictly smaller than cameraFar (${p.cameraFar}) at dist=${dist}`
      );
      assert.ok(p.fogNear < p.fogFar && p.fogFar <= p.cameraFar);
      assert.ok(p.fogDensity > 0 && p.fogDensity < 0.08, `fogDensity ${p.fogDensity} must be positive and bounded`);
      assert.ok(p.resourceCullDist > 0 && p.detailCullDist > 0);
    }
  }

  const nearDist = computeRenderDistanceParams(40, 'medium');
  const farDist = computeRenderDistanceParams(160, 'medium');
  assert.ok(farDist.fogDensity < nearDist.fogDensity, 'FogExp2 density must decrease with larger render distance');

  assert.ok(HUD_THROTTLE_MS >= 200 && HUD_THROTTLE_MS <= 250, 'HUD throttle must be 4-5 Hz');
});

test('hotbar supports 10 slots (keys 1-9, 0) and 18 backpack slots (28 total)', () => {
  assert.equal(HOTBAR_SIZE, 10);
  assert.equal(INVENTORY_SIZE, 28);
  assert.deepEqual(
    Array.from({ length: HOTBAR_SIZE }, (_, i) => getHotbarKeyLabel(i)),
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
  );
});

test('player skins (4 anime VRM + 9 classic skins) validate and resolve cleanly', () => {
  assert.equal(PLAYER_SKINS.length, 13);
  const vrmSkins = PLAYER_SKINS.filter((s) => Boolean(s.vrmUrl));
  const classicFemales = PLAYER_SKINS.filter((s) => s.gender === 'female' && !s.vrmUrl);
  const males = PLAYER_SKINS.filter((s) => s.gender === 'male');
  assert.equal(vrmSkins.length, 4);
  assert.equal(classicFemales.length, 4);
  assert.equal(males.length, 5);

  const femaleNames = classicFemales.map((s) => s.name);
  assert.deepEqual(femaleNames, ['Валькірія', 'Снігурка', 'Аврора', 'Лісова відьма']);

  for (const skin of [...vrmSkins, ...classicFemales]) {
    assert.ok(skin.hairColor && skin.hairColor.startsWith('#'));
    assert.ok(skin.hairStyle === 'ponytail' || skin.hairStyle === 'braid');
    assert.equal(isValidPlayerSkinId(skin.id), true);
    assert.equal(resolvePlayerSkin(skin.id, 0).id, skin.id);
  }

  assert.equal(isValidPlayerSkinId('invalid_skin'), false);
  assert.equal(resolvePlayerSkin(undefined, 2).id, vrmSkins[2].id);
  assert.equal(resolvePlayerSkin('unknown', 0).id, vrmSkins[0].id);
});

test('structure exclusion zones protect hearth (10m) and leave outer forest open', () => {
  assert.equal(HEARTH_EXCLUSION_RADIUS, 10);
  assert.equal(isInsideStructureExclusion(0, 0), true);
  assert.equal(isInsideStructureExclusion(9.5, 0), true);
  assert.equal(isInsideStructureExclusion(12.0, 0), false);
});

test('computeWindShaderStrength keeps visible organic daytime breeze sway and scales strongly in blizzards', () => {
  let clearMin = Infinity;
  let clearMax = -Infinity;
  for (let t = 0; t < 16; t += 0.35) {
    const s = computeWindShaderStrength(0.16, 0, t);
    clearMin = Math.min(clearMin, s);
    clearMax = Math.max(clearMax, s);
  }
  assert.ok(clearMin >= 0.32 && clearMax <= 0.65, `expected gentle daytime sway ~0.35..0.60, got ${clearMin}..${clearMax}`);
  assert.ok(clearMax - clearMin > 0.05, 'daytime breeze should gently ebb and flow over time');

  const blizzardStrength = computeWindShaderStrength(0.96, 1.0, 2.0);
  assert.ok(blizzardStrength >= 1.8, `blizzard wind shader strength must be strong (>=1.8), got ${blizzardStrength}`);
});

test('stepWindSmoother accumulates continuous phase without snapping and builds crisp stylized spruce & granite cluster meshes', () => {
  const ws = createWindSmootherState(0.16, 1, 0);
  const dt = 1 / 60;
  let prevPhase = ws.windPhase;
  // Sudden server wind spike from calm (0.16) to blizzard (0.96) & 90-deg direction shift
  for (let i = 0; i < 90; i++) {
    stepWindSmoother(ws, 0.96, 1.9, 0, 1, dt);
    const stepDelta = (ws.windPhase - prevPhase + WIND_PHASE_WRAP) % WIND_PHASE_WRAP;
    assert.ok(
      stepDelta > 0 && stepDelta < 0.08,
      `windPhase must advance smoothly without jumps on frame ${i}, got delta=${stepDelta}`
    );
    const dirLen = Math.hypot(ws.windDirX, ws.windDirZ);
    assert.ok(Math.abs(dirLen - 1) < 1e-5, 'smoothed wind direction must remain unit length');
    prevPhase = ws.windPhase;
  }
  // After 1.5s of exponential damping (rate 2.5), strength & direction should converge cleanly
  assert.ok(ws.windStrength > 1.75 && ws.windStrength <= 1.91);
  assert.ok(ws.windDirZ > 0.95);

  // Verify phase wraps cleanly modulo 628.3185
  ws.windPhase = WIND_PHASE_WRAP - 0.01;
  stepWindSmoother(ws, 0.5, 1.0, 0, 1, 0.05);
  assert.ok(ws.windPhase >= 0 && ws.windPhase < WIND_PHASE_WRAP);

  // Verify crisp stylized flat-shaded spruce material with pine-needle map & roughnessMap
  const shaders = createSharedWinterShaderUniforms();
  const stubFoliageMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const stubFoliageRoughnessMap = new THREE.DataTexture(new Uint8Array([230, 230, 230, 255]), 1, 1);
  const mat = createMergedPineTreeMat(
    { foliageMap: stubFoliageMap, foliageRoughnessMap: stubFoliageRoughnessMap } as never,
    shaders.wind,
    0.24,
    shaders.heightFog
  );
  assert.equal(mat.flatShading, true, 'spruce material must use flatShading: true for crisp stylized boughs');
  assert.equal(mat.map, stubFoliageMap, 'spruce material must bind pine-needle foliageMap');
  assert.equal(mat.roughnessMap, stubFoliageRoughnessMap, 'spruce material must bind foliageRoughnessMap');

  const geo = createMergedPineTreeGeo(1.0);
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  assert.ok(
    norm.count > 400 && norm.count < 2500,
    `spruce geometry should have compact stylized 7-8 seg tier budget, got ${norm.count} vertices`
  );
  assert.ok(uv && uv.count === norm.count, 'spruce geometry must have matching UVs for foliage texture');
  for (let i = 0; i < Math.min(200, norm.count); i++) {
    const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
    assert.ok(Math.abs(nLen - 1) < 0.02, `vertex normal ${i} must be unit length, got ${nLen}`);
  }

  // Verify multi-rock granite cluster geometry (3 overlapping fractured boulders)
  const clusterGeo = createGraniteClusterGeo(2.3, 3);
  const cPos = clusterGeo.attributes.position as THREE.BufferAttribute;
  const cNorm = clusterGeo.attributes.normal as THREE.BufferAttribute;
  const cUv = clusterGeo.attributes.uv as THREE.BufferAttribute;
  const cColor = clusterGeo.attributes.color as THREE.BufferAttribute;
  assert.ok(cPos && cPos.count >= 400, `3-rock granite cluster should have >=400 vertices, got ${cPos?.count}`);
  assert.ok(cNorm && cUv && cColor, 'granite cluster must include normal, triplanar uv, and vertex color attributes');
  for (let i = 0; i < Math.min(120, cNorm.count); i++) {
    const nLen = Math.hypot(cNorm.getX(i), cNorm.getY(i), cNorm.getZ(i));
    assert.ok(Math.abs(nLen - 1) < 0.02, `granite cluster normal ${i} must be unit length, got ${nLen}`);
  }

  clusterGeo.dispose();
  geo.dispose();
  mat.dispose();
  stubFoliageMap.dispose();
  stubFoliageRoughnessMap.dispose();
});

test('winter lakes sit outside structure exclusion zones and slow wading players', () => {
  assert.ok(WATER_BODIES.length >= 2);
  for (const lake of WATER_BODIES) {
    assert.equal(isInsideStructureExclusion(lake.x, lake.z), false);
    assert.ok(waterDepthAt(lake.x, lake.z) > 0.5, `lake ${lake.id} center must have water depth`);
    assert.ok(
      groundHeightAt(lake.x, lake.z) < lake.waterY,
      `lake ${lake.id} terrain floor must be below waterY`
    );
  }

  const lake = WATER_BODIES[0];
  const dryMove = stepPlayerMovement(12, 0, 1, 0, false, 100, 1, [], []);
  const wetMove = stepPlayerMovement(lake.x, lake.z, 1, 0, false, 100, 1, [], []);
  assert.ok(
    wetMove.vx < dryMove.vx * 0.7,
    `water movement speed (${wetMove.vx}) must be noticeably slower than dry land (${dryMove.vx})`
  );
});

test('hearth flicker and ember pulse stay smooth, positive, and bounded', () => {
  for (let t = 0; t < 20; t += 0.13) {
    const f = computeHearthFlicker(t);
    assert.ok(Number.isFinite(f) && f >= 0.75 && f <= 1.25, `unexpected flicker ${f}`);
    const eLow = computeEmberPulse(t, 0.1);
    const eFull = computeEmberPulse(t, 1.0);
    assert.ok(Number.isFinite(eLow) && eLow > 0);
    assert.ok(eFull > eLow, 'full fuel embers must glow brighter than low fuel');
  }
});

test('frost intensity increases smoothly far from hearth, in blizzards, and strongly in icy water', () => {
  const warmAtCamp = computeFrostIntensity({
    distToHearth: 2,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: false,
    hasTorch: false,
    isGameOver: false,
  });
  assert.equal(warmAtCamp, 0);

  const inIcyWater = computeFrostIntensity({
    distToHearth: 2,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: false,
    hasTorch: false,
    isGameOver: false,
    inWater: true,
  });
  assert.ok(inIcyWater >= 0.75, `icy water must strongly boost frost vignette, got ${inIcyWater}`);

  const farDay = computeFrostIntensity({
    distToHearth: 28,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: false,
    hasTorch: false,
    isGameOver: false,
  });
  const farNight = computeFrostIntensity({
    distToHearth: 28,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: true,
    hasTorch: false,
    isGameOver: false,
  });
  assert.ok(farDay > 0.2 && farDay < 0.6);
  assert.ok(farNight > farDay && farNight <= 1);

  const blizzardExposed = computeFrostIntensity({
    distToHearth: 16,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: false,
    hasTorch: false,
    isGameOver: false,
    blizzardStrength: 1,
    windShield: 0,
  });
  const blizzardSheltered = computeFrostIntensity({
    distToHearth: 16,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: false,
    hasTorch: false,
    isGameOver: false,
    blizzardStrength: 1,
    windShield: MAX_WIND_SHIELD,
  });
  assert.ok(
    blizzardSheltered < blizzardExposed * 0.55,
    `wind shelter must visibly cut blizzard frost (${blizzardSheltered} vs ${blizzardExposed})`
  );
});

test('first-person hand breathing and walking sway stay smooth and bounded', () => {
  const out = { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0 };
  const idleA = { ...computeFirstPersonHandMotion(0.0, 0, 0, 0, out) };
  const idleB = { ...computeFirstPersonHandMotion(0.8, 0, 0, 0, out) };
  assert.notEqual(idleA.posY, idleB.posY, 'idle breathing should move hand vertically');
  assert.ok(Math.abs(idleB.posY) < 0.02);

  const walk = { ...computeFirstPersonHandMotion(0.8, 1.2, 1, 0, out) };
  const sprint = { ...computeFirstPersonHandMotion(0.8, 1.2, 1, 1, out) };
  assert.ok(Math.abs(walk.posY) > Math.abs(idleB.posY));
  assert.ok(Math.abs(sprint.rotZ) >= Math.abs(walk.rotZ));
});

test('resource InstancedMesh rebuilds only on resource mutations, wobble, or >= 6-8m movement', () => {
  assert.ok(RESOURCE_REBUILD_MOVE_DIST >= 6 && RESOURCE_REBUILD_MOVE_DIST <= 8);
  assert.equal(NEAR_TREE_SHADOW_DIST, 46);
  assert.ok(PERF_STATS_INTERVAL_MS >= 330 && PERF_STATS_INTERVAL_MS <= 500);

  const base = {
    resourcesChanged: false,
    shadowsChanged: false,
    qualityChanged: false,
    renderDistChanged: false,
    hasActiveWobble: false,
    playerX: 10,
    playerZ: 10,
    lastRebuildX: 10,
    lastRebuildZ: 10,
  };

  assert.equal(shouldRebuildResourceInstances(base), false);
  // Small movement (< 7m) must NOT trigger GPU buffer rebuild
  assert.equal(
    shouldRebuildResourceInstances({ ...base, playerX: 14.5, playerZ: 13.0 }),
    false
  );
  // Displacement >= 7m triggers rebuild
  assert.equal(
    shouldRebuildResourceInstances({ ...base, playerX: 17.2, playerZ: 10 }),
    true
  );
  // Resource chop/harvest/respawn or wobble triggers rebuild immediately
  assert.equal(shouldRebuildResourceInstances({ ...base, resourcesChanged: true }), true);
  assert.equal(shouldRebuildResourceInstances({ ...base, hasActiveWobble: true }), true);

  // Zero-alloc out parameter reuses exact reference
  const out = computeRenderDistanceParams(85, 'medium');
  const reused = computeRenderDistanceParams(120, 'high', out);
  assert.equal(reused, out);
  assert.equal(out.renderDistance, 120);
});

test('three-mesh-bvh compiles boundsTree and accelerates first-hit raycast on 3-tier pine geometry', () => {
  const geo = createMergedPineTreeGeo(1.0);
  const built = ensureGeometryBVH(geo);
  assert.equal(built, true);
  assert.ok(geo.boundsTree, 'BVH boundsTree must be attached to geometry');

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.updateMatrixWorld(true);

  const raycaster = new THREE.Raycaster();
  const hits: THREE.Intersection[] = [];
  const hit = raycastBVHFirstHit(
    raycaster,
    new THREE.Vector3(0, 2.0, 5.0),
    new THREE.Vector3(0, 0, -1),
    0.1,
    10.0,
    mesh,
    hits
  );
  assert.ok(hit, 'ray aimed directly at pine tree trunk/foliage must register a BVH hit');
  assert.ok(hit.distance > 0 && hit.distance < 5.0);

  const miss = raycastBVHFirstHit(
    raycaster,
    new THREE.Vector3(12, 2.0, 5.0),
    new THREE.Vector3(0, 0, -1),
    0.1,
    10.0,
    mesh,
    hits
  );
  assert.equal(miss, null);

  geo.disposeBoundsTree();
  geo.dispose();
  mat.dispose();
});

test('hearth visuals scale smoothly with fuel level and flare strongly when stoked', () => {
  const lowCoals = computeHearthVisualParams(0.05, 0, 8);
  const fullFire = computeHearthVisualParams(0.9, 0, 18);
  const stoked = computeHearthVisualParams(0.9, 1.0, 18);

  assert.ok(lowCoals.flameHeightScale < 0.35, 'nearly empty hearth must drop to smoldering embers');
  assert.ok(fullFire.flameHeightScale > lowCoals.flameHeightScale * 2.5);
  assert.ok(fullFire.lightIntensityBase > lowCoals.lightIntensityBase * 3);
  assert.ok(fullFire.lightRadius > lowCoals.lightRadius);

  assert.ok(stoked.flameHeightScale > fullFire.flameHeightScale, 'stoke flare lifts flames higher');
  assert.ok(stoked.lightIntensityBase > fullFire.lightIntensityBase, 'stoke flare brightens firelight');
  assert.ok(stoked.sparkIntervalSec < fullFire.sparkIntervalSec, 'stoke flare speeds up spark spawns');
});

test('cold breath vapor and warmth buff from campfire cooking behave consistently', () => {
  const warmCampBreath = computeBreathColdStrength(2, 90, false, 0);
  const coldForestBreath = computeBreathColdStrength(24, 90, false, 0);
  const coldNightBreath = computeBreathColdStrength(24, 20, true, 0);
  const warmedNightBreath = computeBreathColdStrength(24, 20, true, 45);

  assert.ok(coldForestBreath > warmCampBreath, 'breath mist is denser away from fire');
  assert.ok(coldNightBreath > coldForestBreath, 'night cold intensifies breath vapor');
  assert.ok(warmedNightBreath < coldNightBreath, 'hot food warmth buff softens cold breath');

  const unbuffedFrost = computeFrostIntensity({
    distToHearth: 28,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: true,
    hasTorch: false,
    isGameOver: false,
    warmthLeft: 0,
  });
  const buffedFrost = computeFrostIntensity({
    distToHearth: 28,
    safeRadius: 14,
    hearthFuel: 85,
    isNight: true,
    hasTorch: false,
    isGameOver: false,
    warmthLeft: 45,
  });
  assert.ok(
    buffedFrost < unbuffedFrost * 0.6,
    `warmth buff must visibly reduce frost vignette (${buffedFrost} vs ${unbuffedFrost})`
  );
});

test('Carpathian weather state machine transitions through CLEAR -> BLIZZARD, drops -15°C, thickens fog, and responds to windShield', () => {
  const weather = createInitialWeatherState(0.5);
  const cursor = createInitialWeatherCursor();
  const clearTemp = weather.temperatureC;

  // Advance deterministically (rng=0.1 keeps forward momentum CLEAR -> OVERCAST -> SNOWFALL -> BLIZZARD)
  let reachedBlizzard = false;
  for (let s = 0; s < 320; s++) {
    stepWeatherState(weather, cursor, 1.0, false, () => 0.1);
    if (weather.current === 'BLIZZARD') {
      reachedBlizzard = true;
      break;
    }
  }
  assert.equal(reachedBlizzard, true, 'weather state machine must escalate to BLIZZARD');
  // Hold a few seconds inside BLIZZARD so temperature & wind converge
  for (let s = 0; s < 8; s++) {
    stepWeatherState(weather, cursor, 1.0, false, () => 0.1);
  }
  assert.ok(
    weather.temperatureC <= clearTemp - 14.2,
    `blizzard must drop ambient temp by ~15°C (clear=${clearTemp}, blizzard=${weather.temperatureC})`
  );
  assert.ok(computeBlizzardStrength(weather) > 0.95);
  assert.ok(weather.windSpeed > 0.85);

  const clearFog = computeWeatherFogDensity(0.022, createInitialWeatherState(), 0, 0, 0);
  const blizzardFog = computeWeatherFogDensity(0.022, weather, 0, 0, 0);
  assert.ok(blizzardFog > clearFog * 2.4, 'blizzard must drastically thicken FogExp2 density');

  const exposedDrain = computeWindChillDrain(-20, 0.96, 0, false, false);
  const shelteredDrain = computeWindChillDrain(-20, 0.96, MAX_WIND_SHIELD, false, false);
  const nearFireDrain = computeWindChillDrain(-20, 0.96, 0, false, true);
  assert.ok(exposedDrain > 0.5);
  assert.ok(shelteredDrain < exposedDrain * 0.55, 'windShield=0.85 must strongly reduce wind-chill drain');
  assert.equal(nearFireDrain, 0);

  const clearCutoff = computeWorldLowpassCutoffHz(0, -5, 0);
  const blizzardCutoff = computeWorldLowpassCutoffHz(1, -20, 0.8);
  assert.equal(clearCutoff, 20000);
  assert.ok(blizzardCutoff >= 750 && blizzardCutoff <= 1050, `expected ~750-1050 Hz, got ${blizzardCutoff}`);

  const windOpen = computeWindAudioVolume(1.0, 0);
  const windShelter = computeWindAudioVolume(1.0, MAX_WIND_SHIELD);
  assert.ok(windShelter < windOpen * 0.45);
});

test('Stage 1 items and recipes include flint, meat, flare, and trap_kit with no dungeon_key', () => {
  assert.ok('flint' in ITEMS);
  assert.ok('meat' in ITEMS);
  assert.ok('flare' in ITEMS);
  assert.ok('trap_kit' in ITEMS);
  assert.equal('dungeon_key' in ITEMS, false);
  assert.ok(CRAFT_RECIPES.some((r) => r.outputItemId === 'flare'));
  assert.ok(CRAFT_RECIPES.some((r) => r.outputItemId === 'trap_kit'));
  assert.ok((ITEMS.meat.healHunger ?? 0) > 0);
});

test('Stage 2 hearth light state, AgX exposure, and low-angle sun direction stay within cinematic bounds', () => {
  const lightOut = { flicker: 1, offsetX: 0, offsetY: 0, offsetZ: 0, colorBlend: 0.5 };
  let minBlend = 1;
  let maxBlend = 0;
  for (let t = 0; t < 12; t += 0.11) {
    const res = computeHearthLightState(t, lightOut);
    assert.equal(res, lightOut, 'computeHearthLightState must reuse out object');
    assert.ok(res.flicker >= 0.78 && res.flicker <= 1.2, `flicker out of range: ${res.flicker}`);
    assert.ok(Math.abs(res.offsetX) <= 0.065 && Math.abs(res.offsetY) <= 0.05 && Math.abs(res.offsetZ) <= 0.065);
    assert.ok(res.colorBlend >= 0 && res.colorBlend <= 1);
    minBlend = Math.min(minBlend, res.colorBlend);
    maxBlend = Math.max(maxBlend, res.colorBlend);
  }
  assert.ok(maxBlend - minBlend > 0.35, 'firelight colorBlend must visibly oscillate between deep ember and bright orange');

  assert.equal(Number(computeToneMappingExposure(0, 0, 0).toFixed(2)), 1.1);
  assert.equal(Number(computeToneMappingExposure(1, 0, 0).toFixed(2)), 0.85);
  assert.ok(computeToneMappingExposure(0, 0, 1) < computeToneMappingExposure(0, 0, 0));

  const dirOut = { x: 0, y: 0, z: 0 };
  for (const [dusk, night] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [0.5, 0.4],
  ] as const) {
    const d = computeCinematicSunDirection(dusk, night, dirOut);
    assert.equal(d, dirOut);
    const len = Math.hypot(d.x, d.y, d.z);
    assert.ok(Math.abs(len - 1) < 1e-6, `sun direction must be unit length, got ${len}`);
    const elevDeg = (Math.asin(d.y) * 180) / Math.PI;
    assert.ok(
      elevDeg >= 15 - 1e-5 && elevDeg <= 25 + 1e-5,
      `sun elevation ${elevDeg.toFixed(2)} deg must stay within 15..25 deg`
    );
  }
});

test('Stage 2 height fog params, texel-snapped directional shadows, and hypothermia tremor work accurately', () => {
  const clearWeather = createInitialWeatherState();
  const clearFog = computeHeightFogParams(clearWeather, 0, 0, 0);
  assert.ok(Math.abs(clearFog.density - 0.006) < 1e-4, `expected clear density ~0.006, got ${clearFog.density}`);
  assert.ok(Math.abs(clearFog.falloff - 0.08) < 1e-4, `expected clear falloff ~0.08, got ${clearFog.falloff}`);

  const blizzardWeather = { ...clearWeather, current: 'BLIZZARD' as const, next: 'BLIZZARD' as const, weatherBlend: 0 };
  const blizzardFog = computeHeightFogParams(blizzardWeather, 0, 0, 0);
  assert.ok(Math.abs(blizzardFog.density - 0.065) < 1e-4, `expected blizzard density ~0.065, got ${blizzardFog.density}`);
  assert.ok(Math.abs(blizzardFog.falloff - 0.01) < 1e-4, `expected blizzard falloff ~0.01, got ${blizzardFog.falloff}`);

  // Texel snapping: sub-texel movement must lock onto identical snapped target
  const sun = computeCinematicSunDirection(0, 0, { x: 0, y: 0, z: 0 });
  const frustumWidth = 42;
  const shadowMapSize = 1024;
  const texelSize = frustumWidth / shadowMapSize;
  const snapA = snapDirectionalShadowTarget(10.0, 2.0, -5.0, sun.x, sun.y, sun.z, frustumWidth, shadowMapSize, {
    x: 0,
    y: 0,
    z: 0,
  });
  const snapB = snapDirectionalShadowTarget(
    10.0 + texelSize * 0.12,
    2.0,
    -5.0 + texelSize * 0.08,
    sun.x,
    sun.y,
    sun.z,
    frustumWidth,
    shadowMapSize,
    { x: 0, y: 0, z: 0 }
  );
  const rLen = Math.hypot(sun.z, -sun.x);
  const rx = sun.z / rLen;
  const rz = -sun.x / rLen;
  const ux = sun.y * rz;
  const uy = sun.z * rx - sun.x * rz;
  const uz = -sun.y * rx;

  const rA = (snapA.x * rx + snapA.z * rz) / texelSize;
  const uA = (snapA.x * ux + snapA.y * uy + snapA.z * uz) / texelSize;
  const rB = (snapB.x * rx + snapB.z * rz) / texelSize;
  const uB = (snapB.x * ux + snapB.y * uy + snapB.z * uz) / texelSize;
  assert.ok(Math.abs(rA - Math.round(rA)) < 1e-6, 'snapped right coord must be exact texel integer');
  assert.ok(Math.abs(uA - Math.round(uA)) < 1e-6, 'snapped up coord must be exact texel integer');
  assert.equal(Math.round(rA), Math.round(rB), 'small sub-texel motion must stay on same right texel');
  assert.equal(Math.round(uA), Math.round(uB), 'small sub-texel motion must stay on same up texel');

  // Hypothermia tremor & desaturation
  const tremor = { posX: 0, posY: 0, pitchRad: 0, rollRad: 0, desaturate: 0 };
  computeHypothermiaTremor(0.35, 2.5, tremor);
  assert.equal(tremor.posX, 0);
  assert.equal(tremor.pitchRad, 0);
  assert.equal(tremor.desaturate, 0);

  computeHypothermiaTremor(0.92, 2.5, tremor);
  assert.ok(tremor.desaturate > 0.25 && tremor.desaturate <= 0.45);
  assert.ok(Math.abs(tremor.posX) + Math.abs(tremor.posY) > 0, 'strong freezing must produce subtle shiver');
  assert.ok(Math.abs(tremor.pitchRad) < 0.01 && Math.abs(tremor.rollRad) < 0.01);
});




