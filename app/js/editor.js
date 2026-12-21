// The page on screen: zoom, drawing tools, selection, undo, clipboard.
import {
  GRID, adapt, bbox, clamp, closedLine, corners, coverage, cut, flood, hit, inside, isBox, isLine, outline, overlaps,
  rotation, smooth, stretch, stride, thin, touches, trace, transform, union,
} from './geom.js';
import { LH, TINT, drawObj, font, layerOf, measure, onImage, paint } from './draw.js';
import { call, flush } from './host.js';
import { S, emit, newId, opt, saveOpt } from './state.js';

const $ = id => document.getElementById(id);
const view = $('view'), sheet = $('sheet'), pageEl = $('page'), base = $('base'), live = $('live');
const bc = base.getContext('2d', { alpha: false, willReadFrequently: true }); // CPU drawing: finer edges than the GPU, instant partial repaints
const lc = live.getContext('2d');
const r2 = v => Math.round(v * 100) / 100;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

let gesture = null; // what the pressed mouse button is doing
let editing = null; // { o: original or null, t: text object being typed, el: textarea }
let clip = null;    // last copied objects
let space = false, beforePick = 'pen';

/* ---------- showing the page ---------- */

const fitZoom = () => {
  const { w, h } = S.page, W = (view.clientWidth - 34) / w, H = (view.clientHeight - 30) / h;
  return w > h ? Math.min(W, H) : Math.min(W, 1); // upright pages scroll, lying ones fit whole
};

export function show(page) {
  if (S.page) { // a stroke or text still in progress belongs to the page being left
    finish(true);
    commitText();
  }
  const same = S.page && S.page.w === page.w && S.page.h === page.h;
  S.page = page;
  S.sel = new Set();
  S.skip.clear();
  S.temp = null;
  if (!same) S.fit = true;
  if (S.fit) S.zoom = fitZoom();
  size();
  crisp();
  view.scrollTop = 0;
  emit('ui');
  emit('zoom');
}

function size() {
  const d = devicePixelRatio, px = v => Math.round(v * S.zoom * d) / d + 'px'; // whole device pixels: no blur
  pageEl.style.width = px(S.page.w);
  pageEl.style.height = px(S.page.h);
  if (editing) placeText();
  cursor();
  redraw();
}

let later;
const crispSoon = () => { clearTimeout(later); later = setTimeout(crisp, 100); };
function crisp() {
  if (!S.page) return; // closed while the timer was running
  const { w, h } = S.page, k = Math.min(S.zoom * devicePixelRatio, Math.sqrt(26e6 / (w * h)));
  base.width = Math.round(w * k);
  base.height = Math.round(h * k);
  repaint();
}

export function repaint(r) {
  const k = base.width / S.page.w;
  bc.setTransform(1, 0, 0, 1, 0, 0);
  bc.save();
  if (r) {
    const x = Math.floor(r.x * k) - 1, y = Math.floor(r.y * k) - 1;
    const w = Math.ceil((r.x + r.w) * k) + 1 - x, h = Math.ceil((r.y + r.h) * k) + 1 - y;
    bc.beginPath();
    bc.rect(x, y, w, h);
    bc.clip();
    r = { x: x / k, y: y / k, w: w / k, h: h / k };
  }
  bc.setTransform(k, 0, 0, k, 0, 0);
  paint(bc, S.page, { dark: S.dark, k, objs: S.temp ?? S.page.objs, skip: S.skip, rect: r });
  bc.restore();
}
onImage(() => { if (S.page) repaint(); });

export function snapshot() {
  const c = document.createElement('canvas');
  c.width = base.width;
  c.height = base.height;
  c.style.cssText = `width:${pageEl.style.width};height:${pageEl.style.height}`;
  c.getContext('2d').drawImage(base, 0, 0);
  return c;
}

let queued = false;
export function redraw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; drawLive(); });
}

function drawLive() {
  const v = view.getBoundingClientRect(), p = pageEl.getBoundingClientRect(), d = devicePixelRatio;
  const W = Math.round(v.width * d), H = Math.round(v.height * d);
  if (live.width !== W || live.height !== H) { live.width = W; live.height = H; }
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.clearRect(0, 0, W, H);
  if (!S.page) return;
  lc.setTransform(S.zoom * d, 0, 0, S.zoom * d, (p.left - v.left) * d, (p.top - v.top) * d);
  if (gesture?.draw) {
    lc.save();
    if (gesture.onPage) { lc.beginPath(); lc.rect(0, 0, S.page.w, S.page.h); lc.clip(); }
    gesture.draw(lc);
    lc.restore();
  } else if (S.sel.size) drawFrame(lc, picked());
  drawLaser(lc);
}

new ResizeObserver(() => {
  if (!S.page) return;
  if (S.fit) { S.zoom = fitZoom(); size(); crispSoon(); emit('zoom'); }
  redraw();
}).observe(view);
view.addEventListener('scroll', redraw);

export function zoomTo(z, cx, cy) {
  z = clamp(z, 0.25, 6);
  const v = view.getBoundingClientRect(), r = pageEl.getBoundingClientRect();
  cx ??= v.left + view.clientWidth / 2;
  cy ??= v.top + view.clientHeight / 2;
  const x = (cx - r.left) / S.zoom, y = (cy - r.top) / S.zoom;
  S.zoom = z;
  S.fit = false;
  size();
  const n = pageEl.getBoundingClientRect();
  view.scrollBy(n.left + x * z - cx, n.top + y * z - cy); // what is under the cursor stays there
  crispSoon();
  emit('zoom');
}
export function zoomFit() {
  S.fit = true;
  S.zoom = fitZoom();
  size();
  crisp();
  emit('zoom');
}
view.addEventListener('wheel', e => {
  if (!e.ctrlKey || !S.page) return;
  e.preventDefault();
  zoomTo(S.zoom * Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY);
}, { passive: false });

