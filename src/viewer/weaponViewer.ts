import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { AudioEngine } from '../engine/AudioEngine.ts';
import { getWeaponById } from '../game/weapons.ts';

interface Shell {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

interface StoredMat {
  mat: THREE.MeshStandardMaterial;
  origColor: THREE.Color;
  origRough: number;
  origMetal: number;
  origRoughMap: THREE.Texture | null;
  origMetalMap: THREE.Texture | null;
}

/**
 * Smoothly beveled MW3 curved-hood Red-Dot Sight (zero boxy primitives).
 */
function buildRedDotOptic(dotY: number): THREE.Group {
  const group = new THREE.Group();
  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e23,
    roughness: 0.72,
    metalness: 0.28,
  });
  const dialMat = new THREE.MeshStandardMaterial({
    color: 0x2c3037,
    roughness: 0.55,
    metalness: 0.5,
  });

  const halfW = 0.021;
  const halfH = 0.02;
  const depth = 0.062;

  const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.012, depth * 1.1), housingMat);
  clamp.position.set(0, dotY - halfH - 0.01, 0);
  group.add(clamp);

  const outerShape = new THREE.Shape();
  outerShape.moveTo(-halfW - 0.004, -halfH - 0.004);
  outerShape.lineTo(halfW + 0.004, -halfH - 0.004);
  outerShape.lineTo(halfW + 0.004, halfH * 0.45);
  outerShape.quadraticCurveTo(halfW + 0.004, halfH + 0.005, 0, halfH + 0.006);
  outerShape.quadraticCurveTo(-halfW - 0.004, halfH + 0.005, -halfW - 0.004, halfH * 0.45);
  outerShape.closePath();

  const innerHole = new THREE.Path();
  innerHole.moveTo(-halfW + 0.001, -halfH + 0.001);
  innerHole.lineTo(halfW - 0.001, -halfH + 0.001);
  innerHole.lineTo(halfW - 0.001, halfH * 0.42);
  innerHole.quadraticCurveTo(halfW - 0.001, halfH, 0, halfH + 0.001);
  innerHole.quadraticCurveTo(-halfW + 0.001, halfH, -halfW + 0.001, halfH * 0.42);
  innerHole.closePath();
  outerShape.holes.push(innerHole);

  const hoodGeo = new THREE.ExtrudeGeometry(outerShape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.0022,
    bevelSize: 0.0016,
    bevelSegments: 3,
  });
  hoodGeo.translate(0, dotY, -depth / 2);
  group.add(new THREE.Mesh(hoodGeo, housingMat));

  const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.008, 14), dialMat);
  dial.rotation.z = Math.PI / 2;
  dial.position.set(halfW + 0.007, dotY - 0.004, 0.004);
  group.add(dial);

  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(halfW * 1.9, halfH * 1.85),
    new THREE.MeshBasicMaterial({
      color: 0x4ca6ff,
      transparent: true,
      opacity: 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  glass.position.set(0, dotY, 0);
  group.add(glass);

  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.0014, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xff2b2b })
  );
  dot.position.set(0, dotY, 0);
  group.add(dot);

  return group;
}

