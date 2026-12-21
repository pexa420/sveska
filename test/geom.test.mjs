// node --test sveska/test/geom.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../app/js/geom.js';

const line = (n = 11) => Array.from({ length: n }, (_, i) => [i * 10, 0]).flat();

test('gumica sece potez na dva dela tacno po ivici', () => {
  const runs = g.cut(line(), 2, 50, -5, 50, 5, 12);
  assert.equal(runs.length, 2);
  assert.ok(Math.abs(runs[0].at(-2) - 38) < 0.01);
  assert.ok(Math.abs(runs[1][0] - 62) < 0.01);
  assert.equal(runs[1].at(-2), 100);
});

test('gumica: promasaj, ceo potez, tacka, kraj', () => {
  assert.equal(g.cut(line(), 2, 50, 40, 60, 40, 12), null);
  assert.deepEqual(g.cut(line(), 2, -5, 0, 105, 0, 12), []);
  assert.deepEqual(g.cut([5, 5], 2, 0, 0, 10, 10, 3), []);
  const end = g.cut(line(), 2, 100, 0, 100, 0, 15);
  assert.equal(end.length, 1);
  assert.ok(Math.abs(end[0].at(-2) - 85) < 0.01);
});

test('gumica cuva debljinu kod promenljivog poteza', () => {
  const runs = g.cut([0, 0, 1, 100, 0, 3], 3, 50, 0, 50, 0, 10);
  assert.equal(runs.length, 2);
  assert.ok(Math.abs(runs[0].at(-1) - 1.8) < 0.01);
});

test('izglađivanje cuva krajeve i smanjuje drhtanje', () => {
  const raw = Array.from({ length: 60 }, (_, i) => [i * 4, i % 2 ? 1 : -1]).flat();
  const p = g.smooth(raw, 2, 2);
  assert.deepEqual([p[0], p[1], p.at(-2), p.at(-1)], [0, -1, 236, 1]);
  const mid = p.filter((v, i) => i % 2 && i > 20 && i < p.length - 20);
  assert.ok(Math.max(...mid.map(Math.abs)) < 0.5);
});

test('proredjivanje: prava linija postaje kratka, ugao ostaje, razmak je ogranicen', () => {
  assert.equal(g.thin(line(101), 2, 0.2).length, 4);
  const corner = [...line(), ...Array.from({ length: 10 }, (_, i) => [100, (i + 1) * 10]).flat()];
  assert.ok(g.thin(corner, 2, 0.2).join().includes('100,0'));
  const p = g.thin(line(101), 2, 0.2, 60);
  for (let i = 2; i < p.length; i += 2) assert.ok(p[i] - p[i - 2] <= 60);
});

// 40x40, white with a black square outline from 10 to 29; `gap` opens the top side.
const square = (gap = 0) => {
  const W = 40, px = new Uint8ClampedArray(W * W * 4).fill(255);
  for (let i = 10; i < 30; i++)
    for (const [x, y] of [[i, 10], [i, 29], [10, i], [29, i]])
      if (!(y === 10 && x >= 18 && x < 18 + gap)) px.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
  return [px, W];
};
const area = m => m.reduce((a, b) => a + b, 0);

test('kofa puni zatvoren oblik i podvlaci se pod liniju', () => {
  const [px, W] = square();
  const m = g.flood(px, W, W, 20, 20);
  assert.equal(area(m), 22 * 22);
});

test('kofa ne curi kroz malu rupu, a kroz veliku curi', () => {
  const [px, W] = square(3);
  const m = g.flood(px, W, W, 20, 20);
  assert.ok(area(m) > 18 * 18 && area(m) < 25 * 25, `povrsina ${area(m)}`);
  const [big] = square(12);
  assert.ok(area(g.flood(big, W, W, 20, 20)) > 1000);
});

test('kontura maske: rupa i povrsina', () => {
  const W = 30, mask = new Uint8Array(W * W);
  for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) mask[y * W + x] = x > 11 && x < 18 && y > 11 && y < 18 ? 0 : 1;
  const loops = g.trace(mask, W, W);
  assert.equal(loops.length, 2);
  assert.ok(g.inside(loops, 7, 7) && !g.inside(loops, 15, 15) && !g.inside(loops, 2, 2));
});

test('mastilo na tamnom papiru: crno posvetli, belo ostane, neutralno ostane neutralno', () => {
  const lum = h => parseInt(h.slice(1, 3), 16);
  assert.ok(lum(g.adapt('#1f2328', true)) > 210);
  assert.equal(g.adapt('#1f2328', false), '#1f2328');
  assert.ok(lum(g.adapt('#ffffff', true)) > 250);
  const b = g.adapt('#2459d6', true);
  assert.ok(parseInt(b.slice(5, 7), 16) > parseInt(b.slice(1, 3), 16), 'plava ostaje plava');
});

test('svi oblici se crtaju bez NaN i staju oko svog okvira', () => {
  for (const k of Object.keys(g.SHAPES)) {
    const o = { t: 'shape', k, x: 100, y: 100, w: 300, h: 200, r: 0, s: 3, n: 3, m: 4 };
    const b = g.bbox(o);
    assert.ok([b.x, b.y, b.w, b.h].every(Number.isFinite), k);
    assert.ok(b.x > 60 && b.y > 60 && b.x + b.w < 440 && b.y + b.h < 345, `${k} ${JSON.stringify(b)}`);
  }
});

test('pomeranje, rastezanje i okretanje', () => {
  const o = { t: 'shape', k: 'rect', x: 0, y: 0, w: 100, h: 50, r: 0, s: 2 };
  const big = g.transform(o, { m: g.stretch(2, 3, 0, 0, 0), sx: 2, sy: 3 });
  assert.deepEqual([big.x, big.y, big.w, big.h], [0, 0, 200, 150]);
  const t = g.transform(o, { m: g.rotation(Math.PI / 2, 50, 25), a: Math.PI / 2 });
  assert.deepEqual([t.x, t.y, t.w, t.h], [0, 0, 100, 50]);
  const c = g.corners(t);
  assert.ok(Math.abs(c[0][0] - 75) < 0.01 && Math.abs(c[0][1] + 25) < 0.01);
  const ink = g.transform({ t: 'ink', p: [0, 0, 10, 10], s: 4 }, { m: [1, 0, 0, 1, 5, 6] });
  assert.deepEqual(ink.p, [5, 6, 15, 16]);
});

test('izbor: klik na ivicu pogadja, klik u prazan oblik ne, u pun da', () => {
  const o = { t: 'shape', k: 'rect', x: 0, y: 0, w: 100, h: 100, r: 0, s: 2, f: 0 };
  assert.ok(g.hit(o, 50, 1, 3));
  assert.ok(!g.hit(o, 50, 50, 3));
  assert.ok(g.hit({ ...o, f: 2 }, 50, 50, 3));
  assert.equal(g.coverage({ t: 'ink', p: [0, 0, 10, 0, 20, 0, 30, 0], s: 2 }, x => x < 15), 0.5);
});

test('prelom teksta', () => {
  const w = s => s.length;
  assert.deepEqual(g.wrap('jedan dva tri', 9, w), ['jedan dva ', 'tri']);
  assert.deepEqual(g.wrap('a\n\nb', 9, w), ['a', '', 'b']);
  assert.deepEqual(g.wrap('abcdefghij', 4, w), ['abcd', 'efgh', 'ij']);
});
