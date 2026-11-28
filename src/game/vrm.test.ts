import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  ANIME_VRM_SKINS,
  isValidPlayerSkinId,
  resolvePlayerSkin,
} from '../shared/gameTypes';
import {
  VRM_HAND_TOOL_PITCH_RAD,
  VRM_TARGET_HEIGHT,
  computeVrmFacingRotationY,
  computeVrmFirstPersonPose,
  computeVrmFitTransform,
  computeVrmProceduralPose,
  disableVrmMToonOutlines,
  isValidGlbBuffer,
  shouldStepVrmSpringBones,
  shouldUpdateVrmSpringBones,
  solveVrmHandAttachmentQuat,
  verifyHandsBelowShoulders,
  type VrmFirstPersonPose,
  type VrmProceduralPose,
} from './vrm';

test('4 anime VRM characters map to /models/girl1.vrm..girl4.vrm and validate for network sync', () => {
  assert.equal(ANIME_VRM_SKINS.length, 4);
  assert.deepEqual(
    ANIME_VRM_SKINS.map((s) => s.id),
    ['girl1', 'girl2', 'girl3', 'girl4']
  );
  assert.deepEqual(
    ANIME_VRM_SKINS.map((s) => s.vrmUrl),
    ['/models/girl1.vrm', '/models/girl2.vrm', '/models/girl3.vrm', '/models/girl4.vrm']
  );

  for (const skin of ANIME_VRM_SKINS) {
    assert.ok(skin.name.length >= 2);
    assert.equal(isValidPlayerSkinId(skin.id), true);
    assert.equal(resolvePlayerSkin(skin.id, 0).vrmUrl, skin.vrmUrl);
  }
});

test('computeVrmFitTransform scales any VRM model to ~1.7m height and plants feet at y = 0', () => {
  const fitA = computeVrmFitTransform(0, 1.42, VRM_TARGET_HEIGHT);
  assert.ok(Math.abs(1.42 * fitA.scale - 1.7) < 1e-4);
  assert.equal(fitA.offsetY, 0);

  const fitOffset = computeVrmFitTransform(-0.15, 1.55, 1.7);
  assert.ok(Math.abs(fitOffset.scale - 1.0) < 1e-6);
  assert.ok(Math.abs(fitOffset.offsetY - 0.15) < 1e-6);

  const fitTiny = computeVrmFitTransform(0, 0.01, 1.7);
  assert.equal(fitTiny.scale, 1);
  assert.equal(fitTiny.offsetY, 0);
});

test('computeVrmFacingRotationY flips VRM 0.0 by 180 deg and keeps VRM 1.0 facing +Z', () => {
  assert.equal(computeVrmFacingRotationY('0'), Math.PI);
  assert.equal(computeVrmFacingRotationY('1'), 0);
  assert.equal(computeVrmFacingRotationY(undefined), 0);
});

test('shouldUpdateVrmSpringBones disables spring bone updates on Low and Medium presets', () => {
  assert.equal(shouldUpdateVrmSpringBones('low'), false);
  assert.equal(shouldUpdateVrmSpringBones('medium'), false);
  assert.equal(shouldUpdateVrmSpringBones('high'), true);
});

test('verifyHandsBelowShoulders guarantees rest pose hands stay strictly lower than shoulders', () => {
  assert.equal(verifyHandsBelowShoulders(0.85, 1.38, 0.84, 1.38), true);
  assert.equal(verifyHandsBelowShoulders(1.75, 1.38, 1.76, 1.38), false);
  assert.equal(verifyHandsBelowShoulders(0.85, 1.38, 1.50, 1.38), false);
  assert.equal(verifyHandsBelowShoulders(1.36, 1.38, 0.84, 1.38), false);
});

test('isValidGlbBuffer distinguishes valid binary GLB/VRM files from HTML error responses', () => {
  const glb = new ArrayBuffer(16);
  const dv = new DataView(glb);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  assert.equal(isValidGlbBuffer(glb), true);

  const html = new TextEncoder().encode('<!doctype html><html></html>').buffer;
  assert.equal(isValidGlbBuffer(html), false);
  assert.equal(isValidGlbBuffer(null), false);
});

