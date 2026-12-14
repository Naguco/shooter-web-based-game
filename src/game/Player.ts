import * as THREE from 'three';
import { AimAssistEngine } from '../engine/AimAssist.ts';
import { RealAssets } from '../engine/AssetManager.ts';
import { AudioEngine } from '../engine/AudioEngine.ts';
import { InputManager } from '../engine/InputManager.ts';
import { PhysicsWorld } from '../engine/Physics.ts';
import {
  AimAssistResult,
  ControlSettings,
  InputState,
  SpawnPoint,
  TargetCandidate,
  Team,
  WeaponSpec,
} from '../engine/types.ts';
import { WeaponViewModel } from './ViewModel.ts';
import { WEAPONS } from './weapons.ts';

export interface WeaponRuntimeState {
  spec: WeaponSpec;
  mag: number;
  reserve: number;
}

export interface PlayerShotResult {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  weapon: WeaponSpec;
}

export class PlayerController {
  public position = new THREE.Vector3(0, 0, -24);
  public velocity = new THREE.Vector3();
  public yaw = Math.PI;
  public pitch = 0;

  public health = 100;
  public maxHealth = 100;
  public alive = true;
  public team: Team = 'ally';
  public respawnTimer = 0;
  public lastKillerName = '';

  public grounded = true;
  public crouching = false;
  public sprinting = false;
  public sliding = false;
  public slideTimer = 0;
  private slideDir = new THREE.Vector3();

  public adsProgress = 0;
  public reloading = false;
  public reloadTimer = 0;
  private fireCooldown = 0;

  // Recoil state (classic snappy kick + smooth recovery)
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private cameraFlinch = 0;

  // Health regen state
  private timeSinceDamage = 10;

  // Killstreak & Specialist Overdrive bonuses
  public currentStreak = 0;
  public specialistActive = false;

  // Radar visibility timer when firing unsuppressed
  public gunfireRadarTimer = 0;

  // Inventory (all 4 MW3/Ghosts weapons ready to test & swap!)
  public weapons: WeaponRuntimeState[] = [];
  public activeWeaponIndex = 0;

  public readonly viewModel = new WeaponViewModel();
  public lastAimAssist: AimAssistResult = {
    yawDelta: 0,
    pitchDelta: 0,
    slowdownFactor: 1,
    lockedTargetId: null,
    snapActive: false,
    rotationalActive: false,
  };

  private eyeHeight = 1.68;
  private footstepTimer = 0;
  private baseFov = 78;
  private aimAssist = new AimAssistEngine();

  private readonly radius = 0.42;
  private readonly standingHeight = 1.78;
  private readonly crouchHeight = 1.24;

  constructor(camera: THREE.PerspectiveCamera, assets: RealAssets) {
    camera.add(this.viewModel.root);
    this.viewModel.setAssets(assets);
    this.resetInventory('acr68');
  }

  public get currentWeapon(): WeaponRuntimeState {
    return this.weapons[this.activeWeaponIndex];
  }

  public resetInventory(primaryId: string): void {
    this.weapons = WEAPONS.map((spec) => ({
      spec,
      mag: spec.magSize,
      reserve: spec.reserveAmmo,
    }));
    const idx = this.weapons.findIndex((w) => w.spec.id === primaryId);
    this.activeWeaponIndex = idx >= 0 ? idx : 0;
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.adsProgress = 0;
    this.viewModel.setWeapon(this.currentWeapon.spec);
  }

  public spawn(point: SpawnPoint, primaryWeaponId: string): void {
    this.position.set(point.x, point.y, point.z);
    this.velocity.set(0, 0, 0);
    this.yaw = point.yaw;
    this.pitch = 0;
    this.health = this.maxHealth;
    this.alive = true;
    this.crouching = false;
    this.sliding = false;
    this.slideTimer = 0;
    this.sprinting = false;
    this.reloading = false;
    this.reloadTimer = 0;
    this.recoilPitchOffset = 0;
    this.recoilYawOffset = 0;
    this.cameraFlinch = 0;
    this.currentStreak = 0;
    this.specialistActive = false;
    this.timeSinceDamage = 10;
    this.eyeHeight = 1.68;
    this.aimAssist.reset();
    this.resetInventory(primaryWeaponId);
  }

  public getEyePosition(): THREE.Vector3 {
    return new THREE.Vector3(this.position.x, this.position.y + this.eyeHeight, this.position.z);
  }

  public getCenterPosition(): THREE.Vector3 {
    const h = this.crouching || this.sliding ? 0.72 : 1.15;
    return new THREE.Vector3(this.position.x, this.position.y + h, this.position.z);
  }

