import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchEvent } from '../public/escalation.js'

// Entirely fictional geometry, including the two short strips on the same side.
function strip(team, kind, sx, sz, ex, ez) {
  return { team, kind, x: (sx + ex) / 2, z: (sz + ez) / 2, strip: [sx, sz, ex, ez] }
}
function points() {
  return [
    strip(1, 'field', -8200, 5800, -6100, 5800),
    strip(1, 'field', -4600, 5100, -4600, 7400),
    strip(2, 'field', 2100, -5400, 3900, -4800),
    strip(2, 'field', 6100, -4300, 7600, -6300),
    strip(1, 'fuel', -6800, 1800, -6500, 1800),
    strip(1, 'supply', -3500, 3700, -3500, 3300),
    { team: 1, kind: 'post', x: 260, z: -1660 },
    { team: 2, kind: 'site', x: -1930, z: 4250 },
  ]
}
const mapX = (x) => (10000 + x) / 20000
const mapY = (z) => (10000 - z) / 20000
const reverse = (row) => ({ ...row, sx: row.ex, sy: row.ey, ex: row.sx, ey: row.sy })
function fixture(entries = points(), redTeam = 2) {
  const guide = { version: 1, maps: [{ id: 'city', points: entries }] }
  const objects = entries
    .filter((p) => p.strip)
    .map(({ team, strip: [sx, sz, ex, ez] }) => ({
      type: 'airfield',
      color: team === redTeam ? 'red' : 'blue',
      sx: mapX(sx),
      sy: mapY(sz),
      ex: mapX(ex),
      ey: mapY(ez),
    }))
  const info = { valid: true, map_min: [-10000, -10000], map_max: [10000, 10000], hud_type: 0 }
  return { frame: { online: true, info, objects }, guide }
}

test('Both team assignments, colour swap and reversed endpoints preserve the map and normalised points', () => {
  for (const redTeam of [1, 2]) {
    const { frame, guide } = fixture(points(), redTeam)
    frame.objects = frame.objects.map((p, i) => (i % 2 ? reverse(p) : p)).reverse()
    for (const swap of [false, true]) {
      const expectedTeam = swap ? 3 - redTeam : redTeam
      const match = matchEvent(frame, guide, swap)
      assert.equal(match?.id, 'city')
      assert.equal(match.enemyTeam, expectedTeam)
      assert.equal(match.matched, 6)
      const expected = points().filter((p) => p.team === expectedTeam)
      assert.equal(match.points.length, expected.length)
      for (const p of expected) {
        assert.ok(
          match.points.some(
            (q) =>
              q.kind === p.kind && Math.abs(q.x - mapX(p.x)) < 1e-8 && Math.abs(q.y - mapY(p.z)) < 1e-8,
          ),
          'Expected normalised ' + p.kind,
        )
      }
    }
  }
})

test('Four long fields alone, one short strip or a 3:1 team split are insufficient', () => {
  const { frame, guide } = fixture()
  for (const n of [4, 5])
    assert.equal(matchEvent({ ...frame, objects: frame.objects.slice(0, n) }, guide), null)
  const split = points()
  split[2].team = 1
  const unbalanced = fixture(split)
  assert.equal(matchEvent(unbalanced.frame, unbalanced.guide), null)
})

