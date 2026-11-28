import type { GraphicsQuality, WeatherKind, WeatherState } from '../shared/gameTypes';

export const SKY_DOME_RADIUS = 72;
export const HUD_THROTTLE_MS = 220; // ~4.5 updates/sec (within 4-5 Hz target)
export const PERF_STATS_INTERVAL_MS = 500; // Exact 0.5s FPS averaging window
export const RESOURCE_REBUILD_MOVE_DIST = 7.0; // Rebuild resource InstancedMesh only after moving >= 7m (6-8m band)
export const NEAR_TREE_SHADOW_DIST = 46.0; // Cast shadows for all spruces within ±42m frustum + margin
export const MIN_RENDER_DISTANCE = 40;
export const MAX_RENDER_DISTANCE = 160;
export const DEFAULT_RENDER_DISTANCE = 85;
export const MAX_WIND_SHIELD = 0.95;

export interface RenderPerfStats {
  fps: number;
  frameMs: number;
  calls: number;
  triangles: number;
  windShield: number;
}

export interface ResourceDirtyCheckInput {
  resourcesChanged: boolean;
  shadowsChanged: boolean;
  qualityChanged: boolean;
  renderDistChanged: boolean;
  hasActiveWobble: boolean;
  playerX: number;
  playerZ: number;
  lastRebuildX: number;
  lastRebuildZ: number;
}

/**
 * Pure check deciding whether resource InstancedMesh buffers need matrix rebuilding
 * and GPU upload. Avoids per-frame setMatrixAt / instanceMatrix.needsUpdate churn by
 * rebuilding only on resource mutations, active harvest wobble, mode/quality changes,
 * or player displacement >= RESOURCE_REBUILD_MOVE_DIST (7m).
 */
export function shouldRebuildResourceInstances(input: ResourceDirtyCheckInput): boolean {
  if (
    input.resourcesChanged ||
    input.shadowsChanged ||
    input.qualityChanged ||
    input.renderDistChanged ||
    input.hasActiveWobble
  ) {
    return true;
  }
  const dx = input.playerX - input.lastRebuildX;
  const dz = input.playerZ - input.lastRebuildZ;
  return dx * dx + dz * dz >= RESOURCE_REBUILD_MOVE_DIST * RESOURCE_REBUILD_MOVE_DIST;
}

export interface RenderDistanceParams {
  renderDistance: number;
  cameraFar: number;
  skyScale: number;
  fogNear: number;
  fogFar: number;
  fogDensity: number;
  resourceCullDist: number;
  structureCullDist: number;
  detailCullDist: number;
  chunkLoadRadius: number;
  chunkUnloadRadius: number;
}

export function clampRenderDistance(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RENDER_DISTANCE;
  return Math.max(MIN_RENDER_DISTANCE, Math.min(MAX_RENDER_DISTANCE, Math.round(value)));
}

/**
 * Derives camera.far, sky dome scale (strictly < camera.far), fog parameters (including FogExp2 density),
 * and entity/chunk culling radii from the user's Render Distance slider (40..160m).
 * Accepts optional `out` object to avoid per-frame allocations in the render loop.
 */
export function computeRenderDistanceParams(
  renderDistance: number,
  quality: GraphicsQuality,
  out?: RenderDistanceParams
): RenderDistanceParams {
  const dist = clampRenderDistance(renderDistance);
  const cameraFar = Math.round(dist + 26);
  // Keep sky dome strictly inside camera.far even at minimum 40m render distance
  const effectiveSkyRadius = Math.min(SKY_DOME_RADIUS, cameraFar * 0.78);
  const skyScale = effectiveSkyRadius / SKY_DOME_RADIUS;

  const qualityDetailMul = quality === 'low' ? 0.62 : quality === 'medium' ? 0.78 : 0.92;
  const fogNear = Math.max(10, Math.round(dist * 0.28));
  const fogFar = Math.round(dist * 0.96);
  // Atmospheric Carpathian winter FogExp2 density inversely proportional to render distance
  const fogDensity = Number((1.95 / Math.max(30, fogFar)).toFixed(5));

  const resourceCullDist = Math.round(dist * 0.94);
  const structureCullDist = Math.round(dist * 0.98);
  const detailCullDist = Math.max(24, Math.round(dist * qualityDetailMul));

  const chunkLoadRadius = Math.max(2, Math.min(4, Math.ceil((dist + 18) / 22)));
  const chunkUnloadRadius = chunkLoadRadius + 1;

  if (out) {
    out.renderDistance = dist;
    out.cameraFar = cameraFar;
    out.skyScale = skyScale;
    out.fogNear = fogNear;
    out.fogFar = fogFar;
    out.fogDensity = fogDensity;
    out.resourceCullDist = resourceCullDist;
    out.structureCullDist = structureCullDist;
    out.detailCullDist = detailCullDist;
    out.chunkLoadRadius = chunkLoadRadius;
    out.chunkUnloadRadius = chunkUnloadRadius;
    return out;
  }

  return {
    renderDistance: dist,
    cameraFar,
    skyScale,
    fogNear,
    fogFar,
    fogDensity,
    resourceCullDist,
    structureCullDist,
    detailCullDist,
    chunkLoadRadius,
    chunkUnloadRadius,
  };
}

