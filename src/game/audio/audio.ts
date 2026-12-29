/** All sound is synthesised with WebAudio, so there are no sample files to license. */
export interface Volumes {
  master: number;
  sfx: number;
  ambience: number;
  ui: number;
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private ambBus!: GainNode;
  private uiBus!: GainNode;
  private noise!: AudioBuffer;
  private wind!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rainGain!: GainNode;
  private city!: GainNode;
  private hornAt = 3;
  private volumes: Volumes = { master: 0.8, sfx: 0.9, ambience: 0.7, ui: 0.7 };

  /** Must be called from a user gesture. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    if (typeof AudioContext === "undefined") return;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    [this.sfxBus, this.ambBus, this.uiBus] = [0, 1, 2].map(() => {
      const g = ctx.createGain();
      g.connect(this.master);
      return g;
    });
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const loop = (type: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.ambBus);
      src.start();
      return [g, f] as const;
    };
    [this.wind, this.windFilter] = loop("bandpass", 500, 0.6);
    [this.rainGain] = loop("highpass", 3200, 0.3);
    [this.city] = loop("lowpass", 190, 0.4);
    this.setVolumes(this.volumes);
  }

  setVolumes(v: Volumes) {
    this.volumes = v;
    if (!this.ctx) return;
    this.master.gain.value = v.master;
    this.sfxBus.gain.value = v.sfx;
    this.ambBus.gain.value = v.ambience;
    this.uiBus.gain.value = v.ui;
  }

  private burst(dur: number, from: number, to: number, gain: number, type: BiquadFilterType = "bandpass", q = 1.2, delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private tone(from: number, to: number, dur: number, gain: number, bus: GainNode | undefined, type: OscillatorType = "sine", delay = 0) {
    const ctx = this.ctx;
    if (!ctx || !bus) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur);
  }

  shoot() { this.burst(0.16, 5200, 900, 0.5); this.tone(1400, 260, 0.1, 0.08, this.sfxBus, "triangle"); }
  attach() { this.burst(0.09, 1800, 300, 0.45, "lowpass", 2, 0.09); this.tone(180, 70, 0.14, 0.2, this.sfxBus, "sine", 0.09); }
  release() { this.burst(0.3, 600, 2400, 0.16, "bandpass", 0.7); }
  jump() { this.burst(0.18, 300, 1100, 0.18, "bandpass", 0.8); }
  land(speed: number) {
    const k = Math.min(1, speed / 40);
    this.tone(110, 40, 0.22, 0.2 + k * 0.5, this.sfxBus);
    this.burst(0.2 + k * 0.2, 900, 120, 0.2 + k * 0.5, "lowpass", 0.6);
  }
  step() { this.burst(0.07, 1100, 280, 0.12, "lowpass", 0.8); }
  punch() { this.burst(0.14, 700, 150, 0.35, "lowpass", 1); }
  collect() { [660, 880, 1320].forEach((f, i) => this.tone(f, f, 0.35, 0.16, this.sfxBus, "sine", i * 0.09)); }
  ui() { this.tone(520, 780, 0.07, 0.09, this.uiBus, "triangle"); }

  update(dt: number, speed: number, altitude: number, rain: number, playing: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const k = Math.min(1, Math.max(0, (speed - 6) / 55));
    this.wind.gain.setTargetAtTime(playing ? k * k * 0.9 + Math.min(0.08, altitude / 2500) : 0.04, ctx.currentTime, 0.2);
    this.windFilter.frequency.setTargetAtTime(350 + k * 1500, ctx.currentTime, 0.2);
    this.rainGain.gain.setTargetAtTime(rain * 0.18, ctx.currentTime, 0.4);
    const low = Math.max(0.12, 1 - altitude / 180);
    this.city.gain.setTargetAtTime(0.5 * low, ctx.currentTime, 0.4);
    this.hornAt -= dt;
    if (this.hornAt <= 0) {
      this.hornAt = 3 + Math.random() * 9;
      const f = 300 + Math.random() * 130;
      // distant traffic horn
      this.tone(f, f * 0.99, 0.35, 0.02 * low, this.ambBus, "square");
      this.tone(f * 1.26, f * 1.25, 0.35, 0.012 * low, this.ambBus, "square");
    }
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