test('computeVrmProceduralPose lowers arms naturally along body with elbow bend and swings on walk/attack', () => {
  const pose: VrmProceduralPose = {
    hipsBobY: 0,
    spineX: 0,
    spineY: 0,
    chestX: 0,
    headX: 0,
    headY: 0,
    leftUpperLegX: 0,
    rightUpperLegX: 0,
    leftLowerLegX: 0,
    rightLowerLegX: 0,
    leftUpperArmX: 0,
    leftUpperArmZ: 0,
    rightUpperArmX: 0,
    rightUpperArmZ: 0,
    leftLowerArmY: 0,
    leftLowerArmZ: 0,
    rightLowerArmY: 0,
    rightLowerArmZ: 0,
    rightShoulderX: 0,
    rightShoulderZ: 0,
    rightHandX: 0,
    rightFingerCurl: 0,
    rightThumbCurl: 0,
  };

  const idleA = {
    ...computeVrmProceduralPose(
      {
        elapsed: 0,
        slot: 0,
        speed: 0,
        isMoving: false,
        isSwinging: false,
        swingProgress: 0,
        isBow: false,
        downed: false,
        armDownSign: 1,
        holdingItem: true,
      },
      pose
    ),
  };
  const idleB = {
    ...computeVrmProceduralPose(
      {
        elapsed: 0.7,
        slot: 0,
        speed: 0,
        isMoving: false,
        isSwinging: false,
        swingProgress: 0,
        isBow: false,
        downed: false,
        armDownSign: 1,
        holdingItem: false,
      },
      pose
    ),
  };
  assert.notEqual(idleA.chestX, idleB.chestX, 'idle breathing should move chest bone');
  assert.ok(idleA.leftUpperArmZ > 1.15 && idleA.rightUpperArmZ < -1.15, 'default armDownSign=+1 lowers arms ~68-75 deg down');
  assert.ok(Math.abs(idleA.leftLowerArmY) > 0.1 && Math.abs(idleA.rightLowerArmY) > 0.1, 'rest pose includes gentle elbow bend');
  assert.ok(idleA.rightFingerCurl > 0.75 && idleA.rightThumbCurl > 0.4, 'holding an item clenches fingers around haft');
  assert.ok(idleB.rightFingerCurl < 0.25, 'empty hand relaxes finger curl');

  const flipped = {
    ...computeVrmProceduralPose(
      {
        elapsed: 0,
        slot: 0,
        speed: 0,
        isMoving: false,
        isSwinging: false,
        swingProgress: 0,
        isBow: false,
        downed: false,
        armDownSign: -1,
      },
      pose
    ),
  };
  assert.ok(flipped.leftUpperArmZ < -1.15 && flipped.rightUpperArmZ > 1.15, 'armDownSign=-1 flips Z-axis for alternate VRM rigs');

  const walk = {
    ...computeVrmProceduralPose(
      {
        elapsed: 0.15,
        slot: 0,
        speed: 5.5,
        isMoving: true,
        isSwinging: false,
        swingProgress: 0,
        isBow: false,
        downed: false,
        armDownSign: 1,
      },
      pose
    ),
  };
  assert.ok(Math.abs(walk.leftUpperLegX) > 0.25, 'walking should swing upper legs');
  assert.ok(walk.leftUpperLegX * walk.rightUpperLegX < 0, 'legs should swing in opposition');
  assert.ok(walk.leftLowerLegX >= 0 && walk.rightLowerLegX >= 0, 'knees should bend backward cleanly');

  const windup = {
    ...computeVrmProceduralPose(
      {
        elapsed: 0.15,
        slot: 0,
        speed: 0,
        isMoving: false,
        isSwinging: true,
        swingProgress: 0.22,
        isBow: false,
        downed: false,
        armDownSign: 1,
        holdingItem: true,
      },
      pose
    ),
  };
  const strike = {
    ...computeVrmProceduralPose(
      {
        elapsed: 0.15,
        slot: 0,
        speed: 0,
        isMoving: false,
        isSwinging: true,
        swingProgress: 0.54,
        isBow: false,
        downed: false,
        armDownSign: 1,
        holdingItem: true,
      },
      pose
    ),
  };
  assert.ok(windup.rightUpperArmX < -1.2 && windup.rightShoulderZ > 0.1, 'chop windup lifts shoulder & upper arm high');
  assert.ok(strike.rightUpperArmX > windup.rightUpperArmX + 0.9, 'chop strike swings downward from windup');
  assert.ok(strike.spineY > 0.15 && strike.rightHandX > 0.2, 'chop strike twists torso and snaps wrist');
});

