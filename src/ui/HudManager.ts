import {
  ControlSettings,
  Difficulty,
  GameMode,
  InputState,
  KillFeedEntry,
  MatchConfig,
  RadarBlip,
  ResponseCurve,
  StickVector,
  WeaponSpec,
} from '../engine/types.ts';
import { GameManager } from '../game/GameManager.ts';
import { MinimapRect } from '../game/MapBuilder.ts';
import { WEAPONS } from '../game/weapons.ts';

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element: #${id}`);
  return el as T;
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function computeCompassHeading(yawRad: number): { cardinal: string; degrees: number } {
  // yaw = 0 faces -Z (North = 0°); turning right decreases yaw -> increases compass bearing
  const rawDeg = ((-yawRad * 180) / Math.PI) % 360;
  const deg = Math.round((rawDeg + 360) % 360) % 360;
  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(deg / 45) % 8;
  return { cardinal: cardinals[idx], degrees: deg };
}

export interface MenuCallbacks {
  onDeploy: (config: MatchConfig) => void;
  onResume: () => void;
  onSettingsChange: (settings: ControlSettings) => void;
  onUploadWeaponAudio: (weaponId: string, file: File) => Promise<boolean>;
  onTestWeaponAudio: (weaponId: string) => void;
  hasCustomWeaponAudio: (weaponId: string) => boolean;
}

const TAB_ORDER = ['play', 'loadout', 'controller'] as const;
type MenuTab = (typeof TAB_ORDER)[number];

export class HudManager {
  // Overlays
  private hudEl = getEl<HTMLDivElement>('hud');
  private menuOverlay = getEl<HTMLDivElement>('menu-overlay');
  private deathOverlay = getEl<HTMLDivElement>('death-overlay');
  private matchOverOverlay = getEl<HTMLDivElement>('match-over-overlay');

  // HUD elements
  private radarCanvas = getEl<HTMLCanvasElement>('radar-canvas');
  private radarCtx = this.radarCanvas.getContext('2d')!;
  private radarStatus = getEl<HTMLDivElement>('radar-status');
  private compassCardinal = getEl<HTMLSpanElement>('compass-cardinal');
  private compassDeg = getEl<HTMLSpanElement>('compass-deg');
  private scoreAllyLabel = getEl<HTMLSpanElement>('score-ally-label');
  private scoreEnemyLabel = getEl<HTMLSpanElement>('score-enemy-label');
  private scoreAlly = getEl<HTMLSpanElement>('score-ally');
  private scoreEnemy = getEl<HTMLSpanElement>('score-enemy');
  private scoreLimit = getEl<HTMLSpanElement>('score-limit');
  private matchTimer = getEl<HTMLDivElement>('match-timer');
  private killfeedEl = getEl<HTMLDivElement>('killfeed');

  // Reticle & feedback
  private crosshairEl = getEl<HTMLDivElement>('crosshair');
  private sniperScopeEl = getEl<HTMLDivElement>('sniper-scope');
  private hitmarkerEl = getEl<HTMLDivElement>('hitmarker');
  private targetIdLabel = getEl<HTMLDivElement>('target-id-label');
  private xpPopupEl = getEl<HTMLDivElement>('xp-popup');
  private streakBannerEl = getEl<HTMLDivElement>('streak-banner');
  private reloadPromptEl = getEl<HTMLDivElement>('reload-prompt');
  private aaIndicatorEl = getEl<HTMLDivElement>('aa-indicator');
  private damageVignette = getEl<HTMLDivElement>('damage-vignette');
  private damageIndicatorContainer = getEl<HTMLDivElement>('damage-indicator-container');
  private slideVignette = getEl<HTMLDivElement>('slide-vignette');

  // Bottom HUD
  private streakUavEl = getEl<HTMLDivElement>('streak-uav');
  private streakOverdriveEl = getEl<HTMLDivElement>('streak-overdrive');
  private stanceReadout = getEl<HTMLDivElement>('stance-readout');
  private healthBarFill = getEl<HTMLDivElement>('health-bar-fill');
  private inputModeBadge = getEl<HTMLDivElement>('input-mode-badge');
  private weaponGameTag = getEl<HTMLSpanElement>('weapon-game-tag');
  private weaponNameEl = getEl<HTMLSpanElement>('weapon-name');
  private ammoMagEl = getEl<HTMLSpanElement>('ammo-mag');
  private ammoReserveEl = getEl<HTMLSpanElement>('ammo-reserve');
  private weaponSlotsEl = getEl<HTMLDivElement>('weapon-slots');
  private controlsHintEl = getEl<HTMLDivElement>('controls-hint');

