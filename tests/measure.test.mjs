import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demo } from '../public/demo.js'
import { dimensions, distance, sector, Tracks } from '../public/logic.js'
import { nearestEnemies } from '../public/measure.js'

const d = { w: 3000, h: 2000, gx: 0.1, gy: 0.125 }
const point = (x, y) => ({ x, y })
const enemy = (x, y) => ({ x, y, group: 'enemy', kind: 'tank' })
test('Closest visible ground markers are ordered by metres without mutating input', () => {
  const me = point(0, 0)
  const a = enemy(0.1, 0),
    b = enemy(0, 0.12)
  const plane = { ...enemy(0, 0.01), kind: 'air' }
  const all = Object.freeze([
    a,
    b,
    plane,
    me,
    null,
    enemy(1.1, 0),
    enemy(NaN, 0),
    { ...a, group: 'ally' },
    { ...a, kind: 'zone' },
    { ...a, visible: false },
    { ...a, hidden: true },
    { ...plane, hidden: true },
    { ...plane, group: 'other' },
    { ...plane, group: 'ally' },
  ])
  const result = nearestEnemies(me, all, d)
  assert.deepEqual(result, [b, a])
  assert.equal(result[0], b)
  assert.equal(result[1], a)
  assert.deepEqual(nearestEnemies(me, all, d, 'air'), [plane])
  assert.deepEqual(nearestEnemies(me, all, d, 'zone'), [])
  assert.equal(all[0], a)
  assert.deepEqual(nearestEnemies(null, all, d), [])
  assert.deepEqual(nearestEnemies(point(-1, 0), all, d), [])
  assert.deepEqual(nearestEnemies(me, all, null), [])
  assert.deepEqual(nearestEnemies(me, all, { w: 0, h: 500 }), [])
  assert.deepEqual(nearestEnemies(me, [], d), [])
  assert.deepEqual(nearestEnemies(me, null, d), [])
})

test('Nearest selection works on the demo snapshot and keeps ties stable', () => {
  const frame = demo(0),
    bounds = dimensions(frame.info)
  const all = new Tracks().update(frame.objects, frame.at, bounds)
  const me = all.find((p) => p.group === 'player')
  const [first] = nearestEnemies(me, all, bounds)
  assert.equal(sector(first, bounds), 'D5')
  assert.equal(Math.round(distance(me, first, bounds)), 858)
  const same = [enemy(0, 0.5), enemy(1, 0.5)]
  assert.equal(nearestEnemies(point(0.5, 0.5), same, d)[0], same[0])
})