export interface RenderQualityConfig {
  dprCap: number;
  shadowMapSize: 512 | 1024 | 1536;
  shadowFrustumHalf: number; // half-extent -> ±42m tight player-centered frustum on Medium/High
  cameraFar: number;
  shadowThrottleFrames: number;
  skyCloudDetail: 0 | 1 | 2;
}

export function getRenderQualityConfig(quality: GraphicsQuality): RenderQualityConfig {
  if (quality === 'low') {
    return {
      dprCap: 1.0,
      shadowMapSize: 512,
      shadowFrustumHalf: 32,
      cameraFar: 115, // strictly > SKY_DOME_RADIUS (72)
      shadowThrottleFrames: 6,
      skyCloudDetail: 0,
    };
  }
  if (quality === 'medium') {
    return {
      dprCap: 1.15,
      shadowMapSize: 1024,
      shadowFrustumHalf: 42, // ±42m tight atmospheric forest frustum
      cameraFar: 145, // strictly > SKY_DOME_RADIUS (72)
      shadowThrottleFrames: 2,
      skyCloudDetail: 1,
    };
  }
  return {
    dprCap: 1.25,
    shadowMapSize: 1536,
    shadowFrustumHalf: 42, // ±42m tight atmospheric forest frustum
    cameraFar: 185, // strictly > SKY_DOME_RADIUS (72)
    shadowThrottleFrames: 1,
    skyCloudDetail: 2,
  };
}

export interface HearthParticleBudget {
  coreFlames: number;
  outerFlames: number;
  sparks: number;
  smoke: number;
  steam: number;
  total: number;
}

/**
 * Strict per-quality particle budgets for the campfire (hearth).
 * - Low ('Низ'): <= 25 total active hearth particles
 * - Medium ('Сер'): 45..60 total active hearth particles
 * - High ('Вис'): <= 68 total active hearth particles
 */
export function getHearthParticleBudget(quality: GraphicsQuality): HearthParticleBudget {
  if (quality === 'low') {
    const coreFlames = 6;
    const outerFlames = 10;
    const sparks = 4;
    const smoke = 3;
    const steam = 2;
    return {
      coreFlames,
      outerFlames,
      sparks,
      smoke,
      steam,
      total: coreFlames + outerFlames + sparks + smoke + steam,
    };
  }
  if (quality === 'medium') {
    const coreFlames = 12;
    const outerFlames = 20;
    const sparks = 10;
    const smoke = 8;
    const steam = 4;
    return {
      coreFlames,
      outerFlames,
      sparks,
      smoke,
      steam,
      total: coreFlames + outerFlames + sparks + smoke + steam,
    };
  }
  const coreFlames = 15;
  const outerFlames = 24;
  const sparks = 12;
  const smoke = 10;
  const steam = 5;
  return {
    coreFlames,
    outerFlames,
    sparks,
    smoke,
    steam,
    total: coreFlames + outerFlames + sparks + smoke + steam,
  };
}

/**
 * Smooth organic firelight flicker via sum of 3 incommensurate sinusoids (t*7.3, t*13.7, t*23.1).
 * Returns a positive multiplier centered around ~1.0 (approx 0.86..1.14).
 */
export function computeHearthFlicker(elapsed: number): number {
  const wave1 = Math.sin(elapsed * 7.3) * 0.068;
  const wave2 = Math.sin(elapsed * 13.7 + 1.15) * 0.044;
  const wave3 = Math.sin(elapsed * 23.1 + 2.4) * 0.026;
  return Math.max(0.78, 1 + wave1 + wave2 + wave3);
}

export interface HearthLightState {
  flicker: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  /** 0 = deep ember orange (#ff5500), 1 = bright warm flame (#ff9d47) */
  colorBlend: number;
}

/**
 * Pure zero-GC campfire PointLight state: 3-sine intensity flicker, subtle position jitter,
 * and smooth color oscillation between #ff5500 and #ff9d47.
 */
export function computeHearthLightState(
  elapsed: number,
  out: HearthLightState
): HearthLightState {
  const s1 = Math.sin(elapsed * 7.3);
  const s2 = Math.sin(elapsed * 13.7 + 1.15);
  const s3 = Math.sin(elapsed * 23.1 + 2.4);
  const flicker = Math.max(0.78, 1 + s1 * 0.068 + s2 * 0.044 + s3 * 0.026);
  out.flicker = flicker;
  out.offsetX = Math.sin(elapsed * 7.3 + 0.5) * 0.042 + Math.cos(elapsed * 23.1) * 0.018;
  out.offsetY = s2 * 0.032 + s3 * 0.014;
  out.offsetZ = Math.cos(elapsed * 7.3 + 1.2) * 0.042 + Math.sin(elapsed * 13.7) * 0.018;
  out.colorBlend = Math.max(0, Math.min(1, 0.5 + s1 * 0.28 + s2 * 0.16 + s3 * 0.1));
  return out;
}