test('Runways may disappear mid-battle without hiding the other reference points', () => {
  for (const n of [5, 6]) {
    const entries = points().filter((p) => p.kind !== 'field')
    for (const team of [1, 2]) {
      for (let j = 0; j < n; j++) {
        const z = (team === 1 ? -1 : 1) * (1100 + 1100 * j)
        entries.push(strip(team, 'field', -5100, z, -3010, z))
      }
    }
    const { frame, guide } = fixture(entries)
    frame.info.map_generation = 18
    frame.objects = frame.objects.slice(2).reverse().map(reverse)
    const match = matchEvent(frame, guide)
    assert.equal(match?.runwaysOnly, true)
    assert.equal(match.matched, n * 2)
    assert.equal(match.enemyTeam, 2)
    assert.equal(matchEvent(frame, guide, true).enemyTeam, 1)
    const first = frame.objects[0]
    const missing = { ...frame, objects: frame.objects.slice(1) }
    const joined = matchEvent(missing, guide)
    assert.equal(joined?.points.length, match.points.length - 1)
    assert.equal(joined.points.filter((p) => p.kind === 'field').length, n - 1)
    const oneSide = { ...frame, objects: frame.objects.slice(n) }
    const lateJoin = matchEvent({ ...frame, objects: frame.objects.slice(n - 1) }, guide)
    assert.equal(lateJoin?.points.filter((p) => p.kind === 'field').length, 1)
    assert.equal(matchEvent(oneSide, guide), null)
    const held = matchEvent(oneSide, guide, false, joined)
    assert.ok(held?.points.every((p) => p.kind !== 'field'))
    assert.ok(held.points.some((p) => p.kind === 'site'))
    assert.equal(matchEvent({ ...oneSide, info: { ...frame.info, map_generation: 19 } }, guide, false, held), null)
    assert.equal(matchEvent(oneSide, guide, true, held), null)
    assert.equal(matchEvent(frame, guide, false, held)?.points.length, match.points.length)
    for (const replacement of [[frame.objects[1]], [{ ...first, sx: first.sx + 0.01 }],
      [{ ...first, color: 'blue' }], [first, first]]) {
      assert.equal(matchEvent({ ...frame, objects: [...replacement, ...frame.objects.slice(1)] }, guide), null)
    }
  }
})

test('Additional matching strips are accepted with unrelated map objects in arbitrary order', () => {
  const entries = [
    ...points(),
    strip(2, 'assembly', 2500, -2700, 2500, -2400),
    strip(1, 'field', -8200, 8300, -6400, 8300),
  ]
  const { frame, guide } = fixture(entries)
  frame.objects.unshift({ type: 'base', x: 0.4, y: 0.3, color: 'red' })
  frame.objects.reverse()
  const result = matchEvent(frame, guide)
  assert.equal(result?.matched, 8)
  assert.ok(result.points.every((p) => p.team === 2))
})

test('Short strips must be fuel, supply or assembly sites and lengths must fit their category', () => {
  const entries = points()
  entries[4] = strip(1, 'assembly', -6800, 1800, -6600, 1800)
  entries[5] = strip(1, 'supply', -3500, 3700, -3500, 3200)
  const good = fixture(entries)
  assert.equal(matchEvent(good.frame, good.guide)?.id, 'city')
  for (const [index, replacement] of [
    [0, strip(1, 'field', -8200, 5800, -7200, 5800)],
    [4, strip(1, 'fuel', -6800, 1800, -6660, 1800)],
    [4, strip(1, 'supply', -6800, 1800, -6100, 1800)],
    [4, strip(1, 'post', -6800, 1800, -6500, 1800)],
    [4, strip(1, 'site', -6800, 1800, -6500, 1800)],
  ]) {
    const invalid = points()
    invalid[index] = replacement
    const { frame, guide } = fixture(invalid)
    assert.equal(matchEvent(frame, guide), null, JSON.stringify(replacement))
  }
})

test('Only distinct geometry counts, even when duplicates have reversed endpoints', () => {
  for (const [missing, duplicate] of [
    [1, 0],
    [3, 2],
    [5, 4],
  ]) {
    const { frame, guide } = fixture()
    frame.objects[missing] = reverse(frame.objects[duplicate])
    frame.objects.push({ ...frame.objects[duplicate] })
    assert.equal(matchEvent(frame, guide), null)
  }
  const repeated = points()
  repeated[1] = structuredClone(repeated[0])
  const { frame, guide } = fixture(repeated)
  assert.equal(matchEvent(frame, guide), null)
})

