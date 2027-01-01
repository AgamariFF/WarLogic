import { distance, isVisibleMarker } from './logic.js'

// The overlay has exactly one data source: the nearest visible yellow ping.
// Do not fall back to the selected vehicle, a capture point or a demo marker.
export function hudDistance(model, at, now = Date.now()) {
  if (
    !model ||
    model.demo ||
    model.settings?.ping === false ||
    !isVisibleMarker(model.me) ||
    !Array.isArray(model.visible) ||
    !Number.isFinite(at) ||
    !Number.isFinite(now) ||
    at > now ||
    now - at > 1800 ||
    !Number.isFinite(model.d?.w) ||
    !Number.isFinite(model.d?.h) ||
    model.d.w <= 0 ||
    model.d.h <= 0
  )
    return null
  let meters = Infinity,
    approx = false
  for (const p of model.visible) {
    if (p?.kind !== 'ping' || !isVisibleMarker(p)) continue
    const m = distance(model.me, p, model.d)
    if (Number.isFinite(m) && m < meters) {
      meters = m
      approx = Boolean(model.estimated || model.me.estimated || p.estimated)
    }
  }
  return meters <= 9999999 ? { meters: Math.round(meters), approx } : null
}
