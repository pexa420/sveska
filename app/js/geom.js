// Pure geometry and colour maths: no DOM here, so test/geom.test.mjs can run it in Node.
//
// Page objects are plain, never mutated (undo keeps old arrays of them):
//   ink   {p:[x,y,…] or with v:1 [x,y,halfWidth,…], c, s, d:dashed, y:straight corners}
//   mark  {p, c, s, y}            highlighter
//   fill  {q:[[x,y,…],…], c, a}   even-odd polygons, a = opacity
//   shape {k, x,y,w,h,r, c,s,d, f:0 outline|1 tint|2 solid, n:rows, m:columns}
//   text  {x,y,w,h,r, text,c,s,ff,b,i, mw:wrap width}
//   img   {x,y,w,h,r, src, doc:follows dark paper}

export const GRID = 25, RULE = 40; // 1 unit = 0.2 mm, so these are the usual 5 mm squares and 8 mm lines
export const FORMATS = { ekran: [1600, 900], a4: [1050, 1485] };
const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r2 = v => Math.round(v * 100) / 100;
export const stride = o => (o.v ? 3 : 2);
export const isLine = o => o.t === 'shape' && (o.k === 'line' || o.k === 'arrow' || o.k === 'darrow');
export const isBox = o => o.t === 'text' || o.t === 'img' || (o.t === 'shape' && !isLine(o));

export function segDist(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp(((x - ax) * dx + (y - ay) * dy) / l, 0, 1) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/* ---------- strokes ---------- */

// Resample along a Catmull-Rom curve every `step`, then average neighbours. Ends stay put, so the
// line always reaches the cursor: a mouse gets a steady hand without any lag.
export function smooth(raw, st, step, passes = 4) {
  const n = raw.length / st;
  if (n < 3) return raw.slice();
  let p = [];
  const at = (i, k) => raw[clamp(i, 0, n - 1) * st + k];
  for (let i = 0; i < n - 1; i++) {
    const len = Math.hypot(at(i + 1, 0) - at(i, 0), at(i + 1, 1) - at(i, 1));
    const steps = Math.max(1, Math.round(len / step));
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      for (let k = 0; k < st; k++) {
        const a = at(i - 1, k), b = at(i, k), c = at(i + 1, k), d = at(i + 2, k);
        p.push(k === 2 ? b + (c - b) * t
          : b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))));
      }
    }
  }
  for (let k = 0; k < st; k++) p.push(at(n - 1, k));
  for (let s = 0; s < passes; s++) {
    const q = p.slice();
    for (let i = st; i < p.length - st; i++) q[i] = (p[i - st] + 2 * p[i] + p[i + st]) / 4;
    p = q;
  }
  return p;
}

// Fewer points for the file: Douglas-Peucker, but never a gap longer than `gap` (midpoint curves
// would round off a corner between two long segments).
export function thin(p, st, eps, gap = Infinity) {
  const n = p.length / st;
  if (n < 3) return p.map(r2);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    let far = 0, at = (a + b) >> 1;
    for (let i = a + 1; i < b; i++) {
      let d = segDist(p[i * st], p[i * st + 1], p[a * st], p[a * st + 1], p[b * st], p[b * st + 1]);
      if (st === 3) d = Math.max(d, Math.abs(p[i * st + 2] - (p[a * st + 2] + p[b * st + 2]) / 2) / 2);
      if (d > far) { far = d; if (d > eps) at = i; }
    }
    if (far > eps || Math.hypot(p[a * st] - p[b * st], p[a * st + 1] - p[b * st + 1]) > gap) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) for (let k = 0; k < st; k++) out.push(r2(p[i * st + k]));
  return out;
}

