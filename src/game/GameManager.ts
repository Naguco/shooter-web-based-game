import * as THREE from 'three';
import { RealAssets } from '../engine/AssetManager.ts';
import { AudioEngine } from '../engine/AudioEngine.ts';
import { InputManager } from '../engine/InputManager.ts';
import { PhysicsWorld } from '../engine/Physics.ts';
import {
  ControlSettings,
  InputState,
  KillFeedEntry,
  MatchConfig,
  RadarBlip,
  SoundEvent,
  SpawnPoint,
  TargetCandidate,
  Team,
  WeaponSpec,
} from '../engine/types.ts';
import { BotShotEvent, TacticalBot } from './Bot.ts';
import { BuiltMap, buildStrikehouseMap } from './MapBuilder.ts';
import { PlayerController } from './Player.ts';
import { WEAPONS } from './weapons.ts';

interface TracerEffect {
  line: THREE.Line;
  life: number;
  maxLife: number;
}

interface ImpactEffect {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export interface HudCallbacks {
  onHitmarker: (isKill: boolean, isHeadshot: boolean) => void;
  onXpPopup: (label: string, amount: number) => void;
  onStreakBanner: (title: string, subtitle: string) => void;
  onDamageDirection: (angleRad: number) => void;
  onKillFeed: (entries: KillFeedEntry[]) => void;
  onMatchOver: (victory: boolean, kills: number, deaths: number, bestStreak: number) => void;
}

const BOT_CALLSIGNS = [
  'GHOST-01',
  'SOAP',
  'FROST',
  'SANDMAN',
  'LOGAN',
  'HESH',
  'KEEGAN',
  'MERRICK',
  'ROACH',
  'YURI',
  'MAKAROV',
  'RORKE',
];

function computeFalloffDamage(weapon: WeaponSpec, dist: number): number {
  if (dist <= weapon.rangeFalloffStart) return weapon.damage;
  if (dist >= weapon.rangeFalloffEnd) return weapon.damage * weapon.minDamageMult;
  const t = (dist - weapon.rangeFalloffStart) / (weapon.rangeFalloffEnd - weapon.rangeFalloffStart);
  return weapon.damage * THREE.MathUtils.lerp(1, weapon.minDamageMult, t);
}

/**
 * Ray vs vertical cylinder + head sphere intersection for crisp hitscan combat & headshots.
 */
function intersectTarget(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  target: TargetCandidate,
  maxDist: number
): { dist: number; headshot: boolean; point: THREE.Vector3 } | null {
  // 1. Check Head Sphere first (rewarding headshots!)
  const headRadius = 0.24;
  const ocHead = new THREE.Vector3().subVectors(origin, target.headPosition);
  const bHead = ocHead.dot(dir);
  const cHead = ocHead.lengthSq() - headRadius * headRadius;
  const discHead = bHead * bHead - cHead;
  if (discHead >= 0) {
    const t = -bHead - Math.sqrt(discHead);
    if (t > 0.1 && t < maxDist) {
      return {
        dist: t,
        headshot: true,
        point: origin.clone().addScaledVector(dir, t),
      };
    }
  }

  // 2. Check Body Capsule/Sphere approximations (chest + waist)
  const bodyPoints = [
    { pos: target.centerPosition, rad: 0.42 },
    {
      pos: new THREE.Vector3(target.position.x, target.position.y + 0.58, target.position.z),
      rad: 0.38,
    },
  ];

  let closestT = maxDist;
  let hit = false;
  for (const part of bodyPoints) {
    const oc = new THREE.Vector3().subVectors(origin, part.pos);
    const b = oc.dot(dir);
    const c = oc.lengthSq() - part.rad * part.rad;
    const disc = b * b - c;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t > 0.1 && t < closestT) {
        closestT = t;
        hit = true;
      }
    }
  }

  if (!hit) return null;
  return {
    dist: closestT,
    headshot: false,
    point: origin.clone().addScaledVector(dir, closestT),
  };
}

export class GameManager {
  public readonly physics = new PhysicsWorld();
  public readonly map: BuiltMap;
  public readonly player: PlayerController;
  public bots: TacticalBot[] = [];

  public config: MatchConfig = {
    mode: 'ffa',
    difficulty: 'regular',
    botCount: 6,
    primaryWeaponId: 'acr68',
    scoreLimit: 25,
    timeLimitSeconds: 300,
  };