/* ---------- changes and undo ---------- */

const histories = new WeakMap(); // page -> its own undo, so turning pages loses nothing
const hist = () => {
  let h = histories.get(S.page);
  if (!h) histories.set(S.page, h = { undo: [], redo: [] });
  return h;
};

export function commit(objs, sel = []) {
  const h = hist();
  h.undo.push(S.page.objs);
  if (h.undo.length > 300) h.undo.shift();
  h.redo.length = 0;
  swap(objs, sel);
}

function swap(objs, sel = []) {
  const old = new Set(S.page.objs), now = new Set(objs);
  let r = null;
  for (const o of old) if (!now.has(o)) r = union(r, bbox(o));
  for (const o of now) if (!old.has(o)) r = union(r, bbox(o));
  if (!r) for (const o of S.sel) r = union(r, bbox(o)); // only the order changed
  S.page.objs = objs;
  S.sel = new Set(sel);
  if (r) repaint(r);
  redraw();
  emit('change');
  emit('ui');
}

const step = (from, to) => {
  commitText();
  const h = hist();
  if (!h[from].length) return;
  h[to].push(S.page.objs);
  swap(h[from].pop());
};
export const undo = () => step('undo', 'redo');
export const redo = () => step('redo', 'undo');
export const canUndo = () => hist().undo.length > 0;
export const canRedo = () => hist().redo.length > 0;

export const picked = () => S.page.objs.filter(o => S.sel.has(o));
function select(list) {
  S.sel = new Set(list);
  redraw();
  emit('ui');
}
function replace(list, out) {
  const map = new Map(list.map((o, i) => [o, out[i]]));
  commit(S.page.objs.map(o => map.get(o) ?? o), out);
}

/* ---------- tools ---------- */

export function setTool(t) {
  commitText();
  if (t === 'pick' && opt.tool !== 'pick') beforePick = opt.tool;
  opt.tool = t;
  saveOpt();
  if (t !== 'select') S.sel = new Set();
  cursor();
  redraw();
  emit('ui');
}

const TOOLS = {
  select: selectDown,
  pen: (p, e) => inkGesture(p, e, false),
  mark: (p, e) => inkGesture(p, e, true),
  eraser: eraseGesture,
  shape: shapeGesture,
  fill: bucket,
  pick: pickColor,
  text: textDown,
  laser: laserGesture,
};

function inkGesture(p0, e0, mark) {
  const pen = e0.pointerType === 'pen', vary = !mark && (pen || opt.pen.brush);
  const st = vary ? 3 : 2, s = mark ? opt.mark.s : opt.pen.s, px = 1 / S.zoom;
  const raw = [];
  let width = 0.6, last = p0, straight = null;
  const add = p => {
    const d = dist(p, last) / px;
    if (raw.length && d < 0.6) return;
    raw.push(p.x, p.y);
    if (vary) { // a pen's pressure, or for a mouse: faster is thinner
      const want = pen ? 0.3 + p.pr * 1.1 : clamp(1.25 - (d / Math.max(1, p.t - last.t)) * 0.25, 0.35, 1.15);
      width += (want - width) * (pen ? 0.5 : 0.2);
      raw.push((s / 2) * width);
    }
    last = p;
  };
  add(p0);
  const make = done => {
    const o = { t: mark ? 'mark' : 'ink', c: mark ? opt.markColor : opt.color, s };
    if (straight) return { ...o, y: 1, p: [p0.x, p0.y, straight.x, straight.y].map(r2) };
    let p = smooth(raw, st, 2 * px);
    if (!done) return vary ? { ...o, v: 1, p } : { ...o, p };
    if (vary && !pen)
      for (let i = 0; i < Math.min(6, p.length / 12 - 1); i++)
        for (const j of [i * 3 + 2, p.length - 1 - i * 3]) p[j] *= 0.35 + 0.65 * (i / 6); // fine ends, like a brush
    p = thin(p, st, 0.15 * px, 8 * px);
    return vary ? { ...o, v: 1, p } : { ...o, p };
  };
  return {
    onPage: true,
    move(points, e) {
      points.forEach(add);
      straight = e.shiftKey ? snapAngle(p0, points.at(-1)) : null;
    },
    draw: c => drawObj(c, make(false), S.dark),
    up() {
      const o = make(true);
      if (onPaper(o)) commit([...S.page.objs, o]);
    },
  };
}

const onPaper = o => overlaps(bbox(o), { x: 0, y: 0, w: S.page.w, h: S.page.h }); // not somewhere on the desk

const snapAngle = (a, b) => {
  const l = dist(a, b), s = Math.PI / 12, g = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / s) * s;
  return { x: a.x + l * Math.cos(g), y: a.y + l * Math.sin(g) };
};
// Near a crossing of the squares a shape catches it; Ctrl turns that off.
const magnet = (p, e) => {
  if (e.ctrlKey || S.page.bg || (S.page.paper !== 'grid' && S.page.paper !== 'dots')) return p;
  const pull = v => { const g = Math.round(v / GRID) * GRID; return Math.abs(v - g) < 5 / S.zoom ? g : v; };
  return { x: pull(p.x), y: pull(p.y) };
};

