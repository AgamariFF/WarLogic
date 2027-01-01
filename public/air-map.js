import { affiliation, bearing, distance, isVisibleMarker, onMap, isPing } from './logic.js'

// Use only the actual game's identifier. Never infer a marker type from
// its movement, an unrelated word inside its name or a cockpit reading.
export function mapLabel(row) {
  const raw = [row.icon, row.type].find(
    (s) => typeof s === 'string' && s !== 'none' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(s),
  )
  if (raw === 'point_of_interest') return 'Ориентир'
  return raw || ''
}

export function gameTypes(rows) {
  const counts = new Map()
  if (!Array.isArray(rows)) return []
  for (const row of rows) {
    if (!row || row.hidden || row.visible === false || row.lastSeen) continue
    const key =
      typeof row.type === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(row.type) ? row.type : 'other'
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

// The game's airfield records specify a segment, not an x/y point. Always
// compute its length in the full map's metric coordinate system.
export function friendlyRunways(rows, me, d, { swap = false, minRunway = 1000 } = {}) {
  if (!Array.isArray(rows) || !Number.isFinite(d?.w) || !Number.isFinite(d?.h) || d.w <= 0 || d.h <= 0)
    return []
  const result = [],
    seen = new Set()
  for (const r of rows) {
    if (
      r?.type !== 'airfield' ||
      r.hidden ||
      r.visible === false ||
      r.lastSeen ||
      affiliation(r, swap) !== 'ally'
    )
      continue
    const { sx, sy, ex, ey } = r
    const a = { x: sx, y: sy },
      b = { x: ex, y: ey }
    if (!onMap(a) || !onMap(b)) continue
    const length = distance(a, b, d)
    if (!Number.isFinite(length) || length <= 0 || length < minRunway) continue
    const id = [[sx, sy].join(','), [ex, ey].join(',')].sort().join('/')
    if (seen.has(id)) continue
    seen.add(id)
    const middle = { x: (sx + ex) / 2, y: (sy + ey) / 2 }
    const here = isVisibleMarker(me) ? me : null
    result.push({
      sx,
      sy,
      ex,
      ey,
      ...middle,
      length,
      meters: distance(here, middle, d),
      bearing: bearing(here, middle, d),
    })
  }
  return result.sort((a, b) => a.meters - b.meters || b.length - a.length)
}

// Some air missions share hundreds of surface objects with the map. Keep the
// aviation view legible and exclude naval icons even when labelled ground_model.
const naval =
  /^(?:ship|boat|naval|warship|battleship|battlecruiser|aircraftcarrier|submarine|(?:missile)?(?:destroyer|lightcruiser|heavycruiser|cruiser|frigate|corvette))$/i
const normal = (value) => String(value || '').replace(/[_ -]/g, '')
export function airObjects(rows, { airGround = false } = {}) {
  if (!Array.isArray(rows)) return []
  return rows.filter((p) => {
    if (!p) return false
    if (p.icon === 'Player' || isPing(p)) return true
    const type = normal(p.type),
      icon = normal(p.icon)
    if (naval.test(type) || naval.test(icon) || type === 'airfield') return false
    if (
      !airGround &&
      /^(?:groundmodel|groundvehicle|tank|vehicle|wheeled|tracked|armoredcar|ifv|spaa)$/i.test(type)
    )
      return false
    return true
  })
}
