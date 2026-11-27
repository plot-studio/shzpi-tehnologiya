import React, { lazy, Suspense, useEffect, useId, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Archive, ChevronDown, FileSearch, FileSpreadsheet, FileText, Link2, Search, X } from 'lucide-react';
import { MotionConfig } from 'framer-motion';
import '../vendor/amicro-tokens.css';
import { OperationWorkspace } from './operation-workspace';
import { CadFrame, CadMenu, ProductCard, VariantDocuments, CadRouteTable, CommonOperation, cadRows } from './cad-workbench';
import { EngineeringView } from './engineering-view';
import { CatalogPreview } from './catalog-preview';
import { DrawingReference, formatNominal, isStatic, requestJson, variantTitle } from './workbench-data';
import { installStaticApi } from './static-api';
import { readWorkbenchLocation, workbenchHash } from './workbench-location';
import './screen.css';
import './engineering.css';
import './cad-screen.css';
import './shzpi-theme.css';

if (isStatic) installStaticApi();

const DocumentArchive = lazy(() => import('./document-archive').then(m => ({ default: m.DocumentArchive })));
const ExcelSource = lazy(() => import('./excel-source').then(m => ({ default: m.ExcelSource })));

const gradeOrder = new Intl.Collator('ru-RU', { numeric: true });

function WorkbenchStatus({ message, error, onRetry }) {
  return (
    <section className="panel feedback" role={error ? 'alert' : 'status'}>
      <p>{message}</p>
      {onRetry && <button className="button" type="button" onClick={onRetry}>Повторить</button>}
    </section>
  );
}

