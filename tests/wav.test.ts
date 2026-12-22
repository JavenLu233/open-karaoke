import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeMonoWav } from '../src/lib/wav.ts';

test('encodes 24-bit mono PCM with the correct header, clipping and chunk order', async () => {
  const wav = encodeMonoWav([new Float32Array([-1, -0.5, 0]), new Float32Array([0.5, 1, 2])], 48000);
  const data = new DataView(await wav.arrayBuffer());
  const text = (offset: number, length: number) => String.fromCharCode(...new Uint8Array(data.buffer, offset, length));
  assert.equal(wav.type, 'audio/wav');
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(data.getUint32(4, true), 54);
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(data.getUint16(20, true), 1);
  assert.equal(data.getUint16(22, true), 1);
  assert.equal(data.getUint32(24, true), 48000);
  assert.equal(data.getUint32(28, true), 144000);
  assert.equal(data.getUint16(34, true), 24);
  assert.equal(data.getUint32(40, true), 18);
  assert.deepEqual(Array.from(new Uint8Array(data.buffer, 44)), [0, 0, 128, 0, 0, 192, 0, 0, 0, 0, 0, 64, 255, 255, 127, 255, 255, 127]);
});

test('encodes 16-bit mono PCM with correct samples and sample-rate metadata', async () => {
  const wav = encodeMonoWav([new Float32Array([-1, -0.5, 0, 0.5, 1, 2])], 44100, 16);
  const data = new DataView(await wav.arrayBuffer());
  assert.equal(data.getUint32(4, true), 48);
  assert.equal(data.getUint16(20, true), 1);
  assert.equal(data.getUint16(22, true), 1);
  assert.equal(data.getUint32(24, true), 44100);
  assert.equal(data.getUint32(28, true), 88200);
  assert.equal(data.getUint16(32, true), 2);
  assert.equal(data.getUint16(34, true), 16);
  assert.equal(data.getUint32(40, true), 12);
  assert.deepEqual(Array.from({ length: 6 }, (_, index) => data.getInt16(44 + index * 2, true)), [-32768, -16384, 0, 16384, 32767, 32767]);
});
