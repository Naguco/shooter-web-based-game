import * as THREE from 'three';
import { ColliderBox } from './types.ts';

export interface RayHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  collider: ColliderBox;
}

export interface MoveResult {
  position: THREE.Vector3;
  grounded: boolean;
  hitWall: boolean;
}

/**
 * Lightweight deterministic AABB world physics + raycasting engine.
 * Designed for 60+ FPS responsive arcade shooter movement and reliable bot line-of-sight checks.
 */
export class PhysicsWorld {
  public colliders: ColliderBox[] = [];

  public clear(): void {
    this.colliders = [];
  }

  public addBox(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    tag = 'world'
  ): ColliderBox {
    const box: ColliderBox = {
      minX: cx - sx * 0.5,
      maxX: cx + sx * 0.5,
      minY: cy - sy * 0.5,
      maxY: cy + sy * 0.5,
      minZ: cz - sz * 0.5,
      maxZ: cz + sz * 0.5,
      tag,
    };
    this.colliders.push(box);
    return box;
  }

  /**
   * Moves an entity cylinder/box (radius, height) with axis-separated collision and step-up support
   * so stairs, ramps, and low ledges feel effortless like classic CoD.
   */
  public moveEntity(
    pos: THREE.Vector3,
    delta: THREE.Vector3,
    radius: number,
    height: number,
    stepHeight = 0.55
  ): MoveResult {
    const next = pos.clone();
    let hitWall = false;
    let grounded = false;

    // 1. Horizontal X resolution with step-up check
    next.x += delta.x;
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (!this.overlapsEntity(next, radius, height, b)) continue;

      const stepDiff = b.maxY - next.y;
      if (stepDiff > 0 && stepDiff <= stepHeight && this.canStandAt(next.x, b.maxY, next.z, radius, height, b)) {
        next.y = b.maxY;
        grounded = true;
      } else {
        if (delta.x > 0) next.x = b.minX - radius - 0.001;
        else if (delta.x < 0) next.x = b.maxX + radius + 0.001;
        hitWall = true;
      }
    }

    // 2. Horizontal Z resolution with step-up check
    next.z += delta.z;
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (!this.overlapsEntity(next, radius, height, b)) continue;

      const stepDiff = b.maxY - next.y;
      if (stepDiff > 0 && stepDiff <= stepHeight && this.canStandAt(next.x, b.maxY, next.z, radius, height, b)) {
        next.y = b.maxY;
        grounded = true;
      } else {
        if (delta.z > 0) next.z = b.minZ - radius - 0.001;
        else if (delta.z < 0) next.z = b.maxZ + radius + 0.001;
        hitWall = true;
      }
    }

    // 3. Vertical Y resolution
    next.y += delta.y;
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (!this.overlapsEntity(next, radius, height, b)) continue;

      if (delta.y <= 0) {
        next.y = b.maxY;
        grounded = true;
      } else {
        next.y = b.minY - height - 0.001;
      }
    }

    // Ground floor safety plane at y = 0
    if (next.y <= 0) {
      next.y = 0;
      grounded = true;
    }

    return { position: next, grounded, hitWall };
  }

  private overlapsEntity(
    pos: THREE.Vector3,
    radius: number,
    height: number,
    b: ColliderBox
  ): boolean {
    return (
      pos.x + radius > b.minX &&
      pos.x - radius < b.maxX &&
      pos.y + height > b.minY &&
      pos.y < b.maxY &&
      pos.z + radius > b.minZ &&
      pos.z - radius < b.maxZ
    );
  }

  private canStandAt(
    x: number,
    y: number,
    z: number,
    radius: number,
    height: number,
    ignore: ColliderBox
  ): boolean {
    const testPos = new THREE.Vector3(x, y + 0.01, z);
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (b === ignore) continue;
      if (this.overlapsEntity(testPos, radius, height, b)) return false;
    }
    return true;
  }

  /**
   * Slab-method raycast against all world AABB colliders.
   */
  public raycast(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number): RayHit | null {
    let closestDist = maxDistance;
    let closestBox: ColliderBox | null = null;
    const closestNormal = new THREE.Vector3();

    const invX = direction.x !== 0 ? 1 / direction.x : Infinity;
    const invY = direction.y !== 0 ? 1 / direction.y : Infinity;
    const invZ = direction.z !== 0 ? 1 / direction.z : Infinity;

    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];

      const tx1 = (b.minX - origin.x) * invX;
      const tx2 = (b.maxX - origin.x) * invX;
      const tminX = Math.min(tx1, tx2);
      const tmaxX = Math.max(tx1, tx2);

      const ty1 = (b.minY - origin.y) * invY;
      const ty2 = (b.maxY - origin.y) * invY;
      const tminY = Math.min(ty1, ty2);
      const tmaxY = Math.max(ty1, ty2);

      const tz1 = (b.minZ - origin.z) * invZ;
      const tz2 = (b.maxZ - origin.z) * invZ;
      const tminZ = Math.min(tz1, tz2);
      const tmaxZ = Math.max(tz1, tz2);

      const tEnter = Math.max(tminX, tminY, tminZ);
      const tExit = Math.min(tmaxX, tmaxY, tmaxZ);

      if (tExit >= 0 && tEnter <= tExit && tEnter >= 0 && tEnter < closestDist) {
        closestDist = tEnter;
        closestBox = b;
        if (tEnter === tminX) {
          closestNormal.set(direction.x > 0 ? -1 : 1, 0, 0);
        } else if (tEnter === tminY) {
          closestNormal.set(0, direction.y > 0 ? -1 : 1, 0);
        } else {
          closestNormal.set(0, 0, direction.z > 0 ? -1 : 1);
        }
      }
    }

    if (!closestBox) return null;

    const point = origin.clone().addScaledVector(direction, closestDist);
    return {
      distance: closestDist,
      point,
      normal: closestNormal,
      collider: closestBox,
    };
  }

  public hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const delta = new THREE.Vector3().subVectors(to, from);
    const dist = delta.length();
    if (dist < 0.05) return true;
    const dir = delta.divideScalar(dist);
    const hit = this.raycast(from, dir, dist - 0.12);
    return hit === null;
  }
}
