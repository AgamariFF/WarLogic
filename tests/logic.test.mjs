import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  affiliation,
  azimuth,
  bearing,
  clean,
  dimensions,
  direction,
  distance,
  heading,
  identify,
  lengthText,
  onMap,
  rowName,
  sector,
  Tracks,
  trend,
} from '../public/logic.js'
import { demo } from '../public/demo.js'

const info = { valid: true, map_min: [-800, -1250], map_max: [2200, 750], grid_steps: [300, 250] }
const rect = dimensions(info)
const square = dimensions({ valid: true, map_min: [0, 0], map_max: [1000, 1000] })
const pos = (x, y) => ({ x, y })
const tank = (x, id) => ({ x, y: 0.4, id, type: 'tank', icon: 'MediumTank', color: '#ff0011' })
const close = (actual, expected) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8, actual + ' ≠ ' + expected)
}

test('Reject unavailable bounds, degenerate maps and unusable grid steps', () => {
  assert.deepEqual(rect, { w: 3000, h: 2000, gx: 0.1, gy: 0.125 })
  for (const bad of [
    null,
    {},
    { ...info, valid: false },
    { ...info, map_min: [1] },
    { ...info, map_max: [1, Infinity] },
    { ...info, map_min: [2200, 0] },
    { ...info, map_max: [-801, 750] },
    { ...info, map_max: [1e10, 100] },
  ]) {
    assert.equal(dimensions(bad), null)
  }
  for (const step of [null, [0, 100], [100, -1], [1, 1], [50, '50']]) {
    const d = dimensions({ ...info, grid_steps: step })
    assert.equal(sector(pos(0.1, 0.4), d), '—')
    assert.equal(distance(pos(0, 0), pos(1, 0), d), 3000)
  }
})

test('Horizontal distance uses independent metre scales and ignores map origin', () => {
  const a = pos(0.2, 0.5),
    b = pos(0.3, 0.7)
  close(distance(a, b, rect), 500)
  close(distance(b, a, rect), 500)
  assert.equal(distance(a, a, rect), 0)
  assert.equal(distance(a, null, rect), null)
  assert.equal(distance(a, b, null), null)
  assert.equal(distance(pos(NaN, 0), b, rect), null)
  assert.equal(lengthText(null), '—')
  assert.equal(lengthText(499.6), '500 м')
  assert.equal(lengthText(1234.5, true), '1,23 км')
  assert.equal(lengthText(1000).replace(/\s/g, ' '), '1 000 м')
})

test('Angles start at map north, increase clockwise and omit undefined directions', () => {
  assert.deepEqual(
    [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ].map(([x, y]) => direction(x, y)),
    [0, 90, 180, 270],
  )
  assert.equal(heading({ dx: 0, dy: 0 }), null)
  assert.equal(heading({ dx: -1, dy: -1 }), 315)
  assert.equal(bearing(pos(0.2, 0.4), pos(0.2, 0.4), rect), null)
  close(bearing(pos(0.2, 0.5), pos(0.3, 0.35), rect), 45)
  assert.equal(azimuth(359.9), '0° С')
  assert.equal(azimuth(225), '225° ЮЗ')
  assert.equal(azimuth(null), '—')
})

test('Sectors include the outer edge, partial cells and multi-letter row names', () => {
  assert.equal(sector(pos(0, 0), rect), 'A1')
  assert.equal(sector(pos(0.3, 0.125), rect), 'B4')
  assert.equal(sector(pos(1, 1), rect), 'H10')
  assert.equal(sector(pos(1, 1), dimensions({ ...info, grid_steps: [440, 300] })), 'G7')
  const manyCells = dimensions({ ...info, map_min: [0, 0], map_max: [4900, 4900], grid_steps: [100, 100] })
  assert.equal(sector(pos(1, 1), manyCells), 'AW49')
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(rowName), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA'])
  for (const p of [null, pos(-0.1, 0), pos(1, 1.001), pos(0, NaN), pos('0', 0)]) {
    assert.equal(onMap(p), false)
    assert.equal(sector(p, rect), '—')
  }
})

