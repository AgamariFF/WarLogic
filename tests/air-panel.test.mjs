import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapLabel, gameTypes } from '../public/air-map.js'
import { flightPanel } from '../public/flight-panel.js'
import { defaults } from '../public/preferences.js'
const air = defaults('air')
test('Game labels only use supplied identifiers, with a localised point of interest', () => {
  assert.equal(mapLabel({ icon: 'none', type: 'custom_marker' }), 'custom_marker')
  assert.equal(mapLabel({ icon: 'point_of_interest', type: 'point_of_interest' }), 'Ориентир')
  assert.equal(mapLabel({ icon: '<html>', type: '!bad' }), '')
  assert.equal(mapLabel({ speed: 1000 }), '')
  assert.deepEqual(
    gameTypes([
      { type: 'airfield' },
      { type: 'airfield' },
      { type: 'ground_model' },
      { type: 'hidden', hidden: true },
      { type: 'old', lastSeen: true },
    ]),
    [
      ['airfield', 2],
      ['ground_model', 1],
    ],
  )
  assert.deepEqual(gameTypes(null), [])
})
test('Flight advisory toggles work independently from the selected instruments', () => {
  const status = { gear: 100, flaps: 0, brake: 10, fuelPct: 15 }
  const runway = { meters: 2000, length: 1600, bearing: 0 }
  const html = flightPanel([], status, runway, air)
  assert.match(html, /Шасси 100 %/)
  assert.match(html, /Мало топлива/)
  assert.match(html, /ВПП/)
  assert.doesNotMatch(html, /Закрылки/)
  assert.equal(
    flightPanel([], status, runway, { ...air, airControls: false, fuelLimit: 14, runwayInfo: false }),
    '',
  )
  assert.equal(flightPanel([], {}, null, air), '')
  assert.equal(flightPanel([], null, { meters: null }, air), '')
})
test('Time is shown once and trend captions can be disabled', () => {
  const rows = [
    { key: 'fuelTime', label: 'Хватит на', value: '≈ 9 мин' },
    { key: 'fuelPct', value: '30 %' },
    { key: 'altitude', value: '500 м' },
  ]
  const html = flightPanel(rows, { altDelta: 14 }, null, air)
  assert.equal(html.split('9 мин').length, 2)
  assert.match(html, /\+14 м/)
  assert.doesNotMatch(flightPanel(rows, { altDelta: 14 }, null, { ...air, airTrend: false }), /10 с/)
})