function VariantPicker({ variants, selected, defaultVariant, onSelect }) {
  const diameterId = useId();
  const errorId = useId();
  const [searching, setSearching] = useState(false);
  const [nominalQuery, setNominalQuery] = useState('');
  const [nominalError, setNominalError] = useState('');
  const diameters = [...new Set(variants.map(({ diameterUm }) => diameterUm))].sort((a, b) => a - b);
  const grades = [...new Set(variants.map(({ grade }) => grade))].sort(gradeOrder.compare);
  const ready = new Set(variants.filter(({ available }) => available !== false).map(({ diameterUm }) => diameterUm));
  const pending = diameters.filter(diameter => !ready.has(diameter));
  const atDiameter = new Map(variants.filter(({ diameterUm }) => diameterUm === selected.diameterUm)
    .map(variant => [variant.grade, variant]));
  function selectDiameter(nextDiameter) {
    const matches = variants.filter(({ diameterUm }) => diameterUm === nextDiameter);
    const nextVariant = matches.find(({ grade, available }) => grade === selected.grade && available !== false)
      ?? matches.find(({ available }) => available !== false)
      ?? matches[0];
    if (nextVariant) onSelect(nextVariant.id);
  }

  function searchNominal(event) {
    event.preventDefault();
    const parts = nominalQuery.trim().match(/^[Ø⌀]?\s*(\d{1,4})(?:[,.](\d{1,3}))?\s*(?:мм)?$/iu);
    const diameterUm = parts ? Number(parts[1]) * 1000 + Number((parts[2] ?? '').padEnd(3, '0')) : null;
    if (!diameters.includes(diameterUm)) {
      setNominalError('Такого номинала в каталоге нет. Проверьте значение в миллиметрах.');
      return;
    }
    if (!ready.has(diameterUm)) {
      setNominalError('Для этого номинала комплект технологии ещё не загружен.');
      return;
    }
    setSearching(false);
    setNominalQuery('');
    setNominalError('');
    selectDiameter(diameterUm);
  }

  return (
    <div className="cad-picker">
      <div className="variant-fields">
        <div className="field">
          <label htmlFor={diameterId}>Номинальный диаметр</label>
          <div className="nominal-control">
            {searching ? (
              <form className="nominal-search" onSubmit={searchNominal}>
                <input id={diameterId} type="search" inputMode="decimal" placeholder="Например, 3,500"
                  value={nominalQuery} autoFocus aria-describedby={nominalError ? errorId : undefined}
                  onChange={(event) => { setNominalQuery(event.target.value); setNominalError(''); }} />
                <button className="text-button" type="submit" aria-label="Применить номинал" title="Применить номинал"><Search size={15} aria-hidden="true" /></button>
              </form>
            ) : (
              <select id={diameterId} value={selected.diameterUm} onChange={(event) => selectDiameter(Number(event.target.value))}>
                <optgroup label="Комплект технологии загружен">
                  {diameters.filter(diameter => ready.has(diameter)).map((diameter) => <option key={diameter} value={diameter}>{formatNominal(diameter)}</option>)}
                </optgroup>
                {pending.length > 0 && <optgroup label="Комплект ещё не загружен">
                  {pending.map((diameter) => <option key={diameter} value={diameter} disabled>{formatNominal(diameter)}</option>)}
                </optgroup>}
              </select>
            )}
            <button className="nominal-toggle" type="button"
              aria-label={searching ? 'Закрыть поиск номинала' : 'Найти номинал по числу'}
              title={searching ? 'Закрыть поиск номинала' : 'Найти номинал по числу'}
              onClick={() => { setSearching(!searching); setNominalQuery(''); setNominalError(''); }}>
              {searching ? <X size={16} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
            </button>
          </div>
          {nominalError && <p id={errorId} className="form-message error-text" role="alert">{nominalError}</p>}
        </div>
        <label className="field">
          <span>Степень точности</span>
          <select value={selected.id} onChange={(event) => onSelect(Number(event.target.value))}>
            {grades.map(grade => {
              const pair = atDiameter.get(grade);
              const needsReview = pair && (pair.groups.length !== 1 || /расхождение/iu.test(pair.status));
              const loaded = pair && pair.available !== false;
              return <option key={grade} disabled={!loaded} value={pair?.id ?? grade}>
                {grade}{!pair ? ' · нет в каталоге' : !loaded ? ' · комплект не загружен' : needsReview ? ' · сверить применимость' : ''}
              </option>;
            })}
          </select>
        </label>
      </div>
    </div>
  );
}

function VariantProperties({ activeVariant, route }) {
  return (
      <details className="variant-disclosure">
        <summary>Реквизиты техпроцесса<ChevronDown size={13} aria-hidden="true" /></summary>
        <dl className="variant-meta">
          {route?.routeName && <div><dt>Техпроцесс</dt><dd>{route.routeName}</dd></div>}
          <div id="variant-drawing" tabIndex={-1}><dt>Чертёж изделия</dt><dd><DrawingReference variant={activeVariant} /></dd></div>
          <div id="variant-revision" tabIndex={-1}><dt>Редакция техпроцесса</dt><dd>{activeVariant.revision || 'Требует сверки'}</dd></div>
          <div id="variant-source" tabIndex={-1}><dt>Источник применяемости</dt><dd>{activeVariant.source || activeVariant.status || 'Требует сверки'}</dd></div>
        </dl>
      </details>
  );
}

function ShareWorkbench({ hash }) {
  const [message, setMessage] = useState('');
  const [fallback, setFallback] = useState(false);
  const url = new URL(hash, window.location.href).href;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setFallback(false);
      setMessage('Ссылка скопирована.');
    } catch {
      setFallback(true);
      setMessage('Скопируйте ссылку из поля.');
    }
  }

  return (
    <div className="share-workbench">
      <button className="text-button" type="button" onClick={copyLink}><Link2 size={14} aria-hidden="true" />Скопировать ссылку</button>
      <span role="status">{message}</span>
      {fallback && <input className="share-url" aria-label="Ссылка на выбранный типоразмер и этап" value={url} readOnly onFocus={(event) => event.target.select()} />}
    </div>
  );
}

