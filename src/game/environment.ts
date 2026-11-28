import * as THREE from 'three';
import {
  CHUNK_SIZE,
  WATER_BODIES,
  WORLD_CHUNK_RADIUS,
  WORLD_RADIUS,
  biomeAt,
  chunkBiome,
  fbm2,
  groundHeightAt,
  isInsideStructureExclusion,
  isInsideWater,
  pathWeightAt,
  type GraphicsQuality,
} from '../shared/gameTypes';
import type { ProceduralTextures } from './textures';
import {
  applySnowCapShader,
  createGraniteClusterGeo,
  createMergedPineTreeGeo,
  createMergedPineTreeMat,
} from './models';
import {
  DEFAULT_RENDER_DISTANCE,
  SKY_DOME_RADIUS,
  computeRenderDistanceParams,
  getRenderQualityConfig,
  type RenderDistanceParams,
} from './atmosphere';
import {
  applyHeightFogToMaterial,
  createSharedWinterShaderUniforms,
  injectHeightFogIntoShader,
  type SharedWinterShaderUniforms,
} from './winterShaders';

export interface RichEnvironment {
  group: THREE.Group;
  update: (
    elapsed: number,
    nightBlend: number,
    duskBlend?: number,
    playerX?: number,
    playerZ?: number,
    sunDir?: THREE.Vector3,
    quality?: GraphicsQuality,
    camX?: number,
    camY?: number,
    camZ?: number,
    renderDistance?: number,
    overcastStrength?: number,
    blizzardStrength?: number
  ) => void;
  syncSky: (
    camX: number,
    camY: number,
    camZ: number,
    skyScale?: number
  ) => void;
  getWindOccluderMeshes: (playerX: number, playerZ: number, out: THREE.Object3D[]) => void;
  dispose: () => void;
}

