import assert from 'node:assert/strict'
import { test } from 'node:test'
import { friendlyRunways, airObjects } from '../public/air-map.js'

const d = { w: 20000, h: 10000 }
const me = { x: 0.5, y: 0.5 }
const settings = { swap: false, minRunway: 1000 }
const runway = (sx, sy, ex, ey) => ({ type: 'airfield', sx, sy, ex, ey, color: 'blue' })
const near = runway(0.45, 0.25, 0.55, 0.25)
const far = runway(0.625, 0.375, 0.625, 0.625)
const close = (actual, value) =>
  assert.ok(Number.isFinite(actual) && Math.abs(actual - value) < 1e-7, `${actual} ≠ ${value}`)

test('Runways use independent metre scales and are ordered by distance to the centre', () => {
  const east = runway(0.7, 0.4, 0.7, 0.6)
  const rows = Object.freeze([east, near])
  const result = friendlyRunways(rows, me, d, settings)
  assert.equal(result.length, 2)
  const [north, right] = result
  for (const key of ['sx', 'sy', 'ex', 'ey']) close(north[key], near[key])
  close(north.x, 0.5)
  close(north.y, 0.25)
  close(north.length, 2000)
  close(north.meters, 2500)
  close(north.bearing, 0)
  close(right.x, 0.7)
  close(right.y, 0.5)
  close(right.length, 2000)
  close(right.meters, 4000)
  close(right.bearing, 90)
})

test('Missing player position leaves runway geometry available without range or bearing', () => {
  const [field] = friendlyRunways([runway(0.2, 0.1, 0.26, 0.26)], null, d, settings)
  close(field.length, 2000)
  close(field.x, 0.23)
  close(field.y, 0.18)
  assert.equal(field.meters, null)
  assert.equal(field.bearing, null)
})

test('Duplicate strips, reversed endpoints, invalid geometry and hidden records are excluded', () => {
  const rows = [
    near,
    { ...near },
    runway(near.ex, near.ey, near.sx, near.sy),
    { ...far, hidden: true },
    { ...far, visible: false },
    { ...far, lastSeen: true },
    { ...far, type: 'waypoint' },
    { ...far, sx: NaN },
    { ...far, sy: -0.1 },
    { ...far, ex: 1.01 },
    { ...far, ey: undefined },
    { ...far, sx: '0.25' },
    runway(0.3, 0.2, 0.3, 0.2),
  ]
  const result = friendlyRunways(rows, me, d, { ...settings, minRunway: 0 })
  assert.equal(result.length, 1)
  close(result[0].x, 0.5)
  close(result[0].y, 0.25)
})

test('The minimum length includes the exact limit and applies in metres to both axes', () => {
  const rows = [
    runway(0, 0.7, 0.05, 0.7),
    runway(0.8, 0, 0.8, 0.1),
    runway(0, 0.4, 0.049, 0.4),
    runway(0.3, 0, 0.3, 0.099),
  ]
  const accepted = friendlyRunways(rows, me, d, settings)
  assert.equal(accepted.length, 2)
  for (const field of accepted) close(field.length, 1000)
  assert.deepEqual(friendlyRunways(rows, me, d, { ...settings, minRunway: 1001 }), [])
})

test('A team swap exchanges blue and red, preserving green allies and excluding neutral strips', () => {
  const rows = [
    near,
    { ...far, color: undefined, 'color[]': [40, 100, 255] },
    { ...runway(0.2, 0.3, 0.3, 0.3), color: 'red' },
    { ...runway(0.7, 0.5, 0.8, 0.5), color: 'green' },
    { ...runway(0.1, 0.3, 0.15, 0.3), color: 'white' },
  ]
  const centres = (swap) =>
    friendlyRunways(rows, me, d, { ...settings, swap })
      .map((p) => Math.round(p.x * 1000))
      .sort((a, b) => a - b)
  assert.deepEqual(centres(false), [500, 625, 750])
  assert.deepEqual(centres(true), [250, 750])
})

test('The air map keeps player, mission and aircraft icons while filtering ground and naval symbols', () => {
  const marker = (type, icon) => ({ type, icon, x: 0.4, y: 0.2 })
  const visible = [
    marker('aircraft', 'Player'),
    marker('aircraft', 'Fighter'),
    marker('aircraft', 'Bomber'),
    marker('capture_zone', 'capture_zone'),
    marker('waypoint', 'waypoint'),
    marker('bombing_point', 'bombing_point'),
  ]
  const ground = [marker('ground_model', 'MediumTank'), marker('tank', 'Tank')]
  const ships = ['MissileLightCruiser', 'MissileFrigate', 'MissileDestroyer', 'MissileCorvette'].map(
    (icon) => marker('ground_model', icon),
  )
  const rows = Object.freeze([...visible, ...ground, ...ships])
  assert.deepEqual(airObjects(rows, { airGround: false }), visible)
  assert.deepEqual(airObjects(rows, { airGround: true }), [...visible, ...ground])
})
