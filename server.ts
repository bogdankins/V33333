import express from 'express';
import { createServer as createHttpServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import {
  CAMPFIRE_COOK_RADIUS,
  CHUNK_SIZE,
  COOKING_DURATION_MS,
  CRAFT_RECIPES,
  DAY_DURATION,
  HEARTH_FUEL_COST_WOOD,
  HEARTH_RADIUS,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  ITEMS,
  LEAN_TO_SHELTER_WIND_SHIELD,
  MAP_CELL_SIZE,
  MAP_REVEAL_RADIUS,
  MAX_PLAYERS_PER_ROOM,
  NIGHT_DURATION,
  STRUCTURE_COSTS,
  WORLD_CHUNK_RADIUS,
  WORLD_RADIUS,
  addItemToInventory,
  chunkBiome,
  consumeItemFromInventory,
  countItemInInventory,
  createEmptyInventory,
  deriveToolModeFromItem,
  getHearthSafeRadius,
  isInsideLeanToShelter,
  isInsideStructureExclusion,
  isInsideWater,
  isValidPlayerSkinId,
  pathWeightAt,
  resolvePlayerSkin,
  stepPlayerMovement,
  waterDepthAt,
  type AttackType,
  type ChatMessage,
  type CompactPlayerState,
  type EnemyState,
  type FlareState,
  type GameDeltaSnapshot,
  type GameEvent,
  type GameSnapshot,
  type ItemId,
  type ImpactMaterial,
  type PhaseType,
  type PingState,
  type PlayerSkinId,
  type PlayerState,
  type ProjectileState,
  type ResourceKind,
  type ResourceNodeState,
  type RoomSummary,
  type StructureKind,
  type StructureState,
  type ToolMode,
  type WaypointKind,
  type WaypointState,
  type WeatherState,
} from './src/shared/gameTypes.ts';
import {
  MAX_WIND_SHIELD,
  computeBlizzardStrength,
  computeWindChillDrain,
  createInitialWeatherCursor,
  createInitialWeatherState,
  stepWeatherState,
  type WeatherSimulationCursor,
} from './src/game/atmosphere.ts';
import {
  createWildlifeBrain,
  stepWildlifeEntity,
  type WildlifeBrain,
  type WildlifePlayerThreat,
} from './src/game/wildlife.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const r2 = (n: number) => Math.round(n * 100) / 100;

interface PlayerInputState {
  moveX: number;
  moveZ: number;
  rotY: number;
  sprint: boolean;
  jump: boolean;
  windShield: number;
  seq: number;
  lastActionAt: number;
  attackStartedAt: number;
  lastWhistleAt: number;
}

interface PlayerActionPayload {
  aimX: number;
  aimZ: number;
  mode?: 'axe' | 'bow';
  attackType?: 'combo' | 'heavy';
  comboIndex?: number;
}

interface ClientSyncState {
  needsFullSync: boolean;
  sentResources: Map<string, { hp: number; respawnAt: number }>;
  sentExploredCount: number;
  structuresVer: number;
  flaresVer: number;
  waypointsVer: number;
  pingsVer: number;
  invVer: number;
  lastSentAt: number;
}

interface DisconnectedEntry {
  player: PlayerState;
  expiresAt: number;
}

interface RoomState {
  id: string;
  dayCount: number;
  phase: PhaseType;
  phaseTimeLeft: number;
  phaseDuration: number;
  weather: WeatherState;
  weatherCursor: WeatherSimulationCursor;
  hearthHp: number;
  hearthMaxHp: number;
  hearthFuel: number;
  hearthLevel: number;
  players: Map<string, PlayerState>;
  inputs: Map<string, PlayerInputState>;
  disconnectedPlayers: Map<string, DisconnectedEntry>;
  generatedChunks: Set<string>;
  exploredCells: Set<string>;
  exploredCellsOrder: string[];
  resources: ResourceNodeState[];
  structures: StructureState[];
  flares: FlareState[];
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  pings: PingState[];
  waypoints: WaypointState[];
  events: GameEvent[];
  structuresVer: number;
  flaresVer: number;
  waypointsVer: number;
  pingsVer: number;
  lastWildlifeSpawnAt: number;
  totalKills: number;
  startedAt: number;
  emptySince: number | null;
}

interface CookingSession {
  item: 'meat' | 'berry';
  startedAt: number;
  durationMs: number;
}

const rooms = new Map<string, RoomState>();
const clientSyncs = new Map<string, ClientSyncState>();
const invVersions = new WeakMap<PlayerState, number>();
const lastColdWarnAt = new WeakMap<PlayerState, number>();
const playerWarmthUntil = new WeakMap<PlayerState, number>();
const playerCookingSessions = new WeakMap<PlayerState, CookingSession>();
const wildlifeBrains = new WeakMap<EnemyState, WildlifeBrain>();
let idCounter = 1;
const nextId = (prefix: string) => `${prefix}_${idCounter++}`;

function createFreshClientSync(): ClientSyncState {
  return {
    needsFullSync: true,
    sentResources: new Map(),
    sentExploredCount: 0,
    structuresVer: -1,
    flaresVer: -1,
    waypointsVer: -1,
    pingsVer: -1,
    invVer: -1,
    lastSentAt: 0,
  };
}

function initStarterInventory(player: PlayerState) {
  const inv = createEmptyInventory();
  inv[0] = { itemId: 'stone_axe', count: 1 };
  inv[1] = { itemId: 'torch', count: 1 };
  inv[2] = { itemId: 'berry', count: 2 };
  inv[3] = { itemId: 'flare', count: 1 };
  inv[6] = { itemId: 'wood', count: 6 };
  inv[7] = { itemId: 'stone', count: 4 };
  inv[8] = { itemId: 'arrow', count: 8 };
  player.inventory = inv;
  player.activeSlot = 0;
  syncPlayerInventoryMeta(player);
}

function syncPlayerInventoryMeta(player: PlayerState) {
  player.activeSlot = Math.max(0, Math.min(HOTBAR_SIZE - 1, player.activeSlot));
  const held = player.inventory[player.activeSlot] ?? null;
  player.equippedItem = held ? held.itemId : null;
  player.tool = deriveToolModeFromItem(player.equippedItem);
  player.wood = countItemInInventory(player.inventory, 'wood');
  player.stone = countItemInInventory(player.inventory, 'stone');
  player.berries = countItemInInventory(player.inventory, 'berry');
  invVersions.set(player, (invVersions.get(player) ?? 0) + 1);
}

function awardEnemyLoot(room: RoomState, owner: PlayerState | undefined, en: EnemyState) {
  if (!owner) return;
  if (en.kind === 'deer') {
    addItemToInventory(owner.inventory, 'meat', 2);
    addItemToInventory(owner.inventory, 'leather', 2);
    syncPlayerInventoryMeta(owner);
    room.events.push({
      type: 'harvest',
      x: en.x,
      z: en.z,
      label: "+2 М'ясо +2 Шкіра",
    });
    return;
  }

  if (en.kind === 'wolf' || en.kind === 'alpha') {
    addItemToInventory(owner.inventory, 'meat', 1);
    addItemToInventory(owner.inventory, 'leather', 2);
    addItemToInventory(owner.inventory, 'fang', 1);
    syncPlayerInventoryMeta(owner);
    room.events.push({
      type: 'harvest',
      x: en.x,
      z: en.z,
      label: "+1 М'ясо +2 Шкіра +1 Ікло",
    });
    return;
  }
}

function randomRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? randomRoomCode() : code;
}

function makeServerChunkRng(cx: number, cz: number): () => number {
  let seed = (Math.imul(cx, 374761393) ^ Math.imul(cz, 668265263) ^ 0x517cc1b7) >>> 0;
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ensureChunkGenerated(room: RoomState, cx: number, cz: number) {
  if (Math.abs(cx) > WORLD_CHUNK_RADIUS || Math.abs(cz) > WORLD_CHUNK_RADIUS) return;
  const key = `${cx},${cz}`;
  if (room.generatedChunks.has(key)) return;
  room.generatedChunks.add(key);

  const rng = makeServerChunkRng(cx, cz);
  const biome = chunkBiome(cx, cz);
  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;
  const half = CHUNK_SIZE * 0.45;
  const maxSpawnDist = WORLD_RADIUS - 3.8;

  const tryPlaceChunkNode = (kind: ResourceKind, minGap: number) => {
    for (let attempt = 0; attempt < 28; attempt++) {
      const x = originX + (rng() - 0.5) * 2 * half;
      const z = originZ + (rng() - 0.5) * 2 * half;
      const dOrigin = Math.hypot(x, z);
      // Keep central hearth (10m), dungeons (14m), camps/ruins (9m), and winter lakes completely clear
      if (dOrigin > maxSpawnDist) continue;
      if (isInsideStructureExclusion(x, z)) continue;
      if (isInsideWater(x, z, 1.8)) continue;
      if (pathWeightAt(x, z) > 0.42) continue;
      const tooClose = room.resources.some(
        (n) => Math.abs(n.x - x) < minGap && Math.abs(n.z - z) < minGap && Math.hypot(n.x - x, n.z - z) < minGap
      );
      if (!tooClose) {
        const maxHp = kind === 'tree' ? 60 : kind === 'rock' ? 75 : 30;
        room.resources.push({
          id: nextId('res'),
          kind,
          x,
          z,
          hp: maxHp,
          maxHp,
          scale: 0.88 + rng() * 0.3,
          respawnAt: 0,
        });
        return;
      }
    }
  };

  let trees = 8;
  let rocks = 3;
  let berries = 3;
  if (biome === 'clearing') {
    trees = 5;
    rocks = 3;
    berries = 4;
  } else if (biome === 'pine_forest') {
    trees = 10;
    rocks = 3;
    berries = 4;
  } else if (biome === 'rocky_highland') {
    trees = 4;
    rocks = 7;
    berries = 2;
  } else if (biome === 'meadow_ruins') {
    trees = 5;
    rocks = 4;
    berries = 4;
  } else if (biome === 'hostile_camp') {
    trees = 5;
    rocks = 4;
    berries = 2;
  }

  for (let i = 0; i < trees; i++) tryPlaceChunkNode('tree', 3.3);
  for (let i = 0; i < rocks; i++) tryPlaceChunkNode('rock', 3.5);
  for (let i = 0; i < berries; i++) tryPlaceChunkNode('berry', 2.9);
}

function revealAreaAt(room: RoomState, x: number, z: number, radius: number) {
  const minGx = Math.floor((x - radius) / MAP_CELL_SIZE);
  const maxGx = Math.floor((x + radius) / MAP_CELL_SIZE);
  const minGz = Math.floor((z - radius) / MAP_CELL_SIZE);
  const maxGz = Math.floor((z + radius) / MAP_CELL_SIZE);
  for (let gx = minGx; gx <= maxGx; gx++) {
    const cx = (gx + 0.5) * MAP_CELL_SIZE;
    for (let gz = minGz; gz <= maxGz; gz++) {
      const cz = (gz + 0.5) * MAP_CELL_SIZE;
      if (Math.hypot(cx - x, cz - z) <= radius) {
        const key = `${gx},${gz}`;
        if (!room.exploredCells.has(key)) {
          room.exploredCells.add(key);
          room.exploredCellsOrder.push(key);
        }
      }
    }
  }
  return;
}

function spawnForestWildlife(room: RoomState, targetCount = 6) {
  let currentDeer = 0;
  for (let i = 0; i < room.enemies.length; i++) {
    if (room.enemies[i].kind === 'deer') currentDeer++;
  }
  const toSpawn = Math.max(0, targetCount - currentDeer);
  for (let i = 0; i < toSpawn; i++) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 24 + Math.random() * (WORLD_RADIUS - 32);
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      if (waterDepthAt(x, z) > 0.05) continue;
      if (isInsideStructureExclusion(x, z)) continue;
      room.enemies.push({
        id: nextId('en'),
        kind: 'deer',
        x: r2(x),
        z: r2(z),
        rotY: Math.random() * Math.PI * 2,
        hp: 45,
        maxHp: 45,
        targetType: 'wander',
        aiState: 'GRAZE',
        attackAt: 0,
      });
      break;
    }
  }
}