  public takeDamage(
    amount: number,
    attackerName: string,
    audio: AudioEngine,
    inputManager: InputManager
  ): boolean {
    if (!this.alive) return false;
    this.health = Math.max(0, this.health - amount);
    this.timeSinceDamage = 0;
    this.cameraFlinch = Math.min(0.06, this.cameraFlinch + 0.025);
    audio.playDamageTaken();
    inputManager.rumble(110, 0.35, 0.72);

    if (this.health <= 0) {
      this.alive = false;
      this.lastKillerName = attackerName;
      this.respawnTimer = 2.8;
      this.currentStreak = 0;
      this.specialistActive = false;
      return true;
    }
    return false;
  }

  public update(
    dt: number,
    input: InputState,
    settings: ControlSettings,
    physics: PhysicsWorld,
    camera: THREE.PerspectiveCamera,
    audio: AudioEngine,
    inputManager: InputManager,
    targets: TargetCandidate[],
    isFfa: boolean
  ): PlayerShotResult | null {
    if (!this.alive) {
      this.respawnTimer = Math.max(0, this.respawnTimer - dt);
      return null;
    }

    if (this.gunfireRadarTimer > 0) {
      this.gunfireRadarTimer = Math.max(0, this.gunfireRadarTimer - dt);
    }

    // Classic CoD Auto Health Regeneration
    this.timeSinceDamage += dt;
    const regenDelay = this.specialistActive ? 3.0 : 4.2;
    if (this.health < this.maxHealth && this.timeSinceDamage > regenDelay) {
      const regenRate = this.specialistActive ? 36 : 26;
      this.health = Math.min(this.maxHealth, this.health + regenRate * dt);
    }

    // Weapon Switching (Y / Q / 1-4)
    if (input.swapJustPressed) {
      this.switchWeapon((this.activeWeaponIndex + 1) % this.weapons.length, audio);
    } else if (input.weaponSlotPressed >= 0 && input.weaponSlotPressed < this.weapons.length) {
      this.switchWeapon(input.weaponSlotPressed, audio);
    }

    const weaponState = this.currentWeapon;
    const spec = weaponState.spec;

    // ADS transition
    const adsSpeedMult = this.specialistActive ? 1.25 : 1.0;
    const wantAds = input.ads && !this.reloading;
    const adsStep = (dt / spec.adsTime) * adsSpeedMult;
    this.adsProgress = wantAds
      ? Math.min(1, this.adsProgress + adsStep)
      : Math.max(0, this.adsProgress - adsStep * 1.2);

    // Compute 3-layer Xbox Controller Aim Assist BEFORE applying stick look
    const eyePos = this.getEyePosition();
    const aaResult = this.aimAssist.compute(
      dt,
      eyePos,
      this.yaw,
      this.pitch,
      this.team,
      isFfa,
      this.adsProgress,
      input,
      settings,
      targets,
      (from, to) => physics.hasLineOfSight(from, to)
    );
    this.lastAimAssist = aaResult;

    // Look Rotation (Xbox Right Stick + Aim Assist OR Mouse)
    const ySign = settings.invertY ? -1 : 1;
    const adsScale = THREE.MathUtils.lerp(1, settings.adsMultiplier, this.adsProgress);
    const scopeScale = spec.scoped && this.adsProgress > 0.7 ? 0.52 : 1;

    let swayX = 0;
    let swayY = 0;

    if (input.usingGamepad) {
      // Classic CoD horizontal/vertical turn speeds (rad/s at full stick deflection)
      const baseTurnYaw = (1.6 + settings.sensitivity * 0.34) * adsScale * scopeScale * aaResult.slowdownFactor;
      const baseTurnPitch = baseTurnYaw * 0.72;

      const dYaw = -input.lookX * baseTurnYaw * dt + aaResult.yawDelta;
      const dPitch = -input.lookY * baseTurnPitch * ySign * dt + aaResult.pitchDelta;

      this.yaw += dYaw;
      this.pitch += dPitch;
      swayX = -input.lookX * 0.015;
      swayY = input.lookY * 0.012;
    } else {
      const mouseSens = 0.00145 * (0.45 + settings.sensitivity * 0.12) * adsScale * scopeScale;
      this.yaw -= input.mouseDeltaX * mouseSens;
      this.pitch -= input.mouseDeltaY * mouseSens * ySign;
      swayX = THREE.MathUtils.clamp(-input.mouseDeltaX * 0.0008, -0.025, 0.025);
      swayY = THREE.MathUtils.clamp(input.mouseDeltaY * 0.0008, -0.02, 0.02);
    }

    this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI * 0.46, Math.PI * 0.46);