function eraseGesture(p0) {
  const start = S.page.objs, whole = opt.eraser.whole, r = opt.eraser.s / 2 / S.zoom;
  let objs = start, last = p0;

  const soften = o => { // a filled area is erased as a bitmap and traced back into polygons at the end
    const b = bbox(o), x = Math.floor(b.x), y = Math.floor(b.y), w = Math.ceil(b.w) + 2, h = Math.ceil(b.h) + 2;
    const bitmap = new OffscreenCanvas(w * 2, h * 2), ctx = bitmap.getContext('2d', { willReadFrequently: true });
    ctx.scale(2, 2);
    ctx.translate(-x, -y);
    drawObj(ctx, { ...o, a: 1 }, S.dark);
    return { ...o, bitmap, ctx, x, y, w, h, q: [[x, y, x + w, y, x + w, y + h, x, y + h]] };
  };
  const harden = o => {
    const { width: W, height: H } = o.bitmap, d = o.ctx.getImageData(0, 0, W, H).data;
    const mask = new Uint8Array(W * H).map((_, i) => (d[i * 4 + 3] > 127 ? 1 : 0));
    const q = trace(mask, W, H).map(p => p.map((v, i) => v / 2 + (i % 2 ? o.y : o.x)));
    return q.length ? [{ t: 'fill', q, c: o.c, a: o.a }] : [];
  };
  const rub = (o, a, b) => {
    if (o.t === 'img' || (o.t === 'text' && !whole)) return [o];
    if (whole) return touches(o, a.x, a.y, b.x, b.y, r) ? [] : [o];
    if (o.t === 'fill') {
      if (!o.bitmap && !touches(o, a.x, a.y, b.x, b.y, r)) return [o];
      const n = o.bitmap ? { ...o } : soften(o), c = n.ctx;
      c.globalCompositeOperation = 'destination-out';
      c.lineCap = 'round';
      c.lineWidth = 2 * r;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y + 0.01);
      c.stroke();
      return [n];
    }
    const reach = r + Math.min(o.s, 6) / 2;
    if (o.t === 'shape') { // a shape that loses a piece becomes plain lines
      const lines = outline(o), left = lines.map(l => cut(closedLine(l), 2, a.x, a.y, b.x, b.y, reach));
      if (!left.some(Boolean) && !(o.f && touches(o, a.x, a.y, b.x, b.y, r))) return [o];
      const ink = lines.flatMap((l, i) => (left[i] ?? [closedLine(l)]).map(p =>
        ({ t: 'ink', p: p.map(r2), c: o.c, s: o.s, y: 1, ...(o.d || l.d ? { d: 1 } : {}) })));
      const closed = lines.filter(l => l.z);
      return o.f && closed.length ? [{ t: 'fill', q: closed.map(l => l.p), c: o.c, a: o.f === 1 ? TINT : 1 }, ...ink] : ink;
    }
    const runs = cut(o.p, stride(o), a.x, a.y, b.x, b.y, reach);
    return runs ? runs.map(p => ({ ...o, p: p.map(r2) })) : [o];
  };
  const wipe = (a, b) => {
    const area = { x: Math.min(a.x, b.x) - r, y: Math.min(a.y, b.y) - r, w: Math.abs(a.x - b.x) + 2 * r, h: Math.abs(a.y - b.y) + 2 * r };
    let dirty = null;
    const next = [];
    for (const o of objs) {
      const left = overlaps(bbox(o), area) ? rub(o, a, b) : [o];
      if (left.length !== 1 || left[0] !== o) dirty = union(dirty, bbox(o));
      next.push(...left);
    }
    if (!dirty) return;
    objs = S.temp = next;
    repaint(dirty);
  };
  wipe(p0, p0);
  return {
    move(points) { for (const p of points) { wipe(last, p); last = p; } },
    up() {
      S.temp = null;
      if (objs !== start) commit(objs.flatMap(o => (o.bitmap ? harden(o) : [o])));
    },
  };
}

/* ---------- shapes ---------- */

const CENTERED = ['axes', 'unit', 'sphere']; // drawn outward from the middle, so the origin lands where you press
const CLICK = { axes: [600, 400], quad: [400, 300], num: [600, 24], table: [400, 200], matrix: [200, 150], det: [150, 150],
  brace: [40, 150], unit: [300, 300], ell: [180, 180], cube: [180, 180], cyl: [140, 200], cone: [160, 200], sphere: [180, 180],
  sine: [400, 160], parab: [200, 200], pyr: [200, 180] };

function shapeGesture(p0, e0) {
  const { k, s, d, f, n, m } = opt.shape, a = magnet(p0, e0);
  const style = { t: 'shape', k, r: 0, c: opt.color, s, d: +d, f, ...(k === 'table' ? { n, m } : {}) };
  let o = null, moved = false;
  const box = (x, y, w, h) => ({ ...style, x: r2(x), y: r2(y), w: r2(w), h: r2(h) });
  const make = (p, e) => {
    let b = magnet(p, e);
    if (isLine(style)) {
      if (e.shiftKey) b = snapAngle(a, p);
      return box(a.x, a.y, b.x - a.x, b.y - a.y);
    }
    let dx = b.x - a.x, dy = b.y - a.y;
    if (e.shiftKey) { const q = Math.max(Math.abs(dx), Math.abs(dy)); dx = q * (Math.sign(dx) || 1); dy = q * (Math.sign(dy) || 1); }
    if (k === 'num') return box(Math.min(a.x, a.x + dx), a.y - 12, Math.max(60, Math.abs(dx)), 24);
    const w = Math.max(6, Math.abs(dx)), h = Math.max(6, Math.abs(dy));
    if (CENTERED.includes(k)) return box(a.x - w, a.y - h, 2 * w, 2 * h);
    return box(Math.min(a.x, a.x + dx), Math.min(a.y, a.y + dy), w, h);
  };
  return {
    onPage: true,
    move(points, e) {
      const p = points.at(-1);
      if (!moved && dist(p, p0) * S.zoom < 4) return;
      moved = true;
      o = make(p, e);
    },
    draw(c) { if (o) drawObj(c, o, S.dark); },
    up() { // a plain click puts down the shape at its usual size
      if (!o && !isLine(style)) {
        const [w, h] = CLICK[k] ?? [220, 160];
        o = k === 'quad' || k === 'num' ? box(a.x, a.y - (k === 'num' ? 12 : h), w, h) : box(a.x - w / 2, a.y - h / 2, w, h);
      }
      if (o && onPaper(o)) commit([...S.page.objs, o]);
    },
  };
}

