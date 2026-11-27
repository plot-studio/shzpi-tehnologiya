import React, { useEffect, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { formatValue, requestJson } from './workbench-data';

export function ExcelSource({ query }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const request = new AbortController();
    requestJson(`/api/source-cell?${query}`, { signal: request.signal }, 'Не удалось прочитать ячейку Excel.')
      .then((data) => { if (!request.signal.aborted) setResult(data); })
      .catch((failure) => { if (!request.signal.aborted) setError(failure.message); });
    return () => request.abort();
  }, [query]);

  return (
    <article className="excel-source" aria-labelledby="excel-source-title">
      <header className="page-title">
        <h1 id="excel-source-title"><FileSpreadsheet size={20} aria-hidden="true" /> Данные расчётной книги</h1>
      </header>
      <div className="archive-page-content">
        {error && <p role="alert" className="notice">{error}</p>}
        {!error && !result && <p role="status">Читаем расчётную книгу…</p>}
        {result && (
          <section className="archive-source-panel">
            <h2>{result.headings.filter(Boolean).join(' · ') || 'Исходный показатель'}</h2>
            <dl className="trace">
              <div>
                <dt>Значение в книге</dt>
                <dd>{formatValue(result.value, result.formula ? 'Формула без сохранённого результата' : 'Ячейка пуста')}</dd>
              </div>
              {result.formula && <div><dt>Формула</dt><dd><code>{result.formula}</code></dd></div>}
            </dl>
            <details><summary>Положение в книге</summary><p>Лист «{result.sheet}», ячейка {result.cell}</p></details>
            <div className="print-actions"><a className="text-button" href={result.workbookUrl} download>Скачать расчётную книгу</a></div>
          </section>
        )}
      </div>
    </article>
  );
}
