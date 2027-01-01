import assert from 'node:assert/strict'
import { markerSource } from '../capture.mjs'
import { test } from 'node:test'
import { detect } from '../minimap.mjs'
import { dimensions, Tracks } from '../public/logic.js'
import { AutoSelection } from '../public/selection.js'

const info = {
  valid: true,
  hud_type: 1,
  map_min: [0, 0],
  map_max: [4096, 4096],
  grid_zero: [1519.449951171875, 2497.25],
  grid_size: [1600, 1600],
  grid_steps: [225, 225],
}
const d = dimensions(info)
const side = 432,
  size = 324,
  offset = 94

// Synthetic BGRA raster for the 1080p ground HUD. The inner red glyph is
// 10 × 5 pixels, with a lower notch and separate grey and white contours.
const glyph = [
  'wwwwwwwwwwwwww',
  'wggggggggggggw',
  'wgrrrrrrrrrrgw',
  'wgrrrrrrrrrrgw',
  'wgrrrrrrrrrrgw',
  'wgrrggggggrrgw',
  'wgrrgwwwwgrrgw',
  'wggggw..wggggw',
  'wwwww....wwwww',
]
const inks = {
  r: [0x24, 0x2d, 0xd3, 255],
  g: [0x80, 0x80, 0x80, 255],
  w: [0xd3, 0xd3, 0xd3, 255],
}

function minimap({ show = true, outline = true, shift = 0, supplement = false } = {}) {
  const bytes = Buffer.alloc(side * side * 4)
  const pixel = (x, y, colour) => bytes.set(colour, ((y + offset) * side + x + offset) * 4)
  const lines = new Set(Array.from({ length: 7 }, (_, i) => Math.round(((i + 1) * size * 225) / 1600)))
  const olive = [43, 74, 69, 255],
    line = [25, 56, 51, 255],
    gold = [25, 201, 255, 255]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) pixel(x, y, lines.has(x) || lines.has(y) ? line : olive)
  }
  for (let j = -5; j <= 5; j++) {
    const r = j > 1 ? 1 : Math.floor(((j + 5) * 2) / 3)
    for (let i = -r; i <= r; i++) pixel(75 + i, 197 + j, gold)
  }
  if (show) {
    glyph.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const ink = row[x]
        if (inks[ink] && (outline || ink === 'r')) pixel(146 + shift + x, 110 + y, inks[ink])
      }
    })
  }
  return detect({ height: 1080, side, bytes }, info, supplement)
}

const player = { icon: 'Player', type: 'tank', x: 0.4, y: 0.4 }
const native = { icon: 'MediumTank', type: 'ground_model', color: 'red', blink: 1, x: 0.47, y: 0.45 }
const opposing = (all) => all.filter((p) => p.group === 'enemy')
const updateSelection = (selection, all) =>
  selection.update(
    all.find((p) => p.group === 'player'),
    all,
    d,
  )

test('The white-edged red symbol identifies one estimated blinking tank', () => {
  const raw = minimap()
  assert.equal(raw.length, 2)
  assert.ok(raw.some((p) => p.icon === 'Player'))
  const marker = raw.find((p) => p.icon === 'Tank')
  assert.equal(marker?.type, 'tank')
  assert.equal(marker.color, 'red')
  assert.equal(marker.blink, true)
  assert.equal(marker.estimated, true)
  const px = ((marker.x - d.grid.left) * size) / d.grid.width
  const py = ((marker.y - d.grid.top) * size) / d.grid.height
  assert.ok(Math.abs(px - 153) < 1.5)
  assert.ok(Math.abs(py - 114.5) < 1.5)
  const plain = minimap({ outline: false })
  assert.equal(
    plain.some((p) => p.blink),
    false,
  )
  assert.deepEqual(minimap({ supplement: true }), [marker])
  assert.deepEqual(minimap({ supplement: true, outline: false }), [])
})

test('Automatic selection holds a fixed last-seen position across a short blink and resumes nearby', () => {
  const tracks = new Tracks()
  const auto = new AutoSelection()
  const first = updateSelection(auto, tracks.update(minimap(), 1000, d))
  assert.equal(first?.kind, 'tank')
  const paused = tracks.update(minimap({ show: false }), 1500, d)
  const last = updateSelection(auto, paused)
  assert.equal(last?.key, first.key)
  assert.equal(last.lastSeen, true)
  assert.equal(last.x, first.x)
  assert.equal(last.y, first.y)
  assert.equal(auto.locked, false)
  const again = tracks.update(minimap({ shift: 2 }), 1800, d)
  assert.equal(opposing(again).length, 1)
  const resumed = updateSelection(auto, again)
  assert.equal(resumed?.key, first.key)
  assert.ok(!resumed.lastSeen)
  assert.ok(resumed.x > first.x)
})

test('Native numeric blink keeps a manual selection even when a closer opponent appears', () => {
  const tracks = new Tracks()
  const selection = new AutoSelection()
  const [first] = opposing(tracks.update([player, native], 0, d))
  selection.pick(first)
  const closer = { ...native, x: 0.41, y: 0.4, blink: 0 }
  const paused = tracks.update([player, closer], 500, d)
  assert.equal(opposing(paused).length, 2)
  const held = updateSelection(selection, paused)
  assert.equal(held?.key, first.key)
  assert.equal(held.lastSeen, true)
  assert.equal(held.x, native.x)
  assert.equal(held.y, native.y)
  assert.equal(selection.locked, true)
  const again = tracks.update([player, { ...native, x: 0.471 }, closer], 850, d)
  assert.equal(opposing(again).length, 2)
  const current = updateSelection(selection, again)
  assert.equal(current.key, first.key)
  assert.equal(current.x, 0.471)
  assert.ok(!current.lastSeen)
  assert.equal(selection.locked, true)
})