// What is left of a polyline after an eraser of radius r moved from a to b; null = untouched.
export function cut(p, st, ax, ay, bx, by, r) {
  const n = p.length / st;
  if (n === 1) return segDist(p[0], p[1], ax, ay, bx, by) < r ? [] : null;
  const x0 = Math.min(ax, bx) - r, x1 = Math.max(ax, bx) + r, y0 = Math.min(ay, by) - r, y1 = Math.max(ay, by) + r;
  const runs = [];
  let run = p.slice(0, st), touched = false;
  for (let i = 0; i < n - 1; i++) {
    const a = i * st, b = a + st;
    const at = t => { for (let k = 0; k < st; k++) run.push(p[a + k] + (p[b + k] - p[a + k]) * t); };
    // Distance to the eraser's path is convex along the segment, so the erased part is one interval.
    const f = t => segDist(p[a] + (p[b] - p[a]) * t, p[a + 1] + (p[b + 1] - p[a + 1]) * t, ax, ay, bx, by) - r;
    let mid = 0;
    let near = Math.max(p[a], p[b]) >= x0 && Math.min(p[a], p[b]) <= x1
      && Math.max(p[a + 1], p[b + 1]) >= y0 && Math.min(p[a + 1], p[b + 1]) <= y1;
    if (near) {
      let lo = 0, hi = 1;
      for (let j = 0; j < 30; j++) {
        const u = lo + (hi - lo) / 3, v = hi - (hi - lo) / 3;
        if (f(u) < f(v)) hi = v; else lo = u;
      }
      mid = (lo + hi) / 2;
      near = f(mid) < 0;
    }
    if (!near) { at(1); continue; }
    touched = true;
    const edge = (out, inn) => {
      for (let j = 0; j < 25; j++) { const m = (out + inn) / 2; if (f(m) < 0) inn = m; else out = m; }
      return inn;
    };
    const t0 = f(0) < 0 ? 0 : edge(0, mid), t1 = f(1) < 0 ? 1 : edge(1, mid);
    if (t0 > 0) at(t0);
    if (run.length > st) runs.push(run);
    run = [];
    if (t1 < 1) { at(t1); at(1); }
  }
  if (run.length > st) runs.push(run);
  return touched ? runs : null;
}

/* ---------- shapes ---------- */

const arc = (cx, cy, rx, ry, a0 = 0, a1 = TAU) => {
  const n = Math.max(8, Math.ceil((Math.abs(a1 - a0) / TAU) * 96)), p = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    p.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  return p;
};
const curve = (fn, n = 72) => { const p = []; for (let i = 0; i <= n; i++) p.push(...fn(i / n)); return p; };
const bend = (ax, ay, bx, by, cx, cy) =>
  curve(t => [0, 1].map(i => (1 - t) ** 2 * [ax, ay][i] + 2 * t * (1 - t) * [bx, by][i] + t * t * [cx, cy][i]), 16);
const O = p => ({ p });            // open
const Z = (...p) => ({ p, z: 1 }); // closed
const D = p => ({ p, d: 1 });      // always dashed (hidden edges)
const ring = p => ({ p, z: 1 });

