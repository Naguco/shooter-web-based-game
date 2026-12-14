import * as THREE from 'three';
import { RealAssets } from '../engine/AssetManager.ts';
import { WeaponSpec } from '../engine/types.ts';

interface ShellCasing {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

/**
 * Real Sculpted .glb First-Person Weapon ViewModels:
 * - Loads genuine high-detail sculpted Blender-exported weapon meshes (m4a1, mp5, awp)
 * - Customizes finishes & integral suppressor (Honey Badger) + dead-center Red-Dot / Holo optics
 * - Computes exact ADS offset directly from optic reticle position so aiming is 100% dead-center
 * - Spins out ejected brass shell casings + cross-star muzzle flash from actual GLB Muzzle node
 */
export class WeaponViewModel {
  public readonly root = new THREE.Group();
  private weaponPivot = new THREE.Group();
  private muzzleFlashGroup: THREE.Group | null = null;
  private muzzleLight: THREE.PointLight;
  private ejectPortPos = new THREE.Vector3(0.04, 0.08, -0.02);

  private hipPos = new THREE.Vector3(0.21, -0.22, -0.4);
  private adsPos = new THREE.Vector3(0, -0.18, -0.24);
  private currentSpec: WeaponSpec | null = null;
  private assets: RealAssets | null = null;

  private recoilKickZ = 0;
  private recoilKickPitch = 0;
  private muzzleFlashTimer = 0;
  private walkBobPhase = 0;

  private shells: ShellCasing[] = [];
  private shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 6);
  private shellMat = new THREE.MeshStandardMaterial({
    color: 0xd9b35b,
    roughness: 0.22,
    metalness: 0.92,
  });

  constructor() {
    this.root.add(this.weaponPivot);
    this.muzzleLight = new THREE.PointLight(0xffb452, 0, 6.5);
    this.muzzleLight.position.set(0, 0.08, -0.7);
    this.weaponPivot.add(this.muzzleLight);

    // Subtle close-range tactical fill light so real GLB weapon rails & bevels gleam crisply
    const viewFill = new THREE.PointLight(0xdde8f5, 0.45, 1.5);
    viewFill.position.set(0.18, 0.22, 0.1);
    this.root.add(viewFill);
  }

  public setAssets(assets: RealAssets): void {
    this.assets = assets;
    if (this.currentSpec) {
      const spec = this.currentSpec;
      this.currentSpec = null;
      this.setWeapon(spec);
    }
  }

