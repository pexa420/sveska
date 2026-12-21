// The tool rail on the left and the options of the current tool on top.
import { SHAPES, adapt, bbox, isLine, outline } from './geom.js';
import { FONTS } from './draw.js';
import { S, on, opt, saveOpt } from './state.js';
import { button, h, popover } from './ui.js';
import * as ed from './editor.js';

const COLORS = [['#1f2328', 'Crna'], ['#6b7280', 'Siva'], ['#d92d3a', 'Crvena'], ['#e8710a', 'Narandžasta'], ['#d99a00', 'Žuta'],
  ['#1f9d55', 'Zelena'], ['#0e8f9b', 'Tirkizna'], ['#2459d6', 'Plava'], ['#7b3fe4', 'Ljubičasta'], ['#d9468f', 'Roze']];
const MARKS = [['#ffe14d', 'Žuta'], ['#9df08a', 'Zelena'], ['#8ad4ff', 'Plava'], ['#ff9ecb', 'Roze'], ['#ffc37a', 'Narandžasta'], ['#cdb2ff', 'Ljubičasta']];

const BASIC = { line: 'Linija', arrow: 'Strelica', darrow: 'Dvostrana strelica', rect: 'Pravougaonik', round: 'Zaobljen pravougaonik',
  ell: 'Elipsa, krug', tri: 'Trougao', rtri: 'Pravougli trougao', dia: 'Romb', para: 'Paralelogram', trap: 'Trapez', pent: 'Petougao',
  hex: 'Šestougao', star: 'Zvezda', bubble: 'Oblačić', heart: 'Srce' };
const MATH = { axes: 'Koordinatni sistem', quad: 'Prvi kvadrant', num: 'Brojevna prava', unit: 'Krug na osama', table: 'Tabela',
  matrix: 'Matrica', det: 'Determinanta', brace: 'Vitičasta zagrada', parab: 'Parabola', sine: 'Sinusoida', angle: 'Ugao',
  cube: 'Kocka, kvadar', cyl: 'Valjak', cone: 'Kupa', sphere: 'Lopta', pyr: 'Piramida' };
const NAMES = { ...BASIC, ...MATH };
if (!NAMES[opt.shape.k] || !SHAPES[opt.shape.k]) opt.shape.k = 'rect';
const isMath = () => opt.shape.k in MATH;

const $ = id => document.getElementById(id);
const rail = $('rail'), options = $('options');

/* ---------- rail ---------- */

const RAIL = [['select', 'Izbor', 'V'], ['pen', 'Olovka', 'O'], ['mark', 'Marker', 'M'], ['eraser', 'Gumica', 'G'], null,
  ['shape', 'Oblici', 'B'], ['math', 'Matematika', 'X'], ['text', 'Tekst', 'T'], ['fill', 'Kofa', 'K'], ['pick', 'Pipeta', 'P'],
  ['image', 'Slika', 'S'], null, ['laser', 'Laser', 'L']];
const lastOf = { shape: isMath() ? 'rect' : opt.shape.k, math: isMath() ? opt.shape.k : 'axes' };

function press(name, el) {
  if (name === 'image') return picture();
  if (name === 'shape' || name === 'math') return shapes(name, el);
  ed.setTool(name);
}
for (const item of RAIL) {
  if (!item) { rail.append(h('hr')); continue; }
  const [name, label, key] = item;
  const b = button(name, label, () => press(name, b), { 'data-tool': name, 'data-tip': label, 'data-key': key });
  rail.append(b);
}

function shapes(group, el) {
  opt.shape.k = lastOf[group];
  ed.setTool('shape');
  const pick = k => {
    opt.shape.k = lastOf[group] = k;
    ed.setTool('shape');
    pop?.hidePopover();
  };
  const pop = popover(el, 'right', h('h3', {}, group === 'math' ? 'Matematika' : 'Oblici'),
    h('div', { class: 'shapes' }, Object.entries(group === 'math' ? MATH : BASIC).map(([k, label]) =>
      h('button', { type: 'button', class: 'ib', 'aria-label': label, 'data-tip': label, 'aria-pressed': String(k === opt.shape.k), html: shapeIcon(k), onclick: () => pick(k) }))));
}

