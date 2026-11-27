import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspectWorkbookCell, previewCatalog, replayWorkbookVariant } from './catalog-preview.server.mjs';
import { ArchiveError, compareArchivedCalculations, documentArchive } from './document-archive.server.mjs';
import { CatalogRevisionError, catalogRevisionFile, listCatalogRevisions, readCatalogRevision } from './catalog-revisions.server.mjs';
import { digest } from './snapshot-storage.server.mjs';
import { decisionEvidence, reviewDecisions } from './review-decisions.server.mjs';
import { compareSketchDimension, sectionForVariant } from './sketch-comparison.server.mjs';
import { readDrawing } from './drawing-registry.server.mjs';
import { operationParameters, parameterKey, workingAllowance } from './src/operation-parameters.js';
import { applicabilityFieldKey, conditionFields, controlFields, normFields, setupFields } from './src/draft-fields.js';
import { batchOperation, draftValidationError, positiveNumber, sumBatchMinutes } from './batch-norms.server.mjs';

const database = 'http://127.0.0.1:8484/o/shariki';
const screen = 'http://127.0.0.1:4173';
const documents = { pdf: '/source/technology.pdf', xlsx: '/source/calculation.xlsx' };
const sourceFiles = new Map([
  ['/source/task-video.mp4', [new URL('../../тз по шарикам.mp4', import.meta.url), 'video/mp4']],
  ['/source/task-transcript.txt', [new URL('../../разовор по шарикам.txt', import.meta.url), 'text/plain; charset=utf-8']],
  ['/source/specification.txt', [new URL('../../Техническое задание.md', import.meta.url), 'text/plain; charset=utf-8']],
  [documents.pdf, [new URL('../../Весь копмлект в пдф.pdf', import.meta.url), 'application/pdf']],
  [documents.xlsx, [new URL('../../Таблица расчетная с одной операцией шлифования.xlsx', import.meta.url), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']],
]);
const methods = new Map([
  ['/api/catalog', 'GET'], ['/api/variant', 'GET'], ['/api/draft', 'PUT'], ['/api/batch', 'POST'], ['/api/import-preview', 'POST'],
  ['/api/document-archive', 'GET'], ['/api/document-archive/save', 'POST'], ['/api/source-cell', 'GET'],
  ['/api/document-archive/replay', 'GET'],
  ['/api/review-decisions', 'GET'], ['/api/review-decisions/save', 'POST'],
  ['/api/catalog-revisions', 'GET'], ['/api/catalog-revisions/save', 'POST'], ['/api/catalog-revisions/file', 'GET'],
]);
const localOrigins = new Set([screen, 'http://localhost:4173']);
const draftFields = [...setupFields, ...controlFields];
const draftKeys = new Set([...draftFields, ...normFields, ...conditionFields].map(({ name }) => name));
const applicabilityFields = new Set(draftFields.filter(({ comment }) => !comment).map(({ name }) => applicabilityFieldKey(name)));
const demoBatchNorm = { loadKg: '100', cycleMinutes: '30', partialMinutes: '20', setupMinutes: '5', setupBasis: 'batch', normSource: 'Демонстрационный пример' };
const pdfIndex = new URL('../pdf-index.json', import.meta.url);
const catalogFile = new URL('../catalog-data.json', import.meta.url);
const allowanceFile = new URL('../allowance-index.json', import.meta.url);
const defaultArchiveDirectory = fileURLToPath(new URL('../document-archive/', import.meta.url));

function archiveSources(route) {
  const sources = [{ type: 'xlsx', label: 'Таблица расчетная с одной операцией шлифования.xlsx' }];
  if (route.sourceRevisions.pdf !== null) sources.push({ type: 'pdf', label: 'Весь копмлект в пдф.pdf' });
  return sources.map(({ type, label }) => ({
    type, label, originalUrl: documents[type], path: sourceFiles.get(documents[type])[0], expectedSha256: route.sourceRevisions[type],
  }));
}

class WorkbenchError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const variantRecord = ({ id, fields }) => ({
  id, key: fields.Key, diameterUm: fields.DiameterUm, grade: fields.Grade, status: fields.Status,
  source: fields.Source, groups: fields.Groups ? JSON.parse(fields.Groups) : [],
});
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fullDraft = (value) => ({
  ...Object.fromEntries([...draftKeys].map((key) => [key, value?.[key] ?? ''])),
  applicability: isRecord(value?.applicability) ? value.applicability : {},
  ...(value?.workingValues && { workingValues: value.workingValues }),
});
const pdfPage = (page) => `${documents.pdf}#page=${page}`;
const pageLinks = (items = []) => items.map(({ label, page }) => ({ label, url: pdfPage(page) }));
const pdfChecks = (items = []) => items.map(({ page, ...item }) => ({ ...item, cell: `PDF, с. ${page}` }));

function withApplicabilityKeys(kind, rows) {
  return rows.map((row) => ({
    ...row,
    applicabilityKey: `${kind}:${digest(JSON.stringify([row.cell, row.label, row.value, row.unit]))}`,
  }));
}

function applyApplicability(current, changes, operation) {
  const saved = { ...current };
  const sourceRows = operation ? [...operation.settings, ...operation.checks] : [];
  const sourceKeys = new Set(sourceRows.map(({ applicabilityKey }) => applicabilityKey));
  const links = new Set(operation?.sourceLinks.map(({ url }) => url));
  for (const [key, value] of Object.entries(changes)) {
    if (!applicabilityFields.has(key) && !/^(?:check|setting):[a-f0-9]{64}$/u.test(key)) {
      throw new WorkbenchError(400, 'Выберите параметр этой операции.');
    }
    if (value === null) {
      delete saved[key];
      continue;
    }
    if (!operation || (!applicabilityFields.has(key) && !sourceKeys.has(key))) {
      throw new WorkbenchError(400, 'Выберите актуальный параметр этой операции.');
    }
    const { reason, document, url = '' } = isRecord(value) ? value : {};
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 600
      || typeof document !== 'string' || !document.trim() || document.length > 240) {
      throw new WorkbenchError(400, 'Укажите основание и реквизиты заводского документа.');
    }
    if (url !== '' && !links.has(url)) throw new WorkbenchError(400, 'Выберите ссылку из документов этой операции.');
    saved[key] = { reason: reason.trim(), document: document.trim(), url };
  }
  return saved;
}

function stageKey(name) {
  const text = name.toLowerCase().replaceAll('ё', 'е');
  if (text.includes('высад')) return 'высадка';
  if (text.includes('обкат')) return 'обкатка';
  if (text.includes('шлифов')) return 'шлифование';
  if (text.includes('довод') && text.includes('предвар')) return 'предварительная доводка';
  if (text.includes('довод') && text.includes('окончат')) return 'окончательная доводка';
  return text.trim();
}

async function readPayload(request) {
  if (!localOrigins.has(request.headers.origin) || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    throw new WorkbenchError(403, 'Откройте локальное рабочее место и повторите действие.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 100_000) chunks.push(chunk);
  }
  if (size > 100_000) throw new WorkbenchError(413, 'Запрос превышает допустимый размер.');
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Handle malformed JSON below. */ }
  throw new WorkbenchError(400, 'Ожидался объект JSON.');
}

function positiveId(value) {
  if (!/^\d+$/.test(String(value ?? '')) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) {
    throw new WorkbenchError(400, 'Укажите существующий идентификатор.');
  }
  return Number(value);
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

function confirmWorkbookRevision(variant, rows) {
  const { source, variants, operations } = JSON.parse(readFileSync(catalogFile, 'utf8'));
  const candidate = variants.find(({ key }) => key === variant.key);
  const matching = operations.filter(({ variantKey }) => variantKey === variant.key);
  const sameVariant = candidate && candidate.diameterUm === variant.diameterUm && candidate.grade === variant.grade && candidate.status === variant.status
    && isDeepStrictEqual(candidate.groups ?? [], variant.groups)
    && `${source.file} · ${source.sheet} · ${candidate.sourceCells.join(', ')}` === variant.source;
  const sameOperations = matching.length === rows.length && rows.every(({ fields }) => {
    const expected = matching.find(({ step }) => step === fields.Step);
    return expected && expected.stage === fields.Stage && expected.sourceCell === fields.SourceCell
      && (expected.diameterMm == null ? fields.DiameterMm == null : Number(expected.diameterMm) === fields.DiameterMm)
      && isDeepStrictEqual(expected.settings, fields.Settings ? JSON.parse(fields.Settings) : [])
      && isDeepStrictEqual(expected.checks, fields.Checks ? JSON.parse(fields.Checks) : []);
  });
  if (!sameVariant || !sameOperations) {
    throw new ArchiveError(409, 'Данные типоразмера в Grist отличаются от подготовленной выгрузки Excel. Сверьте импорт перед сохранением в архив.');
  }
  return source.sha256;
}

function reviewForRelease({ variant, route, routeStatus, routeLinks, operations, quality, warnings }) {
  const issues = [];
  const add = (kind, label, detail, jump, links = [], decisionKey, sharedOperation) =>
    issues.push({ kind, label, detail, jump, links, decisionKey, sharedOperation });
  const routeReview = { section: 'route', anchor: 'route-review-summary' };
  add('block', route.length ? 'Утверждение маршрута' : 'Комплект техпроцесса', routeStatus,
    routeReview, route.length ? routeLinks : [{ label: 'Переданный комплект PDF', url: documents.pdf }]);
  if (!variant.drawing) add('block', 'Конструкторский чертёж', 'Требуются обозначение и подтверждённый чертёж изделия.',
    { section: 'documents', anchor: 'variant-drawing' });
  else add('block', 'Применяемость чертежа', `Зарегистрирован чертёж ${variant.drawing}, редакция ${variant.drawingRevision}. Требуется решение ответственного технолога о применимости.`,
    { section: 'documents', anchor: 'variant-drawing' }, [{ label: 'Зарегистрированный чертёж', url: variant.drawingUrl }]);
  if (!variant.revision) add('block', 'Редакция техпроцесса', 'Требуется обозначение действующей редакции и решение ответственного технолога.',
    { section: 'documents', anchor: 'variant-revision' });
  const groupConflict = variant.groups.length > 1 || /расхождение/iu.test(variant.status ?? '');
  if (groupConflict) {
    const sources = [{ label: 'Матрица Excel', url: documents.xlsx }];
    const cover = routeLinks.find(({ url }) => url === pdfPage(1));
    if (cover) sources.push(cover);
    add('block', 'Применяемость типоразмера', variant.source || 'Нужно согласовать применяемость по исходным документам.',
      { section: 'documents', anchor: 'variant-source' }, sources, 'applicability');
  }
  for (const note of warnings) {
    const pages = [...new Set([...note.matchAll(/(?:стр\.|с\.)\s*(\d+(?:\s+и\s+\d+)*)/gu)].flatMap(([, list]) => list.match(/\d+/gu)))];
    const links = pages.map((page) => ({ label: `PDF, стр. ${page}`, url: pdfPage(page) }));
    if (note.includes('На титульном листе') && !pages.includes('1')) links.push({ label: 'Титульный лист · стр. 1', url: pdfPage(1) });
    // This indexed note explicitly identifies the affected instruction and the operation that uses it.
    const cited = note.match(/Соответствие самой инструкции операции (\d{3}) видно по обозначению (\d{6}\.\d{5}\.\d{5}) в МК/u);
    const row = cited && route.find(item => item.code === cited[1]);
    const linked = row?.sourceLinks.some(({ label }) => label.startsWith('ТИ ') && label.endsWith(' · ' + cited[2]));
    const sharedOperation = linked ? { code: row.code, document: cited[2] } : undefined;
    add('block', 'Расхождение в комплекте', note, routeReview, links, links.length ? `document:${digest(note)}` : undefined, sharedOperation);
  }
  if (route.length) {
    for (const { step, stage, sourceLinks, diameterMm, sketchIssue } of operations) {
      if (sketchIssue) {
        const { cell, excel, card, page } = sketchIssue;
        add('block', `${stage}: сверка с картой эскизов`,
          `Excel, ${cell || 'ячейка не указана'}: ${excel?.replace('.', ',') ?? 'нет значения'} мм. Карта эскизов, стр. ${page}: ${card} мм. Требуется решение технолога.`,
          { section: 'route', step, anchor: 'operation-diameter' }, [
            ...(cell ? [{ label: `Excel · ${cell}`, url: `#excel?cell=${encodeURIComponent(cell)}` }] : []),
            { label: `Карта эскизов · стр. ${page}`, url: pdfPage(page) },
          ], `sketch:${step}`);
      }
      if (!sourceLinks.length) add('review', `${stage}: документы`, 'Уточнить связь с картой или инструкцией.',
        { section: 'route', step, anchor: 'operation-sources-summary' });
      if (diameterMm == null) add('review', `${stage}: операционный размер`, 'Уточнить применимость размера и его источник.',
        { section: 'route', step, anchor: 'operation-diameter' });
    }
    add('review', 'Обязательные параметры наладки и контроля',
      'Проверить по согласованному заводом перечню, какие параметры, допуски и средства измерения требуются на каждом этапе.',
      operations.length ? { section: 'setup', anchor: 'draft-machine' } : routeReview);
  }
  const controlGroups = [
    ...operations.map(({ step, stage, checks }) => ({ step, stage, checks, anchor: 'operation-reference' })),
    ...quality.map(({ code, name, checks }) => ({ stage: `${code} · ${name}`, checks, anchor: `quality-reference-${code}` })),
  ];
  for (const { step, stage, checks, anchor } of controlGroups) {
    for (const [index, { label, value, unit, cell }] of checks.entries()) {
      if (unit || !/^(?:[<>]=?|[≤≥±])?\s*[-−+]?\d+(?:[.,]\d+)?$/u.test(String(value ?? '').trim())) continue;
      const page = cell?.match(/^PDF, с\.\s*(\d+)$/u)?.[1];
      const source = page ? { label: `PDF, стр. ${page}`, url: pdfPage(page) }
        : cell ? { label: 'Расчётная книга Excel', url: documents.xlsx } : null;
      add('review', `${stage}: ${label}`, `У числового значения нет подтверждённой единицы${cell ? ` (источник ${cell})` : ''}. Сверьте единицу или подтвердите, что показатель безразмерный.`,
        { section: 'control', step, anchor: `${anchor}-${index}` },
        source ? [source] : []);
    }
  }
  return issues;
}

export function serveWorkbench(server, { archiveDirectory = defaultArchiveDirectory } = {}) {
  const archive = documentArchive(archiveDirectory);
  const decisions = reviewDecisions(join(archiveDirectory, 'decisions'), archive);
  process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
  const docId = encodeURIComponent(process.env.BALL_PILOT_GRIST_DOC || '');
  const apiKey = process.env.BALL_PILOT_GRIST_API_KEY;
  const gristUrl = `${database}/doc/${docId}`;
  const draftWrites = new Map();

  async function grist(table, { filter, body } = {}) {
    if (!docId || !apiKey) throw new Error('Grist is not configured.');
    const url = new URL(`${database}/api/docs/${docId}/tables/${table}/records`);
    if (filter) url.searchParams.set('filter', JSON.stringify(filter));
    if (body) url.searchParams.set('noparse', 'true');
    const headers = { Authorization: `Bearer ${apiKey}` };
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { headers, method: body ? 'PATCH' : 'GET', body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Grist ${table}: HTTP ${response.status}`);
    if (!body) return (await response.json()).records;
  }

  async function getVariant(id, forArchive = false, pending) {
    const [records, rows] = await Promise.all([grist('Variants', { filter: { id: [id] } }), grist('Operations', { filter: { Variant: [id] } })]);
    const record = records.find((item) => item.id === id);
    if (!record) throw new WorkbenchError(404, 'Типоразмер не найден.');
    const variant = variantRecord(record);
    Object.assign(variant, await readDrawing(archiveDirectory, variant));
    const variantRows = rows.filter(({ fields }) => fields.Variant === id);
    const pdfPath = sourceFiles.get(documents.pdf)[0];
    const indexed = existsSync(pdfIndex) ? JSON.parse(readFileSync(pdfIndex, 'utf8')) : null;
    const indexVerified = indexed && existsSync(pdfPath) && digest(readFileSync(pdfPath)) === indexed.sourceSha256;
    const index = indexVerified ? indexed : { sections: [] };
    const section = sectionForVariant(index, variant);
    const reference = !section && index.sections.find(other => other.diametersUm?.includes(variant.diameterUm));
    const sketch = section?.sizeRows?.find(({ diameterUm }) => diameterUm === variant.diameterUm);
    const workbookPath = sourceFiles.get(documents.xlsx)[0];
    const allowanceIndex = existsSync(allowanceFile) ? JSON.parse(readFileSync(allowanceFile, 'utf8')) : null;
    const verifiedIndex = allowanceIndex && existsSync(workbookPath) && digest(readFileSync(workbookPath)) === allowanceIndex.sourceSha256 ? allowanceIndex : null;
    const allowances = verifiedIndex?.stages ?? {};
    const machineGroups = (verifiedIndex?.formingMachines ?? []).filter(group => variant.groups.length === 1
      && group.group === variant.groups[0] && variant.diameterUm >= group.lower && variant.diameterUm <= group.upper && group.grades.includes(variant.grade));
    const operations = variantRows.map(({ id: operationId, fields }) => {
      const stage = section?.stages.find(({ name }) => stageKey(name) === stageKey(fields.Stage));
      const sketchSize = sketch?.stages.find(({ name }) => name === fields.Stage);
      const controls = pdfChecks(stage?.controls);
      const settings = fields.Settings ? JSON.parse(fields.Settings) : [];
      for (const item of stage?.setupTable?.rows?.[variant.diameterUm] ?? []) {
        const label = item.label === 'Диаметр заготовки' ? 'Диаметр проволоки/прутка' : item.label;
        const matching = settings.find(row => row.label === label);
        const numeric = value => Number(String(value ?? '').replace(',', '.'));
        if (matching && (matching.value === item.value || (matching.value != null && numeric(matching.value) === numeric(item.value)))) {
          matching.instructionCell = `PDF, с. ${item.page}`;
          matching.instructionUnit = item.unit;
        } else settings.push(...pdfChecks([{ ...item, label: item.label + ' по ТИ наладки' }]));
      }
      const allowance = allowances[fields.SourceCell];
      if (allowance?.stage === fields.Stage && allowance.currentMm === fields.DiameterMm && variantRows.some(({ fields: before }) =>
        before.Step === fields.Step - 1 && before.SourceCell === allowance.previousCell && before.DiameterMm === allowance.previousMm)) {
        settings.push({ label: `Припуск по диаметру (${allowance.previousCell} → ${fields.SourceCell})`,
          value: allowance.value, cell: allowance.cell, unit: 'мм' });
      }
      settings.push(...pdfChecks(stage?.settings));
      if (sketchSize) settings.unshift({ label: 'Размер по карте эскизов', value: sketchSize.value, unit: 'мм', cell: `PDF, с. ${sketchSize.page}` });
      if (sketch?.stock && stageKey(fields.Stage) === 'высадка') {
        settings.unshift({ label: 'Заготовка по карте эскизов', value: sketch.stock.value, unit: 'мм', cell: `PDF, с. ${sketch.stock.page}` });
      }
      return {
        id: operationId, step: fields.Step, stage: fields.Stage, sourceCell: fields.SourceCell, routeCode: stage?.code,
        diameterMm: typeof fields.DiameterMm === 'number' ? fields.DiameterMm.toFixed(3) : null,
        sketchIssue: sketchSize ? compareSketchDimension({ diameterMm: fields.DiameterMm, sourceCell: fields.SourceCell }, sketchSize) : null,
        settings: withApplicabilityKeys('setting', settings),
        checks: withApplicabilityKeys('check', [...(fields.Checks ? JSON.parse(fields.Checks) : []), ...controls]),
        draft: fullDraft(fields.Draft ? JSON.parse(fields.Draft) : null),
        ...(fields.Step === 1 && fields.Stage === 'Высадка' && machineGroups.length === 1 && { catalogMachine: machineGroups[0] }),
        sourceLinks: pageLinks(stage?.links),
      };
    }).sort((left, right) => left.step - right.step);
    const routeStatus = section
      ? 'Номинал есть в карте эскизов, а степень точности указана на титульном листе. Поля утверждения в переданной копии пусты, поэтому маршрут доступен как черновик.'
      : indexVerified ? 'Для этой пары доступны расчётные этапы Excel. Комплект технологических карт относится к другому диапазону или степени точности.'
        : 'Доступны расчётные этапы Excel. Для показа карт нужен PDF с контрольной суммой индексированного комплекта.';
    const gradeLimits = section?.gradeLimits?.find(({ grade }) => grade === variant.grade);
    const quality = (section?.stages || []).filter(({ code }) => ['010', '055', '165', '175', '190'].includes(code)).map((item) => ({
      code: item.code, name: item.name, sourceLinks: pageLinks(item.links),
      checks: pdfChecks([...(item.controls || []), ...(item.code === '165' ? gradeLimits?.controls || [] : [])]),
    }));
    const warnings = (index.notes || []).filter((note) => section && (
      /стр\. 80\b/.test(note)
      || (variant.diameterUm === 3969 && note.includes('Ø3,969'))
      || (variant.diameterUm === 4500 && note.includes('Ø4,500'))
    ));
    const route = {
      variant, operations, routeStatus, routeName: section?.name, routeLinks: pageLinks(section?.links),
      ...(reference && { equipmentReference: { name: reference.name, grades: reference.grades,
        rows: reference.route.filter(row => row.equipment).map(({code, name, equipment, page}) => ({code, name, equipment, url: pdfPage(page)})) } }),
      sketchUrl: sketch?.stages[0] ? pdfPage(sketch.stages[0].page) : null,
      route: (section?.route || []).map(({ code, name, page, equipment, safetyDocument }) => ({
        code, name, equipment, safetyDocument, operationStep: operations.find(operation => operation.routeCode === code)?.step,
        url: pdfPage(page), sourceLinks: pageLinks(section.stages.find((stage) => stage.code === code)?.links),
      })),
      quality, warnings,
    };
    let sourceHash;
    try {
      sourceHash = confirmWorkbookRevision(variant, variantRows);
      if (!existsSync(workbookPath) || digest(readFileSync(workbookPath)) !== sourceHash) sourceHash = null;
    } catch (error) {
      if (!(error instanceof ArchiveError)) throw error;
      sourceHash = null;
    }
    route.parameterRevision = sourceHash && digest(JSON.stringify([sourceHash, section ? index.sourceSha256 : null]));
    if (pending && (!route.parameterRevision || pending.revision !== route.parameterRevision)) {
      throw new WorkbenchError(409, 'Редакция источников изменилась. Обновите карточку.');
    }
    const changes = {};
    for (const op of operations) {
      let saved = op.draft.workingValues;
      if (pending?.id === op.id) {
        if (!isDeepStrictEqual(saved ?? null, pending.previous ?? null)) throw new WorkbenchError(409, 'Черновик операции изменён. Обновите карточку.');
        const valid = new Set(operationParameters(op).filter(row => !row.label.startsWith('Припуск по диаметру')).map(parameterKey));
        for (const [key, value] of Object.entries(pending.values)) {
          if (!valid.has(key) || typeof value !== 'string' || !value.trim() || value.length > 240) throw new WorkbenchError(400, 'Проверьте параметр и значение операции.');
          if ((key === op.sourceCell || key.startsWith('extra:')) && (!/^\d+(?:[.,]\d+)?$/u.test(value) || (key === op.sourceCell && Number(value.replace(',', '.')) <= 0))) {
            throw new WorkbenchError(400, 'Для размера и показателей качества укажите числовое значение.');
          }
        }
        saved = { revision: route.parameterRevision, values: pending.values };
        op.draft.workingValues = saved;
      }
      if (!saved || !Object.keys(saved.values).length) continue;
      if (!route.parameterRevision || saved.revision !== route.parameterRevision) {
        if (forArchive) throw new WorkbenchError(409, 'Ручные параметры относятся к другой редакции. Сверьте черновик.');
        route.warnings.push(`Этап ${op.step}: сохранённые рабочие значения требуют сверки с новой редакцией.`);
        continue;
      }
      op.working = {};
      for (const [key, value] of Object.entries(saved.values)) {
        if (/^[A-Z]+[1-9]\d*$/u.test(key)) changes[key] = value;
        else op.working[key] = { value, origin: 'manual' };
      }
    }
    if (Object.keys(changes).length) {
      const report = await replayWorkbookVariant(fileURLToPath(workbookPath), variant.key, changes);
      if (report.error) throw new WorkbenchError(422, report.error);
      if (report.sha256 !== sourceHash) throw new WorkbenchError(409, 'Отличается редакция Excel.');
      for (const op of operations) {
        for (const row of operationParameters(op)) {
          const key = parameterKey(row);
          const value = report.values[key] ?? workingAllowance(row, operations, report.values);
          if (value) (op.working ??= {})[key] = value;
        }
      }
    }
    if (forArchive) {
      return {
        ...route,
        sourceRevisions: {
          xlsx: confirmWorkbookRevision(variant, variantRows),
          pdf: section ? index.sourceSha256 ?? '' : null,
        },
      };
    }
    return { ...route, releaseReview: reviewForRelease(route) };
  }

  async function saveDraft(operationId, draft) {
    if (!isRecord(draft)) throw new WorkbenchError(400, 'Проверьте поля черновика.');
    const { applicability: changes = {}, workingValues, ...values } = draft;
    if (!isRecord(changes) || Object.keys(changes).length > 64
      || Object.entries(values).some(([key, value]) => !draftKeys.has(key) || typeof value !== 'string' || value.length > 3000)) {
      throw new WorkbenchError(400, 'Проверьте поля черновика.');
    }
    const [record] = await grist('Operations', { filter: { id: [operationId] } });
    if (!record || record.id !== operationId) throw new WorkbenchError(404, 'Операция не найдена.');
    const current = fullDraft(record.fields.Draft ? JSON.parse(record.fields.Draft) : null);
    const invalid = draftValidationError(current, values);
    if (invalid) throw new WorkbenchError(400, invalid);
    const operation = Object.values(changes).some((value) => value !== null)
      ? (await getVariant(record.fields.Variant)).operations.find(({ id }) => id === operationId)
      : null;
    const saved = { ...current, ...values, applicability: applyApplicability(current.applicability, changes, operation) };
    let refreshed;
    if (workingValues !== undefined) {
      if (!isRecord(workingValues) || !isRecord(workingValues.values) || Object.keys(workingValues.values).length > 96) throw new WorkbenchError(400, 'Некорректный набор рабочих параметров.');
      const candidate = await getVariant(record.fields.Variant, false, { ...workingValues, id: operationId });
      saved.workingValues = candidate.operations.find(op => op.id === operationId).draft.workingValues;
      refreshed = candidate.operations.map(({ id, working }) => ({ id, working: working ?? {} }));
    }
    await grist('Operations', { body: { records: [{ id: operationId, fields: { Draft: JSON.stringify(saved) } }] } });
    return { draft: saved, refreshed };
  }

  async function dispatch(request, pathname, query) {
    if (pathname === '/api/catalog') {
      const variants = (await grist('Variants')).map(variantRecord).sort((a, b) => a.diameterUm - b.diameterUm || Number(a.grade.slice(1)) - Number(b.grade.slice(1)));
      return { variants, gristUrl, documents };
    }
    if (pathname === '/api/variant') return getVariant(positiveId(query.get('id')));
    if (pathname === '/api/source-cell') {
      const cell = query.get('cell') ?? '';
      const revision = query.get('workbook') ?? '';
      if (!/^[A-Z]{1,3}[1-9]\d{0,3}$/u.test(cell) || (revision && !/^[a-f0-9]{64}$/u.test(revision))) {
        throw new WorkbenchError(400, 'Некорректный адрес ячейки или редакция Excel.');
      }
      const filename = revision ? archive.sourcePath(`${revision}.xlsx`) : fileURLToPath(sourceFiles.get(documents.xlsx)[0]);
      if (!existsSync(filename)) throw new WorkbenchError(404, 'Книга Excel для этой версии не найдена.');
      if (revision && digest(readFileSync(filename)) !== revision) throw new WorkbenchError(409, 'Контрольная сумма архивной книги не совпала.');
      const result = await inspectWorkbookCell(filename, cell);
      if (result.error) throw new WorkbenchError(404, result.error);
      return { ...result, workbookUrl: revision ? `/source/archive/${revision}.xlsx` : documents.xlsx };
    }
    if (pathname === '/api/document-archive') {
      return query.has('id') ? archive.read(query.get('id')) : { drafts: await archive.list(query.get('variant')) };
    }
    if (pathname === '/api/document-archive/replay') {
      const record = await archive.read(query.get('id'));
      const source = record.sources.find(item => item.type === 'xlsx');
      const filename = source && archive.sourcePath(`${source.sha256}.xlsx`);
      if (!filename || !existsSync(filename)) throw new ArchiveError(404, 'Архивная книга для этой записи отсутствует.');
      if (digest(readFileSync(filename)) !== source.sha256) throw new ArchiveError(409, 'Контрольная сумма архивной книги не совпала.');
      const report = compareArchivedCalculations(record, await replayWorkbookVariant(filename, record.route.variant.key));
      if (record.revision >= 4) {
        const edits = {};
        for (const op of record.route.operations) {
          for (const [key, value] of Object.entries(op.draft?.workingValues?.values ?? {})) {
            if (/^[A-Z]+[1-9]\d*$/u.test(key)) edits[key] = value;
          }
        }
        const recalculated = Object.keys(edits).length ? await replayWorkbookVariant(filename, record.route.variant.key, edits) : { values: {} };
        if (recalculated.error || (recalculated.sha256 && recalculated.sha256 !== source.sha256)) throw new ArchiveError(409, recalculated.error || 'Отличается редакция Excel.');
        for (const op of record.route.operations) {
          for (const row of operationParameters(op)) {
            const key = parameterKey(row);
            const manual = op.draft?.workingValues?.values?.[key];
            const expected = recalculated.values[key] ?? workingAllowance(row, record.route.operations, recalculated.values)
              ?? (manual ? { value: manual, origin: 'manual' } : undefined);
            const actual = op.working?.[key];
            if (!actual && !expected) continue;
            report.checked++;
            if (!isDeepStrictEqual(actual, expected)) report.differences.push({ field: row.label, cell: row.cell, expected: expected?.value, actual: actual?.value });
          }
        }
      }
      return report;
    }
    if (pathname === '/api/review-decisions') {
      const id = positiveId(query.get('id'));
      let issues = [];
      let variant;
      let warning;
      try {
        const route = await getVariant(id, true);
        variant = route.variant;
        const review = reviewForRelease(route);
        const sources = archiveSources(route);
        const evidence = decisionEvidence(variant.key, review, sources);
        await archive.verifySources(sources.filter(({ type }) => evidence.some((item) => item.sources.some((source) => source.type === type))));
        issues = evidence.map((item) => ({ ...item, liveLinks: review.find(({ decisionKey }) => decisionKey === item.decisionKey).links }));
      } catch (error) {
        if (!(error instanceof ArchiveError) || error.status !== 409) throw error;
        variant ??= (await getVariant(id)).variant;
        warning = error.message;
      }
      return { issues, warning, history: await decisions.list(variant.key, issues) };
    }
    if (pathname === '/api/catalog-revisions') {
      return query.has('id') ? readCatalogRevision(query.get('id')) : { revisions: await listCatalogRevisions() };
    }
    const input = await readPayload(request);
    if (pathname === '/api/document-archive/save') {
      const route = await getVariant(positiveId(input.variantId), true);
      return archive.save(route, archiveSources(route));
    }
    if (pathname === '/api/review-decisions/save') {
      const route = await getVariant(positiveId(input.variantId), true);
      const sources = archiveSources(route);
      return decisions.save(decisionEvidence(route.variant.key, reviewForRelease(route), sources), sources, input);
    }
    if (pathname === '/api/draft') {
      const operationId = positiveId(input.operationId);
      const previous = draftWrites.get('pilot') ?? Promise.resolve();
      const pending = previous.catch(() => {}).then(() => saveDraft(operationId, input.draft));
      draftWrites.set('pilot', pending);
      try {
        return await pending;
      } finally {
        if (draftWrites.get('pilot') === pending) draftWrites.delete('pilot');
      }
    }
    const massKg = positiveNumber(input.massKg);
    if (!massKg) throw new WorkbenchError(400, 'Введите положительную массу партии в кг с точностью до трёх знаков.');
    const selected = await getVariant(positiveId(input.variantId));
    const demo = input.mode === 'demo' ? demoBatchNorm : null;
    const massGrams = Math.round(massKg * 1000);
    const operations = selected.operations.map((operation) => batchOperation(massGrams, demo ? { ...operation, draft: demo } : operation));
    return { massKg, operations, totalMinutes: sumBatchMinutes(operations, 'machineMinutes'),
      totalSetupMinutes: sumBatchMinutes(operations, 'setupMinutes'), demo };
  }

  server.middlewares.use(async (request, response, next) => {
    const { pathname, searchParams } = new URL(request.url || '/', screen);
    const archiveName = pathname.startsWith('/source/archive/') ? pathname.slice('/source/archive/'.length) : '';
    const archivedFile = archive.sourcePath(archiveName);
    const file = sourceFiles.get(pathname) ?? (archivedFile ? [archivedFile, sourceFiles.get(documents[archiveName.split('.').at(-1)])[1]] : null);
    if (file && ['HEAD', 'GET'].includes(request.method)) {
      const [path, type] = file;
      if (!existsSync(path)) return sendJson(response, 404, { error: 'Файл отсутствует в папке проекта.' });
      if (archivedFile) {
        const bytes = readFileSync(path);
        if (digest(bytes) !== archiveName.split('.')[0]) return sendJson(response, 409, { error: 'Контрольная сумма архивного файла не совпала.' });
        response.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return response.end(request.method === 'HEAD' ? undefined : bytes);
      }
      const size = statSync(path).size;
      const headers = { 'Content-Type': type, 'Content-Length': size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      let range;
      if (type === 'video/mp4') {
        headers['Accept-Ranges'] = 'bytes';
        const requested = /^bytes=(\d*)-(\d*)$/u.exec(request.headers.range ?? '');
        if (request.method === 'GET' && requested && (requested[1] || requested[2])) {
          const start = requested[1] ? Number(requested[1]) : Math.max(0, size - Number(requested[2]));
          const end = requested[1] && requested[2] ? Math.min(Number(requested[2]), size - 1) : size - 1;
          if (start >= size || end < start) {
            response.writeHead(416, { 'Content-Range': `bytes */${size}` });
            return response.end();
          }
          range = { start, end };
          headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
          headers['Content-Length'] = end - start + 1;
        }
      }
      response.writeHead(range ? 206 : 200, headers);
      if (request.method === 'HEAD') return response.end();
      const stream = createReadStream(path, range);
      response.on('close', () => stream.destroy());
      stream.on('error', () => response.destroy()).pipe(response);
      return;
    }
    const method = methods.get(pathname);
    if (!method) return next();
    if (request.method !== method) {
      response.setHeader('Allow', method);
      return sendJson(response, 405, { error: 'Действие недоступно.' });
    }
    try {
      if (pathname === '/api/import-preview' || pathname === '/api/catalog-revisions/save') {
        if (!localOrigins.has(request.headers.origin)) throw new WorkbenchError(403, 'Откройте локальное рабочее место и повторите действие.');
        const { status, payload } = await previewCatalog(request, searchParams, pathname === '/api/catalog-revisions/save');
        sendJson(response, status, payload);
      } else if (pathname === '/api/catalog-revisions/file') {
        const record = await readCatalogRevision(searchParams.get('id'));
        const { bytes, name, contentType } = await catalogRevisionFile(record, searchParams.get('kind'));
        response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': bytes.length,
          'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(bytes);
      } else {
        sendJson(response, 200, await dispatch(request, pathname, searchParams));
      }
    } catch (error) {
      if (error instanceof WorkbenchError || error instanceof ArchiveError || error instanceof CatalogRevisionError) return sendJson(response, error.status, { error: error.message });
      console.error(`Рабочее место: ${error.message}`);
      sendJson(response, 503, { error: 'Данные Grist сейчас недоступны. Повторите запрос.' });
    }
  });
}
