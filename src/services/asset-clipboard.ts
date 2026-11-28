import type { AssetFileSet, AssetHistoryEntry } from './asset-history';

export const CLIPBOARD_ASSET_LIMIT = 50 * 1024 * 1024;
const FORMAT = 'open-karaoke-asset-group';
const MAX_TEXT_LENGTH = Math.ceil(CLIPBOARD_ASSET_LIMIT / 3) * 4 + 100_000;

interface EncodedFile { name: string; type: string; lastModified: number; data: string }
interface AssetPackage {
  format: typeof FORMAT;
  version: 1;
  metadata: { label: string; songTitle: string; artistName: string; lyricsOffsetMs: number };
  files: { audio: EncodedFile; cover: EncodedFile; lyrics: EncodedFile };
}

async function encodeFile(file: File): Promise<EncodedFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return { name: file.name, type: file.type, lastModified: file.lastModified, data: btoa(parts.join('')) };
}

export async function serializeAssetGroup(entry: AssetHistoryEntry, files: AssetFileSet): Promise<string> {
  if (files.audio.size + files.cover.size + files.lyrics.size > CLIPBOARD_ASSET_LIMIT) throw new Error('三份素材合计超过 50 MB，无法复制到剪贴板。');
  const [audio, cover, lyrics] = await Promise.all([encodeFile(files.audio), encodeFile(files.cover), encodeFile(files.lyrics)]);
  const payload: AssetPackage = {
    format: FORMAT, version: 1,
    metadata: { label: entry.label, songTitle: entry.songTitle ?? '', artistName: entry.artistName ?? '', lyricsOffsetMs: entry.lyricsOffsetMs ?? 0 },
    files: { audio, cover, lyrics },
  };
  return JSON.stringify(payload);
}

export function deserializeAssetGroup(text: string): { metadata: AssetPackage['metadata']; files: AssetFileSet } {
  if (text.length > MAX_TEXT_LENGTH) throw new Error('剪贴板素材组超过 50 MB 限制。');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('剪贴板不是有效的 Open Karaoke 素材组。'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('剪贴板不是有效的 Open Karaoke 素材组。');
  const value = parsed as Partial<AssetPackage>;
  const metadata = value.metadata;
  if (value.format !== FORMAT || value.version !== 1 || !metadata || !value.files
    || typeof metadata.label !== 'string' || metadata.label.length > 256
    || typeof metadata.songTitle !== 'string' || metadata.songTitle.length > 256
    || typeof metadata.artistName !== 'string' || metadata.artistName.length > 256
    || !Number.isFinite(metadata.lyricsOffsetMs) || Math.abs(metadata.lyricsOffsetMs) > 5000) {
    throw new Error('素材组格式或歌曲信息无效。');
  }
  let total = 0;
  const decodeFile = (file: EncodedFile | undefined): File => {
    if (!file || typeof file.name !== 'string' || !file.name || file.name.length > 255 || /[\\/\u0000]/.test(file.name)
      || typeof file.type !== 'string' || file.type.length > 255 || !Number.isFinite(file.lastModified)
      || typeof file.data !== 'string' || file.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(file.data)
      || (file.data.includes('=') && !/^={1,2}$/.test(file.data.slice(file.data.indexOf('='))))) {
      throw new Error('素材组中的文件数据无效。');
    }
    total += file.data.length / 4 * 3 - (file.data.endsWith('==') ? 2 : file.data.endsWith('=') ? 1 : 0);
    if (total > CLIPBOARD_ASSET_LIMIT) throw new Error('剪贴板素材组超过 50 MB 限制。');
    let binary: string;
    try { binary = atob(file.data); } catch { throw new Error('素材组中的文件数据无效。'); }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
  };
  const files = { audio: decodeFile(value.files.audio), cover: decodeFile(value.files.cover), lyrics: decodeFile(value.files.lyrics) };
  return { metadata, files };
}
