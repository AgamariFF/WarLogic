import { minimap } from './preferences.js'
import { activeAircraft, validAircraft, manualUnit } from './radio-height.js'
export { hudDistance } from './hud-distance.js'

const key = 'wl.hud'
const limits = { x: [0, 100], y: [0, 100], scale: [60, 200], opacity: [30, 100], margin: [0, 15] }
const defaults = { enabled: false, agl: true, units: {}, x: 50, y: 78, scale: 100, opacity: 90,
  gearAlert: true, speedAlert: true, margin: 5 }
function normalise(source) {
  const units = Object.fromEntries(Object.entries(source?.units || {})
    .filter(([id, unit]) => validAircraft(id) && manualUnit(unit)))
  const result = { ...defaults, enabled: source?.enabled === true, agl: source?.agl !== false, units }
  result.gearAlert = source?.gearAlert !== false
  result.speedAlert = source?.speedAlert !== false
  for (const [name, [lo, hi]] of Object.entries(limits)) {
    const value = source?.[name]
    if (Number.isFinite(value)) result[name] = Math.max(lo, Math.min(hi, Math.round(value)))
  }
  return result
}
function saved() {
  try {
    return normalise(JSON.parse(localStorage.getItem(key)))
  } catch {
    return { ...defaults }
  }
}
export const hud = { ...saved(), available: null, status: 'Проверка…' }
export const alertsOn = () => hud.air && (hud.gearAlert || hud.speedAlert)
export function limitHint() {
  const f = hud.flight
  if (!alertsOn()) return 'Предупреждения выключены'
  if (!hud.enabled) return 'Включите HUD для проверки профиля'
  if (!hud.aircraft) return 'Ожидание полёта'
  if (!f || f.type !== hud.aircraft) return 'Ожидание данных самолёта'
  if (f.status === 'unknown') return 'Профиль не найден. Проверьте справочник через WarLogic-Flight.cmd.'
  const values = []
  if (hud.gearAlert) values.push(f.gear ? 'Шасси ' + f.gear + ' км/ч' : 'Нет предела для шасси')
  if (hud.speedAlert) {
    if (f.swept && f.sweep === null) values.push('Нет положения крыла')
    else {
      if (f.swept) values.push('Крыло ' + f.sweep + '%')
      if (f.ias) values.push((f.swept ? '≈ ' : '') + f.ias + ' км/ч')
      if (f.mach) values.push('М ' + (f.mach / 100).toFixed(2).replace('.', ','))
    }
  }
  return values.join(' · ') || 'Нет данных об ограничениях'
}
export function hudUnit() {
  return Object.hasOwn(hud.units, hud.aircraft) ? hud.units[hud.aircraft] : 'auto'
}
export function radioHint() {
  if (!hud.air) return 'Включается в профиле «Авиация»'
  if (!hud.agl) return 'Выключено для авиации'
  if (!hud.aircraft) return 'Ожидание полёта'
  if (!hud.hasRadio || hud.radio === 'noRadio') return 'Самолёт не передаёт радиовысоту'
  if (hud.radio === 'unknownScale') return 'Шкала не распознана. Выберите единицы прибора.'
  if (hud.radio === 'altitude') {
    const unit = hud.scaleUnit === 'ft' ? 'футы' : 'метры'
    return hudUnit() === 'auto' ? '≈ Автошкала · ' + unit + '. Сверьте с игрой.' : 'Прибор передаёт ' + unit
  }
  return 'Вывод в метрах · шкала хранится для этого самолёта'
}
const layout = () => ({ x: hud.x, y: hud.y, scale: hud.scale, opacity: hud.opacity })
let connection,
  activeKey = '',
  model,
  timer,
  retry,
  checking = false,
  leaving = false
function announce() {
  window.dispatchEvent(new Event('warlogic-hud'))
}
function status(text) {
  if (hud.status === text) return
  hud.status = text
  announce()
}
const states = {
  waiting: 'Ожидание жёлтой метки',
  active: 'Получена дальность до метки',
  error: 'Не удалось обновить HUD',
  standby: 'HUD управляется из другой вкладки',
}
function stop() {
  clearTimeout(timer)
  hud.radio = null
  hud.flight = null
  activeKey = ''
  connection?.abort()
  connection = null
}
const post = (content, signal) =>
  fetch('/api/hud', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(content),
    cache: 'no-store',
  })
