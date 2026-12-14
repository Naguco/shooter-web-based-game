import * as THREE from 'three';
import { loadAllRealAssets } from './engine/AssetManager.ts';
import { AudioEngine } from './engine/AudioEngine.ts';
import { InputManager } from './engine/InputManager.ts';
import { createPostFX } from './engine/PostFX.ts';
import { ControlSettings, MatchConfig } from './engine/types.ts';
import { GameManager } from './game/GameManager.ts';
import { getWeaponById } from './game/weapons.ts';
import { HudManager } from './ui/HudManager.ts';
import './style.css';

const DEFAULT_SETTINGS: ControlSettings = {
  sensitivity: 6,
  adsMultiplier: 0.65,
  deadzone: 0.12,
  responseCurve: 'dynamic',
  aimAssistStrength: 1.0,
  aimAssistSnapAndRotation: true,
  invertY: false,
};

async function bootstrap(): Promise<void> {
  const loadingOverlay = document.getElementById('loading-overlay') as HTMLDivElement;
  const loadingFill = document.getElementById('loading-bar-fill') as HTMLDivElement;
  const loadingStatus = document.getElementById('loading-status') as HTMLDivElement;

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.86;

  const assets = await loadAllRealAssets(renderer, (pct, label) => {
    loadingFill.style.width = `${pct}%`;
    loadingStatus.textContent = `${pct}% // ${label.toUpperCase()}`;
  });
  loadingOverlay.classList.add('hidden');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.04, 220);
  scene.add(camera);

  const postFx = createPostFX(renderer, scene, camera);

  const audio = new AudioEngine();
  const inputManager = new InputManager(canvas);
  let settings: ControlSettings = { ...DEFAULT_SETTINGS };

  let hud: HudManager;

  const game = new GameManager(scene, camera, audio, inputManager, assets, {
    onHitmarker: (isKill, isHeadshot) => hud.triggerHitmarker(isKill, isHeadshot),
    onXpPopup: (label, amount) => hud.triggerXpPopup(label, amount),
    onStreakBanner: (title, sub) => hud.triggerStreakBanner(title, sub),
    onDamageDirection: (angle) => hud.triggerDamageDirection(angle),
    onKillFeed: (entries) => hud.renderKillFeed(entries),
    onMatchOver: (victory, kills, deaths, streak) => hud.showMatchOver(victory, kills, deaths, streak),
  });

  const deployMatch = (config: MatchConfig): void => {
    audio.unlock();
    game.startMatch(config);
    hud.hideMenu();
    if (!inputManager.isPointerLocked()) {
      inputManager.requestPointerLock();
    }
  };

  const resumeMatch = (): void => {
    audio.unlock();
    game.paused = false;
    hud.hideMenu();
    if (!inputManager.isPointerLocked()) {
      inputManager.requestPointerLock();
    }
  };

  hud = new HudManager(
    {
      onDeploy: deployMatch,
      onResume: resumeMatch,
      onSettingsChange: (next) => {
        settings = next;
      },
      onUploadWeaponAudio: async (weaponId, file) => {
        const ok = await audio.loadCustomWeaponFile(weaponId, file);
        if (ok) {
          audio.playGunshot(getWeaponById(weaponId), 0);
        }
        return ok;
      },
      onTestWeaponAudio: (weaponId) => {
        audio.unlock();
        audio.playGunshot(getWeaponById(weaponId), 0);
      },
      hasCustomWeaponAudio: (weaponId) => audio.hasCustomSound(weaponId),
    },
    settings
  );

  canvas.addEventListener('click', () => {
    if (game.matchActive && !game.paused && !inputManager.isPointerLocked()) {
      audio.unlock();
      inputManager.requestPointerLock();
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    postFx.resize(window.innerWidth, window.innerHeight);
  });

  let lastTime = performance.now();
  let menuOrbitAngle = 0.6;

  function frame(now: number): void {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const input = inputManager.poll(settings);

    if (input.pauseJustPressed && game.matchActive) {
      if (game.paused) {
        resumeMatch();
      } else {
        game.paused = true;
        inputManager.exitPointerLock();
        hud.showMenu(true);
      }
    }

    if (game.paused) {
      if (input.lbJustPressed) hud.cycleTab(-1);
      if (input.rbJustPressed) hud.cycleTab(1);
    }

    if (input.confirmJustPressed && game.paused) {
      if (game.matchActive) {
        resumeMatch();
      } else {
        deployMatch(hud.readMatchConfig());
      }
    }

    if (game.matchActive && !game.paused) {
      game.update(dt, input, settings);
    } else if (!game.matchActive) {
      game.map.updateAmbience(dt);
      menuOrbitAngle += dt * 0.1;
      camera.position.set(Math.cos(menuOrbitAngle) * 21, 9.5, Math.sin(menuOrbitAngle) * 21);
      camera.lookAt(3.5, 1.8, 0);
      game.player.viewModel.root.visible = false;
    }

    hud.update(dt, game, input, settings);
    postFx.render(now * 0.001);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

bootstrap();