    // Recoil & flinch recovery
    const recDecay = Math.min(1, dt * spec.recoilRecovery);
    this.recoilPitchOffset = THREE.MathUtils.lerp(this.recoilPitchOffset, 0, recDecay);
    this.recoilYawOffset = THREE.MathUtils.lerp(this.recoilYawOffset, 0, recDecay);
    this.cameraFlinch = THREE.MathUtils.lerp(this.cameraFlinch, 0, Math.min(1, dt * 12));

    // Movement vectors from player yaw
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const wishDir = new THREE.Vector3()
      .addScaledVector(forward, input.moveY)
      .addScaledVector(right, input.moveX);
    if (wishDir.lengthSq() > 1) wishDir.normalize();

    // Crouch & Call of Duty: Ghosts Knee-Slide!
    if (input.crouchJustPressed && this.grounded) {
      if (this.sprinting && !this.sliding && wishDir.lengthSq() > 0.25) {
        this.sliding = true;
        this.crouching = true;
        this.slideTimer = 0.56;
        this.slideDir.copy(wishDir).normalize();
        audio.playSlide();
        inputManager.rumble(140, 0.28, 0.45);
      } else if (!this.sliding) {
        this.crouching = !this.crouching;
      }
    }

    // Jump cancels crouch/slide cleanly
    if (input.jumpJustPressed && this.grounded) {
      if (this.crouching && !this.sliding) {
        this.crouching = false;
      } else {
        this.sliding = false;
        this.crouching = false;
        this.velocity.y = 6.9;
        this.grounded = false;
      }
    }

    // Sprint eligibility
    const canSprint =
      input.sprint &&
      input.moveY > 0.45 &&
      !wantAds &&
      !this.sliding &&
      this.grounded &&
      !(input.fire && !this.reloading);

    if (canSprint) {
      this.crouching = false;
      this.sprinting = true;
    } else {
      this.sprinting = false;
    }

    // Horizontal speed computation
    const specialistMove = this.specialistActive ? 1.12 : 1.0;
    let horizontalVel = new THREE.Vector3();

    if (this.sliding) {
      this.slideTimer -= dt;
      const slideT = Math.max(0, this.slideTimer / 0.56);
      const slideSpeed = THREE.MathUtils.lerp(3.2, 10.2, slideT) * specialistMove;
      horizontalVel.copy(this.slideDir).multiplyScalar(slideSpeed);
      if (this.slideTimer <= 0) {
        this.sliding = false;
        this.crouching = true;
      }
    } else {
      let targetSpeed = 5.45 * spec.moveSpeedMult * specialistMove;
      if (this.sprinting) {
        targetSpeed = 8.35 * spec.moveSpeedMult * specialistMove;
      } else if (this.crouching) {
        targetSpeed = 3.05 * spec.moveSpeedMult;
      }
      if (this.adsProgress > 0.1) {
        const adsWalk = 5.45 * spec.adsMoveSpeedMult * specialistMove;
        targetSpeed = THREE.MathUtils.lerp(targetSpeed, adsWalk, this.adsProgress);
      }
      const targetVel = wishDir.clone().multiplyScalar(targetSpeed);
      const accel = this.grounded ? 16 : 5;
      horizontalVel.set(
        THREE.MathUtils.lerp(this.velocity.x, targetVel.x, Math.min(1, dt * accel)),
        0,
        THREE.MathUtils.lerp(this.velocity.z, targetVel.z, Math.min(1, dt * accel))
      );
    }

    this.velocity.x = horizontalVel.x;
    this.velocity.z = horizontalVel.z;
    this.velocity.y -= 19.6 * dt;

    const entityHeight = this.crouching || this.sliding ? this.crouchHeight : this.standingHeight;
    const moveRes = physics.moveEntity(
      this.position,
      this.velocity.clone().multiplyScalar(dt),
      this.radius,
      entityHeight
    );
    this.position.copy(moveRes.position);
    this.grounded = moveRes.grounded;
    if (this.grounded && this.velocity.y < 0) {
      this.velocity.y = 0;
    }

    // Smooth eye height & slide roll
    let targetEye = 1.68;
    if (this.sliding) {
      targetEye = 0.92;
    } else if (this.crouching) {
      targetEye = 1.16;
    }
    this.eyeHeight = THREE.MathUtils.lerp(this.eyeHeight, targetEye, Math.min(1, dt * 14));

