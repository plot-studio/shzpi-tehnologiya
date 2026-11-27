import React, { useState } from 'react';
import { ArrowLeft, Calculator, ChevronDown, ClipboardCheck, FileText, ListOrdered, SlidersHorizontal } from 'lucide-react';
import { DocumentWorkspace } from './workbench-documents';
import { operationParameters, parameterKey } from './operation-parameters';
import { applicabilityFieldKey, conditionFields, controlFields, normFields, setupFields } from './draft-fields';
import {
  ApplicabilityNote, DraftValue, formatValue, OperationSourceChain, QualityGroups, requestJson, RouteMap, SourceLinks, SourceReference, SourceTable,
} from './workbench-data';

const sections = [
  { id: 'route', label: 'Маршрут', icon: ListOrdered },
  { id: 'setup', label: 'Наладка', icon: SlidersHorizontal },
  { id: 'control', label: 'Контроль', icon: ClipboardCheck },
  { id: 'documents', label: 'Печатные формы', icon: FileText },
];

const numberFormatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });

function DraftFields({ fields, draft, onChange }) {
  return (
    <div className="draft-fields">
      {fields.map(({ name, label, multiline, decimal, choices, appliesTo }) => {
        if (appliesTo && draft.applicability?.[applicabilityFieldKey(appliesTo)]) return null;
        const decision = draft.applicability?.[applicabilityFieldKey(name)];
        if (decision) return (
          <div className={multiline ? 'field field-wide' : 'field'} key={name}>
            <span>{label}</span>
            <ApplicabilityNote decision={decision} />
          </div>
        );
        return (
          <label className={multiline ? 'field field-wide' : 'field'} key={name}>
            <span>{label}</span>
            {choices ? (
              <select id={`draft-${name}`} name={name} value={draft[name] ?? ''} onChange={(event) => onChange(name, event.target.value)}>
                <option value="">Не указана</option>
                {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            ) : multiline ? (
              <textarea name={name} rows={2} value={draft[name] ?? ''} onChange={(event) => onChange(name, event.target.value)} />
            ) : (
              <input id={`draft-${name}`} name={name} inputMode={decimal ? 'decimal' : undefined}
                value={draft[name] ?? ''} onChange={(event) => onChange(name, event.target.value)} />
            )}
          </label>
        );
      })}
    </div>
  );
}

function ApplicabilityFields({ decision, links, onSet, onRemove }) {
  const [document, setDocument] = useState(decision?.document ?? '');
  const [reason, setReason] = useState(decision?.reason ?? '');
  const [url, setUrl] = useState(links.some((link) => link.url === decision?.url) ? decision.url : '');
  return (
    <div className="applicability-fields">
      <label className="field">
        <span>Заводской документ и пункт</span>
        <input value={document} maxLength={240} onChange={(event) => setDocument(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
      </label>
      <label className="field">
        <span>Основание неприменимости</span>
        <textarea value={reason} rows={2} maxLength={600} onChange={(event) => setReason(event.target.value)} />
      </label>
      {links.length > 0 && (
        <label className="field">
          <span>Страница из комплекта PDF (необязательно)</span>
          <select value={url} onChange={(event) => setUrl(event.target.value)}>
            <option value="">Выбрать страницу</option>
            {links.map(({ label, url: href }) => <option key={href} value={href}>{label}</option>)}
          </select>
        </label>
      )}
      <div className="form-actions">
        <button className="button button-secondary" type="button" disabled={!document.trim() || !reason.trim()}
          onClick={() => onSet({ document: document.trim(), reason: reason.trim(), url })}>
          {decision ? 'Обновить отметку' : 'Добавить отметку'}
        </button>
        {decision && <button className="button button-secondary" type="button" onClick={onRemove}>Снять отметку</button>}
      </div>
    </div>
  );
}

function ApplicabilityEditor({ rows, fields, sourceLinks, decisions, onChange }) {
  const [selected, setSelected] = useState('');
  const sourceOptions = [...new Map(rows.map(({ label, cell, applicabilityKey }) => [
    applicabilityKey, { key: applicabilityKey, label: cell?.startsWith('PDF,') ? `${label} · ${cell}` : label },
  ])).values()];
  const fieldOptions = fields.filter(({ comment }) => !comment)
    .map(({ name, label }) => ({ key: applicabilityFieldKey(name), label }));
  const options = [...sourceOptions, ...fieldOptions];
  const count = options.filter(({ key }) => decisions[key]).length;
  const links = [...new Map(sourceLinks.map((link) => [link.url, link])).values()];
  function remove() {
    const next = { ...decisions };
    delete next[selected];
    onChange(next);
    setSelected('');
  }
  return (
    <details className="norm-fields applicability-editor">
      <summary>
        <span>Неприменимые параметры {count > 0 && <span className="pane-meta">({count})</span>}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <p className="small">Укажите основание по заводскому документу. Отметка попадёт в печатную форму после сохранения черновика операции.</p>
      <label className="field">
        <span>Параметр операции</span>
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Выбрать параметр</option>
          {[[sourceOptions, 'Из источников'], [fieldOptions, 'Поля черновика']].filter(([items]) => items.length > 0).map(([items, label]) => (
            <optgroup key={label} label={label}>
              {items.map(({ key, label: item }) => <option key={key} value={key}>{item}{decisions[key] ? ' · не применяется' : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {selected && <ApplicabilityFields key={selected} decision={decisions[selected]} links={links}
        onSet={(value) => onChange({ ...decisions, [selected]: value })} onRemove={remove} />}
    </details>
  );
}

function DraftForm({ mode, operation, routeRow, draft, onChange, onSave, isDirty, feedback }) {
  const fields = mode === 'setup' ? setupFields : controlFields;
  return (
    <form onSubmit={onSave} className="draft-form">
      <fieldset disabled={feedback?.pending}>
        <legend>{mode === 'setup' ? 'Черновик наладки' : 'Черновик контроля'}</legend>
        <p className="small">
          {mode === 'setup'
            ? 'Сохранённые поля попадут в черновик инструкции. Размеры и маршрут рассчитываются отдельно. Для оценки партии откройте «Нормы расчёта партии».'
            : 'Сохранённые прибор и метод попадут в черновик листа контроля. Требования из источников остаются в таблице.'}
        </p>
        <ApplicabilityEditor rows={mode === 'setup' ? operation.settings : operation.checks} fields={fields}
          sourceLinks={operation.sourceLinks} decisions={draft.applicability ?? {}} onChange={(value) => onChange('applicability', value)} />
        <DraftFields fields={fields} draft={draft} onChange={onChange} />
        {mode === 'setup' && routeRow?.equipment && !draft.applicability?.[applicabilityFieldKey('machine')] && (
          <button className="text-button" type="button" onClick={() => onChange('machine', routeRow.equipment)}>
            Выбрать оборудование из МК {routeRow.code} · {routeRow.equipment}
          </button>
        )}
        {mode === 'setup' && (
          <details className="norm-fields">
            <summary><span>Нормативные диапазоны условий цеха</span><ChevronDown size={16} aria-hidden="true" /></summary>
            <p className="small">Заполните границы, указанные в документе. Для точного значения укажите одинаковые границы.</p>
            <DraftFields fields={conditionFields} draft={draft} onChange={onChange} />
          </details>
        )}
        {mode === 'setup' && (
          <details className="norm-fields">
            <summary><span>Нормы расчёта партии</span><ChevronDown size={16} aria-hidden="true" /></summary>
            <p className="small">Время наладки вводят, когда норматив выделяет его отдельно. Для неполной загрузки укажите предусмотренное нормой время. Для привязки к станку укажите его обозначение из норматива.</p>
            <DraftFields fields={normFields} draft={draft} onChange={onChange} />
            {draft.machine && !draft.applicability?.[applicabilityFieldKey('machine')] && <button className="text-button" type="button"
              onClick={() => onChange('normMachine', draft.machine)}>Подставить оборудование этапа · {draft.machine}</button>}
          </details>
        )}
        <div className="form-actions">
          <button className="button" type="submit" disabled={!isDirty || feedback?.pending}>
            {feedback?.pending ? 'Сохраняем…' : 'Сохранить черновик операции'}
          </button>
          <p className={feedback?.error ? 'form-message error-text' : 'form-message'} role={feedback?.error ? 'alert' : 'status'}>
            {feedback?.message ?? (isDirty && !feedback?.pending ? 'Изменения ещё не сохранены.' : '')}
          </p>
        </div>
      </fieldset>
    </form>
  );
}

function BatchEstimate({ variantId, operations, mass, onMassChange, onJump }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function calculate(mode) {
    if (pending) return;
    const massKg = mass.trim() || (mode === 'demo' ? '123' : '');
    if (!mass.trim() && mode === 'demo') onMassChange(massKg);
    setResult(null);
    setError('');
    setPending(true);
    try {
      const estimate = await requestJson('/api/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variantId, massKg, mode }),
      }, 'Не удалось рассчитать партию.');
      setResult(estimate);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function changeMass(event) {
    onMassChange(event.target.value);
    setResult(null);
    setError('');
  }

  return (
    <details className="batch-estimate">
      <summary id="batch-estimate-summary"><span><Calculator size={17} aria-hidden="true" />Расчёт партии</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <p className="small">Расчёт охватывает этапы Excel с нормами из черновика. Для оценки всего заводского маршрута нужны проверенные нормы по его операциям.</p>
      <form className="batch-form" onSubmit={(event) => { event.preventDefault(); calculate('saved'); }}>
        <label className="field"><span>Масса партии, кг</span><input type="text" inputMode="decimal" required value={mass} onChange={changeMass} disabled={pending} /></label>
        <button className="button" type="submit" disabled={pending}>{pending ? 'Считаем…' : 'Рассчитать'}</button>
        <button className="text-button" type="button" disabled={pending} onClick={() => calculate('demo')}>Показать пример с тестовыми нормами</button>
      </form>
      {error && <p className="form-message error-text" role="alert">{error}</p>}
      {result && (
        <div className="batch-result" aria-live="polite">
          <h4>{result.demo ? 'Демонстрационный расчёт' : 'Расчёт партии'} · {numberFormatter.format(result.massKg)} кг</h4>
          {result.demo && (
            <p className="notice">
              <strong>Тестовые нормы для каждого этапа</strong>
              <span>Загрузка {result.demo.loadKg} кг, полный цикл {result.demo.cycleMinutes} мин, неполный цикл {result.demo.partialMinutes} мин. Наладка {result.demo.setupMinutes} мин один раз на партию для каждого этапа.</span>
            </p>
          )}
          {result.totalMinutes == null && <p className="small">Итог появится, когда для каждого этапа будет достаточно данных.</p>}
          <div className="table-wrap">
            <table className="data-table batch-table">
              <caption className="sr-only">Загрузка, машинное время и длительность наладки по операциям</caption>
              <thead><tr><th scope="col">Операция</th><th scope="col">Загрузка, кг</th><th scope="col">Число загрузок</th><th scope="col">Машинное время, мин</th><th scope="col">Наладка, мин</th></tr></thead>
              <tbody>
                {result.operations.map(({ step, stage, loadKg, loads, machineMinutes, setupMinutes, setupBasis, setupReason, reason, missingNorms }) => {
                  const operation = operations.find((item) => item.step === step);
                  return (
                    <tr key={step}>
                      <th scope="row">{step}. {stage}
                        {!result.demo && operation?.draft?.machine && !operation.draft.applicability?.[applicabilityFieldKey('machine')]
                          && <span className="batch-machine">{operation.draft.machine}</span>}
                        {reason && <span className="batch-reason">{reason}</span>}
                        {!result.demo && operation?.draft?.normSource && <span className="batch-machine">{operation.draft.normSource}
                          {' · '}{operation.draft.normMachine || 'привязка нормы к станку не указана'}</span>}
                        {missingNorms.length > 0 && <button className="text-button" type="button"
                          aria-label={`Открыть нормы: ${stage}`}
                          onClick={() => onJump({ section: 'setup', step, anchor: `draft-${missingNorms[0]}`, fromBatch: true })}>
                          Открыть нормы
                        </button>}
                      </th>
                      <td>{loadKg == null ? '—' : numberFormatter.format(loadKg)}</td>
                      <td>{loads ?? '—'}</td>
                      <td>{machineMinutes == null ? '—' : numberFormatter.format(machineMinutes)}</td>
                      <td>{setupMinutes == null ? setupReason || '—' : <>
                        {numberFormatter.format(setupMinutes)} <span className="batch-machine">{setupBasis === 'batch' ? 'на партию' : 'по числу загрузок'}</span>
                      </>}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><th scope="row" colSpan={3}>Итого по этапам Excel</th>
                {[result.totalMinutes, result.totalSetupMinutes].map((total, index) => <td key={index}>{total == null ? 'Нет полного расчёта' : `${numberFormatter.format(total)} мин`}</td>)}
              </tr></tfoot>
            </table>
          </div>
        </div>
      )}
    </details>
  );
}

function OperationSources({ links }) {
  return (
    <details className="operation-sources">
      <summary id="operation-sources-summary"><span>Документы операции <span className="pane-meta">({links.length})</span></span><ChevronDown size={16} aria-hidden="true" /></summary>
      <OperationSourceChain links={links} />
    </details>
  );
}

function FactoryRoute({ rows, operations, variant }) {
  const [query, setQuery] = useState('');
  const filter = query.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const matches = rows.filter(({ code, name }) => code.includes(filter) || name.toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(filter));

  return (
    <details className="route-map">
      <summary><span>Заводская маршрутная карта ({rows.length} операций)</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <label className="field route-search">
        <span>Найти операцию по коду или названию</span>
        <input type="search" placeholder="Например, 035" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {matches.length ? <RouteMap rows={matches} operations={operations} variant={variant} nested /> : <p className="small" role="status">Операции не найдены.</p>}
    </details>
  );
}

function RouteReview({ route }) {
  const applicability = route.releaseReview?.find(({ label }) => label === 'Применяемость типоразмера');
  const conflicts = route.releaseReview?.filter(({ label }) => label === 'Расхождение в комплекте') ?? [];
  const cover = route.routeLinks.find(({ url }) => url.endsWith('#page=1'));
  if (!route.routeStatus) return null;
  return (
    <details className="route-review">
      <summary id="route-review-summary"><span>{route.route.length ? 'Статус комплекта · черновик' : 'Нет комплекта для этого типоразмера'}</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <div className="group-review">
        <strong>{cover ? 'Утверждение переданной копии' : 'Доступные данные'}</strong>
        <p>{route.routeStatus}</p>
        {cover && <SourceLinks links={[{ label: 'Титульный лист · стр. 1', url: cover.url }]} />}
      </div>
      {applicability && (
        <div className="group-review">
          <strong>Расхождение в применяемости</strong>
          <p>{applicability.detail}</p>
          <SourceLinks links={applicability.links} />
        </div>
      )}
      {conflicts.length > 0 && (
        <div className="group-review">
          <strong>Расхождения в документах комплекта</strong>
          {conflicts.map(({ detail, links }) => <div key={detail}><p>{detail}</p><SourceLinks links={links} /></div>)}
        </div>
      )}
    </details>
  );
}

function OperationDocuments({ variant, route, operation }) {
  const links = operation?.sourceLinks ?? [];
  const entries = [
    ['Чертёж выбранного шарика', { url: variant.drawingUrl, label: [variant.drawing, variant.drawingRevision].filter(Boolean).join(' · ') }],
    ['Технологический процесс', { url: route.routeLinks.find(link => link.url.endsWith('#page=1'))?.url, label: route.routeName }],
    ['Маршрутная карта операции', links.find(link => link.label.startsWith('МК ·'))],
    ['Операционная карта', links.find(link => link.label.startsWith('ОК '))],
    ['Карта эскизов этого диаметра', links.find(link => link.url === route.sketchUrl)],
    ['Инструкция на операцию', links.find(link => /^ТИ /u.test(link.label) && !link.label.startsWith('ТИ наладки'))],
    ['Инструкция на наладку', links.find(link => link.label.startsWith('ТИ наладки'))],
    ...links.filter(link => link.label.startsWith('ТИ промежуточного контроля')).map(link => ['Внутриоперационный контроль · общая ТИ', link]),
  ];
  return <details className="operation-sources document-buttons" open>
    <summary id="operation-sources-summary"><strong>Регламентирующие документы</strong><ChevronDown size={16} /></summary>
    <ul>{entries.map(([name, link]) => <li key={name}>{link?.url
      ? <a href={link.url} target="_blank" rel="noreferrer"><strong>{name}</strong><span>{link.label}</span></a>
      : <span><strong>{name}</strong> · документ не привязан</span>}</li>)}</ul>
  </details>;
}

function ParameterSheet({ operation, revision, draft, onChange, onSave, isDirty, feedback }) {
  const [editing, setEditing] = useState(false);
  const values = draft.workingValues?.values ?? {};
  function change(key, text) {
    const next = { ...values };
    if (text.trim()) next[key] = text; else delete next[key];
    onChange('workingValues', { revision, values: next });
  }
  return <section className="content-block" id="operation-diameter" tabIndex={-1}>
    <h4>Режимы, операционный размер и контроль</h4>
    <button className="text-button" type="button" aria-pressed={editing} disabled={!revision}
      onClick={() => setEditing(!editing)}>{editing ? 'Закрыть ввод' : 'Изменить рабочие значения'}</button>
    <form onSubmit={onSave}><fieldset disabled={feedback?.pending} className="parameter-fields">
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Параметр</th><th>В источнике</th><th>Рабочее значение</th><th>Ед.</th><th>Источник</th></tr></thead>
        <tbody>{operationParameters(operation).map(row => {
          const key = parameterKey(row), working = operation.working?.[key];
          return <tr key={key}><th scope="row">{row.label}</th><td>{formatValue(row.value, 'Не указано')}</td>
            <td>{editing && !row.label.startsWith('Припуск по диаметру') ? <input aria-label={row.label}
              value={values[key] ?? ''} placeholder={formatValue(working?.value ?? row.value, 'Введите значение')}
              maxLength={240} onChange={event => change(key, event.target.value)} /> : formatValue(working?.value ?? row.value, 'Не указано')}
              {working && <small className="small"> · {working.origin === 'manual' ? 'введено технологом' : 'по формуле'}</small>}
            </td><td>{row.unit || row.instructionUnit || '—'}</td><td className="source-ref"><SourceReference cell={row.cell} />
              {row.instructionCell && <div>ТИ наладки · <SourceReference cell={row.instructionCell} /></div>}</td></tr>;
        })}</tbody>
      </table></div>
      {editing && <p className="small">Пустое поле возвращает значение из источника или формулы. Пересчёт выполняется при сохранении для выбранного типоразмера.</p>}
      {(editing || isDirty) && <button type="submit" className="button" disabled={!isDirty}>Сохранить черновик операции</button>}
      {feedback?.message && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    </fieldset></form>
    {draft.workingValues?.revision && draft.workingValues.revision !== revision && <p className="notice">Эти правки сохранены для другой редакции. Проверьте каждое значение перед повторным сохранением.</p>}
  </section>;
}

function RouteSection({ route, variant, operation, operations, batchMass, onBatchMassChange, onJump, sheetProps }) {
  return (
    <>
      {operation ? (
        <div className="selected-operation-details">
          <OperationDocuments variant={variant} route={route} operation={operation} />
          <ParameterSheet key={operation.id} operation={operation} revision={route.parameterRevision} {...sheetProps} />
          {operation.step === operations.at(-1)?.step && <p className="small">Итоговый контроль изделия выполняется по применимому ГОСТ и чертежу. Соответствие подтверждается результатами измерений.</p>}
          {operation.sketchIssue && <p className="small">Сверить с картой эскизов · {operation.sketchIssue.card} мм (<SourceReference cell={`PDF, с. ${operation.sketchIssue.page}`} />)</p>}
        </div>
      ) : <p className="empty-state">Маршрут этого типоразмера требует сверки с заводскими картами.</p>}
      <section className="content-block" aria-labelledby="route-docs-title">
        <h4 id="route-docs-title">Документы маршрута</h4>
        <SourceLinks links={route.routeLinks} empty="Привязка документов маршрута требует сверки." />
      </section>
      {route.route?.length > 0 && <FactoryRoute key={variant.id} rows={route.route} operations={operations} variant={variant} />}
      {operations.length > 0 && <BatchEstimate key={variant.id} variantId={variant.id} operations={operations}
        mass={batchMass} onMassChange={onBatchMassChange} onJump={onJump} />}
    </>
  );
}

export function OperationWorkspace({
  route, variant, operation, operations, documents, section, draft,
  onDraftChange, onDraftSave, isDirty, hasDirtyDrafts, saveFeedback, onJump, returnAction, visible, batchMass, onBatchMassChange,
}) {
  const currentSection = sections.find(({ id }) => id === section);

  return (
    <section className="panel detail" aria-labelledby="detail-title">
      <div className="detail-content">
        <header className="detail-heading">
          <h2 id="detail-title">{currentSection.label}</h2>
          {returnAction && (
            <button className="text-button" type="button" onClick={returnAction.onClick}>
              <ArrowLeft size={14} aria-hidden="true" />{returnAction.label}
            </button>
          )}
        </header>
        {section === 'route' && <RouteReview key={variant.id} route={route} />}
        {section !== 'documents' && operation && (
          <div className="operation-title">
            <h3><span>{operation.step}.</span> {operation.stage}</h3>
            {operation.appliesNote && <p className="small">{operation.appliesNote}</p>}
          </div>
        )}
        {section === 'route' && <RouteSection route={route} variant={variant} operation={operation} operations={operations}
          batchMass={batchMass} onBatchMassChange={onBatchMassChange} onJump={onJump}
          sheetProps={{draft, onChange: onDraftChange, onSave: onDraftSave, isDirty, feedback: saveFeedback}} />}
        {(section === 'setup' || section === 'control') && operation && (
          <div className="operation-grid" key={section}>
            <div className="operation-reference">
              <section className="operation-pane" aria-labelledby="reference-title">
                <header><h4 id="reference-title">{section === 'control' ? 'Требования из источников' : 'Параметры из источников'}</h4></header>
                <SourceTable instructionLinks={section === 'control' ? operation.sourceLinks.filter(link =>
                    /^ТИ наладки|^ТИ · контроль геометрии и шероховатости/u.test(link.label)) : undefined}
                  rows={section === 'control' ? operation.checks : operation.settings}
                  caption={section === 'control' ? 'Характеристики и требования контроля' : 'Параметры обработки'}
                  empty={section === 'control' ? 'Применимость и характеристики контроля для этой операции требуют сверки.' : 'Числовые параметры наладки для этой операции требуют сверки.'}
                  working={operation.working} control={section === 'control'} rowAnchor={section === 'control' ? 'operation-reference' : undefined}
                  applicability={draft.applicability} />
              </section>
              <OperationSources key={operation.id} links={operation.sourceLinks} />
            </div>
            <div className="operation-pane operation-draft">
              <DraftForm key={operation.id} mode={section} operation={operation} routeRow={route.route?.find((row) => row.code === operation.routeCode)} draft={draft}
                onChange={onDraftChange} onSave={onDraftSave} isDirty={isDirty} feedback={saveFeedback} />
            </div>
          </div>
        )}
        {section === 'control' && route.quality.length > 0 && (
          <details className="operation-sources quality-reference">
            <summary><span>Контроль по всему маршруту <span className="pane-meta">({route.quality.length} операций)</span></span><ChevronDown size={16} aria-hidden="true" /></summary>
            <QualityGroups groups={route.quality} />
          </details>
        )}
        {section !== 'route' && section !== 'documents' && !operation && <p className="empty-state">Операции для этого типоразмера отсутствуют.</p>}
        {section === 'documents' && (
          <DocumentWorkspace key={variant.id} variant={variant} route={route} operations={operations} documents={documents}
            hasDirtyDrafts={hasDirtyDrafts} onReviewJump={onJump} printActive={visible} />
        )}
      </div>
    </section>
  );
}
