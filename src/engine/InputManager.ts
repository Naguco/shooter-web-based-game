import { ControlSettings, InputState, ResponseCurve, StickVector } from './types.ts';

function applyRadialDeadzone(x: number, y: number, deadzone: number): StickVector {
  const magnitude = Math.hypot(x, y);
  if (magnitude <= deadzone) {
    return { x: 0, y: 0 };
  }
  const outerMax = 0.98;
  const clamped = Math.min(magnitude, outerMax);
  const normalized = (clamped - deadzone) / (outerMax - deadzone);
  const nx = x / magnitude;
  const ny = y / magnitude;
  return { x: nx * normalized, y: ny * normalized };
}

function shapeCurve(value: number, curve: ResponseCurve): number {
  const abs = Math.min(1, Math.max(0, value));
  switch (curve) {
    case 'linear':
      return abs;
    case 'standard': {
      // Classic MW3/Ghosts exponential curve with outer turn-speed ramp
      let shaped = Math.pow(abs, 2.15);
      if (abs > 0.92) {
        const boost = (abs - 0.92) / 0.08;
        shaped += boost * 0.35;
      }
      return shaped;
    }
    case 'dynamic': {
      // S-curve: fine micro-control near center, crisp mid acceleration, snappy full-deflection turn
      const sCurve = abs * abs * (3 - 2 * abs);
      const blended = 0.42 * abs + 0.58 * sCurve;
      if (abs > 0.9) {
        return blended + ((abs - 0.9) / 0.1) * 0.28;
      }
      return blended;
    }
  }
}

export class InputManager {
  private keys = new Set<string>();
  private mouseButtons = new Set<number>();
  private pendingMouseX = 0;
  private pendingMouseY = 0;
  private pendingFirePress = false;
  private pendingAdsPress = false;
  private pendingJumpPress = false;
  private pendingCrouchPress = false;
  private pendingReloadPress = false;
  private pendingSwapPress = false;
  private pendingPausePress = false;
  private pendingWeaponSlot = -1;

  private prevGamepadButtons: boolean[] = new Array(18).fill(false);
  private gamepadSprintToggle = false;
  private usingGamepad = false;
  private activeGamepadIndex: number | null = null;
  private pointerLocked = false;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  private handleGamepadConnected = (event: GamepadEvent): void => {
    this.activeGamepadIndex = event.gamepad.index;
    this.usingGamepad = true;
  };

  private handleGamepadDisconnected = (event: GamepadEvent): void => {
    if (this.activeGamepadIndex === event.gamepad.index) {
      this.activeGamepadIndex = null;
      this.usingGamepad = false;
    }
  };

  private handlePointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (this.pointerLocked && !locked) {
      // User pressed ESC while pointer-locked
      this.pendingPausePress = true;
    }
    this.pointerLocked = locked;
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;
    this.usingGamepad = false;
    this.keys.add(event.code);

