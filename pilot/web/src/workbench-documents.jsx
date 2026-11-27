import React, { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArrowRight, ChevronDown, ClipboardCheck, FileText, Printer } from 'lucide-react';
import { applicabilityFieldKey, conditionFields, controlFields, setupFields } from './draft-fields';
import { DraftValue, DrawingReference, formatValue, isStatic, QualityGroups, requestJson, RouteMap, RouteWarnings, SourceLinks, SourceReference, SourceTable, variantTitle } from './workbench-data';
import { archiveHash } from './workbench-location';
import { draftFormRevision } from './form-revision';
import { operationParameters, workingDiameter } from './operation-parameters';
import { ReviewDecisions } from './review-decisions';

const documentKinds = [
  { key: 'instruction', label: 'Сводная технологическая инструкция', print: 'Печать инструкции', icon: FileText },
  { key: 'control', label: 'Лист контроля', print: 'Печать листа контроля', icon: ClipboardCheck },
];

function DraftSummary({ fields, draft }) {
  return (
    <dl className="paper-draft">
      {fields.map(({ name, label }) => (
        <div key={name}>
          <dt>{label}</dt>
          <dd><DraftValue draft={draft} field={name} /></dd>
        </div>
      ))}
    </dl>
  );
}

function DocumentContent({ documentKind, variant, route, operations, archived }) {
  const isControl = documentKind.key === 'control';
  return (
    <article className="paper">
      <header className="paper-header">
        <p className="paper-status">Черновик</p>
        <h3>{documentKind.label}</h3>
        <p className="paper-variant">{variantTitle(variant)}</p>
        <p className="paper-caption">{archived && archived.revision < 4 ? 'Официальный выпуск допускается после сверки данных и утверждения заводом.' : 'Выпуск утверждает главный технолог нового производства.'}</p>
        {archived && <p className="paper-caption">Архивный черновик {archived.id.slice(0, 12)} · {new Date(archived.createdAt).toLocaleString('ru-RU')}</p>}
      </header>
      <dl className="paper-meta">
        <div><dt>Группа</dt><dd>{variant.groups?.join(', ') || 'Требует сверки'}</dd></div>
        <div><dt>Чертёж изделия</dt><dd><DrawingReference variant={variant} /></dd></div>
        <div><dt>Редакция техпроцесса</dt><dd>{variant.revision || 'Требует сверки'}</dd></div>
        <div><dt>Печатная форма</dt><dd>Пилот, редакция {archived?.revision ?? draftFormRevision}</dd></div>
        {variant.source && <div><dt>Источник применяемости</dt><dd>{variant.source}</dd></div>}
        {archived?.revision >= 3 && archived.sources.map(source => (
          <div key={source.sha256} className="paper-meta-wide"><dt>Редакция источника · {source.type.toUpperCase()}</dt>
            <dd>{source.label} · SHA-256 {source.sha256}</dd>
          </div>
        ))}
        {route.routeName && <div><dt>Техпроцесс</dt><dd>{route.routeName}</dd></div>}
        {route.routeStatus && <div className="paper-meta-wide"><dt>Статус маршрута</dt><dd>{route.routeStatus}</dd></div>}
      </dl>
      <RouteWarnings warnings={route.warnings} />
      <section className="paper-block">
        <h4>Документы маршрута</h4>
        <SourceLinks links={route.routeLinks} empty="Привязка действующих документов требует сверки." />
      </section>
      {!isControl && route.route?.length > 0 && (
        <section className="paper-block">
          <h4>Операции по заводской маршрутной карте</h4>
          <RouteMap rows={route.route} />
        </section>
      )}
      {isControl && (
        <section className="paper-block">
          <h4>Сведения о проверке партии</h4>
          <div className="paper-lines"><span>Партия __________________</span><span>Дата ________________</span></div>
        </section>
      )}
      {isControl && <QualityGroups groups={route.quality} printable archivedSources={archived?.sources} />}
      <section className="paper-block">
        <h4>{isControl ? 'Контроль по этапам расчётной книги' : 'Наладка по этапам расчётной книги'}</h4>
        {!operations.length && <p className="empty-state">Параметры операций требуют сверки.</p>}
        {operations.map((operation) => (
          <section className="paper-operation" key={operation.id}>
            <h5>{operation.step}. {operation.stage}</h5>
            {operation.sketchIssue && <p className="paper-caption">Требуется сверка размера. Excel · <SourceReference cell={operation.sourceCell} archivedSources={archived?.sources} /> · {formatValue(operation.sketchIssue.excel)} мм.
              {' '}Карта эскизов · <SourceReference cell={`PDF, с. ${operation.sketchIssue.page}`} archivedSources={archived?.sources} /> · {operation.sketchIssue.card} мм.</p>}
            {operation.appliesNote && <p className="paper-caption">{operation.appliesNote}</p>}
            {!isControl && (
              <p className="paper-diameter">
                Диаметр после операции <strong>{workingDiameter(operation) == null ? 'Нет данных' : `${formatValue(workingDiameter(operation))} мм`}</strong>
                {operation.working?.[operation.sourceCell] && <span> · черновик, в книге {formatValue(operation.diameterMm)} мм</span>}
                {operation.sourceCell && <span className="source-ref"> (<SourceReference cell={operation.sourceCell} archivedSources={archived?.sources} />)</span>}
              </p>
            )}
            <SourceTable rows={isControl ? [...operation.checks, ...operationParameters(operation).filter(row => row.key && operation.working?.[row.key])] : operation.settings}
              working={operation.working} caption={isControl ? 'Требования контроля' : 'Параметры операции'}
              empty={isControl ? 'Применимость и требования контроля нуждаются в сверке.' : 'Параметры наладки требуют сверки.'}
              control={isControl} archivedSources={archived?.sources} applicability={operation.draft?.applicability} />
            <DraftSummary fields={isControl ? controlFields : setupFields} draft={operation.draft ?? {}} />
            {!isControl && conditionFields.some(({ name }) => operation.draft?.[name]) && (
              <DraftSummary fields={conditionFields.filter(({ name, appliesTo }) => operation.draft[name]
                && !(appliesTo && operation.draft.applicability?.[applicabilityFieldKey(appliesTo)]))} draft={operation.draft} />
            )}
            <SourceLinks links={operation.sourceLinks} empty="Карта или эскиз требуют привязки." />
            {isControl && <p className="paper-result">Фактический результат и решение ________________________________________</p>}
          </section>
        ))}
      </section>
      <footer className="paper-footer">
        <div className="paper-lines"><span>{isControl ? 'Контроль выполнил' : 'Проверил технолог'} __________________</span><span>Дата ________________</span></div>
      </footer>
    </article>
  );
}