/**
 * Dynamic AgX tone-mapping exposure: 1.1 in crisp day, 0.85 at night, slightly damped in blizzard
 * so bright snowfields and campfire flames never clip or wash out.
 */
export function computeToneMappingExposure(
  nightBlend: number,
  duskBlend = 0,
  blizzardStrength = 0
): number {
  const n = Math.max(0, Math.min(1, nightBlend));
  const d = Math.max(0, Math.min(1, duskBlend));
  const b = Math.max(0, Math.min(1, blizzardStrength));
  const base = 1.1 + (0.85 - 1.1) * n;
  return Math.max(0.8, Math.min(1.14, base + d * 0.02 * (1 - n) - b * 0.04));
}

export interface Vec3Out {
  x: number;
  y: number;
  z: number;
}

/**
 * Low-angle cinematic sun/moon direction strictly within 15°–25° elevation for long
 * The Long Dark / Firewatch winter shadows across the Carpathian snow.
 */
export function computeCinematicSunDirection(
  duskBlend: number,
  nightBlend: number,
  out: Vec3Out
): Vec3Out {
  const d = Math.max(0, Math.min(1, duskBlend));
  const n = Math.max(0, Math.min(1, nightBlend));
  // 21° crisp low-angle winter sun (within 18°–24° for long diagonal spruce shadows) -> 16° golden dusk -> 19° steel moon
  const elevDeg = Math.max(15, Math.min(24, 21 - d * 5 - n * 2));
  const elevRad = (elevDeg * Math.PI) / 180;
  const azimRad = 0.56 - d * 0.30 + n * 0.22;
  const cosE = Math.cos(elevRad);
  out.x = Math.cos(azimRad) * cosE;
  out.y = Math.sin(elevRad);
  out.z = Math.sin(azimRad) * cosE;
  return out;
}

export interface HeightFogParams {
  density: number;
  falloff: number;
}

/**
 * Exponential height fog parameters:
 * - Clear weather: density ~0.006, falloff ~0.08 (pools softly in low valleys, crisp ridges)
 * - Blizzard: density ~0.065, falloff ~0.01 (enveloping whiteout veil across the whole valley)
 */
export function computeHeightFogParams(
  weather: WeatherState | undefined | null,
  nightBlend: number,
  outsideDarkBlend: number,
  borderMist: number,
  out?: HeightFogParams
): HeightFogParams {
  const table: Record<WeatherKind, { density: number; falloff: number }> = {
    CLEAR: { density: 0.006, falloff: 0.08 },
    OVERCAST: { density: 0.014, falloff: 0.056 },
    SNOWFALL: { density: 0.031, falloff: 0.03 },
    BLIZZARD: { density: 0.065, falloff: 0.01 },
  };
  const cur = weather ? table[weather.current] : table.CLEAR;
  const nxt = weather ? table[weather.next] : table.CLEAR;
  const blend = weather ? Math.max(0, Math.min(1, weather.weatherBlend)) : 0;

  let density = cur.density + (nxt.density - cur.density) * blend;
  let falloff = cur.falloff + (nxt.falloff - cur.falloff) * blend;

  const n = Math.max(0, Math.min(1, nightBlend));
  const dark = Math.max(0, Math.min(1, outsideDarkBlend));
  const border = Math.max(0, Math.min(1, borderMist));

  // Night & out-of-hearth darkness subtly thicken distant mist without crushing clear-day look
  density = Math.min(0.085, density * (1 + n * 0.16 + dark * 0.45 + border * 0.25));
  falloff = Math.max(0.008, falloff * (1 - dark * 0.25));

  if (out) {
    out.density = density;
    out.falloff = falloff;
    return out;
  }
  return { density, falloff };
}

/**
 * Light-space texel snapping for DirectionalLight orthographic shadow frustum.
 * Prevents shadow-edge shimmering ("shadow swimming") when the player walks across the terrain.
 */
export function snapDirectionalShadowTarget(
  focusX: number,
  focusY: number,
  focusZ: number,
  lightDirX: number,
  lightDirY: number,
  lightDirZ: number,
  frustumWidth: number,
  shadowMapSize: number,
  out: Vec3Out
): Vec3Out {
  const dirLen = Math.hypot(lightDirX, lightDirY, lightDirZ) || 1;
  const lx = lightDirX / dirLen;
  const ly = lightDirY / dirLen;
  const lz = lightDirZ / dirLen;

  // Light-space right = normalize(cross(worldUp(0,1,0), lightDir)) = normalize((lz, 0, -lx))
  let rx = lz;
  let ry = 0;
  let rz = -lx;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-5) {
    rx = 1;
    ry = 0;
    rz = 0;
  } else {
    rx /= rLen;
    rz /= rLen;
  }

  // Light-space up = cross(lightDir, right)
  const ux = ly * rz - lz * ry;
  const uy = lz * rx - lx * rz;
  const uz = lx * ry - ly * rx;

  const texelSize = frustumWidth / Math.max(1, shadowMapSize);
  const projR = focusX * rx + focusY * ry + focusZ * rz;
  const projU = focusX * ux + focusY * uy + focusZ * uz;
  const projL = focusX * lx + focusY * ly + focusZ * lz;

  const snappedR = Math.round(projR / texelSize) * texelSize;
  const snappedU = Math.round(projU / texelSize) * texelSize;

  out.x = rx * snappedR + ux * snappedU + lx * projL;
  out.y = ry * snappedR + uy * snappedU + ly * projL;
  out.z = rz * snappedR + uz * snappedU + lz * projL;
  return out;
}

