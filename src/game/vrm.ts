import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  VRM,
  VRMHumanBoneName,
  VRMLoaderPlugin,
  VRMUtils,
} from '@pixiv/three-vrm';
import type { AttackType, GraphicsQuality } from '../shared/gameTypes';

export const VRM_TARGET_HEIGHT = 1.7;
const GLB_MAGIC_LE = 0x46546c67; // 'glTF'

// ~72 deg down from T-pose so arms hang naturally along the torso
export const VRM_ARM_REST_ANGLE_RAD = 1.24; // ~71 deg
// Forward lean for held axe/torch/spear in clenched palm (~17.8 deg within 15-20 deg spec)
export const VRM_HAND_TOOL_PITCH_RAD = 0.31;

export interface VrmFitTransform {
  scale: number;
  offsetY: number;
}

export interface VrmRightFingerBones {
  thumbMetacarpal: THREE.Object3D | null;
  thumbProximal: THREE.Object3D | null;
  thumbDistal: THREE.Object3D | null;
  indexProximal: THREE.Object3D | null;
  indexIntermediate: THREE.Object3D | null;
  indexDistal: THREE.Object3D | null;
  middleProximal: THREE.Object3D | null;
  middleIntermediate: THREE.Object3D | null;
  middleDistal: THREE.Object3D | null;
  ringProximal: THREE.Object3D | null;
  ringIntermediate: THREE.Object3D | null;
  ringDistal: THREE.Object3D | null;
  littleProximal: THREE.Object3D | null;
  littleIntermediate: THREE.Object3D | null;
  littleDistal: THREE.Object3D | null;
}

export interface VrmBoneRefs {
  hips: THREE.Object3D | null;
  spine: THREE.Object3D | null;
  chest: THREE.Object3D | null;
  head: THREE.Object3D | null;
  headRaw: THREE.Object3D | null;
  leftUpperLeg: THREE.Object3D | null;
  rightUpperLeg: THREE.Object3D | null;
  leftLowerLeg: THREE.Object3D | null;
  rightLowerLeg: THREE.Object3D | null;
  leftUpperArm: THREE.Object3D | null;
  rightUpperArm: THREE.Object3D | null;
  rightShoulder: THREE.Object3D | null;
  leftLowerArm: THREE.Object3D | null;
  rightLowerArm: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  leftUpperArmRaw: THREE.Object3D | null;
  rightUpperArmRaw: THREE.Object3D | null;
  leftHandRaw: THREE.Object3D | null;
  rightHandRaw: THREE.Object3D | null;
  rightMiddleProximalRaw: THREE.Object3D | null;
  rightFingers: VrmRightFingerBones;
  baseHipsY: number;
}

export interface VrmRuntimeState {
  vrm: VRM;
  bones: VrmBoneRefs;
  scale: number;
  baseOffsetY: number;
  /**
   * Calibrated per-model Z-axis sign so hands are mathematically guaranteed to hang BELOW shoulders
   * in world coordinates for both VRM 0.0 and VRM 1.0 skeletons.
   * +1 => leftUpperArm.z = +angle, rightUpperArm.z = -angle
   * -1 => leftUpperArm.z = -angle, rightUpperArm.z = +angle
   */
  armDownSign: 1 | -1;
}

export interface VrmProceduralPose {
  hipsBobY: number;
  spineX: number;
  spineY: number;
  chestX: number;
  headX: number;
  headY: number;
  leftUpperLegX: number;
  rightUpperLegX: number;
  leftLowerLegX: number;
  rightLowerLegX: number;
  leftUpperArmX: number;
  leftUpperArmZ: number;
  rightShoulderX: number;
  rightShoulderZ: number;
  rightUpperArmX: number;
  rightUpperArmZ: number;
  leftLowerArmY: number;
  leftLowerArmZ: number;
  rightLowerArmY: number;
  rightLowerArmZ: number;
  rightHandX: number;
  rightFingerCurl: number;
  rightThumbCurl: number;
}

export interface VrmAnimParams {
  elapsed: number;
  slot: number;
  speed: number;
  isMoving: boolean;
  isSwinging: boolean;
  swingProgress: number;
  attackType?: AttackType;
  comboIndex?: number;
  isBow: boolean;
  downed: boolean;
  holdingItem?: boolean;
  armDownSign?: 1 | -1;
  cameraDist?: number;
  frameIndex?: number;
}

/**
 * Pure scale/grounding calculation so any loaded VRM model stands cleanly at ~1.7m
 * with feet planted at y = 0.
 */
export function computeVrmFitTransform(
  boxMinY: number,
  boxMaxY: number,
  targetHeight = VRM_TARGET_HEIGHT
): VrmFitTransform {
  const rawHeight = boxMaxY - boxMinY;
  if (!Number.isFinite(rawHeight) || rawHeight <= 0.05) {
    return { scale: 1, offsetY: 0 };
  }
  const scale = THREE.MathUtils.clamp(targetHeight / rawHeight, 0.25, 4.5);
  const offsetY = -boxMinY * scale || 0;
  return { scale, offsetY };
}

/**
 * In VATRA, local +Z is the player's forward movement direction.
 * - VRM 1.0 natively faces +Z -> needs 0 rad Y rotation.
 * - VRM 0.0 natively faces -Z -> needs Math.PI rad Y rotation (180 deg) to face +Z.
 */
export function computeVrmFacingRotationY(metaVersion: string | undefined): number {
  return metaVersion === '0' ? Math.PI : 0;
}

/**
 * Mathematical world-space invariant check: in idle rest pose, both wrists/hands
 * MUST sit strictly below their corresponding shoulder joints (worldY(hand) < worldY(shoulder)).
 */
export function verifyHandsBelowShoulders(
  leftHandWorldY: number,
  leftShoulderWorldY: number,
  rightHandWorldY: number,
  rightShoulderWorldY: number
): boolean {
  return leftHandWorldY < leftShoulderWorldY - 0.05 && rightHandWorldY < rightShoulderWorldY - 0.05;
}

/**
 * Pure quaternion solver for mounting canonical handItemsGroup (+Y = haft, +Z = cutting edge)
 * onto ANY VRM rightHand bone (VRM 0.0, VRM 1.0, Blender, VRoid) in its calibrated rest pose.
 * Guarantees the haft sits vertically-forward at `forwardTiltRad` (~18 deg) along the closed palm
 * and the axe blade faces strictly forward (+Z in character space) with zero sideways cross-palm error.
 */
export function solveVrmHandAttachmentQuat(
  handWorldQuat: THREE.Quaternion,
  forwardTiltRad = VRM_HAND_TOOL_PITCH_RAD
): THREE.Quaternion {
  const desiredWorldQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(forwardTiltRad, 0, 0, 'YXZ')
  );
  return handWorldQuat.clone().invert().multiply(desiredWorldQuat);
}

/**
 * Attaches and aligns `handItemsGroup` cleanly inside `runtime.bones.rightHandRaw`
 * using the VRM's actual rest-pose world transform so tools never stick sideways across the palm.
 */
