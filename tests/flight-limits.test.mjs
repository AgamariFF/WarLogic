import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtIn, flightLimits, limitAt } from '../flight-limits.mjs'
import { hudLine, liveLine } from '../hud.mjs'
import { radioHeight } from '../public/radio-height.js'

const now = 1800000000000
const config = { gear: true, speed: true, margin: 5 }
const placement = { x: 50, y: 0, scale: 100, opacity: 75 }
function frame(ias = 300, gear = 0, mach = 0.4) {
  return {
    at: now, stateAt: now, indicatorsAt: now, online: true,
    info: { valid: true, map_generation: 1 },
    objects: [{ icon: 'Player', type: 'aircraft', x: 0.4, y: 0.6 }],
    indicators: { valid: true, type: 'f-5t_thailand', army: 'air' },
    state: { valid: true, 'IAS, km/h': ias, 'gear, %': gear, M: mach, 'TAS, km/h': 2500 },
  }
}
const assess = (f, options = config, memory = {}) => flightLimits(f, options, builtIn, now, memory)

test('Gear alerts start with the actual extension, protect against an invalid value and obey settings', () => {
  for (const gear of [null, 0, -1, 101, NaN, '50']) assert.equal(assess(frame(601, gear)).warning, undefined)
  assert.equal(assess(frame(457, 20)).warning, undefined)
  assert.deepEqual(assess(frame(458, 1)).warning, { kind: 1, level: 1, delta: 24 })
  assert.deepEqual(assess(frame(482, 100)).warning, { kind: 1, level: 2, delta: 0 })
  assert.equal(assess(frame(480, 1), { ...config, margin: 0 }).warning, undefined)
  assert.equal(assess(frame(600, 20), { ...config, gear: false }).warning, undefined)
  assert.equal(assess(frame(600, 0)).warning, undefined)
})
test('IAS and Mach are separate limits. Only the most urgent warning is sent', () => {
  assert.deepEqual(assess(frame(1400)).warning, { kind: 2, level: 1, delta: 58 })
  assert.deepEqual(assess(frame(1458)).warning, { kind: 2, level: 2, delta: 0 })
  assert.deepEqual(assess(frame(1458.01)).warning, { kind: 2, level: 2, delta: 1 })
  assert.deepEqual(assess(frame(300, 0, 1.75)).warning, { kind: 3, level: 2, delta: 0 })
  assert.deepEqual(assess(frame(300, 0, 1.70)).warning, { kind: 3, level: 1, delta: 5 })
  assert.equal(assess(frame(300, 0, 1.75), { ...config, speed: false }).warning, undefined)
  assert.deepEqual(assess(frame(480, 1, 1.85)).warning, { kind: 3, level: 2, delta: 10 })
  assert.deepEqual(assess(frame(500, 1, 1.85)).warning, { kind: 1, level: 2, delta: 18 })
})
test('Hysteresis affects the amber release only, never red, stale data or a new map', () => {
  const memory = {}
  assert.equal(assess(frame(482, 30), config, memory).warning.level, 2)
  assert.equal(assess(frame(456, 30), config, memory).warning.level, 1)
  const f = frame(456, 30)
  f.info.map_generation++
  assert.equal(assess(f, config, memory).warning, undefined)
})
test('Variable wings use the measured position and interpolate each local model interval', () => {
  const f = frame(900)
  f.indicators.type = 'f_111f_japan_killstreak'
  f.indicators.wing_sweep_lever = 1
  for (const [sweep, ias, mach] of [[0, 808, 90], [0.25, 1078, 145], [0.5, 1347, 200],
    [0.75, 1482, 223], [1, 1617, 245]]) {
    f.indicators.wing_sweep_indicator = sweep
    const r = assess(f)
    assert.equal(r.ias, ias)
    assert.equal(r.mach, mach)
    assert.equal(r.warning?.kind, sweep === 0 ? 4 : undefined)
    if (sweep === 0) assert.equal(r.warning.delta, 92)
  }
  for (const position of [undefined, -0.02, 1.1, null, '1']) {
    f.indicators.wing_sweep_indicator = position
    assert.equal(assess(f).warning, undefined)
    assert.equal(assess(f).ias, null)
  }
  f.state['gear, %'] = 1
  assert.equal(assess(f).warning.delta, 289)
  assert.equal(limitAt([[0, 1000], [1, 1200], [0.5, 1300]], 0.3, 1, 9999), null)
})
test('No fallback on a missing profile, demo, expired sample or an inactive aircraft', () => {
  const f = frame(1700, 100, 2)
  for (const patch of [{ online: false }, { demo: true }, { objects: [] }, { info: { valid: false } },
    { indicatorsAt: now - 651 }, { stateAt: now + 5 }, { at: null }]) {
    assert.equal(assess({ ...f, ...patch }).warning, undefined)
  }
  f.indicators.type += '_unknown'
  assert.equal(assess(f).status, 'unknown')
})
test('A measured 39.99 m stays below the red boundary even after converting feet', () => {
  const f = frame()
  for (const [unit, scale] of [['m', 1], ['ft', 0.3048]]) {
    for (const [value, expected] of [[0, 0], [39.99, 39], [40, 40], [40.3, 40]]) {
      f.indicators.radio_altitude = value / scale
      assert.equal(radioHeight(f, { aircraft: f.indicators.type, unit }, now).meters, expected)
    }
  }
})
test('HUD command contains only the gap and preserves simultaneous distance and AGL', () => {
  const warning = assess(frame(639, 100)).warning
  const height = { status: 'altitude', meters: 0, approx: false }
  assert.equal(liveLine(placement, null, null, warning), 'flight 50 0 100 75 0 0 0 0 1 2 157')
  assert.equal(liveLine(placement, { meters: 0, approx: true }, height, warning),
    'flight 50 0 100 75 1 1 1 0 1 2 157')
  assert.equal(liveLine(placement, null, null, assess(frame(482, 1)).warning), 'flight 50 0 100 75 0 0 0 0 1 2 0')
  for (const delta of [0, -1, 10000, null, 2.5])
    assert.equal(liveLine(placement, null, null, { kind: 1, level: 1, delta }), 'hide')
  assert.equal(liveLine(placement, null, null, { ...warning, kind: 5 }), 'hide')
  const preview = { ...placement, action: 'preview', sample: 'limits', gear: true, height: true }
  assert.equal(hudLine(preview), 'testflight 50 0 100 75 0 0 37 0 1 2 18')
  assert.equal(hudLine({ ...placement, action: 'preview', sample: 'low' }), 'testagl 36 0 50 0 100 75')
  assert.equal(hudLine({ ...placement, action: 'preview', sample: 'lowBoth' }), 'testboth 455 1 50 0 100 75 36 0')
  assert.equal(hudLine({ ...preview, limit: 481 }), null)
})