export interface HypothermiaTremor {
  posX: number;
  posY: number;
  pitchRad: number;
  rollRad: number;
  desaturate: number;
}

/**
 * Subtle hypothermia camera shiver & screen desaturation factor when frostIntensity is high (> 0.42).
 * Writes into `out` to avoid any per-frame object allocations.
 */
export function computeHypothermiaTremor(
  frostIntensity: number,
  elapsed: number,
  out: HypothermiaTremor
): HypothermiaTremor {
  const clamped = Math.max(0, Math.min(1, frostIntensity));
  const raw = Math.max(0, (clamped - 0.42) / 0.58);
  const strength = raw * raw;
  out.desaturate = strength * 0.42;
  if (strength <= 0.001) {
    out.posX = 0;
    out.posY = 0;
    out.pitchRad = 0;
    out.rollRad = 0;
    return out;
  }
  // Organic shivering burst envelope (intermittent teeth-chattering chills)
  const burst = 0.55 + 0.45 * Math.sin(elapsed * 3.7 + Math.sin(elapsed * 1.3));
  const amp = strength * burst;
  out.posX = Math.sin(elapsed * 29.3) * 0.0075 * amp;
  out.posY = Math.cos(elapsed * 34.7 + 0.8) * 0.0055 * amp;
  out.pitchRad = Math.sin(elapsed * 31.1 + 1.4) * 0.0038 * amp;
  out.rollRad = Math.cos(elapsed * 26.4) * 0.0048 * amp;
  return out;
}

/**
 * Smooth pulsing emissive intensity for the glowing coal bed at the bottom of the hearth.
 */
export function computeEmberPulse(elapsed: number, fuelRatio: number): number {
  const clampedFuel = Math.max(0, Math.min(1, fuelRatio));
  const wave =
    0.5 +
    0.32 * Math.sin(elapsed * 2.1) +
    0.18 * Math.sin(elapsed * 4.7 + 0.9);
  return (0.35 + clampedFuel * 1.45) * (0.82 + wave * 0.34);
}

export interface HearthVisualParams {
  /** Normalized effective intensity combining fuel level and temporary stoke flare [0.06..1.35] */
  effectiveFuel: number;
  /** Flame height multiplier (smoldering coals at low fuel -> tall leaping tongues when stoked) */
  flameHeightScale: number;
  /** Flame sprite size multiplier */
  flameSizeScale: number;
  /** Fraction of quality-budget flame sprites active [0.25..1.0] */
  activeFlameRatio: number;
  /** Spark spawn interval in seconds (faster when fuel is high or recently stoked) */
  sparkIntervalSec: number;
  /** Warm point-light intensity base before flicker & night boost */
  lightIntensityBase: number;
  /** Warm point-light radius in meters */
  lightRadius: number;
  /** Emissive strength on charred log undersides */
  logEmissive: number;
}

/**
 * Pure fuel-coupled hearth visuals:
 * - Low fuel (<20%) dims flames down to low smoldering coals and shrinks the warm radius.
 * - High fuel + stokeFlare (>0 after pressing F) surges flame height, spark rate, and warm glow.
 */
export function computeHearthVisualParams(
  fuelRatio: number,
  stokeFlare = 0,
  safeRadius = 14
): HearthVisualParams {
  const f = Math.max(0, Math.min(1, fuelRatio));
  const flare = Math.max(0, Math.min(1, stokeFlare));
  // Smooth non-linear ramp so low fuel truly settles into glowing coals
  const fuelCurve = Math.pow(f, 0.85);
  const effectiveFuel = Math.min(1.38, fuelCurve + flare * 0.42);

  const flameHeightScale = 0.24 + fuelCurve * 0.84 + flare * 0.36;
  const flameSizeScale = 0.46 + fuelCurve * 0.56 + flare * 0.22;
  const activeFlameRatio = f <= 0.03 ? 0 : Math.min(1, 0.28 + fuelCurve * 0.72 + flare * 0.25);
  const sparkIntervalSec = Math.max(0.065, 0.54 - fuelCurve * 0.36 - flare * 0.22);
  const lightIntensityBase = 4.5 + fuelCurve * 34 + flare * 18;
  const lightRadius = Math.min(36, Math.max(6.5, safeRadius * (0.78 + fuelCurve * 1.15) + flare * 5.0));
  const logEmissive = 0.08 + fuelCurve * 0.34 + flare * 0.22;

  return {
    effectiveFuel,
    flameHeightScale,
    flameSizeScale,
    activeFlameRatio,
    sparkIntervalSec,
    lightIntensityBase,
    lightRadius,
    logEmissive,
  };
}