export function attachHandItemsToVrm(
  runtime: VrmRuntimeState,
  handItemsGroup: THREE.Group
): void {
  const handBone = runtime.bones.rightHandRaw;
  if (!handBone) return;

  // Ensure world matrices are measured in clean character local frame (origin, identity parent)
  const prevParent = runtime.vrm.scene.parent;
  const prevPos = runtime.vrm.scene.position.clone();
  const prevRot = runtime.vrm.scene.rotation.clone();

  // Compute transform in vrm.scene's root space by temporarily stripping any outer player yaw
  runtime.vrm.scene.updateMatrixWorld(true);
  const rootQuatInv = new THREE.Quaternion();
  if (prevParent) {
    prevParent.updateMatrixWorld(true);
    prevParent.getWorldQuaternion(rootQuatInv).invert();
  }

  const handWorldQuat = new THREE.Quaternion();
  handBone.getWorldQuaternion(handWorldQuat);
  // Express handBone orientation in character-local space (+Z forward, +Y up)
  const handCharQuat = rootQuatInv.clone().multiply(handWorldQuat);
  const localQuat = solveVrmHandAttachmentQuat(handCharQuat, VRM_HAND_TOOL_PITCH_RAD);

  // Place tool grip center inside the clenched palm (wrist -> knuckles ~5.2cm, palm inward ~1.8cm)
  const wristWorld = new THREE.Vector3();
  handBone.getWorldPosition(wristWorld);
  const palmWorld = wristWorld.clone();

  const rootWorldQuat = rootQuatInv.clone().invert();
  const inwardChar = new THREE.Vector3(0.018, 0, 0.012).applyQuaternion(rootWorldQuat);

  if (runtime.bones.rightMiddleProximalRaw) {
    const knuckleWorld = new THREE.Vector3();
    runtime.bones.rightMiddleProximalRaw.getWorldPosition(knuckleWorld);
    const dir = knuckleWorld.sub(wristWorld);
    const len = dir.length();
    if (len > 0.005) {
      dir.normalize().multiplyScalar(Math.min(0.068, Math.max(0.042, len * 0.72)));
      palmWorld.add(dir).add(inwardChar);
    } else {
      palmWorld.add(new THREE.Vector3(0.018, -0.052, 0.016).applyQuaternion(rootWorldQuat));
    }
  } else {
    palmWorld.add(new THREE.Vector3(0.018, -0.052, 0.016).applyQuaternion(rootWorldQuat));
  }

  // Compensate bone world scale so tool stays true 1:1 physical size
  const handWorldScale = new THREE.Vector3();
  handBone.getWorldScale(handWorldScale);
  const avgHandScale = Math.max(
    0.05,
    (handWorldScale.x + handWorldScale.y + handWorldScale.z) / 3
  );
  const invScale = 1 / avgHandScale;

  const localPos = handBone.worldToLocal(palmWorld.clone());
  handItemsGroup.position.copy(localPos);
  handItemsGroup.quaternion.copy(localQuat);
  handItemsGroup.scale.setScalar(invScale);
  handBone.add(handItemsGroup);

  // Silence unused vars lint if needed
  void prevPos;
  void prevRot;
}

/**
 * SpringBone physics are expensive on low-end GPUs/CPUs — only update them on High preset.
 */
export function shouldUpdateVrmSpringBones(quality: GraphicsQuality): boolean {
  return quality === 'high';
}

/**
 * Distance-tiered VRM SpringBone LOD for 60 FPS multiplayer:
 * - Low/Medium quality: skipped
 * - > 35 m from camera: skipped completely
 * - > 15 m from camera: stepped every other frame (even frameIndex)
 * - <= 15 m: stepped every frame
 */
export function shouldStepVrmSpringBones(
  quality: GraphicsQuality,
  cameraDist = 0,
  frameIndex = 0
): boolean {
  if (!shouldUpdateVrmSpringBones(quality)) return false;
  if (cameraDist > 35) return false;
  if (cameraDist > 15) return (frameIndex & 1) === 0;
  return true;
}

/**
 * Disables MToon outline passes cleanly on VRM materials and meshes:
 * - Strips `@pixiv/three-vrm` generated outline pass materials (`isOutline === true`) from multi-material arrays
 *   and repairs geometry groups so no group references a removed material index.
 * - Safely sets `outlineWidthMode = 'none'` and `outlineWidthFactor = 0` on remaining MToon materials.
 * Prevents double-pass fillrate loss, outline artifacts, and runtime errors across `@pixiv/three-vrm` versions.
 */
export function disableVrmMToonOutlines(vrm: VRM): void {
  const seen = new Set<THREE.Material>();
  const strippedOutlines = new Set<THREE.Material>();

  const isOutlineMaterial = (mat: THREE.Material | null | undefined): boolean => {
    if (!mat) return false;
    const m = mat as THREE.Material & { isOutline?: boolean };
    return m.isOutline === true;
  };

  const stripOutlineProps = (mat: THREE.Material | null | undefined) => {
    if (!mat || seen.has(mat)) return;
    seen.add(mat);
    const mtoon = mat as THREE.Material & {
      isMToonMaterial?: boolean;
      outlineWidthMode?: string;
      outlineWidthFactor?: number;
    };
    if ('outlineWidthMode' in mtoon && mtoon.outlineWidthMode !== 'none') {
      try {
        mtoon.outlineWidthMode = 'none';
        if ('outlineWidthFactor' in mtoon) {
          mtoon.outlineWidthFactor = 0;
        }
        mat.needsUpdate = true;
      } catch {
        // Ignore read-only or incompatible material properties
      }
    }
  };

  vrm.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material;
    if (Array.isArray(m)) {
      const hasOutline = m.some((mat) => isOutlineMaterial(mat));
      if (hasOutline) {
        const indexRemap = new Map<number, number>();
        const kept: THREE.Material[] = [];
        for (let i = 0; i < m.length; i++) {
          const mat = m[i];
          if (isOutlineMaterial(mat)) {
            strippedOutlines.add(mat);
          } else {
            indexRemap.set(i, kept.length);
            kept.push(mat);
          }
        }
        if (kept.length > 0) {
          const geo = mesh.geometry;
          if (geo && Array.isArray(geo.groups) && geo.groups.length > 0) {
            const nextGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
            for (let g = 0; g < geo.groups.length; g++) {
              const grp = geo.groups[g];
              const mapped = indexRemap.get(grp.materialIndex ?? 0);
              if (mapped !== undefined) {
                nextGroups.push({ start: grp.start, count: grp.count, materialIndex: mapped });
              }
            }
            geo.clearGroups();
            if (kept.length > 1) {
              for (let g = 0; g < nextGroups.length; g++) {
                const grp = nextGroups[g];
                geo.addGroup(grp.start, grp.count, grp.materialIndex);
              }
            }
          }
          mesh.material = kept.length === 1 ? kept[0] : kept;
          for (let i = 0; i < kept.length; i++) stripOutlineProps(kept[i]);
        } else {
          for (let i = 0; i < m.length; i++) stripOutlineProps(m[i]);
        }
      } else {
        for (let i = 0; i < m.length; i++) stripOutlineProps(m[i]);
      }
    } else {
      stripOutlineProps(m);
    }
  });

  if (Array.isArray(vrm.materials)) {
    for (let i = vrm.materials.length - 1; i >= 0; i--) {
      const mat = vrm.materials[i];
      if (strippedOutlines.has(mat) || isOutlineMaterial(mat)) {
        vrm.materials.splice(i, 1);
      } else {
        stripOutlineProps(mat);
      }
    }
  }

  for (const outlineMat of strippedOutlines) {
    try {
      outlineMat.dispose();
    } catch {
      // Best-effort cleanup
    }
  }
}

/**
 * Validate binary GLB/VRM header ('glTF' magic) to avoid parsing HTML error pages.
 */
export function isValidGlbBuffer(buffer: ArrayBuffer | null | undefined): boolean {
  if (!buffer || buffer.byteLength < 12) return false;
  const view = new DataView(buffer);
  return view.getUint32(0, true) === GLB_MAGIC_LE;
}

/**
 * Pure zero-allocation procedural pose solver for VRM normalized humanoid bones.
 * - Default armDownSign = +1 lowers T-pose shoulders ~71 deg downward (left +Z, right -Z).
 * - Curls right-hand fingers naturally around held tool haft (axe/torch/bow).
 * - Performs a cohesive wind-up -> power chop -> recovery swing through rightShoulder,
 *   rightUpperArm, rightLowerArm, rightHand, and spine.
 */
