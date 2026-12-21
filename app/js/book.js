// An open notebook: its pages, turning them, the overview, PDF in and out.
import { FORMATS } from './geom.js';
import { imagesReady, pageSVG, paint, useFolder } from './draw.js';
import { call, flush, onSave, saveLater } from './host.js';
import { S, emit, newId, on } from './state.js';
import { actions, button, h, icon, modal, pagesText, popover, setTheme, toast } from './ui.js';
import * as ed from './editor.js';

const $ = id => document.getElementById(id);
const pageEl = $('page');
const pagePath = id => `${S.nb.id}/strane/${id}.json`;

/* ---------- storing ---------- */

const savePage = page => saveLater(pagePath(page.id), () => {
  const { w, h: height, paper, bg, objs } = page;
  return JSON.stringify({ w, h: height, paper, bg, objs });
});
export const saveMeta = (nb = S.nb) => saveLater(`${nb.id}/sveska.json`, () => JSON.stringify(nb.meta));

on('change', () => savePage(S.page));
let slow;
onSave(state => {
  clearTimeout(slow);
  const say = (text, bad) => { $('saved').textContent = text; $('saved').classList.toggle('bad', !!bad); };
  if (state === 'ok') say('Sačuvano');
  else if (state === 'error') say('Nije sačuvano, pokušavam ponovo', true);
  else slow = setTimeout(() => say('Čuvam…'), 1500);
});

function blank() {
  const [w, height] = FORMATS[S.nb.meta.format] ?? FORMATS.ekran;
  return { id: newId(), w, h: height, paper: S.nb.meta.paper, objs: [] };
}

async function load(id) {
  if (!S.pages.has(id)) {
    const raw = await call('read', [pagePath(id)]);
    let page = { ...blank(), id };
    try {
      if (raw) page = { ...JSON.parse(raw), id };
    } catch { // never overwrite something that could not be read
      await call('copy', [pagePath(id), pagePath(id) + '.osteceno']);
      toast('Jedna strana nije mogla da se pročita. Original je ostavljen u folderu sveske.');
    }
    S.pages.set(id, page);
  }
  return S.pages.get(id);
}

/* ---------- open and close ---------- */

export async function openBook(nb, cover) {
  S.nb = nb;
  S.pages = new Map();
  S.page = null;
  useFolder(nb.id);
  const { meta } = nb;
  // Page files the list does not know (brought back from the Recycle Bin) rejoin at the end.
  const files = (await call('files', [`${nb.id}/strane`])).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
  meta.pages.push(...files.filter(f => !meta.pages.includes(f)));
  if (!meta.pages.length) {
    const p = blank();
    S.pages.set(p.id, p);
    meta.pages.push(p.id);
    savePage(p);
  }
  meta.opened = Date.now();
  saveMeta();
  S.index = Math.max(0, Math.min(meta.last ?? 0, meta.pages.length - 1));
  const page = await load(meta.pages[S.index]);
  await imagesReady(page);
  $('name').textContent = meta.name;
  $('saved').textContent = 'Sačuvano';
  document.documentElement.style.setProperty('--nb', meta.color);
  call('title', [`${meta.name} - Sveska`]);
  await morph(cover, () => pageEl, () => {
    $('home').hidden = true;
    $('book').hidden = false;
    ed.show(page);
    label();
  });
  preload();
}

async function closeBook() {
  ed.commitText();
  const { id } = S.nb;
  S.page = null;
  call('title', ['Sveska']);
  emit('home', id);
}

// The cover grows into the page, and back.
export async function morph(from, to, swap) {
  if (!from || !document.startViewTransition) return swap();
  const name = (el, v) => { if (el) el.style.viewTransitionName = v; };
  name(from, 'sveska');
  const t = document.startViewTransition(() => {
    name(from, '');
    swap();
    name(to(), 'sveska');
  });
  t.finished.finally(() => name(to(), ''));
  await t.updateCallbackDone;
}

/* ---------- turning pages ---------- */

function label() {
  const n = S.nb.meta.pages.length;
  $('count').replaceChildren(h('b', {}, S.index + 1), h('span', {}, n));
  $('prev').disabled = S.index === 0;
  $('next').disabled = S.index === n - 1 && !S.page.objs.length && !S.page.bg;
  pageEl.dataset.under = Math.min(2, n - 1 - S.index); // paper edges still below this sheet
}
on('ui', () => { if (S.page) label(); });

const preload = () => [S.index + 1, S.index - 1].forEach(i => { const id = S.nb.meta.pages[i]; if (id) load(id).then(imagesReady); });

