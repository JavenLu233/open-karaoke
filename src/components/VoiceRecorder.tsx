import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import workletUrl from '../worklets/voice-capture.js?url&no-inline';
import { encodeMonoWav } from '../lib/wav';
import { formatTime } from '../lib/time';
import { readVoiceQuality, saveVoiceQuality, VOICE_QUALITIES, type VoiceQuality } from '../lib/voice-quality';

interface Session {
  stream: MediaStream;
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  node: AudioWorkletNode;
  chunks: Float32Array[];
  bitDepth: 16 | 24;
  playbackStartTime: number;
  startMode: 'beginning' | 'current';
  firstFrame?: number;
  playTime?: number;
  finishing: boolean;
  cleanupListeners: () => void;
}

interface Preview {
  stream: MediaStream;
  context: AudioContext;
  frame: number;
}

interface Props {
  audio: RefObject<HTMLAudioElement | null>;
  title: string;
  hasAudio: boolean;
  videoBusy: boolean;
  onActiveChange: (active: boolean) => void;
  meterTarget: HTMLElement | null;
}

function describeError(error: unknown): string {
  if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) return '麦克风访问被拒绝。请在浏览器站点设置中允许麦克风；如果右侧内置浏览器无法授权，请用 Chrome 或 Edge 打开本页面，并检查 Windows 的麦克风隐私设置。';
  if (error instanceof DOMException && error.name === 'NotFoundError') return '未找到麦克风，请检查设备连接。';
  return error instanceof Error ? error.message : '录音失败，请检查麦克风后重试。';
}

function formatPreciseTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const hundredths = Math.floor((safe % 1) * 100);
  return `${formatTime(safe)}.${String(hundredths).padStart(2, '0')}`;
}

function createVoiceContext(sampleRate: number): AudioContext {
  try { return new AudioContext({ sampleRate }); }
  catch { return new AudioContext(); }
}

function describeCapture(track: MediaStreamTrack, context: AudioContext, quality: VoiceQuality): string {
  const actual = track.getSettings();
  const processing = [actual.echoCancellation, actual.noiseSuppression, actual.autoGainControl];
  const status = processing.every((value) => value === false) ? '已关闭' : processing.some((value) => value === true) ? '部分仍开启' : '无法确认';
  const inputRate = actual.sampleRate ? `${actual.sampleRate} Hz` : '未知';
  const output = `WAV：${context.sampleRate} Hz / ${VOICE_QUALITIES[quality].bitDepth} 位 / 单声道`;
  const conversion = context.sampleRate !== VOICE_QUALITIES[quality].sampleRate ? ' · 未能使用所选采样率' : actual.sampleRate && actual.sampleRate !== context.sampleRate ? ' · 存在采样率转换' : '';
  return `${output} · 浏览器输入轨道：${inputRate} · 浏览器语音处理：${status}${conversion}`;
}

