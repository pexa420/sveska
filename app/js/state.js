// What is open right now, the tool settings, and a tiny event hub between the modules.
export const S = {
  nb: null,          // { id, meta } of the open notebook
  pages: new Map(),  // loaded pages by id
  index: 0,
  page: null,        // { id, w, h, paper, bg, objs }
  zoom: 1,
  fit: true,         // zoom follows the window until the user zooms
  dark: false,
  sel: new Set(),    // selected objects
  skip: new Set(),   // objects shown on the live layer instead of the page
  temp: null,        // objects to show while an eraser stroke is in progress
};

const heard = {};
export const on = (name, fn) => { (heard[name] ??= []).push(fn); };
export const emit = (name, ...a) => heard[name]?.forEach(fn => fn(...a));

const saved = JSON.parse(localStorage.getItem('alati') || '{}');
const initial = {
  tool: 'pen',
  color: '#1f2328',
  markColor: '#ffe14d',
  custom: '#8b5cf6',
  select: { lasso: false },
  pen: { s: 4, brush: false },
  mark: { s: 28 },
  eraser: { s: 36, whole: false },
  shape: { k: 'rect', s: 4, d: false, f: 0, n: 3, m: 3 },
  fill: { tint: false },
  text: { s: 30, ff: 'ui', b: false, i: false },
};
export const opt = Object.fromEntries(Object.entries(initial).map(([k, v]) =>
  [k, typeof v === 'object' ? { ...v, ...saved[k] } : saved[k] ?? v]));
if (opt.tool === 'pick') opt.tool = 'pen';
export const saveOpt = () => localStorage.setItem('alati', JSON.stringify(opt));

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