test('solveVrmHandAttachmentQuat aligns axe haft forward (~18 deg) and blade strictly along +Z for any VRM hand bone axes', () => {
  const sampleHandQuats = [
    new THREE.Quaternion(),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, Math.PI, -1.24, 'YXZ')), // VRM 0.0 rotated 180 deg & arm lowered
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.4, 0.7, 1.35, 'XYZ')), // Arbitrary Blender/Unity raw bone twist
    new THREE.Quaternion().setFromEuler(new THREE.Euler(1.1, -0.85, -0.95, 'ZXY')), // Extreme palm roll
  ];

  const expectedBladeDir = new THREE.Vector3(0, 0, 1).applyAxisAngle(
    new THREE.Vector3(1, 0, 0),
    VRM_HAND_TOOL_PITCH_RAD
  );
  const expectedHaftDir = new THREE.Vector3(0, 1, 0).applyAxisAngle(
    new THREE.Vector3(1, 0, 0),
    VRM_HAND_TOOL_PITCH_RAD
  );

  for (const handWorldQuat of sampleHandQuats) {
    const localAttachQuat = solveVrmHandAttachmentQuat(handWorldQuat, VRM_HAND_TOOL_PITCH_RAD);
    const composedWorldQuat = handWorldQuat.clone().multiply(localAttachQuat);

    const bladeWorld = new THREE.Vector3(0, 0, 1).applyQuaternion(composedWorldQuat);
    const haftWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(composedWorldQuat);

    assert.ok(
      Math.abs(bladeWorld.x) < 1e-5,
      `axe blade must not twist sideways (x=${bladeWorld.x})`
    );
    assert.ok(
      bladeWorld.distanceTo(expectedBladeDir) < 1e-5,
      'axe cutting edge (+Z) must face strictly character forward with forward pitch'
    );
    assert.ok(
      haftWorld.distanceTo(expectedHaftDir) < 1e-5,
      'axe haft (+Y) must align cleanly upright with ~18 deg forward lean'
    );
  }
});

test('shouldStepVrmSpringBones throttles distant VRM characters (>15m every 2nd frame, >35m skipped)', () => {
  assert.equal(shouldStepVrmSpringBones('low', 4, 0), false);
  assert.equal(shouldStepVrmSpringBones('medium', 4, 0), false);

  // Near (<= 15m): every frame on High
  assert.equal(shouldStepVrmSpringBones('high', 5, 0), true);
  assert.equal(shouldStepVrmSpringBones('high', 15, 1), true);

  // Mid (15m..35m): even frames only
  assert.equal(shouldStepVrmSpringBones('high', 22, 0), true);
  assert.equal(shouldStepVrmSpringBones('high', 22, 1), false);
  assert.equal(shouldStepVrmSpringBones('high', 35, 2), true);
  assert.equal(shouldStepVrmSpringBones('high', 35, 3), false);

  // Far (> 35m): always skipped
  assert.equal(shouldStepVrmSpringBones('high', 35.1, 0), false);
  assert.equal(shouldStepVrmSpringBones('high', 60, 2), false);
});