/* ---------- bucket and pipette ---------- */

function bucket(p) {
  const { w, h } = S.page, x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const line = topAt(p, 1 / S.zoom, o => layerOf(o) === 3 && !(o.t === 'shape' && o.f));
  if (line) { // on a line or a letter: recolour it
    replace([line], [{ ...line, c: opt.color }]);
    return select([]);
  }
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  paint(c, S.page, { paper: false });
  const q = trace(flood(c.getImageData(0, 0, w, h).data, w, h, x, y), w, h);
  if (!q.length) return;
  const o = { t: 'fill', q, c: opt.color, a: opt.fill.tint ? TINT : 1 }, b = bbox(o);
  const near = (u, v) => Math.abs(u - v) < 5;
  const under = S.page.objs.filter(f => { // the same area filled before: replace instead of stacking
    if (f.t !== 'fill' || !inside(f.q, p.x, p.y)) return false;
    const t = bbox(f);
    return near(t.x, b.x) && near(t.y, b.y) && near(t.w, b.w) && near(t.h, b.h);
  });
  commit([...S.page.objs.filter(f => !under.includes(f)), o]);
}

function pickColor(p) {
  const o = topAt(p, 4 / S.zoom, v => v.c);
  let hex = o?.c;
  if (!hex) {
    const k = base.width / S.page.w;
    hex = '#' + [...bc.getImageData(clamp(p.x * k, 0, base.width - 1), clamp(p.y * k, 0, base.height - 1), 1, 1).data.slice(0, 3)]
      .map(v => v.toString(16).padStart(2, '0')).join('');
  }
  setTool(beforePick);
  emit('color', hex);
}

/* ---------- text ---------- */

function textDown(p) {
  const o = topAt(p, 0, v => v.t === 'text');
  if (o || (p.x > 0 && p.y > 0 && p.x < S.page.w && p.y < S.page.h)) editText(o, p);
}

function editText(o, p) {
  const { s, ff, b, i } = opt.text;
  const t = o ? { ...o } : { t: 'text', x: r2(p.x), y: r2(p.y - (s * LH) / 2), w: 0, h: 0, r: 0, text: '', c: opt.color, s, ff, b, i,
    mw: Math.max(160, S.page.w - p.x - 20) };
  const el = document.createElement('textarea');
  el.value = t.text;
  el.spellcheck = false;
  el.setAttribute('aria-label', 'Tekst na strani');
  editing = { o, t, el };
  S.sel = new Set();
  if (o) { S.skip.add(o); repaint(bbox(o)); }
  pageEl.append(el);
  placeText();
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
  redraw();
  emit('ui');
}

function placeText() {
  const { t, el } = editing, z = S.zoom;
  el.style.font = font(t, z);
  Object.assign(el.style, { left: t.x * z + 'px', top: t.y * z + 'px', lineHeight: LH, color: adapt(t.c, S.dark), maxWidth: t.mw * z + 1 + 'px' });
}

export function commitText() {
  if (!editing) return false;
  const { o, t, el } = editing;
  editing = null;
  const text = el.value.replace(/\s+$/, '');
  el.remove();
  const done = text.trim() ? measure({ ...t, text }) : null;
  if (o) {
    S.skip.delete(o);
    if (done && JSON.stringify(done) === JSON.stringify(o)) repaint(bbox(o));
    else commit(S.page.objs.flatMap(v => (v !== o ? [v] : done ? [done] : [])));
  } else if (done) commit([...S.page.objs, done]);
  emit('ui');
  return true;
}
export const editedText = () => editing?.t;

// Colour, size and font changes go to the text being typed, or to everything selected.
export function restyle(patch, only = () => true, dragging = false) {
  if (editing) {
    if (!only(editing.t)) return;
    Object.assign(editing.t, patch(editing.t));
    placeText();
    if (!dragging) editing.el.focus();
    return;
  }
  const list = picked();
  const out = list.map(o => { const n = only(o) ? { ...o, ...patch(o) } : o; return n.t === 'text' ? measure(n) : n; });
  if (list.some(only)) replace(list, out);
}

/* ---------- laser ---------- */

const trail = [];
const FADE = 1100;
function laserGesture(p0) {
  trail.push({ ...p0, at: performance.now(), cut: true });
  return { move(points) { for (const p of points) trail.push({ x: p.x, y: p.y, at: performance.now() }); } };
}
function drawLaser(c) {
  const now = performance.now();
  while (trail.length && now - trail[0].at > FADE) { trail.shift(); if (trail[0]) trail[0].cut = true; }
  if (!trail.length) return;
  c.save();
  c.lineCap = 'round';
  c.strokeStyle = '#ff2d3d';
  c.shadowColor = '#ff2d3d';
  c.shadowBlur = 14;
  trail.forEach((p, i) => {
    const q = p.cut ? p : trail[i - 1], life = 1 - (now - p.at) / FADE;
    c.globalAlpha = Math.min(1, life * 1.6);
    c.lineWidth = (2 + 4 * life) / S.zoom;
    c.beginPath();
    c.moveTo(q.x, q.y);
    c.lineTo(p.x, p.y + 0.01);
    c.stroke();
  });
  c.restore();
  redraw();
}

