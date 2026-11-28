import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import {
  PLAYER_COLORS,
  resolvePlayerSkin,
  type EnemyKind,
  type PlayerSkinId,
  type ResourceKind,
  type StructureKind,
} from '../shared/gameTypes';
import type { ProceduralTextures } from './textures';
import { ensureGeometryBVH } from './bvh';
import {
  attachHandItemsToVrm,
  disposeVrmRuntime,
  loadVrmRuntime,
  type VrmRuntimeState,
} from './vrm';
import {
  applyHeightFogToMaterial,
  createSharedWinterShaderUniforms,
  injectHeightFogIntoShader,
  type HeightFogUniforms,
  type SharedWinterShaderUniforms,
  type WindUniforms,
} from './winterShaders';

export interface PlayerRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  vrmRoot: THREE.Group;
  vrmRuntime: VrmRuntimeState | null;
  vrmDisposed: boolean;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  hairPivot?: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  handItemsGroup: THREE.Group;
  axeMesh: THREE.Group;
  bowMesh: THREE.Group;
  torchMesh: THREE.Group;
  torchFlame: THREE.Mesh;
  torchLight: THREE.PointLight;
  flareMesh: THREE.Group;
  flareLight: THREE.PointLight;
  salveMesh: THREE.Group;
  kitMesh: THREE.Group;
  resourceMesh: THREE.Group;
  resLogMesh: THREE.Group;
  resStoneMesh: THREE.Group;
  resOrbMesh: THREE.Mesh;
  slashArc: THREE.Mesh;
  meleeTrail: THREE.Mesh;
  skinId: PlayerSkinId;
  stepAccum: number;
  lastStepLeft: boolean;
  prevX: number;
  prevZ: number;
}

export function disposePlayerRig(rig: PlayerRig): void {
  rig.vrmDisposed = true;
  if (rig.vrmRuntime) {
    // Re-attach handItemsGroup to rightArm before deep-disposing VRM scene so caller's disposal handles it cleanly
    if (rig.handItemsGroup.parent && rig.handItemsGroup.parent !== rig.rightArm) {
      rig.rightArm.add(rig.handItemsGroup);
    }
    rig.vrmRoot.remove(rig.vrmRuntime.vrm.scene);
    disposeVrmRuntime(rig.vrmRuntime);
    rig.vrmRuntime = null;
  }
}

export interface EnemyRig {
  group: THREE.Group;
  legs: THREE.Object3D[];
  bodyMesh: THREE.Object3D;
  headGroup?: THREE.Group;
  weaponArm?: THREE.Object3D;
  tailMesh?: THREE.Object3D;
  furMat: THREE.MeshStandardMaterial;
  eyeGlowMats?: THREE.MeshBasicMaterial[];
  hitFlash: number;
  lastAttackAt: number;
}

export interface ResourceRig {
  group: THREE.Group;
  canopyGroup?: THREE.Group;
  wobble: number;
  wobbleDirX: number;
  wobbleDirZ: number;
  seed: number;
}

export interface HearthRig {
  group: THREE.Group;
  embers: THREE.Mesh;
  emberMat: THREE.MeshStandardMaterial;
  logMat: THREE.MeshStandardMaterial;
  groundGlow: THREE.Mesh;
  safeRing: THREE.Mesh;
  light: THREE.PointLight;
}

export interface FlareRig {
  group: THREE.Group;
  light: THREE.PointLight;
  haloSprite: THREE.Sprite;
  coreSprite: THREE.Sprite;
}

export interface FirstPersonViewModelRig {
  group: THREE.Group;
  leftHandGroup: THREE.Group;
  rightHandGroup: THREE.Group;
  axeMesh: THREE.Group;
  meleeTrail: THREE.Mesh;
  bowMesh: THREE.Group;
  torchMesh: THREE.Group;
  torchFlame: THREE.Mesh;
  torchLight: THREE.PointLight;
  flareMesh: THREE.Group;
  flareLight: THREE.PointLight;
  salveMesh: THREE.Group;
  kitMesh: THREE.Group;
  resourceMesh: THREE.Group;
  resLogMesh: THREE.Group;
  resStoneMesh: THREE.Group;
  resOrbMesh: THREE.Mesh;
}

export interface VrmHandItemsKit {
  group: THREE.Group;
  axeMesh: THREE.Group;
  meleeTrail: THREE.Mesh;
  bowMesh: THREE.Group;
  torchMesh: THREE.Group;
  torchFlame: THREE.Mesh;
  torchLight: THREE.PointLight;
  flareMesh: THREE.Group;
  flareLight: THREE.PointLight;
  salveMesh: THREE.Group;
  kitMesh: THREE.Group;
  resourceMesh: THREE.Group;
  resLogMesh: THREE.Group;
  resStoneMesh: THREE.Group;
  resOrbMesh: THREE.Mesh;
}

interface ModelPool {
  geos: Map<string, THREE.BufferGeometry>;
  mats: Map<string, THREE.Material>;
}

function createMeleeTrail(): THREE.Mesh {
  const geometry = new THREE.RingGeometry(0.28, 0.62, 18, 1, -Math.PI * 0.42, Math.PI * 0.84);
  const material = new THREE.MeshBasicMaterial({
    color: 0xc8f4ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const trail = new THREE.Mesh(geometry, material);
  trail.position.set(0.02, 0.06, -0.24);
  trail.renderOrder = 5;
  trail.frustumCulled = false;
  return trail;
}

const modelPoolMap = new WeakMap<ProceduralTextures, ModelPool>();

function getModelPool(textures: ProceduralTextures): ModelPool {
  let pool = modelPoolMap.get(textures);
  if (!pool) {
    pool = { geos: new Map(), mats: new Map() };
    modelPoolMap.set(textures, pool);
  }
  return pool;
}

function pooledGeo<T extends THREE.BufferGeometry>(
  pool: ModelPool,
  key: string,
  factory: () => T
): T {
  let g = pool.geos.get(key) as T | undefined;
  if (!g) {
    g = factory();
    g.userData.pooled = true;
    pool.geos.set(key, g);
  }
  return g;
}

function pooledMat<T extends THREE.Material>(
  pool: ModelPool,
  key: string,
  factory: () => T
): T {
  let m = pool.mats.get(key) as T | undefined;
  if (!m) {
    m = factory();
    m.userData.pooled = true;
    pool.mats.set(key, m);
  }
  return m;
}

export function disposeModelPool(textures: ProceduralTextures) {
  const pool = modelPoolMap.get(textures);
  if (!pool) return;
  pool.geos.forEach((g) => g.dispose());
  pool.mats.forEach((m) => m.dispose());
  pool.geos.clear();
  pool.mats.clear();
  modelPoolMap.delete(textures);
}

/**
 * Generates an irregular, chiseled Carpathian granite boulder with oblique fracture
 * cleavage planes, grounded flat underside, triplanar UVs (for procedural stone textures),
 * and alpine slate/frost vertex colors — never a raw geometric icosahedron.
 */
export function createFacetedBoulderGeo(
  radius: number,
  detail: number,
  seed: number,
  withVertexColors = false
): THREE.BufferGeometry {
  const base = new THREE.DodecahedronGeometry(radius, Math.min(1, detail));
  const geo = base.index ? base.toNonIndexed() : base;
  if (base !== geo) base.dispose();

  // Three deterministic oblique cleavage planes to carve crisp natural granite faces
  const p1x = Math.cos(seed * 1.7), p1y = 0.48, p1z = Math.sin(seed * 1.7);
  const p1Len = Math.hypot(p1x, p1y, p1z);
  const n1x = p1x / p1Len, n1y = p1y / p1Len, n1z = p1z / p1Len;

  const p2x = Math.cos(seed * 2.9 + 2.1), p2y = 0.34, p2z = Math.sin(seed * 2.9 + 2.1);
  const p2Len = Math.hypot(p2x, p2y, p2z);
  const n2x = p2x / p2Len, n2y = p2y / p2Len, n2z = p2z / p2Len;

  const p3x = Math.cos(seed * 0.8 - 1.9), p3y = 0.72, p3z = Math.sin(seed * 0.8 - 1.9);
  const p3Len = Math.hypot(p3x, p3y, p3z);
  const n3x = p3x / p3Len, n3y = p3y / p3Len, n3z = p3z / p3Len;

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    // Quantize position so non-indexed shared corners stay watertight
    const qx = Math.round(vx * 500) * 0.002;
    const qy = Math.round(vy * 500) * 0.002;
    const qz = Math.round(vz * 500) * 0.002;

    const strata =
      Math.sin(qx * 2.8 + seed) * 0.16 +
      Math.cos(qy * 4.6 - seed * 1.3) * 0.11 +
      Math.sin(qz * 3.1 + seed * 0.7) * 0.15 +
      Math.cos((qx - qz) * 4.4 + seed * 2.2) * 0.09;
    const disp = 0.96 + strata;

    let x = vx * disp;
    let y = vy * disp;
    let z = vz * disp;

    // Slight natural base broadening & top taper like weathered alpine granite
    const hNorm = Math.max(-1, Math.min(1, y / Math.max(0.05, radius)));
    const taper = 1.0 - Math.max(0, hNorm) * 0.16 + Math.max(0, -hNorm) * 0.14;
    x *= taper;
    z *= taper;

    // Shear along oblique granite fracture planes for sharp angular slabs
    const d1 = x * n1x + y * n1y + z * n1z;
    const lim1 = radius * 0.78;
    if (d1 > lim1) {
      const cut = (d1 - lim1) * 0.68;
      x -= n1x * cut;
      y -= n1y * cut;
      z -= n1z * cut;
    }
    const d2 = x * n2x + y * n2y + z * n2z;
    const lim2 = radius * 0.74;
    if (d2 > lim2) {
      const cut = (d2 - lim2) * 0.64;
      x -= n2x * cut;
      y -= n2y * cut;
      z -= n2z * cut;
    }
    const d3 = x * n3x + y * n3y + z * n3z;
    const lim3 = radius * 0.80;
    if (d3 > lim3) {
      const cut = (d3 - lim3) * 0.56;
      x -= n3x * cut;
      y -= n3y * cut;
      z -= n3z * cut;
    }

    // Grounded flat underside so rock nests firmly in snow
    const baseFloor = -radius * 0.36;
    if (y < baseFloor) {
      y = baseFloor + (y - baseFloor) * 0.28;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();

  // Triplanar-projected UVs based on dominant face normal so stoneMap tiles without polar pinching
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);
  const uvScale = 0.72 / Math.max(0.25, radius);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const anx = Math.abs(norm.getX(i));
    const any = Math.abs(norm.getY(i));
    const anz = Math.abs(norm.getZ(i));
    if (any >= anx && any >= anz) {
      uvs[i * 2] = x * uvScale + 0.5;
      uvs[i * 2 + 1] = z * uvScale + 0.5;
    } else if (anx >= anz) {
      uvs[i * 2] = z * uvScale + 0.5;
      uvs[i * 2 + 1] = y * uvScale + 0.5;
    } else {
      uvs[i * 2] = x * uvScale + 0.5;
      uvs[i * 2 + 1] = y * uvScale + 0.5;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  if (withVertexColors) {
    const colors = new Float32Array(pos.count * 3);
    const col = new THREE.Color();
    const lichenCol = new THREE.Color(0x6d7c68);
    const highlightCol = new THREE.Color(0xc2ccd6);
    const baseGranite = new THREE.Color(0x98a2ac);
    const dampCrevice = new THREE.Color(0x525b66);

    for (let i = 0; i < pos.count; i++) {
      const vy = pos.getY(i);
      const ny = norm.getY(i);
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const lichenPatch = Math.sin(vx * 3.1 + seed) * Math.cos(vz * 3.3 - seed);

      col.copy(baseGranite);
      if (ny > 0.35 && vy > 0) {
        col.lerp(highlightCol, Math.min(1, (ny - 0.35) * 0.95));
      } else if (ny > 0.1 && lichenPatch > 0.25) {
        col.lerp(lichenCol, Math.min(0.45, (lichenPatch - 0.25) * 0.55));
      } else if (vy < -radius * 0.1 || ny < -0.05) {
        col.lerp(dampCrevice, 0.52);
      }
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a natural multi-rock Carpathian granite cluster (2–3 overlapping irregular
 * sheared granite boulders anchored at ground level) replacing single geometric shapes.
 */
export function createGraniteClusterGeo(
  seed = 2.3,
  rockCount: 2 | 3 = 3
): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry }> = [];

  // 1. Primary angular granite monolith (asymmetrical, tilted ridge, wide grounded base)
  const main = createFacetedBoulderGeo(0.96, 1, seed, true);
  main.scale(1.24, 0.90, 0.96);
  main.rotateX(0.08);
  main.rotateY(0.28 + (seed % 1.2));
  main.rotateZ(-0.14);
  main.translate(-0.08, 0.44, -0.04);
  parts.push({ geo: main });

  // 2. Secondary overlapping granite shoulder slab wedged into the right-front flank
  const shoulder = createFacetedBoulderGeo(0.68, 1, seed + 3.4, true);
  shoulder.scale(1.18, 0.78, 0.88);
  shoulder.rotateX(0.32);
  shoulder.rotateY(1.15);
  shoulder.rotateZ(0.22);
  shoulder.translate(0.64, 0.28, 0.34);
  parts.push({ geo: shoulder });

  if (rockCount >= 3) {
    // 3. Tertiary grounded granite wedge anchoring the opposite flank
    const wedge = createFacetedBoulderGeo(0.56, 1, seed + 6.8, true);
    wedge.scale(1.12, 0.66, 0.98);
    wedge.rotateX(-0.24);
    wedge.rotateY(-0.75);
    wedge.rotateZ(0.36);
    wedge.translate(-0.62, 0.20, 0.24);
    parts.push({ geo: wedge });
  }

  return mergeNormalizedParts(parts);
}

function createScallopedConeGeo(
  radius: number,
  height: number,
  radialSegs: number,
  heightSegs: number,
  seed: number,
  droop = 0.24
): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, height, radialSegs, heightSegs);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const r = Math.hypot(vx, vz);
    if (r > 0.01) {
      const ang = Math.atan2(vz, vx);
      const hNorm = Math.max(0, Math.min(1, (vy + height * 0.5) / height));
      const rNorm = r / radius;
      const lobe =
        1.0 +
        Math.sin(ang * 5 + seed) * 0.22 * (1 - hNorm * 0.55) +
        Math.cos(ang * 3 - seed * 1.3) * 0.14;
      const sag = droop * rNorm * rNorm * (1 - hNorm * 0.7);
      pos.setXYZ(i, vx * lobe, vy - sag, vz * lobe);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function mergeNormalizedParts(
  parts: Array<{ geo: THREE.BufferGeometry; colorHex?: number; isBark?: number }>
): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  for (const { geo, colorHex, isBark = 0 } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (colorHex !== undefined) {
      c.setHex(colorHex);
      const cols = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        cols[i * 3] = c.r;
        cols[i * 3 + 1] = c.g;
        cols[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    } else if (!g.attributes.color) {
      const cols = new Float32Array(count * 3);
      cols.fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }
    if (!g.attributes.aBark) {
      const barkAttr = new Float32Array(count);
      barkAttr.fill(isBark);
      g.setAttribute('aBark', new THREE.BufferAttribute(barkAttr, 1));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color' && key !== 'aBark') {
        g.deleteAttribute(key);
      }
    }
    prepared.push(g);
  }
  const merged = BufferGeometryUtils.mergeGeometries(prepared, false);
  for (const p of prepared) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds a crisp, stylized Carpathian mountain spruce optimized for locked 60 FPS:
 * - Tapered 7-segment bark trunk with buttress root flare (`aBark = 1.0`)
 * - 7 crisp stylized bough tiers (7–8 radial segments, 2 vertical rings) designed for
 *   `flatShading: true` + procedural pine-needle & snow-dusted canvas texture (`foliageMap`)
 * - Balanced vertex-color shading (underside AO + upper snow accents) so the needle texture reads sharp
 */
export function createMergedPineTreeGeo(scale = 1.0): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry; isBark: number }> = [];
  const cTmp = new THREE.Color();
  const cBarkBase = new THREE.Color(0x302117);
  const cBarkMid = new THREE.Color(0x4a3525);
  const cBarkTop = new THREE.Color(0x3a281c);

  const trunkBendX = (hNorm: number) => Math.sin(hNorm * Math.PI * 1.15) * 0.14 * scale;
  const trunkBendZ = (hNorm: number) => Math.cos(hNorm * Math.PI * 0.9 - 0.6) * 0.08 * scale;

  // 1. Tapered 7-segment Carpathian spruce trunk (~6.7m at scale=1.0)
  const trunkH = 6.7 * scale;
  const trunk = new THREE.CylinderGeometry(0.056 * scale, 0.265 * scale, trunkH, 7, 4);
  trunk.translate(0, trunkH * 0.5, 0);
  const tPos = trunk.attributes.position as THREE.BufferAttribute;
  const tCols = new Float32Array(tPos.count * 3);
  const tBark = new Float32Array(tPos.count);
  for (let i = 0; i < tPos.count; i++) {
    let x = tPos.getX(i);
    const y = tPos.getY(i);
    let z = tPos.getZ(i);
    const h = Math.max(0, Math.min(1, y / trunkH));
    if (h < 0.22) {
      const ang = Math.atan2(z, x);
      const rootRidge = 1 + (0.22 - h) * (1.24 + Math.sin(ang * 3 + 0.4) * 0.34);
      x *= rootRidge;
      z *= rootRidge;
    }
    x += trunkBendX(h);
    z += trunkBendZ(h);
    tPos.setXYZ(i, x, y, z);

    const ang = Math.atan2(z, x);
    const barkVar = 0.88 + Math.sin(ang * 3 + h * 9.0) * 0.10;
    cTmp.copy(h < 0.55 ? cBarkBase : cBarkMid).lerp(h < 0.55 ? cBarkMid : cBarkTop, h);
    cTmp.multiplyScalar(barkVar);
    tCols[i * 3] = cTmp.r;
    tCols[i * 3 + 1] = cTmp.g;
    tCols[i * 3 + 2] = cTmp.b;
    tBark[i] = 1.0;
  }
  trunk.computeVertexNormals();
  trunk.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
  trunk.setAttribute('aBark', new THREE.BufferAttribute(tBark, 1));
  parts.push({ geo: trunk, isBark: 1 });

  // 2. Crisp stylized drooping Carpathian spruce boughs (7–8 radial segments per tier, flat-shaded + textured)
  const tiers = [
    { y: 2.12, h: 1.78, rBase: 2.30, rTop: 0.44, segs: 8, droop: 0.46, phase: 0.22, col: 0x9ab3a2 },
    { y: 3.16, h: 1.70, rBase: 2.04, rTop: 0.38, segs: 8, droop: 0.42, phase: 0.94, col: 0xa2bca9 },
    { y: 4.16, h: 1.62, rBase: 1.78, rTop: 0.33, segs: 8, droop: 0.36, phase: 1.68, col: 0xaac4b0 },
    { y: 5.12, h: 1.52, rBase: 1.50, rTop: 0.28, segs: 7, droop: 0.32, phase: 2.42, col: 0xb2ccb7 },
    { y: 6.02, h: 1.42, rBase: 1.22, rTop: 0.22, segs: 7, droop: 0.26, phase: 0.64, col: 0xbcd4c0 },
    { y: 6.88, h: 1.30, rBase: 0.94, rTop: 0.16, segs: 7, droop: 0.20, phase: 1.48, col: 0xc5dcc8 },
    { y: 7.70, h: 1.18, rBase: 0.66, rTop: 0.10, segs: 7, droop: 0.14, phase: 2.28, col: 0xd0e4d4 },
  ];

  const cUnder = new THREE.Color(0x3a4d43);
  const cSnowHighlight = new THREE.Color(0xeef5fb);
  const cTier = new THREE.Color();

  const buildStylizedBoughTier = (
    tierIdx: number,
    yBase: number,
    height: number,
    rBase: number,
    rTop: number,
    radialSegs: number,
    droop: number,
    phase: number,
    baseColorHex: number,
    tierNorm: number
  ): THREE.BufferGeometry => {
    const heightSegs = 2;
    const g = new THREE.CylinderGeometry(rTop * scale, rBase * scale, height * scale, radialSegs, heightSegs, false);
    g.translate(0, (height * 0.5) * scale, 0);

    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const hCenter = Math.min(1, ((yBase + height * 0.4) * scale) / trunkH);
    const cx = trunkBendX(hCenter);
    const cz = trunkBendZ(hCenter);
    const seed = tierIdx * 17.3 + phase * 3.1;

    for (let v = 0; v < pos.count; v++) {
      let vx = pos.getX(v);
      let vy = pos.getY(v);
      let vz = pos.getZ(v);
      const radius = Math.hypot(vx, vz);
      const yNorm = Math.max(0, Math.min(1, vy / Math.max(0.01, height * scale)));

      if (radius > 0.005) {
        const ang = Math.atan2(vz, vx);
        // Organic irregular stylized conifer facets (crisp bough overhangs without uniform cone look)
        const asym =
          1.0 +
          Math.sin(ang * 2.0 + seed) * 0.11 +
          Math.cos(ang * 3.0 - seed * 0.8) * 0.09 +
          Math.sin(ang * Math.floor(radialSegs * 0.5) + phase) * 0.09;
        const skirtWeight = Math.pow(1.0 - yNorm, 0.88);
        const bell = 1.0 + Math.sin(yNorm * Math.PI) * 0.10;
        const rScale = asym * bell;

        vx *= rScale;
        vz *= rScale;

        // Crisp snow-weighted bough droop along the lower rim
        const cornerSag = droop * scale * skirtWeight * (0.76 + 0.30 * Math.cos(ang * 3.0 + seed));
        vy -= cornerSag;
      } else if (vy < 0.02) {
        vy += 0.22 * scale;
      }

      pos.setXYZ(v, vx + cx, vy + yBase * scale, vz + cz);
      // Tile pine-needle canvas texture 2x horizontally so needles stay crisp and detailed
      uv.setXY(v, uv.getX(v) * 2.0, uv.getY(v));
    }

    g.computeVertexNormals();
    const norm = g.attributes.normal as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const barkWeights = new Float32Array(pos.count);
    cTier.setHex(baseColorHex);

    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v) - cx;
      const vy = pos.getY(v) - yBase * scale;
      const vz = pos.getZ(v) - cz;
      const ny = norm.getY(v);
      const ang = Math.atan2(vz, vx);
      const rNorm = Math.min(1, Math.hypot(vx, vz) / Math.max(0.1, rBase * scale));
      const yNorm = Math.max(0, Math.min(1, vy / Math.max(0.01, height * scale)));

      cTmp.copy(cTier);
      if (ny < -0.1) {
        cTmp.lerp(cUnder, 0.72);
      } else {
        const facetBright = 0.84 + rNorm * 0.18 + tierNorm * 0.10 + Math.sin(ang * 3.0 + seed) * 0.05;
        cTmp.multiplyScalar(facetBright);
        const upperFrost = Math.max(0, Math.min(0.42, (ny - 0.34) * (0.45 + yNorm * 0.45) * (0.5 + tierNorm * 0.5)));
        if (upperFrost > 0.02) {
          cTmp.lerp(cSnowHighlight, upperFrost);
        }
      }
      cols[v * 3] = cTmp.r;
      cols[v * 3 + 1] = cTmp.g;
      cols[v * 3 + 2] = cTmp.b;
      barkWeights[v] = 0.0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.setAttribute('aBark', new THREE.BufferAttribute(barkWeights, 1));
    return g;
  };

  for (let w = 0; w < tiers.length; w++) {
    const t = tiers[w];
    const tierNorm = w / (tiers.length - 1);
    parts.push({
      geo: buildStylizedBoughTier(w, t.y, t.h, t.rBase, t.rTop, t.segs, t.droop, t.phase, t.col, tierNorm),
      isBark: 0,
    });
  }

  // 3. Crisp 7-segment stylized spruce leader spire at the apex (y = 8.45..9.68m)
  const spireH = 1.26 * scale;
  const spire = new THREE.ConeGeometry(0.36 * scale, spireH, 7, 2, false);
  spire.translate(trunkBendX(1), 9.05 * scale, trunkBendZ(1));
  const spPos = spire.attributes.position as THREE.BufferAttribute;
  const spUv = spire.attributes.uv as THREE.BufferAttribute;
  for (let v = 0; v < spPos.count; v++) {
    const vx = spPos.getX(v);
    const vy = spPos.getY(v);
    const vz = spPos.getZ(v);
    const sh = Math.max(0, Math.min(1, (vy - 8.42 * scale) / spireH));
    const ang = Math.atan2(vz - trunkBendZ(1), vx - trunkBendX(1));
    const jag = 1 + Math.sin(ang * 3 + sh * 3.2) * 0.12 * (1 - sh);
    spPos.setXYZ(
      v,
      trunkBendX(1) + (vx - trunkBendX(1)) * jag + sh * sh * 0.07 * scale,
      vy,
      trunkBendZ(1) + (vz - trunkBendZ(1)) * jag
    );
    spUv.setXY(v, spUv.getX(v) * 1.5, spUv.getY(v));
  }
  spire.computeVertexNormals();
  const spCols = new Float32Array(spPos.count * 3);
  const spBark = new Float32Array(spPos.count);
  cTier.setHex(0xd4e6d8);
  for (let v = 0; v < spPos.count; v++) {
    const sh = Math.max(0, Math.min(1, (spPos.getY(v) - 8.42 * scale) / spireH));
    cTmp.copy(cTier).lerp(cSnowHighlight, sh * 0.35);
    spCols[v * 3] = cTmp.r;
    spCols[v * 3 + 1] = cTmp.g;
    spCols[v * 3 + 2] = cTmp.b;
    spBark[v] = 0.0;
  }
  spire.setAttribute('color', new THREE.BufferAttribute(spCols, 3));
  spire.setAttribute('aBark', new THREE.BufferAttribute(spBark, 1));
  parts.push({ geo: spire, isBark: 0 });

  return mergeNormalizedParts(parts);
}

/**
 * Crisp stylized flat-shaded PBR material (`flatShading: true`) for Carpathian spruces:
 * - Paired with procedural pine-needle & snow-dusted `foliageMap` + matte `foliageRoughnessMap`
 *   so conifer branches read sharp and tactile (never smooth plastic).
 * - Trunk vertices (`aBark ~ 1`) bypass the needle map in favor of weathered brown bark grain.
 * - Continuous GPU vertex wind shader driven strictly by frame-accumulated `uWindPhase`.
 */
export function createMergedPineTreeMat(
  textures: ProceduralTextures,
  windUniforms: WindUniforms,
  swayAmp = 0.24,
  heightFogUniforms?: HeightFogUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: textures.foliageMap,
    roughnessMap: textures.foliageRoughnessMap,
    roughness: 0.98,
    metalness: 0.0,
    envMapIntensity: 0.32,
    vertexColors: true,
    flatShading: true,
  });
  const cacheKey = `vatra_spruce_stylized_textured_${swayAmp.toFixed(2)}_${heightFogUniforms ? 'hf' : 'plain'}`;
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindPhase = windUniforms.uWindPhase;
    shader.uniforms.uWindDir = windUniforms.uWindDir;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.vertexShader =
      `attribute float aBark;
       varying float vBark;
       uniform float uWindPhase;
       uniform vec2 uWindDir;
       uniform float uWindStrength;\n` +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vBark = aBark;
           vec4 cw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
           vec3 treeWorldPos = (modelMatrix * cw).xyz;
           vec3 toCam = treeWorldPos - cameraPosition;
           float camDistSq = dot(toCam, toCam);
           if (camDistSq < 4624.0) {
             float distFade = 1.0 - smoothstep(3200.0, 4624.0, camDistSq);
             float heightWeight = pow(clamp(position.y / 9.5, 0.0, 1.0), 2.0);
             float phaseOffset = treeWorldPos.x * 0.19 + treeWorldPos.z * 0.16;
             float primaryWave = sin(uWindPhase + phaseOffset) * 0.7
                               + sin(uWindPhase * 1.73 + phaseOffset * 1.3) * 0.3;
             float crossWave = cos(uWindPhase * 0.78 + phaseOffset * 1.15) * 0.28;
             float gust = (0.30 + 0.70 * primaryWave) * uWindStrength;
             float swayScale = ${swayAmp.toFixed(2)} * (0.90 + uWindStrength * 1.35) * heightWeight * distFade;
             vec2 wPerp = vec2(-uWindDir.y, uWindDir.x);
             transformed.x += (uWindDir.x * gust + wPerp.x * crossWave * uWindStrength) * swayScale;
             transformed.z += (uWindDir.y * gust + wPerp.y * crossWave * uWindStrength) * swayScale;

             // Subtle continuous outer-bough flutter driven strictly by uWindPhase
             float tipRadius = smoothstep(0.24, 1.85, length(position.xz));
             float flutterPhase = uWindPhase * 2.15 + position.y * 1.35 + phaseOffset * 1.6;
             float flutterAmp = (0.022 + uWindStrength * 0.048) * tipRadius * heightWeight * distFade;
             transformed.x += sin(flutterPhase) * flutterAmp;
             transformed.y += cos(flutterPhase * 1.21) * flutterAmp * 0.45;
             transformed.z += cos(flutterPhase * 0.89) * flutterAmp;
           }`
        )
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
           #if defined( USE_COLOR ) && defined( USE_INSTANCING_COLOR )
             // Preserve weathered brown bark (aBark ~ 1) from per-instance green hue variation
             vColor.rgb = mix(vColor.rgb, color.rgb, clamp(aBark, 0.0, 1.0));
           #endif`
        );

    shader.fragmentShader =
      `varying float vBark;\n` +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
           vec4 sampledDiffuseColor = texture2D( map, vMapUv );
           float barkGrain = 0.82 + 0.18 * sin(vMapUv.x * 32.0 + sin(vMapUv.y * 12.0) * 1.4);
           sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(barkGrain), smoothstep(0.45, 0.65, vBark));
           diffuseColor *= sampledDiffuseColor;
         #endif`
      );

    if (heightFogUniforms) {
      injectHeightFogIntoShader(shader, heightFogUniforms);
    }
  };
  return mat;
}

