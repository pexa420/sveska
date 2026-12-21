// The shelf with all notebooks.
import { call, flush } from './host.js';
import { newId, on } from './state.js';
import { actions, ask, button, h, icon, modal, pagesText, popover, themeButton, toast } from './ui.js';
import { morph, openBook, paperIcon, saveMeta } from './book.js';

const COVERS = [['#35577d', 'Plava'], ['#4f7d66', 'Zelena'], ['#b8573f', 'Terakota'], ['#c2922f', 'Senf'], ['#6f5585', 'Ljubičasta'],
  ['#b4637c', 'Roze'], ['#3b7f86', 'Tirkizna'], ['#43474f', 'Grafit']];
const home = document.getElementById('home');

const cover = (meta, tag = 'div', props = {}) => write(h(tag, { class: 'cover', style: `--c:${meta.color}`, ...props },
  h('span', { class: 'label' }, h('span'))), meta.name);
function write(el, name) { // long words get smaller letters instead of breaking in the middle
  const text = el.querySelector('.label span');
  text.textContent = name || 'Nova sveska';
  text.style.fontSize = Math.max(11, Math.min(17, 221 / Math.max(...text.textContent.split(/\s+/).map(w => w.length)))) + 'px';
  return el;
}

async function notebooks() {
  const list = await call('list');
  return list.map(({ id, meta }) => {
    let m = {};
    try { m = JSON.parse(meta); } catch { /* a damaged list of pages heals when the notebook opens */ }
    return { id, meta: { name: id, color: COVERS[0][0], format: 'ekran', paper: 'grid', pages: [], created: 0, ...m } };
  }).sort((a, b) => (b.meta.opened ?? b.meta.created) - (a.meta.opened ?? a.meta.created));
}

function ago(t) {
  const s = (t - Date.now()) / 1000, f = new Intl.RelativeTimeFormat('sr-Latn', { numeric: 'auto' });
  if (s > -60) return 'upravo sad';
  if (s > -3600) return f.format(Math.round(s / 60), 'minute');
  const day = v => new Date(v).setHours(0, 0, 0, 0), days = Math.round((day(t) - day(Date.now())) / 864e5);
  if (!days) return 'danas';
  return days > -30 ? f.format(days, 'day') : new Date(t).toLocaleDateString('sr-Latn-RS', { day: 'numeric', month: 'long', year: 'numeric' });
}

export async function showHome(from) {
  await flush();
  const list = await notebooks();
  const draw = () => {
    const today = new Date().toLocaleDateString('sr-Latn-RS', { weekday: 'long', day: 'numeric', month: 'long' });
    home.replaceChildren(
      h('header', {}, h('div', {}, h('h1', {}, 'Sveske'), h('p', {}, list.length ? today : 'Napravi prvu svesku i počni da pišeš.')), themeButton()),
      h('div', { id: 'shelf' }, list.map(card), h('div', { class: 'nb' },
        h('button', { type: 'button', class: 'cover add', html: icon('plus'), onclick: () => edit() }, h('span', {}, 'Nova sveska')))));
    home.hidden = false;
    document.getElementById('book').hidden = true;
  };
  if (!from) return draw();
  await morph(document.getElementById('page'), () => home.querySelector(`[data-id="${CSS.escape(from)}"] .cover`), draw);
}
on('home', showHome);

function card(nb) {
  const { meta } = nb;
  const front = cover(meta, 'button', { type: 'button', onclick: () => openBook(nb, front) });
  const more = button('more', 'Opcije', e => {
    const item = (name, text, run) => h('button', { type: 'button', class: 'item', html: icon(name), onclick: () => { pop.hidePopover(); run(); } }, h('span', {}, text));
    const pop = popover(e.currentTarget, 'bottom', item('edit', 'Izmeni ime i boju', () => edit(nb)), h('hr'), item('trash', 'Obriši svesku', () => remove(nb)));
  }, { class: 'ib tiny', 'data-tip': null });
  return h('div', { class: 'nb', 'data-id': nb.id, oncontextmenu: () => more.click() }, front,
    h('div', { class: 'meta' }, h('span', {}, `${pagesText(Math.max(1, meta.pages.length))} · ${ago(meta.opened ?? meta.created)}`), more));
}

async function remove(nb) {
  if (!await ask(`Obrisati svesku „${nb.meta.name}“?`, 'Cela sveska ide u Recycle Bin, odakle može da se vrati.', 'Obriši')) return;
  try { await call('recycle', [nb.id]); } catch { toast('Sveska nije obrisana. Možda je neki njen fajl otvoren u drugom programu.'); }
  showHome();
}

// A new notebook, or the name and colour of an existing one.
function edit(nb) {
  const m = nb ? { ...nb.meta } : { name: '', color: COVERS[Math.floor(Math.random() * COVERS.length)][0], format: 'ekran', paper: 'grid' };
  const preview = cover(m);
  const radios = (key, items) => h('div', { class: 'tiles', role: 'radiogroup' }, items.map(([value, label, html]) => h('label', { class: 'tile' },
    h('input', { type: 'radio', name: key, value, checked: m[key] === value, onchange: () => { m[key] = value; } }), h('span', { html }), label)));
  const name = h('input', { type: 'text', value: m.name, placeholder: 'npr. Algebra 1', maxlength: 60, required: true, autofocus: true, 'aria-label': 'Naziv sveske',
    oninput: () => { m.name = name.value; write(preview, m.name); } });
  const sheet = (w, height) => `<svg class="i thin" viewBox="0 0 24 24" aria-hidden="true"><rect x="${12 - w / 2}" y="${12 - height / 2}" width="${w}" height="${height}" rx="1.5"/></svg>`;
  const form = h('form', { method: 'dialog' },
    h('h2', {}, nb ? 'Izmeni svesku' : 'Nova sveska'), name,
    !nb && [h('h3', {}, 'Strana'), radios('format', [['ekran', 'Položena, kao ekran', sheet(20, 11.5)], ['a4', 'A4 uspravna', sheet(13, 18.5)]]),
      h('h3', {}, 'Papir'), radios('paper', [['grid', 'Kvadratići', paperIcon('grid')], ['lines', 'Linije', paperIcon('lines')],
        ['dots', 'Tačkice', paperIcon('dots')], ['blank', 'Prazan', paperIcon('blank')]])],
    h('h3', {}, 'Korice'),
    h('div', { class: 'swatches', role: 'radiogroup' }, COVERS.map(([c, label]) => h('label', { class: 'sw big', style: `--c:${c}`, 'data-tip': label },
      h('input', { type: 'radio', name: 'color', value: c, checked: m.color === c, 'aria-label': label,
        onchange: () => { m.color = c; preview.style.setProperty('--c', c); } })))),
    actions(nb ? 'Sačuvaj' : 'Napravi'));
  const d = modal('make', preview, form);
  d.addEventListener('close', async () => {
    if (d.returnValue !== 'yes') return;
    m.name = name.value.trim() || 'Sveska';
    if (nb) {
      Object.assign(nb.meta, m);
      saveMeta(nb);
      return showHome();
    }
    const slug = m.name.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const made = { id: `${slug || 'sveska'}-${newId().slice(-5)}`, meta: { ...m, pages: [], created: Date.now() } };
    saveMeta(made);
    await showHome();
    openBook(made, home.querySelector(`[data-id="${made.id}"] .cover`));
  });
}