export function computeVrmProceduralPose(
  params: VrmAnimParams,
  out: VrmProceduralPose
): VrmProceduralPose {
  const { elapsed, slot, speed, isMoving, isSwinging, swingProgress, isBow, downed } = params;
  const sign: 1 | -1 = params.armDownSign === -1 ? -1 : 1;
  const holding = params.holdingItem !== false;

  if (downed) {
    out.hipsBobY = 0;
    out.spineX = 0.08;
    out.spineY = 0;
    out.chestX = 0.04;
    out.headX = 0.14;
    out.headY = 0;
    out.leftUpperLegX = -0.12;
    out.rightUpperLegX = 0.08;
    out.leftLowerLegX = 0.25;
    out.rightLowerLegX = 0.2;
    out.leftUpperArmX = 0.1;
    out.leftUpperArmZ = sign * 1.12;
    out.rightShoulderX = 0;
    out.rightShoulderZ = 0;
    out.rightUpperArmX = 0.1;
    out.rightUpperArmZ = -sign * 1.12;
    out.leftLowerArmY = -0.22;
    out.leftLowerArmZ = sign * 0.08;
    out.rightLowerArmY = 0.22;
    out.rightLowerArmZ = -sign * 0.08;
    out.rightHandX = 0;
    out.rightFingerCurl = 0.18;
    out.rightThumbCurl = 0.12;
    return out;
  }

  const breathPhase = elapsed * 2.2 + slot * 1.1;
  const breath = Math.sin(breathPhase);

  out.rightShoulderX = 0;
  out.rightShoulderZ = 0;
  out.rightHandX = 0;
  // Natural closed fist grip when holding axe/torch/bow; gentle relaxed curl otherwise
  out.rightFingerCurl = holding ? 0.88 : 0.22;
  out.rightThumbCurl = holding ? 0.56 : 0.14;

  if (isMoving) {
    const isSprinting = speed > 7.2;
    const walkFreq = isSprinting ? 13.8 : 10.2;
    const phase = elapsed * walkFreq;
    const sinP = Math.sin(phase);
    const cosP = Math.cos(phase);
    const strideAmp = isSprinting ? 0.66 : 0.48;

    // Legs alternate forward/backward with natural knee flex
    const leftLeg = -sinP * strideAmp;
    const rightLeg = sinP * strideAmp;
    const leftKnee = Math.max(0, cosP) * (isSprinting ? 0.6 : 0.42) + 0.06;
    const rightKnee = Math.max(0, -cosP) * (isSprinting ? 0.6 : 0.42) + 0.06;

    out.hipsBobY = Math.abs(sinP) * (isSprinting ? 0.052 : 0.036);
    out.spineX = isSprinting ? 0.13 : 0.075;
    out.spineY = cosP * 0.065;
    out.chestX = 0.025 + breath * 0.014;
    out.headX = -out.spineX * 0.42;
    out.headY = -cosP * 0.032;

    out.leftUpperLegX = leftLeg;
    out.rightUpperLegX = rightLeg;
    out.leftLowerLegX = leftKnee;
    out.rightLowerLegX = rightKnee;

    // Arms hang down (~70 deg) and swing softly in counter-phase to legs with gentle elbow bend
    out.leftUpperArmZ = sign * 1.22;
    out.rightUpperArmZ = -sign * 1.22;
    out.leftUpperArmX = sinP * strideAmp * 0.62;
    out.rightUpperArmX = -sinP * strideAmp * 0.44 - (holding ? 0.08 : 0);
    out.leftLowerArmY = -(0.28 + Math.max(0, -sinP) * 0.26);
    out.leftLowerArmZ = sign * 0.07;
    out.rightLowerArmY = 0.34 + Math.max(0, sinP) * 0.2;
    out.rightLowerArmZ = -sign * 0.07;
  } else {
    // Relaxed idle stance: arms lowered ~71 deg along torso, slight elbow bend, subtle breathing
    out.hipsBobY = breath * 0.011;
    out.spineX = breath * 0.022;
    out.spineY = Math.sin(elapsed * 0.85 + slot) * 0.018;
    out.chestX = breath * 0.028;
    out.headX = -breath * 0.015;
    out.headY = Math.sin(elapsed * 0.7 + slot * 1.7) * 0.04;

    out.leftUpperLegX = 0;
    out.rightUpperLegX = 0;
    out.leftLowerLegX = 0.04;
    out.rightLowerLegX = 0.04;

    out.leftUpperArmZ = sign * (VRM_ARM_REST_ANGLE_RAD - breath * 0.025);
    out.rightUpperArmZ = -sign * (VRM_ARM_REST_ANGLE_RAD - breath * 0.025);
    out.leftUpperArmX = 0.05 + breath * 0.025;
    out.rightUpperArmX = -0.1 - breath * 0.02;
    out.leftLowerArmY = -0.24;
    out.leftLowerArmZ = sign * 0.06;
    out.rightLowerArmY = 0.32;
    out.rightLowerArmZ = -sign * 0.06;
  }

  if (isSwinging) {
    const p = THREE.MathUtils.clamp(swingProgress, 0, 1);
    if (isBow) {
      out.rightShoulderX = -0.1;
      out.rightShoulderZ = sign * 0.08;
      out.rightUpperArmX = -1.28;
      out.rightUpperArmZ = -sign * 1.18;
      out.rightLowerArmY = 0.22;
      out.rightLowerArmZ = 0;
      out.leftUpperArmX = -1.22;
      out.leftUpperArmZ = sign * 1.18;
      out.leftLowerArmY = -0.35;
      out.leftLowerArmZ = 0;
      out.spineY += 0.24;
    } else {
      // Three-phase full-arm & shoulder woodcutter chop:
      // 0.00..0.34 wind-up (shoulder lifts, arm cocks high, torso coils)
      // 0.34..0.72 power chop (shoulder drives forward, arm snaps down through target)
      // 0.72..1.00 smooth recovery back to carry stance
      let armX: number;
      let armZ: number;
      let shX: number;
      let shZ: number;
      let elbowY: number;
      let wristX: number;
      let torsoTwist: number;
      let chestLean: number;

      if (p < 0.34) {
        const t = p / 0.34;
        const ease = t * t * (3 - 2 * t);
        shX = -0.16 * ease;
        shZ = sign * 0.22 * ease;
        armX = THREE.MathUtils.lerp(-0.1, -1.92, ease);
        armZ = -sign * THREE.MathUtils.lerp(1.22, 0.94, ease);
        elbowY = THREE.MathUtils.lerp(0.32, 0.74, ease);
        wristX = -0.24 * ease;
        torsoTwist = -0.22 * ease;
        chestLean = -0.06 * ease;
      } else if (p < 0.72) {
        const t = (p - 0.34) / 0.38;
        const snap = 1 - Math.pow(1 - t, 2.6);
        shX = THREE.MathUtils.lerp(-0.16, 0.24, snap);
        shZ = sign * THREE.MathUtils.lerp(0.22, -0.08, snap);
        armX = THREE.MathUtils.lerp(-1.92, 0.42, snap);
        armZ = -sign * THREE.MathUtils.lerp(0.94, 1.16, snap);
        elbowY = THREE.MathUtils.lerp(0.74, 0.14, snap);
        wristX = THREE.MathUtils.lerp(-0.24, 0.34, snap);
        torsoTwist = THREE.MathUtils.lerp(-0.22, 0.32, snap);
        chestLean = THREE.MathUtils.lerp(-0.06, 0.16, snap);
      } else {
        const t = (p - 0.72) / 0.28;
        const rec = t * t * (3 - 2 * t);
        shX = THREE.MathUtils.lerp(0.24, 0, rec);
        shZ = sign * THREE.MathUtils.lerp(-0.08, 0, rec);
        armX = THREE.MathUtils.lerp(0.42, -0.1, rec);
        armZ = -sign * THREE.MathUtils.lerp(1.16, 1.22, rec);
        elbowY = THREE.MathUtils.lerp(0.14, 0.32, rec);
        wristX = THREE.MathUtils.lerp(0.34, 0, rec);
        torsoTwist = THREE.MathUtils.lerp(0.32, 0, rec);
        chestLean = THREE.MathUtils.lerp(0.16, 0, rec);
      }

      out.rightShoulderX = shX;
      out.rightShoulderZ = shZ;
      out.rightUpperArmX = armX;
      out.rightUpperArmZ = armZ;
      out.rightLowerArmY = elbowY;
      out.rightLowerArmZ = -sign * 0.06;
      out.rightHandX = wristX;
      out.rightFingerCurl = 1.02; // tighten grip on impact
      out.rightThumbCurl = 0.66;
      out.spineY += torsoTwist;
      out.chestX += chestLean;
    }
  }

  return out;
}

