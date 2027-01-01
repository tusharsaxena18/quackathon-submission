// Plays the investor's voice and reports how loud it is, so the ball can move with it.

export class Speaker {
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private volume: GainNode | null = null;
  private quiet = false;
  private samples: Uint8Array<ArrayBuffer> | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private duration = 0;

  /** Browsers only allow sound after a click or key press. False when this visit has not had one yet. */
  async unlock(): Promise<boolean> {
    if (!navigator.userActivation?.hasBeenActive && !this.context) return false;
    return this.resume();
  }

  /** Call from a click. */
  async resume(): Promise<boolean> {
    if (!this.context) {
      this.context = new AudioContext();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 512;
      this.samples = new Uint8Array(this.analyser.fftSize);
      this.volume = this.context.createGain();
      this.volume.gain.value = this.quiet ? 0 : 1;
      this.analyser.connect(this.volume).connect(this.context.destination);
    }
    // Where sound is not allowed, resume() can wait for ever instead of failing.
    await Promise.race([this.context.resume(), new Promise((done) => setTimeout(done, 400))]);
    return this.context.state === 'running';
  }

  /** Silences the voice while it carries on underneath, so that it comes back in the right place. */
  setQuiet(quiet: boolean) {
    this.quiet = quiet;
    // A short fade; a sudden change clicks.
    if (this.context) this.volume?.gain.setTargetAtTime(quiet ? 0 : 1, this.context.currentTime, 0.04);
  }

  /** Starts `from` (0 to 1) of the way in. Returns false when the clip can't be played. */
  async play(clip: ArrayBuffer, onEnd: () => void, from = 0): Promise<boolean> {
    if (!this.context || !this.analyser || this.context.state !== 'running') return false;
    let buffer: AudioBuffer;
    try {
      buffer = await this.context.decodeAudioData(clip.slice(0)); // Decoding empties what it is given.
    } catch {
      return false;
    }
    this.stop();
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null;
      onEnd();
    };
    this.source = source;
    const offset = from * buffer.duration;
    this.startedAt = this.context.currentTime - offset;
    this.duration = buffer.duration;
    source.start(0, offset);
    return true;
  }

  /** Stops without calling onEnd. */
  stop() {
    const source = this.source;
    this.source = null;
    source?.stop();
  }

  get playing(): boolean {
    return this.source !== null;
  }

  /** How much of the clip has been spoken, 0 to 1. */
  get progress(): number {
    return this.source && this.context ? Math.min(1, (this.context.currentTime - this.startedAt) / this.duration) : 0;
  }

  /** 0 to 1. */
  get level(): number {
    if (!this.source || !this.analyser || !this.samples) return 0;
    this.analyser.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (const sample of this.samples) sum += ((sample - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 4.5);
  }

  close() {
    this.stop();
    void this.context?.close();
    this.context = null;
  }
}
