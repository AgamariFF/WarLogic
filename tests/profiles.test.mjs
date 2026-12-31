import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demo } from '../public/demo.js'
import { dimensions, Tracks } from '../public/logic.js'
import { nearestEnemies } from '../public/measure.js'
import { defaults, settings, profile, syncProfile, setProfile, preset } from '../public/preferences.js'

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
test('Air profile only ranks airborne contacts and marked opponents', () => {
  const data = demo(0, true),
    d = dimensions(data.info)
  const all = new Tracks().update(data.objects, 0, d)
  const me = all.find((p) => p.group === 'player')
  assert.equal(nearestEnemies(me, all, d).length, 0)
  assert.equal(nearestEnemies(me, all, d, 'air').length, 5)
  const marker = { x: me.x, y: me.y, group: 'enemy', kind: 'pin' }
  assert.equal(nearestEnemies(me, [marker, ...all], d, 'air')[0], marker)
})
test('Air tracks stay continuous at aircraft speeds and report map speed', () => {
  const tracker = new Tracks()
  let player
  for (let n = 0; n < 12; n++) {
    const frame = demo(n / 4, true)
    const points = tracker.update(frame.objects, frame.at, dimensions(frame.info))
    const me = points.find((p) => p.group === 'player')
    if (player) assert.equal(me.key, player.key)
    player = me
  }
  assert.ok(player.speed > 450 && player.speed < 480)
})
