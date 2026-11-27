const sections = new Set(['package', 'route', 'product', 'sizes', 'setup', 'control', 'documents']);

export function archiveHash({ id, variantKey } = {}) {
  const params = new URLSearchParams();
  if (variantKey) params.set('variant', variantKey);
  if (id) params.set('id', id);
  return params.size ? `#archive?${params}` : '#archive';
}

export function readWorkbenchLocation(hash) {
  if (hash === '#checklist') return { showChecklist: true };
  const query = hash.startsWith('#workplace?') ? hash.slice('#workplace?'.length) : '';
  const params = new URLSearchParams(query);
  const step = Number(params.get('step'));
  const section = params.get('section');
  return {
    showChecklist: false,
    variantKey: params.get('variant') || null,
    step: Number.isSafeInteger(step) && step > 0 ? step : null,
    ...(params.get('row') && { row: params.get('row') }),
    section: sections.has(section) ? section : (section || params.has('row') || params.has('step') ? 'route' : 'package'),
  };
}

export function workbenchHash({ variantKey, step, section, row }) {
  const params = new URLSearchParams();
  if (variantKey) params.set('variant', variantKey);
  if (row) params.set('row', row);
  if (step) params.set('step', step);
  if (section) params.set('section', section);
  return params.size ? `#workplace?${params}` : '#workplace';
}