    if (event.code === 'Space') this.pendingJumpPress = true;
    if (event.code === 'KeyC' || event.code === 'ControlLeft') this.pendingCrouchPress = true;
    if (event.code === 'KeyR') this.pendingReloadPress = true;
    if (event.code === 'KeyQ') this.pendingSwapPress = true;
    if (event.code === 'Digit1') this.pendingWeaponSlot = 0;
    if (event.code === 'Digit2') this.pendingWeaponSlot = 1;
    if (event.code === 'Digit3') this.pendingWeaponSlot = 2;
    if (event.code === 'Digit4') this.pendingWeaponSlot = 3;
    if (event.code === 'Escape' || event.code === 'KeyP') this.pendingPausePress = true;
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.pointerLocked) return;
    this.usingGamepad = false;
    this.pendingMouseX += event.movementX;
    this.pendingMouseY += event.movementY;
  };

  private handleMouseDown = (event: MouseEvent): void => {
    if (!this.pointerLocked && event.target !== this.canvas) return;
    this.usingGamepad = false;
    this.mouseButtons.add(event.button);
    if (event.button === 0) this.pendingFirePress = true;
    if (event.button === 2) this.pendingAdsPress = true;
  };

  private handleMouseUp = (event: MouseEvent): void => {
    this.mouseButtons.delete(event.button);
  };

  public requestPointerLock(): void {
    if (document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
      const maybePromise = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Pointer lock may reject when using an Xbox controller or unfocused tab
        });
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public rumble(durationMs: number, weakMagnitude: number, strongMagnitude: number): void {
    const gp = this.getActiveGamepad();
    if (!gp) return;
    const actuator = gp.vibrationActuator;
    if (actuator && typeof actuator.playEffect === 'function') {
      actuator
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude: Math.min(1, Math.max(0, weakMagnitude)),
          strongMagnitude: Math.min(1, Math.max(0, strongMagnitude)),
        })
        .catch(() => {
          // Ignore rumble errors on unsupported browsers
        });
    }
  }

  private getActiveGamepad(): Gamepad | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.activeGamepadIndex !== null && pads[this.activeGamepadIndex]) {
      return pads[this.activeGamepadIndex];
    }
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad && pad.connected) {
        this.activeGamepadIndex = pad.index;
        return pad;
      }
    }
    return null;
  }

  public poll(settings: ControlSettings): InputState {
    const gp = this.getActiveGamepad();

    // Keyboard & Mouse base inputs
    let moveX = 0;
    let moveY = 0;
    if (this.keys.has('KeyD')) moveX += 1;
    if (this.keys.has('KeyA')) moveX -= 1;
    if (this.keys.has('KeyW')) moveY += 1;
    if (this.keys.has('KeyS')) moveY -= 1;

    const kbMag = Math.hypot(moveX, moveY);
    if (kbMag > 1) {
      moveX /= kbMag;
      moveY /= kbMag;
    }

    let lookX = 0;
    let lookY = 0;
    let fire = this.mouseButtons.has(0);
    let ads = this.mouseButtons.has(2);
    let sprint = this.keys.has('ShiftLeft') && moveY > 0.2;

    let fireJustPressed = this.pendingFirePress;
    let adsJustPressed = this.pendingAdsPress;
    let jumpJustPressed = this.pendingJumpPress;
    let crouchJustPressed = this.pendingCrouchPress;
    let reloadJustPressed = this.pendingReloadPress;
    let swapJustPressed = this.pendingSwapPress;
    let pauseJustPressed = this.pendingPausePress;
    let confirmJustPressed = false;
    let lbJustPressed = false;
    let rbJustPressed = false;
    const weaponSlotPressed = this.pendingWeaponSlot;

    const rawLeftStick: StickVector = { x: 0, y: 0 };
    const rawRightStick: StickVector = { x: 0, y: 0 };

    if (gp) {
      const ax0 = gp.axes[0] ?? 0;
      const ax1 = gp.axes[1] ?? 0;
      const ax2 = gp.axes[2] ?? 0;
      const ax3 = gp.axes[3] ?? 0;

      rawLeftStick.x = ax0;
      rawLeftStick.y = ax1;
      rawRightStick.x = ax2;
      rawRightStick.y = ax3;

      const leftStick = applyRadialDeadzone(ax0, ax1, settings.deadzone);
      const rightStick = applyRadialDeadzone(ax2, ax3, settings.deadzone);

      const btn = (idx: number): boolean => {
        const b = gp.buttons[idx];
        if (!b) return false;
        return b.pressed || b.value > 0.22;
      };

      const justPressed = (idx: number): boolean => {
        const curr = btn(idx);
        return curr && !this.prevGamepadButtons[idx];
      };

      const anyGamepadActivity =
        Math.hypot(leftStick.x, leftStick.y) > 0.05 ||
        Math.hypot(rightStick.x, rightStick.y) > 0.05 ||
        btn(0) ||
        btn(1) ||
        btn(2) ||
        btn(3) ||
        btn(6) ||
        btn(7) ||
        btn(9) ||
        btn(10);

      if (anyGamepadActivity) {
        this.usingGamepad = true;
      }

      if (Math.hypot(leftStick.x, leftStick.y) > 0) {
        moveX = leftStick.x;
        moveY = -leftStick.y; // Forward stick is negative axis 1
      }

      const rightMag = Math.hypot(rightStick.x, rightStick.y);
      if (rightMag > 0) {
        const curvedMag = shapeCurve(rightMag, settings.responseCurve);
        const dirX = rightStick.x / rightMag;
        const dirY = rightStick.y / rightMag;
        lookX = dirX * curvedMag;
        lookY = dirY * curvedMag;
      }

      // Standard Xbox layout:
      // 0: A (Jump), 1: B (Crouch/Slide), 2: X (Reload), 3: Y (Swap)
      // 6: LT (ADS), 7: RT (Fire), 9: Menu/Start (Pause), 10: LS Click (Sprint)
      const gpAds = (gp.buttons[6]?.value ?? 0) > 0.25 || btn(6);
      const gpFire = (gp.buttons[7]?.value ?? 0) > 0.22 || btn(7);

      if (gpFire) fire = true;
      if (gpAds) ads = true;
      if (gpFire && !this.prevGamepadButtons[7]) fireJustPressed = true;
      if (gpAds && !this.prevGamepadButtons[6]) adsJustPressed = true;
      if (justPressed(0)) {
        jumpJustPressed = true;
        confirmJustPressed = true;
      }
      if (justPressed(1)) crouchJustPressed = true;
      if (justPressed(2)) reloadJustPressed = true;
      if (justPressed(3)) swapJustPressed = true;
      if (justPressed(4)) lbJustPressed = true;
      if (justPressed(5)) rbJustPressed = true;
      if (justPressed(9)) pauseJustPressed = true;

      // CoD-style sprint toggle on LS click: stays active while pushing forward
      if (justPressed(10) && moveY > 0.55) {
        this.gamepadSprintToggle = true;
      }
      if (moveY < 0.45 || ads || fire) {
        this.gamepadSprintToggle = false;
      }
      if (this.gamepadSprintToggle) {
        sprint = true;
      }

      for (let i = 0; i < this.prevGamepadButtons.length; i++) {
        if (i === 6) {
          this.prevGamepadButtons[i] = gpAds;
        } else if (i === 7) {
          this.prevGamepadButtons[i] = gpFire;
        } else {
          this.prevGamepadButtons[i] = btn(i);
        }
      }
    }

    const state: InputState = {
      moveX,
      moveY,
      lookX,
      lookY,
      mouseDeltaX: this.pendingMouseX,
      mouseDeltaY: this.pendingMouseY,
      fire,
      fireJustPressed,
      ads,
      adsJustPressed,
      sprint,
      jumpJustPressed,
      crouchJustPressed,
      reloadJustPressed,
      swapJustPressed,
      weaponSlotPressed,
      pauseJustPressed,
      confirmJustPressed,
      lbJustPressed,
      rbJustPressed,
      usingGamepad: this.usingGamepad,
      gamepadConnected: gp !== null,
      gamepadName: gp ? gp.id : '',
      rawLeftStick,
      rawRightStick,
    };

    // Reset one-shot latches
    this.pendingMouseX = 0;
    this.pendingMouseY = 0;
    this.pendingFirePress = false;
    this.pendingAdsPress = false;
    this.pendingJumpPress = false;
    this.pendingCrouchPress = false;
    this.pendingReloadPress = false;
    this.pendingSwapPress = false;
    this.pendingPausePress = false;
    this.pendingWeaponSlot = -1;

    return state;
  }
}
