import { icon } from './icons.js'
const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem('wl.' + key))
  } catch {
    return null
  }
}
function save(key, value) {
  try {
    localStorage.setItem('wl.' + key, JSON.stringify(value))
  } catch {}
}
export let minimap = read('minimap') !== false
export function setMinimap(enabled) {
  minimap = !!enabled
  save('minimap', minimap)
}
const schema = {
  map: [
    [
      'Основные отметки',
      ['own', 'Моя позиция'],
      ['beam', 'Направление движения'],
      ['trail', 'След движения'],
      ['enemy', 'Противники'],
      [
        'scouts',
        'Мигающие отметки',
        'В танковых боях при включённом слое противников. Белый контур на карте.',
      ],
      ['ally', 'Союзники'],
      ['other', 'Точки и ориентиры'],
      ['ping', 'Жёлтые метки «!»', 'Отдельный слой на карте и в списке объектов'],
    ],
    [
      'Измерения',
      ['line', 'Линия до цели'],
      ['range', 'Расстояние на линии'],
      ['cursor', 'Расстояние под курсором', 'От вашей позиции до места наведения на карте'],
      ['pingRange', 'Дальность до «!» в верхней полосе', 'При включённом слое жёлтых меток'],
      ['objectives', 'Точки захвата в верхней полосе'],
      ['objectiveBases', 'Базы в верхней полосе', 'Не влияет на карту и список объектов'],
      ['rings', 'Кольца дальности'],
      ['grid', 'Координатная сетка'],
      ['scale', 'Масштаб в метрах'],
      ['north', 'Север на карте'],
    ],
  ],
  panels: [
    [
      'Моя техника',
      ['meCard', 'Показывать мою карточку'],
      ['meSector', 'Сектор'],
      ['meSpeed', 'Скорость по карте'],
      ['course', 'Курс'],
    ],
    [
      'Цель',
      ['inspector', 'Панель выбранной цели'],
      ['targetRange', 'Расстояние'],
      ['graph', 'График сближения'],
      ['azimuth', 'Азимут'],
      ['targetSpeed', 'Скорость цели или сектор'],
      ['eta', 'Время до неподвижной точки'],
    ],
    [
      'Интерфейс',
      ['contacts', 'Список объектов'],
      ['tools', 'Меню слоёв'],
      ['zoom', 'Кнопки масштаба и слежения'],
      ['compactReadout', 'Сводка при скрытой панели'],
      ['footer', 'Строка состояния'],
      ['journal', 'Вкладка журнала'],
      ['telemetry', 'Вкладка телеметрии'],
    ],
  ],
  gauges: [
    [
      'На карте',
      ['gauges', 'Показывать приборы'],
      ['trip', 'Пройденный путь'],
      ['peak', 'Максимальная скорость'],
      ['timer', 'Время наблюдения'],
    ],
    [
      'В телеметрии',
      ['motion', 'Движение'],
      ['fuel', 'Топливо и расход'],
      ['engine', 'Двигатели'],
      ['extra', 'Управление'],
    ],
  ],
  view: [
    [
      'Отображение',
      ['left', 'Панель слева'],
      ['dense', 'Компактный список'],
      ['large', 'Увеличенный текст'],
      ['auto', 'Километры от 1 000 м'],
      ['swap', 'Обменять цвета команд', 'Только для данных игры'],
    ],
  ],
}
const instruments = [
  ['ias', 'Приборная скорость'],
  ['tas', 'Истинная скорость'],
  ['altitude', 'Высота'],
  ['climb', 'Вертикальная скорость'],
  ['mach', 'Число Маха'],
  ['g', 'Перегрузка'],
  ['fuelPct', 'Остаток топлива'],
  ['fuelKg', 'Масса топлива'],
  ['fuelTime', 'Запас времени'],
  ['fuelRate', 'Расход'],
  ['throttle1', 'Тяга'],
  ['rpm1', 'Обороты'],
  ['oil1', 'Масло'],
  ['water1', 'Охлаждение'],
  ['flaps', 'Закрылки'],
  ['gear', 'Шасси'],
]
export const profiles = { auto: 'Авто', ground: 'Танки', air: 'Авиация' }
export let preference = Object.hasOwn(profiles, read('profile')) ? read('profile') : 'auto'
export let profile = preference === 'air' ? 'air' : 'ground'
export const settings = {}
const ranges = {
  size: [0.7, 1.6, 0.1, 'Размер значков'],
  shade: [0, 60, 1, 'Затемнение карты'],
  opacity: [45, 100, 1, 'Плотность фона панелей'],
}
const colors = ['#63e7c7', '#78c4ff', '#ffcd7d', '#c5abff', '#f2f6fc']
export function defaults(id) {
  const values = { shade: 15, size: 1, opacity: 95, accent: colors[0] }
  for (const tab of Object.values(schema))
    for (const [, ...fields] of tab) for (const [key] of fields) values[key] = true
  for (const key of ['rings', 'left', 'dense', 'large', 'swap', 'trip', 'peak', 'timer', 'gauges', 'auto'])
    values[key] = false
  for (const [key] of instruments) values[key] = ['ias', 'altitude', 'climb', 'fuelPct'].includes(key)
  values.objectiveBases = id === 'air'
  if (id === 'air') Object.assign(values, { gauges: true, auto: true })
  return values
}
function load(id) {
  profile = id
  const stored = read(id) || {}
  for (const [key, fallback] of Object.entries(defaults(id))) {
    let v = stored[key]
    if (ranges[key] && (v < ranges[key][0] || v > ranges[key][1])) v = null
    if (key === 'accent' && !colors.includes(v)) v = null
    settings[key] = typeof v === typeof fallback ? v : fallback
  }
}
load(profile)
export function setProfile(value) {
  if (Object.hasOwn(profiles, value)) {
    preference = value
    save('profile', value)
  }
}
export function syncProfile(data) {
  let selected = preference
  if (preference === 'auto') {
    const me = data?.objects?.find((p) => p.icon === 'Player')
    const army = data?.indicators?.valid ? data.indicators.army : ''
    const tag = String(me?.type || army || '').toLowerCase()
    selected = /aircraft|airplane|fighter|bomber|helicopter|^air$/.test(tag)
      ? 'air'
      : /tank|ground/.test(tag)
        ? 'ground'
        : data?.info?.valid
          ? profile
          : 'ground'
  }
  if (selected === profile) return false
  load(selected)
  return true
}
export function updateSetting(key, value) {
  if (!Object.hasOwn(settings, key)) return
  settings[key] = value
  save(profile, settings)
}
export function preset(name) {
  Object.assign(settings, defaults(profile))
  if (name === 'focus')
    Object.assign(settings, {
      meCard: false,
      trail: false,
      north: false,
      grid: false,
      contacts: false,
      graph: false,
      footer: false,
      gauges: false,
    })
  if (name === 'full')
    Object.assign(settings, { rings: true, gauges: true, trip: true, timer: true, peak: true, dense: true })
  save(profile, settings)
}
export function check(key, label, note = '') {
  return `<label class="check"><span>${label}${note ? '<small>' + note + '</small>' : ''}</span><input type="checkbox" data-setting="${key}" ${settings[key] ? 'checked' : ''}></label>`
}
export function settingsPanel(tab) {
  const nav = Object.entries({ map: 'Карта', panels: 'Панели', gauges: 'Приборы', view: 'Вид' })
    .map(([k, v]) => `<button data-config="${k}" aria-pressed="${k === tab}">${v}</button>`)
    .join('')
  const section = ([title, ...fields]) => `<h3>${title}</h3>${fields.map((args) => check(...args)).join('')}`
  let body = schema[tab].map(section).join('')
  if (tab === 'gauges') {
    if (profile === 'air') body += section(['Лётные приборы на карте', ...instruments])
    body +=
      '<p>На карте видны только доступные показатели. Путь и максимум скорости считаются по маркеру игрока.</p>'
  }
  if (tab === 'view') {
    const sample = colors
      .map(
        (c) =>
          `<button aria-label="Цвет ${c}" data-accent="${c}" style="background:${c}">${settings.accent === c ? icon('check', 18) : ''}</button>`,
      )
      .join('')
    body =
      `<h3>Цвет акцента</h3><div class="swatches">${sample}</div>` +
      Object.entries(ranges)
        .map(
          ([key, [min, max, step, label]]) =>
            `<label class="range">${label}<input data-setting="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${settings[key]}"></label>`,
        )
        .join('') +
      body
  }
  return `<label class="check capture-setting">
    <span>Считывать мини-карту игры<small>Когда 8111 не передаёт объекты, мигающие отметки или метку „!“. Обработка только видимых отметок окна War Thunder на этом компьютере.</small><small id="scanStatus"></small></span>
    <input type="checkbox" data-global="minimap" ${minimap ? 'checked' : ''}>
    </label><div class="profileNote">Профиль «${profiles[profile]}» · Автосохранение</div>
    <div class="segmented">${nav}</div>
    <div class="configBody">${body}</div>
    <div class="presets"><button data-preset="focus">Минимум</button><button data-preset="full">Подробно</button><button data-preset="default">Сбросить</button></div>`
}