function shapeIcon(k) {
  const [w, hh] = { brace: [36, 100], matrix: [90, 90], det: [70, 90], num: [130, 24], unit: [110, 110], sphere: [100, 100], cyl: [76, 100],
    ell: [110, 84], axes: [120, 120], quad: [110, 100] }[k] ?? [112, 90];
  const o = { t: 'shape', k, x: 0, y: 0, w, h: hh, r: 0, s: 3, n: 3, m: 3 }, b = bbox(o), n = Math.max(b.w, b.h) + 10;
  const d = l => 'M' + l.p.map(v => Math.round(v * 10) / 10).join(' ') + (l.z ? 'Z' : '');
  const long = l => l.p.reduce((s, v, i) => (i > 1 ? s + Math.abs(v - l.p[i - 2]) : s), 0) > 22; // tick marks and letters only smudge an icon
  return `<svg class="i" viewBox="${b.x + b.w / 2 - n / 2} ${b.y + b.h / 2 - n / 2} ${n} ${n}" style="stroke-width:${n / 15}" aria-hidden="true">${outline(o).filter(long)
    .map(l => `<path d="${d(l)}"${l.d ? ` stroke-dasharray="${n / 12} ${n / 10}"` : ''}/>`).join('')}</svg>`;
}

const chooser = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => {
  [...chooser.files].forEach((f, i) => ed.addImage(f, i));
  chooser.value = '';
} });
document.body.append(chooser);
const picture = () => { ed.commitText(); chooser.click(); };

/* ---------- options ---------- */

const keepFocus = e => { if (!e.target.closest('input,select')) e.preventDefault(); }; // the text being typed keeps its caret
options.addEventListener('mousedown', keepFocus);
rail.addEventListener('mousedown', keepFocus);

const seg = (...items) => h('div', { class: 'seg', role: 'group' }, items.map(([name, label, active, run]) =>
  button(name, label, run, { 'aria-pressed': String(!!active) })));

const swatches = (list, current, run) => h('div', { class: 'swatches', role: 'group', 'aria-label': 'Boja' },
  list.map(([c, name], i) => h('button', { type: 'button', class: 'sw', style: `--c:${list === MARKS ? c : adapt(c, S.dark)}`, 'aria-label': name,
    'data-tip': name, 'data-key': i < 10 ? (i + 1) % 10 : null, 'aria-pressed': String(c === current), onclick: () => run(c) })),
  list === COLORS && h('label', { class: 'sw any', style: `--c:${adapt(opt.custom, S.dark)}`, 'data-tip': 'Bilo koja boja', 'aria-pressed': String(current === opt.custom) },
    h('input', { type: 'color', value: opt.custom, 'aria-label': 'Bilo koja boja',
      onclick: () => { if (current !== opt.custom) run(opt.custom); },
      oninput: e => { opt.custom = e.target.value; e.target.parentNode.style.setProperty('--c', adapt(opt.custom, S.dark)); opt.color = opt.custom; },
      onchange: e => run(e.target.value) })));

function slider(label, value, min, max, run, live, dotted = true) {
  const dot = h('i', { style: `--d:${Math.min(22, value)}px` });
  const out = h('output', {}, Math.round(value));
  const r = h('input', { type: 'range', min, max, value, 'aria-label': label,
    oninput: () => { dot.style.setProperty('--d', Math.min(22, r.value) + 'px'); out.value = r.value; live?.(+r.value); },
    onchange: () => { run(+r.value); r.blur(); } });
  return h('label', { class: 'size', 'data-tip': label }, dotted && h('span', { class: 'dot' }, dot), r, out);
}

const sizeOf = (tool, label, min, max) => slider(label, opt[tool].s, min, max, saveOpt, v => { opt[tool].s = v; ed.cursor(); });

function setColor(c) {
  const marks = S.sel.size > 0 && ed.picked().every(o => o.t === 'mark');
  if (opt.tool === 'mark' || marks) opt.markColor = c;
  else opt.color = c;
  saveOpt();
  if (S.sel.size || ed.editedText()) ed.restyle(() => ({ c }), o => !!o.c);
  ed.cursor();
  render();
}

