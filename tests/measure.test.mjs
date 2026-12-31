import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demo } from '../public/demo.js'
import { dimensions, distance, sector, Tracks } from '../public/logic.js'
import { gridPoint, nearestEnemies, routeLength } from '../public/measure.js'

const d = { w: 3000, h: 2000, gx: 0.1, gy: 0.125 }
const point = (x, y) => ({ x, y })
const enemy = (x, y) => ({ x, y, group: 'enemy', kind: 'tank' })
const close = (actual, expected) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-9, actual + ' ≠ ' + expected)
}

test('Closest visible ground markers and pins are ordered by metres, without mutating input', () => {
  const me = point(0, 0)
  const a = enemy(0.1, 0),
    b = enemy(0, 0.12)
  const pin = { ...point(0, 0.01), group: 'enemy', kind: 'pin' }
  const all = Object.freeze([
    a,
    b,
    pin,
    me,
    null,
    enemy(1.1, 0),
    enemy(NaN, 0),
    { ...a, group: 'ally' },
    { ...a, kind: 'air' },
    { ...a, kind: 'zone' },
    { ...a, visible: false },
    { ...pin, hidden: true },
    { ...pin, group: 'other' },
    { ...pin, group: 'ally' },
  ])
  const result = nearestEnemies(me, all, d)
  assert.deepEqual(result, [pin, b, a])
  assert.equal(result[0], pin)
  assert.equal(result[1], b)
  assert.equal(all[0], a)
  assert.deepEqual(nearestEnemies(null, all, d), [])
  assert.deepEqual(nearestEnemies(point(-1, 0), all, d), [])
  assert.deepEqual(nearestEnemies(me, all, null), [])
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

test('Routes sum each leg in metres and never bridge invalid segments', () => {
  const a = point(0, 0),
    b = point(0.1, 0),
    c = point(0.1, 0.2)
  assert.equal(routeLength([], d), 0)
  assert.equal(routeLength([a], d), 0)
  close(routeLength([a, b, c], d), 700)
  close(routeLength([a, b, b, c, a], d), 1200)
  assert.equal(routeLength(null, d), null)
  assert.equal(routeLength([a, b], { w: 0, h: 500 }), null)
  assert.equal(routeLength([a, b], null), null)
  for (const bad of [null, point(1.1, 0), point(Infinity, 0), point(0, NaN)]) {
    assert.equal(routeLength([a, bad, c], d), null)
  }
})

test('Grid entry is case-insensitive, accepts spaces and round-trips extended rows', () => {
  const p = gridPoint(' d 5 ', d)
  close(p.x, 0.45)
  close(p.y, 0.4375)
  assert.deepEqual(p, gridPoint('D5', d, '5'))
  const fine = { gx: 1 / 49, gy: 1 / 49 }
  for (const label of ['A1', 'Z7', 'AA8', 'AW49']) {
    for (let n = 1; n <= 9; n++) assert.equal(sector(gridPoint(label, fine, n), fine), label)
  }
  assert.equal(gridPoint('AW50', fine), null)
  assert.equal(gridPoint('AX49', fine), null)
})

test('NumPad 7 is top left, 3 bottom right, and 5 the centre of each sector', () => {
  const one = { gx: 1, gy: 1 }
  const keypad = [
    [7, 8, 9],
    [4, 5, 6],
    [1, 2, 3],
  ]
  keypad.forEach((row, y) =>
    row.forEach((n, x) => {
      const p = gridPoint('A1', one, n)
      close(p.x, (2 * x + 1) / 6)
      close(p.y, (2 * y + 1) / 6)
    }),
  )
})

test('Partial rightmost and bottom sectors are clipped before subdivision', () => {
  const edge = { gx: 0.3, gy: 0.45 }
  const center = gridPoint('C4', edge)
  close(center.x, 0.95)
  close(center.y, 0.95)
  const last = gridPoint('C4', edge, 3)
  close(last.x, 1 - 0.1 / 6)
  close(last.y, 1 - 0.1 / 6)
  assert.equal(sector(last, edge), 'C4')
  assert.equal(gridPoint('D4', edge), null)
  assert.equal(gridPoint('C5', edge), null)
  assert.deepEqual(gridPoint('A1', { gx: 2, gy: 3 }), point(0.5, 0.5))
})

test('Invalid sector labels, grid scales and keypad values return null', () => {
  for (const value of [null, 1, '', 'D0', 'D05', 'D-1', 'D1.2', 'H11', 'I1', '1D', 'D5x', 'D5/7']) {
    assert.equal(gridPoint(value, d), null)
  }
  for (const grid of [null, {}, { gx: 0, gy: 1 }, { gx: 1, gy: -1 }, { gx: NaN, gy: 1 }]) {
    assert.equal(gridPoint('A1', grid), null)
  }
  for (const n of [null, -1, 0, 10, '10', '7x', false, 1.1, NaN]) {
    assert.equal(gridPoint('A1', d, n), null)
  }
})
