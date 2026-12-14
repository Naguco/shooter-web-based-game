import * as THREE from 'three';

function createCanvas(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    draw(ctx, width, height);
  }
  return canvas;
}

function canvasToTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

/**
 * Computes a real tangent-space Normal Map from a grayscale height canvas using a Sobel kernel.
 * Gives flat WebGL surfaces crisp directional relief without adding extra triangles.
 */
function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return src[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return canvasToTexture(outCanvas, repeatX, repeatY, false);
}

export interface MaterialLibrary {
  asphalt: THREE.MeshStandardMaterial;
  concreteWall: THREE.MeshStandardMaterial;
  concreteBarrier: THREE.MeshStandardMaterial;
  shippingContainerBlue: THREE.MeshStandardMaterial;
  shippingContainerRust: THREE.MeshStandardMaterial;
  shippingContainerOlive: THREE.MeshStandardMaterial;
  woodCrate: THREE.MeshStandardMaterial;
  steelGrate: THREE.MeshStandardMaterial;
  hazardTrim: THREE.MeshStandardMaterial;
  sandbag: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  humveeArmor: THREE.MeshStandardMaterial;
  barrelRed: THREE.MeshStandardMaterial;
  barrelOlive: THREE.MeshStandardMaterial;
  tireRubber: THREE.MeshStandardMaterial;
  rubbleConcrete: THREE.MeshStandardMaterial;
  gunMetal: THREE.MeshStandardMaterial;
  gunPolymer: THREE.MeshStandardMaterial;
  gunTan: THREE.MeshStandardMaterial;
  camoNet: THREE.MeshStandardMaterial;
}

/**
 * Gritty MW3 (Dome / Hardhat) & Ghosts (Strikezone) atmospheric war-torn sky dome:
 * smoky horizon haze, layered storm overcast clouds, muted amber sun break.
 */
