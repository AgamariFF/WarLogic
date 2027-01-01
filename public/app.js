import { demo } from './demo.js'
import { flightDemo } from './flight.js'
import { FlightStatus } from './air-status.js'
import { airObjects, friendlyRunways, mapLabel } from './air-map.js'
import { flightPanel } from './flight-panel.js'
import { locations, matchEvent, filterReferences } from './escalation.js'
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
  minimap,
  setMinimap,
} from './preferences.js'
import { AutoSelection, objectiveRows } from './selection.js'
import { updateHud } from './hud.js'
import { showHudPanel, syncHudLayer, checkHud, resetHudPosition } from './hud-panel.js'
import { BattleMap } from './map.js'
import { dimensions, distance, sector, lengthText, bearing, heading, azimuth, Tracks } from './logic.js'
import { icon, esc } from './icons.js'
import { $, fill, button, metric, speed, badge, inspector, showFeed, telemetry } from './panels.js'

document
  .querySelectorAll('[data-icon]')
  .forEach((i) => i.replaceWith(document.createRange().createContextualFragment(icon(i.dataset.icon))))
let config = 'panels',
  flight = new FlightStatus(),
  stats = {}
function synthetic(t) {
  if (profile === 'ground') return demo(t)
  const frame = { ...demo(t, true), ...flightDemo(t) }
  frame.indicators.compass = heading(frame.objects[0])
  return frame
}
const map = new BattleMap($('surface'), mapAction)
const groups = ['enemy', 'ally', 'other']
const groupNames = { enemy: 'Противники', ally: 'Союзники', other: 'Объекты' }
const selection = new AutoSelection()
const model = { settings, visible: [], trail: [], d: null, demo: false, locked: false, estimated: false }
let guide,
  loadingGuide = false,
  nextGuideCheck = 0
