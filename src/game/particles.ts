import * as THREE from 'three';
import { groundHeightAt, type GraphicsQuality, type WeatherState } from '../shared/gameTypes';
import {
  computeBlizzardStrength,
  computeSnowIntensity,
  getHearthParticleBudget,
} from './atmosphere';
import type { ProceduralTextures } from './textures';

interface HearthFlameSprite {
  baseX: number;
  baseZ: number;
  vy: number;
  swirlR: number;
  swirlSpeed: number;
  phase: number;
  age: number;
  life: number;
}

interface SparkItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  r: number;
  g: number;
  b: number;
}

interface SmokeSteamItem {
  isSteam: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

interface ChipItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  angX: number;
  angY: number;
  baseScale: number;
  age: number;
  life: number;
  colorHex: number;
}

interface FootprintItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  rotY: number;
  age: number;
  life: number;
}

interface BreathPuffItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  intensity: number;
}

const MAX_MOTES = 96;
const MAX_FOG = 46;
const MAX_SNOW = 4500;
const SNOW_BOX_X = 32;
const SNOW_BOX_Y = 20;
const SNOW_BOX_Z = 32;

// Hearth particle caps match high-quality budget from getHearthParticleBudget('high')
const MAX_CORE_FLAMES = 15;
const MAX_OUTER_FLAMES = 24;
const MAX_SPARKS = 12;
const MAX_SMOKE = 10;
const MAX_STEAM = 5;
const MAX_CHIPS = 84;
const MAX_FOOTPRINTS = 44;
const MAX_BREATH = 36;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function wrapCoord(v: number, center: number, span: number): number {
  const half = span * 0.5;
  let rel = (v - center) % span;
  if (rel > half) rel -= span;
  if (rel < -half) rel += span;
  return center + rel;
}

export class ParticleSystem {
  public readonly group = new THREE.Group();
  private readonly hearthBaseY: number;

  // Ambient fireflies / dust motes (streamed around player)
  private motesGeo: THREE.BufferGeometry;
  private motesPts: THREE.Points;
  private motesMat: THREE.PointsMaterial;
  private motesOffset: Float32Array;
  private motesPhase: Float32Array;

  // Low-lying atmospheric mist wisps (streamed around player)
  private fogGeo: THREE.BufferGeometry;
  private fogPts: THREE.Points;
  private fogMat: THREE.PointsMaterial;
  private fogOffset: Float32Array;
  private fogPhase: Float32Array;

  // 100% GPU winter snowfall (4500 flakes wrapped in a 32x20x32m box around cameraPosition, 1 draw call, 0% CPU loop)
  private snowGeo: THREE.BufferGeometry;
  private snowPts: THREE.Points;
  private snowMat: THREE.ShaderMaterial;
  private snowDriftX = 0;
  private snowDriftZ = 0;
  private snowFallAccum = 0;

  // Layer 1: Bright yellow hot flame core sprites rising directly from the coals
  private coreFlameGeo: THREE.BufferGeometry;
  private coreFlameMat: THREE.PointsMaterial;
  private coreFlamePts: THREE.Points;
  private coreFlames: HearthFlameSprite[] = [];

  // Layer 2: Soft orange-red licking flame tongue sprites rising under the cauldron
  private outerFlameGeo: THREE.BufferGeometry;
  private outerFlameMat: THREE.PointsMaterial;
  private outerFlamePts: THREE.Points;
  private outerFlames: HearthFlameSprite[] = [];

  // Layer 3a: Rare rising golden sparks
  private sparkGeo: THREE.BufferGeometry;
  private sparkMat: THREE.PointsMaterial;
  private sparkPts: THREE.Points;
  private sparks: SparkItem[] = [];
  private sparkTimer = 0;

  // Layer 3b: Light rising fire smoke (soft sprites)
  private smokeGeo: THREE.BufferGeometry;
  private smokeMat: THREE.PointsMaterial;
  private smokePts: THREE.Points;
  private smokePuffs: SmokeSteamItem[] = [];

  // Layer 3c: Gentle cauldron steam wisps (soft sprites)
  private steamGeo: THREE.BufferGeometry;
  private steamMat: THREE.PointsMaterial;
  private steamPts: THREE.Points;
  private steamPuffs: SmokeSteamItem[] = [];

  // Instanced Impact chips (wood chips, stone shards, combat sparks)
  private chipGeo: THREE.BufferGeometry;
  private chipMat: THREE.MeshLambertMaterial;
  private chipInst: THREE.InstancedMesh;
  private chips: ChipItem[] = [];
  private chipCursor = 0;

  // Instanced Boot footprints
  private fpGeo: THREE.BufferGeometry;
  private fpMat: THREE.MeshBasicMaterial;
  private fpInst: THREE.InstancedMesh;
  private footprints: FootprintItem[] = [];
  private fpCursor = 0;

  // Cold breath vapor & snow impact dust puffs (1 draw call, zero GC)
  private breathGeo: THREE.BufferGeometry;
  private breathMat: THREE.PointsMaterial;
  private breathPts: THREE.Points;
  private breathPuffs: BreathPuffItem[] = [];
  private breathCursor = 0;

