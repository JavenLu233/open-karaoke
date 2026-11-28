// Optional Windows smoke test: start Vite, then run this with Node and Edge installed.
// Clipboard access is mocked, so the operating system clipboard is not changed.
const { spawn } = require('node:child_process');
const { mkdtempSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

(async () => {
  const profile = mkdtempSync(join(tmpdir(), 'open-karaoke-clipboard-test-'));
  const browser = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  try {
    let port;
    for (let i = 0; i < 100; i++) {
      try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); if (port) break; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!port) throw new Error('Browser did not start');
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const ws = new WebSocket(tabs.find((item) => item.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => { const message = JSON.parse(event.data); if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); } };
    const call = (method, params = {}) => new Promise((resolve) => { const next = ++id; pending.set(next, resolve); ws.send(JSON.stringify({ id: next, method, params })); });
    const evaluate = async (expression) => {
      const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.error || response.result.exceptionDetails) throw new Error(JSON.stringify(response.error || response.result.exceptionDetails));
      return response.result.result.value;
    };
    const waitFor = async (expression) => {
      for (let i = 0; i < 100; i++) { try { if (await evaluate(expression)) return; } catch {} await new Promise((resolve) => setTimeout(resolve, 100)); }
      throw new Error(`Timed out: ${expression}; notice: ${await evaluate("document.querySelector('.notice')?.innerText")}`);
    };
    await call('Page.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.testClipboard = '';
      window.demoRequests = 0;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        write: async items => { window.testClipboard = await (await items[0].getType('text/plain')).text(); },
        writeText: async text => { window.testClipboard = text; },
        readText: async () => window.testClipboard
      } });
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, ...args) => {
        if (String(url).includes('/demo/')) {
          window.demoRequests++;
          if (String(url).endsWith('.lrc')) return Promise.resolve(new Response('[ti:测试歌名]\\n[ar:测试歌手]\\n[00:01.00]测试歌词'));
          return Promise.resolve(new Response(new Uint8Array([1,2,3,4])));
        }
        return realFetch(url, ...args);
      };
    ` });
    await call('Page.navigate', { url: 'http://127.0.0.1:5173/' });
    await waitFor("!!document.querySelector('.demo-assets button')");
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (await evaluate('window.demoRequests') !== 0) throw new Error('Demo assets were requested automatically');
    await evaluate("document.querySelector('.demo-assets button').click()");
    await waitFor("document.querySelector('.asset-history-actions button:nth-child(2)') && !document.querySelector('.asset-history-actions button:nth-child(2)').disabled");
    await evaluate("document.querySelector('.asset-history-actions button:nth-child(2)').click()");
    await waitFor("document.querySelectorAll('.asset-history-item').length === 1");
    await evaluate("document.querySelector('.asset-history-copy-button').click()");
    await waitFor("window.testClipboard && document.querySelector('.notice')?.innerText.includes('已复制')");
    console.log('Copied:', await evaluate("({format:JSON.parse(window.testClipboard).format,metadata:JSON.parse(window.testClipboard).metadata})"));
    await waitFor("!document.querySelector('.history-clipboard > button').disabled");
    await evaluate("document.querySelector('.history-clipboard > button').click()");
    await waitFor("document.querySelectorAll('.asset-history-item').length === 2");
    await evaluate("window.previousAudio = document.querySelector('audio').src; document.querySelector('.asset-history-restore').click()");
    await waitFor("document.querySelector('audio').src !== window.previousAudio");
    await waitFor("document.querySelector('#songTitleInput').value === '测试歌名' && document.querySelector('#artistNameInput').value === '测试歌手'");
    const result = await evaluate("({title:document.querySelector('#songTitleInput').value,artist:document.querySelector('#artistNameInput').value,files:Array.from(document.querySelectorAll('.upload-copy small')).map(e=>e.textContent)})");
    console.log('Restored:', result);
    if (result.title !== '测试歌名' || result.artist !== '测试歌手' || result.files.length !== 3) throw new Error('Restored asset metadata is incorrect');
    await evaluate("window.validClipboard = window.testClipboard; window.testClipboard = 'invalid'");
    await evaluate("document.querySelector('.history-clipboard > button').click()");
    await waitFor("document.querySelector('.notice')?.innerText.includes('导入失败')");
    if (await evaluate("document.querySelectorAll('.asset-history-item').length") !== 2) throw new Error('Invalid clipboard modified history');
    await waitFor("!document.querySelector('#assetClipboardPaste').disabled");
    await evaluate("(()=>{const data=new DataTransfer();data.setData('text/plain',window.validClipboard);document.querySelector('#assetClipboardPaste').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:data}));})()");
    await waitFor("document.querySelectorAll('.asset-history-item').length === 3");
    console.log('Invalid data rejected; manual paste imported.');
    ws.close();
  } finally { browser.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
