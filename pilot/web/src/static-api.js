// Версия для GitHub Pages: сервера нет, поэтому запросы /api/* обслуживаются в браузере.
// Каталог и исполнения читаются из выгруженных файлов data/, черновики технолога хранятся в localStorage.
import { batchOperation, draftValidationError, positiveNumber, sumBatchMinutes } from '../batch-norms.server.mjs';

const demoBatchNorm = { loadKg: '100', cycleMinutes: '30', partialMinutes: '20', setupMinutes: '5', setupBasis: 'batch', normSource: 'Демонстрационный пример' };
const draftsKey = 'shzpi-drafts';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function readDrafts() {
  try { return JSON.parse(localStorage.getItem(draftsKey) || '{}'); } catch { return {}; }
}

export function installStaticApi() {
  const native = window.fetch.bind(window);
  const file = (name) => native(new URL('data/' + name, document.baseURI));
  let cells;
  let lastVariant;

  async function variant(id) {
    const response = await file(id + '.json');
    if (!response.ok) return null;
    const data = await response.json();
    lastVariant = structuredClone(data);
    const drafts = readDrafts();
    for (const operation of data.operations) {
      if (drafts[operation.id]) operation.draft = { ...operation.draft, ...drafts[operation.id] };
    }
    return data;
  }

  function saveDraft({ operationId, draft: patch }) {
    const { applicability: changes = {}, workingValues, ...values } = patch ?? {};
    const drafts = readDrafts();
    const base = lastVariant?.operations.find(({ id }) => id === operationId)?.draft ?? {};
    const current = { ...base, ...drafts[operationId] };
    const invalid = draftValidationError(current, values);
    if (invalid) return json({ error: invalid }, 400);
    const applicability = { ...current.applicability };
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete applicability[key]; else applicability[key] = value;
    }
    const saved = { ...current, ...values, applicability };
    drafts[operationId] = saved;
    try { localStorage.setItem(draftsKey, JSON.stringify(drafts)); } catch {
      return json({ error: 'Браузер не разрешил сохранить черновик.' }, 507);
    }
    return json({ draft: saved });
  }

  async function batch({ variantId, massKg: mass, mode }) {
    const massKg = positiveNumber(mass);
    if (!massKg) return json({ error: 'Введите положительную массу партии в кг с точностью до трёх знаков.' }, 400);
    const selected = await variant(variantId);
    if (!selected) return json({ error: 'Типоразмер не найден.' }, 404);
    const demo = mode === 'demo' ? demoBatchNorm : null;
    const operations = selected.operations.map((operation) => batchOperation(Math.round(massKg * 1000), demo ? { ...operation, draft: demo } : operation));
    return json({ massKg, operations, totalMinutes: sumBatchMinutes(operations, 'machineMinutes'),
      totalSetupMinutes: sumBatchMinutes(operations, 'setupMinutes'), demo });
  }

  window.fetch = async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const at = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || at < 0) return native(input, options);
    const path = url.pathname.slice(at);
    if (path === '/api/catalog') return file('catalog.json');
    if (path === '/api/variant') {
      const data = /^\d+$/.test(url.searchParams.get('id') ?? '') && await variant(url.searchParams.get('id'));
      return data ? json(data) : json({ error: 'Типоразмер не найден.' }, 404);
    }
    if (path === '/api/source-table') {
      cells ??= await file('cells.json').then((response) => response.ok ? response.json() : {});
      return json({ cells, workbookUrl: './source/calculation.xlsx' });
    }
    if (path === '/api/source-cell') {
      cells ??= await file('cells.json').then((response) => response.ok ? response.json() : {});
      const cell = cells[url.searchParams.get('cell')];
      return cell ? json({ ...cell, workbookUrl: './source/calculation.xlsx' })
        : json({ error: 'Эта ячейка не вошла в выгрузку. Откройте расчётную книгу целиком.' }, 404);
    }
    if (path === '/api/draft' && options.method === 'PUT') return saveDraft(JSON.parse(options.body));
    if (path === '/api/batch' && options.method === 'POST') return batch(JSON.parse(options.body));
    return json({ error: 'Эта функция доступна в заводской версии программы с сервером.' }, 503);
  };
}
