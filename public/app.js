import { demo } from './demo.js'
import { FlightComputer, flightDemo } from './flight.js'
import {
  profiles,
  profile,
  preference,
  setProfile,
  syncProfile,
  updateSetting,
  preset,
  settings,
  settingsPanel,
  check,
} from './preferences.js'
import { nearestEnemies, routeLength, gridPoint } from './measure.js'
import { BattleMap } from './map.js'
import { dimensions, distance, sector, lengthText, bearing, heading, azimuth, Tracks } from './logic.js'
import { icon, esc } from './icons.js'
import { $, fill, button, metric, speed, badge, inspector, showFeed, telemetry } from './panels.js'

document
  .querySelectorAll('[data-icon]')
  .forEach((i) => i.replaceWith(document.createRange().createContextualFragment(icon(i.dataset.icon))))
let config = 'panels',
  flight = new FlightComputer(),
  stats = {},
  pending = null
function synthetic(t) {
  if (profile === 'ground') return demo(t)
  const frame = { ...demo(t, true), ...flightDemo(t) }
  frame.indicators.compass = heading(frame.objects[0])
  return frame
}
const map = new BattleMap($('surface'), mapAction)
const groups = ['enemy', 'ally', 'other']
const groupNames = { enemy: 'Противники', ally: 'Союзники', other: 'Метки' }
const tools = {
  pin: 'Укажите место для метки',
  enemy: 'Укажите замеченную позицию противника',
  move: 'Укажите новое место для метки',
  self: 'Укажите свою позицию на карте',
  ruler: 'Укажите начало маршрута',
}
let gridCell = 5
const model = { settings, visible: [], ruler: [], trail: [], d: null, demo: false, tool: '' }
let data = null,
  live = null,
  page = 'battle',
  group = 'enemy',
  selection = '',
  manual = null,
  pins = [],
  pinId = 0
let tracks = new Tracks(),
  objects = [],
  samples = [],
  identity = '',
  timer,
  sortAsc = true
let mode = 'auto',
  started = false,
  paused = false,
  elapsed = 0,
  tickAt = performance.now()
let feed = false,
  filter = 'all',
  baseline = {},
  activeModal = ''
