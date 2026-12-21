// node sveska/test/e2e.mjs   (about a minute; a screenshot of a failure lands in %TEMP%\sveska-pad.png)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep, start, wave } from './drive.mjs';

const b = await start();
const done = name => console.log('ok  ' + name);
try {
  await b.open();
  await b.make('Algebra 1');
  let P = await b.paper();

  // drawing
  await b.press('[data-tool=pen]');
  await b.drag(P(wave(80, 120, 420, 40, 90)), { step: 2 });
  let o = await b.objs();
  assert.ok(Math.abs(o[0].p[0] - 80) < 2 && Math.abs(o[0].p.at(-2) - 500) < 2, 'potez pocinje i zavrsava pod misem');
  await b.drag(P(wave(80, 220, 400, 6)), { modifiers: 8 });
  o = await b.objs();
  assert.equal(o[1].p.length, 4);
  assert.equal(o[1].p[1], o[1].p[3], 'Shift pravi pravu liniju');
  await b.drag([[66, 300], [64, 320], [63, 360]]);
  assert.equal((await b.objs()).length, 2, 'potez van papira se ne cuva');
  done('olovka');

  // bucket and eraser
  await b.press('[data-tool=shape]');
  await b.press('.shapes [aria-label="Elipsa, krug"]');
  await b.drag(P([[100, 330], [200, 400], [300, 530]]));
  await b.drag(P([[225, 325], [300, 400], [425, 525]]));
  await b.press('[data-tool=fill]');
  await b.press('#options .sw:nth-child(3)');
  await b.click(...P([260, 430]));
  await sleep(250);
  await b.press('#options .sw:nth-child(8)');
  await b.click(...P([260, 430]));
  await sleep(250);
  o = await b.objs();
  assert.equal(o.filter(v => v.t === 'fill').length, 1, 'ista povrsina se ne gomila');
  const before = o.length;
  await b.press('[data-tool=pen]');
  await b.drag(P([[280, 200], [280, 240]]), { button: 'right' });
  assert.equal((await b.objs()).length, before + 1, 'desni klik sece liniju na dva dela');
  const full = JSON.stringify(await b.objs());
  for (let i = 0; i < 12; i++) await b.key('z', 2);
  assert.equal((await b.objs()).length, 0);
  for (let i = 0; i < 12; i++) await b.key('y', 2);
  assert.equal(JSON.stringify(await b.objs()), full);
  await b.synth('з', { ctrlKey: true });
  assert.equal((await b.objs()).length, before, 'precice rade i sa cirilicom');
  done('kofa, gumica, ponisti i vrati');

  // selection
  await b.press('[data-tool=shape]');
  await b.press('.shapes [aria-label=Trougao]');
  await b.drag(P([[900, 300], [1000, 400], [1200, 500]]));
  await b.press('[data-tool=select]');
  await b.click(...P([1050, 300]));
  await b.drag(P([[1050, 400], [1100, 420], [1150, 450]]));
  await b.drag(P([[1300, 550], [1340, 580], [1400, 650]]));
  const tri = (await b.objs()).find(v => v.k === 'tri');
  assert.deepEqual([tri.x, tri.y, Math.round(tri.w), Math.round(tri.h)], [1000, 350, 400, 300]);
  const z = await b.state('S.zoom');
  await b.drag(P([[1200, 350 - 28 / z], [1250, 360], [1380 + 28 / z, 500]]));
  assert.ok(Math.abs((await b.objs()).find(v => v.k === 'tri').r - Math.PI / 2) < 0.06);
  done('izbor, pomeranje, velicina, okretanje');

  // text
  await b.press('[data-tool=text]');
  await b.click(...P([900, 650]));
  await b.type('Ovo je malo duži tekst koji mora da se prelomi na više redova, a ima i šđčćž slova.');
  await b.press('#options [aria-label=Podebljano]');
  await b.key('Escape');
  const text = (await b.objs()).at(-1);
  assert.ok(text.b && text.h > text.s * 2.5 && text.x + text.w <= 1600);
  done('tekst');

  // copy as objects, paste a picture from another program
  await b.press('[data-tool=select]');
  await b.drag(P([[50, 60], [300, 100], [560, 180]]));
  assert.equal(await b.state('S.sel.size'), 1);
  await b.synth('c', { ctrlKey: true });
  await sleep(400);
  const paste = js => b.ev(`(async () => { const blob = await (${js}); const dt = new DataTransfer(); dt.items.add(new File([blob], 'x.png', { type: 'image/png' })); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); })()`);
  await paste(`navigator.clipboard.read().then(i => i[0].getType('image/png'))`);
  await sleep(400);
  assert.equal((await b.objs()).at(-1).t, 'ink');
  const picture = (w, h) => `(() => { const c = new OffscreenCanvas(${w}, ${h}), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, ${w}, ${h}); x.fillStyle = '#111'; x.font = '30px Cambria'; x.fillText('Zadatak 5', 30, 60); return c.convertToBlob(); })()`;
  await paste(picture(600, 300));
  await sleep(700);
  const img = (await b.objs()).at(-1);
  assert.ok(img.t === 'img' && img.doc);
  done('kopiranje i slike');

  // pages
  await b.key('PageDown');
  await sleep(700);
  await b.key('PageDown');
  await sleep(500);
  assert.equal(await b.state('S.nb.meta.pages.length'), 2, 'prazna poslednja strana ne pravi jos praznih');
  await b.press('[data-tool=pen]');
  await b.drag(P(wave(500, 500, 300, 20)));
  const second = JSON.stringify(await b.objs());
  await b.key('PageUp');
  await sleep(700);
  const n = (await b.objs()).length;
  await b.drag(P([[90, 60], [90, 140], [90, 240]]), { button: 'right', hold: true });
  await b.emit('turn', 1); // the page turns in the middle of an eraser stroke
  await sleep(700);
  await b.mouse('mouseReleased', 600, 300, { button: 'right' });
  assert.equal(JSON.stringify(await b.objs()), second, 'druga strana netaknuta');
  await b.press('#all');
  await sleep(400);
  await b.ev(`document.querySelectorAll('.cell footer .ib')[0].click()`);
  await sleep(900);
  assert.equal(await b.state('S.nb.meta.pages.length'), 1);
  await b.press('.toast button');
  await sleep(900);
  assert.equal(await b.state('S.nb.meta.pages.length'), 2, 'obrisana strana se vraca');
  await b.ev(`(() => { const cells = [...document.querySelectorAll('.cell[data-id]')], dt = new DataTransfer(); const fire = (el, type, x) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + x, clientY: r.top + 10 })); }; fire(cells[1], 'dragstart', 10); fire(cells[0], 'dragover', 5); fire(cells[1], 'dragend', 5); })()`);
  await b.key('Escape');
  await sleep(500);
  assert.equal(await b.state('S.index'), 1, 'redosled je zamenjen, ostajemo na istoj strani');
  assert.ok((await b.objs()).length >= n - 1);
  done('strane');

  // PDF in and out
  b.pdfPage = Buffer.from(await b.ev(`${picture(900, 1273)}.then(blob => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(blob); }))`), 'base64');
  await b.ev(`import('/js/state.js').then(m => m.emit('pdf', new File(['x'], 'zadaci.pdf', { type: 'application/pdf' })))`);
  await sleep(400);
  await b.key('Enter');
  await sleep(1500);
  assert.ok(await b.state('!!S.page.bg && S.nb.meta.pages.length === 5'));
  await b.press('#theme');
  await sleep(300);
  await b.press('#theme');
  await b.press('#menu');
  await b.ev(`[...document.querySelectorAll('.pop .item')].find(i => /Izvezi/.test(i.textContent)).click()`);
  for (let i = 0; i < 50 && !b.printed.length; i++) await sleep(200);
  const pdf = b.printed[0].toString('latin1');
  assert.equal(pdf.match(/\/Type\s*\/Page[^s]/g).length, 5);
  assert.equal(new Set(pdf.match(/\/MediaBox\s*\[[^\]]*\]/g)).size, 2, 'polozene i uspravne strane u istom PDF-u');
  done('PDF');

  // what is on disk is what was on screen
  await sleep(800);
  const was = JSON.stringify(await b.objs()), index = await b.state('S.index');
  await b.open();
  await b.press('.cover');
  await sleep(1000);
  assert.equal(await b.state('S.index'), index);
  assert.equal(JSON.stringify(await b.objs()), was);
  b.failWrites = true;
  await b.press('[data-tool=pen]');
  await b.drag((await b.paper())(wave(80, 700, 300, 20)));
  await sleep(900);
  assert.match(await b.ev(`document.querySelector('#saved').textContent`), /Nije/);
  b.failWrites = false;
  await sleep(2400);
  assert.equal(await b.ev(`document.querySelector('#saved').textContent`), 'Sačuvano');
  const nb = fs.readdirSync(b.data)[0];
  const id = await b.state('S.page.id');
  assert.equal(JSON.parse(fs.readFileSync(path.join(b.data, nb, 'strane', `${id}.json`), 'utf8')).objs.length, (await b.objs()).length);
  done('cuvanje');

  assert.deepEqual(b.errors, []);
  console.log('SVE PROLAZI');
} catch (e) {
  console.error(e, b.errors);
  await b.shot(path.join(os.tmpdir(), 'sveska-pad.png'));
  process.exitCode = 1;
}
await b.stop();
