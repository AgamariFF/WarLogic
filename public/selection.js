import { distance, onMap } from './logic.js'
import { nearestEnemies } from './measure.js'

function visible(p) {
  return onMap(p) && !p.manual && p.kind !== 'pin' && !p.hidden && p.visible !== false
}

function canMeasure(me, d) {
  return (
    visible(me) &&
    (!me.group || me.group === 'player') &&
    Number.isFinite(d?.w) &&
    d.w > 0 &&
    Number.isFinite(d?.h) &&
    d.h > 0
  )
}

function selectable(p) {
  return (
    visible(p) &&
    p.group !== 'player' &&
    p.kind !== 'player' &&
    typeof p.key === 'string' &&
    p.key.length > 0
  )
}

// Keep only the track key between frames. A lock must resolve in the current
// visible set before the UI can use that object's coordinates again.
export class AutoSelection {
  locked = false
  key = ''

  pick(p) {
    if (!selectable(p)) return
    this.locked = true
    this.key = p.key
  }

  auto() {
    this.locked = false
    this.key = ''
  }

  update(me, objects, d, kind = 'tank') {
    if (!canMeasure(me, d) || !Array.isArray(objects)) {
      this.auto()
      return null
    }
    const current = objects.filter(selectable)
    if (this.locked) {
      const selected = current.find((p) => p.key === this.key)
      if (selected) return selected
      this.auto()
    }
    const nearest = nearestEnemies(me, current, d, kind)[0] ?? null
    this.key = nearest?.key ?? ''
    return nearest
  }
}

export function objectiveRows(me, objects, d) {
  if (!Array.isArray(objects)) return []
  const ready = canMeasure(me, d)
  return objects
    .filter((p) => visible(p) && (p.kind === 'zone' || p.kind === 'base' || p.kind === 'ping'))
    .map((p) => ({ p, m: ready ? distance(me, p, d) : null }))
}