// Reusable scratch objects (zero per-frame allocations)
const _scratchPose: VrmProceduralPose = {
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
  leftUpperArmZ: VRM_ARM_REST_ANGLE_RAD,
  rightShoulderX: 0,
  rightShoulderZ: 0,
  rightUpperArmX: 0,
  rightUpperArmZ: -VRM_ARM_REST_ANGLE_RAD,
  leftLowerArmY: -0.24,
  leftLowerArmZ: 0.06,
  rightLowerArmY: 0.32,
  rightLowerArmZ: -0.06,
  rightHandX: 0,
  rightFingerCurl: 0.88,
  rightThumbCurl: 0.56,
};
const _fitBox = new THREE.Box3();
const _worldPosA = new THREE.Vector3();
const _worldPosB = new THREE.Vector3();
const _worldPosC = new THREE.Vector3();
const _worldPosD = new THREE.Vector3();

// Lazy-load caches:
// 1) Available model manifest from server (prevents noisy 404 console errors when .vrm files aren't on disk yet)
// 2) Raw binary ArrayBuffer cache per URL so disk/network fetch happens at most once per chosen model,
//    while still allowing multiple players to use the same character simultaneously with independent skeletons.
let availableVrmFilesPromise: Promise<Set<string> | null> | null = null;
const vrmBufferCache = new Map<string, Promise<ArrayBuffer | null>>();

function getAvailableVrmFiles(): Promise<Set<string> | null> {
  if (availableVrmFilesPromise) return availableVrmFilesPromise;
  availableVrmFilesPromise = fetch('/api/vrm-files', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) return null;
      const data = (await res.json()) as { available?: unknown };
      if (!Array.isArray(data?.available)) return null;
      const set = new Set<string>();
      for (const item of data.available) {
        if (typeof item === 'string') set.add(item.toLowerCase());
      }
      return set;
    })
    .catch(() => null);
  return availableVrmFilesPromise;
}

function fetchVrmBufferCached(url: string): Promise<ArrayBuffer | null> {
  const cached = vrmBufferCache.get(url);
  if (cached) return cached;

  const promise = (async () => {
    try {
      const availableSet = await getAvailableVrmFiles();
      if (availableSet !== null && !availableSet.has(url.toLowerCase())) {
        return null;
      }
      const res = await fetch(url);
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) return null;
      const buf = await res.arrayBuffer();
      if (!isValidGlbBuffer(buf)) return null;
      return buf;
    } catch {
      return null;
    }
  })();

  vrmBufferCache.set(url, promise);
  return promise;
}

function createVrmGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return loader;
}

function extractVrmBoneRefs(vrm: VRM): VrmBoneRefs {
  const h = vrm.humanoid;
  const hips = h?.getNormalizedBoneNode(VRMHumanBoneName.Hips) ?? null;
  return {
    hips,
    spine: h?.getNormalizedBoneNode(VRMHumanBoneName.Spine) ?? null,
    chest:
      h?.getNormalizedBoneNode(VRMHumanBoneName.Chest) ??
      h?.getNormalizedBoneNode(VRMHumanBoneName.UpperChest) ??
      null,
    head: h?.getNormalizedBoneNode(VRMHumanBoneName.Head) ?? null,
    headRaw: h?.getRawBoneNode(VRMHumanBoneName.Head) ?? null,
    leftUpperLeg: h?.getNormalizedBoneNode(VRMHumanBoneName.LeftUpperLeg) ?? null,
    rightUpperLeg: h?.getNormalizedBoneNode(VRMHumanBoneName.RightUpperLeg) ?? null,
    leftLowerLeg: h?.getNormalizedBoneNode(VRMHumanBoneName.LeftLowerLeg) ?? null,
    rightLowerLeg: h?.getNormalizedBoneNode(VRMHumanBoneName.RightLowerLeg) ?? null,
    leftUpperArm: h?.getNormalizedBoneNode(VRMHumanBoneName.LeftUpperArm) ?? null,
    rightUpperArm: h?.getNormalizedBoneNode(VRMHumanBoneName.RightUpperArm) ?? null,
    rightShoulder: h?.getNormalizedBoneNode(VRMHumanBoneName.RightShoulder) ?? null,
    leftLowerArm: h?.getNormalizedBoneNode(VRMHumanBoneName.LeftLowerArm) ?? null,
    rightLowerArm: h?.getNormalizedBoneNode(VRMHumanBoneName.RightLowerArm) ?? null,
    rightHand: h?.getNormalizedBoneNode(VRMHumanBoneName.RightHand) ?? null,
    leftUpperArmRaw: h?.getRawBoneNode(VRMHumanBoneName.LeftUpperArm) ?? null,
    rightUpperArmRaw: h?.getRawBoneNode(VRMHumanBoneName.RightUpperArm) ?? null,
    leftHandRaw: h?.getRawBoneNode(VRMHumanBoneName.LeftHand) ?? null,
    rightHandRaw: h?.getRawBoneNode(VRMHumanBoneName.RightHand) ?? null,
    rightMiddleProximalRaw: h?.getRawBoneNode(VRMHumanBoneName.RightMiddleProximal) ?? null,
    rightFingers: {
      thumbMetacarpal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightThumbMetacarpal) ?? null,
      thumbProximal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightThumbProximal) ?? null,
      thumbDistal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightThumbDistal) ?? null,
      indexProximal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightIndexProximal) ?? null,
      indexIntermediate: h?.getNormalizedBoneNode(VRMHumanBoneName.RightIndexIntermediate) ?? null,
      indexDistal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightIndexDistal) ?? null,
      middleProximal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightMiddleProximal) ?? null,
      middleIntermediate: h?.getNormalizedBoneNode(VRMHumanBoneName.RightMiddleIntermediate) ?? null,
      middleDistal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightMiddleDistal) ?? null,
      ringProximal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightRingProximal) ?? null,
      ringIntermediate: h?.getNormalizedBoneNode(VRMHumanBoneName.RightRingIntermediate) ?? null,
      ringDistal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightRingDistal) ?? null,
      littleProximal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightLittleProximal) ?? null,
      littleIntermediate: h?.getNormalizedBoneNode(VRMHumanBoneName.RightLittleIntermediate) ?? null,
      littleDistal: h?.getNormalizedBoneNode(VRMHumanBoneName.RightLittleDistal) ?? null,
    },
    baseHipsY: hips ? hips.position.y : 0,
  };
}

