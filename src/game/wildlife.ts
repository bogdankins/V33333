import {
  WORLD_RADIUS,
  isInsideWater,
  type EnemyState,
  type FlareState,
  type WildlifeAiState,
} from '../shared/gameTypes';

export interface WildlifePlayerThreat {
  id: string;
  x: number;
  z: number;
  speed: number;
  downed: boolean;
  holdingTorch: boolean;
}

export interface WildlifeBrain {
  state: WildlifeAiState;
  stateTimer: number;
  alertTimer: number;
  fleeTimer: number;
  wanderAngle: number;
  lastHp: number;
  stalkSign: 1 | -1;
}

export interface WildlifeStepContext {
  dt: number;
  now: number;
  isNight: boolean;
  blizzardStrength: number;
  hearthFuel: number;
  hearthSafeRadius: number;
  players: readonly WildlifePlayerThreat[];
  flares: readonly FlareState[];
  rng?: () => number;
}

export interface WildlifeStepResult {
  attackPlayerId?: string;
  attackDamage?: number;
}

export const DEER_WALK_DETECT_RADIUS = 11.2;
export const DEER_SPRINT_DETECT_RADIUS = 17.5;
export const DEER_IMMEDIATE_FLEE_RADIUS = 5.6;
export const DEER_ALERT_DURATION_SEC = 0.95;

export const WOLF_HEARTH_AVOID_MARGIN = 2.6;
export const WOLF_TORCH_SCARE_RADIUS = 7.2;
export const WOLF_FLARE_SCARE_RADIUS = 9.8;
export const WOLF_STALK_DETECT_RADIUS = 28.0;
export const WOLF_ATTACK_RANGE = 1.95;
export const WOLF_ATTACK_COOLDOWN_MS = 1450;

export function createWildlifeBrain(enemy: EnemyState, rng: () => number = Math.random): WildlifeBrain {
  return {
    state: enemy.aiState ?? 'GRAZE',
    stateTimer: 2.5 + rng() * 4.5,
    alertTimer: 0,
    fleeTimer: 0,
    wanderAngle: rng() * Math.PI * 2,
    lastHp: enemy.hp,
    stalkSign: rng() < 0.5 ? 1 : -1,
  };
}

function clampInsideForest(x: number, z: number): { x: number; z: number } {
  const maxR = WORLD_RADIUS - 2.6;
  const r = Math.hypot(x, z);
  if (r > maxR && r > 0.001) {
    return { x: (x / r) * maxR, z: (z / r) * maxR };
  }
  return { x, z };
}

function findFireRepulsor(
  x: number,
  z: number,
  ctx: WildlifeStepContext
): { fx: number; fz: number; dist: number; radius: number } | null {
  // 1. Lit main campfire
  if (ctx.hearthFuel > 4) {
    const hearthAvoid = Math.max(7.5, ctx.hearthSafeRadius + WOLF_HEARTH_AVOID_MARGIN);
    const hd = Math.hypot(x, z);
    if (hd < hearthAvoid) {
      return { fx: 0, fz: 0, dist: hd, radius: hearthAvoid };
    }
  }
  // 2. Active lit flares on the ground
  for (let i = 0; i < ctx.flares.length; i++) {
    const fl = ctx.flares[i];
    if (fl.expiresAt <= ctx.now) continue;
    const d = Math.hypot(x - fl.x, z - fl.z);
    if (d < WOLF_FLARE_SCARE_RADIUS) {
      return { fx: fl.x, fz: fl.z, dist: d, radius: WOLF_FLARE_SCARE_RADIUS };
    }
  }
  // 3. Player wielding a lit torch
  for (let i = 0; i < ctx.players.length; i++) {
    const p = ctx.players[i];
    if (p.downed || !p.holdingTorch) continue;
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < WOLF_TORCH_SCARE_RADIUS) {
      return { fx: p.x, fz: p.z, dist: d, radius: WOLF_TORCH_SCARE_RADIUS };
    }
  }
  return null;
}

/**
 * Pure deterministic state-machine tick for Carpathian wildlife (`deer`, `wolf`, `alpha`).
 * Mutates `enemy` position/velocity/rotY/aiState and `brain` timers in-place.
 */
