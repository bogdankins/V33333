import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  HOTBAR_SIZE,
  LEAN_TO_SHELTER_WIND_SHIELD,
  PLAYER_COLORS,
  WORLD_RADIUS,
  findCoveringLeanToShelter,
  getHearthSafeRadius,
  groundHeightAt,
  isDuskPhase,
  resolvePlayerSkin,
  stepPlayerMovement,
  waterDepthAt,
  waterSurfaceYAt,
  type CameraPreset,
  type GameEvent,
  type GameSnapshot,
  type GraphicsQuality,
  type PlayerMoveResult,
  type PlayerSkinId,
  type PlayerState,
  type ResourceNodeState,
  type StructureKind,
  type StructureState,
  type ToolMode,
  type WeatherState,
} from '../shared/gameTypes';
import {
  DEFAULT_RENDER_DISTANCE,
  MAX_WIND_SHIELD,
  NEAR_TREE_SHADOW_DIST,
  PERF_STATS_INTERVAL_MS,
  computeBlizzardStrength,
  computeCinematicSunDirection,
  computeEmberPulse,
  computeFirstPersonHandMotion,
  computeFrostIntensity,
  computeHearthLightState,
  computeHeightFogParams,
  computeHypothermiaTremor,
  computeOvercastStrength,
  computeRenderDistanceParams,
  computeToneMappingExposure,
  computeWeatherFogDensity,
  computeWindShaderStrength,
  createWindSmootherState,
  getRenderQualityConfig,
  shouldRebuildResourceInstances,
  snapDirectionalShadowTarget,
  stepWindSmoother,
  type FirstPersonHandMotion,
  type HearthLightState,
  type HeightFogParams,
  type HypothermiaTremor,
  type RenderDistanceParams,
  type RenderPerfStats,
  type Vec3Out,
} from './atmosphere';
import { createSharedWinterShaderUniforms } from './winterShaders';
import { soundEngine } from './audio';
import {
  buildObjectBVH,
  disposeObjectBVH,
  installMeshBVH,
  raycastBVHFirstHit,
} from './bvh';
import { createRichEnvironment } from './environment';
import {
  createEnemyModel,
  createFirstPersonViewModel,
  createFlareVisual,
  createHearthModel,
  createInstancedResourcePool,
  createPlayerModel,
  createStructureModel,
  createVrmHandItemsKit,
  disposeModelPool,
  disposePlayerRig,
  type EnemyRig,
  type FirstPersonViewModelRig,
  type FlareRig,
  type PlayerRig,
  type VrmHandItemsKit,
} from './models';
import { ParticleSystem } from './particles';
import { createProceduralTextures } from './textures';
import {
  disposeVrmFirstPersonRig,
  loadVrmFirstPersonRig,
  updateVrmFirstPersonRig,
  updateVrmRuntime,
  type VrmAnimParams,
  type VrmFirstPersonAnimInput,
  type VrmFirstPersonRig,
} from './vrm';

interface SurvivalSceneProps {
  snapshotRef: React.MutableRefObject<GameSnapshot | null>;
  eventsQueueRef: React.MutableRefObject<GameEvent[]>;
  perfStatsRef?: React.MutableRefObject<RenderPerfStats>;
  localPlayerId: string;
  activeTool: ToolMode;
  cameraPreset: CameraPreset;
  graphicsQuality: GraphicsQuality;
  renderDistance: number;
  inGame: boolean;
  inventoryOpen: boolean;
  onInput: (input: {
    moveX: number;
    moveZ: number;
    rotY: number;
    sprint: boolean;
    jump: boolean;
    tool: ToolMode;
    seq?: number;
    windShield?: number;
  }) => void;
  onAttackStart: () => void;
  onAction: (
    aimX: number,
    aimZ: number,
    mode?: 'axe' | 'bow',
    attackType?: 'combo' | 'heavy',
    comboIndex?: number
  ) => void;
  onBuild: (kind: StructureKind, x: number, z: number, rotY: number) => void;
  onPing: (x: number, z: number) => void;
  onWhistle: () => void;
  onStoke: () => void;
  onEat: () => void;
  onCook: () => void;
  onSelectSlot: (slot: number) => void;
  onUseSlot: (slot?: number) => void;
  onPointerLockChange: (locked: boolean) => void;
}

// Pre-allocated module-scope helpers for zero GC in render loop
const _vec3 = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camLookAt = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _mouseNdc = new THREE.Vector2(0, 0);
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _planeNormal = new THREE.Vector3(0, 1, 0);
const _hitPoint = new THREE.Vector3();
const _daySky = new THREE.Color(0x9cb8cc);
const _duskSky = new THREE.Color(0x8a5b50);
const _nightSky = new THREE.Color(0x0d1f36);
const _blizzardDayFog = new THREE.Color(0xa6b8c8);
const _blizzardNightFog = new THREE.Color(0x16263b);
const _daySun = new THREE.Color(0xffd6a5);
const _duskSun = new THREE.Color(0xf4a56c);
const _moonLight = new THREE.Color(0x6b8fb5);
const _tmpColor = new THREE.Color();
const _sunDir = new THREE.Vector3(0.76, 0.39, 0.51).normalize();
const _resDummy = new THREE.Object3D();
const _stepOut: PlayerMoveResult = { x: 0, z: 0, vx: 0, vz: 0 };
const _fpVec = { fwdX: 0, fwdZ: -1, rightX: 1, rightZ: 0, rotY: 0 };
const _aimDir = { dx: 0, dz: 1, rotY: 0 };
const _rayHits: THREE.Intersection[] = [];
const _windRayOrigin = new THREE.Vector3();
const _windRayDir = new THREE.Vector3();
const _windOccluders: THREE.Object3D[] = [];
const _listenerFwd = new THREE.Vector3();
const _listenerUp = new THREE.Vector3();
const _fireWarm = new THREE.Color(0xff5500);
const _fireHot = new THREE.Color(0xff9d47);
const _hearthLightState: HearthLightState = {
  flicker: 1,
  offsetX: 0,
  offsetY: 0,
  offsetZ: 0,
  colorBlend: 0.5,
};
const _heightFogParams: HeightFogParams = {
  density: 0.006,
  falloff: 0.08,
};
const _sunVecOut: Vec3Out = { x: 0.76, y: 0.39, z: 0.51 };
const _shadowTargetOut: Vec3Out = { x: 0, y: 0, z: 0 };
const _tremorOut: HypothermiaTremor = {
  posX: 0,
  posY: 0,
  pitchRad: 0,
  rollRad: 0,
  desaturate: 0,
};
const _handMotion: FirstPersonHandMotion = {
  posX: 0,
  posY: 0,
  posZ: 0,
  rotX: 0,
  rotY: 0,
  rotZ: 0,
};
const _distParams: RenderDistanceParams = {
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
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const EMPTY_RESOURCES: ResourceNodeState[] = [];
const EMPTY_STRUCTURES: StructureState[] = [];
const _inputPayload: {
  moveX: number;
  moveZ: number;
  rotY: number;
  sprint: boolean;
  jump: boolean;
  tool: ToolMode;
  seq: number;
  windShield: number;
} = {
  moveX: 0,
  moveZ: 0,
  rotY: 0,
  sprint: false,
  jump: false,
  tool: 'axe',
  seq: 0,
  windShield: 0,
};

function disposeUnpooledObject(root: THREE.Object3D): void {
  disposeObjectBVH(root);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      if (m.geometry && !m.geometry.userData.pooled) m.geometry.dispose();
      if (Array.isArray(m.material)) {
        for (let i = 0; i < m.material.length; i++) {
          const mat = m.material[i];
          if (mat && !mat.userData.pooled) mat.dispose();
        }
      } else if (m.material && !m.material.userData.pooled) {
        m.material.dispose();
      }
    }
  });
}

function createOutdoorEnvironmentTexture(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skySphere = new THREE.Mesh(
    new THREE.SphereGeometry(20, 24, 14),
    new THREE.MeshBasicMaterial({ color: 0x546373, side: THREE.BackSide })
  );
  const horizonBand = new THREE.Mesh(
    new THREE.CylinderGeometry(18, 18, 8, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9eaab5, side: THREE.BackSide })
  );
  horizonBand.position.y = -1;
  const groundDisc = new THREE.Mesh(
    new THREE.CircleGeometry(19, 24),
    new THREE.MeshBasicMaterial({ color: 0x43515f, side: THREE.DoubleSide })
  );
  groundDisc.rotation.x = -Math.PI / 2;
  groundDisc.position.y = -5;
  const sunBounce = new THREE.Mesh(
    new THREE.SphereGeometry(3.2, 12, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.35, 2.5) })
  );
  sunBounce.position.set(11, 8, 8);

  envScene.add(skySphere, horizonBand, groundDisc, sunBounce);
  const tex = pmrem.fromScene(envScene, 0.04).texture;

  envScene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return tex;
}

interface FloatingPopup {
  id: number;
  x: number;
  y: number;
  z: number;
  text: string;
  color: string;
  bornAt: number;
}