/* ---------- selection ---------- */

function topAt(p, tol, test = () => true) {
  for (let layer = 3; layer >= 0; layer--)
    for (let i = S.page.objs.length - 1; i >= 0; i--) {
      const o = S.page.objs[i];
      if (layerOf(o) === layer && test(o) && hit(o, p.x, p.y, tol)) return o;
    }
  return null;
}

function frame(list) {
  if (list.length === 1 && isBox(list[0])) { const { x, y, w, h, r = 0 } = list[0]; return { x, y, w, h, r }; }
  return { ...list.reduce((r, o) => union(r, bbox(o)), null), r: 0 };
}
const turn = (f, x, y) => { // a point in the frame's own axes, measured from its middle
  const c = Math.cos(f.r), s = Math.sin(f.r);
  return { x: f.x + f.w / 2 + x * c - y * s, y: f.y + f.h / 2 + x * s + y * c };
};

function handles(list, f) {
  const o = list[0], one = list.length === 1;
  if (one && isLine(o)) return [{ end: 0, x: o.x, y: o.y }, { end: 1, x: o.x + o.w, y: o.y + o.h }];
  const spots = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  if (one) spots.push([1, 0], [-1, 0]);
  if (one && o.t !== 'text') spots.push([0, -1], [0, 1]);
  return [...spots.map(([hx, hy]) => ({ hx, hy, ...turn(f, (hx * f.w) / 2, (hy * f.h) / 2) })),
    { rot: true, ...turn(f, 0, -f.h / 2 - 28 / S.zoom) }];
}

function drawFrame(c, list) {
  if (!list.length) return;
  const f = frame(list), z = S.zoom, accent = getComputedStyle(view).getPropertyValue('--accent');
  c.save();
  c.strokeStyle = accent;
  c.lineWidth = 1.4 / z;
  if (!(list.length === 1 && isLine(list[0]))) {
    c.beginPath();
    corners(f).forEach(([x, y]) => c.lineTo(x, y));
    c.closePath();
    c.stroke();
    const top = turn(f, 0, -f.h / 2), knob = turn(f, 0, -f.h / 2 - 28 / z);
    c.beginPath();
    c.moveTo(top.x, top.y);
    c.lineTo(knob.x, knob.y);
    c.stroke();
  }
  c.fillStyle = '#fff';
  for (const q of handles(list, f)) {
    c.beginPath();
    c.arc(q.x, q.y, (q.rot || q.end !== undefined ? 5.5 : 4.5) / z, 0, 7);
    c.fill();
    c.stroke();
  }
  c.restore();
}

const grab = (p, list) => list.length
  && handles(list, frame(list)).find(q => Math.hypot(q.x - p.x, q.y - p.y) < 11 / S.zoom);

function selectDown(p, e) {
  const list = picked(), h = grab(p, list);
  if (h) return h.rot ? rotateGesture(list, p) : h.end !== undefined ? endGesture(list[0], h.end) : resizeGesture(list, h);
  const o = topAt(p, 6 / S.zoom);
  if (list.length && !e.shiftKey && (S.sel.has(o) || inside([corners(frame(list)).flat()], p.x, p.y))) return moveGesture(list, p, o);
  if (e.shiftKey && o) {
    const next = new Set(S.sel);
    if (!next.delete(o)) next.add(o);
    select(next);
    return null;
  }
  if (o && layerOf(o) === 3) { select([o]); return moveGesture([o], p, o); }
  return marquee(p, e, o); // a drag that starts on a picture selects around it, a click takes the picture
}

// Drag selected objects: they leave the page for the live layer and come back changed.
function reshape(list, p0, change, click) {
  let out = list, moved = false;
  return {
    move(points, e) {
      const p = points.at(-1);
      if (!moved && dist(p, p0) * S.zoom < 3) return;
      if (!moved) {
        moved = true;
        S.skip = new Set(list);
        repaint(list.reduce((r, o) => union(r, bbox(o)), null));
      }
      out = change(p, e);
    },
    draw(c) {
      if (moved) [...out].sort((a, b) => layerOf(a) - layerOf(b)).forEach(o => drawObj(c, o, S.dark));
      drawFrame(c, out);
    },
    up() {
      S.skip.clear();
      if (moved) replace(list, out);
      else click?.();
    },
  };
}
const changed = (o, op) => { const n = transform(o, op); return n.t === 'text' ? measure(n) : n; };

function moveGesture(list, p0, o) {
  return reshape(list, p0, (p, e) => {
    let dx = p.x - p0.x, dy = p.y - p0.y;
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    return list.map(v => transform(v, { m: [1, 0, 0, 1, dx, dy] }));
  }, () => select(o ? [o] : []));
}

function rotateGesture(list, p0) {
  const f = frame(list), cx = f.x + f.w / 2, cy = f.y + f.h / 2, a0 = Math.atan2(p0.y - cy, p0.x - cx);
  return reshape(list, p0, (p, e) => {
    let a = Math.atan2(p.y - cy, p.x - cx) - a0;
    if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
    return list.map(o => changed(o, { m: rotation(a, cx, cy), a }));
  });
}