export function createMilitarySkyDome(): THREE.Mesh {
  const skyCanvas = createCanvas(1024, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#131b24');
    grad.addColorStop(0.24, '#24313d');
    grad.addColorStop(0.42, '#4c5b66');
    grad.addColorStop(0.51, '#9b8a74');
    grad.addColorStop(0.57, '#645c53');
    grad.addColorStop(1.0, '#1e2124');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Muted sun break through smoke & overcast
    const sunGrad = ctx.createRadialGradient(w * 0.22, h * 0.46, 4, w * 0.22, h * 0.46, 190);
    sunGrad.addColorStop(0, 'rgba(255, 234, 195, 0.85)');
    sunGrad.addColorStop(0.22, 'rgba(232, 186, 130, 0.38)');
    sunGrad.addColorStop(0.55, 'rgba(160, 130, 102, 0.12)');
    sunGrad.addColorStop(1, 'rgba(90, 82, 74, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, w, h);

    // Heavy layered industrial storm clouds & distant battle smoke plumes
    for (let i = 0; i < 120; i++) {
      const cx = Math.random() * w;
      const cy = h * 0.08 + Math.random() * h * 0.4;
      const rw = 55 + Math.random() * 210;
      const rh = 8 + Math.random() * 26;
      const nearHorizon = cy > h * 0.38;
      const base = nearHorizon ? 145 : 85;
      const alpha = 0.09 + Math.random() * 0.16;

      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rw);
      cg.addColorStop(0, `rgba(${base + 22}, ${base + 18}, ${base + 12}, ${alpha})`);
      cg.addColorStop(1, 'rgba(30, 36, 42, 0)');
      ctx.save();
      ctx.scale(1, rh / rw);
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(cx, cy * (rw / rh), rw, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Rising distant smoke columns along horizon
    for (let s = 0; s < 5; s++) {
      const sx = w * (0.12 + s * 0.21);
      const sg = ctx.createLinearGradient(sx, h * 0.54, sx + 35, h * 0.26);
      sg.addColorStop(0, 'rgba(28, 30, 32, 0.48)');
      sg.addColorStop(1, 'rgba(40, 44, 48, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(sx - 18, h * 0.56);
      ctx.lineTo(sx + 26, h * 0.56);
      ctx.lineTo(sx + 68, h * 0.26);
      ctx.lineTo(sx - 10, h * 0.26);
      ctx.closePath();
      ctx.fill();
    }
  });

  const skyGeo = new THREE.SphereGeometry(148, 32, 20);
  const skyMat = new THREE.MeshBasicMaterial({
    map: canvasToTexture(skyCanvas, 1, 1, true),
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  return new THREE.Mesh(skyGeo, skyMat);
}

export function buildEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(createMilitarySkyDome());

  const sunLight = new THREE.DirectionalLight(0xffdfb0, 2.2);
  sunLight.position.set(-22, 28, 18);
  envScene.add(sunLight);

  const envRT = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return envRT.texture;
}

export function createMaterialLibrary(): MaterialLibrary {
  // 1. Gritty Cracked Military Tarmac + Normal Map
  const asphaltHeight = createCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 6500; i++) {
      const v = 90 + Math.floor(Math.random() * 80);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    // Cracks
    ctx.strokeStyle = '#202020';
    ctx.lineWidth = 1.5;
    for (let c = 0; c < 6; c++) {
      let cx = Math.random() * w;
      let cy = Math.random() * h;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let step = 0; step < 8; step++) {
        cx += (Math.random() - 0.5) * 36;
        cy += (Math.random() - 0.5) * 36;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
  });

  const asphaltColor = createCanvas(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#2e3236';
    ctx.fillRect(0, 0, w, h);

    // Oil stains, tire tracks, dusty patches
    for (let i = 0; i < 55; i++) {
      const px = Math.random() * w;
      const py = Math.random() * h;
      const r = 18 + Math.random() * 64;
      const g = ctx.createRadialGradient(px, py, 2, px, py, r);
      const isDust = Math.random() < 0.45;
      g.addColorStop(0, isDust ? 'rgba(92,86,76,0.22)' : 'rgba(16,18,21,0.34)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - r, py - r, r * 2, r * 2);
    }

    for (let i = 0; i < 12000; i++) {
      const shade = 34 + Math.floor(Math.random() * 34);
      ctx.fillStyle = `rgb(${shade},${shade + 1},${shade + 2})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }

    // Subtle expansion joints
    ctx.strokeStyle = 'rgba(14,16,18,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  });

  // 2. Weathered Reinforced Military Concrete + Real Normal Map
  const concreteHeight = createCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#848484';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i++) {
      const v = 104 + Math.floor(Math.random() * 52);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 3, 2);
    }
    ctx.strokeStyle = '#383838';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();
  });

  const concreteColor = createCanvas(512, 512, (ctx, w, h) => {
    const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
    baseGrad.addColorStop(0, '#6d7276');
    baseGrad.addColorStop(0.68, '#5f6468');
    baseGrad.addColorStop(0.92, '#474a4d');
    baseGrad.addColorStop(1, '#313437');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 8500; i++) {
      const shade = 74 + Math.floor(Math.random() * 44);
      ctx.fillStyle = `rgba(${shade},${shade + 1},${shade},0.55)`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 3, 2);
    }

    // Rainwater streaks & grime drips from top edge
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = 'rgba(24,26,28,0.16)';
      ctx.fillRect(Math.random() * w, 0, 2 + Math.random() * 6, 40 + Math.random() * 280);
    }

    // Bullet pockmarks & chipped edges
    for (let i = 0; i < 18; i++) {
      const bx = Math.random() * w;
      const by = Math.random() * h;
      ctx.fillStyle = 'rgba(22,24,26,0.65)';
      ctx.beginPath();
      ctx.arc(bx, by, 3 + Math.random() * 4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(24,26,30,0.58)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();

    ctx.fillStyle = 'rgba(20,22,24,0.72)';
    for (const x of [64, 192, 320, 448]) {
      for (const y of [64, 192, 320, 448]) {
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  // 3. Corrugated Shipping Container + True Normal Map
  const containerHeight = createCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#404040';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 24) {
      const g = ctx.createLinearGradient(x, 0, x + 24, 0);
      g.addColorStop(0, '#303030');
      g.addColorStop(0.25, '#e8e8e8');
      g.addColorStop(0.65, '#e8e8e8');
      g.addColorStop(1, '#303030');
      ctx.fillStyle = g;
      ctx.fillRect(x, 12, 24, h - 24);
    }
    ctx.fillStyle = '#d0d0d0';
    ctx.fillRect(0, 0, w, 12);
    ctx.fillRect(0, h - 12, w, 12);
  });
  const containerNormal = heightCanvasToNormalTexture(containerHeight, 3.2, 1, 1);

  const makeContainerMat = (
    baseHex: string,
    darkHex: string,
    stencil: string
  ): THREE.MeshStandardMaterial => {
    const col = createCanvas(512, 512, (ctx, w, h) => {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 48) {
        ctx.fillStyle = darkHex;
        ctx.fillRect(x, 0, 16, h);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(x + 16, 0, 6, h);
      }
      // Heavy rust & battle weathering
      for (let i = 0; i < 950; i++) {
        ctx.fillStyle = Math.random() < 0.42 ? 'rgba(110,50,22,0.16)' : 'rgba(14,16,18,0.12)';
        ctx.fillRect(Math.random() * w, Math.random() * h, 4 + Math.random() * 6, 16 + Math.random() * 34);
      }
      ctx.fillStyle = darkHex;
      ctx.fillRect(0, 0, w, 24);
      ctx.fillRect(0, h - 24, w, 24);
      ctx.strokeStyle = 'rgba(10,12,14,0.75)';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, w - 10, h - 10);

      ctx.fillStyle = 'rgba(225,222,208,0.48)';
      ctx.font = 'bold 42px monospace';
      ctx.fillText(stencil, 38, 108);
      ctx.fillRect(38, 124, 128, 6);
    });
    return new THREE.MeshStandardMaterial({
      map: canvasToTexture(col, 1, 1, true),
      normalMap: containerNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: 0.62,
      metalness: 0.42,
    });
  };

  // 4. Brushed Scratched Gunmetal Texture for Weapons
  const gunmetalCanvas = createCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#25292e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) {
      const shade = 28 + Math.floor(Math.random() * 28);
      ctx.fillStyle = `rgba(${shade},${shade + 2},${shade + 4},0.55)`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 14 + Math.random() * 24, 1);
    }
    // Subtle metallic edge wear scratches
    for (let i = 0; i < 50; i++) {
      ctx.fillStyle = 'rgba(165,172,180,0.14)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 8 + Math.random() * 18, 1);
    }
  });
  const gunmetalTex = canvasToTexture(gunmetalCanvas, 1, 1, true);
  const gunmetalNorm = heightCanvasToNormalTexture(gunmetalCanvas, 1.4, 1, 1);

  // 5. Wood Ordnance Crate
  const crateCanvas = createCanvas(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#6c583f';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 64) {
      ctx.fillStyle = y % 128 === 0 ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.04)';
      ctx.fillRect(0, y, w, 62);
      ctx.fillStyle = 'rgba(26,18,10,0.55)';
      ctx.fillRect(0, y + 62, w, 2);
    }
    ctx.strokeStyle = '#423320';
    ctx.lineWidth = 28;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(28, 28);
    ctx.lineTo(w - 28, h - 28);
    ctx.moveTo(w - 28, 28);
    ctx.lineTo(28, h - 28);
    ctx.stroke();

    ctx.fillStyle = 'rgba(225, 198, 128, 0.5)';
    ctx.font = 'bold 34px monospace';
    ctx.fillText('6.8MM', 64, 248);
    ctx.fillText('NATO', 64, 288);
  });

  // 6. Industrial Steel Grate
  const steelCanvas = createCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#3c434b';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#1d2227';
    ctx.lineWidth = 4;
    for (let i = 0; i < w; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }
  });

  // 7. Hazard Trim
  const hazardCanvas = createCanvas(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ba8b26';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1d2024';
    for (let i = -h; i < w + h; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 16, 0);
      ctx.lineTo(i - h + 16, h);
      ctx.lineTo(i - h, h);
      ctx.closePath();
      ctx.fill();
    }
  });

  // 8. Woven Sandbag Burlap
  const sandbagCanvas = createCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8b7b5f';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4200; i++) {
      const dark = Math.random() < 0.5;
      ctx.fillStyle = dark ? 'rgba(35,28,18,0.16)' : 'rgba(220,206,175,0.1)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 3, 1);
    }
  });

  // 9. Camo Netting Texture
  const camoNetCanvas = createCanvas(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const palette = ['#444c38', '#565c44', '#383d2e', '#69624c'];
    for (let i = 0; i < 480; i++) {
      ctx.fillStyle = palette[i % palette.length];
      ctx.fillRect(Math.random() * w, Math.random() * h, 10 + Math.random() * 18, 6 + Math.random() * 14);
    }
  });

  const concreteNormal = heightCanvasToNormalTexture(concreteHeight, 2.2, 2, 2);

  return {
    asphalt: new THREE.MeshStandardMaterial({
      map: canvasToTexture(asphaltColor, 14, 14, true),
      normalMap: heightCanvasToNormalTexture(asphaltHeight, 2.0, 14, 14),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.9,
      metalness: 0.06,
    }),
    concreteWall: new THREE.MeshStandardMaterial({
      map: canvasToTexture(concreteColor, 2, 2, true),
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.88,
      metalness: 0.05,
    }),
    concreteBarrier: new THREE.MeshStandardMaterial({
      map: canvasToTexture(concreteColor, 1, 1, true),
      normalMap: concreteNormal,
      color: 0xb7bbc0,
      roughness: 0.9,
      metalness: 0.04,
    }),
    shippingContainerBlue: makeContainerMat('#293d4f', '#1a2835', 'TF-141'),
    shippingContainerRust: makeContainerMat('#693526', '#4a2419', 'SEC-04'),
    shippingContainerOlive: makeContainerMat('#414a35', '#2d3424', 'USMC-7'),
    woodCrate: new THREE.MeshStandardMaterial({
      map: canvasToTexture(crateCanvas, 1, 1, true),
      roughness: 0.86,
      metalness: 0.05,
    }),
    steelGrate: new THREE.MeshStandardMaterial({
      map: canvasToTexture(steelCanvas, 4, 4, true),
      normalMap: heightCanvasToNormalTexture(steelCanvas, 2.5, 4, 4),
      roughness: 0.45,
      metalness: 0.72,
    }),
    hazardTrim: new THREE.MeshStandardMaterial({
      map: canvasToTexture(hazardCanvas, 3, 1, true),
      roughness: 0.74,
      metalness: 0.14,
    }),
    sandbag: new THREE.MeshStandardMaterial({
      map: canvasToTexture(sandbagCanvas, 2, 1, true),
      normalMap: heightCanvasToNormalTexture(sandbagCanvas, 1.8, 2, 1),
      roughness: 0.95,
      metalness: 0.02,
    }),
    darkSteel: new THREE.MeshStandardMaterial({
      map: gunmetalTex,
      normalMap: gunmetalNorm,
      color: 0x30363d,
      roughness: 0.42,
      metalness: 0.82,
    }),
    humveeArmor: new THREE.MeshStandardMaterial({
      map: gunmetalTex,
      color: 0x8a7e64,
      roughness: 0.68,
      metalness: 0.24,
    }),
    barrelRed: new THREE.MeshStandardMaterial({
      map: gunmetalTex,
      color: 0x8c2e26,
      roughness: 0.56,
      metalness: 0.45,
    }),
    barrelOlive: new THREE.MeshStandardMaterial({
      map: gunmetalTex,
      color: 0x454f37,
      roughness: 0.62,
      metalness: 0.38,
    }),
    tireRubber: new THREE.MeshStandardMaterial({
      color: 0x191b1d,
      roughness: 0.94,
      metalness: 0.05,
    }),
    rubbleConcrete: new THREE.MeshStandardMaterial({
      color: 0x676b6e,
      roughness: 0.95,
      metalness: 0.04,
    }),
    gunMetal: new THREE.MeshStandardMaterial({
      map: gunmetalTex,
      normalMap: gunmetalNorm,
      color: 0x262b31,
      roughness: 0.36,
      metalness: 0.86,
    }),
    gunPolymer: new THREE.MeshStandardMaterial({
      color: 0x1b1e22,
      roughness: 0.78,
      metalness: 0.14,
    }),
    gunTan: new THREE.MeshStandardMaterial({
      map: gunmetalTex,
      color: 0x9b8b6d,
      roughness: 0.68,
      metalness: 0.16,
    }),
    camoNet: new THREE.MeshStandardMaterial({
      map: canvasToTexture(camoNetCanvas, 3, 2, true),
      transparent: true,
      alphaTest: 0.25,
      side: THREE.DoubleSide,
      roughness: 0.92,
    }),
  };
}
