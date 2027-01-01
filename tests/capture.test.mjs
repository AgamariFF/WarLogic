import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markerSource, ObjectiveLabels } from '../capture.mjs'
const info = {
  valid: true,
  hud_type: 1,
  grid_size: [1600, 1600],
  grid_zero: [-800, 800],
  map_generation: 8,
}
const snapshot = (at = 1) => ({ info, objects: null, at, errors: ['objects'] })
test('Overlapping symbols do not rename a confirmed point or resurrect vehicles', () => {
  const history = new ObjectiveLabels()
  const grid = { ...info, map_min: [-1024, -1024], map_max: [1024, 1024] }
  const zone = (label, x = 0.25, color = 'red') => ({ icon: 'capture_zone', x, y: 0.5, label, color })
  const base = { icon: 'respawn_base_tank', x: 0.8, y: 0.8 }
  const tank = { icon: 'Tank', color: 'red', x: 0.5, y: 0.6 }
  const sample = (t, rows, key = 'one') => history.update(rows, key, t, { height: 1080 }, grid)
  for (let i = 0; i < 3; i++) sample(250 * i, [zone('A'), tank, base])
  const fresh = sample(750, [zone('B', 0.252, 'blue'), base])
  assert.deepEqual(fresh, [base, zone('A', 0.25, 'blue')])
  assert.equal(sample(1000, [base])[1].color, 'unknown')
  assert.deepEqual(sample(1900, [base]), [base])
  assert.deepEqual(sample(2200, [zone('C')], 'two'), [zone('C')])
  assert.deepEqual(sample(2300, []), [])
  assert.deepEqual(sample(2400, [zone('•')]), [zone('•')])
})
test('Duplicate optical letters never appear as two identically named capture points', () => {
  const history = new ObjectiveLabels()
  const template = { icon: 'capture_zone', type: 'capture_zone', color: 'red', y: 0.2, label: 'A' }
  const markers = [
    { ...template, x: 0.2 },
    { ...template, x: 0.4 },
  ]
  const result = history.update(
    markers,
    'one',
    120,
    { height: 1080 },
    { ...info, map_min: [-1024, -1024], map_max: [1024, 1024] },
  )
  assert.deepEqual(
    result.map((p) => p.label),
    ['A', '•'],
  )
})
test('Never request pixels with a disabled switch, missing map, another HUD or native coordinates', async () => {
  let reads = 0
  const augment = markerSource({
    sample: async () => {
      reads++
      return null
    },
  })
  assert.equal((await augment(snapshot(), false)).minimapStatus, 'off')
  for (const entry of [
    { info: null },
    { info: { ...info, valid: false } },
    { info: { ...info, hud_type: 2 } },
    { objects: [{ icon: 'Player' }] },
  ]) {
    const result = await augment({ ...snapshot(), ...entry }, true)
    assert.equal(result.source, '8111')
    assert.equal(result.minimapStatus, 'unused')
  }
  assert.equal(reads, 0)
})
test('Readers share one sample. The buffer is cleared and no image appears in JSON', async () => {
  const bytes = Buffer.alloc(64, 7)
  let n = 0
  const augment = markerSource(
    {
      sample: async () => {
        n++
        return { bytes }
      },
    },
    () => [{ icon: 'Player', x: 0.3, y: 0.1 }],
  )
  const [a, b] = await Promise.all([augment(snapshot(), true), augment(snapshot(), true)])
  assert.equal(a.source, 'minimap')
  assert.deepEqual(a, b)
  assert.equal(n, 1)
  assert.ok(bytes.every((x) => x === 0))
  assert.ok(!JSON.stringify(a).includes('bytes'))
})
test('HUD and map share a slow sample across distinct telemetry timestamps', async () => {
  const bytes = Buffer.alloc(64, 7)
  let samples = 0
  const augment = markerSource(
    {
      sample: async () => {
        samples++
        return { bytes }
      },
    },
    (frame) => (frame.bytes[0] ? [{ icon: 'map_ping', x: 0.3, y: 0.1 }] : []),
  )
  const read = (at) => augment({ ...snapshot(at), objects: [{ icon: 'Player' }] }, true, true)
  const [first, second] = await Promise.all([read(1000), read(1230)])
  assert.equal(samples, 1)
  assert.equal(first.objects.length, 2)
  assert.deepEqual(first.objects, second.objects)
  assert.ok(bytes.every((x) => x === 0))
  assert.equal((await read(1520)).objects.length, 1)
  assert.equal(samples, 2)
})
test('Dropped frames do not reuse old markers. Exceptions clear pixels', async () => {
  const bytes = Buffer.alloc(8, 3)
  let i = 0
  const augment = markerSource({ sample: async () => ({ bytes }) }, () => {
    if (++i === 1) return [{ icon: 'Player' }]
    if (i === 2) throw new Error('incomplete')
    return []
  })
  assert.equal((await augment(snapshot(), true)).objects.length, 1)
  bytes.fill(9)
  assert.equal((await augment(snapshot(2), true)).objects, null)
  assert.equal((await augment(snapshot(3), true)).minimapStatus, 'waiting')
  assert.ok(bytes.every((x) => x === 0))
})