export interface FrostInput {
  distToHearth: number;
  safeRadius: number;
  hearthFuel: number;
  isNight: boolean;
  hasTorch: boolean;
  isGameOver: boolean;
  inWater?: boolean;
  warmthLeft?: number;
  blizzardStrength?: number;
  windShield?: number;
}

/**
 * Computes frost vignette opacity [0..1] for the screen-edge CSS overlay.
 * Ramps smoothly when the player wanders far from the hearth, when hearth fuel drops below 35%,
 * during a Carpathian blizzard (mitigated by windShield), or when wading through freezing water.
 */
export function computeFrostIntensity(input: FrostInput): number {
  if (input.isGameOver) return 0;

  const safeR = Math.max(3, input.safeRadius);
  const fuel = Math.max(0, Math.min(100, input.hearthFuel));
  const blizzard = Math.max(0, Math.min(1, input.blizzardStrength ?? 0));
  const shield = Math.max(0, Math.min(MAX_WIND_SHIELD, input.windShield ?? 0));

  // Distance chill: starts gently past 70% of safe radius, deepens past safe radius
  const distStart = safeR * 0.72;
  const distSpan = Math.max(8, safeR * 1.15);
  const rawDistT = Math.max(0, Math.min(1, (input.distToHearth - distStart) / distSpan));
  const smoothDistT = rawDistT * rawDistT * (3 - 2 * rawDistT);
  const distWeight = input.isNight ? 0.88 : 0.48;
  const torchFactor = input.hasTorch ? 0.45 : 1.0;
  const distChill = smoothDistT * distWeight * torchFactor;

  // Low-fuel chill: ramps smoothly whenever hearth fuel drops below 35%
  const rawFuelT = fuel < 35 ? (35 - fuel) / 35 : 0;
  const smoothFuelT = rawFuelT * rawFuelT * (3 - 2 * rawFuelT);
  const fuelChill = smoothFuelT * (input.isNight ? 0.78 : 0.56);

  // Blizzard wind-chill frost on exposed faces (attenuated by wind shelter and proximity to hearth)
  const nearFireMitigation = input.distToHearth < safeR * 0.65 && fuel > 20 ? 0.35 : 1.0;
  const blizzardChill = blizzard * (1 - shield * 0.75) * 0.76 * nearFireMitigation;

  const warmthMul = (input.warmthLeft ?? 0) > 0 ? 0.48 : 1.0;
  const baseFrost =
    (Math.max(distChill, fuelChill, blizzardChill) + Math.min(distChill, fuelChill) * 0.22) *
    warmthMul;
  const waterChill = input.inWater ? 0.78 : 0;
  return Math.max(0, Math.min(1, Math.max(baseFrost, waterChill)));
}

/**
 * Computes visible breath vapor opacity/strength [0..1] in freezing Carpathian winter air.
 */
export function computeBreathColdStrength(
  distToHearth: number,
  hearthFuel: number,
  isNight: boolean,
  warmthLeft = 0
): number {
  const fuel = Math.max(0, Math.min(100, hearthFuel)) / 100;
  const hearthWarmZone = distToHearth < 5.5 ? (1 - distToHearth / 5.5) * fuel * 0.48 : 0;
  const winterBase = isNight ? 0.82 : 0.48;
  const farChill = Math.min(0.28, Math.max(0, (distToHearth - 8) / 28) * 0.28);
  const foodWarmth = warmthLeft > 0 ? 0.14 : 0;
  return Math.max(0.22, Math.min(1.0, winterBase + farChill - hearthWarmZone - foodWarmth));
}

export const WEATHER_LABELS_UK: Record<WeatherKind, string> = {
  CLEAR: 'Ясно',
  OVERCAST: 'Хмарно',
  SNOWFALL: 'Снігопад',
  BLIZZARD: 'Заметіль',
};

export interface WeatherTargets {
  windSpeed: number;
  tempDeltaC: number;
  fogMultiplier: number;
  snowIntensity: number;
  overcast: number;
  blizzard: number;
}

export function computeWeatherTargets(kind: WeatherKind): WeatherTargets {
  switch (kind) {
    case 'CLEAR':
      return {
        windSpeed: 0.16,
        tempDeltaC: 0,
        fogMultiplier: 0.88,
        snowIntensity: 0.14,
        overcast: 0.0,
        blizzard: 0.0,
      };
    case 'OVERCAST':
      return {
        windSpeed: 0.36,
        tempDeltaC: -3,
        fogMultiplier: 1.18,
        snowIntensity: 0.28,
        overcast: 0.65,
        blizzard: 0.0,
      };
    case 'SNOWFALL':
      return {
        windSpeed: 0.58,
        tempDeltaC: -7,
        fogMultiplier: 1.55,
        snowIntensity: 0.68,
        overcast: 0.88,
        blizzard: 0.22,
      };
    case 'BLIZZARD':
      return {
        windSpeed: 0.96,
        tempDeltaC: -15,
        fogMultiplier: 2.9,
        snowIntensity: 1.0,
        overcast: 1.0,
        blizzard: 1.0,
      };
  }
}

