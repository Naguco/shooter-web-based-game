import { WeaponSpec } from './types.ts';

/**
 * Hybrid Web Audio Engine:
 * - Automatically loads custom user/mod weapon audio from `/sounds/<weaponId>.(mp3|wav|ogg)`
 *   or uploaded local files via the in-game Loadout menu.
 * - Provides high-punch layered procedural acoustics tuned to MW3 (ACR 6.8, MP7, MSR)
 *   and Ghosts (integrally suppressed Honey Badger) as an instant built-in engine.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private customBuffers = new Map<string, AudioBuffer>();
  private probedPublicSounds = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.6;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.probedPublicSounds) {
      this.probedPublicSounds = true;
      this.probePublicWeaponSounds(['acr68', 'honey_badger', 'mp7', 'msr']);
    }
  }

  public hasCustomSound(weaponId: string): boolean {
    return this.customBuffers.has(weaponId);
  }

  /**
   * Loads a user-selected local audio file (.mp3/.wav/.ogg) into Web Audio for a specific weapon.
   */
  public async loadCustomWeaponFile(weaponId: string, file: File): Promise<boolean> {
    this.unlock();
    if (!this.ctx) return false;
    const arrayBuffer = await file.arrayBuffer();
    try {
      const decoded = await this.ctx.decodeAudioData(arrayBuffer);
      this.customBuffers.set(weaponId, decoded);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Automatically checks `public/sounds/<weaponId>.(wav|mp3|ogg)` so users can simply drop
   * official MW3/Ghosts audio clips into `public/sounds/` and play immediately.
   */
  private probePublicWeaponSounds(weaponIds: string[]): void {
    const extensions = ['wav', 'mp3', 'ogg'];
    for (const id of weaponIds) {
      this.tryLoadFirstAvailable(id, extensions);
    }
  }

  private async tryLoadFirstAvailable(weaponId: string, extensions: string[]): Promise<void> {
    if (!this.ctx) return;
    for (const ext of extensions) {
      try {
        const res = await fetch(`/sounds/${weaponId}.${ext}`);
        if (!res.ok) continue;
        const contentType = res.headers.get('content-type') ?? '';
        if (contentType.includes('text/html')) continue;
        const buf = await res.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(buf);
        this.customBuffers.set(weaponId, decoded);
        return;
      } catch {
        // File not present or unreadable; continue checking next extension
      }
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public playGunshot(weapon: WeaponSpec, distance = 0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const attenuation = distance <= 1 ? 1 : Math.max(0.04, 1 / (1 + distance * 0.14));
    if (attenuation < 0.05) return;

    // 1. If a custom/official sample is loaded for this weapon, play it with subtle natural pitch variation!
    const custom = this.customBuffers.get(weapon.id);
    if (custom) {
      const src = this.ctx.createBufferSource();
      src.buffer = custom;
      src.playbackRate.value = 0.975 + Math.random() * 0.05;

      const gain = this.ctx.createGain();
      gain.gain.value = attenuation * 0.95;

      if (distance > 6) {
        const distFilter = this.ctx.createBiquadFilter();
        distFilter.type = 'lowpass';
        distFilter.frequency.value = Math.max(700, 5000 - distance * 110);
        src.connect(distFilter);
        distFilter.connect(gain);
      } else {
        src.connect(gain);
      }

      gain.connect(this.masterGain);
      src.start(now);
      return;
    }

    const out = this.ctx.createGain();
    out.gain.value = attenuation * (weapon.suppressed ? 0.58 : 0.95);
    out.connect(this.masterGain);

    // 2. Signature MW3 ACR 6.8 multi-layer dry-metallic 6.8mm acoustic profile
    if (weapon.id === 'acr68') {
      this.playAcr68Layered(now, out);
      return;
    }

    // 3. Other weapon procedural profiles
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const noiseGain = this.ctx.createGain();

    if (weapon.suppressed) {
      // Honey Badger (Ghosts): tight subsonic thwip + bolt clack
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2100, now);
      filter.frequency.exponentialRampToValueAtTime(480, now + 0.085);
      filter.Q.value = 1.8;

      noiseGain.gain.setValueAtTime(0.68, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.092);
    } else if (weapon.category === 'SNIPER') {
      // MSR: thunderous high-caliber boom + crisp crack
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(4600, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.4);

      noiseGain.gain.setValueAtTime(1.25, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    } else {
      // MP7: snappy rapid mechanical bark
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2800, now);
      filter.frequency.exponentialRampToValueAtTime(680, now + 0.085);
      filter.Q.value = 0.9;

      noiseGain.gain.setValueAtTime(0.82, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    }

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.44);

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = weapon.suppressed ? 'triangle' : 'sawtooth';

    let baseFreq = 190;
    let dur = 0.09;
    if (weapon.category === 'SNIPER') {
      baseFreq = 150;
      dur = 0.24;
    } else if (weapon.suppressed) {
      baseFreq = 225;
      dur = 0.062;
    }
    const endFreq = weapon.category === 'SNIPER' ? 30 : 48;

    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);

    oscGain.gain.setValueAtTime(weapon.suppressed ? 0.44 : 0.65, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    if (weapon.boltAction && distance === 0) {
      this.playMechanicalClick(0.32, 920, 0.17);
      this.playMechanicalClick(0.52, 1340, 0.19);
    }
  }

  /**
   * Layered MW3 ACR 6.8 synthesis:
   * - Tight punchy 6.8mm transient snap (1.8kHz–3.6kHz)
   * - Iconic hollow metallic polymer-receiver resonance (~1380 Hz)
   * - Crisp mechanical bolt cycle clack + compact courtyard tail
   */
  private playAcr68Layered(now: number, out: GainNode): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const pitchJitter = 0.97 + Math.random() * 0.06;

    // Layer A: Dry high-punch muzzle crack
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(2450 * pitchJitter, now);
    crackFilter.frequency.exponentialRampToValueAtTime(760, now + 0.075);
    crackFilter.Q.value = 0.85;
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(1.05, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    crack.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(out);
    crack.start(now);
    crack.stop(now + 0.11);

    // Layer B: Tight 6.8mm chest-punch thump
    const punch = this.ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(215 * pitchJitter, now);
    punch.frequency.exponentialRampToValueAtTime(56, now + 0.072);
    const punchGain = this.ctx.createGain();
    punchGain.gain.setValueAtTime(0.78, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    punch.connect(punchGain);
    punchGain.connect(out);
    punch.start(now);
    punch.stop(now + 0.085);

    // Layer C: Signature MW3 ACR crisp metallic bolt/receiver "clack"
    const clack = this.ctx.createOscillator();
    clack.type = 'square';
    clack.frequency.setValueAtTime(1380 * pitchJitter, now + 0.004);
    clack.frequency.exponentialRampToValueAtTime(520, now + 0.032);
    const clackFilter = this.ctx.createBiquadFilter();
    clackFilter.type = 'bandpass';
    clackFilter.frequency.value = 1480;
    clackFilter.Q.value = 2.4;
    const clackGain = this.ctx.createGain();
    clackGain.gain.setValueAtTime(0.28, now + 0.004);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
    clack.connect(clackFilter);
    clackFilter.connect(clackGain);
    clackGain.connect(out);
    clack.start(now + 0.004);
    clack.stop(now + 0.042);

    // Layer D: Tight outdoor courtyard reflection tail
    const tail = this.ctx.createBufferSource();
    tail.buffer = this.noiseBuffer;
    const tailFilter = this.ctx.createBiquadFilter();
    tailFilter.type = 'lowpass';
    tailFilter.frequency.setValueAtTime(1150, now + 0.02);
    tailFilter.frequency.exponentialRampToValueAtTime(280, now + 0.22);
    const tailGain = this.ctx.createGain();
    tailGain.gain.setValueAtTime(0.32, now + 0.02);
    tailGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    tail.connect(tailFilter);
    tailFilter.connect(tailGain);
    tailGain.connect(out);
    tail.start(now + 0.02);
    tail.stop(now + 0.26);
  }

  public playHitmarker(isKill: boolean, isHeadshot: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    if (isHeadshot) {
      filter.frequency.value = 3800;
    } else if (isKill) {
      filter.frequency.value = 3100;
    } else {
      filter.frequency.value = 2500;
    }
    filter.Q.value = 3.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(isKill ? 0.72 : 0.52, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.055);

    if (isHeadshot || isKill) {
      const ping = this.ctx.createOscillator();
      const pingGain = this.ctx.createGain();
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(isHeadshot ? 1680 : 1120, now);
      ping.frequency.exponentialRampToValueAtTime(isHeadshot ? 920 : 540, now + 0.075);
      pingGain.gain.setValueAtTime(0.32, now);
      pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      ping.connect(pingGain);
      pingGain.connect(this.masterGain);
      ping.start(now);
      ping.stop(now + 0.085);
    }
  }

  public playReloadStart(): void {
    this.playMechanicalClick(0, 620, 0.22);
    this.playMechanicalClick(0.18, 420, 0.16);
  }

  public playReloadComplete(): void {
    this.playMechanicalClick(0, 960, 0.25);
    this.playMechanicalClick(0.11, 1480, 0.22);
  }

  public playMechanicalClick(delaySec: number, freq: number, vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.4, now + 0.035);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  public playFootstep(sprinting: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = sprinting ? 480 : 320;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(sprinting ? 0.16 : 0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.08);
  }

  public playSlide(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, now);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.38);
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.44);
  }

  public playDamageTaken(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playKillstreakChime(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [660, 880, 1175];
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.085;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], start);
      gain.gain.setValueAtTime(0.22, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.18);
    }
  }
}