// A regular polygon or star stretched to fill the whole box.
const fitted = (w, h, pts) => {
  const xs = pts.map(v => v[0]), ys = pts.map(v => v[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sx = w / (Math.max(...xs) - x0), sy = h / (Math.max(...ys) - y0);
  return Z(...pts.flatMap(([x, y]) => [(x - x0) * sx, (y - y0) * sy]));
};
const spokes = (n, r = () => 1, a0 = -Math.PI / 2) =>
  Array.from({ length: n }, (_, i) => [Math.cos(a0 + (i * TAU) / n) * r(i), Math.sin(a0 + (i * TAU) / n) * r(i)]);

const head = (x, y, dx, dy, size) => {
  const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, b = size * 0.5;
  return O([x - ux * size - uy * b, y - uy * size + ux * b, x, y, x - ux * size + uy * b, y - uy * size - ux * b]);
};
const tip = (w, h, o) => Math.min(8 + o.s * 2.6, Math.hypot(w, h) * 0.45);
const ticks = (from, to, step, mk) => {
  const out = [];
  for (let v = from; step > 0 ? v <= to : v >= to; v += step) out.push(O(mk(v)));
  return out;
};
const letterX = (x, y) => [O([x, y, x + 8, y + 10]), O([x + 8, y, x, y + 10])];
const letterY = (x, y) => [O([x, y, x + 4, y + 6]), O([x + 8, y, x + 1, y + 13])];
const U = 2 * GRID; // one unit on the axes = two squares

export const SHAPES = {
  line: (w, h) => [O([0, 0, w, h])],
  arrow: (w, h, o) => [O([0, 0, w, h]), head(w, h, w, h, tip(w, h, o))],
  darrow: (w, h, o) => [O([0, 0, w, h]), head(w, h, w, h, tip(w, h, o)), head(0, 0, -w, -h, tip(w, h, o))],
  rect: (w, h) => [Z(0, 0, w, 0, w, h, 0, h)],
  round: (w, h) => {
    const r = Math.min(w, h, 160) * 0.2;
    return [ring([...arc(w - r, r, r, r, -TAU / 4, 0), ...arc(w - r, h - r, r, r, 0, TAU / 4),
      ...arc(r, h - r, r, r, TAU / 4, TAU / 2), ...arc(r, r, r, r, TAU / 2, TAU * 0.75)])];
  },
  ell: (w, h) => [ring(arc(w / 2, h / 2, w / 2, h / 2))],
  tri: (w, h) => [Z(w / 2, 0, w, h, 0, h)],
  rtri: (w, h) => [Z(0, 0, w, h, 0, h)],
  dia: (w, h) => [Z(w / 2, 0, w, h / 2, w / 2, h, 0, h / 2)],
  para: (w, h) => [Z(w * 0.25, 0, w, 0, w * 0.75, h, 0, h)],
  trap: (w, h) => [Z(w * 0.22, 0, w * 0.78, 0, w, h, 0, h)],
  pent: (w, h) => [fitted(w, h, spokes(5))],
  hex: (w, h) => [fitted(w, h, spokes(6, () => 1, 0))],
  star: (w, h) => [fitted(w, h, spokes(10, i => (i % 2 ? 0.4 : 1)))],
  bubble: (w, h) => {
    const r = Math.min(w, h) * 0.18, b = h * 0.8;
    return [ring([...arc(w - r, r, r, r, -TAU / 4, 0), ...arc(w - r, b - r, r, r, 0, TAU / 4),
      w * 0.42, b, w * 0.2, h, w * 0.24, b, ...arc(r, b - r, r, r, TAU / 4, TAU / 2), ...arc(r, r, r, r, TAU / 2, TAU * 0.75)])];
  },
  heart: (w, h) => [fitted(w, h, Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * TAU;
    return [Math.sin(a) ** 3 * 16, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))];
  }))],

  axes: (w, h, o) => {
    const x = w / 2, y = h / 2, t = 9 + o.s;
    const row = v => [v, y - 5, v, y + 5], col = v => [x - 5, v, x + 5, v];
    return [O([0, y, w, y]), head(w, y, 1, 0, t), O([x, h, x, 0]), head(x, 0, 0, -1, t),
      ...ticks(x + U, w - 18, U, row), ...ticks(x - U, 4, -U, row),
      ...ticks(y + U, h - 4, U, col), ...ticks(y - U, 18, -U, col),
      ...letterX(w - 12, y + 12), ...letterY(x - 22, 2)];
  },
  quad: (w, h, o) => {
    const t = 9 + o.s;
    return [O([0, h, w, h]), head(w, h, 1, 0, t), O([0, h, 0, 0]), head(0, 0, 0, -1, t),
      ...ticks(U, w - 18, U, v => [v, h - 5, v, h + 5]), ...ticks(h - U, 18, -U, v => [-5, v, 5, v]),
      ...letterX(w - 12, h + 12), ...letterY(-22, 2)];
  },
  num: (w, h, o) => [O([0, h / 2, w, h / 2]), head(w, h / 2, 1, 0, 9 + o.s), ...ticks(U, w - 18, U, v => [v, 0, v, h])],
  table: (w, h, o) => [Z(0, 0, w, 0, w, h, 0, h),
    ...Array.from({ length: o.m - 1 }, (_, i) => O([(w * (i + 1)) / o.m, 0, (w * (i + 1)) / o.m, h])),
    ...Array.from({ length: o.n - 1 }, (_, i) => O([0, (h * (i + 1)) / o.n, w, (h * (i + 1)) / o.n]))],
  matrix: (w, h) => {
    const a = Math.min(w * 0.12, 18);
    return [O([a, 0, 0, 0, 0, h, a, h]), O([w - a, 0, w, 0, w, h, w - a, h])];
  },
  det: (w, h) => [O([0, 0, 0, h]), O([w, 0, w, h])],
  brace: (w, h) => {
    const m = w / 2, q = Math.min(m, h / 4);
    return [O([...bend(w, 0, m, 0, m, q), ...bend(m, h / 2 - q, m, h / 2, 0, h / 2),
      ...bend(0, h / 2, m, h / 2, m, h / 2 + q), ...bend(m, h - q, m, h, w, h)])];
  },
  parab: (w, h) => [O(curve(t => [w * t, h * (1 - (2 * t - 1) ** 2)]))],
  sine: (w, h) => [O(curve(t => [w * t, (h / 2) * (1 - Math.sin(t * TAU))], 96))],
  angle: (w, h) => {
    const a = Math.atan2(h, w), r = Math.min(w, h, 160) * 0.4;
    return [O([w, 0, 0, h, w, h]), O(arc(0, h, r, r, -a, 0))];
  },
  unit: (w, h, o) => {
    const x = w / 2, y = h / 2, t = 8 + o.s;
    return [ring(arc(x, y, w * 0.4, h * 0.4)), O([0, y, w, y]), head(w, y, 1, 0, t), O([x, h, x, 0]), head(x, 0, 0, -1, t)];
  },
  cube: (w, h) => {
    const d = Math.min(w, h) * 0.3, a = w - d, b = h - d;
    return [Z(0, d, a, d, a, h, 0, h), O([0, d, d, 0, w, 0, a, d]), O([w, 0, w, b, a, h]),
      D([d, 0, d, b, w, b]), D([d, b, 0, h])];
  },
  cyl: (w, h) => {
    const e = Math.min(w * 0.16, h * 0.25), m = w / 2;
    return [ring(arc(m, e, m, e)), O([0, e, 0, h - e]), O([w, e, w, h - e]),
      O(arc(m, h - e, m, e, 0, TAU / 2)), D(arc(m, h - e, m, e, TAU / 2, TAU))];
  },
  cone: (w, h) => {
    const e = Math.min(w * 0.16, h * 0.25), m = w / 2;
    return [O([0, h - e, m, 0, w, h - e]), O(arc(m, h - e, m, e, 0, TAU / 2)), D(arc(m, h - e, m, e, TAU / 2, TAU))];
  },
  sphere: (w, h) => {
    const m = w / 2, e = h * 0.14;
    return [ring(arc(m, h / 2, m, h / 2)), O(arc(m, h / 2, m, e, 0, TAU / 2)), D(arc(m, h / 2, m, e, TAU / 2, TAU))];
  },
  pyr: (w, h) => {
    const a = w * 0.3, b = h * 0.28, t = [w * 0.5, 0];
    return [O([0, h, w - a, h, w, h - b]), O([0, h, ...t, w - a, h]), O([...t, w, h - b]),
      D([0, h, a, h - b, w, h - b]), D([a, h - b, ...t])];
  },
};