function spawnForestWolves(room: RoomState, targetCount: number) {
  const existing = room.enemies.filter((e) => e.kind === 'wolf' || e.kind === 'alpha').length;
  const needed = Math.max(0, targetCount - existing);
  const safeR = getHearthSafeRadius(room.hearthFuel, room.hearthLevel);
  const minR = Math.max(22, safeR + 9);
  for (let i = 0; i < needed; i++) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const r = minR + Math.random() * Math.max(6, WORLD_RADIUS - minR - 4);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (waterDepthAt(x, z) > 0.05) continue;
      if (isInsideStructureExclusion(x, z)) continue;
      room.enemies.push({
        id: nextId('en'),
        kind: 'wolf',
        x: r2(x),
        z: r2(z),
        rotY: Math.random() * Math.PI * 2,
        hp: 58,
        maxHp: 58,
        targetType: 'wander',
        aiState: 'IDLE',
        attackAt: 0,
      });
      break;
    }
  }
}

function seedStarterChunks(room: RoomState) {
  // 1. Place a few natural weathered charred stumps in the winter forest for coal gathering
  const naturalStumps: readonly [number, number][] = [
    [-14.0, -28.0],
    [30.5, 4.5],
    [-31.5, 3.0],
    [-2.5, 32.5],
  ];
  for (let i = 0; i < naturalStumps.length; i++) {
    const [sx, sz] = naturalStumps[i];
    if (isInsideStructureExclusion(sx, sz) || isInsideWater(sx, sz, 1.5)) continue;
    room.resources.push({
      id: nextId('res'),
      kind: 'charred_stump',
      x: sx,
      z: sz,
      hp: 40,
      maxHp: 40,
      scale: 1.0,
      respawnAt: 0,
    });
  }

  // 2. Generate resource nodes around the valley while strictly respecting all exclusion & water zones
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      ensureChunkGenerated(room, dx, dz);
    }
  }
  spawnForestWildlife(room, 6);
  // Reveal only the immediate Bonfire clearing at start (everything beyond is shrouded in dark fog)
  revealAreaAt(room, 0, 0, MAP_REVEAL_RADIUS);
}

function ensureChunksAroundPlayers(room: RoomState) {
  for (const player of room.players.values()) {
    const pcx = Math.round(player.x / CHUNK_SIZE);
    const pcz = Math.round(player.z / CHUNK_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (Math.abs(cx) <= WORLD_CHUNK_RADIUS && Math.abs(cz) <= WORLD_CHUNK_RADIUS) {
          ensureChunkGenerated(room, cx, cz);
        }
      }
    }
    revealAreaAt(room, player.x, player.z, MAP_REVEAL_RADIUS);
  }
}

function createRoom(roomId: string): RoomState {
  const room: RoomState = {
    id: roomId,
    dayCount: 1,
    phase: 'day',
    phaseTimeLeft: DAY_DURATION,
    phaseDuration: DAY_DURATION,
    weather: createInitialWeatherState(),
    weatherCursor: createInitialWeatherCursor(),
    hearthHp: 300,
    hearthMaxHp: 300,
    hearthFuel: 85,
    hearthLevel: 1,
    players: new Map(),
    inputs: new Map(),
    disconnectedPlayers: new Map(),
    generatedChunks: new Set(),
    exploredCells: new Set(),
    exploredCellsOrder: [],
    resources: [],
    structures: [],
    flares: [],
    enemies: [],
    projectiles: [],
    pings: [],
    waypoints: [],
    events: [],
    structuresVer: 1,
    flaresVer: 1,
    waypointsVer: 1,
    pingsVer: 1,
    lastWildlifeSpawnAt: Date.now(),
    totalKills: 0,
    startedAt: Date.now(),
    emptySince: Date.now(),
  };
  seedStarterChunks(room);
  rooms.set(roomId, room);
  return room;
}

function resetRoom(room: RoomState) {
  room.dayCount = 1;
  room.phase = 'day';
  room.phaseTimeLeft = DAY_DURATION;
  room.phaseDuration = DAY_DURATION;
  room.weather = createInitialWeatherState();
  room.weatherCursor = createInitialWeatherCursor();
  room.hearthHp = 300;
  room.hearthMaxHp = 300;
  room.hearthFuel = 85;
  room.hearthLevel = 1;
  room.disconnectedPlayers.clear();
  room.generatedChunks.clear();
  room.exploredCells.clear();
  room.exploredCellsOrder = [];
  room.resources = [];
  room.structures = [];
  room.flares = [];
  room.enemies = [];
  room.projectiles = [];
  room.pings = [];
  room.waypoints = [];
  room.events = [];
  room.structuresVer += 1;
  room.flaresVer += 1;
  room.waypointsVer += 1;
  room.pingsVer += 1;
  room.lastWildlifeSpawnAt = Date.now();
  room.totalKills = 0;
  room.startedAt = Date.now();
  seedStarterChunks(room);

  let slotIdx = 0;
  for (const player of room.players.values()) {
    const angle = (slotIdx / Math.max(1, room.players.size)) * Math.PI * 2;
    player.x = Math.cos(angle) * 4.5;
    player.z = Math.sin(angle) * 4.5;
    player.y = 0;
    player.vyY = 0;
    player.vx = 0;
    player.vz = 0;
    player.hp = player.maxHp;
    player.hunger = player.maxHunger;
    initStarterInventory(player);
    player.downed = false;
    player.downTimer = 0;
    player.reviveProgress = 0;
    player.kills = 0;
    player.windShield = 0;
    const input = room.inputs.get(player.id);
    if (input) {
      input.jump = false;
      input.windShield = 0;
    }
    clientSyncs.set(player.id, createFreshClientSync());
    slotIdx++;
  }
}

function compactPlayer(p: PlayerState, includeInv: boolean): CompactPlayerState {
  return {
    id: p.id,
    name: p.name,
    slot: p.slot,
    skinId: p.skinId,
    x: r2(p.x),
    z: r2(p.z),
    y: r2(p.y),
    vyY: r2(p.vyY),
    rotY: r2(p.rotY),
    vx: r2(p.vx),
    vz: r2(p.vz),
    hp: r2(p.hp),
    maxHp: p.maxHp,
    hunger: r2(p.hunger),
    maxHunger: p.maxHunger,
    wood: p.wood,
    stone: p.stone,
    berries: p.berries,
    inventory: includeInv ? p.inventory : undefined,
    activeSlot: p.activeSlot,
    equippedItem: p.equippedItem,
    downed: p.downed,
    downTimer: r2(p.downTimer),
    reviveProgress: r2(p.reviveProgress),
    swingAt: p.swingAt,
    attackType: p.attackType,
    comboIndex: p.comboIndex,
    tool: p.tool,
    kills: p.kills,
    windShield: p.windShield ? r2(p.windShield) : 0,
    warmthLeft: p.warmthLeft ? Math.round(p.warmthLeft) : 0,
    cookingItem: p.cookingItem ?? null,
    cookingProgress: p.cookingProgress ? r2(p.cookingProgress) : 0,
    ackSeq: p.ackSeq,
  };
}

function compactEnemy(en: EnemyState): EnemyState {
  return {
    id: en.id,
    kind: en.kind,
    x: r2(en.x),
    z: r2(en.z),
    vx: en.vx ? r2(en.vx) : 0,
    vz: en.vz ? r2(en.vz) : 0,
    rotY: r2(en.rotY),
    hp: Math.round(en.hp),
    maxHp: en.maxHp,
    targetType: en.targetType,
    aiState: en.aiState ?? 'IDLE',
    attackAt: en.attackAt,
  };
}

function compactProjectile(prj: ProjectileState): ProjectileState {
  return {
    id: prj.id,
    from: prj.from,
    ownerId: prj.ownerId,
    x: r2(prj.x),
    z: r2(prj.z),
    vx: r2(prj.vx),
    vz: r2(prj.vz),
    damage: prj.damage,
    ttl: r2(prj.ttl),
  };
}

