import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { digest, writeOnce } from './snapshot-storage.server.mjs';
import { draftFormRevision } from './src/form-revision.js';
export { draftFormRevision };

const snapshotId = /^[a-f0-9]{64}$/u;
const sourceFile = /^[a-f0-9]{64}\.(?:pdf|xlsx)$/u;


export class ArchiveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function archiveRoute(route, sources) {
  function replaceUrl(url) {
    if (!url) return url;
    const [path, fragment] = url.split('#', 2);
    const source = sources.find(({ originalUrl }) => originalUrl === path);
    if (!source) throw new ArchiveError(409, 'Для ссылки в форме отсутствует архивная копия источника.');
    return fragment ? `${source.url}#${fragment}` : source.url;
  }

  const rewriteLinks = (links) => links.map((item) => ({ ...item, url: replaceUrl(item.url) }));
  const rewriteRow = (item) => ({ ...item, sourceLinks: rewriteLinks(item.sourceLinks) });
  function rewriteOperation(operation) {
    const row = rewriteRow(operation);
    if (!row.draft?.applicability) return row;
    const applicability = Object.fromEntries(Object.entries(row.draft.applicability).map(([key, decision]) => [
      key, { ...decision, url: sources.some(({ originalUrl }) => decision.url?.split('#')[0] === originalUrl) ? replaceUrl(decision.url) : '' },
    ]));
    return { ...row, draft: { ...row.draft, applicability } };
  }
  const { releaseReview, sourceRevisions, ...values } = route;
  return {
    ...values,
    sketchUrl: replaceUrl(values.sketchUrl),
    routeLinks: rewriteLinks(values.routeLinks),
    route: values.route.map((row) => ({ ...rewriteRow(row), url: replaceUrl(row.url) })),
    quality: values.quality.map(rewriteRow),
    operations: values.operations.map(rewriteOperation),
  };
}

function summary({ id, createdAt, revision, route }) {
  const { key, diameterUm, grade } = route.variant;
  return { id, createdAt, revision, variant: { key, diameterUm, grade }, routeName: route.routeName };
}

// Compare only values sourced from Excel. Factory PDF fields and the operator's draft are independent inputs.
export function compareArchivedCalculations(record, workbook) {
  const source = record.sources.find(item => item.type === 'xlsx');
  if (!source || source.sha256 !== workbook.sha256) throw new ArchiveError(409, 'Контрольная сумма архивной книги не совпала.');
  const differences = [];
  let checked = 0;
  function compare(field, cell, expected, actual) {
    checked++;
    if (actual !== expected) differences.push({ field, cell, expected, actual });
  }
  const stored = record.route.operations;
  if (!workbook.operations.length) throw new ArchiveError(409, 'В архивной книге нет расчётных этапов этой пары.');
  compare('Число этапов', '', workbook.operations.length, stored.length);
  for (const [index, stage] of workbook.operations.entries()) {
    const row = stored[index];
    if (!row) continue;
    compare('Очередность', stage.sourceCell, stage.step, row.step);
    compare('Операция', stage.sourceCell, stage.stage, row.stage);
    compare('Адрес размера', stage.sourceCell, stage.sourceCell, row.sourceCell);
    compare('Размер, мм', stage.sourceCell, stage.diameterMm, row.diameterMm);
    for (const section of ['settings', 'checks']) {
      const expected = [...stage[section]];
      const actual = row[section].filter(item => /^[A-Z]+[1-9]\d*$/u.test(item.cell));
      const allowance = stage.allowance;
      const containsAllowance = actual.some(item => item.label.startsWith('Припуск по диаметру ('));
      if (section === 'settings' && allowance && (record.revision >= 3 || containsAllowance)) {
        expected.push({ label: `Припуск по диаметру (${allowance.previousCell} → ${stage.sourceCell})`,
          cell: allowance.cell, value: allowance.value, unit: 'мм' });
      }
      compare(section === 'settings' ? 'Число параметров Excel' : 'Число показателей контроля Excel',
        stage.sourceCell, expected.length, actual.length);
      for (const item of expected) {
        const matches = actual.filter(value => value.cell === item.cell && value.label === item.label);
        compare(item.label, item.cell, 1, matches.length);
        if (matches.length !== 1) continue;
        compare(item.label, item.cell, item.value, matches[0].value);
        compare(`Единица · ${item.label}`, item.cell, item.unit ?? '', matches[0].unit ?? '');
      }
    }
  }
  return { id: record.id, workbook: source.sha256, stages: workbook.operations.length, checked, differences };
}

