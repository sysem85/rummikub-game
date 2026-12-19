// Pure Web Audio API cute toy sound effects (no external audio files needed)
class SoundFX {
  private ctx: AudioContext | null = null;
  public enabled = true;

  constructor() {
    const saved = localStorage.getItem('rummikub_sound');
    if (saved === 'off') this.enabled = false;
  }

  private getCtx(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setEnabled(val: boolean) {
    this.enabled = val;
    localStorage.setItem('rummikub_sound', val ? 'on' : 'off');
  }

  private tone(freq: number, duration: number, type: OscillatorType = 'sine', gainVal = 0.12, delay = 0) {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  pop() {
    this.tone(520, 0.09, 'triangle', 0.14);
  }

  place() {
    this.tone(440, 0.08, 'triangle', 0.12, 0);
    this.tone(660, 0.11, 'triangle', 0.13, 0.06);
  }

  draw() {
    this.tone(360, 0.09, 'sine', 0.11, 0);
    this.tone(480, 0.12, 'sine', 0.11, 0.07);
  }

  emoji() {
    this.tone(740, 0.08, 'sine', 0.1, 0);
    this.tone(980, 0.12, 'sine', 0.1, 0.06);
  }

  error() {
    this.tone(240, 0.14, 'sawtooth', 0.07, 0);
    this.tone(190, 0.18, 'sawtooth', 0.07, 0.1);
  }

  celebrate() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.tone(n, 0.22, 'triangle', 0.14, idx * 0.09);
    });
  }
}

export const soundFX = new SoundFX();
