// Выгрузка данных для версии без сервера (GitHub Pages) в site/data.
// Перед запуском должны работать tools/fake-grist.mjs и `npx vite preview` в pilot/web (порт 4173).
// Пишет: catalog.json (с отметкой available — есть ли у исполнения заводской комплект),
// <id>.json по каждому исполнению и cells.json — ячейки расчётной книги, на которые ссылаются доступные исполнения.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const out = fileURLToPath(new URL('../site/data/', import.meta.url));
const api = 'http://127.0.0.1:4173/api/';
const fix = (data) => JSON.stringify(data).replaceAll('"/source/', '"./source/');
mkdirSync(out, { recursive: true });

const get = async (path) => {
  const r = await fetch(api + path);
  if (!r.ok) throw new Error(path + ': ' + r.status + ' ' + await r.text());
  return r.json();
};
async function pool(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let item; (item = queue.shift());) await work(item); }));
}

const catalog = await get('catalog');
catalog.gristUrl = null;
const cellNames = new Set();
let done = 0;
await pool(catalog.variants, async (variant) => {
  const data = await get('variant?id=' + variant.id);
  variant.available = data.route.length > 0;
  data.variant.available = variant.available;
  const text = fix(data);
  if (variant.available) for (const [, cell] of text.matchAll(/"[A-Za-z]*[cC]ell":"([A-Z]{1,3}[1-9]\d{0,3})"/g)) cellNames.add(cell);
  writeFileSync(join(out, variant.id + '.json'), text);
  if (++done % 200 === 0) console.log(done);
});
writeFileSync(join(out, 'catalog.json'), fix(catalog));

const cells = {};
await pool([...cellNames], async (cell) => {
  const { workbookUrl, ...value } = await get('source-cell?cell=' + cell).catch(() => ({}));
  if (value.cell) cells[cell] = value;
});
writeFileSync(join(out, 'cells.json'), JSON.stringify(cells));
console.log('исполнений:', catalog.variants.length, '· с комплектом:', catalog.variants.filter(v => v.available).length, '· ячеек Excel:', Object.keys(cells).length);
