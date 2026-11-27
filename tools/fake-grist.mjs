// Локальная замена Grist: отдаёт каталог из catalog-data.json в формате Grist REST API.
// Нужна только для выгрузки статической версии (tools/export-static.mjs). Запуск:
//   node tools/fake-grist.mjs "<путь к pilot/catalog-data.json>"
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const file = process.argv[2];
const { source, variants, operations } = JSON.parse(readFileSync(file, 'utf8'));
const ids = new Map(variants.map((v, i) => [v.key, i + 1]));
const tables = {
  Variants: variants.map((v, i) => ({ id: i + 1, fields: {
    Key: v.key, DiameterUm: v.diameterUm, Grade: v.grade, Status: v.status ?? '',
    Source: `${source.file} · ${source.sheet} · ${v.sourceCells.join(', ')}`,
    Groups: JSON.stringify((v.groups ?? []).filter(Boolean)),
  } })),
  Operations: operations.map((o, i) => ({ id: i + 1, fields: {
    Variant: ids.get(o.variantKey), Step: o.step, Stage: o.stage,
    DiameterMm: o.diameterMm == null ? null : Number(o.diameterMm), SourceCell: String(o.sourceCell ?? ''),
    Settings: JSON.stringify(o.settings ?? []), Checks: JSON.stringify(o.checks ?? []), Draft: null,
  } })),
};

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const m = url.pathname.match(/\/tables\/(\w+)\/records$/);
  if (!m || !tables[m[1]] || req.method !== 'GET') { res.writeHead(404); return res.end('{}'); }
  const filter = JSON.parse(url.searchParams.get('filter') || '{}');
  const records = tables[m[1]].filter((r) => Object.entries(filter).every(([k, vals]) =>
    vals.includes(k === 'id' ? r.id : r.fields[k])));
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ records }));
}).listen(8484, '127.0.0.1', () => console.log('fake grist ready', variants.length, operations.length));
