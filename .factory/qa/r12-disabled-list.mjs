// qa: R12 — AC37: a rich-text list in an embed shows disabled with a note; insert+save writes no attribute; a file with the attribute opens raw and saves byte-identical. Run with QA_BASE=http://localhost:5493
import fs from 'node:fs';
import path from 'node:path';
import { BASE, QA_DIR, newPage } from './lib.mjs';
import { U, check, report, closeBrowser, sleep } from './r3b-common.mjs';

if (!/localhost:5493/.test(BASE)) throw new Error('set QA_BASE=http://localhost:5493');
const DIR = path.join(QA_DIR, 'site-r3b', 'content', 'qa');
const FM = U.seedText('full').split('\n---\n')[0];
const write = (n, body) => fs.writeFileSync(path.join(DIR, `${n}.mdx`), `${FM}\n---\n${body}`);
const read = (n) => fs.readFileSync(path.join(DIR, `${n}.mdx`), 'utf8');
const url = (n) => `${BASE}/admin/#/collections/qa/${encodeURIComponent(`content/qa/${n}.mdx`)}`;
const open = async (n) => {
  const page = await newPage({ url: url(n) });
  await page.waitFor((w, d) => d.querySelectorAll('[data-slate-editor]').length > 0, { timeout: 90000 });
  await U.clearDrafts(page, n); await page.quiet();
  await page.run((w) => { w.location.reload(); return true; });
  await page.waitFor((w, d) => d.querySelectorAll('[data-slate-editor]').length > 0 && !/Resume/.test(d.body.innerText), { timeout: 60000 });
  return page;
};

await check('r12-disabled-list', async () => {
  write('r12-new', 'First.\n\nClosing line.\n');
  const page = await open('r12-new');
  await U.caretAt(page, 'body', 'Closing line.', 0); await sleep(300);
  const items = await U.openInsert(page, 'body');
  console.log('menu', JSON.stringify(items.map((i) => i.text)));
  const ok = await U.pickInsert(page, 'Noted');
  console.log('picked', ok);
  await sleep(1200);
  await page.shot('r12-after-insert');
  console.log('body', JSON.stringify(await page.run((w,d,H)=>({ed:H.all('[data-slate-editor]').map(e=>H.norm(e.innerText).slice(0,100)), trail:H.norm(d.body.innerText).slice(-600)}))));
  // the inserted card: click it open
  const cards = await U.cards(page);
  console.log('cards', JSON.stringify(cards.map((c) => c.name)));
  await page.pw.locator('[data-slot=rich-text-card], [data-slot=rich-text-embed]').first().click({ force: true }).catch(() => {});
  await sleep(500);
  const card = cards.find((c) => /Noted/.test(c.name));
  if (card) { const { mouseCard } = await import('./c-common.mjs'); if (!card.selected) { await mouseCard(page, card.name); await sleep(300); } await mouseCard(page, card.name); await sleep(900); }
  const lvl = await page.run((w, d, H) => {
    const label = H.all('label, [id$=-label]').find((l) => /^Notes/.test(H.norm(l.textContent)));
    const note = H.all('body *').find((e) => /Can't be edited in an embed/.test(e.textContent) && ![...e.children].some((c) => /Can't be edited in an embed/.test(c.textContent)));
    const addBtns = H.all('button').filter((b) => /^Add|Add a/i.test(H.norm(b.textContent)));
    return { label: label && H.norm(label.textContent), note: note && H.norm(note.textContent), addDisabled: addBtns.map((b) => [H.norm(b.textContent), b.disabled || b.getAttribute('aria-disabled')]), labels: H.all('label').map((l) => H.norm(l.textContent)) };
  });
  console.log('level', JSON.stringify(lvl));
  await page.shot('r12-disabled-list-level');
  report('r12-level-note', !!lvl.note && /rich text/.test(lvl.note), JSON.stringify(lvl));
  // edit title, back, save
  await U.setInput(page, await page.run((w, d, H) => H.all('label').find((l) => /^Title/.test(H.norm(l.textContent)))?.htmlFor ?? '').catch(() => ''), 'x').catch(() => {});
  const { setLabelInput } = await import('./c-common.mjs');
  await setLabelInput(page, 'Title', 'x'); await sleep(300);
  for (let i = 0; i < 4; i++) { if (await page.run((w, d) => d.querySelectorAll('[data-slate-editor]').length > 0)) break; await U.stepBack(page); await sleep(500); }
  const st = await U.save(page);
  const file = read('r12-new');
  console.log('file', JSON.stringify(file.split('\n---\n').pop()));
  report('r12-save-no-attr', st !== 'Unsaved' && /<Noted title="x" \/>/.test(file) && !/notes=/.test(file), `status=${st}`);
  await page.close();

  const RAW = 'First.\n\n<Noted title="N" notes={["a"]} />\n\nClosing line.\n';
  write('r12-raw', RAW);
  const p2 = await open('r12-raw');
  await sleep(1500);
  const raw = await p2.run((w, d, H) => ({ slate: d.querySelectorAll('[data-slate-editor]').length, cards: H.all('[data-slot=rich-text-card]').length, text: H.norm(d.body.innerText).slice(0, 400) }));
  console.log('raw', JSON.stringify(raw));
  await p2.shot('r12-disabled-list-raw');
  const before = read('r12-raw');
  await U.save(p2).catch(() => {});
  report('r12-existing-raw-identical', read('r12-raw') === before && before.includes('notes={["a"]}'), JSON.stringify(raw));
  await p2.close();
});
await closeBrowser();