  public setWeapon(spec: WeaponSpec): void {
    if (this.currentSpec?.id === spec.id) return;
    this.currentSpec = spec;

    this.weaponPivot.clear();
    this.weaponPivot.add(this.muzzleLight);
    this.shells = [];

    if (!this.assets) return;

    const gunGroup = new THREE.Group();

    // Pick sculpted GLB source mesh for each iconic MW3 / Ghosts weapon
    let sourceScene: THREE.Group;
    let scale = 1.0;
    let opticDotY = 0.195;
    let opticZ = -0.02;
    let adsZ = -0.22;

    if (spec.id === 'acr68') {
      sourceScene = this.assets.weapons.m4a1.scene;
      scale = 0.92;
      this.hipPos.set(0.22, -0.26, -0.43);
      opticDotY = 0.258;
      opticZ = -0.02;
      adsZ = -0.22;
      this.ejectPortPos.set(0.04, 0.12, -0.02);
    } else if (spec.id === 'honey_badger') {
      sourceScene = this.assets.weapons.m4a1.scene;
      scale = 0.9;
      this.hipPos.set(0.21, -0.255, -0.42);
      opticDotY = 0.254;
      opticZ = -0.02;
      adsZ = -0.22;
      this.ejectPortPos.set(0.04, 0.12, -0.02);
    } else if (spec.id === 'mp7') {
      sourceScene = this.assets.weapons.mp5.scene;
      scale = 0.95;
      this.hipPos.set(0.2, -0.24, -0.4);
      opticDotY = 0.2;
      opticZ = -0.08;
      adsZ = -0.23;
      this.ejectPortPos.set(0.032, 0.1, -0.06);
    } else {
      // MSR Sniper (real sculpted bolt-action sniper with scope!)
      sourceScene = this.assets.weapons.awp.scene;
      scale = 0.9;
      this.hipPos.set(0.23, -0.255, -0.44);
      opticDotY = 0.215;
      opticZ = -0.05;
      adsZ = -0.2;
      this.ejectPortPos.set(0.045, 0.11, -0.04);
    }

    const modelClone = sourceScene.clone(true);
    modelClone.scale.setScalar(scale);

    // Apply authentic MW3 / Ghosts tactical anodized metallic finishes (keeping dark contrast!)
    modelClone.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      if (mesh.material instanceof THREE.MeshStandardMaterial) {
        const mat = mesh.material.clone();
        const luma = mat.color.r * 0.3 + mat.color.g * 0.59 + mat.color.b * 0.11;
        if (spec.id === 'acr68') {
          // Two-tone MW3 ACR: dark gunmetal rails/barrel + tactical charcoal-tan receiver
          mat.color.multiplyScalar(luma > 0.25 ? 0.88 : 0.72);
          mat.roughness = 0.38;
          mat.metalness = 0.72;
        } else if (spec.id === 'honey_badger') {
          // Ghosts Honey Badger: dark bronze anodized body while keeping dark parts matte-black
          if (luma > 0.18) {
            mat.color.lerp(new THREE.Color(0x6e5c42), 0.55);
          } else {
            mat.color.multiplyScalar(0.65);
          }
          mat.roughness = 0.4;
          mat.metalness = 0.68;
        } else if (spec.id === 'mp7') {
          mat.color.multiplyScalar(0.75);
          mat.roughness = 0.36;
          mat.metalness = 0.78;
        } else if (spec.id === 'msr') {
          if (luma > 0.2) {
            mat.color.lerp(new THREE.Color(0x5c5746), 0.45);
          }
          mat.roughness = 0.42;
          mat.metalness = 0.65;
        }
        mesh.material = mat;
      }
    });

    gunGroup.add(modelClone);

    // Locate the real GLB Muzzle anchor node (falls back to tip of bounding box)
    const muzzlePos = new THREE.Vector3(0, 0.12, -0.58);
    const muzzleNode = modelClone.getObjectByName('Muzzle');
    if (muzzleNode) {
      muzzleNode.updateWorldMatrix(true, false);
      muzzlePos.copy(muzzleNode.position).multiplyScalar(scale);
    }

    // Honey Badger (Ghosts): fit a sleek thick matte-black integral suppressor over the barrel tip!
    if (spec.id === 'honey_badger') {
      const suppMat = new THREE.MeshStandardMaterial({
        color: 0x1a1d21,
        roughness: 0.38,
        metalness: 0.82,
      });
      const supp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.24, 16), suppMat);
      supp.rotation.x = Math.PI / 2;
      supp.position.set(muzzlePos.x, muzzlePos.y, muzzlePos.z + 0.04);
      gunGroup.add(supp);
      muzzlePos.z -= 0.09;
    }

    // Mount crisp thin-bezel dead-center Red Dot / Holo Sight on ARs & SMGs
    if (!spec.scoped) {
      this.addTacticalOptic(
        gunGroup,
        opticDotY,
        opticZ,
        spec.id === 'honey_badger' ? 0x38ff8c : 0xff2b2b,
        spec.id === 'honey_badger' ? 'holo' : 'rds'
      );
    }

    this.addMuzzleFlash(gunGroup, muzzlePos.x, muzzlePos.y, muzzlePos.z - 0.02, spec.suppressed);

    // Exact mathematical dead-center ADS alignment:
    // Optic dot is at (0, opticDotY, opticZ) -> weaponPivot at (0, -opticDotY, adsZ) places dot at exact (0, 0) center!
    this.adsPos.set(0, -opticDotY, adsZ);

    this.weaponPivot.add(gunGroup);
  }

  private addTacticalOptic(
    parent: THREE.Group,
    dotY: number,
    z: number,
    dotHex: number,
    style: 'rds' | 'holo'
  ): void {
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x171a1e,
      roughness: 0.34,
      metalness: 0.86,
    });

    const halfW = style === 'holo' ? 0.023 : 0.02;
    const halfH = style === 'holo' ? 0.02 : 0.019;
    const depth = style === 'holo' ? 0.064 : 0.052;
    const wallT = 0.004;

    const mount = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2.0, 0.014, depth * 1.1), housingMat);
    mount.position.set(0, dotY - halfH - 0.008, z);
    parent.add(mount);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, halfH * 2, depth), housingMat);
    leftWall.position.set(-halfW, dotY, z);
    parent.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, halfH * 2, depth), housingMat);
    rightWall.position.set(halfW, dotY, z);
    parent.add(rightWall);

    const topBridge = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + wallT, wallT, depth), housingMat);
    topBridge.position.set(0, dotY + halfH, z);
    parent.add(topBridge);

    const glassMat = new THREE.MeshBasicMaterial({
      color: style === 'holo' ? 0x52d6ff : 0x4ca2ff,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 1.85, halfH * 1.85), glassMat);
    glass.position.set(0, dotY, z);
    parent.add(glass);

    // Luminous dead-center reticle dot
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0014, 10, 10),
      new THREE.MeshBasicMaterial({ color: dotHex })
    );
    dot.position.set(0, dotY, z - 0.002);
    parent.add(dot);

    if (style === 'holo') {
      const holoRing = new THREE.Mesh(
        new THREE.RingGeometry(0.0064, 0.0076, 24),
        new THREE.MeshBasicMaterial({
          color: dotHex,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
        })
      );
      holoRing.position.set(0, dotY, z - 0.002);
      parent.add(holoRing);
    }
  }

  private addMuzzleFlash(
    parent: THREE.Group,
    x: number,
    y: number,
    z: number,
    suppressed: boolean
  ): void {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const coreMat = new THREE.MeshBasicMaterial({
      color: suppressed ? 0xddeeff : 0xfff3c4,
      transparent: true,
      opacity: suppressed ? 0.3 : 0.95,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: suppressed ? 0x8cc8ff : 0xff8c24,
      transparent: true,
      opacity: suppressed ? 0.22 : 0.8,
    });

    group.add(new THREE.Mesh(new THREE.OctahedronGeometry(suppressed ? 0.015 : 0.036, 0), coreMat));

    if (!suppressed) {
      for (let i = 0; i < 3; i++) {
        const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.036), outerMat);
        fin.rotation.z = (i * Math.PI) / 3;
        fin.position.z = -0.02;
        group.add(fin);
      }
    }

    group.visible = false;
    this.muzzleFlashGroup = group;
    parent.add(group);
    this.muzzleLight.position.set(x, y + 0.02, z - 0.08);
  }

  public triggerShot(spec: WeaponSpec): void {
    this.recoilKickZ = Math.min(0.08, this.recoilKickZ + (spec.category === 'SNIPER' ? 0.08 : 0.028));
    this.recoilKickPitch = Math.min(
      0.1,
      this.recoilKickPitch + (spec.category === 'SNIPER' ? 0.095 : 0.024)
    );
    this.muzzleFlashTimer = spec.suppressed ? 0.024 : 0.042;
    if (this.muzzleFlashGroup) {
      this.muzzleFlashGroup.visible = true;
      this.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
      const s = 0.85 + Math.random() * 0.45;
      this.muzzleFlashGroup.scale.set(s, s, s * 1.25);
    }
    this.muzzleLight.intensity = spec.suppressed ? 0.45 : 2.9;

    this.ejectShell();
  }

  private ejectShell(): void {
    const shell = new THREE.Mesh(this.shellGeo, this.shellMat);
    shell.position.copy(this.ejectPortPos);
    shell.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.weaponPivot.add(shell);

    this.shells.push({
      mesh: shell,
      vel: new THREE.Vector3(0.95 + Math.random() * 0.45, 0.55 + Math.random() * 0.35, 0.15 + Math.random() * 0.2),
      rotVel: new THREE.Vector3(14 + Math.random() * 10, 12, 18),
      life: 0.45,
    });
  }

  public update(
    dt: number,
    adsProgress: number,
    moveSpeedRatio: number,
    sprinting: boolean,
    sliding: boolean,
    reloading: boolean,
    reloadProgress: number,
    swayX: number,
    swayY: number,
    hideForScope: boolean
  ): void {
    this.root.visible = !hideForScope;

    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i];
      sh.life -= dt;
      if (sh.life <= 0) {
        this.weaponPivot.remove(sh.mesh);
        this.shells.splice(i, 1);
      } else {
        sh.vel.y -= 5.8 * dt;
        sh.mesh.position.addScaledVector(sh.vel, dt);
        sh.mesh.rotation.x += sh.rotVel.x * dt;
        sh.mesh.rotation.y += sh.rotVel.y * dt;
        sh.mesh.rotation.z += sh.rotVel.z * dt;
      }
    }

    this.recoilKickZ = THREE.MathUtils.lerp(this.recoilKickZ, 0, Math.min(1, dt * 18));
    this.recoilKickPitch = THREE.MathUtils.lerp(this.recoilKickPitch, 0, Math.min(1, dt * 18));

    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= dt;
      if (this.muzzleFlashTimer <= 0) {
        if (this.muzzleFlashGroup) this.muzzleFlashGroup.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    if (moveSpeedRatio > 0.08) {
      this.walkBobPhase += dt * (sprinting ? 13.5 : 8.5);
    } else {
      this.walkBobPhase += dt * 1.5;
    }

    const adsDamp = Math.max(0, 1 - adsProgress * 1.05);
    const bobScale = adsDamp * (0.002 + moveSpeedRatio * (sprinting ? 0.015 : 0.008));
    const bobX = Math.cos(this.walkBobPhase) * bobScale;
    const bobY = Math.abs(Math.sin(this.walkBobPhase)) * bobScale * 1.1;

    const targetPos = new THREE.Vector3().lerpVectors(this.hipPos, this.adsPos, adsProgress);
    targetPos.x += bobX + swayX * adsDamp;
    targetPos.y -= bobY - swayY * adsDamp;
    targetPos.z += this.recoilKickZ * (1 - adsProgress * 0.45);

    let rotX = this.recoilKickPitch * (1 - adsProgress * 0.65);
    let rotY = 0;
    let rotZ = 0;

    if (sprinting && adsProgress < 0.12 && !reloading) {
      targetPos.x -= 0.05;
      targetPos.y -= 0.045;
      rotX -= 0.16;
      rotY += 0.48;
      rotZ += 0.24;
    }

    if (sliding && adsProgress < 0.25) {
      targetPos.y -= 0.04;
      rotZ += 0.38;
      rotX += 0.08;
    }

    if (reloading) {
      const wave = Math.sin(reloadProgress * Math.PI);
      targetPos.y -= 0.085 * wave;
      rotX -= 0.38 * wave;
      rotZ += 0.46 * wave;
    }

    const lerpRate = adsProgress > 0.7 ? 32 : 22;
    this.weaponPivot.position.lerp(targetPos, Math.min(1, dt * lerpRate));
    this.weaponPivot.rotation.x = THREE.MathUtils.lerp(this.weaponPivot.rotation.x, rotX, Math.min(1, dt * 24));
    this.weaponPivot.rotation.y = THREE.MathUtils.lerp(this.weaponPivot.rotation.y, rotY, Math.min(1, dt * 20));
    this.weaponPivot.rotation.z = THREE.MathUtils.lerp(this.weaponPivot.rotation.z, rotZ, Math.min(1, dt * 20));
  }
}