function createSurvivalAxeModel(textures: ProceduralTextures): THREE.Group {
  const pool = getModelPool(textures);
  const axe = new THREE.Group();

  // Carpathian / Nordic bearded axe materials (dark oiled ash haft, oiled leather wrap, forged dark iron + honed steel edge)
  const woodMat = pooledMat(
    pool,
    'carpath_axe_wood',
    () =>
      new THREE.MeshStandardMaterial({
        map: textures.barkMap,
        color: 0x452d1d,
        roughness: 0.84,
        metalness: 0.03,
      })
  );
  const leatherWrapMat = pooledMat(
    pool,
    'carpath_axe_leather',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x1d140f,
        normalMap: textures.leatherNormalMap,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughness: 0.76,
        metalness: 0.05,
      })
  );
  const forgedIronMat = pooledMat(
    pool,
    'carpath_axe_forged',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x252b32,
        bumpMap: textures.stoneBumpMap,
        bumpScale: 0.014,
        roughness: 0.62,
        metalness: 0.56,
      })
  );
  const pollIronMat = pooledMat(
    pool,
    'carpath_axe_poll',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x38414b,
        roughness: 0.48,
        metalness: 0.62,
      })
  );
  const honedEdgeMat = pooledMat(
    pool,
    'carpath_axe_edge',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0xdce7f2,
        emissive: 0x283542,
        emissiveIntensity: 0.35,
        roughness: 0.16,
        metalness: 0.9,
      })
  );
  const ironRivetMat = pooledMat(
    pool,
    'carpath_axe_rivet',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x7c6950,
        roughness: 0.44,
        metalness: 0.72,
      })
  );

  // 1. Sleek S-curved dark oiled ash haft (oval cross-section)
  const haftGeo = pooledGeo(pool, 'carpath_axe_haft', () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.18, 0.048),
      new THREE.Vector3(0, -0.02, 0.012),
      new THREE.Vector3(0, 0.19, -0.022),
      new THREE.Vector3(0, 0.39, -0.004),
      new THREE.Vector3(0, 0.54, 0.004),
    ]);
    const g = new THREE.TubeGeometry(curve, 14, 0.0185, 8, false);
    g.scale(0.74, 1.0, 1.24);
    g.computeVertexNormals();
    return g;
  });
  const haft = new THREE.Mesh(haftGeo, woodMat);
  axe.add(haft);

  // Flared carved pommel heel + tarnished bronze lanyard rivet
  const pommel = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_pommel', () => {
      const g = new THREE.CylinderGeometry(0.017, 0.027, 0.052, 7);
      g.scale(0.78, 1.0, 1.32);
      return g;
    }),
    woodMat
  );
  pommel.position.set(0, -0.195, 0.054);
  pommel.rotation.x = 0.26;
  const pommelPin = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_pin', () => new THREE.CylinderGeometry(0.0045, 0.0045, 0.036, 6)),
    ironRivetMat
  );
  pommelPin.rotation.z = Math.PI / 2;
  pommelPin.position.set(0, -0.165, 0.043);
  axe.add(pommel, pommelPin);

  // 2. Dark oiled leather grip wrap + crossed diagonal leather straps
  const gripGeo = pooledGeo(pool, 'carpath_axe_grip_sleeve', () => {
    const gripCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.125, 0.034),
      new THREE.Vector3(0, 0.0, 0.008),
      new THREE.Vector3(0, 0.145, -0.014),
    ]);
    const g = new THREE.TubeGeometry(gripCurve, 8, 0.0218, 8, false);
    g.scale(0.78, 1.0, 1.24);
    g.computeVertexNormals();
    return g;
  });
  axe.add(new THREE.Mesh(gripGeo, leatherWrapMat));

  const strapGeo = pooledGeo(pool, 'carpath_axe_leather_band', () => {
    const g = new THREE.TorusGeometry(0.0232, 0.0042, 5, 10);
    g.rotateX(Math.PI / 2);
    g.scale(0.78, 1.0, 1.26);
    return g;
  });
  const wrapY = [-0.095, -0.042, 0.012, 0.068, 0.122];
  const wrapZ = [0.028, 0.016, 0.004, -0.006, -0.014];
  for (let i = 0; i < wrapY.length; i++) {
    const band = new THREE.Mesh(strapGeo, leatherWrapMat);
    band.position.set(0, wrapY[i], wrapZ[i]);
    band.rotation.x = 0.18;
    band.rotation.z = i % 2 === 0 ? 0.16 : -0.16;
    axe.add(band);
  }

  // 3. Forged dark iron socket eye, leather overstrike collar & forged iron top wedge
  const eyeCollar = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_eye', () => {
      const g = new THREE.CylinderGeometry(0.029, 0.032, 0.098, 8);
      g.scale(0.82, 1.0, 1.42);
      return g;
    }),
    forgedIronMat
  );
  eyeCollar.position.set(0, 0.455, 0.0);

  const neckGuard = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_neck_guard', () => new THREE.CylinderGeometry(0.0215, 0.0205, 0.056, 7)),
    leatherWrapMat
  );
  neckGuard.scale.set(0.82, 1.0, 1.28);
  neckGuard.position.set(0, 0.375, -0.004);

  const topWedge = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_wedge', () => new THREE.BoxGeometry(0.013, 0.014, 0.042)),
    pollIronMat
  );
  topWedge.position.set(0, 0.542, 0.004);
  axe.add(eyeCollar, neckGuard, topWedge);

  // 4. Forged dark iron "bearded" Nordic/Carpathian blade (skegg sweeping down behind underside notch, faces -Z)
  const bladeBodyGeo = pooledGeo(pool, 'carpath_axe_bearded_body', () => {
    const s = new THREE.Shape();
    // Upper neck out from iron eye
    s.moveTo(0.012, 0.044);
    s.lineTo(0.072, 0.048);
    // Slight upward sweep to top heel
    s.quadraticCurveTo(0.145, 0.058, 0.198, 0.076);
    // Curved blade edge backline sweeping down into long bearded skegg
    s.quadraticCurveTo(0.222, -0.025, 0.188, -0.142);
    // Bearded tip curving cleanly back inward to deep underside finger notch
    s.quadraticCurveTo(0.142, -0.146, 0.118, -0.112);
    s.quadraticCurveTo(0.104, -0.058, 0.068, -0.042);
    s.lineTo(0.012, -0.038);
    s.closePath();

    const g = new THREE.ExtrudeGeometry(s, {
      steps: 1,
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.0045,
      bevelSegments: 2,
    });
    g.translate(0, 0, -0.011);
    g.rotateY(Math.PI / 2); // +X -> -Z (forward cutting direction)
    g.computeVertexNormals();
    return g;
  });
  const bladeBody = new THREE.Mesh(bladeBodyGeo, forgedIronMat);
  bladeBody.position.set(0, 0.452, 0);
  axe.add(bladeBody);

  // 5. Beveled lighter metallic honed cutting edge tracing the entire bearded arc
  const cuttingEdgeGeo = pooledGeo(pool, 'carpath_axe_bearded_edge', () => {
    const s = new THREE.Shape();
    s.moveTo(0.184, -0.142);
    s.quadraticCurveTo(0.205, -0.148, 0.214, -0.142);
    s.quadraticCurveTo(0.246, -0.022, 0.22, 0.082);
    s.lineTo(0.192, 0.077);
    s.quadraticCurveTo(0.216, -0.024, 0.184, -0.142);
    s.closePath();

    const g = new THREE.ExtrudeGeometry(s, {
      steps: 1,
      depth: 0.005,
      bevelEnabled: true,
      bevelThickness: 0.0038,
      bevelSize: 0.0018,
      bevelSegments: 1,
    });
    g.translate(0, 0, -0.0025);
    g.rotateY(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  });
  const cuttingEdge = new THREE.Mesh(cuttingEdgeGeo, honedEdgeMat);
  cuttingEdge.position.set(0, 0.452, 0);
  axe.add(cuttingEdge);

  // 6. Compact chamfered forged hammer poll extending toward +Z
  const pollBlock = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_poll_block', () => new THREE.BoxGeometry(0.038, 0.072, 0.044)),
    pollIronMat
  );
  pollBlock.position.set(0, 0.455, 0.05);
  const pollFace = new THREE.Mesh(
    pooledGeo(pool, 'carpath_axe_poll_face', () => new THREE.BoxGeometry(0.032, 0.058, 0.009)),
    honedEdgeMat
  );
  pollFace.position.set(0, 0.455, 0.074);
  axe.add(pollBlock, pollFace);

  return axe;
}

