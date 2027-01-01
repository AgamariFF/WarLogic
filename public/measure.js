import { distance, onMap } from './logic.js'

const positive = (n) => Number.isFinite(n) && n > 0
const scaled = (d) => positive(d?.w) && positive(d?.h)

// The caller passes the currently visible layers. Keep the original marker
// references so the canvas and the list can share the same selection.
export function nearestEnemies(me, all, d, kind = 'tank') {
  if (!onMap(me) || !Array.isArray(all) || !scaled(d)) return []
  if (kind !== 'tank' && kind !== 'air') return []
  return all
    .filter(
      (p) =>
        p !== me && onMap(p) && p.visible !== false && !p.hidden && p.group === 'enemy' && p.kind === kind,
    )
    .map((p) => ({ p, m: distance(me, p, d) }))
    .sort((a, b) => Number(!!a.p.lastSeen) - Number(!!b.p.lastSeen) || a.m - b.m)
    .map((entry) => entry.p)
}
