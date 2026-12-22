// Optional Windows smoke test: start Vite, then run this with Node and Edge installed.
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

(async () => {
  const profile = mkdtempSync(join(tmpdir(), 'open-karaoke-smoke-'));
  const browser = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream', 'http://127.0.0.1:5173/',
  ], { stdio: 'ignore' });
  try {
    let tabs;
    for (let i = 0; i < 50; i++) {
      try { tabs = await (await fetch('http://127.0.0.1:9333/json')).json(); if (tabs.some((tab) => tab.type === 'page')) break; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const tab = tabs?.find((item) => item.type === 'page');
    if (!tab) throw new Error('Browser did not start');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => { const message = JSON.parse(event.data); if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); } };
    const call = (method, params = {}) => new Promise((resolve) => { const next = ++id; pending.set(next, resolve); ws.send(JSON.stringify({ id: next, method, params })); });
    const evaluate = async (expression) => {
      const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.result.exceptionDetails) throw new Error(response.result.exceptionDetails.exception?.description || response.result.exceptionDetails.text);
      return response.result.result.value;
    };
    const waitFor = async (expression) => {
      for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise((resolve) => setTimeout(resolve, 100)); }
      throw new Error(`Timed out: ${expression}; status: ${await evaluate("document.querySelector('.voice-status')?.innerText")}`);
    };
    await waitFor("!!document.querySelector('[data-voice-start=beginning]')");
    await evaluate("(()=>{const original=window.fetch.bind(window);window.fetch=(url,...args)=>String(url).includes('/demo/')?Promise.resolve(new Response(String(url).endsWith('.lrc')?'[00:01.00]test':new Uint8Array([1,2,3,4]))):original(url,...args);document.querySelector('.demo-assets button').click();})()");
    await waitFor("!document.querySelector('[data-voice-start=beginning]').disabled");
    await evaluate("navigator.mediaDevices.originalGetUserMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Permission denied','NotAllowedError'))");
    await evaluate("document.querySelector('.voice-authorize').click()");
    await waitFor("document.querySelector('.voice-status')?.innerText.includes('麦克风访问被拒绝')");
    await evaluate("navigator.mediaDevices.getUserMedia=navigator.mediaDevices.originalGetUserMedia");
    await waitFor("!document.querySelector('.voice-authorize').disabled");
    await evaluate("document.querySelector('.voice-authorize').click()");
    await waitFor("document.querySelector('.voice-status')?.innerText.includes('麦克风已授权')");
    await waitFor("document.querySelector('.voice-meter-row meter').value > 0");
    for (const [width, height] of [[1280, 720], [390, 800]]) {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluate("document.querySelector('.lyrics-viewport').scrollIntoView({block:'center'})");
      await new Promise((resolve) => setTimeout(resolve, 300));
      const positions = await evaluate("(()=>{const meter=document.querySelector('.voice-meter-dock').getBoundingClientRect(),lyrics=document.querySelector('.lyrics-viewport').getBoundingClientRect();return {meterTop:meter.top,meterBottom:meter.bottom,lyricsTop:lyrics.top,lyricsBottom:lyrics.bottom,viewport:innerHeight}})()");
      console.log(`${width}x${height} layout:`, positions);
      if (positions.meterTop < 0 || positions.meterBottom > positions.viewport || positions.lyricsBottom <= 0 || positions.lyricsTop >= positions.viewport) throw new Error('Meter and lyrics are not visible together');
      if (process.env.VOICE_LAYOUT_SCREENSHOTS === '1') {
        const screenshot = await call('Page.captureScreenshot', { format: 'png' });
        const path = join(profile, `voice-meter-${width}.png`);
        writeFileSync(path, Buffer.from(screenshot.result.data, 'base64'));
        console.log('Screenshot:', path);
      }
    }
    await call('Emulation.clearDeviceMetricsOverride');
    // Use a generated PCM track so the test does not depend on system Ogg codecs.
    await evaluate("(()=>{const n=48000*5,b=new ArrayBuffer(44+n*2),v=new DataView(b);for(const [o,s] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));v.setUint32(4,36+n*2,true);v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,48000,true);v.setUint32(28,96000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);v.setUint32(40,n*2,true);document.querySelector('audio').src=URL.createObjectURL(new Blob([b],{type:'audio/wav'}));})()");
    for (const [quality, bits] of [['compact', 16], ['compatible', 16], ['standard', 24], ['high', 24]]) {
      await waitFor("!document.querySelector('#voiceQuality').disabled");
      await evaluate(`(()=>{const el=document.querySelector('#voiceQuality');el.value='${quality}';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await waitFor("!document.querySelector('#voiceQuality').disabled");
      await evaluate("document.querySelector('audio').currentTime=2");
      await waitFor("!document.querySelector('audio').seeking");
      await evaluate("window.previousWav=document.querySelector('.voice-actions a')?.href; document.querySelector('[data-voice-start=beginning]').click()");
      await waitFor("!!document.querySelector('.voice-actions .is-recording')");
      if (await evaluate("document.querySelector('audio').currentTime") >= 1.8) throw new Error('Beginning recording did not restart playback');
      await new Promise((resolve) => setTimeout(resolve, 500));
      await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('停止并生成人声 WAV')).click()");
      await waitFor("!!document.querySelector('.voice-actions a') && document.querySelector('.voice-actions a').href !== window.previousWav");
      const wav = await evaluate("(async()=>{const a=document.querySelector('.voice-actions a');const b=await (await fetch(a.href)).arrayBuffer();const v=new DataView(b);return {bytes:b.byteLength,format:v.getUint16(20,true),channels:v.getUint16(22,true),sampleRate:v.getUint32(24,true),bits:v.getUint16(34,true),data:v.getUint32(40,true)};})()");
      console.log(quality, 'WAV:', wav);
      if (wav.format !== 1 || wav.channels !== 1 || wav.bits !== bits || wav.data < 1000 || wav.bytes !== wav.data + 44) throw new Error('Invalid WAV');
      const detail = await evaluate("Array.from(document.querySelectorAll('.voice-detail')).map(e=>e.innerText).find(t=>t.includes('WAV：'))");
      if (!detail?.includes(`${wav.sampleRate} Hz / ${bits} 位`)) throw new Error('Displayed WAV settings do not match the file');
    }
    await waitFor("!document.querySelector('[data-voice-start=current]').disabled");
    await evaluate("document.querySelector('audio').currentTime=2");
    await waitFor("!document.querySelector('audio').seeking");
    await evaluate("window.previousWav=document.querySelector('.voice-actions a').href; document.querySelector('[data-voice-start=current]').click()");
    await waitFor("!!document.querySelector('.voice-actions .is-recording')");
    const currentStart = await evaluate("document.querySelector('audio').currentTime");
    if (currentStart < 2 || currentStart >= 3.8) throw new Error(`Current-position recording started at ${currentStart}`);
    await evaluate("document.querySelector('.voice-actions .is-recording').click()");
    await waitFor("document.querySelector('.voice-actions a')?.href !== window.previousWav");
    const alignment = await evaluate("({hint:Array.from(document.querySelectorAll('.voice-detail')).map(e=>e.innerText).find(t=>t.includes('对应人声文件')),name:document.querySelector('.voice-actions a').download})");
    if (!alignment.hint?.includes('伴奏约 00:02') || !alignment.name.includes('从00分02秒')) throw new Error(`Current-position alignment is incorrect: ${JSON.stringify(alignment)}`);
    console.log('Current-position recording:', alignment);
    await waitFor("!document.querySelector('[data-voice-start=current]').disabled");
    await evaluate("(async()=>{const audio=document.querySelector('audio');audio.currentTime=1;await audio.play()})()");
    await evaluate("window.previousWav=document.querySelector('.voice-actions a').href; window.playingStart=document.querySelector('audio').currentTime; document.querySelector('[data-voice-start=current]').click()");
    await waitFor("!!document.querySelector('.voice-actions .is-recording')");
    if (await evaluate("document.querySelector('audio').currentTime < window.playingStart")) throw new Error('Current-position recording restarted while playback was running');
    await evaluate("document.querySelector('.voice-actions .is-recording').click()");
    await waitFor("document.querySelector('.voice-actions a')?.href !== window.previousWav");
    await waitFor("!document.querySelector('[data-voice-start=current]').disabled");
    await evaluate("document.querySelector('audio').currentTime=document.querySelector('audio').duration");
    await waitFor("!document.querySelector('audio').seeking");
    await evaluate("document.querySelector('[data-voice-start=current]').click()");
    await waitFor("document.querySelector('.voice-status')?.innerText.includes('伴奏已到结尾')");
    if (await evaluate("!!document.querySelector('.voice-actions .is-recording')")) throw new Error('Recording should not start at end of track');
    ws.close();
  } finally { browser.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
