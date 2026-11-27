export const setupFields = [
  { name: 'machine', label: 'Оборудование' },
  { name: 'tool', label: 'Инструмент и его материал' },
  { name: 'instruction', label: 'Обозначение и редакция карты или инструкции' },
  { name: 'setup', label: 'Параметры наладки, единицы и диапазоны', multiline: true },
  { name: 'temperatureC', label: 'Температура в цехе, °C' },
  { name: 'coolantPercent', label: 'Концентрация СОЖ, %' },
  { name: 'filtration', label: 'Фильтрация СОЖ' },
  { name: 'conditions', label: 'Другие условия цеха', multiline: true },
  { name: 'note', label: 'Замечание технолога', multiline: true, comment: true },
];

export const controlFields = [
  { name: 'instrument', label: 'Средство измерения' },
  { name: 'controlMethod', label: 'Метод и периодичность контроля', multiline: true },
];

export const normFields = [
  { name: 'loadKg', label: 'Полная загрузка, кг', decimal: true },
  { name: 'cycleMinutes', label: 'Машинное время полной загрузки, мин', decimal: true },
  { name: 'partialMinutes', label: 'Машинное время неполной загрузки, мин', decimal: true },
  { name: 'setupMinutes', label: 'Время одной наладки, мин', decimal: true },
  { name: 'setupBasis', label: 'База отдельной нормы наладки', choices: [['batch', 'Один раз на партию'], ['load', 'На каждую загрузку']] },
  { name: 'normMachine', label: 'Оборудование по нормативу' },
  { name: 'normSource', label: 'Обозначение нормы и её редакция' },
];

export const conditionRanges = [
  { name: 'temperatureC', label: 'Температура в цехе, °C' },
  { name: 'coolantPercent', label: 'Концентрация СОЖ, %', min: 0, max: 100 },
  { name: 'filtration', label: 'Тонкость фильтрации СОЖ, мкм', min: 0 },
];

export const conditionFields = [
  ...conditionRanges.flatMap(({ name, label }) => [
    { name: name + 'Min', label: label + ' · от', decimal: true, appliesTo: name },
    { name: name + 'Max', label: label + ' · до', decimal: true, appliesTo: name },
  ]),
  { name: 'conditionSource', label: 'Документ и редакция диапазонов условий' },
];

export const applicabilityFieldKey = (name) => `field:${name}`;