test('The last visible sample determines expiry even across repeated off frames', () => {
  for (const offTimes of [[], [250, 500, 750, 1000]]) {
    const tracks = new Tracks()
    const selection = new AutoSelection()
    const [first] = opposing(tracks.update([player, native], 1000, d))
    selection.pick(first)
    for (const elapsed of offTimes) tracks.update([player], 1000 + elapsed, d)
    const gone = tracks.update([player], 2301, d)
    assert.deepEqual(opposing(gone), [])
    assert.equal(updateSelection(selection, gone), null)
    assert.equal(selection.locked, false)
    assert.equal(selection.key, '')
    const [fresh] = opposing(tracks.update([player, native], 2400, d))
    assert.notEqual(fresh.key, first.key)
  }
})

test('Missing data or loss of the player clears the prior position immediately', () => {
  const ally = { ...native, color: 'blue', x: 0.55 }
  for (const incoming of [null, undefined, [], [ally]]) {
    const tracks = new Tracks()
    tracks.update([player, native], 1000, d)
    assert.equal(opposing(tracks.update([player], 1150, d))[0]?.lastSeen, true)
    assert.deepEqual(opposing(tracks.update(incoming, 1250, d)), [])
    assert.deepEqual(opposing(tracks.update([player], 1500, d)), [])
  }
})

test('Ordinary tanks do not linger after disappearing', () => {
  for (const blink of [false, 0, undefined]) {
    const tracks = new Tracks()
    tracks.update([player, { ...native, blink }], 0, d)
    assert.deepEqual(opposing(tracks.update([player], 250, d)), [])
  }
})

test('An off frame freezes the observed coordinates and discards speed across the gap', () => {
  const tracks = new Tracks()
  tracks.update([player, native], 0, d)
  const moving = { ...native, x: native.x + 0.002 }
  const [live] = opposing(tracks.update([player, moving], 800, d))
  assert.ok(live.speed > 0)
  const [held] = opposing(tracks.update([player], 1300, d))
  assert.equal(held.x, moving.x)
  assert.equal(held.y, moving.y)
  assert.equal(held.speed, null)
  assert.equal(held.estimated, true)
  const [resumed] = opposing(tracks.update([player, { ...moving, x: 0.475 }], 1700, d))
  assert.equal(resumed.key, live.key)
  assert.equal(resumed.speed, null)
})

test('Disabling blink retention removes the last observation even within the hold interval', () => {
  const tracks = new Tracks()
  tracks.update([player, native], 0, d)
  assert.equal(opposing(tracks.update([player], 300, d))[0].lastSeen, true)
  assert.deepEqual(opposing(tracks.update([player], 500, d, false, false)), [])
  assert.deepEqual(opposing(tracks.update([player], 750, d)), [])
})

test('Blink layer filters enemy vehicles only, including when optical capture is off', () => {
  const tracks = new Tracks()
  const zone = { icon: 'capture_zone', x: 0.2, y: 0.2, zone_label: 'B', blink: 1, color: 'red' }
  const optical = { ...native, blink: true, estimated: true, x: 0.58 }
  const raw = [player, zone, native, optical]
  assert.deepEqual(
    tracks.update(raw, 100, d, false, false).map((p) => p.kind),
    ['player', 'zone'],
  )
  assert.equal(opposing(tracks.update(raw, 200, d, false, true, true)).length, 2)
  const off = tracks.update(raw, 300, d, false, true, false)
  assert.equal(opposing(off).length, 1)
  assert.equal(opposing(off)[0].x, native.x)
  assert.equal(off.find((p) => p.kind === 'zone').label, 'B')
})

test('A visible contact takes precedence over an unpinned last observation', () => {
  const tracks = new Tracks(),
    selection = new AutoSelection()
  tracks.update([player, native], 0, d)
  const visible = { ...native, x: 0.8, blink: 0 }
  const status = tracks.update([player, visible], 300, d)
  assert.equal(updateSelection(selection, status).x, visible.x)
})

test('Supplemental readers share pixels but filter pings and blinking contacts per tab', async () => {
  const scout = { x: 0.2, y: 0.3, icon: 'Tank', type: 'tank', color: 'red', blink: true }
  const ping = { icon: 'map_ping', type: 'map_ping', x: 0.35, y: 0.11 }
  let reads = 0
  const supplement = markerSource(
    {
      sample: async () => {
        reads++
        return { bytes: Buffer.alloc(64) }
      },
    },
    () => [scout, ping],
  )
  const snapshot = (objects = [player], at = 200) => ({ at, objects, info })
  const [a, b, c] = await Promise.all([
    supplement(snapshot(), true, true, false),
    supplement(snapshot(), true, false, true),
    supplement(snapshot(), true, true, true),
  ])
  assert.equal(reads, 1)
  assert.deepEqual(
    a.objects.map((p) => p.icon),
    ['Player', 'map_ping'],
  )
  assert.deepEqual(
    b.objects.map((p) => p.icon),
    ['Player', 'Tank'],
  )
  assert.equal(b.minimapStatus, 'scouts')
  assert.equal(c.objects.length, 3)
  assert.equal(c.source, '8111')
  const game = { ...native, x: scout.x + 0.0004, y: scout.y }
  assert.deepEqual((await supplement(snapshot([player, game], 500), true, false, true)).objects, [
    player,
    game,
  ])
  assert.deepEqual((await supplement(snapshot(), false, true, true)).objects, [player])
  assert.equal(reads, 2)
})
