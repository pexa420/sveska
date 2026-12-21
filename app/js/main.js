import { before, flush } from './host.js';
import { icon, setTheme } from './ui.js';
import { commitText } from './editor.js';
import './bar.js';
import './book.js';
import { showHome } from './home.js';

for (const b of document.querySelectorAll('[data-icon]')) b.innerHTML = icon(b.dataset.icon);
before.close = () => { commitText(); return flush(); };
setTheme((localStorage.getItem('tema') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark');
await showHome();
