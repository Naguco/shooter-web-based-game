import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RealAssets } from '../engine/AssetManager.ts';
import { AudioEngine } from '../engine/AudioEngine.ts';
import { PhysicsWorld } from '../engine/Physics.ts';
import {
  Difficulty,
  NavNode,
  SoundEvent,
  SpawnPoint,
  TargetCandidate,
  Team,
  WeaponSpec,
} from '../engine/types.ts';

type BotState = 'patrol' | 'investigate' | 'engage' | 'cover';

interface DifficultyProfile {
  reactionTime: number;
  turnSpeed: number;
  spreadRad: number;
  burstMin: number;
  burstMax: number;
  burstPause: number;
  hearingRange: number;
  damageScale: number;
}

const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  recruit: {
    reactionTime: 0.56,
    turnSpeed: 3.4,
    spreadRad: 0.125,
    burstMin: 0.28,
    burstMax: 0.5,
    burstPause: 0.65,
    hearingRange: 14,
    damageScale: 0.55,
  },
  regular: {
    reactionTime: 0.34,
    turnSpeed: 5.2,
    spreadRad: 0.082,
    burstMin: 0.32,
    burstMax: 0.62,
    burstPause: 0.42,
    hearingRange: 24,
    damageScale: 0.72,
  },
  hardened: {
    reactionTime: 0.22,
    turnSpeed: 7.4,
    spreadRad: 0.052,
    burstMin: 0.36,
    burstMax: 0.7,
    burstPause: 0.28,
    hearingRange: 34,
    damageScale: 0.88,
  },
  veteran: {
    reactionTime: 0.14,
    turnSpeed: 9.8,
    spreadRad: 0.032,
    burstMin: 0.4,
    burstMax: 0.78,
    burstPause: 0.18,
    hearingRange: 44,
    damageScale: 1.0,
  },
};

export interface BotShotEvent {
  bot: TacticalBot;
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  weapon: WeaponSpec;
  damageScale: number;
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function findPath(nodes: NavNode[], startId: number, goalId: number): number[] {
  if (startId === goalId) return [goalId];
  const open = new Set<number>([startId]);
  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>([[startId, 0]]);
  const fScore = new Map<number, number>([
    [startId, Math.hypot(nodes[startId].x - nodes[goalId].x, nodes[startId].z - nodes[goalId].z)],
  ]);

  while (open.size > 0) {
    let current = -1;
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }
    if (current === goalId) {
      const path = [current];
      while (cameFrom.has(current)) {
        current = cameFrom.get(current)!;
        path.unshift(current);
      }
      return path;
    }

    open.delete(current);
    const currNode = nodes[current];
    for (const neighborId of currNode.neighbors) {
      const nb = nodes[neighborId];
      const stepCost = Math.hypot(currNode.x - nb.x, currNode.z - nb.z) + Math.abs(currNode.y - nb.y);
      const tentativeG = (gScore.get(current) ?? Infinity) + stepCost;
      if (tentativeG < (gScore.get(neighborId) ?? Infinity)) {
        cameFrom.set(neighborId, current);
        gScore.set(neighborId, tentativeG);
        const h = Math.hypot(nb.x - nodes[goalId].x, nb.z - nodes[goalId].z);
        fScore.set(neighborId, tentativeG + h);
        open.add(neighborId);
      }
    }
  }
  return [goalId];
}

export class TacticalBot {
  public readonly id: string;
  public readonly name: string;
  public team: Team;
  public weapon: WeaponSpec;
  public difficulty: Difficulty;

  public position = new THREE.Vector3();
  public velocity = new THREE.Vector3();
  public yaw = 0;
  public health = 100;
  public maxHealth = 100;
  public alive = true;
  public respawnTimer = 0;
  public kills = 0;
  public deaths = 0;
  public gunfireRadarTimer = 0;

  public readonly root = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private animIdle: THREE.AnimationAction | null = null;
  private animWalk: THREE.AnimationAction | null = null;
  private animRun: THREE.AnimationAction | null = null;
  private currentAnim: 'idle' | 'walk' | 'run' = 'idle';

  private muzzleFlash: THREE.Mesh;
  private flashTimer = 0;
  private hitFlashTimer = 0;
  private deathFallProgress = 0;
  private bodyMaterials: THREE.MeshStandardMaterial[] = [];

  // Tactical FSM State
  private state: BotState = 'patrol';
  private path: number[] = [];
  private pathIndex = 0;
  private investigatePoint: THREE.Vector3 | null = null;
  private investigateTimer = 0;