function VariantWorkbench({ selected, defaultVariant, catalog, view, onViewChange, visible }) {
  const [loadedRoute, setRoute] = useState(null);
  const [loadFailure, setLoadFailure] = useState(null);
  const [routeRetry, setRouteRetry] = useState(0);
  const [drafts, setDrafts] = useState({});
  const [saveFeedback, setSaveFeedback] = useState({});
  const [focusTarget, setFocusTarget] = useState(null);
  const [jumpOrigin, setJumpOrigin] = useState(null);
  const [batchMass, setBatchMass] = useState({});

  useEffect(() => {
    const abort = new AbortController();
    setLoadFailure(null);
    requestJson(`/api/variant?id=${encodeURIComponent(selected.id)}`, { signal: abort.signal }, 'Не удалось открыть маршрут.')
      .then((result) => { if (!abort.signal.aborted) setRoute(result); })
      .catch((error) => { if (!abort.signal.aborted) setLoadFailure({ id: selected.id, message: error.message }); });
    return () => abort.abort();
  }, [selected.id, routeRetry]);

  useEffect(() => {
    if (!Object.keys(drafts).length) return;
    const warnOnLeave = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnOnLeave);
    return () => window.removeEventListener('beforeunload', warnOnLeave);
  }, [drafts]);

  const route = loadedRoute?.variant.id === selected.id ? loadedRoute : null;
  const routeError = loadFailure?.id === selected.id ? loadFailure.message : '';
  const rows = cadRows(route);
  const { section, step } = view;
  const operations = route?.operations ?? [];
  const row = view.row ? rows.find(r => r.code === view.row) : step ? rows.find(r => r.op?.step === step) : undefined;
  const current = row?.op;
  const draftKey = (id) => `${selected.id}:${id}`;
  const currentKey = current ? draftKey(current.id) : null;
  const draft = drafts[currentKey] ?? current?.draft ?? {};
  const feedback = saveFeedback[currentKey];

  useEffect(() => {
    if (!focusTarget) return;
    const destination = document.getElementById(focusTarget);
    if (destination) {
      for (let parent = destination.parentElement; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      destination.focus();
      destination.scrollIntoView({ block: 'nearest' });
    }
    setFocusTarget(null);
  }, [focusTarget, section, current?.id]);

  function changeVariant(id) {
    const variant = catalog.variants.find((item) => item.id === id);
    if (!variant || (variant.id === selected.id && !view.variantKey)) return;
    setJumpOrigin(null);
    onViewChange({ variantKey: variant.key, section: 'package', step: null, row: null });
  }

  function changeSection(sectionId) {
    setJumpOrigin(null);
    if (['product', 'package'].includes(sectionId)) onViewChange({ section: sectionId, row: null, step: null });
    else if (['setup', 'control'].includes(sectionId) && !row?.op) {
      // Наладка и контроль относятся к операции: без выбора открываем первую операцию с параметрами.
      const first = rows.find(item => item.op);
      onViewChange({ section: sectionId, row: null, step: first?.op.step ?? null });
    }
    else onViewChange({ section: sectionId });
  }

  function changeRow(next) {
    setJumpOrigin(null);
    onViewChange({ row: next.op ? null : next.code, step: next.op?.step ?? null,
      section: ['package', 'product', 'sizes'].includes(section) ? 'route' : section });
  }

  function jumpToDetail({ section: destination, step: targetStep, anchor, fromBatch = false }) {
    setJumpOrigin({
      variantKey: selected.key,
      step: current?.step ?? null,
      section,
      anchor: fromBatch ? 'batch-estimate-summary' : 'release-review-summary',
      label: fromBatch ? 'К расчёту партии' : 'К проверке выпуска',
    });
    onViewChange({ section: destination, row: null, step: targetStep ?? step });
    setFocusTarget(anchor);
  }

  function returnToOrigin() {
    onViewChange({ section: jumpOrigin.section, step: jumpOrigin.step });
    setFocusTarget(jumpOrigin.anchor);
    setJumpOrigin(null);
  }

  function changeDraft(field, value) {
    setDrafts((previous) => ({ ...previous, [currentKey]: { ...draft, [field]: value } }));
    setSaveFeedback((previous) => ({ ...previous, [currentKey]: null }));
  }

  async function saveDraft(event) {
    event.preventDefault();
    if (!current || feedback?.pending || !drafts[currentKey]) return;
    const { applicability = {}, ...fields } = draft;
    const previousDecisions = current.draft.applicability ?? {};
    const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== current.draft[key]));
    if (patch.workingValues) patch.workingValues = { ...patch.workingValues, previous: current.draft.workingValues ?? null };
    const decisionChanges = {};
    for (const key of new Set([...Object.keys(applicability), ...Object.keys(previousDecisions)])) {
      const value = applicability[key];
      if (value !== previousDecisions[key]) decisionChanges[key] = value ?? null;
    }
    if (Object.keys(decisionChanges).length) patch.applicability = decisionChanges;
    setSaveFeedback((previous) => ({ ...previous, [currentKey]: { pending: true } }));
    try {
      const result = await requestJson('/api/draft', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationId: current.id, draft: patch }),
      }, 'Не удалось сохранить черновик операции.');
      setRoute((previous) => previous?.variant?.id === selected.id ? {
        ...previous,
        operations: previous.operations.map((operation) => {
          const update = result.refreshed?.find(item => item.id === operation.id);
          return { ...operation, ...(update && { working: update.working }), ...(operation.id === current.id && { draft: result.draft }) };
        }),
      } : previous);
      setDrafts((previous) => {
        const withoutSaved = { ...previous };
        delete withoutSaved[currentKey];
        return withoutSaved;
      });
      setSaveFeedback((previous) => ({ ...previous, [currentKey]: { message: 'Черновик сохранён.' } }));
    } catch (error) {
      setSaveFeedback((previous) => ({ ...previous, [currentKey]: { message: error.message, error: true } }));
    }
  }

  const picker = <VariantPicker variants={catalog.variants} selected={selected} defaultVariant={defaultVariant} onSelect={changeVariant}/>;
  const showProduct = section === 'product' || section === 'package';

  return (
    <CadFrame variant={selected} variants={catalog.variants} route={route} rows={rows} row={row} section={section}
      picker={picker} documents={catalog.documents} onSelect={changeVariant}
      properties={<VariantProperties activeVariant={route?.variant ?? selected} route={route}/>}
      onSection={changeSection} onRow={changeRow}
      status={<footer className="workbench-status"><span>{isStatic ? 'Демонстрационная версия · черновики хранятся в этом браузере' : 'Рабочая редакция'}</span><span>Шарик {variantTitle(selected)}</span>
        {row && <span>{row.code} · {row.name}</span>}<ShareWorkbench hash={workbenchHash({ ...view, variantKey: selected.key })}/></footer>}>
      {showProduct && <ProductCard variant={selected} route={route} onOpen={() => changeSection('route')}/>}
      {!route && <WorkbenchStatus message={routeError || `Открываем маршрут ${variantTitle(selected)}…`}
        error={Boolean(routeError)} onRetry={routeError ? () => setRouteRetry(n => n + 1) : undefined}/>}
      {route && <>
        {step && current?.step !== step && <p role="alert">Этап {step} отсутствует у выбранного типоразмера.</p>}
        {view.row && !rows.some(r => r.code === view.row) && <p role="alert">Операция {view.row} отсутствует в маршруте.</p>}
        {showProduct && <VariantDocuments key={selected.id} route={route} workbook={catalog.documents.xlsx}/>}
        {showProduct && <details className="cad-common"><summary>Объёмный вид и размерная схема</summary>
          <EngineeringView variant={selected} route={route}/></details>}
        {['sizes', 'route'].includes(section) && <CadRouteTable route={route} variant={selected} rows={rows} row={row} onRow={changeRow} sizes={section === 'sizes'}/>}
        {row && !row.op && ['route','setup','control'].includes(section) && <CommonOperation row={row} variant={route.variant} section={section}/>}
        {!row && rows.length > 0 && ['route','setup','control'].includes(section) &&
          <p className="cad-common">Выберите операцию в дереве маршрута.</p>}
        {!['package','product','sizes'].includes(section) && (row?.op || section === 'documents' || !rows.length) && <OperationWorkspace
            route={route}
            variant={route.variant}
            operation={row?.op}
            operations={operations}
            documents={catalog.documents}
            section={section}
            draft={draft}
            onDraftChange={changeDraft}
            onDraftSave={saveDraft}
            isDirty={Boolean(drafts[currentKey])}
            hasDirtyDrafts={operations.some(({ id }) => Boolean(drafts[draftKey(id)]))}
            saveFeedback={feedback}
            onJump={jumpToDetail}
            returnAction={jumpOrigin?.variantKey === selected.key ? { label: jumpOrigin.label, onClick: returnToOrigin } : null}
            batchMass={batchMass[route.variant.id] ?? ''}
            onBatchMassChange={(value) => setBatchMass((previous) => ({ ...previous, [route.variant.id]: value }))}
            visible={visible && Boolean(route)}
          />}
      </>}
    </CadFrame>
  );
}