export function documentArchive(root) {
  const sourcesFolder = join(root, 'sources');
  const draftsFolder = join(root, 'drafts');

  async function read(id) {
    if (!snapshotId.test(id ?? '')) throw new ArchiveError(400, 'Некорректный номер архивной записи.');
    try {
      const content = JSON.parse(await readFile(join(draftsFolder, `${id}.json`), 'utf8'));
      const { createdAt, id: storedId, ...values } = content;
      if (storedId !== id || digest(JSON.stringify(values)) !== id) throw new ArchiveError(409, 'Контрольная сумма архивной записи не совпала.');
      return content;
    } catch (error) {
      if (error.code === 'ENOENT') throw new ArchiveError(404, 'Черновик не найден в архиве.');
      throw error;
    }
  }

  async function verifySources(inputs) {
    return Promise.all(inputs.map(async ({ path, expectedSha256, originalUrl, type, label, role }) => {
      const bytes = await readFile(path).catch((error) => {
        if (error.code === 'ENOENT') throw new ArchiveError(409, `Файл «${label}» отсутствует.`);
        throw error;
      });
      const sha256 = digest(bytes);
      if (sha256 !== expectedSha256) throw new ArchiveError(409, `Файл «${label}» отличается от редакции, использованной для каталога. Сначала сверьте источник.`);
      const filename = `${sha256}.${type}`;
      const metadata = { label, type, sha256, originalUrl, url: `/source/archive/${filename}` };
      if (role) metadata.role = role;
      return { bytes, filename, metadata };
    }));
  }

  async function saveSources(inputs) {
    const verified = await verifySources(inputs);
    for (const { filename, bytes, metadata } of verified) {
      const destination = join(sourcesFolder, filename);
      await writeOnce(destination, bytes);
      if (digest(await readFile(destination)) !== metadata.sha256) throw new ArchiveError(409, `Архивная копия «${metadata.label}» повреждена.`);
    }
    return verified.map(({ metadata }) => metadata);
  }

  return {
    read,
    saveSources,
    verifySources,
    sourcePath: (filename) => sourceFile.test(filename) ? join(sourcesFolder, filename) : null,
    async list(variantKey) {
      const files = await readdir(draftsFolder).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const drafts = [];
      for (const file of files) {
        const id = basename(file, '.json');
        if (!file.endsWith('.json') || !snapshotId.test(id)) continue;
        const record = summary(await read(id));
        if (!variantKey || record.variant.key === variantKey) drafts.push(record);
      }
      return drafts.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    },
    async save(route, inputs) {
      if (!route.operations.length && !route.route.length && !route.quality.length) {
        throw new ArchiveError(409, 'Для этого типоразмера пока нет данных для печатных форм.');
      }
      const { drawing, drawingRevision, drawingSha256, drawingUrl } = route.variant;
      let files = inputs;
      if (drawingUrl) {
        if (!snapshotId.test(drawingSha256 ?? '') || drawingUrl !== `/source/archive/${drawingSha256}.pdf`) {
          throw new ArchiveError(409, 'Не удалось подтвердить ссылку на файл чертежа.');
        }
        files = [...inputs, {
          type: 'pdf', role: 'drawing', label: `Чертёж ${drawing}, ред. ${drawingRevision}`,
          originalUrl: drawingUrl, path: join(sourcesFolder, `${drawingSha256}.pdf`), expectedSha256: drawingSha256,
        }];
      }
      const sources = await saveSources(files);
      const values = { revision: draftFormRevision, route: archiveRoute(route, sources), sources };
      const id = digest(JSON.stringify(values));
      await writeOnce(join(draftsFolder, `${id}.json`), JSON.stringify({ ...values, id, createdAt: new Date().toISOString() }));
      return summary(await read(id));
    },
  };
}
