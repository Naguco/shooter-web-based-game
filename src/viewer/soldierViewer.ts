import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/**
 * Strips Mixamo FBX root translation (keeps in-place animation cleanly grounded)
 * and normalizes bone names so FBX clips bind seamlessly to Swat.glb's skeleton.
 */
function prepareNativeMixamoClip(
  rawClip: THREE.AnimationClip,
  name: string,
  validBoneNames: Set<string>
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  for (const track of rawClip.tracks) {
    if (track.name.endsWith('.position') || track.name.endsWith('.scale')) continue;
    const dotIdx = track.name.lastIndexOf('.');
    const rawBone = track.name.slice(0, dotIdx);
    const prop = track.name.slice(dotIdx);
    const sanitized = rawBone.replace(/^mixamorig:?/, 'mixamorig');

    let targetBone = rawBone;
    if (!validBoneNames.has(targetBone)) {
      if (validBoneNames.has(sanitized)) {
        targetBone = sanitized;
      } else if (validBoneNames.has(`mixamorig:${rawBone.replace(/^mixamorig:?/, '')}`)) {
        targetBone = `mixamorig:${rawBone.replace(/^mixamorig:?/, '')}`;
      } else {
        continue;
      }
    }

    const cloned = track.clone();
    cloned.name = `${targetBone}${prop}`;
    tracks.push(cloned);
  }
  return new THREE.AnimationClip(name, rawClip.duration, tracks);
}

