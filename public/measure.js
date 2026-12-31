import { distance, onMap, sector } from './logic.js'

const positive = (n) => Number.isFinite(n) && n > 0
const scaled = (d) => positive(d?.w) && positive(d?.h)

// The caller passes the currently visible layers. Keep the original marker
// references so the canvas and the list can share the same selection.
export function nearestEnemies(me, all, d, kind = 'tank') {
  if (!onMap(me) || !Array.isArray(all) || !scaled(d)) return []
  return all
    .filter(
      (p) =>
        p !== me &&
        onMap(p) &&
        p.visible !== false &&
        !p.hidden &&
        p.group === 'enemy' &&
        (p.kind === kind || p.kind === 'pin'),
    )
    .map((p) => ({ p, m: distance(me, p, d) }))
    .sort((a, b) => a.m - b.m)
    .map((entry) => entry.p)
}

export function routeLength(points, d) {
  if (!Array.isArray(points) || !scaled(d)) return null
  let total = 0
  for (let i = 0; i < points.length; i++) {
    if (!onMap(points[i])) return null
    if (i) total += distance(points[i - 1], points[i], d)
  }
  return Number.isFinite(total) ? total : null
}

// Clip the sector to the actual edge before splitting it into thirds.
function subcell(index, step, third) {
  const start = index * step
  const end = Math.min(1, start + step)
  return start + ((end - start) * (third + 0.5)) / 3
}

export function gridPoint(input, d, cell = 5) {
  if (typeof input !== 'string' || !positive(d?.gx) || !positive(d?.gy)) return null
  if (typeof cell === 'string' && /^[1-9]$/.test(cell)) cell = Number(cell)
  if (!Number.isInteger(cell) || cell < 1 || cell > 9) return null

  const label = input
    .trim()
    .toUpperCase()
    .match(/^([A-Z]{1,3})\s*([1-9]\d{0,4})$/)
  if (!label) return null
  let row = 0
  for (const letter of label[1]) row = row * 26 + letter.charCodeAt(0) - 64
  const column = Number(label[2])
  if ((column - 1) * d.gx >= 1 || (row - 1) * d.gy >= 1) return null
  const p = {
    x: subcell(column - 1, d.gx, (cell - 1) % 3),
    y: subcell(row - 1, d.gy, 2 - Math.floor((cell - 1) / 3)),
  }
  // Match the grid renderer's rounding for exact multiples at the right/bottom edge.
  return sector(p, d) === label[1] + label[2] ? p : null
}
