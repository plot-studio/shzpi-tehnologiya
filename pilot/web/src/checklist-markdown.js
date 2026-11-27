import { engineeringControls, requirements, documentAcceptance, phaseNote } from './requirements-data.js';

const labels = { done: 'Выполнено', partial: 'Частично', input: 'Нужны данные', todo: 'Предстоит' };

export function checklistMarkdown() {
  const items = requirements.flatMap(group => group.items);
  const counts = Object.entries(labels).map(([status, label]) => [label, items.filter(item => item[0] === status).length]);
  const lines = [
    '# Приёмочный чек-лист рабочего места технолога', '',
    'Пилот ОАО «Шумихинский завод подшипниковых иглороликов». Эталонные пары — Ø3,500 мм G5 и G20.', '',
    '## Приёмка первого этапа · комплект документов', '', ...documentAcceptance.map(item => '- ' + item), '', phaseNote, '',
    `Основных требований: ${items.length}. ${counts.filter(([, n]) => n).map(([label, n]) => `${label} — ${n}`).join('. ')}.`, '',
    'Метки «кадр» даны по видео длительностью 13:11. Метки «текст» даны по расшифровке, которая заканчивается на 14:51.', '',
    '[Видео](тз%20по%20шарикам.mp4) · [Расшифровка](разовор%20по%20шарикам.txt) · [ТЗ](Техническое%20задание.md) · [Книга Excel](Таблица%20расчетная%20с%20одной%20операцией%20шлифования.xlsx) · [Комплект PDF](Весь%20копмлект%20в%20пдф.pdf)', '',
  ];
  for (const [title, groups] of [['Требования проекта', requirements], ['Инженерные проверки пилота', engineeringControls]]) {
    lines.push(`## ${title}`, '');
    for (const group of groups) {
      lines.push(`### ${group.title}`, '');
      for (const [status, name, note, test, source] of group.items) {
        lines.push(`- [${status === 'done' ? 'x' : ' '}] **${name}** · ${labels[status]}. ${note}`);
        if (test) lines.push(`  - Проверка. ${test}`);
        if (source) lines.push(`  - Основание. ${source}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}