const cache = (fn, map = new WeakMap()) => o => { let v = map.get(o); if (!v) map.set(o, (v = fn(o))); return v; };

// A shape's lines in page coordinates.
export const outline = cache(o => {
  const c = Math.cos(o.r || 0), s = Math.sin(o.r || 0), cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  return SHAPES[o.k](o.w, o.h, o).map(l => {
    const p = l.p.slice();
    for (let i = 0; i < p.length; i += 2) {
      const dx = p[i] - o.w / 2, dy = p[i + 1] - o.h / 2;
      p[i] = cx + dx * c - dy * s;
      p[i + 1] = cy + dx * s + dy * c;
    }
    return { ...l, p };
  });
});
export const closedLine = l => (l.z ? [...l.p, l.p[0], l.p[1]] : l.p);

/* ---------- boxes and hits ---------- */

const pointsBox = (lists, st, pad) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of lists)
    for (let i = 0; i < p.length; i += st) {
      if (p[i] < x0) x0 = p[i];
      if (p[i] > x1) x1 = p[i];
      if (p[i + 1] < y0) y0 = p[i + 1];
      if (p[i + 1] > y1) y1 = p[i + 1];
    }
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
};

export function corners(o) {
  const c = Math.cos(o.r || 0), s = Math.sin(o.r || 0), cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const dx = (i * o.w) / 2, dy = (j * o.h) / 2;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c];
  });
}

