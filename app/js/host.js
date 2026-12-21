// Bridge to Sveska.exe: a call is {id, m, a}; the answer comes back as {id, r} or {id, e}.
const wv = window.chrome.webview;
export const DATA = 'https://podaci.example/';
const waiting = new Map();
let count = 0;

export function call(m, a = [], files) {
  return new Promise((ok, no) => {
    waiting.set(++count, { ok, no });
    const msg = { id: count, m, a };
    if (files) wv.postMessageWithAdditionalObjects(msg, files);
    else wv.postMessage(msg);
  });
}

export const before = { close: async () => true };

wv.addEventListener('message', async ({ data }) => {
  if (data.close) return call('close', [await before.close().catch(() => false)]);
  const w = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.e) w.no(new Error(data.e));
  else w.ok(data.r);
});

/* ---------- autosave ---------- */

const dirty = new Map(); // path -> function giving the newest text
let timer, chain = Promise.resolve(), tell = () => {};
export const onSave = f => { tell = f; };

export function saveLater(path, text) {
  dirty.set(path, text);
  tell('wait');
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}

export function flush() {
  clearTimeout(timer);
  return (chain = chain.then(async () => {
    const failed = [];
    for (const [path, text] of dirty) { // a change made while this runs is picked up by the same loop
      dirty.delete(path);
      try { await call('write', [path, text()]); } catch { failed.push([path, text]); }
    }
    for (const [path, text] of failed) if (!dirty.has(path)) dirty.set(path, text);
    if (failed.length) timer = setTimeout(flush, 2000);
    tell(failed.length ? 'error' : 'ok');
    return !failed.length;
  }));
}