function createFullSnapshotForClient(
  room: RoomState,
  targetSocketId: string,
  sync: ClientSyncState,
  now: number
): GameSnapshot {
  const playersArr = Array.from(room.players.values());
  const isNearActiveArea = (x: number, z: number, maxDist: number) => {
    if (Math.hypot(x, z) < 42) return true;
    for (const pl of playersArr) {
      if (Math.abs(pl.x - x) < maxDist && Math.abs(pl.z - z) < maxDist) {
        return true;
      }
    }
    return false;
  };

  const nearbyResources = room.resources.filter((r) => isNearActiveArea(r.x, r.z, 76));

  sync.sentResources.clear();
  for (const r of nearbyResources) {
    sync.sentResources.set(r.id, { hp: r.hp, respawnAt: r.respawnAt });
  }
  sync.sentExploredCount = room.exploredCellsOrder.length;
  sync.structuresVer = room.structuresVer;
  sync.flaresVer = room.flaresVer;
  sync.waypointsVer = room.waypointsVer;
  sync.pingsVer = room.pingsVer;
  const selfPlayer = room.players.get(targetSocketId);
  sync.invVer = selfPlayer ? (invVersions.get(selfPlayer) ?? 0) : 0;
  sync.needsFullSync = false;
  sync.lastSentAt = now;

  return {
    roomId: room.id,
    dayCount: room.dayCount,
    phase: room.phase,
    phaseTimeLeft: r2(Math.max(0, room.phaseTimeLeft)),
    phaseDuration: room.phaseDuration,
    weather: { ...room.weather },
    hearthHp: Math.max(0, Math.round(room.hearthHp)),
    hearthMaxHp: room.hearthMaxHp,
    hearthFuel: Math.max(0, Math.round(room.hearthFuel)),
    hearthLevel: room.hearthLevel,
    players: playersArr.map((p) =>
      compactPlayer(p, p.id === targetSocketId) as PlayerState
    ),
    resources: nearbyResources,
    structures: room.structures,
    flares: room.flares,
    enemies: room.enemies.map(compactEnemy),
    projectiles: room.projectiles.map(compactProjectile),
    pings: room.pings,
    waypoints: room.waypoints,
    exploredCells: room.exploredCellsOrder,
    totalKills: room.totalKills,
    startedAt: room.startedAt,
    serverTime: now,
  };
}

function createDeltaForClient(
  room: RoomState,
  targetSocketId: string,
  sync: ClientSyncState,
  now: number
): GameDeltaSnapshot {
  const playersArr = Array.from(room.players.values());
  const isNearActiveArea = (x: number, z: number, maxDist: number) => {
    if (Math.hypot(x, z) < 42) return true;
    for (const pl of playersArr) {
      if (Math.abs(pl.x - x) < maxDist && Math.abs(pl.z - z) < maxDist) {
        return true;
      }
    }
    return false;
  };

  // Resources delta with 74m enter / 88m exit hysteresis
  const resourcesUpsert: ResourceNodeState[] = [];
  const keepIds = new Set<string>();
  for (const r of room.resources) {
    const alreadySent = sync.sentResources.get(r.id);
    const inEnterRange = isNearActiveArea(r.x, r.z, 74);
    const inKeepRange = alreadySent ? isNearActiveArea(r.x, r.z, 88) : false;
    if (inEnterRange || inKeepRange) {
      keepIds.add(r.id);
      if (!alreadySent || alreadySent.hp !== r.hp || alreadySent.respawnAt !== r.respawnAt) {
        resourcesUpsert.push(r);
        sync.sentResources.set(r.id, { hp: r.hp, respawnAt: r.respawnAt });
      }
    }
  }
  const resourcesRemoved: string[] = [];
  for (const id of sync.sentResources.keys()) {
    if (!keepIds.has(id)) {
      resourcesRemoved.push(id);
      sync.sentResources.delete(id);
    }
  }

  // Explored fog-of-war delta
  let exploredAdded: string[] | undefined;
  if (sync.sentExploredCount < room.exploredCellsOrder.length) {
    exploredAdded = room.exploredCellsOrder.slice(sync.sentExploredCount);
    sync.sentExploredCount = room.exploredCellsOrder.length;
  }

  // Version-gated infrequent fields
  let structures: StructureState[] | undefined;
  if (sync.structuresVer !== room.structuresVer) {
    structures = room.structures;
    sync.structuresVer = room.structuresVer;
  }

  let flares: FlareState[] | undefined;
  if (sync.flaresVer !== room.flaresVer) {
    flares = room.flares;
    sync.flaresVer = room.flaresVer;
  }

  let waypoints: WaypointState[] | undefined;
  if (sync.waypointsVer !== room.waypointsVer) {
    waypoints = room.waypoints;
    sync.waypointsVer = room.waypointsVer;
  }

  let pings: PingState[] | undefined;
  if (sync.pingsVer !== room.pingsVer) {
    pings = room.pings;
    sync.pingsVer = room.pingsVer;
  }

  const selfPlayer = room.players.get(targetSocketId);
  const curInvVer = selfPlayer ? (invVersions.get(selfPlayer) ?? 0) : 0;
  const sendSelfInv = curInvVer !== sync.invVer;
  sync.invVer = curInvVer;
  sync.lastSentAt = now;

  return {
    roomId: room.id,
    dayCount: room.dayCount,
    phase: room.phase,
    phaseTimeLeft: r2(Math.max(0, room.phaseTimeLeft)),
    phaseDuration: room.phaseDuration,
    weather: { ...room.weather },
    hearthHp: Math.max(0, Math.round(room.hearthHp)),
    hearthMaxHp: room.hearthMaxHp,
    hearthFuel: Math.max(0, Math.round(room.hearthFuel)),
    hearthLevel: room.hearthLevel,
    players: playersArr.map((p) => compactPlayer(p, p.id === targetSocketId && sendSelfInv)),
    resourcesUpsert: resourcesUpsert.length > 0 ? resourcesUpsert : undefined,
    resourcesRemoved: resourcesRemoved.length > 0 ? resourcesRemoved : undefined,
    structures,
    flares,
    enemies: room.enemies.map(compactEnemy),
    projectiles: room.projectiles.map(compactProjectile),
    pings,
    waypoints,
    exploredAdded,
    totalKills: room.totalKills,
    startedAt: room.startedAt,
    serverTime: now,
  };
}

function emitRoomStateToClients(room: RoomState, now: number, io: SocketIOServer, forceAll = false) {
  const hasDynamicAction =
    room.projectiles.length > 0 ||
    room.enemies.length > 0 ||
    room.pings.length > 0 ||
    room.flares.length > 0 ||
    room.events.length > 0 ||
    room.phase === 'gameover';

  let anyPlayerMoving = false;
  if (!hasDynamicAction) {
    for (const p of room.players.values()) {
      if (
        Math.abs(p.vx) > 0.05 ||
        Math.abs(p.vz) > 0.05 ||
        p.y > 0.02 ||
        Math.abs(p.vyY) > 0.1 ||
        now - p.swingAt < 450
      ) {
        anyPlayerMoving = true;
        break;
      }
    }
  }

  const targetCadenceMs = hasDynamicAction || anyPlayerMoving ? 62 : 220;

  for (const socketId of room.players.keys()) {
    const sock = io.sockets.sockets.get(socketId);
    if (!sock) continue;
    let sync = clientSyncs.get(socketId);
    if (!sync) {
      sync = createFreshClientSync();
      clientSyncs.set(socketId, sync);
    }

    const dirtyForClient =
      sync.needsFullSync ||
      forceAll ||
      sync.structuresVer !== room.structuresVer ||
      sync.flaresVer !== room.flaresVer ||
      sync.waypointsVer !== room.waypointsVer ||
      sync.pingsVer !== room.pingsVer;

    if (!dirtyForClient && now - sync.lastSentAt < targetCadenceMs) {
      continue;
    }

    // Bufferbloat guard: skip intermediate frames if slow TCP socket is backed up
    const rawTransportSocket = (
      sock.conn as unknown as { transport?: { socket?: { bufferedAmount?: number } } }
    )?.transport?.socket;
    if (!sync.needsFullSync && rawTransportSocket && (rawTransportSocket.bufferedAmount ?? 0) > 16384) {
      continue;
    }

    if (sync.needsFullSync) {
      sock.emit('game:state', createFullSnapshotForClient(room, socketId, sync, now));
    } else {
      sock.emit('game:delta', createDeltaForClient(room, socketId, sync, now));
    }
  }
}

function findAvailableSlot(room: RoomState): number {
  const used = new Set(Array.from(room.players.values()).map((p) => p.slot));
  for (let i = 0; i < MAX_PLAYERS_PER_ROOM; i++) {
    if (!used.has(i)) return i;
  }
  return 0;
}

function useConsumableItem(
  room: RoomState,
  player: PlayerState,
  itemId: ItemId
): boolean {
  const def = ITEMS[itemId];
  if (!def || def.category !== 'consumable') return false;
  if (!consumeItemFromInventory(player.inventory, itemId, 1)) return false;

  if (itemId === 'ember_heart') {
    room.hearthMaxHp += 45;
    room.hearthHp = Math.min(room.hearthMaxHp, room.hearthHp + 60);
    room.hearthFuel = Math.min(100, room.hearthFuel + 50);
    player.hp = Math.min(player.maxHp, player.hp + 40);
    player.hunger = Math.min(player.maxHunger, player.hunger + 20);
    syncPlayerInventoryMeta(player);
    room.events.push({
      type: 'stoke',
      x: player.x,
      z: player.z,
      label: 'Ватра посилена (+45 Макс. HP)!',
    });
    return true;
  }

  const hpGain = def.healHp ?? 24;
  const hungerGain = def.healHunger ?? 25;
  player.hp = Math.min(player.maxHp, player.hp + hpGain);
  player.hunger = Math.min(player.maxHunger, player.hunger + hungerGain);
  let warmthLabel = '';
  if (def.warmthDurationSec && def.warmthDurationSec > 0) {
    const now = Date.now();
    const curUntil = playerWarmthUntil.get(player) ?? now;
    const nextUntil = Math.max(curUntil, now) + def.warmthDurationSec * 1000;
    const maxCap = now + 180_000;
    const clampedUntil = Math.min(maxCap, nextUntil);
    playerWarmthUntil.set(player, clampedUntil);
    player.warmthLeft = Math.max(0, Math.round((clampedUntil - now) / 1000));
    warmthLabel = ` · Тепло ${def.warmthDurationSec}с`;
  }
  syncPlayerInventoryMeta(player);
  room.events.push({
    type: 'heal',
    x: player.x,
    z: player.z,
    label: `+${hpGain} HP${warmthLabel}`,
  });
  return true;
}