export const bbox = cache(o => {
  if (o.t === 'ink' || o.t === 'mark') return pointsBox([o.p], stride(o), (o.v ? o.s * 1.2 : o.s / 2) + 1);
  if (o.t === 'fill') return pointsBox(o.q, 2, 1);
  if (o.t === 'shape') return pointsBox(outline(o).map(l => l.p), 2, o.s / 2 + 1);
  return pointsBox([corners(o).flat()], 2, 2);
});

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function union(a, b) {
  if (!a || !b) return a || b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function inside(polys, x, y) {
  let odd = false;
  for (const p of polys)
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
      if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) odd = !odd;
  return odd;
}

const nearLine = (p, st, x, y, d) => {
  if (p.length === st) return Math.hypot(p[0] - x, p[1] - y) < d;
  for (let i = st; i < p.length; i += st) if (segDist(x, y, p[i - st], p[i - st + 1], p[i], p[i + 1]) < d) return true;
  return false;
};

export function hit(o, x, y, tol) {
  const b = bbox(o);
  if (x < b.x - tol || y < b.y - tol || x > b.x + b.w + tol || y > b.y + b.h + tol) return false;
  if (o.t === 'ink' || o.t === 'mark') return nearLine(o.p, stride(o), x, y, o.s / 2 + tol);
  if (o.t === 'fill') return inside(o.q, x, y);
  if (o.t === 'shape') {
    const lines = outline(o);
    return lines.some(l => nearLine(closedLine(l), 2, x, y, o.s / 2 + tol))
      || (o.f > 0 && inside(lines.filter(l => l.z).map(l => l.p), x, y));
  }
  return inside([corners(o).flat()], x, y);
}

// Does an eraser of radius r moving a→b touch the object at all?
export function touches(o, ax, ay, bx, by, r) {
  const pad = { x: Math.min(ax, bx) - r, y: Math.min(ay, by) - r, w: Math.abs(ax - bx) + 2 * r, h: Math.abs(ay - by) + 2 * r };
  if (!overlaps(bbox(o), pad)) return false;
  if (o.t === 'ink' || o.t === 'mark') return !!cut(o.p, stride(o), ax, ay, bx, by, r + Math.min(o.s, 6) / 2);
  if (o.t === 'shape') return outline(o).some(l => cut(closedLine(l), 2, ax, ay, bx, by, r + o.s / 2)) || (o.f > 0 && hit(o, bx, by, r));
  const polys = o.t === 'fill' ? o.q : [corners(o).flat()];
  return inside(polys, bx, by) || polys.some(p => cut([...p, p[0], p[1]], 2, ax, ay, bx, by, r));
}