export interface InstancedResourcePool {
  group: THREE.Group;
  treeNear: THREE.InstancedMesh;
  treeFar: THREE.InstancedMesh;
  rockBody: THREE.InstancedMesh;
  rockOre: THREE.InstancedMesh;
  berryLeaf: THREE.InstancedMesh;
  berryFruit: THREE.InstancedMesh;
  charredWood: THREE.InstancedMesh;
  charredEmber: THREE.InstancedMesh;
  updateTime: (elapsed: number) => void;
  setTreeNearShadows: (enabled: boolean) => void;
  dispose: () => void;
}

export function applySnowCapShader(
  mat: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial,
  thresholdLow: number,
  thresholdHigh: number,
  strength: number,
  cacheKey = 'snowcap',
  heightFogUniforms?: HeightFogUniforms
): void {
  mat.customProgramCacheKey = () => `${cacheKey}_${heightFogUniforms ? 'hf' : 'plain'}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vSnowNormal;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           vSnowNormal = normalize(mat3(instanceMatrix) * normal);
         #else
           vSnowNormal = normalize(normal);
         #endif`
      );
    shader.fragmentShader =
      `varying vec3 vSnowNormal;\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float snowMask = smoothstep(${thresholdLow.toFixed(2)}, ${thresholdHigh.toFixed(2)}, vSnowNormal.y);
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.91, 0.96), snowMask * ${strength.toFixed(2)});`
      );
    if (heightFogUniforms) {
      injectHeightFogIntoShader(shader, heightFogUniforms);
    }
  };
}

export function createInstancedResourcePool(
  textures: ProceduralTextures,
  sharedShaders?: SharedWinterShaderUniforms
): InstancedResourcePool {
  const group = new THREE.Group();
  const shaders = sharedShaders ?? createSharedWinterShaderUniforms();

  // --- SINGLE MERGED CONIFER TREE GEOMETRY & MATERIAL (1 draw call per instanced tier) ---
  const treeGeo = createMergedPineTreeGeo(1.0);
  const treeMat = createMergedPineTreeMat(textures, shaders.wind, 0.24, shaders.heightFog);

  // --- NATURAL MULTI-ROCK GRANITE CLUSTER (3 overlapping sheared granite shapes + stone/snow-cap shading) ---
  const rockBodyGeo = createGraniteClusterGeo(2.3, 3);

  const c1 = new THREE.OctahedronGeometry(0.24, 0);
  c1.scale(0.85, 1.42, 0.85);
  c1.rotateX(0.42);
  c1.rotateY(0.32);
  c1.rotateZ(0.24);
  c1.translate(-0.24, 0.88, 0.44);
  const c2 = new THREE.OctahedronGeometry(0.18, 0);
  c2.scale(0.8, 1.32, 0.8);
  c2.rotateX(-0.32);
  c2.rotateY(0.75);
  c2.rotateZ(0.28);
  c2.translate(0.46, 0.72, -0.18);
  const c3 = new THREE.OctahedronGeometry(0.14, 0);
  c3.scale(0.8, 1.28, 0.8);
  c3.rotateX(0.22);
  c3.rotateZ(-0.45);
  c3.translate(-0.48, 0.56, 0.30);
  const rockOreGeo = mergeNormalizedParts([{ geo: c1 }, { geo: c2 }, { geo: c3 }]);

  const rockBodyMat = new THREE.MeshStandardMaterial({
    map: textures.stoneMap,
    roughnessMap: textures.stoneRoughnessMap,
    roughness: 0.96,
    metalness: 0.03,
    envMapIntensity: 0.30,
    vertexColors: true,
    flatShading: true,
  });
  applySnowCapShader(rockBodyMat, 0.50, 0.80, 0.86, 'vatra_granite_snowcap', shaders.heightFog);
  const rockOreMat = new THREE.MeshLambertMaterial({
    color: 0x62b2d0,
    emissive: 0x164254,
    emissiveIntensity: 0.58,
    flatShading: true,
  });
  applyHeightFogToMaterial(rockOreMat, shaders.heightFog, 'vatra_rock_ore_hf');

  // --- LEAFY BERRY BUSH WITH STEMS & RED/PURPLE BERRY CLUSTERS ---
  const bushParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];
  for (let s = 0; s < 4; s++) {
    const a = (s / 4) * Math.PI * 2 + 0.4;
    const stem = new THREE.CylinderGeometry(0.032, 0.055, 0.56, 5);
    stem.rotateZ(-Math.cos(a) * 0.38);
    stem.rotateX(Math.sin(a) * 0.38);
    stem.translate(Math.cos(a) * 0.14, 0.22, Math.sin(a) * 0.14);
    bushParts.push({ geo: stem, colorHex: 0x5c422c });
  }
  const leafLobes = [
    { r: 0.56, x: 0.0, y: 0.52, z: 0.0, sx: 1.15, sy: 0.88, sz: 1.12, seed: 1.5, col: 0x2b6645 },
    { r: 0.44, x: 0.42, y: 0.42, z: 0.26, sx: 1.05, sy: 0.82, sz: 0.95, seed: 3.1, col: 0x357850 },
    { r: 0.42, x: -0.38, y: 0.38, z: -0.22, sx: 1.0, sy: 0.84, sz: 1.05, seed: 4.8, col: 0x2f6d4a },
    { r: 0.38, x: -0.26, y: 0.46, z: 0.36, sx: 0.96, sy: 0.78, sz: 0.92, seed: 6.2, col: 0x3b8055 },
    { r: 0.36, x: 0.24, y: 0.64, z: -0.28, sx: 1.02, sy: 0.8, sz: 0.96, seed: 7.7, col: 0x428b5b },
  ];
  for (const l of leafLobes) {
    const g = createFacetedBoulderGeo(l.r, 1, l.seed, false);
    g.scale(l.sx, l.sy, l.sz);
    g.translate(l.x, l.y, l.z);
    bushParts.push({ geo: g, colorHex: l.col });
  }
  const berryLeafGeo = mergeNormalizedParts(bushParts);

  // Distinct tight clusters of red & purple berries nestled across the foliage lobes
  const clusterCenters: Array<[number, number, number, number]> = [
    [0.24, 0.76, 0.44, 0xd82a3e],
    [-0.28, 0.72, 0.38, 0x7c2d7e],
    [0.54, 0.56, 0.34, 0xd82a3e],
    [-0.44, 0.54, -0.32, 0x86318c],
    [0.08, 0.9, -0.22, 0xc82438],
    [0.36, 0.68, -0.34, 0x6f2674],
    [-0.14, 0.84, 0.14, 0xe1354a],
  ];
  const berryFruitParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];
  clusterCenters.forEach(([cx, cy, cz, col], idx) => {
    for (let b = 0; b < 3; b++) {
      const ba = b * 2.1 + idx * 0.7;
      const g = new THREE.IcosahedronGeometry(0.068 - b * 0.008, 0);
      g.translate(cx + Math.cos(ba) * 0.065, cy + (b === 0 ? 0.04 : -0.02), cz + Math.sin(ba) * 0.065);
      berryFruitParts.push({ geo: g, colorHex: col });
    }
  });
  const berryFruitGeo = mergeNormalizedParts(berryFruitParts);

  const berryLeafMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
  });
  applySnowCapShader(berryLeafMat, 0.36, 0.78, 0.78, 'vatra_berry_snowcap', shaders.heightFog);
  const berryFruitMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });
  applyHeightFogToMaterial(berryFruitMat, shaders.heightFog, 'vatra_berry_fruit_hf');

  // --- CHARRED STUMP / EXTINGUISHED CAMPFIRE (NATURAL COAL & CHARCOAL SOURCE) ---
  const charredWoodParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];
  const ashBase = new THREE.CylinderGeometry(0.46, 0.56, 0.07, 8);
  ashBase.translate(0, 0.035, 0);
  charredWoodParts.push({ geo: ashBase, colorHex: 0x3b3735 });

  const stumpCore = new THREE.CylinderGeometry(0.32, 0.44, 0.68, 7);
  stumpCore.translate(-0.12, 0.34, -0.06);
  charredWoodParts.push({ geo: stumpCore, colorHex: 0x221b17 });

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35;
    const log = new THREE.CylinderGeometry(0.065, 0.095, 0.72, 6);
    log.rotateZ(Math.PI / 2 - 0.24);
    log.rotateY(a);
    log.translate(Math.cos(a) * 0.32, 0.14, Math.sin(a) * 0.32);
    charredWoodParts.push({ geo: log, colorHex: 0x1e1713 });
  }
  const charredWoodGeo = mergeNormalizedParts(charredWoodParts);

  const emberParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];
  for (let i = 0; i < 6; i++) {
    const a = i * 1.15;
    const r = 0.14 + (i % 3) * 0.16;
    const lump = new THREE.DodecahedronGeometry(0.11 + (i % 2) * 0.035, 0);
    lump.scale(1.15, 0.62, 0.92);
    lump.translate(Math.cos(a) * r + 0.14, 0.12 + (i % 2) * 0.04, Math.sin(a) * r + 0.08);
    emberParts.push({ geo: lump, colorHex: i < 2 ? 0x6b200a : 0x18171a });
  }
  const charredEmberGeo = mergeNormalizedParts(emberParts);

  const charredWoodMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
  });
  applyHeightFogToMaterial(charredWoodMat, shaders.heightFog, 'vatra_charred_wood_hf');
  const charredEmberMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    emissive: 0x7c2008,
    emissiveIntensity: 0.42,
    flatShading: true,
  });
  applyHeightFogToMaterial(charredEmberMat, shaders.heightFog, 'vatra_charred_ember_hf');

  const makeInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    cap: number,
    castShadow: boolean,
    receiveShadow: boolean
  ) => {
    const inst = new THREE.InstancedMesh(geo, mat, cap);
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    inst.receiveShadow = receiveShadow;
    inst.count = 0;
    inst.visible = false;
    group.add(inst);
    return inst;
  };

  // Build BVH trees on shared instanced resource geometries for O(log N) axe/arrow/wind raycasts
  ensureGeometryBVH(treeGeo);
  ensureGeometryBVH(rockBodyGeo);
  ensureGeometryBVH(berryLeafGeo);
  ensureGeometryBVH(charredWoodGeo);

  // Keep castShadow = true on nearby trees, but disable receiveShadow on foliage InstancedMesh for locked 60 FPS
  const treeNear = makeInst(treeGeo, treeMat, 96, true, false);
  const treeFar = makeInst(treeGeo, treeMat, 144, false, false);

  const rockBody = makeInst(rockBodyGeo, rockBodyMat, 80, true, true);
  const rockOre = makeInst(rockOreGeo, rockOreMat, 80, false, false);

  const berryLeaf = makeInst(berryLeafGeo, berryLeafMat, 80, false, true);
  const berryFruit = makeInst(berryFruitGeo, berryFruitMat, 80, false, false);

  const charredWood = makeInst(charredWoodGeo, charredWoodMat, 32, true, true);
  const charredEmber = makeInst(charredEmberGeo, charredEmberMat, 32, false, false);

  return {
    group,
    treeNear,
    treeFar,
    rockBody,
    rockOre,
    berryLeaf,
    berryFruit,
    charredWood,
    charredEmber,
    updateTime: (elapsed: number) => {
      if (!sharedShaders) {
        shaders.wind.uTime.value = elapsed;
        shaders.wind.uWindPhase.value = (elapsed * 1.45) % 628.3185;
      }
    },
    setTreeNearShadows: (enabled: boolean) => {
      treeNear.castShadow = enabled;
      rockBody.castShadow = enabled;
      charredWood.castShadow = enabled;
    },
    dispose: () => {
      treeGeo.dispose();
      treeMat.dispose();
      rockBodyGeo.dispose();
      rockOreGeo.dispose();
      rockBodyMat.dispose();
      rockOreMat.dispose();
      berryLeafGeo.dispose();
      berryFruitGeo.dispose();
      berryLeafMat.dispose();
      berryFruitMat.dispose();
      charredWoodGeo.dispose();
      charredEmberGeo.dispose();
      charredWoodMat.dispose();
      charredEmberMat.dispose();
      treeNear.dispose();
      treeFar.dispose();
      rockBody.dispose();
      rockOre.dispose();
      berryLeaf.dispose();
      berryFruit.dispose();
      charredWood.dispose();
      charredEmber.dispose();
    },
  };
}