  public matchActive = false;
  public paused = true;
  public timeRemaining = 300;
  public allyScore = 0;
  public enemyScore = 0;
  public playerKills = 0;
  public playerDeaths = 0;
  public playerBestStreak = 0;
  public uavTimer = 0;

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private audio: AudioEngine;
  private inputManager: InputManager;
  private callbacks: HudCallbacks;
  private assets: RealAssets;

  private killFeed: KillFeedEntry[] = [];
  private nextKillId = 1;
  private soundEvents: SoundEvent[] = [];
  private tracers: TracerEffect[] = [];
  private impacts: ImpactEffect[] = [];
  private sharedImpactGeo = new THREE.BoxGeometry(0.055, 0.055, 0.055);
  private sharedSparkMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
  private sharedBloodMat = new THREE.MeshBasicMaterial({ color: 0xcc2929 });

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    audio: AudioEngine,
    inputManager: InputManager,
    assets: RealAssets,
    callbacks: HudCallbacks
  ) {
    this.scene = scene;
    this.camera = camera;
    this.audio = audio;
    this.inputManager = inputManager;
    this.assets = assets;
    this.callbacks = callbacks;

    this.map = buildStrikehouseMap(scene, this.physics, assets);
    this.player = new PlayerController(camera, assets);
  }

  public startMatch(config: MatchConfig): void {
    this.config = { ...config };
    this.matchActive = true;
    this.paused = false;
    this.timeRemaining = config.timeLimitSeconds;
    this.allyScore = 0;
    this.enemyScore = 0;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerBestStreak = 0;
    this.uavTimer = 0;
    this.killFeed = [];
    this.soundEvents = [];
    this.callbacks.onKillFeed([]);

    // Clear old bots
    for (const bot of this.bots) {
      bot.dispose(this.scene);
    }
    this.bots = [];

    // Spawn player
    this.player.team = 'ally';
    const playerSpawn = this.pickBestSpawn('ally', []);
    this.player.spawn(playerSpawn, config.primaryWeaponId);

    // Spawn bots with varied MW3/Ghosts loadouts
    const botWeapons = WEAPONS.filter((w) => w.id !== 'msr');
    const allyCount = config.mode === 'tdm' ? Math.max(1, Math.floor((config.botCount - 1) / 2)) : 0;

    for (let i = 0; i < config.botCount; i++) {
      const team: Team = config.mode === 'tdm' && i < allyCount ? 'ally' : 'enemy';
      const callsign = BOT_CALLSIGNS[i % BOT_CALLSIGNS.length];
      const weapon = botWeapons[i % botWeapons.length];
      const bot = new TacticalBot(
        `bot-${i}`,
        callsign,
        team,
        weapon,
        config.difficulty,
        this.scene,
        this.assets
      );
      const occupied = [this.player.position, ...this.bots.map((b) => b.position)];
      bot.spawn(this.pickBestSpawn(team, occupied));
      this.bots.push(bot);
    }
  }

  public update(dt: number, input: InputState, settings: ControlSettings): void {
    this.map.updateAmbience(dt);
    this.updateEffects(dt);
    if (!this.matchActive || this.paused) return;

    const isFfa = this.config.mode === 'ffa';
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    if (this.uavTimer > 0) this.uavTimer = Math.max(0, this.uavTimer - dt);

    // Prune expired sound events
    const now = performance.now();
    this.soundEvents = this.soundEvents.filter((s) => now - s.timestamp < 900);

    // Gather all target candidates
    const botTargets = this.bots.map((b) => b.getTargetCandidate());
    const playerTarget: TargetCandidate = {
      id: 'player',
      position: this.player.position.clone(),
      centerPosition: this.player.getCenterPosition(),
      headPosition: this.player.getEyePosition(),
      velocity: this.player.velocity.clone(),
      team: this.player.team,
      alive: this.player.alive,
      height: 1.78,
      radius: 0.42,
    };
    const allTargets = [playerTarget, ...botTargets];

    // Update Player
    if (!this.player.alive) {
      this.player.update(
        dt,
        input,
        settings,
        this.physics,
        this.camera,
        this.audio,
        this.inputManager,
        botTargets,
        isFfa
      );
      if (this.player.respawnTimer <= 0) {
        const hostilePositions = this.bots
          .filter((b) => b.alive && (isFfa || b.team !== this.player.team))
          .map((b) => b.position);
        this.player.spawn(this.pickBestSpawn(this.player.team, hostilePositions), this.config.primaryWeaponId);
      }
    } else {
      const shot = this.player.update(
        dt,
        input,
        settings,
        this.physics,
        this.camera,
        this.audio,
        this.inputManager,
        botTargets,
        isFfa
      );

      if (shot) {
        if (!shot.weapon.suppressed) {
          this.soundEvents.push({
            x: shot.origin.x,
            y: shot.origin.y,
            z: shot.origin.z,
            team: this.player.team,
            sourceId: 'player',
            radius: 36,
            timestamp: now,
          });
        }
        this.resolvePlayerShot(shot.origin, shot.direction, shot.weapon, isFfa);
      }
    }

    // Update Bots
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (!bot.alive) {
        bot.update(
          dt,
          this.physics,
          this.map.navNodes,
          allTargets,
          this.soundEvents,
          isFfa,
          this.audio,
          this.player.position
        );
        if (bot.respawnTimer <= 0) {
          const threatPositions = allTargets
            .filter((t) => t.alive && t.id !== bot.id && (isFfa || t.team !== bot.team))
            .map((t) => t.position);
          bot.spawn(this.pickBestSpawn(bot.team, threatPositions));
        }
        continue;
      }

      const botShot = bot.update(
        dt,
        this.physics,
        this.map.navNodes,
        allTargets,
        this.soundEvents,
        isFfa,
        this.audio,
        this.player.position
      );

      if (botShot) {
        if (!botShot.weapon.suppressed) {
          this.soundEvents.push({
            x: botShot.origin.x,
            y: botShot.origin.y,
            z: botShot.origin.z,
            team: bot.team,
            sourceId: bot.id,
            radius: 30,
            timestamp: now,
          });
        }
        this.resolveBotShot(botShot, isFfa);
      }
    }

    // Check Win / Time Limit
    const topEnemyScore = isFfa
      ? Math.max(0, ...this.bots.map((b) => b.kills))
      : this.enemyScore;
    if (isFfa) {
      this.allyScore = this.playerKills;
      this.enemyScore = topEnemyScore;
    }

    if (
      this.allyScore >= this.config.scoreLimit ||
      this.enemyScore >= this.config.scoreLimit ||
      this.timeRemaining <= 0
    ) {
      this.matchActive = false;
      this.paused = true;
      this.inputManager.exitPointerLock();
      const victory = this.allyScore >= this.enemyScore;
      this.callbacks.onMatchOver(victory, this.playerKills, this.playerDeaths, this.playerBestStreak);
    }
  }

  private resolvePlayerShot(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    weapon: WeaponSpec,
    isFfa: boolean
  ): void {
    const maxRange = 95;
    const worldHit = this.physics.raycast(origin, dir, maxRange);
    let endDist = worldHit ? worldHit.distance : maxRange;

    let hitBot: TacticalBot | null = null;
    let isHeadshot = false;
    let hitPoint: THREE.Vector3 | null = null;

    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (!bot.alive) continue;
      if (!isFfa && bot.team === this.player.team) continue;

      const hit = intersectTarget(origin, dir, bot.getTargetCandidate(), endDist);
      if (hit) {
        endDist = hit.dist;
        hitBot = bot;
        isHeadshot = hit.headshot;
        hitPoint = hit.point;
      }
    }

    const tracerStart = origin
      .clone()
      .addScaledVector(dir, 0.7)
      .add(new THREE.Vector3(0, -0.08, 0));
    const tracerEnd = origin.clone().addScaledVector(dir, endDist);
    this.spawnTracer(tracerStart, tracerEnd, weapon.suppressed ? 0x99d6ff : 0xffdb8a);

    if (hitBot && hitPoint) {
      let dmg = computeFalloffDamage(weapon, endDist);
      if (isHeadshot) dmg *= weapon.headshotMultiplier;

      const killed = hitBot.takeDamage(dmg, this.player.position);
      this.spawnImpact(hitPoint, 0xff4433);
      this.audio.playHitmarker(killed, isHeadshot);
      this.callbacks.onHitmarker(killed, isHeadshot);

      if (killed) {
        this.playerKills += 1;
        this.player.currentStreak += 1;
        if (this.player.currentStreak > this.playerBestStreak) {
          this.playerBestStreak = this.player.currentStreak;
        }
        if (!isFfa) this.allyScore += 1;

        const xp = isHeadshot ? 150 : 100;
        this.callbacks.onXpPopup(isHeadshot ? 'HEADSHOT' : 'ELIMINATION', xp);
        this.pushKillFeed('YOU', hitBot.name, weapon.name, isHeadshot, true, false);
        this.checkPlayerStreaks();
      }
    } else if (worldHit) {
      this.spawnImpact(worldHit.point, 0xd8d2c5);
    }
  }

  private resolveBotShot(shot: BotShotEvent, isFfa: boolean): void {
    const maxRange = 75;
    const worldHit = this.physics.raycast(shot.origin, shot.direction, maxRange);
    let endDist = worldHit ? worldHit.distance : maxRange;

    let hitPlayer = false;
    let hitBot: TacticalBot | null = null;
    let hitPoint: THREE.Vector3 | null = null;

    // Check Player
    if (this.player.alive && (isFfa || shot.bot.team !== this.player.team)) {
      const playerCand: TargetCandidate = {
        id: 'player',
        position: this.player.position,
        centerPosition: this.player.getCenterPosition(),
        headPosition: this.player.getEyePosition(),
        velocity: this.player.velocity,
        team: this.player.team,
        alive: true,
        height: 1.78,
        radius: 0.42,
      };
      const pHit = intersectTarget(shot.origin, shot.direction, playerCand, endDist);
      if (pHit) {
        endDist = pHit.dist;
        hitPlayer = true;
        hitPoint = pHit.point;
      }
    }

    // Check Other Bots
    for (let i = 0; i < this.bots.length; i++) {
      const other = this.bots[i];
      if (!other.alive || other.id === shot.bot.id) continue;
      if (!isFfa && other.team === shot.bot.team) continue;

      const bHit = intersectTarget(shot.origin, shot.direction, other.getTargetCandidate(), endDist);
      if (bHit) {
        endDist = bHit.dist;
        hitPlayer = false;
        hitBot = other;
        hitPoint = bHit.point;
      }
    }

    const tracerEnd = shot.origin.clone().addScaledVector(shot.direction, endDist);
    this.spawnTracer(shot.origin, tracerEnd, 0xffaa55);

    if (hitPlayer) {
      const dmg = computeFalloffDamage(shot.weapon, endDist) * shot.damageScale;
      const dx = shot.bot.position.x - this.player.position.x;
      const dz = shot.bot.position.z - this.player.position.z;
      const worldAngle = Math.atan2(-dx, -dz);
      const relAngle = worldAngle - this.player.yaw;
      this.callbacks.onDamageDirection(relAngle);

      const killed = this.player.takeDamage(dmg, shot.bot.name, this.audio, this.inputManager);
      if (killed) {
        this.playerDeaths += 1;
        shot.bot.kills += 1;
        if (!isFfa && shot.bot.team === 'enemy') this.enemyScore += 1;
        this.pushKillFeed(shot.bot.name, 'YOU', shot.weapon.name, false, false, true);
      }
    } else if (hitBot && hitPoint) {
      const dmg = computeFalloffDamage(shot.weapon, endDist) * 0.85;
      const killed = hitBot.takeDamage(dmg, shot.bot.position);
      this.spawnImpact(hitPoint, 0xff4433);
      if (killed) {
        shot.bot.kills += 1;
        if (!isFfa) {
          if (shot.bot.team === 'ally') this.allyScore += 1;
          else this.enemyScore += 1;
        }
        this.pushKillFeed(shot.bot.name, hitBot.name, shot.weapon.name, false, false, false);
      }
    } else if (worldHit) {
      this.spawnImpact(worldHit.point, 0xc9c4b8);
    }
  }

  private checkPlayerStreaks(): void {
    if (this.player.currentStreak === 3) {
      this.uavTimer = 20;
      this.audio.playKillstreakChime();
      this.callbacks.onStreakBanner('UAV ONLINE', '3-KILL STREAK — ENEMY RADAR REVEALED');
    } else if (this.player.currentStreak === 5 && !this.player.specialistActive) {
      this.player.specialistActive = true;
      this.audio.playKillstreakChime();
      this.callbacks.onStreakBanner('SPECIALIST BONUS', '5-KILL STREAK — SLEIGHT OF HAND + QUICKDRAW + MARATHON');
    }
  }

  private pushKillFeed(
    killer: string,
    victim: string,
    weapon: string,
    headshot: boolean,
    killerIsPlayer: boolean,
    victimIsPlayer: boolean
  ): void {
    this.killFeed.unshift({
      id: this.nextKillId++,
      killer,
      victim,
      weapon,
      headshot,
      killerIsPlayer,
      victimIsPlayer,
      timestamp: performance.now(),
    });
    if (this.killFeed.length > 5) this.killFeed.pop();
    this.callbacks.onKillFeed([...this.killFeed]);
  }

  private pickBestSpawn(team: Team, threats: THREE.Vector3[]): SpawnPoint {
    const candidates =
      this.config.mode === 'tdm'
        ? this.map.spawns.filter((s) => s.team === team || s.team === 'neutral')
        : this.map.spawns;

    if (threats.length === 0) {
      return candidates[Math.floor(Math.random() * candidates.length)];
    }

    // Classic CoD spawn-safety heuristic: maximize minimum distance to nearest enemy
    let best = candidates[0];
    let bestScore = -Infinity;

    for (const sp of candidates) {
      let minDist = Infinity;
      for (const threat of threats) {
        const d = Math.hypot(sp.x - threat.x, sp.z - threat.z);
        if (d < minDist) minDist = d;
      }
      const jitter = Math.random() * 4.5;
      if (minDist + jitter > bestScore) {
        bestScore = minDist + jitter;
        best = sp;
      }
    }
    return best;
  }

  public getRadarBlips(): RadarBlip[] {
    const blips: RadarBlip[] = [];
    const isFfa = this.config.mode === 'ffa';
    const uavActive = this.uavTimer > 0;

    blips.push({
      x: this.player.position.x,
      z: this.player.position.z,
      isAlly: true,
      isPlayer: true,
      alpha: 1,
      yaw: this.player.yaw,
    });

    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const isAlly = !isFfa && bot.team === this.player.team;
      if (isAlly) {
        blips.push({
          x: bot.position.x,
          z: bot.position.z,
          isAlly: true,
          isPlayer: false,
          alpha: 0.95,
          yaw: bot.yaw,
        });
      } else if (uavActive || bot.gunfireRadarTimer > 0) {
        const alpha = uavActive ? 0.95 : Math.min(1, bot.gunfireRadarTimer);
        blips.push({
          x: bot.position.x,
          z: bot.position.z,
          isAlly: false,
          isPlayer: false,
          alpha,
          yaw: bot.yaw,
        });
      }
    }
    return blips;
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.78 });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.tracers.push({ line, life: 0.065, maxLife: 0.065 });
  }

  private spawnImpact(point: THREE.Vector3, color: number): void {
    const mat = color === 0xff4433 ? this.sharedBloodMat : this.sharedSparkMat;
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(this.sharedImpactGeo, mat);
      mesh.position.copy(point);
      this.scene.add(mesh);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 4.5,
        1.2 + Math.random() * 2.8,
        (Math.random() - 0.5) * 4.5
      );
      this.impacts.push({ mesh, vel, life: 0.16 + Math.random() * 0.1 });
    }
  }

  private updateEffects(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.scene.remove(tr.line);
        tr.line.geometry.dispose();
        (tr.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      } else {
        (tr.line.material as THREE.LineBasicMaterial).opacity = (tr.life / tr.maxLife) * 0.75;
      }
    }

    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const imp = this.impacts[i];
      imp.life -= dt;
      if (imp.life <= 0) {
        this.scene.remove(imp.mesh);
        this.impacts.splice(i, 1);
      } else {
        imp.vel.y -= 11 * dt;
        imp.mesh.position.addScaledVector(imp.vel, dt);
        imp.mesh.scale.setScalar(Math.max(0.2, imp.life * 4.5));
      }
    }
  }

  /**
   * Classic CoD Target Identification: returns hostile callsign only when player aims close to a visible enemy.
   */
  public getAimedEnemyName(): string | null {
    if (!this.player.alive) return null;
    const isFfa = this.config.mode === 'ffa';
    const eye = this.player.getEyePosition();
    const fwd = new THREE.Vector3(
      -Math.sin(this.player.yaw) * Math.cos(this.player.pitch),
      Math.sin(this.player.pitch),
      -Math.cos(this.player.yaw) * Math.cos(this.player.pitch)
    ).normalize();

    let bestName: string | null = null;
    let bestAngle = 0.085; // ~4.8 degrees around reticle

    for (const bot of this.bots) {
      if (!bot.alive) continue;
      if (!isFfa && bot.team === this.player.team) continue;
      const toBot = bot.getTargetCandidate().centerPosition.sub(eye);
      const dist = toBot.length();
      if (dist > 45) continue;
      const angle = Math.acos(THREE.MathUtils.clamp(fwd.dot(toBot.divideScalar(dist)), -1, 1));
      if (angle < bestAngle && this.physics.hasLineOfSight(eye, bot.getTargetCandidate().centerPosition)) {
        bestAngle = angle;
        bestName = bot.name;
      }
    }
    return bestName;
  }
}
