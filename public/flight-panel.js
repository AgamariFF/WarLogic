import { lengthText, azimuth } from './logic.js'
import { esc, icon } from './icons.js'

function delta(value, units) {
  if (!Number.isFinite(value)) return ''
  const n = Math.round(value)
  const signed = (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n)
  return `<small data-delta="${Math.sign(n)}" title="Изменение за 10 секунд">${signed} ${units} · 10 с</small>`
}
function notes(status, s) {
  if (!status) return ''
  const hints = []
  if (s.airReserve && Number.isFinite(status.fuelPct) && status.fuelPct <= s.fuelLimit) {
    hints.push(`<strong>Мало топлива · ${String(status.fuelPct).replace('.', ',')} %</strong>`)
  }
  if (s.airControls)
    for (const [name, label, key] of [
      ['gear', 'Шасси', 'gear'],
      ['flaps', 'Закрылки', 'flaps'],
      ['brake', 'Возд. тормоз', 'airbrake'],
    ]) {
      const value = status[name]
      if (Number.isFinite(value) && value > 0 && !s[key])
        hints.push(`<span>${label} ${Math.max(1, Math.round(value))} %</span>`)
    }
  return hints.length ? `<div class="air-notes">${hints.join('')}</div>` : ''
}
function runway(r, s) {
  if (!s.runwayInfo || !Number.isFinite(r?.meters)) return ''
  const angle = Number.isFinite(r.bearing) ? `<span>${azimuth(r.bearing)}</span>` : ''
  return `<div class="air-return" title="Расстояние и азимут до центра ближайшей союзной полосы. Длина по данным карты.">
    ${icon('air', 17)}<span>ВПП</span><b>${lengthText(r.meters, s.auto)}</b>${angle}<small>Длина ${lengthText(r.length, false)}</small></div>`
}
export function flightPanel(rows, status, nearest, s) {
  const time = rows.find((row) => row.key === 'fuelTime')
  const joined = time && rows.some((row) => row.key === 'fuelPct')
  const instruments = rows.map((row) => {
    if (row.key === 'fuelTime' && joined) return ''
    let detail = ''
    if (s.airTrend && row.key === 'ias') detail = delta(status?.speedDelta, 'км/ч')
    if (s.airTrend && row.key === 'altitude') detail = delta(status?.altDelta, 'м')
    if (row.key === 'fuelPct' && joined)
      detail = `<small title="Оценка при текущем расходе">${esc(time.value)}</small>`
    const title =
      { ias: 'Скорость IAS', altitude: 'Высота', climb: 'Верт. скорость', fuelPct: 'Топливо' }[row.key] ||
      row.label
    return `<div class="metric"><span>${esc(title)}</span><b>${esc(row.value)}</b>${detail}</div>`
  })
  return instruments.join('') + notes(status, s) + runway(nearest, s)
}
