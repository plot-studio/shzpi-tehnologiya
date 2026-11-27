import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, BookOpen, ClipboardCheck, FileSpreadsheet, Files,
  Home, Layers, ListTree, PanelLeft, PencilRuler, Ruler, Settings2, SlidersHorizontal,
} from 'lucide-react';
import { DrawingReference, formatValue, SourceLinks, SourceReference, variantTitle } from './workbench-data';
import { workingDiameter } from './operation-parameters';

import steelBall from './steel-ball.png';

function BallIcon({ size = 15 }) {
  return <img className="cad-ball-icon" src={steelBall} alt="" width={size} height={size}/>;
}

const packageView = ['package', 'Комплект документов', BookOpen];
const views = [
  ['route', 'Маршрут', ListTree], ['sizes', 'Размеры', Ruler], ['product', 'Карточка изделия', BallIcon],
  ['setup', 'Наладка', SlidersHorizontal], ['control', 'Контроль', ClipboardCheck], ['documents', 'Печатные формы', Files],
];

export function CadMenu({ pages, active, workplace, grist, documents }) {
  const [query, setQuery] = useState('');
  const [tabs, setTabs] = useState([]);
  const current = pages.find(page => page.id === active);
  const href = current?.href;
  const label = current?.label;
  const icon = current?.icon;
  useEffect(() => {
    if (!href) return;
    setTabs(old => old.some(tab => tab.href === href) ? old : [...old, { href, label, icon }]);
  }, [href, label, icon]);
  function closeTab(target) {
    const remaining = tabs.filter(tab => tab.href !== target);
    if (target === href) window.location.hash = remaining.at(-1)?.href ?? workplace;
    setTabs(remaining);
  }
  const links = [['Рабочее место', workplace], ...pages.map(p => [p.label, p.href])];
  if (grist) links.push(['База Grist', grist]);
  if (documents) links.push(['Комплект PDF', documents.pdf], ['Скачать расчётную книгу', documents.xlsx]);
  const file = links;
  function jump(event) {
    event.currentTarget.closest('details')?.removeAttribute('open');
    setQuery('');
  }
  function items(entries) {
    return entries.map(([label, href]) => <a key={label} href={href} onClick={jump}
      download={href === documents?.xlsx || undefined} target={href === grist || href === documents?.pdf ? '_blank' : undefined} rel="noreferrer">{label}</a>);
  }
  const commands = [...[packageView, ...views].map(([key, label]) => [label, workSection(workplace, key)]), ...links]
    .filter(([label]) => label.toLowerCase().includes(query.trim().toLowerCase()));
  return <header className="cad-header">
    <div className="cad-menu">
      <span className="cad-mark"><PencilRuler size={15}/></span>
      {[['Файл', file], ['Технология', [['Рабочее место', workplace], ...[packageView, ...views].map(([section, label]) =>
        [label, workSection(workplace, section)])]]].map(([title, entries]) =>
        <details key={title} name="cad-menu" onBlur={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
        }} onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary').focus(); } }}>
          <summary>{title}</summary><div className="cad-pop">{items(entries)}</div>
        </details>)}
      <span className="cad-appname">АРМ технолога · Подшипниковые шарики</span>
      <div className="cad-command-search" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setQuery(''); }}>
        <input type="search" aria-label="Поиск команд" placeholder="Поиск команд" value={query}
          onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }} />
        {query.trim() && <div className="cad-pop">{commands.length ? items(commands) : 'Команда не найдена'}</div>}
      </div>
    </div>
    <nav className="cad-doc-tabs" aria-label="Рабочие вкладки"><a href={workplace} aria-current={active === 'work' ? 'page' : undefined}><Home size={14}/>Техпроцесс</a>
      {tabs.map(tab => <span className="cad-open-tab" key={tab.href}>
        <a href={tab.href} aria-current={href === tab.href ? 'page' : undefined}><tab.icon size={13}/>{tab.label}</a>
        <button type="button" onClick={() => closeTab(tab.href)} aria-label={'Закрыть вкладку «' + tab.label + '»'} title="Закрыть вкладку">×</button>
      </span>)}
    </nav>
  </header>;
}

function workSection(hash, section) {
  const params = new URLSearchParams(hash.split('?')[1]);
  if (section === 'product' || section === 'package') {
    params.delete('row');
    params.delete('step');
  }
  params.set('section', section);
  return '#workplace?' + params;
}

function Cmd({ icon: Icon, children, ...props }) {
  return <button type="button" {...props}><Icon size={15} aria-hidden="true"/>{children}</button>;
}

function Group({ title, children }) {
  return <div className="cad-group"><div>{children}</div><small>{title}</small></div>;
}

export function cadRows(route) {
  if (!route) return [];
  if (route.route.length) return route.route.map(row => ({ ...row, op: route.operations.find(op => op.step === row.operationStep) }));
  return route.operations.map(op => ({ code: String(op.step), name: op.stage, op,
    equipment: op.catalogMachine?.name, machineCell: op.catalogMachine?.cell }));
}

