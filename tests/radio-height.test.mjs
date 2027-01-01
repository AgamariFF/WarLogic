import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cockpitScale, radioHeight } from '../public/radio-height.js'
import { liveLine, hudLine } from '../hud.mjs'

const at = 1800000000000
const auto = { aircraft: '', unit: 'auto' }
const settings = { aircraft: 'sample', unit: 'm' }
function frame(raw = 205) {
  return {
    at, indicatorsAt: at, stateAt: at, online: true,
    info: { valid: true, map_generation: 3 },
    state: { valid: true, 'H, m': 535 },
    objects: [{ type: 'aircraft', icon: 'Player', x: 0.5, y: 0.45 }],
    indicators: { valid: true, type: 'sample', army: 'air', radio_altitude: raw,
      altitude_min: 754.73, altitude_hour: 1754.73, altitude_10k: 1754.73 },
  }
}
test('Height comes only from the radio instrument, with rounded m and ft readings', () => {
  const f = frame()
  assert.equal(cockpitScale(f), 'ft')
  assert.deepEqual(radioHeight(f, auto, at), { status: 'altitude', meters: 62, approx: true, unit: 'ft' })
  f.indicators.altitude_hour = f.indicators.altitude_min = f.indicators.altitude_10k = 535.2
  f.indicators.radio_altitude = 66.89
  assert.deepEqual(radioHeight(f, auto, at), { status: 'altitude', meters: 67, approx: true, unit: 'm' })
  f.indicators.radio_altitude = 0
  assert.equal(radioHeight(f, auto, at).meters, 0)
  for (const bad of [null, undefined, '25', NaN, Infinity, -1, 10000]) {
    f.indicators.radio_altitude = bad
    assert.equal(radioHeight(f, settings, at).status, 'noRadio')
  }
})
test('No fallback to barometric altitude or to a different aircraft’s manual scale', () => {
  const f = frame()
  f.indicators.altitude_min = 535
  assert.equal(radioHeight(f, auto, at).status, 'unknownScale')
  assert.equal(radioHeight(f, settings, at).meters, 205)
  assert.equal(radioHeight(f, { ...settings, unit: 'ft' }, at).meters, 62)
  assert.equal(radioHeight(f, settings, at).approx, false)
  f.indicators.type = 'different'
  assert.equal(radioHeight(f, settings, at).status, 'unknownScale')
  delete f.indicators.radio_altitude
  assert.equal(radioHeight(f, auto, at).status, 'noRadio')
})
test('Near sea level only the same continuous flight may keep a previously identified scale', () => {
  const f = frame(), cache = {}
  assert.equal(radioHeight(f, auto, at, cache).unit, 'ft')
  f.state['H, m'] = 5
  f.indicators.radio_altitude = 13
  assert.equal(radioHeight(f, auto, at + 300, cache).meters, 4)
  assert.equal(radioHeight(f, auto, at + 300).status, 'unknownScale')
  f.info.map_generation++
  assert.equal(radioHeight(f, auto, at + 350, cache).status, 'unknownScale')
})
test('No active altitude with missing player, hangar, demo or expired channels', () => {
  const f = frame()
  for (const patch of [
    { demo: true }, { online: false }, { info: { valid: false } }, { state: { valid: false } },
    { indicators: { ...f.indicators, army: 'tank' } }, { indicators: { ...f.indicators, valid: false } },
    { objects: [] }, { objects: [{ ...f.objects[0], hidden: true }] },
    { at: at + 1 }, { stateAt: at - 651 }, { indicatorsAt: at - 651 }, { indicatorsAt: undefined },
  ]) assert.equal(radioHeight({ ...f, ...patch }, settings, at).status, 'noFlight')
})
test('Altitude and marker arrive independently with distinct colour modes and bounded values', () => {
  const pos = { x: 50, y: 78, scale: 100, opacity: 90 }
  const agl = radioHeight(frame(), auto, at)
  const ping = { meters: 231, approx: false }
  assert.equal(liveLine(pos, null, agl), 'agl 62 1 50 78 100 90')
  assert.equal(liveLine(pos, ping, agl), 'both 231 0 50 78 100 90 62 1')
  assert.equal(liveLine(pos, ping, { status: 'noRadio' }), 'show 231 0 50 78 100 90')
  assert.equal(liveLine(pos, null, { ...agl, meters: -1 }), 'hide')
  assert.equal(liveLine(pos, null, { ...agl, approx: 'true' }), 'hide')
  assert.equal(hudLine({ ...pos, action: 'preview', sample: 'agl' }), 'testagl 82 1 50 78 100 90')
  assert.equal(hudLine({ ...pos, action: 'preview', sample: 'both' }), 'testboth 455 1 50 78 100 90 82 1')
})
