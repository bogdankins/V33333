import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWildlifeBrain,
  stepWildlifeEntity,
  DEER_ALERT_DURATION_SEC,
} from './wildlife';
import {
  ITEMS,
  CRAFT_RECIPES,
  LEAN_TO_SHELTER_WIND_SHIELD,
  isInsideLeanToShelter,
  type EnemyState,
  type StructureState,
} from '../shared/gameTypes';
import { computeWindChillDrain, computeWindAudioVolume } from './atmosphere';

function makeDeer(x = 22, z = 0): EnemyState {
  return {
    id: 'deer_1',
    kind: 'deer',
    x,
    z,
    vx: 0,
    vz: 0,
    rotY: 0,
    hp: 36,
    maxHp: 36,
    targetType: 'wander',
    aiState: 'GRAZE',
    attackAt: 0,
  };
}

function makeWolf(x = 26, z = 0): EnemyState {
  return {
    id: 'wolf_1',
    kind: 'wolf',
    x,
    z,
    vx: 0,
    vz: 0,
    rotY: 0,
    hp: 55,
    maxHp: 55,
    targetType: 'wander',
    aiState: 'IDLE',
    attackAt: 0,
  };
}

test('deer transitions from GRAZE to ALERT when player approaches, then bolts into FLEE', () => {
  const deer = makeDeer(24, 0);
  const brain = createWildlifeBrain(deer, () => 0.5);

  // Far player -> deer stays calm (GRAZE or IDLE)
  stepWildlifeEntity(deer, brain, {
    dt: 0.1,
    now: 1000,
    isNight: false,
    blizzardStrength: 0,
    hearthFuel: 80,
    hearthSafeRadius: 14,
    players: [{ id: 'p1', x: 0, z: 0, speed: 6.0, downed: false, holdingTorch: false }],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(deer.aiState, 'GRAZE');

  // Walking player enters ~9m -> deer pauses in ALERT facing player
  stepWildlifeEntity(deer, brain, {
    dt: 0.1,
    now: 1100,
    isNight: false,
    blizzardStrength: 0,
    hearthFuel: 80,
    hearthSafeRadius: 14,
    players: [{ id: 'p1', x: 15, z: 0, speed: 5.5, downed: false, holdingTorch: false }],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(deer.aiState, 'ALERT');
  assert.equal(deer.vx, 0);

  // Advance past DEER_ALERT_DURATION_SEC -> deer bolts into FLEE moving away (+x)
  const startX = deer.x;
  for (let i = 0; i < 12; i++) {
    stepWildlifeEntity(deer, brain, {
      dt: DEER_ALERT_DURATION_SEC / 8,
      now: 1200 + i * 120,
      isNight: false,
      blizzardStrength: 0,
      hearthFuel: 80,
      hearthSafeRadius: 14,
      players: [{ id: 'p1', x: 15, z: 0, speed: 5.5, downed: false, holdingTorch: false }],
      flares: [],
      rng: () => 0.5,
    });
  }
  assert.equal(deer.aiState, 'FLEE');
  assert.ok(deer.x > startX + 1.5, `deer must bolt away from threat (${deer.x} vs ${startX})`);
});

test('deer detects sprinting player from farther away and flees immediately when damaged', () => {
  const deer = makeDeer(30, 0);
  const brain = createWildlifeBrain(deer, () => 0.5);

  // Sprinting player at 15m triggers ALERT (beyond walking radius 11.2m)
  stepWildlifeEntity(deer, brain, {
    dt: 0.1,
    now: 1000,
    isNight: false,
    blizzardStrength: 0,
    hearthFuel: 80,
    hearthSafeRadius: 14,
    players: [{ id: 'p1', x: 15, z: 0, speed: 8.4, downed: false, holdingTorch: false }],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(deer.aiState, 'ALERT');

  // Taking damage immediately skips ALERT into FLEE
  deer.hp -= 18;
  stepWildlifeEntity(deer, brain, {
    dt: 0.1,
    now: 1100,
    isNight: false,
    blizzardStrength: 0,
    hearthFuel: 80,
    hearthSafeRadius: 14,
    players: [{ id: 'p1', x: 15, z: 0, speed: 0, downed: false, holdingTorch: false }],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(deer.aiState, 'FLEE');
});

test('wolf stalks exposed player at night but strictly flees lit torches, flares, campfire, and damage', () => {
  const wolf = makeWolf(28, 0);
  const brain = createWildlifeBrain(wolf, () => 0.5);

  // Night + exposed player outside firelight -> STALK
  stepWildlifeEntity(wolf, brain, {
    dt: 0.1,
    now: 5000,
    isNight: true,
    blizzardStrength: 0,
    hearthFuel: 75,
    hearthSafeRadius: 12,
    players: [{ id: 'p1', x: 20, z: 0, speed: 0, downed: false, holdingTorch: false }],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(wolf.aiState, 'STALK');

  // Player pulls out a lit torch nearby -> wolf immediately switches to FLEE
  const xBeforeTorch = wolf.x;
  stepWildlifeEntity(wolf, brain, {
    dt: 0.15,
    now: 5150,
    isNight: true,
    blizzardStrength: 0,
    hearthFuel: 75,
    hearthSafeRadius: 12,
    players: [{ id: 'p1', x: 23, z: 0, speed: 0, downed: false, holdingTorch: true }],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(wolf.aiState, 'FLEE');
  assert.ok(wolf.x > xBeforeTorch, 'wolf must retreat away from lit torch');

  // Fresh wolf near a lit ground flare also flees
  const wolf2 = makeWolf(26, 4);
  const brain2 = createWildlifeBrain(wolf2, () => 0.5);
  stepWildlifeEntity(wolf2, brain2, {
    dt: 0.15,
    now: 6000,
    isNight: true,
    blizzardStrength: 0.8,
    hearthFuel: 75,
    hearthSafeRadius: 12,
    players: [],
    flares: [{ id: 'fl1', ownerId: 'p1', x: 22, z: 4, createdAt: 5000, expiresAt: 60000 }],
    rng: () => 0.5,
  });
  assert.equal(wolf2.aiState, 'FLEE');

  // Wolf near lit campfire cannot enter safe radius and flees outward
  const wolf3 = makeWolf(10, 0);
  const brain3 = createWildlifeBrain(wolf3, () => 0.5);
  stepWildlifeEntity(wolf3, brain3, {
    dt: 0.2,
    now: 7000,
    isNight: true,
    blizzardStrength: 0,
    hearthFuel: 80,
    hearthSafeRadius: 13,
    players: [],
    flares: [],
    rng: () => 0.5,
  });
  assert.equal(wolf3.aiState, 'FLEE');
  assert.ok(Math.hypot(wolf3.x, wolf3.z) >= 13 + 1.7, 'wolf must be pushed outside lit hearth safe radius');
});

test('Lean-To shelter provides >= 0.90 windShield, strong blizzard insulation, and cooked food upgrades raw items', () => {
  const structures: StructureState[] = [
    {
      id: 'sh1',
      kind: 'shelter',
      x: 22,
      z: -10,
      rotY: 0,
      hp: 130,
      maxHp: 130,
      ownerId: 'p1',
      lastFireAt: 0,
    },
  ];
  assert.equal(isInsideLeanToShelter(22.5, -10.5, structures), true);
  assert.equal(isInsideLeanToShelter(28, -10, structures), false);
  assert.ok(LEAN_TO_SHELTER_WIND_SHIELD >= 0.9);

  const exposedDrain = computeWindChillDrain(-22, 0.96, 0, false, false);
  const shelterDrain = computeWindChillDrain(-22, 0.96, LEAN_TO_SHELTER_WIND_SHIELD, false, false);
  assert.ok(shelterDrain < exposedDrain * 0.22, 'Lean-To shelter must strongly cut blizzard cold drain');

  const openWindVol = computeWindAudioVolume(0.95, 0);
  const shelterWindVol = computeWindAudioVolume(0.95, LEAN_TO_SHELTER_WIND_SHIELD);
  assert.ok(shelterWindVol < openWindVol * 0.35, 'Lean-To shelter must noticeably muffle wind audio');

  assert.ok((ITEMS.cooked_meat.healHunger ?? 0) > (ITEMS.meat.healHunger ?? 0) * 2);
  assert.ok((ITEMS.cooked_meat.warmthDurationSec ?? 0) >= 60);
  assert.ok((ITEMS.cooked_berry.healHunger ?? 0) > (ITEMS.berry.healHunger ?? 0));
  assert.ok((ITEMS.cooked_berry.warmthDurationSec ?? 0) >= 30);
  assert.ok(CRAFT_RECIPES.some((r) => r.outputItemId === 'shelter_kit'));
});