function applyRightHandFingerGrip(
  fingers: VrmRightFingerBones,
  sign: 1 | -1,
  curl: number,
  thumbCurl: number
): void {
  // Closing right-hand fingers into the palm follows the same Z-sign as lowering the right arm (-sign)
  const prox = -sign * curl * 0.86;
  const inter = -sign * curl * 1.04;
  const dist = -sign * curl * 0.68;

  if (fingers.indexProximal) fingers.indexProximal.rotation.z = prox * 0.92;
  if (fingers.indexIntermediate) fingers.indexIntermediate.rotation.z = inter * 0.95;
  if (fingers.indexDistal) fingers.indexDistal.rotation.z = dist * 0.9;

  if (fingers.middleProximal) fingers.middleProximal.rotation.z = prox;
  if (fingers.middleIntermediate) fingers.middleIntermediate.rotation.z = inter;
  if (fingers.middleDistal) fingers.middleDistal.rotation.z = dist;

  if (fingers.ringProximal) fingers.ringProximal.rotation.z = prox * 1.04;
  if (fingers.ringIntermediate) fingers.ringIntermediate.rotation.z = inter * 1.05;
  if (fingers.ringDistal) fingers.ringDistal.rotation.z = dist;

  if (fingers.littleProximal) fingers.littleProximal.rotation.z = prox * 1.08;
  if (fingers.littleIntermediate) fingers.littleIntermediate.rotation.z = inter * 1.08;
  if (fingers.littleDistal) fingers.littleDistal.rotation.z = dist * 0.96;

  // Thumb opposes naturally around the front of the haft
  if (fingers.thumbMetacarpal) {
    fingers.thumbMetacarpal.rotation.y = sign * thumbCurl * 0.52;
    fingers.thumbMetacarpal.rotation.z = -sign * thumbCurl * 0.34;
  }
  if (fingers.thumbProximal) {
    fingers.thumbProximal.rotation.y = sign * thumbCurl * 0.42;
    fingers.thumbProximal.rotation.z = -sign * thumbCurl * 0.38;
  }
  if (fingers.thumbDistal) {
    fingers.thumbDistal.rotation.y = sign * thumbCurl * 0.34;
  }
}

/**
 * Tests candidate arm lowering sign in actual world coordinates after humanoid.update():
 * guarantees worldY(leftHand) < worldY(leftUpperArm) and worldY(rightHand) < worldY(rightUpperArm)
 * for BOTH VRM 0.0 and VRM 1.0 skeletons.
 */
function calibrateVrmArmDownSign(vrm: VRM, bones: VrmBoneRefs): 1 | -1 {
  const applyTestSign = (candidate: 1 | -1) => {
    if (bones.leftUpperArm) {
      bones.leftUpperArm.rotation.set(0.05, 0, candidate * VRM_ARM_REST_ANGLE_RAD);
    }
    if (bones.rightUpperArm) {
      bones.rightUpperArm.rotation.set(-0.1, 0, -candidate * VRM_ARM_REST_ANGLE_RAD);
    }
    if (bones.leftLowerArm) {
      bones.leftLowerArm.rotation.set(0, -0.24, candidate * 0.06);
    }
    if (bones.rightLowerArm) {
      bones.rightLowerArm.rotation.set(0, 0.32, -candidate * 0.06);
    }
    applyRightHandFingerGrip(bones.rightFingers, candidate, 0.88, 0.56);
    vrm.humanoid?.update();
    vrm.scene.updateMatrixWorld(true);
  };

  // Start with inverted default (+1: left +Z, right -Z)
  applyTestSign(1);

  if (
    bones.leftHandRaw &&
    bones.leftUpperArmRaw &&
    bones.rightHandRaw &&
    bones.rightUpperArmRaw
  ) {
    bones.leftHandRaw.getWorldPosition(_worldPosA);
    bones.leftUpperArmRaw.getWorldPosition(_worldPosB);
    bones.rightHandRaw.getWorldPosition(_worldPosC);
    bones.rightUpperArmRaw.getWorldPosition(_worldPosD);

    if (
      !verifyHandsBelowShoulders(_worldPosA.y, _worldPosB.y, _worldPosC.y, _worldPosD.y)
    ) {
      // Flip to -1 and verify world-space invariant
      applyTestSign(-1);
      bones.leftHandRaw.getWorldPosition(_worldPosA);
      bones.leftUpperArmRaw.getWorldPosition(_worldPosB);
      bones.rightHandRaw.getWorldPosition(_worldPosC);
      bones.rightUpperArmRaw.getWorldPosition(_worldPosD);
      if (
        verifyHandsBelowShoulders(_worldPosA.y, _worldPosB.y, _worldPosC.y, _worldPosD.y)
      ) {
        return -1;
      }
      // Restore default if degenerate skeleton
      applyTestSign(1);
    }
  }
  return 1;
}

/**
 * Lazily loads (with caching) and instantiates a VRM character scaled to ~1.7m,
 * grounded at y = 0, oriented facing +Z, and world-space calibrated so arms hang naturally down.
 * Returns null cleanly if the file is absent or invalid so the low-poly fallback stays active.
 */
export async function loadVrmRuntime(url: string): Promise<VrmRuntimeState | null> {
  const buffer = await fetchVrmBufferCached(url);
  if (!buffer) return null;

  try {
    const loader = createVrmGltfLoader();
    const gltf = await loader.parseAsync(buffer.slice(0), '');
    const vrm = (gltf.userData as { vrm?: VRM } | undefined)?.vrm;
    if (!vrm) return null;

    // Strip MToon outline passes safely without calling VRMUtils.removeUnnecessaryVertices
    // or VRMUtils.combineSkeletons (which corrupt multi-material/interleaved VRoid skeletons in three@0.187)
    disableVrmMToonOutlines(vrm);

    // Rotate VRM 0.0 by 180 deg around Y so both VRM 0.0 and VRM 1.0 face +Z (game forward)
    try {
      VRMUtils.rotateVRM0(vrm);
    } catch {
      // Fallback handled by explicit facing rotation below
    }
    const expectedRotY = computeVrmFacingRotationY(vrm.meta?.metaVersion);
    vrm.scene.rotation.y = expectedRotY;

    // Reset scale/position before measuring bounding box
    vrm.scene.position.set(0, 0, 0);
    vrm.scene.scale.setScalar(1);
    vrm.scene.updateMatrixWorld(true);

    _fitBox.setFromObject(vrm.scene);
    const { scale, offsetY } = computeVrmFitTransform(
      _fitBox.min.y,
      _fitBox.max.y,
      VRM_TARGET_HEIGHT
    );

    vrm.scene.scale.setScalar(scale);
    vrm.scene.position.y = offsetY;

    vrm.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = false;
      }
    });

    const bones = extractVrmBoneRefs(vrm);
    // Calibrate arm lowering sign via world-space Y check (handY < shoulderY) and leave VRM in lowered rest pose
    const armDownSign = calibrateVrmArmDownSign(vrm, bones);

    return {
      vrm,
      bones,
      scale,
      baseOffsetY: offsetY,
      armDownSign,
    };
  } catch {
    return null;
  }
}

/**
 * Updates procedural humanoid animation & VRM subsystems.
 * Disables vrm.springBoneManager updates on 'low' and 'medium' presets to preserve high FPS.
 */
