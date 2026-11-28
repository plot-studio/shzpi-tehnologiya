import React, { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { formatValue, requestJson } from './workbench-data';

const columnOrder = (a, b) => a.length - b.length || a.localeCompare(b);
const address = (name) => /^([A-Z]+)(\d+)$/.exec(name);
function shown(value) {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000).replace('.', ',');
  return formatValue(value, '');
}

// Расчётная книга как таблица: строка — номинальный диаметр, столбец — показатель.
// Ячейка-источник, с которой пришли по ссылке, подсвечена и прокручена в центр.
function WorkbookTable({ cells, target, nominals }) {
  const mark = useRef(null);
  useEffect(() => { mark.current?.scrollIntoView({ block: 'center', inline: 'center' }); }, [target]);
  const names = Object.keys(cells).filter(address);
  const columns = [...new Set(names.map(name => address(name)[1]))].filter(column => column !== 'B').sort(columnOrder);
  const rows = [...new Set(names.map(name => Number(address(name)[2])))].sort((a, b) => a - b)
    .filter(row => columns.filter(column => cells[column + row]).length > 8);
  const heading = (column) => {
    for (const row of rows) {
      const text = cells[column + row]?.headings.find(item => item && !item.startsWith('=') && !item.startsWith('*'));
      if (text) return text.trim();
    }
    return '';
  };
  const hit = target && address(target);
  return <div className="workbook-box"><table className="workbook-table">
    <thead><tr><th>Ø, мм</th>{columns.map(column => <th key={column} data-hit={hit?.[1] === column || undefined}>{heading(column)}<small>{column}</small></th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row} data-hit={Number(hit?.[2]) === row || undefined}>
      <th scope="row">{nominals[row] ? (nominals[row] / 1000).toFixed(3).replace('.', ',') : 'стр. ' + row}</th>
      {columns.map(column => {
        const name = column + row;
        return <td key={column} ref={name === target ? mark : undefined} data-target={name === target || undefined} title={name}>{shown(cells[name]?.value)}</td>;
      })}
    </tr>)}</tbody>
  </table></div>;
}

export function ExcelSource({ query }) {
  const [table, setTable] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [nominals, setNominals] = useState({});
  const target = new URLSearchParams(query).get('cell');

  useEffect(() => {
    const request = new AbortController();
    requestJson('/api/source-table', { signal: request.signal }, '')
      .then((data) => { if (!request.signal.aborted) setTable(data); })
      .catch(() => target && requestJson(`/api/source-cell?${query}`, { signal: request.signal }, 'Не удалось прочитать ячейку Excel.')
        .then((data) => { if (!request.signal.aborted) setResult(data); })
        .catch((failure) => { if (!request.signal.aborted) setError(failure.message); }));
    // Номинал строки: в каталоге у исполнения записана ячейка столбца O с его диаметром.
    requestJson('/api/catalog', { signal: request.signal }, '').then(({ variants }) => {
      const rows = {};
      for (const { source, diameterUm } of variants) {
        const row = /[ ,]O(\d+)(?:,|$)/u.exec(source ?? '')?.[1];
        if (row) rows[row] = diameterUm;
      }
      if (!request.signal.aborted) setNominals(rows);
    }).catch(() => {});
    return () => request.abort();
  }, [query]);

  const cell = table?.cells[target];
  const label = cell?.headings.find(item => item && !item.startsWith('=') && !item.startsWith('*'))?.trim();
  return (
    <article className="excel-source" aria-labelledby="excel-source-title">
      <header className="page-title">
        <h1 id="excel-source-title"><FileSpreadsheet size={20} aria-hidden="true" /> Расчётная книга</h1>
        {cell && <p className="workbook-found">Источник значения: <strong>{label || 'показатель'} = {shown(cell.value)}</strong>{nominals[address(target)[2]] ? ' для Ø' + (nominals[address(target)[2]] / 1000).toFixed(3).replace('.', ',') + ' мм' : ''} · ячейка {target} выделена в таблице</p>}
        {table && target && !cell && <p className="workbook-found">Ячейка {target} не входит в таблицу операционных размеров.</p>}
      </header>
      {error && <p role="alert" className="notice">{error}</p>}
      {!error && !table && !result && <p role="status">Открываем расчётную книгу…</p>}
      {table && <WorkbookTable cells={table.cells} target={cell ? target : null} nominals={nominals} />}
      {result && <section className="archive-source-panel"><h2>{result.headings.filter(Boolean).join(' · ') || 'Исходный показатель'}</h2>
        <dl className="trace"><div><dt>Значение в книге</dt><dd>{formatValue(result.value, 'Ячейка пуста')}</dd></div></dl>
        <p>Лист «{result.sheet}», ячейка {result.cell}</p></section>}
    </article>
  );
}
