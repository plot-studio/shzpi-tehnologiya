import React, { useState } from 'react';
import { Check, Circle, CircleDot, ClipboardList, FileQuestion } from 'lucide-react';
import { engineeringControls, requirements, documentAcceptance, phaseNote } from './requirements-data';
import { workbenchHash } from './workbench-location';
import { checklistMarkdown } from './checklist-markdown.js';
import './requirements-checklist.css';

const statuses = {
  done: { label: 'Выполнено', icon: Check },
  partial: { label: 'Частично', icon: CircleDot },
  todo: { label: 'Предстоит', icon: Circle },
  input: { label: 'Нужны данные', icon: FileQuestion },
};

const filters = [
  { id: 'all', label: 'Все' },
  { id: 'open', label: 'Осталось' },
  { id: 'partial', label: 'Частично' },
  { id: 'input', label: 'Нужны данные' },
  { id: 'done', label: 'Выполнено' },
];

function summarize(groups) {
  const items = groups.flatMap(({ items }) => items);
  return {
    total: items.length,
    complete: items.filter(([status]) => status === 'done').length,
  };
}

function EvidenceSource({ source }) {
  const parts = source.split(' · ');
  return parts.map((part, index) => (
    <React.Fragment key={index}>
      {index > 0 && ' · '}
      {part.startsWith('Кадр') ? part.split(/(\d+:\d+)/u).map((word, wordIndex) => {
        const match = /^(\d+):(\d+)$/u.exec(word);
        return match ? <a key={wordIndex} href={`/source/task-video.mp4#t=${Number(match[1]) * 60 + Number(match[2])}`} target="_blank" rel="noreferrer">{word}</a> : word;
      }) : part}
    </React.Fragment>
  ));
}

function ChecklistGroup({ group, filter }) {
  const items = group.items.filter(([status]) => {
    if (filter === 'all') return true;
    return filter === 'open' ? status !== 'done' : status === filter;
  });
  if (!items.length) return null;

  return (
    <section className="checklist-group">
      <header>
        <h3>{group.title}</h3>
        {group.source && <span>{group.source}</span>}
      </header>
      <ul>
        {items.map(([status, title, note, acceptance, source]) => {
          const { label, icon: Icon } = statuses[status];
          return (
            <li key={title}>
              <span className="checklist-state" data-status={status}><Icon size={15} aria-hidden="true" />{label}</span>
              <div>
                <h4>{status === 'done' ? <del>{title}</del> : title}</h4>
                <p>{note}</p>
                {acceptance && <p><strong>Как проверить. </strong>{acceptance}</p>}
                {source && <p className="checklist-source"><EvidenceSource source={source} /></p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function RequirementsChecklist() {
  const [filter, setFilter] = useState('all');
  const spec = summarize(requirements);
  const engineering = summarize(engineeringControls);

  return (
    <article className="requirements-checklist" aria-labelledby="checklist-title">
      <header className="page-title">
        <h1 id="checklist-title"><ClipboardList size={21} aria-hidden="true" /> Чек-лист ТЗ</h1>
      </header>
      <section className="checklist-sources"><h2>Приёмка первого этапа · комплект документов</h2>
        <ul>{documentAcceptance.map(item => <li key={item}>{item}</li>)}</ul>
        <p>{phaseNote}</p>
        <a href={workbenchHash({section:'package', variantKey:'3500-G5'})}>Открыть комплект Ø3,500 G5</a>
      </section>
      <div className="checklist-tools">
        <div className="checklist-filters" role="group" aria-label="Фильтр по статусу">
          {filters.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>
        <p>Счётчик показывает выполненные пункты в указанном объёме. Заводская приёмка двух эталонных типоразмеров остаётся открытой.</p>
        <nav aria-label="Печатные формы для сверки">
          {['G5', 'G20'].map(grade => <a key={grade} className="text-button"
            href={workbenchHash({ variantKey: `3500-${grade}`, section: 'documents' })}>Формы Ø3,500 {grade}</a>)}
        </nav>
      </div>
      <div className="checklist-sections">
        <section className="checklist-sources" aria-label="Основание для приёмки">
          <h2>Основание для приёмки</h2>
          <p>Время кадра относится к видео длительностью 13:11. У расшифровки своя шкала до 14:51. Пометка «текст» отсылает к ней.</p>
          <nav aria-label="Исходные материалы">
            <a href="/source/task-video.mp4" target="_blank" rel="noreferrer">Видео постановки</a>
            <a href="/source/task-transcript.txt" target="_blank" rel="noreferrer">Расшифровка</a>
            <a href="/source/specification.txt" target="_blank" rel="noreferrer">Техническое задание</a>
            <a href="/source/calculation.xlsx" download>Расчётная книга</a>
            <a href="/source/technology.pdf" target="_blank" rel="noreferrer">Комплект карт</a>
            <a download="Приёмочный чек-лист.md" href={`data:text/markdown;charset=utf-8,${encodeURIComponent(checklistMarkdown())}`}>Скачать чек-лист</a>
          </nav>
        </section>
        <section aria-labelledby="checklist-spec-title">
          <header className="checklist-heading">
            <h2 id="checklist-spec-title">Требования проекта</h2>
            <span>Выполнено {spec.complete} из {spec.total} ({Math.round(spec.complete / spec.total * 100)}%)</span>
          </header>
          {requirements.map((group) => <ChecklistGroup key={group.title} group={group} filter={filter} />)}
        </section>
        <section aria-labelledby="checklist-engineering-title">
          <header className="checklist-heading">
            <h2 id="checklist-engineering-title">Управление программой</h2>
            <span>Выполнено {engineering.complete} из {engineering.total}</span>
          </header>
          {engineeringControls.map((group) => <ChecklistGroup key={group.title} group={group} filter={filter} />)}
        </section>
      </div>
    </article>
  );
}