  // Death & Match over
  private deathKillerEl = getEl<HTMLDivElement>('death-killer');
  private deathTimerEl = getEl<HTMLDivElement>('death-timer');
  private matchResultTitle = getEl<HTMLHeadingElement>('match-result-title');
  private matchFinalStats = getEl<HTMLDivElement>('match-final-stats');

  // Command Blade Menu Controls
  private controllerPill = getEl<HTMLDivElement>('controller-status-pill');
  private controllerText = getEl<HTMLSpanElement>('controller-status-text');
  private weaponSelectGrid = getEl<HTMLDivElement>('weapon-select-grid');
  private summaryWeaponName = getEl<HTMLElement>('summary-weapon-name');
  private wiName = getEl<HTMLSpanElement>('wi-name');
  private wiBadge = getEl<HTMLSpanElement>('wi-badge');
  private wiDesc = getEl<HTMLParagraphElement>('wi-desc');
  private wiStats = getEl<HTMLDivElement>('wi-stats');

  private rangeBots = getEl<HTMLInputElement>('range-bots');
  private valBots = getEl<HTMLElement>('val-bots');
  private rangeSens = getEl<HTMLInputElement>('range-sens');
  private valSens = getEl<HTMLElement>('val-sens');
  private rangeAdsMult = getEl<HTMLInputElement>('range-ads-mult');
  private valAdsMult = getEl<HTMLElement>('val-ads-mult');
  private rangeDeadzone = getEl<HTMLInputElement>('range-deadzone');
  private valDeadzone = getEl<HTMLElement>('val-deadzone');
  private rangeAaStrength = getEl<HTMLInputElement>('range-aa-strength');
  private valAaStrength = getEl<HTMLElement>('val-aa-strength');
  private checkAaSnap = getEl<HTMLInputElement>('check-aa-snap');
  private checkInvertY = getEl<HTMLInputElement>('check-invert-y');

  private btnDeploy = getEl<HTMLButtonElement>('btn-deploy');
  private btnDeployLabel = getEl<HTMLSpanElement>('btn-deploy-label');
  private btnResume = getEl<HTMLButtonElement>('btn-resume');
  private btnJumpLoadout = getEl<HTMLButtonElement>('btn-jump-loadout');
  private btnPlayAgain = getEl<HTMLButtonElement>('btn-play-again');
  private btnBackMenu = getEl<HTMLButtonElement>('btn-back-menu');
  private soundLoaderLabel = getEl<HTMLSpanElement>('sound-loader-label');
  private btnTestSound = getEl<HTMLButtonElement>('btn-test-sound');
  private inputWeaponSound = getEl<HTMLInputElement>('input-weapon-sound');

  private stickLeftCanvas = getEl<HTMLCanvasElement>('stick-left-canvas');
  private stickRightCanvas = getEl<HTMLCanvasElement>('stick-right-canvas');

  private selectedWeaponId = 'acr68';
  private selectedMode: GameMode = 'ffa';
  private selectedDifficulty: Difficulty = 'regular';
  private selectedCurve: ResponseCurve = 'dynamic';
  private activeTab: MenuTab = 'play';

  private hitmarkerTimeout = 0;
  private xpTimeout = 0;
  private streakTimeout = 0;
  private uavSweepRadius = 0;
  private callbacks: MenuCallbacks;

  constructor(callbacks: MenuCallbacks, initialSettings: ControlSettings) {
    this.callbacks = callbacks;
    this.selectedCurve = initialSettings.responseCurve;
    this.renderWeaponList();
    this.renderWeaponSlotsBar();
    this.applySettingsToUi(initialSettings);
    this.bindMenuEvents();
  }

