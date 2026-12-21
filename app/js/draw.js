// Turns page objects into pixels (canvas) and into SVG for the PDF.
import { GRID, RULE, adapt, bbox, outline, overlaps, stride, wrap } from './geom.js';
import { DATA } from './host.js';

export const PAPER = ['#fffefb', '#1f2227']; // light, dark
const LINES = ['rgba(52,92,158,.17)', 'rgba(150,182,232,.13)'];
const DOTS = ['rgba(52,92,158,.38)', 'rgba(150,182,232,.3)'];
const LAYER = { img: 0, fill: 1, mark: 2, ink: 3, shape: 3, text: 3 }; // ink always reads above pictures and colour
export const layerOf = o => LAYER[o.t];
export const TINT = 0.2;

/* ---------- paths ---------- */

const pairs = p => { let d = 'M'; for (let i = 0; i < p.length; i += 2) d += (i ? 'L' : '') + p[i] + ' ' + p[i + 1]; return d; };
const n2 = v => Math.round(v * 100) / 100;

function strokeD(o) {
  const p = o.p, n = p.length / stride(o);
  if (o.v) { // every piece winds the same way, so the union has no holes
    let d = '';
    for (let i = 0; i < p.length; i += 3) {
      const [x, y, r] = [p[i], p[i + 1], Math.max(0.2, p[i + 2])];
      d += `M${n2(x - r)} ${y}a${r} ${r} 0 1 0 ${n2(2 * r)} 0a${r} ${r} 0 1 0 ${n2(-2 * r)} 0Z`;
      if (i + 3 < p.length) {
        const [X, Y, R] = [p[i + 3], p[i + 4], Math.max(0.2, p[i + 5])], l = Math.hypot(X - x, Y - y) || 1;
        const nx = -(Y - y) / l, ny = (X - x) / l;
        d += `M${n2(x + nx * r)} ${n2(y + ny * r)}L${n2(X + nx * R)} ${n2(Y + ny * R)}L${n2(X - nx * R)} ${n2(Y - ny * R)}L${n2(x - nx * r)} ${n2(y - ny * r)}Z`;
      }
    }
    return d;
  }
  if (n === 1) return `M${p[0]} ${p[1]}h.01`;
  if (o.y || n === 2) return pairs(p);
  let d = `M${p[0]} ${p[1]}`;
  for (let i = 2; i < p.length - 2; i += 2) d += `Q${p[i]} ${p[i + 1]} ${n2((p[i] + p[i + 2]) / 2)} ${n2((p[i + 1] + p[i + 3]) / 2)}`;
  return d + `L${p[p.length - 2]} ${p[p.length - 1]}`;
}

// {line, dashed, fill}: path data for every kind of drawn object.
const partsCache = new WeakMap();
function parts(o) {
  let v = partsCache.get(o);
  if (!v) {
    if (o.t === 'fill') v = { fill: o.q.map(p => pairs(p) + 'Z').join('') };
    else if (o.t === 'shape') {
      const join = ls => ls.map(l => pairs(l.p.map(n2)) + (l.z ? 'Z' : '')).join('');
      const ls = outline(o);
      v = { line: join(ls.filter(l => !l.d)), dashed: join(ls.filter(l => l.d)), fill: o.f ? join(ls.filter(l => l.z)) : '' };
    } else v = o.v ? { fill: strokeD(o) } : { line: strokeD(o) };
    for (const k of ['line', 'dashed', 'fill']) if (v[k]) v[k + '2'] = new Path2D(v[k]);
    partsCache.set(o, v);
  }
  return v;
}
const dashOf = s => [s * 2.4 + 4, s * 1.8 + 4];

/* ---------- text ---------- */

export const LH = 1.35;
export const FONTS = {
  ui: ['Obična', '"Segoe UI Variable Text","Segoe UI",sans-serif'],
  pen: ['Rukopis', '"Segoe Print","Ink Free",cursive'],
  serif: ['Knjiška', 'Cambria,Georgia,serif'],
  mono: ['Kod', 'Consolas,monospace'],
};
export const font = (o, k = 1) => `${o.i ? 'italic ' : ''}${o.b ? 700 : 400} ${o.s * k}px ${FONTS[o.ff][1]}`;
const ruler = new OffscreenCanvas(1, 1).getContext('2d');
const layouts = new WeakMap();