const toggle = (el, on) => el.setAttribute('aria-pressed', String(!!on))
const targetDistance = (p) => distance(model.me, p, model.d)
const fmt = (m) => lengthText(m, settings.auto)
function notice(msg) {
  clearTimeout(timer)
  $('toast').hidden = false
  $('toast').textContent = msg
  timer = setTimeout(() => ($('toast').hidden = true), 3200)
}
function clearSelection() {
  selection = ''
  samples = []
  model.target = null
  if (model.tool === 'move') tool('')
}
function choose(p) {
  clearSelection()
  if (p) {
    group = p.group
    selection = p.key
    updateSetting(group, true)
    model.target = p
    $('toast').hidden = true
  }
  tool('')
}
function tool(name) {
  model.tool = name
  model.ruler = []
  map.hover = null
  $('surface').style.cursor = name ? 'crosshair' : ''
  $('layerMenu').hidden = true
  $('layers').setAttribute('aria-expanded', 'false')
}
function reset(key) {
  identity = key
  clearSelection()
  manual = null
  pins = []
  pinId = 0
  objects = []
  group = 'enemy'
  tracks = new Tracks()
  model.trail = []
  baseline = {}
  model.me = null
  flight = new FlightComputer()
  stats = { trip: 0, peak: 0, start: null }
  tool('')
  map.reset()
  map.background(null)
  $('toast').hidden = true
  if (['rename', 'grid'].includes(activeModal)) $('dialog').close()
}
function ingest(frame, isDemo) {
  if (!isDemo && syncProfile(frame)) {
    if (activeModal === 'settings') drawSettings()
    flight = new FlightComputer()
    if (model.target?.kind !== 'pin') clearSelection()
  }
  model.air = profile === 'air'
  const d = dimensions(frame?.info)
  const key = d
    ? isDemo
      ? 'demo-' + profile
      : JSON.stringify([
          frame.info.map_generation,
          frame.info.map_min,
          frame.info.map_max,
          frame.info.grid_steps,
        ])
    : 'empty'
  if (pending && Date.now() - pending.at >= 12000) pending = null
  if (!frame?.info && identity && identity !== 'empty' && !model.demo) {
    pending = { key: identity, at: Date.now(), pins, pinId, manual, ruler: model.ruler, selection }
  } else if (isDemo || frame?.info?.valid === false) pending = null
  const changed = key !== identity
  if (changed) reset(key)
  if (pending && d) {
    if (key === pending.key && Date.now() - pending.at < 12000) {
      ;({ pins, pinId, manual } = pending)
      if (pins.some((p) => p.key === pending.selection)) selection = pending.selection
      model.ruler = pending.ruler
      if (model.ruler.length) model.tool = 'ruler'
      group = pins.find((p) => p.key === selection)?.group || 'other'
    }
    pending = null
  }
  data = frame
  model.demo = isDemo
  model.d = d
  model.readings = []
  if (!d) {
    render()
    return
  }
  if (model.air) {
    flight.update(frame)
    model.readings = flight.metrics()
  }
  if (stats.start === null) stats.start = frame.at
  map.background(isDemo ? '/terrain.webp' : '/api/map?gen=' + (frame.info.map_generation ?? -1))
  const incoming = tracks.update(frame.objects, frame.at, d, settings.swap && !isDemo)
  const player = incoming.find((p) => p.group === 'player')
  objects = incoming.filter((p) => p.group !== 'player')
  if (player) {
    if (model.me?.key === player.key) stats.trip += distance(model.me, player, d)
    if (Number.isFinite(player.speed)) stats.peak = Math.max(stats.peak, player.speed)
    if (manual || model.tool === 'self') {
      manual = null
      tool('')
      notice('Игра передаёт вашу позицию')
    }
    const last = model.trail.at(-1)
    if (last && model.me?.key !== player.key) model.trail = []
    if (!last || distance(last, player, d) > 2) model.trail.push({ x: player.x, y: player.y })
    model.trail = model.trail.slice(-160)
  } else model.trail = []
  model.me = player || manual
  if (changed) {
    if (isDemo && settings.enemy) choose(objects.find((p) => p.group === 'enemy'))
    else if (!objects.some((p) => p.group === 'enemy')) group = 'other'
  }
  if (selection) {
    const p = [...pins, ...objects].find((p) => p.key === selection)
    if (!p) {
      clearSelection()
      notice('Метка пропала или изменилась. Выберите цель заново.')
    } else {
      model.target = p
      const m = targetDistance(p)
      if (m === null) samples = []
      else if (frame.at !== samples.at(-1)?.at) {
        samples.push({ at: frame.at, m })
        samples = samples.filter((q) => frame.at - q.at <= 20000).slice(-100)
      }
    }
  }
  if (!isDemo && feed)
    for (const [key, items] of Object.entries({
      events: frame.hud?.events,
      damage: frame.hud?.damage,
      chat: frame.chat,
    })) {
      if (!Array.isArray(items)) continue
      const latest = items.reduce((max, i) => (Number.isFinite(i.id) ? Math.max(max, i.id) : max), -1)
      if (baseline[key] === undefined || baseline[key] > latest) baseline[key] = latest
    }
  if (activeModal === 'grid' && $('dialog').open && $('sectorInput')) {
    const selfButton = $('gridActions').querySelector('[data-action=gridSelf]')
    if (selfButton) selfButton.hidden = !!model.me && !model.me.manual
    gridPreview()
  }
  render()
}
function useMode(next) {
  if (mode === next) {
    $('dialog').close()
    return
  }
  mode = next
  paused = false
  elapsed = 0
  tickAt = performance.now()
  if ($('dialog').open) $('dialog').close()
  if (next === 'demo') {
    syncProfile(null)
    ingest(synthetic(0), true)
  } else ingest(live, false)
}
async function poll() {
  const requestFeed = feed && !model.demo
  const start = performance.now()
  try {
    const response = await fetch('/api/snapshot' + (requestFeed ? '?feed=1' : ''), {
      signal: AbortSignal.timeout(2200),
      cache: 'no-store',
    })
    if (!response.ok) throw new Error()
    live = await response.json()
  } catch {
    live = null
  }
  if (mode === 'auto' && dimensions(live?.info)) mode = 'live'
  if (mode === 'live') ingest(live, false)
  else if (!started) ingest(synthetic(0), true)
  started = true
  if (activeModal === 'source' && $('dialog').open) sourceContent()
  if (mode !== 'live' && paused) render()
  setTimeout(
    poll,
    Math.max(20, (mode === 'live' && live?.online ? 260 : 1400) - (performance.now() - start)),
  )
}
setInterval(() => {
  const now = performance.now()
  if (model.demo && !paused) {
    elapsed += Math.min(0.5, (now - tickAt) / 1000)
    ingest(synthetic(elapsed), true)
  }
  tickAt = now
}, 250)
function addPin(pt, enemy = false) {
  const id = ++pinId
  const pin = {
    ...pt,
    key: 'pin' + id,
    name: (enemy ? 'Противник ' : 'Метка ') + id,
    kind: 'pin',
    group: enemy ? 'enemy' : 'other',
  }
  pins.push(pin)
  choose(pin)
}
function setPosition(pt) {
  manual = { ...pt, manual: true, kind: 'player', group: 'player', key: 'manual', name: 'Вы' }
  model.me = manual
  samples = []
  tool('')
  if (!selection) notice('Теперь укажите цель на карте')
}
function pick(p) {
  if (!p) return
  choose(p)
  const q = map.pos(p)
  if (q.x < 42 || q.y < 42 || q.x > map.w - 42 || q.y > map.h - 42) map.locate(p)
}
function enemies() {
  return settings.enemy
    ? nearestEnemies(model.me, [...pins, ...objects], model.d, model.air ? 'air' : 'tank')
    : []
}
function selectEnemy(step = 0) {
  if (!settings.enemy) {
    updateSetting('enemy', true)
    notice('Слой противников включён')
  }
  const list = enemies()
  if (!model.me) {
    tool('self')
    notice('Сначала укажите свою позицию')
    return
  }
  if (!list.length) {
    tool('enemy')
    notice('Нет доступных противников. Можно отметить позицию вручную.')
    return
  }
  const i = list.findIndex((p) => p.key === selection)
  const chosen = list[!step || i < 0 ? 0 : (i + step + list.length) % list.length]
  pick(chosen)
  render()
  const el = document.querySelector('[data-pick="' + chosen.key + '"]')
  if (el) $('list').scrollTop += el.getBoundingClientRect().top - $('list').getBoundingClientRect().top
}
function mapAction(action, args) {
  if (action === 'cancel') {
    if (model.tool) tool('')
    else clearSelection()
  } else {
    const { p, pt, shift } = args
    if (model.tool === 'ruler') {
      const last = model.ruler.at(-1),
        v = p ? { x: p.x, y: p.y } : pt
      if (!last || distance(last, v, model.d) > 0.5) model.ruler.push(v)
    } else if (model.tool === 'move' && model.target?.kind === 'pin') {
      Object.assign(model.target, pt)
      samples = []
      tool('')
    } else if (model.tool === 'enemy') addPin(pt, true)
    else if (model.tool === 'self' || ((!model.me || (model.me.manual && shift)) && model.tool !== 'pin'))
      setPosition(pt)
    else if (model.tool === 'pin' || !p) addPin(pt)
    else choose(p)
  }
  render()
}
function layout() {
  const s = settings,
    root = document.documentElement
  root.style.setProperty('--mint', s.accent)
  root.style.setProperty('--opacity', s.opacity + '%')
  for (const name of ['left', 'dense', 'large']) document.body.classList.toggle(name, s[name])
  const hide = (selector, on) => (document.querySelector(selector).hidden = !on)
  hide('.selection', s.inspector)
  hide('.contacts', s.contacts)
  hide('#bottom', s.footer)
  hide('.maptools', s.tools)
  hide('.zoom', s.zoom)
  hide('.north', s.north)
  hide('[data-page=journal]', s.journal)
  hide('[data-page=data]', s.telemetry)
  $('battle').classList.toggle('noSidebar', !s.contacts && !s.inspector)
  if (!s.journal && feed) {
    feed = false
    baseline = {}
    if (data && !model.demo) {
      data.hud = null
      data.chat = null
    }
  }
  if ((page === 'journal' && !s.journal) || (page === 'data' && !s.telemetry)) showPage('battle')
  fill(
    $('profile'),
    icon(profile === 'air' ? 'air' : 'tank', 20) +
      '<span>' +
      profiles[profile] +
      '</span>' +
      icon('down', 14),
  )
}
function gauges() {
  const s = settings
  const rows = model.readings?.filter((row) => s[row.key]) || []
  if (s.trip && model.me && !manual) rows.push({ label: 'Путь', value: fmt(stats.trip) })
  if (s.peak && model.me && !manual)
    rows.push({ label: 'Максимум', value: Math.round(stats.peak) + ' км/ч' })
  if (s.timer && data) {
    const time = Math.max(0, Math.floor((data.at - stats.start) / 1000))
    rows.push({
      label: 'На карте',
      value: Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0'),
    })
  }
  $('instruments').hidden = !model.d || !s.gauges || !rows.length
  if (!$('instruments').hidden)
    fill($('instruments'), rows.map((row) => metric(esc(row.label), esc(row.value))).join(''))
}
function render() {
  const { d, me, target, tool: active, ruler, demo: isDemo } = model
  layout()
  fill(document.querySelector('[data-tool=enemy]'), model.air ? icon('air') : icon('tank'))
  $('mode').className = isDemo ? 'demo' : d ? 'connected' : ''
  $('modeName').textContent = isDemo ? 'Демо-режим' : d ? 'В бою' : live?.online ? 'В ангаре' : 'Нет связи'
  $('pause').hidden = !isDemo
  $('pause').title = paused ? 'Продолжить демо' : 'Пауза демо'
  $('pause').setAttribute('aria-label', $('pause').title)
  fill($('pause'), icon(paused ? 'play' : 'pause', 17))
  if (page === 'journal') {
    showFeed(data, isDemo, feed, filter, baseline)
    return
  }
  if (page === 'data') {
    telemetry(data, model, live)
    return
  }
  gauges()
  const all = [...pins, ...objects]
  model.visible = all.filter((p) => settings[p.group])
  map.set(model)
  $('compactTarget').hidden = !target || !me || !settings.compactReadout
  if (me && target)
    fill(
      $('compactTarget'),
      `<div><b>${esc(target.name)}</b><small>${sector(target, d)} · ${azimuth(bearing(me, target, d))}</small></div>
    <strong>${fmt(targetDistance(target))}</strong>`,
    )
  $('viewport').classList.toggle('inactive', !d)
  $('waiting').hidden = !!d
  if (!d)
    fill(
      $('waiting'),
      `<div>${icon('live', 38)}<h2>${live?.online ? 'Ожидание карты' : 'Нет связи с игрой'}</h2>
    <p>${live?.online ? 'Начните выезд в War Thunder. Карта откроется автоматически.' : live ? 'Запустите War Thunder. Проверяем localhost:8111.' : 'Проверьте, запущен ли сервер WarLogic. Подключение повторится автоматически.'}</p>
    ${button('demo', 'Открыть демо', 'play', 'primary')}</div>`,
    )
  $('selfInfo').hidden = !d || !settings.meCard
  if (d)
    fill(
      $('selfInfo'),
      !me
        ? button('position', 'Указать мою позицию', 'arrow', 'setme')
        : `<button data-action="${me.manual ? 'position' : 'center'}" title="${me.manual ? 'Указать новую позицию' : 'Следить за своей машиной'}">
    <i class="you">${icon('arrow', 24)}</i><div class="me-name">${me.manual ? 'Вы · вручную' : 'Вы'}${settings.meSector ? '<small>Сектор ' + sector(me, d) + '</small>' : ''}</div>
    ${me.manual ? '<span class="reposition">Переместить</span>' : (settings.meSpeed ? metric('Скорость', speed(me)) : '') + (settings.course ? metric('Курс', azimuth(heading(me))) : '')}</button>`,
    )
  document.querySelectorAll('[data-tool]').forEach((b) => {
    toggle(b, b.dataset.tool === active)
    b.hidden = b.dataset.tool === 'self' && !!me && !me.manual
  })
  toggle(document.querySelector('.zoom [data-action="center"]'), map.follow)
  $('hint').hidden = !active && $('surface').dataset.image !== 'error'
  let tip = tools[active] || 'Фон карты недоступен. Повторяем загрузку…'
  if (active === 'ruler' && ruler.length === 1) tip = 'Укажите конец отрезка'
  if (ruler.length >= 2)
    tip = `Маршрут · ${fmt(routeLength(ruler, d))} · ${azimuth(bearing(ruler.at(-2), ruler.at(-1), d))}`
  fill(
    $('hint'),
    esc(tip) +
      (ruler.length ? button('undo', 'Назад') : '') +
      (active
        ? '<button data-action="cancel" aria-label="Закрыть инструмент">' + icon('close', 17) + '</button>'
        : ''),
  )
  document.querySelector('[data-action="clear"]').hidden = !target
  fill($('selected'), inspector(model, samples))
  $('count').textContent = all.length
  document.querySelectorAll('[data-group]').forEach((b) => toggle(b, b.dataset.group === group))
  const sorted = all
    .filter((p) => p.group === group)
    .sort((a, b) => (targetDistance(a) - targetDistance(b)) * (sortAsc ? 1 : -1))
  const near = group === 'enemy' && enemies()[0]
  $('quick').hidden = !d || group !== 'enemy' || !settings.quick
  fill(
    $('quick'),
    near
      ? `<button data-action="nearest" title="Ближайшая отметка в этом профиле (N)">${icon('target', 17)}Ближайший${near.kind === 'pin' ? ' · метка' : ''}<b>${fmt(targetDistance(near))}</b></button>` +
          `<button data-action="previous" title="Предыдущий (←)" aria-label="Предыдущий противник">${icon('right', 16)}</button><button data-action="next" title="Следующий (→)" aria-label="Следующий противник">${icon('right', 16)}</button>`
      : button('enemy', 'Отметить противника', 'tank'),
  )
  const list = sorted
    .map(
      (p) => `<button class="entry" data-pick="${p.key}" aria-pressed="${p === target}">
    ${badge(p)}<span class="objectName">${esc(p.name)}</span><span class="cell">${sector(p, d)}</span>
    <b>${fmt(targetDistance(p))}</b>${icon('right', 15)}</button>`,
    )
    .join('')
  const empty = !d
    ? 'Ожидание карты'
    : !objects.length
      ? 'Игра не передаёт координаты объектов. Добавьте метки вручную.'
      : group === 'other'
        ? 'Здесь появятся точки карты и ваши метки.'
        : 'В этой категории пока нет отметок.'
  const guide =
    group === 'other' && d && !list
      ? `<div class="fieldGuide">
    <div>Размер карты<b>${Math.round(d.w)} × ${Math.round(d.h)} м</b></div>
    ${d.gx ? `<div>Шаг сетки<b>${Math.round(d.gx * d.w)} × ${Math.round(d.gy * d.h)} м</b></div>` : ''}
    ${button('enemy', 'Отметить противника', 'tank') + button('mark', 'Поставить метку', 'pin') + (d.gx ? button('grid', 'Указать сектор', 'grid') : '') + button('route', 'Измерить маршрут', 'ruler')}
    </div>`
      : ''
  fill(
    $('list'),
    list ||
      guide ||
      `<div class="empty">${icon('layers', 26)}<p>${empty}</p>${d ? button('mark', 'Добавить метку', 'plus') : ''}</div>`,
  )
  fill(
    $('bottom'),
    isDemo
      ? `<span class="led"></span>${paused ? 'Демо на паузе' : 'Учебные данные'}${button('live', dimensions(live?.info) ? 'К игре' : 'Подключить игру', 'live')}`
      : `<span class="led"></span>${live?.online ? 'localhost:8111' : 'Нет связи'}${button('demo', 'Демо-режим', 'play')}`,
  )
}
function layers() {
  $('layerMenu')._html = null
  fill(
    $('layerMenu'),
    groups.map((k) => check(k, groupNames[k])).join('') +
      check('grid', 'Сетка') +
      check('rings', 'Кольца дальности') +
      check('trail', 'Мой маршрут') +
      check('cursor', 'Замер под курсором'),
  )
}
function sourceContent() {
  const ready = !!dimensions(live?.info)
  fill(
    $('content'),
    `<p>${ready ? 'Карта подключена. ' + (live.objects?.length ? 'Игра передаёт объекты.' : 'Координаты объектов недоступны.') : live?.online ? 'Игра запущена. Ожидание активной карты.' : 'Нет ответа от localhost:8111.'}</p>
    <div class="options">
    ${button('live', 'Игра · localhost:8111', 'live', mode === 'live' ? 'primary' : '')}
    ${button('demo', 'Демонстрация', 'play', mode === 'demo' ? 'primary' : '')}
    </div><p>${mode === 'auto' ? 'Сейчас открыта учебная карта. При появлении данных автоматически переключимся на игру.' : 'Смена источника сбросит измерения и метки.'}</p>`,
  )
}
function gridPreview() {
  const pt = gridPoint($('sectorInput').value, model.d, gridCell)
  $('gridResult').textContent = pt
    ? model.me
      ? 'До выбранной точки — ' + fmt(targetDistance(pt))
      : 'Точка внутри сектора'
    : 'Введите сектор с карты, например D5'
  $('gridActions')
    .querySelectorAll('button')
    .forEach((b) => (b.disabled = !pt))
  document.querySelectorAll('[data-cell]').forEach((b) => toggle(b, +b.dataset.cell === gridCell))
  return pt
}
function drawSettings() {
  $('content')._html = null
  fill($('content'), settingsPanel(config))
}
function dialog(type) {
  activeModal = type
  $('dialog').classList.toggle('custom', type === 'settings')
  $('modalTitle').textContent = {
    source: 'Источник данных',
    help: 'Как пользоваться картой',
    settings: 'Настройки',
    rename: 'Изменить метку',
    grid: 'Точка по сектору',
  }[type]
  const html = (s) => fill($('content'), s)
  if (type === 'profile') {
    $('modalTitle').textContent = 'Профиль техники'
    html(`<p>Для каждого профиля сохраняются свои настройки. В демо смена техники перезапускает упражнение.</p><div class="options">
      ${Object.entries(profiles)
        .map(
          ([k, v]) =>
            `<button data-profile="${k}" class="${preference === k ? 'primary' : ''}">${icon(k === 'ground' ? 'tank' : k === 'air' ? 'air' : 'live')}${v}</button>`,
        )
        .join('')}</div>
      <p>Автовыбор использует тип вашей отметки или поле army. Если их нет, выберите профиль сами.</p>`)
  }
  if (type === 'source') sourceContent()
  if (type === 'rename')
    html(`<input id="pinName" maxlength="32" aria-label="Название метки" value="${esc(model.target.name)}">
    <label class="check">Позиция противника<input id="pinEnemy" type="checkbox" ${model.target.group === 'enemy' ? 'checked' : ''}></label>${button('save', 'Сохранить', 'check', 'primary')}`)
  if (type === 'grid') {
    if (!model.d?.gx) {
      notice('Нет данных о сетке карты')
      activeModal = ''
      return
    }
    gridCell = 5
    html(`<p>Введите обозначение из сетки WarLogic. Выберите часть сектора, как на цифровой клавиатуре.</p>
      <div class="gridPicker"><input id="sectorInput" aria-label="Сектор" autocomplete="off" placeholder="D5" maxlength="6" value="${sector(model.target || model.me || { x: 0.5, y: 0.5 }, model.d)}">
      <div>${[7, 8, 9, 4, 5, 6, 1, 2, 3].map((n) => `<button data-cell="${n}">${n}</button>`).join('')}</div></div>
      <p id="gridResult"></p><div id="gridActions" class="options">
        ${button('gridPin', 'Добавить метку', 'pin', 'primary') + button('gridEnemy', 'Отметить противника', 'tank')}
        ${!model.me || model.me.manual ? button('gridSelf', 'Я здесь', 'arrow') : ''}</div>`)
    gridPreview()
  }
  if (type === 'settings') drawSettings()
  if (type === 'help')
    html(`<h3>Расстояние до цели</h3>
    <p>Нажмите на отметку техники или выберите её в списке. Расстояние обновляется, пока игра передаёт обе позиции. Если данных нет, первым нажатием укажите себя, вторым — цель. Ручные метки остаются неподвижными.</p>
    <p>Масштаб меняется колёсиком или двумя пальцами. Для маршрута выберите линейку и укажите две или больше точек. Вверху будут общая длина и азимут последнего отрезка.</p>
    <p>Удерживайте Shift при нажатии, чтобы изменить свою ручную позицию. Красная булавка — противник, которого вы отметили сами. Красный ромб — техника с карты. В поиск ближайшего входят отметки текущего профиля и ваши вражеские метки. Игра может не указывать имя или тип игрока.</p>
    <div class="shortcuts"><div>Ближайший противник<kbd>N</kbd></div><div>Переключить противника<kbd>← →</kbd></div><div>Отметить противника<kbd>E</kbd></div><div>Точка по сектору<kbd>G</kbd></div></div>
    <div class="shortcuts">${[
      ['R', 'Линейка'],
      ['M', 'Добавить метку'],
      ['S', 'Указать себя вручную'],
      ['C', 'Следить за своей позицией'],
      ['0', 'Показать всю карту'],
      ['F', 'Во весь экран'],
      ['Esc', 'Отменить действие или снять выбор'],
    ]
      .map(([k, v]) => `<div>${v}<kbd>${k}</kbd></div>`)
      .join('')}</div>
    <p>Расстояние считается по плоскости карты, скорость оценивается по перемещению. Азимут отсчитывается от верха карты. Сектора относятся к сетке 8111. Цвет и тип отметки дают лишь приблизительное описание объекта. При неясном совпадении выбор сбрасывается.</p>
    <p>Клавиша H скрывает боковую панель и оставляет краткую сводку на карте. Нажмите H ещё раз для возврата.</p>
    <p>WarLogic — независимый проект. Для тренировки используйте пробный выезд. Учитывайте правила Gaijin и ограничения выбранного режима.</p>`)
  if (!$('dialog').open) $('dialog').showModal()
  if (type === 'rename') $('pinName').select()
  if (type === 'grid') $('sectorInput').select()
}
$('dialog').addEventListener('close', () => {
  if (!$('dialog').open) {
    activeModal = ''
    fill($('content'), '')
  }
})
$('dialog').addEventListener('click', (e) => {
  if (e.target !== $('dialog')) return
  const r = e.target.getBoundingClientRect()
  if (e.clientX < r.x || e.clientX > r.right || e.clientY < r.y || e.clientY > r.bottom) $('dialog').close()
})
function showPage(name) {
  page = name
  for (const tab of document.querySelectorAll('[data-page]')) {
    const current = tab.dataset.page === name
    $(tab.dataset.page).hidden = !current
    if (current) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  }
  render()
  if (name === 'battle') map.resize()
}
function action(id) {
  const { me, target } = model
  switch (id) {
    case 'full':
      if (document.fullscreenElement) document.exitFullscreen()
      else
        document.documentElement.requestFullscreen?.().catch(() => notice('Полноэкранный режим недоступен'))
      break
    case 'source':
    case 'settings':
    case 'help':
    case 'rename':
    case 'grid':
    case 'profile':
      dialog(id)
      break
    case 'gridPin':
    case 'gridSelf':
    case 'gridEnemy': {
      const pt = gridPreview()
      if (!pt) break
      if (id === 'gridSelf' && me && !me.manual) break
      if (id === 'gridSelf') setPosition(pt)
      else addPin(pt, id === 'gridEnemy')
      map.locate(pt)
      $('dialog').close()
      break
    }
    case 'close':
      $('dialog').close()
      break
    case 'demo':
    case 'live':
      useMode(id)
      break
    case 'pause':
      paused = !paused
      break
    case 'sort':
      sortAsc = !sortAsc
      $('list').scrollTop = 0
      notice(sortAsc ? 'Сначала ближние' : 'Сначала дальние')
      break
    case 'layers':
      layers()
      $('layerMenu').hidden = !$('layerMenu').hidden
      $('layers').setAttribute('aria-expanded', String(!$('layerMenu').hidden))
      break
    case 'clear':
      clearSelection()
      tool('')
      break
    case 'cancel':
      tool('')
      break
    case 'route':
      tool('ruler')
      break
    case 'compact':
      toggle($('expand'), $('battle').classList.toggle('compact'))
      break
    case 'undo':
      model.ruler.pop()
      break
    case 'nearest':
      selectEnemy()
      break
    case 'next':
      selectEnemy(1)
      break
    case 'previous':
      selectEnemy(-1)
      break
    case 'enemy':
      tool('enemy')
      break
    case 'move':
      tool('move')
      break
    case 'position':
      if (me && !me.manual) {
        notice('Позиция уже поступает из игры')
        break
      }
      tool('self')
      break
    case 'mark':
      tool('pin')
      break
    case 'in':
      map.scale(1.3)
      break
    case 'out':
      map.scale(1 / 1.3)
      break
    case 'fit':
      map.fit()
      break
    case 'locate':
      map.locate(target)
      break
    case 'center':
      if (!me) tool('self')
      else if (map.follow) {
        map.follow = false
        notice('Слежение отключено')
      } else map.locate(me, true)
      break
    case 'save':
      if (!$('pinName').value.trim()) return $('pinName').focus()
      if (target?.kind === 'pin') {
        target.name = $('pinName').value.trim()
        target.group = $('pinEnemy').checked ? 'enemy' : 'other'
        choose(target)
      }
      $('dialog').close()
      break
    case 'delete':
      pins = pins.filter((p) => p !== target)
      clearSelection()
      break
    case 'enable':
    case 'disable':
      feed = id === 'enable'
      baseline = {}
      if (!feed && data && !model.demo) {
        data.chat = null
        data.hud = null
      }
      break
  }
  render()
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.maptools')) {
    $('layerMenu').hidden = true
    $('layers').setAttribute('aria-expanded', 'false')
  }
  const b = e.target.closest('button')
  if (!b) return
  const ds = b.dataset
  if (ds.profile) {
    $('dialog').close()
    setProfile(ds.profile)
    if (model.demo) {
      syncProfile(null)
      identity = ''
      elapsed = 0
      ingest(synthetic(0), true)
    } else ingest(live, false)
    return
  }
  if (ds.config) {
    config = ds.config
    drawSettings()
    return
  }
  if (ds.preset) {
    preset(ds.preset)
    drawSettings()
    if (data) ingest(data, model.demo)
    else render()
    return
  }
  if (ds.accent) {
    updateSetting('accent', ds.accent)
    drawSettings()
    render()
    return
  }
  if (ds.page) return showPage(ds.page)
  if (ds.action) return action(ds.action)
  if (ds.cell) {
    gridCell = Number(ds.cell)
    gridPreview()
    return
  }
  if (ds.feed) {
    filter = ds.feed
    document.querySelectorAll('[data-feed]').forEach((v) => toggle(v, v === b))
  }
  if (ds.tool) tool(model.tool === ds.tool ? '' : ds.tool)
  if (ds.group) {
    group = ds.group
    $('list').scrollTop = 0
  }
  if (ds.pick) pick([...objects, ...pins].find((p) => p.key === ds.pick))
  render()
})
document.addEventListener('input', (e) => {
  const input = e.target,
    k = input.dataset.setting
  if (input.id === 'sectorInput') {
    gridPreview()
    return
  }
  if (k) {
    updateSetting(k, input.type === 'range' ? Number(input.value) : input.checked)
    if (model.target?.group === k && !input.checked) clearSelection()
    if (k === 'swap' && data) ingest(data, model.demo)
  }
  render()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target === $('pinName')) {
    e.preventDefault()
    return action('save')
  }
  if (e.key === 'Enter' && e.target === $('sectorInput')) {
    e.preventDefault()
    return action('gridPin')
  }
  if (
    $('dialog').open ||
    e.target.matches('input,textarea,select') ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.repeat
  )
    return
  if (e.key === '?') return dialog('help')
  if (e.code === 'KeyF') return action('full')
  if (page !== 'battle' || !model.d) return
  if (e.code === 'KeyH') return action('compact')
  if (e.key === 'Escape') {
    if (!$('layerMenu').hidden) action('layers')
    else mapAction('cancel')
    return
  }
  const shortcuts = {
    KeyC: 'center',
    KeyS: 'position',
    Digit0: 'fit',
    Equal: 'in',
    Minus: 'out',
    NumpadAdd: 'in',
    NumpadSubtract: 'out',
    KeyN: 'nearest',
    KeyE: 'enemy',
    KeyG: 'grid',
    ArrowRight: 'next',
    ArrowLeft: 'previous',
  }
  if (shortcuts[e.code]) {
    e.preventDefault()
    action(shortcuts[e.code])
  }
  if (e.code === 'Backspace' && model.tool === 'ruler') {
    e.preventDefault()
    action('undo')
  }
  if (e.code === 'KeyM' || e.code === 'KeyR')
    document.querySelector('[data-tool="' + (e.code === 'KeyM' ? 'pin' : 'ruler') + '"]').click()
})
poll()
