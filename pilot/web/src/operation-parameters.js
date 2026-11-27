export function parameterKey(row) {
  return row.key ?? (/^[A-Z]+[1-9]\d*$/u.test(row.cell) && !row.label.startsWith('Припуск по диаметру')
    ? row.cell : row.applicabilityKey);
}

export function operationParameters(operation) {
  const checks = [...operation.checks];
  if (!checks.some(row => /\bRa\b/iu.test(row.label))) checks.push({ label: 'Микрорельеф · Ra', key: 'extra:ra' });
  if (!checks.some(row => /сферич/iu.test(row.label))) checks.push({ label: 'Отклонение от сферичности', key: 'extra:sphericity' });
  return [{ label: 'Диаметр после операции', cell: operation.sourceCell, value: operation.diameterMm, unit: 'мм' },
    ...(operation.catalogMachine ? [{ label: 'Оборудование группы по книге', key: 'group:formingMachine', cell: operation.catalogMachine.cell,
      value: operation.catalogMachine.name }] : []), ...operation.settings, ...checks];
}

export function workingDiameter(operation) {
  return operation.working?.[operation.sourceCell]?.value ?? operation.diameterMm;
}

export function workingAllowance(row, operations, calculated) {
  const cells = /^Припуск по диаметру \(([A-Z]+\d+) → ([A-Z]+\d+)\)$/u.exec(row.label);
  if (!cells || (!calculated[cells[1]] && !calculated[cells[2]])) return undefined;
  const diameter = cell => calculated[cell]?.value ?? operations.find(op => op.sourceCell === cell)?.diameterMm;
  const before = diameter(cells[1]), after = diameter(cells[2]);
  if (before == null || after == null) return undefined;
  return { value: String(Number((Number(before) - Number(after)).toFixed(12))), origin: 'formula' };
}