export function updateVrmRuntime(
  runtime: VrmRuntimeState,
  delta: number,
  quality: GraphicsQuality,
  params: VrmAnimParams
): void {
  params.armDownSign = runtime.armDownSign;
  const pose = computeVrmProceduralPose(params, _scratchPose);
  const b = runtime.bones;
  const smooth = 14;
  const dt = Math.min(0.05, Math.max(0.001, delta));
  const armRate = params.isSwinging ? 30 : 16;

  if (b.hips) {
    const targetHipsY = b.baseHipsY + pose.hipsBobY / Math.max(0.25, runtime.scale);
    b.hips.position.y = THREE.MathUtils.damp(b.hips.position.y, targetHipsY, 16, dt);
  }
  if (b.spine) {
    b.spine.rotation.x = THREE.MathUtils.damp(b.spine.rotation.x, pose.spineX, smooth, dt);
    b.spine.rotation.y = THREE.MathUtils.damp(b.spine.rotation.y, pose.spineY, smooth, dt);
  }
  if (b.chest) {
    b.chest.rotation.x = THREE.MathUtils.damp(b.chest.rotation.x, pose.chestX, smooth, dt);
  }
  if (b.head) {
    b.head.rotation.x = THREE.MathUtils.damp(b.head.rotation.x, pose.headX, 10, dt);
    b.head.rotation.y = THREE.MathUtils.damp(b.head.rotation.y, pose.headY, 10, dt);
  }
  if (b.leftUpperLeg) {
    b.leftUpperLeg.rotation.x = THREE.MathUtils.damp(
      b.leftUpperLeg.rotation.x,
      pose.leftUpperLegX,
      16,
      dt
    );
  }
  if (b.rightUpperLeg) {
    b.rightUpperLeg.rotation.x = THREE.MathUtils.damp(
      b.rightUpperLeg.rotation.x,
      pose.rightUpperLegX,
      16,
      dt
    );
  }
  if (b.leftLowerLeg) {
    b.leftLowerLeg.rotation.x = THREE.MathUtils.damp(
      b.leftLowerLeg.rotation.x,
      pose.leftLowerLegX,
      16,
      dt
    );
  }
  if (b.rightLowerLeg) {
    b.rightLowerLeg.rotation.x = THREE.MathUtils.damp(
      b.rightLowerLeg.rotation.x,
      pose.rightLowerLegX,
      16,
      dt
    );
  }
  if (b.leftUpperArm) {
    b.leftUpperArm.rotation.x = THREE.MathUtils.damp(
      b.leftUpperArm.rotation.x,
      pose.leftUpperArmX,
      16,
      dt
    );
    b.leftUpperArm.rotation.z = THREE.MathUtils.damp(
      b.leftUpperArm.rotation.z,
      pose.leftUpperArmZ,
      16,
      dt
    );
  }
  if (b.rightShoulder) {
    b.rightShoulder.rotation.x = THREE.MathUtils.damp(
      b.rightShoulder.rotation.x,
      pose.rightShoulderX,
      armRate,
      dt
    );
    b.rightShoulder.rotation.z = THREE.MathUtils.damp(
      b.rightShoulder.rotation.z,
      pose.rightShoulderZ,
      armRate,
      dt
    );
  }
  if (b.rightUpperArm) {
    b.rightUpperArm.rotation.x = THREE.MathUtils.damp(
      b.rightUpperArm.rotation.x,
      pose.rightUpperArmX,
      armRate,
      dt
    );
    b.rightUpperArm.rotation.z = THREE.MathUtils.damp(
      b.rightUpperArm.rotation.z,
      pose.rightUpperArmZ,
      armRate,
      dt
    );
  }
  if (b.leftLowerArm) {
    b.leftLowerArm.rotation.y = THREE.MathUtils.damp(
      b.leftLowerArm.rotation.y,
      pose.leftLowerArmY,
      16,
      dt
    );
    b.leftLowerArm.rotation.z = THREE.MathUtils.damp(
      b.leftLowerArm.rotation.z,
      pose.leftLowerArmZ,
      16,
      dt
    );
  }
  if (b.rightLowerArm) {
    b.rightLowerArm.rotation.y = THREE.MathUtils.damp(
      b.rightLowerArm.rotation.y,
      pose.rightLowerArmY,
      armRate,
      dt
    );
    b.rightLowerArm.rotation.z = THREE.MathUtils.damp(
      b.rightLowerArm.rotation.z,
      pose.rightLowerArmZ,
      armRate,
      dt
    );
  }
  if (b.rightHand) {
    b.rightHand.rotation.x = THREE.MathUtils.damp(
      b.rightHand.rotation.x,
      pose.rightHandX,
      armRate,
      dt
    );
  }
  applyRightHandFingerGrip(b.rightFingers, runtime.armDownSign, pose.rightFingerCurl, pose.rightThumbCurl);

  const vrm = runtime.vrm;
  const dist = params.cameraDist ?? 0;
  const frameIdx = params.frameIndex ?? 0;
  if (shouldStepVrmSpringBones(quality, dist, frameIdx)) {
    // Compensate dt when stepping every other frame at >15m so hair/cloth keeps natural speed
    const springDt = dist > 15 ? Math.min(0.06, dt * 2) : dt;
    vrm.update(springDt);
  } else {
    // Skip vrm.springBoneManager on Low/Medium or distant (>15m odd frames, >35m always)
    vrm.humanoid?.update();
    vrm.expressionManager?.update();
    vrm.lookAt?.update(dt);
    vrm.nodeConstraintManager?.update();
    if (vrm.materials) {
      for (let i = 0; i < vrm.materials.length; i++) {
        const mat = vrm.materials[i] as THREE.Material & { update?: (d: number) => void };
        if (mat.update) mat.update(dt);
      }
    }
  }
}

export function disposeVrmRuntime(runtime: VrmRuntimeState | null | undefined): void {
  if (!runtime) return;
  try {
    VRMUtils.deepDispose(runtime.vrm.scene);
  } catch {
    // Best-effort GPU cleanup
  }
}

// -----------------------------------------------------------------------------
// True VRM First-Person Arms & Tool Rig (camera-space)
// -----------------------------------------------------------------------------

export interface VrmFirstPersonPose {
  leftUpperArmX: number;
  leftUpperArmY: number;
  leftUpperArmZ: number;
  leftLowerArmX: number;
  leftLowerArmY: number;
  leftLowerArmZ: number;
  rightShoulderX: number;
  rightShoulderZ: number;
  rightUpperArmX: number;
  rightUpperArmY: number;
  rightUpperArmZ: number;
  rightLowerArmX: number;
  rightLowerArmY: number;
  rightLowerArmZ: number;
  rightHandX: number;
  rightHandY: number;
  rightHandZ: number;
  rightFingerCurl: number;
  rightThumbCurl: number;
}

export interface VrmFirstPersonAnimInput {
  elapsed: number;
  walkBlend: number;
  sprintBlend: number;
  stepPhase: number;
  swayYaw: number;
  swayPitch: number;
  isSwinging: boolean;
  isCharging: boolean;
  chargeRatio: number;
  swingProgress: number;
  attackType: AttackType;
  comboIndex: number;
  usingBow: boolean;
  usingTorch: boolean;
  usingFlare: boolean;
  holdingItem: boolean;
  armDownSign: 1 | -1;
}

const _fpVrmPoseScratch: VrmFirstPersonPose = {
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
  rightFingerCurl: 0.9,
  rightThumbCurl: 0.56,
};

/**
 * Pure zero-allocation solver for camera-space VRM first-person arms:
 * raises the character's actual VRM arms/hands smoothly into lower-right / lower-left view
 * with natural breathing, gait sway, bow brace, torch/flare carry, and 3-phase melee chop.
 */