function resizeGesture(list, { hx, hy }) {
  const f = frame(list), c = Math.cos(f.r), s = Math.sin(f.r), one = list.length === 1 ? list[0] : null;
  const fixed = turn(f, (-hx * f.w) / 2, (-hy * f.h) / 2), from = turn(f, (hx * f.w) / 2, (hy * f.h) / 2);
  return reshape(list, from, (p, e) => {
    const dx = p.x - fixed.x, dy = p.y - fixed.y;
    const size = (v, now) => Math.max(Math.min(8, now), v) / now;
    let sx = hx ? size((dx * c + dy * s) * hx, f.w) : 1, sy = hy ? size((dy * c - dx * s) * hy, f.h) : 1;
    const free = one?.t === 'shape' ? !e.shiftKey : one && one.t !== 'text' && e.shiftKey;
    if (hx && hy && !free) sx = sy = Math.max(sx, sy); // corners keep proportions, Shift does the opposite
    const op = { m: stretch(sx, sy, f.r, fixed.x, fixed.y), sx, sy };
    if (one?.t === 'text' && !hy) return [measure({ ...transform(one, op), mw: f.w * sx })]; // sides set where lines break
    return list.map(o => changed(o, op));
  });
}

function endGesture(o, end) {
  const a = { x: o.x, y: o.y }, b = { x: o.x + o.w, y: o.y + o.h }, fixed = end ? a : b;
  return reshape([o], end ? b : a, (p, e) => {
    const q = e.shiftKey ? snapAngle(fixed, p) : magnet(p, e), [s, t] = end ? [a, q] : [q, b];
    return [{ ...o, x: r2(s.x), y: r2(s.y), w: r2(t.x - s.x), h: r2(t.y - s.y) }];
  });
}

function marquee(p0, e0, o) {
  const path = [p0.x, p0.y], keep = e0.shiftKey ? picked() : [], lasso = opt.select.lasso;
  let p = p0, moved = false;
  return {
    move(points) {
      p = points.at(-1);
      for (const q of points) path.push(q.x, q.y);
      moved ||= dist(p, p0) * S.zoom > 3;
    },
    draw(c) {
      if (!moved) return;
      c.beginPath();
      if (lasso) for (let i = 0; i < path.length; i += 2) c.lineTo(path[i], path[i + 1]);
      else c.rect(p0.x, p0.y, p.x - p0.x, p.y - p0.y);
      c.closePath();
      c.strokeStyle = c.fillStyle = getComputedStyle(view).getPropertyValue('--accent');
      c.globalAlpha = 0.09;
      c.fill();
      c.globalAlpha = 1;
      c.lineWidth = 1.2 / S.zoom;
      c.setLineDash([5 / S.zoom, 4 / S.zoom]);
      c.stroke();
    },
    up() {
      if (!moved) return select(o ? [...keep, o] : keep);
      const x0 = Math.min(p0.x, p.x), x1 = Math.max(p0.x, p.x), y0 = Math.min(p0.y, p.y), y1 = Math.max(p0.y, p.y);
      const test = lasso ? (x, y) => inside([path], x, y) : (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
      select([...keep, ...S.page.objs.filter(v => coverage(v, test) >= 0.5)]);
    },
  };
}

export function removeSelected() {
  if (S.sel.size) commit(S.page.objs.filter(o => !S.sel.has(o)));
}
export function duplicate() {
  const copies = picked().map(o => transform(o, { m: [1, 0, 0, 1, 24, 24] }));
  if (copies.length) commit([...S.page.objs, ...copies], copies);
}
export function reorder(front) {
  const list = picked(), rest = S.page.objs.filter(o => !S.sel.has(o));
  commit(front ? [...rest, ...list] : [...list, ...rest], list);
}

/* ---------- pictures and clipboard ---------- */

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const base64 = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.split(',')[1]);
  r.onerror = no;
  r.readAsDataURL(blob);
});

// Mostly white and grey, like a scan or a screenshot of a page: on dark paper it follows the theme.
function looksLikePaper(bmp) {
  const c = new OffscreenCanvas(40, 40).getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 40, 40);
  c.drawImage(bmp, 0, 0, 40, 40);
  const d = c.getImageData(0, 0, 40, 40).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const lo = Math.min(d[i], d[i + 1], d[i + 2]), hi = Math.max(d[i], d[i + 1], d[i + 2]);
    if (lo > 200 && hi - lo < 30) n++;
  }
  return n > 800;
}

const middle = () => { // of the visible part of the page
  const v = view.getBoundingClientRect(), r = pageEl.getBoundingClientRect();
  return { x: clamp((v.left + v.width / 2 - r.left) / S.zoom, 0, S.page.w), y: clamp((v.top + v.height / 2 - r.top) / S.zoom, 0, S.page.h) };
};

export async function addImage(blob, nth = 0, where = middle()) {
  const page = S.page, nb = S.nb.id;
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, 2800 / Math.max(bmp.width, bmp.height)); // phone photos are far bigger than any page needs
    let ext = EXT[blob.type];
    if (!ext || k < 1) {
      const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      ext = blob.type === 'image/jpeg' ? 'jpg' : 'png';
      blob = await c.convertToBlob({ type: ext === 'jpg' ? 'image/jpeg' : 'image/png', quality: 0.9 });
    }
    const src = `${newId()}.${ext}`;
    await call('writeB64', [`${nb}/slike/${src}`, await base64(blob)]);
    if (S.page !== page) return; // turned the page meanwhile
    const fit = Math.min(1 / (devicePixelRatio * S.zoom), (page.w * 0.8) / bmp.width, (page.h * 0.8) / bmp.height);
    const w = r2(bmp.width * fit), h = r2(bmp.height * fit);
    const x = clamp(where.x - w / 2 + nth * 30, 0, Math.max(0, page.w - w)), y = clamp(where.y - h / 2 + nth * 30, 0, Math.max(0, page.h - h));
    const o = { t: 'img', src, x: r2(x), y: r2(y), w, h, r: 0, doc: looksLikePaper(bmp) };
    setTool('select');
    commit([...page.objs, o], [o]);
  } catch {
    emit('toast', 'Ova slika ne može da se ubaci.');
  }
}

