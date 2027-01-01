import { isVisibleMarker } from './logic.js'

const foot = 0.3048
export const validAircraft = (id) => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(id)
export const manualUnit = (value) => value === 'm' || value === 'ft'

// The simulator exports the cockpit scale without a unit tag. The barometric
// needles can identify that scale but must NEVER supply the height itself.
export function cockpitScale(frame) {
  const h = frame?.state?.['H, m']
  if (!Number.isFinite(h) || Math.abs(h) < 12) return null
  const needles = Object.entries(frame?.indicators ?? {})
    .filter(([key, n]) => /^altitude\d*_(hour|min|10k)$/.test(key) && Number.isFinite(n))
  if (needles.length < 2) return null
  const tolerance = Math.max(1.5, Math.abs(h) * 0.025)
  // Needles may wrap at 1,000 or 10,000 units. A wrapped needle
  // can corroborate a scale, but cannot establish it alone.
  const agrees = (factor) => needles.some(([, n]) => Math.abs(n * factor - h) <= tolerance) &&
    needles.every(([key, n]) => {
      const period = key.endsWith('_min') ? 1000 : 10000
      const diff = h / factor - n
      return Math.abs(diff - period * Math.round(diff / period)) * factor <= tolerance
    })
  const m = agrees(1), ft = agrees(foot)
  return m === ft ? null : m ? 'm' : 'ft'
}

export function activeAircraft(frame) {
  const i = frame?.indicators
  return frame?.online && frame.info?.valid && frame.state?.valid && i?.valid &&
    i.army === 'air' && validAircraft(i.type) && Array.isArray(frame.objects) &&
    frame.objects.some((p) => p?.icon === 'Player' && isVisibleMarker(p))
    ? i.type : ''
}

export function radioHeight(frame, config, now = Date.now(), cache = {}) {
  const type = activeAircraft(frame)
  const flight = type && JSON.stringify([type, frame.info.map_generation])
  if (cache.flight !== flight || now - cache.at > 1000 || now < cache.at) cache.unit = null
  cache.flight = flight
  if (!type || !Number.isFinite(now) || frame.demo) return { status: 'noFlight' }
  const times = [frame.at, frame.indicatorsAt, frame.stateAt]
  if (times.some((t) => !Number.isFinite(t) || t > now || now - t > 650))
    return { status: 'noFlight' }
  const raw = frame.indicators.radio_altitude
  if (!Number.isFinite(raw) || raw < 0) return { status: 'noRadio' }
  const manual = config?.aircraft === type && manualUnit(config.unit)
  // Close to sea level a ratio would be meaningless. Only keep the scale
  // acquired in this same uninterrupted flight, never a previous measurement.
  const h = frame.state['H, m']
  const inferred = cockpitScale(frame)
  if (inferred || !Number.isFinite(h) || Math.abs(h) >= 12) cache.unit = inferred
  cache.at = now
  const unit = manual ? config.unit : cache.unit
  if (!unit) return { status: 'unknownScale' }
  const meters = raw * (unit === 'ft' ? foot : 1)
  if (meters > 9999) return { status: 'noRadio' }
  // Keep the 40 m colour boundary on the same side as the unrounded reading.
  const displayed = meters < 40 ? Math.min(39, Math.round(meters)) : Math.round(meters)
  return { status: 'altitude', meters: displayed, approx: !manual, unit }
}
