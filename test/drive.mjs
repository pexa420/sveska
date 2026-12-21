// Headless Edge (the same engine as WebView2) driven with real mouse and keyboard events over CDP,
// with a file-backed stand-in for the host exe. Used by e2e.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = path.join(import.meta.dirname, '../app');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function start({ width = 1536, height = 881, scale = 1.25, port = 9390, app = APP, origin = 'https://sveska.example', hostToo = {} } = {}) {
  const dir = path.join(os.tmpdir(), `${new URL(origin).hostname}-e2e`), data = path.join(dir, 'Sveske');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  fs.mkdirSync(data, { recursive: true });
  const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(dir, 'edge')}`,
    '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(200);
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { /* still starting */ }
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let id = 0;
  const wait = new Map(), events = {}, errors = [], printed = [];
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, { ok, no, method }); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = ({ data: d }) => {
    const m = JSON.parse(d);
    if (!m.id) return events[m.method]?.(m.params);
    const w = wait.get(m.id);
    wait.delete(m.id);
    if (m.error) w.no(new Error(`${w.method}: ${m.error.message}`));
    else w.ok(m.result);
  };
  events['Runtime.exceptionThrown'] = p => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
  events['Fetch.requestPaused'] = p => {
    const u = new URL(p.request.url), file = path.join(u.host === 'podaci.example' ? data : app, decodeURIComponent(u.pathname));
    if (!fs.existsSync(file)) return send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 404 });
    send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, body: fs.readFileSync(file).toString('base64'),
      responseHeaders: [{ name: 'Content-Type', value: TYPES[path.extname(file)] ?? 'application/octet-stream' }, { name: 'Access-Control-Allow-Origin', value: '*' }] });
  };
  const at = rel => path.join(data, rel);
  const put = (p, bytes) => {
    if (b.failWrites) throw new Error('disk');
    fs.mkdirSync(path.dirname(at(p)), { recursive: true });
    fs.writeFileSync(at(p), bytes);
  };
  const host = {
    list: () => fs.readdirSync(data).filter(d => fs.existsSync(at(`${d}/sveska.json`))).map(d => ({ id: d, meta: fs.readFileSync(at(`${d}/sveska.json`), 'utf8') })),
    files: p => (fs.existsSync(at(p)) ? fs.readdirSync(at(p)) : []),
    read: p => (fs.existsSync(at(p)) ? fs.readFileSync(at(p), 'utf8') : null),
    write: (p, text) => put(p, text),
    writeB64: (p, b64) => put(p, Buffer.from(b64, 'base64')),
    copy: (a, c) => put(c, fs.readFileSync(at(a))),
    recycle: p => fs.rmSync(at(p), { recursive: true, force: true }),
    pdfAsk: () => true,
    pdfPrint: async () => { printed.push(Buffer.from((await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true })).data, 'base64')); },
    pdfOpen: () => 3,
    pdfPage: (i, w, target) => { put(`${target}.png`, b.pdfPage); return { w: 595, h: 842, ext: '.png' }; },
    ...hostToo,
  };
  events['Runtime.bindingCalled'] = async p => {
    const { id: n, m, a } = JSON.parse(p.payload);
    let r = null, e = null;
    try { r = (await host[m]?.(...a)) ?? null; } catch (x) { e = x.message; }
    send('Runtime.evaluate', { expression: `__deliver(${JSON.stringify({ id: n, r, e })})` });
  };
  for (const domain of ['Runtime', 'Page', 'DOM']) await send(`${domain}.enable`);
  await send('Fetch.enable', { patterns: [{ urlPattern: `${origin}/*` }, { urlPattern: 'https://podaci.example/*' }] });
  await send('Runtime.addBinding', { name: '__host' });
  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const heard = []; window.__deliver = d => heard.forEach(f => f({ data: d }));
    const post = m => __host(JSON.stringify(m));
    (window.chrome ??= {}).webview = { postMessage: post, postMessageWithAdditionalObjects: post, addEventListener: (t, f) => heard.push(f) };
  })()` });

  const b = {
    data, errors, printed, failWrites: false, pdfPage: null, send,
    async ev(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    state: e => b.ev(`import('/js/state.js').then(({ S, opt }) => (${e}))`),
    emit: (...a) => b.ev(`import('/js/state.js').then(m => m.emit(...${JSON.stringify(a)}))`),
    objs: () => b.state('S.page.objs'),
    open: async () => { await send('Page.navigate', { url: `${origin}/index.html` }); await sleep(900); },
    shot: async file => fs.writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
    mouse: (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...o }),
    async click(x, y, { button = 'left', count = 1 } = {}) {
      await b.mouse('mouseMoved', x, y);
      for (let i = 1; i <= count; i++) {
        await b.mouse('mousePressed', x, y, { button, clickCount: i, buttons: 1 });
        await b.mouse('mouseReleased', x, y, { button, clickCount: i });
      }
      await sleep(80);
    },
    async drag(pts, { button = 'left', modifiers = 0, hold = false, step = 0 } = {}) {
      const buttons = { left: 1, right: 2, middle: 4 }[button];
      await b.mouse('mouseMoved', ...pts[0], { modifiers });
      await b.mouse('mousePressed', ...pts[0], { button, clickCount: 1, buttons, modifiers });
      for (const p of pts.slice(1)) { await b.mouse('mouseMoved', ...p, { button, buttons, modifiers }); if (step) await sleep(step); }
      if (!hold) await b.mouse('mouseReleased', ...pts.at(-1), { button, clickCount: 1, modifiers });
      await sleep(80);
    },
    async key(key, modifiers = 0) {
      const codes = { Tab: 9, Escape: 27, Delete: 46, Enter: 13, PageDown: 34, PageUp: 33, ArrowLeft: 37, ArrowRight: 39 };
      const o = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0), modifiers };
      const text = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined;
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...o });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...o });
      await sleep(60);
    },
    // Ctrl+C sent as a real key hangs headless Edge (even on an empty page), so some keys go in as DOM events.
    synth: (key, o = {}) => b.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(o)} }))`),
    type: async text => { await send('Input.insertText', { text }); await sleep(60); },
    rect: sel => b.ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left, y: r.top, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`),
    async press(sel) { const r = await b.rect(sel); await b.click(r.cx, r.cy); await sleep(150); },
    async paper() { // page units -> screen, for one point or a list
      const r = await b.rect('#page'), z = await b.state('S.zoom'), one = ([x, y]) => [r.x + x * z, r.y + y * z];
      return p => (typeof p[0] === 'number' ? one(p) : p.map(one));
    },
    async make(name, pick = []) {
      await b.press('.cover.add');
      await sleep(200);
      await b.type(name);
      for (const sel of pick) await b.press(sel);
      await b.key('Enter');
      await sleep(1100);
    },
    stop: async () => { try { await send('Browser.close'); } catch { /* already gone */ } edge.kill(); },
  };
  return b;
}

export const wave = (x, y, w, h, n = 40) => Array.from({ length: n }, (_, i) => [x + (w * i) / (n - 1), y + Math.sin(i / 4) * h]);