export function createInitialWeatherState(initialAngle = 0.65): WeatherState {
  return {
    current: 'CLEAR',
    next: 'OVERCAST',
    weatherBlend: 0,
    windSpeed: 0.18,
    windDirX: Math.cos(initialAngle),
    windDirZ: Math.sin(initialAngle),
    windAngle: initialAngle,
    temperatureC: -5,
  };
}

export interface WeatherSimulationCursor {
  holdRemainingSec: number;
  transitioning: boolean;
  transitionDurationSec: number;
  direction: 1 | -1; // escalates CLEAR->OVERCAST->SNOWFALL->BLIZZARD then subsides
}

export function createInitialWeatherCursor(): WeatherSimulationCursor {
  return {
    holdRemainingSec: 42,
    transitioning: false,
    transitionDurationSec: 22,
    direction: 1,
  };
}

const WEATHER_CHAIN: readonly WeatherKind[] = ['CLEAR', 'OVERCAST', 'SNOWFALL', 'BLIZZARD'];

export function pickNextWeather(
  current: WeatherKind,
  direction: 1 | -1,
  rng: () => number = Math.random
): { next: WeatherKind; direction: 1 | -1 } {
  const idx = WEATHER_CHAIN.indexOf(current);
  if (idx <= 0) {
    return { next: 'OVERCAST', direction: 1 };
  }
  if (idx >= WEATHER_CHAIN.length - 1) {
    return { next: 'SNOWFALL', direction: -1 };
  }
  // Mostly follow current weather front momentum, with small chance to pivot
  const keepDir = rng() < 0.78;
  const nextDir: 1 | -1 = keepDir ? direction : direction === 1 ? -1 : 1;
  const nextIdx = Math.max(0, Math.min(WEATHER_CHAIN.length - 1, idx + nextDir));
  return { next: WEATHER_CHAIN[nextIdx], direction: nextDir };
}

/**
 * Pure server-authoritative weather state machine tick:
 * CLEAR <-> OVERCAST <-> SNOWFALL <-> BLIZZARD with smooth weatherBlend [0..1],
 * drifting wind vector, and ambient temperature dropping by -15°C in BLIZZARD.
 */
export function stepWeatherState(
  state: WeatherState,
  cursor: WeatherSimulationCursor,
  dtSec: number,
  isNight: boolean,
  rng: () => number = Math.random
): void {
  const dt = Math.max(0, Math.min(2, dtSec));

  if (!cursor.transitioning) {
    cursor.holdRemainingSec -= dt;
    state.weatherBlend = 0;
    if (cursor.holdRemainingSec <= 0) {
      const picked = pickNextWeather(state.current, cursor.direction, rng);
      state.next = picked.next;
      cursor.direction = picked.direction;
      cursor.transitioning = true;
      cursor.transitionDurationSec = picked.next === 'BLIZZARD' ? 18 : 22;
      state.weatherBlend = 0;
    }
  } else {
    state.weatherBlend = Math.min(1, state.weatherBlend + dt / Math.max(4, cursor.transitionDurationSec));
    if (state.weatherBlend >= 1) {
      state.current = state.next;
      state.weatherBlend = 0;
      cursor.transitioning = false;
      // Blizzards last ~45-65s, calmer phases ~45-75s
      cursor.holdRemainingSec =
        state.current === 'BLIZZARD' ? 45 + rng() * 20 : 48 + rng() * 26;
    }
  }

  // Smoothly drift wind direction slowly through the Carpathian valley
  state.windAngle = (state.windAngle + dt * 0.014) % (Math.PI * 2);
  state.windDirX = Math.cos(state.windAngle);
  state.windDirZ = Math.sin(state.windAngle);

  const curT = computeWeatherTargets(state.current);
  const nextT = computeWeatherTargets(state.next);
  const b = state.weatherBlend;

  const targetWind = curT.windSpeed + (nextT.windSpeed - curT.windSpeed) * b;
  const baseTemp = isNight ? -13 : -5;
  const blendedTempDelta = curT.tempDeltaC + (nextT.tempDeltaC - curT.tempDeltaC) * b;
  const targetTemp = baseTemp + blendedTempDelta;

  const k = 1 - Math.exp(-dt * 1.4);
  state.windSpeed = Number((state.windSpeed + (targetWind - state.windSpeed) * k).toFixed(3));
  state.temperatureC = Number((state.temperatureC + (targetTemp - state.temperatureC) * k).toFixed(1));
}

