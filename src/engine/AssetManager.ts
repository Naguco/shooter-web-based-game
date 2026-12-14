import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface LoadedPBRSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface RealAssets {
  envMap: THREE.Texture;
  skyTexture: THREE.Texture;
  textures: {
    asphalt: LoadedPBRSet;
    concrete: LoadedPBRSet;
    container: LoadedPBRSet;
    grate: LoadedPBRSet;
  };
  soldierGltf: GLTF;
  weapons: {
    m4a1: GLTF;
    mp5: GLTF;
    awp: GLTF;
    ak47: GLTF;
  };
  props: {
    barrier: GLTF;
    barrel: GLTF;
    crate: GLTF;
    ammoBox: GLTF;
  };
}

function configureTexture(
  tex: THREE.Texture,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

function loadPBRSet(
  loader: THREE.TextureLoader,
  basePath: string,
  repeatX: number,
  repeatY: number
): Promise<LoadedPBRSet> {
  return Promise.all([
    loader.loadAsync(`${basePath}/diff.jpg`),
    loader.loadAsync(`${basePath}/nor_gl.jpg`),
    loader.loadAsync(`${basePath}/rough.jpg`),
  ]).then(([diff, nor, rough]) => ({
    map: configureTexture(diff, repeatX, repeatY, true),
    normalMap: configureTexture(nor, repeatX, repeatY, false),
    roughnessMap: configureTexture(rough, repeatX, repeatY, false),
  }));
}

function enableShadowsOnGltf(gltf: GLTF): GLTF {
  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  return gltf;
}

/**
 * Loads all real photoscanned PBR textures, 2K HDRI skybox, skeletal Soldier.glb,
 * sculpted GLB weapons, and Poly Haven photogrammetry props before deploying into the scene.
 */
export async function loadAllRealAssets(
  renderer: THREE.WebGLRenderer,
  onProgress?: (pct: number, label: string) => void
): Promise<RealAssets> {
  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();
  const rgbeLoader = new RGBELoader();

  const totalSteps = 14;
  let completed = 0;

  const track = <T>(promise: Promise<T>, label: string): Promise<T> =>
    promise.then((res) => {
      completed += 1;
      onProgress?.(Math.round((completed / totalSteps) * 100), label);
      return res;
    });

  const [
    hdrTex,
    asphalt,
    concrete,
    container,
    grate,
    soldierGltf,
    m4a1,
    mp5,
    awp,
    ak47,
    barrier,
    barrel,
    crate,
    ammoBox,
  ] = await Promise.all([
    track(rgbeLoader.loadAsync('/assets/hdri/sky_2k.hdr'), '2K HDRI Skybox & IBL'),
    track(loadPBRSet(texLoader, '/assets/textures/asphalt', 16, 16), 'Photoscanned Asphalt PBR'),
    track(loadPBRSet(texLoader, '/assets/textures/concrete', 3, 2), 'Photoscanned Concrete PBR'),
    track(loadPBRSet(texLoader, '/assets/textures/container', 2, 1), 'Shipping Container PBR'),
    track(loadPBRSet(texLoader, '/assets/textures/grate', 4, 4), 'Industrial Steel Grate PBR'),
    track(gltfLoader.loadAsync('/assets/models/Soldier.glb').then(enableShadowsOnGltf), 'Skeletal Military Operators'),
    track(gltfLoader.loadAsync('/assets/models/weapons/m4a1.glb'), 'Carbine Weapon Mesh'),
    track(gltfLoader.loadAsync('/assets/models/weapons/mp5.glb'), 'SMG Weapon Mesh'),
    track(gltfLoader.loadAsync('/assets/models/weapons/awp.glb'), 'MSR Sniper Mesh'),
    track(gltfLoader.loadAsync('/assets/models/weapons/ak47.glb'), 'Heavy Rifle Mesh'),
    track(
      gltfLoader.loadAsync('/assets/models/props/concrete_road_barrier/concrete_road_barrier.gltf').then(enableShadowsOnGltf),
      'Photoscanned Concrete Barriers'
    ),
    track(
      gltfLoader.loadAsync('/assets/models/props/Barrel_01/Barrel_01.gltf').then(enableShadowsOnGltf),
      'Photoscanned Hazard Barrels'
    ),
    track(
      gltfLoader.loadAsync('/assets/models/props/wooden_military_crate/wooden_military_crate.gltf').then(enableShadowsOnGltf),
      'Photoscanned Military Crates'
    ),
    track(
      gltfLoader.loadAsync('/assets/models/props/ammo_box/ammo_box.gltf').then(enableShadowsOnGltf),
      'Photoscanned Ammo Boxes'
    ),
  ]);

  hdrTex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(hdrTex);
  pmrem.dispose();

  return {
    envMap: envRT.texture,
    skyTexture: hdrTex,
    textures: { asphalt, concrete, container, grate },
    soldierGltf,
    weapons: { m4a1, mp5, awp, ak47 },
    props: { barrier, barrel, crate, ammoBox },
  };
}
