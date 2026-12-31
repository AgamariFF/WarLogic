import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demo } from '../public/demo.js'
import { dimensions, distance, Tracks } from '../public/logic.js'
import { AutoSelection, objectiveRows } from '../public/selection.js'

const d = { w: 2000, h: 1000 }
const me = { x: 0, y: 0, key: 'self', kind: 'player', group: 'player' }
const a = { x: 0.1, y: 0, key: 'a', kind: 'tank', group: 'enemy' }
const b = { x: 0, y: 0.15, key: 'b', kind: 'tank', group: 'enemy' }
const air = { ...a, x: 0.01, key: 'air', kind: 'air' }
const ally = { ...a, x: 0.02, key: 'ally', group: 'ally' }
const zone = { ...a, x: 0.4, key: 'zone', kind: 'zone', group: 'other' }
const base = { ...a, x: 0.05, key: 'base', kind: 'base', group: 'other' }

test('Automatic selection follows the nearest visible enemy of the current profile', () => {
  const selection = new AutoSelection()
  const all = Object.freeze([me, ally, a, b, air, zone, base])
  assert.equal(selection.update(me, all, d), b)
  assert.equal(selection.key, 'b')
  assert.equal(selection.locked, false)
  assert.equal(selection.update({ ...me, x: 0.09 }, all, d), a)
  assert.equal(selection.update(me, all, d, 'air'), air)
  assert.equal(selection.update(me, [a, b], d, 'air'), null)
  assert.equal(selection.key, '')
})

test('One click tracks the current coordinates of a chosen enemy, ally or objective', () => {
  for (const p of [a, ally, zone, base]) {
    const selection = new AutoSelection()
    selection.pick(p)
    assert.equal(selection.locked, true)
    assert.equal(selection.key, p.key)
    const moved = { ...p, x: 0.9 }
    assert.equal(selection.update(me, [b, moved], d), moved)
    selection.auto()
    assert.equal(selection.locked, false)
    assert.equal(selection.key, '')
    assert.equal(selection.update(me, [b, moved], d), b)
  }
})

test('Losing a track falls back immediately without relocking a reappearing key', () => {
  const selection = new AutoSelection()
  selection.pick(a)
  assert.equal(selection.update(me, [a, b], d), a)
  assert.equal(selection.update(me, [b], d), b)
  assert.equal(selection.locked, false)
  assert.equal(selection.update(me, [a, b], d), b)
  selection.pick(b)
  assert.equal(selection.update(me, [{ ...b, hidden: true }, a], d), a)
  assert.equal(selection.locked, false)
  selection.pick(a)
  assert.equal(selection.update(me, [], d), null)
  assert.equal(selection.key, '')
})

test('No derived target from missing positions, legacy pins or hidden and invalid objects', () => {
  const selection = new AutoSelection()
  const invalid = [
    null,
    me,
    { ...a, kind: 'pin' },
    { ...a, manual: true },
    { ...a, visible: false },
    { ...a, x: 1.5 },
    { ...a, key: '' },
  ]
  for (const p of invalid) selection.pick(p)
  assert.equal(selection.locked, false)
  assert.equal(selection.update(me, invalid, d), null)
  for (const lost of [null, { ...me, manual: true }, { ...me, y: NaN }, ally]) {
    selection.pick(a)
    assert.equal(selection.update(lost, [a], d), null)
    assert.equal(selection.key, '')
    assert.equal(selection.locked, false)
  }
  assert.equal(selection.update(me, null, d), null)
  assert.equal(selection.update(me, [a], null), null)
})

test('Objective rows preserve map order, with unknown distances when the player is missing', () => {
  const all = [zone, a, b, me, ally, null, base, { ...zone, x: NaN }]
  assert.deepEqual(objectiveRows(me, all, d), [
    { p: zone, m: 800 },
    { p: base, m: 100 },
  ])
  for (const rows of [objectiveRows(null, all, d), objectiveRows(me, all, null)]) {
    assert.deepEqual(rows, [
      { p: zone, m: null },
      { p: base, m: null },
    ])
  }
  assert.deepEqual(objectiveRows(me, null, d), [])
})

test('Demo ground and air tracks supply profile-specific contacts and objectives', () => {
  for (const airborne of [false, true]) {
    const frame = demo(0, airborne)
    const bounds = dimensions(frame.info)
    const markers = new Tracks().update(frame.objects, frame.at, bounds)
    const player = markers.find((p) => p.group === 'player')
    const kind = airborne ? 'air' : 'tank'
    const picked = new AutoSelection().update(player, markers, bounds, kind)
    assert.equal(picked.group, 'enemy')
    assert.equal(picked.kind, kind)
    const rows = objectiveRows(player, markers, bounds)
    assert.deepEqual(
      rows.map(({ p }) => p.kind),
      airborne ? ['base'] : ['zone', 'zone', 'zone'],
    )
    for (const { p, m } of rows) assert.equal(m, distance(player, p, bounds))
  }
})