export function createHearthModel(textures: ProceduralTextures): HearthRig {
  const group = new THREE.Group();

  // 1. Subtle warm radial ground glow (restrained soft light spill on matte snow, no harsh bright disc)
  const glowGeo = new THREE.PlaneGeometry(11.5, 11.5);
  glowGeo.rotateX(-Math.PI / 2);
  const glowMat = new THREE.MeshBasicMaterial({
    map: textures.hearthGlowMap,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const groundGlow = new THREE.Mesh(glowGeo, glowMat);
  groundGlow.position.y = 0.022;
  group.add(groundGlow);

  // 2. Natural ring of 12 irregular snow-dusted Carpathian slate stones resting organically in the snow
  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneMap,
    bumpMap: textures.stoneBumpMap,
    bumpScale: 0.048,
    color: 0x76808a,
    vertexColors: true,
    flatShading: true,
    roughness: 0.93,
    metalness: 0.04,
  });
  const ringStoneGeoA = createFacetedBoulderGeo(0.24, 1, 2.3, true);
  const ringStoneGeoB = createFacetedBoulderGeo(0.21, 1, 6.1, true);
  const ringStoneGeoC = createFacetedBoulderGeo(0.26, 1, 9.4, true);
  const stoneGeos = [ringStoneGeoA, ringStoneGeoB, ringStoneGeoC];

  const stoneCount = 12;
  for (let i = 0; i < stoneCount; i++) {
    const a = (i / stoneCount) * Math.PI * 2 + Math.sin(i * 2.7) * 0.14;
    const r = 0.84 + Math.cos(i * 3.3) * 0.11;
    const rock = new THREE.Mesh(stoneGeos[i % stoneGeos.length], stoneMat);
    const sx = 0.92 + (i % 3) * 0.22;
    const sy = 0.56 + ((i + 1) % 3) * 0.14;
    const sz = 0.84 + ((i + 2) % 3) * 0.16;
    rock.position.set(Math.cos(a) * r, 0.08 + (i % 2) * 0.025, Math.sin(a) * r);
    rock.rotation.set(
      Math.sin(i * 1.9) * 0.22,
      a + 0.35 + (i % 3) * 0.4,
      Math.cos(i * 2.3) * 0.18
    );
    rock.scale.set(sx, sy, sz);
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
  }

  // 3. Compact dark glowing ember & ash mound tucked strictly inside the stone ring (never spilling over snow)
  const emberParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];
  const coalMound = new THREE.CylinderGeometry(0.36, 0.66, 0.11, 14);
  coalMound.translate(0, 0.055, 0);
  emberParts.push({ geo: coalMound, colorHex: 0x220c05 });

  for (let i = 0; i < 24; i++) {
    const ringT = i < 9 ? 0.2 : i < 17 ? 0.45 : 0.66;
    const angle = i * 2.39996;
    const r = ringT * (0.64 + (i % 3) * 0.05);
    const sz = 0.072 + (i % 4) * 0.018;
    const chunk = new THREE.DodecahedronGeometry(sz, 0);
    chunk.scale(1.16, 0.52 + (i % 3) * 0.14, 0.88);
    chunk.rotateX(i * 0.9);
    chunk.rotateY(i * 1.4);
    chunk.translate(
      Math.cos(angle) * r,
      0.095 + (1 - ringT) * 0.07 + (i % 2) * 0.015,
      Math.sin(angle) * r
    );
    const tint = i < 10 ? 0x621b06 : i % 2 === 0 ? 0x351006 : 0x1b0b06;
    emberParts.push({ geo: chunk, colorHex: tint });
  }
  const embersGeo = mergeNormalizedParts(emberParts);
  const emberMat = new THREE.MeshStandardMaterial({
    bumpMap: textures.stoneBumpMap,
    bumpScale: 0.04,
    vertexColors: true,
    color: 0x3b160a,
    emissive: 0xd93808,
    emissiveIntensity: 1.2,
    flatShading: true,
    roughness: 0.9,
    metalness: 0.04,
  });
  const embers = new THREE.Mesh(embersGeo, emberMat);
  group.add(embers);

  // 4. Stacked split firewood: charred crisscross base + leaning pyramid + spare split logs beside the ring
  const logMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    bumpMap: textures.barkBumpMap,
    bumpScale: 0.05,
    color: 0x2b1b12,
    emissive: 0x611705,
    emissiveIntensity: 0.26,
    roughness: 0.95,
    metalness: 0.02,
  });
  const freshSplitMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    bumpMap: textures.barkBumpMap,
    bumpScale: 0.04,
    color: 0x5d412b,
    roughness: 0.94,
    metalness: 0.02,
  });
  // Split firewood log (faceted half-round cross-section for authentic chopped wood look)
  const charredLogGeo = new THREE.CylinderGeometry(0.056, 0.088, 1.12, 6);
  const splitLogGeo = new THREE.CylinderGeometry(0.052, 0.078, 0.94, 5);

  // 3 low crisscross base logs resting directly across the coals
  for (let i = 0; i < 3; i++) {
    const baseLog = new THREE.Mesh(charredLogGeo, logMat);
    const a = (i / 3) * Math.PI + 0.32;
    const off = (i - 1) * 0.13;
    baseLog.position.set(
      Math.cos(a + Math.PI / 2) * off,
      0.125 + i * 0.03,
      Math.sin(a + Math.PI / 2) * off
    );
    baseLog.rotation.set(Math.PI / 2 + (i - 1) * 0.06, 0, a);
    baseLog.scale.set(0.95, 0.9 + (i % 2) * 0.12, 0.95);
    baseLog.castShadow = true;
    baseLog.receiveShadow = true;
    group.add(baseLog);
  }

  // 6 split charred logs leaning into an organic open hunter pyramid over the embers
  const pyramidCount = 6;
  for (let i = 0; i < pyramidCount; i++) {
    const log = new THREE.Mesh(charredLogGeo, logMat);
    const angle = (i / pyramidCount) * Math.PI * 2 + 0.36 + (i % 2) * 0.14;
    const radialDist = 0.4 + (i % 3) * 0.055;
    log.position.set(Math.cos(angle) * radialDist, 0.31 + (i % 2) * 0.035, Math.sin(angle) * radialDist);
    log.lookAt(Math.cos(angle + 0.22) * 0.06, 0.66 + (i % 3) * 0.06, Math.sin(angle + 0.22) * 0.06);
    log.rotateX(Math.PI / 2);
    log.scale.set(0.84 + (i % 3) * 0.1, 0.86 + (i % 2) * 0.14, 0.84 + ((i + 1) % 3) * 0.09);
    log.castShadow = true;
    log.receiveShadow = true;
    group.add(log);
  }

  // 2 unburned split firewood logs stacked neatly in the snow just beside the stone ring
  const spareLogA = new THREE.Mesh(splitLogGeo, freshSplitMat);
  spareLogA.position.set(1.26, 0.075, 0.46);
  spareLogA.rotation.set(Math.PI / 2 - 0.04, 0.05, 0.62);
  spareLogA.castShadow = true;
  spareLogA.receiveShadow = true;
  const spareLogB = new THREE.Mesh(splitLogGeo, freshSplitMat);
  spareLogB.position.set(1.36, 0.135, 0.38);
  spareLogB.rotation.set(Math.PI / 2 + 0.08, -0.06, 0.44);
  spareLogB.castShadow = true;
  spareLogB.receiveShadow = true;
  group.add(spareLogA, spareLogB);

  // 5. Subtle warm perimeter hearth aura ring (restrained amber, non-intrusive)
  const safeRingGeo = new THREE.RingGeometry(0.965, 1.0, 56);
  safeRingGeo.rotateX(-Math.PI / 2);
  const safeRingMat = new THREE.MeshBasicMaterial({
    color: 0xd9863b,
    transparent: true,
    opacity: 0.09,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const safeRing = new THREE.Mesh(safeRingGeo, safeRingMat);
  safeRing.position.y = 0.06;
  group.add(safeRing);

  // 6. Cinematic Hearth PointLight (color #ff6b22, decay 2, distance 22, 512x512 soft shadow map)
  // Shadow casting is enabled dynamically ONLY for this single closest active fire in SurvivalScene.tsx
  const light = new THREE.PointLight(0xff6b22, 24, 22, 2);
  light.castShadow = false;
  light.shadow.mapSize.set(512, 512);
  light.shadow.bias = -0.002;
  light.shadow.radius = 3;
  light.shadow.camera.near = 0.35;
  light.shadow.camera.far = 22;
  light.position.set(0, 0.74, 0);
  group.add(light);

  return { group, embers, emberMat, logMat, groundGlow, safeRing, light };
}

export function createPlayerModel(
  slot: number,
  textures: ProceduralTextures,
  skinId?: PlayerSkinId
): PlayerRig {
  const group = new THREE.Group();

  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const vrmRoot = new THREE.Group();
  group.add(vrmRoot);

  const skin = resolvePlayerSkin(skinId, slot);
  const tunicMat = new THREE.MeshStandardMaterial({
    color: skin.jacket,
    normalMap: textures.fabricNormalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.82,
    metalness: 0.04,
  });
  const scarfMat = new THREE.MeshStandardMaterial({
    color: skin.scarf,
    normalMap: textures.fabricNormalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.88,
    metalness: 0.02,
  });
  const cloakTrimMat = new THREE.MeshStandardMaterial({
    color: skin.trim,
    normalMap: textures.fabricNormalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.92,
    metalness: 0.02,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: skin.pants,
    normalMap: textures.fabricNormalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.84,
    metalness: 0.04,
  });
  const packMat = new THREE.MeshStandardMaterial({
    color: skin.pack,
    normalMap: textures.leatherNormalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.72,
    metalness: 0.08,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x362419,
    normalMap: textures.leatherNormalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.64,
    metalness: 0.12,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xe6b89c,
    roughness: 0.62,
    metalness: 0.02,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a44a,
    roughness: 0.26,
    metalness: 0.88,
  });

  const isFemale = skin.gender === 'female';

  // Articulated insulated winter legs & grounded snow boots (pivoted at hip y = 0.66)
  const makeLeg = (xOff: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOff, 0.66, 0);
    const pant = new THREE.Mesh(
      new THREE.CylinderGeometry(isFemale ? 0.088 : 0.108, isFemale ? 0.072 : 0.088, 0.42, 8),
      pantsMat
    );
    pant.position.y = -0.21;
    pant.castShadow = true;
    const bootShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(isFemale ? 0.084 : 0.098, isFemale ? 0.092 : 0.108, 0.21, 8),
      leatherMat
    );
    bootShaft.position.set(0, -0.49, 0);
    const bootToe = new THREE.Mesh(
      new THREE.BoxGeometry(isFemale ? 0.145 : 0.17, 0.105, isFemale ? 0.225 : 0.25),
      leatherMat
    );
    bootToe.position.set(0, -0.59, 0.042);
    const cuff = new THREE.Mesh(
      new THREE.CylinderGeometry(isFemale ? 0.104 : 0.114, isFemale ? 0.1 : 0.114, isFemale ? 0.08 : 0.065, 8),
      cloakTrimMat
    );
    cuff.position.set(0, -0.39, 0);
    legPivot.add(pant, bootShaft, bootToe, cuff);
    return legPivot;
  };

  const legSpan = isFemale ? 0.122 : 0.145;
  const leftLeg = makeLeg(-legSpan);
  const rightLeg = makeLeg(legSpan);
  bodyGroup.add(leftLeg, rightLeg);

  // Torso group (pivoted at waist y = 0.70 for breathing & combat lean)
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.7, 0);
  bodyGroup.add(torsoGroup);

  let hairPivot: THREE.Group | undefined;

  if (isFemale) {
    // Graceful tailored A-line winter coat: fitted upper bodice + flared fur-trimmed skirt
    const upperCoat = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.185, 0.42, 10), tunicMat);
    upperCoat.position.y = 0.50;
    upperCoat.castShadow = true;
    torsoGroup.add(upperCoat);

    const coatSkirt = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.345, 0.42, 12), tunicMat);
    coatSkirt.position.y = 0.12;
    coatSkirt.castShadow = true;
    torsoGroup.add(coatSkirt);

    // Front vertical fur-accented coat trim
    const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.66, 0.042), cloakTrimMat);
    frontTrim.position.set(0, 0.34, 0.208);
    torsoGroup.add(frontTrim);

    // Plush fluffy fur trim along the flared coat hem
    const parkaFurHem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.342, 0.365, 0.095, 12),
      cloakTrimMat
    );
    parkaFurHem.position.y = -0.075;
    torsoGroup.add(parkaFurHem);

    // Tapered leather belt + brass clasp at waist
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.196, 0.205, 0.072, 10), leatherMat);
    belt.position.y = 0.30;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.074, 0.042), brassMat);
    buckle.position.set(0, 0.30, 0.198);
    torsoGroup.add(belt, buckle);

    // Cozy layered winter scarf with soft side drape
    const scarfWrap = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.064, 8, 14), scarfMat);
    scarfWrap.rotation.x = Math.PI / 2;
    scarfWrap.position.set(0, 0.71, 0.01);
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.27, 0.042), scarfMat);
    scarfTail.position.set(0.085, 0.54, 0.215);
    scarfTail.rotation.z = -0.16;
    scarfTail.rotation.x = -0.10;
    torsoGroup.add(scarfWrap, scarfTail);

    // Compact tailored expedition satchel (positioned lower so long hair flows freely above)
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 0.16), packMat);
    pack.position.set(0, 0.34, -0.22);
    pack.castShadow = true;
    const packFlap = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.11, 0.175), leatherMat);
    packFlap.position.set(0, 0.45, -0.22);
    const packClasp = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.08, 0.03), brassMat);
    packClasp.position.set(0, 0.40, -0.31);
    torsoGroup.add(pack, packFlap, packClasp);
  } else {
    // Clean winter parka upper torso + flared lower coat skirt
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.305, 0.72, 10), tunicMat);
    torso.position.y = 0.36;
    torso.castShadow = true;
    torsoGroup.add(torso);

    // Front storm-flap placket on winter jacket
    const placket = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.64, 0.045), leatherMat);
    placket.position.set(0, 0.35, 0.265);
    torsoGroup.add(placket);

    // Cozy fur parka lower hem trim
    const parkaFurHem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.308, 0.322, 0.085, 10),
      cloakTrimMat
    );
    parkaFurHem.position.y = 0.02;
    torsoGroup.add(parkaFurHem);

    // Leather belt + brass buckle
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.292, 0.292, 0.09, 10), leatherMat);
    belt.position.y = 0.15;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.09, 0.045), brassMat);
    buckle.position.set(0, 0.15, 0.285);
    torsoGroup.add(belt, buckle);

    // Cozy layered winter scarf around neck + tucked chest tail
    const scarfWrap = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.068, 8, 14), scarfMat);
    scarfWrap.rotation.x = Math.PI / 2;
    scarfWrap.position.set(0, 0.73, 0.01);
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.05), scarfMat);
    scarfTail.position.set(0.08, 0.56, 0.265);
    scarfTail.rotation.z = -0.14;
    scarfTail.rotation.x = -0.12;
    torsoGroup.add(scarfWrap, scarfTail);

    // Compact expedition backpack with shoulder straps, top flap & strapped bedroll
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.42, 0.2), packMat);
    pack.position.set(0, 0.4, -0.255);
    pack.castShadow = true;
    const packFlap = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.14, 0.215), leatherMat);
    packFlap.position.set(0, 0.54, -0.255);
    const packPocket = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.07), leatherMat);
    packPocket.position.set(0, 0.29, -0.365);
    for (const bx of [-0.11, 0.11]) {
      const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.18, 0.03), brassMat);
      clasp.position.set(bx, 0.44, -0.36);
      const shoulderStrap = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.34), leatherMat);
      shoulderStrap.position.set(bx * 1.45, 0.54, -0.02);
      torsoGroup.add(clasp, shoulderStrap);
    }
    const bedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.4, 8), cloakTrimMat);
    bedroll.rotation.z = Math.PI / 2;
    bedroll.position.set(0, 0.65, -0.25);
    torsoGroup.add(pack, packFlap, packPocket, bedroll);
  }

  // Head group with snug winter parka hood & fur trim
  const headGroup = new THREE.Group();
  headGroup.position.set(0, isFemale ? 0.90 : 0.93, 0);
  torsoGroup.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(isFemale ? 0.185 : 0.195, 14, 12), skinMat);
  headGroup.add(head);

  if (isFemale) {
    const hairMat = new THREE.MeshStandardMaterial({
      color: skin.hairColor ?? '#5c3b2e',
      roughness: 0.72,
      metalness: 0.06,
    });
    const ribbonMat = new THREE.MeshStandardMaterial({
      color: skin.accent,
      roughness: 0.5,
      metalness: 0.1,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e2532 });

    // Subtle stylized winter eyes
    for (const ex of [-0.062, 0.062]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), eyeMat);
      eye.position.set(ex, 0.015, 0.168);
      headGroup.add(eye);
    }

    // Soft framing hair cap & parted side bangs
    const hairCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.198, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat
    );
    hairCrown.position.set(0, 0.015, -0.01);
    headGroup.add(hairCrown);
    for (const side of [-1, 1]) {
      const bang = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.024, 0.18, 7), hairMat);
      bang.position.set(side * 0.135, -0.025, 0.11);
      bang.rotation.z = side * 0.18;
      headGroup.add(bang);
    }

    // Cozy fur-trimmed winter hood framing face & hair
    const hood = new THREE.Mesh(
      new THREE.SphereGeometry(0.232, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.68),
      tunicMat
    );
    hood.position.set(0, 0.025, -0.042);
    hood.rotation.x = -0.34;
    hood.castShadow = true;
    const hoodFur = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.052, 8, 16), cloakTrimMat);
    hoodFur.position.set(0, 0.02, 0.088);
    hoodFur.rotation.x = 0.24;
    headGroup.add(hood, hoodFur);

    // Animated long hair (braid or sweeping ponytail) pivoted at back of head
    hairPivot = new THREE.Group();
    hairPivot.position.set(0, -0.02, -0.21);
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.016, 6, 10), ribbonMat);
    tie.rotation.x = Math.PI / 2;
    hairPivot.add(tie);

    if (skin.hairStyle === 'braid') {
      // Sculpted braided cascade of tapered locks
      const segSizes = [0.068, 0.060, 0.052, 0.044, 0.034];
      for (let i = 0; i < segSizes.length; i++) {
        const bead = new THREE.Mesh(new THREE.SphereGeometry(segSizes[i], 8, 7), hairMat);
        bead.scale.set(1.05, 1.25, 0.85);
        bead.position.set(
          (i % 2 === 0 ? 1 : -1) * 0.012,
          -0.065 - i * 0.095,
          -0.015 - i * 0.012
        );
        bead.castShadow = true;
        hairPivot.add(bead);
      }
      const endRibbon = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.012, 6, 8), ribbonMat);
      endRibbon.rotation.x = Math.PI / 2;
      endRibbon.position.set(0, -0.50, -0.068);
      hairPivot.add(endRibbon);
    } else {
      // Sweeping layered winter ponytail
      const ponyUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.082, 0.24, 8), hairMat);
      ponyUpper.position.set(0, -0.12, -0.045);
      ponyUpper.rotation.x = 0.28;
      ponyUpper.castShadow = true;
      const ponyLower = new THREE.Mesh(new THREE.ConeGeometry(0.082, 0.34, 8), hairMat);
      ponyLower.rotation.x = Math.PI + 0.12;
      ponyLower.position.set(0, -0.36, -0.095);
      ponyLower.castShadow = true;
      hairPivot.add(ponyUpper, ponyLower);
    }
    headGroup.add(hairPivot);
  } else {
    const hood = new THREE.Mesh(
      new THREE.SphereGeometry(0.238, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.72),
      tunicMat
    );
    hood.position.set(0, 0.02, -0.03);
    hood.rotation.x = -0.28;
    hood.castShadow = true;
    const hoodFur = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.048, 8, 16), cloakTrimMat);
    hoodFur.position.set(0, 0.02, 0.105);
    hoodFur.rotation.x = 0.2;
    headGroup.add(hood, hoodFur);
  }

  // Left arm + fur cuff + winter glove
  const armSpan = isFemale ? 0.268 : 0.32;
  const sleeveTop = isFemale ? 0.068 : 0.082;
  const sleeveBot = isFemale ? 0.058 : 0.072;
  const cuffRad = isFemale ? 0.078 : 0.084;

  const leftArm = new THREE.Group();
  leftArm.position.set(-armSpan, isFemale ? 0.62 : 0.64, 0);
  const lSleeve = new THREE.Mesh(new THREE.CylinderGeometry(sleeveTop, sleeveBot, 0.46, 8), tunicMat);
  lSleeve.position.y = -0.21;
  lSleeve.castShadow = true;
  const lCuff = new THREE.Mesh(new THREE.CylinderGeometry(cuffRad, cuffRad, 0.075, 8), cloakTrimMat);
  lCuff.position.y = -0.41;
  const lGlove = new THREE.Mesh(new THREE.SphereGeometry(isFemale ? 0.06 : 0.068, 8, 8), leatherMat);
  lGlove.position.y = -0.48;
  leftArm.add(lSleeve, lCuff, lGlove);
  torsoGroup.add(leftArm);

  // Right arm + fur cuff + equipped survival axe / bow / torch
  const rightArm = new THREE.Group();
  rightArm.position.set(armSpan, isFemale ? 0.62 : 0.64, 0);
  const rSleeve = new THREE.Mesh(new THREE.CylinderGeometry(sleeveTop, sleeveBot, 0.46, 8), tunicMat);
  rSleeve.position.y = -0.21;
  rSleeve.castShadow = true;
  const rCuff = new THREE.Mesh(new THREE.CylinderGeometry(cuffRad, cuffRad, 0.075, 8), cloakTrimMat);
  rCuff.position.y = -0.41;
  const rGlove = new THREE.Mesh(new THREE.SphereGeometry(isFemale ? 0.06 : 0.068, 8, 8), leatherMat);
  rGlove.position.y = -0.48;
  rightArm.add(rSleeve, rCuff, rGlove);

  // Shared right-hand item socket (used by low-poly fallback and re-parented to VRM rightHand when loaded)
  const handItemsGroup = new THREE.Group();
  handItemsGroup.position.set(0, -0.48, 0.14);
  rightArm.add(handItemsGroup);

  // New volumetric low-poly survival axe (rotated so cutting edge faces forward +Z)
  const axeMesh = createSurvivalAxeModel(textures);
  axeMesh.position.set(0, 0, 0);
  axeMesh.rotation.set(Math.PI / 2.2, Math.PI, 0);
  axeMesh.scale.setScalar(1.08);
  handItemsGroup.add(axeMesh);
  const meleeTrail = createMeleeTrail();
  handItemsGroup.add(meleeTrail);

  // Detailed recurved bow + nocked arrow
  const bowMesh = new THREE.Group();
  bowMesh.position.set(0, 0.04, 0.1);
  const bowArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.42, 0.032, 6, 16, Math.PI * 0.92),
    new THREE.MeshStandardMaterial({ color: 0x875c34, roughness: 0.72 })
  );
  bowArc.rotation.y = Math.PI / 2;
  bowArc.rotation.z = -Math.PI * 0.46;
  const bowString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 0.78, 4),
    new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
  );
  bowString.position.set(0, 0, -0.08);
  const arrowShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.68, 5),
    new THREE.MeshStandardMaterial({ color: 0xc29a6b, roughness: 0.8 })
  );
  arrowShaft.rotation.x = Math.PI / 2;
  arrowShaft.position.set(0, 0, 0.18);
  bowMesh.add(bowArc, bowString, arrowShaft);
  bowMesh.visible = false;
  handItemsGroup.add(bowMesh);

  // Torch with burning head & point light
  const torchMesh = new THREE.Group();
  torchMesh.position.set(0, 0.02, 0);
  torchMesh.rotation.x = Math.PI / 2.2;
  const torchShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.036, 0.72, 7),
    new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0x5c3c24, roughness: 0.9 })
  );
  torchShaft.position.y = 0.22;
  const torchHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.055, 0.16, 7),
    new THREE.MeshStandardMaterial({ color: 0x2a1b12, roughness: 0.92 })
  );
  torchHead.position.y = 0.58;
  const torchFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.1, 0.26, 6),
    new THREE.MeshBasicMaterial({ color: 0xff8a24 })
  );
  torchFlame.position.y = 0.74;
  const torchLight = new THREE.PointLight(0xff842b, 0, 17, 1.4);
  torchLight.position.set(0, 0.85, 0);
  torchMesh.add(torchShaft, torchHead, torchFlame, torchLight);
  torchMesh.visible = false;
  handItemsGroup.add(torchMesh);

  // Handheld red Carpathian road flare (lit crimson tip when equipped)
  const flareMesh = new THREE.Group();
  flareMesh.position.set(0, 0.01, 0);
  flareMesh.rotation.x = Math.PI / 2.2;
  const fTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.34, 8),
    new THREE.MeshStandardMaterial({ color: 0x9e1e20, roughness: 0.62, metalness: 0.16 })
  );
  fTube.position.y = 0.11;
  const fCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.027, 0.027, 0.05, 8),
    new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.5, metalness: 0.55 })
  );
  fCap.position.y = -0.06;
  const fTip = new THREE.Mesh(
    new THREE.SphereGeometry(0.038, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffc8c2, fog: false })
  );
  fTip.position.y = 0.29;
  const flareLight = new THREE.PointLight(0xff3024, 0, 14, 1.5);
  flareLight.position.set(0, 0.34, 0);
  flareMesh.add(fTube, fCap, fTip, flareLight);
  flareMesh.visible = false;
  handItemsGroup.add(flareMesh);

  // Salve / Consumable apothecary jar
  const salveMesh = new THREE.Group();
  salveMesh.position.set(0, -0.02, 0);
  const jar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.095, 0.18, 8),
    new THREE.MeshStandardMaterial({ color: 0x2f5e46, roughness: 0.45, metalness: 0.1 })
  );
  const lid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.09, 0.04, 8),
    new THREE.MeshStandardMaterial({ color: 0x7c5838, roughness: 0.85 })
  );
  lid.position.y = 0.11;
  salveMesh.add(jar, lid);
  salveMesh.visible = false;
  handItemsGroup.add(salveMesh);

  // Builder kit (wooden mallet)
  const kitMesh = new THREE.Group();
  kitMesh.position.set(0, 0, 0.02);
  kitMesh.rotation.x = Math.PI / 2.2;
  const malletHandle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.028, 0.62, 6),
    new THREE.MeshStandardMaterial({ color: 0x7b5638, roughness: 0.85 })
  );
  malletHandle.position.y = 0.2;
  const malletHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.07, 0.24, 8),
    new THREE.MeshStandardMaterial({ color: 0x64432a, roughness: 0.8 })
  );
  malletHead.rotation.z = Math.PI / 2;
  malletHead.position.y = 0.48;
  kitMesh.add(malletHandle, malletHead);
  kitMesh.visible = false;
  handItemsGroup.add(kitMesh);

  // Recognizable held resources: tied firewood logs, faceted granite stone, or rune/material shard
  const resourceMesh = new THREE.Group();
  resourceMesh.position.set(0, -0.02, 0);

  const resLogMesh = new THREE.Group();
  const resLogMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    color: 0x7c5335,
    roughness: 0.88,
  });
  const resLogGeo = new THREE.CylinderGeometry(0.048, 0.052, 0.32, 6);
  resLogGeo.rotateX(Math.PI / 2);
  for (const [lx, ly] of [
    [-0.045, 0],
    [0.045, 0],
    [0, 0.068],
  ]) {
    const l = new THREE.Mesh(resLogGeo, resLogMat);
    l.position.set(lx, ly, 0.03);
    resLogMesh.add(l);
  }
  const ropeRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.09, 0.014, 5, 10),
    leatherMat
  );
  ropeRing.position.set(0, 0.022, 0.03);
  resLogMesh.add(ropeRing);
  resourceMesh.add(resLogMesh);

  const resStoneMesh = new THREE.Group();
  const resStoneRock = new THREE.Mesh(
    createFacetedBoulderGeo(0.115, 0, 3.1, true),
    new THREE.MeshStandardMaterial({
      map: textures.stoneMap,
      vertexColors: true,
      flatShading: true,
      roughness: 0.84,
      metalness: 0.08,
    })
  );
  resStoneRock.scale.set(1.15, 0.85, 1.0);
  resStoneMesh.add(resStoneRock);
  resStoneMesh.visible = false;
  resourceMesh.add(resStoneMesh);

  const resOrbMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.1, 0),
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x1e4e6e,
      emissiveIntensity: 0.45,
      flatShading: true,
      roughness: 0.35,
      metalness: 0.55,
    })
  );
  resOrbMesh.visible = false;
  resourceMesh.add(resOrbMesh);

  resourceMesh.visible = false;
  handItemsGroup.add(resourceMesh);

  torsoGroup.add(rightArm);

  // Curved melee swing trail arc
  const arcGeo = new THREE.RingGeometry(0.95, 1.48, 16, 1, -Math.PI * 0.38, Math.PI * 0.76);
  arcGeo.rotateX(-Math.PI / 2);
  const arcMat = new THREE.MeshBasicMaterial({
    color: 0xffd580,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const slashArc = new THREE.Mesh(arcGeo, arcMat);
  slashArc.position.set(0, 1.05, 0.3);
  slashArc.rotation.y = Math.PI / 2;
  group.add(slashArc);

  const rig: PlayerRig = {
    group,
    bodyGroup,
    vrmRoot,
    vrmRuntime: null,
    vrmDisposed: false,
    torsoGroup,
    headGroup,
    hairPivot,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    handItemsGroup,
    axeMesh,
    bowMesh,
    torchMesh,
    torchFlame,
    torchLight,
    flareMesh,
    flareLight,
    salveMesh,
    kitMesh,
    resourceMesh,
    resLogMesh,
    resStoneMesh,
    resOrbMesh,
    slashArc,
    meleeTrail,
    skinId: skin.id,
    stepAccum: 0,
    lastStepLeft: false,
    prevX: 0,
    prevZ: 0,
  };

  // Lazily load & attach custom VRM character if this skin points to a .vrm file;
  // keep low-poly bodyGroup visible as fallback while loading or if the file is absent.
  if (skin.vrmUrl) {
    loadVrmRuntime(skin.vrmUrl).then((runtime) => {
      if (!runtime) return;
      if (rig.vrmDisposed) {
        disposeVrmRuntime(runtime);
        return;
      }
      rig.vrmRuntime = runtime;
      rig.vrmRoot.add(runtime.vrm.scene);
      rig.bodyGroup.visible = false;
      if (runtime.bones.rightHandRaw) {
        // Align tools into canonical upright +Y haft / +Z forward cutting-edge frame before VRM palm attach
        rig.axeMesh.rotation.set(0, Math.PI, 0);
        rig.torchMesh.rotation.set(0, 0, 0);
        rig.flareMesh.rotation.set(0, 0, 0);
        rig.kitMesh.rotation.set(0, 0, 0);
        attachHandItemsToVrm(runtime, rig.handItemsGroup);
      }
    });
  }

  return rig;
}

export function createResourceModel(kind: ResourceKind, textures: ProceduralTextures): ResourceRig {
  const group = new THREE.Group();
  const pool = getModelPool(textures);
  let canopyGroup: THREE.Group | undefined;

  if (kind === 'tree') {
    const trunkMat = pooledMat(
      pool,
      'res_tree_trunk',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.barkMap,
          bumpMap: textures.barkBumpMap,
          bumpScale: 0.04,
          color: 0x5c4434,
          roughness: 0.94,
          metalness: 0.02,
        })
    );
    const pineDeepMat = pooledMat(
      pool,
      'res_tree_deep',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.foliageMap,
          bumpMap: textures.foliageBumpMap,
          bumpScale: 0.035,
          color: 0x5c7c66,
          roughness: 0.84,
          metalness: 0.02,
        })
    );
    const pineMidMat = pooledMat(
      pool,
      'res_tree_mid',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.foliageMap,
          bumpMap: textures.foliageBumpMap,
          bumpScale: 0.035,
          color: 0x6f9476,
          roughness: 0.82,
          metalness: 0.02,
        })
    );
    const pineTopMat = pooledMat(
      pool,
      'res_tree_top',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.foliageMap,
          bumpMap: textures.foliageBumpMap,
          bumpScale: 0.035,
          color: 0x82ab84,
          roughness: 0.78,
          metalness: 0.02,
        })
    );

    const rootGeo = pooledGeo(
      pool,
      'res_tree_root',
      () => new THREE.CylinderGeometry(0.11, 0.24, 0.65, 6)
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const root = new THREE.Mesh(rootGeo, trunkMat);
      root.position.set(Math.cos(a) * 0.24, 0.24, Math.sin(a) * 0.24);
      root.rotation.z = -Math.cos(a) * 0.45;
      root.rotation.x = Math.sin(a) * 0.45;
      root.castShadow = true;
      group.add(root);
    }

    const trunkGeo = pooledGeo(
      pool,
      'res_tree_trunk_geo',
      () => new THREE.CylinderGeometry(0.16, 0.29, 2.35, 9)
    );
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 1.25;
    trunk.castShadow = true;
    group.add(trunk);

    canopyGroup = new THREE.Group();
    canopyGroup.position.y = 1.55;
    group.add(canopyGroup);

    const tiers = [
      { key: 'cone0', r: 1.55, h: 1.9, y: 0.95, mat: pineDeepMat, rot: 0.1 },
      { key: 'cone1', r: 1.28, h: 1.8, y: 1.95, mat: pineMidMat, rot: 0.55 },
      { key: 'cone2', r: 0.95, h: 1.65, y: 2.9, mat: pineMidMat, rot: 1.1 },
      { key: 'cone3', r: 0.6, h: 1.35, y: 3.72, mat: pineTopMat, rot: 1.7 },
    ];
    tiers.forEach((t, idx) => {
      const coneGeo = pooledGeo(pool, `res_tree_${t.key}`, () => new THREE.ConeGeometry(t.r, t.h, 8));
      const cone = new THREE.Mesh(coneGeo, t.mat);
      cone.position.y = t.y;
      cone.rotation.y = t.rot;
      cone.rotation.z = (idx % 2 === 0 ? 1 : -1) * 0.03;
      cone.castShadow = true;
      cone.receiveShadow = true;
      canopyGroup!.add(cone);
    });
  } else if (kind === 'rock') {
    const stoneMat = pooledMat(
      pool,
      'res_rock_stone',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.stoneMap,
          bumpMap: textures.stoneBumpMap,
          bumpScale: 0.045,
          color: 0x6c7580,
          roughness: 0.84,
          metalness: 0.09,
        })
    );
    const mossCapMat = pooledMat(
      pool,
      'res_rock_moss',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.foliageMap,
          normalMap: textures.terrainNormalMap,
          color: 0x4c6844,
          roughness: 0.92,
        })
    );
    const oreMat = pooledMat(
      pool,
      'res_rock_ore',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0x62b2d0,
          emissive: 0x164254,
          emissiveIntensity: 0.5,
          roughness: 0.18,
          metalness: 0.86,
        })
    );

    const main = new THREE.Mesh(
      pooledGeo(pool, 'res_rock_main', () => createFacetedBoulderGeo(0.98, 1, 2.3, false)),
      stoneMat
    );
    main.position.set(0, 0.56, 0);
    main.scale.set(1.18, 0.88, 1.02);
    main.castShadow = true;
    main.receiveShadow = true;

    const side1 = new THREE.Mesh(
      pooledGeo(pool, 'res_rock_s1', () => createFacetedBoulderGeo(0.62, 1, 5.1, false)),
      stoneMat
    );
    side1.position.set(0.66, 0.36, 0.36);
    side1.rotation.set(0.5, 0.8, 0);
    side1.castShadow = true;

    const side2 = new THREE.Mesh(
      pooledGeo(pool, 'res_rock_s2', () => createFacetedBoulderGeo(0.48, 1, 7.9, false)),
      stoneMat
    );
    side2.position.set(-0.62, 0.28, -0.28);
    side2.rotation.set(-0.4, 0.3, 0.6);
    side2.castShadow = true;

    const mossCap = new THREE.Mesh(
      pooledGeo(pool, 'res_rock_cap', () => createFacetedBoulderGeo(0.52, 1, 9.4, false)),
      mossCapMat
    );
    mossCap.position.set(-0.08, 1.04, -0.05);
    mossCap.scale.set(1.1, 0.32, 0.95);

    const crystal1 = new THREE.Mesh(
      pooledGeo(pool, 'res_rock_c1', () => new THREE.OctahedronGeometry(0.26, 0)),
      oreMat
    );
    crystal1.position.set(-0.22, 0.95, 0.48);
    crystal1.rotation.set(0.45, 0.3, 0.2);

    const crystal2 = new THREE.Mesh(
      pooledGeo(pool, 'res_rock_c2', () => new THREE.OctahedronGeometry(0.19, 0)),
      oreMat
    );
    crystal2.position.set(0.46, 0.8, -0.24);
    crystal2.rotation.set(-0.3, 0.7, 0.25);

    group.add(main, side1, side2, mossCap, crystal1, crystal2);
  } else if (kind === 'charred_stump') {
    const stumpMat = pooledMat(
      pool,
      'res_charred_stump',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.barkMap,
          color: 0x241d18,
          roughness: 0.94,
        })
    );
    const coalMat = pooledMat(
      pool,
      'res_charred_coal',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0x19181b,
          emissive: 0x5c1908,
          emissiveIntensity: 0.45,
          roughness: 0.85,
        })
    );
    const stump = new THREE.Mesh(
      pooledGeo(pool, 'res_charred_core', () => new THREE.CylinderGeometry(0.32, 0.45, 0.7, 7)),
      stumpMat
    );
    stump.position.y = 0.35;
    stump.castShadow = true;
    const coal = new THREE.Mesh(
      pooledGeo(pool, 'res_charred_lump', () => new THREE.DodecahedronGeometry(0.2, 0)),
      coalMat
    );
    coal.position.set(0.35, 0.14, 0.22);
    coal.scale.set(1.2, 0.65, 1.0);
    group.add(stump, coal);
  } else {
    const leafMat = pooledMat(
      pool,
      'res_berry_leaf',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.foliageMap,
          bumpMap: textures.foliageBumpMap,
          bumpScale: 0.032,
          color: 0x5f8f66,
          roughness: 0.82,
        })
    );
    const leafLightMat = pooledMat(
      pool,
      'res_berry_leaflight',
      () =>
        new THREE.MeshStandardMaterial({
          map: textures.foliageMap,
          bumpMap: textures.foliageBumpMap,
          bumpScale: 0.032,
          color: 0x76a874,
          roughness: 0.78,
        })
    );
    const berryMat = pooledMat(
      pool,
      'res_berry_fruit',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: 0xc82a3b,
          roughness: 0.18,
          metalness: 0.05,
          clearcoat: 0.75,
          clearcoatRoughness: 0.16,
        })
    );

    const bush1 = new THREE.Mesh(
      pooledGeo(pool, 'res_berry_b1', () => new THREE.DodecahedronGeometry(0.64, 1)),
      leafMat
    );
    bush1.position.set(0, 0.46, 0);
    bush1.castShadow = false;
    const bush2 = new THREE.Mesh(
      pooledGeo(pool, 'res_berry_b2', () => new THREE.DodecahedronGeometry(0.46, 1)),
      leafLightMat
    );
    bush2.position.set(0.38, 0.36, 0.24);
    bush2.castShadow = false;
    const bush3 = new THREE.Mesh(
      pooledGeo(pool, 'res_berry_b3', () => new THREE.DodecahedronGeometry(0.44, 1)),
      leafMat
    );
    bush3.position.set(-0.36, 0.33, -0.18);
    bush3.castShadow = false;
    group.add(bush1, bush2, bush3);

    const berryGeo = pooledGeo(
      pool,
      'res_berry_dot',
      () => new THREE.SphereGeometry(0.095, 7, 7)
    );
    const offsets = [
      [0.2, 0.78, 0.42],
      [-0.25, 0.74, 0.36],
      [0.48, 0.58, 0.38],
      [-0.4, 0.54, -0.35],
      [0.05, 0.88, -0.25],
      [0.32, 0.65, -0.32],
      [-0.12, 0.82, 0.14],
    ];
    offsets.forEach(([ox, oy, oz]) => {
      const berry = new THREE.Mesh(berryGeo, berryMat);
      berry.position.set(ox, oy, oz);
      group.add(berry);
    });
  }

  return {
    group,
    canopyGroup,
    wobble: 0,
    wobbleDirX: 0,
    wobbleDirZ: 0,
    seed: Math.random() * Math.PI * 2,
  };
}

