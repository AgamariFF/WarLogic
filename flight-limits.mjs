import { readFileSync, statSync } from 'node:fs'
import { activeAircraft } from './public/radio-height.js'
import { validLimits } from './import-limits.mjs'

// In-game values only. These two profiles work without any downloaded data.
// The event variants explicitly use the same flight model as the base variant.
const fixed = { gear: 482, ias: 1458, mach: 1.75 }
const variable = {
  gear: 611,
  ias: [[0, 808], [0.5, 1347], [1, 1617]],
  mach: [[0, 0.9], [0.5, 2], [1, 2.45]],
}
export const builtIn = {
  'f-5t_thailand': fixed,
  f_111f: variable,
  f_111f_japan_killstreak: variable,
  f_111f_iaf_killstreak: variable,
  f_111f_killstreak: variable,
}

export function flightCatalog() {
  try {
    const url = new URL('./public/local/flight-limits.json', import.meta.url)
    if (statSync(url).size > 1024 * 1024) return builtIn
    const db = JSON.parse(readFileSync(url, 'utf8'))
    if (validLimits(db)) return { ...db.profiles, ...builtIn }
  } catch {
    // The full catalog is optional. No network request is made during a match.
  }
  return builtIn
}

const between = (v, min, max) => Number.isFinite(v) && v >= min && v <= max

// Interpolate adjacent knots only. An absent wing indicator must not select
// the lever position, the fastest configuration or the value from a last frame.
export function limitAt(curve, sweep, min, max) {
  if (!Array.isArray(curve)) return between(curve, min, max) ? curve : null
  if (!between(sweep, 0, 1) || curve.length < 2 || curve.length > 32) return null
  let value = null
  for (let j = 0; j < curve.length; j++) {
    const pair = curve[j]
    if (!Array.isArray(pair) || pair.length !== 2) return null
    const [x, y] = pair
    if (!between(x, 0, 1) || !between(y, min, max)) return null
    if (j === 0) continue
    const [x0, y0] = curve[j - 1]
    if (x <= x0) return null
    if (x0 <= sweep && sweep <= x) value = y0 + (y - y0) * (sweep - x0) / (x - x0)
  }
  return value
}

export function flightLimits(frame, config, catalog = builtIn, now = Date.now(), memory = {}) {
  const type = activeAircraft(frame)
  const valid = type && !frame.demo && Number.isFinite(now) &&
    [frame.at, frame.stateAt, frame.indicatorsAt].every((t) => between(t, now - 650, now))
  const last = memory.previous
  memory.previous = null
  if (!valid || !config) return { status: 'noFlight' }
  if (!Object.hasOwn(catalog, type) || !catalog[type]) return { status: 'unknown', type }
  const p = catalog[type]
  const swept = Array.isArray(p.ias) || Array.isArray(p.mach)
  const position = frame.indicators.wing_sweep_indicator
  const ias = limitAt(p.ias, position, 1, 9999)
  const mach = limitAt(p.mach, position, 0.01, 9.99)
  const gear = between(p.gear, 1, 9999) ? p.gear : null
  const result = {
    status: 'ready', type, swept,
    sweep: swept && between(position, 0, 1) ? Math.round(position * 100) : null,
    ias: ias === null ? null : Math.round(ias),
    mach: mach === null ? null : Math.round(mach * 100),
    gear: gear === null ? null : Math.round(gear),
  }
  const margin = between(config.margin, 0, 15) ? config.margin : 5
  const gen = frame.info.map_generation
  const same = last?.type === type && last.gen === gen && between(now - last.at, 0, 650)
  const speed = frame.state['IAS, km/h']
  const extension = frame.state['gear, %']
  let best = 0
  function consider(kind, reading, threshold) {
    if (threshold === null || !between(reading, 0, kind === 3 ? 9.99 : 9999)) return
    const ratio = reading / threshold
    // Only the amber release edge is damped. Reaching the limit always
    // changes colour immediately, as does leaving the red zone.
    const buffer = margin > 0 && same && last.kind === kind ? 1 : 0
    const level = reading >= threshold ? 2 : ratio * 100 >= 100 - margin - buffer ? 1 : 0
    if (!level) return
    const priority = level * 10 + (kind === 1 ? 5 : 0) + Math.min(4, ratio)
    if (priority <= best) return
    best = priority
    // Send only the gap. A nonzero gap must stay distinct from an exact match
    // after rounding (km/h or hundredths of Mach).
    const gap = Math.abs(reading - threshold) * (kind === 3 ? 100 : 1)
    result.warning = { kind, level, delta: gap === 0 ? 0 : Math.max(1, Math.round(gap)) }
    memory.previous = { type, gen, kind, at: now }
  }
  if (config.gear && between(extension, 0, 100) && extension > 0)
    consider(1, speed, gear)
  if (config.speed) {
    consider(swept ? 4 : 2, speed, ias)
    consider(3, frame.state.M, mach)
  }
  return result
}