async function loadGuide() {
  if (guide || loadingGuide || Date.now() < nextGuideCheck) return
  loadingGuide = true
  try {
    const res = await fetch('/local/escalation.json', {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok || Number(res.headers.get('content-length')) > 250000) throw new Error()
    const result = await res.json()
    if (result?.version === 1 && Array.isArray(result.maps) && result.maps.length) guide = result
  } catch {
    // Optional, local-only data. A fresh install need not have this file.
  } finally {
    loadingGuide = false
    nextGuideCheck = Date.now() + 30000
  }
  updateGuide()
  if (guide && model.air) render()
}
// A reload or a brief interruption in the local connection can happen late in
// a match after several runways have disappeared. Retain only the map identity
// and team in this tab, never live coordinates or the list of missing fields.
let priorEvent, lastRemembered = 0
try {
  priorEvent = JSON.parse(sessionStorage.getItem('wl.event'))
} catch {}
function activeEvent(frame, guide, swap) {
  const now = Date.now()
  const recent = now >= priorEvent?.time && now - priorEvent.time < 45000
  const result = matchEvent(frame, guide, swap) ||
    (recent ? matchEvent(frame, guide, swap, priorEvent) : null)
  if (result?.key && (!recent || priorEvent.key !== result.key || priorEvent.id !== result.id ||
      priorEvent.enemyTeam !== result.enemyTeam || now - lastRemembered >= 5000)) {
    priorEvent = { key: result.key, id: result.id, enemyTeam: result.enemyTeam, time: now }
    lastRemembered = now
    try { sessionStorage.setItem('wl.event', JSON.stringify(priorEvent)) } catch {}
  }
  return result
}
function guideStatus() {
  if (!guide)
    return loadingGuide
      ? 'Проверка справочника…'
      : 'Нет локального справочника. Запустите WarLogic-Event.cmd для загрузки.'
  if (!settings.escalation) return 'Справочный слой выключен.'
  if (model.demo) return 'В деморежиме справочный слой отключён.'
  if (!model.event) return model.d ? 'Расстановка события не подтверждена.' : 'Ожидание воздушного боя.'
  return `${locations[model.event.id]} · Совпадений ${model.event.matched} · Точек ${model.referencePoints.length}`
}
function updateGuide() {
  for (const id of ['guideInfo', 'guideLayerInfo']) {
    const el = $(id)
    if (el && el.textContent !== guideStatus()) el.textContent = guideStatus()
  }
}
let data = null,
  live = null,
  page = 'battle',
  group = 'enemy'
let tracks = new Tracks(),
  objects = [],
  samples = [],
  identity = '',
  timer,
  sortAsc = true
let mode = 'live',
  paused = false,
  elapsed = 0,
  tickAt = performance.now()
let feed = false,
  filter = 'all',
  baseline = {},
  activeModal = ''
const toggle = (el, on) => el.setAttribute('aria-pressed', String(!!on))
const targetDistance = (p) => distance(model.me, p, model.d)
const fmt = (m, p) =>
  ((model.estimated || p?.estimated) && Number.isFinite(m) ? '≈ ' : '') + lengthText(m, settings.auto)
const scanMessages = {
  off: 'Считывание выключено',
  demo: 'В демо считывание приостановлено',
  waiting: 'Чтение мини-карты',
  active: 'Мини-карта · оценка',
  pings: 'Метки «!» по мини-карте',
  scouts: '8111 + мини-карта',
  unavailable: 'Мини-карта недоступна',
  unused: 'Ожидание данных игры',
}
const scoutHint =
  'Мигающие отметки техники дополняют данные 8111. Между вспышками видна только последняя отмеченная позиция.'
const scanState = () =>
  mode === 'demo'
    ? 'demo'
    : !minimap
      ? 'off'
      : live?.source === 'minimap'
        ? 'active'
        : live?.minimapStatus || 'unused'
function updateScanStatus() {
  const status = $('scanStatus')
  if (status) status.textContent = scanMessages[scanState()] ?? scanMessages.unused
}
function notice(msg) {
  clearTimeout(timer)
  $('toast').hidden = false
  $('toast').textContent = msg
  timer = setTimeout(() => ($('toast').hidden = true), 3200)
}
function updateSelection() {
  const { me, d, air } = model
  model.visible = objects.filter((p) => {
    if (p.kind === 'ping') return settings.ping
    if (p.blink) return settings.scouts && settings.enemy
    return settings[p.group]
  })
  if (air)
    for (const p of model.visible) {
      if (p.kind !== 'other') continue
      p.gameLabel = settings.airLabels ? mapLabel(p) : ''
      if (p.originalName === undefined) p.originalName = p.name
      p.name = p.gameLabel || p.originalName
    }
  const previous = model.target?.key
  const wasLocked = selection.locked
  model.target = selection.update(me, model.visible, d, air ? 'air' : 'tank')
  model.locked = selection.locked
  if (wasLocked && !selection.locked) group = 'enemy'
  if (!model.target || previous !== model.target.key || model.target.lastSeen) samples = []
  if (
    model.target &&
    !model.target.lastSeen &&
    Number.isFinite(data?.at) &&
    data.at !== samples.at(-1)?.at
  ) {
    samples.push({ at: data.at, m: targetDistance(model.target) })
    samples = samples.filter((q) => data.at - q.at <= 20000).slice(-100)
  }
}
function automatic() {
  selection.auto()
  group = 'enemy'
  render()
}
function pick(p) {
  if (!model.me || !p) return
  selection.pick(p)
  group = p.group
  const q = map.pos(p)
  if (q.x < 42 || q.y < 42 || q.x > map.w - 42 || q.y > map.h - 42) map.locate(p)
  render()
}
function mapAction(action, args) {
  if (action === 'cancel') automatic()
  else if (action === 'click') pick(args.p)
}
function reset(key) {
  identity = key
  selection.auto()
  model.target = null
  samples = []
  objects = []
  group = 'enemy'
  tracks = new Tracks()
  model.trail = []
  baseline = {}
  model.me = null
  flight = new FlightStatus()
  stats = { trip: 0, peak: 0, start: null }
  if ($('layerMenu')) $('layerMenu').hidden = true
  $('layers').setAttribute('aria-expanded', 'false')
  map.reset()
  map.background(null)
  $('toast').hidden = true
}
function ingest(frame, isDemo) {
  if (!isDemo && syncProfile(frame)) {
    if (activeModal === 'settings') drawSettings()
    flight = new FlightStatus()
    selection.auto()
  }
  model.air = profile === 'air'
  model.estimated = !isDemo && frame?.source === 'minimap'
  const d = dimensions(frame?.info, !model.air)
  const key = d
    ? isDemo
      ? 'demo-' + profile
      : JSON.stringify([
          profile,
          frame.info.map_generation,
          frame.info.map_min,
          frame.info.map_max,
          frame.info.grid_steps,
          frame.info.grid_zero,
          frame.info.grid_size,
        ])
    : 'empty'
  if (key !== identity) reset(key)
  else if (data?.source !== frame?.source) {
    selection.auto()
    tracks = new Tracks()
    model.trail = []
    model.me = null
    samples = []
  }
  data = frame
  model.demo = isDemo
  model.d = d
  model.readings = []
  model.airStatus = null
  if (!d) {
    render()
    return
  }
  if (model.air) {
    model.airStatus = flight.update(frame)
    model.readings = flight.metrics()
  }
  if (stats.start === null) stats.start = frame.at
  map.background(isDemo ? '/terrain.webp' : '/api/map?gen=' + (frame.info.map_generation ?? -1))
  const allowBlinkHold = settings.scouts && settings.enemy && !model.air
  const incoming = tracks.update(
    model.air ? airObjects(frame.objects, settings) : frame.objects,
    frame.at,
    d,
    settings.swap && !isDemo,
    allowBlinkHold,
    isDemo || minimap,
  )
  const player = incoming.find((p) => p.group === 'player')
  objects = incoming.filter((p) => p.group !== 'player')
  if (player) {
    if (model.me?.key === player.key) stats.trip += distance(model.me, player, d)
    if (Number.isFinite(player.speed)) stats.peak = Math.max(stats.peak, player.speed)
    if (model.me?.key !== player.key) model.trail = []
    const last = model.trail.at(-1)
    if (!last || distance(last, player, d) > 2) model.trail.push({ x: player.x, y: player.y })
    model.trail = model.trail.slice(-160)
  } else model.trail = []
  model.me = player || null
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
    restartPoll()
  } else {
    ingest(live, false)
    restartPoll()
  }
}
let controller, pollTimer
function restartPoll() {
  clearTimeout(pollTimer)
  controller?.abort()
  poll()
}
async function poll() {
  const request = new AbortController()
  controller = request
  const params = new URLSearchParams()
  if (feed && mode === 'live') params.set('feed', '1')
  if (!minimap || mode === 'demo') params.set('minimap', '0')
  if (minimap && mode === 'live' && profile === 'ground') {
    if (settings.ping) params.set('pings', '1')
    if (settings.scouts && settings.enemy) params.set('scouts', '1')
  }
  const start = performance.now()
  const timeout = setTimeout(() => request.abort(), 2600)
  try {
    const response = await fetch('/api/snapshot' + (params.size ? '?' + params : ''), {
      signal: request.signal,
      cache: 'no-store',
    })
    if (!response.ok) throw new Error()
    const frame = await response.json()
    if (controller !== request) return
    live = frame
  } catch {
    if (controller !== request) return
    live = null
  } finally {
    clearTimeout(timeout)
  }
  if (mode === 'live') ingest(live, false)
  if (activeModal === 'source' && $('dialog').open) sourceContent()
  if (activeModal === 'settings') updateScanStatus()
  if (mode !== 'live' && paused) render()
  pollTimer = setTimeout(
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
  if (s.trip && model.me) rows.push({ label: 'Путь', value: fmt(stats.trip) })
  if (s.peak && model.me) rows.push({ label: 'Максимум', value: Math.round(stats.peak) + ' км/ч' })
  if (s.timer && data) {
    const time = Math.max(0, Math.floor((data.at - stats.start) / 1000))
    rows.push({
      label: 'На карте',
      value: Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0'),
    })
  }
  const html =
    !model.d || !s.gauges
      ? ''
      : model.air
        ? flightPanel(rows, model.airStatus, model.nearestRunway, s)
        : rows.map((row) => metric(esc(row.label), esc(row.value))).join('')
  $('instruments').hidden = !html
  $('instruments').classList.toggle('air-panel', model.air)
  fill($('instruments'), html)
}
const objectiveRank = { ping: 0, zone: 1, base: 2 }
const objectiveSetting = { ping: 'pingRange', zone: 'objectives', base: 'objectiveBases' }
function objectiveOrder({ p: a }, { p: b }) {
  if (a.kind !== b.kind) return objectiveRank[a.kind] - objectiveRank[b.kind]
  if (a.kind === 'zone') {
    const label = (p) => (p.label && p.label !== '•' ? p.label.toUpperCase() : '\uffff')
    if (label(a) !== label(b)) return label(a) < label(b) ? -1 : 1
  } else {
    const order = { ally: 0, enemy: 1, other: 2 }
    if (a.side !== b.side) return (order[a.side] ?? 2) - (order[b.side] ?? 2)
  }
  return a.x - b.x || a.y - b.y
}
function render() {
  updateSelection()
  const fields =
    model.air && model.d && (settings.airRunways || (settings.gauges && settings.runwayInfo))
      ? friendlyRunways(data?.objects, model.me, model.d, {
          swap: settings.swap && !model.demo,
          minRunway: settings.minRunway,
        })
      : []
  model.nearestRunway = model.me ? fields[0] : null
  model.runways = settings.airRunways ? fields : []
  const eligible = model.air && !model.demo && settings.escalation
  if (eligible) loadGuide()
  model.event = eligible ? activeEvent(data, guide, settings.swap) : null
  model.referencePoints = filterReferences(model.event, settings)
  updateGuide()
  updateHud(model, data)
  if (activeModal === 'hud') syncHudLayer()
  const { d, me, target, demo: isDemo } = model
  layout()
  const scan = scanState()
  const scanning = ['active', 'waiting', 'pings', 'scouts'].includes(scan)
  $('mode').className = isDemo ? 'demo' : scanning ? 'scanning' : d ? 'connected' : ''
  $('modeName').textContent = isDemo
    ? 'Демо-режим'
    : scanning
      ? scanMessages[scan]
      : d
        ? model.event
          ? 'Эскалация'
          : 'В бою'
        : live?.online
          ? 'В ангаре'
          : 'Нет связи'
  $('mode').setAttribute('aria-label', 'Источник данных · ' + $('modeName').textContent)
  $('mode').title = model.event
    ? 'Ядерная эскалация · ' + guideStatus()
    : scan === 'scouts'
      ? scoutHint
      : 'Источник данных'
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
  const all = model.visible
  map.set(model)
  $('compactTarget').hidden = !target || !me || !settings.compactReadout
  if (me && target)
    fill(
      $('compactTarget'),
      `<div><b>${target.lastSeen ? 'Последняя отметка' : esc(target.name)}</b><small>${sector(target, d)} · ${azimuth(bearing(me, target, d))}</small></div>
    <strong>${fmt(targetDistance(target), target)}</strong>`,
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
  $('selfInfo').hidden = !d || !me || !settings.meCard
  if (me)
    fill(
      $('selfInfo'),
      `<button data-action="center" title="Следить за своей машиной">
    <i class="you">${icon('arrow', 24)}</i><div class="me-name">Вы${settings.meSector && sector(me, d) !== '—' ? '<small>Сектор ' + sector(me, d) + '</small>' : ''}</div>
    ${settings.meSpeed ? metric('Скорость', speed(me)) : ''}${settings.course && heading(me) !== null ? metric('Курс', azimuth(heading(me))) : ''}</button>`,
    )
  const center = document.querySelector('.zoom [data-action="center"]')
  center.hidden = !me
  toggle(center, map.follow && me)
  $('hint').hidden = $('surface').dataset.image !== 'error'
  $('hint').textContent = 'Фон карты недоступен. Повторяем загрузку…'
  $('targetTitle').textContent = model.locked ? 'Цель закреплена' : 'Автовыбор'
  $('returnAuto').hidden = !model.locked
  $('battle').classList.toggle('locked', model.locked)
  const objectives = objectiveRows(me, all, d)
    .filter(({ p }) => settings[objectiveSetting[p.kind]])
    .sort(objectiveOrder)
  $('objectivesBar').hidden = !objectives.length
  fill(
    $('objectivesBar'),
    objectives
      .map(
        ({ p, m }) =>
          `<button data-pick="${p.key}" data-kind="${p.kind}" aria-pressed="${p === target}" title="${esc(p.name)} · ${sector(p, d)}" ${me ? '' : 'disabled'}>
    <i class="${p.kind === 'ping' ? 'ping' : p.side}">${p.kind === 'base' ? icon('flag', 16) : esc(p.label)}</i>
    <b>${m === null ? sector(p, d) : fmt(m, p)}</b></button>`,
      )
      .join(''),
  )
  fill($('selected'), inspector(model, samples))
  $('count').textContent = all.length
  document.querySelectorAll('[data-group]').forEach((b) => toggle(b, b.dataset.group === group))
  const sorted = all
    .filter((p) => p.group === group)
    .sort((a, b) => (targetDistance(a) - targetDistance(b)) * (sortAsc ? 1 : -1))
  const list = sorted
    .map(
      (
        p,
      ) => `<button class="entry" ${me ? '' : 'disabled'} data-pick="${p.key}" aria-pressed="${p === target}">
    ${badge(p)}<span class="objectName">${esc(p.name)}${p.lastSeen ? '<small>Последняя отметка</small>' : ''}</span><span class="cell">${sector(p, d)}</span>
    <b>${fmt(targetDistance(p), p)}</b>${icon('right', 15)}</button>`,
    )
    .join('')
  const empty = !d
    ? 'Ожидание карты'
    : !settings[group] && !(group === 'other' && settings.ping)
      ? 'Слой скрыт в настройках'
      : !objects.length
        ? 'Игра пока не передаёт объекты. Список обновится автоматически.'
        : group === 'enemy'
          ? 'Нет видимых противников'
          : 'Нет объектов в этой категории'
  fill($('list'), list || `<div class="empty">${icon('layers', 26)}<p>${empty}</p></div>`)
  fill(
    $('bottom'),
    isDemo
      ? `<span class="led"></span>${paused ? 'Демо на паузе' : 'Учебные данные'}${button('live', dimensions(live?.info) ? 'К игре' : 'Подключить игру', 'live')}`
      : `<span class="led"></span>${model.event ? `<span class="event-label" title="Справочные точки противника · возможные места">${locations[model.event.id]} · Точек ${model.referencePoints.length}</span>` : scanning ? scanMessages[scan] : live?.online ? 'localhost:8111' : 'Нет связи'}${d ? button('demo', 'Демо', 'play') : ''}`,
  )
}
function layers() {
  $('layerMenu')._html = null
  fill(
    $('layerMenu'),
    groups.map((k) => check(k, groupNames[k])).join('') +
      (model.air
        ? check('escalation', 'Ядерная эскалация') +
          '<small class="event-label" id="guideLayerInfo"></small>' +
          check('airRunways', 'Союзные ВПП') +
          check('airGround', 'Наземная техника') +
          check('airLabels', 'Подписи отметок игры') +
          check('gauges', 'Приборы в полёте')
        : check('scouts', 'Мигающие отметки')) +
      check('ping', 'Жёлтые метки «!»') +
      check('pingRange', 'Дальность до «!» вверху') +
      check('grid', 'Сетка') +
      check('rings', 'Кольца дальности') +
      check('trail', 'След движения') +
      check('cursor', 'Расстояние под курсором') +
      check('objectives', 'Точки в верхней полосе') +
      check('objectiveBases', 'Базы в верхней полосе'),
  )
}
function sourceContent() {
  const ready = !!dimensions(live?.info)
  const scan = scanState()
  fill(
    $('content'),
    `<p>${ready ? 'Карта подключена. ' + (live.objects?.length ? 'Доступны объекты на карте.' : 'Координаты объектов недоступны.') : live?.online ? 'Игра запущена. Ожидание активной карты.' : 'Нет ответа от localhost:8111.'}</p>
    ${model.event ? `<p class="event-label">Ядерная эскалация · ${guideStatus()}</p><p>Значки с вопросом показывают возможные места объектов противника по справочнику majorlier. Это не подтверждение их присутствия. Скрыть их можно в «Слои».</p>` : ''}
    <div class="options">
    ${button('live', 'Игра · localhost:8111', 'live', mode === 'live' ? 'primary' : '')}
    ${button('demo', 'Демонстрация', 'play', mode === 'demo' ? 'primary' : '')}
    </div><p>${scanMessages[scan] || ''}. ${scan === 'scouts' ? scoutHint + ' ' : ''}Демо использует вымышленную карту и учебные объекты.</p>`,
  )
}
function drawSettings() {
  $('content')._html = null
  fill($('content'), settingsPanel(config))
  updateGuide()
  updateScanStatus()
}
function dialog(type) {
  activeModal = type
  $('dialog').classList.toggle('custom', type === 'settings')
  $('dialog').classList.toggle('hud-dialog', type === 'hud')
  $('modalTitle').textContent = {
    source: 'Источник данных',
    help: 'Как пользоваться картой',
    settings: 'Настройки',
    hud: 'HUD · Поверх игры',
    profile: 'Профиль техники',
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
  if (type === 'settings') drawSettings()
  if (type === 'hud') showHudPanel()
  if (type === 'help')
    html(`<h3>Как выбирается цель</h3>
    <p>WarLogic автоматически находит ближайшего видимого противника текущего профиля. Один щелчок по объекту на карте или в списке закрепляет выбор. Если объект пропадёт, автовыбор возобновится.</p>
    ${model.air ? '<h3>Авиация</h3><p>ВПП выбирается по расстоянию до центра союзной полосы. Азимут показывает направление к центру от севера карты. Минимальная длина задаётся в «Настройки → Карта». Порог топлива, изменения за 10 секунд и подсказки о механизации можно изменить в разделе «Приборы».</p><p>Подписи объектов приходят от игры. Если игра не передаёт отдельную отметку, WarLogic не определяет её по косвенным признакам. Состав данных можно посмотреть в «Телеметрии».</p>' : ''}
    <p>В танковых боях белый контур обозначает мигающую отметку противника. Между вспышками значок ненадолго тускнеет. «Последняя отметка» показывает, где техника была видна в последний раз. Её движение не прогнозируется. Отключить эти отметки можно в меню «Слои».</p>
    <p>Жёлтые метки «!» появляются перед точками захвата. Дальность до каждой обновляется автоматически, а выбранная цель остаётся прежней. Чтобы закрепить саму метку, нажмите на неё. Видимость меток и их расстояний в верхней полосе регулируется в меню «Слои».</p>
    <p>Наведите мышь на карту, чтобы увидеть расстояние от вашей техники до курсора. Выбранная цель не меняется. В меню «Слои» можно отключить эту подсказку и отдельно настроить точки захвата и базы в верхней полосе.</p>
    <p>Расстояние измеряется по плоскости карты, без перепада высот. Скорость оценивается по перемещению. Азимут отсчитывается от верха карты. Цвет и значок помогают определить тип объекта и команду, но могут быть неточными.</p>
    <p>Знак ≈ у расстояния означает оценку по мини-карте или последней видимой позиции. Считывание окна можно отключить в настройках. Отметки, которые игра передаёт через 8111, останутся доступны.</p>
    <div class="shortcuts">${[
      ['Esc', 'Вернуться к автовыбору'],
      ['C', 'Следить за своей позицией'],
      ['0', 'Показать всю карту'],
      ['F', 'Во весь экран'],
      ['H', 'Скрыть или вернуть панель'],
    ]
      .map(([k, v]) => `<div>${v}<kbd>${k}</kbd></div>`)
      .join('')}</div>
    <p>WarLogic — независимый проект. Для тренировки используйте пробный выезд. Учитывайте правила Gaijin и ограничения режима.</p>`)
  if (!$('dialog').open) $('dialog').showModal()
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
    case 'hud':
    case 'settings':
    case 'help':
    case 'profile':
      dialog(id)
      break
    case 'hud-preview':
      return checkHud()
    case 'hud-reset':
      return resetHudPosition()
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
    case 'auto':
      automatic()
      return
    case 'compact':
      toggle($('expand'), $('battle').classList.toggle('compact'))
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
      if (!me) return
      else if (map.follow) {
        map.follow = false
        notice('Слежение отключено')
      } else map.locate(me, true)
      break
    case 'enable':
    case 'disable':
      feed = id === 'enable'
      baseline = {}
      if (!feed && data && !model.demo) {
        data.chat = null
        data.hud = null
      }
      restartPoll()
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
  if (ds.feed) {
    filter = ds.feed
    document.querySelectorAll('[data-feed]').forEach((v) => toggle(v, v === b))
  }
  if (ds.group) {
    group = ds.group
    $('list').scrollTop = 0
  }
  if (ds.pick) return pick(model.visible.find((p) => p.key === ds.pick))
  render()
})
document.addEventListener('input', (e) => {
  const input = e.target,
    k = input.dataset.setting
  if (input.dataset.hud) return
  if (input.dataset.global === 'minimap') {
    setMinimap(input.checked)
    if (!minimap && live) {
      live = {
        ...live,
        minimapStatus: 'off',
        source: '8111',
        objects: live.source === 'minimap' ? null : (live.objects?.filter((p) => !p.estimated) ?? null),
      }
      if (mode === 'live') ingest(live, false)
    }
    updateScanStatus()
    restartPoll()
    return
  }
  if (k) {
    updateSetting(k, input.type === 'range' ? Number(input.value) : input.checked)
    if (input.dataset.unit)
      input.closest('label').querySelector('output').value = input.value + input.dataset.unit
    if ((k === 'swap' || k === 'airGround') && data) ingest(data, model.demo)
    if ((k === 'scouts' || k === 'enemy') && !input.checked && data) ingest(data, model.demo)
    if (['ping', 'scouts', 'enemy'].includes(k) && mode === 'live') restartPoll()
  }
  render()
})
document.addEventListener('keydown', (e) => {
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
    Digit0: 'fit',
    Equal: 'in',
    Minus: 'out',
    NumpadAdd: 'in',
    NumpadSubtract: 'out',
    KeyN: 'auto',
  }
  if (shortcuts[e.code]) {
    e.preventDefault()
    action(shortcuts[e.code])
  }
})
poll()
