import React, { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { DocumentPreview } from './workbench-documents';
import { requestJson, variantTitle } from './workbench-data';
import { archiveHash, workbenchHash } from './workbench-location';
import { supportedFormRevisions } from './form-revision';

const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

export function DocumentArchive({ search }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [replay, setReplay] = useState(null);
  const [checking, setChecking] = useState(false);
  const [replayError, setReplayError] = useState('');
  const params = new URLSearchParams(search);
  const id = params.get('id');
  const variantKey = params.get('variant');
  const query = new URLSearchParams(id ? { id } : variantKey ? { variant: variantKey } : {});

  useEffect(() => {
    const request = new AbortController();
    requestJson(`/api/document-archive?${query}`, { signal: request.signal }, 'Не удалось открыть архив.')
      .then((data) => { if (!request.signal.aborted) setResult(data); })
      .catch((failure) => { if (!request.signal.aborted) setError(failure.message); });
    return () => request.abort();
  }, [search]);

  const record = result?.route ? result : null;
  const filter = variantKey ?? record?.route.variant.key;

  async function checkCalculations() {
    setChecking(true);
    setReplayError('');
    setReplay(null);
    try {
      setReplay(await requestJson(`/api/document-archive/replay?id=${record.id}`, {}, 'Не удалось сверить архивные расчёты.'));
    } catch (failure) {
      setReplayError(failure.message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <article className="archive-page" aria-labelledby="archive-title">
      <header className="page-title"><h1 id="archive-title"><Archive size={20} aria-hidden="true" /> Архив черновиков</h1></header>
      <div className="archive-page-content">
        <nav className="archive-nav" aria-label="Разделы архива">
          {id && <a className="text-button" href={archiveHash({ variantKey: filter })}>К списку черновиков</a>}
          {variantKey && <a className="text-button" href={archiveHash()}>Все типоразмеры</a>}
          {filter && <a className="text-button" href={workbenchHash({ variantKey: filter, section: 'documents' })}>Текущие печатные формы</a>}
        </nav>
        {error && <p className="notice error-text" role="alert">{error}</p>}
        {!error && !result && <p className="small" role="status">Открываем архив…</p>}
        {result?.drafts?.length === 0 && <p className="small">Сохранённых черновиков пока нет.</p>}
        {result?.drafts?.length > 0 && (
          <ul className="archive-list">
            {result.drafts.map((item) => (
              <li key={item.id}>
                <a href={archiveHash({ variantKey, id: item.id })}>
                  <strong>{variantTitle(item.variant)}</strong>
                  <span>{dateFormat.format(new Date(item.createdAt))} · {item.id.slice(0, 12)}</span>
                </a>
                {item.routeName && <span className="small">{item.routeName}</span>}
              </li>
            ))}
          </ul>
        )}
        {record && (
          <>
            <section className="archive-source-panel" aria-labelledby="archive-sources-title">
              <h2 id="archive-sources-title">{variantTitle(record.route.variant)}</h2>
              <p className="small">Черновик {record.id.slice(0, 12)} · {dateFormat.format(new Date(record.createdAt))} · форма редакции {record.revision}</p>
              <ul>
                {record.sources.map(({ label, url, sha256, type }) => (
                  <li key={url}>
                    <a href={url} target="_blank" rel="noreferrer" download={type === 'xlsx' ? label : undefined}>{label}</a>
                    <code title={sha256}>SHA-256 {sha256.slice(0, 12)}…</code>
                  </li>
                ))}
              </ul>
              <button type="button" className="text-button" onClick={checkCalculations} disabled={checking}>
                {checking ? 'Идёт сверка…' : 'Сверить расчёты с архивной книгой'}
              </button>
              {replayError && <p role="alert">{replayError}</p>}
              {replay && <p role="status">Этапов — {replay.stages}. Проверок — {replay.checked}. Расхождений — {replay.differences.length}.</p>}
              {replay?.differences.length > 0 && <ul>
                {replay.differences.map(({ field, cell, expected, actual }, index) => (
                  <li key={index}>{[cell, field].filter(Boolean).join(' · ')}. В книге — {expected ?? 'пусто'}, в форме — {actual ?? 'пусто'}.</li>
                ))}
              </ul>}
            </section>
            {supportedFormRevisions.includes(record.revision)
              ? <DocumentPreview variant={record.route.variant} route={record.route} operations={record.route.operations} archived={record}
                  initialKind={params.get('form') === 'control' ? 'control' : 'instruction'} printActive />
              : <p className="notice" role="alert">Шаблон этой редакции недоступен в установленной версии программы.</p>}
          </>
        )}
      </div>
    </article>
  );
}