function throwSignalFlare(
  room: RoomState,
  player: PlayerState,
  aimDx?: number,
  aimDz?: number
): boolean {
  if (!consumeItemFromInventory(player.inventory, 'flare', 1)) return false;
  syncPlayerInventoryMeta(player);
  const dx = Number.isFinite(aimDx) ? (aimDx as number) : Math.sin(player.rotY);
  const dz = Number.isFinite(aimDz) ? (aimDz as number) : Math.cos(player.rotY);
  const len = Math.max(0.001, Math.hypot(dx, dz));
  let fx = player.x + (dx / len) * 5.0;
  let fz = player.z + (dz / len) * 5.0;
  const maxR = WORLD_RADIUS - 2.0;
  const r = Math.hypot(fx, fz);
  if (r > maxR) {
    fx = (fx / r) * maxR;
    fz = (fz / r) * maxR;
  }
  const now = Date.now();
  if (room.flares.length >= 12) {
    room.flares.shift();
  }
  room.flares.push({
    id: nextId('flare'),
    ownerId: player.id,
    x: r2(fx),
    z: r2(fz),
    createdAt: now,
    expiresAt: now + 55_000,
  });
  room.flaresVer += 1;
  room.events.push({
    type: 'flare',
    x: r2(fx),
    z: r2(fz),
    attackerId: player.id,
    label: 'Сигнальний вогонь!',
  });
  return true;
}

function deleteRoom(room: RoomState) {
  room.players.clear();
  room.inputs.clear();
  room.disconnectedPlayers.clear();
  room.generatedChunks.clear();
  room.exploredCells.clear();
  room.exploredCellsOrder = [];
  room.resources = [];
  room.structures = [];
  room.flares = [];
  room.enemies = [];
  room.projectiles = [];
  room.pings = [];
  room.waypoints = [];
  room.events = [];
  rooms.delete(room.id);
}

function tickRoom(room: RoomState, dt: number, now: number, io: SocketIOServer) {
  // Prune expired disconnected reconnect slots
  for (const [cid, entry] of room.disconnectedPlayers.entries()) {
    if (now > entry.expiresAt) {
      room.disconnectedPlayers.delete(cid);
    }
  }

  if (room.players.size === 0) {
    room.events.length = 0;
    room.projectiles.length = 0;
    const keepAliveUntil =
      room.phase === 'gameover'
        ? 15_000
        : room.disconnectedPlayers.size > 0
          ? 75_000
          : 45_000;
    if (room.emptySince && now - room.emptySince > keepAliveUntil) {
      deleteRoom(room);
    }
    return;
  }
  room.emptySince = null;

  if (room.phase === 'gameover') {
    if (room.events.length > 0) {
      io.to(room.id).emit('game:events', room.events);
      room.events = [];
    }
    room.projectiles.length = 0;
    room.pings.length = 0;
    return;
  }

  // Stream procedural chunks around exploring players
  ensureChunksAroundPlayers(room);

  // Step server-authoritative Carpathian weather state machine (CLEAR <-> OVERCAST <-> SNOWFALL <-> BLIZZARD)
  stepWeatherState(room.weather, room.weatherCursor, dt, room.phase === 'night');

  // Expire old pings
  const prevPingsLen = room.pings.length;
  room.pings = room.pings.filter((p) => p.expiresAt > now);
  if (room.pings.length !== prevPingsLen) {
    room.pingsVer += 1;
  }

  // Expire burned-out signal flares
  const prevFlaresLen = room.flares.length;
  room.flares = room.flares.filter((f) => f.expiresAt > now);
  if (room.flares.length !== prevFlaresLen) {
    room.flaresVer += 1;
  }

  // Respawn depleted resources
  for (const res of room.resources) {
    if (res.respawnAt > 0 && now >= res.respawnAt) {
      res.respawnAt = 0;
      res.hp = res.maxHp;
    }
  }

  // Periodically replenish forest deer herd & prowling night/blizzard wolves
  const blizzardStrength = computeBlizzardStrength(room.weather);
  if (now - room.lastWildlifeSpawnAt > 26_000) {
    room.lastWildlifeSpawnAt = now;
    spawnForestWildlife(room, 6);
    if (room.phase === 'night' || blizzardStrength >= 0.4) {
      const targetWolves = Math.min(4, 2 + (room.dayCount >= 2 ? 1 : 0));
      spawnForestWolves(room, targetWolves);
    }
  }

  // Phase timer & Hearth fuel burn
  room.phaseTimeLeft -= dt;
  const fuelDrain = room.phase === 'night' ? 0.55 : 0.22;
  room.hearthFuel = Math.max(0, room.hearthFuel - fuelDrain * dt);

  if (room.phase === 'day' && room.phaseTimeLeft <= 0) {
    room.phase = 'night';
    room.phaseDuration = NIGHT_DURATION;
    room.phaseTimeLeft = NIGHT_DURATION;
    room.events.push({
      type: 'wave',
      x: 0,
      z: 0,
      label: `Ніч ${room.dayCount}: бережіться холоду й заметілі`,
    });
  } else if (room.phase === 'night' && room.phaseTimeLeft <= 0) {
    room.phase = 'day';
    room.dayCount += 1;
    room.phaseDuration = DAY_DURATION;
    room.phaseTimeLeft = DAY_DURATION;
    for (const pl of room.players.values()) {
      if (!pl.downed) {
        pl.hp = Math.min(pl.maxHp, Math.round(pl.hp + 12));
      }
    }
    room.events.push({
      type: 'wave',
      x: 0,
      z: 0,
      label: `Світанок! День ${room.dayCount}`,
    });
  }

  const safeRadius = getHearthSafeRadius(room.hearthFuel, room.hearthLevel);

  // Update players
  const playersArr = Array.from(room.players.values());
  for (const player of playersArr) {
    const input = room.inputs.get(player.id);

    if (player.downed) {
      player.vx = 0;
      player.vz = 0;
      player.y = 0;
      player.vyY = 0;
      player.downTimer -= dt;

      // Check proximity revive from any alive teammate
      const helper = playersArr.find(
        (other) =>
          other.id !== player.id &&
          !other.downed &&
          Math.hypot(other.x - player.x, other.z - player.z) < 2.8
      );
      if (helper) {
        player.reviveProgress = Math.min(1, player.reviveProgress + dt * 0.45);
        if (player.reviveProgress >= 1) {
          player.downed = false;
          player.hp = Math.round(player.maxHp * 0.55);
          player.reviveProgress = 0;
          player.downTimer = 0;
          room.events.push({
            type: 'revive',
            x: player.x,
            z: player.z,
            label: `${helper.name} підняв ${player.name}!`,
          });
        }
      } else {
        player.reviveProgress = Math.max(0, player.reviveProgress - dt * 0.15);
      }
      continue;
    }

    // Movement & Collision (identical solver to client-side prediction)
    if (input) {
      const stepped = stepPlayerMovement(
        player.x,
        player.z,
        input.moveX,
        input.moveZ,
        input.sprint,
        player.hunger,
        dt,
        room.resources,
        room.structures
      );
      player.x = stepped.x;
      player.z = stepped.z;
      player.vx = stepped.vx;
      player.vz = stepped.vz;
      player.rotY = input.rotY;
      player.windShield = input.windShield;
      player.ackSeq = input.seq;
      if (player.y > 0 || player.vyY > 0) {
        player.vyY -= 10 * dt;
        player.y = Math.max(0, player.y + player.vyY * dt);
        if (player.y === 0) player.vyY = 0;
      }
      if (input.sprint && Math.hypot(input.moveX, input.moveZ) > 0.05) {
        player.hunger = Math.max(0, player.hunger - 1.4 * dt);
      }
    }

    // Enforce Lean-To Shelter strong windShield occlusion (>= 0.95) server-side
    const inLeanTo = isInsideLeanToShelter(player.x, player.z, room.structures);
    if (inLeanTo) {
      player.windShield = Math.max(player.windShield ?? 0, LEAN_TO_SHELTER_WIND_SHIELD);
    }

    // Active campfire cooking session tick
    const distToHearth = Math.hypot(player.x, player.z);
    const cookSession = playerCookingSessions.get(player);
    if (cookSession) {
      const stillValid =
        room.hearthFuel > 4 &&
        distToHearth <= CAMPFIRE_COOK_RADIUS + 0.6 &&
        countItemInInventory(player.inventory, cookSession.item) > 0;
      if (!stillValid) {
        playerCookingSessions.delete(player);
        player.cookingItem = null;
        player.cookingProgress = 0;
      } else {
        const prog = Math.min(1, (now - cookSession.startedAt) / cookSession.durationMs);
        player.cookingItem = cookSession.item;
        player.cookingProgress = prog;
        if (prog >= 1) {
          playerCookingSessions.delete(player);
          player.cookingItem = null;
          player.cookingProgress = 0;
          if (consumeItemFromInventory(player.inventory, cookSession.item, 1)) {
            const outId: ItemId = cookSession.item === 'meat' ? 'cooked_meat' : 'cooked_berry';
            addItemToInventory(player.inventory, outId, 1);
            syncPlayerInventoryMeta(player);
            room.events.push({
              type: 'cook',
              x: 0,
              z: 0,
              attackerId: player.id,
              label: `+1 ${ITEMS[outId].name}`,
            });
          }
        }
      }
    } else {
      player.cookingItem = null;
      player.cookingProgress = 0;
    }

    // Warmth buff from hot campfire food
    const warmthUntil = playerWarmthUntil.get(player) ?? 0;
    const warmthLeftSec = warmthUntil > now ? (warmthUntil - now) / 1000 : 0;
    player.warmthLeft = warmthLeftSec > 0 ? Math.ceil(warmthLeftSec) : 0;
    const hasFoodWarmth = warmthLeftSec > 0;
    if (hasFoodWarmth) {
      player.hp = Math.min(player.maxHp, player.hp + 1.5 * dt);
    }

    // Hunger, dynamic Bonfire Safe-Light warmth, and Carpathian wind-chill
    player.hunger = Math.max(0, player.hunger - 0.32 * dt);
    const nearHearthWarmth = room.hearthFuel > 10 && distToHearth <= safeRadius;
    if (nearHearthWarmth) {
      player.hp = Math.min(player.maxHp, player.hp + 2.4 * dt);
    }

    let nearTent = false;
    for (const st of room.structures) {
      if (st.kind === 'tent' && Math.hypot(player.x - st.x, player.z - st.z) < 6.5) {
        nearTent = true;
        player.hp = Math.min(player.maxHp, player.hp + 5.5 * dt);
      }
    }

    const nearFlare = room.flares.some(
      (f) => Math.hypot(player.x - f.x, player.z - f.z) < 5.5
    );
    const hasTorch = player.equippedItem === 'torch';
    const hasWarmCloak = countItemInInventory(player.inventory, 'warm_cloak') > 0;

    // Server-authoritative wind chill (reduced by windShield from rocks/trees/Lean-To shelter & hot food)
    const windChillRate = computeWindChillDrain(
      room.weather.temperatureC,
      room.weather.windSpeed,
      player.windShield ?? 0,
      hasWarmCloak,
      nearHearthWarmth || nearTent || nearFlare
    );
    if (windChillRate > 0.01) {
      const foodMul = hasFoodWarmth ? 0.45 : 1.0;
      player.hp -= windChillRate * (hasTorch ? 0.65 : 1.0) * foodMul * dt;
      if (room.weather.current === 'BLIZZARD' && (player.windShield ?? 0) < 0.35) {
        const prevWarn = lastColdWarnAt.get(player) ?? 0;
        if (now - prevWarn > 9500) {
          lastColdWarnAt.set(player, now);
          room.events.push({
            type: 'notice',
            x: player.x,
            z: player.z,
            label: 'Заметіль пробирає до кісток! Шукайте курінь або Ватру',
          });
        }
      }
    }

    if (room.phase === 'night' && distToHearth > safeRadius + 1.5 && !hasTorch && !nearTent && !nearFlare) {
      const chillRate =
        1.2 + (room.hearthFuel <= 0 ? 1.1 : 0) + Math.min(0.9, Math.max(0, room.dayCount - 1) * 0.14);
      const shelterMul = inLeanTo ? 0.25 : 1.0;
      const foodMul = hasFoodWarmth ? 0.45 : 1.0;
      player.hp -= chillRate * (hasWarmCloak ? 0.45 : 1) * shelterMul * foodMul * dt;
      if (!inLeanTo) {
        const prevWarn = lastColdWarnAt.get(player) ?? 0;
        if (now - prevWarn > 9000) {
          lastColdWarnAt.set(player, now);
          room.events.push({
            type: 'notice',
            x: player.x,
            z: player.z,
            label: 'Темрява морозить! Поверніться до ватри або в курінь',
          });
        }
      }
    }

    if (player.hunger <= 0) {
      player.hp -= 1.2 * dt;
    }

    // Freezing winter lake hazard: rapid warmth/satiety loss & cold water damage
    if (waterDepthAt(player.x, player.z) > 0.05) {
      player.hunger = Math.max(0, player.hunger - 2.1 * dt);
      player.hp -= 2.2 * dt;
      const prevWarn = lastColdWarnAt.get(player) ?? 0;
      if (now - prevWarn > 5500) {
        lastColdWarnAt.set(player, now);
        room.events.push({
          type: 'notice',
          x: player.x,
          z: player.z,
          label: 'Крижана вода! Швидко вийдіть на берег',
        });
      }
    }

    if (player.hp <= 0) {
      player.hp = 0;
      player.downed = true;
      player.downTimer = 30;
      player.reviveProgress = 0;
      playerCookingSessions.delete(player);
      player.cookingItem = null;
      player.cookingProgress = 0;
    }
  }

  // Structures tick: Hunting Traps catch forest game & Towers defend camp against predators
  for (const st of room.structures) {
    if (st.kind === 'trap') {
      if (!st.trapHasCatch && st.trapReadyAt && now >= st.trapReadyAt) {
        st.trapHasCatch = true;
        room.structuresVer += 1;
      }
      continue;
    }
    if (st.kind !== 'tower') continue;
    if (now - st.lastFireAt < 1300) continue;

    let closestEnemy: EnemyState | null = null;
    let bestDist = 14.5;
    for (const en of room.enemies) {
      if (en.kind === 'deer') continue; // Towers don't shoot peaceful deer
      const d = Math.hypot(en.x - st.x, en.z - st.z);
      if (d < bestDist) {
        bestDist = d;
        closestEnemy = en;
      }
    }
    if (closestEnemy) {
      st.lastFireAt = now;
      const dx = closestEnemy.x - st.x;
      const dz = closestEnemy.z - st.z;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      const speed = 19;
      room.projectiles.push({
        id: nextId('prj'),
        from: 'tower',
        ownerId: st.ownerId,
        x: st.x,
        z: st.z,
        vx: (dx / len) * speed,
        vz: (dz / len) * speed,
        damage: 24,
        ttl: 1.1,
      });
      room.events.push({ type: 'shoot', x: st.x, z: st.z });
    }
  }

  // Update projectiles
  const survivingProjectiles: ProjectileState[] = [];
  for (const p of room.projectiles) {
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    p.ttl -= dt;
    if (p.ttl <= 0) {
      continue;
    }

    if (p.from === 'enemy') {
      let hitPlayer: PlayerState | null = null;
      for (const pl of playersArr) {
        if (pl.downed) continue;
        if (Math.hypot(pl.x - p.x, pl.z - p.z) <= 0.75) {
          hitPlayer = pl;
          break;
        }
      }
      if (hitPlayer) {
        hitPlayer.hp = Math.max(0, hitPlayer.hp - p.damage);
        room.events.push({
          type: 'hurt',
          x: hitPlayer.x,
          z: hitPlayer.z,
          label: `-${p.damage}`,
        });
        if (hitPlayer.hp <= 0) {
          hitPlayer.downed = true;
          hitPlayer.downTimer = 30;
          hitPlayer.reviveProgress = 0;
        }
        continue;
      }
      survivingProjectiles.push(p);
      continue;
    }

    let hitEnemy: EnemyState | null = null;
    for (const en of room.enemies) {
      const hitRad = en.kind === 'deer' ? 1.05 : 0.95;
      if (Math.hypot(en.x - p.x, en.z - p.z) <= hitRad) {
        hitEnemy = en;
        break;
      }
    }

    if (hitEnemy) {
      hitEnemy.hp -= p.damage;
      room.events.push({
        type: 'hit',
        x: hitEnemy.x,
        z: hitEnemy.z,
        label: `-${p.damage}`,
        impactMaterial: 'living',
      });
      if (hitEnemy.hp <= 0) {
        room.totalKills += 1;
        const owner = room.players.get(p.ownerId);
        if (owner) owner.kills += 1;
        awardEnemyLoot(room, owner, hitEnemy);
      }
      continue;
    }

    survivingProjectiles.push(p);
  }
  room.projectiles = survivingProjectiles;

  // Overworld state-driven wildlife AI (Deer: IDLE/GRAZE/ALERT/FLEE; Wolves: IDLE/GRAZE/STALK/FLEE)
  room.enemies = room.enemies.filter((e) => e.hp > 0);
  const wildlifeThreats: WildlifePlayerThreat[] = playersArr.map((p) => ({
    id: p.id,
    x: p.x,
    z: p.z,
    speed: Math.hypot(p.vx, p.vz),
    downed: p.downed,
    holdingTorch: p.equippedItem === 'torch',
  }));

  for (const en of room.enemies) {
    if (en.kind !== 'deer' && en.kind !== 'wolf' && en.kind !== 'alpha') continue;
    let brain = wildlifeBrains.get(en);
    if (!brain) {
      brain = createWildlifeBrain(en);
      wildlifeBrains.set(en, brain);
    }
    const stepRes = stepWildlifeEntity(en, brain, {
      dt,
      now,
      isNight: room.phase === 'night',
      blizzardStrength,
      hearthFuel: room.hearthFuel,
      hearthSafeRadius: safeRadius,
      players: wildlifeThreats,
      flares: room.flares,
    });
    if (stepRes.attackPlayerId && stepRes.attackDamage) {
      const target = room.players.get(stepRes.attackPlayerId);
      if (target && !target.downed) {
        target.hp = Math.max(0, target.hp - stepRes.attackDamage);
        room.events.push({
          type: 'hurt',
          x: target.x,
          z: target.z,
          label: `Вовк: -${stepRes.attackDamage}`,
        });
        if (target.hp <= 0) {
          target.downed = true;
          target.downTimer = 30;
          target.reviveProgress = 0;
        }
      }
    }
  }

  // Remove defeated wildlife
  room.enemies = room.enemies.filter((e) => e.hp > 0);

  // Remove destroyed structures
  const prevStructLen = room.structures.length;
  room.structures = room.structures.filter((s) => s.hp > 0);
  if (room.structures.length !== prevStructLen) {
    room.structuresVer += 1;
  }

  // Check Game Over
  const anyAliveOrRevivable = playersArr.some((p) => !p.downed || p.downTimer > 0);
  if (room.hearthHp <= 0 || !anyAliveOrRevivable) {
    room.phase = 'gameover';
  }

  // Adaptive congestion-aware delta broadcast + events
  emitRoomStateToClients(room, now, io);
  if (room.events.length > 0) {
    if (room.events.length > 64) {
      room.events.splice(0, room.events.length - 64);
    }
    io.to(room.id).emit('game:events', room.events);
    room.events = [];
  }
}