function archiveSearch(hash) {
  return hash === '#archive' || hash.startsWith('#archive?') ? hash.slice('#archive'.length) : null;
}

function pdfLocation(hash) {
  return /^#pdf\?page=([1-9]\d*)$/.exec(hash)?.[1] ?? null;
}

function excelSearch(hash) {
  return hash.startsWith('#excel?') ? hash.slice('#excel?'.length) : null;
}

function importSearch(hash) {
  return hash === '#import' || hash.startsWith('#import?') ? hash.slice('#import'.length) : null;
}

function App() {
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [defaultVariant, setDefaultVariant] = useState(null);
  const [importQuery, setImportQuery] = useState(() => importSearch(window.location.hash));
  const showImport = importQuery !== null;
  const [archiveQuery, setArchiveQuery] = useState(() => archiveSearch(window.location.hash));
  const [excelQuery, setExcelQuery] = useState(() => excelSearch(window.location.hash));
  const [excelBack, setExcelBack] = useState(null);
  const [pdfPage, setPdfPage] = useState(() => pdfLocation(location.hash));
  const otherPage = pdfPage !== null || showImport || archiveQuery !== null || excelQuery !== null;
  const [view, setView] = useState(() => readWorkbenchLocation(window.location.hash === '#checklist' ? '' : window.location.hash));

  useEffect(() => {
    function showRequestedView(event) {
      const request = readWorkbenchLocation(window.location.hash);
      const importing = importSearch(window.location.hash);
      const archive = archiveSearch(window.location.hash);
      const excel = excelSearch(window.location.hash);
      setImportQuery(importing);
      setArchiveQuery(archive);
      setExcelQuery(excel);
      const pdf = pdfLocation(window.location.hash);
      setPdfPage(pdf);
      if (excel !== null) {
        const previousHash = new URL(event.oldURL).hash;
        setExcelBack(archiveSearch(previousHash) !== null ? previousHash : null);
      }
      if (!request.showChecklist && importing === null && archive === null && excel === null && pdf === null) setView(request);
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', showRequestedView);
    return () => window.removeEventListener('hashchange', showRequestedView);
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setCatalogError('');
    requestJson('/api/catalog', { signal: abort.signal }, 'Не удалось открыть каталог.')
      .then((result) => {
        if (abort.signal.aborted) return;
        const pilot = result.variants.find(({ diameterUm, grade, available }) => diameterUm === 3500 && grade === 'G5' && available !== false)
          ?? result.variants.find(({ available }) => available !== false) ?? result.variants[0];
        setCatalog(result);
        setDefaultVariant(pilot);
      })
      .catch((error) => { if (!abort.signal.aborted) setCatalogError(error.message); });
    return () => abort.abort();
  }, [catalogRetry]);

  const selected = view.variantKey ? catalog?.variants.find(({ key }) => key === view.variantKey) : defaultVariant;
  const workingVariant = selected ?? defaultVariant;

  function changeView(update) {
    const next = { ...view, variantKey: selected?.key, ...update };
    window.history.replaceState(window.history.state, '', workbenchHash(next));
    setView(next);
  }

  function openCardPage(event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest('a[href]');
    if (!link || link.hasAttribute('download') || !catalog?.documents.pdf) return;
    const url = new URL(link.href);
    const pdf = new URL(catalog.documents.pdf, location.href);
    const page = /^#page=([1-9]\d*)$/.exec(url.hash)?.[1];
    if (!page || url.origin !== pdf.origin || url.pathname !== pdf.pathname || url.search) return;
    event.preventDefault();
    location.hash = '#pdf?page=' + page;
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="shell engineering-shell" onClick={openCardPage}>
        <CadMenu workplace={workbenchHash(view)} active={showImport ? 'import' : archiveQuery !== null ? 'archive' : excelQuery !== null ? 'excel' : pdfPage ? 'pdf' : 'work'}
          grist={catalog?.gristUrl} documents={catalog?.documents} pages={[
            ...(isStatic ? [] : [
              {id:'archive', menu:true, href:archiveQuery !== null ? '#archive' + archiveQuery : '#archive', label:'Архив', icon:Archive},
              {id:'import', menu:true, href:showImport ? '#import' + importQuery : '#import', label:'Сверка импорта', icon:FileSearch}]),
            ...(pdfPage ? [{id:'pdf', href:'#pdf?page=' + pdfPage, label:'Комплект технологии · с. ' + pdfPage, icon:FileText}] : []),
            ...(excelQuery !== null ? [{id:'excel', href:'#excel?' + excelQuery, label:'Расчётная книга · ячейка', icon:FileSpreadsheet}] : []),
          ]}/>
        <main className={otherPage ? 'cad-secondary' : ''}>
          {excelQuery !== null && excelBack && <a className="button" href={excelBack}>К архивным формам</a>}
          <div hidden={otherPage}>
            {catalogError && <WorkbenchStatus message={catalogError} error onRetry={() => setCatalogRetry((retry) => retry + 1)} />}
            {!catalog && !catalogError && <WorkbenchStatus message="Открываем каталог…" />}
            {catalog && !selected && (view.variantKey
              ? <div className="panel feedback" role="alert">
                <p>Типоразмер из ссылки отсутствует в каталоге.</p>
                <a className="button" href="#workplace">Открыть подбор</a>
              </div>
              : <WorkbenchStatus message="В каталоге пока нет типоразмеров." />)}
            {workingVariant && (
              <div hidden={!selected}>
                <VariantWorkbench selected={workingVariant} defaultVariant={defaultVariant} catalog={catalog} view={view}
                  onViewChange={changeView} visible={Boolean(selected) && !otherPage} />
              </div>
            )}
          </div>
          {pdfPage && <section className="cad-pdf"><header className="cad-title"><h1>Комплект технологической документации · страница {pdfPage}</h1>
            <a href={catalog?.documents.pdf + '#page=' + pdfPage} onClick={e => e.stopPropagation()} target="_blank" rel="noreferrer">Открыть PDF отдельно</a></header>
            {catalog && <iframe key={pdfPage} title={'Заводской комплект, страница ' + pdfPage} src={catalog.documents.pdf + '#page=' + pdfPage}/>}</section>}
          <Suspense fallback={<WorkbenchStatus message="Открываем документ…"/>}>
          <div hidden={!showImport}><CatalogPreview active={showImport} revisionId={new URLSearchParams(importQuery ?? '').get('revision')} /></div>
          {archiveQuery !== null && <DocumentArchive key={archiveQuery} search={archiveQuery} />}
          {excelQuery !== null && <ExcelSource key={excelQuery} query={excelQuery} />}
          </Suspense>
        </main>
      </div>
    </MotionConfig>
  );
}

createRoot(document.getElementById('root')).render(<App />);
