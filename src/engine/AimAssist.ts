import * as THREE from 'three';
import { AimAssistResult, ControlSettings, InputState, TargetCandidate, Team } from './types.ts';

export type LineOfSightFn = (from: THREE.Vector3, to: THREE.Vector3) => boolean;

function wrapAngleRad(angle: number): number {
  let wrapped = angle;
  while (wrapped > Math.PI) wrapped -= Math.PI * 2;
  while (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

/**
 * Classic Call of Duty (MW3 / Ghosts) 3-layer Xbox Controller Aim Assist:
 * 1. Target Slowdown (Aim Friction): smoothly lowers right-stick look speed when crossing an enemy.
 * 2. ADS Snap (Auto-Rotation on LT press): brief snappy pull to upper chest when entering ADS near a target.
 * 3. Rotational Aim Assist: subtle angular tracking while strafing (left stick active) or aiming within bubble.
 */
export class AimAssistEngine {
  private snapTimer = 0;
  private snapTargetId: string | null = null;
  private readonly snapDuration = 0.145;
  private readonly maxRange = 46;

  public reset(): void {
    this.snapTimer = 0;
    this.snapTargetId = null;
  }

  public compute(
    dt: number,
    cameraPos: THREE.Vector3,
    playerYaw: number,
    playerPitch: number,
    playerTeam: Team,
    isFfa: boolean,
    adsProgress: number,
    input: InputState,
    settings: ControlSettings,
    targets: TargetCandidate[],
    hasLineOfSight: LineOfSightFn
  ): AimAssistResult {
    const neutral: AimAssistResult = {
      yawDelta: 0,
      pitchDelta: 0,
      slowdownFactor: 1,
      lockedTargetId: null,
      snapActive: false,
      rotationalActive: false,
    };

    // Aim assist only activates for controller input and when enabled
    if (!input.usingGamepad || settings.aimAssistStrength <= 0.01) {
      this.snapTimer = 0;
      this.snapTargetId = null;
      return neutral;
    }

    const strength = settings.aimAssistStrength;
    const isAds = adsProgress > 0.35;

    // Cone thresholds in radians
    const slowdownCone = THREE.MathUtils.degToRad(isAds ? 5.8 : 7.2);
    const rotationalCone = THREE.MathUtils.degToRad(isAds ? 5.2 : 6.4);
    const snapCone = THREE.MathUtils.degToRad(8.5);

    const forward = new THREE.Vector3(
      -Math.sin(playerYaw) * Math.cos(playerPitch),
      Math.sin(playerPitch),
      -Math.cos(playerYaw) * Math.cos(playerPitch)
    ).normalize();

    let bestTarget: TargetCandidate | null = null;
    let bestAngle = Infinity;
    let bestTargetYaw = 0;
    let bestTargetPitch = 0;
    let bestDist = Infinity;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (!target.alive) continue;
      if (!isFfa && target.team === playerTeam) continue;

      const toTarget = new THREE.Vector3().subVectors(target.centerPosition, cameraPos);
      const dist = toTarget.length();
      if (dist < 1.2 || dist > this.maxRange) continue;

      const dir = toTarget.clone().divideScalar(dist);
      const dot = THREE.MathUtils.clamp(forward.dot(dir), -1, 1);
      const angle = Math.acos(dot);

      // Slight angular forgiveness for very close targets
      const effectiveAngle = angle * THREE.MathUtils.clamp(dist / 12, 0.7, 1.1);
      if (angle < snapCone && effectiveAngle < bestAngle) {
        if (!hasLineOfSight(cameraPos, target.centerPosition)) continue;

        bestAngle = effectiveAngle;
        bestTarget = target;
        bestDist = dist;
        // Three.js camera looks down -Z when yaw = 0
        bestTargetYaw = Math.atan2(-dir.x, -dir.z);
        bestTargetPitch = Math.asin(THREE.MathUtils.clamp(dir.y, -0.99, 0.99));
      }
    }

    if (!bestTarget) {
      this.snapTimer = 0;
      this.snapTargetId = null;
      return neutral;
    }

    const yawError = wrapAngleRad(bestTargetYaw - playerYaw);
    const pitchError = bestTargetPitch - playerPitch;
    const rawAngle = Math.hypot(yawError, pitchError);

    // 1. Trigger ADS Snap on LT press
    if (input.adsJustPressed && settings.aimAssistSnapAndRotation && rawAngle < snapCone) {
      this.snapTimer = this.snapDuration;
      this.snapTargetId = bestTarget.id;
    }

    let yawDelta = 0;
    let pitchDelta = 0;
    let slowdownFactor = 1;
    let snapActive = false;
    let rotationalActive = false;

    // 2. Slowdown (Aim Friction)
    if (rawAngle < slowdownCone) {
      const proximity = 1 - rawAngle / slowdownCone;
      const minScale = THREE.MathUtils.clamp(1 - 0.54 * strength, 0.34, 1);
      slowdownFactor = THREE.MathUtils.lerp(1, minScale, Math.pow(proximity, 0.75));
    }

    // 3. ADS Snap pull
    if (this.snapTimer > 0 && this.snapTargetId === bestTarget.id && input.ads) {
      this.snapTimer = Math.max(0, this.snapTimer - dt);
      const snapPull = Math.min(1, dt * 15 * strength);
      yawDelta += yawError * snapPull;
      pitchDelta += pitchError * snapPull * 0.85;
      snapActive = true;
    } else if (!input.ads) {
      this.snapTimer = 0;
      this.snapTargetId = null;
    }

    // 4. Rotational Aim Assist (active when strafing or giving right-stick input inside bubble)
    const leftStickMag = Math.hypot(input.moveX, input.moveY);
    const rightStickMag = Math.hypot(input.lookX, input.lookY);
    const engagementActive = leftStickMag > 0.16 || rightStickMag > 0.08;

    if (
      settings.aimAssistSnapAndRotation &&
      engagementActive &&
      rawAngle < rotationalCone &&
      bestDist < 38
    ) {
      const bubbleFactor = 1 - rawAngle / rotationalCone;
      const engagementWeight = Math.min(1, leftStickMag * 1.15 + rightStickMag * 0.65);
      // Gentle classic CoD rotational tracking (never snaps 100%, feels buttery smooth)
      const rotRate = (isAds ? 4.4 : 3.2) * strength * bubbleFactor * engagementWeight;
      const maxRotStep = THREE.MathUtils.degToRad(58) * dt * strength;

      yawDelta += THREE.MathUtils.clamp(yawError * rotRate * dt, -maxRotStep, maxRotStep);
      pitchDelta += THREE.MathUtils.clamp(
        pitchError * rotRate * 0.65 * dt,
        -maxRotStep * 0.6,
        maxRotStep * 0.6
      );
      rotationalActive = true;
    }

    return {
      yawDelta,
      pitchDelta,
      slowdownFactor,
      lockedTargetId: rawAngle < slowdownCone ? bestTarget.id : null,
      snapActive,
      rotationalActive,
    };
  }
}