async function startServer() {
  const app = express();
  const httpServer = createHttpServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: '*' },
    perMessageDeflate: { threshold: 1024 },
    pingInterval: 10000,
    pingTimeout: 25000,
  });

  app.use(express.json());

  app.get('/api/rooms', (_req, res) => {
    const list: RoomSummary[] = Array.from(rooms.values())
      .filter((r) => r.players.size > 0 && r.players.size < MAX_PLAYERS_PER_ROOM)
      .map((r) => ({
        roomId: r.id,
        playerCount: r.players.size,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        dayCount: r.dayCount,
        phase: r.phase,
      }));
    res.json({ rooms: list });
  });

  io.on('connection', (socket) => {
    let currentRoomId: string | null = null;
    let currentClientId: string | null = null;

    const leaveCurrentRoom = (preserveForReconnect = false) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (room) {
        const leavingPlayer = room.players.get(socket.id);
        if (preserveForReconnect && leavingPlayer && currentClientId && room.phase !== 'gameover') {
          leavingPlayer.vx = 0;
          leavingPlayer.vz = 0;
          room.disconnectedPlayers.set(currentClientId, {
            player: leavingPlayer,
            expiresAt: Date.now() + 60_000,
          });
        }
        room.players.delete(socket.id);
        room.inputs.delete(socket.id);
        clientSyncs.delete(socket.id);
        if (room.players.size === 0) {
          room.emptySince = Date.now();
        }
        emitRoomStateToClients(room, Date.now(), io, true);
      }
      socket.leave(currentRoomId);
      currentRoomId = null;
    };

    socket.on(
      'room:join',
      (
        payload: { roomId?: string; playerName?: string; clientId?: string; skinId?: PlayerSkinId },
        ack?: (res: { ok: boolean; roomId?: string; playerId?: string; error?: string }) => void
      ) => {
        leaveCurrentRoom(false);

        const requestedCode = (payload?.roomId || '').trim().toUpperCase().slice(0, 8);
        const roomId = requestedCode || randomRoomCode();
        let room = rooms.get(roomId);
        if (!room) {
          room = createRoom(roomId);
        }

        const clientKey = (payload?.clientId || '').trim().slice(0, 48);
        const restored = clientKey ? room.disconnectedPlayers.get(clientKey) : undefined;
        if (restored) {
          room.disconnectedPlayers.delete(clientKey);
        }

        if (!restored && room.players.size >= MAX_PLAYERS_PER_ROOM) {
          ack?.({ ok: false, error: 'Кімната заповнена (макс. 4 гравці)' });
          return;
        }

        const slot = restored ? restored.player.slot : findAvailableSlot(room);
        const cleanName =
          (payload?.playerName || '').trim().slice(0, 16) ||
          restored?.player.name ||
          `Мандрівник ${slot + 1}`;
        const chosenSkinId: PlayerSkinId = isValidPlayerSkinId(payload?.skinId)
          ? payload.skinId
          : restored?.player.skinId ?? resolvePlayerSkin(undefined, slot).id;
        const angle = (slot / MAX_PLAYERS_PER_ROOM) * Math.PI * 2;

        const player: PlayerState = restored
          ? {
              ...restored.player,
              id: socket.id,
              name: cleanName,
              skinId: chosenSkinId,
              vx: 0,
              vz: 0,
              y: 0,
              vyY: 0,
              ackSeq: 0,
            }
          : {
              id: socket.id,
              name: cleanName,
              slot,
              skinId: chosenSkinId,
              x: Math.cos(angle) * 4.5,
              z: Math.sin(angle) * 4.5,
              y: 0,
              vyY: 0,
              rotY: angle + Math.PI,
              vx: 0,
              vz: 0,
              hp: 100,
              maxHp: 100,
              hunger: 100,
              maxHunger: 100,
              wood: 6,
              stone: 4,
              berries: 2,
              inventory: createEmptyInventory(),
              activeSlot: 0,
              equippedItem: 'stone_axe',
              downed: false,
              downTimer: 0,
              reviveProgress: 0,
              swingAt: 0,
              attackType: 'combo',
              comboIndex: 0,
              tool: 'axe',
              kills: 0,
              windShield: 0,
              ackSeq: 0,
            };

        if (!restored) {
          initStarterInventory(player);
        } else {
          syncPlayerInventoryMeta(player);
        }

        room.players.set(socket.id, player);
        room.inputs.set(socket.id, {
          moveX: 0,
          moveZ: 0,
          rotY: player.rotY,
          sprint: false,
          jump: false,
          windShield: 0,
          seq: 0,
          lastActionAt: 0,
          attackStartedAt: 0,
          lastWhistleAt: 0,
        });
        clientSyncs.set(socket.id, createFreshClientSync());
        room.emptySince = null;

        currentRoomId = roomId;
        currentClientId = clientKey || null;
        socket.join(roomId);
        ack?.({ ok: true, roomId, playerId: socket.id });
        emitRoomStateToClients(room, Date.now(), io, true);
        if (!restored) {
          io.to(roomId).emit('chat:msg', {
            id: nextId('msg'),
            sender: 'Ватра',
            slot: 0,
            text: `${cleanName} приєднався до табору`,
            ts: Date.now(),
          } satisfies ChatMessage);
        }
      }
    );

    socket.on('net:ping', (sentAt: number, ack?: (ts: number) => void) => {
      if (typeof ack === 'function') {
        ack(typeof sentAt === 'number' ? sentAt : Date.now());
      }
    });

    socket.on(
      'player:input',
      (data: {
        moveX: number;
        moveZ: number;
        rotY: number;
        sprint: boolean;
        jump?: boolean;
        tool?: ToolMode;
        windShield?: number;
        seq?: number;
      }) => {
        if (!currentRoomId) return;
        const room = rooms.get(currentRoomId);
        if (!room) return;
        const player = room.players.get(socket.id);
        const input = room.inputs.get(socket.id);
        if (!player || !input) return;

        input.moveX = Math.max(-1, Math.min(1, Number(data.moveX) || 0));
        input.moveZ = Math.max(-1, Math.min(1, Number(data.moveZ) || 0));
        input.rotY = Number.isFinite(data.rotY) ? data.rotY : input.rotY;
        input.sprint = Boolean(data.sprint);
        const jump = Boolean(data.jump);
        if (jump && !input.jump && !player.downed && player.y <= 0.01) {
          player.vyY = 4.25;
        }
        input.jump = jump;
        if (typeof data.windShield === 'number' && Number.isFinite(data.windShield)) {
          input.windShield = Math.max(0, Math.min(MAX_WIND_SHIELD, data.windShield));
        }
        if (typeof data.seq === 'number' && Number.isFinite(data.seq)) {
          input.seq = Math.max(input.seq, Math.floor(data.seq));
        }
        if (data.tool) {
          player.tool = data.tool;
        }
      }
    );

    socket.on('inventory:selectSlot', (data: { slot: number }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const player = room.players.get(socket.id);
      if (!player) return;

      const idx = Math.floor(Number(data?.slot));
      if (!Number.isInteger(idx) || idx < 0 || idx >= HOTBAR_SIZE) return;
      player.activeSlot = idx;
      syncPlayerInventoryMeta(player);
    });

    socket.on('inventory:move', (data: { fromSlot: number; toSlot: number }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const player = room.players.get(socket.id);
      if (!player) return;

      const fromIdx = Math.floor(Number(data?.fromSlot));
      const toIdx = Math.floor(Number(data?.toSlot));
      if (
        !Number.isInteger(fromIdx) ||
        !Number.isInteger(toIdx) ||
        fromIdx < 0 ||
        fromIdx >= INVENTORY_SIZE ||
        toIdx < 0 ||
        toIdx >= INVENTORY_SIZE ||
        fromIdx === toIdx
      ) {
        return;
      }

      const src = player.inventory[fromIdx];
      const dst = player.inventory[toIdx];
      if (!src) return;

      if (dst && dst.itemId === src.itemId) {
        const maxStack = ITEMS[src.itemId].maxStack;
        if (dst.count < maxStack) {
          const moveCount = Math.min(src.count, maxStack - dst.count);
          dst.count += moveCount;
          src.count -= moveCount;
          if (src.count <= 0) {
            player.inventory[fromIdx] = null;
          }
          syncPlayerInventoryMeta(player);
          return;
        }
      }

      player.inventory[toIdx] = src;
      player.inventory[fromIdx] = dst ?? null;
      syncPlayerInventoryMeta(player);
    });

    socket.on('inventory:craft', (data: { recipeId: string }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;

      const recipe = CRAFT_RECIPES.find((r) => r.id === data?.recipeId);
      if (!recipe) return;

      const hasAll = recipe.ingredients.every(
        (ing) => countItemInInventory(player.inventory, ing.itemId) >= ing.count
      );
      if (!hasAll) return;

      // Consume ingredients
      for (const ing of recipe.ingredients) {
        consumeItemFromInventory(player.inventory, ing.itemId, ing.count);
      }

      const added = addItemToInventory(player.inventory, recipe.outputItemId, recipe.outputCount);
      if (added <= 0) {
        // Refund if completely full
        for (const ing of recipe.ingredients) {
          addItemToInventory(player.inventory, ing.itemId, ing.count);
        }
        room.events.push({
          type: 'notice',
          x: player.x,
          z: player.z,
          label: 'Немає місця!',
        });
        return;
      }

      syncPlayerInventoryMeta(player);
      const outDef = ITEMS[recipe.outputItemId];
      room.events.push({
        type: 'craft',
        x: player.x,
        z: player.z,
        label: `+${added} ${outDef.shortName}`,
      });
    });

    socket.on('inventory:use', (data?: { slot?: number }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;

      const slotIdx =
        typeof data?.slot === 'number' && Number.isInteger(data.slot)
          ? data.slot
          : player.activeSlot;

      if (slotIdx >= 0 && slotIdx < INVENTORY_SIZE) {
        const slotItem = player.inventory[slotIdx];
        if (slotItem) {
          if (slotItem.itemId === 'flare') {
            throwSignalFlare(room, player);
            return;
          }
          const def = ITEMS[slotItem.itemId];
          if (def.category === 'consumable') {
            useConsumableItem(room, player, slotItem.itemId);
            return;
          }
          // If clicked on a tool/weapon/kit in hotbar, equip it
          if (slotIdx < HOTBAR_SIZE) {
            player.activeSlot = slotIdx;
            syncPlayerInventoryMeta(player);
            return;
          }
        }
      }

      // Fallback quick heal: prefer Healing Salve -> Cooked food -> Raw food -> Ration
      if (
        !useConsumableItem(room, player, 'healing_salve') &&
        !useConsumableItem(room, player, 'cooked_meat') &&
        !useConsumableItem(room, player, 'cooked_berry') &&
        !useConsumableItem(room, player, 'meat') &&
        !useConsumableItem(room, player, 'berry')
      ) {
        useConsumableItem(room, player, 'ration');
      }
    });

    socket.on('player:whistle', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      const input = room.inputs.get(socket.id);
      if (!player || !input || player.downed) return;

      const now = Date.now();
      if (now - input.lastWhistleAt < 1600) return;
      input.lastWhistleAt = now;

      // Pure 3D acoustic co-op whistle event — no arcade HUD marker!
      room.events.push({
        type: 'whistle',
        x: r2(player.x),
        z: r2(player.z),
        attackerId: player.id,
      });
    });

    socket.on('player:flare', (data?: { aimX?: number; aimZ?: number }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;
      throwSignalFlare(room, player, data?.aimX, data?.aimZ);
    });

    socket.on('player:attackStart', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      const input = room.inputs.get(socket.id);
      if (
        !player ||
        !input ||
        player.downed ||
        (player.equippedItem !== 'stone_axe' &&
          player.equippedItem !== 'improved_axe' &&
          player.equippedItem !== 'runic_axe') ||
        input.attackStartedAt > 0
      ) return;
      const startedAt = Date.now();
      input.attackStartedAt = startedAt;
      player.swingAt = startedAt;
      player.attackType = 'charging';
      player.tool = 'axe';
    });

    socket.on('player:action', (data: PlayerActionPayload) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      const input = room.inputs.get(socket.id);
      if (!player || !input || player.downed) return;

      const now = Date.now();
      const heldItem = player.equippedItem;

      // If holding a signal flare, throw/light it on left click
      if (heldItem === 'flare' && data?.mode !== 'bow') {
        input.attackStartedAt = 0;
        if (now - input.lastActionAt < 500) return;
        input.lastActionAt = now;
        throwSignalFlare(room, player, data?.aimX, data?.aimZ);
        return;
      }

      // If holding a consumable on left-click, consume it
      if (heldItem && ITEMS[heldItem]?.category === 'consumable' && data?.mode !== 'bow') {
        input.attackStartedAt = 0;
        if (player.attackType === 'charging') player.attackType = 'combo';
        if (now - input.lastActionAt < 350) return;
        input.lastActionAt = now;
        useConsumableItem(room, player, heldItem);
        return;
      }

      const wantsBow = data?.mode === 'bow' || heldItem === 'hunting_bow';
      const requestedHeavy =
        !wantsBow &&
        data?.attackType === 'heavy' &&
        (heldItem === 'stone_axe' || heldItem === 'improved_axe' || heldItem === 'runic_axe') &&
        input.attackStartedAt > 0 &&
        now - input.attackStartedAt >= 600;
      const attackType: AttackType = wantsBow ? 'bow' : requestedHeavy ? 'heavy' : 'combo';
      const comboIndex = Math.max(0, Math.min(2, Math.floor(Number(data?.comboIndex) || 0)));
      const cooldown = wantsBow ? 440 : requestedHeavy ? 650 : 370;
      if (now - input.lastActionAt < cooldown) {
        input.attackStartedAt = 0;
        if (player.attackType === 'charging') player.attackType = 'combo';
        return;
      }
      input.lastActionAt = now;
      input.attackStartedAt = 0;
      player.swingAt = now;
      player.attackType = attackType;
      player.comboIndex = comboIndex;

      const dxAim = Number(data?.aimX ?? Math.sin(player.rotY));
      const dzAim = Number(data?.aimZ ?? Math.cos(player.rotY));
      const aimLen = Math.max(0.001, Math.hypot(dxAim, dzAim));
      const dirX = dxAim / aimLen;
      const dirZ = dzAim / aimLen;
      player.rotY = Math.atan2(dirX, dirZ);

      if (wantsBow) {
        const hasBow = countItemInInventory(player.inventory, 'hunting_bow') > 0;
        if (!hasBow) {
          room.events.push({
            type: 'notice',
            x: player.x,
            z: player.z,
            label: 'Скрафтіть лук (I)',
          });
          return;
        }
        if (!consumeItemFromInventory(player.inventory, 'arrow', 1)) {
          room.events.push({
            type: 'notice',
            x: player.x,
            z: player.z,
            label: 'Немає стріл!',
          });
          return;
        }
        syncPlayerInventoryMeta(player);

        const speed = 24;
        room.projectiles.push({
          id: nextId('prj'),
          from: 'player',
          ownerId: player.id,
          x: player.x + dirX * 0.7,
          z: player.z + dirZ * 0.7,
          vx: dirX * speed,
          vz: dirZ * speed,
          damage: 28,
          ttl: 1.05,
        });
        room.events.push({
          type: 'shoot',
          x: player.x,
          z: player.z,
        });
        return;
      }

      // Melee / Harvest (damage scales with equipped item; requires forward aim alignment)
      const meleeDamage =
        heldItem === 'runic_axe'
          ? 48
          : heldItem === 'improved_axe'
            ? 34
            : heldItem === 'stone_axe'
              ? 30
              : heldItem === 'torch'
                ? 22
                : 16;
      const finalMeleeDamage = requestedHeavy ? Math.round(meleeDamage * 1.65) : meleeDamage;

      let hitSomething = false;
      for (const en of room.enemies) {
        const ex = en.x - player.x;
        const ez = en.z - player.z;
        const d = Math.hypot(ex, ez);
        const hitRange = 3.3 * (requestedHeavy ? 1.35 : 1);
        if (d <= hitRange) {
          const dot = d < 0.85 ? 1 : (ex * dirX + ez * dirZ) / d;
          if (dot >= 0.28) {
            const impactX = en.x;
            const impactZ = en.z;
            en.hp -= finalMeleeDamage;
            if (requestedHeavy) {
              const pushX = en.x + dirX * 1.05;
              const pushZ = en.z + dirZ * 1.05;
              const radius = Math.hypot(pushX, pushZ);
              const scale = radius > WORLD_RADIUS - 1.2 ? (WORLD_RADIUS - 1.2) / radius : 1;
              en.x = pushX * scale;
              en.z = pushZ * scale;
            }
            hitSomething = true;
            room.events.push({
              type: 'hit',
              x: impactX,
              z: impactZ,
              label: `-${finalMeleeDamage}`,
              attackerId: player.id,
              attackType,
              comboIndex,
              impactMaterial: 'living',
            });
            if (en.hp <= 0) {
              room.totalKills += 1;
              player.kills += 1;
              awardEnemyLoot(room, player, en);
            }
          }
        }
      }
      if (hitSomething) return;

      // Harvest closest overworld resource node within melee reach AND aim cone
      let bestRes: ResourceNodeState | null = null;
      let bestDist = 3.35 * (requestedHeavy ? 1.35 : 1);
      for (const res of room.resources) {
        if (res.respawnAt > 0) continue;
        const rx = res.x - player.x;
        const rz = res.z - player.z;
        const d = Math.hypot(rx, rz);
        const reach =
          ((res.kind === 'tree' || res.kind === 'rock' ? 3.25 : 2.9) + (res.scale - 1) * 0.45) *
          (requestedHeavy ? 1.35 : 1);
        if (d <= reach && d < bestDist) {
          const dot = d < 1.15 ? 1 : (rx * dirX + rz * dirZ) / d;
          if (dot >= 0.35) {
            bestDist = d;
            bestRes = res;
          }
        }
      }
      if (bestRes) {
        const baseHarvestPower =
          heldItem === 'runic_axe'
            ? 34
            : heldItem === 'improved_axe'
              ? 33
              : heldItem === 'stone_axe'
                ? 22
                : 12;
        const harvestPower = requestedHeavy ? Math.round(baseHarvestPower * 1.55) : baseHarvestPower;
        bestRes.hp -= harvestPower;
        const impactMaterial: ImpactMaterial | undefined =
          bestRes.kind === 'tree' || bestRes.kind === 'berry' || bestRes.kind === 'charred_stump'
            ? 'wood'
            : bestRes.kind === 'rock'
              ? 'stone'
              : undefined;
        const impactMeta = {
          attackerId: player.id,
          attackType,
          comboIndex,
          impactMaterial,
        };

        if (bestRes.kind === 'tree') {
          addItemToInventory(player.inventory, 'wood', 2);
          room.events.push({ type: 'harvest', x: bestRes.x, z: bestRes.z, label: '+2 Дерево', ...impactMeta });
        } else if (bestRes.kind === 'rock') {
          addItemToInventory(player.inventory, 'stone', 2);
          const bonusLabels = ['+2 Камінь'];
          if (Math.random() < 0.38) {
            addItemToInventory(player.inventory, 'flint', 1);
            bonusLabels.push('+1 Кремінь');
          }
          if (Math.random() < 0.34) {
            addItemToInventory(player.inventory, 'coal', 1);
            bonusLabels.push('+1 Вугілля');
          }
          room.events.push({
            type: 'harvest',
            x: bestRes.x,
            z: bestRes.z,
            label: bonusLabels.join(' '),
            ...impactMeta,
          });
        } else if (bestRes.kind === 'berry') {
          addItemToInventory(player.inventory, 'berry', 2);
          room.events.push({ type: 'harvest', x: bestRes.x, z: bestRes.z, label: '+2 Ягоди', ...impactMeta });
        } else if (bestRes.kind === 'charred_stump') {
          addItemToInventory(player.inventory, 'coal', 1);
          addItemToInventory(player.inventory, 'wood', 1);
          room.events.push({
            type: 'harvest',
            x: bestRes.x,
            z: bestRes.z,
            label: '+1 Вугілля +1 Дерево',
            ...impactMeta,
          });
        }

        if (bestRes.hp <= 0) {
          if (bestRes.kind === 'tree') {
            addItemToInventory(player.inventory, 'wood', 2);
            room.events.push({
              type: 'tree_fall',
              x: bestRes.x,
              z: bestRes.z,
              attackerId: player.id,
              label: '+2 Дерево',
            });
          } else if (bestRes.kind === 'rock') {
            addItemToInventory(player.inventory, 'stone', 2);
            addItemToInventory(player.inventory, 'flint', 1);
            addItemToInventory(player.inventory, 'coal', 1);
            addItemToInventory(player.inventory, 'iron_scrap', 1);
            room.events.push({
              type: 'harvest',
              x: bestRes.x,
              z: bestRes.z,
              label: '+1 Кремінь +1 Вугілля +1 Залізо',
            });
          } else if (bestRes.kind === 'charred_stump') {
            addItemToInventory(player.inventory, 'coal', 2);
            room.events.push({ type: 'harvest', x: bestRes.x, z: bestRes.z, label: '+2 Вугілля' });
          }
          bestRes.respawnAt = bestRes.kind === 'charred_stump' ? now + 52_000 : now + 26_000;
        }
        syncPlayerInventoryMeta(player);
      }
    });

    socket.on('player:stoke', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;

      if (Math.hypot(player.x, player.z) > 5.5) return;
      if (!consumeItemFromInventory(player.inventory, 'wood', HEARTH_FUEL_COST_WOOD)) return;

      syncPlayerInventoryMeta(player);
      room.hearthFuel = Math.min(100, room.hearthFuel + 28);
      room.hearthHp = Math.min(room.hearthMaxHp, room.hearthHp + 28);
      room.events.push({ type: 'stoke', x: 0, z: 0, label: 'Ватра розгорілась!' });
    });

    socket.on('player:eat', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;

      // 1. Collect caught prey from nearby Hunting Trap
      const readyTrap = room.structures.find(
        (st) =>
          st.kind === 'trap' &&
          st.trapHasCatch &&
          Math.hypot(st.x - player.x, st.z - player.z) <= 3.4
      );
      if (readyTrap) {
        addItemToInventory(player.inventory, 'meat', 2);
        addItemToInventory(player.inventory, 'leather', 1);
        readyTrap.trapHasCatch = false;
        readyTrap.trapReadyAt = Date.now() + 42_000 + Math.floor(Math.random() * 16_000);
        room.structuresVer += 1;
        syncPlayerInventoryMeta(player);
        room.events.push({
          type: 'harvest',
          x: readyTrap.x,
          z: readyTrap.z,
          label: "Пастка: +2 М'ясо +1 Шкіра",
        });
        return;
      }

      // 2. Hearth upgrade when near bonfire
      const hearthDistance = Math.hypot(player.x, player.z);
      const upgradeCost =
        room.hearthLevel === 1
          ? { wood: 12, stone: 8, coal: 4 }
          : room.hearthLevel === 2
            ? { wood: 20, stone: 14, coal: 8 }
            : null;
      if (hearthDistance <= 4.8 && upgradeCost) {
        const canUpgrade =
          countItemInInventory(player.inventory, 'wood') >= upgradeCost.wood &&
          countItemInInventory(player.inventory, 'stone') >= upgradeCost.stone &&
          countItemInInventory(player.inventory, 'coal') >= upgradeCost.coal;
        if (canUpgrade) {
          consumeItemFromInventory(player.inventory, 'wood', upgradeCost.wood);
          consumeItemFromInventory(player.inventory, 'stone', upgradeCost.stone);
          consumeItemFromInventory(player.inventory, 'coal', upgradeCost.coal);
          room.hearthLevel += 1;
          room.hearthMaxHp += 60;
          room.hearthHp = Math.min(room.hearthMaxHp, room.hearthHp + 60);
          room.events.push({
            type: 'stoke',
            x: 0,
            z: 0,
            label: `Ватру покращено до рівня ${room.hearthLevel}!`,
          });
          syncPlayerInventoryMeta(player);
          return;
        }
      }

      // 3. Quick eat/heal fallback
      if (
        !useConsumableItem(room, player, 'healing_salve') &&
        !useConsumableItem(room, player, 'cooked_meat') &&
        !useConsumableItem(room, player, 'cooked_berry') &&
        !useConsumableItem(room, player, 'meat') &&
        !useConsumableItem(room, player, 'berry')
      ) {
        useConsumableItem(room, player, 'ration');
      }
    });

    socket.on('player:cook', (data?: { item?: 'meat' | 'berry' }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;
      if (playerCookingSessions.has(player)) return;

      const distToHearth = Math.hypot(player.x, player.z);
      if (distToHearth > CAMPFIRE_COOK_RADIUS) {
        room.events.push({
          type: 'notice',
          x: player.x,
          z: player.z,
          label: 'Підійдіть ближче до Ватри, щоб готувати',
        });
        return;
      }
      if (room.hearthFuel <= 4) {
        room.events.push({
          type: 'notice',
          x: player.x,
          z: player.z,
          label: 'Підкиньте дров у Ватру [F] для приготування',
        });
        return;
      }

      let rawItem: 'meat' | 'berry' | null = null;
      if (data?.item === 'meat' && countItemInInventory(player.inventory, 'meat') > 0) {
        rawItem = 'meat';
      } else if (data?.item === 'berry' && countItemInInventory(player.inventory, 'berry') > 0) {
        rawItem = 'berry';
      } else if (countItemInInventory(player.inventory, 'meat') > 0) {
        rawItem = 'meat';
      } else if (countItemInInventory(player.inventory, 'berry') > 0) {
        rawItem = 'berry';
      }

      if (!rawItem) {
        room.events.push({
          type: 'notice',
          x: player.x,
          z: player.z,
          label: "Немає сирого м'яса або ягід для смаження",
        });
        return;
      }

      const now = Date.now();
      playerCookingSessions.set(player, {
        item: rawItem,
        startedAt: now,
        durationMs: COOKING_DURATION_MS,
      });
      player.cookingItem = rawItem;
      player.cookingProgress = 0.02;
      room.events.push({
        type: 'cook',
        x: 0,
        z: 0,
        attackerId: player.id,
      });
    });

    socket.on('player:build', (data: { kind: StructureKind; x: number; z: number; rotY: number }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room || room.phase === 'gameover') return;
      const player = room.players.get(socket.id);
      if (!player || player.downed) return;

      const cost = STRUCTURE_COSTS[data.kind];
      if (!cost) return;

      const bx = Number(data.x);
      const bz = Number(data.z);
      if (!Number.isFinite(bx) || !Number.isFinite(bz)) return;
      if (Math.hypot(bx - player.x, bz - player.z) > 8.5) return;
      if (Math.hypot(bx, bz) < HEARTH_RADIUS + 1.5) return;

      const overlaps = room.structures.some((s) => Math.hypot(s.x - bx, s.z - bz) < 2.1);
      if (overlaps) return;

      const kitItemId: ItemId =
        data.kind === 'wall'
          ? 'wall_kit'
          : data.kind === 'tower'
            ? 'tower_kit'
            : data.kind === 'trap'
              ? 'trap_kit'
              : data.kind === 'shelter'
                ? 'shelter_kit'
                : 'tent_kit';

      if (!consumeItemFromInventory(player.inventory, kitItemId, 1)) {
        // Fallback: allow building directly if player carries raw materials
        if (
          countItemInInventory(player.inventory, 'wood') < cost.wood ||
          countItemInInventory(player.inventory, 'stone') < cost.stone
        ) {
          room.events.push({
            type: 'notice',
            x: player.x,
            z: player.z,
            label: 'Потрібні ресурси або набір!',
          });
          return;
        }
        consumeItemFromInventory(player.inventory, 'wood', cost.wood);
        consumeItemFromInventory(player.inventory, 'stone', cost.stone);
      }

      syncPlayerInventoryMeta(player);
      const now = Date.now();
      room.structures.push({
        id: nextId('st'),
        kind: data.kind,
        x: bx,
        z: bz,
        rotY: Number(data.rotY) || 0,
        hp: cost.hp,
        maxHp: cost.hp,
        ownerId: player.id,
        lastFireAt: 0,
        ...(data.kind === 'trap'
          ? {
              trapReadyAt: now + 35_000 + Math.floor(Math.random() * 14_000),
              trapHasCatch: false,
            }
          : {}),
      });
      room.structuresVer += 1;
      room.events.push({ type: 'build', x: bx, z: bz, label: cost.label });
    });

    socket.on('player:ping', (data: { x: number; z: number; label?: string }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const player = room.players.get(socket.id);
      if (!player) return;
      room.pings.push({
        id: nextId('ping'),
        playerId: player.id,
        playerName: player.name,
        slot: player.slot,
        x: Number(data.x) || player.x,
        z: Number(data.z) || player.z,
        label: (data.label || 'Сюди!').slice(0, 24),
        expiresAt: Date.now() + 6000,
      });
      room.pingsVer += 1;
    });

    socket.on(
      'map:addWaypoint',
      (data: { x: number; z: number; kind?: WaypointKind; label?: string }) => {
        if (!currentRoomId) return;
        const room = rooms.get(currentRoomId);
        if (!room) return;
        const player = room.players.get(socket.id);
        if (!player) return;

        const wx = Number(data?.x);
        const wz = Number(data?.z);
        if (!Number.isFinite(wx) || !Number.isFinite(wz)) return;

        const validKind: WaypointKind =
          data?.kind === 'resource' || data?.kind === 'danger' || data?.kind === 'pin'
            ? data.kind
            : 'pin';
        const defaultLabels: Record<WaypointKind, string> = {
          pin: 'Мітка',
          resource: 'Ресурси',
          danger: 'Небезпека',
        };
        const label =
          (data?.label || '').trim().slice(0, 20) || defaultLabels[validKind];

        if (room.waypoints.length >= 24) {
          room.waypoints.shift();
        }
        room.waypoints.push({
          id: nextId('wp'),
          playerId: player.id,
          playerName: player.name,
          slot: player.slot,
          kind: validKind,
          x: Math.round(wx * 10) / 10,
          z: Math.round(wz * 10) / 10,
          label,
        });
        room.waypointsVer += 1;
      }
    );

    socket.on('map:removeWaypoint', (data: { id: string }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const prevLen = room.waypoints.length;
      room.waypoints = room.waypoints.filter((w) => w.id !== data?.id);
      if (room.waypoints.length !== prevLen) {
        room.waypointsVer += 1;
      }
    });

    socket.on('chat:send', (text: string) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const player = room.players.get(socket.id);
      if (!player) return;
      const clean = String(text || '').trim().slice(0, 120);
      if (!clean) return;
      io.to(currentRoomId).emit('chat:msg', {
        id: nextId('msg'),
        sender: player.name,
        slot: player.slot,
        skinId: player.skinId,
        text: clean,
        ts: Date.now(),
      } satisfies ChatMessage);
    });

    socket.on('game:restart', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      resetRoom(room);
      emitRoomStateToClients(room, Date.now(), io, true);
    });

    socket.on('room:leave', () => {
      leaveCurrentRoom(false);
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(true);
    });
  });

  // 20Hz authoritative simulation tick + periodic clientSync/RAM sweep
  let lastTick = Date.now();
  let sweepTick = 0;
  setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.1, (now - lastTick) / 1000);
    lastTick = now;
    for (const room of rooms.values()) {
      tickRoom(room, dt, now, io);
    }
    sweepTick++;
    if (sweepTick >= 1200) {
      sweepTick = 0;
      for (const socketId of clientSyncs.keys()) {
        if (!io.sockets.sockets.has(socketId)) {
          clientSyncs.delete(socketId);
        }
      }
    }
  }, 50);

  // Serve custom VRM character models cleanly (never fall back to index.html for missing .vrm files)
  const publicModelsDir = path.resolve(__dirname, 'public', 'models');
  const distModelsDir = path.resolve(__dirname, 'dist', 'models');
  const fsModule = await import('fs');

  app.get('/api/vrm-files', (_req, res) => {
    const found = new Set<string>();
    for (const dir of [publicModelsDir, distModelsDir]) {
      try {
        if (fsModule.existsSync(dir)) {
          for (const entry of fsModule.readdirSync(dir)) {
            if (entry.toLowerCase().endsWith('.vrm')) {
              found.add(`/models/${entry}`);
            }
          }
        }
      } catch {
        // Ignore inaccessible model directory
      }
    }
    res.json({ available: Array.from(found) });
  });

  app.use('/models', express.static(publicModelsDir, { fallthrough: true }));
  app.use('/models', express.static(distModelsDir, { fallthrough: true }));
  app.use('/models', (_req, res) => {
    res.status(404).end();
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Vatra Co-op Survival server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