export function createEnemyModel(kind: EnemyKind, textures: ProceduralTextures): EnemyRig {
  const group = new THREE.Group();
  const pool = getModelPool(textures);

  if (kind === 'deer') {
    const furMat = new THREE.MeshStandardMaterial({
      color: 0x6e5846,
      flatShading: true,
      roughness: 0.86,
      metalness: 0.04,
    });
    const paleMat = pooledMat(
      pool,
      'en_deer_pale',
      () => new THREE.MeshStandardMaterial({ color: 0xc9beae, flatShading: true, roughness: 0.9 })
    );
    const antlerMat = pooledMat(
      pool,
      'en_deer_antler',
      () => new THREE.MeshStandardMaterial({ color: 0x4e4338, flatShading: true, roughness: 0.82 })
    );
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x161210 });

    const bodyGroup = new THREE.Group();
    bodyGroup.position.set(0, 0.86, 0);
    group.add(bodyGroup);

    const torso = new THREE.Mesh(
      pooledGeo(pool, 'en_deer_torso', () => {
        const g = new THREE.CylinderGeometry(0.24, 0.27, 1.08, 7);
        g.rotateX(Math.PI / 2);
        return g;
      }),
      furMat
    );
    torso.castShadow = true;
    const belly = new THREE.Mesh(
      pooledGeo(pool, 'en_deer_belly', () => {
        const g = new THREE.CylinderGeometry(0.18, 0.21, 0.84, 6);
        g.rotateX(Math.PI / 2);
        return g;
      }),
      paleMat
    );
    belly.position.set(0, -0.09, 0);
    const neck = new THREE.Mesh(
      pooledGeo(pool, 'en_deer_neck', () => new THREE.CylinderGeometry(0.11, 0.17, 0.56, 6)),
      furMat
    );
    neck.position.set(0, 0.28, 0.44);
    neck.rotation.x = 0.46;
    neck.castShadow = true;
    bodyGroup.add(torso, belly, neck);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.52, 0.62);
    bodyGroup.add(headGroup);

    const headMesh = new THREE.Mesh(
      pooledGeo(pool, 'en_deer_head', () => new THREE.IcosahedronGeometry(0.16, 0)),
      furMat
    );
    headMesh.scale.set(0.82, 0.86, 1.35);
    const snout = new THREE.Mesh(
      pooledGeo(pool, 'en_deer_snout', () => {
        const g = new THREE.CylinderGeometry(0.055, 0.1, 0.22, 6);
        g.rotateX(Math.PI / 2);
        return g;
      }),
      furMat
    );
    snout.position.set(0, -0.04, 0.2);

    const earGeo = pooledGeo(pool, 'en_deer_ear', () => new THREE.ConeGeometry(0.055, 0.2, 4));
    const antlerStemGeo = pooledGeo(pool, 'en_deer_antler_stem', () => new THREE.CylinderGeometry(0.016, 0.025, 0.42, 5));
    const antlerTineGeo = pooledGeo(pool, 'en_deer_antler_tine', () => new THREE.CylinderGeometry(0.01, 0.016, 0.22, 4));
    const eyeGeo = pooledGeo(pool, 'en_deer_eye', () => new THREE.SphereGeometry(0.028, 5, 5));

    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, furMat);
      ear.position.set(s * 0.13, 0.12, -0.02);
      ear.rotation.z = -s * 0.65;
      const stem = new THREE.Mesh(antlerStemGeo, antlerMat);
      stem.position.set(s * 0.09, 0.25, 0.02);
      stem.rotation.z = -s * 0.42;
      stem.rotation.x = -0.18;
      const tine = new THREE.Mesh(antlerTineGeo, antlerMat);
      tine.position.set(s * 0.16, 0.34, 0.09);
      tine.rotation.z = -s * 0.15;
      tine.rotation.x = 0.55;
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(s * 0.1, 0.02, 0.12);
      headGroup.add(ear, stem, tine, eye);
    }
    headGroup.add(headMesh, snout);

    const tailMesh = new THREE.Mesh(
      pooledGeo(pool, 'en_deer_tail', () => new THREE.ConeGeometry(0.08, 0.22, 5)),
      paleMat
    );
    tailMesh.position.set(0, 0.08, -0.58);
    tailMesh.rotation.x = -0.7;
    bodyGroup.add(tailMesh);

    const legGeo = pooledGeo(pool, 'en_deer_leg', () => {
      const g = new THREE.CylinderGeometry(0.045, 0.032, 0.82, 5);
      g.translate(0, -0.41, 0);
      return g;
    });
    const legs: THREE.Object3D[] = [];
    const legOffsets = [
      [-0.17, 0.78, 0.36],
      [0.17, 0.78, 0.36],
      [-0.17, 0.78, -0.38],
      [0.17, 0.78, -0.38],
    ];
    for (const [lx, ly, lz] of legOffsets) {
      const leg = new THREE.Mesh(legGeo, furMat);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      legs.push(leg);
      group.add(leg);
    }

    return {
      group,
      legs,
      bodyMesh: bodyGroup,
      headGroup,
      tailMesh,
      furMat,
      eyeGlowMats: [eyeMat],
      hitFlash: 0,
      lastAttackAt: 0,
    };
  }

  if (kind === 'skeleton') {
    const boneMat = new THREE.MeshStandardMaterial({
      color: 0xd6ccb6,
      roughness: 0.74,
      metalness: 0.08,
    });
    const ironMat = pooledMat(
      pool,
      'en_skel_iron',
      () => new THREE.MeshStandardMaterial({ color: 0x353d49, roughness: 0.34, metalness: 0.86 })
    );
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    const bodyMesh = new THREE.Group();
    bodyMesh.position.set(0, 0.74, 0);
    group.add(bodyMesh);

    const pelvis = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_pelvis', () => new THREE.CylinderGeometry(0.18, 0.14, 0.16, 7)),
      boneMat
    );
    pelvis.castShadow = true;

    const spine = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_spine', () => new THREE.CylinderGeometry(0.05, 0.055, 0.56, 6)),
      boneMat
    );
    spine.position.y = 0.28;

    const ribGeo = pooledGeo(pool, 'en_skel_rib', () => new THREE.TorusGeometry(0.19, 0.032, 5, 10, Math.PI * 1.45));
    for (let r = 0; r < 3; r++) {
      const rib = new THREE.Mesh(ribGeo, boneMat);
      rib.position.set(0, 0.24 + r * 0.11, 0);
      rib.rotation.x = Math.PI / 2;
      rib.rotation.z = -Math.PI * 0.72;
      rib.scale.set(1.0 + r * 0.08, 0.75, 1);
      bodyMesh.add(rib);
    }

    const pauldronGeo = pooledGeo(
      pool,
      'en_skel_pauldron',
      () => new THREE.SphereGeometry(0.15, 7, 6, 0, Math.PI * 2, 0, Math.PI * 0.6)
    );
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(pauldronGeo, ironMat);
      p.position.set(s * 0.28, 0.52, 0);
      p.rotation.z = -s * 0.38;
      p.castShadow = true;
      bodyMesh.add(p);
    }

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.82, 0.02);
    bodyMesh.add(headGroup);

    const skull = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_skull', () => new THREE.IcosahedronGeometry(0.17, 1)),
      boneMat
    );
    skull.scale.set(0.9, 1.05, 1.0);
    skull.castShadow = true;
    const jaw = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_jaw', () => new THREE.CylinderGeometry(0.11, 0.09, 0.1, 6)),
      boneMat
    );
    jaw.position.set(0, -0.11, 0.05);

    const helm = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_helm', () => new THREE.SphereGeometry(0.195, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.56)),
      ironMat
    );
    helm.position.set(0, 0.05, 0);
    const hornGeo = pooledGeo(pool, 'en_skel_horn', () => new THREE.ConeGeometry(0.036, 0.24, 5));
    for (const s of [-1, 1]) {
      const horn = new THREE.Mesh(hornGeo, boneMat);
      horn.position.set(s * 0.18, 0.17, 0);
      horn.rotation.z = -s * 0.7;
      headGroup.add(horn);
    }

    const eyeGeo = pooledGeo(pool, 'en_skel_eye_geo', () => new THREE.SphereGeometry(0.034, 6, 6));
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(-0.058, 0.0, 0.15);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeR.position.set(0.058, 0.0, 0.15);
    headGroup.add(skull, jaw, helm, eyeL, eyeR);

    // Left arm with battered round Viking shield
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.29, 0.5, 0);
    const armGeo = pooledGeo(
      pool,
      'en_skel_arm',
      () => new THREE.CylinderGeometry(0.048, 0.04, 0.52, 6)
    );
    const lBone = new THREE.Mesh(armGeo, boneMat);
    lBone.position.set(0, -0.22, 0.08);
    lBone.rotation.x = -0.5;
    const shieldWood = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_shield', () => new THREE.CylinderGeometry(0.34, 0.34, 0.05, 10)),
      pooledMat(pool, 'en_skel_shield_mat', () => new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0x4b3526, roughness: 0.88 }))
    );
    shieldWood.rotation.z = Math.PI / 2;
    shieldWood.rotation.y = 0.25;
    shieldWood.position.set(-0.12, -0.26, 0.22);
    const shieldBoss = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_boss', () => new THREE.SphereGeometry(0.09, 7, 6)),
      ironMat
    );
    shieldBoss.position.set(-0.16, -0.26, 0.22);
    leftArm.add(lBone, shieldWood, shieldBoss);

    // Right arm pivoted at shoulder holding beveled broadsword
    const weaponArm = new THREE.Group();
    weaponArm.position.set(0.29, 0.5, 0);
    const rBone = new THREE.Mesh(armGeo, boneMat);
    rBone.position.set(0, -0.22, 0.12);
    rBone.rotation.x = -0.65;

    const sword = new THREE.Group();
    sword.position.set(0, -0.38, 0.28);
    sword.rotation.x = 0.35;
    const bladeGeo = pooledGeo(pool, 'en_skel_blade', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.045, 0);
      s.lineTo(0.045, 0);
      s.lineTo(0.032, 0.62);
      s.lineTo(0, 0.78);
      s.lineTo(-0.032, 0.62);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1 });
      g.rotateX(Math.PI / 2);
      return g;
    });
    const bladeMesh = new THREE.Mesh(bladeGeo, ironMat);
    bladeMesh.castShadow = true;
    const guard = new THREE.Mesh(
      pooledGeo(pool, 'en_skel_guard', () => new THREE.CylinderGeometry(0.025, 0.025, 0.22, 6)),
      ironMat
    );
    guard.rotation.z = Math.PI / 2;
    sword.add(bladeMesh, guard);
    weaponArm.add(rBone, sword);

    bodyMesh.add(pelvis, spine, leftArm, weaponArm);

    // Hip-pivoted skeletal legs
    const legGeo = pooledGeo(
      pool,
      'en_skel_leg',
      () => {
        const g = new THREE.CylinderGeometry(0.055, 0.042, 0.72, 6);
        g.translate(0, -0.36, 0);
        return g;
      }
    );
    const legs: THREE.Object3D[] = [];
    for (const lx of [-0.13, 0.13]) {
      const leg = new THREE.Mesh(legGeo, boneMat);
      leg.position.set(lx, 0.72, 0);
      leg.castShadow = true;
      legs.push(leg);
      group.add(leg);
    }

    return {
      group,
      legs,
      bodyMesh,
      headGroup,
      weaponArm,
      furMat: boneMat,
      eyeGlowMats: [eyeMat],
      hitFlash: 0,
      lastAttackAt: 0,
    };
  }

  if (kind === 'spirit') {
    const cloakMat = new THREE.MeshStandardMaterial({
      color: 0x161a2b,
      emissive: 0x0d2138,
      emissiveIntensity: 0.65,
      flatShading: true,
      roughness: 0.78,
      metalness: 0.15,
    });
    const wispMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, fog: false });

    const bodyMesh = new THREE.Mesh(
      pooledGeo(pool, 'en_spirit_body', () => createScallopedConeGeo(0.5, 1.52, 9, 3, 2.4, 0.16)),
      cloakMat
    );
    bodyMesh.position.set(0, 0.96, 0);
    bodyMesh.castShadow = true;

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.66, 0.05);
    const cowl = new THREE.Mesh(
      pooledGeo(pool, 'en_spirit_cowl', () => new THREE.IcosahedronGeometry(0.24, 1)),
      cloakMat
    );
    cowl.scale.set(0.95, 1.15, 1.08);
    const hornGeo = pooledGeo(pool, 'en_spirit_horn', () => new THREE.ConeGeometry(0.045, 0.28, 5));
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(hornGeo, cloakMat);
      h.position.set(s * 0.16, 0.22, -0.02);
      h.rotation.z = -s * 0.45;
      h.rotation.x = -0.25;
      headGroup.add(h);
    }

    const eyeGeo = pooledGeo(pool, 'en_spirit_eye', () => new THREE.SphereGeometry(0.042, 6, 6));
    const eyeL = new THREE.Mesh(eyeGeo, wispMat);
    eyeL.position.set(-0.072, 0.01, 0.22);
    const eyeR = new THREE.Mesh(eyeGeo, wispMat);
    eyeR.position.set(0.072, 0.01, 0.22);
    headGroup.add(cowl, eyeL, eyeR);

    // Clawed spectral arms
    const weaponArm = new THREE.Group();
    weaponArm.position.set(0, 1.32, 0.12);
    const clawGeo = pooledGeo(pool, 'en_spirit_claw', () => new THREE.ConeGeometry(0.045, 0.42, 5));
    for (const s of [-1, 1]) {
      const cl = new THREE.Mesh(clawGeo, cloakMat);
      cl.position.set(s * 0.34, -0.06, 0.22);
      cl.rotation.x = Math.PI * 0.42;
      cl.rotation.z = -s * 0.25;
      weaponArm.add(cl);
    }

    const orbGeo = pooledGeo(pool, 'en_spirit_orb', () => new THREE.OctahedronGeometry(0.11, 0));
    const legs: THREE.Object3D[] = [];
    for (const side of [-1, 1]) {
      const orb = new THREE.Mesh(orbGeo, wispMat);
      orb.position.set(side * 0.44, 1.15, 0.12);
      legs.push(orb);
      group.add(orb);
    }

    group.add(bodyMesh, headGroup, weaponArm);
    return {
      group,
      legs,
      bodyMesh,
      headGroup,
      weaponArm,
      furMat: cloakMat,
      eyeGlowMats: [wispMat],
      hitFlash: 0,
      lastAttackAt: 0,
    };
  }

  // Sculpted Organic Stylized Low-Poly Wolf / Alpha (zero boxy primitives!)
  const isAlpha = kind === 'alpha';
  const scale = isAlpha ? 1.45 : 1.0;

  const furMat = new THREE.MeshStandardMaterial({
    color: isAlpha ? 0x201528 : 0x2a333e,
    flatShading: true,
    roughness: 0.84,
    metalness: 0.06,
  });
  const spineMat = pooledMat(
    pool,
    isAlpha ? 'en_alpha_spine' : 'en_wolf_spine',
    () =>
      new THREE.MeshStandardMaterial({
        color: isAlpha ? 0x7d293e : 0x455261,
        flatShading: true,
        roughness: 0.44,
        metalness: 0.28,
      })
  );
  const fangMat = pooledMat(
    pool,
    'en_wolf_fang',
    () => new THREE.MeshStandardMaterial({ color: 0xe8e2d5, roughness: 0.4 })
  );
  const eyeMat = new THREE.MeshBasicMaterial({
    color: isAlpha ? 0xff3326 : 0xffae26,
    fog: false,
  });

  // Tapered organic body (broad ribcage -> lean waist -> muscular haunches)
  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(0, 0.62, 0);
  group.add(bodyGroup);

  const torsoGeo = pooledGeo(pool, 'en_wolf_torso_sculpt', () => {
    const pts = [
      new THREE.Vector2(0.01, -0.62),
      new THREE.Vector2(0.24, -0.45),
      new THREE.Vector2(0.22, -0.1),
      new THREE.Vector2(0.3, 0.22),
      new THREE.Vector2(0.32, 0.44),
      new THREE.Vector2(0.18, 0.62),
      new THREE.Vector2(0.01, 0.66),
    ];
    const g = new THREE.LatheGeometry(pts, 8);
    g.rotateX(Math.PI / 2);
    g.scale(0.95, 0.92, 1.05);
    g.computeVertexNormals();
    return g;
  });
  const torsoMesh = new THREE.Mesh(torsoGeo, furMat);
  torsoMesh.castShadow = true;
  bodyGroup.add(torsoMesh);

  // Thick shoulder ruff / mane
  const ruffGeo = pooledGeo(pool, 'en_wolf_ruff', () => {
    const g = new THREE.ConeGeometry(0.37, 0.56, 7);
    g.rotateX(-Math.PI / 2.3);
    return g;
  });
  const ruff = new THREE.Mesh(ruffGeo, spineMat);
  ruff.position.set(0, 0.08, 0.36);
  ruff.castShadow = true;
  bodyGroup.add(ruff);

  // Dorsal spine ridges along back
  const spikeGeo = pooledGeo(pool, 'en_wolf_spike', () => new THREE.ConeGeometry(0.068, 0.28, 4));
  for (let i = 0; i < 4; i++) {
    const spike = new THREE.Mesh(spikeGeo, spineMat);
    spike.position.set(0, 0.28 - i * 0.015, 0.36 - i * 0.25);
    spike.rotation.x = -0.42;
    bodyGroup.add(spike);
  }

  // Sculpted angular wolf head + elongated snout + bared fangs + glowing eyes
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.24, 0.56);
  bodyGroup.add(headGroup);

  const craniumGeo = pooledGeo(pool, 'en_wolf_cranium', () => {
    const g = new THREE.IcosahedronGeometry(0.24, 0);
    g.scale(0.95, 0.85, 1.15);
    return g;
  });
  const headMesh = new THREE.Mesh(craniumGeo, furMat);
  headMesh.position.set(0, 0.02, 0.1);
  headMesh.castShadow = true;

  const snoutGeo = pooledGeo(pool, 'en_wolf_snout_cone', () => {
    const g = new THREE.CylinderGeometry(0.065, 0.14, 0.34, 6);
    g.rotateX(Math.PI / 2);
    g.scale(1.0, 0.82, 1.0);
    return g;
  });
  const snout = new THREE.Mesh(snoutGeo, furMat);
  snout.position.set(0, -0.04, 0.36);

  const jawGeo = pooledGeo(pool, 'en_wolf_jaw', () => {
    const g = new THREE.CylinderGeometry(0.05, 0.1, 0.26, 5);
    g.rotateX(Math.PI / 2);
    g.scale(0.95, 0.55, 1.0);
    return g;
  });
  const jaw = new THREE.Mesh(jawGeo, furMat);
  jaw.position.set(0, -0.12, 0.33);
  jaw.rotation.x = 0.14;

  const fangGeo = pooledGeo(pool, 'en_wolf_fang_geo', () => new THREE.ConeGeometry(0.018, 0.08, 4));
  for (const s of [-1, 1]) {
    const fang = new THREE.Mesh(fangGeo, fangMat);
    fang.position.set(s * 0.055, -0.09, 0.46);
    fang.rotation.x = Math.PI;
    headGroup.add(fang);
  }

  const eyeGeo = pooledGeo(pool, 'en_wolf_eye_geo', () => new THREE.SphereGeometry(0.048, 6, 6));
  const eyeHaloGeo = pooledGeo(pool, 'en_wolf_eye_halo', () => new THREE.SphereGeometry(0.095, 6, 6));
  const eyeGlowMat = new THREE.MeshBasicMaterial({
    color: isAlpha ? 0xff3b30 : 0xff9a1e,
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(s * 0.105, 0.065, 0.26);
    const halo = new THREE.Mesh(eyeHaloGeo, eyeGlowMat);
    halo.position.copy(eye.position);
    headGroup.add(eye, halo);
  }

  const earGeo = pooledGeo(pool, 'en_wolf_ear', () => new THREE.ConeGeometry(0.078, 0.28, 4));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, spineMat);
    ear.position.set(s * 0.13, 0.22, 0.04);
    ear.rotation.z = -s * 0.22;
    ear.rotation.x = -0.18;
    headGroup.add(ear);
  }
  headGroup.add(headMesh, snout, jaw);

  // Bushy sculpted tail pivoted at rump
  const tailGeo = pooledGeo(pool, 'en_wolf_tail', () => {
    const g = new THREE.ConeGeometry(0.11, 0.62, 6);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, -0.28);
    return g;
  });
  const tailMesh = new THREE.Mesh(tailGeo, furMat);
  tailMesh.position.set(0, 0.06, -0.56);
  tailMesh.rotation.x = -0.35;
  bodyGroup.add(tailMesh);

  // 4 shoulder/hip-pivoted articulated legs with angled paws & claws
  const thighGeo = pooledGeo(pool, 'en_wolf_thigh', () => {
    const g = new THREE.CylinderGeometry(0.095, 0.065, 0.32, 6);
    g.translate(0, -0.16, 0);
    return g;
  });
  const shinGeo = pooledGeo(pool, 'en_wolf_shin', () => {
    const g = new THREE.CylinderGeometry(0.06, 0.05, 0.28, 6);
    g.translate(0, -0.38, -0.02);
    return g;
  });
  const pawGeo = pooledGeo(pool, 'en_wolf_paw', () => {
    const g = new THREE.SphereGeometry(0.068, 6, 5);
    g.scale(1.0, 0.65, 1.45);
    g.translate(0, -0.5, 0.04);
    return g;
  });
  const clawGeo = pooledGeo(pool, 'en_wolf_claw', () => {
    const g = new THREE.ConeGeometry(0.016, 0.075, 4);
    g.rotateX(Math.PI / 2);
    g.translate(0, -0.51, 0.14);
    return g;
  });

  const legs: THREE.Object3D[] = [];
  const legOffsets = [
    [-0.22, 0.54, 0.38],
    [0.22, 0.54, 0.38],
    [-0.2, 0.54, -0.4],
    [0.2, 0.54, -0.4],
  ];
  for (const [lx, ly, lz] of legOffsets) {
    const legPivot = new THREE.Group();
    legPivot.position.set(lx, ly, lz);
    const thigh = new THREE.Mesh(thighGeo, furMat);
    thigh.castShadow = true;
    const shin = new THREE.Mesh(shinGeo, furMat);
    const paw = new THREE.Mesh(pawGeo, spineMat);
    const claw = new THREE.Mesh(clawGeo, fangMat);
    legPivot.add(thigh, shin, paw, claw);
    legs.push(legPivot);
    group.add(legPivot);
  }

  group.scale.setScalar(scale);
  return {
    group,
    legs,
    bodyMesh: bodyGroup,
    headGroup,
    tailMesh,
    furMat,
    eyeGlowMats: [eyeMat, eyeGlowMat],
    hitFlash: 0,
    lastAttackAt: 0,
  };
}