test('disableVrmMToonOutlines strips MToon outlineWidthMode and removes isOutline multi-material passes safely', () => {
  const mtoonSurface = Object.assign(new THREE.MeshBasicMaterial(), {
    outlineWidthMode: 'worldCoordinates',
    outlineWidthFactor: 0.005,
    isOutline: false,
  });
  const mtoonOutline = Object.assign(new THREE.MeshBasicMaterial(), {
    outlineWidthMode: 'worldCoordinates',
    outlineWidthFactor: 0.005,
    isOutline: true,
  });
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.clearGroups();
  geo.addGroup(0, 18, 0);
  geo.addGroup(0, 18, 1);
  const mesh = new THREE.Mesh(geo, [mtoonSurface, mtoonOutline]);
  const scene = new THREE.Group();
  scene.add(mesh);
  const vrmMock = {
    scene,
    materials: [mtoonSurface, mtoonOutline],
  };

  disableVrmMToonOutlines(vrmMock as unknown as Parameters<typeof disableVrmMToonOutlines>[0]);

  assert.equal(mtoonSurface.outlineWidthMode, 'none');
  assert.equal(mtoonSurface.outlineWidthFactor, 0);
  assert.equal(mesh.material, mtoonSurface, 'outline pass should be stripped leaving single surface material');
  assert.equal(geo.groups.length, 0, 'geometry groups should be cleared when collapsed to single material');
  assert.deepEqual(vrmMock.materials, [mtoonSurface], 'vrm.materials list should prune disposed outline passes');
  geo.dispose();
  mtoonSurface.dispose();
});

test('computeVrmFirstPersonPose produces responsive breathing, walk sway, and 3-phase chop motion', () => {
  const pose: VrmFirstPersonPose = {
    leftUpperArmX: 0,
    leftUpperArmY: 0,
    leftUpperArmZ: 0,
    leftLowerArmX: 0,
    leftLowerArmY: 0,
    leftLowerArmZ: 0,
    rightShoulderX: 0,
    rightShoulderZ: 0,
    rightUpperArmX: 0,
    rightUpperArmY: 0,
    rightUpperArmZ: 0,
    rightLowerArmX: 0,
    rightLowerArmY: 0,
    rightLowerArmZ: 0,
    rightHandX: 0,
    rightHandY: 0,
    rightHandZ: 0,
    rightFingerCurl: 0,
    rightThumbCurl: 0,
  };

  const idle = {
    ...computeVrmFirstPersonPose(
      {
        elapsed: 0.4,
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
        holdingItem: true,
        armDownSign: 1,
      },
      pose
    ),
  };

  const windup = {
    ...computeVrmFirstPersonPose(
      {
        elapsed: 0.4,
        stepPhase: 0,
        walkBlend: 0,
        sprintBlend: 0,
        swayYaw: 0,
        swayPitch: 0,
        isSwinging: true,
        isCharging: false,
        chargeRatio: 0,
        swingProgress: 0.18,
        attackType: 'combo',
        comboIndex: 0,
        usingBow: false,
        usingTorch: false,
        usingFlare: false,
        holdingItem: true,
        armDownSign: 1,
      },
      pose
    ),
  };

  const strike = {
    ...computeVrmFirstPersonPose(
      {
        elapsed: 0.4,
        stepPhase: 0,
        walkBlend: 0,
        sprintBlend: 0,
        swayYaw: 0,
        swayPitch: 0,
        isSwinging: true,
        isCharging: false,
        chargeRatio: 0,
        swingProgress: 0.45,
        attackType: 'combo',
        comboIndex: 0,
        usingBow: false,
        usingTorch: false,
        usingFlare: false,
        holdingItem: true,
        armDownSign: 1,
      },
      pose
    ),
  };

  assert.ok(idle.rightFingerCurl > 0.8, 'holding a tool should curl right-hand fingers firmly');
  assert.ok(windup.rightUpperArmX < idle.rightUpperArmX - 0.3, 'windup should raise right arm back');
  assert.ok(strike.rightUpperArmX > windup.rightUpperArmX + 0.6, 'strike should swing right arm down sharply');
});