test('Ground sectors start at the world grid origin, air sectors use the whole map', () => {
  const ground = { ...info, grid_zero: [-200, 250], grid_size: [1500, 1000] }
  const d = dimensions(ground)
  assert.deepEqual(d, { ...rect, grid: { left: 0.2, top: 0.25, width: 0.5, height: 0.5 } })
  assert.deepEqual(dimensions(ground, false), rect)
  assert.equal(sector(pos(0.2, 0.25), d), 'A1')
  assert.equal(sector(pos(0.3, 0.375), d), 'B2')
  assert.equal(sector(pos(0.7, 0.75), d), 'D5')
  assert.equal(sector(pos(0.2, 0.25), dimensions(ground, false)), 'C3')
  for (const p of [pos(0.199, 0.4), pos(0.3, 0.249), pos(0.701, 0.4), pos(0.3, 0.751)]) {
    assert.equal(sector(p, d), '—')
  }
  close(distance(pos(0.2, 0.25), pos(0.3, 0.45), d), 500)
})

test('A partial ground cell is included up to the exact right and bottom edges', () => {
  const d = dimensions({
    valid: true,
    map_min: [0, 0],
    map_max: [4096, 4096],
    grid_zero: [1519.449951171875, 2497.25],
    grid_size: [1600, 1600],
    grid_steps: [225, 225],
  })
  const x = 1519.449951171875 / 4096,
    y = (4096 - 2497.25) / 4096
  const p = (m) => pos(x + m / 4096, y + m / 4096)
  assert.equal(sector(p(0), d), 'A1')
  assert.equal(sector(p(1574), d), 'G7')
  assert.equal(sector(p(1575), d), 'H8')
  assert.equal(sector(p(1600), d), 'H8')
  assert.equal(sector(p(1601), d), '—')
})

test('Invalid and full-size grid rectangles do not override the full map', () => {
  const ground = { ...info, grid_zero: [-800, 750], grid_size: [3000, 2000] }
  for (const patch of [
    {},
    { grid_zero: [NaN, 0] },
    { grid_zero: undefined },
    { grid_size: [500] },
    { grid_zero: [-801, 750] },
    { grid_zero: [-800, 751] },
    { grid_zero: [-799, 750] },
    { grid_size: [3001, 2000] },
    { grid_size: [1000, -1] },
    { grid_size: [0, 1] },
  ]) {
    assert.deepEqual(dimensions({ ...ground, ...patch }), rect)
  }
  const band = dimensions({ ...ground, grid_size: [3000, 500] })
  assert.deepEqual(band.grid, { left: 0, top: 0, width: 1, height: 0.25 })
  assert.equal(sector(pos(1, 0.25), band), 'B10')
})

test('Unlabelled zones use their position among all objectives, including labelled ones', () => {
  const zone = (x, label) => ({ x, y: 0.3, type: 'capture_zone', label })
  const markers = new Tracks().update([zone(0.1, 'A'), tank(0.25), zone(0.4), zone(0.6, 'C')], 0, square)
  assert.deepEqual(
    markers.filter((p) => p.kind === 'zone').map((p) => p.label),
    ['A', 'B', 'C'],
  )
})

test('Colour hints can be reversed without turning objectives or spawns into opponents', () => {
  assert.equal(affiliation(tank(0.2)), 'enemy')
  assert.equal(affiliation(tank(0.2), true), 'ally')
  assert.equal(affiliation({ 'color[]': [40, 100, 255] }), 'ally')
  assert.equal(affiliation({ color: 'blue' }, true), 'enemy')
  assert.equal(affiliation({ color: 'green' }, true), 'ally')
  assert.equal(affiliation({ color: '#999999' }), 'other')
  assert.equal(affiliation({ 'color[]': [NaN, 0, 0] }), 'other')
  assert.equal(identify({ ...tank(0.2), icon: 'Player' }).group, 'player')
  assert.equal(identify({ ...tank(0.2), icon: 'capture_zone' }).group, 'other')
  assert.equal(identify({ ...tank(0.2), icon: 'respawn_base_tank' }).kind, 'base')
  assert.equal(identify({ ...tank(0.2), icon: 'Aircraft', type: 'aircraft' }).kind, 'air')
  assert.equal(identify({ type: 'airfield', sx: 0, sy: 0, ex: 1, ey: 1 }), null)
})

