import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, writeOnce } from './snapshot-storage.server.mjs';

const root = fileURLToPath(new URL('../catalog-revisions/', import.meta.url));
const isId = (id) => /^[a-f0-9]{64}$/u.test(id ?? '');
export function reviewId(report, catalogSha256) {
  const content = JSON.stringify({ catalogSha256, report }, (_key, value) => (
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value
  ));
  return digest(content);
}

export class CatalogRevisionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function readCatalogRevision(id) {
  if (!isId(id)) throw new CatalogRevisionError(400, 'Некорректный номер редакции.');
  try {
    const record = JSON.parse(await readFile(join(root, 'drafts', `${id}.json`), 'utf8'));
    if (record.id !== id || reviewId(record.report, record.catalogSha256) !== id) {
      throw new CatalogRevisionError(409, 'Контрольная сумма отчёта редакции не совпала.');
    }
    return record;
  } catch (error) {
    if (error.code === 'ENOENT') throw new CatalogRevisionError(404, 'Черновик редакции не найден.');
    throw error;
  }
}

export async function listCatalogRevisions() {
  const names = await readdir(join(root, 'drafts')).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const records = await Promise.all(names.filter((name) => /^[a-f0-9]{64}\.json$/u.test(name)).map((name) => readCatalogRevision(name.slice(0, -5))));
  return records.map(({ id, createdAt, report }) => ({
    id, createdAt, workbook: report.workbook, baselineRevision: report.baselineRevision,
  })).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export async function catalogRevisionFile(record, kind) {
  const workbook = kind === 'workbook';
  if (!workbook && kind !== 'catalog') throw new CatalogRevisionError(400, 'Неизвестный файл редакции.');
  const expected = workbook ? record.report.workbookSha256 : record.catalogSha256;
  if (!isId(expected)) throw new CatalogRevisionError(409, 'Для файла отсутствует контрольная сумма.');
  const extension = workbook ? 'xlsx' : 'json';
  const bytes = await readFile(join(root, 'files', `${expected}.${extension}`)).catch((error) => {
    if (error.code === 'ENOENT') throw new CatalogRevisionError(404, 'Файл сохранённой редакции отсутствует.');
    throw error;
  });
  if (digest(bytes) !== expected) throw new CatalogRevisionError(409, 'Контрольная сумма файла редакции не совпала.');
  return {
    bytes, name: workbook ? 'workbook.xlsx' : 'catalog.json',
    contentType: workbook ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/json; charset=utf-8',
  };
}

export async function saveCatalogRevision(report, candidate, workbook) {
  const catalogSha256 = digest(candidate);
  const id = reviewId(report, catalogSha256);
  if (digest(workbook) !== report.workbookSha256) throw new CatalogRevisionError(409, 'Книга изменилась после сверки. Запустите сверку повторно.');
  await writeOnce(join(root, 'files', `${report.workbookSha256}.xlsx`), workbook);
  await writeOnce(join(root, 'files', `${catalogSha256}.json`), candidate);
  await writeOnce(join(root, 'drafts', `${id}.json`), JSON.stringify({ id, createdAt: new Date().toISOString(), catalogSha256, report }));
  return readCatalogRevision(id);
}
