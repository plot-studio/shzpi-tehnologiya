import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { serveWorkbench } from './workbench.server.mjs';

test('рабочие правки пересчитываются по книге, изолированы по исполнению и воспроизводятся из архива', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'operation-values-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const catalog = JSON.parse(await readFile(new URL('../catalog-data.json', import.meta.url)));
  const keys = ['3500-G5', '3500-G20'];
  const variants = keys.map((key, i) => {
    const v = catalog.variants.find(item => item.key === key);
    return { id: i+1, fields: { Key: key, DiameterUm: v.diameterUm, Grade: v.grade, Status: v.status,
      Groups: JSON.stringify(v.groups), Source: [catalog.source.file, catalog.source.sheet, v.sourceCells.join(', ')].join(' · ') } };
  });
  const operations = catalog.operations.filter(op => keys.includes(op.variantKey)).map((op, i) => ({
    id: i+1, fields: { Variant: keys.indexOf(op.variantKey)+1, Step: op.step, Stage: op.stage, SourceCell: op.sourceCell,
      DiameterMm: Number(op.diameterMm), Checks: JSON.stringify(op.checks), Settings: JSON.stringify(op.settings) },
  }));
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const records = url.pathname.includes('/Variants/') ? variants : operations;
    if (options.method === 'PATCH') {
      const [patch] = JSON.parse(options.body).records;
      assert.deepEqual(Object.keys(patch.fields), ['Draft']);
      records.find(record => record.id === patch.id).fields.Draft = patch.fields.Draft;
      return new Response(null, { status: 200 });
    }
    const filter = JSON.parse(url.searchParams.get('filter') || '{}');
    return Response.json({records: records.filter(record => Object.entries(filter).every(([field, allowed]) =>
      allowed.includes(field === 'id' ? record.id : record.fields[field])))});
  });
  let handle;
  serveWorkbench({ middlewares: { use(fn) { handle = fn; } } }, { archiveDirectory: folder });
  async function request(url, body, status = 200) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { url, method: body ? url === '/api/draft' ? 'PUT' : 'POST' : 'GET',
      headers: { origin: 'http://127.0.0.1:4173', 'content-type': 'application/json' } });
    const res = { writeHead(code) { this.status = code; }, end(data) { this.data = JSON.parse(data); } };
    await handle(req, res, () => assert.fail('Нет маршрута'));
    assert.equal(res.status, status, JSON.stringify(res.data));
    return res.data;
  }
  const route = id => request('/api/variant?id=' + id);
  const original = await route(1);
  const op = original.operations.at(-1);
  const patch = (values, previous = null, status = 200) => request('/api/draft', { operationId: op.id,
    draft: { workingValues: { revision: original.parameterRevision, values, previous } } }, status);
  await patch({ DiameterUm: '100' }, null, 400);
  await patch({ Grade: 'G16' }, null, 400);
  await patch({ BZ13: '0.1' }, null, 400);
  await patch({ AQ13: 'bad' }, null, 422);
  const result = await patch({ AQ13: '0,021', BG13: '0,14', AM13: '3,501' });
  const updated = await route(1);
  assert.deepEqual(updated.variant, original.variant);
  assert.equal(updated.operations[0].diameterMm, original.operations[0].diameterMm);
  assert.equal(updated.operations[0].working.AI13.value, '3.731');
  assert.equal(updated.operations[2].working.AO13.value, '0.084');
  assert.equal(updated.operations[2].working.BE13.value, '0.7');
  assert.ok((await route(2)).operations.every(item => !item.working));
  await patch({ AQ13: '0.03' }, null, 409);
  const archive = await request('/api/document-archive/save', { variantId: 1 });
  await patch({}, result.draft.workingValues);
  assert.ok((await route(1)).operations.every(item => !Object.keys(item.working ?? {}).length));
  const saved = await request('/api/document-archive?id=' + archive.id);
  assert.equal(saved.route.operations[0].working.AI13.value, '3.731');
  assert.deepEqual((await request('/api/document-archive/replay?id=' + archive.id)).differences, []);
});
