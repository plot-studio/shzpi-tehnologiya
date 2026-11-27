import React, { useEffect, useState } from 'react';
import { FileSearch, Upload } from 'lucide-react';
import { formatNominal, requestJson } from './workbench-data';
import './catalog-preview.css';

const workbookFields = {
  DiameterUm: 'Номинальный диаметр', Grade: 'Степень точности', Status: 'Статус',
  Source: 'Источник применяемости', Groups: 'Группы', Stage: 'Название этапа',
  DiameterMm: 'Операционный размер', SourceCell: 'Ячейка Excel', Settings: 'Наладка', Checks: 'Контроль',
};

function entryLabel(key) {
  const record = key.match(/^(\d+)-(G\d+)(?:\/(\d+))?$/u);
  if (!record) return key;
  const [, diameter, grade, step] = record;
  return `${formatNominal(Number(diameter))} · ${grade}${step ? ` · этап ${step}` : ''}`;
}

function ReportList({ title, records, empty = 'Нет записей' }) {
  const [page, setPage] = useState(0);
  const pageSize = 30;
  const pages = Math.ceil(records.length / pageSize);
  return (
    <details className="import-list">
      <summary>{title} <strong>{records.length}</strong></summary>
      {records.length === 0 ? <p className="small">{empty}</p> : (
        <>
          <ul>{records.slice(page * pageSize, (page + 1) * pageSize).map(({ key, description }) => (
            <li key={key}><span>{entryLabel(key)}</span>{description && <span>{description}</span>}</li>
          ))}</ul>
          {pages > 1 && <div className="import-pagination">
            <button className="text-button" type="button" onClick={() => setPage(page - 1)} disabled={page === 0}>Назад</button>
            <span>{page + 1} из {pages}</span>
            <button className="text-button" type="button" onClick={() => setPage(page + 1)} disabled={page + 1 === pages}>Далее</button>
          </div>}
        </>
      )}
    </details>
  );
}

const recordsFromKeys = (keys = []) => keys.map((key) => ({ key }));

function Comparison({ title, data }) {
  return (
    <section className="import-panel">
      <header><h2>{title}</h2><span>{data.unchanged} без изменений</span></header>
      <ReportList title="Добавятся" records={recordsFromKeys(data.added)} />
      <ReportList title="Изменятся" records={Object.entries(data.changed).map(([key, fields]) => ({
        key, description: fields.map((field) => workbookFields[field] ?? field).join(', '),
      }))} />
      <ReportList title="Отсутствуют в проверяемом файле" records={recordsFromKeys(data.absentFromCandidate)} />
    </section>
  );
}

function ImportReport({ report }) {
  function sourceRecords(keys, keyName) {
    return keys.map((key) => ({
      key,
      description: report.groupSources?.[key]?.[keyName]?.join(', '),
    }));
  }

  return (
    <section className="import-results" aria-labelledby="import-results-heading">
      <header>
        <h2 id="import-results-heading">Результат сверки</h2>
        <p className="small">{report.workbook}</p>
      </header>
      <div className="import-comparison">
        <Comparison title="Типоразмеры" data={report.variants} />
        <Comparison title="Этапы" data={report.operations} />
      </div>
      <div className="import-panel">
        {report.sketchComparison && <section>
          <h2>Операционные размеры по карте эскизов</h2>
          <p className="small">Карта охватывает {report.sketchComparison.coveredVariants} из {report.sketchComparison.totalVariants} пар. Совпали базовые размеры для {report.sketchComparison.matched} строк. Предельное отклонение приведено как в карте.</p>
          <ReportList title="Размеры для проверки" records={report.sketchComparison.issues.map(issue => ({
            key: issue.variantKey + '/' + (issue.step ?? issue.stage),
            description: `${issue.stage} · ${issue.cell ?? 'Этап не сопоставлен'}: ${issue.excel?.replace('.', ',') ?? 'нет значения'} мм · КЭ, с. ${issue.page}: ${issue.card} мм`,
          }))} />
        </section>}
        <header><h2>Что требует сверки</h2></header>
        <ReportList title="Пересечения групп" records={sourceRecords(report.groupOverlaps, 'groups')} />
        <ReportList title="Расхождения применяемости" records={sourceRecords(report.knownApplicabilityConflicts, 'cells')} />
        <ReportList title="Типоразмеры без группы" records={recordsFromKeys(report.noGroup)} />
        <ReportList title="Типоразмеры без этапов" records={recordsFromKeys(report.variantsWithoutOperations)} />
        <ReportList title="Этапы без операционного размера" records={recordsFromKeys(report.operationsWithoutDiameter)} />
        {report.normalizedNominals && <ReportList title="Номиналы, приведённые к масштабу CC" records={recordsFromKeys(report.normalizedNominals)} />}
      </div>
    </section>
  );
}

const revisionDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

function fetchComparison(source, review) {
  const query = new URLSearchParams(source.revision ? { revision: source.revision }
    : source.file ? { name: source.file.name } : { source: 'project' });
  if (review) query.set('review', review);
  const path = review ? '/api/catalog-revisions/save' : '/api/import-preview';
  return requestJson(`${path}?${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: source.file ?? undefined,
  }, review ? 'Не удалось сохранить редакцию.' : 'Не удалось сверить каталог.');
}

function RevisionList({ revisions }) {
  return (
    <details className="import-panel revision-list">
      <summary>Сохранённые черновики редакций <strong>{revisions?.length ?? '…'}</strong></summary>
      {revisions?.length === 0 && <p className="small">Сохранённых редакций пока нет.</p>}
      {revisions?.map(({ id, createdAt, workbook }) => (
        <a key={id} href={`#import?revision=${id}`}>
          <strong>{workbook}</strong><span>{revisionDate.format(new Date(createdAt))} · {id.slice(0, 12)}</span>
        </a>
      ))}
    </details>
  );
}