export function layout(o) {
  let l = layouts.get(o);
  if (!l) {
    ruler.font = font(o);
    const width = s => ruler.measureText(s).width;
    const lines = wrap(o.text, o.mw, width);
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ruler.measureText('M');
    l = { lines, w: Math.max(o.s / 2, ...lines.map(width)), h: lines.length * LH * o.s, base: (LH * o.s - up - down) / 2 + up };
    layouts.set(o, l);
  }
  return l;
}

// The text object with its real size; a turned box keeps its top-left corner in place.
export function measure(o) {
  const { w, h } = layout(o), c = Math.cos(o.r || 0), s = Math.sin(o.r || 0);
  const cx = o.x + o.w / 2 + ((w - o.w) / 2) * c - ((h - o.h) / 2) * s;
  const cy = o.y + o.h / 2 + ((w - o.w) / 2) * s + ((h - o.h) / 2) * c;
  return { ...o, w: n2(w), h: n2(h), x: n2(cx - w / 2), y: n2(cy - h / 2) };
}

/* ---------- pictures ---------- */

const images = new Map();
let folder = '', arrived = () => {};
export const onImage = fn => { arrived = fn; };
export function useFolder(id) { folder = id; images.clear(); }
const urlOf = src => `${DATA}${encodeURIComponent(folder)}/slike/${src}`;

function entry(src) {
  const url = urlOf(src);
  let e = images.get(url);
  if (!e) {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // the bucket and the pipette read pixels back
    e = { img, ready: new Promise(ok => { img.onload = img.onerror = ok; }) };
    img.src = url;
    images.set(url, e);
    e.ready.then(() => arrived());
  }
  return e;
}
const sources = page => [page.bg, ...page.objs.filter(o => o.t === 'img').map(o => o.src)].filter(Boolean);
export const imagesReady = page => Promise.all(sources(page).map(s => entry(s).ready));

// Black text on white turns into light text on dark, colours keep their hue.
const negatives = []; // a scanned page is ~18 MB as pixels, so only the last few are kept
function negative(e) {
  if (!e.dark) {
    e.dark = new OffscreenCanvas(e.img.naturalWidth, e.img.naturalHeight);
    const c = e.dark.getContext('2d');
    c.filter = 'invert(1) hue-rotate(180deg)';
    c.drawImage(e.img, 0, 0);
    if (negatives.push(e) > 4) negatives.shift().dark = null;
  }
  return e.dark;
}

function picture(c, src, doc, dark, x, y, w, h) {
  const e = entry(src);
  if (!e.img.complete || !e.img.naturalWidth) return;
  c.imageSmoothingQuality = 'high';
  if (doc && dark) c.globalCompositeOperation = 'screen'; // its black background becomes the paper
  c.drawImage(doc && dark ? negative(e) : e.img, x, y, w, h);
}

/* ---------- canvas ---------- */

export function drawObj(c, o, dark) {
  c.save();
  c.lineCap = c.lineJoin = 'round';
  if (o.t === 'img' || o.t === 'text') {
    c.translate(o.x + o.w / 2, o.y + o.h / 2);
    c.rotate(o.r || 0);
    if (o.t === 'img') picture(c, o.src, o.doc, dark, -o.w / 2, -o.h / 2, o.w, o.h);
    else {
      const { lines, base } = layout(o);
      c.font = font(o);
      c.fillStyle = adapt(o.c, dark);
      lines.forEach((l, i) => c.fillText(l, -o.w / 2, -o.h / 2 + i * LH * o.s + base));
    }
  } else if (o.bitmap) { c.globalAlpha = o.a; c.drawImage(o.bitmap, o.x, o.y, o.w, o.h); }
  else {
    const p = parts(o);
    c.strokeStyle = c.fillStyle = o.t === 'mark' ? o.c : adapt(o.c, dark);
    c.lineWidth = o.s;
    if (o.t === 'mark') {
      c.globalCompositeOperation = dark ? 'screen' : 'multiply';
      c.globalAlpha = dark ? 0.4 : 0.62;
    }
    if (p.fill) {
      c.globalAlpha = o.t === 'fill' ? o.a : o.f === 1 ? TINT : 1;
      c.fill(p.fill2, o.t === 'fill' ? 'evenodd' : 'nonzero');
      c.globalAlpha = 1;
    }
    if (o.d) c.setLineDash(dashOf(o.s));
    if (p.line) c.stroke(p.line2);
    if (p.dashed) { c.setLineDash(dashOf(o.s)); c.stroke(p.dashed2); }
  }
  c.restore();
}