export function computeVrmFirstPersonPose(
  input: VrmFirstPersonAnimInput,
  out: VrmFirstPersonPose
): VrmFirstPersonPose {
  const sign = input.armDownSign;
  const wb = THREE.MathUtils.clamp(input.walkBlend, 0, 1);
  const sb = THREE.MathUtils.clamp(input.sprintBlend, 0, 1);
  const breath = Math.sin(input.elapsed * 1.95);
  const strideSin = Math.sin(input.stepPhase);
  const strideCos = Math.cos(input.stepPhase);
  const swayAmp = (1 + sb * 0.4) * wb;

  const walkLift = Math.abs(strideSin) * 0.055 * swayAmp;
  const walkCross = strideCos * 0.05 * swayAmp;
  const yawLag = THREE.MathUtils.clamp(input.swayYaw, -0.35, 0.35);
  const pitchLag = THREE.MathUtils.clamp(input.swayPitch, -0.35, 0.35);

  // Left arm: tucked slightly below left edge (raised forward to brace bow when aiming)
  if (input.usingBow) {
    out.leftUpperArmX = -1.26 - breath * 0.02 + pitchLag * 0.28;
    out.leftUpperArmY = 0.24 + yawLag * 0.22;
    out.leftUpperArmZ = sign * 0.88;
    out.leftLowerArmX = 0;
    out.leftLowerArmY = -0.36;
    out.leftLowerArmZ = sign * 0.08;
  } else {
    out.leftUpperArmX = -0.62 - breath * 0.025 + walkLift * 0.85 + pitchLag * 0.25;
    out.leftUpperArmY = -0.18 + walkCross * 0.6 + yawLag * 0.22;
    out.leftUpperArmZ = sign * 1.02;
    out.leftLowerArmX = 0;
    out.leftLowerArmY = -0.66 - breath * 0.02;
    out.leftLowerArmZ = sign * 0.14;
  }

  // Right arm: natural forward carry in lower-right foreground so weapon/tool & VRM hand read crisply
  let rShX = 0;
  let rShZ = 0;
  let rUpX = input.usingBow
    ? -1.18
    : input.usingTorch || input.usingFlare
      ? -1.04
      : -0.94;
  let rUpY = input.usingBow ? -0.18 : 0.14;
  let rUpZ = -sign * (input.usingBow ? 0.92 : 0.96);
  let rLoX = 0;
  let rLoY = input.usingBow ? 0.72 : input.usingTorch || input.usingFlare ? 0.44 : 0.56;
  let rLoZ = -sign * 0.1;
  let rHandX = input.usingTorch || input.usingFlare ? -0.18 : -0.06;
  let rHandY = 0.08;
  let rHandZ = 0;

  // Add breathing, gait sway & camera inertia
  rUpX += -breath * 0.024 - walkLift * 0.9 + pitchLag * 0.32;
  rUpY += -walkCross * 0.55 + yawLag * 0.26;
  rLoY += walkCross * 0.25;
  rHandX += breath * 0.018;

  // Sprint lowers weapon slightly across body
  if (sb > 0.01 && !input.isSwinging) {
    rUpX += sb * 0.18;
    rUpY += sb * 0.22;
    rLoY += sb * 0.16;
  }

  let fingerCurl = input.holdingItem ? 0.92 : 0.22;
  let thumbCurl = input.holdingItem ? 0.58 : 0.14;

  if (input.isSwinging) {
    const p = THREE.MathUtils.clamp(input.swingProgress, 0, 1);
    if (input.usingBow) {
      const recoil = Math.sin(p * Math.PI);
      rUpX -= recoil * 0.16;
      rLoY += recoil * 0.22;
      rHandX -= recoil * 0.12;
    } else if (input.isCharging) {
      const c = THREE.MathUtils.clamp(input.chargeRatio, 0, 1);
      rShX -= 0.14 * c;
      rShZ += sign * 0.18 * c;
      rUpX -= 0.34 + 0.56 * c;
      rUpY -= 0.18 * c;
      rUpZ += sign * 0.22 * c;
      rLoY += 0.22 + 0.26 * c;
      rHandX -= 0.24 * c;
      fingerCurl = 1.02;
      thumbCurl = 0.66;
    } else if (input.attackType === 'heavy') {
      if (p < 0.34) {
        const t = p / 0.34;
        const ease = 1 - (1 - t) * (1 - t);
        rShX -= 0.16 * ease;
        rShZ += sign * 0.22 * ease;
        rUpX -= 0.86 * ease;
        rUpY -= 0.2 * ease;
        rUpZ += sign * 0.24 * ease;
        rLoY += 0.42 * ease;
        rHandX -= 0.28 * ease;
      } else if (p < 0.64) {
        const t = (p - 0.34) / 0.3;
        const ease = t * t * (3 - 2 * t);
        rShX += THREE.MathUtils.lerp(-0.16, 0.26, ease);
        rShZ += sign * THREE.MathUtils.lerp(0.22, -0.1, ease);
        rUpX += THREE.MathUtils.lerp(-0.86, 0.62, ease);
        rUpY += THREE.MathUtils.lerp(-0.2, 0.42, ease);
        rUpZ += sign * THREE.MathUtils.lerp(0.24, -0.06, ease);
        rLoY += THREE.MathUtils.lerp(0.42, -0.28, ease);
        rHandX += THREE.MathUtils.lerp(-0.28, 0.46, ease);
      } else {
        const t = (p - 0.64) / 0.36;
        const ease = 1 - Math.pow(1 - t, 3);
        rShX += THREE.MathUtils.lerp(0.26, 0, ease);
        rShZ += sign * THREE.MathUtils.lerp(-0.1, 0, ease);
        rUpX += THREE.MathUtils.lerp(0.62, 0, ease);
        rUpY += THREE.MathUtils.lerp(0.42, 0, ease);
        rUpZ += sign * THREE.MathUtils.lerp(-0.06, 0, ease);
        rLoY += THREE.MathUtils.lerp(-0.28, 0, ease);
        rHandX += THREE.MathUtils.lerp(0.46, 0, ease);
      }
      fingerCurl = 1.04;
      thumbCurl = 0.68;
    } else {
      const sideSign = input.comboIndex === 2 ? -1 : 1;
      if (p < 0.22) {
        const t = p / 0.22;
        const ease = 1 - (1 - t) * (1 - t);
        rShZ += sign * 0.14 * ease;
        rUpX -= 0.56 * ease;
        rUpY -= 0.14 * sideSign * ease;
        rUpZ += sign * 0.16 * ease;
        rLoY += 0.28 * ease;
        rHandX -= 0.2 * ease;
      } else if (p < 0.48) {
        const t = (p - 0.22) / 0.26;
        const ease = t * t * (3 - 2 * t);
        rShX += THREE.MathUtils.lerp(0, 0.18, ease);
        rShZ += sign * THREE.MathUtils.lerp(0.14, -0.06, ease);
        rUpX += THREE.MathUtils.lerp(-0.56, 0.48, ease);
        rUpY += THREE.MathUtils.lerp(-0.14 * sideSign, 0.34 * sideSign, ease);
        rUpZ += sign * THREE.MathUtils.lerp(0.16, -0.04, ease);
        rLoY += THREE.MathUtils.lerp(0.28, -0.22, ease);
        rHandX += THREE.MathUtils.lerp(-0.2, 0.36, ease);
      } else {
        const t = (p - 0.48) / 0.52;
        const ease = 1 - Math.pow(1 - t, 3);
        rShX += THREE.MathUtils.lerp(0.18, 0, ease);
        rShZ += sign * THREE.MathUtils.lerp(-0.06, 0, ease);
        rUpX += THREE.MathUtils.lerp(0.48, 0, ease);
        rUpY += THREE.MathUtils.lerp(0.34 * sideSign, 0, ease);
        rUpZ += sign * THREE.MathUtils.lerp(-0.04, 0, ease);
        rLoY += THREE.MathUtils.lerp(-0.22, 0, ease);
        rHandX += THREE.MathUtils.lerp(0.36, 0, ease);
      }
      fingerCurl = 1.02;
      thumbCurl = 0.66;
    }
  }

  out.rightShoulderX = rShX;
  out.rightShoulderZ = rShZ;
  out.rightUpperArmX = rUpX;
  out.rightUpperArmY = rUpY;
  out.rightUpperArmZ = rUpZ;
  out.rightLowerArmX = rLoX;
  out.rightLowerArmY = rLoY;
  out.rightLowerArmZ = rLoZ;
  out.rightHandX = rHandX;
  out.rightHandY = rHandY;
  out.rightHandZ = rHandZ;
  out.rightFingerCurl = fingerCurl;
  out.rightThumbCurl = thumbCurl;
  return out;
}

export interface VrmFirstPersonRig {
  root: THREE.Group;
  runtime: VrmRuntimeState;
  handItemsGroup: THREE.Group;
  neckRaw: THREE.Object3D | null;
  headRaw: THREE.Object3D | null;
  leftUpperLegRaw: THREE.Object3D | null;
  rightUpperLegRaw: THREE.Object3D | null;
  url: string;
}

/**
 * Instantiates a camera-space first-person VRM arms rig from the cached VRM binary
 * so the player sees their actual VRM character's arms, sleeves, hands, and fingers in 1st-person
 * with zero head/hair/torso/leg clipping and true palm-aligned tool grip.
 */