  private reactionTimer = 0;
  private fireCooldown = 0;
  private burstTimer = 0;
  private burstPauseTimer = 0;
  private magAmmo: number;
  private reloadTimer = 0;

  private strafeDir = 1;
  private strafeSwitchTimer = 0.8;
  private crouchCombat = false;
  private targetMemoryTimer = 0;
  private lastKnownTargetPos = new THREE.Vector3();

  private readonly radius = 0.42;
  private readonly height = 1.78;

  constructor(
    id: string,
    name: string,
    team: Team,
    weapon: WeaponSpec,
    difficulty: Difficulty,
    scene: THREE.Scene,
    assets: RealAssets
  ) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.weapon = weapon;
    this.difficulty = difficulty;
    this.magAmmo = weapon.magSize;

    this.root.add(this.bodyPivot);

    // Clone REAL skeletally rigged Soldier.glb (Vanguard Tactical Operator)
    const soldierClone = SkeletonUtils.clone(assets.soldierGltf.scene);
    // Soldier.glb faces -Z natively at ~1.8m height; align cleanly to ground
    soldierClone.scale.setScalar(1.0);
    soldierClone.position.set(0, 0, 0);

    // Clone materials per-bot so hit-flashes & subtle team camo tints work independently
    soldierClone.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (mesh.material instanceof THREE.MeshStandardMaterial) {
        const clonedMat = mesh.material.clone();
        if (mesh.name.toLowerCase().includes('visor')) {
          clonedMat.color.setHex(team === 'ally' ? 0x62b8d9 : 0xc96c38);
          clonedMat.roughness = 0.2;
          clonedMat.metalness = 0.85;
        } else {
          // Subtle military faction tint (Task Force olive-slate vs Federation dark charcoal)
          clonedMat.color.multiply(new THREE.Color(team === 'ally' ? 0xbfd4c4 : 0xc4b0ae));
        }
        mesh.material = clonedMat;
        this.bodyMaterials.push(clonedMat);
      }
    });

    this.bodyPivot.add(soldierClone);

    // Attach a REAL sculpted .glb tactical rifle to the soldier's combat stance!
    const rifleSrc =
      weapon.category === 'SMG' ? assets.weapons.mp5.scene : assets.weapons.m4a1.scene;
    const rifleMesh = rifleSrc.clone(true);
    rifleMesh.scale.setScalar(1.05);
    rifleMesh.position.set(0.22, 1.24, -0.34);
    rifleMesh.rotation.set(0.05, 0.08, 0);
    this.bodyPivot.add(rifleMesh);

    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xffb84d })
    );
    this.muzzleFlash.position.set(0.2, 1.26, -0.92);
    this.muzzleFlash.visible = false;
    this.bodyPivot.add(this.muzzleFlash);

    // Subtle tiny green ally chevron ONLY for teammates
    if (team === 'ally') {
      const chevCanvas = document.createElement('canvas');
      chevCanvas.width = 64;
      chevCanvas.height = 64;
      const cCtx = chevCanvas.getContext('2d');
      if (cCtx) {
        cCtx.fillStyle = '#82d95c';
        cCtx.beginPath();
        cCtx.moveTo(16, 20);
        cCtx.lineTo(32, 46);
        cCtx.lineTo(48, 20);
        cCtx.closePath();
        cCtx.fill();
      }
      const chevTex = new THREE.CanvasTexture(chevCanvas);
      const chev = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: chevTex, transparent: true, opacity: 0.85 })
      );
      chev.position.set(0, 2.06, 0);
      chev.scale.set(0.24, 0.24, 1);
      this.bodyPivot.add(chev);
    }

    // Bind real skeletal animations (Idle, Walk, Run)
    this.mixer = new THREE.AnimationMixer(soldierClone);
    const clips = assets.soldierGltf.animations;
    const findClip = (clipName: string): THREE.AnimationClip | undefined =>
      clips.find((c) => c.name.toLowerCase() === clipName.toLowerCase());

    const idleClip = findClip('Idle');
    const walkClip = findClip('Walk');
    const runClip = findClip('Run');

    if (idleClip) {
      this.animIdle = this.mixer.clipAction(idleClip);
      this.animIdle.play();
    }
    if (walkClip) {
      this.animWalk = this.mixer.clipAction(walkClip);
    }
    if (runClip) {
      this.animRun = this.mixer.clipAction(runClip);
    }

    scene.add(this.root);
  }

  private switchAnimation(next: 'idle' | 'walk' | 'run'): void {
    if (this.currentAnim === next) return;
    const map: Record<'idle' | 'walk' | 'run', THREE.AnimationAction | null> = {
      idle: this.animIdle,
      walk: this.animWalk,
      run: this.animRun,
    };
    const prevAction = map[this.currentAnim];
    const nextAction = map[next];
    if (nextAction) {
      nextAction.reset();
      nextAction.setEffectiveTimeScale(1);
      nextAction.setEffectiveWeight(1);
      nextAction.play();
      if (prevAction && prevAction !== nextAction) {
        nextAction.crossFadeFrom(prevAction, 0.2, true);
      }
    }
    this.currentAnim = next;
  }

  public spawn(point: SpawnPoint): void {
    this.position.set(point.x, point.y, point.z);
    this.velocity.set(0, 0, 0);
    this.yaw = point.yaw;
    this.health = this.maxHealth;
    this.alive = true;
    this.magAmmo = this.weapon.magSize;
    this.reloadTimer = 0;
    this.state = 'patrol';
    this.path = [];
    this.pathIndex = 0;
    this.investigatePoint = null;
    this.targetMemoryTimer = 0;
    this.crouchCombat = false;
    this.deathFallProgress = 0;
    this.bodyPivot.rotation.set(0, 0, 0);
    this.bodyPivot.position.set(0, 0, 0);
    this.root.visible = true;
    this.switchAnimation('idle');
    this.syncVisuals(0);
  }

  public getTargetCandidate(): TargetCandidate {
    const crouchOffset = this.crouchCombat ? -0.3 : 0;
    return {
      id: this.id,
      position: this.position.clone(),
      centerPosition: new THREE.Vector3(this.position.x, this.position.y + 1.12 + crouchOffset, this.position.z),
      headPosition: new THREE.Vector3(this.position.x, this.position.y + 1.62 + crouchOffset, this.position.z),
      velocity: this.velocity.clone(),
      team: this.team,
      alive: this.alive,
      height: this.height,
      radius: this.radius,
    };
  }

  public takeDamage(amount: number, attackerPos: THREE.Vector3): boolean {
    if (!this.alive) return false;
    this.health = Math.max(0, this.health - amount);
    this.hitFlashTimer = 0.08;
    for (const m of this.bodyMaterials) {
      m.emissive.setHex(0x4a1616);
    }

    this.lastKnownTargetPos.copy(attackerPos);
    this.targetMemoryTimer = 3.2;
    if (this.health < 38 && this.state !== 'cover') {
      this.state = 'cover';
      this.path = [];
    }

    if (this.health <= 0) {
      this.alive = false;
      this.deaths += 1;
      this.respawnTimer = 3.2;
      this.deathFallProgress = 0.01;
      this.muzzleFlash.visible = false;
      for (const m of this.bodyMaterials) {
        m.emissive.setHex(0x000000);
      }
      return true;
    }
    return false;
  }

  public update(
    dt: number,
    physics: PhysicsWorld,
    navNodes: NavNode[],
    candidates: TargetCandidate[],
    soundEvents: SoundEvent[],
    isFfa: boolean,
    audio: AudioEngine,
    playerPos: THREE.Vector3
  ): BotShotEvent | null {
    if (!this.alive) {
      this.respawnTimer = Math.max(0, this.respawnTimer - dt);
      if (this.deathFallProgress > 0 && this.deathFallProgress < 1) {
        this.deathFallProgress = Math.min(1, this.deathFallProgress + dt * 3.2);
        const eased = 1 - Math.pow(1 - this.deathFallProgress, 3);
        this.bodyPivot.rotation.x = eased * (Math.PI * 0.48);
        this.bodyPivot.position.y = eased * 0.14;
      }
      if (this.respawnTimer < 0.8) {
        this.root.visible = false;
      }
      return null;
    }

    const profile = DIFFICULTY_PROFILES[this.difficulty];

    if (this.gunfireRadarTimer > 0) this.gunfireRadarTimer = Math.max(0, this.gunfireRadarTimer - dt);
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.muzzleFlash.visible = false;
    }
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        for (const m of this.bodyMaterials) {
          m.emissive.setHex(0x000000);
        }
      }
    }

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.magAmmo = this.weapon.magSize;
      }
    }

    const eyePos = new THREE.Vector3(this.position.x, this.position.y + 1.56, this.position.z);

    // 1. Visual Perception
    let visibleTarget: TargetCandidate | null = null;
    let closestTargetDist = Infinity;
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c.alive || c.id === this.id) continue;
      if (!isFfa && c.team === this.team) continue;

      const toTarget = new THREE.Vector3().subVectors(c.centerPosition, eyePos);
      const dist = toTarget.length();
      if (dist > 44) continue;

      const flatDir = new THREE.Vector3(toTarget.x, 0, toTarget.z).normalize();
      const fovDot = forward.dot(flatDir);
      const canSeeAngle = dist < 7.5 || this.targetMemoryTimer > 0 || fovDot > 0.25;
      if (!canSeeAngle) continue;

      if (dist < closestTargetDist && physics.hasLineOfSight(eyePos, c.centerPosition)) {
        closestTargetDist = dist;
        visibleTarget = c;
      }
    }

    // 2. Sound Perception
    if (!visibleTarget && this.state === 'patrol') {
      for (let i = 0; i < soundEvents.length; i++) {
        const s = soundEvents[i];
        if (s.sourceId === this.id) continue;
        if (!isFfa && s.team === this.team) continue;
        const d = Math.hypot(s.x - this.position.x, s.z - this.position.z);
        if (d <= Math.min(profile.hearingRange, s.radius)) {
          this.investigatePoint = new THREE.Vector3(s.x, s.y, s.z);
          this.investigateTimer = 5.0;
          this.state = 'investigate';
          this.path = [];
          break;
        }
      }
    }

    // 3. State Machine
    let shotEvent: BotShotEvent | null = null;
    const desiredMove = new THREE.Vector3();

    if (visibleTarget) {
      this.lastKnownTargetPos.copy(visibleTarget.centerPosition);
      this.targetMemoryTimer = 2.6;

      if (this.state !== 'engage') {
        this.state = 'engage';
        this.reactionTimer = profile.reactionTime * (0.8 + Math.random() * 0.4);
        this.burstTimer = profile.burstMin + Math.random() * (profile.burstMax - profile.burstMin);
        this.burstPauseTimer = 0;
        this.crouchCombat = Math.random() < 0.25;
      }
    } else {
      this.targetMemoryTimer = Math.max(0, this.targetMemoryTimer - dt);
      if (this.state === 'engage') {
        this.crouchCombat = false;
        if (this.targetMemoryTimer > 0) {
          this.investigatePoint = this.lastKnownTargetPos.clone();
          this.investigateTimer = 4.0;
          this.state = 'investigate';
          this.path = [];
        } else {
          this.state = 'patrol';
          this.path = [];
        }
      }
    }

    // 4. Execute Behavior
    if (this.state === 'engage' && visibleTarget) {
      const toEnemy = new THREE.Vector3().subVectors(visibleTarget.centerPosition, eyePos);
      const flatDist = Math.hypot(toEnemy.x, toEnemy.z);
      const targetYaw = Math.atan2(-toEnemy.x, -toEnemy.z);

      const yawErr = wrapAngle(targetYaw - this.yaw);
      const maxTurn = profile.turnSpeed * dt;
      this.yaw = wrapAngle(this.yaw + THREE.MathUtils.clamp(yawErr, -maxTurn, maxTurn));

      this.strafeSwitchTimer -= dt;
      if (this.strafeSwitchTimer <= 0) {
        this.strafeDir = Math.random() < 0.5 ? -1 : 1;
        this.strafeSwitchTimer = 0.65 + Math.random() * 1.1;
      }

      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));

      desiredMove.addScaledVector(right, this.strafeDir * 0.85);
      if (flatDist < 7) {
        desiredMove.addScaledVector(fwd, -0.5);
      } else if (flatDist > 20 && this.weapon.category !== 'SNIPER') {
        desiredMove.addScaledVector(fwd, 0.55);
      }
      if (desiredMove.lengthSq() > 0.01) desiredMove.normalize();

      if (this.reactionTimer > 0) {
        this.reactionTimer -= dt;
      } else if (this.reloadTimer <= 0 && Math.abs(yawErr) < 0.28) {
        if (this.burstPauseTimer > 0) {
          this.burstPauseTimer -= dt;
        } else {
          this.burstTimer -= dt;
          if (this.fireCooldown <= 0 && this.magAmmo > 0) {
            this.magAmmo -= 1;
            this.fireCooldown = 60 / this.weapon.fireRateRpm;
            if (!this.weapon.suppressed) {
              this.gunfireRadarTimer = 1.6;
            }

            const aimDir = toEnemy.clone().normalize();
            aimDir.x += (Math.random() - 0.5) * profile.spreadRad;
            aimDir.y += (Math.random() - 0.5) * profile.spreadRad * 0.8;
            aimDir.z += (Math.random() - 0.5) * profile.spreadRad;
            aimDir.normalize();

            this.muzzleFlash.visible = true;
            this.flashTimer = 0.04;
            const distToPlayer = this.position.distanceTo(playerPos);
            audio.playGunshot(this.weapon, distToPlayer);

            shotEvent = {
              bot: this,
              origin: eyePos.clone(),
              direction: aimDir,
              weapon: this.weapon,
              damageScale: profile.damageScale,
            };

            if (this.magAmmo <= 0) {
              this.reloadTimer = this.weapon.reloadTime;
              this.state = 'cover';
              this.path = [];
            }
          }
          if (this.burstTimer <= 0) {
            this.burstTimer = profile.burstMin + Math.random() * (profile.burstMax - profile.burstMin);
            this.burstPauseTimer = profile.burstPause * (0.75 + Math.random() * 0.5);
          }
        }
      }
    } else {
      this.crouchCombat = false;
      if (this.state === 'investigate') {
        this.investigateTimer -= dt;
        if (this.investigateTimer <= 0) {
          this.state = 'patrol';
          this.path = [];
        }
      }

      if (this.path.length === 0 || this.pathIndex >= this.path.length) {
        const startId = this.findNearestNodeId(navNodes, this.position);
        let goalId = startId;

        if (this.state === 'cover') {
          const coverNodes = navNodes.filter((n) => n.isCover);
          const pick = coverNodes[Math.floor(Math.random() * coverNodes.length)];
          goalId = pick ? pick.id : startId;
          if (this.reloadTimer <= 0 && this.health > 40) {
            this.state = 'patrol';
          }
        } else if (this.state === 'investigate' && this.investigatePoint) {
          goalId = this.findNearestNodeId(navNodes, this.investigatePoint);
        } else {
          goalId = Math.floor(Math.random() * navNodes.length);
        }

        this.path = findPath(navNodes, startId, goalId);
        this.pathIndex = 0;
      }

      const targetNode = navNodes[this.path[this.pathIndex]];
      if (targetNode) {
        const toNode = new THREE.Vector3(targetNode.x - this.position.x, 0, targetNode.z - this.position.z);
        const dist = toNode.length();
        if (dist < 1.15) {
          this.pathIndex += 1;
          if (this.pathIndex >= this.path.length && this.state !== 'patrol') {
            this.state = 'patrol';
            this.path = [];
          }
        } else {
          desiredMove.copy(toNode).divideScalar(dist);
          const desiredYaw = Math.atan2(-desiredMove.x, -desiredMove.z);
          const yawErr = wrapAngle(desiredYaw - this.yaw);
          this.yaw = wrapAngle(this.yaw + THREE.MathUtils.clamp(yawErr, -5.5 * dt, 5.5 * dt));
        }
      }
    }

    // 5. Physics Movement
    let moveSpeed = 4.8;
    if (this.state === 'engage') {
      moveSpeed = this.crouchCombat ? 2.4 : 3.6;
    } else if (this.state === 'cover') {
      moveSpeed = 5.6;
    }

    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, desiredMove.x * moveSpeed, Math.min(1, dt * 10));
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, desiredMove.z * moveSpeed, Math.min(1, dt * 10));
    this.velocity.y -= 19.6 * dt;

    const moved = physics.moveEntity(
      this.position,
      this.velocity.clone().multiplyScalar(dt),
      this.radius,
      this.height
    );
    this.position.copy(moved.position);
    if (moved.grounded && this.velocity.y < 0) {
      this.velocity.y = 0;
    }
    if (moved.hitWall && this.state !== 'engage') {
      this.path = [];
    }

    this.syncVisuals(dt);
    return shotEvent;
  }

  private findNearestNodeId(nodes: NavNode[], pos: THREE.Vector3): number {
    let bestId = 0;
    let bestDist = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const d = Math.hypot(n.x - pos.x, n.z - pos.z) + Math.abs(n.y - pos.y) * 1.5;
      if (d < bestDist) {
        bestDist = d;
        bestId = n.id;
      }
    }
    return bestId;
  }

  private syncVisuals(dt: number): void {
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;
    this.root.scale.y = THREE.MathUtils.lerp(this.root.scale.y, this.crouchCombat ? 0.8 : 1.0, Math.min(1, dt * 12));

    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (speed > 4.2) {
      this.switchAnimation('run');
    } else if (speed > 0.45) {
      this.switchAnimation('walk');
    } else {
      this.switchAnimation('idle');
    }
    if (dt > 0) {
      this.mixer.update(dt);
    }
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
  }
}
