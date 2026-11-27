import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { digest } from './snapshot-storage.server.mjs';
import { serveWorkbench } from './workbench.server.mjs';

test('решения сохраняют проверенные версии источников и историю, блокировки остаются', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'shariki-decisions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = JSON.parse(await readFile(new URL('../catalog-data.json', import.meta.url)));
  const keys = ['3969-G5', '4500-G5', '3500-G20'];
  const variants = keys.map((key, i) => {
    const row = fixture.variants.find((item) => item.key === key);
    return { id: i + 1, fields: { Key: key, DiameterUm: row.diameterUm, Grade: row.grade, Status: row.status, Groups: JSON.stringify(row.groups),
      Source: `${fixture.source.file} · ${fixture.source.sheet} · ${row.sourceCells.join(', ')}` } };
  });
  const operations = fixture.operations.filter((row) => keys.includes(row.variantKey)).map((row, index) => ({
    id: index + 1, fields: { Variant: keys.indexOf(row.variantKey) + 1, Step: row.step, Stage: row.stage, SourceCell: row.sourceCell,
      DiameterMm: row.diameterMm == null ? null : Number(row.diameterMm), Settings: JSON.stringify(row.settings), Checks: JSON.stringify(row.checks) },
  }));
  const httpFetch = globalThis.fetch;
  // This middleware instance can only read the in-memory test records.
  t.mock.method(process, 'loadEnvFile', () => {});
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.port, '8484');
    assert.equal(options.method, 'GET');
    assert.match(url.pathname, /\/tables\/(Variants|Operations)\/records$/u);
    return Response.json({ records: url.pathname.includes('/Variants/') ? variants : operations });
  });
  const oldEnv = [process.env.BALL_PILOT_GRIST_DOC, process.env.BALL_PILOT_GRIST_API_KEY];
  process.env.BALL_PILOT_GRIST_DOC = 'test'; process.env.BALL_PILOT_GRIST_API_KEY = 'test';
  t.after(() => ['BALL_PILOT_GRIST_DOC', 'BALL_PILOT_GRIST_API_KEY'].forEach((key, i) => {
    if (oldEnv[i] === undefined) delete process.env[key]; else process.env[key] = oldEnv[i];
  }));
  let handler;
  serveWorkbench({ middlewares: { use(fn) { handler = fn; } } }, { archiveDirectory: root });
  const server = createServer((req, res) => handler(req, res, () => { res.writeHead(404); res.end(); }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const load = async (path) => {
    const response = await httpFetch(base + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = (body, origin = 'http://127.0.0.1:4173') => httpFetch(base + '/api/review-decisions/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  });
  const journal = '/api/review-decisions?id=1';
  const before = (await load('/api/variant?id=1')).releaseReview;
  const { issues, history } = await load(journal);
  assert.deepEqual(history, []);
  const issue = issues.find(({ detail }) => detail.includes('AK15'));
  assert.ok(issue);
  const input = { variantId: 1, version: issue.version, author: 'Тест', proposal: 'Уточнить размер', reason: 'Источники различаются' };
  assert.equal((await post(input, 'https://invalid.example')).status, 403);
  assert.equal((await post({ ...input, author: ' ' })).status, 400);
  assert.equal((await post({ ...input, reason: '' })).status, 400);
  assert.equal((await post({ ...input, version: '0'.repeat(64) })).status, 409);
  assert.equal((await post({ ...input, variantId: 2 })).status, 409);
  const responses = await Promise.all([post(input), post(input), post({ ...input, reason: 'Другой довод' })]);
  assert.ok(responses.every(({ status }) => status === 200));
  const [a, b, c] = await Promise.all(responses.map((response) => response.json()));
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, c.id);
  assert.equal((await load(journal)).history.length, 2);
  assert.equal((await load('/api/review-decisions?id=2')).history.length, 0);
  assert.equal((await post({ ...input, scope: 'operation' })).status, 400);
  const common = issues.find(item => item.sharedOperation?.code === '150');
  assert.equal(common.sharedOperation.document, '232549.25341.01007');
  const body = { ...input, version: common.version, scope: 'operation' };
  const shared = await (await post(body)).json();
  assert.equal((await (await post(body)).json()).id, shared.id);
  const other = await load('/api/review-decisions?id=2');
  assert.deepEqual(other.history.map(item => item.id), [shared.id]);
  assert.ok(other.issues.some(item => item.sharedOperation?.version === shared.scope.version));
  assert.deepEqual((await load('/api/review-decisions?id=3')).history, []);
  const samePair = await (await post({ ...body, scope: 'variant' })).json();
  assert.equal(samePair.scope, undefined);
  assert.deepEqual((await load('/api/review-decisions?id=2')).history.map(item => item.id), [shared.id]);
  variants[1].fields.Source += ' (изменено)';
  assert.deepEqual((await load('/api/review-decisions?id=2')).history, []);
  assert.deepEqual((await load('/api/variant?id=1')).releaseReview, before);
  for (const { type, sha256 } of a.evidence.sources) {
    const archived = await httpFetch(base + `/source/archive/${sha256}.${type}`);
    assert.equal(archived.status, 200);
    assert.equal(digest(Buffer.from(await archived.arrayBuffer())), sha256);
  }
  assert.ok(a.evidence.references.some(({ url }) => /^#excel\?cell=AK15&workbook=[a-f0-9]{64}$/u.test(url)));
  assert.ok(a.evidence.references.some(({ url }) => /^\/source\/archive\/[a-f0-9]{64}\.pdf#page=24$/u.test(url)));
  variants[0].fields.Source += ' (изменено)';
  const stale = await load(journal);
  assert.ok(stale.warning);
  assert.deepEqual(stale.issues, []);
  assert.equal(stale.history.length, 4);
  assert.equal((await post(input)).status, 409);
  const path = join(root, 'decisions', digest(keys[0]), a.id + '.json');
  await writeFile(path, JSON.stringify({ ...a, author: 'Изменено' }));
  assert.equal((await httpFetch(base + journal)).status, 409);
});