function makeChunkRng(cx: number, cz: number): () => number {
  let seed = (Math.imul(cx, 374761393) ^ Math.imul(cz, 668265263) ^ 0x9e3779b9) >>> 0;
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const bladeCount = 6;

  for (let i = 0; i < bladeCount; i++) {
    const a = (i / bladeCount) * Math.PI * 2 + (i % 2) * 0.28;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rx = -sa;
    const rz = ca;

    const baseOff = 0.045;
    const w0 = 0.052;
    const w1 = 0.032;
    const h1 = 0.23 + (i % 2) * 0.05;
    const h2 = 0.44 + (i % 3) * 0.065;
    const bend1 = 0.055;
    const bend2 = 0.19 + (i % 2) * 0.05;

    const cx0 = ca * baseOff;
    const cz0 = sa * baseOff;
    const cx1 = cx0 + ca * bend1;
    const cz1 = cz0 + sa * bend1;
    const cx2 = cx0 + ca * bend2;
    const cz2 = cz0 + sa * bend2;

    // Lower quad (2 triangles)
    const p0x = cx0 - rx * w0, p0z = cz0 - rz * w0;
    const p1x = cx0 + rx * w0, p1z = cz0 + rz * w0;
    const p2x = cx1 - rx * w1, p2z = cz1 - rz * w1;
    const p3x = cx1 + rx * w1, p3z = cz1 + rz * w1;

    const nx = ca * 0.25;
    const ny = 0.94;
    const nz = sa * 0.25;

    // Tri 1: p0, p1, p2
    positions.push(p0x, 0, p0z, p1x, 0, p1z, p2x, h1, p2z);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(0.56, 0.62, 0.44, 0.56, 0.62, 0.44, 0.84, 0.9, 0.72);

    // Tri 2: p1, p3, p2
    positions.push(p1x, 0, p1z, p3x, h1, p3z, p2x, h1, p2z);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(0.56, 0.62, 0.44, 0.84, 0.9, 0.72, 0.84, 0.9, 0.72);

    // Upper curved tip triangle: p2, p3, tip
    positions.push(p2x, h1, p2z, p3x, h1, p3z, cx2, h2, cz2);
    normals.push(nx, ny, nz, nx, ny, nz, ca * 0.45, 0.88, sa * 0.45);
    colors.push(0.84, 0.9, 0.72, 0.84, 0.9, 0.72, 1.0, 1.0, 0.88);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function createFernGeometry(): THREE.BufferGeometry {
  // Compact winter bush under snow with shaded inner stems and frosted outer tips
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (let f = 0; f < 7; f++) {
    const fa = (f / 7) * Math.PI * 2 + (f % 2) * 0.28;
    const ca = Math.cos(fa);
    const sa = Math.sin(fa);
    const len = 0.62 + (f % 2) * 0.14;
    const wid = 0.15;
    const midY = 0.25 + (f % 3) * 0.04;
    const tipY = 0.19;
    const nx = ca * 0.24;
    const ny = 0.95;
    const nz = sa * 0.24;

    const p0x = -wid * sa * 0.55, p0z = wid * ca * 0.55;
    const p1x = wid * sa * 0.55, p1z = -wid * ca * 0.55;
    const p2x = ca * len * 0.54 - wid * 0.45 * sa, p2z = sa * len * 0.54 + wid * 0.45 * ca;
    const p3x = ca * len * 0.54 + wid * 0.45 * sa, p3z = sa * len * 0.54 - wid * 0.45 * ca;
    const tx = ca * len, tz = sa * len;

    positions.push(
      p0x, 0.02, p0z, p1x, 0.02, p1z, p2x, midY, p2z,
      p1x, 0.02, p1z, p3x, midY, p3z, p2x, midY, p2z,
      p2x, midY, p2z, p3x, midY, p3z, tx, tipY, tz
    );
    normals.push(
      0, 1, 0, 0, 1, 0, nx, ny, nz,
      0, 1, 0, nx, ny, nz, nx, ny, nz,
      nx, ny, nz, nx, ny, nz, ca * 0.36, 0.92, sa * 0.36
    );
    // Shaded woody core -> spruce/sage mid -> frost-dusted outer leaf tips
    colors.push(
      0.24, 0.28, 0.22, 0.24, 0.28, 0.22, 0.46, 0.62, 0.48,
      0.24, 0.28, 0.22, 0.46, 0.62, 0.48, 0.46, 0.62, 0.48,
      0.46, 0.62, 0.48, 0.46, 0.62, 0.48, 0.85, 0.91, 0.96
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function createSnowdriftGeo(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.95, 11, 6, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const windSkew = Math.sin(x * 1.9 + z * 1.3) * 0.14;
    x *= 1.42 + windSkew;
    z *= 0.96 - windSkew * 0.5;
    y = Math.max(0, y * 0.28) - 0.04;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  const norm = g.attributes.normal as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color(0xc5d8e8);
  const cCrest = new THREE.Color(0xf0f6fc);
  const cWork = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = Math.max(0, norm.getY(i));
    const h = Math.max(0, Math.min(1, (pos.getY(i) + 0.04) / 0.26));
    cWork.copy(cBase).lerp(cCrest, Math.min(1, ny * 0.55 + h * 0.55));
    cols[i * 3] = cWork.r;
    cols[i * 3 + 1] = cWork.g;
    cols[i * 3 + 2] = cWork.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function createRootClusterGeo(): THREE.BufferGeometry {
  // Cut tree stump with growth rings on top + flared root buttresses at base
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sides = 8;
  const hTop = 0.44;
  const rTop = 0.25;
  const rInner = 0.13;

  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const fl0 = i % 2 === 0 ? 1.38 : 1.08;
    const fl1 = (i + 1) % 2 === 0 ? 1.38 : 1.08;
    const bx0 = Math.cos(a0) * 0.34 * fl0, bz0 = Math.sin(a0) * 0.34 * fl0;
    const bx1 = Math.cos(a1) * 0.34 * fl1, bz1 = Math.sin(a1) * 0.34 * fl1;
    const tx0 = Math.cos(a0) * rTop, tz0 = Math.sin(a0) * rTop;
    const tx1 = Math.cos(a1) * rTop, tz1 = Math.sin(a1) * rTop;
    const ix0 = Math.cos(a0) * rInner, iz0 = Math.sin(a0) * rInner;
    const ix1 = Math.cos(a1) * rInner, iz1 = Math.sin(a1) * rInner;

    const am = (a0 + a1) * 0.5;
    const snx = Math.cos(am), snz = Math.sin(am);

    // Bark side wall (dark root AO -> weathered warm bark edge)
    positions.push(
      bx0, 0, bz0, tx0, hTop, tz0, bx1, 0, bz1,
      bx1, 0, bz1, tx0, hTop, tz0, tx1, hTop, tz1
    );
    for (let k = 0; k < 6; k++) normals.push(snx, 0.22, snz);
    colors.push(
      0.24, 0.17, 0.13, 0.44, 0.33, 0.25, 0.24, 0.17, 0.13,
      0.24, 0.17, 0.13, 0.44, 0.33, 0.25, 0.44, 0.33, 0.25
    );

    // Outer sapwood ring on cut top
    positions.push(
      ix0, hTop, iz0, tx1, hTop, tz1, tx0, hTop, tz0,
      ix0, hTop, iz0, ix1, hTop, iz1, tx1, hTop, tz1
    );
    for (let k = 0; k < 6; k++) normals.push(0, 1, 0);
    colors.push(
      0.68, 0.51, 0.34, 0.78, 0.62, 0.44, 0.78, 0.62, 0.44,
      0.68, 0.51, 0.34, 0.68, 0.51, 0.34, 0.78, 0.62, 0.44
    );

    // Inner darker growth-ring heartwood disc
    positions.push(0, hTop, 0, ix1, hTop, iz1, ix0, hTop, iz0);
    for (let k = 0; k < 3; k++) normals.push(0, 1, 0);
    colors.push(0.46, 0.32, 0.20, 0.58, 0.44, 0.29, 0.58, 0.44, 0.29);

    // Frosted snow cap mound sitting atop the weathered stump
    const snH = hTop + 0.085 + (i % 2) * 0.025;
    const snR = rTop * 0.94;
    const sx0 = Math.cos(a0) * snR, sz0 = Math.sin(a0) * snR;
    const sx1 = Math.cos(a1) * snR, sz1 = Math.sin(a1) * snR;
    positions.push(0, snH, 0, sx1, hTop + 0.015, sz1, sx0, hTop + 0.015, sz0);
    for (let k = 0; k < 3; k++) normals.push(snx * 0.25, 0.96, snz * 0.25);
    colors.push(0.84, 0.89, 0.93, 0.72, 0.79, 0.86, 0.72, 0.79, 0.86);
  }

  // 4 root flare ridges anchors
  for (let s = 0; s < 4; s++) {
    const a = (s / 4) * Math.PI * 2 + 0.3;
    const ca = Math.cos(a), sa = Math.sin(a);
    const rx = -sa, rz = ca;
    const len = 0.78;
    const p0x = ca * 0.2 - rx * 0.1, p0z = sa * 0.2 - rz * 0.1;
    const p1x = ca * 0.2 + rx * 0.1, p1z = sa * 0.2 + rz * 0.1;
    const tipX = ca * len, tipZ = sa * len;
    positions.push(p0x, 0.16, p0z, tipX, -0.02, tipZ, p1x, 0.16, p1z);
    for (let k = 0; k < 3; k++) normals.push(ca * 0.28, 0.94, sa * 0.28);
    colors.push(0.28, 0.20, 0.15, 0.18, 0.13, 0.10, 0.28, 0.20, 0.15);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

interface TerrainChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  terrainGeo: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  normAttr: THREE.BufferAttribute;
  uvAttr: THREE.BufferAttribute;
  colorAttr: THREE.BufferAttribute;
  pathAttr: THREE.BufferAttribute;
  grassInst: THREE.InstancedMesh;
  maxGrassCount: number;
  fernInst: THREE.InstancedMesh;
  maxFernCount: number;
  pebbleInst: THREE.InstancedMesh;
  maxPebbleCount: number;
  needleInst: THREE.InstancedMesh;
  maxNeedleCount: number;
  logInst: THREE.InstancedMesh;
  maxLogCount: number;
  driftInst: THREE.InstancedMesh;
  maxDriftCount: number;
  rootInst: THREE.InstancedMesh;
  maxRootCount: number;
  pineInst: THREE.InstancedMesh;
  maxPineCount: number;
  detailsVisible: boolean;
}

const TERRAIN_SEGS = 24;

const _defaultSunDir = new THREE.Vector3(0.58, 0.54, 0.42).normalize();
const _rayTargetColorDay = new THREE.Color(0xbcd0e0);
const _rayTargetColorDusk = new THREE.Color(0xc98a6b);
const _upAxis = new THREE.Vector3(0, 1, 0);
const _rayQuat = new THREE.Quaternion();
const _envDistParams: RenderDistanceParams = {
  renderDistance: DEFAULT_RENDER_DISTANCE,
  cameraFar: 111,
  skyScale: 1,
  fogNear: 29,
  fogFar: 83,
  fogDensity: 0.0235,
  resourceCullDist: 80,
  structureCullDist: 83,
  detailCullDist: 66,
  chunkLoadRadius: 3,
  chunkUnloadRadius: 4,
};

export function createRichEnvironment(
  textures: ProceduralTextures,
  sharedShaders?: SharedWinterShaderUniforms
): RichEnvironment {
  const group = new THREE.Group();
  const shaders = sharedShaders ?? createSharedWinterShaderUniforms();
  const windUniform = shaders.wind.uTime;
  const sunDirUniform = { value: _defaultSunDir.clone() };
  const nightUniform = { value: 0 };
  const duskUniform = { value: 0 };
  const overcastUniform = { value: 0 };
  const blizzardUniform = { value: 0 };
  const cloudDetailUniform = { value: 1.0 };

  // ---------------------------------------------------------------------------
  // 1. Lightweight Atmospheric Gradient Sky Dome (strictly inside camera.far, zero clipping)
  // ---------------------------------------------------------------------------
  const skyGeo = new THREE.SphereGeometry(SKY_DOME_RADIUS, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: sunDirUniform,
      uTime: windUniform,
      uNightBlend: nightUniform,
      uDuskBlend: duskUniform,
      uOvercast: overcastUniform,
      uBlizzard: blizzardUniform,
      uCloudDetail: cloudDetailUniform,
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uNightBlend;
      uniform float uDuskBlend;
      uniform float uOvercast;
      uniform float uBlizzard;
      uniform float uCloudDetail;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbmLight(vec2 p) {
        float v = 0.62 * noise(p);
        v += 0.38 * noise(p * 2.07 + vec2(17.1, 31.7));
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.15, 1.0);
        float horizon = pow(1.0 - max(h, 0.0), 2.8);

        // Cold blue zenith -> pale cyan mountain haze, with a warm dawn gradient.
        vec3 dayZenith = vec3(0.22, 0.36, 0.53);
        vec3 dayHorizon = vec3(0.62, 0.76, 0.84);
        vec3 skyDay = mix(dayZenith, dayHorizon, horizon);

        // Violet zenith fading into ember-lit dusk at the horizon
        vec3 duskZenith = vec3(0.12, 0.16, 0.27);
        vec3 duskHorizon = vec3(0.66, 0.37, 0.29);
        vec3 skyDusk = mix(duskZenith, duskHorizon, pow(1.0 - max(h, 0.0), 2.3));

        // Deep blue night with a softly illuminated horizon
        vec3 nightZenith = vec3(0.008, 0.018, 0.045);
        vec3 nightHorizon = vec3(0.035, 0.075, 0.13);
        vec3 skyNight = mix(nightZenith, nightHorizon, horizon);

        vec3 sky = mix(skyDay, skyDusk, uDuskBlend);
        sky = mix(sky, skyNight, uNightBlend);

        // Veiled pale winter sun diffused through mountain overcast
        float clearSkyFactor = clamp(1.0 - uOvercast * 0.72 - uBlizzard * 0.95, 0.0, 1.0);
        float sunCos = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunGlow = pow(sunCos, 7.0) * 0.22 + pow(sunCos, 42.0) * 0.26;
        float sunDisc = smoothstep(0.9982, 0.9996, sunCos) * 0.85;
        vec3 sunHue = mix(vec3(0.84, 0.88, 0.92), vec3(0.86, 0.56, 0.38), uDuskBlend);
        sky += sunHue * (sunGlow + sunDisc) * (1.0 - uNightBlend) * clearSkyFactor;

        // Cold pale winter moon at night
        vec3 moonDir = normalize(vec3(-0.45, 0.52, -0.58));
        float moonCos = max(dot(dir, moonDir), 0.0);
        float moonDisc = smoothstep(0.9982, 0.9994, moonCos) * 1.15;
        float moonHalo = pow(moonCos, 20.0) * 0.24;
        sky += vec3(0.54, 0.68, 0.88) * (moonDisc + moonHalo) * uNightBlend * clearSkyFactor;

        // Heavy Carpathian winter cloud deck (disabled on Low for max iGPU FPS)
        if (uCloudDetail > 0.5 && dir.y > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.24);
          float c1 = fbmLight(cloudUv * 1.05 + vec2(uTime * 0.011, uTime * 0.005));
          float density = smoothstep(0.38 - uOvercast * 0.16, 0.78 - uOvercast * 0.12, c1);
          if (uCloudDetail > 1.5) {
            float c2 = noise(cloudUv * 2.5 - vec2(uTime * 0.015, uTime * 0.007));
            density = smoothstep(0.36 - uOvercast * 0.16, 0.76 - uOvercast * 0.12, c1 * 0.72 + c2 * 0.34);
          }
          float fadeHoriz = smoothstep(0.03, 0.24, dir.y);
          float sunEdge = pow(sunCos, 4.0) * clearSkyFactor;

          vec3 cloudLitDay = mix(vec3(0.45, 0.50, 0.56), vec3(0.72, 0.76, 0.80), sunEdge * 0.65 + 0.15);
          vec3 cloudLitDusk = mix(vec3(0.20, 0.18, 0.22), vec3(0.62, 0.42, 0.34), sunEdge * 0.75 + 0.18);
          vec3 cloudLitNight = vec3(0.045, 0.062, 0.09);

          vec3 cloudCol = mix(cloudLitDay, cloudLitDusk, uDuskBlend);
          cloudCol = mix(cloudCol, cloudLitNight, uNightBlend);
          sky = mix(sky, cloudCol, clamp(density * fadeHoriz * (0.68 + uOvercast * 0.28), 0.0, 0.96));
        }

        // Slow, translucent aurora curtains, visible only in clear night sky.
        if (uNightBlend > 0.12 && clearSkyFactor > 0.15 && dir.y > 0.08) {
          float curtainY = 0.28 + sin(dir.x * 5.2 + uTime * 0.09) * 0.075;
          curtainY += sin(dir.z * 8.0 - uTime * 0.06) * 0.025;
          float curtain = exp(-pow((dir.y - curtainY) * 10.0, 2.0));
          float folds = 0.35 + 0.65 * abs(sin(dir.x * 18.0 + sin(dir.z * 7.0) * 2.0 + uTime * 0.08));
          float edgeFade = smoothstep(0.08, 0.2, dir.y) * (1.0 - smoothstep(0.7, 0.96, dir.y));
          sky += vec3(0.08, 0.46, 0.34) * curtain * folds * edgeFade * uNightBlend * clearSkyFactor * 0.62;
        }

        // Faint cold stars peeking through clear night sky
        if (uNightBlend > 0.05 && clearSkyFactor > 0.2 && dir.y > 0.06) {
          vec2 starCell = floor(dir.xz / (dir.y + 0.5) * 140.0);
          float s = hash(starCell);
          if (s > 0.992) {
            float twinkle = 0.65 + 0.35 * sin(uTime * 3.0 + s * 62.0);
            sky += vec3(0.75, 0.84, 0.96) * twinkle * uNightBlend * clearSkyFactor * smoothstep(0.06, 0.35, dir.y) * 0.65;
          }
        }

        // Dense whiteout/slate overcast veil during storms & blizzards
        vec3 stormDay = vec3(0.56, 0.63, 0.70);
        vec3 stormNight = vec3(0.065, 0.105, 0.165);
        vec3 stormCol = mix(stormDay, stormNight, uNightBlend);
        sky = mix(sky, stormCol, clamp(uOvercast * 0.32 + uBlizzard * 0.64, 0.0, 0.92));

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -100;
  group.add(skyMesh);

  // ---------------------------------------------------------------------------
  // 2. Winter Terrain PBR Material (Matte Soft Carpathian Snow, Subtle Packed Trails & Granite)
  // ---------------------------------------------------------------------------
  const cTrampledSnow = new THREE.Color('#97a7b6');
  const cSnowDrift = new THREE.Color('#8da2b5');
  const cSnowPure = new THREE.Color('#d6e2ec');
  const cSnowPine = new THREE.Color('#8298aa');
  const cSlateRock = new THREE.Color('#6a7783');
  const tmp = new THREE.Color();

  const terrainMat = new THREE.MeshStandardMaterial({
    map: textures.terrainMap,
    normalMap: textures.terrainNormalMap,
    normalScale: new THREE.Vector2(1.12, 1.12),
    roughnessMap: textures.terrainRoughnessMap,
    vertexColors: true,
    roughness: 0.97,
    metalness: 0.01,
  });
  terrainMat.customProgramCacheKey = () => 'vatra_terrain_snow_sparkles_hf';
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSparkleLightDir = shaders.sparkle.uSparkleLightDir;
    shader.uniforms.uSparkleStrength = shaders.sparkle.uSparkleStrength;
    shader.uniforms.uSparkleWarmth = shaders.sparkle.uSparkleWarmth;

    shader.vertexShader =
      `attribute float aPath;\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;\nvarying float vPathWeight;\n` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
         vPathWeight = aPath;`
      );

    shader.fragmentShader =
      `uniform vec3 uSparkleLightDir;
       uniform float uSparkleStrength;
       uniform float uSparkleWarmth;
       varying vec3 vWorldPos;
       varying vec3 vWorldNormal;
       varying float vPathWeight;
       float tHash(vec2 p) {
         return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
       }
       vec3 tHash3(vec3 p) {
         p = vec3(
           dot(p, vec3(127.1, 311.7, 74.7)),
           dot(p, vec3(269.5, 183.3, 246.1)),
           dot(p, vec3(113.5, 271.9, 124.6))
         );
         return fract(sin(p) * 43758.5453123);
       }
       float tNoise(vec2 p) {
         vec2 i = floor(p);
         vec2 f = fract(p);
         vec2 u = f * f * (3.0 - 2.0 * f);
         return mix(
           mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
           mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x),
           u.y
         );
       }\n` +
      shader.fragmentShader
        .replace(
          'void main() {',
          `void main() {\n  float _cachedPathPacked = 0.0;\n  float _cachedSnowMask = 1.0;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float macroVar = tNoise(vWorldPos.xz * 0.11) * 0.14 - 0.05;
           float driftShade = tNoise(vWorldPos.xz * 0.28 + vec2(11.3, -4.7));
           float canopyDapple = sin(vWorldPos.x * 0.38 + vWorldPos.z * 0.29) * cos(vWorldPos.z * 0.43 - vWorldPos.x * 0.21);
           diffuseColor.rgb *= (1.0 + macroVar + canopyDapple * 0.038);

           // Cool blue ice shading in snow hollows & bright powdery drifts
           diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.86, 0.92, 1.03), (1.0 - driftShade) * 0.20);

           // Subtle packed-snow winter footpaths (no dark mud blotches)
           float trailGrit = tNoise(vWorldPos.xz * 1.45);
           float pathMask = smoothstep(0.18, 0.82, vPathWeight + (trailGrit - 0.5) * 0.14);
           vec3 packedSnowTrail = mix(vec3(0.60, 0.65, 0.70), vec3(0.50, 0.54, 0.58), trailGrit);
           diffuseColor.rgb = mix(diffuseColor.rgb, packedSnowTrail, pathMask * 0.36);
           _cachedPathPacked = pathMask;

           // Tight natural thawed slate-gravel exclusively inside the campfire stone ring (r < 1.35m)
           float rNoise = (tNoise(vWorldPos.xz * 1.15) - 0.5) * 0.22;
           float dHearth = length(vWorldPos.xz) + rNoise;
           float hearthCore = 1.0 - smoothstep(0.75, 1.38, dHearth);
           vec3 hearthGravel = mix(vec3(0.32, 0.29, 0.27), vec3(0.42, 0.38, 0.35), tNoise(vWorldPos.xz * 1.8));
           diffuseColor.rgb = mix(diffuseColor.rgb, hearthGravel, hearthCore * 0.72);

           // Exposed dark granite rock on steep mountain slopes & outer valley border ridge
           float borderRock = smoothstep(${(WORLD_RADIUS - 2.5).toFixed(1)}, ${(WORLD_RADIUS + 8.5).toFixed(1)}, length(vWorldPos.xz));
           float slopeRock = max(smoothstep(0.89, 0.72, vWorldNormal.y), borderRock * 0.68);
           vec3 graniteTint = vec3(0.32, 0.36, 0.42) * (0.82 + tNoise(vWorldPos.xz * 0.68) * 0.34);
           diffuseColor.rgb = mix(diffuseColor.rgb, graniteTint, slopeRock * 0.84);

           // Submerged glacial silt & frosted shore pebble transition inside winter lake basins
           float submerged = smoothstep(-0.18, -0.58, vWorldPos.y);
           vec3 lakeBedColor = vec3(0.14, 0.25, 0.30) * (0.85 + tNoise(vWorldPos.xz * 1.6) * 0.3);
           diffuseColor.rgb = mix(diffuseColor.rgb, lakeBedColor, submerged * 0.78);

           // Pure snow mask used for world-space micro-crystal sparkles
           _cachedSnowMask = clamp((1.0 - hearthCore) * (1.0 - slopeRock) * (1.0 - pathMask * 0.55) * (1.0 - submerged), 0.0, 1.0);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           roughnessFactor = max(0.88, mix(roughnessFactor, 0.90, _cachedPathPacked));`
        )
        .replace(
          '#include <dithering_fragment>',
          `// World-space snow micro-crystal sparkles (floor(vWorldPos * 45.0), view-dependent glint 2..25m)
           if (_cachedSnowMask > 0.05 && uSparkleStrength > 0.01) {
             float spCamDist = length(cameraPosition - vWorldPos);
             if (spCamDist > 1.8 && spCamDist < 25.5) {
               float spDistFade = smoothstep(2.0, 4.2, spCamDist) * (1.0 - smoothstep(16.5, 25.0, spCamDist));
               vec3 spCell = floor(vWorldPos * 45.0);
               vec3 spRnd = tHash3(spCell);
               vec3 spMicroN = normalize(vWorldNormal + (spRnd * 2.0 - 1.0) * 0.68);
               vec3 spViewDir = normalize(cameraPosition - vWorldPos);
               vec3 spHalf = normalize(spViewDir + normalize(uSparkleLightDir));
               float spSpec = pow(max(dot(spMicroN, spHalf), 0.0), 120.0);
               float spSparkle = spSpec * smoothstep(0.76, 0.99, spRnd.x) * spDistFade * _cachedSnowMask * uSparkleStrength;
               vec3 spCol = mix(vec3(0.76, 0.88, 0.98), vec3(1.0, 0.94, 0.86), uSparkleWarmth);
               gl_FragColor.rgb += spCol * spSparkle * 0.45;
             }
           }
           #include <dithering_fragment>`
        );

    injectHeightFogIntoShader(shader, shaders.heightFog);
  };

  // ---------------------------------------------------------------------------
  // 3. Lightweight Lambert Instanced Foliage & Clean Low-Poly Conifers
  // ---------------------------------------------------------------------------
  const grassGeo = createGrassTuftGeometry();
  const grassMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  grassMat.customProgramCacheKey = () => 'vatra_grass_wind_phase_hf';
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindPhase = shaders.wind.uWindPhase;
    shader.uniforms.uWindDir = shaders.wind.uWindDir;
    shader.uniforms.uWindStrength = shaders.wind.uWindStrength;
    shader.vertexShader =
      `uniform float uWindPhase;\nuniform vec2 uWindDir;\nuniform float uWindStrength;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 instWorld = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float tipFactor = clamp(position.y / 0.52, 0.0, 1.0);
         float pOff = instWorld.x * 0.32 + instWorld.z * 0.25;
         float gust = (sin(uWindPhase * 1.45 + pOff) * 0.7 + sin(uWindPhase * 2.51 + pOff * 1.3) * 0.3) * 0.14;
         float bend = (gust + uWindStrength * 0.18) * tipFactor * tipFactor;
         transformed.x += uWindDir.x * bend;
         transformed.z += uWindDir.y * bend;`
      );
    injectHeightFogIntoShader(shader, shaders.heightFog);
  };

  const fernGeo = createFernGeometry();
  const fernMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  fernMat.customProgramCacheKey = () => 'vatra_fern_wind_hf';
  fernMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniform;
    shader.vertexShader =
      `uniform float uTime;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 fw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float tipF = clamp(length(position.xz) / 0.72, 0.0, 1.0);
         transformed.y += sin(uTime * 1.8 + fw.x * 0.35 + fw.z * 0.3) * 0.065 * tipF;
         transformed.x += cos(uTime * 1.5 + fw.z * 0.38) * 0.055 * tipF;`
      );
    injectHeightFogIntoShader(shader, shaders.heightFog);
  };

  const pebbleGeo = createGraniteClusterGeo(4.2, 2);
  pebbleGeo.scale(0.20, 0.20, 0.20);
  const pebbleMat = new THREE.MeshStandardMaterial({
    map: textures.stoneMap,
    roughnessMap: textures.stoneRoughnessMap,
    roughness: 0.95,
    metalness: 0.03,
    envMapIntensity: 0.28,
    color: 0xc2ccd6,
    vertexColors: true,
    flatShading: true,
  });
  applySnowCapShader(pebbleMat, 0.56, 0.85, 0.72, 'vatra_env_pebble_snow', shaders.heightFog);

  const fallenLogGeo = new THREE.CylinderGeometry(0.14, 0.21, 2.55, 7, 3);
  fallenLogGeo.rotateZ(Math.PI / 2);
  {
    const flPos = fallenLogGeo.attributes.position as THREE.BufferAttribute;
    const flNorm = fallenLogGeo.attributes.normal as THREE.BufferAttribute;
    const flCols = new Float32Array(flPos.count * 3);
    const cBark = new THREE.Color(0xb2967e);
    const cSnow = new THREE.Color(0xf2f7fc);
    const cWork = new THREE.Color();
    for (let i = 0; i < flPos.count; i++) {
      const ny = flNorm.getY(i);
      const snowMix = Math.max(0, Math.min(1, (ny - 0.34) * 1.85));
      cWork.copy(cBark).lerp(cSnow, snowMix * 0.92);
      flCols[i * 3] = cWork.r;
      flCols[i * 3 + 1] = cWork.g;
      flCols[i * 3 + 2] = cWork.b;
    }
    fallenLogGeo.setAttribute('color', new THREE.BufferAttribute(flCols, 3));
  }
  const fallenLogMat = new THREE.MeshLambertMaterial({
    map: textures.barkMap,
    vertexColors: true,
    flatShading: true,
  });
  applyHeightFogToMaterial(fallenLogMat, shaders.heightFog, 'vatra_env_log_hf');

  const signPoleGeo = new THREE.CylinderGeometry(0.075, 0.11, 2.1, 8);
  const signBoardGeo = new THREE.BoxGeometry(1.05, 0.28, 0.12);
  const signSnowGeo = new THREE.BoxGeometry(1.08, 0.075, 0.15);
  const signWoodMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    color: 0x73563d,
    roughness: 0.94,
  });
  applyHeightFogToMaterial(signWoodMat, shaders.heightFog, 'vatra_env_signwood_hf');
  const signSnowMat = new THREE.MeshStandardMaterial({
    color: 0xe7f0f7,
    roughness: 0.98,
  });
  applyHeightFogToMaterial(signSnowMat, shaders.heightFog, 'vatra_env_signsnow_hf');
  for (let i = 0; i < 6; i++) {
    const signRng = makeChunkRng(i * 7 + 4, i * -5 - 3);
    let wx = 0;
    let wz = 0;
    let foundSignPosition = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      const angle = signRng() * Math.PI * 2;
      const radius = 30 + signRng() * 15;
      const candidateX = Math.cos(angle) * radius;
      const candidateZ = Math.sin(angle) * radius;
      if (isInsideWater(candidateX, candidateZ) || isInsideStructureExclusion(candidateX, candidateZ)) continue;
      wx = candidateX;
      wz = candidateZ;
      foundSignPosition = true;
      break;
    }
    if (!foundSignPosition) {
      const angle = (i / 6) * Math.PI * 2;
      wx = Math.cos(angle) * 40;
      wz = Math.sin(angle) * 40;
    }

    const sign = new THREE.Group();
    const pole = new THREE.Mesh(signPoleGeo, signWoodMat);
    pole.position.y = 1.05;
    const board = new THREE.Mesh(signBoardGeo, signWoodMat);
    board.position.y = 1.58;
    const snowCap = new THREE.Mesh(signSnowGeo, signSnowMat);
    snowCap.position.set(0, 1.75, 0);
    sign.add(pole, board, snowCap);
    sign.position.set(wx, groundHeightAt(wx, wz), wz);
    sign.rotation.y = signRng() * Math.PI * 2;
    sign.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) {
        (object as THREE.Mesh).castShadow = false;
        (object as THREE.Mesh).receiveShadow = false;
      }
    });
    group.add(sign);
  }

  const needleGeo = new THREE.BoxGeometry(0.24, 0.016, 0.038);
  const needleMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
  });
  applyHeightFogToMaterial(needleMat, shaders.heightFog, 'vatra_env_needle_hf');

  // Tall organic asymmetrical Carpathian winter spruces (base ~9.5m; scaled 0.78..1.52 -> 7.4..14.4m)
  const pineGeo = createMergedPineTreeGeo(1.0);
  const pineMat = createMergedPineTreeMat(textures, shaders.wind, 0.24, shaders.heightFog);

  // ---------------------------------------------------------------------------
  // 4. Subtle Veiled Winter Light Shafts
  // ---------------------------------------------------------------------------
  const rayUniform = { value: 0.06 };
  const rayColorUniform = { value: new THREE.Color(0xbcd0e0) };
  const godRayGeo = new THREE.CylinderGeometry(0.9, 4.9, 32, 12, 1, true);
  const godRayMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: rayUniform,
      uColor: rayColorUniform,
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewPos))), 2.1);
        float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.62, vUv.y);
        float alpha = edgeFade * verticalFade * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const godRaysGroup = new THREE.Group();
  const rayOffsets = [
    [-11, 10, -9],
    [9, 10, -13],
    [15, 10, 4],
    [-14, 10, 8],
    [3, 10, 14],
  ];
  const rayMeshes: THREE.Mesh[] = [];
  _rayQuat.setFromUnitVectors(_upAxis, _defaultSunDir);
  rayOffsets.forEach(([rx, ry, rz]) => {
    const ray = new THREE.Mesh(godRayGeo, godRayMat);
    ray.position.set(rx, ry, rz);
    ray.quaternion.copy(_rayQuat);
    rayMeshes.push(ray);
    godRaysGroup.add(ray);
  });
  group.add(godRaysGroup);

  const driftGeo = createSnowdriftGeo();
  const driftMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  applyHeightFogToMaterial(driftMat, shaders.heightFog, 'vatra_env_drift_hf');

  const rootGeo = createRootClusterGeo();
  const rootMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
  });
  applyHeightFogToMaterial(rootMat, shaders.heightFog, 'vatra_env_root_hf');

  // ---------------------------------------------------------------------------
  // 5. Natural Atmospheric Valley Perimeter (Granite Ridge & Dense Dark Forest Wall)
  // ---------------------------------------------------------------------------
  const borderRockGeo = createGraniteClusterGeo(13.7, 3);
  borderRockGeo.scale(2.55, 2.85, 2.30);
  const borderRockMat = new THREE.MeshStandardMaterial({
    map: textures.stoneMap,
    roughnessMap: textures.stoneRoughnessMap,
    roughness: 0.96,
    metalness: 0.03,
    envMapIntensity: 0.28,
    color: 0xaab6c2,
    vertexColors: true,
    flatShading: true,
  });
  applySnowCapShader(borderRockMat, 0.50, 0.80, 0.84, 'vatra_env_borderrock_snow', shaders.heightFog);

  const BORDER_ROCK_COUNT = 56;
  const BORDER_PINE_COUNT = 96;
  const borderRockInst = new THREE.InstancedMesh(borderRockGeo, borderRockMat, BORDER_ROCK_COUNT);
  const borderPineInst = new THREE.InstancedMesh(pineGeo, pineMat, BORDER_PINE_COUNT);
  borderRockInst.castShadow = false;
  borderRockInst.receiveShadow = false;
  borderPineInst.castShadow = false;
  borderPineInst.receiveShadow = false;
  borderRockInst.frustumCulled = false;
  borderPineInst.frustumCulled = false;

  {
    const bRng = makeChunkRng(77, -53);
    const bDummy = new THREE.Object3D();
    const bTint = new THREE.Color();

    for (let i = 0; i < BORDER_ROCK_COUNT; i++) {
      const a = (i / BORDER_ROCK_COUNT) * Math.PI * 2 + (bRng() - 0.5) * 0.08;
      const r = WORLD_RADIUS + 0.6 + bRng() * 8.2;
      const wx = Math.cos(a) * r;
      const wz = Math.sin(a) * r;
      bDummy.position.set(wx, groundHeightAt(wx, wz) - 0.65, wz);
      bDummy.rotation.set((bRng() - 0.5) * 0.35, bRng() * Math.PI * 2, (bRng() - 0.5) * 0.35);
      const sx = 1.0 + bRng() * 1.15;
      const sy = 1.05 + bRng() * 1.45;
      const sz = 1.0 + bRng() * 1.15;
      bDummy.scale.set(sx, sy, sz);
      bDummy.updateMatrix();
      borderRockInst.setMatrixAt(i, bDummy.matrix);
    }
    borderRockInst.instanceMatrix.needsUpdate = true;
    borderRockInst.computeBoundingSphere();

    for (let i = 0; i < BORDER_PINE_COUNT; i++) {
      const a = (i / BORDER_PINE_COUNT) * Math.PI * 2 + (bRng() - 0.5) * 0.06;
      const r = WORLD_RADIUS + 0.8 + (i % 2) * 3.8 + bRng() * 6.5;
      const wx = Math.cos(a) * r;
      const wz = Math.sin(a) * r;
      bDummy.position.set(wx, groundHeightAt(wx, wz) - 0.25, wz);
      bDummy.rotation.set((bRng() - 0.5) * 0.1, bRng() * Math.PI * 2, (bRng() - 0.5) * 0.1);
      const s = 0.92 + bRng() * 0.64;
      bDummy.scale.set(s * (0.86 + bRng() * 0.2), s * (0.96 + bRng() * 0.22), s * (0.86 + bRng() * 0.2));
      bDummy.updateMatrix();
      borderPineInst.setMatrixAt(i, bDummy.matrix);
      bTint.setHSL(0.41 + (bRng() - 0.5) * 0.05, 0.10 + bRng() * 0.12, 0.80 + bRng() * 0.18);
      borderPineInst.setColorAt(i, bTint);
    }
    borderPineInst.instanceMatrix.needsUpdate = true;
    if (borderPineInst.instanceColor) borderPineInst.instanceColor.needsUpdate = true;
    borderPineInst.computeBoundingSphere();
  }
  borderRockInst.matrixAutoUpdate = false;
  borderRockInst.updateMatrix();
  borderPineInst.matrixAutoUpdate = false;
  borderPineInst.updateMatrix();
  group.add(borderRockInst, borderPineInst);

  // ---------------------------------------------------------------------------
  // 4b. Lightweight Winter Water Bodies (1 PlaneGeometry per lake + Instanced Ice Floes)
  // ---------------------------------------------------------------------------
  const waterGroup = new THREE.Group();
  const waterGeos: THREE.BufferGeometry[] = [];
  const waterMats: THREE.ShaderMaterial[] = [];

  for (let li = 0; li < WATER_BODIES.length; li++) {
    const lake = WATER_BODIES[li];
    const lakeGeo = new THREE.PlaneGeometry(lake.rx * 2.38, lake.rz * 2.38, 1, 1);
    lakeGeo.rotateX(-Math.PI / 2);
    waterGeos.push(lakeGeo);

    const lakeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: windUniform,
        uNightBlend: nightUniform,
        uDuskBlend: duskUniform,
        uSeedX: { value: lake.x },
        uSeedZ: { value: lake.z },
        uRadii: { value: new THREE.Vector2(lake.rx, lake.rz) },
      },
      vertexShader: `
        varying vec2 vLocalPos;
        varying vec3 vWorldPos;
        void main() {
          vLocalPos = position.xz;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uNightBlend;
        uniform float uDuskBlend;
        uniform float uSeedX;
        uniform float uSeedZ;
        uniform vec2 uRadii;
        varying vec2 vLocalPos;
        varying vec3 vWorldPos;

        float wHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float wNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
            mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec2 n = vLocalPos / uRadii;
          float ang = atan(n.y, n.x);
          float wobble = 1.0 + 0.09 * sin(ang * 3.0 + uSeedX) + 0.05 * cos(ang * 5.0 - uSeedZ);
          float nd = length(n) / wobble;
          if (nd > 1.03) discard;

          // Animated lightweight glacier ripples (2 octave moving noise)
          vec2 uv1 = vWorldPos.xz * 0.42 + vec2(uTime * 0.22, -uTime * 0.16);
          vec2 uv2 = vWorldPos.xz * 0.85 - vec2(uTime * 0.18, uTime * 0.25);
          float r1 = wNoise(uv1);
          float r2 = wNoise(uv2);
          float ripple = (r1 * 0.6 + r2 * 0.4);
          float shimmer = smoothstep(0.66, 0.90, ripple);

          // Deep glacier-turquoise interior -> shallow arctic cyan -> frosted shoreline ice rim
          vec3 deepDay = vec3(0.07, 0.26, 0.36);
          vec3 shallowDay = vec3(0.24, 0.56, 0.68);
          vec3 deepNight = vec3(0.03, 0.10, 0.17);
          vec3 shallowNight = vec3(0.11, 0.25, 0.36);
          vec3 deepCol = mix(deepDay, deepNight, uNightBlend);
          vec3 shallowCol = mix(shallowDay, shallowNight, uNightBlend);
          shallowCol = mix(shallowCol, vec3(0.36, 0.42, 0.52), uDuskBlend * 0.35);

          float depthT = smoothstep(0.95, 0.22, nd);
          vec3 waterCol = mix(shallowCol, deepCol, depthT);

          // Soft sky/ice specular highlight on wave crests
          vec3 specCol = mix(vec3(0.76, 0.92, 0.98), vec3(0.36, 0.54, 0.72), uNightBlend);
          waterCol += specCol * shimmer * 0.24;

          // Bright frosted ice & foam edge along the shoreline
          float iceRim = smoothstep(0.78, 0.96, nd + (r2 - 0.5) * 0.07);
          vec3 rimCol = mix(vec3(0.84, 0.94, 0.99), vec3(0.45, 0.60, 0.76), uNightBlend);
          waterCol = mix(waterCol, rimCol, iceRim * 0.82);

          float edgeAlpha = 1.0 - smoothstep(0.96, 1.03, nd);
          float alpha = mix(0.78, 0.92, depthT) * edgeAlpha;
          alpha = max(alpha, iceRim * edgeAlpha * 0.94);

          gl_FragColor = vec4(waterCol, alpha);
        }
      `,
    });
    waterMats.push(lakeMat);

    const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
    lakeMesh.position.set(lake.x, lake.waterY, lake.z);
    lakeMesh.rotation.y = lake.rot;
    lakeMesh.renderOrder = 2;
    lakeMesh.matrixAutoUpdate = false;
    lakeMesh.updateMatrix();
    waterGroup.add(lakeMesh);
  }

  // Shared 1-draw-call InstancedMesh of floating low-poly ice floes (крижини)
  const floeGeo = new THREE.CylinderGeometry(0.95, 1.08, 0.16, 6);
  const floeMat = new THREE.MeshLambertMaterial({
    color: 0xdff2ff,
    flatShading: true,
  });
  floeMat.customProgramCacheKey = () => 'vatra_floe_bob_hf';
  floeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniform;
    shader.vertexShader =
      `uniform float uTime;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 fw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         transformed.y += sin(uTime * 1.4 + fw.x * 0.7 + fw.z * 0.5) * 0.032;`
      );
    injectHeightFogIntoShader(shader, shaders.heightFog);
  };
  const FLOE_COUNT = 18;
  const floeInst = new THREE.InstancedMesh(floeGeo, floeMat, FLOE_COUNT);
  floeInst.castShadow = false;
  floeInst.receiveShadow = true;
  {
    const fRng = makeChunkRng(119, 37);
    const fDummy = new THREE.Object3D();
    const fTint = new THREE.Color();
    let fIdx = 0;
    for (let li = 0; li < WATER_BODIES.length; li++) {
      const lake = WATER_BODIES[li];
      const perLake = li === 0 ? 10 : 8;
      for (let j = 0; j < perLake && fIdx < FLOE_COUNT; j++) {
        const ang = (j / perLake) * Math.PI * 2 + fRng() * 0.5;
        const rad = 0.25 + fRng() * 0.55;
        const lx = Math.cos(ang) * lake.rx * rad;
        const lz = Math.sin(ang) * lake.rz * rad;
        const c = Math.cos(lake.rot);
        const s = Math.sin(lake.rot);
        const wx = lake.x + lx * c - lz * s;
        const wz = lake.z + lx * s + lz * c;
        fDummy.position.set(wx, lake.waterY + 0.01, wz);
        fDummy.rotation.set(0, fRng() * Math.PI * 2, 0);
        const sx = 0.65 + fRng() * 0.95;
        const sz = 0.55 + fRng() * 0.85;
        fDummy.scale.set(sx, 0.8 + fRng() * 0.45, sz);
        fDummy.updateMatrix();
        floeInst.setMatrixAt(fIdx, fDummy.matrix);
        const shade = 0.88 + fRng() * 0.12;
        fTint.setRGB(shade * 0.9, shade * 0.96, shade);
        floeInst.setColorAt(fIdx, fTint);
        fIdx++;
      }
    }
    floeInst.count = fIdx;
    floeInst.instanceMatrix.needsUpdate = true;
    if (floeInst.instanceColor) floeInst.instanceColor.needsUpdate = true;
    floeInst.computeBoundingSphere();
    floeInst.matrixAutoUpdate = false;
    floeInst.updateMatrix();
  }
  waterGroup.add(floeInst);
  waterGroup.matrixAutoUpdate = false;
  waterGroup.updateMatrix();
  group.add(waterGroup);

  const chunks = new Map<string, TerrainChunk>();
  const chunkPool: TerrainChunk[] = [];
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  let currentQuality: GraphicsQuality = 'high';
  const missingChunks: Array<{ cx: number; cz: number; dist: number }> = [];

  // Strict instance caps per chunk for compact iGPU VRAM footprint
  const CAP_GRASS = 64;
  const CAP_FERNS = 14;
  const CAP_PEBBLES = 16;
  const CAP_NEEDLES = 18;
  const CAP_LOGS = 3;
  const CAP_DRIFTS = 8;
  const CAP_ROOTS = 5;
  const CAP_PINES = 10;

  const baseTerrainTemplate = new THREE.PlaneGeometry(
    CHUNK_SIZE,
    CHUNK_SIZE,
    TERRAIN_SEGS,
    TERRAIN_SEGS
  );
  baseTerrainTemplate.rotateX(-Math.PI / 2);
  const basePosAttr = baseTerrainTemplate.attributes.position as THREE.BufferAttribute;
  const TERRAIN_VERT_COUNT = basePosAttr.count;
  const baseLocalX = new Float32Array(TERRAIN_VERT_COUNT);
  const baseLocalZ = new Float32Array(TERRAIN_VERT_COUNT);
  for (let i = 0; i < TERRAIN_VERT_COUNT; i++) {
    baseLocalX[i] = basePosAttr.getX(i);
    baseLocalZ[i] = basePosAttr.getZ(i);
  }
  const baseIndex = baseTerrainTemplate.getIndex();
  const sharedTerrainIndex = baseIndex ? baseIndex.clone() : null;
  // Dispose duplicate PlaneGeometry CPU attributes immediately after extracting grid offsets & index
  baseTerrainTemplate.dispose();

  const createChunkSlot = (): TerrainChunk => {
    const chunkGroup = new THREE.Group();
    const terrainGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(new Float32Array(TERRAIN_VERT_COUNT * 3), 3);
    const normAttr = new THREE.BufferAttribute(new Float32Array(TERRAIN_VERT_COUNT * 3), 3);
    const uvAttr = new THREE.BufferAttribute(new Float32Array(TERRAIN_VERT_COUNT * 2), 2);
    const colorAttr = new THREE.BufferAttribute(new Float32Array(TERRAIN_VERT_COUNT * 3), 3);
    const pathAttr = new THREE.BufferAttribute(new Float32Array(TERRAIN_VERT_COUNT), 1);
    terrainGeo.setAttribute('position', posAttr);
    terrainGeo.setAttribute('normal', normAttr);
    terrainGeo.setAttribute('uv', uvAttr);
    terrainGeo.setAttribute('color', colorAttr);
    terrainGeo.setAttribute('aPath', pathAttr);
    if (sharedTerrainIndex) {
      terrainGeo.setIndex(sharedTerrainIndex);
    }

    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.matrixAutoUpdate = false;
    terrainMesh.updateMatrix();
    chunkGroup.add(terrainMesh);

    const createPooledInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      cap: number,
      withColor: boolean,
      receiveShadow = false,
      castShadow = false
    ) => {
      const inst = new THREE.InstancedMesh(geo, mat, cap);
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      if (withColor) {
        tint.setRGB(1, 1, 1);
        inst.setColorAt(0, tint);
      }
      inst.count = 0;
      inst.visible = false;
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      chunkGroup.add(inst);
      return inst;
    };

    const grassInst = createPooledInst(grassGeo, grassMat, CAP_GRASS, true, true, false);
    const fernInst = createPooledInst(fernGeo, fernMat, CAP_FERNS, true, true, false);
    const pebbleInst = createPooledInst(pebbleGeo, pebbleMat, CAP_PEBBLES, true, true, false);
    const needleInst = createPooledInst(needleGeo, needleMat, CAP_NEEDLES, true, false, false);
    const logInst = createPooledInst(fallenLogGeo, fallenLogMat, CAP_LOGS, true, true, true);
    const driftInst = createPooledInst(driftGeo, driftMat, CAP_DRIFTS, true, true, false);
    const rootInst = createPooledInst(rootGeo, rootMat, CAP_ROOTS, false, true, true);
    const pineInst = createPooledInst(pineGeo, pineMat, CAP_PINES, true, false, true);
    chunkGroup.matrixAutoUpdate = false;
    chunkGroup.updateMatrix();

    return {
      key: '',
      cx: 0,
      cz: 0,
      group: chunkGroup,
      terrainMesh,
      terrainGeo,
      posAttr,
      normAttr,
      uvAttr,
      colorAttr,
      pathAttr,
      grassInst,
      maxGrassCount: 0,
      fernInst,
      maxFernCount: 0,
      pebbleInst,
      maxPebbleCount: 0,
      needleInst,
      maxNeedleCount: 0,
      logInst,
      maxLogCount: 0,
      driftInst,
      maxDriftCount: 0,
      rootInst,
      maxRootCount: 0,
      pineInst,
      maxPineCount: 0,
      detailsVisible: true,
    };
  };

  // Pre-warm minimal spare chunk slots (grows lazily up to compact map cap to save RAM on iGPU)
  for (let i = 0; i < 4; i++) {
    chunkPool.push(createChunkSlot());
  }

  const applyChunkQuality = (ch: TerrainChunk, q: GraphicsQuality) => {
    const grassScale = q === 'low' ? 0.25 : q === 'medium' ? 0.65 : 1.0;
    const fernScale = q === 'low' ? 0.25 : q === 'medium' ? 0.62 : 1.0;
    const pebbleScale = q === 'low' ? 0.45 : 1.0;
    const needleScale = q === 'low' ? 0.45 : 1.0;
    const driftScale = q === 'low' ? 0.35 : q === 'medium' ? 0.7 : 1.0;
    const pineScale = q === 'low' ? 0.58 : q === 'medium' ? 0.85 : 1.0;
    const showDet = ch.detailsVisible;

    ch.grassInst.count = Math.floor(ch.maxGrassCount * grassScale);
    ch.grassInst.visible = showDet && ch.grassInst.count > 0;

    ch.fernInst.count = Math.floor(ch.maxFernCount * fernScale);
    ch.fernInst.visible = showDet && ch.fernInst.count > 0;

    ch.pebbleInst.count = Math.floor(ch.maxPebbleCount * pebbleScale);
    ch.pebbleInst.visible = showDet && ch.pebbleInst.count > 0;

    ch.needleInst.count = Math.floor(ch.maxNeedleCount * needleScale);
    ch.needleInst.visible = showDet && ch.needleInst.count > 0;

    ch.logInst.count = ch.maxLogCount;
    ch.logInst.visible = showDet && ch.maxLogCount > 0;

    ch.driftInst.count = Math.floor(ch.maxDriftCount * driftScale);
    ch.driftInst.visible = showDet && ch.driftInst.count > 0;

    ch.rootInst.count = q === 'low' ? Math.floor(ch.maxRootCount * 0.4) : ch.maxRootCount;
    ch.rootInst.visible = showDet && ch.rootInst.count > 0;

    const pc = Math.floor(ch.maxPineCount * pineScale);
    ch.pineInst.count = pc;
    ch.pineInst.visible = pc > 0;
    ch.pineInst.castShadow = q !== 'low';
    ch.pineInst.receiveShadow = false;
    ch.logInst.castShadow = q !== 'low';
    ch.rootInst.castShadow = q !== 'low';
  };

  const buildChunk = (cx: number, cz: number): TerrainChunk => {
    const key = `${cx},${cz}`;
    const chunk = chunkPool.pop() ?? createChunkSlot();
    chunk.key = key;
    chunk.cx = cx;
    chunk.cz = cz;

    const originX = cx * CHUNK_SIZE;
    const originZ = cz * CHUNK_SIZE;
    const rng = makeChunkRng(cx, cz);
    const biome = chunkBiome(cx, cz);

    // 1. Seamless Chunk Terrain Tile (World-space UVs, path attribute & analytical normals)
    const { terrainGeo, posAttr, normAttr, uvAttr, colorAttr, pathAttr } = chunk;
    const colors = colorAttr.array as Float32Array;
    const eps = 0.35;

    for (let i = 0; i < TERRAIN_VERT_COUNT; i++) {
      const wx = originX + baseLocalX[i];
      const wz = originZ + baseLocalZ[i];
      const wy = groundHeightAt(wx, wz);
      posAttr.setXYZ(i, wx, wy, wz);
      uvAttr.setXY(i, wx / 7, wz / 7);

      // Analytical normal across chunk seams
      const hL = groundHeightAt(wx - eps, wz);
      const hR = groundHeightAt(wx + eps, wz);
      const hD = groundHeightAt(wx, wz - eps);
      const hU = groundHeightAt(wx, wz + eps);
      const nx = hL - hR;
      const ny = 2 * eps;
      const nz = hD - hU;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      normAttr.setXYZ(i, nx * invLen, ny * invLen, nz * invLen);

      const b = biomeAt(wx, wz);
      const n = fbm2(wx * 0.08 + 10, wz * 0.08 + 10);
      const patch = fbm2(wx * 0.21 - 4, wz * 0.21 + 7);
      const dist = Math.hypot(wx, wz);

      tmp.copy(cSnowDrift).lerp(cSnowPure, 0.35 + n * 0.58);
      if (patch > 0.54) {
        tmp.lerp(cSnowPine, (patch - 0.54) * 1.1);
      }

      if (b === 'rocky_highland') {
        tmp.lerp(cSlateRock, 0.22 + n * 0.14);
      }

      const pathW = pathWeightAt(wx, wz);
      pathAttr.setX(i, pathW);
      if (pathW > 0.04 && dist > 3.2) {
        tmp.lerp(cTrampledSnow, Math.min(0.42, pathW * 0.42));
      }

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    pathAttr.needsUpdate = true;
    terrainGeo.computeBoundingSphere();

    const half = CHUNK_SIZE * 0.48;
    const maxPropRadius = WORLD_RADIUS + 1.2;

    // 2. Per-Chunk Frosted Winter Grass & Snow-Dusted Tufts (InstancedMesh, no shadows)
    const {
      grassInst,
      fernInst,
      pebbleInst,
      needleInst,
      logInst,
      driftInst,
      rootInst,
      pineInst,
    } = chunk;
    const maxGrass = Math.min(CAP_GRASS, biome === 'rocky_highland' ? 30 : biome === 'clearing' ? 64 : 52);
    let gCount = 0;
    for (let i = 0; i < maxGrass * 2 && gCount < maxGrass; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      const d = Math.hypot(wx, wz);
      if (
        d < 4.5 ||
        d > maxPropRadius ||
        pathWeightAt(wx, wz) > 0.36 ||
        isInsideWater(wx, wz, 0.9) ||
        isInsideStructureExclusion(wx, wz, -3.0)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz), wz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      const s = 0.72 + rng() * 0.72;
      dummy.scale.set(s, s * (0.8 + rng() * 0.45), s);
      dummy.updateMatrix();
      grassInst.setMatrixAt(gCount, dummy.matrix);
      // Frost-bleached winter straw, sage pine needles & snow-dusted blades
      tint.setHSL(0.14 + rng() * 0.34, 0.14 + rng() * 0.14, 0.56 + rng() * 0.22);
      grassInst.setColorAt(gCount, tint);
      gCount++;
    }
    grassInst.count = gCount;
    if (gCount > 0) {
      grassInst.instanceMatrix.needsUpdate = true;
      if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
      grassInst.computeBoundingSphere();
    }

    // 3. Per-Chunk Frost-Dusted Small Winter Bushes
    const maxFerns = Math.min(CAP_FERNS, biome === 'rocky_highland' ? 6 : 14);
    let fCount = 0;
    for (let i = 0; i < maxFerns * 2 && fCount < maxFerns; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      const d = Math.hypot(wx, wz);
      if (
        d < 5.5 ||
        d > maxPropRadius ||
        pathWeightAt(wx, wz) > 0.25 ||
        isInsideStructureExclusion(wx, wz) ||
        isInsideWater(wx, wz, 1.2)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz), wz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.setScalar(0.75 + rng() * 0.65);
      dummy.updateMatrix();
      fernInst.setMatrixAt(fCount, dummy.matrix);
      tint.setHSL(0.39 + (rng() - 0.5) * 0.07, 0.22, 0.72 + rng() * 0.22);
      fernInst.setColorAt(fCount, tint);
      fCount++;
    }
    fernInst.count = fCount;
    if (fCount > 0) {
      fernInst.instanceMatrix.needsUpdate = true;
      if (fernInst.instanceColor) fernInst.instanceColor.needsUpdate = true;
      fernInst.computeBoundingSphere();
    }

    // 4. Per-Chunk Pebbles & Frosted Slate Stones
    const maxPebbles = Math.min(CAP_PEBBLES, biome === 'rocky_highland' || biome === 'meadow_ruins' ? 16 : 10);
    let pebCount = 0;
    for (let i = 0; i < maxPebbles; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      if (
        Math.hypot(wx, wz) > maxPropRadius ||
        isInsideStructureExclusion(wx, wz) ||
        isInsideWater(wx, wz, 0.6)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz) + 0.02, wz);
      dummy.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      dummy.scale.set(0.7 + rng() * 0.95, 0.45 + rng() * 0.4, 0.7 + rng() * 0.95);
      dummy.updateMatrix();
      pebbleInst.setMatrixAt(pebCount, dummy.matrix);
      const shade = 0.72 + rng() * 0.26;
      tint.setRGB(shade * 0.96, shade, shade * 1.06);
      pebbleInst.setColorAt(pebCount, tint);
      pebCount++;
    }
    pebbleInst.count = pebCount;
    if (pebCount > 0) {
      pebbleInst.instanceMatrix.needsUpdate = true;
      if (pebbleInst.instanceColor) pebbleInst.instanceColor.needsUpdate = true;
      pebbleInst.computeBoundingSphere();
    }

    // 5. Dry Winter Twigs & Fallen Branches Near Trees and Trails
    const maxNeedles = Math.min(CAP_NEEDLES, biome === 'pine_forest' ? 18 : 12);
    let nCount = 0;
    for (let i = 0; i < maxNeedles; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      if (
        Math.hypot(wx, wz) > maxPropRadius ||
        isInsideStructureExclusion(wx, wz, -2.5) ||
        isInsideWater(wx, wz, 1.0)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz) + 0.02, wz);
      dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
      dummy.scale.set(0.8 + rng() * 1.4, 1.2, 0.9 + rng() * 0.9);
      dummy.updateMatrix();
      needleInst.setMatrixAt(nCount, dummy.matrix);
      tint.setHSL(0.07 + (rng() - 0.5) * 0.02, 0.34, 0.22 + rng() * 0.1);
      needleInst.setColorAt(nCount, tint);
      nCount++;
    }
    needleInst.count = nCount;
    if (nCount > 0) {
      needleInst.instanceMatrix.needsUpdate = true;
      if (needleInst.instanceColor) needleInst.instanceColor.needsUpdate = true;
      needleInst.computeBoundingSphere();
    }

    // 6. Fallen Snow-Dusted Timber Logs
    const maxLogs = Math.min(
      CAP_LOGS,
      biome === 'pine_forest' ? 4 : biome === 'clearing' || biome === 'meadow_ruins' ? 3 : 2
    );
    let lCount = 0;
    for (let i = 0; i < maxLogs * 2 && lCount < maxLogs; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      const d = Math.hypot(wx, wz);
      if (
        d < 8.5 ||
        d > maxPropRadius - 1.5 ||
        pathWeightAt(wx, wz) > 0.3 ||
        isInsideStructureExclusion(wx, wz) ||
        isInsideWater(wx, wz, 1.8)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz) + 0.08, wz);
      dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.06);
      const ls = 0.8 + rng() * 0.52;
      dummy.scale.set(ls, ls * 0.88, ls * 0.92);
      dummy.updateMatrix();
      logInst.setMatrixAt(lCount, dummy.matrix);
      const bShade = 0.86 + rng() * 0.18;
      tint.setRGB(bShade * 0.97, bShade * 0.99, bShade * 1.02);
      logInst.setColorAt(lCount, tint);
      lCount++;
    }
    logInst.count = lCount;
    if (lCount > 0) {
      logInst.instanceMatrix.needsUpdate = true;
      if (logInst.instanceColor) logInst.instanceColor.needsUpdate = true;
      logInst.computeBoundingSphere();
    }

    // 7. Wind-Sculpted Snowdrifts / Кучугури
    const maxDrifts = Math.min(CAP_DRIFTS, biome === 'clearing' ? 5 : 8);
    let dCount = 0;
    for (let i = 0; i < maxDrifts * 2 && dCount < maxDrifts; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      const d = Math.hypot(wx, wz);
      if (
        d < 9.0 ||
        d > maxPropRadius - 1.0 ||
        pathWeightAt(wx, wz) > 0.22 ||
        isInsideStructureExclusion(wx, wz) ||
        isInsideWater(wx, wz, 1.8)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz) - 0.04, wz);
      dummy.rotation.set(0, 0.55 + (rng() - 0.5) * 0.45, 0);
      const ds = 0.82 + rng() * 0.85;
      dummy.scale.set(ds * (1.0 + rng() * 0.25), ds * (0.75 + rng() * 0.35), ds);
      dummy.updateMatrix();
      driftInst.setMatrixAt(dCount, dummy.matrix);
      const shade = 0.88 + rng() * 0.12;
      tint.setRGB(shade * 0.95, shade * 0.98, shade * 1.03);
      driftInst.setColorAt(dCount, tint);
      dCount++;
    }
    driftInst.count = dCount;
    if (dCount > 0) {
      driftInst.instanceMatrix.needsUpdate = true;
      if (driftInst.instanceColor) driftInst.instanceColor.needsUpdate = true;
      driftInst.computeBoundingSphere();
    }

    // 8. Snow-Capped Spruce Stumps & Flared Roots
    const maxRoots = Math.min(CAP_ROOTS, biome === 'pine_forest' ? 6 : biome === 'meadow_ruins' ? 5 : 3);
    let rCount = 0;
    for (let i = 0; i < maxRoots * 2 && rCount < maxRoots; i++) {
      const wx = originX + (rng() - 0.5) * 2 * half;
      const wz = originZ + (rng() - 0.5) * 2 * half;
      const d = Math.hypot(wx, wz);
      if (
        d < 8.0 ||
        d > maxPropRadius - 1.5 ||
        pathWeightAt(wx, wz) > 0.38 ||
        isInsideStructureExclusion(wx, wz) ||
        isInsideWater(wx, wz, 1.6)
      ) {
        continue;
      }
      dummy.position.set(wx, groundHeightAt(wx, wz) - 0.02, wz);
      dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
      const rs = 0.82 + rng() * 0.56;
      dummy.scale.setScalar(rs);
      dummy.updateMatrix();
      rootInst.setMatrixAt(rCount, dummy.matrix);
      rCount++;
    }
    rootInst.count = rCount;
    if (rCount > 0) {
      rootInst.instanceMatrix.needsUpdate = true;
      rootInst.computeBoundingSphere();
    }

    // 9. Towering Carpathian Spruces (6–15 m varied height, dark muted conifer foliage)
    const maxPines = Math.min(
      CAP_PINES,
      biome === 'pine_forest' ? 10 : biome === 'clearing' ? 3 : biome === 'rocky_highland' ? 4 : 6
    );
    let pCount = 0;
    if (maxPines > 0) {
      for (let i = 0; i < maxPines * 3 && pCount < maxPines; i++) {
        const wx = originX + (rng() - 0.5) * 2 * half;
        const wz = originZ + (rng() - 0.5) * 2 * half;
        const d = Math.hypot(wx, wz);
        if (
          d < 13.5 ||
          d > WORLD_RADIUS - 0.5 ||
          pathWeightAt(wx, wz) > 0.25 ||
          isInsideStructureExclusion(wx, wz) ||
          isInsideWater(wx, wz, 2.2)
        ) {
          continue;
        }
        dummy.position.set(wx, groundHeightAt(wx, wz) - 0.12, wz);
        dummy.rotation.set((rng() - 0.5) * 0.1, rng() * Math.PI * 2, (rng() - 0.5) * 0.1);
        // Base geometry is ~9.5m tall -> scaleY 0.78..1.52 spans ~7.4m to 14.4m with natural lean & width variation
        const heightScale = 0.78 + rng() * 0.74;
        const widthScale = heightScale * (0.80 + rng() * 0.22);
        dummy.scale.set(widthScale, heightScale, widthScale);
        dummy.updateMatrix();
        pineInst.setMatrixAt(pCount, dummy.matrix);
        // Natural dark Carpathian spruce shading isolated to foliage via shader
        tint.setHSL(0.41 + (rng() - 0.5) * 0.05, 0.10 + rng() * 0.14, 0.80 + rng() * 0.18);
        pineInst.setColorAt(pCount, tint);
        pCount++;
      }
      pineInst.count = pCount;
      if (pCount > 0) {
        pineInst.instanceMatrix.needsUpdate = true;
        if (pineInst.instanceColor) pineInst.instanceColor.needsUpdate = true;
        pineInst.computeBoundingSphere();
      }
    }

    chunk.maxGrassCount = gCount;
    chunk.maxFernCount = fCount;
    chunk.maxPebbleCount = pebCount;
    chunk.maxNeedleCount = nCount;
    chunk.maxLogCount = lCount;
    chunk.maxDriftCount = dCount;
    chunk.maxRootCount = rCount;
    chunk.maxPineCount = pCount;

    applyChunkQuality(chunk, currentQuality);
    group.add(chunk.group);
    return chunk;
  };

  const disposeChunkSlot = (ch: TerrainChunk) => {
    group.remove(ch.group);
    ch.terrainGeo.setIndex(null);
    ch.terrainGeo.dispose();
    ch.grassInst.dispose();
    ch.fernInst.dispose();
    ch.pebbleInst.dispose();
    ch.needleInst.dispose();
    ch.logInst.dispose();
    ch.driftInst.dispose();
    ch.rootInst.dispose();
    ch.pineInst.dispose();
  };

  const destroyChunk = (chunk: TerrainChunk) => {
    group.remove(chunk.group);
    const maxPoolKeep = currentQuality === 'low' ? 4 : 14;
    if (chunkPool.length < maxPoolKeep) {
      chunkPool.push(chunk);
    } else {
      disposeChunkSlot(chunk);
    }
  };

  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const c = buildChunk(dx, dz);
      chunks.set(c.key, c);
    }
  }

  let lastStreamPcx = Number.NaN;
  let lastStreamPcz = Number.NaN;
  let lastStreamQuality: GraphicsQuality | null = null;
  let lastStreamDist = -1;
  let hasPendingChunks = true;

  return {
    group,
    update: (
      elapsed: number,
      nightBlend: number,
      duskBlend = 0,
      playerX = 0,
      playerZ = 0,
      sunDir = _defaultSunDir,
      quality: GraphicsQuality = 'high',
      camX = playerX,
      camY = 0,
      camZ = playerZ,
      renderDistance = DEFAULT_RENDER_DISTANCE,
      overcastStrength = 0,
      blizzardStrength = 0
    ) => {
      const distParams = computeRenderDistanceParams(renderDistance, quality, _envDistParams);
      if (quality !== currentQuality) {
        currentQuality = quality;
        cloudDetailUniform.value = getRenderQualityConfig(quality).skyCloudDetail;
        for (const ch of chunks.values()) {
          applyChunkQuality(ch, quality);
        }
        const maxPoolKeep = quality === 'low' ? 4 : 14;
        while (chunkPool.length > maxPoolKeep) {
          disposeChunkSlot(chunkPool.pop()!);
        }
        hasPendingChunks = true;
      }

      windUniform.value = elapsed;
      nightUniform.value = nightBlend;
      duskUniform.value = duskBlend;
      overcastUniform.value = overcastStrength;
      blizzardUniform.value = blizzardStrength;
      sunDirUniform.value.copy(sunDir).normalize();

      // Keep sky dome strictly centered on the active camera & scaled < camera.far
      skyMesh.visible = true;
      waterGroup.visible = true;
      skyMesh.position.set(camX, camY, camZ);
      skyMesh.scale.setScalar(distParams.skyScale);

      const clearFactor = Math.max(0, 1 - overcastStrength * 0.7 - blizzardStrength);
      const showRays = quality !== 'low' && clearFactor > 0.08;
      godRaysGroup.visible = showRays;
      if (showRays) {
        const rayStrength = (quality === 'medium' ? 0.65 : 1.0) * clearFactor;
        rayUniform.value = Math.max(
          0,
          (1 - nightBlend) *
            (0.055 + duskBlend * 0.03 + Math.sin(elapsed * 0.4) * 0.01) *
            rayStrength
        );
        rayColorUniform.value.copy(_rayTargetColorDay).lerp(_rayTargetColorDusk, duskBlend);
        _rayQuat.setFromUnitVectors(_upAxis, sunDirUniform.value);
        for (let i = 0; i < rayMeshes.length; i++) {
          rayMeshes[i].quaternion.copy(_rayQuat);
        }
      }

      const pcx = Math.round(playerX / CHUNK_SIZE);
      const pcz = Math.round(playerZ / CHUNK_SIZE);
      if (showRays) {
        godRaysGroup.position.set(pcx * CHUNK_SIZE, 0, pcz * CHUNK_SIZE);
      }

      if (
        pcx !== lastStreamPcx ||
        pcz !== lastStreamPcz ||
        quality !== lastStreamQuality ||
        distParams.chunkLoadRadius !== lastStreamDist ||
        hasPendingChunks
      ) {
        lastStreamPcx = pcx;
        lastStreamPcz = pcz;
        lastStreamQuality = quality;
        lastStreamDist = distParams.chunkLoadRadius;

        const maxEnvChunk = WORLD_CHUNK_RADIUS + 1;
        const loadRadius = Math.min(maxEnvChunk, quality === 'low' ? Math.min(2, distParams.chunkLoadRadius) : distParams.chunkLoadRadius);
        const unloadRadius = Math.min(maxEnvChunk + 1, Math.max(loadRadius, distParams.chunkUnloadRadius));

        for (const [key, ch] of chunks.entries()) {
          if (Math.max(Math.abs(ch.cx - pcx), Math.abs(ch.cz - pcz)) > unloadRadius) {
            destroyChunk(ch);
            chunks.delete(key);
          }
        }

        missingChunks.length = 0;
        for (let dx = -loadRadius; dx <= loadRadius; dx++) {
          for (let dz = -loadRadius; dz <= loadRadius; dz++) {
            const cx = pcx + dx;
            const cz = pcz + dz;
            if (Math.abs(cx) > maxEnvChunk || Math.abs(cz) > maxEnvChunk) continue;
            const key = `${cx},${cz}`;
            if (!chunks.has(key)) {
              missingChunks.push({ cx, cz, dist: dx * dx + dz * dz });
            }
          }
        }
        if (missingChunks.length > 0) {
          missingChunks.sort((a, b) => a.dist - b.dist);
          const budget = Math.min(missingChunks.length, chunks.size <= 9 ? 16 : 1);
          for (let i = 0; i < budget; i++) {
            const m = missingChunks[i];
            const ch = buildChunk(m.cx, m.cz);
            chunks.set(ch.key, ch);
          }
          hasPendingChunks = missingChunks.length > budget;
        } else {
          hasPendingChunks = false;
        }
      }

      // Dynamic distance-cull of ground details and distant chunk trees driven by Render Distance slider
      const halfChunk = CHUNK_SIZE * 0.5;
      const maxDetailDistSq = distParams.detailCullDist * distParams.detailCullDist;
      const maxPineDistSq = distParams.resourceCullDist * distParams.resourceCullDist;
      for (const ch of chunks.values()) {
        const nearestDx = Math.max(0, Math.abs(playerX - ch.cx * CHUNK_SIZE) - halfChunk);
        const nearestDz = Math.max(0, Math.abs(playerZ - ch.cz * CHUNK_SIZE) - halfChunk);
        const distSq = nearestDx * nearestDx + nearestDz * nearestDz;
        const shouldShowDetails = distSq <= maxDetailDistSq;
        if (shouldShowDetails !== ch.detailsVisible) {
          ch.detailsVisible = shouldShowDetails;
          ch.grassInst.visible = shouldShowDetails && ch.grassInst.count > 0;
          ch.fernInst.visible = shouldShowDetails && ch.fernInst.count > 0;
          ch.pebbleInst.visible = shouldShowDetails && ch.pebbleInst.count > 0;
          ch.needleInst.visible = shouldShowDetails && ch.needleInst.count > 0;
          ch.logInst.visible = shouldShowDetails && ch.logInst.count > 0;
          ch.driftInst.visible = shouldShowDetails && ch.driftInst.count > 0;
          ch.rootInst.visible = shouldShowDetails && ch.rootInst.count > 0;
        }
        ch.pineInst.visible = distSq <= maxPineDistSq && ch.pineInst.count > 0;
      }
    },
    syncSky: (
      camX: number,
      camY: number,
      camZ: number,
      skyScale = 1
    ) => {
      skyMesh.visible = true;
      skyMesh.position.set(camX, camY, camZ);
      skyMesh.scale.setScalar(skyScale);
    },
    getWindOccluderMeshes: (playerX: number, playerZ: number, out: THREE.Object3D[]) => {
      const pcx = Math.round(playerX / CHUNK_SIZE);
      const pcz = Math.round(playerZ / CHUNK_SIZE);
      for (const ch of chunks.values()) {
        if (Math.abs(ch.cx - pcx) <= 1 && Math.abs(ch.cz - pcz) <= 1) {
          out.push(ch.terrainMesh);
          if (ch.pineInst.visible && ch.pineInst.count > 0) {
            out.push(ch.pineInst);
          }
        }
      }
      if (Math.hypot(playerX, playerZ) > WORLD_RADIUS - 18) {
        out.push(borderRockInst, borderPineInst);
      }
    },
    dispose: () => {
      for (const ch of chunks.values()) {
        disposeChunkSlot(ch);
      }
      chunks.clear();
      while (chunkPool.length > 0) {
        disposeChunkSlot(chunkPool.pop()!);
      }
      if (sharedTerrainIndex) {
        const indexCleanupGeo = new THREE.BufferGeometry();
        indexCleanupGeo.setIndex(sharedTerrainIndex);
        indexCleanupGeo.dispose();
      }
      for (const g of waterGeos) g.dispose();
      for (const m of waterMats) m.dispose();
      floeInst.dispose();
      floeGeo.dispose();
      floeMat.dispose();
      borderRockInst.dispose();
      borderPineInst.dispose();
      borderRockGeo.dispose();
      borderRockMat.dispose();
      driftGeo.dispose();
      driftMat.dispose();
      rootGeo.dispose();
      rootMat.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      terrainMat.dispose();
      grassGeo.dispose();
      grassMat.dispose();
      fernGeo.dispose();
      fernMat.dispose();
      pebbleGeo.dispose();
      pebbleMat.dispose();
      fallenLogGeo.dispose();
      fallenLogMat.dispose();
      signPoleGeo.dispose();
      signBoardGeo.dispose();
      signSnowGeo.dispose();
      signWoodMat.dispose();
      signSnowMat.dispose();
      needleGeo.dispose();
      needleMat.dispose();
      pineGeo.dispose();
      pineMat.dispose();
      godRayGeo.dispose();
      godRayMat.dispose();
    },
  };
}
