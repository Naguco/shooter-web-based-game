import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Single-pass MW3 / Ghosts Filmic Military Color Grading Shader:
 * - Subtle S-curve contrast & desaturated war-torn military palette
 * - Cool slate shadows + dusty olive/amber midtones
 * - Ultra-subtle cinematic vignette & micro-grain (eliminates flat plastic WebGL look)
 */
const MilitaryGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Subtle military desaturation (MW3/Ghosts gritty realism)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 0.86);

      // Split-tone grade: cool steel shadows, warm dusty highlights
      vec3 shadowTint = vec3(0.95, 0.99, 1.04);
      vec3 highlightTint = vec3(1.04, 1.01, 0.96);
      col *= mix(shadowTint, highlightTint, smoothstep(0.18, 0.78, luma));

      // Gentle filmic contrast punch (preserves shadow detail!)
      col = (col - 0.5) * 1.04 + 0.5;
      col = max(col, 0.0);

      // Subtle optical lens vignette
      vec2 centered = vUv - 0.5;
      float vig = 1.0 - dot(centered, centered) * 0.28;
      col *= vig;

      // Ultra-fine dynamic film grain
      float grain = (rand(vUv + fract(uTime)) - 0.5) * 0.014;
      col += grain;

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};

export interface PostFXPipeline {
  composer: EffectComposer;
  resize: (w: number, h: number) => void;
  render: (timeSec: number) => void;
}

export function createPostFX(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera
): PostFXPipeline {
  const width = window.innerWidth;
  const height = window.innerHeight;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  // Lightweight high-threshold bloom: only muzzle flashes, red-dots, beacons & floodlights bloom
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.floor(width * 0.5), Math.floor(height * 0.5)),
    0.2,
    0.32,
    0.96
  );
  composer.addPass(bloomPass);

  // Critical: ACESFilmicToneMapping + linear-to-sRGB output conversion!
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const gradePass = new ShaderPass(MilitaryGradeShader);
  composer.addPass(gradePass);

  return {
    composer,
    resize: (w: number, h: number): void => {
      composer.setSize(w, h);
      bloomPass.setSize(Math.floor(w * 0.5), Math.floor(h * 0.5));
    },
    render: (timeSec: number): void => {
      gradePass.uniforms.uTime.value = timeSec;
      composer.render();
    },
  };
}
