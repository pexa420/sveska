// Small building blocks: elements, icons, toasts, dialogs, popovers, theme.
import { call } from './host.js';
import { S, emit } from './state.js';

// Icons: Lucide (ISC licence).
const ICONS = {
  back: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  zoomin: '<circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.6-4.6M11 8v6M8 11h6"/>',
  zoomout: '<circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.6-4.6M8 11h6"/>',
  newpage: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M9 15h6M12 18v-6"/>',
  select: '<path d="M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.13 1.58a2 2 0 0 0-1.43 1.43l-1.58 6.13a.5.5 0 0 1-.95.06z"/>',
  pen: '<path d="M21.17 6.81a1 1 0 0 0-3.98-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
  brush: '<path d="m11 10 3 3"/><path d="M6.5 21A3.5 3.5 0 1 0 3 17.5a2.62 2.62 0 0 1-.71 1.79A1 1 0 0 0 3 21z"/><path d="M9.97 17.03 21.38 5.62a1 1 0 0 0-3-3L6.97 14.03"/>',
  mark: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  shape: '<rect x="3" y="3" width="11" height="11" rx="1.5"/><circle cx="15.5" cy="15.5" r="5.5"/>',
  math: '<path d="M5 3v16h16"/><path d="m5 19 6-6"/><path d="m2 6 3-3 3 3"/><path d="m18 16 3 3-3 3"/>',
  text: '<path d="M12 4v16"/><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2"/><path d="M9 20h6"/>',
  fill: '<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>',
  pick: '<path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  laser: '<path d="M3 18c3.5 1.5 4-9 8-9 3.4 0 2.2 6 5 5.5 1.3-.2 1.9-2 2.3-4" stroke-opacity=".55"/><circle cx="18.8" cy="7.4" r="2.6" fill="currentColor"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  pages: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  moon: '<path d="M20.99 12.49A9 9 0 1 1 11.51 3a7 7 0 0 0 9.48 9.49Z"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/>',
  front: '<rect x="8" y="8" width="8" height="8" rx="2" fill="currentColor"/><path d="M4 10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2"/><path d="M14 20a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2"/>',
  behind: '<rect x="14" y="14" width="8" height="8" rx="2"/><rect x="2" y="2" width="8" height="8" rx="2"/><path d="M7 14v1a2 2 0 0 0 2 2h1M14 7h1a2 2 0 0 1 2 2v1"/>',
  save: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>',
  load: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 12v6"/><path d="m15 15-3-3-3 3"/>',
  full: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  keys: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
  edit: '<path d="M12 20h9"/><path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  rect: '<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3 3"/>',
  lasso: '<path d="M3.7 14.5C2.6 13.2 2 11.7 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1"/><path d="M7 22a5 5 0 0 1-2-4"/><circle cx="5" cy="16" r="2"/>',
  solid: '<path d="M3 12h18"/>',
  dashed: '<path d="M3 12h4M10 12h4M17 12h4"/>',
  hollow: '<rect x="4" y="4" width="16" height="16" rx="2"/>',
  tint: '<rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" fill-opacity=".3"/>',
  full2: '<rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor"/>',
  bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
  italic: '<path d="M19 4h-9M14 20H5M15 4 9 20"/>',
  piece: '<circle cx="12" cy="12" r="5"/><path d="M2 12h3M19 12h3"/>',
  whole: '<path d="M4 17c3-9 5 4 8-4s4 2 8-5" /><path d="m3 4 18 16"/>',
  half: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor"/>',
};
export const icon = name => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style') el.style.cssText = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(v => v != null && v !== false));
  return el;
}

export const button = (name, label, onclick, props = {}) =>
  h('button', { type: 'button', class: 'ib', 'aria-label': label, 'data-tip': label, html: icon(name), onclick, ...props });

export function toast(text, action, run) {
  const el = h('div', { class: 'toast' }, h('span', {}, text));
  const gone = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
  if (action) el.append(h('button', { type: 'button', onclick: () => { gone(); run(); } }, action));
  const box = document.getElementById('toasts');
  (document.querySelector('dialog[open]') ?? document.body).append(box); // an open dialog covers everything outside it
  box.append(el);
  const timer = setTimeout(gone, action ? 8000 : 4000);
  return { say: t => { el.firstChild.textContent = t; }, gone: () => { clearTimeout(timer); gone(); }, stay: () => clearTimeout(timer) };
}

export function modal(cls, ...content) {
  const d = h('dialog', { class: cls }, h('div', { class: 'in' }, ...content));
  document.body.append(d);
  d.addEventListener('close', () => {
    const box = document.getElementById('toasts');
    if (d.contains(box)) document.body.append(box);
    d.remove();
  });
  d.addEventListener('pointerdown', e => { if (e.target === d) d.close(); }); // a press on the dimmed background
  d.showModal();
  return d;
}

// Only the "yes" button submits, so Enter in a field never means cancel.
export const actions = (yes, cls = 'solid') => h('footer', {},
  h('button', { type: 'button', class: 'plain', onclick: e => e.target.closest('dialog').close() }, 'Otkaži'),
  h('button', { class: cls, value: 'yes' }, yes));

export const ask = (title, text, yes) => new Promise(done => {
  const d = modal('small', h('form', { method: 'dialog' }, h('h2', {}, title), h('p', {}, text), actions(yes, 'danger')));
  d.addEventListener('close', () => done(d.returnValue === 'yes'));
});

let lastPop = {};
export function popover(anchor, side, ...content) {
  if (lastPop.anchor === anchor && performance.now() - lastPop.closed < 250) return null; // the click that just closed it
  const p = h('div', { popover: 'auto', class: 'pop' }, ...content);
  document.body.append(p);
  p.addEventListener('toggle', e => {
    if (e.newState !== 'closed') return;
    lastPop = { anchor, closed: performance.now() };
    p.remove();
  });
  p.showPopover();
  const a = anchor.getBoundingClientRect(), r = p.getBoundingClientRect();
  const x = side === 'right' ? a.right + 10 : a.right - r.width, y = side === 'right' ? a.top - 8 : a.bottom + 8;
  p.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  p.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  return p;
}

export function setTheme(dark) {
  S.dark = dark;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('tema', dark ? 'dark' : 'light');
  for (const b of document.querySelectorAll('.theme')) {
    b.innerHTML = icon(dark ? 'sun' : 'moon');
    b.dataset.tip = b.ariaLabel = dark ? 'Svetla tema' : 'Tamna tema';
  }
  call('look', [dark, getComputedStyle(document.documentElement).getPropertyValue('--panel').trim()]);
  emit('theme');
}
export const themeButton = () => button(S.dark ? 'sun' : 'moon', S.dark ? 'Svetla tema' : 'Tamna tema', () => setTheme(!S.dark), { class: 'ib theme' });

export const pagesText = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'strana' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'strane' : 'strana'}`;
