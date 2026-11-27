import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { digest, writeOnce } from './snapshot-storage.server.mjs';

const isHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const isKey = (value) => typeof value === 'string' && /^[1-9]\d*-G[1-9]\d*$/u.test(value);
const isLabel = (value) => typeof value === 'string' && value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
const bindingId = ({ key, designation, revision }) => digest(JSON.stringify([key, designation, revision]));
const sourceUrl = (hash) => `/source/archive/${hash}.pdf`;

export async function registerDrawing(root, catalog, { key, designation, revision, file, expectedSha256 }) {
  if (!isKey(key) || !catalog.variants.some((v) => v.key === key && `${v.diameterUm}-${v.grade}` === key)) {
    throw new Error('Пара диаметра и степени точности отсутствует в каталоге.');
  }
  if (!isLabel(designation) || !isLabel(revision)) throw new Error('Нужны обозначение чертежа и редакция.');
  const bytes = await readFile(file);
  if (!/^%PDF-\d\.\d/u.test(bytes.subarray(0, 8).toString('ascii')) || !bytes.subarray(-1024).includes('%%EOF')) {
    throw new Error('Отсутствует заголовок или завершающий маркер PDF.');
  }
  const sha256 = digest(bytes);
  if (expectedSha256 != null && sha256 !== expectedSha256.toLowerCase()) throw new Error('SHA-256 исходного PDF не совпала.');
  const record = { key, designation: designation.trim(), revision: revision.trim(), sha256 };
  const id = bindingId(record);
  const directory = join(root, 'drawings');
  const source = join(root, 'sources', `${sha256}.pdf`);
  const binding = join(directory, 'revisions', `${id}.json`);
  await writeOnce(source, bytes);
  if (digest(await readFile(source)) !== sha256) throw new Error('Сохранённая копия PDF повреждена.');
  const contents = JSON.stringify(record);
  await writeOnce(binding, contents);
  if (await readFile(binding, 'utf8') !== contents) throw new Error('Под этим обозначением и редакцией уже зарегистрирован другой файл для выбранной пары.');
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify({ id, sha256: digest(contents) }), { flag: 'wx', flush: true });
    await rename(temporary, join(directory, `${key}.current`));
  } finally {
    await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
  return record;
}

export async function readDrawing(root, variant) {
  const key = variant.key;
  if (!isKey(key) || key !== `${variant.diameterUm}-${variant.grade}`) return {};
  const directory = join(root, 'drawings');
  try {
    const current = await readFile(join(directory, `${key}.current`), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (current === null) return {};
    const { id, sha256 } = JSON.parse(current);
    if (!isHash(id) || !isHash(sha256)) throw new Error('binding');
    const contents = await readFile(join(directory, 'revisions', `${id}.json`), 'utf8');
    if (digest(contents) !== sha256) throw new Error('metadata');
    const record = JSON.parse(contents);
    if (!record || record.key !== key || !isLabel(record.designation) || !isLabel(record.revision) ||
        !isHash(record.sha256) || bindingId(record) !== id) throw new Error('metadata');
    const bytes = await readFile(join(root, 'sources', `${record.sha256}.pdf`));
    if (digest(bytes) !== record.sha256) throw new Error('digest');
    return {
      drawing: record.designation, drawingRevision: record.revision,
      drawingSha256: record.sha256, drawingUrl: sourceUrl(record.sha256),
    };
  } catch {
    return { drawingIssue: 'Не удалось проверить регистрацию или файл чертежа этой пары. Требуется сверка.' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length < 4 || args.length > 5 || args.includes('--help')) {
    console.log('node drawing-registry.server.mjs <пара> "<обозначение>" "<редакция>" "<файл.pdf>" [SHA-256]\nПара указывается ключом каталога, например 3500-G5. Повторный вызов для пары выбирает указанную редакцию. Предыдущие PDF сохраняются.');
    if (!args.includes('--help')) process.exitCode = 1;
  } else {
    try {
      const [key, designation, revision, file, expectedSha256] = args;
      const catalog = JSON.parse(await readFile(new URL('../catalog-data.json', import.meta.url), 'utf8'));
      const root = fileURLToPath(new URL('../document-archive/', import.meta.url));
      const result = await registerDrawing(root, catalog, { key, designation, revision, file, expectedSha256 });
      console.log(`Зарегистрирован чертёж ${result.designation}, ред. ${result.revision} для ${key}. SHA-256 ${result.sha256}`);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