function setShape(patch) {
  Object.assign(opt.shape, patch);
  saveOpt();
  if (S.sel.size) ed.restyle(o => ({ ...('d' in patch ? { d: +patch.d } : patch) }), o => o.t === 'shape' || ('d' in patch && o.t === 'ink' && !o.v));
  render();
}
const dashes = d => seg(['solid', 'Puna linija', !d, () => setShape({ d: false })], ['dashed', 'Isprekidana linija', d, () => setShape({ d: true })]);
const fills = f => seg(['hollow', 'Samo ivica', f === 0, () => setShape({ f: 0 })], ['tint', 'Providna ispuna', f === 1, () => setShape({ f: 1 })],
  ['full2', 'Puna ispuna', f === 2, () => setShape({ f: 2 })]);
const closable = k => outline({ t: 'shape', k, x: 0, y: 0, w: 100, h: 100, r: 0, s: 2, n: 3, m: 3 }).some(l => l.z);

const stepper = (label, key, from = opt.shape) => h('label', { class: 'step', 'data-tip': label }, h('span', {}, label),
  h('input', { type: 'number', min: 1, max: 20, value: from[key], onchange: e => setShape({ [key]: Math.max(1, Math.min(20, +e.target.value || 1)) }) }));

function setText(patch) {
  Object.assign(opt.text, patch);
  saveOpt();
  if (S.sel.size || ed.editedText()) ed.restyle(() => patch, o => o.t === 'text');
  render();
}
const textOptions = t => [
  h('select', { 'aria-label': 'Font', 'data-tip': 'Font', onchange: e => { setText({ ff: e.target.value }); e.target.blur(); } },
    Object.entries(FONTS).map(([k, [name]]) => h('option', { value: k, selected: k === t.ff }, name))),
  slider('Veličina slova', t.s, 14, 120, s => setText({ s }), s => { if (ed.editedText()) { opt.text.s = s; ed.restyle(() => ({ s }), undefined, true); } }, false),
  seg(['bold', 'Podebljano', t.b, () => setText({ b: !t.b })], ['italic', 'Iskošeno', t.i, () => setText({ i: !t.i })]),
];