// How much of an object lies inside a selection area, 0..1.
export function coverage(o, test) {
  const p = o.t === 'ink' || o.t === 'mark' ? o.p : o.t === 'fill' ? o.q.flat()
    : o.t === 'shape' ? outline(o).flatMap(l => l.p) : [...corners(o).flat(), o.x + o.w / 2, o.y + o.h / 2];
  const st = stride(o);
  let n = 0;
  for (let i = 0; i < p.length; i += st) if (test(p[i], p[i + 1])) n++;
  return (n * st) / p.length;
}

// m: page matrix [a,b,c,d,e,f]; sx, sy: stretch in the object's own frame; a: added rotation.
export function transform(o, { m, sx = 1, sy = 1, a = 0 }) {
  const k = Math.sqrt(sx * sy);
  const X = (x, y) => m[0] * x + m[2] * y + m[4], Y = (x, y) => m[1] * x + m[3] * y + m[5];
  const move = (p, st) => {
    const out = p.slice();
    for (let i = 0; i < p.length; i += st) {
      out[i] = r2(X(p[i], p[i + 1]));
      out[i + 1] = r2(Y(p[i], p[i + 1]));
      if (st === 3) out[i + 2] = r2(p[i + 2] * k);
    }
    return out;
  };
  if (o.t === 'ink' || o.t === 'mark') return { ...o, p: move(o.p, stride(o)), s: r2(o.s * k) };
  if (o.t === 'fill') return { ...o, q: o.q.map(p => move(p, 2)) };
  if (isLine(o)) {
    const x = X(o.x, o.y), y = Y(o.x, o.y);
    return { ...o, x: r2(x), y: r2(y), w: r2(X(o.x + o.w, o.y + o.h) - x), h: r2(Y(o.x + o.w, o.y + o.h) - y) };
  }
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, w = o.w * sx, h = o.h * sy;
  const next = { ...o, x: r2(X(cx, cy) - w / 2), y: r2(Y(cx, cy) - h / 2), w: r2(w), h: r2(h), r: (o.r || 0) + a };
  if (o.t === 'text') { next.s = r2(o.s * sy); next.mw = r2(o.mw * sx); }
  return next;
}

export const rotation = (a, cx, cy) => {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
};
// Stretch by sx, sy along axes turned by r, keeping (ax, ay) fixed.
export const stretch = (sx, sy, r, ax, ay) => {
  const c = Math.cos(r), s = Math.sin(r);
  const A = c * c * sx + s * s * sy, B = c * s * (sx - sy), E = s * s * sx + c * c * sy;
  return [A, B, B, E, ax - A * ax - B * ay, ay - B * ax - E * ay];
};

/* ---------- bucket ---------- */

const shrink = (mask, W, H, g) => {
  const a = new Uint8Array(W * H), b = new Uint8Array(W * H);
  const pass = (src, dst, lines, len, step, jump) => {
    for (let l = 0; l < lines; l++) {
      const o = l * jump;
      // Beyond the page counts as part of the mask, so edges do not eat into it.
      for (let i = 0, run = g; i < len; i++) { run = src[o + i * step] ? run + 1 : 0; dst[o + i * step] = run > g ? 1 : 0; }
      for (let i = len - 1, run = g; i >= 0; i--) { run = src[o + i * step] ? run + 1 : 0; if (run <= g) dst[o + i * step] = 0; }
    }
  };
  pass(mask, a, H, W, 1, W);
  pass(a, b, W, H, W, 1);
  return b;
};
const invert = mask => mask.map(v => 1 - v);
const grow = (mask, W, H, g) => invert(shrink(invert(mask), W, H, g));