test('Unlabelled tracks follow nearby positions regardless of array order', () => {
  const tracks = new Tracks()
  const [a, b] = tracks.update([tank(0.2), tank(0.8)], 0, square)
  const [b2, a2] = tracks.update([tank(0.797), tank(0.202)], 250, square)
  assert.equal(b2.key, b.key)
  assert.equal(a2.key, a.key)
  assert.equal(a2.speed, null)
  const [a3] = tracks.update([tank(0.21)], 1000, square)
  assert.equal(a3.key, a.key)
  close(a3.speed, 36)
  const [same] = tracks.update([tank(0.21)], 1000, square)
  assert.deepEqual(same.path, a3.path)
})

test('Ambiguous matches do not inherit identity in either direction', () => {
  const tracks = new Tracks()
  const pair = [tank(0.498), tank(0.502)]
  const prior = tracks.update(pair, 0, square)
  const [merged] = tracks.update([tank(0.5)], 250, square)
  assert.ok(prior.every((p) => p.key !== merged.key))
  const split = tracks.update(pair, 500, square)
  assert.ok(split.every((p) => p.key !== merged.key))
  assert.notEqual(split[0].key, split[1].key)
})

test('Distinct IDs disambiguate overlapping markers', () => {
  const tracks = new Tracks()
  const [a, b] = tracks.update([tank(0.5, 0), tank(0.5, 1)], 0, square)
  const [b2, a2] = tracks.update([tank(0.5, 1), tank(0.5, 0)], 250, square)
  assert.equal(b2.key, b.key)
  assert.equal(a2.key, a.key)
})

test('Missing contacts, jumps and stale time samples reset tracking', () => {
  const tracks = new Tracks()
  let [prev] = tracks.update([tank(0.5)], 0, square)
  assert.deepEqual(tracks.update([], 250, square), [])
  for (const [at, x] of [
    [500, 0.5],
    [750, 0.9],
    [3500, 0.9],
    [3400, 0.9],
  ]) {
    const [next] = tracks.update([tank(x)], at, square)
    assert.notEqual(next.key, prev.key)
    assert.equal(next.path.length, 1)
    assert.equal(next.speed, null)
    prev = next
  }
})

test('Range trends use only recent samples and distinguish approach from separation', () => {
  const first = { at: 0, m: 900 }
  assert.equal(trend([]), null)
  assert.equal(trend([first, { at: 300, m: 850 }]), null)
  assert.equal(trend([first, { at: 2000, m: 880 }]), -10)
  assert.equal(trend([first, { at: 2000, m: 880 }, { at: 4000, m: 910 }]), 15)
  assert.equal(trend([first, { at: 4000, m: 910 }]), null)
})

test('Remove game colour codes and control characters while preserving Russian text', () => {
  assert.equal(clean('  <color=@teamRedColor>Точка А</color>\u0000\nВперёд!\u001f '), 'Точка А\nВперёд!')
  assert.equal(clean(null), '')
  assert.equal(clean(0), '0')
})

test('Demo is repeatable and supplies valid positions, objectives, instruments and a feed', () => {
  for (const time of [0, 1.25, 60, 1200, 7200]) {
    const frame = demo(time)
    assert.deepEqual(frame, demo(time))
    assert.equal(frame.at, time * 1000)
    assert.deepEqual(frame.errors, [])
    assert.ok(dimensions(frame.info))
    assert.ok(frame.objects.every(onMap))
    const markers = new Tracks().update(frame.objects, frame.at, dimensions(frame.info))
    assert.equal(markers.filter((p) => p.group === 'player').length, 1)
    assert.ok(markers.some((p) => p.group === 'enemy' && p.kind === 'tank'))
    assert.ok(markers.some((p) => p.group === 'ally'))
    assert.deepEqual(
      markers.filter((p) => p.kind === 'zone').map((p) => p.label),
      ['A', 'B', 'C'],
    )
    assert.ok(frame.mission.objectives.length && frame.chat.length && frame.hud.events.length)
    assert.ok(frame.state.valid && frame.indicators.valid)
  }
})

test('Closest opposing ground marker in the opening demo frame is in D5', () => {
  const frame = demo(0),
    d = dimensions(frame.info)
  const markers = new Tracks().update(frame.objects, frame.at, d)
  const player = markers.find((p) => p.group === 'player')
  const enemies = markers.filter((p) => p.group === 'enemy' && p.kind === 'tank')
  const [nearest] = enemies.sort((a, b) => distance(a, player, d) - distance(b, player, d))
  assert.equal(sector(nearest, d), 'D5')
  assert.equal(Math.round(distance(nearest, player, d)), 858)
})