const VIEWS = {
  pen: () => [
    seg(['pen', 'Olovka, ista debljina', !opt.pen.brush, () => { opt.pen.brush = false; saveOpt(); render(); }],
      ['brush', 'Četkica, brže je tanje', opt.pen.brush, () => { opt.pen.brush = true; saveOpt(); render(); }]),
    swatches(COLORS, opt.color, setColor), sizeOf('pen', 'Debljina', 1, 40)],
  mark: () => [swatches(MARKS, opt.markColor, setColor), sizeOf('mark', 'Širina markera', 8, 80)],
  eraser: () => [
    seg(['piece', 'Briše deo', !opt.eraser.whole, () => { opt.eraser.whole = false; saveOpt(); render(); }],
      ['whole', 'Briše ceo potez', opt.eraser.whole, () => { opt.eraser.whole = true; saveOpt(); render(); }]),
    sizeOf('eraser', 'Veličina gumice', 8, 120), hint('Desni klik briše i dok je izabran drugi alat')],
  shape: () => [
    h('button', { type: 'button', class: 'ib now', 'data-tip': NAMES[opt.shape.k], 'aria-label': NAMES[opt.shape.k], html: shapeIcon(opt.shape.k),
      onclick: () => { const g = isMath() ? 'math' : 'shape'; shapes(g, rail.querySelector(`[data-tool=${g}]`)); } }),
    swatches(COLORS, opt.color, setColor), sizeOf('shape', 'Debljina linije', 1, 24), dashes(opt.shape.d),
    closable(opt.shape.k) && fills(opt.shape.f),
    opt.shape.k === 'table' && [stepper('Redova', 'n'), stepper('Kolona', 'm')]].flat(),
  fill: () => [swatches(COLORS, opt.color, setColor),
    seg(['full2', 'Puna boja', !opt.fill.tint, () => { opt.fill.tint = false; saveOpt(); render(); }],
      ['tint', 'Providna boja', opt.fill.tint, () => { opt.fill.tint = true; saveOpt(); render(); }])],
  text: () => { const t = ed.editedText() ?? { ...opt.text, c: opt.color }; return [...textOptions(t), swatches(COLORS, t.c, setColor)]; },
  pick: () => [hint('Klikni na nešto na strani da uzmeš njegovu boju')],
  laser: () => [hint('Drži levi klik i pokazuj, trag sam nestaje')],
  select: () => {
    const list = ed.picked();
    if (!list.length) return [
      seg(['rect', 'Pravougaoni izbor', !opt.select.lasso, () => { opt.select.lasso = false; saveOpt(); render(); }],
        ['lasso', 'Slobodan izbor', opt.select.lasso, () => { opt.select.lasso = true; saveOpt(); render(); }]),
      hint('Klikni ili prevuci preko onoga što hoćeš da izabereš')];
    const all = (...types) => list.every(o => types.includes(o.t)), first = list.find(o => o.c), one = list.length === 1 && list[0];
    return [
      all('text') && textOptions(list[0]),
      first && swatches(all('mark') ? MARKS : COLORS, list.every(o => !o.c || o.c === first.c) ? first.c : null, setColor),
      all('ink', 'shape', 'mark') && slider('Debljina', list[0].s, 1, all('mark') ? 80 : 40, s =>
        ed.restyle(o => ({ s, ...(o.v ? { p: o.p.map((v, i) => (i % 3 === 2 ? Math.round(v * (s / o.s) * 100) / 100 : v)) } : {}) }))),
      all('shape') && dashes(list[0].d),
      all('shape') && !list.some(isLine) && list.every(o => closable(o.k)) && fills(list[0].f),
      one?.k === 'table' && [stepper('Redova', 'n', one), stepper('Kolona', 'm', one)],
      one?.t === 'img' && seg(['half', 'Prati tamni papir', one.doc, () => ed.restyle(o => ({ doc: !o.doc }))]),
      h('div', { class: 'seg bare' }, button('copy', 'Dupliraj', ed.duplicate, { 'data-key': 'Ctrl D' }),
        button('front', 'Ispred svega', () => ed.reorder(true)), button('behind', 'Iza svega', () => ed.reorder(false)),
        button('trash', 'Obriši', ed.removeSelected, { 'data-key': 'Del' }))].flat();
  },
};
const hint = text => h('span', { class: 'hint' }, text);

let shown = '';
export function render() {
  if (!S.page) return;
  for (const b of rail.querySelectorAll('button')) {
    const t = b.dataset.tool;
    b.ariaPressed = String(t === 'math' ? opt.tool === 'shape' && isMath() : t === 'shape' ? opt.tool === 'shape' && !isMath() : t === opt.tool);
  }
  $('undo').disabled = !ed.canUndo();
  $('redo').disabled = !ed.canRedo();
  const sel = opt.tool === 'select' ? ed.picked().map(o => [o.t, o.c, o.s, o.d, o.f, o.doc, o.ff, o.b, o.i]) : 0;
  const key = JSON.stringify([opt, sel, S.dark, !!ed.editedText()]);
  if (key === shown) return; // rebuilding would drop a slider that is being dragged
  shown = key;
  options.replaceChildren(...VIEWS[ed.editedText() ? 'text' : opt.tool]().filter(Boolean));
}
on('ui', render);
on('theme', render);
on('color', c => { opt.custom = COLORS.some(([v]) => v === c) ? opt.custom : c; setColor(c); });
on('swatch', i => { const list = opt.tool === 'mark' ? MARKS : COLORS; if (list[i]) setColor(list[i][0]); });
on('size', d => {
  const t = opt[opt.tool];
  if (!t?.s) return;
  t.s = Math.max(1, Math.min(120, t.s + d * Math.max(1, Math.round(t.s / 8))));
  saveOpt();
  ed.cursor();
  render();
});
on('picture', picture);
on('shapes', group => shapes(group, rail.querySelector(`[data-tool=${group}]`)));
$('undo').addEventListener('click', ed.undo);
$('redo').addEventListener('click', ed.redo);