export function CatalogPreview({ active, revisionId }) {
  const [file, setFile] = useState(null);
  const [state, setState] = useState({ pending: false });
  const [archive, setArchive] = useState({});
  const [catalogRevisionList, setCatalogRevisionList] = useState(null);
  const { pending, error, source } = state;
  const currentAction = revisionId ? (source?.revision === revisionId ? state : {}) : (source?.revision ? {} : state);
  const record = archive.record?.id === revisionId ? archive.record : null;
  const visibleReport = currentAction.report ?? record?.report;

  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    requestJson('/api/catalog-revisions', { signal: abort.signal }, 'Не удалось открыть список редакций.')
      .then(({ revisions }) => { if (!abort.signal.aborted) setCatalogRevisionList(revisions); })
      .catch(() => { if (!abort.signal.aborted) setCatalogRevisionList(null); });
    return () => abort.abort();
  }, [active, revisionId]);

  useEffect(() => {
    if (!active || !revisionId) return;
    const abort = new AbortController();
    setArchive({});
    requestJson(`/api/catalog-revisions?${new URLSearchParams({ id: revisionId })}`, { signal: abort.signal }, 'Не удалось открыть редакцию.')
      .then((stored) => { if (!abort.signal.aborted) setArchive({ record: stored }); })
      .catch((failure) => { if (!abort.signal.aborted) setArchive({ id: revisionId, error: failure.message }); });
    return () => abort.abort();
  }, [active, revisionId]);

  async function startPreview(selection) {
    setState({ pending: true, source: selection });
    try {
      const result = await fetchComparison(selection);
      setState({ pending: false, report: result, source: selection });
    } catch (failure) {
      setState({ pending: false, error: failure.message, source: selection });
    }
  }

  async function saveRevision() {
    setState({ ...state, pending: true, saving: true, error: null });
    try {
      const { revision } = await fetchComparison(source, currentAction.report.review);
      setState({ pending: false });
      setArchive({ record: revision });
      window.location.hash = `#import?revision=${revision.id}`;
    } catch (failure) {
      setState({ ...state, pending: false, saving: false, error: failure.message });
    }
  }

  return (
    <article className="catalog-preview" aria-labelledby="import-title">
      <header className="page-title"><h1 id="import-title"><FileSearch size={21} aria-hidden="true" /> Сверка импорта</h1></header>
      <div className="catalog-preview-content">
        {!revisionId && <form className="import-controls" onSubmit={(event) => { event.preventDefault(); if (file && !pending) startPreview({ file }); }}>
          <label className="field import-file">
            <span>Расчётная книга XLSX или выгрузка JSON</span>
            <input className="sr-only" type="file" accept=".xlsx,.json" disabled={pending}
              onChange={(event) => { setFile(event.target.files[0] ?? null); setState({ pending: false }); }} />
            <span className="import-file-name"><Upload size={15} aria-hidden="true" />{file?.name || 'Выбрать файл'}</span>
          </label>
          <button type="submit" className="button" disabled={!file || pending}>Сверить файл</button>
          <button type="button" className="text-button" disabled={pending} onClick={() => startPreview({})}>Сверить каталог проекта</button>
        </form>}
        {revisionId ? <a className="text-button" href="#import">К сверке нового файла</a>
          : <p className="small import-hint">Сверка читает текущий каталог Grist. Для XLSX используются сохранённые в книге результаты формул.</p>}
        <RevisionList revisions={catalogRevisionList} />
        {revisionId && !record && archive.id !== revisionId && <p className="import-message" role="status">Открываем черновик редакции…</p>}
        {archive.id === revisionId && archive.error && <p className="import-message error-text" role="alert">{archive.error}</p>}
        {record && (
          <section className="import-panel revision-detail" aria-label="Черновик редакции каталога">
            <h2>Черновик редакции {record.id.slice(0, 12)}</h2>
            <p className="small">Сохранён {revisionDate.format(new Date(record.createdAt))} · каталог Grist {record.report.baselineRevision.slice(0, 12)}</p>
            <div className="revision-actions">
              <button className="text-button" type="button" disabled={pending} onClick={() => startPreview({ revision: record.id })}>Пересверить с текущим Grist</button>
              <a className="text-button" href={`/api/catalog-revisions/file?id=${record.id}&kind=workbook`} download>Скачать исходный XLSX</a>
              <a className="text-button" href={`/api/catalog-revisions/file?id=${record.id}&kind=catalog`} download>Скачать выгрузку JSON</a>
            </div>
            {currentAction.report && (
              <p role="status" className="small">{currentAction.report.baselineRevision === record.report.baselineRevision
                ? 'Каталог Grist совпадает с проверенной версией.'
                : 'Каталог Grist изменился. Ниже показана новая сверка.'}</p>
            )}
          </section>
        )}
        {currentAction.pending && <p className="import-message" role="status">{state.saving ? 'Проверяем актуальность и сохраняем черновик…' : 'Сравниваем типоразмеры и этапы с Grist…'}</p>}
        {currentAction.error && error && <p className="import-message error-text" role="alert">{error}</p>}
        {currentAction.report?.review && currentAction.report.review !== record?.id &&
          <button className="button revision-save" type="button" disabled={pending} onClick={saveRevision}>Сохранить черновик редакции</button>}
        {visibleReport && <ImportReport key={visibleReport.review ?? revisionId} report={visibleReport} />}
      </div>
    </article>
  );
}
