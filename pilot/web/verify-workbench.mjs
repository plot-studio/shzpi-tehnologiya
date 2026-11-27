import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareArchivedCalculations, documentArchive } from './document-archive.server.mjs';
import { replayWorkbookVariant } from './catalog-preview.server.mjs';
import { readWorkbenchLocation, workbenchHash } from './src/workbench-location.js';

assert.equal(readWorkbenchLocation('').section, 'package');
assert.equal(readWorkbenchLocation('#workplace?variant=4366-G20').section, 'package');
assert.equal(readWorkbenchLocation('#workplace?variant=4366-G5&row=040').section, 'route');
assert.equal(readWorkbenchLocation(workbenchHash({ section: 'route' })).section, 'route');
const savedView = { variantKey: '3500-G5', step: 5, section: 'control' };
assert.deepEqual(readWorkbenchLocation(workbenchHash(savedView)), { ...savedView, showChecklist: false });
for (const view of [{ variantKey: '4366-G5', row: '040', section: 'route' }, { variantKey: '4366-G20', section: 'sizes' }]) {
  assert.deepEqual(readWorkbenchLocation(workbenchHash(view)), { step: null, ...view, showChecklist: false });
}
assert.deepEqual(readWorkbenchLocation('#checklist'), { showChecklist: true });
assert.equal(readWorkbenchLocation('#workplace?step=-1&section=bad').section, 'route');
assert.equal(readWorkbenchLocation('#workplace?step=-1&section=bad').step, null);

