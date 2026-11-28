import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, BookOpen, ClipboardCheck, FileSpreadsheet, Files,
  Home, Layers, ListTree, PanelLeft, Plus, Ruler, Settings2, SlidersHorizontal,
} from 'lucide-react';
import { DrawingReference, formatNominal, formatValue, SourceLinks, SourceReference, variantTitle } from './workbench-data';
import { workingDiameter } from './operation-parameters';

import steelBall from './steel-ball.png';
import plantLogo from './shzpi-logo.png';

function BallIcon({ size = 15 }) {
  return <img className="cad-ball-icon" src={steelBall} alt="" width={size} height={size}/>;
}

const views = [
  ['route', 'Маршрут', ListTree], ['sizes', 'Размеры', Ruler],
  ['documents', 'Печатные формы', Files],
];
const operationViews = [['operation', 'Параметры', Settings2], ['setup', 'Наладка', SlidersHorizontal], ['control', 'Контроль', ClipboardCheck]];
const openBallsKey = 'shzpi-open-balls';

export function CadMenu({ pages, active, workplace, grist, documents }) {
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
  const file = pages.filter(page => page.menu).map(page => [page.label, page.href]);
  if (grist) file.push(['База Grist', grist]);
  if (documents && file.length) file.push(['Комплект технологии (PDF)', '#pdf?page=1'], ['Скачать расчётную книгу (Excel)', documents.xlsx]);
  function jump(event) {
    event.currentTarget.closest('details')?.removeAttribute('open');
  }
  return <header className="cad-header">
    <div className="cad-menu">
      <span className="cad-logo" role="img" aria-label="Эмблема ШЗПИ" style={{ backgroundImage: `url(${plantLogo})` }}/>
      {file.length > 0 && <details name="cad-menu" onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
      }} onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary').focus(); } }}>
        <summary>Файл</summary><div className="cad-pop">{file.map(([label, href]) => <a key={label} href={href} onClick={jump}
          download={href === documents?.xlsx || undefined} target={href === grist ? '_blank' : undefined} rel="noreferrer">{label}</a>)}</div>
      </details>}
      <span className="cad-product">ШЗПИ · Технология</span>
      <span className="cad-appname"><strong>ОАО «Шумихинский завод подшипниковых иглороликов»</strong></span>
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

function Group({ title, end, children }) {
  return <div className="cad-group" role="group" aria-label={title}><div>{children}</div><small aria-hidden="true">{title}</small></div>;
}

export function cadRows(route) {
  if (!route) return [];
  if (route.route.length) return route.route.map(row => ({ ...row, op: route.operations.find(op => op.step === row.operationStep) }));
  return route.operations.map(op => ({ code: String(op.step), name: op.stage, op,
    equipment: op.catalogMachine?.name, machineCell: op.catalogMachine?.cell }));
}

const gradeNumber = (grade) => Number(grade.slice(1));

