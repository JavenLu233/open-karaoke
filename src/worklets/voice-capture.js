class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4096);
    this.used = 0;
    this.firstFrame = null;
    this.active = true;
    this.port.onmessage = (event) => {
      if (event.data === 'stop') {
        this.active = false;
        this.flush();
        this.port.postMessage({ type: 'stopped' });
      }
    };
  }

  flush() {
    if (!this.used) return;
    const samples = this.buffer.slice(0, this.used);
    this.port.postMessage({ type: 'samples', samples, firstFrame: this.firstFrame }, [samples.buffer]);
    this.used = 0;
    this.firstFrame = null;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!this.active || !input) return true;
    for (let i = 0; i < input.length; i++) {
      if (this.used === 0) this.firstFrame = currentFrame + i;
      this.buffer[this.used++] = input[i];
      if (this.used === this.buffer.length) this.flush();
    }
    return true;
  }
}
registerProcessor('voice-capture', VoiceCapture);