export function computeBlizzardStrength(weather?: WeatherState | null): number {
  if (!weather) return 0;
  const a = computeWeatherTargets(weather.current).blizzard;
  const b = computeWeatherTargets(weather.next).blizzard;
  return Math.max(0, Math.min(1, a + (b - a) * weather.weatherBlend));
}

export function computeOvercastStrength(weather?: WeatherState | null): number {
  if (!weather) return 0;
  const a = computeWeatherTargets(weather.current).overcast;
  const b = computeWeatherTargets(weather.next).overcast;
  return Math.max(0, Math.min(1, a + (b - a) * weather.weatherBlend));
}

export function computeSnowIntensity(weather?: WeatherState | null): number {
  if (!weather) return 0.18;
  const a = computeWeatherTargets(weather.current).snowIntensity;
  const b = computeWeatherTargets(weather.next).snowIntensity;
  return Math.max(0.08, Math.min(1, a + (b - a) * weather.weatherBlend));
}

export function computeWeatherFogDensity(
  baseDensity: number,
  weather: WeatherState | undefined | null,
  nightBlend: number,
  outsideDarkBlend: number,
  borderMist: number
): number {
  const curMul = weather ? computeWeatherTargets(weather.current).fogMultiplier : 1.0;
  const nextMul = weather ? computeWeatherTargets(weather.next).fogMultiplier : 1.0;
  const weatherMul = weather ? curMul + (nextMul - curMul) * weather.weatherBlend : 1.0;

  const visibilityFactor =
    (1.0 + (0.72 - 1.0) * nightBlend) *
    (1 - outsideDarkBlend * 0.34) *
    (1 - borderMist * 0.22);

  return Math.min(0.115, (baseDensity * weatherMul) / Math.max(0.32, visibilityFactor));
}

/**
 * Authoritative wind-chill cold drain (HP/sec) during freezing Carpathian storms.
 * Wind shelter (`windShield` in [0..0.85]) strongly reduces wind-driven heat loss.
 */
export function computeWindChillDrain(
  tempC: number,
  windSpeed: number,
  windShield: number,
  hasWarmCloak: boolean,
  nearWarmth: boolean
): number {
  if (nearWarmth) return 0;
  const clampedShield = Math.max(0, Math.min(MAX_WIND_SHIELD, windShield));
  const effectiveWind = Math.max(0, Math.min(1, windSpeed)) * (1 - clampedShield);
  // Cold starts biting strongly below -12°C, especially with exposed wind
  const frostExcess = Math.max(0, (-12 - tempC) / 16);
  if (frostExcess <= 0.01 && effectiveWind < 0.5) return 0;
  let rawDrain = frostExcess * 0.62 + frostExcess * effectiveWind * 1.15;
  // Enclosed Lean-To shelter (windShield >= 0.9) insulates strongly against blizzard chill
  if (clampedShield >= 0.9) {
    rawDrain *= 0.34;
  }
  const cloakMul = hasWarmCloak ? 0.55 : 1.0;
  return rawDrain * cloakMul;
}

/**
 * Shared world audio lowpass cutoff frequency:
 * - Clear/warm air: 20,000 Hz (full crisp spectrum)
 * - Blizzard or severe cold (<= -20°C): smoothly muffled down to ~750 Hz
 */
export function computeWorldLowpassCutoffHz(
  blizzardStrength: number,
  tempC: number,
  coldSeverity = 0
): number {
  const b = Math.max(0, Math.min(1, blizzardStrength));
  const tempChill = Math.max(0, Math.min(1, (-13 - tempC) / 14));
  const cold = Math.max(0, Math.min(1, coldSeverity));
  const muffle = Math.max(0, Math.min(1, Math.max(b * 0.96, tempChill * 0.72, cold * 0.85)));
  // Logarithmic perceptual sweep from 20000 Hz down to 750 Hz
  const minHz = 750;
  const maxHz = 20000;
  return Math.round(maxHz * Math.pow(minHz / maxHz, muffle));
}

/**
 * Scales wind audio volume cleanly with windSpeed and client wind occlusion shelter.
 */
export function computeWindAudioVolume(windSpeed: number, windShield: number): number {
  const w = Math.max(0, Math.min(1, windSpeed));
  const s = Math.max(0, Math.min(MAX_WIND_SHIELD, windShield));
  return w * (1.0 - s * 0.76);
}

/**
 * Computes GPU foliage/tree vertex wind shader strength (`uWindStrength`):
 * - Even in CLEAR daytime weather (windSpeed ~0.16), trees visibly breathe and sway (~0.42..0.52)
 *   with slow organic mountain gusts.
 * - Scales smoothly through OVERCAST/SNOWFALL up to dramatic 1.85..2.15 bending during BLIZZARDs.
 */
export function computeWindShaderStrength(
  windSpeed: number,
  blizzardStrength: number,
  elapsed: number
): number {
  const w = Math.max(0, Math.min(1.2, windSpeed));
  const b = Math.max(0, Math.min(1, blizzardStrength));
  const slowGust =
    Math.sin(elapsed * 0.42) * 0.055 + Math.sin(elapsed * 0.91 + 1.3) * 0.025;
  const base = 0.36 + w * 0.72 + b * 0.88;
  return Math.max(0.32, base + slowGust * (1 + b * 1.4));
}