const spread = (free, W, H, start) => {
  const mask = new Uint8Array(W * H), stack = [start];
  let edge = false;
  mask[start] = 1;
  while (stack.length) {
    const i = stack.pop(), x = i % W, y = (i - x) / W;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
    if (x > 0 && free[i - 1] && !mask[i - 1]) { mask[i - 1] = 1; stack.push(i - 1); }
    if (x < W - 1 && free[i + 1] && !mask[i + 1]) { mask[i + 1] = 1; stack.push(i + 1); }
    if (y > 0 && free[i - W] && !mask[i - W]) { mask[i - W] = 1; stack.push(i - W); }
    if (y < H - 1 && free[i + W] && !mask[i + W]) { mask[i + W] = 1; stack.push(i + W); }
  }
  return { mask, edge };
};

// The area the bucket fills from (sx, sy), slightly under the surrounding lines.
export function flood(rgba, W, H, sx, sy, tol = 48) {
  const start = sy * W + sx, [r, g, b] = rgba.subarray(start * 4, start * 4 + 3);
  const free = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < free.length; i++, j += 4)
    free[i] = Math.abs(rgba[j] - r) <= tol && Math.abs(rgba[j + 1] - g) <= tol && Math.abs(rgba[j + 2] - b) <= tol ? 1 : 0;
  const open = spread(free, W, H, start);
  if (open.edge)
    for (const gap of [2, 4]) { // outlines drawn by mouse rarely meet exactly: seal small gaps and try again
      const tight = shrink(free, W, H, gap);
      if (!tight[start]) break;
      const sealed = spread(tight, W, H, start);
      if (sealed.edge) continue;
      let m = sealed.mask;
      for (let i = 0; i < gap * 3; i++) m = grow(m, W, H, 1).map((v, j) => v & free[j]); // back into the corners
      return grow(m, W, H, 2);
    }
  return grow(open.mask, W, H, 2);
}

// Outlines of a mask as flat [x,y,…] loops (even-odd), in pixels.
export function trace(mask, W, H, eps = 0.9) {
  const V = W + 1, next = new Map();
  const add = (a, b) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++, i++) {
      if (!mask[i]) continue;
      const v = y * V + x;
      if (y === 0 || !mask[i - W]) add(v, v + 1);
      if (x === W - 1 || !mask[i + 1]) add(v + 1, v + 1 + V);
      if (y === H - 1 || !mask[i + W]) add(v + 1 + V, v + V);
      if (x === 0 || !mask[i - 1]) add(v + V, v);
    }
  const loops = [];
  for (const [start, ends] of next)
    while (ends.length) {
      const loop = [];
      let v = start;
      do { loop.push(v % V, Math.floor(v / V)); v = next.get(v).pop(); } while (v !== start);
      loop.push(loop[0], loop[1]);
      const p = thin(loop, 2, eps).slice(0, -2);
      if (p.length >= 6) loops.push(p);
    }
  return loops;
}

/* ---------- colour ---------- */

const lin = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = v => Math.round(255 * clamp(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055, 0, 1));
const adapted = new Map();

// Ink on dark paper: dark colours are lifted in OKLab (black becomes near-white), light ones stay.
export function adapt(hex, dark) {
  if (!dark) return hex;
  if (!adapted.has(hex)) {
    const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L0 = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const L = Math.max(L0, Math.min(0.96, L0 + 1.6 * (1 - L0) ** 3));
    const l2 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m2 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s2 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    adapted.set(hex, '#' + [4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2,
      -1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2,
      -0.0041960863 * l2 - 0.7034186147 * m2 + 1.707614701 * s2].map(v => gam(v).toString(16).padStart(2, '0')).join(''));
  }
  return adapted.get(hex);
}

/* ---------- text ---------- */

export function wrap(text, max, width) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(?<= )(?! )/)) {
      if (line && width((line + word).trimEnd()) > max) { out.push(line); line = ''; }
      line += word;
      while (line.length > 1 && width(line.trimEnd()) > max) { // one word wider than the box
        let n = line.length - 1;
        while (n > 1 && width(line.slice(0, n)) > max) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}
