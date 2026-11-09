const VOLUME = 0.04;
const GLIDE_SECONDS = 0.01;

/** Plays what a simulated buzzer is doing. A square wave is what its pin actually outputs. */
export class ToneOutput {
  private context: AudioContext | null = null;
  private oscillator: OscillatorNode | null = null;

  play(hz: number): void {
    if (typeof AudioContext === 'undefined') return;
    this.context ??= new AudioContext();
    void this.context.resume();
    if (!this.oscillator) {
      const gain = this.context.createGain();
      gain.gain.value = VOLUME;
      gain.connect(this.context.destination);
      this.oscillator = this.context.createOscillator();
      this.oscillator.type = 'square';
      this.oscillator.frequency.value = hz;
      this.oscillator.connect(gain);
      this.oscillator.start();
    }
    this.oscillator.frequency.setTargetAtTime(hz, this.context.currentTime, GLIDE_SECONDS);
  }

  stop(): void {
    this.oscillator?.stop();
    this.oscillator?.disconnect();
    this.oscillator = null;
  }

  dispose(): void {
    this.stop();
    void this.context?.close();
    this.context = null;
  }
}