    // Footstep cadence
    const planarSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && !this.sliding && planarSpeed > 1.2) {
      this.footstepTimer -= dt;
      if (this.footstepTimer <= 0) {
        audio.playFootstep(this.sprinting);
        this.footstepTimer = this.sprinting ? 0.31 : 0.45;
      }
    }

    // Reload Logic
    if (input.reloadJustPressed && !this.reloading && weaponState.mag < spec.magSize && weaponState.reserve > 0) {
      this.startReload(audio);
    }

    if (this.reloading) {
      const reloadMult = this.specialistActive ? 1.38 : 1.0;
      this.reloadTimer -= dt * reloadMult;
      if (this.reloadTimer <= 0) {
        const needed = spec.magSize - weaponState.mag;
        const load = Math.min(needed, weaponState.reserve);
        weaponState.mag += load;
        weaponState.reserve -= load;
        this.reloading = false;
        audio.playReloadComplete();
      }
    }

    // Firing Logic
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    let shot: PlayerShotResult | null = null;
    const wantsFire = spec.semiAuto ? input.fireJustPressed : input.fire;

    if (wantsFire && this.fireCooldown <= 0 && !this.reloading) {
      if (weaponState.mag > 0) {
        weaponState.mag -= 1;
        this.fireCooldown = 60 / spec.fireRateRpm;
        this.sprinting = false;

        // Apply crisp CoD recoil
        const adsRecoilMult = THREE.MathUtils.lerp(1, 0.72, this.adsProgress);
        this.recoilPitchOffset = Math.min(0.14, this.recoilPitchOffset + spec.recoilPitch * adsRecoilMult);
        this.recoilYawOffset += (Math.random() - 0.5) * 2 * spec.recoilYaw * adsRecoilMult;

        // Compute shot direction with hip/ADS spread
        const spread = THREE.MathUtils.lerp(spec.hipSpread, spec.adsSpread, this.adsProgress);
        const shotYaw = this.yaw + this.recoilYawOffset + (Math.random() - 0.5) * spread;
        const shotPitch = this.pitch + this.recoilPitchOffset + (Math.random() - 0.5) * spread;

        const dir = new THREE.Vector3(
          -Math.sin(shotYaw) * Math.cos(shotPitch),
          Math.sin(shotPitch),
          -Math.cos(shotYaw) * Math.cos(shotPitch)
        ).normalize();

        shot = {
          origin: this.getEyePosition(),
          direction: dir,
          weapon: spec,
        };

        this.viewModel.triggerShot(spec);
        audio.playGunshot(spec, 0);
        inputManager.rumble(
          spec.category === 'SNIPER' ? 140 : 48,
          spec.category === 'SNIPER' ? 0.55 : 0.22,
          spec.category === 'SNIPER' ? 0.85 : 0.34
        );

        if (!spec.suppressed) {
          this.gunfireRadarTimer = 1.8;
        }

        if (weaponState.mag === 0 && weaponState.reserve > 0) {
          this.startReload(audio);
        }
      } else if (weaponState.reserve > 0) {
        this.startReload(audio);
      }
    }

    // Update Camera Transform & Dynamic FOV
    camera.position.copy(this.getEyePosition());
    camera.rotation.order = 'YXZ';
    camera.rotation.y = this.yaw + this.recoilYawOffset;
    camera.rotation.x = THREE.MathUtils.clamp(
      this.pitch + this.recoilPitchOffset + this.cameraFlinch,
      -Math.PI * 0.48,
      Math.PI * 0.48
    );
    const targetRoll = this.sliding ? -0.065 : -input.moveX * 0.015 * (1 - this.adsProgress);
    camera.rotation.z = THREE.MathUtils.lerp(camera.rotation.z, targetRoll, Math.min(1, dt * 12));

    const sprintFovBoost = this.sprinting || this.sliding ? 5.5 : 0;
    const targetFov = THREE.MathUtils.lerp(this.baseFov + sprintFovBoost, spec.adsFov, this.adsProgress);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 18));
      camera.updateProjectionMatrix();
    }

    // Update 3D ViewModel
    const reloadProgress = this.reloading ? 1 - this.reloadTimer / spec.reloadTime : 0;
    const hideForScope = spec.scoped && this.adsProgress > 0.78;
    this.viewModel.update(
      dt,
      this.adsProgress,
      Math.min(1, planarSpeed / 8.2),
      this.sprinting,
      this.sliding,
      this.reloading,
      reloadProgress,
      swayX,
      swayY,
      hideForScope
    );

    return shot;
  }

  private startReload(audio: AudioEngine): void {
    this.reloading = true;
    this.reloadTimer = this.currentWeapon.spec.reloadTime;
    audio.playReloadStart();
  }

  private switchWeapon(index: number, audio: AudioEngine): void {
    if (index === this.activeWeaponIndex) return;
    this.activeWeaponIndex = index;
    this.reloading = false;
    this.reloadTimer = 0;
    this.adsProgress = 0;
    this.fireCooldown = 0.22;
    this.viewModel.setWeapon(this.currentWeapon.spec);
    audio.playMechanicalClick(0, 740, 0.2);
  }
}