async function initSoldierViewer(): Promise<void> {
  const canvas = document.getElementById('viewer-canvas') as HTMLCanvasElement;
  const specsEl = document.getElementById('mesh-specs') as HTMLDivElement;
  const statusEl = document.getElementById('status') as HTMLDivElement;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x13171d);

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 60);
  camera.position.set(0.65, 1.32, 2.85);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(0, 0.96, 0);
  controls.minDistance = 0.65;
  controls.maxDistance = 6.5;

  // Real 2K HDRI Environment Lighting
  const rgbeLoader = new RGBELoader();
  const hdrTex = await rgbeLoader.loadAsync('/assets/hdri/sky_2k.hdr');
  hdrTex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(hdrTex).texture;
  scene.environmentIntensity = 0.72;
  pmrem.dispose();

  // Classic Call of Duty Character Showroom 3-Point Dramatic Lighting
  const keyLight = new THREE.DirectionalLight(0xffe7c8, 2.35);
  keyLight.position.set(3.2, 4.6, 3.8);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.bias = -0.0004;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x7cb8ff, 1.5);
  rimLight.position.set(-3.4, 2.8, -3.2);
  scene.add(rimLight);

  const fillLight = new THREE.HemisphereLight(0xb8cde0, 0x26292e, 0.62);
  scene.add(fillLight);

  // Photoscanned dark asphalt showroom pedestal
  const texLoader = new THREE.TextureLoader();
  const [floorDiff, floorNor, floorRough] = await Promise.all([
    texLoader.loadAsync('/assets/textures/asphalt/diff.jpg'),
    texLoader.loadAsync('/assets/textures/asphalt/nor_gl.jpg'),
    texLoader.loadAsync('/assets/textures/asphalt/rough.jpg'),
  ]);
  floorDiff.colorSpace = THREE.SRGBColorSpace;
  for (const t of [floorDiff, floorNor, floorRough]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 4);
  }

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(7.5, 48),
    new THREE.MeshStandardMaterial({
      map: floorDiff,
      normalMap: floorNor,
      roughnessMap: floorRough,
      color: 0x5c6168,
      roughness: 0.88,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Load REAL Swat.glb + Sculpted Rifle + Native Mixamo Rifle Combat Animations!
  const gltfLoader = new GLTFLoader();
  const fbxLoader = new FBXLoader();

  const [swatGltf, rifleGltf, fbxFire, fbxWalk, fbxRun, fbxDeath] = await Promise.all([
    gltfLoader.loadAsync('/assets/models/Swat.glb'),
    gltfLoader.loadAsync('/assets/models/weapons/m4a1.glb'),
    fbxLoader.loadAsync('/assets/animations/rifle_fire.fbx'),
    fbxLoader.loadAsync('/assets/animations/rifle_walk.fbx'),
    fbxLoader.loadAsync('/assets/animations/rifle_run.fbx'),
    fbxLoader.loadAsync('/assets/animations/death_front.fbx'),
  ]);

  const operatorPivot = new THREE.Group();
  const operator = swatGltf.scene;
  // Native Mixamo FBX animations are already Y-up, so zero out Swat.glb's +90° X Armature tilt!
  const armature = operator.getObjectByName('Armature');
  if (armature) {
    armature.rotation.set(0, 0, 0);
  }
  operatorPivot.add(operator);

  // Collect exact bone names from Swat.glb so FBX tracks map 1:1 with ZERO twist!
  const validBoneNames = new Set<string>();
  let rightHandBone: THREE.Object3D | null = null;
  let leftHandBone: THREE.Object3D | null = null;
  let totalVerts = 0;
  let totalTris = 0;
  const origMaterials: Array<{ mat: THREE.MeshStandardMaterial; origColor: THREE.Color }> = [];

  operator.traverse((obj) => {
    if (obj.name) validBoneNames.add(obj.name);
    if (obj.name === 'mixamorig:RightHand' || obj.name === 'mixamorigRightHand') {
      rightHandBone = obj;
    }
    if (obj.name === 'mixamorig:LeftHand' || obj.name === 'mixamorigLeftHand') {
      leftHandBone = obj;
    }

    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    totalVerts += mesh.geometry.attributes.position?.count ?? 0;
    totalTris += mesh.geometry.index
      ? mesh.geometry.index.count / 3
      : (mesh.geometry.attributes.position?.count ?? 0) / 3;

    if (mesh.material instanceof THREE.MeshStandardMaterial) {
      mesh.material.roughness = Math.max(0.64, mesh.material.roughness);
      mesh.material.metalness = Math.min(0.2, mesh.material.metalness);
      mesh.material.normalScale.set(1.4, 1.4);
      origMaterials.push({ mat: mesh.material, origColor: mesh.material.color.clone() });
    }
  });

  // Two-hand anchored tactical carbine: aligns grip -> foregrip dynamically from RightHand to LeftHand!
  const rifleHolder = new THREE.Group();
  const rifle = rifleGltf.scene.clone(true);
  rifle.scale.setScalar(1.06);
  // Shift pistol grip onto local origin (0,0,0) so RightHand sits directly on the grip
  rifle.position.set(0, -0.02, -0.04);
  rifle.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material instanceof THREE.MeshStandardMaterial) {
      m.castShadow = true;
      const cloned = m.material.clone();
      cloned.color.multiplyScalar(0.68);
      cloned.roughness = 0.36;
      cloned.metalness = 0.8;
      m.material = cloned;
    }
  });
  rifleHolder.add(rifle);
  scene.add(rifleHolder);

  const rightHandWorld = new THREE.Vector3();
  const leftHandWorld = new THREE.Vector3();
  const aimDir = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();

  const updateTwoHandRifle = (): void => {
    if (!rightHandBone || !leftHandBone) return;
    operatorPivot.updateMatrixWorld(true);
    rightHandBone.getWorldPosition(rightHandWorld);
    leftHandBone.getWorldPosition(leftHandWorld);
    aimDir.subVectors(leftHandWorld, rightHandWorld);
    if (aimDir.lengthSq() < 0.0001) return;
    aimDir.normalize();

    // Place grip at RightHand, point -Z (barrel) straight through LeftHand!
    rifleHolder.position.copy(rightHandWorld).addScaledVector(aimDir, 0.04);
    rifleHolder.position.y += 0.03;
    lookTarget.copy(rifleHolder.position).sub(aimDir);
    rifleHolder.up.set(0, 1, 0);
    rifleHolder.lookAt(lookTarget);
  };

  scene.add(operatorPivot);

  // Bind native Mixamo FBX combat clips directly to Swat.glb (same skeleton, zero distortion!)
  const mixer = new THREE.AnimationMixer(operator);
  const actions = new Map<string, THREE.AnimationAction>();

  const registerFbx = (key: string, fbx: THREE.Group, loopOnce = false): void => {
    const raw = fbx.animations[0];
    if (!raw) return;
    const clip = prepareNativeMixamoClip(raw, key, validBoneNames);
    const act = mixer.clipAction(clip);
    if (loopOnce) {
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
    }
    actions.set(key, act);
  };

  registerFbx('fire', fbxFire);
  registerFbx('walk', fbxWalk);
  registerFbx('run', fbxRun);
  registerFbx('death', fbxDeath, true);

  let activeAction: THREE.AnimationAction | null = actions.get('fire') ?? null;
  if (activeAction) activeAction.play();

  // Tick once into combat stance and plant boots cleanly on y = 0 (native scale is already ~1.82m!)
  mixer.update(0.05);
  operatorPivot.updateMatrixWorld(true);
  const groundedBox = new THREE.Box3().setFromObject(operatorPivot);
  operatorPivot.position.y -= groundedBox.min.y;

  specsEl.textContent = `SWAT.GLB · ${totalVerts.toLocaleString()} VERTS · ${Math.round(totalTris).toLocaleString()} TRIS · NATIVE MIXAMO RIG`;
  statusEl.textContent = 'READY // ORBIT TO INSPECT';

  // Camera Presets
  const camPresets: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
    full: { pos: [0.65, 1.32, 2.85], target: [0, 0.96, 0] },
    bust: { pos: [0.24, 1.48, 1.08], target: [0, 1.38, 0] },
    side: { pos: [2.25, 1.24, 0.45], target: [0, 1.0, 0] },
    back: { pos: [-0.55, 1.32, -2.55], target: [0, 1.0, 0] },
  };

  let desiredCamPos: THREE.Vector3 | null = null;
  let desiredTarget: THREE.Vector3 | null = null;

  document.querySelectorAll<HTMLButtonElement>('button[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('button[data-cam]').forEach((b) => b.classList.toggle('active', b === btn));
      const p = camPresets[btn.dataset.cam ?? 'full'];
      desiredCamPos = new THREE.Vector3(...p.pos);
      desiredTarget = new THREE.Vector3(...p.target);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('button[data-anim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('button[data-anim]').forEach((b) => b.classList.toggle('active', b === btn));
      const next = actions.get(btn.dataset.anim ?? 'fire');
      if (next) {
        next.reset().play();
        if (activeAction && activeAction !== next) next.crossFadeFrom(activeAction, 0.2, true);
        activeAction = next;
      }
    });
  });

  // Tactical Shadow-Ops / Task Force / Desert camo tint presets
  const tintPresets: Record<string, number> = {
    specops: 0x9aa2a8,
    ranger: 0x9eb095,
    desert: 0xcab898,
  };

  const applyTint = (hex: number): void => {
    const tint = new THREE.Color(hex);
    for (const item of origMaterials) {
      item.mat.color.copy(item.origColor).multiply(tint);
    }
  };
  applyTint(tintPresets.specops);

  document.querySelectorAll<HTMLButtonElement>('button[data-tint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('button[data-tint]').forEach((b) => b.classList.toggle('active', b === btn));
      applyTint(tintPresets[btn.dataset.tint ?? 'specops']);
    });
  });

  let autoSpin = false;
  const spinBtn = document.getElementById('btn-spin') as HTMLButtonElement;
  spinBtn.addEventListener('click', () => {
    autoSpin = !autoSpin;
    spinBtn.textContent = `AUTO-ROTATE: ${autoSpin ? 'ON' : 'OFF'}`;
    spinBtn.classList.toggle('active', autoSpin);
  });

  let wireframe = false;
  const wireBtn = document.getElementById('btn-wire') as HTMLButtonElement;
  wireBtn.addEventListener('click', () => {
    wireframe = !wireframe;
    wireBtn.textContent = `WIREFRAME: ${wireframe ? 'ON' : 'OFF'}`;
    wireBtn.classList.toggle('active', wireframe);
    for (const item of origMaterials) {
      item.mat.wireframe = wireframe;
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

    mixer.update(dt);
    if (autoSpin) {
      operatorPivot.rotation.y += dt * 0.55;
    }
    updateTwoHandRifle();

    if (desiredCamPos && desiredTarget) {
      camera.position.lerp(desiredCamPos, Math.min(1, dt * 7));
      controls.target.lerp(desiredTarget, Math.min(1, dt * 7));
      if (camera.position.distanceTo(desiredCamPos) < 0.02) {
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

initSoldierViewer();