export function createStructureModel(
  kind: StructureKind,
  textures: ProceduralTextures,
  isGhost = false
): THREE.Group {
  const group = new THREE.Group();
  const pool = getModelPool(textures);
  const gTag = isGhost ? '_ghost' : '_solid';

  const woodMat = pooledMat(pool, `str_wood${gTag}`, () => {
    const m = new THREE.MeshStandardMaterial({
      map: textures.barkMap,
      bumpMap: textures.barkBumpMap,
      bumpScale: 0.04,
      color: 0x8a6442,
      roughness: 0.88,
      metalness: 0.04,
    });
    if (isGhost) {
      m.transparent = true;
      m.opacity = 0.55;
    } else {
      applySnowCapShader(m, 0.52, 0.85, 0.78, 'str_wood_snowcap');
    }
    return m;
  });
  const stoneMat = pooledMat(pool, `str_stone${gTag}`, () => {
    const m = new THREE.MeshStandardMaterial({
      map: textures.stoneMap,
      bumpMap: textures.stoneBumpMap,
      bumpScale: 0.042,
      color: 0x767e88,
      roughness: 0.84,
      metalness: 0.1,
    });
    if (isGhost) {
      m.transparent = true;
      m.opacity = 0.55;
    } else {
      applySnowCapShader(m, 0.55, 0.88, 0.76, 'str_stone_snowcap');
    }
    return m;
  });
  const ironMat = pooledMat(pool, `str_iron${gTag}`, () => {
    const m = new THREE.MeshStandardMaterial({
      color: 0x2c323b,
      roughness: 0.28,
      metalness: 0.85,
    });
    if (isGhost) {
      m.transparent = true;
      m.opacity = 0.55;
    }
    return m;
  });

  if (kind === 'wall') {
    const wallWoodGeo = pooledGeo(pool, 'str_wall_merged_wood', () => {
      const parts: Array<{ geo: THREE.BufferGeometry }> = [];
      for (let i = -2; i <= 2; i++) {
        const post = new THREE.CylinderGeometry(0.16, 0.19, 1.85, 7);
        post.translate(i * 0.36, 0.92, 0);
        const tip = new THREE.ConeGeometry(0.16, 0.44, 7);
        tip.translate(i * 0.36, 2.06, 0);
        parts.push({ geo: post }, { geo: tip });
      }
      const beam = new THREE.CylinderGeometry(0.075, 0.085, 1.92, 6);
      beam.rotateZ(Math.PI / 2);
      beam.translate(0, 1.08, 0.14);
      parts.push({ geo: beam });
      return mergeNormalizedParts(parts);
    });
    const wallMesh = new THREE.Mesh(wallWoodGeo, woodMat);
    wallMesh.castShadow = !isGhost;
    wallMesh.receiveShadow = !isGhost;
    group.add(wallMesh);
  } else if (kind === 'tower') {
    const plinth = new THREE.Mesh(
      pooledGeo(pool, 'str_tower_plinth', () => new THREE.CylinderGeometry(0.95, 1.15, 0.6, 8)),
      stoneMat
    );
    plinth.position.y = 0.3;
    plinth.castShadow = !isGhost;
    group.add(plinth);

    const towerWoodGeo = pooledGeo(pool, 'str_tower_merged_wood', () => {
      const parts: Array<{ geo: THREE.BufferGeometry }> = [];
      for (const [sx, sz] of [
        [-0.45, -0.45],
        [0.45, -0.45],
        [-0.45, 0.45],
        [0.45, 0.45],
      ]) {
        const strut = new THREE.CylinderGeometry(0.08, 0.11, 2.5, 6);
        strut.translate(sx, 1.6, sz);
        parts.push({ geo: strut });
      }
      const platform = new THREE.CylinderGeometry(0.82, 0.72, 0.22, 8);
      platform.translate(0, 2.85, 0);
      parts.push({ geo: platform });
      return mergeNormalizedParts(parts);
    });
    const towerWood = new THREE.Mesh(towerWoodGeo, woodMat);
    towerWood.castShadow = !isGhost;
    group.add(towerWood);

    const brazier = new THREE.Mesh(
      pooledGeo(pool, 'str_tower_brazier', () => new THREE.CylinderGeometry(0.45, 0.25, 0.38, 8)),
      ironMat
    );
    brazier.position.y = 3.15;
    group.add(brazier);

    const crystalMat = pooledMat(
      pool,
      `str_tower_crys_mat${gTag}`,
      () =>
        new THREE.MeshBasicMaterial({
          color: 0xff8c2b,
          transparent: isGhost,
          opacity: isGhost ? 0.6 : 1,
        })
    );
    const crystal = new THREE.Mesh(
      pooledGeo(pool, 'str_tower_crys', () => new THREE.OctahedronGeometry(0.32, 0)),
      crystalMat
    );
    crystal.position.y = 3.65;
    group.add(crystal);
  } else if (kind === 'trap') {
    // Hunting snare & iron-jaw trap with wooden anchor stakes + toggleable caught game mesh
    const jawRing = new THREE.Mesh(
      pooledGeo(pool, 'str_trap_ring', () => {
        const g = new THREE.TorusGeometry(0.46, 0.055, 5, 12);
        g.rotateX(Math.PI / 2);
        return g;
      }),
      ironMat
    );
    jawRing.position.y = 0.07;
    const plate = new THREE.Mesh(
      pooledGeo(pool, 'str_trap_plate', () => new THREE.CylinderGeometry(0.18, 0.2, 0.04, 7)),
      ironMat
    );
    plate.position.y = 0.06;

    const stakeGeo = pooledGeo(pool, 'str_trap_stake', () => new THREE.CylinderGeometry(0.032, 0.045, 0.56, 5));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const stake = new THREE.Mesh(stakeGeo, woodMat);
      stake.position.set(Math.cos(a) * 0.52, 0.24, Math.sin(a) * 0.52);
      stake.rotation.z = -Math.cos(a) * 0.18;
      stake.rotation.x = Math.sin(a) * 0.18;
      stake.castShadow = !isGhost;
      group.add(stake);
    }

    // Small cloth marker flag on one stake so hunters can spot traps in snow
    const flagMat = pooledMat(
      pool,
      `str_trap_flag${gTag}`,
      () =>
        new THREE.MeshBasicMaterial({
          color: 0xd97706,
          side: THREE.DoubleSide,
          transparent: isGhost,
          opacity: isGhost ? 0.55 : 1,
        })
    );
    const flagPole = new THREE.Mesh(
      pooledGeo(pool, 'str_trap_pole', () => new THREE.CylinderGeometry(0.02, 0.025, 0.95, 5)),
      woodMat
    );
    flagPole.position.set(0.45, 0.48, 0);
    const flagCloth = new THREE.Mesh(
      pooledGeo(pool, 'str_trap_cloth', () => new THREE.PlaneGeometry(0.28, 0.16)),
      flagMat
    );
    flagCloth.position.set(0.59, 0.84, 0);

    // Caught game bundle (visible when st.trapHasCatch === true)
    const catchGroup = new THREE.Group();
    const catchMat = pooledMat(
      pool,
      'str_trap_catch',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0x7c5a44,
          emissive: 0x3b1a0c,
          emissiveIntensity: 0.35,
          flatShading: true,
          roughness: 0.86,
        })
    );
    const catchBody = new THREE.Mesh(
      pooledGeo(pool, 'str_trap_catch_body', () => new THREE.DodecahedronGeometry(0.28, 0)),
      catchMat
    );
    catchBody.scale.set(1.25, 0.72, 0.85);
    catchBody.position.set(0, 0.22, 0);
    catchGroup.add(catchBody);
    catchGroup.visible = false;
    group.userData.catchMesh = catchGroup;

    group.add(jawRing, plate, flagPole, flagCloth, catchGroup);
  } else if (kind === 'shelter') {
    // Carpathian Lean-To Shelter ("Курінь"): walkable pine-bough & timber windbreak
    const boughMat = pooledMat(pool, `str_shelter_bough${gTag}`, () => {
      const m = new THREE.MeshStandardMaterial({
        color: 0x263b2d,
        map: textures.foliageMap,
        roughnessMap: textures.foliageRoughnessMap,
        roughness: 0.94,
        metalness: 0.0,
        flatShading: true,
        transparent: isGhost,
        opacity: isGhost ? 0.56 : 1,
      });
      if (!isGhost) applySnowCapShader(m, 0.42, 0.72, 0.92, 'str_shelter_bough');
      return m;
    });

    const floorMat = pooledMat(pool, `str_shelter_floor${gTag}`, () => {
      return new THREE.MeshStandardMaterial({
        color: 0x324733,
        roughness: 0.96,
        metalness: 0.0,
        flatShading: true,
        transparent: isGhost,
        opacity: isGhost ? 0.45 : 1,
      });
    });

    // Two front forked upright support posts
    const postGeo = pooledGeo(pool, 'str_sh_post', () => new THREE.CylinderGeometry(0.08, 0.105, 2.2, 6));
    for (const sx of [-1.42, 1.42]) {
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.set(sx, 1.05, 0.95);
      post.castShadow = !isGhost;
      post.receiveShadow = !isGhost;
      group.add(post);
    }

    // Horizontal ridge beam along front eaves
    const ridgeGeo = pooledGeo(pool, 'str_sh_ridge', () => {
      const g = new THREE.CylinderGeometry(0.075, 0.085, 3.25, 6);
      g.rotateZ(Math.PI / 2);
      return g;
    });
    const ridge = new THREE.Mesh(ridgeGeo, woodMat);
    ridge.position.set(0, 2.08, 0.95);
    ridge.castShadow = !isGhost;
    group.add(ridge);

    // 6 slanted rafters sloping back from ridge beam (z=0.95, y=2.08) down to ground (z=-1.45, y=0.18)
    const rafterGeo = pooledGeo(pool, 'str_sh_rafter', () => new THREE.CylinderGeometry(0.055, 0.07, 3.12, 6));
    const roofTilt = Math.atan2(2.4, 1.9); // ~0.90 rad slope
    for (let i = 0; i < 6; i++) {
      const rx = -1.3 + i * 0.52;
      const rafter = new THREE.Mesh(rafterGeo, woodMat);
      rafter.position.set(rx, 1.13, -0.25);
      rafter.rotation.x = roofTilt;
      rafter.castShadow = !isGhost;
      group.add(rafter);
    }

    // Slanted layered spruce-bough roof deck (snow-capped)
    const roofDeckGeo = pooledGeo(pool, 'str_sh_roof', () => new THREE.BoxGeometry(3.2, 0.2, 3.16));
    const roofDeck = new THREE.Mesh(roofDeckGeo, boughMat);
    roofDeck.position.set(0, 1.22, -0.25);
    roofDeck.rotation.x = roofTilt - Math.PI / 2;
    roofDeck.castShadow = !isGhost;
    roofDeck.receiveShadow = !isGhost;
    group.add(roofDeck);

    // Overlapping organic bough ridges along the roof slope
    const boughBarGeo = pooledGeo(pool, 'str_sh_boughbar', () => new THREE.BoxGeometry(3.32, 0.14, 0.52));
    for (let row = 0; row < 4; row++) {
      const t = row / 3;
      const by = 0.52 + t * 1.48;
      const bz = -1.16 + t * 1.92;
      const bar = new THREE.Mesh(boughBarGeo, boughMat);
      bar.position.set(0, by, bz);
      bar.rotation.x = roofTilt - Math.PI / 2 + 0.08;
      bar.castShadow = !isGhost;
      group.add(bar);
    }

    // Side windbreak stacked logs along lower left & right flanks
    const sideLogGeo = pooledGeo(pool, 'str_sh_sidelog', () => {
      const g = new THREE.CylinderGeometry(0.07, 0.08, 2.25, 6);
      g.rotateX(Math.PI / 2);
      return g;
    });
    for (const sx of [-1.46, 1.46]) {
      for (let tier = 0; tier < 3; tier++) {
        const log = new THREE.Mesh(sideLogGeo, woodMat);
        log.position.set(sx, 0.14 + tier * 0.16, -0.15);
        log.castShadow = !isGhost;
        group.add(log);
      }
    }

    // Insulated pine-needle & bough bedding mat inside
    const bed = new THREE.Mesh(
      pooledGeo(pool, 'str_sh_bed', () => new THREE.BoxGeometry(2.35, 0.09, 1.65)),
      floorMat
    );
    bed.position.set(0, 0.05, -0.05);
    bed.receiveShadow = !isGhost;
    group.add(bed);
  } else {
    const canvasMat = pooledMat(pool, `str_tent_canvas${gTag}`, () => {
      const m = new THREE.MeshStandardMaterial({
        color: 0xc2b294,
        normalMap: textures.fabricNormalMap,
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughness: 0.88,
        metalness: 0.02,
      });
      if (isGhost) {
        m.transparent = true;
        m.opacity = 0.55;
      } else {
        applySnowCapShader(m, 0.38, 0.75, 0.8, 'str_tent_snowcap');
      }
      return m;
    });
    const roof = new THREE.Mesh(
      pooledGeo(pool, 'str_tent_roof', () => new THREE.ConeGeometry(1.45, 1.85, 4)),
      canvasMat
    );
    roof.position.y = 0.95;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = !isGhost;
    roof.receiveShadow = !isGhost;
    group.add(roof);

    const ridge = new THREE.Mesh(
      pooledGeo(pool, 'str_tent_ridge', () => new THREE.CylinderGeometry(0.07, 0.07, 2.2, 6)),
      woodMat
    );
    ridge.position.y = 1.1;
    group.add(ridge);

    const lanternMat = pooledMat(
      pool,
      `str_tent_lantern_mat${gTag}`,
      () =>
        new THREE.MeshBasicMaterial({
          color: 0x76e09e,
          transparent: isGhost,
          opacity: isGhost ? 0.6 : 1,
        })
    );
    const lantern = new THREE.Mesh(
      pooledGeo(pool, 'str_tent_lantern', () => new THREE.SphereGeometry(0.16, 8, 8)),
      lanternMat
    );
    lantern.position.set(0, 0.9, 0.85);
    group.add(lantern);
  }

  return group;
}

