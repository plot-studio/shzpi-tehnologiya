import { applicabilityFieldKey, conditionRanges, normFields } from './src/draft-fields.js';

function decimal(value, allowZero = false) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,3})?$/u.test(text)) return null;
  const number = Number(text);
  return (number > 0 || allowZero) && Number.isSafeInteger(Math.round(number * 1000)) ? number : null;
}

export const positiveNumber = (value) => decimal(value);

export function draftValidationError(current, changes) {
  const changed = (key) => Object.hasOwn(changes, key) && changes[key] !== current[key];
  const next = { ...current, ...changes };
  for (const field of normFields) {
    if (!changed(field.name) || !next[field.name].trim()) continue;
    const value = next[field.name];
    if (field.decimal && decimal(value, field.name === 'setupMinutes') === null) {
      return `Проверьте «${field.label}». Требуется ${field.name === 'setupMinutes' ? 'неотрицательное' : 'положительное'} число с точностью до трёх знаков.`;
    }
    if (field.choices && !field.choices.some(([id]) => id === value)) return `Выберите значение поля «${field.label}».`;
  }
  for (const { name, label, min = -Infinity, max = Infinity } of conditionRanges) {
    const low = name + 'Min', high = name + 'Max';
    if (!changed(low) && !changed(high)) continue;
    const bounds = [low, high].map((key) => {
      const text = String(next[key] ?? '').trim().replace(',', '.').replace('−', '-');
      if (!text) return null;
      return /^[+-]?\d+(?:\.\d+)?$/u.test(text) ? Number(text) : NaN;
    });
    if (bounds.some((n) => n !== null && (!Number.isFinite(n) || n < min || n > max))) return `Проверьте числовые границы «${label}».`;
    if (bounds.every((n) => n !== null) && bounds[0] > bounds[1]) return `Для «${label}» нижняя граница превышает верхнюю.`;
  }
  return '';
}

const checkedMinutes = (thousandths) => Number.isSafeInteger(thousandths) ? thousandths / 1000 : null;

function setupEstimate(draft, hasSource, loads) {
  const minutes = decimal(draft.setupMinutes, true);
  const { setupBasis } = draft;
  if (!hasSource) return { setupMinutes: null, setupReason: 'Требуется источник нормы.' };
  if (!setupBasis && minutes === null) return { setupMinutes: null, setupReason: 'Отдельная норма не указана.' };
  if (setupBasis !== 'batch' && setupBasis !== 'load') return { setupMinutes: null, setupReason: 'Выберите базу нормы наладки.' };
  if (minutes === null) return { setupMinutes: null, setupReason: 'Укажите нормативное время одной наладки.' };
  if (setupBasis === 'load' && loads === null) return { setupMinutes: null, setupReason: 'Требуется число загрузок.' };
  const setupMinutes = checkedMinutes(Math.round(minutes * 1000) * (setupBasis === 'batch' ? 1 : loads));
  return { setupMinutes, setupReason: setupMinutes === null ? 'Результат слишком велик.' : '' };
}

export function batchOperation(massGrams, { step, stage, draft }) {
  const loadKg = positiveNumber(draft.loadKg);
  const hasSource = Boolean(draft.normSource?.trim());
  const result = { step, stage, loadKg, loads: null, machineMinutes: null, setupMinutes: null, setupBasis: draft.setupBasis || null,
    setupReason: '', reason: '', missingNorms: [] };
  if (draft.normMachine?.trim() && (draft.normMachine.trim() !== draft.machine?.trim() || draft.applicability?.[applicabilityFieldKey('machine')])) {
    return { ...result, loadKg: null, missingNorms: ['normMachine'], reason: 'Оборудование этапа должно совпадать с указанным в нормативе.' };
  }
  const missing = [['normSource', 'источник нормы', hasSource], ['loadKg', 'масса полной загрузки', loadKg]].filter(([, , value]) => !value);
  if (missing.length) return { ...result, ...setupEstimate(draft, hasSource, null), missingNorms: missing.map(([key]) => key),
    reason: `Не хватает данных: ${missing.map(([, label]) => label).join(', ')}.` };
  const loadGrams = Math.round(loadKg * 1000);
  const full = Math.floor(massGrams / loadGrams);
  const hasRemainder = massGrams % loadGrams !== 0;
  const loads = full + Number(hasRemainder);
  const withSetup = { ...result, loads, ...setupEstimate(draft, hasSource, loads) };
  const cycle = positiveNumber(draft.cycleMinutes), partial = positiveNumber(draft.partialMinutes);
  const missingTimes = [];
  if (full && !cycle) missingTimes.push(['cycleMinutes', 'полной загрузки']);
  if (hasRemainder && !partial) missingTimes.push(['partialMinutes', 'неполной загрузки']);
  if (missingTimes.length) return { ...withSetup, missingNorms: missingTimes.map(([key]) => key),
    reason: `Нужно нормативное время ${missingTimes.map(([, label]) => label).join(' и ')}.` };
  const machineMinutes = checkedMinutes(full * Math.round((cycle || 0) * 1000) + (hasRemainder ? Math.round(partial * 1000) : 0));
  return { ...withSetup, machineMinutes, reason: machineMinutes === null ? 'Результат слишком велик.' : '' };
}

export function sumBatchMinutes(operations, field) {
  if (!operations.length || operations.some((row) => row[field] == null)) return null;
  return checkedMinutes(operations.reduce((sum, row) => sum + Math.round(row[field] * 1000), 0));
}
