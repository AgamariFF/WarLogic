import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FlightComputer, flightDemo } from '../public/flight.js'

const byKey = (computer) => Object.fromEntries(computer.metrics().map((row) => [row.key, row.value]))
const start = 1_800_000_000_000
const frame = (t, kg = 120 - t / 2) => ({
  at: start + t * 1000,
  state: { valid: true, 'Mfuel, kg': kg, 'Mfuel0, kg': 200 },
  indicators: { valid: true, type: 'one' },
  info: { valid: true, map_generation: 2 },
})
function sampled() {
  const c = new FlightComputer()
  for (const t of [0, 1.2, 3, 7, 9, 12]) c.update(frame(t))
  return c
}

test('A complete flight demo yields unique stable keys, Russian labels and formatted values', () => {
  const c = new FlightComputer()
  for (let t = 0; t <= 15; t += 0.25) c.update({ at: t * 1000, ...flightDemo(t) })
  const rows = c.metrics()
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length)
  assert.deepEqual(new Set(rows.map((r) => r.group)), new Set(['motion', 'fuel', 'engine', 'extra']))
  for (const { key, label, value } of rows) {
    assert.match(key, /^[a-z][A-Za-z0-9]*$/)
    assert.match(label, /[А-Яа-яЁё]/)
    assert.equal(typeof value, 'string')
    assert.doesNotMatch(value, /NaN|Infinity|undefined/)
  }
  assert.equal(byKey(c).fuelRate, '≈ 10,8 кг/мин')
  assert.deepEqual(flightDemo(1.25), flightDemo(1.25))
  rows[0].label = 'Changed'
  assert.notEqual(c.metrics()[0].label, 'Changed')
})

test('Invalid and missing instruments are hidden, including hangar and disconnected states', () => {
  const c = new FlightComputer()
  assert.deepEqual(c.metrics(), [])
  const data = flightDemo()
  for (const invalid of [
    undefined,
    null,
    {},
    { ...data, online: false },
    { ...data, info: { valid: false } },
    { state: { valid: false, Ny: 1 }, indicators: { valid: false, compass: 7 } },
    {
      state: { valid: true, 'H, m': NaN, 'RPM 1': null, M: '1', Ny: Infinity, '<tag>': 1 },
      indicators: { valid: true, speed: 8, compass: '<tag>' },
    },
  ]) {
    c.update(data)
    c.update(invalid)
    assert.deepEqual(c.metrics(), [])
  }
  c.update({ state: { valid: false }, indicators: { valid: true, compass: -8 } })
  assert.deepEqual(byKey(c), { heading: '352°' })
})

test('Keep legitimate zeros, signed readings, units and separate engine numbers', () => {
  const c = new FlightComputer()
  c.update({
    state: {
      valid: true,
      'IAS, km/h': 0,
      'TAS, km/h': 12,
      'H, m': -8,
      'Vy, m/s': -3.23,
      M: 0.723,
      Ny: -0.003,
      'AoA, deg': 1.23,
      'RPM 1': 0,
      'RPM 2': 2340,
      'oil temp 2, C': 79,
      'throttle 2, %': 110,
      'thrust 2, kgs': 690,
      'gear, %': 100,
      'rudder, %': -25,
      'airbrake, %': 0,
      'Mfuel, kg': 0,
      'Mfuel0, kg': 200,
    },
    indicators: { valid: true, compass: 359.8 },
  })
  assert.deepEqual(byKey(c), {
    ias: '0 км/ч',
    tas: '12 км/ч',
    altitude: '-8 м',
    climb: '-3,2 м/с',
    mach: '0,72',
    g: '0 g',
    aoa: '1,2°',
    heading: '0°',
    rpm1: '0 об/мин',
    rpm2: '2340 об/мин',
    oil2: '79 °C',
    throttle2: '110 %',
    thrust2: '690 кгс',
    gear: '100 %',
    rudder: '-25 %',
    airbrake: '0 %',
    fuelKg: '0 кг',
    fuelPct: '0 %',
  })
})

test('Fuel share requires a usable reference and never double-counts tank fields', () => {
  const c = new FlightComputer()
  for (const total of [undefined, null, 0, -1, '150', NaN, Infinity, 49]) {
    c.update({ state: { valid: true, 'Mfuel, kg': 50, 'Mfuel0, kg': total, 'Mfuel 1, kg': 8 } })
    assert.deepEqual(byKey(c), { fuelKg: '50 кг' })
  }
  c.update(frame(0, -1))
  assert.deepEqual(c.metrics(), [])
})

test('Estimate uses elapsed time under irregular polling and tolerates repeated timestamps', () => {
  const c = sampled()
  const expected = { fuelKg: '114 кг', fuelPct: '57 %', fuelRate: '≈ 30 кг/мин', fuelTime: '≈ 3 мин 48 с' }
  assert.deepEqual(byKey(c), expected)
  for (let i = 0; i < 10; i++) c.update(frame(12))
  assert.deepEqual(byKey(c), expected)
})

test('Do not infer consumption from short, sparse or constant streams, or a single sudden drop', () => {
  for (const times of [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    [0, 6, 12],
    [0, 5, 10, 10, 10, 10, 12],
  ]) {
    const c = new FlightComputer()
    for (const t of times) c.update(frame(t))
    assert.equal(byKey(c).fuelRate, undefined)
  }
  const c = new FlightComputer()
  for (let t = 0; t <= 60; t++) c.update(frame(t, t < 20 ? 80 : 60))
  assert.equal(byKey(c).fuelTime, undefined)
})

test('Refuelling, changed aircraft, map, invalid readings and time discontinuities reset estimates', () => {
  for (const next of [
    frame(13, 165),
    frame(11),
    frame(30),
    frame(13, 0),
    frame(13, NaN),
    { ...frame(13), indicators: { valid: true, type: 'two' } },
    { ...frame(13), info: { valid: true, map_generation: 3 } },
    { ...frame(13), state: { ...frame(13).state, 'Mfuel0, kg': 190 } },
    { ...frame(13), state: { valid: false } },
    { ...frame(13), at: undefined },
    null,
  ]) {
    const c = sampled()
    c.update(next)
    assert.equal(byKey(c).fuelTime, undefined)
    c.update(frame(14))
    assert.equal(byKey(c).fuelRate, undefined)
  }
})

test('The estimate adapts to a new steady rate and disappears when fuel stops falling', () => {
  const c = sampled()
  for (let t = 13; t <= 90; t++) c.update(frame(t, 114 - (t - 12) * 0.025))
  assert.equal(byKey(c).fuelRate, '≈ 1,5 кг/мин')
  assert.equal(byKey(c).fuelTime, '≈ 1 ч 14 мин')
  for (let t = 91; t <= 112; t++) c.update(frame(t, 112.05))
  assert.equal(byKey(c).fuelRate, undefined)
})
