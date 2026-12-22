export const VOICE_QUALITIES = {
  compact: { label: '节省空间 · 44.1 kHz / 16 位', sampleRate: 44100, bitDepth: 16 },
  compatible: { label: '常用 · 48 kHz / 16 位', sampleRate: 48000, bitDepth: 16 },
  standard: { label: '标准 · 48 kHz / 24 位（推荐）', sampleRate: 48000, bitDepth: 24 },
  high: { label: '高采样率 · 96 kHz / 24 位', sampleRate: 96000, bitDepth: 24 },
} as const;

export type VoiceQuality = keyof typeof VOICE_QUALITIES;
export const DEFAULT_VOICE_QUALITY: VoiceQuality = 'standard';

export function readVoiceQuality(): VoiceQuality {
  try {
    const value = localStorage.getItem('open-karaoke:voice-quality');
    if (value && Object.hasOwn(VOICE_QUALITIES, value)) return value as VoiceQuality;
  } catch { /* Preferences are optional. */ }
  return DEFAULT_VOICE_QUALITY;
}

export function saveVoiceQuality(value: VoiceQuality): void {
  try { localStorage.setItem('open-karaoke:voice-quality', value); } catch { /* Session only. */ }
}
