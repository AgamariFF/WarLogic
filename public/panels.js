import { clean, lengthText, trend, distance, sector, bearing, azimuth } from './logic.js'
import { icon, esc } from './icons.js'
import { gameTypes } from './air-map.js'
export const $ = (id) => document.getElementById(id)
export function fill(el, html) {
  if (el._html === html || el.querySelector('button:active')) return
  const active = el.contains(document.activeElement) && document.activeElement.dataset
  el.innerHTML = html
  el._html = html
  if (active) {
    const key = ['pick', 'action'].find((k) => active[k])
    if (key) el.querySelector(`[data-${key}="${CSS.escape(active[key])}"]`)?.focus({ preventScroll: true })
  }
}
export const button = (action, text, symbol = '', style = '') =>
  `<button class="${style}" data-action="${action}">${symbol ? icon(symbol, 18) : ''}${text}</button>`
export const speed = (p) => (Number.isFinite(p?.speed) ? Math.round(p.speed) + ' км/ч' : '—')
export function metric(title, text, symbol = '') {
  return `<div class="metric"><span>${symbol ? icon(symbol, 15) : ''}${title}</span><b>${text}</b></div>`
}
const labels = { enemy: 'Противник', ally: 'Союзник', other: 'Объект' }
export function badge(p) {
  if (p.kind === 'ping') return '<span class="badge ping" aria-hidden="true">!</span>'
  const type = p.group
  const symbol = p.kind === 'zone' ? 'flag' : p.kind === 'base' ? 'pin' : p.kind
  const state = p.blink ? ` scout${p.lastSeen ? ' lastSeen' : ''}` : ''
  return `<span class="badge ${type}${state}">${icon(symbol, 22)}</span>`
}
function spark(samples) {
  if (samples.length < 4) return ''
  const values = samples.map((p) => p.m)
  const min = Math.min(...values),
    max = Math.max(...values)
  const w = Math.max(15, max - min)
  const points = values
    .map((v, i) => `${(i * 116) / (values.length - 1) + 2},${21 - ((v - (min + max) / 2) * 33) / w}`)
    .join(' ')
  const rate = trend(samples)
  let caption = 'Без изменений'
  if (Math.abs(rate) > 0.45)
    caption = `${rate < 0 ? '−' : '+'}${Math.abs(rate).toFixed(1).replace('.', ',')} м/с`
  return `<div class="spark" title="Изменение расстояния за последние 20 секунд">
    <svg viewBox="0 0 120 48" width="116" height="46" aria-hidden="true">
      <defs><linearGradient id="tint" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".27"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path d="M2 46 L${points} L118 46Z" fill="url(#tint)"/>
      <polyline stroke="currentColor" stroke-width="2.1" fill="none" points="${points}"/>
    </svg>${caption}</div>`
}
export function inspector({ me, target: p, d, settings: s, air, estimated }, samples) {
  if (!d) return '<div class="empty">Автовыбор включится с появлением карты.</div>'
  if (!p || !me) {
    const title = !me ? 'Ожидание позиции' : !s.enemy ? 'Слой противников скрыт' : 'Нет видимых противников'
    const message = !me
      ? 'Когда появятся координаты вашей техники, расстояния обновятся автоматически.'
      : !s.enemy
        ? 'Автовыбор приостановлен. Включите слой противников в настройках.'
        : 'Ближайшая цель появится здесь, как только на карте появится подходящая отметка.'
    return `<div class="intro">${icon(me ? 'target' : 'live', 29)}<h3>${title}</h3><p>${message}</p></div>`
  }
  const m = distance(me, p, d),
    formatted = lengthText(m, s.auto).split(' ')
  const who = p.lastSeen
    ? 'Последняя отметка'
    : p.blink
      ? 'Мигающая отметка'
      : p.kind === 'ping'
        ? 'Сигнал на карте'
        : labels[p.group]
  const graph = s.graph && !p.lastSeen ? spark(samples) : ''
  const fixed = ['ping', 'zone', 'base'].includes(p.kind)
  const eta = s.eta && fixed && me?.speed >= 2 ? Math.round((m * 3.6) / me.speed) : null
  const details =
    (s.azimuth ? metric('Азимут', azimuth(bearing(me, p, d)), 'compass') : '') +
    (eta !== null
      ? metric('По прямой ≈', formatTime(eta), 'speed')
      : !s.targetSpeed || p.lastSeen
        ? ''
        : fixed || p.group === 'other'
          ? metric('Сектор', sector(p, d), 'grid')
          : metric('Скорость цели', speed(p), 'speed'))
  return `<div class="identity">${badge(p)}<div><h3>${esc(p.name)}</h3><span>${who} <span class="sep">·</span> Сектор ${sector(p, d)}</span></div>
    <button data-action="locate" title="Показать цель на карте" aria-label="Показать цель на карте">${icon('center', 19)}</button>
    </div>
    ${
      s.targetRange || graph
        ? `<div class="measurement">${s.targetRange ? `<div><span>${air ? 'По карте' : 'Расстояние'}</span><strong>${estimated || p.estimated ? '≈ ' : ''}${formatted[0]} <small>${formatted[1] || ''}</small></strong></div>` : ''}
    ${graph}</div>`
        : ''
    }
    ${details ? `<div class="metrics">${details}</div>` : ''}`
}
const status = { completed: 'Готово', failed: 'Не выполнено', in_progress: 'В процессе' }
const formatTime = (t) =>
  Number.isFinite(t) ? Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') : '—'