async function copy(cutting) {
  const objs = picked();
  if (!objs.length) return;
  const r = objs.reduce((b, o) => union(b, bbox(o)), null), k = 2;
  const c = new OffscreenCanvas(Math.ceil((r.w + 16) * k), Math.ceil((r.h + 16) * k)), x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.scale(k, k);
  x.translate(8 - r.x, 8 - r.y);
  paint(x, { ...S.page, bg: null }, { objs, k, paper: false });
  clip = { objs, nb: S.nb.id, page: S.page.id, w: c.width, h: c.height, times: 0 };
  if (cutting) removeSelected();
  // As a picture too, for Discord and other programs.
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': c.convertToBlob() })]); } catch { clip.w = 0; }
}

async function pasteObjects() {
  const { objs, nb, page } = clip, off = page === S.page.id ? 24 * ++clip.times : 0;
  if (nb !== S.nb.id)
    for (const o of objs) if (o.t === 'img') await call('copy', [`${nb}/slike/${o.src}`, `${S.nb.id}/slike/${o.src}`]);
  const copies = objs.map(o => transform(o, { m: [1, 0, 0, 1, off, off] }));
  setTool('select');
  commit([...S.page.objs, ...copies], copies);
}

const active = () => S.page && !document.querySelector('dialog[open]');

addEventListener('paste', async e => {
  if (!active() || e.target.matches?.('input,textarea')) return;
  e.preventDefault();
  const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
  const text = e.clipboardData.getData('text/plain').trim();
  if (file) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (clip && bmp && bmp.width === clip.w && bmp.height === clip.h) return pasteObjects(); // our own copy came back
    return addImage(file);
  }
  if (text) {
    const { s, ff, b, i } = opt.text, at = middle();
    const o = measure({ t: 'text', x: 0, y: 0, w: 0, h: 0, r: 0, text, c: opt.color, s, ff, b, i, mw: S.page.w * 0.6 });
    const placed = { ...o, x: r2(Math.max(10, at.x - o.w / 2)), y: r2(Math.max(10, at.y - o.h / 2)) };
    setTool('select');
    return commit([...S.page.objs, placed], [placed]);
  }
  if (clip) pasteObjects();
});

addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault();
  if (!active()) return;
  const r = pageEl.getBoundingClientRect(), at = { x: (e.clientX - r.left) / S.zoom, y: (e.clientY - r.top) / S.zoom };
  [...e.dataTransfer.files].forEach((f, i) => {
    if (f.type.startsWith('image/')) addImage(f, i, at);
    else if (f.type === 'application/pdf') emit('pdf', f);
  });
});

/* ---------- mouse ---------- */

const at = e => {
  const r = pageEl.getBoundingClientRect();
  return { x: (e.clientX - r.left) / S.zoom, y: (e.clientY - r.top) / S.zoom, t: e.timeStamp, pr: e.pressure };
};

sheet.addEventListener('mousedown', e => { if (!e.target.closest('textarea')) e.preventDefault(); }); // no autoscroll, keep focus
addEventListener('contextmenu', e => e.preventDefault()); // the right button erases
addEventListener('mouseup', e => { if (e.button > 2) e.preventDefault(); }); // side buttons turn pages, not browser history

sheet.addEventListener('pointerdown', e => {
  if (gesture || !S.page || e.target.closest('textarea')) return;
  if (e.button === 3 || e.button === 4) return emit('turn', e.button === 3 ? -1 : 1);
  document.activeElement?.blur(); // a button left focused would keep its tooltip and take the next Space
  const wasTyping = commitText(), tool = e.button === 2 ? 'eraser' : opt.tool;
  if (e.button === 1 || space) gesture = pan(e);
  else if (!(wasTyping && tool === 'text')) gesture = TOOLS[tool](at(e), e) ?? null;
  if (!gesture) return;
  if (e.button === 2) cursor('eraser');
  // Blend like the finished stroke will, so nothing jumps when the button is released.
  live.style.mixBlendMode = tool === 'mark' ? (S.dark ? 'screen' : 'multiply') : '';
  sheet.setPointerCapture(e.pointerId);
  redraw();
});
sheet.addEventListener('pointermove', e => {
  if (!gesture) return hover(e);
  const list = e.getCoalescedEvents?.() ?? [];
  gesture.move?.(list.length ? list.map(at) : [at(e)], e);
  redraw();
});
sheet.addEventListener('pointerup', () => finish(true));
sheet.addEventListener('pointercancel', () => finish(false));
sheet.addEventListener('lostpointercapture', () => finish(true)); // the window lost the mouse mid-stroke: keep the stroke
sheet.addEventListener('dblclick', e => {
  const o = opt.tool === 'select' && topAt(at(e), 0, v => v.t === 'text');
  if (o) editText(o);
});

function finish(ok) {
  const g = gesture;
  if (!g) return;
  gesture = null;
  if (ok) g.up?.();
  else { S.skip.clear(); S.temp = null; repaint(); }
  live.style.mixBlendMode = '';
  cursor();
  redraw();
}

