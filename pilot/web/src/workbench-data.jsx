import React from 'react';
import { ArrowUpRight, FileSpreadsheet, FileText } from 'lucide-react';
import { applicabilityFieldKey } from './draft-fields';
import { operationParameters, parameterKey } from './operation-parameters';

export const isStatic = Boolean(import.meta.env.VITE_STATIC);
const pdfDocument = (isStatic ? './' : '/') + 'source/technology.pdf';

const nominalFormatter = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
  useGrouping: false,
});

export function formatNominal(diameterUm) {
  return `Ø${nominalFormatter.format(diameterUm / 1000)} мм`;
}

export function variantTitle(variant) {
  return `${formatNominal(variant.diameterUm)} · ${variant.grade}`;
}

export function DrawingReference({ variant }) {
  if (!variant.drawingUrl) return variant.drawingIssue || variant.drawing || 'Требует сверки';
  return <a href={variant.drawingUrl} target="_blank" rel="noreferrer">{variant.drawing} · ред. {variant.drawingRevision}</a>;
}

export function formatValue(value, missing = 'Нет данных') {
  if (value == null || String(value).trim() === '') return missing;
  const text = String(value);
  return /^-?\d+\.\d+$/.test(text) ? text.replace('.', ',') : text;
}

// Адреса ячеек Excel в подписях не показываем: технологу нужна ссылка на документ, а не координаты.
export const plainLabel = (label) => String(label).replace(/\s*\([A-Z]+\d+\s*→\s*[A-Z]+\d+\)/u, '');

export function SourceReference({ cell, label, archivedSources = [] }) {
  if (!cell) return 'Не указан';
  const address = cell.match(/^(?:Лист1!)?([A-Z]+[1-9]\d*)$/u)?.[1];
  const page = cell.match(/^PDF, с\.\s*(\d+)$/u)?.[1];
  if (address) {
    const params = new URLSearchParams({ cell: address });
    const archived = archivedSources.find(({ type }) => type === 'xlsx');
    if (archived) params.set('workbook', archived.sha256);
    return <a className="source-link" href={`#excel?${params}`} title="Показать ячейку в расчётной книге"><FileSpreadsheet size={13} aria-hidden="true" />{label || 'Расчётная книга'}</a>;
  }
  if (page) {
    const pdf = archivedSources.find(({ type, role }) => type === 'pdf' && role !== 'drawing')?.url ?? pdfDocument;
    return <a className="source-link" href={`${pdf}#page=${page}`} target="_blank" rel="noreferrer" title="Открыть страницу комплекта технологии"><FileText size={13} aria-hidden="true" />{label || 'Комплект карт'}, с. {page}</a>;
  }
  return cell;
}

export async function requestJson(url, options, fallbackMessage) {
  const response = await fetch(url, options).catch(() => { throw new Error(fallbackMessage); });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error || fallbackMessage);
  return payload;
}

export function SourceLinks({ links, empty }) {
  const sources = (links ?? []).filter(({ url }) => url);
  if (!sources.length) return empty ? <p className="empty-state">{empty}</p> : null;
  return (
    <ul className="source-links">
      {sources.map(({ label, url }, index) => (
        <li key={`${url}-${index}`}><a href={url} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={14} aria-hidden="true" /></a></li>
      ))}
    </ul>
  );
}

export function OperationSourceChain({ links }) {
  const cards = [];
  const instructions = [];
  const setup = [];
  const control = [];
  for (const link of links) {
    if (/^ТИ[\s·]+наладки/iu.test(link.label)) setup.push(link);
    else if (/^ТИ[\s·]+промежуточного контроля/iu.test(link.label)) control.push(link);
    else if (/^ТИ(?=[\s·]|$)/iu.test(link.label)) instructions.push(link);
    else cards.push(link);
  }
  const [main, ...sections] = instructions;
  return (
    <div className="operation-source-groups">
      {links.length === 0 && <p className="small">Привязка карты или инструкции требует сверки.</p>}
      {cards.length > 0 && <div><h4>Карты и эскизы операции</h4><SourceLinks links={cards} /></div>}
      {main && (
        <div className="operation-instruction">
          <h4>Инструкция по выполнению операции</h4>
          <SourceLinks links={[main]} />
          {(sections.length > 0 || setup.length > 0 || control.length > 0) && (
            <div className="instruction-children">
              {setup.length > 0 && <div><h4>Наладка для этой инструкции</h4><SourceLinks links={setup} /></div>}
              {sections.length > 0 && <div><h4>Разделы инструкции</h4><SourceLinks links={sections} /></div>}
              {control.length > 0 && <div><h4>Связанный промежуточный контроль</h4><SourceLinks links={control} /></div>}
            </div>
          )}
        </div>
      )}
      {!main && setup.length > 0 && <div><h4>Наладка · связь с основной инструкцией требует сверки</h4><SourceLinks links={setup} /></div>}
      {!main && control.length > 0 && <div><h4>Документы контроля</h4><SourceLinks links={control} /></div>}
    </div>
  );
}

export function ApplicabilityNote({ decision }) {
  if (!decision) return null;
  const { document, reason, url } = decision;
  return (
    <span className="applicability-note">
      <strong>Не применяется · черновик</strong>
      <span>{url ? <a href={url} target="_blank" rel="noreferrer">{document}</a> : document}</span>
      <span>{reason}</span>
    </span>
  );
}

export function DraftValue({ draft, field }) {
  const decision = draft?.applicability?.[applicabilityFieldKey(field)];
  return decision ? <ApplicabilityNote decision={decision} /> : formatValue(draft?.[field], 'Требует сверки');
}

