import * as THREE from 'three';
import { RealAssets } from '../engine/AssetManager.ts';
import { PhysicsWorld } from '../engine/Physics.ts';
import { createMaterialLibrary, MaterialLibrary } from '../engine/ProceduralTextures.ts';
import { NavNode, SpawnPoint } from '../engine/types.ts';

export interface MinimapRect {
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
}

export interface BuiltMap {
  name: string;
  halfSize: number;
  navNodes: NavNode[];
  spawns: SpawnPoint[];
  minimapRects: MinimapRect[];
  materials: MaterialLibrary;
  updateAmbience: (dt: number) => void;
}

function createTarmacDecalMesh(): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(202, 168, 72, 0.36)';
  ctx.lineWidth = 14;
  ctx.setLineDash([28, 14]);
  ctx.beginPath();
  ctx.arc(256, 256, 215, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(218, 212, 194, 0.22)';
  ctx.beginPath();
  ctx.arc(256, 256, 178, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 190; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.18 + Math.random() * 0.45})`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 6 + Math.random() * 24, 4 + Math.random() * 16);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 16),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0.02, 0);
  return mesh;
}

function addFloodlightTower(
  scene: THREE.Scene,
  mats: MaterialLibrary,
  x: number,
  z: number,
  lookAtX: number,
  lookAtZ: number
): void {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 11.2, 8), mats.darkSteel);
  pole.position.set(x, 5.6, z);
  pole.castShadow = true;
  scene.add(pole);

  const head = new THREE.Group();
  head.position.set(x, 11.1, z);
  head.lookAt(lookAtX, 2.0, lookAtZ);

  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.34, 0.26), mats.darkSteel);
  head.add(bar);

  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff5dd });
  for (const lx of [-0.48, 0.48]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.24, 0.08), lampMat);
    lamp.position.set(lx, 0, 0.13);
    head.add(lamp);
  }
  scene.add(head);

  const glow = new THREE.PointLight(0xffddb0, 14, 24, 1.7);
  glow.position.set(x, 10.2, z);
  scene.add(glow);
}

/**
 * Builds "STRIKEHOUSE" using REAL photographic CC0 assets:
 * - Real 2K Photographic HDRI Skybox & Image-Based Lighting (belfast_sunset_puresky)
 * - Real 1K Photoscanned PBR Materials (asphalt_02, chipped_concrete, container_side, metal_grate_rusty)
 * - Real Poly Haven Photogrammetry 3D Props (concrete_road_barrier, wooden_military_crate, Barrel_01, ammo_box)
 */
export function buildStrikehouseMap(
  scene: THREE.Scene,
  physics: PhysicsWorld,
  assets: RealAssets
): BuiltMap {
  const mats = createMaterialLibrary();
  const halfSize = 28;
  const minimapRects: MinimapRect[] = [];

  // REAL 2K Photographic Skybox & IBL Environment!
  scene.background = assets.skyTexture;
  scene.environment = assets.envMap;
  scene.backgroundBlurriness = 0.04;
  scene.fog = new THREE.FogExp2(0x636b73, 0.0115);

  // Real Photoscanned 1K PBR Materials
  const realAsphalt = new THREE.MeshStandardMaterial({
    map: assets.textures.asphalt.map,
    normalMap: assets.textures.asphalt.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: assets.textures.asphalt.roughnessMap,
    roughness: 0.92,
    metalness: 0.05,
  });

  const realConcrete = new THREE.MeshStandardMaterial({
    map: assets.textures.concrete.map,
    normalMap: assets.textures.concrete.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: assets.textures.concrete.roughnessMap,
    roughness: 0.9,
    metalness: 0.04,
  });

  const makeRealContainerMat = (tintHex: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      map: assets.textures.container.map,
      normalMap: assets.textures.container.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: assets.textures.container.roughnessMap,
      color: tintHex,
      roughness: 0.72,
      metalness: 0.35,
    });

  const containerNavy = makeRealContainerMat(0x5d7a94);
  const containerRust = makeRealContainerMat(0xa6634b);
  const containerOlive = makeRealContainerMat(0x74825f);

  const realGrate = new THREE.MeshStandardMaterial({
    map: assets.textures.grate.map,
    normalMap: assets.textures.grate.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: assets.textures.grate.roughnessMap,
    roughness: 0.65,
    metalness: 0.65,
  });

  // Balanced outdoor lighting paired with real HDRI IBL
  const hemiLight = new THREE.HemisphereLight(0xcfe0f0, 0x45474a, 0.65);
  scene.add(hemiLight);

  const sun = new THREE.DirectionalLight(0xffdcb2, 1.65);
  sun.position.set(-28, 32, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.width = 2048;
  sun.shadow.mapSize.height = 2048;
  sun.shadow.camera.near = 6;
  sun.shadow.camera.far = 115;
  const d = 38;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const addStaticBox = (
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    mat: THREE.Material,
    tag = 'world',
    minimapColor?: string
  ): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    physics.addBox(cx, cy, cz, sx, sy, sz, tag);

    if (minimapColor) {
      minimapRects.push({ x: cx, z: cz, w: sx, d: sz, color: minimapColor });
    }
  };

  // Helpers to place REAL Photoscanned Poly Haven 3D Models!
  const placeRealBarrierRow = (cx: number, baseY: number, cz: number, rotY: number, addMini = true): void => {
    // 2 real photoscanned concrete_road_barrier models placed side by side (~3.1m wide)
    const dirX = Math.cos(rotY);
    const dirZ = -Math.sin(rotY);
    for (const offset of [-0.78, 0.78]) {
      const clone = assets.props.barrier.scene.clone(true);
      clone.position.set(cx + dirX * offset, baseY, cz + dirZ * offset);
      clone.rotation.y = rotY;
      clone.scale.set(1.02, 1.32, 1.05);
      scene.add(clone);
    }
    const alongZ = Math.abs(Math.sin(rotY)) > 0.7;
    const bw = alongZ ? 0.72 : 3.2;
    const bd = alongZ ? 3.2 : 0.72;
    physics.addBox(cx, baseY + 0.56, cz, bw, 1.12, bd, 'cover');
    if (addMini) {
      minimapRects.push({ x: cx, z: cz, w: bw, d: bd, color: '#848d96' });
    }
  };

  const placeRealCrateStack = (cx: number, baseY: number, cz: number, rotY: number, layers: number): void => {
    for (let l = 0; l < layers; l++) {
      const crate = assets.props.crate.scene.clone(true);
      crate.position.set(cx + (l % 2) * 0.04, baseY + l * 0.58, cz);
      crate.rotation.y = rotY + (l % 2) * 0.06;
      crate.scale.set(1.45, 1.45, 1.45);
      scene.add(crate);
    }
    // Place a real photoscanned steel ammo box on top of the stack!
    const ammo = assets.props.ammoBox.scene.clone(true);
    ammo.position.set(cx + 0.25, baseY + layers * 0.58, cz + 0.05);
    ammo.rotation.y = rotY + 0.4;
    ammo.scale.setScalar(1.3);
    scene.add(ammo);

    const h = layers * 0.58;
    const alongZ = Math.abs(Math.sin(rotY)) > 0.7;
    const bw = alongZ ? 0.95 : 1.9;
    const bd = alongZ ? 1.9 : 0.95;
    physics.addBox(cx, baseY + h / 2, cz, bw, h, bd, 'cover');
    minimapRects.push({ x: cx, z: cz, w: bw, d: bd, color: '#8f7553' });
  };

  const placeRealBarrel = (x: number, y: number, z: number, rotY: number): void => {
    const barrel = assets.props.barrel.scene.clone(true);
    barrel.position.set(x, y, z);
    barrel.rotation.y = rotY;
    barrel.scale.setScalar(1.12);
    scene.add(barrel);
  };

  // Floor: REAL photoscanned weathered tarmac + helipad markings
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(halfSize * 2, halfSize * 2), realAsphalt);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  scene.add(createTarmacDecalMesh());

  // Perimeter Compound Walls (REAL photoscanned chipped concrete!)
  const wallH = 6.2;
  addStaticBox(0, wallH / 2, -halfSize, halfSize * 2, wallH, 1.4, realConcrete, 'perimeter');
  addStaticBox(0, wallH / 2, halfSize, halfSize * 2, wallH, 1.4, realConcrete, 'perimeter');
  addStaticBox(-halfSize, wallH / 2, 0, 1.4, wallH, halfSize * 2, realConcrete, 'perimeter');
  addStaticBox(halfSize, wallH / 2, 0, 1.4, wallH, halfSize * 2, realConcrete, 'perimeter');

  // Barbed-wire security posts along compound perimeter
  const dummy = new THREE.Object3D();
  const fencePostMatrices: THREE.Matrix4[] = [];
  for (let p = -26; p <= 26; p += 4) {
    for (const [fx, fz, rot] of [
      [p, -halfSize, 0],
      [p, halfSize, Math.PI],
      [-halfSize, p, Math.PI / 2],
      [halfSize, p, -Math.PI / 2],
    ]) {
      dummy.position.set(fx, wallH + 0.55, fz);
      dummy.rotation.set(0, rot, 0.25);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fencePostMatrices.push(dummy.matrix.clone());
    }
  }
  const postInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.04, 0.045, 1.35, 6),
    mats.darkSteel,
    fencePostMatrices.length
  );
  fencePostMatrices.forEach((m, i) => postInst.setMatrixAt(i, m));
  scene.add(postInst);

  // --- CENTER KILLBOX (Steel Grate Platform + Rotating Radar + REAL Photoscanned Barriers) ---
  addStaticBox(0, 0.2, 0, 10, 0.4, 10, realGrate, 'platform', 'rgba(130,145,160,0.34)');
  addStaticBox(0, 2.25, 0, 2.5, 4.1, 2.5, realConcrete, 'cover', '#5b636b');
  addStaticBox(0, 4.42, 0, 2.85, 0.24, 2.85, mats.hazardTrim, 'decor');

  const radarSpinner = new THREE.Group();
  radarSpinner.position.set(0, 5.15, 0);
  radarSpinner.add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, 1.3, 12), mats.darkSteel));
  const dishBar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.58, 0.2), realGrate);
  dishBar.position.y = 0.78;
  dishBar.castShadow = true;
  radarSpinner.add(dishBar);
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 })
  );
  beacon.position.set(0, 1.24, 0);
  radarSpinner.add(beacon);
  scene.add(radarSpinner);

  // REAL Photoscanned Concrete Road Barriers around the Center Killbox!
  placeRealBarrierRow(-4.4, 0.4, -2.5, Math.PI / 2, true);
  placeRealBarrierRow(4.4, 0.4, 2.5, Math.PI / 2, true);
  placeRealBarrierRow(2.5, 0.4, -4.4, 0, true);
  placeRealBarrierRow(-2.5, 0.4, 4.4, 0, true);

  // --- WEST LANE: REAL CORRUGATED SHIPPING CONTAINERS + PHOTOGRAMMETRY CRATES & BARRELS ---
  addStaticBox(-16.5, 1.55, -8.5, 3.2, 3.1, 8.2, containerNavy, 'cover', '#3b5870');
  addStaticBox(-16.5, 1.55, 8.5, 3.2, 3.1, 8.2, containerRust, 'cover', '#7d4431');
  addStaticBox(-22.5, 1.55, 0, 3.2, 3.1, 7.6, containerOlive, 'cover', '#525c42');

  placeRealCrateStack(-11.5, 0, 0.4, Math.PI / 2, 2);
  placeRealCrateStack(-11.5, 0, -1.8, 0.12, 2);

  placeRealBarrel(-14.2, 0, -4.2, 0.4);
  placeRealBarrel(-14.4, 0, -3.3, 1.9);
  placeRealBarrel(-14.3, 0, 4.0, 0.8);
  placeRealBarrel(-20.4, 0, -4.4, 2.5);

  // --- EAST LANE: CONCRETE BUNKER & ELEVATED OVERLOOK ---
  addStaticBox(18.5, 1.0, 0, 5.2, 2.0, 11.0, realConcrete, 'platform', '#606870');
  placeRealBarrierRow(16.15, 2.0, -2.8, Math.PI / 2, false);
  placeRealBarrierRow(16.15, 2.0, 2.8, Math.PI / 2, false);

  const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.2, 11.6), realGrate);
  canopyRoof.position.set(18.5, 5.2, 0);
  canopyRoof.castShadow = true;
  scene.add(canopyRoof);

  const camoDrape = new THREE.Mesh(new THREE.PlaneGeometry(11.4, 1.15), mats.camoNet);
  camoDrape.position.set(15.75, 4.6, 0);
  camoDrape.rotation.y = -Math.PI / 2;
  scene.add(camoDrape);

  for (const [px, pz] of [
    [16.1, -5.2],
    [16.1, 5.2],
    [20.9, -5.2],
    [20.9, 5.2],
  ]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.2, 0.22), mats.darkSteel);
    pillar.position.set(px, 3.6, pz);
    pillar.castShadow = true;
    scene.add(pillar);
  }

  for (let s = 0; s < 5; s++) {
    const h = (s + 1) * 0.4;
    addStaticBox(18.5, h / 2, -10.0 + s * 1.0, 3.8, h, 1.0, realGrate, 'stairs');
    addStaticBox(18.5, h / 2, 10.0 - s * 1.0, 3.8, h, 1.0, realGrate, 'stairs');
  }

  addStaticBox(11.5, 1.65, -7.5, 1.0, 3.3, 5.4, realConcrete, 'cover', '#6c747c');
  addStaticBox(11.5, 1.65, 7.5, 1.0, 3.3, 5.4, realConcrete, 'cover', '#6c747c');
  placeRealCrateStack(11.5, 0, 0, Math.PI / 2, 2);
  placeRealBarrel(12.7, 0, 1.6, 1.1);
  placeRealBarrel(12.7, 0, -1.6, 2.7);

  // --- NORTH & SOUTH SPAWN COMPOUNDS ---
  addStaticBox(-5.5, 1.7, -18.5, 7.5, 3.4, 1.1, realConcrete, 'cover', '#6c747c');
  addStaticBox(6.5, 1.7, -18.5, 6.0, 3.4, 1.1, realConcrete, 'cover', '#6c747c');
  placeRealCrateStack(0, 0, -13.5, 0, 3);
  placeRealBarrierRow(-16.5, 0, -20.5, 0, true);
  placeRealBarrel(9.4, 0, -17.5, 0.6);

  addStaticBox(5.5, 1.7, 18.5, 7.5, 3.4, 1.1, realConcrete, 'cover', '#6c747c');
  addStaticBox(-6.5, 1.7, 18.5, 6.0, 3.4, 1.1, realConcrete, 'cover', '#6c747c');
  placeRealCrateStack(0, 0, 13.5, 0, 3);
  placeRealBarrierRow(16.5, 0, 20.5, 0, true);
  placeRealBarrel(-9.4, 0, 17.5, 2.2);

  // Corner floodlight towers
  addFloodlightTower(scene, mats, -25.5, -25.5, 0, 0);
  addFloodlightTower(scene, mats, 25.5, -25.5, 0, 0);
  addFloodlightTower(scene, mats, -25.5, 25.5, 0, 0);
  addFloodlightTower(scene, mats, 25.5, 25.5, 0, 0);

  // Drifting warm combat dust particles
  const dustCount = 160;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 52;
    dustPositions[i * 3 + 1] = 0.6 + Math.random() * 8.5;
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 52;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustCloud = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({
      color: 0xffe2be,
      size: 0.065,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    })
  );
  scene.add(dustCloud);

  // --- TACTICAL NAVGRAPH ---
  const rawNodes: Array<[number, number, number, boolean]> = [
    [-20, 0, -24, true],
    [-8, 0, -23, true],
    [0, 0, -22, false],
    [9, 0, -23, true],
    [21, 0, -22, true],
    [-21, 0, -14, false],
    [-11, 0, -14, true],
    [0, 0, -10.5, true],
    [7, 0, -14, false],
    [18.5, 0, -14, false],
    [-25.5, 0, -6, true],
    [-25.5, 0, 6, true],
    [-12, 0, -7, true],
    [-12, 0, 7, true],
    [-17, 0, 0, true],
    [-7.5, 0, -5, true],
    [7.5, 0, -5, true],
    [-7.5, 0, 5, true],
    [7.5, 0, 5, true],
    [-3.5, 0.4, 0, true],
    [3.5, 0.4, 0, true],
    [14.5, 0, -7, false],
    [14.5, 0, 7, false],
    [18.5, 2.0, -3.5, true],
    [18.5, 2.0, 3.5, true],
    [24.5, 0, 0, false],
    [-21, 0, 14, false],
    [-7, 0, 14, false],
    [0, 0, 10.5, true],
    [11, 0, 14, true],
    [18.5, 0, 14, false],
    [-21, 0, 22, true],
    [-9, 0, 23, true],
    [0, 0, 22, false],
    [8, 0, 23, true],
    [20, 0, 24, true],
  ];

  const navNodes: NavNode[] = rawNodes.map(([x, y, z, isCover], id) => ({
    id,
    x,
    y,
    z,
    neighbors: [],
    isCover,
  }));

  for (let i = 0; i < navNodes.length; i++) {
    for (let j = i + 1; j < navNodes.length; j++) {
      const a = navNodes[i];
      const b = navNodes[j];
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      const heightDiff = Math.abs(a.y - b.y);
      if (dist > 14.5 || heightDiff > 2.2) continue;

      const from = new THREE.Vector3(a.x, a.y + 1.05, a.z);
      const to = new THREE.Vector3(b.x, b.y + 1.05, b.z);
      if (physics.hasLineOfSight(from, to)) {
        a.neighbors.push(j);
        b.neighbors.push(i);
      }
    }
  }

  const linkByCoord = (x1: number, z1: number, x2: number, z2: number): void => {
    const n1 = navNodes.find((n) => Math.abs(n.x - x1) < 1 && Math.abs(n.z - z1) < 1);
    const n2 = navNodes.find((n) => Math.abs(n.x - x2) < 1 && Math.abs(n.z - z2) < 1);
    if (n1 && n2) {
      if (!n1.neighbors.includes(n2.id)) n1.neighbors.push(n2.id);
      if (!n2.neighbors.includes(n1.id)) n2.neighbors.push(n1.id);
    }
  };
  linkByCoord(18.5, -14, 18.5, -3.5);
  linkByCoord(18.5, 14, 18.5, 3.5);
  linkByCoord(18.5, -3.5, 18.5, 3.5);

  const spawns: SpawnPoint[] = [
    { x: 0, y: 0, z: -24, yaw: Math.PI, team: 'ally' },
    { x: -10, y: 0, z: -24, yaw: Math.PI, team: 'ally' },
    { x: 12, y: 0, z: -24, yaw: Math.PI, team: 'ally' },
    { x: -23, y: 0, z: -24, yaw: Math.PI * 0.85, team: 'ally' },

    { x: 0, y: 0, z: 24, yaw: 0, team: 'enemy' },
    { x: -12, y: 0, z: 24, yaw: 0, team: 'enemy' },
    { x: 10, y: 0, z: 24, yaw: 0, team: 'enemy' },
    { x: 23, y: 0, z: 24, yaw: -Math.PI * 0.15, team: 'enemy' },

    { x: -25, y: 0, z: -12, yaw: -Math.PI / 2, team: 'neutral' },
    { x: -25, y: 0, z: 12, yaw: -Math.PI / 2, team: 'neutral' },
    { x: 24.5, y: 0, z: -12, yaw: Math.PI / 2, team: 'neutral' },
    { x: 24.5, y: 0, z: 12, yaw: Math.PI / 2, team: 'neutral' },
  ];

  let beaconClock = 0;
  const updateAmbience = (dt: number): void => {
    radarSpinner.rotation.y += dt * 0.9;
    dustCloud.rotation.y += dt * 0.014;
    beaconClock += dt;
    beacon.visible = Math.sin(beaconClock * 4.2) > -0.25;
  };

  return {
    name: 'STRIKEHOUSE',
    halfSize,
    navNodes,
    spawns,
    minimapRects,
    materials: mats,
    updateAmbience,
  };
}