export function CadFrame({ variant, route, rows, row, section, picker, properties, children, onSection, onRow, status }) {
  const [collapsed, setCollapsed] = useState(false);
  const [filter, setFilter] = useState('');
  const [filterVariant, setFilterVariant] = useState(variant.key);
  if (filterVariant !== variant.key) { setFilterVariant(variant.key); setFilter(''); }
  const index = rows.indexOf(row);
  const matched = rows.filter(r => (r.code + ' ' + r.name).toLocaleLowerCase('ru').replaceAll('ё','е')
    .includes(filter.trim().toLocaleLowerCase('ru').replaceAll('ё','е')));
  const isFactory = Boolean(route?.route.length);
  function sectionCommand([id, label, icon]) {
    return <Cmd key={id} icon={icon} aria-pressed={section === id} onClick={() => onSection(id)}>{label}</Cmd>;
  }
  return <div className="cad-frame">
    <div className="cad-ribbon">
      <div className="cad-toolset">{views.slice(0,3).map(sectionCommand)}</div>
      <Group title="Подбор изделия">{picker}</Group>
      <Group title="Выбранная операция">{views.slice(3).map(sectionCommand)}</Group>
      <Group title="Первоисточники">
        {sectionCommand(packageView)}

        <a href={route?.sketchUrl || undefined} aria-disabled={!route?.sketchUrl} target="_blank" rel="noreferrer"><Layers size={15}/>Карта эскизов</a>
        <a href={row?.op?.sourceCell ? '#excel?cell=' + row.op.sourceCell : undefined} aria-disabled={!row?.op?.sourceCell}><FileSpreadsheet size={15}/>Расчётная книга</a>
      </Group>
      <Group title="Переход">
        <Cmd icon={ArrowLeft} disabled={index < 1} onClick={() => onRow(rows[index-1])}>Предыдущая</Cmd>
        <Cmd icon={ArrowRight} disabled={index + 1 >= rows.length} onClick={() => onRow(rows[index+1])}>Следующая</Cmd>
      </Group>
    </div>
    <div className={'cad-main' + (collapsed ? ' cad-collapsed' : '')}>
      <div className="cad-rail"><Cmd icon={PanelLeft} aria-label="Дерево документа" title="Дерево документа" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}/>
        {views.slice(0,3).map(([id,label,icon]) => <Cmd key={id} icon={icon} title={label} aria-label={label} onClick={() => onSection(id)}/>)}</div>
      <aside className="cad-side" hidden={collapsed}>
        <div className="cad-side-title"><ListTree size={15}/> Дерево документа</div>
        <label className="cad-filter"><input aria-label="Поиск операции в дереве" placeholder="Поиск по коду или операции" type="search" value={filter} onChange={e => setFilter(e.target.value)}/></label>
        <div className="cad-tree"><Cmd icon={BallIcon} onClick={() => onSection('product')}>Шарик {variantTitle(variant)}</Cmd>
          <details open key={variant.key}><summary>{isFactory ? 'Маршрутная карта' : 'Расчётные этапы'} ({rows.length})</summary>
            {matched.map(r => <button type="button" key={r.code} aria-current={r.code === row?.code} onClick={() => onRow(r)}>
              <Settings2 size={13}/><code>{r.code}</code>{r.name}</button>)}
            {!matched.length && <p>{filter ? 'Операции не найдены' : 'Нет операций'}</p>}
          </details>
        </div>
        <div className="cad-side-title">Параметры выделенного объекта</div>
        <dl className="cad-properties">{[['Операция', row?.name], ['Оборудование', row?.equipment], ['Группа', variant.groups?.join(', ')]].map(([k,v]) =>
          <div key={k}><dt>{k}</dt><dd>{v || 'Нет данных'}</dd></div>)}</dl>
        {properties}
      </aside>
      <section className="cad-work">
        <div className="cad-quick"><Cmd icon={PanelLeft} title="Панель дерева" aria-label="Панель дерева" onClick={() => setCollapsed(!collapsed)}/>
          <ListTree size={14}/><span>{variantTitle(variant)}</span><span className="cad-caption">Рабочее место технолога</span></div>
        <div className="cad-space"><article className="cad-sheet">{children}</article></div>
      </section>
    </div>{status}
  </div>;
}