export const SurvivalScene: React.FC<SurvivalSceneProps> = ({
  snapshotRef,
  eventsQueueRef,
  perfStatsRef,
  localPlayerId,
  activeTool,
  cameraPreset,
  graphicsQuality,
  renderDistance,
  inGame,
  inventoryOpen,
  onInput,
  onAttackStart,
  onAction,
  onBuild,
  onPing,
  onWhistle,
  onStoke,
  onEat,
  onCook,
  onSelectSlot,
  onUseSlot,
  onPointerLockChange,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelsLayerRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);

  const propsRef = useRef({
    perfStatsRef,
    localPlayerId,
    activeTool,
    cameraPreset,
    graphicsQuality,
    renderDistance,
    inGame,
    inventoryOpen,
    onInput,
    onAttackStart,
    onAction,
    onBuild,
    onPing,
    onWhistle,
    onStoke,
    onEat,
    onCook,
    onSelectSlot,
    onUseSlot,
    onPointerLockChange,
  });
  propsRef.current = {
    perfStatsRef,
    localPlayerId,
    activeTool,
    cameraPreset,
    graphicsQuality,
    renderDistance,
    inGame,
    inventoryOpen,
    onInput,
    onAttackStart,
    onAction,
    onBuild,
    onPing,
    onWhistle,
    onStoke,
    onEat,
    onCook,
    onSelectSlot,
    onUseSlot,
    onPointerLockChange,
  };

  useEffect(() => {
    if (inventoryOpen && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }, [inventoryOpen]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    installMeshBVH();
    _raycaster.firstHitOnly = true;

    // 1. Software WebGL detection
    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const initialQuality = propsRef.current.graphicsQuality;
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl && initialQuality === 'high',
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.1;
    const initDprCap = isSoftwareGl
      ? 1.0
      : initialQuality === 'low'
        ? 1.0
        : initialQuality === 'medium'
          ? 1.15
          : 1.25;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Math.min(initDprCap, 1.25)));
    renderer.shadowMap.enabled = !isSoftwareGl && initialQuality !== 'low';
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight
    );
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Optional URL preview overrides (used exclusively for automated day/night/blizzard visual inspection)
    const previewSearch =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const previewPhase = previewSearch?.get('previewPhase');
    const previewWeatherParam = previewSearch?.get('previewWeather');
    const previewWeatherOverride: WeatherState | null =
      previewWeatherParam === 'CLEAR' ||
      previewWeatherParam === 'OVERCAST' ||
      previewWeatherParam === 'SNOWFALL' ||
      previewWeatherParam === 'BLIZZARD'
        ? {
            current: previewWeatherParam,
            next: previewWeatherParam,
            weatherBlend: 0,
            windSpeed:
              previewWeatherParam === 'BLIZZARD'
                ? 0.96
                : previewWeatherParam === 'SNOWFALL'
                  ? 0.58
                  : previewWeatherParam === 'OVERCAST'
                    ? 0.36
                    : 0.16,
            windDirX: 0.84,
            windDirZ: 0.54,
            windAngle: 0.57,
            temperatureC: previewWeatherParam === 'BLIZZARD' ? -22 : -6,
          }
        : null;
    const previewFrostParam = previewSearch?.get('previewFrost');
    const previewFrostOverride =
      previewFrostParam !== null && Number.isFinite(Number(previewFrostParam))
        ? THREE.MathUtils.clamp(Number(previewFrostParam), 0, 1)
        : null;
    const previewForceShadows = previewSearch?.get('previewShadows') === '1';

    // 2. Scene, Camera & Cold Overcast Carpathian IBL Environment + FogExp2
    const scene = new THREE.Scene();
    scene.background = _daySky.clone();
    scene.fog = new THREE.FogExp2(_daySky.getHex(), 0.008);

    const envTex = createOutdoorEnvironmentTexture(renderer);
    scene.environment = envTex;
    scene.environmentIntensity = 0.65;

    const camera = new THREE.PerspectiveCamera(
      66,
      (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
      0.08,
      140
    );
    camera.rotation.order = 'YXZ';
    camera.position.set(0, 6.5, 11.5);
    _camLookAt.set(0, 1.1, 0);
    camera.lookAt(_camLookAt);
    scene.add(camera);

    // 3. Cinematic The Long Dark / Firewatch Lighting Rig
    // HemisphereLight: cool-blue sky #7aa2c4, deep cool-slate ground #2c3e55 so sunlit snow pops warmly against rich blue shadows
    const hemiLight = new THREE.HemisphereLight(0x7aa2c4, 0x2c3e55, 0.44);
    scene.add(hemiLight);

    // Low-angle DirectionalLight (18°-24° daytime elevation for long diagonal spruce shadows across snow)
    const sunLight = new THREE.DirectionalLight(0xffd6a5, 1.68);
    sunLight.position.set(34, 15, 22);
    sunLight.castShadow = !isSoftwareGl || previewForceShadows;
    sunLight.shadow.mapSize.width = 1536;
    sunLight.shadow.mapSize.height = 1536;
    sunLight.shadow.radius = 2.8;
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 148;
    sunLight.shadow.camera.left = -42;
    sunLight.shadow.camera.right = 42;
    sunLight.shadow.camera.top = 42;
    sunLight.shadow.camera.bottom = -42;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x6b8fb5, 0.18);
    rimLight.position.set(-20, 14, -24);
    scene.add(rimLight);

    const playerEmberLight = new THREE.PointLight(0xd98a4a, 0, 8.5, 1.7);
    playerEmberLight.castShadow = false;
    scene.add(playerEmberLight);

    // 4. Shared Winter GLSL Uniforms, Procedural Textures, Rich Environment, Hearth, ParticleSystem, Instanced Resources
    const sharedShaders = createSharedWinterShaderUniforms();
    const textures = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());
    const richEnv = createRichEnvironment(textures, sharedShaders);
    scene.add(richEnv.group);

    const instancedResources = createInstancedResourcePool(textures, sharedShaders);
    instancedResources.group.traverse((obj) => {
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
    });
    scene.add(instancedResources.group);

    const hearthRig = createHearthModel(textures);
    hearthRig.group.position.set(0, groundHeightAt(0, 0), 0);
    scene.add(hearthRig.group);

    const particles = new ParticleSystem(textures);
    scene.add(particles.group);

    // Build preview ghosts (pre-indexed tuple array avoids Object.entries GC in tick)
    const buildGhosts: Record<StructureKind, THREE.Group> = {
      wall: createStructureModel('wall', textures, true),
      tower: createStructureModel('tower', textures, true),
      tent: createStructureModel('tent', textures, true),
      trap: createStructureModel('trap', textures, true),
      shelter: createStructureModel('shelter', textures, true),
    };
    const ghostEntries: Array<[StructureKind, THREE.Group]> = [
      ['wall', buildGhosts.wall],
      ['tower', buildGhosts.tower],
      ['tent', buildGhosts.tent],
      ['trap', buildGhosts.trap],
      ['shelter', buildGhosts.shelter],
    ];
    for (let i = 0; i < ghostEntries.length; i++) {
      ghostEntries[i][1].visible = false;
      scene.add(ghostEntries[i][1]);
    }

    // Dynamic entity pools & First-person viewmodels (true VRM arms + fallback arms)
    let fpViewModel: FirstPersonViewModelRig | null = null;
    let fpViewModelSlot = -1;
    let fpViewModelSkinId: PlayerSkinId | null = null;
    let fpVrmRig: VrmFirstPersonRig | null = null;
    let fpVrmKit: VrmHandItemsKit | null = null;
    let fpVrmRequestedSkinId: PlayerSkinId | null = null;
    let fpVrmLoadToken = 0;

    const disposeLocalFpVrm = () => {
      fpVrmLoadToken++;
      if (fpVrmRig) {
        camera.remove(fpVrmRig.root);
        disposeVrmFirstPersonRig(fpVrmRig);
        fpVrmRig = null;
      }
      if (fpVrmKit) {
        disposeUnpooledObject(fpVrmKit.group);
        fpVrmKit = null;
      }
    };

    const playerRigs = new Map<string, PlayerRig>();
    const vrmAnimScratch: VrmAnimParams = {
      elapsed: 0,
      slot: 0,
      speed: 0,
      isMoving: false,
      isSwinging: false,
      swingProgress: 0,
      isBow: false,
      downed: false,
      cameraDist: 0,
      frameIndex: 0,
    };
    const fpVrmAnimScratch: VrmFirstPersonAnimInput = {
      elapsed: 0,
      stepPhase: 0,
      walkBlend: 0,
      sprintBlend: 0,
      swayYaw: 0,
      swayPitch: 0,
      isSwinging: false,
      isCharging: false,
      chargeRatio: 0,
      swingProgress: 0,
      attackType: 'combo',
      comboIndex: 0,
      usingBow: false,
      usingTorch: false,
      usingFlare: false,
      holdingItem: false,
      armDownSign: 1,
    };
    const playerNameEls = new Map<
      string,
      {
        el: HTMLDivElement;
        text: string;
        color: string;
        opacity: string;
        visible: boolean;
        lastTransform: string;
      }
    >();
    const resWobbleMap = new Map<string, { wobble: number; dx: number; dz: number }>();
    const structureMeshes = new Map<string, THREE.Group>();
    const flareRigs = new Map<string, FlareRig>();
    const enemyRigs = new Map<string, EnemyRig>();
    const projectileMeshes = new Map<string, THREE.Mesh>();
    const pingMeshes = new Map<string, THREE.Group>();
    const popups: FloatingPopup[] = [];
    const popupEls = new Map<
      number,
      { el: HTMLDivElement; visible: boolean; lastTransform: string; lastOpacity: string }
    >();

    // Pre-allocated sets, resource metadata cache & shared projectile/ping resources to avoid GC churn
    const activeStructIds = new Set<string>();
    const activeFlareIds = new Set<string>();
    const activePlayerIds = new Set<string>();
    const activeEnemyIds = new Set<string>();
    const activeProjIds = new Set<string>();
    const activePingIds = new Set<string>();
    const resMetaCache = new Map<
      string,
      {
        groundY: number;
        baseYaw: number;
        tiltX: number;
        tiltZ: number;
        scaleY: number;
        r: number;
        g: number;
        b: number;
      }
    >();
    let lastResourcesArr: ResourceNodeState[] | null = null;
    let lastResRoomId: string | null = null;
    let lastResStartedAt = 0;
    let lastResX = Infinity;
    let lastResZ = Infinity;
    let lastResShadows = false;
    let lastResQuality: GraphicsQuality | null = null;
    let lastResDist = -1;
    let viewW = container.clientWidth || window.innerWidth;
    let viewH = container.clientHeight || window.innerHeight;

    let appliedQuality: GraphicsQuality | null = null;
    let appliedCameraFar = -1;
    let shadowFrameCounter = 0;
    let lastShadowLightX = Number.NaN;
    let lastShadowLightZ = Number.NaN;
    let lastShadowSunY = Number.NaN;
    let lastShadowResCount = -1;
    let lastShadowStructCount = -1;
    let shadowForceNext = true;
    let shadowHasDynamicMotion = false;
    let lastSplashAt = 0;

    const applyGraphicsQuality = (q: GraphicsQuality) => {
      appliedQuality = q;
      const cfg = getRenderQualityConfig(q);
      const distParams = computeRenderDistanceParams(
        propsRef.current.renderDistance ?? DEFAULT_RENDER_DISTANCE,
        q,
        _distParams
      );
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      viewW = w;
      viewH = h;
      const dprCap = isSoftwareGl ? 1.0 : Math.min(cfg.dprCap, 1.25);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
      renderer.setSize(w, h);

      const shadowsOn = !isSoftwareGl || previewForceShadows;
      renderer.shadowMap.enabled = shadowsOn;
      renderer.shadowMap.autoUpdate = shadowsOn && (q === 'high' || previewForceShadows);
      renderer.shadowMap.needsUpdate = shadowsOn;

      if (shadowsOn) {
        const targetShadowMapSize =
          isSoftwareGl && previewForceShadows ? Math.min(1024, cfg.shadowMapSize) : cfg.shadowMapSize;
        if (
          sunLight.shadow.mapSize.width !== targetShadowMapSize ||
          sunLight.shadow.mapSize.height !== targetShadowMapSize
        ) {
          if (sunLight.shadow.map) {
            sunLight.shadow.map.dispose();
            sunLight.shadow.map = null;
          }
          sunLight.shadow.mapSize.width = targetShadowMapSize;
          sunLight.shadow.mapSize.height = targetShadowMapSize;
        }
        const half = cfg.shadowFrustumHalf;
        sunLight.shadow.camera.left = -half;
        sunLight.shadow.camera.right = half;
        sunLight.shadow.camera.top = half;
        sunLight.shadow.camera.bottom = -half;
        sunLight.shadow.camera.near = 2;
        sunLight.shadow.camera.far = 148;
        sunLight.shadow.camera.updateProjectionMatrix();
        sunLight.shadow.bias = -0.0005;
        sunLight.shadow.normalBias = 0.04;
        sunLight.shadow.radius = q === 'low' ? 1.5 : q === 'medium' ? 2.4 : 2.8;
      } else if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }

      shadowForceNext = shadowsOn;
      sunLight.castShadow = shadowsOn;
      instancedResources.setTreeNearShadows(shadowsOn && q !== 'low');
      camera.far = distParams.cameraFar;
      appliedCameraFar = distParams.cameraFar;
      camera.updateProjectionMatrix();
    };
    applyGraphicsQuality(propsRef.current.graphicsQuality);
    const orbGeo = new THREE.SphereGeometry(0.18, 8, 8);
    const arrowGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.78, 6);
    arrowGeo.rotateX(Math.PI / 2);
    const projMats = new Map<number, THREE.MeshBasicMaterial>();
    const getProjMat = (hex: number) => {
      let m = projMats.get(hex);
      if (!m) {
        m = new THREE.MeshBasicMaterial({ color: hex });
        projMats.set(hex, m);
      }
      return m;
    };
    const pingBeamGeo = new THREE.CylinderGeometry(0.12, 0.32, 6, 8);
    const pingRingGeo = new THREE.RingGeometry(0.65, 0.85, 20);
    const pingMats = new Map<string, THREE.MeshBasicMaterial>();
    const getPingMat = (color: string) => {
      let m = pingMats.get(color);
      if (!m) {
        m = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.55,
        });
        pingMats.set(color, m);
      }
      return m;
    };

    let activeSessionRoomId: string | null = null;
    let activeSessionStartedAt = 0;

    const clearSessionDynamicEntities = (disposeViewModel = false) => {
      for (const mesh of structureMeshes.values()) {
        scene.remove(mesh);
        disposeUnpooledObject(mesh);
      }
      structureMeshes.clear();

      for (const rig of playerRigs.values()) {
        disposePlayerRig(rig);
        scene.remove(rig.group);
        disposeUnpooledObject(rig.group);
      }
      playerRigs.clear();

      for (const entry of playerNameEls.values()) {
        entry.el.remove();
      }
      playerNameEls.clear();

      for (const rig of enemyRigs.values()) {
        scene.remove(rig.group);
        rig.furMat.dispose();
        rig.eyeGlowMats?.forEach((m) => m.dispose());
        disposeUnpooledObject(rig.group);
      }
      enemyRigs.clear();

      for (const mesh of projectileMeshes.values()) {
        scene.remove(mesh);
      }
      projectileMeshes.clear();

      for (const ping of pingMeshes.values()) {
        scene.remove(ping);
      }
      pingMeshes.clear();

      for (const fRig of flareRigs.values()) {
        scene.remove(fRig.group);
        (fRig.haloSprite.material as THREE.Material).dispose();
        (fRig.coreSprite.material as THREE.Material).dispose();
        disposeUnpooledObject(fRig.group);
      }
      flareRigs.clear();

      for (const entry of popupEls.values()) {
        entry.el.remove();
      }
      popups.length = 0;
      popupEls.clear();

      resWobbleMap.clear();
      resMetaCache.clear();
      lastResourcesArr = null;
      lastResRoomId = null;
      lastResStartedAt = 0;
      lastResX = Infinity;
      lastResZ = Infinity;
      predInitialized = false;
      predHistHead = 0;
      predHistLen = 0;
      lastAckProcessed = 0;
      particles.resetDynamic();

      if (disposeViewModel) {
        if (fpViewModel) {
          camera.remove(fpViewModel.group);
          disposeUnpooledObject(fpViewModel.group);
          fpViewModel = null;
          fpViewModelSlot = -1;
          fpViewModelSkinId = null;
        }
        disposeLocalFpVrm();
        fpVrmRequestedSkinId = null;
      }
    };

    let popupIdSeq = 1;
    let lastWaveNotified = '';
    let cameraShake = 0;
    let camKickPitch = 0;
    let camKickRoll = 0;
    let nextBreathAt = 0;

    // Client-side prediction & lag-compensation state (fixed 64-slot ring buffer, zero GC)
    let prevSnapObj: GameSnapshot | null = null;
    let lastSnapReceivedAt = performance.now();
    let predInitialized = false;
    let predX = 0;
    let predZ = 0;
    let predVx = 0;
    let predVz = 0;
    let predY = 0;
    let predVY = 0;
    let wasJumping = false;
    let windShield = 0;
    let windShieldTarget = 0;
    let lastWindRayAt = 0;
    let lastSentWindShield = 0;
    let inputSeq = 0;
    let lastAckProcessed = 0;
    const PRED_HIST_CAP = 64;
    const predHistBuf: { seq: number; x: number; z: number }[] = Array.from(
      { length: PRED_HIST_CAP },
      () => ({ seq: 0, x: 0, z: 0 })
    );
    let predHistHead = 0;
    let predHistLen = 0;
    let lastSentMoveX = 0;
    let lastSentMoveZ = 0;
    let lastSentRotY = 0;
    let lastSentSprint = false;
    let lastSentJump = false;
    let lastSentTool: ToolMode = 'axe';
    let localSwingAt = 0;
    let localSwingTimeOffset = 0;
    let leftMouseDownAt: number | null = null;
    let nextComboIndex = 0;
    let lastComboAt = 0;
    let hitStopTimer = 0;
    let sprintBlend = 0;
    let fpWalkBlend = 0;
    const windSmoother = createWindSmootherState();

    // Pre-compile WebGL shaders once on startup to eliminate first camera-turn micro-stutters
    if (!isSoftwareGl) {
      try {
        renderer.compile(scene, camera);
      } catch {
        // Ignore compile fallback on restricted contexts
      }
    }

    // 5. Input & First-Person Look State
    const keys: Record<string, boolean> = {};
    const aimWorld = { x: 0, z: 4 };
    let isPointerInside = false;
    let isPointerLocked = false;
    let fpInitialized = false;
    let fpYaw = 0;
    let fpPitch = -0.14;
    let fpCamInitialized = false;
    let fpCamX = 0;
    let fpCamY = 0;
    let fpCamZ = 0;
    let fpCamYaw = 0;
    let fpCamPitch = -0.14;
    let swayYaw = 0;
    let swayPitch = 0;
    let swayTargetYaw = 0;
    let swayTargetPitch = 0;
    let fpStepPhase = 0;
    let dragLookActive = false;
    let dragButton = -1;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragLastX = 0;
    let dragLastY = 0;
    let dragDistance = 0;
    const remoteSwingSeenAt = new Map<string, number>();
    const remoteSwingTypeSeen = new Map<string, string>();

    const updateFirstPersonVectors = () => {
      const fwdX = -Math.sin(fpYaw);
      const fwdZ = -Math.cos(fpYaw);
      _fpVec.fwdX = fwdX;
      _fpVec.fwdZ = fwdZ;
      _fpVec.rightX = Math.cos(fpYaw);
      _fpVec.rightZ = -Math.sin(fpYaw);
      _fpVec.rotY = Math.atan2(fwdX, fwdZ);
      return _fpVec;
    };

    const updateAimFromCenterRay = () => {
      const snap = snapshotRef.current;
      const myId = propsRef.current.localPlayerId;
      let me: PlayerState | undefined;
      if (snap) {
        for (let i = 0; i < snap.players.length; i++) {
          if (snap.players[i].id === myId) {
            me = snap.players[i];
            break;
          }
        }
      }
      const { fwdX, fwdZ } = updateFirstPersonVectors();
      if (!me) {
        aimWorld.x = fwdX * 4.5;
        aimWorld.z = fwdZ * 4.5;
        return;
      }

      const refX = predInitialized ? predX : me.x;
      const refZ = predInitialized ? predZ : me.z;
      const baseY = groundHeightAt(refX, refZ);
      _groundPlane.set(_planeNormal, -baseY);
      _mouseNdc.set(0, 0);
      _raycaster.setFromCamera(_mouseNdc, camera);
      if (_raycaster.ray.intersectPlane(_groundPlane, _hitPoint)) {
        const dx = _hitPoint.x - refX;
        const dz = _hitPoint.z - refZ;
        const d = Math.hypot(dx, dz);
        if (d >= 1.8 && d <= 7.8) {
          aimWorld.x = _hitPoint.x;
          aimWorld.z = _hitPoint.z;
          return;
        }
      }
      const fallbackDist = fpPitch < -0.55 ? 2.8 : 4.6;
      aimWorld.x = refX + fwdX * fallbackDist;
      aimWorld.z = refZ + fwdZ * fallbackDist;
    };

    const updateAimFromMouse = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _mouseNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _mouseNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      const baseH = predInitialized ? groundHeightAt(predX, predZ) : 0;
      _groundPlane.set(_planeNormal, -baseH);
      _raycaster.setFromCamera(_mouseNdc, camera);
      if (_raycaster.ray.intersectPlane(_groundPlane, _hitPoint)) {
        aimWorld.x = _hitPoint.x;
        aimWorld.z = _hitPoint.z;
      }
    };

    const getLocalAimDir = () => {
      if (propsRef.current.cameraPreset === 'firstperson') {
        const { fwdX, fwdZ, rotY } = updateFirstPersonVectors();
        _aimDir.dx = fwdX;
        _aimDir.dz = fwdZ;
        _aimDir.rotY = rotY;
        return _aimDir;
      }
      const snap = snapshotRef.current;
      const myId = propsRef.current.localPlayerId;
      let me: PlayerState | undefined;
      if (snap) {
        for (let i = 0; i < snap.players.length; i++) {
          if (snap.players[i].id === myId) {
            me = snap.players[i];
            break;
          }
        }
      }
      if (!me) {
        _aimDir.dx = 0;
        _aimDir.dz = 1;
        _aimDir.rotY = 0;
        return _aimDir;
      }
      const refX = predInitialized ? predX : me.x;
      const refZ = predInitialized ? predZ : me.z;
      const dx = aimWorld.x - refX;
      const dz = aimWorld.z - refZ;
      _aimDir.dx = dx;
      _aimDir.dz = dz;
      _aimDir.rotY = Math.hypot(dx, dz) > 0.15 ? Math.atan2(dx, dz) : me.rotY;
      return _aimDir;
    };

    const hasMeleeTargetHit = (
      snap: GameSnapshot,
      refX: number,
      refZ: number,
      aimDx: number,
      aimDz: number,
      heavy = false
    ): boolean => {
      const aimLen = Math.max(0.001, Math.hypot(aimDx, aimDz));
      const dirX = aimDx / aimLen;
      const dirZ = aimDz / aimLen;

      // 1. BVH-accelerated first-hit raycast in 1st-person against instanced resources
      if (propsRef.current.cameraPreset === 'firstperson') {
        _mouseNdc.set(0, 0);
        _raycaster.setFromCamera(_mouseNdc, camera);
        _rayOrigin.copy(_raycaster.ray.origin);
        _rayDir.copy(_raycaster.ray.direction);
        if (raycastBVHFirstHit(_raycaster, _rayOrigin, _rayDir, 0.05, 3.6, instancedResources.group, _rayHits)) {
          return true;
        }
      }

      // 2. Spatial reach + forward aim-cone check matching authoritative server hitboxes
      for (let i = 0; i < snap.enemies.length; i++) {
        const en = snap.enemies[i];
        const ex = en.x - refX;
        const ez = en.z - refZ;
        const d = Math.hypot(ex, ez);
        const hitRange = 3.3 * (heavy ? 1.35 : 1);
        if (d <= hitRange && (d < 0.85 || (ex * dirX + ez * dirZ) / d >= 0.28)) {
          return true;
        }
      }
      for (let i = 0; i < snap.resources.length; i++) {
        const res = snap.resources[i];
        if (res.respawnAt !== 0) continue;
        const rx = res.x - refX;
        const rz = res.z - refZ;
        const d = Math.hypot(rx, rz);
        const reach =
          ((res.kind === 'tree' || res.kind === 'rock' ? 3.25 : 2.9) + (res.scale - 1) * 0.45) *
          (heavy ? 1.35 : 1);
        if (d <= reach && (d < 1.15 || (rx * dirX + rz * dirZ) / d >= 0.35)) {
          return true;
        }
      }
      return false;
    };

    const triggerPrimaryAction = (
      attackType: 'combo' | 'heavy' = 'combo',
      playWhoosh = true
    ) => {
      const snap = snapshotRef.current;
      const myId = propsRef.current.localPlayerId;
      let me: PlayerState | undefined;
      if (snap) {
        for (let i = 0; i < snap.players.length; i++) {
          if (snap.players[i].id === myId) {
            me = snap.players[i];
            break;
          }
        }
      }
      if (!snap || !me || me.downed) return;
      const equipped = me.equippedItem ?? null;
      const { dx, dz, rotY } = getLocalAimDir();

      if (
        equipped === 'wall_kit' ||
        equipped === 'tower_kit' ||
        equipped === 'tent_kit' ||
        equipped === 'trap_kit' ||
        equipped === 'shelter_kit'
      ) {
        if (propsRef.current.cameraPreset === 'firstperson') {
          updateAimFromCenterRay();
        }
        const kind: StructureKind =
          equipped === 'wall_kit'
            ? 'wall'
            : equipped === 'tower_kit'
              ? 'tower'
              : equipped === 'tent_kit'
                ? 'tent'
                : equipped === 'shelter_kit'
                  ? 'shelter'
                  : 'trap';
        propsRef.current.onBuild(kind, aimWorld.x, aimWorld.z, rotY);
      } else if (
        equipped === 'berry' ||
        equipped === 'meat' ||
        equipped === 'cooked_meat' ||
        equipped === 'cooked_berry' ||
        equipped === 'healing_salve' ||
        equipped === 'ember_heart' ||
        equipped === 'ration'
      ) {
        propsRef.current.onUseSlot(me.activeSlot);
      } else if (equipped === 'flare') {
        const nowMs = Date.now();
        if (nowMs - localSwingAt >= 450) {
          localSwingAt = nowMs;
          propsRef.current.onAction(dx, dz, 'axe');
        }
      } else if (equipped === 'hunting_bow' || propsRef.current.activeTool === 'bow') {
        const nowMs = Date.now();
        if (nowMs - localSwingAt >= 430) {
          localSwingAt = nowMs;
          // BVH-accelerated obstacle line-of-sight spark feedback for bow shots
          const refX = predInitialized ? predX : me.x;
          const refZ = predInitialized ? predZ : me.z;
          const aimLen = Math.max(0.001, Math.hypot(dx, dz));
          _rayOrigin.set(refX, groundHeightAt(refX, refZ) + 1.25, refZ);
          _rayDir.set(dx / aimLen, 0, dz / aimLen);
          const bvhHit = raycastBVHFirstHit(
            _raycaster,
            _rayOrigin,
            _rayDir,
            0.35,
            18,
            instancedResources.group,
            _rayHits
          );
          if (bvhHit && bvhHit.distance < 3.2) {
            particles.spawnBurst(bvhHit.point.x, bvhHit.point.y, bvhHit.point.z, 0xe2e8f0, 4);
          }
        }
        propsRef.current.onAction(dx, dz, 'bow');
      } else {
        const nowMs = Date.now();
        const cooldown = attackType === 'heavy' ? 650 : 380;
        if (nowMs - localSwingAt >= cooldown) {
          localSwingAt = nowMs;
          localSwingTimeOffset = 0;
          if (nowMs - lastComboAt > 1300) nextComboIndex = 0;
          const comboIndex = nextComboIndex;
          nextComboIndex = (nextComboIndex + 1) % 3;
          lastComboAt = nowMs;
          const refX = predInitialized ? predX : me.x;
          const refZ = predInitialized ? predZ : me.z;
          const aimedAtTarget = hasMeleeTargetHit(snap, refX, refZ, dx, dz, attackType === 'heavy');
          if (playWhoosh || attackType === 'heavy') {
            soundEngine.playMeleeWhoosh(attackType === 'heavy', aimedAtTarget ? 0.15 : 0);
          }
          propsRef.current.onAction(dx, dz, 'axe', attackType, comboIndex);
          return;
        }
      }
    };

    const onPointerLockChangeEvent = () => {
      const locked = document.pointerLockElement === renderer.domElement;
      isPointerLocked = locked;
      propsRef.current.onPointerLockChange(locked);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      if (propsRef.current.inventoryOpen) {
        return;
      }
      soundEngine.unlock();
      keys[e.code] = true;

      if (e.code === 'Digit1') propsRef.current.onSelectSlot(0);
      else if (e.code === 'Digit2') propsRef.current.onSelectSlot(1);
      else if (e.code === 'Digit3') propsRef.current.onSelectSlot(2);
      else if (e.code === 'Digit4') propsRef.current.onSelectSlot(3);
      else if (e.code === 'Digit5') propsRef.current.onSelectSlot(4);
      else if (e.code === 'Digit6') propsRef.current.onSelectSlot(5);
      else if (e.code === 'Digit7') propsRef.current.onSelectSlot(6);
      else if (e.code === 'Digit8') propsRef.current.onSelectSlot(7);
      else if (e.code === 'Digit9') propsRef.current.onSelectSlot(8);
      else if (e.code === 'Digit0') propsRef.current.onSelectSlot(9);
      else if (e.code === 'KeyF') propsRef.current.onStoke();
      else if (e.code === 'KeyE') propsRef.current.onEat();
      else if (e.code === 'KeyR') propsRef.current.onCook();
      else if (e.code === 'KeyG') propsRef.current.onWhistle();
      else if (e.code === 'KeyP') {
        if (propsRef.current.cameraPreset === 'firstperson') {
          updateAimFromCenterRay();
        }
        propsRef.current.onPing(aimWorld.x, aimWorld.z);
      } else if (e.code === 'Space') {
        e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (propsRef.current.inventoryOpen) return;
      isPointerInside = true;
      if (propsRef.current.cameraPreset === 'firstperson') {
        if (isPointerLocked) {
          const sens = 0.0023;
          fpYaw -= e.movementX * sens;
          fpPitch = Math.max(-1.22, Math.min(1.15, fpPitch - e.movementY * sens));
          swayTargetYaw = THREE.MathUtils.clamp(swayTargetYaw - e.movementX * 0.00075, -0.065, 0.065);
          swayTargetPitch = THREE.MathUtils.clamp(swayTargetPitch - e.movementY * 0.00075, -0.055, 0.055);
        } else if (dragLookActive) {
          const dx = e.clientX - dragLastX;
          const dy = e.clientY - dragLastY;
          dragLastX = e.clientX;
          dragLastY = e.clientY;
          dragDistance += Math.hypot(dx, dy);
          fpYaw -= dx * 0.0046;
          fpPitch = Math.max(-1.22, Math.min(1.15, fpPitch - dy * 0.004));
          swayTargetYaw = THREE.MathUtils.clamp(swayTargetYaw - dx * 0.00125, -0.065, 0.065);
          swayTargetPitch = THREE.MathUtils.clamp(swayTargetPitch - dy * 0.00125, -0.055, 0.055);
        }
      } else {
        updateAimFromMouse(e.clientX, e.clientY);
      }
    };

    const canChargeMelee = (): boolean => {
      const snap = snapshotRef.current;
      const player = snap?.players.find((candidate) => candidate.id === propsRef.current.localPlayerId);
      return (
        player?.equippedItem === 'stone_axe' ||
        player?.equippedItem === 'improved_axe' ||
        player?.equippedItem === 'runic_axe'
      );
    };

    const beginLeftMouseHold = () => {
      if (!canChargeMelee()) return false;
      leftMouseDownAt = performance.now();
      localSwingTimeOffset = 0;
      propsRef.current.onAttackStart();
      soundEngine.playMeleeWhoosh();
      return true;
    };

    const onPointerDown = (e: PointerEvent) => {
      soundEngine.unlock();
      if (propsRef.current.inventoryOpen || !propsRef.current.inGame) return;
      if (propsRef.current.cameraPreset === 'firstperson') {
        if (isPointerLocked) {
          if (e.button === 2) {
            const { dx, dz } = getLocalAimDir();
            soundEngine.playBowDraw();
            propsRef.current.onAction(dx, dz, 'bow');
          } else if (e.button === 0) {
            if (!beginLeftMouseHold()) triggerPrimaryAction();
          }
          return;
        }

        // Attempt pointer lock on left-click in 1st-person mode, plus support drag-to-look fallback
        if (e.button === 0) {
          try {
            Promise.resolve(renderer.domElement.requestPointerLock?.()).catch(() => {});
          } catch {
            // Pointer lock may be blocked in certain sandboxed iframes; drag-look handles it
          }
        }
        dragLookActive = true;
        dragButton = e.button;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragLastX = e.clientX;
        dragLastY = e.clientY;
        dragDistance = 0;
        if (e.button === 0) beginLeftMouseHold();
        return;
      }

      updateAimFromMouse(e.clientX, e.clientY);
      const { dx } = getLocalAimDir();
      if (e.button === 2) {
        const { dz } = getLocalAimDir();
        propsRef.current.onAction(dx, dz, 'bow');
        return;
      }
      if (e.button === 0) {
        if (!beginLeftMouseHold()) triggerPrimaryAction();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const hadDrag = dragLookActive;
      const wasQuickClick = hadDrag &&
        dragDistance < 6 &&
        Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) < 6;
      const btn = dragButton;
      dragLookActive = false;
      dragButton = -1;

      if (leftMouseDownAt !== null) {
        const heldMs = performance.now() - leftMouseDownAt;
        leftMouseDownAt = null;
        if (propsRef.current.inGame && !propsRef.current.inventoryOpen) {
          if (propsRef.current.cameraPreset !== 'firstperson') {
            updateAimFromMouse(e.clientX, e.clientY);
          }
          triggerPrimaryAction(heldMs >= 600 ? 'heavy' : 'combo', false);
        }
        return;
      }

      if (!hadDrag) return;
      if (propsRef.current.cameraPreset === 'firstperson' && !isPointerLocked && wasQuickClick && propsRef.current.inGame) {
        if (btn === 2) {
          const { dx, dz } = getLocalAimDir();
          propsRef.current.onAction(dx, dz, 'bow');
        } else if (btn === 0) {
          triggerPrimaryAction('combo', false);
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    let lastWheelAt = 0;
    const onWheel = (e: WheelEvent) => {
      if (!propsRef.current.inGame || propsRef.current.inventoryOpen) return;
      if (Math.abs(e.deltaY) < 4) return;
      const now = performance.now();
      if (now - lastWheelAt < 55) return;
      lastWheelAt = now;
      const snap = snapshotRef.current;
      const localP = snap?.players.find((p) => p.id === propsRef.current.localPlayerId);
      if (!localP) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      const nextSlot = (localP.activeSlot + dir + HOTBAR_SIZE) % HOTBAR_SIZE;
      propsRef.current.onSelectSlot(nextSlot);
    };

    document.addEventListener('pointerlockchange', onPointerLockChangeEvent);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      viewW = w;
      viewH = h;
      const q = propsRef.current.graphicsQuality;
      const dprCap = isSoftwareGl ? 1.0 : q === 'low' ? 1.0 : q === 'medium' ? 1.15 : 1.25;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    // 6. Main Game & Render Loop
    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let smoothDt = 1 / 60;
    let lastInputSent = 0;
    let nightBlend = 0;
    let duskBlend = 0;
    let outsideDarkBlend = 0;
    let lastAmbienceAt = 0;
    let dynamicZoomOffset = 0;
    let perfFrames = 0;
    let perfAccumMs = 0;
    let perfLastSampleAt = performance.now();
    let frameCounter = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;
      frameCounter++;
      const now = performance.now();
      const rawDt = Math.max(0.0001, (now - lastTime) / 1000);
      const delta = Math.min(rawDt, 0.05);
      lastTime = now;
      smoothDt = THREE.MathUtils.damp(smoothDt, delta, 14, delta);
      const elapsed = now * 0.001;

      const snap = snapshotRef.current;
      if (snap !== prevSnapObj) {
        prevSnapObj = snap;
        lastSnapReceivedAt = now;
      }
      const snapReceivedNew = lastSnapReceivedAt === now;
      const extSec = Math.min(0.22, Math.max(0, (now - lastSnapReceivedAt) / 1000));

      const {
        localPlayerId: myId,
        activeTool: curTool,
        cameraPreset: preset,
        graphicsQuality: curQuality,
        inGame: isPlaying,
      } = propsRef.current;
      const isFirstPerson = preset === 'firstperson';
      if (curQuality !== appliedQuality) {
        applyGraphicsQuality(curQuality);
      }

      // Free session entities cleanly on room exit, switch, or match restart
      if (!isPlaying || !snap) {
        if (activeSessionRoomId !== null) {
          clearSessionDynamicEntities(true);
          activeSessionRoomId = null;
          activeSessionStartedAt = 0;
        }
      } else if (snap.roomId !== activeSessionRoomId || snap.startedAt !== activeSessionStartedAt) {
        if (activeSessionRoomId !== null) {
          clearSessionDynamicEntities(false);
        }
        activeSessionRoomId = snap.roomId;
        activeSessionStartedAt = snap.startedAt;
      }

      // Resolve local player once per frame (zero .find() closures)
      let localPlayer: PlayerState | undefined;
      if (snap) {
        for (let i = 0; i < snap.players.length; i++) {
          if (snap.players[i].id === myId) {
            localPlayer = snap.players[i];
            break;
          }
        }
      }

      // Flush incoming game events (audio + particles + tree wobble + hit-stop/camera shake + popups)
      const pendingEvents = eventsQueueRef.current;
      const evRefX = predInitialized ? predX : localPlayer ? localPlayer.x : 0;
      const evRefZ = predInitialized ? predZ : localPlayer ? localPlayer.z : 0;

      for (let ei = 0; ei < pendingEvents.length; ei++) {
        const ev = pendingEvents[ei];
        const evY = groundHeightAt(ev.x, ev.z) + 0.9;
        const evDist = Math.hypot(ev.x - evRefX, ev.z - evRefZ);
        const isMeleeImpact = Boolean(ev.attackerId && ev.attackType);
        const isLocalMeleeImpact = isMeleeImpact && ev.attackerId === myId && evDist <= 5;
        let impactDirX = 0;
        let impactDirZ = 0;
        if (ev.attackerId && snap) {
          const attacker = snap.players.find((player) => player.id === ev.attackerId);
          if (attacker) {
            const length = Math.max(0.001, Math.hypot(ev.x - attacker.x, ev.z - attacker.z));
            impactDirX = (ev.x - attacker.x) / length;
            impactDirZ = (ev.z - attacker.z) / length;
          }
        }
        const listener = localPlayer;
        const impactPan = listener
          ? THREE.MathUtils.clamp(
              ((ev.x - evRefX) * Math.cos(listener.rotY) -
                (ev.z - evRefZ) * Math.sin(listener.rotY)) /
                Math.max(1, evDist),
              -1,
              1
            )
          : 0;

        if (ev.type === 'harvest') {
          if (evDist <= 20) {
            if (ev.impactMaterial) soundEngine.playMeleeImpact(ev.impactMaterial, evDist, impactPan);
            else if (!ev.label?.startsWith('+')) soundEngine.playChop();
          }
          if (isLocalMeleeImpact) {
            cameraShake = Math.min(0.18, cameraShake + 0.075);
            camKickPitch = Math.min(0.065, camKickPitch + 0.036);
            camKickRoll = THREE.MathUtils.clamp(
              camKickRoll + (impactPan >= 0 ? -0.026 : 0.026),
              -0.055,
              0.055
            );
            hitStopTimer = 0.05;
          }

          if (ev.impactMaterial || !ev.label?.startsWith('+')) {
            let closestResId: string | null = null;
            let closestKind: string | undefined;
            let minDist = 2.0;
            if (snap) {
              for (let ri = 0; ri < snap.resources.length; ri++) {
                const r = snap.resources[ri];
                const d = Math.hypot(r.x - ev.x, r.z - ev.z);
                if (d < minDist) {
                  minDist = d;
                  closestResId = r.id;
                  closestKind = r.kind;
                }
              }
              if (closestKind === 'tree') {
                particles.spawnBurst(ev.x, evY + 0.4, ev.z, 0xc48b52, 10, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY + 1.2, ev.z, 0xe4eef7, 7, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY + 1.1, ev.z, 0x2d583e, 4, impactDirX, impactDirZ);
                particles.spawnSnowDustBurst(ev.x, evY + 0.9, ev.z, impactDirX, impactDirZ, 6);
              } else if (closestKind === 'rock') {
                particles.spawnBurst(ev.x, evY, ev.z, 0x8ea4b5, 8, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY + 0.3, ev.z, 0xf97316, 8, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY + 0.2, ev.z, 0xe4eef7, 4, impactDirX, impactDirZ);
                particles.spawnSnowDustBurst(ev.x, evY + 0.25, ev.z, impactDirX, impactDirZ, 5);
              } else if (closestKind === 'charred_stump') {
                particles.spawnBurst(ev.x, evY - 0.1, ev.z, 0x26211e, 9, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY + 0.15, ev.z, 0xff6b24, 6, impactDirX, impactDirZ);
              } else if (closestKind === 'berry') {
                particles.spawnBurst(ev.x, evY + 0.35, ev.z, 0x55a66c, 7, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY + 0.5, ev.z, 0xe4eef7, 4, impactDirX, impactDirZ);
              } else {
                particles.spawnBurst(ev.x, evY - 0.2, ev.z, 0xe03a4b, 7, impactDirX, impactDirZ);
                particles.spawnBurst(ev.x, evY - 0.1, ev.z, 0xe4eef7, 4, impactDirX, impactDirZ);
              }
            } else {
              particles.spawnBurst(ev.x, evY, ev.z, 0xc48b52, 10, impactDirX, impactDirZ);
              particles.spawnBurst(ev.x, evY + 0.35, ev.z, 0xe4eef7, 6, impactDirX, impactDirZ);
            }
            if (closestResId) {
              const existingWob = resWobbleMap.get(closestResId);
              if (existingWob) {
                existingWob.wobble = 1.0;
                existingWob.dx = (Math.random() - 0.5) * 2.2;
                existingWob.dz = (Math.random() - 0.5) * 2.2;
              } else {
                resWobbleMap.set(closestResId, {
                  wobble: 1.0,
                  dx: (Math.random() - 0.5) * 2.2,
                  dz: (Math.random() - 0.5) * 2.2,
                });
              }
            }
          }
        } else if (ev.type === 'tree_fall') {
          if (evDist <= 38) {
            soundEngine.playTreeFall(ev.x, groundHeightAt(ev.x, ev.z), ev.z);
          }
          particles.spawnBurst(ev.x, evY + 0.9, ev.z, 0xc48b52, 14, impactDirX, impactDirZ);
          particles.spawnSnowDustBurst(ev.x, evY + 1.1, ev.z, impactDirX, impactDirZ, 10);
          if (evDist <= 7) {
            cameraShake = Math.min(0.24, cameraShake + 0.11);
            camKickPitch = Math.min(0.075, camKickPitch + 0.044);
          }
        } else if (ev.type === 'cook') {
          const fireGroundY = groundHeightAt(ev.x, ev.z);
          if (evDist <= 20) {
            soundEngine.playCookSizzle(ev.x, fireGroundY, ev.z);
          }
          particles.spawnBurst(ev.x, fireGroundY + 0.65, ev.z, 0xffa940, 7);
          particles.spawnBreathPuff(ev.x, fireGroundY + 0.85, ev.z, 0, 0, 0.88);
        } else if (ev.type === 'shoot') {
          if (evDist <= 22) soundEngine.playShoot();
        } else if (ev.type === 'whistle') {
          // Pure 3D spatialized Carpathian whistle — strictly zero arcade HUD/screen markers
          soundEngine.playWhistle3D(
            ev.x,
            groundHeightAt(ev.x, ev.z) + 1.55,
            ev.z,
            ev.attackerId === myId
          );
        } else if (ev.type === 'flare') {
          soundEngine.playFlareIgnite(ev.x, groundHeightAt(ev.x, ev.z) + 0.3, ev.z);
          particles.spawnBurst(ev.x, evY - 0.5, ev.z, 0xff3b30, 12);
        } else if (ev.type === 'hit') {
          if (evDist <= 22) {
            if (ev.impactMaterial) soundEngine.playMeleeImpact(ev.impactMaterial, evDist, impactPan);
            else soundEngine.playHit();
          }
          if (isLocalMeleeImpact) {
            cameraShake = Math.min(0.26, cameraShake + 0.12);
            hitStopTimer = 0.05;
          }
          if (ev.impactMaterial === 'living') {
            particles.spawnBurst(ev.x, evY, ev.z, 0xe04452, 8, impactDirX, impactDirZ);
            particles.spawnBurst(ev.x, evY + 0.15, ev.z, 0xffd5de, 4, impactDirX, impactDirZ);
          } else {
            particles.spawnBurst(ev.x, evY, ev.z, 0xfbbf24, 9);
          }
          if (snap) {
            for (let j = 0; j < snap.enemies.length; j++) {
              const en = snap.enemies[j];
              if (Math.hypot(en.x - ev.x, en.z - ev.z) < 1.6) {
                const er = enemyRigs.get(en.id);
                if (er) er.hitFlash = 1.0;
              }
            }
          }
        } else if (ev.type === 'hurt') {
          if (evDist <= 18) soundEngine.playHit();
          if (evDist <= 2.6) {
            cameraShake = Math.min(0.32, cameraShake + 0.16);
          }
          particles.spawnBurst(ev.x, evY, ev.z, 0xef4444, 8);
        } else if (ev.type === 'notice') {
          // Informational notice popup only (no hit sound, no blood particles, no shake)
        } else if (ev.type === 'stoke') {
          soundEngine.playStoke();
          particles.spawnBurst(0, 1.1, 0, 0xff9f2e, 14);
        } else if (ev.type === 'build') {
          soundEngine.playBuild();
          particles.spawnBurst(ev.x, evY - 0.3, ev.z, 0xb89668, 12);
        } else if (ev.type === 'craft') {
          soundEngine.playCraft();
          particles.spawnBurst(ev.x, evY + 0.1, ev.z, 0xfbbf24, 10);
        } else if (ev.type === 'heal') {
          soundEngine.playConsume();
          particles.spawnBurst(ev.x, evY + 0.1, ev.z, 0x34d399, 10);
        } else if (ev.type === 'revive') {
          soundEngine.playRevive();
          particles.spawnBurst(ev.x, evY, ev.z, 0x34d399, 14);
        } else if (ev.type === 'wave' && ev.label && ev.label !== lastWaveNotified) {
          lastWaveNotified = ev.label;
          if (ev.label.startsWith('Ніч')) {
            soundEngine.playNightFall();
          } else if (ev.label.startsWith('Світанок')) {
            soundEngine.playDawn();
          } else {
            soundEngine.playWaveHorn();
          }
        }

        if (ev.label && ev.type !== 'whistle') {
          const color =
            ev.type === 'hurt'
              ? '#f87171'
              : ev.type === 'notice'
                ? '#e2e8f0'
                : ev.type === 'harvest'
                  ? '#bef264'
                  : ev.type === 'heal' || ev.type === 'revive'
                    ? '#34d399'
                    : '#fbbf24';
          popups.push({
            id: popupIdSeq++,
            x: ev.x,
            y: groundHeightAt(ev.x, ev.z) + 1.9,
            z: ev.z,
            text: ev.label,
            color,
            bornAt: now,
          });
        }
      }
      pendingEvents.length = 0;
      const hitStoppedFrame = hitStopTimer > 0;
      if (hitStoppedFrame) {
        localSwingTimeOffset += Math.min(delta, hitStopTimer);
        hitStopTimer = Math.max(0, hitStopTimer - delta);
      }
      const handDt = hitStoppedFrame ? 0 : smoothDt;

      const invOpen = propsRef.current.inventoryOpen;

      // Keyboard turning in 1st-person mode (Arrows)
      if (isFirstPerson && isPlaying && !invOpen) {
        if (keys['ArrowLeft']) fpYaw += 2.2 * delta;
        if (keys['ArrowRight']) fpYaw -= 2.2 * delta;
        if (keys['ArrowUp']) fpPitch = Math.min(1.15, fpPitch + 1.5 * delta);
        if (keys['ArrowDown']) fpPitch = Math.max(-1.22, fpPitch - 1.5 * delta);
      }

      // Compute movement vector (camera-relative in 1st-person, world-relative in 3rd-person)
      let moveX = 0;
      let moveZ = 0;
      if (!invOpen) {
        if (isFirstPerson) {
          const fwdInput = (keys['KeyW'] ? 1 : 0) - (keys['KeyS'] ? 1 : 0);
          const strafeInput = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
          if (fwdInput !== 0 || strafeInput !== 0) {
            const { fwdX, fwdZ, rightX, rightZ } = updateFirstPersonVectors();
            moveX = fwdX * fwdInput + rightX * strafeInput;
            moveZ = fwdZ * fwdInput + rightZ * strafeInput;
            const len = Math.hypot(moveX, moveZ);
            if (len > 1) {
              moveX /= len;
              moveZ /= len;
            }
          }
        } else {
          if (keys['KeyW'] || keys['ArrowUp']) moveZ -= 1;
          if (keys['KeyS'] || keys['ArrowDown']) moveZ += 1;
          if (keys['KeyA'] || keys['ArrowLeft']) moveX -= 1;
          if (keys['KeyD'] || keys['ArrowRight']) moveX += 1;
        }
      }

      // Client-side local movement prediction & server reconciliation (0ms local response even at high ping)
      const sprint = Boolean(keys['ShiftLeft'] || keys['ShiftRight']);
      const meForPred = localPlayer;
      const jumpHeld = Boolean(keys['Space'] && !invOpen && !meForPred?.downed);
      if (jumpHeld && !wasJumping && predY <= 0.01) {
        predVY = 4.25;
      }
      wasJumping = jumpHeld;
      const wasAirborne = predY > 0;
      if (predY > 0 || predVY > 0) {
        predVY -= 10 * delta;
        predY = Math.max(0, predY + predVY * delta);
        if (predY === 0) {
          predVY = 0;
          if (wasAirborne && isPlaying && meForPred) {
            const landX = predInitialized ? predX : meForPred.x;
            const landZ = predInitialized ? predZ : meForPred.z;
            particles.spawnBurst(landX, groundHeightAt(landX, landZ) + 0.04, landZ, 0xdce8f2, 8);
            soundEngine.playSnowLand();
            cameraShake = Math.max(cameraShake, 0.08);
          }
        }
      }
      if (isPlaying && meForPred) {
        if (
          !predInitialized ||
          meForPred.downed ||
          Math.hypot(meForPred.x - predX, meForPred.z - predZ) > 6.5
        ) {
          predX = meForPred.x;
          predZ = meForPred.z;
          predVx = 0;
          predVz = 0;
          if (!jumpHeld) {
            predY = meForPred.y;
            predVY = meForPred.vyY;
          }
          predInitialized = true;
          predHistHead = 0;
          predHistLen = 0;
          lastAckProcessed = meForPred.ackSeq ?? 0;
        } else {
          if (!invOpen) {
            const stepped = stepPlayerMovement(
              predX,
              predZ,
              moveX,
              moveZ,
              sprint,
              meForPred.hunger,
              delta,
              snap ? snap.resources : EMPTY_RESOURCES,
              snap ? snap.structures : EMPTY_STRUCTURES,
              _stepOut
            );
            predX = stepped.x;
            predZ = stepped.z;
            predVx = stepped.vx;
            predVz = stepped.vz;
          } else {
            predVx = 0;
            predVz = 0;
          }

          // Reconcile against authoritative server position for ackSeq (zero-GC ring buffer)
          const ackSeq = meForPred.ackSeq ?? 0;
          if (snapReceivedNew && ackSeq > lastAckProcessed) {
            lastAckProcessed = ackSeq;
            let matchSlot = -1;
            for (let hi = 0; hi < predHistLen; hi++) {
              const slot = (predHistHead + hi) % PRED_HIST_CAP;
              if (predHistBuf[slot].seq === ackSeq) {
                matchSlot = slot;
                break;
              }
            }
            if (matchSlot !== -1) {
              const hist = predHistBuf[matchSlot];
              const errX = meForPred.x - hist.x;
              const errZ = meForPred.z - hist.z;
              const errDist = Math.hypot(errX, errZ);
              if (errDist > 3.8) {
                predX = meForPred.x;
                predZ = meForPred.z;
              } else if (errDist > 0.16) {
                predX += errX * 0.35;
                predZ += errZ * 0.35;
              }
            }
            while (predHistLen > 0 && predHistBuf[predHistHead].seq <= ackSeq) {
              predHistHead = (predHistHead + 1) % PRED_HIST_CAP;
              predHistLen--;
            }
          } else if (
            Math.hypot(moveX, moveZ) < 0.05 &&
            Math.hypot(meForPred.vx, meForPred.vz) < 0.05
          ) {
            // Gentle rest sync when both client & server are idle
            const restDist = Math.hypot(meForPred.x - predX, meForPred.z - predZ);
            if (restDist > 0.12) {
              predX = THREE.MathUtils.damp(predX, meForPred.x, 6, delta);
              predZ = THREE.MathUtils.damp(predZ, meForPred.z, 6, delta);
            }
          }
        }
      } else {
        predInitialized = false;
        predY = 0;
        predVY = 0;
        wasJumping = false;
        predHistHead = 0;
        predHistLen = 0;
        lastAckProcessed = 0;
      }

      const localPx = predInitialized ? predX : localPlayer ? localPlayer.x : 0;
      const localPz = predInitialized ? predZ : localPlayer ? localPlayer.z : 0;

      // Client-side Wind Occlusion Raycaster (every 250ms against nearby rocks, trees, boulders & walls)
      if (isPlaying && snap?.weather && now - lastWindRayAt >= 250) {
        lastWindRayAt = now;
        const wLen = Math.hypot(snap.weather.windDirX, snap.weather.windDirZ) || 1;
        _windRayDir.set(-snap.weather.windDirX / wLen, 0.04, -snap.weather.windDirZ / wLen).normalize();
        _windOccluders.length = 0;
        richEnv.getWindOccluderMeshes(localPx, localPz, _windOccluders);
        if (instancedResources.treeNear.visible && instancedResources.treeNear.count > 0) {
          _windOccluders.push(instancedResources.treeNear);
        }
        if (instancedResources.treeFar.visible && instancedResources.treeFar.count > 0) {
          _windOccluders.push(instancedResources.treeFar);
        }
        if (instancedResources.rockBody.visible && instancedResources.rockBody.count > 0) {
          _windOccluders.push(instancedResources.rockBody);
        }
        for (const smesh of structureMeshes.values()) {
          if (!smesh.visible || smesh.userData.isTrap) continue;
          const sdx = smesh.position.x - localPx;
          const sdz = smesh.position.z - localPz;
          if (sdx * sdx + sdz * sdz <= 16 * 16) {
            _windOccluders.push(smesh);
          }
        }
        if (_windOccluders.length > 0) {
          const baseGroundY = groundHeightAt(localPx, localPz);
          const perpX = -_windRayDir.z;
          const perpZ = _windRayDir.x;
          let hits = 0;
          _raycaster.near = 0.25;
          _raycaster.far = 12;
          for (let rayIdx = 0; rayIdx < 3; rayIdx++) {
            if (rayIdx === 0) {
              _windRayOrigin.set(localPx, baseGroundY + 1.05, localPz);
            } else if (rayIdx === 1) {
              _windRayOrigin.set(localPx, baseGroundY + 1.48, localPz);
            } else {
              _windRayOrigin.set(localPx + perpX * 0.45, baseGroundY + 1.25, localPz + perpZ * 0.45);
            }
            _raycaster.ray.origin.copy(_windRayOrigin);
            _raycaster.ray.direction.copy(_windRayDir);
            _rayHits.length = 0;
            _raycaster.intersectObjects(_windOccluders, true, _rayHits);
            if (_rayHits.length > 0) hits++;
          }
          _raycaster.near = 0;
          _raycaster.far = Infinity;
          windShieldTarget = (hits / 3) * 0.85;
        } else {
          windShieldTarget = 0;
        }
      } else if (!isPlaying) {
        windShieldTarget = 0;
      }
      const coveringShelter =
        isPlaying && snap ? findCoveringLeanToShelter(localPx, localPz, snap.structures) : null;
      if (coveringShelter) {
        windShieldTarget = Math.max(windShieldTarget, LEAN_TO_SHELTER_WIND_SHIELD);
        particles.setShelterOcclusion(
          true,
          coveringShelter.x,
          groundHeightAt(coveringShelter.x, coveringShelter.z),
          coveringShelter.z
        );
      } else {
        particles.setShelterOcclusion(false);
      }
      windShield = THREE.MathUtils.damp(
        windShield,
        Math.min(MAX_WIND_SHIELD, windShieldTarget),
        6,
        smoothDt
      );

      // Event-driven + adaptive player:input emission (instant on key change, 20Hz while active, 2Hz idle keepalive)
      if (isPlaying) {
        let rotY = meForPred?.rotY ?? 0;
        if (isFirstPerson) {
          rotY = updateFirstPersonVectors().rotY;
        } else if (isPointerInside && meForPred) {
          const refX = predInitialized ? predX : meForPred.x;
          const refZ = predInitialized ? predZ : meForPred.z;
          const dx = aimWorld.x - refX;
          const dz = aimWorld.z - refZ;
          if (Math.hypot(dx, dz) > 0.2) rotY = Math.atan2(dx, dz);
        } else if (Math.hypot(moveX, moveZ) > 0.1) {
          rotY = Math.atan2(moveX, moveZ);
        }

        const motionChanged =
          Math.abs(moveX - lastSentMoveX) > 0.02 ||
          Math.abs(moveZ - lastSentMoveZ) > 0.02 ||
          sprint !== lastSentSprint ||
          jumpHeld !== lastSentJump ||
          curTool !== lastSentTool ||
          Math.abs(windShield - lastSentWindShield) > 0.06;
        const rotDelta = Math.abs(
          Math.atan2(Math.sin(rotY - lastSentRotY), Math.cos(rotY - lastSentRotY))
        );
        const isActivelyMoving = Math.hypot(moveX, moveZ) > 0.05;
        const shouldSend =
          motionChanged ||
          ((isActivelyMoving || rotDelta > 0.025) && now - lastInputSent > 48) ||
          now - lastInputSent > 450;

        if (shouldSend) {
          lastInputSent = now;
          lastSentMoveX = moveX;
          lastSentMoveZ = moveZ;
          lastSentRotY = rotY;
          lastSentSprint = sprint;
          lastSentJump = jumpHeld;
          lastSentTool = curTool;
          lastSentWindShield = windShield;
          inputSeq += 1;
          if (predInitialized) {
            if (predHistLen === PRED_HIST_CAP) {
              predHistHead = (predHistHead + 1) % PRED_HIST_CAP;
              predHistLen--;
            }
            const writeSlot = (predHistHead + predHistLen) % PRED_HIST_CAP;
            predHistBuf[writeSlot].seq = inputSeq;
            predHistBuf[writeSlot].x = predX;
            predHistBuf[writeSlot].z = predZ;
            predHistLen++;
          }
          _inputPayload.moveX = moveX;
          _inputPayload.moveZ = moveZ;
          _inputPayload.rotY = rotY;
          _inputPayload.sprint = sprint;
          _inputPayload.jump = jumpHeld;
          _inputPayload.tool = curTool;
          _inputPayload.seq = inputSeq;
          _inputPayload.windShield = Number(windShield.toFixed(2));
          propsRef.current.onInput(_inputPayload);
        }
      }

      // Day / Dusk / Night / Carpathian Weather Lighting Shift, Safe-Zone Darkness & Low-Angle Sun Arc
      const isNight = previewPhase ? previewPhase === 'night' : snap?.phase === 'night';
      const isDusk = previewPhase
        ? previewPhase === 'dusk'
        : Boolean(snap && isDuskPhase(snap.phase, snap.phaseTimeLeft, snap.phaseDuration));

      if (previewPhase) {
        nightBlend = isNight ? 1 : 0;
        duskBlend = isDusk ? 1 : 0;
      } else {
        nightBlend = THREE.MathUtils.damp(nightBlend, isNight ? 1 : 0, 1.2, delta);
        duskBlend = THREE.MathUtils.damp(duskBlend, isDusk ? 1 : 0, 1.5, delta);
      }

      const activeWeather = previewWeatherOverride ?? snap?.weather;
      const blizzardStrength = computeBlizzardStrength(activeWeather);
      const overcastStrength = computeOvercastStrength(activeWeather);

      const distToFire = Math.hypot(localPx, localPz);
      const hearthLevel = snap?.hearthLevel ?? 1;
      const safeRadius = snap ? getHearthSafeRadius(snap.hearthFuel, hearthLevel) : 14;
      const hasTorchOut = localPlayer?.equippedItem === 'torch';
      const darkDistRatio = THREE.MathUtils.clamp(
        (distToFire - safeRadius * 0.78) / Math.max(3.5, safeRadius * 0.45),
        0,
        1
      );
      const targetOutsideDarkness =
        isPlaying && snap?.phase !== 'gameover'
          ? darkDistRatio * nightBlend * (hasTorchOut ? 0.3 : 1.0)
          : 0;
      outsideDarkBlend = THREE.MathUtils.damp(outsideDarkBlend, targetOutsideDarkness, 3.0, smoothDt);
      const borderMist = THREE.MathUtils.clamp((distToFire - (WORLD_RADIUS - 14)) / 14, 0, 1);

      const fuelRatio = snap ? Math.max(0.15, snap.hearthFuel / 100) : 0.85;
      const rawFuelRatio = snap ? Math.max(0, snap.hearthFuel / 100) : 0.85;
      const hearthState = computeHearthLightState(elapsed, _hearthLightState);
      const flicker = hearthState.flicker;

      // Low-angle 15°-25° DirectionalLight direction for long cinematic shadows
      computeCinematicSunDirection(duskBlend, nightBlend, _sunVecOut);
      _sunDir.set(_sunVecOut.x, _sunVecOut.y, _sunVecOut.z).normalize();

      const curRenderDistance = propsRef.current.renderDistance ?? DEFAULT_RENDER_DISTANCE;
      const distParams = computeRenderDistanceParams(curRenderDistance, curQuality, _distParams);
      if (appliedCameraFar !== distParams.cameraFar) {
        camera.far = distParams.cameraFar;
        appliedCameraFar = distParams.cameraFar;
        camera.updateProjectionMatrix();
      }

      _tmpColor.copy(_daySky).lerp(_duskSky, duskBlend).lerp(_nightSky, nightBlend);
      if (blizzardStrength > 0.01) {
        _tmpColor.lerp(
          nightBlend > 0.5 ? _blizzardNightFog : _blizzardDayFog,
          blizzardStrength * 0.72
        );
      }
      (scene.background as THREE.Color).copy(_tmpColor);
      computeHeightFogParams(
        activeWeather,
        nightBlend,
        outsideDarkBlend,
        borderMist,
        _heightFogParams
      );
      sharedShaders.heightFog.uHeightFogDensity.value = _heightFogParams.density;
      sharedShaders.heightFog.uHeightFogFalloff.value = _heightFogParams.falloff;
      sharedShaders.heightFog.uHeightFogBaseY.value = -0.65;

      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(_tmpColor);
        scene.fog.density = computeWeatherFogDensity(
          distParams.fogDensity,
          activeWeather,
          nightBlend,
          outsideDarkBlend,
          borderMist
        );
      }

      // Continuous per-frame wind phase accumulator & exponential damping (zero server-tick stepping/snapping)
      const wSpeed = activeWeather?.windSpeed ?? 0.18;
      const wDirX = activeWeather?.windDirX ?? 0.82;
      const wDirZ = activeWeather?.windDirZ ?? 0.57;
      const targetWindStrength = computeWindShaderStrength(wSpeed, blizzardStrength, elapsed);
      stepWindSmoother(windSmoother, wSpeed, targetWindStrength, wDirX, wDirZ, delta);
      sharedShaders.wind.uTime.value = elapsed;
      sharedShaders.wind.uWindPhase.value = windSmoother.windPhase;
      sharedShaders.wind.uWindDir.value.set(windSmoother.windDirX, windSmoother.windDirZ);
      sharedShaders.wind.uWindSpeed.value = windSmoother.smoothedWindSpeed;
      sharedShaders.wind.uWindStrength.value = windSmoother.windStrength;
      sharedShaders.sparkle.uSparkleLightDir.value.copy(_sunDir);
      sharedShaders.sparkle.uSparkleStrength.value = Math.max(
        0.08,
        (1 - blizzardStrength * 0.86) *
          (1 - overcastStrength * 0.42) *
          THREE.MathUtils.lerp(1.0, 0.36, nightBlend)
      );
      sharedShaders.sparkle.uSparkleWarmth.value = THREE.MathUtils.lerp(0.84, 0.12, nightBlend);

      // AgX Tone Mapping Exposure (1.1 day -> 0.85 night) so snow & campfire flames stay rich without clipping
      scene.environmentIntensity =
        THREE.MathUtils.lerp(0.42, 0.18, nightBlend) * (1 - blizzardStrength * 0.25);
      renderer.toneMappingExposure = computeToneMappingExposure(
        nightBlend,
        duskBlend,
        blizzardStrength
      );

      // Warm peach-gold day (#ffd6a5) -> Firewatch sunset -> cold steel-blue night (#6b8fb5)
      sunLight.color.copy(_daySun).lerp(_duskSun, duskBlend).lerp(_moonLight, nightBlend);
      sunLight.intensity =
        THREE.MathUtils.lerp(1.68, 0.36, nightBlend) *
        (1 - overcastStrength * 0.34 - blizzardStrength * 0.38);
      // Subtle cool-blue HemisphereLight fill (#7aa2c4 / #2c3e55) so sunlit snow pops warmly vs deep atmospheric shadows
      hemiLight.intensity =
        THREE.MathUtils.lerp(0.44, 0.34, nightBlend) * (1 - blizzardStrength * 0.12);
      rimLight.intensity =
        THREE.MathUtils.lerp(0.18, 0.12, nightBlend) * (1 - blizzardStrength * 0.25);

      // Compute hypothermia tremor for severe freezing
      const frostLevel =
        previewFrostOverride !== null
          ? previewFrostOverride
          : isPlaying && snap
            ? computeFrostIntensity({
                distToHearth: distToFire,
                safeRadius,
                hearthFuel: snap.hearthFuel,
                isNight,
                hasTorch: hasTorchOut,
                isGameOver: snap.phase === 'gameover',
                inWater: waterDepthAt(localPx, localPz) > 0.05,
                warmthLeft: localPlayer?.warmthLeft ?? 0,
                blizzardStrength,
                windShield,
              })
            : 0;
      computeHypothermiaTremor(frostLevel, elapsed, _tremorOut);

      if (now - lastAmbienceAt > 140) {
        lastAmbienceAt = now;
        camera.getWorldDirection(_listenerFwd);
        _listenerUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
        const listenerY = groundHeightAt(localPx, localPz) + 1.55;
        soundEngine.updateListener(
          localPx,
          listenerY,
          localPz,
          _listenerFwd.x,
          _listenerFwd.y,
          _listenerFwd.z,
          _listenerUp.x,
          _listenerUp.y,
          _listenerUp.z
        );
        const coldSeverity = THREE.MathUtils.clamp(
          blizzardStrength * (1 - windShield * 0.7) + outsideDarkBlend * 0.45,
          0,
          1
        );
        const audioActive = isPlaying && snap?.phase !== 'gameover';
        soundEngine.updateWeatherAudio(audioActive, {
          nightStrength: nightBlend,
          outsideDarkness: outsideDarkBlend,
          blizzardStrength,
          windSpeed: wSpeed,
          windDirX: wDirX,
          windDirZ: wDirZ,
          windShield,
          temperatureC: activeWeather?.temperatureC ?? -5,
          coldSeverity,
          playerX: localPx,
          playerY: listenerY,
          playerZ: localPz,
        });
        soundEngine.updateCampfireAudio(
          audioActive,
          0,
          groundHeightAt(0, 0),
          0,
          rawFuelRatio,
          localPx,
          localPz
        );
      }

      // Cinematic Campfire PointLight (3-sine flicker, subtle position jitter, #ff5500 <-> #ff9d47, single-fire shadow)
      hearthRig.light.intensity =
        (16 + 34 * rawFuelRatio) *
        flicker *
        (1 + nightBlend * 0.85) *
        (1 + Math.max(0, hearthLevel - 1) * 0.16);
      hearthRig.light.distance = 22;
      hearthRig.light.decay = 2;
      hearthRig.light.position.set(
        hearthState.offsetX,
        0.74 + hearthState.offsetY,
        hearthState.offsetZ
      );
      hearthRig.light.color.copy(_fireWarm).lerp(_fireHot, hearthState.colorBlend);
      hearthRig.light.castShadow =
        renderer.shadowMap.enabled &&
        curQuality !== 'low' &&
        rawFuelRatio > 0.04 &&
        distToFire <= 24;
      hearthRig.emberMat.emissiveIntensity = computeEmberPulse(elapsed, rawFuelRatio);
      hearthRig.logMat.emissiveIntensity =
        0.16 + rawFuelRatio * 0.28 * (0.85 + 0.15 * flicker);
      hearthRig.groundGlow.scale.setScalar((safeRadius / 12.2) * (0.96 + flicker * 0.04));
      (hearthRig.groundGlow.material as THREE.MeshBasicMaterial).opacity =
        (0.08 + nightBlend * 0.14) * Math.max(0.16, rawFuelRatio);
      hearthRig.safeRing.scale.setScalar(safeRadius);
      (hearthRig.safeRing.material as THREE.MeshBasicMaterial).opacity =
        (0.02 + nightBlend * 0.16) * Math.max(0.12, rawFuelRatio);

      // Stream Chunks, Sky Dome, Mist, Fireflies & Wind Shaders around local player
      playerEmberLight.position.set(localPx, groundHeightAt(localPx, localPz) + 1.5, localPz);
      playerEmberLight.intensity = isPlaying
        ? nightBlend * (hasTorchOut ? 1.85 : 1.1) * flicker
        : 0;

      richEnv.update(
        elapsed,
        nightBlend,
        duskBlend,
        localPx,
        localPz,
        _sunDir,
        curQuality,
        camera.position.x,
        camera.position.y,
        camera.position.z,
        curRenderDistance,
        overcastStrength,
        blizzardStrength
      );
      instancedResources.updateTime(elapsed);
      particles.update(
        smoothDt,
        elapsed,
        nightBlend,
        fuelRatio,
        localPx,
        localPz,
        curQuality,
        hearthLevel,
        activeWeather
      );

      // Decay camera shake & viewmodel inertia sway with exponential smoothing
      cameraShake = THREE.MathUtils.damp(cameraShake, 0, 11, smoothDt);
      swayTargetYaw = THREE.MathUtils.damp(swayTargetYaw, 0, 11, smoothDt);
      swayTargetPitch = THREE.MathUtils.damp(swayTargetPitch, 0, 11, smoothDt);
      swayYaw = THREE.MathUtils.damp(swayYaw, swayTargetYaw, 20, smoothDt);
      swayPitch = THREE.MathUtils.damp(swayPitch, swayTargetPitch, 20, smoothDt);

      // Lobby preview orbit when not in active game
      if (!isPlaying || !snap) {
        fpInitialized = false;
        fpCamInitialized = false;
        if (fpViewModel) {
          fpViewModel.group.visible = false;
          fpViewModel.torchLight.intensity = 0;
          fpViewModel.flareLight.intensity = 0;
        }
        if (fpVrmRig) fpVrmRig.root.visible = false;
        if (fpVrmKit) {
          fpVrmKit.torchLight.intensity = 0;
          fpVrmKit.flareLight.intensity = 0;
        }
        const orbitAngle = elapsed * 0.16;
        if (Math.abs(camera.fov - 48) > 0.03) {
          camera.fov = THREE.MathUtils.damp(camera.fov, 48, 5, smoothDt);
          camera.updateProjectionMatrix();
        }
        camera.position.set(Math.sin(orbitAngle) * 14, 7.2, Math.cos(orbitAngle) * 14);
        _camLookAt.set(0, 1.3, 0);
        camera.lookAt(_camLookAt);
      }

      if (snap) {
        const resCullDist = distParams.resourceCullDist;
        const structCullDist = distParams.structureCullDist;
        const RES_CULL_SQ = resCullDist * resCullDist;
        const NEAR_SHADOW_SQ = NEAR_TREE_SHADOW_DIST * NEAR_TREE_SHADOW_DIST;
        const STRUCT_CULL_SQ = structCullDist * structCullDist;

        // Sync Resources via InstancedMesh (rebuild ONLY on resource change, wobble, or >= 7m player displacement)
        const shadowsActive = renderer.shadowMap.enabled && curQuality !== 'low';
        const resourcesDirty = shouldRebuildResourceInstances({
          resourcesChanged: snap.resources !== lastResourcesArr,
          shadowsChanged: shadowsActive !== lastResShadows,
          qualityChanged: curQuality !== lastResQuality,
          renderDistChanged: curRenderDistance !== lastResDist,
          hasActiveWobble: resWobbleMap.size > 0,
          playerX: localPx,
          playerZ: localPz,
          lastRebuildX: lastResX,
          lastRebuildZ: lastResZ,
        });

        if (resourcesDirty) {
          if (
            lastResRoomId !== null &&
            (snap.roomId !== lastResRoomId || snap.startedAt !== lastResStartedAt)
          ) {
            resMetaCache.clear();
          }
          lastResourcesArr = snap.resources;
          lastResRoomId = snap.roomId;
          lastResStartedAt = snap.startedAt;
          lastResX = localPx;
          lastResZ = localPz;
          lastResShadows = shadowsActive;
          lastResQuality = curQuality;
          lastResDist = curRenderDistance;

          let nearTreeCount = 0;
          let farTreeCount = 0;
          let rockCount = 0;
          let berryCount = 0;
          let charredCount = 0;

          for (let i = 0; i < snap.resources.length; i++) {
            const res = snap.resources[i];
            if (res.respawnAt !== 0) continue;
            const rdx = res.x - localPx;
            const rdz = res.z - localPz;
            const distSq = rdx * rdx + rdz * rdz;
            if (distSq > RES_CULL_SQ) continue;

            let meta = resMetaCache.get(res.id);
            if (!meta) {
              const groundY = groundHeightAt(res.x, res.z);
              const baseYaw = (res.x * 1.7 + res.z) % (Math.PI * 2);
              let tiltX = 0;
              let tiltZ = 0;
              let scaleY = 1;
              let r = 1;
              let g = 1;
              let b = 1;
              if (res.kind === 'tree') {
                const h1 = Math.abs(Math.sin(res.x * 12.9898 + res.z * 78.233) * 43758.5453) % 1;
                const h2 = Math.abs(Math.sin(res.x * 39.346 + res.z * 11.135) * 24634.6345) % 1;
                const h3 = Math.abs(Math.sin(res.x * 73.156 + res.z * 29.811) * 15731.743) % 1;
                tiltX = (h2 - 0.5) * 0.09;
                tiltZ = (h3 - 0.5) * 0.09;
                scaleY = 0.85 + h3 * 0.88;
                _tmpColor.setHSL(0.42 + (h1 - 0.5) * 0.04, 0.12 + h2 * 0.12, 0.78 + h1 * 0.2);
                r = _tmpColor.r;
                g = _tmpColor.g;
                b = _tmpColor.b;
              } else if (res.kind === 'rock') {
                const rh = Math.abs(Math.sin(res.x * 17.31 + res.z * 53.17) * 19384.12) % 1;
                const shade = 0.8 + rh * 0.25;
                r = shade;
                g = shade * 1.01;
                b = shade * 1.04;
              }
              meta = { groundY, baseYaw, tiltX, tiltZ, scaleY, r, g, b };
              resMetaCache.set(res.id, meta);
            }

            _resDummy.position.set(res.x, meta.groundY, res.z);
            const wob = resWobbleMap.get(res.id);
            if (wob) {
              wob.wobble = THREE.MathUtils.damp(wob.wobble, 0, 9, delta);
              if (wob.wobble <= 0.01) {
                resWobbleMap.delete(res.id);
                _resDummy.rotation.set(meta.tiltX, meta.baseYaw, meta.tiltZ);
                _resDummy.scale.set(res.scale, res.scale * meta.scaleY, res.scale);
              } else {
                const osc = Math.sin(elapsed * 42) * wob.wobble * 0.14;
                const squash = 1 + Math.sin(elapsed * 32) * wob.wobble * 0.06;
                _resDummy.rotation.set(
                  meta.tiltX + osc * wob.dz,
                  meta.baseYaw,
                  meta.tiltZ + osc * wob.dx
                );
                _resDummy.scale.set(
                  res.scale * squash,
                  res.scale * meta.scaleY * (2 - squash),
                  res.scale * squash
                );
              }
            } else {
              _resDummy.rotation.set(meta.tiltX, meta.baseYaw, meta.tiltZ);
              _resDummy.scale.set(res.scale, res.scale * meta.scaleY, res.scale);
            }
            _resDummy.updateMatrix();

            if (res.kind === 'tree') {
              _tmpColor.setRGB(meta.r, meta.g, meta.b);
              if (shadowsActive && distSq <= NEAR_SHADOW_SQ && nearTreeCount < 96) {
                instancedResources.treeNear.setMatrixAt(nearTreeCount, _resDummy.matrix);
                instancedResources.treeNear.setColorAt(nearTreeCount, _tmpColor);
                nearTreeCount++;
              } else if (farTreeCount < 144) {
                instancedResources.treeFar.setMatrixAt(farTreeCount, _resDummy.matrix);
                instancedResources.treeFar.setColorAt(farTreeCount, _tmpColor);
                farTreeCount++;
              }
            } else if (res.kind === 'rock') {
              if (rockCount < 80) {
                _tmpColor.setRGB(meta.r, meta.g, meta.b);
                instancedResources.rockBody.setMatrixAt(rockCount, _resDummy.matrix);
                instancedResources.rockBody.setColorAt(rockCount, _tmpColor);
                instancedResources.rockOre.setMatrixAt(rockCount, _resDummy.matrix);
                rockCount++;
              }
            } else if (res.kind === 'berry') {
              if (berryCount < 80) {
                instancedResources.berryLeaf.setMatrixAt(berryCount, _resDummy.matrix);
                instancedResources.berryFruit.setMatrixAt(berryCount, _resDummy.matrix);
                berryCount++;
              }
            } else if (res.kind === 'charred_stump' && charredCount < 32) {
              instancedResources.charredWood.setMatrixAt(charredCount, _resDummy.matrix);
              instancedResources.charredEmber.setMatrixAt(charredCount, _resDummy.matrix);
              charredCount++;
            }
          }

          instancedResources.treeNear.count = nearTreeCount;
          instancedResources.treeNear.visible = nearTreeCount > 0;
          if (nearTreeCount > 0) {
            instancedResources.treeNear.instanceMatrix.needsUpdate = true;
            if (instancedResources.treeNear.instanceColor) {
              instancedResources.treeNear.instanceColor.needsUpdate = true;
            }
          }

          instancedResources.treeFar.count = farTreeCount;
          instancedResources.treeFar.visible = farTreeCount > 0;
          if (farTreeCount > 0) {
            instancedResources.treeFar.instanceMatrix.needsUpdate = true;
            if (instancedResources.treeFar.instanceColor) {
              instancedResources.treeFar.instanceColor.needsUpdate = true;
            }
          }

          instancedResources.rockBody.count = rockCount;
          instancedResources.rockOre.count = rockCount;
          instancedResources.rockBody.visible = rockCount > 0;
          instancedResources.rockOre.visible = rockCount > 0;
          if (rockCount > 0) {
            instancedResources.rockBody.instanceMatrix.needsUpdate = true;
            if (instancedResources.rockBody.instanceColor) {
              instancedResources.rockBody.instanceColor.needsUpdate = true;
            }
            instancedResources.rockOre.instanceMatrix.needsUpdate = true;
          }

          instancedResources.berryLeaf.count = berryCount;
          instancedResources.berryFruit.count = berryCount;
          instancedResources.berryLeaf.visible = berryCount > 0;
          instancedResources.berryFruit.visible = berryCount > 0;
          if (berryCount > 0) {
            instancedResources.berryLeaf.instanceMatrix.needsUpdate = true;
            instancedResources.berryFruit.instanceMatrix.needsUpdate = true;
          }

          instancedResources.charredWood.count = charredCount;
          instancedResources.charredEmber.count = charredCount;
          instancedResources.charredWood.visible = charredCount > 0;
          instancedResources.charredEmber.visible = charredCount > 0;
          if (charredCount > 0) {
            instancedResources.charredWood.instanceMatrix.needsUpdate = true;
            instancedResources.charredEmber.instanceMatrix.needsUpdate = true;
          }
        }

        // Sync Structures (Distance Culled + Hunting Trap catch mesh toggle)
        activeStructIds.clear();
        for (let i = 0; i < snap.structures.length; i++) {
          const st = snap.structures[i];
          activeStructIds.add(st.id);
          let mesh = structureMeshes.get(st.id);
          if (!mesh) {
            mesh = createStructureModel(st.kind, textures, false);
            mesh.userData.isTrap = st.kind === 'trap';
            mesh.position.set(st.x, groundHeightAt(st.x, st.z), st.z);
            mesh.rotation.y = st.rotY;
            mesh.updateMatrixWorld(true);
            mesh.traverse((o) => {
              o.matrixAutoUpdate = false;
              o.updateMatrix();
            });
            buildObjectBVH(mesh);
            structureMeshes.set(st.id, mesh);
            scene.add(mesh);
          }
          if (st.kind === 'trap') {
            const catchMesh = mesh.userData.catchMesh as THREE.Object3D | undefined;
            if (catchMesh) {
              catchMesh.visible = Boolean(st.trapHasCatch);
            }
          }
          const sdx = st.x - localPx;
          const sdz = st.z - localPz;
          mesh.visible = sdx * sdx + sdz * sdz <= STRUCT_CULL_SQ;
        }
        if (structureMeshes.size > activeStructIds.size) {
          for (const [id, mesh] of structureMeshes) {
            if (!activeStructIds.has(id)) {
              scene.remove(mesh);
              disposeUnpooledObject(mesh);
              structureMeshes.delete(id);
            }
          }
        }

        // Sync Signal Flares (crimson glow & fog:false sprites clearly visible 35m+ through blizzard)
        activeFlareIds.clear();
        const flares = snap.flares ?? [];
        for (let fi = 0; fi < flares.length; fi++) {
          const fl = flares[fi];
          activeFlareIds.add(fl.id);
          let fRig = flareRigs.get(fl.id);
          if (!fRig) {
            fRig = createFlareVisual(textures);
            fRig.group.position.set(fl.x, groundHeightAt(fl.x, fl.z), fl.z);
            fRig.group.rotation.y = (fl.x * 2.3 + fl.z * 1.7) % (Math.PI * 2);
            flareRigs.set(fl.id, fRig);
            scene.add(fRig.group);
          }
          const fdx = fl.x - localPx;
          const fdz = fl.z - localPz;
          fRig.group.visible = fdx * fdx + fdz * fdz <= 44 * 44;
          if (fRig.group.visible) {
            const remMs = Math.max(0, fl.expiresAt - Date.now());
            const fade = Math.min(1, remMs / 5000);
            const pulse =
              0.88 + Math.sin(elapsed * 22 + fi * 1.7) * 0.14 + Math.cos(elapsed * 37 + fi) * 0.06;
            fRig.light.intensity = (18 + nightBlend * 8 + blizzardStrength * 6) * pulse * fade;
            const haloScale = (2.25 + blizzardStrength * 0.65) * pulse * (0.4 + 0.6 * fade);
            fRig.haloSprite.scale.set(haloScale, haloScale, 1);
            (fRig.haloSprite.material as THREE.SpriteMaterial).opacity = 0.9 * fade;
            const coreScale = 0.85 * pulse * (0.4 + 0.6 * fade);
            fRig.coreSprite.scale.set(coreScale, coreScale, 1);
            (fRig.coreSprite.material as THREE.SpriteMaterial).opacity = 0.98 * fade;
            if (Math.random() < smoothDt * (curQuality === 'low' ? 3.5 : 7.5)) {
              particles.spawnBurst(fl.x, fRig.group.position.y + 0.18, fl.z, 0xff3b30, 1);
            }
          }
        }
        if (flareRigs.size > activeFlareIds.size) {
          for (const [id, fRig] of flareRigs) {
            if (!activeFlareIds.has(id)) {
              scene.remove(fRig.group);
              (fRig.haloSprite.material as THREE.Material).dispose();
              (fRig.coreSprite.material as THREE.Material).dispose();
              disposeUnpooledObject(fRig.group);
              flareRigs.delete(id);
            }
          }
        }

        // Sync Players (index loop, zero GC)
        shadowFrameCounter++;
        shadowHasDynamicMotion = false;
        activePlayerIds.clear();
        for (let pi = 0; pi < snap.players.length; pi++) {
          const pl = snap.players[pi];
          activePlayerIds.add(pl.id);
          const resolvedSkin = resolvePlayerSkin(pl.skinId, pl.slot);
          let rig = playerRigs.get(pl.id);
          if (rig && rig.skinId !== resolvedSkin.id) {
            disposePlayerRig(rig);
            scene.remove(rig.group);
            disposeUnpooledObject(rig.group);
            playerRigs.delete(pl.id);
            rig = undefined;
          }
          if (!rig) {
            rig = createPlayerModel(pl.slot, textures, resolvedSkin.id);
            rig.group.position.set(pl.x, groundHeightAt(pl.x, pl.z), pl.z);
            rig.prevX = pl.x;
            rig.prevZ = pl.z;
            playerRigs.set(pl.id, rig);
            scene.add(rig.group);
          }

          const isLocal = pl.id === myId && isPlaying;

          if (isLocal && predInitialized) {
            const targetY = groundHeightAt(predX, predZ) + predY;
            if (Math.hypot(predX - rig.group.position.x, predZ - rig.group.position.z) > 2.2) {
              rig.group.position.set(predX, targetY, predZ);
            } else {
              rig.group.position.x = THREE.MathUtils.damp(rig.group.position.x, predX, 30, smoothDt);
              rig.group.position.z = THREE.MathUtils.damp(rig.group.position.z, predZ, 30, smoothDt);
              rig.group.position.y = THREE.MathUtils.damp(rig.group.position.y, targetY, 26, smoothDt);
            }
          } else {
            // Dead-reckon remote players smoothly across delayed network packets
            const targetX = pl.x + pl.vx * extSec;
            const targetZ = pl.z + pl.vz * extSec;
            const targetY =
              groundHeightAt(targetX, targetZ) +
              THREE.MathUtils.clamp(pl.y + pl.vyY * extSec, 0, 1.1);
            if (Math.hypot(targetX - rig.group.position.x, targetZ - rig.group.position.z) > 7.5) {
              rig.group.position.set(targetX, targetY, targetZ);
            } else {
              rig.group.position.x = THREE.MathUtils.damp(rig.group.position.x, targetX, 13, smoothDt);
              rig.group.position.z = THREE.MathUtils.damp(rig.group.position.z, targetZ, 13, smoothDt);
              rig.group.position.y = THREE.MathUtils.damp(rig.group.position.y, targetY, 13, smoothDt);
            }
          }

          // Spawn footprints & rhythmic snow-crunch footsteps along travel distance
          const movedDist = Math.hypot(
            rig.group.position.x - rig.prevX,
            rig.group.position.z - rig.prevZ
          );
          if (!pl.downed && movedDist > 0.01) {
            rig.stepAccum += movedDist;
            rig.prevX = rig.group.position.x;
            rig.prevZ = rig.group.position.z;
            const localMoveSpeed = isLocal ? Math.hypot(predVx, predVz) : Math.hypot(pl.vx, pl.vz);
            const stepStride = localMoveSpeed > 7.2 ? 0.92 : 0.82;
            if (rig.stepAccum > stepStride) {
              rig.stepAccum = 0;
              rig.lastStepLeft = !rig.lastStepLeft;
              particles.spawnFootprint(
                rig.group.position.x,
                rig.group.position.z,
                rig.group.rotation.y,
                rig.lastStepLeft
              );
              if (isLocal && isPlaying) {
                soundEngine.playSnowFootstep(
                  localMoveSpeed > 7.2,
                  waterDepthAt(rig.group.position.x, rig.group.position.z) > 0.05
                );
              }
            }
          }

          // Cold winter breath vapor puffs every 2.6-4.0s when ambient temperature < 0°C
          if (isLocal && isPlaying && !pl.downed && (activeWeather?.temperatureC ?? -5) < 0 && now >= nextBreathAt) {
            nextBreathAt = now + 2600 + Math.random() * 1400;
            const tempC = activeWeather?.temperatureC ?? -5;
            const coldFactor = THREE.MathUtils.clamp((-tempC) / 16, 0.35, 1.0);
            const nearWarmFire = distToFire < 4.5 && (snap?.hearthFuel ?? 0) > 10 ? 0.6 : 1.0;
            const breathStrength = coldFactor * nearWarmFire;
            if (isFirstPerson) {
              const { fwdX, fwdZ } = updateFirstPersonVectors();
              particles.spawnBreathPuff(
                fpCamX + fwdX * 0.42,
                fpCamY - 0.22,
                fpCamZ + fwdZ * 0.42,
                fwdX,
                fwdZ,
                breathStrength
              );
            } else {
              const bx = Math.sin(rig.group.rotation.y);
              const bz = Math.cos(rig.group.rotation.y);
              particles.spawnBreathPuff(
                rig.group.position.x + bx * 0.28,
                rig.group.position.y + 1.48,
                rig.group.position.z + bz * 0.28,
                bx,
                bz,
                breathStrength
              );
            }
          }

          // Smooth shortest-angle yaw rotation (instant for local predicted look)
          if (isLocal && isFirstPerson) {
            rig.group.rotation.y = updateFirstPersonVectors().rotY;
          } else {
            let diff = pl.rotY - rig.group.rotation.y;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            rig.group.rotation.y += diff * (1 - Math.exp(-15 * smoothDt));
          }

          // Equipped item hand visuals (both 3rd-person & teammates)
          const eq = pl.equippedItem;
          const isKit =
            eq === 'wall_kit' ||
            eq === 'tower_kit' ||
            eq === 'tent_kit' ||
            eq === 'trap_kit' ||
            eq === 'shelter_kit';
          const isSalve =
            eq === 'healing_salve' ||
            eq === 'berry' ||
            eq === 'meat' ||
            eq === 'cooked_meat' ||
            eq === 'cooked_berry' ||
            eq === 'ember_heart' ||
            eq === 'ration';
          const isTorch = eq === 'torch';
          const isFlare = eq === 'flare';
          const isBow = eq === 'hunting_bow';
          const isAxe = eq === 'stone_axe' || eq === 'improved_axe' || eq === 'runic_axe';
          const isRes = Boolean(
            eq && !isKit && !isSalve && !isTorch && !isFlare && !isBow && !isAxe
          );

          rig.axeMesh.visible = isAxe;
          rig.bowMesh.visible = isBow;
          rig.torchMesh.visible = isTorch;
          rig.flareMesh.visible = isFlare;
          rig.salveMesh.visible = isSalve;
          rig.kitMesh.visible = isKit;
          rig.resourceMesh.visible = isRes;
          if (isRes) {
            rig.resLogMesh.visible = eq === 'wood';
            rig.resStoneMesh.visible = eq === 'stone' || eq === 'iron_scrap' || eq === 'flint';
            rig.resOrbMesh.visible =
              eq !== 'wood' && eq !== 'stone' && eq !== 'iron_scrap' && eq !== 'flint';
          }

          const hideThirdPersonBody = isFirstPerson && isLocal;
          if (isTorch && !pl.downed && !hideThirdPersonBody) {
            rig.torchLight.intensity = (16 + nightBlend * 12) * flicker;
            rig.torchFlame.scale.set(
              0.9 + Math.sin(elapsed * 14) * 0.12,
              0.9 + Math.cos(elapsed * 18) * 0.22,
              0.9 + Math.sin(elapsed * 14) * 0.12
            );
          } else {
            rig.torchLight.intensity = 0;
          }
          if (isFlare && !pl.downed && !hideThirdPersonBody) {
            rig.flareLight.intensity = (10 + nightBlend * 6) * (0.9 + Math.sin(elapsed * 22) * 0.12);
          } else {
            rig.flareLight.intensity = 0;
          }

          const effectiveSwingAt = isLocal ? Math.max(pl.swingAt, localSwingAt) : pl.swingAt;
              const swingDuration = pl.attackType === 'heavy' ? 0.72 : pl.attackType === 'bow' ? 0.28 : 0.34;
              const swingElapsed = Math.max(
                0,
                (Date.now() - effectiveSwingAt) / 1000 - (isLocal ? localSwingTimeOffset : 0)
              );
              const isLocalCharging = isLocal && leftMouseDownAt !== null;
              const isCharging = (pl.attackType === 'charging' && swingElapsed < 1.8) || isLocalCharging;
              const isSwinging = isCharging || (swingElapsed >= 0 && swingElapsed < swingDuration);
              const attackType = isLocalCharging ? 'charging' : pl.attackType;
              const attackProgress = Math.min(1, swingElapsed / swingDuration);

              if (!isLocal && pl.swingAt > (remoteSwingSeenAt.get(pl.id) ?? 0)) {
                remoteSwingSeenAt.set(pl.id, pl.swingAt);
                const previousType = remoteSwingTypeSeen.get(pl.id);
                remoteSwingTypeSeen.set(pl.id, pl.attackType);
                const distance = Math.hypot(pl.x - evRefX, pl.z - evRefZ);
                const rightX = Math.cos(localPlayer?.rotY ?? 0);
                const rightZ = -Math.sin(localPlayer?.rotY ?? 0);
                const pan =
                  distance > 0
                    ? THREE.MathUtils.clamp(
                        ((pl.x - evRefX) * rightX + (pl.z - evRefZ) * rightZ) / distance,
                        -1,
                        1
                      )
                    : 0;
                if (distance <= 22 && pl.attackType !== 'bow' && previousType !== 'charging') {
                  soundEngine.playMeleeWhoosh(pl.attackType === 'heavy', distance, pan);
                }
              }

          const activeVx = isLocal && predInitialized ? predVx : pl.vx;
          const activeVz = isLocal && predInitialized ? predVz : pl.vz;
          if (Math.hypot(activeVx, activeVz) > 0.25 || isSwinging) {
            shadowHasDynamicMotion = true;
          }

          const speed = Math.hypot(activeVx, activeVz);
          const isMoving = !pl.downed && speed > 0.45;
          const walkFreq = speed > 7.2 ? 15 : 11.5;

          if (isMoving && now - lastSplashAt > 210 && waterDepthAt(rig.group.position.x, rig.group.position.z) > 0.05) {
            lastSplashAt = now;
            const surfY = waterSurfaceYAt(rig.group.position.x, rig.group.position.z) ?? -0.3;
            particles.spawnBurst(
              rig.group.position.x,
              surfY + 0.06,
              rig.group.position.z,
              0xbbeeff,
              5
            );
          }

          if (rig.vrmRuntime) {
            // Loaded VRM character: animate humanoid bones and gate SpringBone physics on Low/Medium
            rig.group.rotation.z = THREE.MathUtils.damp(
              rig.group.rotation.z,
              pl.downed ? Math.PI / 2 : 0,
              10,
              smoothDt
            );
            vrmAnimScratch.elapsed = elapsed;
            vrmAnimScratch.slot = pl.slot;
            vrmAnimScratch.speed = speed;
            vrmAnimScratch.isMoving = isMoving;
            vrmAnimScratch.isSwinging = !pl.downed && isSwinging;
            vrmAnimScratch.swingProgress = isCharging
              ? Math.min(1, swingElapsed / 0.6)
              : isSwinging
                ? attackProgress
                : 0;
            vrmAnimScratch.attackType = attackType;
            vrmAnimScratch.comboIndex = pl.comboIndex;
            vrmAnimScratch.isBow = pl.tool === 'bow';
            vrmAnimScratch.downed = pl.downed;
            vrmAnimScratch.cameraDist = rig.group.position.distanceTo(camera.position);
            vrmAnimScratch.frameIndex = frameCounter;

            if (!hideThirdPersonBody) {
              updateVrmRuntime(rig.vrmRuntime, smoothDt, curQuality, vrmAnimScratch);
            }

            if (!pl.downed && isSwinging && pl.tool !== 'bow') {
              const p = attackProgress;
              (rig.slashArc.material as THREE.MeshBasicMaterial).opacity = isCharging
                ? 0
                : Math.sin(p * Math.PI) * 0.65;
              rig.slashArc.rotation.y =
                Math.PI / 2 - p * 1.1 + (pl.comboIndex - 1) * 0.22;
            } else {
              (rig.slashArc.material as THREE.MeshBasicMaterial).opacity = 0;
            }
          } else if (pl.downed) {
            rig.group.rotation.z = THREE.MathUtils.damp(rig.group.rotation.z, Math.PI / 2, 10, smoothDt);
            rig.bodyGroup.position.y = 0;
            (rig.slashArc.material as THREE.MeshBasicMaterial).opacity = 0;
          } else {
            rig.group.rotation.z = THREE.MathUtils.damp(rig.group.rotation.z, 0, 10, smoothDt);

            if (isMoving) {
              const phase = elapsed * walkFreq;
              const stride = Math.sin(phase) * 0.62;
              const bob = Math.abs(Math.sin(phase)) * 0.11;
              rig.bodyGroup.position.y = THREE.MathUtils.damp(rig.bodyGroup.position.y, bob, 18, smoothDt);
              rig.torsoGroup.rotation.x = THREE.MathUtils.damp(rig.torsoGroup.rotation.x, 0.14, 10, smoothDt);
              rig.torsoGroup.rotation.y = Math.cos(phase) * 0.08;
              rig.leftLeg.rotation.x = THREE.MathUtils.damp(rig.leftLeg.rotation.x, stride, 16, smoothDt);
              rig.rightLeg.rotation.x = THREE.MathUtils.damp(rig.rightLeg.rotation.x, -stride, 16, smoothDt);
              rig.leftArm.rotation.x = THREE.MathUtils.damp(rig.leftArm.rotation.x, -stride * 0.72, 16, smoothDt);
              if (rig.hairPivot) {
                rig.hairPivot.rotation.x = THREE.MathUtils.damp(
                  rig.hairPivot.rotation.x,
                  0.22 + Math.abs(Math.sin(phase)) * 0.14,
                  14,
                  smoothDt
                );
                rig.hairPivot.rotation.z = THREE.MathUtils.damp(
                  rig.hairPivot.rotation.z,
                  Math.cos(phase) * 0.16,
                  14,
                  smoothDt
                );
              }
            } else {
              const breath = Math.sin(elapsed * 2.4 + pl.slot) * 0.03;
              rig.bodyGroup.position.y = THREE.MathUtils.damp(rig.bodyGroup.position.y, breath, 8, smoothDt);
              rig.torsoGroup.scale.y = 1 + Math.sin(elapsed * 2.4 + pl.slot) * 0.025;
              rig.torsoGroup.rotation.x = THREE.MathUtils.damp(rig.torsoGroup.rotation.x, 0, 10, smoothDt);
              rig.torsoGroup.rotation.y = THREE.MathUtils.damp(rig.torsoGroup.rotation.y, 0, 10, smoothDt);
              rig.leftLeg.rotation.x = THREE.MathUtils.damp(rig.leftLeg.rotation.x, 0, 12, smoothDt);
              rig.rightLeg.rotation.x = THREE.MathUtils.damp(rig.rightLeg.rotation.x, 0, 12, smoothDt);
              rig.leftArm.rotation.x = THREE.MathUtils.damp(
                rig.leftArm.rotation.x,
                Math.sin(elapsed * 2.4 + pl.slot) * 0.05,
                8,
                smoothDt
              );
              if (rig.hairPivot) {
                rig.hairPivot.rotation.x = THREE.MathUtils.damp(
                  rig.hairPivot.rotation.x,
                  0.04 + Math.sin(elapsed * 1.9 + pl.slot) * 0.03,
                  8,
                  smoothDt
                );
                rig.hairPivot.rotation.z = THREE.MathUtils.damp(
                  rig.hairPivot.rotation.z,
                  Math.cos(elapsed * 1.4 + pl.slot) * 0.04,
                  8,
                  smoothDt
                );
              }
            }

            if (isSwinging) {
              const p = attackProgress;
              if (pl.tool === 'bow') {
                rig.rightArm.rotation.x = -Math.PI / 2.2;
                (rig.slashArc.material as THREE.MeshBasicMaterial).opacity = 0;
              } else if (isCharging) {
                const charge = isLocalCharging
                  ? Math.min(1, (performance.now() - (leftMouseDownAt ?? performance.now())) / 600)
                  : Math.min(1, swingElapsed / 0.6);
                rig.rightArm.rotation.x = -0.65 - charge * 0.9;
                rig.rightArm.rotation.z = -0.18;
                rig.torsoGroup.rotation.y -= 0.12 + charge * 0.1;
                (rig.slashArc.material as THREE.MeshBasicMaterial).opacity = 0;
              } else {
                const strike = Math.sin(p * Math.PI);
                const heavyScale = attackType === 'heavy' ? 1.35 : 1;
                rig.rightArm.rotation.x = -strike * 1.85 * heavyScale;
                rig.rightArm.rotation.z =
                  attackType === 'heavy'
                    ? -strike * 0.24
                    : (pl.comboIndex === 1 ? 0.5 : pl.comboIndex === 2 ? -0.48 : 0.16) * strike;
                rig.torsoGroup.rotation.y += strike * (attackType === 'heavy' ? 0.48 : 0.35);
                (rig.slashArc.material as THREE.MeshBasicMaterial).opacity =
                  strike * (attackType === 'heavy' ? 0.82 : 0.65);
                rig.slashArc.rotation.y = Math.PI / 2 - p * 1.1 + (pl.comboIndex - 1) * 0.22;
              }
            } else {
              const idleArm = isMoving ? Math.sin(elapsed * walkFreq) * 0.45 : 0.05;
              rig.rightArm.rotation.x = THREE.MathUtils.damp(rig.rightArm.rotation.x, idleArm, 14, smoothDt);
              (rig.slashArc.material as THREE.MeshBasicMaterial).opacity = 0;
            }
          }

          const trailMat = rig.meleeTrail.material as THREE.MeshBasicMaterial;
          if (!pl.downed && isSwinging && !isCharging && pl.tool !== 'bow') {
            const strikeStart = attackType === 'heavy' ? 0.24 : 0.18;
            const strikeEnd = attackType === 'heavy' ? 0.72 : 0.62;
            const strikeProgress = THREE.MathUtils.clamp(
              (attackProgress - strikeStart) / (strikeEnd - strikeStart),
              0,
              1
            );
            trailMat.opacity = Math.sin(strikeProgress * Math.PI) * 0.78;
            rig.meleeTrail.rotation.y =
              (pl.comboIndex - 1) * 0.38 + (attackType === 'heavy' ? 0.12 : 0);
            rig.meleeTrail.scale.setScalar(attackType === 'heavy' ? 1.35 : 1);
          } else {
            trailMat.opacity = 0;
          }

          // Hide 3rd-person body mesh of local player when in 1st-person
          rig.group.visible = !hideThirdPersonBody;

          // Local Player Camera, Viewmodel & Shadow Tracking
          if (isLocal) {
            if (!fpInitialized) {
              fpInitialized = true;
              fpYaw = pl.rotY + Math.PI;
              fpPitch = -0.14;
            }

            // Lazy-init or sync skin of fallback 1st-person viewmodel & true VRM 1st-person arms
            if (!fpViewModel || fpViewModelSlot !== pl.slot || fpViewModelSkinId !== resolvedSkin.id) {
              if (fpViewModel) {
                camera.remove(fpViewModel.group);
                disposeUnpooledObject(fpViewModel.group);
              }
              fpViewModel = createFirstPersonViewModel(pl.slot, textures, resolvedSkin.id);
              fpViewModelSlot = pl.slot;
              fpViewModelSkinId = resolvedSkin.id;
              camera.add(fpViewModel.group);
            }
            if (fpVrmRequestedSkinId !== resolvedSkin.id) {
              fpVrmRequestedSkinId = resolvedSkin.id;
              disposeLocalFpVrm();
              if (resolvedSkin.vrmUrl) {
                const reqToken = ++fpVrmLoadToken;
                const reqSkinId = resolvedSkin.id;
                const reqKit = createVrmHandItemsKit(textures);
                void loadVrmFirstPersonRig(resolvedSkin.vrmUrl, reqKit.group).then((loaded) => {
                  if (
                    disposed ||
                    reqToken !== fpVrmLoadToken ||
                    fpVrmRequestedSkinId !== reqSkinId
                  ) {
                    if (loaded) disposeVrmFirstPersonRig(loaded);
                    disposeUnpooledObject(reqKit.group);
                    return;
                  }
                  if (!loaded) {
                    disposeUnpooledObject(reqKit.group);
                    return;
                  }
                  loaded.root.visible = false;
                  camera.add(loaded.root);
                  fpVrmRig = loaded;
                  fpVrmKit = reqKit;
                });
              }
            }

            const speed = Math.hypot(activeVx, activeVz);
            const isMoving = speed > 0.45 && !pl.downed;
            const walkFreq = speed > 7.2 ? 12.5 : 9.2;

            if (isFirstPerson) {
              if (isMoving) {
                fpStepPhase += smoothDt * walkFreq;
              }
              const headBobY = isMoving ? Math.abs(Math.sin(fpStepPhase)) * 0.065 : Math.sin(elapsed * 2.1) * 0.012;
              const headBobX = isMoving ? Math.cos(fpStepPhase * 0.5) * 0.03 : 0;
              const eyeHeight = pl.downed ? 0.48 : 1.58;
              const roll = pl.downed ? 0.28 : 0;

              const shakeX = (Math.random() - 0.5) * cameraShake * 0.45;
              const shakeY = (Math.random() - 0.5) * cameraShake * 0.45;
              camKickPitch = THREE.MathUtils.damp(camKickPitch, 0, 14, smoothDt);
              camKickRoll = THREE.MathUtils.damp(camKickRoll, 0, 14, smoothDt);

              const targetFov = speed > 7.2 ? 73 : isSwinging ? 64 : 66;
              if (Math.abs(camera.fov - targetFov) > 0.03) {
                camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 7, smoothDt);
                camera.updateProjectionMatrix();
              }

              const { rightX, rightZ } = updateFirstPersonVectors();
              const desiredEyeX = rig.group.position.x + rightX * headBobX;
              const desiredEyeY = rig.group.position.y + eyeHeight + headBobY;
              const desiredEyeZ = rig.group.position.z + rightZ * headBobX;

              if (
                !fpCamInitialized ||
                Math.hypot(desiredEyeX - fpCamX, desiredEyeZ - fpCamZ) > 2.5 ||
                Math.abs(fpYaw - fpCamYaw) > 1.2
              ) {
                fpCamInitialized = true;
                fpCamX = desiredEyeX;
                fpCamY = desiredEyeY;
                fpCamZ = desiredEyeZ;
                fpCamYaw = fpYaw;
                fpCamPitch = fpPitch;
              } else {
                fpCamX = THREE.MathUtils.damp(fpCamX, desiredEyeX, 32, smoothDt);
                fpCamY = THREE.MathUtils.damp(fpCamY, desiredEyeY, 28, smoothDt);
                fpCamZ = THREE.MathUtils.damp(fpCamZ, desiredEyeZ, 32, smoothDt);
                fpCamYaw = THREE.MathUtils.damp(fpCamYaw, fpYaw, 42, smoothDt);
                fpCamPitch = THREE.MathUtils.damp(fpCamPitch, fpPitch, 42, smoothDt);
              }

              camera.position.set(
                fpCamX + shakeX + _tremorOut.posX,
                fpCamY + shakeY + _tremorOut.posY,
                fpCamZ
              );
              camera.rotation.set(
                fpCamPitch + shakeY * 0.25 + _tremorOut.pitchRad + camKickPitch,
                fpCamYaw,
                roll + _tremorOut.rollRad + camKickRoll,
                'YXZ'
              );

              // Animate 1st-person hands & equipped item (true VRM arms when loaded, fallback otherwise)
              const useTrueVrmFp = Boolean(fpVrmRig && fpVrmKit);
              if (pl.downed) {
                fpViewModel.group.visible = false;
                fpViewModel.torchLight.intensity = 0;
                fpViewModel.flareLight.intensity = 0;
                if (fpVrmRig) fpVrmRig.root.visible = false;
                if (fpVrmKit) {
                  fpVrmKit.torchLight.intensity = 0;
                  fpVrmKit.flareLight.intensity = 0;
                }
              } else {
                const eq = pl.equippedItem;
                const usingBow = eq === 'hunting_bow';
                const usingTorch = eq === 'torch';
                const usingFlare = eq === 'flare';
                const usingSalve =
                  eq === 'healing_salve' ||
                  eq === 'berry' ||
                  eq === 'meat' ||
                  eq === 'cooked_meat' ||
                  eq === 'cooked_berry' ||
                  eq === 'ember_heart' ||
                  eq === 'ration';
                const usingKit =
                  eq === 'wall_kit' ||
                  eq === 'tower_kit' ||
                  eq === 'tent_kit' ||
                  eq === 'trap_kit' ||
                  eq === 'shelter_kit';
                const usingAxe = eq === 'stone_axe' || eq === 'improved_axe' || eq === 'runic_axe';
                const usingRes = Boolean(
                  eq &&
                    !usingBow &&
                    !usingTorch &&
                    !usingFlare &&
                    !usingSalve &&
                    !usingKit &&
                    !usingAxe
                );

                fpWalkBlend = THREE.MathUtils.damp(
                  fpWalkBlend,
                  isMoving ? Math.min(1, speed / 5.5) : 0,
                  10,
                  smoothDt
                );
                sprintBlend = THREE.MathUtils.damp(
                  sprintBlend,
                  isMoving && speed > 7.2 && !isSwinging ? 1 : 0,
                  9,
                  smoothDt
                );

                if (useTrueVrmFp && fpVrmRig && fpVrmKit) {
                  fpViewModel.group.visible = false;
                  fpViewModel.torchLight.intensity = 0;
                  fpViewModel.flareLight.intensity = 0;
                  fpVrmRig.root.visible = true;

                  fpVrmKit.axeMesh.visible = usingAxe;
                  fpVrmKit.bowMesh.visible = usingBow;
                  fpVrmKit.torchMesh.visible = usingTorch;
                  fpVrmKit.flareMesh.visible = usingFlare;
                  fpVrmKit.salveMesh.visible = usingSalve;
                  fpVrmKit.kitMesh.visible = usingKit;
                  fpVrmKit.resourceMesh.visible = usingRes;
                  if (usingRes) {
                    fpVrmKit.resLogMesh.visible = eq === 'wood';
                    fpVrmKit.resStoneMesh.visible =
                      eq === 'stone' || eq === 'iron_scrap' || eq === 'flint';
                    fpVrmKit.resOrbMesh.visible =
                      eq !== 'wood' && eq !== 'stone' && eq !== 'iron_scrap' && eq !== 'flint';
                  }

                  if (usingTorch) {
                    fpVrmKit.torchLight.intensity = (17 + nightBlend * 14) * flicker;
                    fpVrmKit.torchFlame.scale.set(
                      0.9 + Math.sin(elapsed * 15) * 0.14,
                      0.9 + Math.cos(elapsed * 19) * 0.24,
                      0.9 + Math.sin(elapsed * 15) * 0.14
                    );
                  } else {
                    fpVrmKit.torchLight.intensity = 0;
                  }
                  if (usingFlare) {
                    fpVrmKit.flareLight.intensity =
                      (12 + nightBlend * 8) * (0.9 + Math.sin(elapsed * 22) * 0.14);
                  } else {
                    fpVrmKit.flareLight.intensity = 0;
                  }

                  fpVrmAnimScratch.elapsed = elapsed;
                  fpVrmAnimScratch.stepPhase = fpStepPhase * 0.5;
                  fpVrmAnimScratch.walkBlend = fpWalkBlend;
                  fpVrmAnimScratch.sprintBlend = sprintBlend;
                  fpVrmAnimScratch.swayYaw = swayYaw;
                  fpVrmAnimScratch.swayPitch = swayPitch;
                  fpVrmAnimScratch.isSwinging = isSwinging;
                  fpVrmAnimScratch.isCharging = isCharging;
                  fpVrmAnimScratch.chargeRatio = isLocalCharging
                    ? Math.min(1, (performance.now() - (leftMouseDownAt ?? performance.now())) / 600)
                    : Math.min(1, swingElapsed / 0.6);
                  fpVrmAnimScratch.swingProgress = attackProgress;
                  fpVrmAnimScratch.attackType = attackType;
                  fpVrmAnimScratch.comboIndex = pl.comboIndex;
                  fpVrmAnimScratch.usingBow = usingBow;
                  fpVrmAnimScratch.usingTorch = usingTorch;
                  fpVrmAnimScratch.usingFlare = usingFlare;
                  fpVrmAnimScratch.holdingItem = Boolean(eq);
                  updateVrmFirstPersonRig(fpVrmRig, handDt, fpVrmAnimScratch);
                } else {
                  if (fpVrmRig) fpVrmRig.root.visible = false;
                  if (fpVrmKit) {
                    fpVrmKit.torchLight.intensity = 0;
                    fpVrmKit.flareLight.intensity = 0;
                  }
                  fpViewModel.group.visible = true;

                  fpViewModel.axeMesh.visible = usingAxe;
                  fpViewModel.bowMesh.visible = usingBow;
                  fpViewModel.torchMesh.visible = usingTorch;
                  fpViewModel.flareMesh.visible = usingFlare;
                  fpViewModel.salveMesh.visible = usingSalve;
                  fpViewModel.kitMesh.visible = usingKit;
                  fpViewModel.resourceMesh.visible = usingRes;
                  if (usingRes) {
                    fpViewModel.resLogMesh.visible = eq === 'wood';
                    fpViewModel.resStoneMesh.visible =
                      eq === 'stone' || eq === 'iron_scrap' || eq === 'flint';
                    fpViewModel.resOrbMesh.visible =
                      eq !== 'wood' && eq !== 'stone' && eq !== 'iron_scrap' && eq !== 'flint';
                  }

                  if (usingTorch) {
                    fpViewModel.torchLight.intensity = (17 + nightBlend * 14) * flicker;
                    fpViewModel.torchFlame.scale.set(
                      0.9 + Math.sin(elapsed * 15) * 0.14,
                      0.9 + Math.cos(elapsed * 19) * 0.24,
                      0.9 + Math.sin(elapsed * 15) * 0.14
                    );
                  } else {
                    fpViewModel.torchLight.intensity = 0;
                  }
                  if (usingFlare) {
                    fpViewModel.flareLight.intensity =
                      (12 + nightBlend * 8) * (0.9 + Math.sin(elapsed * 22) * 0.14);
                  } else {
                    fpViewModel.flareLight.intensity = 0;
                  }

                  // Smooth idle breathing + figure-8 walking sway (zero GC)
                  computeFirstPersonHandMotion(
                    elapsed,
                    fpStepPhase * 0.5,
                    fpWalkBlend,
                    sprintBlend,
                    _handMotion
                  );

                  // Left hand placement (compact off-center resting pose vs bow brace)
                  const targetLX = usingBow ? -0.22 : -0.4;
                  const targetLY = usingBow ? -0.26 : -0.38;
                  const targetLZ = usingBow ? -0.56 : -0.46;
                  fpViewModel.leftHandGroup.position.x = THREE.MathUtils.damp(
                    fpViewModel.leftHandGroup.position.x,
                    targetLX - _handMotion.posX * 0.65 + swayYaw * 0.38,
                    14,
                    smoothDt
                  );
                  fpViewModel.leftHandGroup.position.y = THREE.MathUtils.damp(
                    fpViewModel.leftHandGroup.position.y,
                    targetLY + _handMotion.posY * 0.78 + swayPitch * 0.38,
                    14,
                    smoothDt
                  );
                  fpViewModel.leftHandGroup.position.z = THREE.MathUtils.damp(
                    fpViewModel.leftHandGroup.position.z,
                    targetLZ - _handMotion.posZ * 0.55,
                    14,
                    smoothDt
                  );
                  fpViewModel.leftHandGroup.rotation.x = THREE.MathUtils.damp(
                    fpViewModel.leftHandGroup.rotation.x,
                    _handMotion.rotX * 0.55 + swayPitch * 0.35,
                    16,
                    smoothDt
                  );
                  fpViewModel.leftHandGroup.rotation.z = THREE.MathUtils.damp(
                    fpViewModel.leftHandGroup.rotation.z,
                    -_handMotion.rotZ * 0.5,
                    16,
                    smoothDt
                  );

                  // Right hand placement + smooth 3-phase chop impulse (windup -> snap strike -> smooth return) with hit-stop
                  let swingRx = 0;
                  let swingRy = 0;
                  let swingRz = 0;
                  let swingPz = 0;
                  let swingPx = 0;
                  let swingPy = 0;
                  if (isSwinging) {
                    const p = attackProgress;
                    if (usingBow) {
                      const recoil = Math.sin(p * Math.PI);
                      swingPz = recoil * 0.08;
                      swingRx = recoil * 0.14;
                    } else if (isCharging) {
                      const charge = isLocalCharging
                        ? Math.min(1, (performance.now() - (leftMouseDownAt ?? performance.now())) / 600)
                        : Math.min(1, swingElapsed / 0.6);
                      swingRx = 0.36 + charge * 0.74;
                      swingRy = -0.16 - charge * 0.12;
                      swingRz = -0.2 - charge * 0.1;
                      swingPz = 0.07 + charge * 0.15;
                      swingPy = 0.04 + charge * 0.12;
                    } else if (attackType === 'heavy') {
                      if (p < 0.34) {
                        const t = p / 0.34;
                        const ease = 1 - (1 - t) * (1 - t);
                        swingRx = 0.72 * ease;
                        swingRy = -0.26 * ease;
                        swingRz = -0.34 * ease;
                        swingPz = 0.17 * ease;
                        swingPy = 0.13 * ease;
                      } else if (p < 0.62) {
                        const t = (p - 0.34) / 0.28;
                        const ease = t * t * (3 - 2 * t);
                        swingRx = THREE.MathUtils.lerp(0.72, -1.72, ease);
                        swingRy = THREE.MathUtils.lerp(-0.26, 0.56, ease);
                        swingRz = THREE.MathUtils.lerp(-0.34, 0.5, ease);
                        swingPx = THREE.MathUtils.lerp(0, -0.2, ease);
                        swingPy = THREE.MathUtils.lerp(0.13, -0.08, ease);
                        swingPz = THREE.MathUtils.lerp(0.17, -0.32, ease);
                      } else {
                        const t = (p - 0.62) / 0.38;
                        const ease = 1 - Math.pow(1 - t, 3);
                        swingRx = THREE.MathUtils.lerp(-1.72, 0, ease);
                        swingRy = THREE.MathUtils.lerp(0.56, 0, ease);
                        swingRz = THREE.MathUtils.lerp(0.5, 0, ease);
                        swingPx = THREE.MathUtils.lerp(-0.2, 0, ease);
                        swingPy = THREE.MathUtils.lerp(-0.08, 0, ease);
                        swingPz = THREE.MathUtils.lerp(-0.32, 0, ease);
                      }
                    } else if (p < 0.22) {
                      // Phase 1: snappy windup back & up
                      const t = p / 0.22;
                      const ease = 1 - (1 - t) * (1 - t);
                      swingRx = 0.34 * ease;
                      swingRy = -0.14 * ease;
                      swingRz =
                        (pl.comboIndex === 1 ? -0.28 : pl.comboIndex === 2 ? 0.42 : -0.18) * ease;
                      swingPz = 0.05 * ease;
                      swingPy = 0.04 * ease;
                    } else if (p < 0.46) {
                      // Phase 2: fast forward diagonal chop strike
                      const t = (p - 0.22) / 0.24;
                      const ease = t * t * (3 - 2 * t);
                      swingRx = THREE.MathUtils.lerp(0.34, -1.16, ease);
                      const side = pl.comboIndex === 1 ? -0.3 : pl.comboIndex === 2 ? 0.24 : 0.44;
                      swingRy = THREE.MathUtils.lerp(-0.14, side, ease);
                      swingRz = THREE.MathUtils.lerp(-0.18, pl.comboIndex === 2 ? 0.78 : 0.4, ease);
                      swingPx = THREE.MathUtils.lerp(0, -0.13, ease);
                      swingPy = THREE.MathUtils.lerp(0.04, -0.05, ease);
                      swingPz = THREE.MathUtils.lerp(0.05, -0.2, ease);
                    } else {
                      // Phase 3: smooth ease-out return to resting pose
                      const t = (p - 0.46) / 0.54;
                      const ease = 1 - Math.pow(1 - t, 3);
                      swingRx = THREE.MathUtils.lerp(-1.16, 0, ease);
                      swingRy = THREE.MathUtils.lerp(0.44, 0, ease);
                      swingRz = THREE.MathUtils.lerp(0.4, 0, ease);
                      swingPx = THREE.MathUtils.lerp(-0.13, 0, ease);
                      swingPy = THREE.MathUtils.lerp(-0.05, 0, ease);
                      swingPz = THREE.MathUtils.lerp(-0.2, 0, ease);
                    }
                  }

                  const baseRX = usingBow ? 0.22 : 0.36;
                  const baseRY = usingBow ? -0.27 : -0.34;
                  const baseRZ = usingBow ? -0.48 : -0.56;
                  const motionScale = isSwinging ? 0.25 : 1.0;

                  fpViewModel.rightHandGroup.position.x = THREE.MathUtils.damp(
                    fpViewModel.rightHandGroup.position.x,
                    baseRX + _handMotion.posX * motionScale + swayYaw * 0.48 + swingPx - sprintBlend * 0.05,
                    20,
                    handDt
                  );
                  fpViewModel.rightHandGroup.position.y = THREE.MathUtils.damp(
                    fpViewModel.rightHandGroup.position.y,
                    baseRY + _handMotion.posY * motionScale + swayPitch * 0.48 + swingPy - sprintBlend * 0.04,
                    20,
                    handDt
                  );
                  fpViewModel.rightHandGroup.position.z = THREE.MathUtils.damp(
                    fpViewModel.rightHandGroup.position.z,
                    baseRZ + _handMotion.posZ * motionScale + swingPz,
                    22,
                    handDt
                  );
                  fpViewModel.rightHandGroup.rotation.x = THREE.MathUtils.damp(
                    fpViewModel.rightHandGroup.rotation.x,
                    swingRx + _handMotion.rotX * motionScale + swayPitch * 0.65 - sprintBlend * 0.14,
                    24,
                    handDt
                  );
                  fpViewModel.rightHandGroup.rotation.y = THREE.MathUtils.damp(
                    fpViewModel.rightHandGroup.rotation.y,
                    swingRy + _handMotion.rotY * motionScale + swayYaw * 0.65 + sprintBlend * 0.18,
                    24,
                    handDt
                  );
                  fpViewModel.rightHandGroup.rotation.z = THREE.MathUtils.damp(
                    fpViewModel.rightHandGroup.rotation.z,
                    swingRz + _handMotion.rotZ * motionScale + sprintBlend * 0.12,
                    24,
                    handDt
                  );
                  const fpTrailMat = fpViewModel.meleeTrail.material as THREE.MeshBasicMaterial;
                  if (isSwinging && !isCharging && !usingBow) {
                    const strikeStart = attackType === 'heavy' ? 0.24 : 0.18;
                    const strikeEnd = attackType === 'heavy' ? 0.72 : 0.62;
                    const strikeProgress = THREE.MathUtils.clamp(
                      (attackProgress - strikeStart) / (strikeEnd - strikeStart),
                      0,
                      1
                    );
                    fpTrailMat.opacity = Math.sin(strikeProgress * Math.PI) * 0.86;
                    fpViewModel.meleeTrail.rotation.y =
                      (pl.comboIndex - 1) * 0.38 + (attackType === 'heavy' ? 0.12 : 0);
                    fpViewModel.meleeTrail.scale.setScalar(attackType === 'heavy' ? 1.35 : 1);
                  } else {
                    fpTrailMat.opacity = 0;
                  }
                }
              }

              // Update center-screen raycast for building preview
              if (curTool.startsWith('build_')) {
                updateAimFromCenterRay();
              }
            } else {
              // 3rd-person Tactical / Close Camera
              const justLeftFirstPerson = fpCamInitialized;
              fpCamInitialized = false;
              fpViewModel.group.visible = false;
              fpViewModel.torchLight.intensity = 0;
              fpViewModel.flareLight.intensity = 0;
              if (fpVrmRig) fpVrmRig.root.visible = false;
              if (fpVrmKit) {
                fpVrmKit.torchLight.intensity = 0;
                fpVrmKit.flareLight.intensity = 0;
              }
              if (justLeftFirstPerson) {
                camera.fov = 46;
                camera.updateProjectionMatrix();
              } else if (Math.abs(camera.fov - 46) > 0.03) {
                camera.fov = THREE.MathUtils.damp(camera.fov, 46, 6, smoothDt);
                camera.updateProjectionMatrix();
              }

              const targetZoom = speed > 7.2 ? 1.4 : isSwinging ? -0.9 : 0;
              dynamicZoomOffset = THREE.MathUtils.damp(dynamicZoomOffset, targetZoom, 4.5, smoothDt);

              const baseDist = preset === 'close' ? 11.2 : 17.2;
              const baseHeight = preset === 'close' ? 9.2 : 14.2;
              const camDist = baseDist + dynamicZoomOffset;
              const camHeight = baseHeight + dynamicZoomOffset * 0.65;

              const shakeX = (Math.random() - 0.5) * cameraShake + _tremorOut.posX * 2.2;
              const shakeY = (Math.random() - 0.5) * cameraShake + _tremorOut.posY * 2.2;

              _camDesired.set(
                rig.group.position.x + shakeX,
                rig.group.position.y + camHeight + shakeY,
                rig.group.position.z + camDist
              );
              _camTarget.set(
                rig.group.position.x,
                rig.group.position.y + 1.15,
                rig.group.position.z
              );
              if (justLeftFirstPerson) {
                camera.position.copy(_camDesired);
                _camLookAt.copy(_camTarget);
              } else {
                camera.position.x = THREE.MathUtils.damp(camera.position.x, _camDesired.x, 7.5, smoothDt);
                camera.position.y = THREE.MathUtils.damp(camera.position.y, _camDesired.y, 7.5, smoothDt);
                camera.position.z = THREE.MathUtils.damp(camera.position.z, _camDesired.z, 7.5, smoothDt);
                _camLookAt.x = THREE.MathUtils.damp(_camLookAt.x, _camTarget.x, 9, smoothDt);
                _camLookAt.y = THREE.MathUtils.damp(_camLookAt.y, _camTarget.y, 9, smoothDt);
                _camLookAt.z = THREE.MathUtils.damp(_camLookAt.z, _camTarget.z, 9, smoothDt);
              }
              camera.lookAt(_camLookAt);
            }

            // Build ghost preview (zero GC loop)
            const eqBuildKind =
              pl.equippedItem === 'wall_kit'
                ? 'wall'
                : pl.equippedItem === 'tower_kit'
                  ? 'tower'
                  : pl.equippedItem === 'tent_kit'
                    ? 'tent'
                    : pl.equippedItem === 'trap_kit'
                      ? 'trap'
                      : pl.equippedItem === 'shelter_kit'
                        ? 'shelter'
                        : null;
            for (let gi = 0; gi < ghostEntries.length; gi++) {
              const k = ghostEntries[gi][0];
              const ghost = ghostEntries[gi][1];
              const match = eqBuildKind === k || curTool === `build_${k}`;
              ghost.visible = match && !pl.downed;
              if (match) {
                const gx = aimWorld.x;
                const gz = aimWorld.z;
                ghost.position.set(gx, groundHeightAt(gx, gz), gz);
                ghost.rotation.y = Math.atan2(gx - pl.x, gz - pl.z);
              }
            }
          }
        }
        if (playerRigs.size > activePlayerIds.size) {
          for (const [id, rig] of playerRigs) {
            if (!activePlayerIds.has(id)) {
              disposePlayerRig(rig);
              scene.remove(rig.group);
              disposeUnpooledObject(rig.group);
              playerRigs.delete(id);
            }
          }
        }

        // Sync wildlife & hostile creatures with dead-reckoning and animations.
        activeEnemyIds.clear();
        for (let ei = 0; ei < snap.enemies.length; ei++) {
          const en = snap.enemies[ei];
          activeEnemyIds.add(en.id);
          let rig = enemyRigs.get(en.id);
          if (!rig) {
            rig = createEnemyModel(en.kind, textures);
            rig.group.position.set(en.x, groundHeightAt(en.x, en.z), en.z);
            enemyRigs.set(en.id, rig);
            scene.add(rig.group);
          }
          const targetEx = en.x + (en.vx ?? 0) * extSec;
          const targetEz = en.z + (en.vz ?? 0) * extSec;
          const ty = groundHeightAt(targetEx, targetEz);
          if (Math.hypot(targetEx - rig.group.position.x, targetEz - rig.group.position.z) > 7.5) {
            rig.group.position.set(targetEx, ty, targetEz);
          } else {
            rig.group.position.x = THREE.MathUtils.damp(rig.group.position.x, targetEx, 12, smoothDt);
            rig.group.position.z = THREE.MathUtils.damp(rig.group.position.z, targetEz, 12, smoothDt);
            rig.group.position.y = THREE.MathUtils.damp(rig.group.position.y, ty, 12, smoothDt);
          }
          rig.group.rotation.y = en.rotY;

          if (en.attackAt > rig.lastAttackAt) {
            rig.lastAttackAt = en.attackAt;
          }
          const atkAge = (Date.now() - rig.lastAttackAt) / 1000;
          const isAttacking = rig.lastAttackAt > 0 && atkAge >= 0 && atkAge < 0.36;
          const atkWave = isAttacking ? Math.sin((atkAge / 0.36) * Math.PI) : 0;

          const eSpeed = Math.hypot(en.vx ?? 0, en.vz ?? 0);
          if (eSpeed > 0.2 || isAttacking) {
            shadowHasDynamicMotion = true;
          }
          const moveAmp = Math.min(1, eSpeed / 3.8);
          const seedPhase = en.x * 0.7 + en.z * 0.5;

          if (en.kind === 'spirit') {
            rig.bodyMesh.position.y = 0.98 + Math.sin(elapsed * 3.4 + seedPhase) * 0.14;
            if (rig.headGroup) {
              rig.headGroup.position.y = 1.66 + Math.sin(elapsed * 3.4 + seedPhase) * 0.14;
              rig.headGroup.rotation.y = Math.sin(elapsed * 2.1 + seedPhase) * 0.15;
            }
            if (rig.weaponArm) {
              rig.weaponArm.rotation.x = -atkWave * 0.85 + Math.sin(elapsed * 2.8) * 0.08;
            }
            for (let i = 0; i < rig.legs.length; i++) {
              const orb = rig.legs[i];
              const orbitA = elapsed * 2.6 + i * Math.PI;
              orb.position.set(
                Math.cos(orbitA) * 0.52,
                1.15 + Math.sin(elapsed * 4 + i) * 0.14,
                Math.sin(orbitA) * 0.52
              );
              orb.rotation.y = elapsed * 3;
            }
          } else if (en.kind === 'skeleton') {
            const stride = Math.sin(elapsed * 11 + seedPhase) * 0.58 * moveAmp;
            for (let i = 0; i < rig.legs.length; i++) {
              rig.legs[i].rotation.x = i % 2 === 0 ? stride : -stride;
            }
            rig.bodyMesh.position.y = 0.74 + Math.abs(stride) * 0.06 + Math.sin(elapsed * 2.5 + seedPhase) * 0.02;
            rig.bodyMesh.rotation.x = 0.08 * moveAmp + atkWave * 0.24;
            if (rig.headGroup) {
              rig.headGroup.rotation.y = Math.sin(elapsed * 1.9 + seedPhase) * 0.12;
            }
            if (rig.weaponArm) {
              rig.weaponArm.rotation.x = isAttacking
                ? -atkWave * 1.85
                : -0.22 + Math.sin(elapsed * 11 + seedPhase) * 0.35 * moveAmp;
            }
          } else if (en.kind === 'deer') {
            // Carpathian Deer state-driven animations (GRAZE / ALERT / FLEE)
            const isGrazing = en.aiState === 'GRAZE' && moveAmp < 0.18;
            const isAlert = en.aiState === 'ALERT';
            const isFleeing = en.aiState === 'FLEE';
            const trotFreq = isFleeing ? 15.8 : 11.5;
            const trot = Math.sin(elapsed * trotFreq + seedPhase) * (isFleeing ? 0.66 : 0.52) * moveAmp;
            const trotBack =
              Math.sin(elapsed * trotFreq + seedPhase + 0.85) * (isFleeing ? 0.66 : 0.52) * moveAmp;
            if (rig.legs.length >= 4) {
              rig.legs[0].rotation.x = trot;
              rig.legs[1].rotation.x = -trot;
              rig.legs[2].rotation.x = -trotBack;
              rig.legs[3].rotation.x = trotBack;
            }
            rig.bodyMesh.position.y =
              0.78 +
              Math.abs(Math.sin(elapsed * trotFreq + seedPhase)) * 0.065 * moveAmp +
              Math.sin(elapsed * 2.1 + seedPhase) * 0.015;
            if (rig.headGroup) {
              if (isGrazing) {
                rig.headGroup.rotation.x = 0.36 + Math.sin(elapsed * 2.4 + seedPhase) * 0.09;
                rig.headGroup.rotation.y = Math.sin(elapsed * 1.1 + seedPhase) * 0.14;
              } else if (isAlert) {
                rig.headGroup.rotation.x = -0.16;
                rig.headGroup.rotation.y = Math.sin(elapsed * 3.8 + seedPhase) * 0.04;
              } else {
                rig.headGroup.rotation.x = Math.sin(elapsed * 1.7 + seedPhase) * 0.08 * (1 - moveAmp * 0.6);
                rig.headGroup.rotation.y = Math.sin(elapsed * 1.2 + seedPhase) * 0.16 * (1 - moveAmp * 0.5);
              }
            }
            if (rig.tailMesh) {
              rig.tailMesh.rotation.y = Math.sin(elapsed * (isFleeing ? 10 : 5) + seedPhase) * 0.18;
            }
          } else {
            // Wolf / Alpha state-driven animations (STALK crouch / FLEE sprint / bite lunge)
            const isStalking = en.aiState === 'STALK';
            const isFleeing = en.aiState === 'FLEE';
            const gallopFreq = isStalking ? 8.8 : isFleeing ? 16.5 : 14.5;
            const gallop = Math.sin(elapsed * gallopFreq + seedPhase) * (isStalking ? 0.38 : 0.62) * moveAmp;
            const gallopBack =
              Math.sin(elapsed * gallopFreq + seedPhase + 0.7) * (isStalking ? 0.38 : 0.62) * moveAmp;
            if (rig.legs.length >= 4) {
              rig.legs[0].rotation.x = gallop;
              rig.legs[1].rotation.x = -gallop;
              rig.legs[2].rotation.x = -gallopBack;
              rig.legs[3].rotation.x = gallopBack;
            }
            const baseBodyY = isStalking ? 0.53 : 0.62;
            rig.bodyMesh.position.y =
              baseBodyY +
              Math.abs(Math.sin(elapsed * gallopFreq + seedPhase)) * (isStalking ? 0.035 : 0.08) * moveAmp +
              Math.sin(elapsed * 3.2 + seedPhase) * 0.02;
            rig.bodyMesh.position.z = atkWave * 0.28;
            rig.bodyMesh.rotation.x = atkWave * 0.18 + (isStalking ? 0.08 : 0);
            if (rig.headGroup) {
              rig.headGroup.rotation.x =
                atkWave * 0.42 + (isStalking ? 0.15 : 0) + Math.sin(elapsed * 2.2 + seedPhase) * 0.05;
              rig.headGroup.rotation.y = Math.sin(elapsed * 1.6 + seedPhase) * 0.14 * (1 - moveAmp * 0.5);
            }
            if (rig.tailMesh) {
              rig.tailMesh.rotation.y = Math.sin(elapsed * (4 + moveAmp * 8) + seedPhase) * (isStalking ? 0.12 : 0.28);
            }
          }

          if (rig.eyeGlowMats) {
            const distEyeFade =
              1 - THREE.MathUtils.clamp((Math.hypot(en.x - localPx, en.z - localPz) - 34) / 14, 0, 0.75);
            for (let i = 0; i < rig.eyeGlowMats.length; i++) {
              const em = rig.eyeGlowMats[i];
              if (em.transparent) {
                em.opacity =
                  (0.28 + nightBlend * 0.64) *
                  distEyeFade *
                  (0.85 + Math.sin(elapsed * 6 + seedPhase) * 0.15);
              }
            }
          }

          rig.group.scale.setScalar(1);
          if (rig.hitFlash > 0.01) {
            rig.hitFlash = THREE.MathUtils.damp(rig.hitFlash, 0, 12, delta);
            rig.furMat.emissive.setHex(0xff5a28);
            rig.furMat.emissiveIntensity = rig.hitFlash * 1.2;
          } else {
            rig.furMat.emissiveIntensity = en.kind === 'spirit' ? 0.65 : 0;
          }
        }
        if (enemyRigs.size > activeEnemyIds.size) {
          for (const [id, rig] of enemyRigs) {
            if (!activeEnemyIds.has(id)) {
              scene.remove(rig.group);
              rig.furMat.dispose();
              if (rig.eyeGlowMats) {
                for (let mi = 0; mi < rig.eyeGlowMats.length; mi++) {
                  rig.eyeGlowMats[mi].dispose();
                }
              }
              enemyRigs.delete(id);
            }
          }
        }

        // Sync Projectiles (client-integrated flight between packets + gentle correction)
        activeProjIds.clear();
        for (let i = 0; i < snap.projectiles.length; i++) {
          const prj = snap.projectiles[i];
          activeProjIds.add(prj.id);
          const targetPx = prj.x + prj.vx * extSec;
          const targetPz = prj.z + prj.vz * extSec;
          let mesh = projectileMeshes.get(prj.id);
          if (!mesh) {
            const isOrb = prj.from === 'tower' || prj.from === 'enemy';
            const colorHex =
              prj.from === 'tower'
                ? 0xff7b24
                : prj.from === 'enemy'
                  ? 0x38bdf8
                  : 0xffe28a;
            mesh = new THREE.Mesh(isOrb ? orbGeo : arrowGeo, getProjMat(colorHex));
            mesh.position.set(targetPx, groundHeightAt(targetPx, targetPz) + 1.2, targetPz);
            mesh.rotation.y = Math.atan2(prj.vx, prj.vz);
            projectileMeshes.set(prj.id, mesh);
            scene.add(mesh);
          } else {
            mesh.position.x += prj.vx * delta;
            mesh.position.z += prj.vz * delta;
            mesh.position.x = THREE.MathUtils.damp(mesh.position.x, targetPx, 10, delta);
            mesh.position.z = THREE.MathUtils.damp(mesh.position.z, targetPz, 10, delta);
            mesh.position.y = groundHeightAt(mesh.position.x, mesh.position.z) + 1.2;
          }
        }
        if (projectileMeshes.size > activeProjIds.size) {
          for (const [id, mesh] of projectileMeshes) {
            if (!activeProjIds.has(id)) {
              scene.remove(mesh);
              projectileMeshes.delete(id);
            }
          }
        }

        // Sync Pings (pooled shared geometry & material)
        activePingIds.clear();
        for (let i = 0; i < snap.pings.length; i++) {
          const pg = snap.pings[i];
          activePingIds.add(pg.id);
          let grp = pingMeshes.get(pg.id);
          if (!grp) {
            grp = new THREE.Group();
            const beamMat = getPingMat(PLAYER_COLORS[pg.slot % PLAYER_COLORS.length]);
            const beam = new THREE.Mesh(pingBeamGeo, beamMat);
            beam.position.y = 3;
            const ring = new THREE.Mesh(pingRingGeo, beamMat);
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.06;
            grp.add(beam, ring);
            grp.position.set(pg.x, groundHeightAt(pg.x, pg.z), pg.z);
            pingMeshes.set(pg.id, grp);
            scene.add(grp);
          }
          grp.visible = true;
          grp.rotation.y = elapsed * 2.2;
        }
        if (pingMeshes.size > activePingIds.size) {
          for (const [id, grp] of pingMeshes) {
            if (!activePingIds.has(id)) {
              scene.remove(grp);
              pingMeshes.delete(id);
            }
          }
        }

        // Update 2D projected DOM nameplates & popups (cached strings skip redundant DOM mutations)
        const labelsLayer = labelsLayerRef.current;
        if (labelsLayer) {
          const w = viewW;
          const h = viewH;
          camera.getWorldDirection(_camForward);

          for (let i = 0; i < snap.players.length; i++) {
            const pl = snap.players[i];
            let entry = playerNameEls.get(pl.id);
            if (!entry) {
              const el = document.createElement('div');
              el.className =
                'absolute left-0 top-0 pointer-events-none text-[11px] font-medium tracking-wide whitespace-nowrap text-slate-100/95 [text-shadow:0_1px_4px_rgba(0,0,0,0.92),0_0_2px_rgba(0,0,0,0.85)]';
              labelsLayer.appendChild(el);
              entry = {
                el,
                text: '',
                color: '',
                opacity: '',
                visible: false,
                lastTransform: '',
              };
              playerNameEls.set(pl.id, entry);
            }

            if (isFirstPerson && pl.id === myId) {
              if (entry.visible) {
                entry.el.style.display = 'none';
                entry.visible = false;
              }
              continue;
            }

            const rig = playerRigs.get(pl.id);
            if (rig) {
              const dx = rig.group.position.x - camera.position.x;
              const dz = rig.group.position.z - camera.position.z;
              const distSq = dx * dx + dz * dz;
              if (distSq > 22 * 22) {
                if (entry.visible) {
                  entry.el.style.display = 'none';
                  entry.visible = false;
                }
                continue;
              }

              _vec3.copy(rig.group.position);
              _vec3.y += 2.15;
              const inFront =
                (_vec3.x - camera.position.x) * _camForward.x +
                  (_vec3.y - camera.position.y) * _camForward.y +
                  (_vec3.z - camera.position.z) * _camForward.z >
                0.2;
              _vec3.project(camera);
              if (inFront && _vec3.z < 1) {
                const sx = Math.round((_vec3.x + 1) * 0.5 * w);
                const sy = Math.round((-_vec3.y + 1) * 0.5 * h);
                if (!entry.visible) {
                  entry.el.style.display = 'block';
                  entry.visible = true;
                }
                const nextTransform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
                if (entry.lastTransform !== nextTransform) {
                  entry.lastTransform = nextTransform;
                  entry.el.style.transform = nextTransform;
                }
                const dist = Math.sqrt(distSq);
                const fadeOp = (1 - THREE.MathUtils.clamp((dist - 10) / 12, 0, 1)) * 0.92;
                const nextOp = fadeOp.toFixed(2);
                if (entry.opacity !== nextOp) {
                  entry.opacity = nextOp;
                  entry.el.style.opacity = nextOp;
                }
                const statusSuffix = pl.downed
                  ? ` · Поранений (${Math.round(pl.reviveProgress * 100)}%)`
                  : pl.hp < pl.maxHp
                    ? ` · ${Math.round(pl.hp)} HP`
                    : '';
                const nextText = `${pl.name}${statusSuffix}`;
                if (entry.text !== nextText) {
                  entry.text = nextText;
                  entry.el.textContent = nextText;
                }
                const nextColor = pl.downed ? '#fca5a5' : '#f1f5f9';
                if (entry.color !== nextColor) {
                  entry.color = nextColor;
                  entry.el.style.color = nextColor;
                }
              } else if (entry.visible) {
                entry.el.style.display = 'none';
                entry.visible = false;
              }
            }
          }
          if (playerNameEls.size > activePlayerIds.size) {
            for (const [id, entry] of playerNameEls) {
              if (!activePlayerIds.has(id)) {
                entry.el.remove();
                playerNameEls.delete(id);
              }
            }
          }

          // Floating damage & resource pickup numbers with pop-in scale
          for (let i = popups.length - 1; i >= 0; i--) {
            const p = popups[i];
            const age = (now - p.bornAt) / 1000;
            if (age > 1.2) {
              const pEntry = popupEls.get(p.id);
              if (pEntry) {
                pEntry.el.remove();
                popupEls.delete(p.id);
              }
              popups.splice(i, 1);
              continue;
            }
            let pEntry = popupEls.get(p.id);
            if (!pEntry) {
              const el = document.createElement('div');
              el.className =
                'absolute left-0 top-0 pointer-events-none text-sm font-bold font-mono-tabular whitespace-nowrap drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]';
              el.textContent = p.text;
              el.style.color = p.color;
              labelsLayer.appendChild(el);
              pEntry = { el, visible: true, lastTransform: '', lastOpacity: '' };
              popupEls.set(p.id, pEntry);
            }
            const arcY = p.y + age * 1.55;
            _vec3.set(p.x, arcY, p.z);
            const inFront =
              (_vec3.x - camera.position.x) * _camForward.x +
                (_vec3.y - camera.position.y) * _camForward.y +
                (_vec3.z - camera.position.z) * _camForward.z >
              0.2;
            _vec3.project(camera);
            if (inFront && _vec3.z < 1) {
              const sx = Math.round((_vec3.x + 1) * 0.5 * w);
              const sy = Math.round((-_vec3.y + 1) * 0.5 * h);
              const popScale = age < 0.14 ? 0.7 + (age / 0.14) * 0.45 : 1.15 - age * 0.2;
              if (!pEntry.visible) {
                pEntry.el.style.display = 'block';
                pEntry.visible = true;
              }
              const nextOp = Math.max(0, 1 - Math.pow(age / 1.2, 2)).toFixed(2);
              if (pEntry.lastOpacity !== nextOp) {
                pEntry.lastOpacity = nextOp;
                pEntry.el.style.opacity = nextOp;
              }
              const nextTf = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%) scale(${popScale.toFixed(2)})`;
              if (pEntry.lastTransform !== nextTf) {
                pEntry.lastTransform = nextTf;
                pEntry.el.style.transform = nextTf;
              }
            } else if (pEntry.visible) {
              pEntry.el.style.display = 'none';
              pEntry.visible = false;
            }
          }
        }
      }

      // Update tight light-space texel-snapped sun shadow frustum around player (zero shadow shimmering)
      if (renderer.shadowMap.enabled) {
        shadowFrameCounter++;
        const focusX = isPlaying && predInitialized ? predX : localPlayer ? localPlayer.x : 0;
        const focusZ = isPlaying && predInitialized ? predZ : localPlayer ? localPlayer.z : 0;
        const focusY = groundHeightAt(focusX, focusZ);

        const frustumWidth = sunLight.shadow.camera.right - sunLight.shadow.camera.left;
        const shadowMapSize = sunLight.shadow.mapSize.width || 1024;
        snapDirectionalShadowTarget(
          focusX,
          focusY,
          focusZ,
          _sunDir.x,
          _sunDir.y,
          _sunDir.z,
          frustumWidth,
          shadowMapSize,
          _shadowTargetOut
        );

        if (snap) {
          if (
            snap.resources.length !== lastShadowResCount ||
            snap.structures.length !== lastShadowStructCount
          ) {
            lastShadowResCount = snap.resources.length;
            lastShadowStructCount = snap.structures.length;
            shadowForceNext = true;
          }
        }

        const sunDist = 58;
        if (curQuality === 'high' || previewForceShadows) {
          sunLight.target.position.set(_shadowTargetOut.x, _shadowTargetOut.y, _shadowTargetOut.z);
          sunLight.position.set(
            _shadowTargetOut.x + _sunDir.x * sunDist,
            _shadowTargetOut.y + _sunDir.y * sunDist,
            _shadowTargetOut.z + _sunDir.z * sunDist
          );
          sunLight.target.updateMatrixWorld();
        } else {
          const moveStep = curQuality === 'low' ? 3 : 2;
          const frameStep = curQuality === 'low' ? 6 : 3;
          const lightMoved =
            Number.isNaN(lastShadowLightX) ||
            Math.abs(_shadowTargetOut.x - lastShadowLightX) >= moveStep ||
            Math.abs(_shadowTargetOut.z - lastShadowLightZ) >= moveStep ||
            Math.abs(_sunDir.y - lastShadowSunY) > 0.02;
          const shouldUpdateShadow =
            shadowForceNext ||
            lightMoved ||
            (shadowHasDynamicMotion && shadowFrameCounter % frameStep === 0);

          if (shouldUpdateShadow) {
            lastShadowLightX = _shadowTargetOut.x;
            lastShadowLightZ = _shadowTargetOut.z;
            lastShadowSunY = _sunDir.y;
            shadowForceNext = false;
            sunLight.target.position.set(_shadowTargetOut.x, _shadowTargetOut.y, _shadowTargetOut.z);
            sunLight.position.set(
              _shadowTargetOut.x + _sunDir.x * sunDist,
              _shadowTargetOut.y + _sunDir.y * sunDist,
              _shadowTargetOut.z + _sunDir.z * sunDist
            );
            sunLight.target.updateMatrixWorld();
            renderer.shadowMap.needsUpdate = true;
          }
        }
      }

      // Lock sky dome to exact rendered camera position & scale strictly < camera.far
      richEnv.syncSky(
        camera.position.x,
        camera.position.y,
        camera.position.z,
        distParams.skyScale
      );

      renderer.render(scene, camera);

      // Update lightweight render stats ref every 500ms (zero React re-renders in render loop)
      perfFrames++;
      perfAccumMs += rawDt * 1000;
      const sampleElapsedMs = now - perfLastSampleAt;
      if (sampleElapsedMs >= PERF_STATS_INTERVAL_MS) {
        const statsTarget = propsRef.current.perfStatsRef?.current;
        if (statsTarget) {
          statsTarget.fps = Math.max(1, Math.round((perfFrames * 1000) / sampleElapsedMs));
          statsTarget.frameMs = perfAccumMs / Math.max(1, perfFrames);
          statsTarget.calls = renderer.info.render.calls;
          statsTarget.triangles = renderer.info.render.triangles;
          statsTarget.windShield = windShield;
        }
        perfFrames = 0;
        perfAccumMs = 0;
        perfLastSampleAt = now;
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    // Warm up initial terrain chunks and pre-compile WebGL shaders before first rendered frame
    // to eliminate initial join micro-freezes.
    richEnv.update(
      0,
      0,
      0,
      0,
      0,
      _sunDir,
      initialQuality,
      camera.position.x,
      camera.position.y,
      camera.position.z,
      propsRef.current.renderDistance ?? DEFAULT_RENDER_DISTANCE,
      0,
      0
    );

    let loopStarted = false;
    const startRenderLoop = () => {
      if (disposed || loopStarted) return;
      loopStarted = true;
      setSceneReady(true);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const warmUpShaders = async () => {
      try {
        const hasParallelCompile = renderer.extensions.has('KHR_parallel_shader_compile');
        if (hasParallelCompile && typeof renderer.compileAsync === 'function') {
          await renderer.compileAsync(scene, camera);
        } else {
          renderer.compile(scene, camera);
        }
      } catch {
        try {
          renderer.compile(scene, camera);
        } catch {
          // ignore fallback compile error
        }
      }
      startRenderLoop();
    };
    void warmUpShaders();

    return () => {
      disposed = true;
      soundEngine.updateWeatherAudio(false, {
        nightStrength: 0,
        outsideDarkness: 0,
        blizzardStrength: 0,
        windSpeed: 0,
        windDirX: 1,
        windDirZ: 0,
        windShield: 0,
        temperatureC: -5,
        coldSeverity: 0,
        playerX: 0,
        playerY: 1.5,
        playerZ: 0,
      });
      soundEngine.updateCampfireAudio(false, 0, 0, 0, 0, 0, 0);
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);

      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock?.();
      }

      document.removeEventListener('pointerlockchange', onPointerLockChangeEvent);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      clearSessionDynamicEntities(true);

      orbGeo.dispose();
      arrowGeo.dispose();
      projMats.forEach((m) => m.dispose());
      projMats.clear();
      pingBeamGeo.dispose();
      pingRingGeo.dispose();
      pingMats.forEach((m) => m.dispose());
      pingMats.clear();
      resMetaCache.clear();

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material?.dispose();
        }
      });

      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
      disposeModelPool(textures);
      instancedResources.dispose();
      particles.dispose();
      richEnv.dispose();
      envTex.dispose();
      textures.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [snapshotRef, eventsQueueRef]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0e1318]">
      <div ref={mountRef} className="w-full h-full" />
      <div ref={labelsLayerRef} className="absolute inset-0 pointer-events-none overflow-hidden z-10" />
      {!sceneReady && !contextLost && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0e1318] text-slate-200 pointer-events-none">
          <div className="w-7 h-7 rounded-full border-2 border-amber-400/30 border-t-amber-400 animate-spin" />
          <span className="text-xs font-medium tracking-wider uppercase text-slate-300">
            Підготовка сцени...
          </span>
        </div>
      )}
      {contextLost && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0e1318]/90 text-slate-200 text-sm">
          Відновлення 3D-рендерингу...
        </div>
      )}
    </div>
  );
};
