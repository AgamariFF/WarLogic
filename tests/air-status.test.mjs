import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FlightStatus } from '../public/air-status.js'
import { flightDemo } from '../public/flight.js'

const base = 1_800_000_000_000
const blank = {
  speedDelta: null,
  altDelta: null,
  fuelSeconds: null,
  fuelPct: null,
  gear: null,
  flaps: null,
  brake: null,
  ias: null,
  altitude: null,
  vertical: null,
  load: null,
  heading: null,
}

function frame(t, values = {}) {
  return {
    at: base + t * 1000,
    online: true,
    info: { valid: true, map_generation: 3, map_min: [-4000, -4000], map_max: [4000, 4000] },
    indicators: { valid: true, type: 'demo', compass: -8 },
    state: {
      valid: true,
      'IAS, km/h': 300 + t * 2,
      'H, m': 1200 - t * 4,
      'Vy, m/s': -4,
      Ny: 1.2,
      'gear, %': 0,
      'flaps, %': 30,
      'airbrake, %': 100,
      'Mfuel, kg': 120 - t / 2,
      'Mfuel0, kg': 200,
      ...values,
    },
  }
}

function ready() {
  const status = new FlightStatus()
  for (let t = 0; t <= 12; t++) status.update(frame(t))
  return status
}

test('Status returns numbers with genuine zeros and reuses the formatted instrument fuel estimate', () => {
  const status = ready()
  const values = status.update(frame(12))
  assert.deepEqual(values, {
    speedDelta: 20,
    altDelta: -40,
    fuelSeconds: 228,
    fuelPct: 57,
    gear: 0,
    flaps: 30,
    brake: 100,
    ias: 324,
    altitude: 1152,
    vertical: -4,
    load: 1.2,
    heading: 352,
  })
  const metrics = Object.fromEntries(status.metrics().map(({ key, value }) => [key, value]))
  assert.equal(metrics.fuelTime, '≈ 3 мин 48 с')
  assert.equal(metrics.fuelPct, '57 %')
  assert.equal(metrics.heading, '352°')
})

test('A complete ten-second window is required, with interpolation at its left edge', () => {
  const status = new FlightStatus()
  status.update(frame(0, { 'IAS, km/h': 200, 'H, m': 700 }))
  status.update(frame(2, { 'IAS, km/h': 217, 'H, m': 732 }))
  for (const t of [3.75, 5, 7.2, 9.999]) {
    const values = status.update(frame(t))
    assert.equal(values.speedDelta, null)
    assert.equal(values.altDelta, null)
    assert.equal(values.fuelSeconds, null)
  }
  const exact = status.update(frame(10))
  assert.equal(exact.speedDelta, 320 - 200)
  assert.equal(exact.altDelta, 1160 - 700)
  const interpolated = status.update(frame(10.5))
  assert.equal(interpolated.speedDelta, 321 - (200 + 17 / 4))
  assert.equal(interpolated.altDelta, 1158 - (700 + 32 / 4))
  const duplicate = status.update(frame(10.5, { 'IAS, km/h': 325 }))
  assert.equal(duplicate.speedDelta, interpolated.speedDelta + 4)
  assert.equal(duplicate.altDelta, interpolated.altDelta)
})

test('Only valid, unit-specific fields are used, without guessing from unrelated instruments', () => {
  const status = new FlightStatus()
  const invalid = {
    at: 0,
    state: {
      valid: true,
      'IAS, km/h': '123',
      'TAS, km/h': 400,
      'H, m': NaN,
      'Vy, m/s': Infinity,
      'gear, %': -1,
      'flaps, %': 101,
      'airbrake, %': false,
      'Mfuel, kg': 50,
      'Mfuel0, kg': 0,
      Ny: null,
    },
    indicators: { valid: true, speed: 200, compass: '90' },
  }
  assert.deepEqual(status.update(invalid), blank)
  const onlyHeading = frame(1, { valid: false })
  assert.deepEqual(status.update(onlyHeading), { ...blank, heading: 352 })
  const values = status.update({
    at: 2000,
    indicators: { valid: false, compass: 270 },
    state: { valid: true, 'H, m': -25, 'IAS, km/h': 0, Ny: -0.3, 'Mfuel, kg': 0, 'Mfuel0, kg': 100 },
  })
  assert.deepEqual(values, { ...blank, altitude: -25, ias: 0, load: -0.3, fuelPct: 0 })
})

test('A missing field restarts its own ten-second window without losing a continuous channel', () => {
  for (const [field, lost, kept, expected] of [
    ['IAS, km/h', 'speedDelta', 'altDelta', -40],
    ['H, m', 'altDelta', 'speedDelta', 20],
  ]) {
    const status = ready()
    const missing = status.update(frame(13, { [field]: null }))
    assert.equal(missing[lost], null)
    assert.equal(missing[kept], expected)
    for (let t = 14; t < 24; t++) assert.equal(status.update(frame(t))[lost], null)
    assert.ok(Number.isFinite(status.update(frame(24))[lost]))
  }
})

test('Offline, hangar and absent frames clear all readings and history immediately', () => {
  for (const invalid of [
    undefined,
    null,
    {},
    { ...frame(13), online: false },
    { ...frame(13), info: { valid: false } },
  ]) {
    const status = ready()
    assert.deepEqual(status.update(invalid), blank)
    assert.deepEqual(status.metrics(), [])
    const back = status.update(frame(14))
    assert.equal(back.speedDelta, null)
    assert.equal(back.altDelta, null)
    assert.equal(back.fuelSeconds, null)
  }
})

test('Changes of aircraft, map, bounds or time continuity reset deltas and fuel history', () => {
  const next = frame(13)
  for (const discontinuity of [
    { ...next, indicators: { ...next.indicators, type: 'other' } },
    { ...next, info: { ...next.info, map_generation: 4 } },
    { ...next, info: { ...next.info, map_max: [5000, 5000] } },
    { ...next, at: undefined },
    frame(11.5),
    frame(15.001),
  ]) {
    const values = ready().update(discontinuity)
    assert.equal(values.speedDelta, null)
    assert.equal(values.altDelta, null)
    assert.equal(values.fuelSeconds, null)
    assert.ok(Number.isFinite(values.ias))
  }
})

test('Synthetic flight data works from t = 0 and fuel estimates clear on refuelling', () => {
  const status = new FlightStatus()
  let values
  for (let t = 0; t <= 15; t += 0.25) values = status.update({ ...flightDemo(t), at: t * 1000 })
  const start = flightDemo(5).state
  assert.equal(values.speedDelta, values.ias - start['IAS, km/h'])
  assert.equal(values.altDelta, values.altitude - start['H, m'])
  assert.equal(values.fuelSeconds, Math.round((327 - 15 * 0.18) / 0.18))
  const refilled = flightDemo(16)
  refilled.state['Mfuel, kg'] = 400
  assert.equal(status.update({ ...refilled, at: 16000 }).fuelSeconds, null)
})
