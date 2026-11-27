import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { batchOperation, sumBatchMinutes } from './batch-norms.server.mjs';
import { serveWorkbench } from './workbench.server.mjs';

test('черновик условий и раздельный расчёт проходят через API, только на записях в памяти', async (t) => {
  t.mock.method(process, 'loadEnvFile', () => {});
  const oldEnv = [process.env.BALL_PILOT_GRIST_DOC, process.env.BALL_PILOT_GRIST_API_KEY];
  process.env.BALL_PILOT_GRIST_DOC = 'test';
  process.env.BALL_PILOT_GRIST_API_KEY = 'test';
  t.after(() => ['BALL_PILOT_GRIST_DOC', 'BALL_PILOT_GRIST_API_KEY'].forEach((key, i) => {
    if (oldEnv[i] === undefined) delete process.env[key]; else process.env[key] = oldEnv[i];
  }));
  const variant = { id: 1, fields: { Key: '3500-G5', DiameterUm: 3500, Grade: 'G5', Groups: '[]' } };
  const operation = { id: 7, fields: { Variant: 1, Stage: 'Высадка', Step: 1, SourceCell: 'AI13', DiameterMm: 3.73,
    Draft: JSON.stringify({ temperatureC: '18–24 по карте', filtration: 'фильтр по инструкции' }) } };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.port, '8484');
    if (options.method === 'PATCH') {
      const [record] = JSON.parse(options.body).records;
      assert.equal(record.id, operation.id);
      operation.fields.Draft = record.fields.Draft;
      return new Response(null, { status: 200 });
    }
    assert.equal(options.method, 'GET');
    return Response.json({ records: [url.pathname.includes('/Variants/') ? variant : operation] });
  });
  let middleware;
  serveWorkbench({ middlewares: { use(fn) { middleware = fn; } } });
  async function api(url, method, body, expected = 200) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { method, url, headers: { origin: 'http://127.0.0.1:4173', 'content-type': 'application/json' } });
    const res = { writeHead(status) { this.status = status; }, end(bytes) { this.body = JSON.parse(bytes); } };
    await middleware(req, res, () => assert.fail('Маршрут не найден'));
    assert.equal(res.status, expected, JSON.stringify(res.body));
    return res.body;
  }
  const save = (draft, status) => api('/api/draft', 'PUT', { operationId: 7, draft }, status);
  const plan = (massKg, mode = 'saved') => api('/api/batch', 'POST', { variantId: 1, massKg, mode });
  await save({ loadKg: '100', cycleMinutes: '30', partialMinutes: '20', normSource: 'Тестовая норма',
    temperatureCMin: '-3,5', temperatureCMax: '2', coolantPercentMax: '5', filtrationMin: '0',
    conditionSource: 'Тестовый документ', machine: 'Станок А', normMachine: 'Станок А' });
  const loaded = (await api('/api/variant?id=1', 'GET')).operations[0].draft;
  assert.equal(loaded.temperatureC, '18–24 по карте');
  assert.equal(loaded.filtration, 'фильтр по инструкции');
  assert.equal(loaded.temperatureCMin, '-3,5');
  for (const invalid of [{ coolantPercentMax: '101' }, { coolantPercentMax: '-1' }, { temperatureCMax: '-4' },
    { filtrationMin: '-1' }, { setupBasis: 'guess' }, { setupMinutes: '-2' }, { loadKg: '0' }, { cycleMinutes: '10x' }]) {
    await save(invalid, 400);
  }
  const old = await plan('250');
  assert.equal(old.totalMinutes, 80);
  assert.equal(old.totalSetupMinutes, null);
  await save({ setupMinutes: '7,5', setupBasis: 'batch' });
  assert.equal((await plan('250')).totalSetupMinutes, 7.5);
  await save({ setupBasis: 'load' });
  const full = await plan('200');
  assert.deepEqual([full.totalMinutes, full.totalSetupMinutes], [60, 15]);
  const partial = await plan('250');
  assert.deepEqual([partial.totalMinutes, partial.totalSetupMinutes], [80, 22.5]);
  await save({ cycleMinutes: '' });
  assert.equal((await plan('250')).totalMinutes, null);
  assert.equal((await plan('250')).totalSetupMinutes, 22.5);
  await save({ setupMinutes: '0' });
  assert.equal((await plan('250')).totalSetupMinutes, 0);
  await save({ machine: 'Другой станок' });
  const mismatch = await plan('250');
  assert.equal(mismatch.operations[0].loads, null);
  assert.equal(mismatch.totalSetupMinutes, null);
  assert.match(mismatch.operations[0].reason, /оборудование/iu);
  const demo = await plan('250', 'demo');
  assert.equal(demo.totalSetupMinutes, 5);
  assert.equal((await plan('250')).totalSetupMinutes, null);
});

test('расчёт наладки учитывает источник и точность независимо от полноты машинных норм', () => {
  const op = (draft) => batchOperation(250000, { step: 1, stage: 'Тест', draft: { normSource: 'Тест', setupMinutes: '4', ...draft } });
  assert.equal(op({ setupBasis: 'batch' }).setupMinutes, 4);
  assert.equal(op({ setupBasis: 'load' }).setupMinutes, null);
  assert.equal(op({ setupBasis: 'batch', normSource: '' }).setupMinutes, null);
  assert.equal(op({ setupBasis: '', loadKg: '100' }).setupMinutes, null);
  assert.equal(sumBatchMinutes([{ setupMinutes: 0.1 }, { setupMinutes: 0.2 }], 'setupMinutes'), 0.3);
  assert.equal(sumBatchMinutes([{ setupMinutes: 1 }, { setupMinutes: null }], 'setupMinutes'), null);
});
