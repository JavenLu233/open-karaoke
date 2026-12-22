/** Encode mono floating-point samples as little-endian integer PCM WAV. */
export function encodeMonoWav(chunks: Float32Array[], sampleRate: number, bitDepth: 16 | 24 = 24): Blob {
  const samples = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const bytesPerSample = bitDepth / 8;
  const dataSize = samples * bytesPerSample;
  if (dataSize > 0xffffffff - 36) throw new Error('录音过长，无法生成 WAV 文件。');
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeText = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeText(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true);
  writeText(8, 'WAVE'); writeText(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true); view.setUint16(34, bitDepth, true);
  writeText(36, 'data'); view.setUint32(40, dataSize, true);
  const encoded = chunks.map((chunk) => {
    const bytes = new Uint8Array(chunk.length * bytesPerSample);
    for (let i = 0; i < chunk.length; i++) {
      const sample = Number.isFinite(chunk[i]) ? Math.max(-1, Math.min(1, chunk[i])) : 0;
      const max = bitDepth === 16 ? 0x7fff : 0x7fffff;
      const value = Math.round(sample < 0 ? sample * (max + 1) : sample * max);
      const offset = i * bytesPerSample;
      bytes[offset] = value & 0xff;
      bytes[offset + 1] = (value >> 8) & 0xff;
      if (bitDepth === 24) bytes[offset + 2] = (value >> 16) & 0xff;
    }
    return bytes;
  });
  return new Blob([header, ...encoded], { type: 'audio/wav' });
}