const host = 'http://127.0.0.1:4173';
async function request(path, body, method = 'POST') {
  const response = await fetch(`${host}${path}`, body === undefined ? undefined : {
    method,
    headers: { 'Content-Type': 'application/json', Origin: host },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, `${path}: ${response.status}`);
  assert.match(response.headers.get('content-type'), /application\/json/);
  return response.json();
}

const catalog = await request('/api/catalog');
const clip = await fetch(host + '/source/task-video.mp4', { headers: { Range: 'bytes=0-31' } });
assert.equal(clip.status, 206);
assert.equal((await clip.arrayBuffer()).byteLength, 32);
for (const path of ['/source/task-transcript.txt', '/source/specification.txt']) {
  assert.equal((await fetch(host + path, { method: 'HEAD' })).status, 200);
}
assert.equal(catalog.variants.length, 847);
assert.equal(new Set(catalog.variants.map(({ diameterUm }) => diameterUm)).size, 87);
assert.ok(catalog.variants.some(({ diameterUm }) => diameterUm === 8731));
assert.ok(!catalog.variants.some(({ diameterUm, grade }) => diameterUm === 32000 && grade === 'G3'));
assert.equal((await fetch(`${host}${catalog.documents.pdf}`, { method: 'HEAD' })).headers.get('content-type'), 'application/pdf');
for (const cell of ['EC97', 'BU97']) {
  const origin = await request(`/api/source-cell?cell=${cell}`);
  assert.equal(origin.value, null);
  assert.equal(origin.formula, null);
}
const excelFormula = await request('/api/source-cell?cell=BZ97');
assert.equal(excelFormula.formula, '=CA97+0.8');
assert.equal(excelFormula.value, 29.675);
const largeVariant = catalog.variants.find(({ diameterUm, grade }) => diameterUm === 28575 && grade === 'G20');
const largeVariantPath = `/api/variant?id=${largeVariant.id}`;
const largeOperation = (await request(largeVariantPath)).operations[0];
const blankSetting = largeOperation.settings.find(({ cell }) => cell === 'EC97');
assert.equal(blankSetting.value, null);
assert.match(blankSetting.applicabilityKey, /^setting:[a-f0-9]{64}$/);
const decision = { document: 'Тестовая ссылка на карту, п. 2', reason: 'Проверка сохранения отметки', url: '' };
async function saveLargeDecisions(applicability) {
  return request('/api/draft', {
    operationId: largeOperation.id, draft: { applicability },
  }, 'PUT');
}
const fieldKey = 'field:instrument';
try {
  await Promise.all([
    saveLargeDecisions({ [blankSetting.applicabilityKey]: decision }),
    saveLargeDecisions({ [fieldKey]: decision }),
  ]);
  const loadedOperation = (await request(largeVariantPath)).operations[0];
  const { draft } = loadedOperation;
  assert.deepEqual(loadedOperation.settings, largeOperation.settings);
  assert.deepEqual(draft.applicability[blankSetting.applicabilityKey], decision);
  assert.deepEqual(draft.applicability[fieldKey], decision);
  for (const invalid of [
    { [blankSetting.applicabilityKey]: { ...decision, reason: ' ' } },
    { [blankSetting.applicabilityKey]: { ...decision, url: `${catalog.documents.pdf}#page=1` } },
    { ['setting:' + '0'.repeat(64)]: decision },
  ]) {
    const rejected = await fetch(`${host}/api/draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: host },
      body: JSON.stringify({ operationId: largeOperation.id, draft: { applicability: invalid } }),
    });
    assert.equal(rejected.status, 400);
  }
} finally {
  await saveLargeDecisions({
    [blankSetting.applicabilityKey]: largeOperation.draft.applicability?.[blankSetting.applicabilityKey] ?? null,
    [fieldKey]: largeOperation.draft.applicability?.[fieldKey] ?? null,
  });
}
assert.deepEqual((await request(largeVariantPath)).operations[0].draft, largeOperation.draft);
assert.equal((await fetch(`${host}/api/source-cell?cell=NO9999`)).status, 404);
const workbook = Buffer.from(await (await fetch(`${host}${catalog.documents.xlsx}`)).arrayBuffer());
const sourceCatalog = JSON.parse(readFileSync(new URL('../catalog-data.json', import.meta.url), 'utf8'));
const expectedHash = sourceCatalog.source.sha256;
assert.equal(createHash('sha256').update(workbook).digest('hex'), expectedHash);

for (const [grade, count, size, cell] of [['G5', 5, '3.730', 'AI13'], ['G20', 4, '3.830', 'BZ13']]) {
  const variant = catalog.variants.find((item) => item.grade === grade && item.diameterUm === 3500);
  const data = await request(`/api/variant?id=${variant.id}`);
  assert.equal(data.operations.length, count);
  assert.equal(data.operations[0].diameterMm, size);
  assert.equal(data.operations[0].sourceCell, cell);
  const allowance = data.operations[1].settings.find(row => row.label.startsWith('Припуск по диаметру'));
  assert.deepEqual([allowance.value, allowance.unit, allowance.cell], grade === 'G5' ? ['0.15', 'мм', 'AJ10'] : ['0.24', 'мм', 'BZ13']);
  assert.ok(data.operations[0].settings.length > 0);
  assert.ok(data.operations.some((operation) => operation.checks.length > 0));
  if (grade === 'G5') {
    assert.ok(data.routeLinks.some(({ url }) => /#page=\d+/.test(url)));
    assert.equal(data.route.length, 39);
    assert.ok(data.route.every(row => row.equipment && row.safetyDocument));
    assert.deepEqual(data.route.filter(row => row.operationStep).map(row => row.operationStep), [1, 2, 3, 4, 5]);
    const finishing = data.route.find(({ code }) => code === '150');
    assert.equal(finishing.url, `${catalog.documents.pdf}#page=7`);
    assert.ok(finishing.sourceLinks.some(({ label, url }) => label.includes('232549.25341.01007') && url.endsWith('#page=80')));
    assert.ok(finishing.sourceLinks.some(({ label, url }) => label.includes('232549.25341.01008') && url.endsWith('#page=34')));
    assert.deepEqual(data.quality.map(({ code }) => code), ['010', '055', '165', '175', '190']);
    assert.ok(data.quality.find(({ code }) => code === '165').checks.some(({ value }) => /кругломер/i.test(value)));
    assert.ok(data.releaseReview.some(({ kind, label }) => kind === 'block' && label === 'Утверждение маршрута'));
    assert.ok(data.releaseReview.some(({ kind, links }) => kind === 'block' && links.some(({ url }) => url.endsWith('#page=80'))));
    const missingUnit = data.releaseReview.find(({ kind, detail }) => kind === 'review' && detail.includes('AQ13'));
    assert.equal(missingUnit.jump.section, 'control');
    assert.equal(missingUnit.jump.step, 5);
    const referenceIndex = Number(missingUnit.jump.anchor.split('-').at(-1));
    assert.equal(data.operations.find(({ step }) => step === missingUnit.jump.step).checks[referenceIndex].cell, 'AQ13');
    const ra = data.releaseReview.find(issue => issue.jump?.anchor?.startsWith('quality-reference-165-') && issue.label.includes('Ra'));
    assert.ok(ra.links[0].url.endsWith('#page=89'));
    assert.ok(!data.operations.some(operation => operation.sketchIssue));
  }
  if (grade === 'G20') {
    assert.equal(data.routeLinks.length, 0);
    assert.ok(data.operations.every(operation => operation.settings.every(row => !row.cell?.startsWith('PDF'))));
    assert.ok(data.releaseReview.some(({ kind, label }) => kind === 'block' && label === 'Комплект техпроцесса'));
  }
}

const selected = catalog.variants.find(({ diameterUm, grade }) => diameterUm === 3500 && grade === 'G5');
const disputed = catalog.variants.find(item => item.key === '3969-G5');
const disputedRoute = await request(`/api/variant?id=${disputed.id}`);
assert.deepEqual(disputedRoute.operations.filter(row => row.sketchIssue).map(row => row.sourceCell), ['AI15', 'AJ15', 'AK15']);
const grindingIssue = disputedRoute.releaseReview.find(issue => issue.detail.includes('AK15'));
assert.equal(grindingIssue.kind, 'block');
assert.equal(grindingIssue.jump.step, 3);
assert.deepEqual(grindingIssue.links.map(link => link.url), ['#excel?cell=AK15', catalog.documents.pdf + '#page=24']);
const hardness = catalog.variants.find(item => item.key === '4500-G5');
const hardnessReview = (await request(`/api/variant?id=${hardness.id}`)).releaseReview.find(issue => issue.detail.includes('HRA'));
assert.deepEqual(hardnessReview.links.map(link => link.url), [catalog.documents.pdf + '#page=19', catalog.documents.pdf + '#page=87']);
for (const [diameterUm, covered] of [[7500, true], [7541, false]]) {
  const item = catalog.variants.find(({ diameterUm: size, grade }) => size === diameterUm && grade === 'G5');
  assert.equal((await request(`/api/variant?id=${item.id}`)).routeLinks.length > 0, covered);
}
const conflict = catalog.variants.find(({ diameterUm, grade }) => diameterUm === 3000 && grade === 'G3');
const conflictRoute = await request(`/api/variant?id=${conflict.id}`);
const applicability = conflictRoute.releaseReview.find(({ label }) => label === 'Применяемость типоразмера');
assert.equal(applicability.kind, 'block');
assert.match(applicability.detail, /F32/);
assert.deepEqual(applicability.links.map(({ url }) => url), [catalog.documents.xlsx, `${catalog.documents.pdf}#page=1`]);
const variantPath = `/api/variant?id=${selected.id}`;
const current = (await request(variantPath)).operations[0];
const demoVariant = catalog.variants.find(({ diameterUm, grade }) => diameterUm === 3000 && grade === 'G5');
const demoVariantPath = `/api/variant?id=${demoVariant.id}`;
const savedDemoOperations = (await request(demoVariantPath)).operations;
const demo = await request('/api/batch', { variantId: demoVariant.id, massKg: '123', mode: 'demo' });
assert.equal(demo.demo.normSource, 'Демонстрационный пример');
assert.equal(demo.operations.length, 5);
assert.ok(demo.operations.every(({ loads, machineMinutes }) => loads === 2 && machineMinutes === 50));
assert.equal(demo.totalMinutes, 250);
assert.deepEqual((await request(demoVariantPath)).operations, savedDemoOperations);
const update = { ...current.draft, note: 'Техническая проверка записи', loadKg: '100', cycleMinutes: '30', partialMinutes: '20', normSource: 'Проверочный ввод' };
try {
  assert.deepEqual((await request('/api/draft', { operationId: current.id, draft: update }, 'PUT')).draft, update);
  assert.deepEqual((await request(variantPath)).operations[0].draft, update);
  const plan = await request('/api/batch', { variantId: selected.id, massKg: '250' });
  assert.equal(plan.demo, null);
  assert.equal(plan.operations[0].loads, 3);
  assert.equal(plan.operations[0].machineMinutes, 80);
  assert.equal(plan.operations[0].loadKg, 100);
  assert.deepEqual(plan.operations[0].missingNorms, []);
  const exact = await request('/api/batch', { variantId: selected.id, massKg: '200' });
  assert.equal(exact.operations[0].loads, 2);
  assert.equal(exact.operations[0].machineMinutes, 60);
  await request('/api/draft', { operationId: current.id, draft: { partialMinutes: '' } }, 'PUT');
  const missingNorm = await request('/api/batch', { variantId: selected.id, massKg: '250' });
  assert.equal(missingNorm.operations[0].machineMinutes, null);
  assert.match(missingNorm.operations[0].reason, /неполной загрузки/);
  assert.deepEqual(missingNorm.operations[0].missingNorms, ['partialMinutes']);
  await request('/api/draft', { operationId: current.id, draft: { cycleMinutes: '', partialMinutes: '20' } }, 'PUT');
  const small = await request('/api/batch', { variantId: selected.id, massKg: '50' });
  assert.equal(small.operations[0].loads, 1);
  assert.equal(small.operations[0].machineMinutes, 20);
  const mixed = await request('/api/batch', { variantId: selected.id, massKg: '250' });
  assert.equal(mixed.operations[0].loads, 3);
  assert.deepEqual(mixed.operations[0].missingNorms, ['cycleMinutes']);
  assert.equal(mixed.operations[0].machineMinutes, null);
} finally {
  await request('/api/draft', { operationId: current.id, draft: current.draft }, 'PUT');
}

const unknown = await fetch(`${host}/api/variant?id=999999999`);
assert.equal(unknown.status, 404);

async function preview(params, body, expectedStatus = 200) {
  const response = await fetch(`${host}/api/import-preview?${new URLSearchParams(params)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: host }, body,
  });
  const report = await response.json();
  assert.equal(response.status, expectedStatus, report.error);
  return report;
}

const sameWorkbook = await preview({ name: sourceCatalog.source.file }, workbook);
assert.equal(sameWorkbook.workbookSha256, expectedHash);
assert.match(sameWorkbook.baselineRevision, /^[a-f0-9]{64}$/);
assert.match(sameWorkbook.review, /^[a-f0-9]{64}$/);
assert.equal(sameWorkbook.variants.unchanged, 847);
const sketch = sameWorkbook.sketchComparison;
assert.equal(sketch.coveredVariants, 88);
assert.equal(sketch.matched, 428);
assert.equal(sketch.issues.length, 12);
assert.ok(sketch.issues.every(issue => issue.status === 'different' && issue.variantKey.startsWith('3969-')));
assert.equal(sameWorkbook.operations.unchanged, 3626);
assert.equal(sameWorkbook.normalizedNominals.length, 15);
assert.equal(sameWorkbook.groupOverlaps.length, 18);
assert.ok(sameWorkbook.groupOverlaps.includes('13000-G10'));
assert.ok(sameWorkbook.knownApplicabilityConflicts.includes('3000-G3'));
assert.equal(sameWorkbook.groupSources['13000-G10'].groups.length, 2);
assert.ok(sameWorkbook.groupSources['3000-G3'].cells.includes('F32'));

const candidate = structuredClone(sourceCatalog);
const edited = candidate.operations.find(({ variantKey, step }) => variantKey === '3500-G5' && step === 1);
edited.sourceCell = 'A1';
edited.diameterMm = '3.731';
const omitted = candidate.operations.pop();
const difference = await preview({ name: 'candidate.json' }, JSON.stringify(candidate));
assert.deepEqual(difference.operations.changed, { '3500-G5/1': ['DiameterMm', 'SourceCell'] });
assert.ok(difference.sketchComparison.issues.some(issue => issue.variantKey === '3500-G5' && issue.excel === '3.731' && issue.cell === 'A1'));
assert.deepEqual(difference.operations.absentFromCandidate, [`${omitted.variantKey}/${omitted.step}`]);
assert.equal((await request(variantPath)).operations[0].sourceCell, 'AI13');
assert.deepEqual((await request(variantPath)).operations[0].draft, current.draft);
assert.equal(difference.baselineRevision, sameWorkbook.baselineRevision);
assert.notEqual(difference.review, sameWorkbook.review);

const revisionsBefore = await request('/api/catalog-revisions');
const staleQuery = new URLSearchParams({ name: 'candidate.json', review: sameWorkbook.review });
const stale = await fetch(`${host}/api/catalog-revisions/save?${staleQuery}`, {
  method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: host }, body: JSON.stringify(candidate),
});
assert.equal(stale.status, 409);
assert.match((await stale.json()).error, /выполните сверку снова/iu);
assert.deepEqual(await request('/api/catalog-revisions'), revisionsBefore);

candidate.variants.push(candidate.variants[0]);
const duplicate = await preview({ name: 'duplicate.json' }, JSON.stringify(candidate), 422);
assert.match(duplicate.error, /Повтор типоразмера/);
const invalid = await preview({ name: 'invalid.xlsx' }, Buffer.from('invalid workbook'), 422);
assert.match(invalid.error, /XLSX/);

const archiveRoot = await mkdtemp(join(tmpdir(), 'shzpi-archive-test-'));
const archive = documentArchive(archiveRoot);
try {
  const excelPath = join(archiveRoot, 'source.xlsx');
  const pdfPath = join(archiveRoot, 'source.pdf');
  const sourcePdf = Buffer.from(await (await fetch(host + catalog.documents.pdf)).arrayBuffer());
  await Promise.all([writeFile(excelPath, workbook), writeFile(pdfPath, sourcePdf)]);
  const sources = [
    { path: excelPath, expectedSha256: expectedHash, originalUrl: catalog.documents.xlsx, type: 'xlsx', label: 'Excel' },
    { path: pdfPath, expectedSha256: createHash('sha256').update(sourcePdf).digest('hex'), originalUrl: catalog.documents.pdf, type: 'pdf', label: 'PDF' },
  ];
  const draft = await request(variantPath);
  const linkedDecision = { ...decision, url: draft.operations[0].sourceLinks[0].url };
  draft.operations[0].draft.applicability[fieldKey] = linkedDecision;
  const [saved, repeated] = await Promise.all([archive.save(draft, sources), archive.save(draft, sources)]);
  assert.deepEqual(saved, repeated);
  assert.deepEqual(await archive.list('3500-G5'), [saved]);
  draft.operations[0].diameterMm = '3.800';
  const newer = await archive.save(draft, sources);
  assert.notEqual(newer.id, saved.id);
  const earlier = await archive.read(saved.id);
  const replay = await replayWorkbookVariant(archive.sourcePath(expectedHash + '.xlsx'), earlier.route.variant.key);
  assert.deepEqual(compareArchivedCalculations(earlier, replay).differences, []);
  assert.throws(() => compareArchivedCalculations(earlier, { ...replay, sha256: 'different' }), { status: 409 });
  assert.deepEqual(compareArchivedCalculations(await archive.read(newer.id), replay).differences,
    [{ field: 'Размер, мм', cell: 'AI13', expected: '3.730', actual: '3.800' }]);
  assert.equal(earlier.route.operations[0].diameterMm, '3.730');
  assert.equal((await archive.read(newer.id)).route.operations[0].diameterMm, '3.800');
  const attachedPdf = earlier.sources.find(({ type }) => type === 'pdf');
  assert.equal(earlier.route.sketchUrl, `${attachedPdf.url}#page=24`);
  assert.deepEqual(earlier.route.operations[0].draft.applicability[fieldKey], {
    ...linkedDecision, url: linkedDecision.url.replace(catalog.documents.pdf, attachedPdf.url),
  });
  await writeFile(pdfPath, 'A new revision of the source');
  assert.deepEqual(await readFile(archive.sourcePath(attachedPdf.url.split('/').at(-1))), sourcePdf);
  await assert.rejects(() => archive.save(draft, sources), { status: 409 });
  assert.equal((await archive.list('3500-G5')).length, 2);
} finally {
  for (const directory of ['drafts', 'sources']) {
    const path = join(archiveRoot, directory);
    const files = await readdir(path).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (!files) continue;
    for (const file of files) await unlink(join(path, file));
    await rmdir(path);
  }
  for (const file of ['source.xlsx', 'source.pdf']) {
    await unlink(join(archiveRoot, file)).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
  await rmdir(archiveRoot);
}

console.log('Каталог, исходники, маршруты, отметки неприменимости, расчёт партии, сверка редакций и архив проверены.');