  public setActiveTab(tab: MenuTab): void {
    this.activeTab = tab;
    document.querySelectorAll('.blade-tab').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.tab === tab);
    });
    for (const id of TAB_ORDER) {
      getEl<HTMLElement>(`tab-${id}`).classList.toggle('active', id === tab);
    }
  }

  public cycleTab(delta: number): void {
    const idx = TAB_ORDER.indexOf(this.activeTab);
    const next = (idx + delta + TAB_ORDER.length) % TAB_ORDER.length;
    this.setActiveTab(TAB_ORDER[next]);
  }

  private renderWeaponList(): void {
    this.weaponSelectGrid.innerHTML = '';
    for (const w of WEAPONS) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `weapon-row${w.id === this.selectedWeaponId ? ' selected' : ''}`;
      row.dataset.weaponId = w.id;
      const supp = w.suppressed ? '<span class="tag-ghosts">SUPP</span>' : '';
      const gameTagClass = w.game === 'MW3' ? 'tag-mw3' : 'tag-ghosts';
      row.innerHTML = `
        <span class="wr-name">${w.name}</span>
        <span class="wr-tags">${supp}<span class="${gameTagClass}">${w.game}</span><span>${w.category}</span></span>
      `;
      row.addEventListener('click', () => {
        this.selectedWeaponId = w.id;
        this.weaponSelectGrid.querySelectorAll('.weapon-row').forEach((el) => {
          el.classList.toggle('selected', (el as HTMLElement).dataset.weaponId === w.id);
        });
        this.updateWeaponInspector(w);
      });
      this.weaponSelectGrid.appendChild(row);
    }
    const active = WEAPONS.find((w) => w.id === this.selectedWeaponId) ?? WEAPONS[0];
    this.updateWeaponInspector(active);
  }

  private updateWeaponInspector(w: WeaponSpec): void {
    this.summaryWeaponName.textContent = w.suppressed ? `${w.name} [SUPP]` : w.name;
    this.wiName.textContent = w.name;
    this.wiBadge.textContent = `${w.game} // ${w.category}${w.suppressed ? ' · SUPPRESSED' : ''}`;
    this.wiDesc.textContent = w.description;

    const dmgPct = Math.min(100, Math.round((w.damage / 100) * 100));
    const rofPct = Math.min(100, Math.round((w.fireRateRpm / 950) * 100));
    const accPct = Math.min(100, Math.round((1 - w.adsSpread / 0.006) * 100));
    const mobPct = Math.min(100, Math.round(((w.moveSpeedMult - 0.8) / 0.32) * 100));
    const rngPct = Math.min(100, Math.round((w.rangeFalloffEnd / 100) * 100));

    const stats: Array<[string, number]> = [
      ['DAMAGE', dmgPct],
      ['FIRE RATE', rofPct],
      ['ACCURACY', accPct],
      ['MOBILITY', mobPct],
      ['RANGE', rngPct],
    ];
    this.wiStats.innerHTML = stats
      .map(
        ([label, val]) => `
        <div class="stat-bar-row">
          <span>${label}</span>
          <div class="stat-track"><div class="stat-fill" style="width:${val}%"></div></div>
          <span>${val}</span>
        </div>`
      )
      .join('');

    this.updateSoundLoaderLabel();
  }

  private updateSoundLoaderLabel(): void {
    const weapon = WEAPONS.find((w) => w.id === this.selectedWeaponId) ?? WEAPONS[0];
    const hasCustom = this.callbacks.hasCustomWeaponAudio(weapon.id);
    this.soundLoaderLabel.textContent = hasCustom
      ? `${weapon.name}: CUSTOM SAMPLE LOADED`
      : `${weapon.name}: BUILT-IN ${weapon.game} SYNTH`;
    this.soundLoaderLabel.classList.toggle('custom-loaded', hasCustom);
  }

  private renderWeaponSlotsBar(): void {
    this.weaponSlotsEl.innerHTML = WEAPONS.map(
      (w, idx) => `<span class="wslot" data-idx="${idx}">${idx + 1} ${w.name}</span>`
    ).join('');
  }

  private applySettingsToUi(s: ControlSettings): void {
    this.rangeSens.value = String(s.sensitivity);
    this.valSens.textContent = String(s.sensitivity);
    this.rangeAdsMult.value = String(s.adsMultiplier);
    this.valAdsMult.textContent = `${s.adsMultiplier.toFixed(2)}x`;
    this.rangeDeadzone.value = String(s.deadzone);
    this.valDeadzone.textContent = s.deadzone.toFixed(2);
    this.rangeAaStrength.value = String(s.aimAssistStrength);
    this.valAaStrength.textContent = `${Math.round(s.aimAssistStrength * 100)}%`;
    this.checkAaSnap.checked = s.aimAssistSnapAndRotation;
    this.checkInvertY.checked = s.invertY;
  }

  public readSettings(): ControlSettings {
    return {
      sensitivity: Number(this.rangeSens.value),
      adsMultiplier: Number(this.rangeAdsMult.value),
      deadzone: Number(this.rangeDeadzone.value),
      responseCurve: this.selectedCurve,
      aimAssistStrength: Number(this.rangeAaStrength.value),
      aimAssistSnapAndRotation: this.checkAaSnap.checked,
      invertY: this.checkInvertY.checked,
    };
  }

  public readMatchConfig(): MatchConfig {
    return {
      mode: this.selectedMode,
      difficulty: this.selectedDifficulty,
      botCount: Number(this.rangeBots.value),
      primaryWeaponId: this.selectedWeaponId,
      scoreLimit: this.selectedMode === 'ffa' ? 20 : 30,
      timeLimitSeconds: 300,
    };
  }

  private bindSegmentedGroup(containerId: string, onPick: (val: string) => void): void {
    const container = getEl<HTMLDivElement>(containerId);
    container.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = (btn as HTMLElement).dataset.value ?? '';
        container.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        onPick(val);
      });
    });
  }

  private bindMenuEvents(): void {
    document.querySelectorAll('.blade-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn as HTMLElement).dataset.tab as MenuTab;
        if (tab) this.setActiveTab(tab);
      });
    });

    this.btnJumpLoadout.addEventListener('click', () => this.setActiveTab('loadout'));

    this.bindSegmentedGroup('mode-seg', (v) => {
      this.selectedMode = v as GameMode;
    });
    this.bindSegmentedGroup('diff-seg', (v) => {
      this.selectedDifficulty = v as Difficulty;
    });

    const emitSettings = (): void => {
      const s = this.readSettings();
      this.valSens.textContent = String(s.sensitivity);
      this.valAdsMult.textContent = `${s.adsMultiplier.toFixed(2)}x`;
      this.valDeadzone.textContent = s.deadzone.toFixed(2);
      this.valAaStrength.textContent = `${Math.round(s.aimAssistStrength * 100)}%`;
      this.callbacks.onSettingsChange(s);
    };

    this.bindSegmentedGroup('curve-seg', (v) => {
      this.selectedCurve = v as ResponseCurve;
      emitSettings();
    });

    this.rangeBots.addEventListener('input', () => {
      this.valBots.textContent = this.rangeBots.value;
    });

    this.rangeSens.addEventListener('input', emitSettings);
    this.rangeAdsMult.addEventListener('input', emitSettings);
    this.rangeDeadzone.addEventListener('input', emitSettings);
    this.rangeAaStrength.addEventListener('input', emitSettings);
    this.checkAaSnap.addEventListener('change', emitSettings);
    this.checkInvertY.addEventListener('change', emitSettings);

    this.btnDeploy.addEventListener('click', () => {
      this.callbacks.onDeploy(this.readMatchConfig());
    });
    this.btnResume.addEventListener('click', () => {
      this.callbacks.onResume();
    });
    this.btnPlayAgain.addEventListener('click', () => {
      this.matchOverOverlay.classList.add('hidden');
      this.callbacks.onDeploy(this.readMatchConfig());
    });
    this.btnBackMenu.addEventListener('click', () => {
      this.matchOverOverlay.classList.add('hidden');
      this.showMenu(false);
    });

    this.btnTestSound.addEventListener('click', () => {
      this.callbacks.onTestWeaponAudio(this.selectedWeaponId);
    });

    this.inputWeaponSound.addEventListener('change', async () => {
      const file = this.inputWeaponSound.files?.[0];
      if (!file) return;
      const loaded = await this.callbacks.onUploadWeaponAudio(this.selectedWeaponId, file);
      if (loaded) {
        this.updateSoundLoaderLabel();
      } else {
        this.soundLoaderLabel.textContent = 'UNABLE TO DECODE FILE (USE WAV/MP3)';
      }
      this.inputWeaponSound.value = '';
    });
  }

  public showMenu(canResume: boolean): void {
    this.menuOverlay.classList.remove('hidden');
    this.hudEl.classList.add('hidden');
    this.deathOverlay.classList.add('hidden');
    this.btnResume.classList.toggle('hidden', !canResume);
    this.btnDeployLabel.textContent = canResume ? 'RESTART MATCH' : 'DEPLOY TO STRIKEHOUSE';
  }

  public hideMenu(): void {
    this.menuOverlay.classList.add('hidden');
    this.matchOverOverlay.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
  }

  public showMatchOver(victory: boolean, kills: number, deaths: number, bestStreak: number): void {
    this.hudEl.classList.add('hidden');
    this.deathOverlay.classList.add('hidden');
    this.matchOverOverlay.classList.remove('hidden');
    this.matchResultTitle.textContent = victory ? 'VICTORY' : 'DEFEAT';
    this.matchResultTitle.className = victory ? 'result-victory' : 'result-defeat';

    const kd = deaths === 0 ? kills.toFixed(2) : (kills / deaths).toFixed(2);
    this.matchFinalStats.innerHTML = `
      <div class="stat-box"><span>KILLS</span><b>${kills}</b></div>
      <div class="stat-box"><span>DEATHS</span><b>${deaths}</b></div>
      <div class="stat-box"><span>K/D RATIO</span><b>${kd}</b></div>
      <div class="stat-box"><span>BEST STREAK</span><b>${bestStreak}</b></div>
    `;
  }

  public triggerHitmarker(isKill: boolean, isHeadshot: boolean): void {
    this.hitmarkerEl.classList.remove('active', 'kill', 'headshot');
    void this.hitmarkerEl.offsetWidth;
    this.hitmarkerEl.classList.add('active');
    if (isKill) this.hitmarkerEl.classList.add('kill');
    if (isHeadshot) this.hitmarkerEl.classList.add('headshot');
    window.clearTimeout(this.hitmarkerTimeout);
    this.hitmarkerTimeout = window.setTimeout(() => {
      this.hitmarkerEl.classList.remove('active');
    }, isKill ? 210 : 120);
  }

  public triggerXpPopup(label: string, amount: number): void {
    this.xpPopupEl.innerHTML = `<span class="xp-val">+${amount}</span> <span class="xp-lbl">${label}</span>`;
    this.xpPopupEl.classList.remove('show');
    void this.xpPopupEl.offsetWidth;
    this.xpPopupEl.classList.add('show');
    window.clearTimeout(this.xpTimeout);
    this.xpTimeout = window.setTimeout(() => {
      this.xpPopupEl.classList.remove('show');
    }, 1150);
  }

  public triggerStreakBanner(title: string, subtitle: string): void {
    this.streakBannerEl.innerHTML = `<div class="sb-title">${title}</div><div class="sb-sub">${subtitle}</div>`;
    this.streakBannerEl.classList.remove('show');
    void this.streakBannerEl.offsetWidth;
    this.streakBannerEl.classList.add('show');
    window.clearTimeout(this.streakTimeout);
    this.streakTimeout = window.setTimeout(() => {
      this.streakBannerEl.classList.remove('show');
    }, 3100);
  }

  public triggerDamageDirection(relativeAngleRad: number): void {
    const arc = document.createElement('div');
    arc.className = 'damage-arc';
    const deg = -(relativeAngleRad * 180) / Math.PI;
    arc.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`;
    this.damageIndicatorContainer.appendChild(arc);
    window.setTimeout(() => arc.remove(), 650);
  }

  public renderKillFeed(entries: KillFeedEntry[]): void {
    this.killfeedEl.innerHTML = entries
      .map((e) => {
        const kClass = e.killerIsPlayer ? 'kf-player' : 'kf-other';
        const vClass = e.victimIsPlayer ? 'kf-player' : 'kf-enemy';
        const hs = e.headshot ? '<span class="kf-hs">[HS]</span>' : '';
        return `<div class="kf-row"><span class="${kClass}">${e.killer}</span><span class="kf-wpn">${e.weapon}${hs}</span><span class="${vClass}">${e.victim}</span></div>`;
      })
      .join('');
  }

  public update(dt: number, game: GameManager, input: InputState, settings: ControlSettings): void {
    if (input.gamepadConnected) {
      this.controllerPill.classList.remove('disconnected');
      this.controllerPill.classList.add('connected');
      const shortName = input.gamepadName.length > 36 ? `${input.gamepadName.slice(0, 36)}…` : input.gamepadName;
      this.controllerText.textContent = `XBOX CONNECTED · ${shortName}`;
    } else {
      this.controllerPill.classList.add('disconnected');
      this.controllerPill.classList.remove('connected');
      this.controllerText.textContent = 'Waiting for Xbox Controller — Mouse + WASD Ready';
    }

    if (!this.menuOverlay.classList.contains('hidden')) {
      this.drawStickTelemetry(this.stickLeftCanvas, input.rawLeftStick, settings.deadzone);
      this.drawStickTelemetry(this.stickRightCanvas, input.rawRightStick, settings.deadzone);
    }

    if (!game.matchActive || game.paused) return;

    const p = game.player;
    const w = p.currentWeapon;

    // Compass heading above radar
    const heading = computeCompassHeading(p.yaw);
    this.compassCardinal.textContent = heading.cardinal;
    this.compassDeg.textContent = `${String(heading.degrees).padStart(3, '0')}°`;

    // Score & timer
    const isFfa = game.config.mode === 'ffa';
    this.scoreAllyLabel.textContent = isFfa ? 'YOU' : 'TASK FORCE';
    this.scoreEnemyLabel.textContent = isFfa ? 'LEADER' : 'FEDERATION';
    this.scoreAlly.textContent = String(game.allyScore);
    this.scoreEnemy.textContent = String(game.enemyScore);
    this.scoreLimit.textContent = String(game.config.scoreLimit);
    this.matchTimer.textContent = formatTime(game.timeRemaining);

    // Health & damage vignette
    const hpRatio = Math.max(0, p.health / p.maxHealth);
    this.healthBarFill.style.width = `${hpRatio * 100}%`;
    this.healthBarFill.style.backgroundColor = hpRatio < 0.35 ? '#e53e3e' : '#82d95c';
    const bloodAlpha = hpRatio < 0.72 ? (0.72 - hpRatio) * 1.15 : 0;
    this.damageVignette.style.opacity = String(Math.min(0.88, bloodAlpha));
    this.slideVignette.style.opacity = p.sliding ? '0.65' : '0';

    if (p.sliding) {
      this.stanceReadout.textContent = 'TACTICAL SLIDE';
    } else if (p.sprinting) {
      this.stanceReadout.textContent = 'SPRINTING';
    } else if (p.crouching) {
      this.stanceReadout.textContent = 'CROUCHED';
    } else {
      this.stanceReadout.textContent = 'STANDING';
    }

    this.inputModeBadge.textContent = input.usingGamepad
      ? `XBOX CONTROLLER · AA ${Math.round(settings.aimAssistStrength * 100)}%`
      : 'KEYBOARD + MOUSE';

    this.streakUavEl.classList.toggle('active', game.uavTimer > 0);
    this.streakUavEl.classList.toggle('ready', p.currentStreak >= 3);
    this.streakOverdriveEl.classList.toggle('active', p.specialistActive);

    // Weapon & ammo readout
    this.weaponGameTag.textContent = w.spec.game;
    this.weaponGameTag.className = w.spec.game === 'MW3' ? 'tag-mw3' : 'tag-ghosts';
    this.weaponNameEl.textContent = w.spec.suppressed ? `${w.spec.name} [SUPP]` : w.spec.name;
    this.ammoMagEl.textContent = String(w.mag);
    this.ammoMagEl.classList.toggle('low', w.mag <= Math.ceil(w.spec.magSize * 0.25));
    this.ammoReserveEl.textContent = String(w.reserve);

    this.weaponSlotsEl.querySelectorAll('.wslot').forEach((el) => {
      el.classList.toggle('active', Number((el as HTMLElement).dataset.idx) === p.activeWeaponIndex);
    });

    this.controlsHintEl.textContent = input.usingGamepad
      ? 'LT ADS · RT FIRE · LS SPRINT · B SLIDE · X RELOAD · Y SWAP · START MENU'
      : 'RMB ADS · LMB FIRE · SHIFT SPRINT · C SLIDE · R RELOAD · Q/1-4 SWAP · ESC MENU';

    // Crosshair & Sniper Scope
    const scopedIn = w.spec.scoped && p.adsProgress > 0.78;
    this.sniperScopeEl.classList.toggle('hidden', !scopedIn);
    this.crosshairEl.style.opacity = String(Math.max(0, 1 - p.adsProgress * 1.45));
    const speedMag = Math.hypot(p.velocity.x, p.velocity.z);
    const gap = Math.round(10 + w.spec.hipSpread * 260 + speedMag * 1.6);
    this.crosshairEl.style.setProperty('--gap', `${gap}px`);

    // Classic CoD Enemy Target ID (only appears when aiming over visible enemy)
    const aimedEnemy = game.getAimedEnemyName();
    this.targetIdLabel.classList.toggle('hidden', aimedEnemy === null);
    if (aimedEnemy) {
      this.targetIdLabel.textContent = aimedEnemy;
    }

    // Aim Assist status
    const aaActive = input.usingGamepad && p.lastAimAssist.lockedTargetId !== null;
    this.aaIndicatorEl.classList.toggle('hidden', !aaActive);
    if (aaActive) {
      if (p.lastAimAssist.snapActive) {
        this.aaIndicatorEl.textContent = 'AA SNAP';
      } else if (p.lastAimAssist.rotationalActive) {
        this.aaIndicatorEl.textContent = 'AA TRACK';
      } else {
        this.aaIndicatorEl.textContent = 'AA SLOW';
      }
    }

    // Reload prompt
    const showReload = p.reloading || (w.mag <= Math.ceil(w.spec.magSize * 0.2) && w.reserve > 0);
    this.reloadPromptEl.classList.toggle('hidden', !showReload);
    if (p.reloading) {
      this.reloadPromptEl.textContent = 'RELOADING…';
    } else if (input.usingGamepad) {
      this.reloadPromptEl.textContent = 'PRESS X TO RELOAD';
    } else {
      this.reloadPromptEl.textContent = 'PRESS R TO RELOAD';
    }

    // Death Overlay
    if (!p.alive) {
      this.deathOverlay.classList.remove('hidden');
      this.deathKillerEl.textContent = `ELIMINATED BY ${p.lastKillerName}`;
      this.deathTimerEl.textContent = `REDEPLOYING IN ${p.respawnTimer.toFixed(1)}s`;
    } else {
      this.deathOverlay.classList.add('hidden');
    }

    // Player-Centered Rotating CoD Minimap!
    this.uavSweepRadius = (this.uavSweepRadius + dt * 78) % 135;
    this.radarStatus.textContent =
      game.uavTimer > 0 ? `UAV ONLINE // ${Math.ceil(game.uavTimer)}S` : 'RADAR // GUNFIRE';
    this.radarStatus.classList.toggle('uav-on', game.uavTimer > 0);
    this.drawCenteredRotatingRadar(
      game.map.halfSize,
      game.map.minimapRects,
      game.getRadarBlips(),
      p.position.x,
      p.position.z,
      p.yaw,
      game.uavTimer > 0
    );
  }

  /**
   * Authentic Call of Duty Player-Centered Rotating Minimap:
   * - Player arrow stays LOCKED DEAD-CENTER pointing STRAIGHT UP (12 o'clock)
   * - Forward FOV vision wedge fans upward from center
   * - Entire map & enemy blips translate and rotate smoothly around the player
   * - Out-of-range enemy gunfire clamps cleanly to the radar perimeter as red threat pips!
   */
  private drawCenteredRotatingRadar(
    halfSize: number,
    rects: MinimapRect[],
    blips: RadarBlip[],
    playerX: number,
    playerZ: number,
    playerYaw: number,
    uavActive: boolean
  ): void {
    const ctx = this.radarCtx;
    const size = this.radarCanvas.width;
    const cx = size / 2;
    const cy = size / 2;
    // Zoomed tactical scale: ~42m visible diameter around the player
    const pxPerMeter = size / 44;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0c1116';
    ctx.fillRect(0, 0, size, size);

    // 1. World-space layer rotated around player center (player facing = UP)
    ctx.save();
    ctx.translate(cx, cy);
    // In canvas (+X right, +Y down), Three.js yaw=0 faces -Z (which is -Y = UP).
    // Turning left increases yaw -> world rotates clockwise (+playerYaw).
    ctx.rotate(playerYaw);
    ctx.translate(-playerX * pxPerMeter, -playerZ * pxPerMeter);

    // Compound perimeter ground slab & border
    ctx.fillStyle = '#141b22';
    ctx.fillRect(-halfSize * pxPerMeter, -halfSize * pxPerMeter, halfSize * 2 * pxPerMeter, halfSize * 2 * pxPerMeter);
    ctx.strokeStyle = 'rgba(130, 217, 92, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-halfSize * pxPerMeter, -halfSize * pxPerMeter, halfSize * 2 * pxPerMeter, halfSize * 2 * pxPerMeter);

    // Tactical grid lines on compound floor
    ctx.strokeStyle = 'rgba(200, 220, 235, 0.06)';
    ctx.lineWidth = 1;
    for (let g = -24; g <= 24; g += 8) {
      const gp = g * pxPerMeter;
      ctx.beginPath();
      ctx.moveTo(gp, -halfSize * pxPerMeter);
      ctx.lineTo(gp, halfSize * pxPerMeter);
      ctx.moveTo(-halfSize * pxPerMeter, gp);
      ctx.lineTo(halfSize * pxPerMeter, gp);
      ctx.stroke();
    }

    // Map architecture (containers, walls, Humvees, center pad)
    for (const r of rects) {
      ctx.fillStyle = r.color;
      ctx.fillRect(
        (r.x - r.w / 2) * pxPerMeter,
        (r.z - r.d / 2) * pxPerMeter,
        r.w * pxPerMeter,
        r.d * pxPerMeter
      );
    }
    ctx.restore();

    // 2. Subtle UAV expanding pulse ring from center
    if (uavActive) {
      ctx.strokeStyle = `rgba(130, 217, 92, ${Math.max(0, 0.55 - this.uavSweepRadius / 240).toFixed(2)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, this.uavSweepRadius, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. Soft translucent forward FOV cone fanning straight UP from player
    const coneGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.44);
    coneGrad.addColorStop(0, 'rgba(220, 240, 228, 0.24)');
    coneGrad.addColorStop(1, 'rgba(220, 240, 228, 0)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, size * 0.44, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    // 4. Allies & Enemy Blips (with CoD off-edge clamping for distant shots!)
    const cosY = Math.cos(playerYaw);
    const sinY = Math.sin(playerYaw);
    const edgeMargin = size * 0.46;

    for (const blip of blips) {
      if (blip.isPlayer) continue;
      const dx = (blip.x - playerX) * pxPerMeter;
      const dz = (blip.z - playerZ) * pxPerMeter;
      // Rotate relative vector into player-centered radar space
      const rx = dx * cosY - dz * sinY;
      const ry = dx * sinY + dz * cosY;

      const clampedX = Math.max(-edgeMargin, Math.min(edgeMargin, rx));
      const clampedY = Math.max(-edgeMargin, Math.min(edgeMargin, ry));
      const isEdge = Math.abs(rx) > edgeMargin || Math.abs(ry) > edgeMargin;

      const bx = cx + clampedX;
      const by = cy + clampedY;

      if (blip.isAlly) {
        ctx.fillStyle = '#82d95c';
        ctx.beginPath();
        ctx.arc(bx, by, 3.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Enemy red dot (pulsing outer halo when firing!)
        ctx.fillStyle = `rgba(240, 62, 54, ${(blip.alpha * 0.35).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(bx, by, isEdge ? 5.5 : 7.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(255, 65, 54, ${blip.alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(bx, by, isEdge ? 3.2 : 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Player Arrow LOCKED DEAD-CENTER pointing STRAIGHT UP!
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.8, 6);
    ctx.lineTo(0, 2.8);
    ctx.lineTo(-5.8, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Subtle North indicator tick along top border
    const nRad = playerYaw - Math.PI / 2;
    const nx = cx + Math.cos(nRad) * (size * 0.44);
    const ny = cy + Math.sin(nRad) * (size * 0.44);
    ctx.fillStyle = 'rgba(229, 169, 60, 0.85)';
    ctx.font = 'bold 10px Barlow Condensed, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
  }

  private drawStickTelemetry(canvas: HTMLCanvasElement, stick: StickVector, deadzone: number): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = w * 0.42;

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(229, 169, 60, 0.5)';
    ctx.beginPath();
    ctx.arc(cx, cy, r * deadzone, 0, Math.PI * 2);
    ctx.stroke();

    const px = cx + stick.x * r;
    const py = cy + stick.y * r;
    ctx.fillStyle = Math.hypot(stick.x, stick.y) > deadzone ? '#82d95c' : '#8a97a6';
    ctx.beginPath();
    ctx.arc(px, py, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}