async function initWeaponViewer(): Promise<void> {
  const canvas = document.getElementById('viewer-canvas') as HTMLCanvasElement;
  const specsEl = document.getElementById('mesh-specs') as HTMLDivElement;
  const statusEl = document.getElementById('status') as HTMLDivElement;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151b);

  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.015, 40);
  camera.position.set(0.68, 0.2, 0.92);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(-0.12, 0.02, -0.02);
  controls.minDistance = 0.14;
  controls.maxDistance = 2.8;

  // Controlled 2K HDRI Environment Lighting
  const rgbeLoader = new RGBELoader();
  const hdrTex = await rgbeLoader.loadAsync('/assets/hdri/sky_2k.hdr');
  hdrTex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(hdrTex).texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();

  // Balanced Soft Gunsmith Studio Lighting
  const keyLight = new THREE.DirectionalLight(0xfff0da, 2.0);
  keyLight.position.set(2.4, 3.6, 2.8);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x88b8e6, 1.05);
  rimLight.position.set(-2.6, 2.2, -2.5);
  scene.add(rimLight);

  const hemiFill = new THREE.HemisphereLight(0xcfdbe8, 0x2c3035, 0.72);
  scene.add(hemiFill);

  // Photoscanned weathered steel armory bench
  const texLoader = new THREE.TextureLoader();
  const [gDiff, gNor, gRough] = await Promise.all([
    texLoader.loadAsync('/assets/textures/grate/diff.jpg'),
    texLoader.loadAsync('/assets/textures/grate/nor_gl.jpg'),
    texLoader.loadAsync('/assets/textures/grate/rough.jpg'),
  ]);
  gDiff.colorSpace = THREE.SRGBColorSpace;
  for (const t of [gDiff, gNor, gRough]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 3);
  }
  const bench = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 1.25, 0.08, 48),
    new THREE.MeshStandardMaterial({
      map: gDiff,
      normalMap: gNor,
      roughnessMap: gRough,
      color: 0x454b52,
      roughness: 0.84,
      metalness: 0.38,
    })
  );
  bench.position.y = -0.26;
  bench.receiveShadow = true;
  scene.add(bench);

  // Load AAA 27K-vertex SCAR-L / ACR + 24K/26K First-Person Rigged Arms Models!
  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  statusEl.textContent = 'LOADING 27K-VERTEX AAA PBR RIFLE...';
  const [scarAaaGltf, scarFpGltf, m4FpGltf] = await Promise.all([
    gltfLoader.loadAsync('/assets/models/weapons/scar_l.glb'),
    gltfLoader.loadAsync('/assets/models/weapons/scar_hires.glb'),
    gltfLoader.loadAsync('/assets/models/weapons/m4_hires.glb'),
  ]);

  const gunPivot = new THREE.Group();
  scene.add(gunPivot);

  const muzzleLight = new THREE.PointLight(0xffb44d, 0, 4.5);
  gunPivot.add(muzzleLight);

  let activeMaterials: StoredMat[] = [];
  let activeRedDot: THREE.Group | null = null;
  let muzzleFlash: THREE.Group | null = null;
  let showRedDot = false;
  let currentModelKey = 'scar_aaa';
  let currentCamo = 'classic';
  let activeSightLineY = 0.16;

  const applyCamo = (camo: string): void => {
    currentCamo = camo;
    for (const item of activeMaterials) {
      if (camo === 'native') {
        item.mat.color.copy(item.origColor);
        item.mat.roughness = item.origRough;
        item.mat.metalness = item.origMetal;
        item.mat.roughnessMap = item.origRoughMap;
        item.mat.metalnessMap = item.origMetalMap;
        item.mat.envMapIntensity = 0.7;
      } else if (camo === 'classic') {
        // Authentic MW3 Remington ACR 6.8 ultra-matte Coyote Olive-Tan Cerakote!
        item.mat.color.copy(item.origColor).lerp(new THREE.Color(0x887f5d), 0.38);
        item.mat.roughnessMap = item.origRoughMap;
        item.mat.metalnessMap = null;
        item.mat.roughness = Math.max(0.76, item.origRough);
        item.mat.metalness = 0.14;
        item.mat.envMapIntensity = 0.35;
      } else if (camo === 'black') {
        item.mat.color.copy(item.origColor).multiply(new THREE.Color(0x3a3e44));
        item.mat.metalnessMap = null;
        item.mat.roughness = 0.72;
        item.mat.metalness = 0.26;
        item.mat.envMapIntensity = 0.42;
      } else if (camo === 'gold') {
        item.mat.color.setHex(0xdcb046);
        item.mat.metalnessMap = null;
        item.mat.roughness = 0.28;
        item.mat.metalness = 0.88;
        item.mat.envMapIntensity = 0.95;
      }
      item.mat.needsUpdate = true;
    }
  };

  const loadModel = (key: string): void => {
    currentModelKey = key;
    gunPivot.clear();
    gunPivot.add(muzzleLight);
    activeMaterials = [];

    let source: THREE.Group;
    let rotEuler = new THREE.Euler(0, 0, 0);
    let targetLength = 1.02;

    if (key === 'scar_aaa') {
      source = scarAaaGltf.scene;
      // Sketchfab_model matrix is already Y-up with barrel along -X -> rotate -90° Y so barrel points straight down -Z!
      rotEuler = new THREE.Euler(0, -Math.PI / 2, 0);
      targetLength = 1.04;
    } else if (key === 'scar_fp') {
      source = scarFpGltf.scene;
      rotEuler = new THREE.Euler(0, 0, 0);
      targetLength = 1.05;
    } else {
      source = m4FpGltf.scene;
      rotEuler = new THREE.Euler(0, 0, 0);
      targetLength = 1.05;
    }

    const holder = new THREE.Group();
    const clone = source.clone(true);
    clone.rotation.copy(rotEuler);
    holder.add(clone);

    // Measure normalized world bounds cleanly and scale to real-world ~1.02m length centered at origin!
    holder.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(holder);
    const rawSize = new THREE.Vector3();
    const rawCenter = new THREE.Vector3();
    rawBox.getSize(rawSize);
    rawBox.getCenter(rawCenter);

    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z);
    const normScale = maxDim > 0.001 ? targetLength / maxDim : 1;
    clone.scale.multiplyScalar(normScale);
    holder.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(holder);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);
    clone.position.sub(scaledCenter);
    holder.updateMatrixWorld(true);

    const finalBox = new THREE.Box3().setFromObject(holder);
    const finalSize = new THREE.Vector3();
    finalBox.getSize(finalSize);

    let verts = 0;
    let tris = 0;
    clone.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      verts += m.geometry.attributes.position?.count ?? 0;
      tris += m.geometry.index
        ? m.geometry.index.count / 3
        : (m.geometry.attributes.position?.count ?? 0) / 3;

      if (m.material instanceof THREE.MeshStandardMaterial) {
        const mat = m.material.clone();
        m.material = mat;
        // Only apply weapon camo overrides to gun surfaces (leave gloves/sleeves natural on FP rigs!)
        const isArm = /glove|sleeve|hand|skin|arm/i.test(mat.name);
        if (!isArm) {
          activeMaterials.push({
            mat,
            origColor: mat.color.clone(),
            origRough: mat.roughness,
            origMetal: mat.metalness,
            origRoughMap: mat.roughnessMap,
            origMetalMap: mat.metalnessMap,
          });
        }
      }
    });

    gunPivot.add(holder);

    // Align ADS sight line right over the rifle's top rail
    activeSightLineY = finalBox.max.y + 0.015;
    activeRedDot = buildRedDotOptic(activeSightLineY);
    activeRedDot.position.set(0, 0, 0.04);
    activeRedDot.visible = showRedDot && key === 'scar_aaa';
    gunPivot.add(activeRedDot);

    // Muzzle flash star at forward barrel tip
    const muzzleZ = finalBox.min.z - 0.02;
    const flash = new THREE.Group();
    flash.position.set(0, finalSize.y * 0.14, muzzleZ);
    flash.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), new THREE.MeshBasicMaterial({ color: 0xfff3c4 })));
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 0.038),
        new THREE.MeshBasicMaterial({ color: 0xff922b, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
      );
      fin.rotation.z = (i * Math.PI) / 3;
      flash.add(fin);
    }
    flash.visible = false;
    muzzleFlash = flash;
    gunPivot.add(flash);
    muzzleLight.position.set(0, finalSize.y * 0.14, muzzleZ - 0.05);

    applyCamo(currentCamo);
    specsEl.textContent = `${key.toUpperCase()} · ${verts.toLocaleString()} VERTS · ${Math.round(tris).toLocaleString()} TRIS · 4K BAKED PBR`;
    statusEl.textContent = 'READY // ORBIT 360° OR TEST FIRE';
  };

  loadModel('scar_aaa');

  const audio = new AudioEngine();
  const acrSpec = getWeaponById('acr68');
  const shells: Shell[] = [];
  const shellGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.025, 8);
  const shellMat = new THREE.MeshStandardMaterial({ color: 0xe0b95a, roughness: 0.25, metalness: 0.9 });

  let recoilZ = 0;
  let recoilPitch = 0;
  let flashTimer = 0;
  let burstShotsLeft = 0;
  let burstCooldown = 0;

  const fireOneRound = (): void => {
    audio.unlock();
    audio.playGunshot(acrSpec, 0);
    recoilZ = Math.min(0.06, recoilZ + 0.028);
    recoilPitch = Math.min(0.08, recoilPitch + 0.032);
    flashTimer = 0.045;
    if (muzzleFlash) {
      muzzleFlash.visible = true;
      muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    }
    muzzleLight.intensity = 3.2;

    const sh = new THREE.Mesh(shellGeo, shellMat);
    sh.position.set(0.05, 0.06, 0.02);
    sh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    scene.add(sh);
    shells.push({
      mesh: sh,
      vel: new THREE.Vector3(0.95 + Math.random() * 0.4, 0.75 + Math.random() * 0.3, 0.1 + Math.random() * 0.2),
      rotVel: new THREE.Vector3(16, 12, 18),
      life: 0.75,
    });
  };

  const triggerBurst = (): void => {
    burstShotsLeft = 4;
    burstCooldown = 0;
  };

  let desiredCamPos: THREE.Vector3 | null = null;
  let desiredTarget: THREE.Vector3 | null = null;

  const goCam = (preset: string): void => {
    if (preset === 'hero') {
      desiredCamPos = new THREE.Vector3(0.68, 0.2, 0.92);
      desiredTarget = new THREE.Vector3(-0.12, 0.02, -0.02);
    } else if (preset === 'receiver') {
      desiredCamPos = new THREE.Vector3(0.32, 0.14, 0.22);
      desiredTarget = new THREE.Vector3(-0.02, 0.06, 0.02);
    } else if (preset === 'hip') {
      desiredCamPos = new THREE.Vector3(-0.22, 0.22, 0.48);
      desiredTarget = new THREE.Vector3(-0.06, 0.04, -0.45);
    } else if (preset === 'ads') {
      const y = showRedDot ? activeSightLineY : activeSightLineY - 0.02;
      desiredCamPos = new THREE.Vector3(0, y, 0.34);
      desiredTarget = new THREE.Vector3(0, y, -0.6);
    }
  };

  document.querySelectorAll<HTMLButtonElement>('button[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('button[data-cam]').forEach((b) => b.classList.toggle('active', b === btn));
      goCam(btn.dataset.cam ?? 'hero');
    });
  });

  document.querySelectorAll<HTMLButtonElement>('button[data-model]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('button[data-model]').forEach((b) => b.classList.toggle('active', b === btn));
      loadModel(btn.dataset.model ?? 'scar_aaa');
    });
  });

  document.querySelectorAll<HTMLButtonElement>('button[data-camo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('button[data-camo]').forEach((b) => b.classList.toggle('active', b === btn));
      applyCamo(btn.dataset.camo ?? 'classic');
    });
  });

  const opticBtn = document.getElementById('btn-optic') as HTMLButtonElement;
  opticBtn.addEventListener('click', () => {
    showRedDot = !showRedDot;
    opticBtn.textContent = `RED-DOT: ${showRedDot ? 'ON' : 'OFF'}`;
    opticBtn.classList.toggle('active', showRedDot);
    if (activeRedDot && currentModelKey === 'scar_aaa') {
      activeRedDot.visible = showRedDot;
    }
  });

  let autoSpin = false;
  const spinBtn = document.getElementById('btn-spin') as HTMLButtonElement;
  spinBtn.addEventListener('click', () => {
    autoSpin = !autoSpin;
    spinBtn.textContent = `AUTO-ROTATE: ${autoSpin ? 'ON' : 'OFF'}`;
    spinBtn.classList.toggle('active', autoSpin);
  });

  document.getElementById('btn-fire')!.addEventListener('click', triggerBurst);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      triggerBurst();
    }
  });

  controls.addEventListener('start', () => {
    desiredCamPos = null;
    desiredTarget = null;
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  let last = performance.now();
  function animate(now: number): void {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (burstShotsLeft > 0) {
      burstCooldown -= dt;
      if (burstCooldown <= 0) {
        fireOneRound();
        burstShotsLeft -= 1;
        burstCooldown = 60 / acrSpec.fireRateRpm;
      }
    }

    recoilZ = THREE.MathUtils.lerp(recoilZ, 0, Math.min(1, dt * 16));
    recoilPitch = THREE.MathUtils.lerp(recoilPitch, 0, Math.min(1, dt * 15));
    gunPivot.position.z = recoilZ;
    gunPivot.rotation.x = recoilPitch;

    if (flashTimer > 0) {
      flashTimer -= dt;
      if (flashTimer <= 0) {
        if (muzzleFlash) muzzleFlash.visible = false;
        muzzleLight.intensity = 0;
      }
    }

    for (let i = shells.length - 1; i >= 0; i--) {
      const s = shells[i];
      s.life -= dt;
      if (s.life <= 0) {
        scene.remove(s.mesh);
        shells.splice(i, 1);
      } else {
        s.vel.y -= 6.5 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rotVel.x * dt;
        s.mesh.rotation.y += s.rotVel.y * dt;
      }
    }

    if (autoSpin) {
      gunPivot.rotation.y += dt * 0.55;
    }

    if (desiredCamPos && desiredTarget) {
      camera.position.lerp(desiredCamPos, Math.min(1, dt * 7));
      controls.target.lerp(desiredTarget, Math.min(1, dt * 7));
      if (camera.position.distanceTo(desiredCamPos) < 0.01) {
        desiredCamPos = null;
        desiredTarget = null;
      }
    }

    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

initWeaponViewer();
