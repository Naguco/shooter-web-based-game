import * as THREE from 'three';

export type Team = 'ally' | 'enemy' | 'neutral';
export type GameMode = 'ffa' | 'tdm';
export type Difficulty = 'recruit' | 'regular' | 'hardened' | 'veteran';
export type ResponseCurve = 'dynamic' | 'standard' | 'linear';
export type WeaponCategory = 'AR' | 'SMG' | 'SNIPER';

export interface ControlSettings {
  sensitivity: number;
  adsMultiplier: number;
  deadzone: number;
  responseCurve: ResponseCurve;
  aimAssistStrength: number;
  aimAssistSnapAndRotation: boolean;
  invertY: boolean;
}

export interface MatchConfig {
  mode: GameMode;
  difficulty: Difficulty;
  botCount: number;
  primaryWeaponId: string;
  scoreLimit: number;
  timeLimitSeconds: number;
}

export interface StickVector {
  x: number;
  y: number;
}

export interface InputState {
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  mouseDeltaX: number;
  mouseDeltaY: number;
  fire: boolean;
  fireJustPressed: boolean;
  ads: boolean;
  adsJustPressed: boolean;
  sprint: boolean;
  jumpJustPressed: boolean;
  crouchJustPressed: boolean;
  reloadJustPressed: boolean;
  swapJustPressed: boolean;
  weaponSlotPressed: number;
  pauseJustPressed: boolean;
  confirmJustPressed: boolean;
  lbJustPressed: boolean;
  rbJustPressed: boolean;
  usingGamepad: boolean;
  gamepadConnected: boolean;
  gamepadName: string;
  rawLeftStick: StickVector;
  rawRightStick: StickVector;
}

export interface WeaponSpec {
  id: string;
  name: string;
  game: 'MW3' | 'GHOSTS';
  category: WeaponCategory;
  damage: number;
  headshotMultiplier: number;
  fireRateRpm: number;
  magSize: number;
  reserveAmmo: number;
  reloadTime: number;
  adsTime: number;
  adsFov: number;
  hipSpread: number;
  adsSpread: number;
  recoilPitch: number;
  recoilYaw: number;
  recoilRecovery: number;
  moveSpeedMult: number;
  adsMoveSpeedMult: number;
  suppressed: boolean;
  semiAuto: boolean;
  boltAction: boolean;
  scoped: boolean;
  rangeFalloffStart: number;
  rangeFalloffEnd: number;
  minDamageMult: number;
  description: string;
  bodyColor: number;
  accentColor: number;
}

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  tag: string;
}

export interface NavNode {
  id: number;
  x: number;
  y: number;
  z: number;
  neighbors: number[];
  isCover: boolean;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
  team: Team;
}

export interface TargetCandidate {
  id: string;
  position: THREE.Vector3;
  centerPosition: THREE.Vector3;
  headPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  team: Team;
  alive: boolean;
  height: number;
  radius: number;
}

export interface AimAssistResult {
  yawDelta: number;
  pitchDelta: number;
  slowdownFactor: number;
  lockedTargetId: string | null;
  snapActive: boolean;
  rotationalActive: boolean;
}

export interface KillFeedEntry {
  id: number;
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  killerIsPlayer: boolean;
  victimIsPlayer: boolean;
  timestamp: number;
}

export interface RadarBlip {
  x: number;
  z: number;
  isAlly: boolean;
  isPlayer: boolean;
  alpha: number;
  yaw: number;
}

export interface SoundEvent {
  x: number;
  y: number;
  z: number;
  team: Team;
  sourceId: string;
  radius: number;
  timestamp: number;
}