function ReleaseReview({ issues, onReviewJump }) {
  if (!issues?.length) return null;
  const blockers = issues.filter(({ kind }) => kind === 'block').length;
  return (
    <details className="release-review">
      <summary id="release-review-summary">
        <span>Проверка перед выпуском <small>Блокирующих пунктов: {blockers}</small></span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <ul>
        {issues.map(({ kind, label, detail, links, jump }, index) => (
          <li key={`${label}-${index}`}>
            <span className={`review-state ${kind}`}>{kind === 'block' ? 'Блокирует выпуск' : 'Нужно сверить'}</span>
            <div>
              <h4>{label}</h4><p>{detail}</p>
              {jump && <button className="text-button review-jump" type="button" aria-label={`Перейти к замечанию: ${label}`} onClick={() => onReviewJump(jump)}>
                Перейти к замечанию<ArrowRight size={14} aria-hidden="true" />
              </button>}
              <SourceLinks links={links} />
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function DocumentPreview({ variant, route, operations, hasDirtyDrafts, printActive, archived, initialKind = 'instruction' }) {
  const [kind, setKind] = useState(initialKind);
  const heading = useId();
  const documentKind = documentKinds.find(({ key }) => key === kind);
  const paper = <DocumentContent documentKind={documentKind} variant={variant} route={route} operations={operations} archived={archived} />;
  return (
    <section className="content-block printable-documents" aria-labelledby={heading}>
      <h3 id={heading}>Предпросмотр печати</h3>
      <div className="document-picker" role="group" aria-label="Печатная форма">
        {documentKinds.map(({ key, icon: Icon, label }) => (
          <button type="button" key={key} aria-pressed={key === kind} onClick={() => setKind(key)}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      {hasDirtyDrafts && <p className="notice"><strong>Есть несохранённые правки</strong><span>В печатную форму включены сохранённые данные.</span></p>}
      <div className="print-actions">
        <button className="button" type="button" onClick={() => window.print()}><Printer size={17} aria-hidden="true" />{documentKind.print}</button>
        <p className="small">В окне печати можно сохранить PDF.</p>
      </div>
      <div className="paper-preview">{paper}</div>
      {printActive && createPortal(<div className="print-output">{paper}</div>, document.body)}
    </section>
  );
}

function SaveDraftForms({ variant, available, hasDirtyDrafts }) {
  const [state, setState] = useState({});

  async function save() {
    setState({ pending: true });
    try {
      const record = await requestJson('/api/document-archive/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variantId: variant.id }),
      }, 'Не удалось сохранить формы в архив.');
      setState({ record });
    } catch (error) {
      setState({ error: error.message });
    }
  }

  return (
    <div className="archive-actions">
      <div className="print-actions">
        <button className="button" type="button" disabled={!available || hasDirtyDrafts || state.pending} onClick={save}>
          <Archive size={16} aria-hidden="true" />{state.pending ? 'Сохраняем…' : 'Сохранить обе формы в архив'}
        </button>
        <a className="text-button" href={archiveHash({ variantKey: variant.key })}>Архив черновиков</a>
      </div>
      {hasDirtyDrafts && <p className="small">Сохраните изменения в операциях, чтобы включить их в архивный черновик.</p>}
      {state.error && <p className="form-message error-text" role="alert">{state.error}</p>}
      {state.record && (
        <p className="small" role="status">
          Черновик сохранён. <a href={archiveHash({ id: state.record.id, variantKey: variant.key })}>Открыть сохранённые формы</a>
        </p>
      )}
    </div>
  );
}

export function DocumentWorkspace({ variant, route, operations, documents, hasDirtyDrafts, onReviewJump, printActive }) {
  const fileLinks = [
    { label: 'Расчётная книга (XLSX)', url: documents?.xlsx },
    { label: 'Переданный комплект карт (PDF)', url: documents?.pdf },
  ];
  const canPreview = operations.length > 0 || route.route?.length > 0 || route.quality?.length > 0;

  return (
    <>
      <section className="content-block" aria-labelledby="originals-title">
        <h3 id="originals-title">Исходные файлы</h3>
        <SourceLinks links={fileLinks} empty="Файлы исходников пока недоступны." />
      </section>
      <ReleaseReview issues={route.releaseReview} onReviewJump={onReviewJump} />
      {!isStatic && <ReviewDecisions key={variant.key} variant={variant} />}
      {!isStatic && <SaveDraftForms variant={variant} available={canPreview} hasDirtyDrafts={hasDirtyDrafts} />}
      {!canPreview ? (
        <p className="notice"><strong>Печатные формы</strong><span>Предпросмотр появится после загрузки операций.</span></p>
      ) : (
        <DocumentPreview variant={variant} route={route} operations={operations} hasDirtyDrafts={hasDirtyDrafts} printActive={printActive} />
      )}
    </>
  );
}