export function createFirstPersonViewModel(
  slot: number,
  textures: ProceduralTextures,
  skinId?: PlayerSkinId
): FirstPersonViewModelRig {
  const group = new THREE.Group();
  const skin = resolvePlayerSkin(skinId, slot);

  // Dark matte Carpathian wool/canvas sleeve with subtle character-specific cuff accent
  const sleeveColor = new THREE.Color(0x1b2026).lerp(new THREE.Color(skin.jacket), 0.24);
  const cuffAccentColor = new THREE.Color(0x282e36).lerp(new THREE.Color(skin.accent), 0.35);

  const sleeveMat = new THREE.MeshStandardMaterial({
    color: sleeveColor,
    normalMap: textures.fabricNormalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.9,
    metalness: 0.02,
  });
  const cuffBandMat = new THREE.MeshStandardMaterial({
    color: cuffAccentColor,
    normalMap: textures.fabricNormalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.86,
    metalness: 0.04,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x221914,
    normalMap: textures.leatherNormalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.72,
    metalness: 0.08,
  });
  const buckleMat = new THREE.MeshStandardMaterial({
    color: 0x69737d,
    roughness: 0.38,
    metalness: 0.78,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xcba084,
    roughness: 0.78,
    metalness: 0.02,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xc2ced8,
    roughness: 0.22,
    metalness: 0.88,
  });

  // Helper: slender forearm in dark matte sleeve + fingerless dark leather glove with exposed fingers
  const buildForearmAndGlove = (side: -1 | 1): THREE.Group => {
    const limb = new THREE.Group();

    // Slender tapered forearm sleeve
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.049, 0.44, 10), sleeveMat);
    forearm.rotation.x = Math.PI / 2.22;
    forearm.rotation.z = side * 0.16;
    forearm.position.set(side * 0.048, -0.055, 0.205);
    limb.add(forearm);

    // Sleek tailored wrist cuff hem (no bulky white fur donut)
    const cuffHem = new THREE.Mesh(new THREE.CylinderGeometry(0.0385, 0.04, 0.042, 10), cuffBandMat);
    cuffHem.rotation.x = Math.PI / 2.22;
    cuffHem.rotation.z = side * 0.14;
    cuffHem.position.set(side * 0.014, -0.015, 0.052);
    limb.add(cuffHem);

    // Wrist leather strap + forged iron clasp
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.0355, 0.0365, 0.022, 10), leatherMat);
    strap.rotation.x = Math.PI / 2.2;
    strap.position.set(side * 0.008, -0.008, 0.026);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.012, 0.016), buckleMat);
    buckle.position.set(side * 0.004, 0.027, 0.022);
    limb.add(strap, buckle);

    // Sculpted fingerless leather glove palm/backhand
    const glovePalm = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), leatherMat);
    glovePalm.scale.set(0.034, 0.024, 0.044);
    glovePalm.position.set(0, -0.002, -0.022);
    glovePalm.rotation.z = -side * 0.14;
    limb.add(glovePalm);

    // Knuckle leather trim
    const knuckleBar = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), leatherMat);
    knuckleBar.scale.set(0.034, 0.011, 0.011);
    knuckleBar.position.set(0, 0.008, -0.054);
    knuckleBar.rotation.z = -side * 0.14;
    limb.add(knuckleBar);

    // Exposed natural fingers curled realistically around grip
    const fingerGeo = new THREE.CapsuleGeometry(0.0082, 0.026, 4, 6);
    for (let f = 0; f < 4; f++) {
      const finger = new THREE.Mesh(fingerGeo, skinMat);
      const offsetX = (-0.022 + f * 0.0148) * side;
      finger.position.set(offsetX, -0.006 - Math.abs(f - 1.5) * 0.003, -0.068);
      finger.rotation.x = Math.PI * 0.34;
      finger.rotation.z = -side * 0.1;
      limb.add(finger);
    }

    // Exposed thumb resting firmly along inner side of the grip
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0078, 0.024, 4, 6), skinMat);
    thumb.position.set(-side * 0.025, 0.005, -0.044);
    thumb.rotation.set(Math.PI * 0.42, side * 0.28, -side * 0.2);
    limb.add(thumb);

    return limb;
  };

  // Left arm/hand (slender support / bow brace)
  const leftHandGroup = buildForearmAndGlove(-1);
  leftHandGroup.position.set(-0.37, -0.34, -0.45);
  group.add(leftHandGroup);

  // Right arm/hand + active weapon (Carpathian Bearded Axe or Bow)
  const rightHandGroup = buildForearmAndGlove(1);
  rightHandGroup.position.set(0.31, -0.275, -0.5);
  group.add(rightHandGroup);
  const weaponFillLight = new THREE.PointLight(0xc9dcec, 1.35, 3.2, 1.7);
  weaponFillLight.position.set(-0.2, 0.15, -0.38);
  weaponFillLight.castShadow = false;
  group.add(weaponFillLight);

  // First-person Carpathian bearded axe gripped cleanly inside the fingerless leather glove
  const axeMesh = createSurvivalAxeModel(textures);
  axeMesh.position.set(-0.008, -0.012, -0.034);
  axeMesh.rotation.set(-0.18, 0.1, 0.18);
  axeMesh.scale.setScalar(0.7);
  rightHandGroup.add(axeMesh);
  const meleeTrail = createMeleeTrail();
  rightHandGroup.add(meleeTrail);

  // First-person recurved bow + nocked arrow
  const bowMesh = new THREE.Group();
  bowMesh.position.set(-0.14, 0.04, -0.08);
  bowMesh.rotation.set(0.05, 0.15, 0.26);
  bowMesh.scale.setScalar(0.66);

  const bowArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.36, 0.024, 8, 18, Math.PI * 0.92),
    new THREE.MeshStandardMaterial({ color: 0x875c34, roughness: 0.72 })
  );
  bowArc.rotation.y = Math.PI / 2;
  bowArc.rotation.z = -Math.PI * 0.46;

  const bowGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.14, 8), leatherMat);
  bowGrip.position.set(0, 0, 0.35);

  const bowString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.005, 0.005, 0.68, 5),
    new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
  );
  bowString.position.set(0, 0, 0.02);

  const arrowShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.01, 0.01, 0.62, 6),
    new THREE.MeshStandardMaterial({ color: 0xc29a6b, roughness: 0.8 })
  );
  arrowShaft.rotation.x = Math.PI / 2;
  arrowShaft.position.set(0, 0.02, -0.06);

  const arrowHead = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.08, 4), steelMat);
  arrowHead.rotation.x = -Math.PI / 2;
  arrowHead.position.set(0, 0.02, -0.39);

  bowMesh.add(bowArc, bowGrip, bowString, arrowShaft, arrowHead);
  bowMesh.visible = false;
  rightHandGroup.add(bowMesh);

  // First-person Torch with flickering flame & light
  const torchMesh = new THREE.Group();
  torchMesh.position.set(0.01, 0.01, -0.06);
  torchMesh.rotation.set(-0.22, 0.12, 0.1);
  torchMesh.scale.setScalar(0.64);
  const tShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.028, 0.56, 8),
    new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0x5c3c24, roughness: 0.9 })
  );
  tShaft.position.y = 0.14;
  const tCage = new THREE.Mesh(
    new THREE.CylinderGeometry(0.062, 0.044, 0.13, 8),
    new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.35, metalness: 0.85 })
  );
  tCage.position.y = 0.42;
  const tCoal = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x3b1808, emissive: 0xff5a1a, emissiveIntensity: 2.2 })
  );
  tCoal.position.y = 0.48;
  const torchFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.075, 0.22, 7),
    new THREE.MeshBasicMaterial({ color: 0xff9a2e, transparent: true, opacity: 0.92 })
  );
  torchFlame.position.y = 0.58;
  const torchLight = new THREE.PointLight(0xff842b, 0, 17, 1.4);
  torchLight.position.set(0, 0.65, -0.05);
  torchMesh.add(tShaft, tCage, tCoal, torchFlame, torchLight);
  torchMesh.visible = false;
  rightHandGroup.add(torchMesh);

  // First-person Handheld Road Flare
  const flareMesh = new THREE.Group();
  flareMesh.position.set(0.01, 0.01, -0.055);
  flareMesh.rotation.set(-0.22, 0.1, 0.12);
  flareMesh.scale.setScalar(0.74);
  const fpFlareTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.3, 8),
    new THREE.MeshStandardMaterial({ color: 0x9e1e20, roughness: 0.62, metalness: 0.16 })
  );
  fpFlareTube.position.y = 0.08;
  const fpFlareCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, 0.045, 8),
    new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.5, metalness: 0.55 })
  );
  fpFlareCap.position.y = -0.07;
  const fpFlareTip = new THREE.Mesh(
    new THREE.SphereGeometry(0.036, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffccc6, fog: false })
  );
  fpFlareTip.position.y = 0.24;
  const flareLight = new THREE.PointLight(0xff3024, 0, 14, 1.5);
  flareLight.position.set(0, 0.29, -0.04);
  flareMesh.add(fpFlareTube, fpFlareCap, fpFlareTip, flareLight);
  flareMesh.visible = false;
  rightHandGroup.add(flareMesh);

  // First-person Healing Salve / Berry Jar
  const salveMesh = new THREE.Group();
  salveMesh.position.set(-0.01, 0.03, -0.06);
  salveMesh.rotation.set(0.18, -0.25, 0.08);
  salveMesh.scale.setScalar(0.68);
  const fpJar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.072, 0.13, 10),
    new THREE.MeshStandardMaterial({ color: 0x2c6e49, roughness: 0.35, metalness: 0.12 })
  );
  const fpHerbBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.068, 0.04, 10),
    new THREE.MeshStandardMaterial({ color: 0x6ee7b7, emissive: 0x104731, emissiveIntensity: 0.6 })
  );
  const fpLid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.068, 0.032, 10),
    new THREE.MeshStandardMaterial({ color: 0x8b623f, roughness: 0.8 })
  );
  fpLid.position.y = 0.08;
  salveMesh.add(fpJar, fpHerbBand, fpLid);
  salveMesh.visible = false;
  rightHandGroup.add(salveMesh);

  // First-person Structure Builder Kit (Mallet + Rolled Blueprint)
  const kitMesh = new THREE.Group();
  kitMesh.position.set(0.01, 0.02, -0.06);
  kitMesh.rotation.set(-0.24, 0.16, 0.14);
  kitMesh.scale.setScalar(0.64);
  const fpMalletHandle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.024, 0.48, 8),
    new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0x7b5638, roughness: 0.85 })
  );
  fpMalletHandle.position.y = 0.14;
  const fpMalletHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.058, 0.058, 0.2, 10),
    new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.78 })
  );
  fpMalletHead.rotation.z = Math.PI / 2;
  fpMalletHead.position.y = 0.38;
  const fpScroll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 0.22, 8),
    new THREE.MeshStandardMaterial({ color: 0xd6c7a1, roughness: 0.9 })
  );
  fpScroll.rotation.set(0.2, 0, Math.PI / 3);
  fpScroll.position.set(-0.07, 0.12, -0.03);
  kitMesh.add(fpMalletHandle, fpMalletHead, fpScroll);
  kitMesh.visible = false;
  rightHandGroup.add(kitMesh);

  // First-person held material/resource prop (tied firewood logs, faceted stone, or rune shard)
  const resourceMesh = new THREE.Group();
  resourceMesh.position.set(-0.01, 0.02, -0.06);
  resourceMesh.scale.setScalar(0.68);

  const resLogMesh = new THREE.Group();
  const fpLogMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    color: 0x7c5335,
    roughness: 0.88,
  });
  const fpLogGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.22, 6);
  fpLogGeo.rotateX(Math.PI / 2);
  for (const [lx, ly] of [
    [-0.03, 0],
    [0.03, 0],
    [0, 0.046],
  ]) {
    const l = new THREE.Mesh(fpLogGeo, fpLogMat);
    l.position.set(lx, ly, -0.01);
    resLogMesh.add(l);
  }
  const fpRope = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.01, 5, 10), leatherMat);
  fpRope.position.set(0, 0.015, -0.01);
  resLogMesh.add(fpRope);
  resourceMesh.add(resLogMesh);

  const resStoneMesh = new THREE.Group();
  const fpStoneRock = new THREE.Mesh(
    createFacetedBoulderGeo(0.082, 0, 3.1, true),
    new THREE.MeshStandardMaterial({
      map: textures.stoneMap,
      vertexColors: true,
      flatShading: true,
      roughness: 0.84,
      metalness: 0.08,
    })
  );
  fpStoneRock.scale.set(1.15, 0.85, 1.0);
  resStoneMesh.add(fpStoneRock);
  resStoneMesh.visible = false;
  resourceMesh.add(resStoneMesh);

  const resOrbMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.072, 0),
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x1e4e6e,
      emissiveIntensity: 0.45,
      flatShading: true,
      roughness: 0.35,
      metalness: 0.55,
    })
  );
  resOrbMesh.visible = false;
  resourceMesh.add(resOrbMesh);

  resourceMesh.visible = false;
  rightHandGroup.add(resourceMesh);

  group.add(rightHandGroup);

  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = false;
      obj.receiveShadow = true;
    }
  });

  return {
    group,
    leftHandGroup,
    rightHandGroup,
    axeMesh,
    meleeTrail,
    bowMesh,
    torchMesh,
    torchFlame,
    torchLight,
    flareMesh,
    flareLight,
    salveMesh,
    kitMesh,
    resourceMesh,
    resLogMesh,
    resStoneMesh,
    resOrbMesh,
  };
}