let moving = 0;
async function goTo(i, still) {
  ed.commitText();
  const mine = ++moving, page = await load(S.nb.meta.pages[i]);
  await Promise.race([imagesReady(page), new Promise(ok => setTimeout(ok, 600))]);
  if (mine !== moving || !S.page) return; // another turn came first
  const dir = Math.sign(i - S.index);
  const swap = () => {
    S.index = i;
    ed.show(page);
    label();
  };
  if (still || !dir || matchMedia('(prefers-reduced-motion: reduce)').matches) swap();
  else leaf(dir, swap);
  S.nb.meta.last = i;
  saveMeta();
  preload();
}

// Forward: the old sheet swings away over the spine. Back: the earlier sheet swings in.
function leaf(dir, swap) {
  const stage = $('turn'), v = stage.getBoundingClientRect();
  const copy = () => { // where the sheet lies right now
    const c = ed.snapshot(), p = pageEl.getBoundingClientRect();
    c.style.left = p.left - v.left + 'px';
    c.style.top = p.top - v.top + 'px';
    return c;
  };
  const old = copy();
  swap();
  const sheet = dir > 0 ? old : copy();
  sheet.className = 'leaf';
  stage.replaceChildren(old, sheet);
  const away = { transform: 'rotateY(-100deg)', filter: 'brightness(.82)' }, flat = { transform: 'rotateY(0)', filter: 'brightness(1)' };
  sheet.animate(dir > 0 ? [flat, away] : [away, flat], { duration: 380, easing: dir > 0 ? 'cubic-bezier(.5,0,.8,.5)' : 'cubic-bezier(.2,.5,.4,1)' })
    .finished.catch(() => {}).then(() => { sheet.remove(); old.remove(); });
}

async function turn(dir) {
  ed.commitText();
  const { pages } = S.nb.meta, i = S.index + dir;
  if (i < 0) return;
  if (i < pages.length) return goTo(i);
  if (S.page.objs.length || S.page.bg) return addPage(i); // past the last written page: a fresh one
}
on('turn', turn);

let refresh = null; // redraws the overview while it is open

function insert(at, list) {
  for (const p of list) { S.pages.set(p.id, p); savePage(p); }
  S.nb.meta.pages.splice(at, 0, ...list.map(p => p.id));
  saveMeta();
  refresh?.();
}
function addPage(at) {
  ed.commitText();
  insert(at, [blank()]);
  return goTo(at);
}

async function removePage(i) {
  ed.commitText();
  const nb = S.nb, { pages } = nb.meta, page = await load(pages[i]);
  pages.splice(i, 1);
  if (!pages.length) insert(0, [blank()]);
  S.index = Math.max(0, Math.min(i < S.index ? S.index - 1 : S.index, pages.length - 1));
  saveMeta();
  await flush();
  await call('recycle', [pagePath(page.id)]);
  await goTo(S.index, true);
  refresh?.();
  toast(`Strana ${i + 1} je obrisana.`, 'Vrati', () => {
    if (S.nb !== nb || !S.page) return toast('Strana je u Recycle Bin-u, odatle može da se vrati.');
    const at = Math.min(i, pages.length);
    insert(at, [page]);
    goTo(at, true);
  });
}

/* ---------- all pages ---------- */