export function SourceTable({ rows, caption, empty, instructionLinks, control = false, rowAnchor, archivedSources, applicability, working }) {
  if (!rows?.length) return <p className="empty-state">{empty}</p>;
  return (
    <div className="table-wrap">
      <table className="data-table source-data">
        <caption className="sr-only">{caption}</caption>
        <thead><tr><th scope="col">{control ? 'Характеристика' : 'Параметр'}</th><th scope="col">{control ? 'Требование' : 'Значение'}</th><th scope="col">Ед.</th><th scope="col">Источник</th></tr></thead>
        <tbody>
          {rows.map((row, index) => {
            const { label, value, unit, cell, applicabilityKey } = row;
            const edit = working?.[parameterKey(row)];
            return (
            <tr key={`${label}-${cell}-${index}`}>
              <th scope="row" id={rowAnchor && `${rowAnchor}-${index}`} tabIndex={rowAnchor ? -1 : undefined}>{plainLabel(label)}</th>
              <td>
                {formatValue(edit?.value ?? value, cell ? 'Нет значения в источнике' : 'Нет данных')}
                {edit && <small> · {edit.origin === 'manual' ? 'черновая правка' : 'по формуле черновика'} · исходное {formatValue(value, 'не указано')}</small>}
                <ApplicabilityNote decision={applicability?.[applicabilityKey]} />
              </td>
              <td>{unit || row.instructionUnit || '—'}</td>
              <td className="source-ref">{row.instructionCell ? <SourceReference cell={row.instructionCell} label="ТИ наладки" archivedSources={archivedSources}/>
                : instructionLinks?.length && /^[A-Z]+[0-9]+$/.test(cell) ? <>
                  {instructionLinks.map(link => <div key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.label} · с. {link.url.split('#page=')[1]}</a></div>)}
                  <SourceReference cell={cell} archivedSources={archivedSources}/>
                </> : <SourceReference cell={cell} archivedSources={archivedSources}/>}</td>
            </tr>
          ); })}
        </tbody>
      </table>
    </div>
  );
}

function RouteOperationParameters({ operation, variant }) {
  const values = operationParameters(operation).map(row => ({ ...row, value: operation.working?.[parameterKey(row)]?.value ?? row.value }));
  return (
    <details className="route-documents-tree">
      <summary>Параметры {variantTitle(variant)}</summary>
      {operation.sketchIssue && <p className="small">Расчётный размер расходится с картой эскизов. Требуется сверка.</p>}
      <dl className="trace">
        {values.map(({ label, value, unit, cell, applicabilityKey }, index) => (
          <div key={`${label}-${index}`}>
            <dt>{plainLabel(label)}</dt>
            <dd>
              {formatValue(value, cell ? 'Нет значения в источнике' : 'Нет данных')}{value != null && unit && ` ${unit}`}
              <ApplicabilityNote decision={operation.draft?.applicability?.[applicabilityKey]} />
              {cell && <div className="source-ref"><SourceReference cell={cell} /></div>}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function RouteMap({ rows, nested = false, operations = [], variant }) {
  if (!rows?.length) return null;
  return (
    <div className="table-wrap route-table-wrap">
      <table className="data-table route-table">
        <caption className="sr-only">Операции по заводской маршрутной карте</caption>
        <colgroup><col className="route-code-column" /><col className="route-name-column" /><col /></colgroup>
        <thead><tr><th scope="col">Код</th><th scope="col">Операция</th><th scope="col">Документы</th></tr></thead>
        <tbody>
          {rows.map(({ code, name, url, sourceLinks, equipment, safetyDocument, operationStep }, index) => {
            const page = url?.match(/#page=(\d+)/)?.[1];
            const operation = nested && variant && operationStep != null && operations.find(({ step }) => step === operationStep);
            return (
              <tr key={`${code}-${index}`}>
                <th scope="row" className="route-code">{code}</th>
                <td className="route-operation-name">
                  {name}
                  {equipment && <div className="small">Оборудование по МК · {equipment}</div>}
                </td>
                <td className="route-documents">
                  {url ? <a href={url} target="_blank" rel="noreferrer" aria-label={`Открыть маршрутную карту операции ${code}${page ? `, страница ${page}` : ''}`}>{page ? `МК, стр. ${page}` : 'Маршрутная карта'}</a>
                    : !sourceLinks?.length && 'Требует сверки'}
                  {safetyDocument && <div className="small">Обозначение в МК · {safetyDocument}</div>}
                  {nested && sourceLinks?.length ? (
                    <details className="route-documents-tree"><summary>Документы операции</summary><OperationSourceChain links={sourceLinks} /></details>
                  ) : <SourceLinks links={sourceLinks} />}
                  {operation && <RouteOperationParameters operation={operation} variant={variant} />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function RouteWarnings({ warnings }) {
  if (!warnings?.length) return null;
  return (
    <ul className="route-warnings">
      {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
    </ul>
  );
}

export function QualityGroups({ groups, printable = false, archivedSources }) {
  if (!groups?.length) return null;
  return (
    <section className={printable ? 'paper-block' : 'content-block quality-groups'}>
      <h4>Контроль по заводским картам</h4>
      {groups.map(({ code, name, checks, sourceLinks }, index) => (
        <section className={printable ? 'paper-operation' : 'quality-group'} key={`${code}-${index}`}>
          <h5>{code}. {name}</h5>
          <SourceTable rows={checks} caption={name} empty="Требования контроля требуют сверки." control archivedSources={archivedSources}
            rowAnchor={printable ? undefined : `quality-reference-${code}`} />
          <SourceLinks links={sourceLinks} />
          {printable && <p className="paper-result">Фактический результат и решение ________________________________________</p>}
        </section>
      ))}
    </section>
  );
}