export function CadRouteTable({ route, rows, row, variant, onRow, sizes }) {
  const other = route.equipmentReference;
  const box = useRef(null);
  useEffect(() => {
    const container = box.current;
    const selected = container?.querySelector('tr[data-selected="true"]');
    if (!selected) return;
    const top = selected.getBoundingClientRect().top - container.getBoundingClientRect().top;
    const header = container.querySelector('thead')?.offsetHeight || 0;
    if (top < header) container.scrollTop += top - header;
    else if (top + selected.offsetHeight > container.clientHeight) container.scrollTop += top + selected.offsetHeight - container.clientHeight;
  }, [row?.code, sizes]);

  return <><header className="cad-title"><div><h1>{sizes ? 'Размеры по этапам' : route.route.length ? 'Заводской технологический маршрут' : 'Расчётные этапы'}</h1>
    <p>Шарик {variantTitle(variant)} · {variant.groups?.join(', ')}</p></div><code>{route.routeName?.split(' · ')[0] || 'Расчётная книга'}</code></header>
    <div className="cad-routebox" ref={box}><table><thead><tr><th>{route.route.length && !sizes ? 'Код' : 'Этап'}</th><th>Операция</th>
      {sizes ? <><th>Размер по книге, мм</th><th>Карта эскизов</th></> : <th>Оборудование</th>}<th>После этапа, мм</th></tr></thead><tbody>
      {(sizes ? route.operations.map(op => ({ code: op.step, op, name: op.stage })) : rows).map(r => {
        const sketch = r.op?.settings.find(s => s.label === 'Размер по карте эскизов');
        const target = sizes ? rows.find(v => v.op?.id === r.op.id) : r;
        return <tr key={r.code} data-selected={Boolean(row && target?.code === row.code)}><td>{r.code}</td><td><button type="button" disabled={!target} onClick={() => { if (target) onRow(target); }}>{r.name}</button></td>
          {sizes ? <><td>{formatValue(r.op.diameterMm)} · <SourceReference cell={r.op.sourceCell}/></td><td>{sketch ? <>{sketch.value} · <SourceReference cell={sketch.cell}/></> : 'Нет привязки'}</td></> :
            <td>{r.equipment || (route.route.length ? 'Не указано в МК' : 'Нужна МК ' + variant.grade)} {r.machineCell && <SourceReference cell={r.machineCell}/>}</td>}
          <td>{r.op ? formatValue(workingDiameter(r.op), '—') : '—'}</td></tr>;
      })}
    </tbody></table></div>
    {!sizes && other && <details className="cad-ref"><summary>Оборудование из переданной МК · {other.grades.join(', ')}</summary>
      <p>{other.name} · применимость к {variant.grade} требует подтверждения.</p>
      <table><thead><tr><th>Операция</th><th>Оборудование</th><th>Источник</th></tr></thead><tbody>{other.rows.map(r =>
        <tr key={r.code}><td>{r.name}</td><td>{r.equipment}</td><td><a href={r.url} target="_blank" rel="noreferrer">МК · {r.code}</a></td></tr>)}</tbody></table></details>}
  </>;
}

export function ProductCard({ variant, route, picker, onOpen }) {
  return <section className="cad-product-card" aria-label="Карточка изделия">
    <header><img src={steelBall} width="92" height="92" alt="Стальной шарик"/>
      <div><h1>Шарик ГОСТ 3722-2014</h1><p>Шарики стальные</p></div></header>
    <div className="cad-product-fields">
      <section><h2>Конструкция и размеры</h2>{picker}<p>Группа · {variant.groups?.join(', ') || 'Требует сверки'}</p></section>
      <section><h2>Выбранный типоразмер</h2><p><strong>Шарик {variantTitle(variant)}</strong></p>
        {route && <p>{route.route.length ? `${route.route.length} операций по заводской карте` : `Расчётных этапов по книге: ${route.operations.length}`}</p>}
        <button type="button" className="button" onClick={onOpen} disabled={!route}>Открыть маршрут</button>
      </section>
    </div>
  </section>;
}

export function VariantDocuments({ route, workbook }) {
  const { variant, routeLinks, sketchUrl } = route;
  const applicable = link => !link.label.startsWith('КЭ ') || link.url === sketchUrl;
  const general = routeLinks.filter(applicable);
  return <>
    <header className="cad-title"><div><h1>Комплект документов</h1><p>Шарик {variantTitle(variant)}</p></div></header>
    <div className="cad-common cad-package">
      <h2>Чертёж изделия</h2>
      <p><DrawingReference variant={variant}/></p>
      <h2>Технологический процесс и маршрут</h2>
      <p>{route.routeName}</p><p className="small">{route.routeStatus}</p>
      <SourceLinks links={general} empty="Для выбранного исполнения заводской комплект не привязан."/>
      {route.route.length > 0 && <section><h2>Документы по операциям</h2>
        {route.route.map(row => <details key={row.code}>
          <summary>{row.code} · {row.name}</summary>
          <SourceLinks links={[{ label: 'Маршрутная карта · ' + row.code, url: row.url },
            ...row.sourceLinks.filter(link => link.url !== row.url && applicable(link))]}/>
        </details>)}
      </section>}
      <a href={workbook} download>Исходная расчётная книга Excel</a>
    </div>
  </>;
}

export function CommonOperation({ row, variant, section }) {
  return <section className="cad-common"><h2>{row.code} · {row.name}</h2><p>{row.equipment || 'Оборудование в карте не указано'}</p>
    {section !== 'route' && <p>{section === 'setup' ? 'Наладка' : 'Контроль'} · отдельные параметры для этой строки в переданном комплекте не привязаны.</p>}
    <details open><summary>Документы операции</summary><p>Чертёж изделия · <DrawingReference variant={variant}/></p>
      <SourceLinks links={[{label:'Маршрутная карта · ' + row.code, url:row.url}, ...row.sourceLinks ?? []]}/></details>
  </section>;
}
