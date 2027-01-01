import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detect } from '../minimap.mjs'
import { dimensions, Tracks } from '../public/logic.js'
import { AutoSelection, objectiveRows } from '../public/selection.js'
import { markerSource } from '../capture.mjs'
import { once } from 'node:events'
import { createWarLogicServer } from '../server.mjs'

const info = {
  valid: true,
  hud_type: 1,
  map_min: [0, 0],
  map_max: [4096, 4096],
  grid_zero: [1519.449951171875, 2497.25],
  grid_size: [1600, 1600],
  grid_steps: [225, 225],
}
const bounds = dimensions(info)
test('Hidden and stale pings are excluded from the map as well as the HUD', () => {
  const ping = { type: 'map_ping', icon: 'map_ping', x: 0.3, y: 0.6 }
  const rows = new Tracks().update(
    [ping, { ...ping, hidden: true }, { ...ping, visible: false }, { ...ping, lastSeen: true }],
    1000,
    bounds,
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'ping')
})
const size = 324,
  side = 432,
  offset = 94,
  metresPerPixel = 1600 / size
const yellow = [10, 218, 220, 255],
  gold = [25, 201, 255, 255],
  red = [0, 0, 255, 255]

// Draw a fully synthetic BGRA crop, with coordinates relative to the inner grid.
function frame({ player = true, playerX = 75, pings = [], rings = [], enemies = [] } = {}) {
  const bytes = Buffer.alloc(side * side * 4)
  const pixel = (x, y, colour) => bytes.set(colour, ((y + offset) * side + x + offset) * 4)
  const lines = new Set(Array.from({ length: 7 }, (_, i) => Math.round(((i + 1) * 225) / metresPerPixel)))
  const olive = [43, 74, 69, 255],
    line = [25, 56, 51, 255]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) pixel(x, y, lines.has(x) || lines.has(y) ? line : olive)
  }
  function box(x, y, w, h, colour) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) pixel(x + i, y + j, colour)
  }
  if (player) {
    for (let j = -5; j <= 1; j++) {
      const r = Math.floor(((j + 5) * 2) / 3)
      box(playerX - r, 197 + j, 2 * r + 1, 1, gold)
    }
    box(playerX - 1, 199, 3, 4, gold)
  }
  for (const [x, y] of enemies) box(x - 4, y - 2, 9, 4, red)
  for (const [x, y] of [...pings, ...rings]) {
    for (let j = -9; j <= 9; j++) {
      for (let i = -9; i <= 9; i++) {
        const radius = Math.hypot(i, j)
        if (radius >= 7 && radius <= 9) pixel(x + i, y + j, yellow)
      }
    }
  }
  for (const [x, y] of pings) {
    box(x - 1, y - 4, 2, 6, yellow)
    box(x - 1, y + 3, 2, 2, yellow)
  }
  return { bytes, height: 1080, side }
}

function snapshot(options, tracks = new Tracks(), at = 0) {
  const raw = detect(frame(options), info)
  const all = tracks.update(raw, at, bounds)
  const me = all.find((p) => p.group === 'player')
  return { raw, all, me, rows: objectiveRows(me, all, bounds) }
}

function checkDistance(m, pixels) {
  assert.ok(Number.isFinite(m) && Math.abs(m / metresPerPixel - pixels) < 2, `${m} m for ${pixels} px`)
}

test('A circled exclamation 20 px from the gold arrow is a separate measured map ping', () => {
  const { raw, all, me, rows } = snapshot({ pings: [[95, 197]] })
  assert.equal(raw.length, 2)
  const marker = raw.find((p) => p.type === 'map_ping')
  assert.equal(marker?.icon, 'map_ping')
  assert.equal(marker.label, '!')
  assert.equal(marker.color, 'yellow')
  assert.equal(all.filter((p) => p.group === 'player').length, 1)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].p.kind, 'ping')
  assert.equal(rows[0].p.group, 'other')
  assert.equal(rows[0].p.estimated, true)
  checkDistance(rows[0].m, 20)
  assert.equal(new AutoSelection().update(me, all, bounds), null)
})

test('A stationary ping gets an updated range as the player moves', () => {
  const tracks = new Tracks()
  const pings = [[95, 197]]
  const first = snapshot({ pings }, tracks, 0)
  const next = snapshot({ pings, playerX: 70 }, tracks, 500)
  assert.equal(next.me.key, first.me.key)
  assert.equal(next.rows[0].p.key, first.rows[0].p.key)
  checkDistance(first.rows[0].m, 20)
  checkDistance(next.rows[0].m, 25)
})

test('Two pings have independent ranges and leave the nearest opposing vehicle selected', () => {
  const { all, me, rows } = snapshot({
    pings: [
      [95, 197],
      [135, 117],
    ],
    enemies: [
      [282, 64],
      [120, 197],
    ],
  })
  assert.equal(rows.length, 2)
  assert.ok(rows.every(({ p }) => p.kind === 'ping' && p.group === 'other'))
  assert.notEqual(rows[0].p.key, rows[1].p.key)
  const ranges = rows.map(({ m }) => m).sort((a, b) => a - b)
  checkDistance(ranges[0], 20)
  checkDistance(ranges[1], 100)
  const enemies = all.filter((p) => p.group === 'enemy').sort((a, b) => a.x - b.x)
  assert.equal(enemies.length, 2)
  const nearest = new AutoSelection().update(me, all, bounds)
  assert.equal(nearest?.group, 'enemy')
  assert.equal(nearest.kind, 'tank')
  assert.equal(nearest, enemies[0])
})