  constructor(textures: ProceduralTextures) {
    this.hearthBaseY = groundHeightAt(0, 0);

    // 1. Floating Fireflies / Dust Motes (wrapping around player)
    const motePos = new Float32Array(MAX_MOTES * 3);
    this.motesOffset = new Float32Array(MAX_MOTES * 3);
    this.motesPhase = new Float32Array(MAX_MOTES);

    for (let i = 0; i < MAX_MOTES; i++) {
      const ox = (Math.random() - 0.5) * 38;
      const oy = 0.7 + Math.random() * 3.0;
      const oz = (Math.random() - 0.5) * 38;
      this.motesOffset[i * 3] = ox;
      this.motesOffset[i * 3 + 1] = oy;
      this.motesOffset[i * 3 + 2] = oz;
      motePos[i * 3] = ox;
      motePos[i * 3 + 1] = oy;
      motePos[i * 3 + 2] = oz;
      this.motesPhase[i] = Math.random() * Math.PI * 2;
    }

    this.motesGeo = new THREE.BufferGeometry();
    const motePosAttr = new THREE.BufferAttribute(motePos, 3);
    motePosAttr.setUsage(THREE.DynamicDrawUsage);
    this.motesGeo.setAttribute('position', motePosAttr);
    this.motesMat = new THREE.PointsMaterial({
      map: textures.softParticleMap,
      color: 0xd7e89e,
      size: 0.28,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motesPts = new THREE.Points(this.motesGeo, this.motesMat);
    this.motesPts.frustumCulled = false;
    this.group.add(this.motesPts);

    // 2. Subtle Drifting Forest Mist Particles
    const fogPos = new Float32Array(MAX_FOG * 3);
    this.fogOffset = new Float32Array(MAX_FOG * 3);
    this.fogPhase = new Float32Array(MAX_FOG);
    for (let i = 0; i < MAX_FOG; i++) {
      const ox = (Math.random() - 0.5) * 44;
      const oy = 0.7 + Math.random() * 2.2;
      const oz = (Math.random() - 0.5) * 44;
      this.fogOffset[i * 3] = ox;
      this.fogOffset[i * 3 + 1] = oy;
      this.fogOffset[i * 3 + 2] = oz;
      fogPos[i * 3] = ox;
      fogPos[i * 3 + 1] = oy;
      fogPos[i * 3 + 2] = oz;
      this.fogPhase[i] = Math.random() * Math.PI * 2;
    }
    this.fogGeo = new THREE.BufferGeometry();
    const fogPosAttr = new THREE.BufferAttribute(fogPos, 3);
    fogPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.fogGeo.setAttribute('position', fogPosAttr);
    this.fogMat = new THREE.PointsMaterial({
      map: textures.softParticleMap,
      color: 0x8ea4b0,
      size: 4.8,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
    });
    this.fogPts = new THREE.Points(this.fogGeo, this.fogMat);
    this.fogPts.frustumCulled = false;
    this.group.add(this.fogPts);

    // 2b. 100% GPU Northern Snowfall (4500 flakes in 32x20x32m camera-wrapped box, 0% CPU per frame)
    const snowPos = new Float32Array(MAX_SNOW * 3);
    const snowSeed = new Float32Array(MAX_SNOW * 3);
    for (let i = 0; i < MAX_SNOW; i++) {
      snowPos[i * 3] = (Math.random() - 0.5) * SNOW_BOX_X;
      snowPos[i * 3 + 1] = (Math.random() - 0.5) * SNOW_BOX_Y;
      snowPos[i * 3 + 2] = (Math.random() - 0.5) * SNOW_BOX_Z;
      snowSeed[i * 3] = Math.random() * Math.PI * 2; // phase
      snowSeed[i * 3 + 1] = 0.65 + Math.random() * 0.95; // fall & drift speed variance
      snowSeed[i * 3 + 2] = 0.65 + Math.random() * 0.75; // flake size variance
    }
    this.snowGeo = new THREE.BufferGeometry();
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    this.snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeed, 3));
    this.snowMat = new THREE.ShaderMaterial({
      uniforms: {
        uBoxSize: { value: new THREE.Vector3(SNOW_BOX_X, SNOW_BOX_Y, SNOW_BOX_Z) },
        uBoxHalf: { value: new THREE.Vector3(SNOW_BOX_X * 0.5, SNOW_BOX_Y * 0.5, SNOW_BOX_Z * 0.5) },
        uTime: { value: 0 },
        uWindDir: { value: new THREE.Vector2(0.85, 0.52) },
        uWindStrength: { value: 0.2 },
        uDriftOffset: { value: new THREE.Vector2(0, 0) },
        uFallAccum: { value: 0 },
        uPointScale: { value: 0.16 },
        uPixelRatio: { value: 1 },
        uOpacity: { value: 0.65 },
        uColor: { value: new THREE.Color(0xf0f6ff) },
        uShelterCenter: { value: new THREE.Vector3(0, -100, 0) },
        uShelterActive: { value: 0.0 },
      },
      vertexShader: `
        uniform vec3 uBoxSize;
        uniform vec3 uBoxHalf;
        uniform float uTime;
        uniform vec2 uWindDir;
        uniform float uWindStrength;
        uniform vec2 uDriftOffset;
        uniform float uFallAccum;
        uniform float uPointScale;
        uniform float uPixelRatio;
        uniform vec3 uShelterCenter;
        uniform float uShelterActive;
        attribute vec3 aSeed;
        varying float vAlpha;

        void main() {
          float phase = aSeed.x;
          float spd = aSeed.y;
          float sizeMul = aSeed.z;

          float sway = (1.0 - uWindStrength * 0.55) * 0.9;
          vec3 pos = position;
          // Continuous GPU advection + wind slant along uWindDir
          pos.x += uDriftOffset.x * (0.72 + 0.52 * spd) + uWindDir.x * pos.y * uWindStrength * 0.35 + sin(uTime * 1.45 + phase) * sway;
          pos.z += uDriftOffset.y * (0.72 + 0.52 * spd) + uWindDir.y * pos.y * uWindStrength * 0.35 + cos(uTime * 1.15 + phase * 1.27) * sway;
          pos.y -= uFallAccum * (1.25 + spd * 1.35);

          // Seamless infinite box wrap centered on cameraPosition
          vec3 rel = mod(pos - cameraPosition + uBoxHalf, uBoxSize) - uBoxHalf;
          vec3 worldPos = rel + cameraPosition;

          vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
          float depth = max(0.65, -mvPosition.z);

          vec3 edgeNorm = abs(rel) / uBoxHalf;
          float boxFade = 1.0 - smoothstep(0.76, 1.0, max(edgeNorm.x, max(edgeNorm.y, edgeNorm.z)));
          float nearFade = smoothstep(0.55, 1.75, depth);
          float shelterMask = 1.0;
          if (uShelterActive > 0.5) {
            float shDist = length(worldPos.xz - uShelterCenter.xz);
            float underRoof = 1.0 - smoothstep(2.05, 2.75, shDist);
            float heightMask = 1.0 - smoothstep(uShelterCenter.y + 2.1, uShelterCenter.y + 3.0, worldPos.y);
            shelterMask = 1.0 - underRoof * heightMask;
          }
          vAlpha = boxFade * nearFade * shelterMask * (0.55 + 0.45 * sizeMul);

          gl_PointSize = clamp((uPointScale * sizeMul * uPixelRatio * 240.0) / depth, 1.5, 13.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vAlpha;

        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float soft = smoothstep(0.25, 0.025, r2);
          float alpha = soft * vAlpha * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.snowPts = new THREE.Points(this.snowGeo, this.snowMat);
    this.snowPts.frustumCulled = false;
    this.snowPts.castShadow = false;
    this.snowPts.receiveShadow = false;
    this.group.add(this.snowPts);

    // 3a. Campfire Layer 1 — Bright Yellow-Gold Hot Core Sprites (rising from coals)
    const corePos = new Float32Array(MAX_CORE_FLAMES * 3);
    const coreCol = new Float32Array(MAX_CORE_FLAMES * 3);
    for (let i = 0; i < MAX_CORE_FLAMES; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.24;
      const life = 0.42 + Math.random() * 0.28;
      this.coreFlames.push({
        baseX: Math.cos(a) * r,
        baseZ: Math.sin(a) * r,
        vy: 0.65 + Math.random() * 0.42,
        swirlR: 0.035 + Math.random() * 0.06,
        swirlSpeed: (i % 2 === 0 ? 1 : -1) * (3.6 + Math.random() * 2.2),
        phase: Math.random() * Math.PI * 2,
        age: (i / MAX_CORE_FLAMES) * life,
        life,
      });
    }
    this.coreFlameGeo = new THREE.BufferGeometry();
    const corePosAttr = new THREE.BufferAttribute(corePos, 3);
    const coreColAttr = new THREE.BufferAttribute(coreCol, 3);
    corePosAttr.setUsage(THREE.DynamicDrawUsage);
    coreColAttr.setUsage(THREE.DynamicDrawUsage);
    this.coreFlameGeo.setAttribute('position', corePosAttr);
    this.coreFlameGeo.setAttribute('color', coreColAttr);
    this.coreFlameMat = new THREE.PointsMaterial({
      map: textures.flameSpriteMap,
      size: 0.88,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.coreFlamePts = new THREE.Points(this.coreFlameGeo, this.coreFlameMat);
    this.coreFlamePts.frustumCulled = false;
    this.coreFlamePts.renderOrder = 3;
    this.group.add(this.coreFlamePts);

    // 3b. Campfire Layer 2 — Soft Orange-Red Licking Flame Tongues (NormalBlending for rich daylight & night silhouette)
    const outerPos = new Float32Array(MAX_OUTER_FLAMES * 3);
    const outerCol = new Float32Array(MAX_OUTER_FLAMES * 3);
    for (let i = 0; i < MAX_OUTER_FLAMES; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.06 + Math.random() * 0.36;
      const life = 0.56 + Math.random() * 0.36;
      this.outerFlames.push({
        baseX: Math.cos(a) * r,
        baseZ: Math.sin(a) * r,
        vy: 0.82 + Math.random() * 0.46,
        swirlR: 0.055 + Math.random() * 0.1,
        swirlSpeed: (i % 2 === 0 ? 1 : -1) * (3.0 + Math.random() * 2.4),
        phase: Math.random() * Math.PI * 2,
        age: (i / MAX_OUTER_FLAMES) * life,
        life,
      });
    }
    this.outerFlameGeo = new THREE.BufferGeometry();
    const outerPosAttr = new THREE.BufferAttribute(outerPos, 3);
    const outerColAttr = new THREE.BufferAttribute(outerCol, 3);
    outerPosAttr.setUsage(THREE.DynamicDrawUsage);
    outerColAttr.setUsage(THREE.DynamicDrawUsage);
    this.outerFlameGeo.setAttribute('position', outerPosAttr);
    this.outerFlameGeo.setAttribute('color', outerColAttr);
    this.outerFlameMat = new THREE.PointsMaterial({
      map: textures.flameSpriteMap,
      size: 1.38,
      vertexColors: true,
      transparent: true,
      opacity: 0.86,
      blending: THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.outerFlamePts = new THREE.Points(this.outerFlameGeo, this.outerFlameMat);
    this.outerFlamePts.frustumCulled = false;
    this.outerFlamePts.renderOrder = 2;
    this.group.add(this.outerFlamePts);

    // 3c. Campfire Layer 3a — Rare Rising Sparks (soft additive sprites)
    const sparkPos = new Float32Array(MAX_SPARKS * 3);
    const sparkCol = new Float32Array(MAX_SPARKS * 3);
    for (let i = 0; i < MAX_SPARKS; i++) {
      const r = i % 3 === 0 ? 1.0 : 0.98;
      const g = i % 3 === 0 ? 0.78 : i % 2 === 0 ? 0.52 : 0.34;
      const b = i % 3 === 0 ? 0.28 : 0.1;
      this.sparks.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1.4,
        r,
        g,
        b,
      });
    }
    this.sparkGeo = new THREE.BufferGeometry();
    const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
    const sparkColAttr = new THREE.BufferAttribute(sparkCol, 3);
    sparkPosAttr.setUsage(THREE.DynamicDrawUsage);
    sparkColAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkGeo.setAttribute('position', sparkPosAttr);
    this.sparkGeo.setAttribute('color', sparkColAttr);
    this.sparkGeo.setDrawRange(0, 0);
    this.sparkMat = new THREE.PointsMaterial({
      map: textures.softParticleMap,
      size: 0.22,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.sparkPts = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPts.frustumCulled = false;
    this.sparkPts.renderOrder = 4;
    this.group.add(this.sparkPts);

    // 3d. Campfire Layer 3b — Thin translucent grey-blue woodsmoke drifting above the firepit
    const smokePos = new Float32Array(MAX_SMOKE * 3);
    const smokeCol = new Float32Array(MAX_SMOKE * 3);
    for (let i = 0; i < MAX_SMOKE; i++) {
      const t = i / MAX_SMOKE;
      const life = 3.8 + Math.random() * 1.2;
      this.smokePuffs.push({
        isSteam: false,
        x: (Math.random() - 0.5) * 0.28,
        y: 0.92 + t * 3.2,
        z: (Math.random() - 0.5) * 0.28,
        vx: 0.16 + Math.random() * 0.14,
        vy: 0.74 + Math.random() * 0.22,
        vz: -0.09 + (Math.random() - 0.5) * 0.12,
        age: t * life,
        life,
      });
    }
    this.smokeGeo = new THREE.BufferGeometry();
    const smokePosAttr = new THREE.BufferAttribute(smokePos, 3);
    const smokeColAttr = new THREE.BufferAttribute(smokeCol, 3);
    smokePosAttr.setUsage(THREE.DynamicDrawUsage);
    smokeColAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeGeo.setAttribute('position', smokePosAttr);
    this.smokeGeo.setAttribute('color', smokeColAttr);
    this.smokeMat = new THREE.PointsMaterial({
      map: textures.softParticleMap,
      size: 1.32,
      vertexColors: true,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.smokePts = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePts.frustumCulled = false;
    this.group.add(this.smokePts);

    // 3e. Campfire Layer 3c — Upper wispy translucent smoke haze trailing into cold winter air
    const steamPos = new Float32Array(MAX_STEAM * 3);
    const steamCol = new Float32Array(MAX_STEAM * 3);
    for (let i = 0; i < MAX_STEAM; i++) {
      const t = i / MAX_STEAM;
      const life = 2.6 + Math.random() * 0.9;
      this.steamPuffs.push({
        isSteam: true,
        x: (Math.random() - 0.5) * 0.26,
        y: 1.65 + t * 1.8,
        z: (Math.random() - 0.5) * 0.26,
        vx: 0.14 + (Math.random() - 0.5) * 0.1,
        vy: 0.55 + Math.random() * 0.18,
        vz: -0.07 + (Math.random() - 0.5) * 0.1,
        age: t * life,
        life,
      });
    }
    this.steamGeo = new THREE.BufferGeometry();
    const steamPosAttr = new THREE.BufferAttribute(steamPos, 3);
    const steamColAttr = new THREE.BufferAttribute(steamCol, 3);
    steamPosAttr.setUsage(THREE.DynamicDrawUsage);
    steamColAttr.setUsage(THREE.DynamicDrawUsage);
    this.steamGeo.setAttribute('position', steamPosAttr);
    this.steamGeo.setAttribute('color', steamColAttr);
    this.steamMat = new THREE.PointsMaterial({
      map: textures.softParticleMap,
      size: 0.95,
      vertexColors: true,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.steamPts = new THREE.Points(this.steamGeo, this.steamMat);
    this.steamPts.frustumCulled = false;
    this.group.add(this.steamPts);

    // 5. Instanced Impact Burst Chips Pool (1 draw call)
    this.chipGeo = new THREE.BoxGeometry(0.11, 0.05, 0.17);
    this.chipMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
    });
    this.chipInst = new THREE.InstancedMesh(this.chipGeo, this.chipMat, MAX_CHIPS);
    this.chipInst.frustumCulled = false;
    this.chipInst.castShadow = false;
    this.chipInst.receiveShadow = false;
    this.chipInst.count = 0;
    _color.setHex(0xc28a52);
    for (let i = 0; i < MAX_CHIPS; i++) {
      this.chipInst.setColorAt(i, _color);
      this.chips.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        angX: 0,
        angY: 0,
        baseScale: 1,
        age: 0,
        life: 0.7,
        colorHex: 0xc28a52,
      });
    }
    this.group.add(this.chipInst);

    // 6. Instanced Footprints Pool (1 draw call)
    this.fpGeo = new THREE.PlaneGeometry(0.32, 0.46);
    this.fpGeo.rotateX(-Math.PI / 2);
    this.fpMat = new THREE.MeshBasicMaterial({
      map: textures.footprintMap,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.fpInst = new THREE.InstancedMesh(this.fpGeo, this.fpMat, MAX_FOOTPRINTS);
    this.fpInst.frustumCulled = false;
    this.fpInst.castShadow = false;
    this.fpInst.receiveShadow = false;
    this.fpInst.count = 0;
    for (let i = 0; i < MAX_FOOTPRINTS; i++) {
      this.footprints.push({ active: false, x: 0, y: 0, z: 0, rotY: 0, age: 0, life: 4.2 });
    }
    this.group.add(this.fpInst);

    // 7. Cold Breath Vapor & Impact Snow Dust Puffs (1 draw call)
    const breathPos = new Float32Array(MAX_BREATH * 3);
    const breathCol = new Float32Array(MAX_BREATH * 3);
    for (let i = 0; i < MAX_BREATH; i++) {
      this.breathPuffs.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1.1,
        intensity: 0.7,
      });
    }
    this.breathGeo = new THREE.BufferGeometry();
    const breathPosAttr = new THREE.BufferAttribute(breathPos, 3);
    const breathColAttr = new THREE.BufferAttribute(breathCol, 3);
    breathPosAttr.setUsage(THREE.DynamicDrawUsage);
    breathColAttr.setUsage(THREE.DynamicDrawUsage);
    this.breathGeo.setAttribute('position', breathPosAttr);
    this.breathGeo.setAttribute('color', breathColAttr);
    this.breathGeo.setDrawRange(0, 0);
    this.breathMat = new THREE.PointsMaterial({
      map: textures.softParticleMap,
      size: 0.56,
      vertexColors: true,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.breathPts = new THREE.Points(this.breathGeo, this.breathMat);
    this.breathPts.frustumCulled = false;
    this.breathPts.visible = false;
    this.group.add(this.breathPts);
  }

  public setShelterOcclusion(active: boolean, x = 0, y = 0, z = 0): void {
    this.snowMat.uniforms.uShelterActive.value = active ? 1.0 : 0.0;
    if (active) {
      this.snowMat.uniforms.uShelterCenter.value.set(x, y, z);
    }
  }

  public spawnBreathPuff(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    coldStrength = 0.7
  ): void {
    const count = 3;
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;
    for (let i = 0; i < count; i++) {
      const p = this.breathPuffs[this.breathCursor];
      this.breathCursor = (this.breathCursor + 1) % MAX_BREATH;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.06 + nx * i * 0.07;
      p.y = y + (Math.random() - 0.5) * 0.04;
      p.z = z + (Math.random() - 0.5) * 0.06 + nz * i * 0.07;
      const spd = 0.42 + Math.random() * 0.28;
      p.vx = nx * spd + (Math.random() - 0.5) * 0.14;
      p.vy = 0.22 + Math.random() * 0.18;
      p.vz = nz * spd + (Math.random() - 0.5) * 0.14;
      p.age = 0;
      p.life = 0.85 + Math.random() * 0.45;
      p.intensity = Math.max(0.35, Math.min(1.0, coldStrength));
    }
  }

  public spawnSnowDustBurst(
    x: number,
    y: number,
    z: number,
    dirX = 0,
    dirZ = 0,
    count = 6
  ): void {
    const directed = Math.hypot(dirX, dirZ) > 0.01;
    const baseAngle = directed ? Math.atan2(dirZ, dirX) : 0;
    for (let i = 0; i < count; i++) {
      const p = this.breathPuffs[this.breathCursor];
      this.breathCursor = (this.breathCursor + 1) % MAX_BREATH;
      const a = directed ? baseAngle + (Math.random() - 0.5) * 1.9 : Math.random() * Math.PI * 2;
      const spd = 0.8 + Math.random() * 1.7;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.35;
      p.y = y + Math.random() * 0.35;
      p.z = z + (Math.random() - 0.5) * 0.35;
      p.vx = Math.cos(a) * spd;
      p.vy = 0.45 + Math.random() * 0.75;
      p.vz = Math.sin(a) * spd;
      p.age = 0;
      p.life = 0.52 + Math.random() * 0.36;
      p.intensity = 0.92;
    }
  }

  public spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count = 10,
    directionX = 0,
    directionZ = 0
  ) {
    const directed = Math.hypot(directionX, directionZ) > 0.01;
    const baseAngle = directed ? Math.atan2(directionZ, directionX) : 0;
    for (let i = 0; i < count; i++) {
      const c = this.chips[this.chipCursor];
      this.chipCursor = (this.chipCursor + 1) % MAX_CHIPS;
      c.active = true;
      c.x = x + (Math.random() - 0.5) * 0.4;
      c.y = y + Math.random() * 0.5;
      c.z = z + (Math.random() - 0.5) * 0.4;
      const a = directed
        ? baseAngle + (Math.random() - 0.5) * 1.8
        : Math.random() * Math.PI * 2;
      const spd = directed ? 3.0 + Math.random() * 4.2 : 2.2 + Math.random() * 3.8;
      c.vx = Math.cos(a) * spd;
      c.vy = 2.6 + Math.random() * 3.4;
      c.vz = Math.sin(a) * spd;
      c.rx = (Math.random() - 0.5) * 14;
      c.ry = (Math.random() - 0.5) * 14;
      c.angX = 0;
      c.angY = 0;
      c.baseScale = 0.8 + Math.random() * 0.6;
      c.age = 0;
      c.life = 0.55 + Math.random() * 0.35;
      c.colorHex = colorHex;
    }
  }

  public spawnSunlightDissolve(x: number, y: number, z: number) {
    for (let i = 0; i < 4; i++) {
      const c = this.chips[this.chipCursor];
      this.chipCursor = (this.chipCursor + 1) % MAX_CHIPS;
      c.active = true;
      c.x = x + (Math.random() - 0.5) * 0.8;
      c.y = y + 0.3 + Math.random() * 0.65;
      c.z = z + (Math.random() - 0.5) * 0.8;
      const a = Math.random() * Math.PI * 2;
      c.vx = Math.cos(a) * (0.6 + Math.random() * 1.1);
      c.vy = 2.4 + Math.random() * 2.2;
      c.vz = Math.sin(a) * (0.6 + Math.random() * 1.1);
      c.rx = (Math.random() - 0.5) * 10;
      c.ry = (Math.random() - 0.5) * 10;
      c.angX = 0;
      c.angY = 0;
      c.baseScale = 0.55 + Math.random() * 0.55;
      c.age = 0;
      c.life = 0.48 + Math.random() * 0.35;
      c.colorHex = i % 2 === 0 ? 0xffb347 : 0xff5e28;
    }
  }

  public spawnFootprint(x: number, z: number, rotY: number, isLeft: boolean) {
    const fp = this.footprints[this.fpCursor];
    this.fpCursor = (this.fpCursor + 1) % MAX_FOOTPRINTS;

    const sideOffset = isLeft ? -0.15 : 0.15;
    const fx = x + Math.cos(rotY) * sideOffset;
    const fz = z - Math.sin(rotY) * sideOffset;
    const fy = groundHeightAt(fx, fz) + 0.035;

    fp.active = true;
    fp.x = fx;
    fp.y = fy;
    fp.z = fz;
    fp.rotY = rotY;
    fp.age = 0;
    fp.life = 4.2;
  }

  public resetDynamic() {
    for (let i = 0; i < MAX_SPARKS; i++) this.sparks[i].active = false;
    for (let i = 0; i < MAX_CHIPS; i++) this.chips[i].active = false;
    for (let i = 0; i < MAX_FOOTPRINTS; i++) this.footprints[i].active = false;
    for (let i = 0; i < MAX_BREATH; i++) this.breathPuffs[i].active = false;
    this.sparkGeo.setDrawRange(0, 0);
    this.breathGeo.setDrawRange(0, 0);
    this.breathPts.visible = false;
    this.chipInst.count = 0;
    this.chipInst.visible = false;
    this.fpInst.count = 0;
    this.fpInst.visible = false;
    this.chipCursor = 0;
    this.breathCursor = 0;
    this.fpCursor = 0;
    this.sparkTimer = 0;
  }

  public update(
    delta: number,
    elapsed: number,
    nightBlend: number,
    fuelRatio: number,
    playerX = 0,
    playerZ = 0,
    quality: GraphicsQuality = 'high',
    hearthLevel = 1,
    weather?: WeatherState
  ) {
    const snowIntensity = weather ? computeSnowIntensity(weather) : 0.25;
    const blizzard = weather ? computeBlizzardStrength(weather) : 0;
    const windSpeed = weather ? weather.windSpeed : 0.18;
    const windDirX = weather ? weather.windDirX : 0.85;
    const windDirZ = weather ? weather.windDirZ : 0.52;

    const moteBudget = quality === 'low' ? 16 : quality === 'medium' ? 32 : MAX_MOTES;
    const fogBudget = quality === 'low' ? 0 : quality === 'medium' ? 16 : MAX_FOG;
    const maxSnowTier = quality === 'low' ? 2200 : quality === 'medium' ? 3600 : MAX_SNOW;
    const snowBudget = Math.min(
      maxSnowTier,
      Math.max(450, Math.round(maxSnowTier * (0.28 + snowIntensity * 0.72)))
    );
    const hearthBudget = getHearthParticleBudget(quality);

    // 0. 100% GPU Directional Winter Snowfall (single draw call, 0% CPU buffer writes)
    this.snowPts.visible = snowBudget > 0;
    if (snowBudget > 0) {
      this.snowGeo.setDrawRange(0, snowBudget);
      const driftVel = 1.2 + windSpeed * 12.5 + blizzard * 7.5;
      this.snowDriftX = (this.snowDriftX + windDirX * driftVel * delta) % (SNOW_BOX_X * 64);
      this.snowDriftZ = (this.snowDriftZ + windDirZ * driftVel * delta) % (SNOW_BOX_Z * 64);
      this.snowFallAccum =
        (this.snowFallAccum + (1.0 + snowIntensity * 0.45 + blizzard * 0.85) * delta) %
        (SNOW_BOX_Y * 64);

      const u = this.snowMat.uniforms;
      u.uTime.value = elapsed;
      (u.uWindDir.value as THREE.Vector2).set(windDirX, windDirZ);
      u.uWindStrength.value = Math.min(1, windSpeed * 0.85 + blizzard * 0.45);
      (u.uDriftOffset.value as THREE.Vector2).set(this.snowDriftX, this.snowDriftZ);
      u.uFallAccum.value = this.snowFallAccum;
      u.uPointScale.value = 0.145 + snowIntensity * 0.055 + blizzard * 0.045;
      u.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 1.5);
      (u.uColor.value as THREE.Color).setHex(nightBlend > 0.45 ? 0xaec8e8 : 0xf4f8ff);
      u.uOpacity.value =
        THREE.MathUtils.lerp(0.42, 0.86, Math.min(1, snowIntensity + blizzard * 0.35)) *
        THREE.MathUtils.lerp(1.0, 0.76, nightBlend);
    }

    // 1. Update Fireflies / Dust Motes wrapping around player (dimmed in blizzard)
    const activeMotes = Math.round(moteBudget * Math.max(0.1, 1 - blizzard * 0.85));
    this.motesGeo.setDrawRange(0, activeMotes);
    const pos = this.motesGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < activeMotes; i++) {
      const ph = this.motesPhase[i];
      const wx = wrapCoord(this.motesOffset[i * 3] + Math.sin(elapsed * 0.45 + ph) * 1.4, playerX, 38);
      const wz = wrapCoord(this.motesOffset[i * 3 + 2] + Math.cos(elapsed * 0.4 + ph) * 1.4, playerZ, 38);
      const baseH = groundHeightAt(wx, wz);
      const wy = baseH + this.motesOffset[i * 3 + 1] + Math.sin(elapsed * 1.4 + ph) * 0.35;
      pos.setXYZ(i, wx, wy, wz);
    }
    pos.needsUpdate = true;

    this.motesMat.color.setHex(nightBlend > 0.45 ? 0xd2f578 : 0xffe49e);
    this.motesMat.size = THREE.MathUtils.lerp(0.24, 0.44, nightBlend);
    this.motesMat.opacity =
      THREE.MathUtils.lerp(0.32, 0.74, nightBlend) *
      (1 - blizzard * 0.8) *
      (0.85 + Math.sin(elapsed * 3.0) * 0.15);

    // 2. Update Drifting Forest Mist / Blowing Snow Wisps wrapping around player
    this.fogPts.visible = fogBudget > 0;
    if (fogBudget > 0) {
      this.fogGeo.setDrawRange(0, fogBudget);
      const fPos = this.fogGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < fogBudget; i++) {
        const ph = this.fogPhase[i];
        const wx = wrapCoord(
          this.fogOffset[i * 3] + this.snowDriftX * 0.32 + Math.sin(ph) * 2,
          playerX,
          44
        );
        const wz = wrapCoord(
          this.fogOffset[i * 3 + 2] + this.snowDriftZ * 0.32 + Math.cos(ph) * 2,
          playerZ,
          44
        );
        const baseH = groundHeightAt(wx, wz);
        const wy = baseH + this.fogOffset[i * 3 + 1];
        fPos.setXYZ(i, wx, wy, wz);
      }
      fPos.needsUpdate = true;
      this.fogMat.color.setHex(
        blizzard > 0.35
          ? nightBlend > 0.5
            ? 0x26384d
            : 0xc2d2e0
          : nightBlend > 0.5
            ? 0x1e2c3b
            : 0x7f939e
      );
      this.fogMat.opacity = THREE.MathUtils.lerp(0.09, 0.14, nightBlend) + blizzard * 0.12;
    }

    // Distance-cull campfire sprites when far from camp (0, 0)
    const nearHearth = playerX * playerX + playerZ * playerZ <= 48 * 48;
    const hearthAlive = nearHearth && fuelRatio > 0.04;
    const baseY = this.hearthBaseY;
    const levelBonus = Math.max(0, Math.min(2, hearthLevel - 1));
    const flameScale = 0.52 + fuelRatio * 0.55 + levelBonus * 0.18;

    // 3a. Campfire Layer 1 — Bright Yellow-Gold Hot Core rising right out of the coals (y = 0.22..0.76)
    this.coreFlamePts.visible = hearthAlive;
    if (hearthAlive) {
      const count = hearthBudget.coreFlames;
      this.coreFlameGeo.setDrawRange(0, count);
      const lowBoost = quality === 'low' ? 1.18 : 1.0;
      this.coreFlameMat.size = (0.68 + fuelRatio * 0.26 + levelBonus * 0.08) * lowBoost;
      const cPos = this.coreFlameGeo.attributes.position as THREE.BufferAttribute;
      const cCol = this.coreFlameGeo.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const fl = this.coreFlames[i];
        fl.age += delta;
        if (fl.age >= fl.life) {
          fl.age = 0;
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 0.21;
          fl.baseX = Math.cos(a) * r;
          fl.baseZ = Math.sin(a) * r;
          fl.vy = (0.72 + Math.random() * 0.42) * flameScale;
          fl.phase = Math.random() * Math.PI * 2;
        }
        const p = fl.age / fl.life;
        const swirl = fl.phase + fl.age * fl.swirlSpeed;
        const converge = 1 - p * 0.68;
        const px = fl.baseX * converge + Math.cos(swirl) * fl.swirlR * p;
        const py = baseY + 0.22 + fl.vy * fl.age;
        const pz = fl.baseZ * converge + Math.sin(swirl) * fl.swirlR * p;
        cPos.setXYZ(i, px, py, pz);

        // Bright warm yellow-gold core fading softly into amber
        const env = Math.sin(p * Math.PI);
        const lum = env * (0.8 + fuelRatio * 0.28);
        cCol.setXYZ(i, lum * 1.0, lum * (0.88 - p * 0.34), lum * Math.max(0.07, 0.4 - p * 0.34));
      }
      cPos.needsUpdate = true;
      cCol.needsUpdate = true;
    }

    // 3b. Campfire Layer 2 — Layered Dynamic Amber-Orange Flame Tongues rising cleanly above the logs
    this.outerFlamePts.visible = hearthAlive;
    if (hearthAlive) {
      const count = hearthBudget.outerFlames;
      this.outerFlameGeo.setDrawRange(0, count);
      const lowBoost = quality === 'low' ? 1.2 : 1.0;
      this.outerFlameMat.size = (1.12 + fuelRatio * 0.42 + levelBonus * 0.12) * lowBoost;
      this.outerFlameMat.opacity = 0.74 + fuelRatio * 0.18;
      const oPos = this.outerFlameGeo.attributes.position as THREE.BufferAttribute;
      const oCol = this.outerFlameGeo.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const fl = this.outerFlames[i];
        fl.age += delta;
        if (fl.age >= fl.life) {
          fl.age = 0;
          const a = Math.random() * Math.PI * 2;
          const r = 0.06 + Math.random() * 0.3;
          fl.baseX = Math.cos(a) * r;
          fl.baseZ = Math.sin(a) * r;
          fl.vy = (0.94 + Math.random() * 0.48) * flameScale;
          fl.phase = Math.random() * Math.PI * 2;
        }
        const p = fl.age / fl.life;
        const swirl = fl.phase + fl.age * fl.swirlSpeed;
        const localY = 0.24 + fl.vy * fl.age;
        const taper = 1 - p * 0.64;
        const px = fl.baseX * taper + Math.cos(swirl) * fl.swirlR * (0.4 + p * 0.95);
        const pz = fl.baseZ * taper + Math.sin(swirl) * fl.swirlR * (0.4 + p * 0.95);
        oPos.setXYZ(i, px, baseY + Math.min(1.55, localY + levelBonus * 0.16), pz);

        // Rich amber-orange transitioning to deep ember crimson at tips
        const env = Math.sin(p * Math.PI);
        const bright = 0.76 + env * 0.24;
        oCol.setXYZ(
          i,
          Math.min(1, 0.98 * bright),
          Math.max(0.14, (0.5 - p * 0.36) * bright),
          Math.max(0.02, (0.09 - p * 0.07) * bright)
        );
      }
      oPos.needsUpdate = true;
      oCol.needsUpdate = true;
    }

    // 3c. Campfire Layer 3a — Rising Golden Sparks
    this.sparkPts.visible = hearthAlive;
    if (hearthAlive) {
      const sparkBudget = hearthBudget.sparks;
      this.sparkTimer += delta;
      const sparkInterval = Math.max(0.1, 0.36 - fuelRatio * 0.18 - levelBonus * 0.035);
      if (this.sparkTimer >= sparkInterval) {
        this.sparkTimer = 0;
        for (let i = 0; i < sparkBudget; i++) {
          const sp = this.sparks[i];
          if (!sp.active) {
            sp.active = true;
            sp.age = 0;
            sp.life = 1.3 + Math.random() * 1.25;
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 0.34;
            sp.x = Math.cos(a) * r;
            sp.y = baseY + 0.28 + Math.random() * 0.32;
            sp.z = Math.sin(a) * r;
            sp.vx = (Math.random() - 0.5) * 0.52 + 0.16;
            sp.vy = 1.2 + Math.random() * 1.15 * fuelRatio + levelBonus * 0.22;
            sp.vz = (Math.random() - 0.5) * 0.52;
            break;
          }
        }
      }

      const spPos = this.sparkGeo.attributes.position as THREE.BufferAttribute;
      const spCol = this.sparkGeo.attributes.color as THREE.BufferAttribute;
      let activeSparkCount = 0;
      for (let i = 0; i < sparkBudget; i++) {
        const sp = this.sparks[i];
        if (!sp.active) continue;
        sp.age += delta;
        if (sp.age >= sp.life) {
          sp.active = false;
          continue;
        }
        sp.vx += Math.sin(elapsed * 5.2 + sp.y * 2.4) * 0.65 * delta;
        sp.vz += Math.cos(elapsed * 4.6 + sp.y * 2.1) * 0.55 * delta;
        sp.x += sp.vx * delta;
        sp.y += sp.vy * delta;
        sp.z += sp.vz * delta;

        const t = 1 - sp.age / sp.life;
        const fade = t * t;
        spPos.setXYZ(activeSparkCount, sp.x, sp.y, sp.z);
        spCol.setXYZ(activeSparkCount, sp.r * fade, sp.g * fade, sp.b * fade);
        activeSparkCount++;
      }
      this.sparkGeo.setDrawRange(0, activeSparkCount);
      if (activeSparkCount > 0) {
        spPos.needsUpdate = true;
        spCol.needsUpdate = true;
      }
    }

    // 3d. Campfire Layer 3b — Thin Translucent Smoke drifting above the hunter firepit
    this.smokePts.visible = nearHearth;
    if (nearHearth) {
      const smokeBudget = hearthBudget.smoke;
      this.smokeGeo.setDrawRange(0, smokeBudget);
      this.smokeMat.opacity = 0.11 * Math.max(0.28, fuelRatio);
      const smPos = this.smokeGeo.attributes.position as THREE.BufferAttribute;
      const smCol = this.smokeGeo.attributes.color as THREE.BufferAttribute;
      const baseTone = nightBlend > 0.5 ? 0.34 : 0.58;
      for (let i = 0; i < smokeBudget; i++) {
        const sm = this.smokePuffs[i];
        sm.age += delta;
        if (sm.age >= sm.life) {
          sm.age = 0;
          sm.x = (Math.random() - 0.5) * 0.28;
          sm.y = 0.92;
          sm.z = (Math.random() - 0.5) * 0.28;
          sm.vx = 0.16 + Math.random() * 0.14;
          sm.vy = 0.72 + Math.random() * 0.24;
          sm.vz = -0.09 + (Math.random() - 0.5) * 0.12;
        }
        const p = sm.age / sm.life;
        sm.x += (sm.vx + windDirX * windSpeed * 0.85) * delta;
        sm.y += sm.vy * delta;
        sm.z += (sm.vz + windDirZ * windSpeed * 0.85) * delta;
        smPos.setXYZ(i, sm.x, baseY + sm.y, sm.z);
        const fade = Math.sin(p * Math.PI);
        const c = baseTone * fade;
        smCol.setXYZ(i, c * 0.9, c * 0.95, c * 1.04);
      }
      smPos.needsUpdate = true;
      smCol.needsUpdate = true;
    }

    // 3e. Campfire Layer 3c — Upper translucent smoke wisps trailing high into winter mist
    this.steamPts.visible = hearthAlive;
    if (hearthAlive) {
      const steamBudget = hearthBudget.steam;
      this.steamGeo.setDrawRange(0, steamBudget);
      this.steamMat.opacity = 0.08 * Math.max(0.3, fuelRatio);
      const stPos = this.steamGeo.attributes.position as THREE.BufferAttribute;
      const stCol = this.steamGeo.attributes.color as THREE.BufferAttribute;
      const wispTone = nightBlend > 0.5 ? 0.32 : 0.56;
      for (let i = 0; i < steamBudget; i++) {
        const st = this.steamPuffs[i];
        st.age += delta;
        if (st.age >= st.life) {
          st.age = 0;
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 0.24;
          st.x = Math.cos(a) * r + 0.12;
          st.y = 1.65;
          st.z = Math.sin(a) * r - 0.06;
          st.vx = 0.18 + (Math.random() - 0.5) * 0.1;
          st.vy = 0.58 + Math.random() * 0.18;
          st.vz = -0.08 + (Math.random() - 0.5) * 0.08;
        }
        const p = st.age / st.life;
        st.x += (st.vx + Math.sin(elapsed * 2.1 + i) * 0.05) * delta;
        st.y += st.vy * delta;
        st.z += st.vz * delta;
        stPos.setXYZ(i, st.x, baseY + st.y, st.z);
        const fade = Math.sin(p * Math.PI);
        const c = wispTone * fade;
        stCol.setXYZ(i, c * 0.92, c * 0.96, c * 1.05);
      }
      stPos.needsUpdate = true;
      stCol.needsUpdate = true;
    }

    // 5. Update Instanced Impact Burst Chips
    let activeChipCount = 0;
    for (let i = 0; i < MAX_CHIPS; i++) {
      const c = this.chips[i];
      if (!c.active) continue;
      c.age += delta;
      if (c.age >= c.life) {
        c.active = false;
        continue;
      }
      c.vy -= 15 * delta;
      c.x += c.vx * delta;
      c.y += c.vy * delta;
      c.z += c.vz * delta;
      const gy = groundHeightAt(c.x, c.z) + 0.04;
      if (c.y < gy) {
        c.y = gy;
        c.vy = Math.abs(c.vy) * 0.32;
        c.vx *= 0.6;
        c.vz *= 0.6;
      }
      c.angX += c.rx * delta;
      c.angY += c.ry * delta;
      const shrink = 1 - Math.pow(c.age / c.life, 2);
      _dummy.position.set(c.x, c.y, c.z);
      _dummy.rotation.set(c.angX, c.angY, 0);
      _dummy.scale.setScalar(Math.max(0.05, shrink * c.baseScale));
      _dummy.updateMatrix();
      this.chipInst.setMatrixAt(activeChipCount, _dummy.matrix);
      _color.setHex(c.colorHex);
      this.chipInst.setColorAt(activeChipCount, _color);
      activeChipCount++;
    }
    this.chipInst.count = activeChipCount;
    this.chipInst.visible = activeChipCount > 0;
    if (activeChipCount > 0) {
      this.chipInst.instanceMatrix.needsUpdate = true;
      if (this.chipInst.instanceColor) this.chipInst.instanceColor.needsUpdate = true;
    }

    // 6. Update Instanced Footprints (skipped on Low)
    const showFootprints = quality !== 'low';
    if (!showFootprints) {
      this.fpInst.visible = false;
      this.fpInst.count = 0;
    } else {
      let activeFpCount = 0;
      for (let i = 0; i < MAX_FOOTPRINTS; i++) {
        const fp = this.footprints[i];
        if (!fp.active) continue;
        fp.age += delta;
        if (fp.age >= fp.life) {
          fp.active = false;
          continue;
        }
        const fade = 1 - fp.age / fp.life;
        _dummy.position.set(fp.x, fp.y, fp.z);
        _dummy.rotation.set(0, fp.rotY, 0);
        _dummy.scale.setScalar(0.65 + fade * 0.35);
        _dummy.updateMatrix();
        this.fpInst.setMatrixAt(activeFpCount, _dummy.matrix);
        activeFpCount++;
      }
      this.fpInst.count = activeFpCount;
      this.fpInst.visible = activeFpCount > 0;
      if (activeFpCount > 0) {
        this.fpInst.instanceMatrix.needsUpdate = true;
      }
    }

    // 7. Update Cold Breath Vapor & Snow Dust Puffs
    const brPos = this.breathGeo.attributes.position as THREE.BufferAttribute;
    const brCol = this.breathGeo.attributes.color as THREE.BufferAttribute;
    let activeBreathCount = 0;
    for (let i = 0; i < MAX_BREATH; i++) {
      const bp = this.breathPuffs[i];
      if (!bp.active) continue;
      bp.age += delta;
      if (bp.age >= bp.life) {
        bp.active = false;
        continue;
      }
      const t = bp.age / bp.life;
      bp.vx *= Math.max(0.2, 1 - delta * 1.8);
      bp.vz *= Math.max(0.2, 1 - delta * 1.8);
      bp.x += (bp.vx + windDirX * windSpeed * 0.55) * delta;
      bp.y += bp.vy * (1 - t * 0.55) * delta;
      bp.z += (bp.vz + windDirZ * windSpeed * 0.55) * delta;
      const fade = Math.sin(t * Math.PI) * bp.intensity;
      brPos.setXYZ(activeBreathCount, bp.x, bp.y, bp.z);
      brCol.setXYZ(activeBreathCount, 0.88 * fade, 0.94 * fade, 1.0 * fade);
      activeBreathCount++;
    }
    this.breathGeo.setDrawRange(0, activeBreathCount);
    this.breathPts.visible = activeBreathCount > 0;
    if (activeBreathCount > 0) {
      brPos.needsUpdate = true;
      brCol.needsUpdate = true;
    }
  }

  public dispose() {
    this.motesGeo.dispose();
    this.motesMat.dispose();
    this.fogGeo.dispose();
    this.fogMat.dispose();
    this.snowGeo.dispose();
    this.snowMat.dispose();
    this.coreFlameGeo.dispose();
    this.coreFlameMat.dispose();
    this.outerFlameGeo.dispose();
    this.outerFlameMat.dispose();
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.steamGeo.dispose();
    this.steamMat.dispose();
    this.chipGeo.dispose();
    this.chipMat.dispose();
    this.chipInst.dispose();
    this.fpGeo.dispose();
    this.fpMat.dispose();
    this.fpInst.dispose();
    this.breathGeo.dispose();
    this.breathMat.dispose();
  }
}