test('A short strip can rotate around its centre, but cannot move to a different centre', () => {
  const { frame, guide } = fixture()
  // Rotate the 300 m horizontal strip by 90 degrees around (-6650, 1800).
  const rotated = { ...frame.objects[4], sx: mapX(-6650), ex: mapX(-6650), sy: mapY(1650), ey: mapY(1950) }
  frame.objects[4] = rotated
  assert.equal(matchEvent(frame, guide)?.matched, 6)
  frame.objects[4] = { ...rotated, sx: mapX(-6550), ex: mapX(-6550) }
  assert.equal(matchEvent(frame, guide), null)
})

test('An auxiliary pad that changes sides does not flip the match or appear as an enemy', () => {
  const extra = strip(2, 'assembly', 3000, 2500, 3500, 2500)
  const { frame, guide } = fixture([extra, ...points()])
  const original = matchEvent(frame, guide)
  assert.equal(original.enemyTeam, 2)
  assert.ok(original.points.some((p) => p.kind === 'assembly'))
  frame.objects[0].color = 'blue'
  const updated = matchEvent(frame, guide)
  assert.equal(updated.enemyTeam, 2)
  assert.equal(updated.points.length, original.points.length - 1)
  assert.equal(
    updated.points.some((p) => p.kind === 'assembly'),
    false,
  )
  frame.objects.reverse()
  assert.deepEqual(matchEvent(frame, guide), updated)
})
test('Two colours for the same strip reject the match regardless of which is reported first', () => {
  for (const index of [1, 3, 5]) {
    const { frame, guide } = fixture()
    const original = frame.objects[index]
    const conflict = { ...reverse(original), color: original.color === 'red' ? 'blue' : 'red' }
    frame.objects.push(conflict)
    assert.equal(matchEvent(frame, guide), null)
    frame.objects.reverse()
    assert.equal(matchEvent(frame, guide), null)
  }
})

test('A matching midpoint or a single endpoint cannot substitute for the full segment', () => {
  const { frame, guide } = fixture()
  const first = frame.objects[0]
  for (const substitute of [
    { ...first, ey: first.ey + 0.06 },
    { ...first, sy: first.sy - 0.04, ey: first.ey + 0.04 },
    { ...first, sx: mapX(-7150), ex: mapX(-7150), sy: mapY(4750), ey: mapY(6850) },
    { ...first, type: 'waypoint' },
    { ...first, hidden: true },
    { ...first, visible: false },
    { ...first, lastSeen: true },
    { ...first, color: 'white' },
  ]) {
    assert.equal(matchEvent({ ...frame, objects: [substitute, ...frame.objects.slice(1)] }, guide), null)
  }
})

test('Conflicting team colours and ambiguous maps reject the entire match', () => {
  const { frame, guide } = fixture()
  const conflict = structuredClone(frame)
  conflict.objects[1].color = 'red'
  assert.equal(matchEvent(conflict, guide), null)
  const shifted = points().map((p) => ({
    ...p,
    x: p.x + 1200,
    ...(p.strip && { strip: p.strip.map((n, i) => (i % 2 ? n : n + 1200)) }),
  }))
  const alternate = { id: 'kamchatka', points: shifted }
  assert.equal(matchEvent(frame, { version: 1, maps: [alternate] }), null)
  guide.maps.unshift(alternate)
  assert.equal(matchEvent(frame, guide)?.id, 'city')
  alternate.points = points().reverse()
  assert.equal(matchEvent(frame, guide), null)
  guide.maps.reverse()
  assert.equal(matchEvent(frame, guide), null)
})

test('Offline, non-air, invalid or missing map data cannot activate the layer', () => {
  const { frame, guide } = fixture()
  for (const changes of [
    { online: false },
    { demo: true },
    { source: 'minimap' },
    { info: { ...frame.info, hud_type: 1 } },
    { info: { ...frame.info, valid: false } },
    { info: { ...frame.info, map_max: [10000, -10000] } },
    { info: null },
    { objects: null },
    { objects: [] },
  ])
    assert.equal(matchEvent({ ...frame, ...changes }, guide), null)
  assert.equal(matchEvent(frame, null), null)
  assert.equal(matchEvent(frame, { ...guide, version: 2 }), null)
  assert.equal(matchEvent(frame, { version: 1, maps: [] }), null)
})
