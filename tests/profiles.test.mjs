import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demo } from '../public/demo.js'
import { dimensions, Tracks } from '../public/logic.js'
import { nearestEnemies } from '../public/measure.js'
import { defaults, settings, profile, syncProfile, setProfile, preset } from '../public/preferences.js'
import { minimap, setMinimap, settingsPanel } from '../public/preferences.js'

test('Cursor range is passive and bases in the top bar default to air only', () => {
  assert.equal(defaults('ground').cursor, true)
  assert.equal(defaults('air').cursor, true)
  assert.equal(defaults('ground').objectiveBases, false)
  assert.equal(defaults('air').objectiveBases, true)
  for (const key of ['cursor', 'objectiveBases', 'objectives']) {
    assert.ok(settingsPanel('map').includes('data-setting="' + key + '"'))
  }
})

test('Minimap preference stays global across profile switches and panel presets', () => {
  const before = minimap
  setMinimap(false)
  try {
    for (const id of ['ground', 'air']) {
      setProfile(id)
      syncProfile(null)
      preset('default')
      assert.equal(minimap, false)
      assert.equal('minimap' in settings, false)
      for (const tab of ['panels', 'gauges', 'map', 'view']) {
        const html = settingsPanel(tab)
        assert.match(html, /data-global="minimap"/)
        assert.doesNotMatch(html, /data-global="minimap"\s+checked/)
      }
    }
    setMinimap(true)
    assert.match(settingsPanel('map'), /data-global="minimap"\s+checked/)
  } finally {
    setMinimap(before)
    setProfile('auto')
    syncProfile(null)
  }
})

test('Automatic profile detects an aircraft, ignores other players and respects explicit choice', () => {
  setProfile('auto')
  syncProfile(demo(0, true))
  assert.equal(profile, 'air')
  assert.equal(settings.gauges, true)
  const frame = demo(0)
  frame.objects[1].type = 'aircraft'
  syncProfile(frame)
  assert.equal(profile, 'ground')
  setProfile('air')
  syncProfile(frame)
  assert.equal(profile, 'air')
  preset('focus')
  assert.equal(settings.meCard, false)
  assert.equal(settings.own, true)
  preset('default')
  assert.deepEqual(settings, defaults('air'))
})
test('Air profile only ranks airborne contacts', () => {
  const data = demo(0, true),
    d = dimensions(data.info, false)
  const all = new Tracks().update(data.objects, 0, d)
  const me = all.find((p) => p.group === 'player')
  assert.equal(nearestEnemies(me, all, d).length, 0)
  assert.equal(nearestEnemies(me, all, d, 'air').length, 5)
  const tank = { x: me.x, y: me.y, group: 'enemy', kind: 'tank' }
  assert.ok(nearestEnemies(me, [tank, ...all], d, 'air').every((p) => p.kind === 'air'))
})
test('Air tracks stay continuous at aircraft speeds and report map speed', () => {
  const tracker = new Tracks()
  let player
  for (let n = 0; n < 12; n++) {
    const frame = demo(n / 4, true)
    const points = tracker.update(frame.objects, frame.at, dimensions(frame.info, false))
    const me = points.find((p) => p.group === 'player')
    if (player) assert.equal(me.key, player.key)
    player = me
  }
  assert.ok(player.speed > 450 && player.speed < 480)
})
