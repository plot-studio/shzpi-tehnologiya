import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { catalogRevisionFile, readCatalogRevision } from './web/catalog-revisions.server.mjs';
import { digest } from './web/snapshot-storage.server.mjs';

const run = promisify(execFile);
const pilot = fileURLToPath(new URL('./', import.meta.url));
const workbook = new URL('../Таблица расчетная с одной операцией шлифования.xlsx', import.meta.url);
const pdf = new URL('../Весь копмлект в пдф.pdf', import.meta.url);

async function main() {
  const [mode, id, ...extra] = process.argv.slice(2);
  if (!['--check', '--apply-grist'].includes(mode) || !/^[0-9a-f]{64}$/u.test(id ?? '') || extra.length) {
    throw new Error('Использование: node apply-catalog-revision.mjs --check|--apply-grist <ID черновика>');
  }
  const saved = await readCatalogRevision(id);
  const [candidate, savedWorkbook, projectJson, projectWorkbook, projectPdf] = await Promise.all([
    catalogRevisionFile(saved, 'catalog'), catalogRevisionFile(saved, 'workbook'),
    readFile(join(pilot, 'catalog-data.json')), readFile(workbook), readFile(pdf),
  ]);
  if (digest(projectJson) !== saved.catalogSha256 || digest(projectWorkbook) !== digest(savedWorkbook.bytes)) {
    throw new Error('Рабочие JSON или XLSX отличаются от черновика. Для смены источников требуется переключение всего комплекта.');
  }
  if (digest(projectPdf) !== saved.report.sketchComparison?.pdfSha256) {
    throw new Error('Для действующего PDF нужна новая сверка черновика. Сохраните редакцию с результатом сравнения карт.');
  }
  if (!/^[a-f0-9]{64}$/u.test(saved.report.baselineRevision ?? '')) throw new Error('Отсутствует базовая редакция Grist.');
  const directory = await mkdtemp(join(tmpdir(), 'balls-grist-revision-'));
  try {
    const catalogPath = join(directory, 'catalog.json');
    await writeFile(catalogPath, candidate.bytes);
    const args = ['-NoProfile', '-NonInteractive', '-File', join(pilot, 'import-catalog.ps1'),
      '-CatalogPath', catalogPath, '-ExpectedBaseline', saved.report.baselineRevision];
    if (mode === '--check') args.push('-Preview');
    const { stdout } = await run('pwsh', args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 120_000 });
    console.log(`Редакция ${id}\nКнига ${saved.report.workbook}\nSHA-256 каталога ${saved.catalogSha256}`);
    if (mode === '--check') {
      const report = JSON.parse(stdout.replace(/^\uFEFF/u, ''));
      for (const [name, rows] of [['Типоразмеры', report.variants], ['Этапы', report.operations]]) {
        console.log(`${name}: добавить ${rows.added.length}, обновить ${Object.keys(rows.changed).length}.`);
      }
    } else {
      console.log(stdout.trim());
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
});