export function showFeed(data, demo, enabled, filter, baseline) {
  const valid = data?.info?.valid
  const objectives =
    valid && Array.isArray(data.mission?.objectives) ? data.mission.objectives.filter((p) => p?.text) : []
  $('journalMode').textContent = demo ? 'Демо-режим' : valid ? 'Данные игры' : 'Ожидание карты'
  fill(
    $('objectives'),
    `<h2>${icon('flag')}Задачи миссии</h2>` +
      (objectives
        .map((o) => `<div><span>${esc(clean(o.text))}</span><b>${status[o.status] || '—'}</b></div>`)
        .join('') || '<p>Задач пока нет</p>'),
  )
  const active = demo || enabled
  fill(
    $('feedNote'),
    !active
      ? 'Журнал и чат отключены. Сообщения будут видны в этом окне до отключения журнала.' +
          button('enable', 'Включить журнал', 'journal', 'primary')
      : demo
        ? 'Учебные события'
        : (!valid ? 'События появятся при загрузке карты.' : 'Только новые сообщения после подключения.') +
          button('disable', 'Отключить журнал'),
  )
  const query = $('query').value.toLowerCase().trim()
  const records = []
  for (const [key, name] of [
    ['events', 'Событие'],
    ['damage', 'Урон'],
    ['chat', 'Чат'],
  ]) {
    const items = key === 'chat' ? data?.chat : data?.hud?.[key]
    if (!active || !valid || !Array.isArray(items) || (filter !== 'all' && filter !== key)) continue
    for (const entry of items) {
      if (!demo && !(entry.id > baseline[key])) continue
      const msg = clean(entry.msg),
        author = clean(entry.sender)
      if (!msg || ![author, msg].join(' ').toLowerCase().includes(query)) continue
      records.push({
        time: entry.time,
        html: `<div><time>${formatTime(entry.time)}</time><b class="${key}">${name}</b>
        <span>${author ? '<strong>' + esc(author) + '</strong>  ' : ''}${esc(msg)}</span></div>`,
      })
    }
  }
  fill(
    $('messages'),
    records
      .sort((a, b) => b.time - a.time)
      .slice(0, 250)
      .map((r) => r.html)
      .join('') ||
      (active && valid
        ? '<div class="empty">' + (query ? 'Ничего не найдено' : 'Новых сообщений пока нет') + '</div>'
        : ''),
  )
}
export function telemetry(data, model, live) {
  const { d, me, demo } = model
  const mixed = !demo && ['scouts', 'pings'].includes(data?.minimapStatus)
  $('dataMode').textContent = demo
    ? 'Демо-режим'
    : model.estimated
      ? 'Мини-карта · оценка'
      : mixed
        ? data.minimapStatus === 'scouts'
          ? '8111 + мини-карта'
          : '8111 и метки «!» по мини-карте'
        : live?.minimapStatus === 'waiting'
          ? 'Чтение мини-карты'
          : live?.online
            ? 'localhost:8111'
            : 'Нет связи'
  fill(
    $('summary'),
    metric('Размер карты', d ? Math.round(d.w) + ' × ' + Math.round(d.h) + ' м' : '—') +
      metric('Шаг сетки', d?.gx ? Math.round(d.w * d.gx) + ' × ' + Math.round(d.h * d.gy) + ' м' : '—') +
      metric(
        model.estimated
          ? 'Объекты мини-карты'
          : demo
            ? 'Объекты демо'
            : mixed
              ? 'Все объекты'
              : 'Объекты 8111',
        data?.objects?.length ?? 'Нет данных',
      ) +
      metric('Позиция', !me ? 'Нет данных' : model.estimated ? 'Мини-карта · оценка' : 'Из карты'),
  )
  const query = $('param').value.toLowerCase().trim()
  const types = model.air && d && model.settings.airTypes ? gameTypes(data?.objects) : []
  const filtered = types.filter(([name]) => !query || name.toLowerCase().includes(query))
  $('airTypes').hidden = !filtered.length
  fill(
    $('airTypes'),
    filtered.length
      ? `<h3>Типы отметок · ${demo ? 'демо' : '8111'}</h3>
    <div>${filtered.map(([type, count]) => `<span>${esc(type)} <b>${count}</b></span>`).join('')}</div>
    <p>Поля type в текущем списке до фильтрации слоёв. Отсутствие записи не означает, что в бою нет такого объекта.</p>`
      : '',
  )
  const metrics = (model.readings || []).filter(
    (row) => model.settings[row.group] && (!query || row.label.toLowerCase().includes(query)),
  )
  $('flightStats').hidden = !metrics.length
  fill($('flightStats'), metrics.map((row) => metric(esc(row.label), esc(row.value))).join(''))
  const channels = [
    ['info', 'Карта', 'map_info.json'],
    [
      'objects',
      'Объекты',
      model.estimated ? 'мини-карта · оценка' : mixed ? 'map_obj.json + мини-карта' : 'map_obj.json',
    ],
    ['state', 'Состояние', 'state'],
    ['indicators', 'Приборы', 'indicators'],
    ['mission', 'Миссия', 'mission.json'],
  ]
  let result = ''
  for (const [key, name, path] of channels) {
    const value = data?.[key]
    const rows = Object.entries(value || {})
      .map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])
      .filter((row) => !query || [name, path, ...row].join(' ').toLowerCase().includes(query))
    if (query && !rows.length) continue
    const ok = value && value.valid !== false
    result += `<section><h3>${name} <small>/${path}</small> <span class="${ok ? 'good' : ''}">${ok ? 'Доступно' : 'Нет данных'}</span></h3>
      ${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('') || '<p>Источник не передал параметров.</p>'}</section>`
  }
  fill($('channels'), result || '<div class="empty">Таких параметров нет</div>')
}