export const WIND_PHASE_WRAP = 628.3185; // 200 * PI for seamless precision-safe phase wrap

export interface WindSmootherState {
  /** Continuous accumulated wind phase in radians, wrapped modulo 628.3185 */
  windPhase: number;
  /** Smoothly damped angular phase speed (rad/s) */
  smoothedWindSpeed: number;
  /** Smoothly damped shader wind strength */
  windStrength: number;
  /** Smoothly damped unit wind direction X */
  windDirX: number;
  /** Smoothly damped unit wind direction Z */
  windDirZ: number;
}

export function createWindSmootherState(
  initialWindSpeed = 0.18,
  initialDirX = 0.82,
  initialDirZ = 0.57
): WindSmootherState {
  const len = Math.hypot(initialDirX, initialDirZ) || 1;
  return {
    windPhase: 0,
    smoothedWindSpeed: 1.15 + Math.max(0, Math.min(1.2, initialWindSpeed)) * 1.95,
    windStrength: 0.44,
    windDirX: initialDirX / len,
    windDirZ: initialDirZ / len,
  };
}

/**
 * Pure per-frame wind smoother & continuous phase accumulator (zero GC).
 * Eliminates choppy/snapping tree sway caused by multiplying `uTime * uWindSpeed`
 * or feeding discontinuous server-tick wind updates directly into shader uniforms.
 */
export function stepWindSmoother(
  state: WindSmootherState,
  targetWeatherWindSpeed: number,
  targetWindStrength: number,
  targetDirX: number,
  targetDirZ: number,
  dtSec: number
): WindSmootherState {
  const dt = Math.max(0, Math.min(0.1, Number.isFinite(dtSec) ? dtSec : 0));
  const lerpFactor = 1 - Math.exp(-dt * 2.5);

  const clampedWeatherSpeed = Math.max(0, Math.min(1.2, targetWeatherWindSpeed));
  const targetPhaseRate = 1.15 + clampedWeatherSpeed * 1.95;

  state.smoothedWindSpeed += (targetPhaseRate - state.smoothedWindSpeed) * lerpFactor;
  state.windStrength += (targetWindStrength - state.windStrength) * lerpFactor;

  const tLen = Math.hypot(targetDirX, targetDirZ);
  if (tLen > 1e-5) {
    const nx = targetDirX / tLen;
    const nz = targetDirZ / tLen;
    state.windDirX += (nx - state.windDirX) * lerpFactor;
    state.windDirZ += (nz - state.windDirZ) * lerpFactor;
    const curLen = Math.hypot(state.windDirX, state.windDirZ) || 1;
    state.windDirX /= curLen;
    state.windDirZ /= curLen;
  }

  state.windPhase = (state.windPhase + dt * state.smoothedWindSpeed) % WIND_PHASE_WRAP;
  return state;
}

export interface FirstPersonHandMotion {
  posX: number;
  posY: number;
  posZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}

/**
 * Pure idle breathing + smooth walking figure-8 tool sway calculation for 1st-person viewmodel.
 * Writes into `out` to avoid any per-frame object allocation in the render loop.
 */
export function computeFirstPersonHandMotion(
  elapsed: number,
  stepPhase: number,
  walkBlend: number,
  sprintBlend: number,
  out: FirstPersonHandMotion
): FirstPersonHandMotion {
  const wb = Math.max(0, Math.min(1, walkBlend));
  const sb = Math.max(0, Math.min(1, sprintBlend));
  const idleWeight = 1 - wb * 0.7;

  // Gentle organic breathing at rest
  const breathY = Math.sin(elapsed * 1.95) * 0.0085 * idleWeight;
  const breathX = Math.cos(elapsed * 0.975) * 0.004 * idleWeight;
  const breathPitch = Math.sin(elapsed * 1.95 - 0.5) * 0.016 * idleWeight;
  const breathRoll = Math.cos(elapsed * 0.975) * 0.012 * idleWeight;

  // Smooth figure-8 gait sway while walking/sprinting
  const amp = 1 + sb * 0.45;
  const strideSin = Math.sin(stepPhase);
  const strideCos = Math.cos(stepPhase);
  const walkX = strideCos * 0.022 * wb * amp;
  const walkY = (Math.abs(strideSin) * 0.024 - Math.sin(stepPhase * 2) * 0.005) * wb * amp;
  const walkZ = strideSin * 0.012 * wb * amp;
  const walkPitch = Math.abs(strideSin) * 0.032 * wb * amp;
  const walkYaw = strideCos * 0.028 * wb * amp;
  const walkRoll = -strideCos * 0.048 * wb * amp;

  out.posX = breathX + walkX;
  out.posY = breathY + walkY;
  out.posZ = walkZ;
  out.rotX = breathPitch + walkPitch;
  out.rotY = walkYaw;
  out.rotZ = breathRoll + walkRoll;
  return out;
}