export function VoiceRecorder({ audio, title, hasAudio, videoBusy, onActiveChange, meterTarget }: Props) {
  const sessionRef = useRef<Session | null>(null);
  const previewRef = useRef<Preview | null>(null);
  const previewGeneration = useRef(0);
  const urlRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(true);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [quality, setQuality] = useState<VoiceQuality>(readVoiceQuality);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(false);
  const [previewActive, setPreviewActive] = useState(false);
  const [peak, setPeak] = useState(0);
  const [status, setStatus] = useState('选择麦克风后，可从头或从当前进度录制独立人声。');
  const [settings, setSettings] = useState('');
  const [download, setDownload] = useState<{ url: string; name: string }>();
  const [alignment, setAlignment] = useState('');

  const refreshDevices = useCallback(async () => {
    const list = await navigator.mediaDevices.enumerateDevices();
    if (mountedRef.current) setDevices(list.filter((device) => device.kind === 'audioinput'));
  }, []);

  const stopPreview = useCallback(() => {
    previewGeneration.current += 1;
    const preview = previewRef.current;
    previewRef.current = null;
    if (preview) {
      cancelAnimationFrame(preview.frame);
      preview.stream.getTracks().forEach((track) => track.stop());
      void preview.context.close().catch(() => {});
    }
    if (mountedRef.current) { setPreviewActive(false); setPeak(0); setBusy(false); }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (navigator.mediaDevices) void refreshDevices().catch(() => {});
    return () => {
      mountedRef.current = false;
      stopPreview();
      const session = sessionRef.current;
      if (session) {
        session.cleanupListeners();
        session.stream.getTracks().forEach((track) => track.stop());
        session.node.disconnect();
        session.source.disconnect();
        void session.context.close();
        sessionRef.current = null;
      }
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, [refreshDevices, stopPreview]);

  useEffect(() => {
    if (videoBusy) stopPreview();
  }, [stopPreview, videoBusy]);

  const finish = useCallback(async (reason: string) => {
    const session = sessionRef.current;
    if (!session || session.finishing) return;
    session.finishing = true;
    session.cleanupListeners();
    if (mountedRef.current) { setBusy(true); setStatus('正在生成 WAV…'); }
    audio.current?.pause();
    try {
      const complete = await new Promise<boolean>((resolve) => {
        const timeout = window.setTimeout(() => resolve(false), 3000);
        const original = session.node.port.onmessage;
        session.node.port.onmessage = (event) => {
          if (event.data.type === 'stopped') { window.clearTimeout(timeout); resolve(true); }
          else original?.call(session.node.port, event);
        };
        session.node.port.postMessage('stop');
      });
      if (!session.chunks.length) throw new Error('没有收到麦克风数据，请检查输入设备。');
      const blob = encodeMonoWav(session.chunks, session.context.sampleRate, session.bitDepth);
      if (!mountedRef.current) return;
      const url = URL.createObjectURL(blob);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      const suffix = session.startMode === 'current' ? `-从${formatTime(session.playbackStartTime).replace(':', '分')}秒` : '-从头';
      setDownload({ url, name: `${(title || '人声').replace(/[\\/:*?"<>|]/g, '_')}-人声${suffix}.wav` });
      const lead = session.playTime !== undefined && session.firstFrame !== undefined
        ? Math.max(0, session.playTime - session.firstFrame / session.context.sampleRate) : undefined;
      const position = formatPreciseTime(session.playbackStartTime);
      setAlignment(lead === undefined ? `本段从伴奏约 ${position} 开始；导入 AU 后请听音或观察波形对齐。` : `伴奏约 ${position} 对应人声文件的 ${lead.toFixed(2)} 秒处；声卡延迟可能造成额外偏移，请在 AU 中微调。`);
      setStatus(`${reason} ${complete ? '人声 WAV 已生成，请点击下载保存。' : '采集未正常结束，已保存收到的部分，请检查尾部是否完整。'}`);
    } catch (error) {
      if (mountedRef.current) setStatus(describeError(error));
    } finally {
      session.stream.getTracks().forEach((track) => track.stop());
      session.source.disconnect();
      session.node.disconnect();
      await session.context.close().catch(() => {});
      sessionRef.current = null;
      onActiveChange(false);
      if (mountedRef.current) { setBusy(false); setActive(false); setPeak(0); }
    }
  }, [audio, onActiveChange, title]);

  const startPreview = async (selectedDevice: string, selectedQuality: VoiceQuality = quality) => {
    stopPreview();
    const generation = previewGeneration.current;
    setBusy(true);
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持麦克风，请使用 HTTPS 或 localhost 的 Chrome / Edge。');
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        ...(selectedDevice ? { deviceId: { exact: selectedDevice } } : {}),
        channelCount: { ideal: 1 }, sampleRate: { ideal: VOICE_QUALITIES[selectedQuality].sampleRate },
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
      if (!mountedRef.current || generation !== previewGeneration.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      await refreshDevices();
      context = createVoiceContext(VOICE_QUALITIES[selectedQuality].sampleRate);
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      const silent = context.createGain();
      silent.gain.value = 0;
      source.connect(analyser); analyser.connect(silent); silent.connect(context.destination);
      await context.resume();
      if (!mountedRef.current || generation !== previewGeneration.current) { stream.getTracks().forEach((track) => track.stop()); await context.close(); return; }
      const preview: Preview = { stream, context, frame: 0 };
      previewRef.current = preview;
      const samples = new Float32Array(analyser.fftSize);
      let lastUpdate = 0;
      const update = (time: number) => {
        if (previewRef.current !== preview) return;
        if (time - lastUpdate >= 100) {
          analyser.getFloatTimeDomainData(samples);
          let max = 0;
          for (const sample of samples) max = Math.max(max, Math.abs(sample));
          setPeak(max); lastUpdate = time;
        }
        preview.frame = requestAnimationFrame(update);
      };
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (previewRef.current === preview) { stopPreview(); setStatus('麦克风连接已中断，请检查设备后重新授权。'); }
      }, { once: true });
      preview.frame = requestAnimationFrame(update);
      setPreviewActive(true);
      const track = stream.getAudioTracks()[0];
      if (track) setSettings(describeCapture(track, context, selectedQuality));
      setStatus('麦克风已授权，对着麦克风说话或唱歌，观察输入电平。');
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (context) await context.close().catch(() => {});
      if (mountedRef.current && generation === previewGeneration.current) setStatus(describeError(error));
    } finally { if (mountedRef.current && generation === previewGeneration.current) setBusy(false); }
  };

  const start = async (mode: 'beginning' | 'current') => {
    const player = audio.current;
    if (!player?.src || !navigator.mediaDevices?.getUserMedia) { setStatus('请先载入伴奏，并使用 HTTPS 或 localhost 的 Chrome / Edge。'); return; }
    if (mode === 'current' && (player.ended || (Number.isFinite(player.duration) && player.currentTime >= player.duration))) {
      setStatus('伴奏已到结尾，请先拖动进度或选择从头录制。');
      return;
    }
    stopPreview();
    setBusy(true); onActiveChange(true); setStatus('正在准备麦克风…'); setSettings('');
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    try {
      player.pause();
      if (mode === 'beginning') player.currentTime = 0;
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        channelCount: { ideal: 1 }, sampleRate: { ideal: VOICE_QUALITIES[quality].sampleRate },
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
      if (!mountedRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      await refreshDevices();
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error('没有找到可用的麦克风音轨。');
      context = createVoiceContext(VOICE_QUALITIES[quality].sampleRate);
      await context.audioWorklet.addModule(workletUrl);
      await context.resume();
      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'voice-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      const session: Session = { stream, context, source, node, chunks: [], bitDepth: VOICE_QUALITIES[quality].bitDepth, playbackStartTime: player.currentTime, startMode: mode, finishing: false, cleanupListeners: () => {} };
      sessionRef.current = session;
      setSettings(describeCapture(track, context, quality));
      const firstSamples = new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('麦克风没有返回音频数据，请检查设备。')), 5000);
        node.port.onmessage = (event) => {
          if (event.data.type !== 'samples') return;
          const samples = event.data.samples as Float32Array;
          if (session.firstFrame === undefined) { session.firstFrame = event.data.firstFrame as number; window.clearTimeout(timeout); resolve(); }
          session.chunks.push(samples);
          let max = 0;
          for (const sample of samples) max = Math.max(max, Math.abs(sample));
          if (mountedRef.current) setPeak(max);
        };
      });
      source.connect(node); node.connect(context.destination);
      await firstSamples;
      if (!mountedRef.current) return;
      const onPlaying = () => { session.playTime = session.context.currentTime; session.playbackStartTime = player.currentTime; };
      player.addEventListener('playing', onPlaying, { once: true });
      session.cleanupListeners = () => player.removeEventListener('playing', onPlaying);
      await player.play();
      const onEnd = () => { void finish('伴奏已播放完毕。'); };
      const onPause = () => { void finish('播放已暂停，录音已停止。'); };
      const onSeek = () => { void finish('播放位置发生变化，录音已停止。'); };
      const onTrackEnd = () => { void finish('麦克风连接已中断，已保存收到的录音。'); };
      const onError = () => { void finish('音频采集发生中断。'); };
      player.addEventListener('ended', onEnd); player.addEventListener('pause', onPause);
      player.addEventListener('seeking', onSeek); player.addEventListener('emptied', onSeek);
      track.addEventListener('ended', onTrackEnd); node.addEventListener('processorerror', onError);
      session.cleanupListeners = () => {
        player.removeEventListener('playing', onPlaying); player.removeEventListener('ended', onEnd);
        player.removeEventListener('pause', onPause); player.removeEventListener('seeking', onSeek);
        player.removeEventListener('emptied', onSeek); track.removeEventListener('ended', onTrackEnd);
        node.removeEventListener('processorerror', onError);
      };
      setActive(true); setStatus(`正在从伴奏 ${formatPreciseTime(session.playbackStartTime)} 录制人声，建议佩戴耳机并留意电平不要爆红。`);
    } catch (error) {
      const session = sessionRef.current;
      session?.cleanupListeners(); session?.source.disconnect(); session?.node.disconnect();
      stream?.getTracks().forEach((track) => track.stop());
      if (context) await context.close().catch(() => {});
      sessionRef.current = null;
      onActiveChange(false);
      if (mountedRef.current) { setActive(false); setStatus(describeError(error)); }
    } finally { if (mountedRef.current) setBusy(false); }
  };

  return <>{meterTarget && createPortal(<div className="voice-meter-row"><span>麦克风电平</span><meter min={0} max={1} high={0.9} optimum={0.5} value={peak} aria-label="麦克风输入峰值" /><span className={peak >= 0.98 ? 'voice-meter-warning' : undefined}>{peak >= 0.98 ? '可能爆音' : active || previewActive ? peak > 0 ? `${(20 * Math.log10(peak)).toFixed(1)} dBFS` : '无输入' : '等待麦克风'}</span></div>, meterTarget)}<section className="voice-recorder" aria-label="人声录音">
    <div className="voice-heading"><div><span className="panel-kicker">VOCAL RECORDING</span><h3>人声录音</h3></div><span className="voice-format">WAV / PCM</span></div>
    <p className="voice-copy">戴耳机听伴奏，可选择从头或从当前进度录制；每次录音都会生成独立 WAV。</p>
    <div className="voice-options">
      <label className="export-field"><span>输入设备</span><select value={deviceId} disabled={busy || active || videoBusy} onChange={(event) => { const selected = event.target.value; setDeviceId(selected); if (previewActive) void startPreview(selected); }}><option value="">系统默认麦克风</option>{devices.filter((device) => device.deviceId && device.deviceId !== 'default').map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `麦克风 ${index + 1}`}</option>)}</select></label>
      <button className="voice-authorize" type="button" disabled={busy || active || videoBusy} onClick={() => { if (previewActive) { stopPreview(); setStatus('麦克风预览已关闭。'); } else void startPreview(deviceId); }}>{previewActive ? '关闭麦克风预览' : '授权并测试麦克风'}</button>
    </div>
    <label className="export-field voice-quality" htmlFor="voiceQuality"><span>录音品质</span><select id="voiceQuality" value={quality} disabled={busy || active || videoBusy} onChange={(event) => { const next = event.target.value as VoiceQuality; if (!Object.hasOwn(VOICE_QUALITIES, next)) return; setQuality(next); saveVoiceQuality(next); if (previewActive) void startPreview(deviceId, next); else setSettings(''); }}>
      {Object.entries(VOICE_QUALITIES).map(([key, option]) => <option key={key} value={key}>{option.label}</option>)}
    </select></label>
    <p className="voice-detail">均为无损 PCM；高采样率文件更大，不会恢复麦克风没有采集到的细节。</p>
    <div className="voice-actions">{active ? <button className="record-button is-recording" type="button" disabled={busy} onClick={() => void finish('录音已停止。')}>停止并生成人声 WAV</button> : <><button className="record-button" data-voice-start="beginning" type="button" disabled={busy || videoBusy || !hasAudio} onClick={() => void start('beginning')}>从头录制人声</button><button className="record-button" data-voice-start="current" type="button" disabled={busy || videoBusy || !hasAudio} onClick={() => void start('current')}>从当前进度录制</button></>}{download && <a className="download-link" href={download.url} download={download.name}>下载人声 WAV</a>}</div>
    <p className="voice-status" role="status">{status}</p>
    {settings && <p className="voice-detail">{settings}</p>}
    {download && alignment && <p className="voice-detail">{alignment}</p>}
  </section></>;
}
