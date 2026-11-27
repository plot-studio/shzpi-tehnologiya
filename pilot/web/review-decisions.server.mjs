import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ArchiveError } from './document-archive.server.mjs';
import { digest, writeOnce } from './snapshot-storage.server.mjs';

// Only server-generated issue links can be recorded. Each link opens the bytes
// used for that review, including when the working PDF or workbook is replaced.
export function decisionEvidence(variantKey, issues, sourceInputs) {
  return issues.filter(({ decisionKey }) => decisionKey).map(({ decisionKey, label, detail, links, sharedOperation }) => {
    const sources = new Map();
    const references = links.map(({ label, url }) => {
      const cell = url.match(/^#excel\?cell=([A-Z]+[1-9]\d*)$/u)?.[1];
      const [path, fragment] = url.split('#');
      const source = sourceInputs.find((item) => cell ? item.type === 'xlsx' : item.originalUrl === path);
      if (!source || !/^[a-f0-9]{64}$/u.test(source.expectedSha256)) {
        throw new ArchiveError(409, 'У источника расхождения отсутствует проверенная редакция.');
      }
      const { type, expectedSha256: sha256 } = source;
      sources.set(type, { type, sha256, label: source.label });
      const archived = `/source/archive/${sha256}.${type}`;
      return { label, url: cell ? `#excel?cell=${cell}&workbook=${sha256}` : archived + (fragment ? `#${fragment}` : '') };
    });
    if (!references.length) throw new ArchiveError(409, 'Для расхождения отсутствует привязка к источнику.');
    const evidence = { variantKey, decisionKey, label, detail, references, sources: [...sources.values()] };
    const issue = { ...evidence, version: digest(JSON.stringify(evidence)) };
    if (sharedOperation) {
      issue.sharedOperation = { ...sharedOperation, version: digest(JSON.stringify([sharedOperation, decisionKey, references, evidence.sources])) };
    }
    return issue;
  });
}

function decisionText(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new ArchiveError(400, `Проверьте поле «${label}».`);
  return value.trim();
}

export function reviewDecisions(root, archive) {
  const folder = (key) => join(root, digest(key));
  const sharedFolder = join(root, 'shared-operations');
  async function read(directory, id, key) {
    const stored = JSON.parse(await readFile(join(directory, `${id}.json`), 'utf8'));
    const { id: storedId, createdAt, checksum, ...contents } = stored;
    const validScope = key ? contents.evidence.variantKey === key && !contents.scope : Boolean(contents.scope?.version);
    if (storedId !== id || !validScope || digest(JSON.stringify(contents)) !== id
      || digest(JSON.stringify([id, createdAt])) !== checksum) {
      throw new ArchiveError(409, 'Контрольная сумма записи журнала решений не совпала.');
    }
    return stored;
  }

  async function entries(directory, key) {
    const files = await readdir(directory).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return Promise.all(files.filter((file) => /^[a-f0-9]{64}\.json$/u.test(file)).map((file) => read(directory, file.slice(0, -5), key)));
  }
  return {
    async list(key, issues = []) {
      const versions = new Set(issues.map(issue => issue.sharedOperation?.version).filter(Boolean));
      const [local, shared] = await Promise.all([entries(folder(key), key), entries(sharedFolder)]);
      const applicable = shared.filter(item => item.evidence.variantKey === key || versions.has(item.scope.version));
      return [...local, ...applicable].sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
    },
    async save(currentIssues, sourceInputs, input) {
      const issue = currentIssues.find(({ version }) => version === input.version);
      if (!issue) throw new ArchiveError(409, 'Расхождение или редакция источника изменились. Обновите журнал и сверьте данные.');
      const { sharedOperation, ...evidence } = issue;
      const scope = input.scope ?? 'variant';
      if (!['variant', 'operation'].includes(scope) || (scope === 'operation' && !sharedOperation)) {
        throw new ArchiveError(400, 'Общая операция не подтверждена источниками этого расхождения.');
      }
      const contents = {
        evidence,
        ...(scope === 'operation' && { scope: sharedOperation }),
        author: decisionText(input.author, 120, 'Имя автора'),
        proposal: decisionText(input.proposal, 2000, 'Предлагаемое решение'),
        reason: decisionText(input.reason, 2000, 'Обоснование'),
      };
      await archive.saveSources(sourceInputs.filter(({ type }) => evidence.sources.some((source) => source.type === type)));
      const id = digest(JSON.stringify(contents));
      const createdAt = new Date().toISOString();
      const checksum = digest(JSON.stringify([id, createdAt]));
      const directory = contents.scope ? sharedFolder : folder(evidence.variantKey);
      await writeOnce(join(directory, `${id}.json`), JSON.stringify({ ...contents, id, createdAt, checksum }));
      return read(directory, id, contents.scope ? undefined : evidence.variantKey);
    },
  };
}