async function listen(params) {
  const controller = new AbortController()
  connection = controller
  try {
    const response = await post(params, controller.signal)
    if (!response.ok || !response.body) throw new Error()
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (controller.signal.aborted) return
      if (done) break
      buffer += value
      const rows = buffer.split('\n')
      buffer = rows.pop()
      for (const row of rows) {
        const msg = JSON.parse(row)
        const changed = hud.radio !== msg.radio || hud.scaleUnit !== msg.unit ||
          JSON.stringify(hud.flight) !== JSON.stringify(msg.flight)
        hud.flight = msg.flight
        hud.radio = msg.radio
        hud.scaleUnit = msg.unit
        const showing = msg.radio === 'altitude'
        const text = msg.flight?.warning
          ? msg.flight.warning.level === 1 ? 'Приближение к пределу'
            : msg.flight.warning.delta ? 'Предел превышен' : 'На пределе'
          : showing
          ? msg.state === 'active' ? 'Метка и высота над землёй' : 'Высота над землёй'
          : msg.flight && msg.state === 'waiting'
            ? 'HUD работает · предупреждений нет'
          : msg.radio && !params.ping && msg.state === 'waiting'
            ? 'Ожидание радиовысоты' : states[msg.state] || states.error
        if (changed && text === hud.status) announce()
        else status(text)
      }
    }
  } catch {
    // The server may have restarted. Recheck its capabilities before retry.
  } finally {
    if (connection === controller) {
      stop()
      hud.available = null
      status('Восстанавливаем подключение…')
      retry = setTimeout(check, 1600)
    }
  }
}
function sync() {
  if (leaving || typeof window === 'undefined') return
  const useRadio = model?.air && hud.agl
  const paused = !hud.enabled
    ? 'Выключен'
    : !model
      ? 'Ожидание данных'
      : model.demo
        ? 'В демо HUD на паузе'
        : model.settings?.ping === false && !useRadio && !alertsOn()
          ? 'Включите слой жёлтых меток'
          : null
  if (!hud.available || paused) {
    stop()
    if (hud.available) status(paused)
    return
  }
  const params = { action: 'subscribe', ...layout(), minimap: minimap && !model?.air }
  if (alertsOn()) {
    params.limits = { gear: hud.gearAlert, speed: hud.speedAlert, margin: hud.margin }
    params.ping = model.settings?.ping !== false
  }
  if (useRadio) {
    const unit = hudUnit()
    params.radio = { aircraft: unit === 'auto' ? '' : hud.aircraft, unit }
    params.ping = model.settings?.ping !== false
  }
  const nextKey = JSON.stringify(params)
  if (activeKey === nextKey) return
  stop()
  activeKey = nextKey
  status('Подключение…')
  timer = setTimeout(() => listen(params), 130)
}
async function check() {
  if (checking || leaving) return
  checking = true
  clearTimeout(retry)
  try {
    const response = await fetch('/api/hud', { cache: 'no-store', signal: AbortSignal.timeout(3500) })
    if (!response.ok) throw new Error()
    hud.available = (await response.json()).available === true
    if (!hud.available) status('Нужен модуль WarLogicHUD для Windows')
    sync()
    announce()
  } catch {
    hud.available = null
    status('Нет связи с сервером WarLogic')
    retry = setTimeout(check, 2400)
  } finally {
    checking = false
  }
}
export function updateHud(current, frame) {
  model = current
  hud.air = !!model?.air
  hud.aircraft = hud.air && !model.demo ? activeAircraft(frame) : ''
  hud.hasRadio = Number.isFinite(frame?.indicators?.radio_altitude)
  sync()
}
export function configureHud(changes) {
  const config = normalise({ ...hud, ...changes })
  Object.assign(hud, config)
  try {
    localStorage.setItem(key, JSON.stringify(config))
  } catch {}
  sync()
  announce()
}
export async function previewHud(low = true) {
  if (!hud.available) return false
  try {
    const params = { action: 'preview', ...layout() }
    if (alertsOn() && (!hud.agl || low))
      Object.assign(params, { sample: 'limits', gear: hud.gearAlert, height: hud.agl })
    else if (hud.air && hud.agl) {
      const withDistance = model?.settings?.ping !== false
      params.sample = low ? (withDistance ? 'lowBoth' : 'low') : (withDistance ? 'both' : 'agl')
    }
    const res = await post(params, AbortSignal.timeout(3500))
    if (res.ok) return (await res.json()).ok === true
  } catch {}
  return false
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    leaving = true
    stop()
    clearTimeout(retry)
  })
  window.addEventListener('pageshow', () => {
    if (leaving) {
      leaving = false
      check()
    }
  })
  window.addEventListener('storage', (event) => {
    if (event.key !== key) return
    Object.assign(hud, saved())
    sync()
    announce()
  })
  check()
}