function drawPaper(c, page, dark, k) {
  const { w, h, paper, bg } = page;
  c.fillStyle = PAPER[+dark];
  c.fillRect(0, 0, w, h);
  if (bg || paper === 'blank') return;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0); // whole device pixels keep the lines crisp at any zoom
  c.fillStyle = LINES[+dark];
  c.globalAlpha = Math.min(1, (GRID * k) / 14); // fainter on thumbnails, where lines crowd together
  const W = w * k, H = h * k, t = Math.max(1, Math.round(k * 0.7));
  if (paper === 'lines') for (let y = RULE * 2; y < h - RULE / 2; y += RULE) c.fillRect(0, Math.round(y * k), W, t);
  if (paper === 'grid') {
    for (let x = GRID; x < w; x += GRID) c.fillRect(Math.round(x * k), 0, t, H);
    for (let y = GRID; y < h; y += GRID) c.fillRect(0, Math.round(y * k), W, t);
  }
  if (paper === 'dots') {
    c.fillStyle = DOTS[+dark];
    const s = Math.max(2, Math.round(k * 1.8));
    for (let x = GRID; x < w; x += GRID) for (let y = GRID; y < h; y += GRID) c.fillRect(Math.round(x * k - s / 2), Math.round(y * k - s / 2), s, s);
  }
  c.restore();
}

// c is already scaled to page units, k device pixels each. `rect` limits the work to one area.
export function paint(c, page, { dark = false, k = 1, objs = page.objs, skip, rect, paper = true }) {
  if (paper) drawPaper(c, page, dark, k);
  if (page.bg) { c.save(); picture(c, page.bg, true, dark, 0, 0, page.w, page.h); c.restore(); }
  for (let layer = 0; layer < 4; layer++)
    for (const o of objs)
      if (LAYER[o.t] === layer && !skip?.has(o) && (!rect || overlaps(bbox(o), rect))) drawObj(c, o, dark);
}

/* ---------- SVG, for the PDF ---------- */

const esc = s => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

function objSVG(o) {
  if (o.t === 'img' || o.t === 'text') {
    const turn = `transform="rotate(${((o.r || 0) * 180) / Math.PI} ${o.x + o.w / 2} ${o.y + o.h / 2})"`;
    if (o.t === 'img') return `<image ${turn} href="${esc(urlOf(o.src))}" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" preserveAspectRatio="none"/>`;
    const { lines, base } = layout(o);
    return `<text ${turn} style="font:${esc(font(o))};white-space:pre" fill="${o.c}">${lines.map((l, i) =>
      `<tspan x="${o.x}" y="${n2(o.y + i * LH * o.s + base)}">${esc(l)}</tspan>`).join('')}</text>`;
  }
  const p = parts(o), dash = ` stroke-dasharray="${dashOf(o.s || 1).map(n2)}"`;
  const line = (d, extra) => (d ? `<path d="${d}" fill="none" stroke="${o.c}" stroke-width="${o.s}" stroke-linecap="round" stroke-linejoin="round"${extra}/>` : '');
  const mark = o.t === 'mark' ? ' style="mix-blend-mode:multiply" opacity=".62"' : '';
  return (p.fill ? `<path d="${p.fill}" fill="${o.c}" fill-rule="${o.t === 'fill' ? 'evenodd' : 'nonzero'}" opacity="${o.t === 'fill' ? o.a : o.f === 1 ? TINT : 1}"/>` : '')
    + line(p.line, (o.d ? dash : '') + mark) + line(p.dashed, dash);
}

export function pageSVG({ w, h, paper, bg, objs }) {
  let grid = '';
  if (!bg) {
    if (paper === 'lines') for (let y = RULE * 2; y < h - RULE / 2; y += RULE) grid += `M0 ${y}H${w}`;
    if (paper === 'grid') {
      for (let x = GRID; x < w; x += GRID) grid += `M${x} 0V${h}`;
      for (let y = GRID; y < h; y += GRID) grid += `M0 ${y}H${w}`;
    }
    if (paper === 'dots') for (let x = GRID; x < w; x += GRID) for (let y = GRID; y < h; y += GRID) grid += `M${x - 0.8} ${y}h1.6`;
  }
  const body = [0, 1, 2, 3].flatMap(l => objs.filter(o => LAYER[o.t] === l).map(objSVG)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" data-size="${w}x${h}">`
    + (grid ? `<path d="${grid}" stroke="#c9d6ea" stroke-width="${paper === 'dots' ? 1.6 : 0.6}" fill="none"/>` : '')
    + (bg ? `<image href="${esc(urlOf(bg))}" width="${w}" height="${h}" preserveAspectRatio="none"/>` : '')
    + body + '</svg>';
}
