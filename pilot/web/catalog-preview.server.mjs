import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { catalogRevisionFile, CatalogRevisionError, readCatalogRevision, reviewId, saveCatalogRevision } from './catalog-revisions.server.mjs';
import { digest } from './snapshot-storage.server.mjs';
import { compareCatalogSketches } from './sketch-comparison.server.mjs';

const run = promisify(execFile);
const pilot = fileURLToPath(new URL('../', import.meta.url));
const fileLimit = 8 * 1024 * 1024;
let active = false;

async function runReport(command, args) {
  const { stdout } = await run(command, args, {
    cwd: pilot, encoding: 'utf8', windowsHide: true, timeout: 50_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  return JSON.parse(stdout.replace(/^\uFEFF/u, ''));
}

export function inspectWorkbookCell(path, cell) {
  return runReport('python', [join(pilot, 'build-catalog.py'), '--workbook', path, '--cell', cell]);
}

export function replayWorkbookVariant(path, key, changes) {
  const args = [join(pilot, 'build-catalog.py'), '--workbook', path, '--replay-variant', key];
  if (changes) args.push('--changes', JSON.stringify(changes));
  return runReport('python', args);
}

async function readFileBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= fileLimit) chunks.push(chunk);
  }
  if (size > fileLimit) return null;
  return Buffer.concat(chunks);
}

export async function previewCatalog(request, query, save = false) {
  const fail = (status, error) => ({ status, payload: { error } });
  const contentType = request.headers['content-type'];
  if (contentType !== 'application/octet-stream') return fail(415, 'Выберите файл XLSX или JSON.');
  const useProjectCatalog = query.get('source') === 'project';
  const selectedRevision = query.get('revision');
  const name = query.get('name') ?? '';
  const type = name.match(/^[^\\/:*?"<>|\u0000-\u001f]{1,180}\.(xlsx|json)$/iu)?.[1].toLowerCase();
  if (!useProjectCatalog && !type && !selectedRevision) return fail(400, 'Выберите расчётную книгу XLSX или выгрузку каталога JSON.');
  if (save && !/^[a-f0-9]{64}$/u.test(query.get('review') ?? '')) return fail(400, 'Сначала выполните сверку выбранного файла.');
  if (active) return fail(429, 'Другая сверка уже выполняется. Повторите через несколько секунд.');
  if (Number(request.headers['content-length']) > fileLimit) return fail(413, 'Максимальный размер файла для сверки — 8 МБ.');

  active = true;
  let directory;
  let workbookPath;
  let candidatePath;
  try {
    directory = await mkdtemp(join(tmpdir(), 'shzpi-catalog-'));
    candidatePath = join(directory, 'catalog.json');
    const args = ['-NoProfile', '-NonInteractive', '-File', join(pilot, 'import-catalog.ps1'), '-Preview', '-BrowserReport'];
    let normalizedNominals;
    if (selectedRevision) {
      request.resume();
      const saved = await readCatalogRevision(selectedRevision);
      const [candidate, workbook] = await Promise.all([catalogRevisionFile(saved, 'catalog'), catalogRevisionFile(saved, 'workbook')]);
      workbookPath = join(directory, 'workbook.xlsx');
      await Promise.all([writeFile(candidatePath, candidate.bytes), writeFile(workbookPath, workbook.bytes)]);
      normalizedNominals = saved.report.normalizedNominals;
    } else if (useProjectCatalog) {
      request.resume();
      await writeFile(candidatePath, await readFile(join(pilot, 'catalog-data.json')));
    } else {
      const bytes = await readFileBody(request);
      if (!bytes) return fail(413, 'Максимальный размер файла для сверки — 8 МБ.');
      if (!bytes.length) return fail(400, 'Выбранный файл пуст.');
      if (type === 'xlsx') {
        workbookPath = join(directory, 'workbook.xlsx');
        await writeFile(workbookPath, bytes);
        const extraction = await runReport('python', [join(pilot, 'build-catalog.py'), '--report',
          '--workbook', workbookPath, '--output', candidatePath, `--source-name=${name}`]);
        if (extraction.error) return fail(422, extraction.error);
        normalizedNominals = extraction.normalizedNominals;
      } else {
        await writeFile(candidatePath, bytes);
      }
    }
    args.push('-CatalogPath', candidatePath);
    if (workbookPath) args.push('-PreviewWorkbookPath', workbookPath);
    const comparison = await runReport('pwsh', args);
    if (comparison.error) return fail(comparison.unavailable ? 503 : comparison.error.includes('изменились во время чтения') ? 409 : 422, comparison.error);
    const report = normalizedNominals ? { ...comparison, normalizedNominals } : comparison;
    report.workbookSha256 = report.workbookSha256.toLowerCase();
    const candidate = await readFile(candidatePath);
    const index = JSON.parse(await readFile(join(pilot, 'pdf-index.json'), 'utf8'));
    const pdf = await readFile(join(pilot, '..', 'Весь копмлект в пдф.pdf'));
    if (digest(pdf) !== index.sourceSha256) return fail(409, 'Комплект PDF изменился. Для сверки размеров нужен индекс этой редакции карт.');
    report.sketchComparison = compareCatalogSketches(JSON.parse(candidate.toString('utf8').replace(/^\uFEFF/u, '')), index);
    const review = reviewId(report, digest(candidate));
    if (!save) return { status: 200, payload: { ...report, review } };
    if (query.get('review') !== review) return fail(409, 'Файл или каталог Grist изменился. Выполните сверку снова перед сохранением.');
    if (!workbookPath) {
      const project = await realpath(join(pilot, '..'));
      const resolved = await realpath(join(project, report.workbook));
      if (dirname(resolved) !== project) return fail(409, 'Книга для этой выгрузки находится вне папки проекта.');
      workbookPath = resolved;
    }
    return { status: 200, payload: { revision: await saveCatalogRevision(report, candidate, await readFile(workbookPath)) } };
  } catch (error) {
    if (error instanceof CatalogRevisionError) return fail(error.status, error.message);
    console.error('Сверка каталога:', error.code ?? error.name);
    return fail(503, 'Сверка недоступна. Проверьте запуск Grist и повторите попытку.');
  } finally {
    try {
      const temporaryWorkbook = directory && join(directory, 'workbook.xlsx');
      for (const file of [candidatePath, temporaryWorkbook].filter(Boolean)) {
        await unlink(file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      }
      if (directory) await rmdir(directory);
    } catch (error) {
      console.error('Не удалось очистить временные файлы сверки:', error.code ?? error.name);
    } finally {
      active = false;
    }
  }
}