function pan(e0) {
  const x = view.scrollLeft, y = view.scrollTop;
  sheet.style.cursor = 'grabbing';
  return { move(_, e) { view.scrollTo(x + e0.clientX - e.clientX, y + e0.clientY - e.clientY); } };
}

function hover(e) {
  if (!S.page || opt.tool !== 'select' || space) return;
  const p = at(e), list = picked(), h = grab(p, list), f = list.length && frame(list);
  let c = 'default';
  if (h?.rot) c = 'grab';
  else if (h && h.end !== undefined) c = 'crosshair';
  else if (h) {
    const a = (Math.atan2(h.hy * f.h, h.hx * f.w) + f.r) * (180 / Math.PI);
    c = ['ew', 'nwse', 'ns', 'nesw'][Math.round((((a % 180) + 180) % 180) / 45) % 4] + '-resize';
  } else if (f && inside([corners(f).flat()], p.x, p.y)) c = 'move';
  else if (topAt(p, 6 / S.zoom)) c = 'pointer';
  sheet.style.cursor = c;
}

const svgCursor = (size, body) => {
  const n = Math.ceil(size) + 4, m = n / 2;
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${n}' height='${n}'>${body(m)}</svg>`)}") ${Math.round(m)} ${Math.round(m)}, crosshair`;
};
export function cursor(tool = opt.tool) {
  const ring = (d, fill, stroke, halo) => svgCursor(d, m => `<circle cx='${m}' cy='${m}' r='${d / 2}' fill='${fill}' stroke='${halo}' stroke-width='3'/><circle cx='${m}' cy='${m}' r='${d / 2}' fill='${fill}' stroke='${stroke}' stroke-width='1.2'/>`);
  const halo = S.dark ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.8)', edge = S.dark ? '#fff' : '#333';
  const z = S.zoom, cap = v => clamp(v, 5, 120);
  sheet.style.cursor = space ? 'grab'
    : tool === 'pen' ? ring(cap(opt.pen.s * z), adapt(opt.color, S.dark), adapt(opt.color, S.dark), halo)
    : tool === 'mark' ? ring(cap(opt.mark.s * z), opt.markColor + '88', edge, 'none')
    : tool === 'eraser' ? ring(cap(opt.eraser.s), 'rgba(255,255,255,.15)', edge, halo)
    : tool === 'laser' ? ring(9, '#ff2d3d', '#ff2d3d', 'rgba(255,45,61,.35)')
    : tool === 'text' ? 'text' : tool === 'select' ? 'default' : 'crosshair';
}

/* ---------- keyboard ---------- */

// Shortcuts also work with the Serbian Cyrillic keyboard on.
const LATIN = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', з: 'z', к: 'k', л: 'l', м: 'm', о: 'o', п: 'p', с: 's', т: 't', ц: 'c', ѕ: 'y', џ: 'x' };
const KEYS = { v: 'select', o: 'pen', m: 'mark', g: 'eraser', k: 'fill', p: 'pick', t: 'text', l: 'laser' };

addEventListener('keydown', e => {
  if (e.key === 'F11') { e.preventDefault(); return call('fullscreen'); }
  if (!active()) return;
  if (e.key === 'Escape') {
    if (gesture) return finish(false);
    if (!commitText() && S.sel.size) select([]);
    return;
  }
  if (gesture || e.target.matches?.('input,textarea,select')) return;
  const pressed = e.key.toLowerCase(), key = LATIN[pressed] ?? pressed, ctrl = e.ctrlKey || e.metaKey;
  const run = fn => { e.preventDefault(); fn(); };
  if (ctrl) {
    if (key === 'z') return run(e.shiftKey ? redo : undo);
    if (key === 'y') return run(redo);
    if (key === 'c') return run(() => copy(false));
    if (key === 'x') return run(() => copy(true));
    if (key === 'd') return run(duplicate);
    if (key === 's') return run(flush);
    if (key === 'a') return run(() => { setTool('select'); select(S.page.objs); });
    if (key === '0') return run(zoomFit);
    if (key === '+' || key === '=') return run(() => zoomTo(S.zoom * 1.2));
    if (key === '-') return run(() => zoomTo(S.zoom / 1.2));
    return;
  }
  if (e.altKey) return;
  const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (arrow && S.sel.size) {
    const n = e.shiftKey ? 10 : 1, list = picked();
    return run(() => replace(list, list.map(o => transform(o, { m: [1, 0, 0, 1, arrow[0] * n, arrow[1] * n] }))));
  }
  if (key === 'pagedown' || key === 'arrowright') return run(() => emit('turn', 1));
  if (key === 'pageup' || key === 'arrowleft') return run(() => emit('turn', -1));
  if (key === 'delete' || key === 'backspace') return run(removeSelected);
  if (key === ' ') return run(() => { if (!space) { space = true; cursor(); } });
  if (key === '+' || key === '-') return run(() => emit('size', key === '+' ? 1 : -1));
  if (key === 's') return run(() => emit('picture'));
  if (key === 'b' || key === 'x') return run(() => emit('shapes', key === 'b' ? 'shape' : 'math'));
  if (/^[0-9]$/.test(key)) return run(() => emit('swatch', (+key + 9) % 10));
  if (KEYS[key]) return run(() => setTool(KEYS[key]));
});
addEventListener('keyup', e => { if (e.key === ' ') { space = false; cursor(); } });
addEventListener('blur', () => { space = false; });

export const themeChanged = () => {
  if (!S.page) return;
  if (editing) placeText();
  cursor();
  repaint();
  redraw();
};
