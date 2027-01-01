import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hudDistance } from '../public/hud.js'
import { distanceFromSnapshot, hudLine } from '../hud.mjs'

const at = 1_800_000_000_000
const me = { x: 0.3, y: 0.4 }
const ping = { x: 0.4, y: 0.6, kind: 'ping' }
const model = {
  d: { w: 3000, h: 2000 },
  me,
  visible: [ping],
  estimated: false,
  demo: false,
  settings: { ping: true },
}
const measure = (patch, age = 0) => hudDistance({ ...model, ...patch }, at, at + age)

test('HUD uses the map scales, rounds to whole metres and preserves a zero distance', () => {
  assert.deepEqual(measure({}), { meters: 500, approx: false })
  const nearby = { ...ping, x: me.x + 0.0012, y: me.y }
  assert.deepEqual(measure({ visible: [nearby] }), { meters: 4, approx: false })
  assert.deepEqual(measure({ visible: [{ ...ping, ...me }] }), { meters: 0, approx: false })
})

test('The nearest visible ping wins by metres, independent of array order and current target', () => {
  const farther = { kind: 'ping', x: 0.5, y: 0.4, estimated: true }
  const hidden = { kind: 'ping', x: 0.31, y: 0.41, hidden: true }
  const target = { ...me, kind: 'tank', group: 'enemy', blink: true }
  const visible = [farther, hidden, target, { ...hidden, hidden: false, visible: false }, ping]
  for (const list of [visible, [...visible].reverse()]) {
    assert.deepEqual(measure({ visible: list, target }), { meters: 500, approx: false })
  }
})

test('An optical player position or an estimated ping marks the distance as approximate', () => {
  for (const estimated of [true, false]) {
    for (const optical of [true, false]) {
      const result = measure({ estimated, visible: [{ ...ping, estimated: optical }] })
      assert.deepEqual(result, { meters: 500, approx: estimated || optical })
    }
  }
  assert.deepEqual(measure({ me: { ...me, estimated: true } }), { meters: 500, approx: true })
})

test('The HUD stays blank for other marker types, hidden pings and expired observations', () => {
  for (const kind of ['tank', 'air', 'base', 'zone', 'other', 'player']) {
    assert.equal(measure({ visible: [{ ...ping, kind, label: '!' }] }), null)
  }
  assert.equal(measure({ visible: [] }), null)
  assert.equal(measure({ visible: [{ ...ping, hidden: true }] }), null)
  assert.equal(measure({ visible: [{ ...ping, visible: false }] }), null)
  assert.equal(measure({ visible: [{ ...ping, lastSeen: true }] }), null)
  assert.deepEqual(measure({}, 1800), { meters: 500, approx: false })
  assert.equal(measure({}, 1801), null)
})

test('A demo, disabled pings, a missing player or missing bounds suppress the HUD', () => {
  for (const patch of [
    { demo: true },
    { settings: { ping: false } },
    { me: null },
    { me: undefined },
    { d: null },
    { d: undefined },
    { d: { w: 0, h: 2000 } },
    { d: { w: Infinity, h: 2000 } },
    { me: { x: NaN, y: 0.5 } },
    { visible: [null, { ...ping, x: -0.1 }] },
    { visible: null },
  ]) {
    assert.equal(measure(patch), null)
  }
})

test('A background snapshot uses only current player and ping coordinates from the same frame', () => {
  const player = { ...me, icon: 'Player' }
  const marker = { x: ping.x, y: ping.y, type: 'map_ping', icon: 'map_ping', color: 'yellow' }
  const target = { ...me, icon: 'Tank', type: 'tank', color: 'red', blink: true }
  const frame = {
    at,
    online: true,
    source: '8111',
    info: { valid: true, map_min: [-1000, -600], map_max: [2000, 1400] },
    objects: [player, target, marker],
  }
  const read = (patch) => distanceFromSnapshot({ ...frame, ...patch }, at + 300)
  assert.deepEqual(read({}), { meters: 500, approx: false })
  assert.deepEqual(read({ source: 'minimap' }), { meters: 500, approx: true })
  assert.deepEqual(read({ objects: [player, { ...marker, estimated: true }] }), {
    meters: 500,
    approx: true,
  })
  assert.equal(read({ objects: [player, target] }), null)
  assert.equal(read({ objects: [target, marker] }), null)
  assert.equal(read({ objects: null }), null)
  assert.equal(read({ online: false }), null)
  assert.equal(read({ at: at - 1800 }), null)
})

const placement = { x: 50, y: 78, scale: 100, opacity: 90 }
const show = { action: 'show', meters: 455, approx: true, ...placement }
const preview = { action: 'preview', ...placement }

test('The Windows command formatter emits fixed commands and flags', () => {
  assert.equal(hudLine(show), 'show 455 1 50 78 100 90')
  assert.equal(hudLine({ ...show, approx: false }), 'show 455 0 50 78 100 90')
  assert.equal(hudLine({ action: 'hide' }), 'hide')
  assert.equal(hudLine(preview), 'preview 455 1 50 78 100 90')
})

test('The formatter accepts the inclusive measurement and placement limits', () => {
  const min = { x: 0, y: 0, scale: 60, opacity: 30 }
  const max = { x: 100, y: 100, scale: 200, opacity: 100 }
  assert.equal(hudLine({ ...show, ...min, meters: 0 }), 'show 0 1 0 0 60 30')
  assert.equal(hudLine({ ...show, ...max, meters: 9999999 }), 'show 9999999 1 100 100 200 100')
  assert.equal(hudLine({ ...preview, ...min }), 'preview 455 1 0 0 60 30')
  assert.equal(hudLine({ ...preview, ...max }), 'preview 455 1 100 100 200 100')
})

test('Out-of-range values, fractions, non-finite numbers and implicit conversions are rejected', () => {
  const ranges = { meters: [0, 9999999], x: [0, 100], y: [0, 100], scale: [60, 200], opacity: [30, 100] }
  for (const [field, [min, max]] of Object.entries(ranges)) {
    for (const payload of field === 'meters' ? [show] : [show, preview]) {
      for (const bad of [
        min - 1,
        max + 1,
        min + 0.5,
        NaN,
        Infinity,
        -Infinity,
        String(min),
        null,
        true,
        [min],
      ]) {
        assert.equal(hudLine({ ...payload, [field]: bad }), null, `${payload.action} ${field} = ${bad}`)
      }
    }
  }
  for (const approx of [0, 1, 'true', 'false', null, {}]) {
    assert.equal(hudLine({ ...show, approx }), null)
  }
})

test('Only complete command-specific payloads are accepted, with no extra text or fields', () => {
  for (const payload of [show, preview, { action: 'hide' }]) {
    for (const field of Object.keys(payload)) {
      const incomplete = { ...payload }
      delete incomplete[field]
      assert.equal(hudLine(incomplete), null, `${payload.action} missing ${field}`)
    }
    assert.equal(hudLine({ ...payload, text: 'hello' }), null)
    assert.equal(hudLine({ ...payload, extra: 1 }), null)
  }
  for (const invalid of [
    null,
    undefined,
    [],
    'show',
    0,
    {},
    { action: 'other' },
    { action: 'hide', x: 50 },
    { ...preview, meters: 1 },
    { ...preview, approx: false },
    { ...show, action: 'show\nhide' },
    { ...show, meters: '455\nhide' },
    { ...show, approx: '1 50 78 100 90' },
  ]) {
    assert.equal(hudLine(invalid), null)
  }
})