/**
 * Canonical held-items kit (+Y upright haft, +Z forward cutting edge) designed for direct
 * palm attachment on a VRM character's actual right hand in first-person mode.
 */
export function createVrmHandItemsKit(textures: ProceduralTextures): VrmHandItemsKit {
  const group = new THREE.Group();
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x221914,
    normalMap: textures.leatherNormalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.72,
    metalness: 0.08,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xc2ced8,
    roughness: 0.22,
    metalness: 0.88,
  });

  // 1. Carpathian Bearded Axe (haft along +Y, honed cutting edge strictly forward +Z)
  const axeMesh = createSurvivalAxeModel(textures);
  axeMesh.position.set(0, 0.02, 0);
  axeMesh.rotation.set(0, Math.PI, 0);
  axeMesh.scale.setScalar(0.94);
  group.add(axeMesh);
  const meleeTrail = createMeleeTrail();
  meleeTrail.position.set(0, 0.34, 0.16);
  group.add(meleeTrail);

  // 2. Recurved Hunting Bow + Arrow
  const bowMesh = new THREE.Group();
  bowMesh.position.set(0, 0.04, 0.08);
  bowMesh.scale.setScalar(0.86);
  const bowArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.38, 0.026, 8, 18, Math.PI * 0.92),
    new THREE.MeshStandardMaterial({ color: 0x875c34, roughness: 0.72 })
  );
  bowArc.rotation.y = Math.PI / 2;
  bowArc.rotation.z = -Math.PI * 0.46;
  const bowGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 8), leatherMat);
  bowGrip.position.set(0, 0, 0.35);
  const bowString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.72, 5),
    new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
  );
  bowString.position.set(0, 0, -0.04);
  const arrowShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.64, 6),
    new THREE.MeshStandardMaterial({ color: 0xc29a6b, roughness: 0.8 })
  );
  arrowShaft.rotation.x = Math.PI / 2;
  arrowShaft.position.set(0, 0.02, 0.14);
  const arrowHead = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.08, 4), steelMat);
  arrowHead.rotation.x = Math.PI / 2;
  arrowHead.position.set(0, 0.02, 0.48);
  bowMesh.add(bowArc, bowGrip, bowString, arrowShaft, arrowHead);
  bowMesh.visible = false;
  group.add(bowMesh);

  // 3. Pine Torch
  const torchMesh = new THREE.Group();
  torchMesh.scale.setScalar(0.84);
  const tShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.028, 0.56, 8),
    new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0x5c3c24, roughness: 0.9 })
  );
  tShaft.position.y = 0.16;
  const tCage = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.044, 0.13, 8),
    new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.35, metalness: 0.85 })
  );
  tCage.position.y = 0.44;
  const tCoal = new THREE.Mesh(
    new THREE.SphereGeometry(0.054, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x3b1808, emissive: 0xff5a1a, emissiveIntensity: 2.2 })
  );
  tCoal.position.y = 0.5;
  const torchFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.072, 0.22, 7),
    new THREE.MeshBasicMaterial({ color: 0xff9a2e, transparent: true, opacity: 0.92 })
  );
  torchFlame.position.y = 0.6;
  const torchLight = new THREE.PointLight(0xff842b, 0, 17, 1.4);
  torchLight.position.set(0, 0.68, 0.05);
  torchMesh.add(tShaft, tCage, tCoal, torchFlame, torchLight);
  torchMesh.visible = false;
  group.add(torchMesh);

  // 4. Handheld Crimson Road Flare
  const flareMesh = new THREE.Group();
  flareMesh.scale.setScalar(0.92);
  const fTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.32, 8),
    new THREE.MeshStandardMaterial({ color: 0x9e1e20, roughness: 0.62, metalness: 0.16 })
  );
  fTube.position.y = 0.1;
  const fCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, 0.048, 8),
    new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.5, metalness: 0.55 })
  );
  fCap.position.y = -0.065;
  const fTip = new THREE.Mesh(
    new THREE.SphereGeometry(0.036, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffccc6, fog: false })
  );
  fTip.position.y = 0.27;
  const flareLight = new THREE.PointLight(0xff3024, 0, 14, 1.5);
  flareLight.position.set(0, 0.32, 0.04);
  flareMesh.add(fTube, fCap, fTip, flareLight);
  flareMesh.visible = false;
  group.add(flareMesh);

  // 5. Healing Salve / Consumable Jar
  const salveMesh = new THREE.Group();
  salveMesh.scale.setScalar(0.86);
  const sJar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.072, 0.13, 10),
    new THREE.MeshStandardMaterial({ color: 0x2c6e49, roughness: 0.35, metalness: 0.12 })
  );
  const sBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.068, 0.04, 10),
    new THREE.MeshStandardMaterial({ color: 0x6ee7b7, emissive: 0x104731, emissiveIntensity: 0.6 })
  );
  const sLid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.068, 0.032, 10),
    new THREE.MeshStandardMaterial({ color: 0x8b623f, roughness: 0.8 })
  );
  sLid.position.y = 0.08;
  salveMesh.add(sJar, sBand, sLid);
  salveMesh.visible = false;
  group.add(salveMesh);

  // 6. Builder Kit Mallet
  const kitMesh = new THREE.Group();
  kitMesh.scale.setScalar(0.82);
  const kHandle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.024, 0.48, 8),
    new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0x7b5638, roughness: 0.85 })
  );
  kHandle.position.y = 0.16;
  const kHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.058, 0.058, 0.2, 10),
    new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.78 })
  );
  kHead.rotation.z = Math.PI / 2;
  kHead.position.y = 0.4;
  kitMesh.add(kHandle, kHead);
  kitMesh.visible = false;
  group.add(kitMesh);

  // 7. Held Resources (Firewood, Stone, Shard)
  const resourceMesh = new THREE.Group();
  resourceMesh.scale.setScalar(0.84);
  const resLogMesh = new THREE.Group();
  const rLogMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    color: 0x7c5335,
    roughness: 0.88,
  });
  const rLogGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.22, 6);
  rLogGeo.rotateX(Math.PI / 2);
  for (const [lx, ly] of [
    [-0.03, 0],
    [0.03, 0],
    [0, 0.046],
  ]) {
    const l = new THREE.Mesh(rLogGeo, rLogMat);
    l.position.set(lx, ly, 0.01);
    resLogMesh.add(l);
  }
  const rRope = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.01, 5, 10), leatherMat);
  rRope.position.set(0, 0.015, 0.01);
  resLogMesh.add(rRope);
  resourceMesh.add(resLogMesh);

  const resStoneMesh = new THREE.Group();
  const rStone = new THREE.Mesh(
    createFacetedBoulderGeo(0.082, 0, 3.1, true),
    new THREE.MeshStandardMaterial({
      map: textures.stoneMap,
      vertexColors: true,
      flatShading: true,
      roughness: 0.84,
      metalness: 0.08,
    })
  );
  rStone.scale.set(1.15, 0.85, 1.0);
  resStoneMesh.add(rStone);
  resStoneMesh.visible = false;
  resourceMesh.add(resStoneMesh);

  const resOrbMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.072, 0),
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x1e4e6e,
      emissiveIntensity: 0.45,
      flatShading: true,
      roughness: 0.35,
      metalness: 0.55,
    })
  );
  resOrbMesh.visible = false;
  resourceMesh.add(resOrbMesh);
  resourceMesh.visible = false;
  group.add(resourceMesh);

  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = false;
      obj.receiveShadow = true;
    }
  });

  return {
    group,
    axeMesh,
    meleeTrail,
    bowMesh,
    torchMesh,
    torchFlame,
    torchLight,
    flareMesh,
    flareLight,
    salveMesh,
    kitMesh,
    resourceMesh,
    resLogMesh,
    resStoneMesh,
    resOrbMesh,
  };
}

export function createFlareVisual(textures: ProceduralTextures): FlareRig {
  const group = new THREE.Group();
  const pool = getModelPool(textures);

  const tubeMat = pooledMat(
    pool,
    'flare_tube_mat',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x9e1e20,
        roughness: 0.65,
        metalness: 0.18,
      })
  );
  const capMat = pooledMat(
    pool,
    'flare_cap_mat',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x2a2d32,
        roughness: 0.55,
        metalness: 0.5,
      })
  );
  const tipMat = pooledMat(
    pool,
    'flare_tip_mat',
    () =>
      new THREE.MeshBasicMaterial({
        color: 0xffd2cc,
        fog: false,
      })
  );

  const tube = new THREE.Mesh(
    pooledGeo(pool, 'flare_tube', () => new THREE.CylinderGeometry(0.036, 0.036, 0.34, 8)),
    tubeMat
  );
  tube.rotation.z = Math.PI / 2 - 0.18;
  tube.position.set(0, 0.06, 0);

  const cap = new THREE.Mesh(
    pooledGeo(pool, 'flare_cap', () => new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8)),
    capMat
  );
  cap.rotation.z = Math.PI / 2 - 0.18;
  cap.position.set(-0.15, 0.035, 0);

  const tip = new THREE.Mesh(
    pooledGeo(pool, 'flare_tip', () => new THREE.SphereGeometry(0.046, 8, 6)),
    tipMat
  );
  tip.position.set(0.16, 0.095, 0);

  const haloMat = new THREE.SpriteMaterial({
    map: textures.softParticleMap,
    color: 0xff2820,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.position.set(0.16, 0.24, 0);
  haloSprite.scale.set(2.4, 2.4, 1);

  const coreMat = new THREE.SpriteMaterial({
    map: textures.softParticleMap,
    color: 0xffe4d8,
    transparent: true,
    opacity: 0.98,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const coreSprite = new THREE.Sprite(coreMat);
  coreSprite.position.set(0.16, 0.18, 0);
  coreSprite.scale.set(0.85, 0.85, 1);

  const light = new THREE.PointLight(0xff3024, 18, 24, 1.45);
  light.position.set(0.16, 0.38, 0);

  group.add(tube, cap, tip, haloSprite, coreSprite, light);
  return { group, light, haloSprite, coreSprite };
}
