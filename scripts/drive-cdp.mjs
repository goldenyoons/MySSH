'use strict';
// Drives a running MySSH window over the Chrome DevTools Protocol, so a UI
// change can be checked in the real app instead of by eye.
//
// There is no Playwright here on purpose: this machine is Windows, so the usual
// xvfb + `_electron` recipe does not apply, and Node has a built-in WebSocket
// client, which is all CDP needs.
//
// Launch the app first, with a debugging port:
//
//   $env:PATH = "C:\Program Files\nodejs;$env:PATH"   # electron.cmd shells out to node
//   .\node_modules\.bin\electron.cmd . --remote-debugging-port=9222
//
// then run this against it:
//
//   node scripts/drive-cdp.mjs [screenshot.png]
//
// Electron needs the agent sandbox disabled to start at all: sandboxed, it
// cannot write its disk cache, prints "Unable to create cache" and exits.

const PORT = process.env.MYSSH_CDP_PORT || 9222;

export async function connect() {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'));
  if (!page) throw new Error('MySSH page target not found - is the app running?');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 0;
  const waiting = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    const pending = msg.id && waiting.get(msg.id);
    if (!pending) return;
    waiting.delete(msg.id);
    if (msg.error) pending.reject(new Error(JSON.stringify(msg.error)));
    else pending.resolve(msg.result);
  });

  const send = (method, params = {}) => {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  };

  // Expressions run in the page's global scope, so renderer.js top-level
  // functions (createTab, activateTab, cycleTab) and lexical globals (tabs,
  // activeKey) are all reachable by bare name.
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`page threw: ${JSON.stringify(r.exceptionDetails.exception ?? r.exceptionDetails)}`);
    }
    return r.result.value;
  };

  // `modifiers` is a bitfield: 1 alt, 2 ctrl, 4 meta, 8 shift. A key that
  // produces no text wants rawKeyDown rather than keyDown.
  const key = async ({ key, code, keyCode, modifiers = 0, text }) => {
    const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
    await send('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', text });
    await send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
    await new Promise((r) => setTimeout(r, 150));
  };

  const screenshot = async (file) => {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const fs = await import('node:fs');
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return file;
  };

  await send('Runtime.enable');
  await send('Page.enable');

  return { send, evaluate, key, screenshot, close: () => ws.close() };
}

// Run directly: open three throwaway tabs, walk them with a real Ctrl+Tab and
// report where the selection landed. Tabs are built with createTab() rather
// than a saved profile, so nothing is written to the store.
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`) {
  const app = await connect();

  const setup = await app.evaluate(`(() => {
    for (const t of [...tabs.values()]) closeTab(t);
    const mk = (n) => ({
      id: 'probe-' + n, name: 'Probe ' + n, folder: '',
      host: '10.255.255.1', port: 22, username: 'u',
      authType: 'password', keyPath: '', initialCommand: '',
      antiIdle: { enabled: false, intervalSec: 120, payload: 'null', custom: '' },
      themeName: '',
    });
    window.__keys = [];
    for (let i = 1; i <= 3; i++) window.__keys.push(createTab(mk(i)).key);
    activateTab(window.__keys[0]);
    return { tabCount: tabs.size, focused: document.activeElement?.tagName };
  })()`);
  console.log('setup   :', JSON.stringify(setup));

  await app.key({ key: 'Tab', code: 'Tab', keyCode: 9, modifiers: 2 });
  const after = await app.evaluate('window.__keys.indexOf(activeKey)');
  console.log('ctrl+tab: activeIndex =', after, after === 1 ? '(one step - correct)' : '(WRONG)');

  if (process.argv[2]) console.log('shot    :', await app.screenshot(process.argv[2]));
  app.close();
}