export async function loadVrmFirstPersonRig(
  url: string,
  handItemsGroup: THREE.Group
): Promise<VrmFirstPersonRig | null> {
  const runtime = await loadVrmRuntime(url);
  if (!runtime) return null;

  const root = new THREE.Group();
  // Orient character forward (+Z) along camera forward (-Z), character right (-X) along camera right (+X)
  root.rotation.y = Math.PI;
  // Anchor shoulders just below and slightly behind the camera eye so arms reach forward cleanly
  root.position.set(0, -1.48, 0.16);
  root.add(runtime.vrm.scene);

  const h = runtime.vrm.humanoid;
  const neckRaw = h?.getRawBoneNode(VRMHumanBoneName.Neck) ?? null;
  const headRaw = h?.getRawBoneNode(VRMHumanBoneName.Head) ?? null;
  const leftUpperLegRaw = h?.getRawBoneNode(VRMHumanBoneName.LeftUpperLeg) ?? null;
  const rightUpperLegRaw = h?.getRawBoneNode(VRMHumanBoneName.RightUpperLeg) ?? null;

  // Collapse head/neck/legs cleanly so face, hair, and lower body never clip the 1st-person camera
  if (neckRaw) neckRaw.scale.setScalar(0.0001);
  if (headRaw) headRaw.scale.setScalar(0.0001);
  if (leftUpperLegRaw) leftUpperLegRaw.scale.setScalar(0.0001);
  if (rightUpperLegRaw) rightUpperLegRaw.scale.setScalar(0.0001);

  // Also hide explicitly named head/face/hair/eye/brow meshes if separate from body/sleeves
  runtime.vrm.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    const lowerName = (mesh.name || '').toLowerCase();
    if (
      lowerName.includes('face') ||
      lowerName.includes('hair') ||
      lowerName.includes('head') ||
      lowerName.includes('eye') ||
      lowerName.includes('brow') ||
      lowerName.includes('lash') ||
      lowerName.includes('mouth') ||
      lowerName.includes('teeth') ||
      lowerName.includes('tongue') ||
      lowerName.includes('hat') ||
      lowerName.includes('hood') ||
      lowerName.includes('ear')
    ) {
      mesh.visible = false;
    }
  });

  // Attach held items cleanly to the VRM right hand using calibrated world-space palm alignment
  attachHandItemsToVrm(runtime, handItemsGroup);
  // Subtle fill light on camera-space VRM arms so sleeves & axe steel read cleanly in dark winter nights
  const armFillLight = new THREE.PointLight(0xc9dcec, 1.15, 2.8, 1.7);
  armFillLight.position.set(0.22, 1.62, 0.42);
  armFillLight.castShadow = false;
  root.add(armFillLight);

  return {
    root,
    runtime,
    handItemsGroup,
    neckRaw,
    headRaw,
    leftUpperLegRaw,
    rightUpperLegRaw,
    url,
  };
}

export function updateVrmFirstPersonRig(
  fpRig: VrmFirstPersonRig,
  delta: number,
  input: VrmFirstPersonAnimInput
): void {
  const runtime = fpRig.runtime;
  const b = runtime.bones;
  const dt = Math.min(0.05, Math.max(0.001, delta));
  input.armDownSign = runtime.armDownSign;
  const pose = computeVrmFirstPersonPose(input, _fpVrmPoseScratch);
  const armRate = input.isSwinging ? 32 : 18;

  if (b.spine) {
    b.spine.rotation.set(-0.08, 0, 0);
  }
  if (b.chest) {
    b.chest.rotation.set(-0.06, 0, 0);
  }
  if (b.leftUpperArm) {
    b.leftUpperArm.rotation.x = THREE.MathUtils.damp(b.leftUpperArm.rotation.x, pose.leftUpperArmX, 18, dt);
    b.leftUpperArm.rotation.y = THREE.MathUtils.damp(b.leftUpperArm.rotation.y, pose.leftUpperArmY, 18, dt);
    b.leftUpperArm.rotation.z = THREE.MathUtils.damp(b.leftUpperArm.rotation.z, pose.leftUpperArmZ, 18, dt);
  }
  if (b.leftLowerArm) {
    b.leftLowerArm.rotation.x = THREE.MathUtils.damp(b.leftLowerArm.rotation.x, pose.leftLowerArmX, 18, dt);
    b.leftLowerArm.rotation.y = THREE.MathUtils.damp(b.leftLowerArm.rotation.y, pose.leftLowerArmY, 18, dt);
    b.leftLowerArm.rotation.z = THREE.MathUtils.damp(b.leftLowerArm.rotation.z, pose.leftLowerArmZ, 18, dt);
  }
  if (b.rightShoulder) {
    b.rightShoulder.rotation.x = THREE.MathUtils.damp(b.rightShoulder.rotation.x, pose.rightShoulderX, armRate, dt);
    b.rightShoulder.rotation.z = THREE.MathUtils.damp(b.rightShoulder.rotation.z, pose.rightShoulderZ, armRate, dt);
  }
  if (b.rightUpperArm) {
    b.rightUpperArm.rotation.x = THREE.MathUtils.damp(b.rightUpperArm.rotation.x, pose.rightUpperArmX, armRate, dt);
    b.rightUpperArm.rotation.y = THREE.MathUtils.damp(b.rightUpperArm.rotation.y, pose.rightUpperArmY, armRate, dt);
    b.rightUpperArm.rotation.z = THREE.MathUtils.damp(b.rightUpperArm.rotation.z, pose.rightUpperArmZ, armRate, dt);
  }
  if (b.rightLowerArm) {
    b.rightLowerArm.rotation.x = THREE.MathUtils.damp(b.rightLowerArm.rotation.x, pose.rightLowerArmX, armRate, dt);
    b.rightLowerArm.rotation.y = THREE.MathUtils.damp(b.rightLowerArm.rotation.y, pose.rightLowerArmY, armRate, dt);
    b.rightLowerArm.rotation.z = THREE.MathUtils.damp(b.rightLowerArm.rotation.z, pose.rightLowerArmZ, armRate, dt);
  }
  if (b.rightHand) {
    b.rightHand.rotation.x = THREE.MathUtils.damp(b.rightHand.rotation.x, pose.rightHandX, armRate, dt);
    b.rightHand.rotation.y = THREE.MathUtils.damp(b.rightHand.rotation.y, pose.rightHandY, armRate, dt);
    b.rightHand.rotation.z = THREE.MathUtils.damp(b.rightHand.rotation.z, pose.rightHandZ, armRate, dt);
  }
  applyRightHandFingerGrip(
    b.rightFingers,
    runtime.armDownSign,
    pose.rightFingerCurl,
    pose.rightThumbCurl
  );

  // Update humanoid skeleton only (skip spring bones in 1st-person arms for crisp 60 FPS)
  runtime.vrm.humanoid?.update();
  runtime.vrm.nodeConstraintManager?.update();
  if (fpRig.neckRaw) fpRig.neckRaw.scale.setScalar(0.0001);
  if (fpRig.headRaw) fpRig.headRaw.scale.setScalar(0.0001);
  if (fpRig.leftUpperLegRaw) fpRig.leftUpperLegRaw.scale.setScalar(0.0001);
  if (fpRig.rightUpperLegRaw) fpRig.rightUpperLegRaw.scale.setScalar(0.0001);

  if (runtime.vrm.materials) {
    for (let i = 0; i < runtime.vrm.materials.length; i++) {
      const mat = runtime.vrm.materials[i] as THREE.Material & { update?: (d: number) => void };
      if (mat.update) mat.update(dt);
    }
  }
}

export function disposeVrmFirstPersonRig(fpRig: VrmFirstPersonRig | null | undefined): void {
  if (!fpRig) return;
  if (fpRig.handItemsGroup.parent) {
    fpRig.handItemsGroup.parent.remove(fpRig.handItemsGroup);
  }
  disposeVrmRuntime(fpRig.runtime);
}
