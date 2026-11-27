// Выгрузка статической версии АРМ технолога для GitHub Pages.
// Перед запуском: tools/fake-grist.mjs и `npx vite preview` в pilot/web (порт 4173).
// Статику (dist, pages.js, исходные документы) копирует tools/build-site.ps1, он же вызывает этот скрипт.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const out = fileURLToPath(new URL('../site/', import.meta.url));
const api = 'http://127.0.0.1:4173/api/';
const fix = (data) => JSON.stringify(data).replaceAll('"/source/', '"./source/');

mkdirSync(join(out, 'data'), { recursive: true });

const get = async (path) => {
  const r = await fetch(api + path);
  if (!r.ok) throw new Error(path + ': ' + r.status + ' ' + await r.text());
  return r.json();
};
const catalog = await get('catalog');
catalog.gristUrl = null;
let done = 0;
const queue = [...catalog.variants];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let v; (v = queue.shift());) {
    writeFileSync(join(out, 'data', v.id + '.json'), fix(await get('variant?id=' + v.id)));
    if (++done % 100 === 0) console.log(done);
  }
}));
writeFileSync(join(out, 'data', 'catalog.json'), fix(catalog));
console.log('готово:', catalog.variants.length, 'исполнений');