test('Empty yellow rings create neither pings nor extra player arrows', () => {
  const rings = [
    [95, 197],
    [135, 117],
  ]
  assert.deepEqual(snapshot({ rings, player: false }).raw, [])
  const { all, rows } = snapshot({ rings })
  assert.deepEqual(
    all.map((p) => p.kind),
    ['player'],
  )
  assert.deepEqual(rows, [])
})

test('A circled exclamation alone never supplies a player position or distance', () => {
  const { all, me, rows } = snapshot({ player: false, pings: [[135, 117]] })
  assert.equal(me, undefined)
  assert.deepEqual(
    all.map((p) => p.kind),
    ['ping'],
  )
  assert.deepEqual(rows, [{ p: all[0], m: null }])
})

test('Expired pings lose their range immediately without losing current player and vehicle tracks', () => {
  const tracks = new Tracks(),
    selection = new AutoSelection()
  const enemies = [[140, 180]]
  const first = snapshot({ enemies, pings: [[95, 197]] }, tracks, 0)
  assert.equal(first.rows.length, 1)
  const enemy = selection.update(first.me, first.all, bounds)
  assert.equal(enemy?.kind, 'tank')
  const next = snapshot({ enemies }, tracks, 250)
  assert.equal(next.me.key, first.me.key)
  assert.equal(selection.update(next.me, next.all, bounds)?.key, enemy.key)
  assert.deepEqual(next.rows, [])
  assert.equal(
    next.all.some((p) => p.kind === 'ping'),
    false,
  )
})

test('Combine the game position with an optical ping only when explicitly requested', async (t) => {
  const native = [
    { icon: 'Player', type: 'ground_model', x: 0.4, y: 0.61 },
    { icon: 'capture_zone', type: 'capture_zone', zone_label: 'C', x: 0.7, y: 0.3 },
  ]
  let reads = 0,
    at = 5000,
    alert = true
  const view = {
    sample: async () => {
      reads++
      return frame({ pings: alert ? [[135, 117]] : [], enemies: [[100, 100]] })
    },
    stop() {},
  }
  const server = createWarLogicServer({
    view,
    clock: () => at,
    read: async (path) =>
      Buffer.from(
        JSON.stringify(path === '/map_info.json' ? info : path === '/map_obj.json' ? native : {}),
      ),
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + '/api/snapshot'
  const get = async (query = '') => fetch(url + query).then((r) => r.json())
  assert.deepEqual((await get()).objects, native)
  assert.equal((await get('?pings=1&minimap=0')).minimapStatus, 'off')
  assert.equal((await fetch(url + '?pings=2')).status, 400)
  assert.equal((await fetch(url + '?pings=1&pings=1')).status, 400)
  assert.equal(reads, 0)
  const mixed = await get('?pings=1')
  assert.equal(mixed.source, '8111')
  assert.equal(mixed.minimapStatus, 'pings')
  assert.equal(mixed.objects.length, 3)
  assert.deepEqual(mixed.objects.slice(0, 2), native)
  assert.equal(mixed.objects[2].icon, 'map_ping')
  assert.equal(mixed.objects[2].estimated, true)
  const [player, zone, ping] = new Tracks().update(mixed.objects, at, bounds)
  assert.equal(ping.estimated, true)
  assert.equal(zone.label, 'C')
  const m = objectiveRows(player, [ping], bounds)[0].m
  const expectedX = info.grid_zero[0] + 135.5 * metresPerPixel
  const expectedY = 4096 - info.grid_zero[1] + 117.5 * metresPerPixel
  assert.ok(Math.abs(m - Math.hypot(expectedX - 0.4 * 4096, expectedY - 0.61 * 4096)) < 2 * metresPerPixel)
  assert.deepEqual((await get('?pings=0')).objects, native)
  assert.equal((await get('?pings=1')).objects.length, 3)
  assert.equal(reads, 1)
  at += 300
  alert = false
  assert.deepEqual((await get('?pings=1')).objects, native)
  assert.equal(reads, 2)
  at += 300
  native.push({ icon: 'map_ping', type: 'map_ping', x: 0.51, y: 0.45 })
  assert.deepEqual((await get('?pings=1')).objects, native)
  assert.equal(reads, 2)
})

test('Missing optical frames leave the original 8111 array intact', async () => {
  const augment = markerSource({ sample: async () => null })
  const objects = [{ icon: 'Player', x: 0.5, y: 0.2 }]
  const result = await augment({ info, objects, at: 33 }, true, true)
  assert.equal(result.source, '8111')
  assert.equal(result.objects, objects)
})
