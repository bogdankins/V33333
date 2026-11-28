import * as THREE from 'three';
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
} from 'three-mesh-bvh';

let bvhInstalled = false;

/**
 * Installs three-mesh-bvh prototype extensions once (idempotent).
 * Accelerates raycasting against Mesh and InstancedMesh geometries (axe hits,
 * bow aiming/arrows, and obstacle/structure collision queries).
 */
export function installMeshBVH(): void {
  if (bvhInstalled) return;
  THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
  THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
  bvhInstalled = true;
}

/**
 * Ensures a BufferGeometry has a compiled BVH boundsTree for O(log N) raycasts.
 */
export function ensureGeometryBVH(geo: THREE.BufferGeometry | null | undefined): boolean {
  if (!geo) return false;
  installMeshBVH();
  if (geo.boundsTree) return true;
  const pos = geo.attributes.position;
  if (!pos || pos.count < 3) return false;
  geo.computeBoundsTree();
  return Boolean(geo.boundsTree);
}

/**
 * Builds BVH trees on all mesh geometries inside a group (structures, landmarks,
 * dungeon rooms, and instanced resource pools).
 */
export function buildObjectBVH(root: THREE.Object3D): number {
  installMeshBVH();
  let builtCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundsTree && ensureGeometryBVH(mesh.geometry)) {
        builtCount++;
      }
    }
  });
  return builtCount;
}

/**
 * Disposes any non-pooled BVH boundsTrees on an object subtree before geometry disposal.
 */
export function disposeObjectBVH(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry && !mesh.geometry.userData.pooled && mesh.geometry.boundsTree) {
      mesh.geometry.disposeBoundsTree();
    }
  });
}

/**
 * Performs a zero-allocation BVH-accelerated first-hit raycast against an Object3D subtree
 * (used for melee axe swings, bow line-of-sight/arrows, and obstacle checks).
 */
export function raycastBVHFirstHit(
  raycaster: THREE.Raycaster,
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  near: number,
  far: number,
  target: THREE.Object3D,
  hitsOut: THREE.Intersection[]
): THREE.Intersection | null {
  installMeshBVH();
  hitsOut.length = 0;
  const prevFirstHit = raycaster.firstHitOnly;
  const prevNear = raycaster.near;
  const prevFar = raycaster.far;
  raycaster.firstHitOnly = true;
  raycaster.near = near;
  raycaster.far = far;
  raycaster.set(origin, direction);
  raycaster.intersectObject(target, true, hitsOut);
  raycaster.firstHitOnly = prevFirstHit;
  raycaster.near = prevNear;
  raycaster.far = prevFar;
  return hitsOut.length > 0 ? hitsOut[0] : null;
}