function overview() {
  ed.commitText();
  const grid = h('div', { class: 'grid' }), note = h('span', { class: 'hint' });
  const seen = new IntersectionObserver(list => list.forEach(async ({ isIntersecting, target }) => {
    if (!isIntersecting) return;
    seen.unobserve(target);
    const page = await load(target.dataset.id), c = target.querySelector('canvas');
    await imagesReady(page);
    const k = (c.clientWidth * devicePixelRatio) / page.w;
    c.style.aspectRatio = `${page.w}/${page.h}`;
    c.width = Math.round(page.w * k);
    c.height = Math.round(page.h * k);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.scale(k, k);
    paint(x, page, { dark: S.dark, k });
  }));
  let held = null;
  const order = () => {
    const current = S.nb.meta.pages[S.index];
    S.nb.meta.pages = [...grid.querySelectorAll('[data-id]')].map(el => el.dataset.id);
    S.index = S.nb.meta.last = S.nb.meta.pages.indexOf(current);
    saveMeta();
    label();
    fill();
  };
  const cell = (id, i) => {
    const { w, h: height } = S.pages.get(id) ?? blank();
    const el = h('div', { class: 'cell', draggable: 'true', 'data-id': id,
      ondragstart: e => { held = el; e.dataTransfer.effectAllowed = 'move'; el.classList.add('held'); },
      ondragover: e => {
        if (!held || held === el) return;
        e.preventDefault();
        const r = el.getBoundingClientRect();
        el[e.clientX > r.left + r.width / 2 ? 'after' : 'before'](held);
      },
      ondragend: () => { held = null; order(); } },
    h('button', { type: 'button', class: 'thumb', 'aria-label': `Strana ${i + 1}`, 'aria-current': i === S.index && 'page',
      onclick: () => { d.close(); goTo(i); } }, h('canvas', { style: `aspect-ratio:${w}/${height}` })),
    h('footer', {}, h('span', {}, i + 1), button('trash', 'Obriši stranu', () => removePage(i), { class: 'ib tiny' })));
    seen.observe(el);
    return el;
  };
  const fill = () => {
    const { pages } = S.nb.meta;
    note.textContent = `${pagesText(pages.length)}, prevuci da promeniš redosled`;
    grid.replaceChildren(...pages.map(cell), h('div', { class: 'cell' },
      h('button', { type: 'button', class: 'thumb new', html: icon('plus'), 'aria-label': 'Nova strana', style: `aspect-ratio:${S.page.w}/${S.page.h}`,
        onclick: () => { d.close(); addPage(S.nb.meta.pages.length); } }), h('footer', {}, h('span', {}, 'Nova strana'))));
  };
  const d = modal('over', h('header', {}, h('h2', {}, S.nb.meta.name), note, button('close', 'Zatvori', () => d.close())), grid);
  refresh = fill;
  d.addEventListener('close', () => { refresh = null; });
  fill();
  grid.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
}

/* ---------- menu ---------- */

const PAPERS = [['blank', 'Prazan'], ['lines', 'Linije'], ['grid', 'Kvadratići'], ['dots', 'Tačkice']];
export const paperIcon = p => `<svg class="i thin" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path${p === 'dots' ? ' style="stroke-width:2.4"' : ''} d="${
  { blank: '', lines: 'M3 9h18M3 15h18', grid: 'M3 9h18M3 15h18M9 3v18M15 3v18', dots: 'M8.5 8.5h.01M15.5 8.5h.01M8.5 15.5h.01M15.5 15.5h.01' }[p]}"/></svg>`;

function menu(e) {
  const item = (name, text, run, key) => h('button', { type: 'button', class: 'item', html: icon(name), onclick: () => { pop.hidePopover(); run(); } },
    h('span', {}, text), key && h('kbd', {}, key));
  const papers = h('div', { class: 'seg' }, PAPERS.map(([p, name]) => h('button', { type: 'button', class: 'ib', 'data-tip': name, 'aria-label': name,
    'aria-pressed': String(S.page.paper === p), html: paperIcon(p), onclick: ev => {
      S.page.paper = S.nb.meta.paper = p; // new pages follow
      papers.querySelectorAll('button').forEach(b => { b.ariaPressed = String(b === ev.currentTarget); });
      ed.repaint();
      savePage(S.page);
      saveMeta();
    } })));
  const pop = popover(e.currentTarget, 'bottom', !S.page.bg && h('div', { class: 'row' }, h('span', {}, 'Papir'), papers),
    item('load', 'Ubaci PDF…', () => pdfChooser.click()), item('save', 'Izvezi svesku u PDF…', exportPDF),
    item('full', 'Ceo ekran', () => call('fullscreen'), 'F11'), item('keys', 'Prečice', shortcuts),
    h('hr'), item('trash', 'Obriši ovu stranu', () => removePage(S.index)));
}

const SHORTCUTS = [['Desni klik', 'briše, koji god alat da je izabran'], ['Shift dok crtaš', 'prava linija, pravilan oblik'],
  ['Ctrl dok crtaš oblik', 'bez hvatanja za kvadratiće'], ['Ctrl + točkić', 'zumiranje, a Ctrl 0 vraća celu stranu'],
  ['Space ili srednji klik', 'pomeranje strane'], ['PgUp, PgDn, strelice', 'prethodna i sledeća strana'], ['Bočna dugmad miša', 'listanje strana'],
  ['Ctrl Z, Ctrl Y', 'poništi i vrati'], ['Ctrl C, X, V, D', 'kopiraj, iseci, nalepi, dupliraj'], ['Ctrl V', 'ubacuje sliku ili tekst iz drugog programa'],
  ['1 do 0', 'boje'], ['+ i -', 'deblje i tanje'], ['F11', 'ceo ekran']];