export function stepWildlifeEntity(
  enemy: EnemyState,
  brain: WildlifeBrain,
  ctx: WildlifeStepContext
): WildlifeStepResult {
  const rng = ctx.rng ?? Math.random;
  const dt = Math.max(0.001, Math.min(0.25, ctx.dt));
  const wasDamaged = enemy.hp < brain.lastHp;
  brain.lastHp = enemy.hp;

  // Find nearest living player
  let nearestPlayer: WildlifePlayerThreat | null = null;
  let nearestDist = Infinity;
  for (let i = 0; i < ctx.players.length; i++) {
    const p = ctx.players[i];
    if (p.downed) continue;
    const d = Math.hypot(p.x - enemy.x, p.z - enemy.z);
    if (d < nearestDist) {
      nearestDist = d;
      nearestPlayer = p;
    }
  }

  // ==================== DEER STATE MACHINE ====================
  if (enemy.kind === 'deer') {
    const isPlayerSprinting = Boolean(nearestPlayer && nearestPlayer.speed > 7.1);
    const detectRadius = isPlayerSprinting ? DEER_SPRINT_DETECT_RADIUS : DEER_WALK_DETECT_RADIUS;
    const threatDetected = Boolean(nearestPlayer && nearestDist <= detectRadius);
    const immediateThreat = Boolean(
      wasDamaged || (nearestPlayer && nearestDist <= DEER_IMMEDIATE_FLEE_RADIUS)
    );

    if (immediateThreat) {
      brain.state = 'FLEE';
      brain.fleeTimer = Math.max(brain.fleeTimer, wasDamaged ? 5.0 : 3.4);
      brain.alertTimer = 0;
    } else if (brain.state === 'FLEE') {
      brain.fleeTimer -= dt;
      if (brain.fleeTimer <= 0 && (!nearestPlayer || nearestDist > detectRadius + 4.0)) {
        brain.state = 'IDLE';
        brain.stateTimer = 2.0 + rng() * 2.5;
      }
    } else if (brain.state === 'ALERT') {
      brain.alertTimer -= dt;
      if (!nearestPlayer || nearestDist > detectRadius + 3.5) {
        brain.state = 'GRAZE';
        brain.stateTimer = 3.5 + rng() * 3.5;
      } else if (brain.alertTimer <= 0) {
        brain.state = 'FLEE';
        brain.fleeTimer = 3.6 + rng() * 1.4;
      }
    } else if (threatDetected) {
      brain.state = 'ALERT';
      brain.alertTimer = isPlayerSprinting ? DEER_ALERT_DURATION_SEC * 0.65 : DEER_ALERT_DURATION_SEC;
    } else {
      brain.stateTimer -= dt;
      if (brain.stateTimer <= 0) {
        if (brain.state === 'GRAZE') {
          brain.state = 'IDLE';
          brain.stateTimer = 2.2 + rng() * 3.2;
          brain.wanderAngle += (rng() - 0.5) * 1.6;
        } else {
          brain.state = 'GRAZE';
          brain.stateTimer = 3.5 + rng() * 4.5;
        }
      }
    }

    let vx = 0;
    let vz = 0;

    if (brain.state === 'FLEE') {
      const threatX = nearestPlayer ? nearestPlayer.x : 0;
      const threatZ = nearestPlayer ? nearestPlayer.z : 0;
      let ax = enemy.x - threatX;
      let az = enemy.z - threatZ;
      const len = Math.hypot(ax, az) || 1;
      ax /= len;
      az /= len;
      // Curve gently away from world edge so deer doesn't jam on boundary
      const edgeDist = Math.hypot(enemy.x, enemy.z);
      if (edgeDist > WORLD_RADIUS - 7) {
        ax += (-enemy.x / edgeDist) * 0.65;
        az += (-enemy.z / edgeDist) * 0.65;
        const nLen = Math.hypot(ax, az) || 1;
        ax /= nLen;
        az /= nLen;
      }
      const speed = 7.4;
      vx = ax * speed;
      vz = az * speed;
      enemy.rotY = Math.atan2(vx, vz);
    } else if (brain.state === 'ALERT') {
      // Freeze and stare directly at the approaching player
      if (nearestPlayer) {
        enemy.rotY = Math.atan2(nearestPlayer.x - enemy.x, nearestPlayer.z - enemy.z);
      }
      vx = 0;
      vz = 0;
    } else if (brain.state === 'IDLE') {
      // Gentle cautious stroll through the pines
      const speed = 1.45;
      vx = Math.sin(brain.wanderAngle) * speed;
      vz = Math.cos(brain.wanderAngle) * speed;
      enemy.rotY = Math.atan2(vx, vz);
    } else {
      // GRAZE: standing mostly still nibbling snow-covered moss
      vx = 0;
      vz = 0;
    }

    const nextX = enemy.x + vx * dt;
    const nextZ = enemy.z + vz * dt;
    const distFromHearth = Math.hypot(nextX, nextZ);
    if (!isInsideWater(nextX, nextZ, 0.8) && distFromHearth > 8.5) {
      const clamped = clampInsideForest(nextX, nextZ);
      enemy.x = clamped.x;
      enemy.z = clamped.z;
    } else {
      brain.wanderAngle += Math.PI * 0.72;
      vx = 0;
      vz = 0;
    }

    enemy.vx = vx;
    enemy.vz = vz;
    enemy.aiState = brain.state;
    enemy.targetType = 'wander';
    return {};
  }

  // ==================== WOLF / ALPHA STATE MACHINE ====================
  const fireRepulsor = findFireRepulsor(enemy.x, enemy.z, ctx);
  const stalkConditions = ctx.isNight || ctx.blizzardStrength >= 0.35;

  if (wasDamaged || fireRepulsor) {
    brain.state = 'FLEE';
    brain.fleeTimer = Math.max(brain.fleeTimer, wasDamaged ? 4.8 : 2.6);
  } else if (brain.state === 'FLEE') {
    brain.fleeTimer -= dt;
    if (brain.fleeTimer <= 0) {
      brain.state = 'IDLE';
      brain.stateTimer = 2.0 + rng() * 2.5;
    }
  } else {
    // Can stalk an exposed player (not inside campfire safe radius and not holding a torch)
    const prey =
      stalkConditions &&
      nearestPlayer &&
      nearestDist <= WOLF_STALK_DETECT_RADIUS &&
      !nearestPlayer.holdingTorch &&
      !(ctx.hearthFuel > 4 && Math.hypot(nearestPlayer.x, nearestPlayer.z) < ctx.hearthSafeRadius + 1.2)
        ? nearestPlayer
        : null;

    if (prey) {
      brain.state = 'STALK';
    } else {
      if (brain.state === 'STALK') {
        brain.state = 'IDLE';
        brain.stateTimer = 2.0 + rng() * 3.0;
      }
      brain.stateTimer -= dt;
      if (brain.stateTimer <= 0) {
        brain.state = brain.state === 'GRAZE' ? 'IDLE' : 'GRAZE';
        brain.stateTimer = 2.6 + rng() * 3.8;
        brain.wanderAngle += (rng() - 0.5) * 1.8;
      }
    }
  }

  let vx = 0;
  let vz = 0;
  const result: WildlifeStepResult = {};

  if (brain.state === 'FLEE') {
    const repX = fireRepulsor ? fireRepulsor.fx : nearestPlayer ? nearestPlayer.x : 0;
    const repZ = fireRepulsor ? fireRepulsor.fz : nearestPlayer ? nearestPlayer.z : 0;
    let ax = enemy.x - repX;
    let az = enemy.z - repZ;
    const len = Math.hypot(ax, az) || 1;
    ax /= len;
    az /= len;
    const speed = enemy.kind === 'alpha' ? 6.8 : 6.4;
    vx = ax * speed;
    vz = az * speed;
    enemy.rotY = Math.atan2(vx, vz);
    enemy.targetType = 'wander';
  } else if (brain.state === 'STALK' && nearestPlayer) {
    const dx = nearestPlayer.x - enemy.x;
    const dz = nearestPlayer.z - enemy.z;
    const d = Math.hypot(dx, dz) || 1;
    const nx = dx / d;
    const nz = dz / d;
    // Cautious flanking arc at medium distance, direct lunge when close
    const circleWeight = d > 6.5 ? 0.52 * brain.stalkSign : 0.14 * brain.stalkSign;
    const approachWeight = d > 6.5 ? 0.85 : 1.0;
    let mx = nx * approachWeight - nz * circleWeight;
    let mz = nz * approachWeight + nx * circleWeight;
    const mLen = Math.hypot(mx, mz) || 1;
    mx /= mLen;
    mz /= mLen;

    const speed = d > 7.5 ? 3.35 : enemy.kind === 'alpha' ? 5.15 : 4.75;
    vx = mx * speed;
    vz = mz * speed;
    enemy.rotY = Math.atan2(dx, dz);
    enemy.targetType = 'player';

    if (d <= WOLF_ATTACK_RANGE && ctx.now - enemy.attackAt >= WOLF_ATTACK_COOLDOWN_MS) {
      enemy.attackAt = ctx.now;
      result.attackPlayerId = nearestPlayer.id;
      result.attackDamage = enemy.kind === 'alpha' ? 18 : 13;
    }
  } else if (brain.state === 'IDLE') {
    // Quiet perimeter prowl in outer woods
    const speed = 2.05;
    vx = Math.sin(brain.wanderAngle) * speed;
    vz = Math.cos(brain.wanderAngle) * speed;
    enemy.rotY = Math.atan2(vx, vz);
    enemy.targetType = 'wander';
  } else {
    // GRAZE / crouch-listen pause
    vx = 0;
    vz = 0;
    enemy.targetType = 'wander';
  }

  let nextX = enemy.x + vx * dt;
  let nextZ = enemy.z + vz * dt;

  // Hard guard: wolves never step into lit hearth firelight or water
  if (ctx.hearthFuel > 4) {
    const minFireR = Math.max(7.2, ctx.hearthSafeRadius + 1.8);
    const nd = Math.hypot(nextX, nextZ);
    if (nd < minFireR && nd > 0.001) {
      nextX = (nextX / nd) * minFireR;
      nextZ = (nextZ / nd) * minFireR;
    }
  }

  if (!isInsideWater(nextX, nextZ, 0.9)) {
    const clamped = clampInsideForest(nextX, nextZ);
    enemy.x = clamped.x;
    enemy.z = clamped.z;
  } else {
    brain.wanderAngle += Math.PI * 0.78;
    vx = 0;
    vz = 0;
  }

  enemy.vx = vx;
  enemy.vz = vz;
  enemy.aiState = brain.state;
  return result;
}
