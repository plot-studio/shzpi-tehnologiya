import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { requestJson, SourceLinks } from './workbench-data';

function DecisionForm({ variantId, issue, links, onSave }) {
  const [status, setStatus] = useState({});
  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (status.pending) return;
    const fields = Object.fromEntries(new FormData(form));
    setStatus({ pending: true });
    try {
      const record = await requestJson('/api/review-decisions/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variantId, version: issue.version, ...fields }),
      }, 'Не удалось сохранить черновое решение.');
      onSave(record);
      form.reset();
      setStatus({ saved: true });
    } catch (error) {
      setStatus({ error: error.message });
    }
  }
  return (
    <form className="draft-form" onSubmit={save}>
      <p>{issue.detail}</p>
      <SourceLinks links={links} />
      <fieldset disabled={status.pending}>
        <legend>Черновое решение</legend>
        {issue.sharedOperation && <label className="field">Область предложения
          <select name="scope" defaultValue="variant">
            <option value="variant">Только выбранный типоразмер</option>
            <option value="operation">Все пары с операцией {issue.sharedOperation.code} и этой редакцией ТИ {issue.sharedOperation.document}</option>
          </select>
        </label>}
        <label className="field">Имя автора (со слов пользователя)<input name="author" required maxLength={120} /></label>
        <label className="field">Предлагаемое решение<textarea name="proposal" required maxLength={2000} /></label>
        <label className="field">Обоснование по источникам<textarea name="reason" required maxLength={2000} /></label>
        <button type="submit" className="button">{status.pending ? 'Сохраняем…' : 'Записать предложение в журнал'}</button>
      </fieldset>
      {status.error && <p role="alert" className="error-text">{status.error}</p>}
      {status.saved && <p role="status">Черновое решение сохранено.</p>}
    </form>
  );
}

export function ReviewDecisions({ variant }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await requestJson(`/api/review-decisions?id=${variant.id}`, {}, 'Не удалось загрузить журнал решений.');
      setData(result);
      setSelected((value) => result.issues.some(({ version }) => version === value) ? value : result.issues[0]?.version ?? '');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }
  const issue = data?.issues.find(({ version }) => version === selected);
  function add(record) {
    setData((current) => ({ ...current, history: [record, ...current.history.filter(({ id }) => id !== record.id)] }));
  }
  return (
    <details className="content-block" onToggle={(event) => {
      if (event.target === event.currentTarget && event.currentTarget.open && !data && !loading) load();
    }}>
      <summary><strong>Журнал решений по расхождениям</strong> <ChevronDown size={16} aria-hidden="true" /></summary>
      <p className="small">Предложения для этого типоразмера передаются на согласование. Выпуск требует отдельного утверждения заводом.</p>
      <button type="button" className="text-button" disabled={loading} onClick={load}>{loading ? 'Загружаем…' : 'Обновить журнал'}</button>
      {error && <p role="alert" className="error-text">{error}</p>}
      {data?.warning && <p role="alert">{data.warning}</p>}
      {data && (issue ? <>
        <label className="field">Расхождение
          <select value={selected} onChange={(event) => setSelected(event.target.value)}>
            {data.issues.map((item) => <option key={item.version} value={item.version}>
              {item.label}{item.decisionKey.startsWith('document:') && ` · ${item.detail.slice(0, 80)}…`}
            </option>)}
          </select>
        </label>
        <DecisionForm key={issue.version} variantId={variant.id} issue={issue} links={issue.liveLinks} onSave={add} />
      </> : !data.warning && <p>В проверенном комплекте для этой пары расхождений для записи нет.</p>)}
      {data && <section>
        <h4>История решений · {data.history.length}</h4>
        {!data.history.length && <p className="small">Предложений пока нет.</p>}
        {data.history.map(({ id, createdAt, author, proposal, reason, evidence, scope }) => (
          <article className="content-block" key={id}>
            <h5>{evidence.label} · черновик</h5>
            <p>{new Date(createdAt).toLocaleString('ru-RU')} · Автор со слов пользователя: {author}</p>
            <p><strong>Предложение</strong> · {proposal}</p>
            <p><strong>Обоснование</strong> · {reason}</p>
            <p>{scope ? `Общая операция ${scope.code} · ТИ ${scope.document} · записано из ${evidence.variantKey}` : `Только типоразмер ${evidence.variantKey}`}</p>
            <p>{evidence.detail}</p>
            <p className="small">Версия свидетельства {evidence.version.slice(0, 12)} · {data.issues.some(item => scope ? item.sharedOperation?.version === scope.version : item.version === evidence.version)
              ? 'совпадает с текущей сверкой' : 'требуется повторная сверка'}</p>
            <SourceLinks links={evidence.references} />
          </article>
        ))}
      </section>}
    </details>
  );
}
