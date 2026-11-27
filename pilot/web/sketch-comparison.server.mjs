export function sectionForVariant(index, { diameterUm, grade }) {
  return index.sections.find(({ minUm, maxUm, grades, diametersUm }) =>
    diameterUm >= minUm && diameterUm <= maxUm && grades.includes(grade)
      && (!diametersUm || diametersUm.includes(diameterUm)));
}

// Compare the base dimensions. The upper deviation stays verbatim with the card.
export function compareSketchDimension(operation, sketch) {
  const base = sketch.value.match(/^(\d+(?:[.,]\d+)?)(?:\s+\+\d+(?:[.,]\d+)?)?$/u)?.[1];
  const excel = String(operation?.diameterMm ?? '').trim().replace(',', '.');
  const comparable = base && /^\d+(?:\.\d+)?$/u.test(excel);
  if (comparable && Number(excel) === Number(base.replace(',', '.'))) return null;
  return {
    status: comparable ? 'different' : 'unverified',
    stage: sketch.name, cell: operation?.sourceCell || null, excel: excel || null,
    card: sketch.value, page: sketch.page,
  };
}

export function compareCatalogSketches(catalog, index) {
  const byVariant = new Map();
  for (const operation of catalog.operations) {
    if (!byVariant.has(operation.variantKey)) byVariant.set(operation.variantKey, []);
    byVariant.get(operation.variantKey).push(operation);
  }
  const report = { pdfSha256: index.sourceSha256, coveredVariants: 0, totalVariants: catalog.variants.length, matched: 0, issues: [] };
  for (const variant of catalog.variants) {
    const section = sectionForVariant(index, variant);
    const sketch = section?.sizeRows?.find(row => row.diameterUm === variant.diameterUm);
    if (!sketch) continue;
    report.coveredVariants++;
    const operations = byVariant.get(variant.key) ?? [];
    for (const stage of sketch.stages) {
      const candidates = operations.filter(operation => operation.stage === stage.name);
      const operation = candidates.length === 1 ? candidates[0] : null;
      const issue = compareSketchDimension(operation, stage);
      if (issue) report.issues.push({ variantKey: variant.key, step: operation?.step ?? null, ...issue });
      else report.matched++;
    }
  }
  return report;
}