// Окно «Добавить шарик»: сначала номинальный диаметр (поиск по числу и сетка), затем степень точности.
// Исполнения без загруженного комплекта технологии видны, но выбрать их нельзя.
function AddBallDialog({ variants, opened, onAdd, onClose }) {
  const dialog = useRef(null);
  const [query, setQuery] = useState('');
  const [diameter, setDiameter] = useState(null);
  const [grade, setGrade] = useState(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  const diameters = [...new Set(variants.map(item => item.diameterUm))].sort((a, b) => a - b);
  const ready = new Set(variants.filter(item => item.available !== false).map(item => item.diameterUm));
  const number = (um) => (um / 1000).toFixed(3).replace('.', ',');
  const wanted = query.trim().replace('.', ',').replace(/^[Ø⌀]\s*/u, '');
  const shown = diameters.filter(um => number(um).startsWith(wanted) || number(um).includes(wanted));
  const grades = [...new Set(variants.map(item => item.grade))].sort((a, b) => gradeNumber(a) - gradeNumber(b));
  const atDiameter = variants.filter(item => item.diameterUm === diameter);
  const chosen = atDiameter.find(item => item.grade === grade && item.available !== false);
  const already = chosen && opened.includes(chosen);
  function pickDiameter(um) {
    setDiameter(um);
    const same = variants.find(item => item.diameterUm === um && item.grade === grade && item.available !== false);
    if (!same) setGrade(null);
  }
  return <dialog className="cad-dialog" ref={dialog} onClose={onClose} onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
    <form method="dialog" onSubmit={e => { e.preventDefault(); if (chosen) { onAdd(chosen); dialog.current.close(); } }}>
      <header><h2>Добавить шарик</h2><button type="button" aria-label="Закрыть" onClick={() => dialog.current.close()}>×</button></header>
      <section>
        <div className="cad-dialog-step"><h3>1. Номинальный диаметр, мм</h3>
          <input type="search" inputMode="decimal" autoFocus placeholder="Найти, например 3,5" aria-label="Найти номинальный диаметр"
            value={query} onChange={e => setQuery(e.target.value)}/></div>
        <div className="cad-dialog-grid" role="listbox" aria-label="Номинальный диаметр">
          {shown.map(um => <button type="button" key={um} role="option" aria-selected={um === diameter} disabled={!ready.has(um)}
            title={ready.has(um) ? undefined : 'Комплект технологии ещё не загружен'} onClick={() => pickDiameter(um)}>{number(um)}</button>)}
          {!shown.length && <p>Такого диаметра в каталоге нет.</p>}
        </div>
        <div className="cad-dialog-step"><h3>2. Степень точности по ГОСТ 3722-2014</h3></div>
        <div className="cad-dialog-grades" role="listbox" aria-label="Степень точности">
          {grades.map(name => {
            const pair = atDiameter.find(item => item.grade === name);
            const loaded = pair && pair.available !== false;
            return <button type="button" key={name} role="option" aria-selected={name === grade} disabled={!loaded}
              title={diameter == null ? 'Сначала выберите диаметр' : loaded ? undefined : 'Комплект технологии ещё не загружен'}
              onClick={() => setGrade(name)}>{name}</button>;
          })}
        </div>
        <p className="cad-dialog-note">Серым показаны исполнения, для которых комплект технологической документации ещё не загружен.
          Доступно {variants.filter(item => item.available !== false).length} из {variants.length}.</p>
      </section>
      <footer><span>{chosen ? <>Шарик {variantTitle(chosen)} · {chosen.groups?.join(', ')}</> : 'Выберите диаметр и степень точности'}</span>
        <button type="button" className="button button-secondary" onClick={() => dialog.current.close()}>Отмена</button>
        <button type="submit" className="button" disabled={!chosen}>{already ? 'Открыть' : 'Добавить'}</button></footer>
    </form>
  </dialog>;
}

export function CadFrame({ variant, variants, route, rows, row, section, properties, documents, children, onSection, onRow, onSelect, status }) {
  const [collapsed, setCollapsed] = useState(false);
  const [adding, setAdding] = useState(false);
  // Дерево можно очистить полностью: тогда рабочая область пуста до добавления шарика.
  const [cleared, setCleared] = useState(() => { try { return localStorage.getItem(openBallsKey + '-empty') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem(openBallsKey + '-empty', cleared ? '1' : '0'); } catch { /* не критично */ } }, [cleared]);
  const [filter, setFilter] = useState('');
  const [filterVariant, setFilterVariant] = useState(variant.key);
  if (filterVariant !== variant.key) { setFilterVariant(variant.key); setFilter(''); }
  // Дерево документа хранит несколько открытых шариков. Подбор в ленте меняет активный шарик,
  // «Добавить шарик» открывает ещё один рядом.
  const [openKeys, setOpenKeys] = useState(() => {
    try { return JSON.parse(localStorage.getItem(openBallsKey) || '[]'); } catch { return []; }
  });
  const previousKey = useRef(variant.key);
  useEffect(() => {
    const before = previousKey.current;
    previousKey.current = variant.key;
    setOpenKeys(old => old.includes(variant.key) ? old
      : old.includes(before) ? old.map(key => key === before ? variant.key : key) : [...old, variant.key]);
  }, [variant.key]);
  useEffect(() => {
    try { localStorage.setItem(openBallsKey, JSON.stringify(openKeys)); } catch { /* Список открытых шариков живёт до закрытия вкладки. */ }
  }, [openKeys]);
  const balls = cleared ? [] : (openKeys.includes(variant.key) ? openKeys : [...openKeys, variant.key])
    .map(key => variants.find(item => item.key === key)).filter(item => item && item.available !== false || item?.key === variant.key);
  function addBall(next) {
    if (!balls.includes(next)) setOpenKeys([...balls.map(item => item.key), next.key]);
    setCleared(false);
    onSelect(next.id);
  }
  function closeBall(target) {
    const rest = balls.filter(item => item !== target);
    setOpenKeys(rest.map(item => item.key));
    if (!rest.length) setCleared(true);
    else if (target.key === variant.key) onSelect(rest[0].id);
  }
  const index = rows.indexOf(row);
  const matched = rows.filter(r => (r.code + ' ' + r.name).toLocaleLowerCase('ru').replaceAll('ё','е')
    .includes(filter.trim().toLocaleLowerCase('ru').replaceAll('ё','е')));
  const isFactory = Boolean(route?.route.length);
  const shown = section === 'product' ? 'package' : section === 'route' && row ? 'operation' : section;
  function sectionCommand([id, label, icon]) {
    return <Cmd key={id} icon={icon} aria-pressed={shown === id} onClick={() => onSection(id)}>{label}</Cmd>;
  }
  return <div className={'cad-frame' + (cleared ? ' cad-empty' : '')}>
    <div className="cad-ribbon">
      <Group title="Изделие">
        <button type="button" className="cad-add-ball" onClick={() => setAdding(true)}><Plus size={15} aria-hidden="true"/>Добавить шарик</button>
      </Group>
      <Group title="Разделы">{views.map(sectionCommand)}</Group>
      <Group title={row ? 'Операция ' + row.code + ' · ' + row.name : 'Операция'}>
        {operationViews.map(sectionCommand)}
        <Cmd icon={ArrowLeft} disabled={index < 1} onClick={() => onRow(rows[index-1])}>Предыдущая</Cmd>
        <Cmd icon={ArrowRight} disabled={index + 1 >= rows.length} onClick={() => onRow(rows[index+1])}>Следующая</Cmd>
      </Group>
      <Group title="Первоисточники" end>
        <a href={documents?.pdf ? '#pdf?page=1' : undefined} aria-disabled={!documents?.pdf}><BookOpen size={15}/>Комплект карт</a>
        <a href={route?.sketchUrl || undefined} aria-disabled={!route?.sketchUrl} target="_blank" rel="noreferrer"><Layers size={15}/>Карта эскизов</a>
        {row?.op?.sourceCell
          ? <a href={'#excel?cell=' + row.op.sourceCell}><FileSpreadsheet size={15}/>Расчётная книга</a>
          : <a href="#excel?"><FileSpreadsheet size={15}/>Расчётная книга</a>}
      </Group>
    </div>
    <div className={'cad-main' + (collapsed ? ' cad-collapsed' : '')}>
      <aside className="cad-side" hidden={collapsed}>
        <div className="cad-side-title"><ListTree size={15}/> Дерево документа</div>
        <label className="cad-filter"><input aria-label="Поиск операции в дереве" placeholder="Поиск по коду или операции" type="search" value={filter} onChange={e => setFilter(e.target.value)}/></label>
        <div className="cad-tree">
          {balls.map(ball => <React.Fragment key={ball.key}>
            <div className="cad-ball-row" data-active={ball.key === variant.key}>
              <Cmd icon={BallIcon} onClick={() => ball.key === variant.key ? onSection('package') : onSelect(ball.id)}>Шарик {variantTitle(ball)}</Cmd>
              {<button type="button" className="cad-ball-close" title="Убрать из дерева"
                aria-label={'Убрать из дерева шарик ' + variantTitle(ball)} onClick={() => closeBall(ball)}>×</button>}
            </div>
            {ball.key === variant.key && <details open><summary>{isFactory ? 'Маршрутная карта' : 'Расчётные этапы'} ({rows.length})</summary>
              {matched.map(r => <button type="button" key={r.code} aria-current={r.code === row?.code} onClick={() => onRow(r)}>
                <Settings2 size={13}/><code>{r.code}</code>{r.name}</button>)}
              {!matched.length && <p>{filter ? 'Операции не найдены' : 'Нет операций'}</p>}
            </details>}
          </React.Fragment>)}
          {cleared && <p className="cad-tree-empty">В дереве пока нет шариков.</p>}
        </div>
        <div className="cad-side-title">Параметры выделенного объекта</div>
        <dl className="cad-properties">{[['Операция', row ? row.code + ' · ' + row.name : 'Не выбрана'], ['Оборудование', row ? row.equipment : '—'], ['Группа', variant.groups?.join(', ')]].map(([k,v]) =>
          <div key={k}><dt>{k}</dt><dd>{v || 'Нет данных'}</dd></div>)}</dl>
        {properties}
      </aside>
      <section className="cad-work">
        <div className="cad-quick"><Cmd icon={PanelLeft} title="Показать или скрыть дерево" aria-label="Показать или скрыть дерево" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}/>
          {!cleared && <><BallIcon size={14}/><span>Шарик {variantTitle(variant)}</span>{row && <span>› {row.code} · {row.name}</span>}</>}</div>
        <div className="cad-space">{cleared
          ? <div className="cad-blank"><img src={steelBall} width="72" height="72" alt=""/><h2>Добавьте шарик</h2>
              <p>Выберите номинальный диаметр и степень точности — программа откроет маршрут, размеры по операциям, наладку и контроль.</p>
              <button type="button" className="button" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true"/>Добавить шарик</button></div>
          : <article className="cad-sheet">{children}</article>}</div>
      </section>
    </div>{status}
    {adding && <AddBallDialog variants={variants} opened={balls} onAdd={addBall} onClose={() => setAdding(false)}/>}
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

export function ProductCard({ variant, route, onOpen }) {
  const facts = [['Номинальный диаметр', formatNominal(variant.diameterUm)], ['Степень точности', variant.grade],
    ['Группа по расчётной книге', variant.groups?.join(', ') || 'Требует сверки'],
    ['Техпроцесс', route?.routeName?.split(' · ')[0] || '—'],
    ['Операций в маршруте', route ? (route.route.length || route.operations.length) : '—']];
  return <section className="cad-product-card" aria-label="Карточка изделия">
    <header><img src={steelBall} width="92" height="92" alt=""/>
      <div><h1>Шарик {variantTitle(variant)}</h1><p>ГОСТ 3722-2014 · шарики для подшипников качения</p></div>
      <button type="button" className="button" onClick={onOpen} disabled={!route}>Открыть маршрут</button></header>
    <dl className="cad-product-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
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
