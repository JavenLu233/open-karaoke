import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deserializeAssetGroup, serializeAssetGroup } from '../src/services/asset-clipboard.ts';
import type { AssetFileSet, AssetHistoryEntry } from '../src/services/asset-history.ts';

test('material group round trip preserves the files and track metadata', async () => {
  const files: AssetFileSet = {
    audio: new File([new Uint8Array([0, 255, 128, 1])], '伴奏.mp3', { type: 'audio/mpeg', lastModified: 123 }),
    cover: new File([new Uint8Array([8, 4, 2])], '封面.png', { type: 'image/png', lastModified: 456 }),
    lyrics: new File(['[00:01.20]歌词'], '歌曲.lrc', { type: 'text/plain', lastModified: 789 }),
  };
  const entry: AssetHistoryEntry = { id: 'id', label: '歌曲', createdAt: 1, audioName: files.audio.name, coverName: files.cover.name, lyricsName: files.lyrics.name, songTitle: '歌曲', artistName: '歌手', lyricsOffsetMs: -1200 };
  const result = deserializeAssetGroup(await serializeAssetGroup(entry, files));
  assert.deepEqual(result.metadata, { label: '歌曲', songTitle: '歌曲', artistName: '歌手', lyricsOffsetMs: -1200 });
  for (const kind of ['audio', 'cover', 'lyrics'] as const) {
    assert.equal(result.files[kind].name, files[kind].name);
    assert.equal(result.files[kind].type, files[kind].type);
    assert.equal(result.files[kind].lastModified, files[kind].lastModified);
    assert.deepEqual(new Uint8Array(await result.files[kind].arrayBuffer()), new Uint8Array(await files[kind].arrayBuffer()));
  }
});

test('rejects malformed clipboard data and unsupported versions', () => {
  assert.throws(() => deserializeAssetGroup('not a material group'));
  assert.throws(() => deserializeAssetGroup(JSON.stringify({ format: 'open-karaoke-asset-group', version: 2 })));
  assert.throws(() => deserializeAssetGroup(JSON.stringify({ format: 'open-karaoke-asset-group', version: 1, metadata: { label: 'x', songTitle: '', artistName: '', lyricsOffsetMs: 0 }, files: { audio: { name: 'x.mp3', type: 'audio/mpeg', lastModified: 1, data: 'bad!' } } })));
});
