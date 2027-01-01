import { affiliation, dimensions, onMap } from './logic.js'

export const locations = Object.freeze({
  archipelago: 'Архипелаг',
  city: 'Юго-восточный город',
  kamchatka: 'Камчатка',
  northern_islands: 'Долина вулканов',
})
export const eventLayers = [
  ['eventFields', 'Аэродромы'],
  ['eventStores', 'Склады и предприятия'],
  ['eventSites', 'Площадки и опорные пункты'],
  ['eventOther', 'Прочие стационарные объекты'],
]
const groups = {
  field: 'eventFields',
  fuel: 'eventStores',
  supply: 'eventStores',
  assembly: 'eventSites',
  post: 'eventSites',
  site: 'eventOther',
}
export function filterReferences(match, settings) {
  if (!match || !settings.escalation) return []
  return match.points.filter((p) => settings[groups[p.kind]])
}

function observed(rows, info, d, swap) {
  const lines = []
  for (const r of rows) {
    if (r?.type !== 'airfield' || r.hidden || r.visible === false || r.lastSeen) continue
    const { sx, sy, ex, ey } = r
    if (!onMap({ x: sx, y: sy }) || !onMap({ x: ex, y: ey })) continue
    const side = affiliation(r, swap)
    if (side === 'other') continue
    const a = info.map_min[0] + sx * d.w,
      b = info.map_max[1] - sy * d.h
    const c = info.map_min[0] + ex * d.w,
      e = info.map_max[1] - ey * d.h
    const length = Math.hypot(a - c, b - e)
    if (length >= 100) lines.push({ a, b, c, e, length, side })
    if (lines.length > 128) return []
  }
  return lines
}

function sameStrip(f, point) {
  const [a, b, c, e] = point.strip
  const length = Math.hypot(a - c, b - e)
  if (Math.abs(f.length - length) > 8) return false
  if (point.kind === 'field') {
    if (length <= 1000 || f.length <= 1000) return false
    // Runway ends may be reported in either order.
    return (
      (Math.hypot(a - f.a, b - f.b) < 15 && Math.hypot(c - f.c, e - f.e) < 15) ||
      (Math.hypot(c - f.a, e - f.b) < 15 && Math.hypot(a - f.c, b - f.e) < 15)
    )
  }
  // The auxiliary pads may rotate in the client, but retain their centre
  // and length. Use them to distinguish this event from a shared terrain.
  return length >= 199 && length <= 501 && Math.hypot(a + c - f.a - f.c, b + e - f.b - f.e) < 30
}

function examine(map, lines, info, d, previous) {
  if (!map || !Object.hasOwn(locations, map.id) || !Array.isArray(map.points) || map.points.length > 500)
    return null
  const matched = new Map()
  const liveFields = new Set()
  const changed = new Set()
  const teams = [0, 0, 0]
  let enemyTeam = previous?.enemyTeam ?? null
  const points = []
  for (const p of map.points) {
    if (
      !p ||
      ![1, 2].includes(p.team) ||
      !Object.hasOwn(groups, p.kind) ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.z)
    )
      return null
    const point = {
      team: p.team,
      kind: p.kind,
      x: (p.x - info.map_min[0]) / d.w,
      y: (info.map_max[1] - p.z) / d.h,
    }
    if (onMap(point)) points.push(point)
    if (!p.strip) continue
    if (!Array.isArray(p.strip) || p.strip.length !== 4 || !p.strip.every(Number.isFinite)) return null
    if (!['field', 'fuel', 'supply', 'assembly'].includes(p.kind)) continue
    for (const line of lines) {
      if (!sameStrip(line, p)) continue
      const opposite = line.side === 'enemy' ? p.team : 3 - p.team
      if (p.kind === 'field') {
        if (enemyTeam !== null && enemyTeam !== opposite) return null
        enemyTeam = opposite
      }
      // A duplicated airfield entry is only one piece of evidence.
      const key = [
        Math.round((p.strip[0] + p.strip[2]) / 2),
        Math.round((p.strip[1] + p.strip[3]) / 2),
      ].join('/')
      if (matched.has(key)) {
        if (matched.get(key).side !== line.side) return null
        continue
      }
      matched.set(key, { point, side: line.side, opposite })
      if (p.kind === 'field') {
        teams[p.team]++
        liveFields.add(point)
      }
    }
  }
  // Auxiliary pads may change ownership while the airfields remain stable.
  // Do not draw a friendly pad as an opposing reference or infer a new team from it.
  let pads = 0
  for (const { point, opposite } of matched.values()) {
    if (point.kind === 'field') continue
    if (opposite === enemyTeam) pads++
    else changed.add(point)
  }
  const major = lines.filter((f) => f.length > 1000)
  // Long runways disappear over the course of the event. In a late join
  // compare the surviving set, not the initial number of strips.
  const fieldCount = map.points.filter((p) => p.kind === 'field').length
  const distinct = major.filter((f) => f.length >= 3500).length
  const subset = fieldCount >= 10 && liveFields.size === major.length &&
    (previous || (teams[1] && teams[2] &&
      (major.length >= 6 || (major.length >= 4 && distinct >= 2))))
  if (!subset && (teams[1] < 2 || teams[2] < 2 || pads < 2)) return null
  if (teams[1] + teams[2] < major.length * 0.75) return null
  return {
    id: map.id,
    runwaysOnly: pads < 2,
    enemyTeam,
    matched: matched.size,
    points: points.filter((p) => p.team === enemyTeam && !changed.has(p) &&
      (p.kind !== 'field' || liveFields.has(p))),
  }
}

export function matchEvent(frame, guide, swap = false, previous = null) {
  const info = frame?.info
  if (
    !frame?.online ||
    frame.demo ||
    frame.source === 'minimap' ||
    info?.hud_type !== 0 ||
    !Array.isArray(frame.objects) ||
    guide?.version !== 1 ||
    !Array.isArray(guide.maps) ||
    guide.maps.length > 4
  )
    return null
  const d = dimensions(info, false)
  if (!d) return null
  const key = Number.isInteger(info.map_generation)
    ? JSON.stringify([info.map_generation, info.map_min, info.map_max, info.grid_zero, info.grid_steps, swap])
    : null
  const prior = key && previous?.key === key && [1, 2].includes(previous.enemyTeam) ? previous : null
  const lines = observed(frame.objects, info, d, swap)
  if (lines.length < 4 && !prior) return null
  if (!lines.length && !frame.objects.some((p) => p?.icon === 'Player')) return null
  let found = null
  for (const map of guide.maps) {
    if (prior && prior.id !== map?.id) continue
    const candidate = examine(map, lines, info, d, prior)
    if (!candidate) continue
    if (found) return null
    found = { ...candidate, key }
  }
  return found
}