function shortcuts() {
  const d = modal('small', h('h2', {}, 'Prečice'), h('dl', {}, SHORTCUTS.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('footer', {}, h('button', { type: 'button', class: 'solid', onclick: () => d.close() }, 'U redu')));
}

/* ---------- PDF ---------- */

const pdfChooser = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true, onchange: () => {
  if (pdfChooser.files[0]) importPDF(pdfChooser.files[0]);
  pdfChooser.value = '';
} });
document.body.append(pdfChooser);
on('pdf', file => importPDF(file));

async function importPDF(file) {
  let count;
  try { count = await call('pdfOpen', [], [file]); } catch { return toast('Ovaj PDF ne može da se otvori. Možda je zaključan lozinkom.'); }
  const range = count === 1 ? [1, 1] : await pickRange(file.name, count);
  if (!range) return;
  const [from, to] = range, nb = S.nb, at = S.index + 1, t = toast('Ubacujem PDF…'), list = [];
  t.stay();
  try {
    for (let i = from; i <= to; i++) {
      t.say(`Ubacujem ${i - from + 1} od ${to - from + 1}…`);
      const src = newId(), { w, h: height, ext } = await call('pdfPage', [i - 1, 1800, `${nb.id}/slike/${src}`]);
      if (S.nb !== nb || !S.page) return; // left the notebook meanwhile
      const W = w > height ? FORMATS.ekran[0] : FORMATS.a4[0];
      list.push({ id: newId(), w: W, h: Math.round((W * height) / w), paper: 'blank', bg: src + ext, objs: [] });
    }
  } catch { toast('PDF nije ubačen do kraja.'); } finally { t.gone(); }
  if (!list.length) return;
  insert(at, list);
  await goTo(at);
}

const pickRange = (name, count) => new Promise(done => {
  const num = (text, value) => h('label', {}, text, h('input', { type: 'number', min: 1, max: count, value, required: true }));
  const a = num('Od strane', 1), b = num('Do strane', count);
  const form = h('form', { method: 'dialog' }, h('h2', {}, 'Ubaci PDF'), h('p', {}, `${name}, ${pagesText(count)}. Svaka postaje strana sveske po kojoj pišeš.`),
    h('div', { class: 'pair' }, a, b), actions('Ubaci'));
  const d = modal('small', form);
  d.addEventListener('close', () => {
    const x = +a.lastChild.value, y = +b.lastChild.value;
    done(d.returnValue === 'yes' ? [Math.min(x, y), Math.max(x, y)] : null);
  });
});

async function exportPDF() {
  ed.commitText();
  const nb = S.nb;
  if (!await call('pdfAsk', [nb.meta.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Sveska'])) return;
  const t = toast('Pravim PDF…'), box = $('print');
  t.stay();
  try {
    const pages = [];
    for (const id of nb.meta.pages) pages.push(await load(id));
    box.innerHTML = pages.map(pageSVG).join('');
    const sizes = [...new Set(pages.map(p => `${p.w}x${p.h}`))];
    box.append(h('style', {}, sizes.map((s, i) => { // 1 unit = 0.2 mm
      const [w, height] = s.split('x').map(v => v / 5);
      return `@page p${i}{size:${w}mm ${height}mm;margin:0} #print svg[data-size="${s}"]{page:p${i};width:${w}mm;height:${height}mm}`;
    }).join('')));
    await Promise.all(pages.map(imagesReady));
    await Promise.all([...box.querySelectorAll('image')].map(img => img.decode().catch(() => {}))); // or pictures print blank
    await call('pdfPrint');
    toast('PDF je sačuvan.', 'Prikaži', () => call('showSaved'));
  } catch (e) {
    toast('PDF nije sačuvan: ' + e.message);
  } finally {
    t.gone();
    box.replaceChildren();
  }
}

/* ---------- wiring ---------- */

const wire = { back: closeBook, prev: () => turn(-1), next: () => turn(1), add: () => addPage(S.index + 1), all: overview, count: overview, menu,
  theme: () => setTheme(!S.dark), zoomin: () => ed.zoomTo(S.zoom * 1.2), zoomout: () => ed.zoomTo(S.zoom / 1.2), zoom: ed.zoomFit };
for (const [id, run] of Object.entries(wire)) $(id).addEventListener('click', run);
on('zoom', () => { $('zoom').textContent = Math.round(S.zoom * 100) + '%'; });
on('theme', ed.themeChanged);
on('toast', text => toast(text));
