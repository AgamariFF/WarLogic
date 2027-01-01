import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detect } from '../minimap.mjs'
import { createWarLogicServer } from '../server.mjs'
import { once } from 'node:events'
import { dimensions, distance, sector, Tracks } from '../public/logic.js'
import { AutoSelection } from '../public/selection.js'

// Synthetic bottom-right crop of a 1920 × 1080 scene. Pixel coordinates below
// are relative to the 324 × 324 olive play area, not to the full 432 px crop.
const side = 432,
  size = 324,
  margin = 14,
  offset = side - margin - size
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
const metresPerPixel = 1600 / size
const red = [0, 0, 255, 255],
  blue = [255, 0, 0, 255],
  gold = [25, 201, 255, 255]
const white = [255, 255, 255, 255],
  black = [12, 12, 12, 255]

function frame({ dx = 0, dy = 0, contrast = 18 } = {}) {
  const bytes = Buffer.alloc(side * side * 4)
  const pixel = (x, y, colour) => bytes.set(colour, ((offset + y) * side + offset + x) * 4)
  const lines = new Set(Array.from({ length: 7 }, (_, i) => Math.round(((i + 1) * 225) / metresPerPixel)))
  const olive = [43, 74, 69, 255],
    line = [43 - contrast, 74 - contrast, 69 - contrast, 255]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) pixel(x, y, lines.has(x - dx) || lines.has(y - dy) ? line : olive)
  }
  function box(x, y, colour, w = 9, h = 4) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) pixel(x + i - Math.floor(w / 2), y + j - Math.floor(h / 2), colour)
    }
  }
  function arrow(x = 75, y = 197) {
    for (let j = -5; j <= 1; j++) {
      const r = Math.floor(((j + 5) * 2) / 3)
      for (let i = -r; i <= r; i++) pixel(x + i, y + j, gold)
    }
    box(x, y + 4, gold, 3, 4)
  }
  function diamond(x, y, colour, glyph = []) {
    for (let j = -9; j <= 9; j++) {
      for (let i = -9; i <= 9; i++) if (Math.abs(i) + Math.abs(j) <= 9) pixel(x + i, y + j, colour)
    }
    glyph.forEach((row, j) => {
      for (let i = 0; i < 8; i++) if (row & (128 >> i)) pixel(x + i - 3, y + j - 4, black)
    })
  }
  return { bytes, height: 1080, side, box, arrow, diamond }
}

function read(image, tracks = new Tracks(), at = 0) {
  return tracks.update(detect(image, info), at, d)
}

test('A visible arrow and vehicle markers yield the expected world positions and planar distance', () => {
  const f = frame()
  f.arrow()
  f.box(135, 117, red)
  f.box(101, 164, blue)
  f.box(-36, -36, red) // UI element outside the play area
  const all = read(f)
  assert.equal(all.length, 3)
  const me = all.find((p) => p.group === 'player')
  const target = new AutoSelection().update(me, all, d)
  assert.equal(target?.group, 'enemy')
  assert.equal(all.filter((p) => p.group === 'ally').length, 1)
  assert.equal(sector(me, d), 'E2')
  assert.equal(sector(target, d), 'C3')
  const metres = distance(me, target, d)
  const expected = Math.hypot(60, 80) * metresPerPixel
  assert.ok(Math.abs(metres - expected) < 2 * metresPerPixel, `${metres} ≠ ${expected}`)
  assert.ok(Math.abs(me.x * 4096 - info.grid_zero[0] - 75.5 * metresPerPixel) < metresPerPixel)
  assert.ok(
    Math.abs(me.y * 4096 - (4096 - info.grid_zero[1]) - 197.5 * metresPerPixel) < 2 * metresPerPixel,
  )
})

test('Red and blue respawn bases are never ranked as vehicles', () => {
  const f = frame()
  f.arrow()
  f.box(75, 156, red, 32, 14)
  f.box(245, 58, blue, 32, 14)
  const all = read(f)
  assert.deepEqual(all.map((p) => p.kind).sort(), ['base', 'base', 'player'])
  assert.deepEqual(
    all
      .filter((p) => p.kind === 'base')
      .map((p) => p.side)
      .sort(),
    ['ally', 'enemy'],
  )
  const me = all.find((p) => p.group === 'player')
  assert.equal(new AutoSelection().update(me, all, d), null)
})

test('A vehicle touching a respawn does not turn it into a capture point', () => {
  const f = frame()
  f.arrow()
  f.box(245, 58, red, 32, 14)
  f.box(253, 66, red, 9, 10)
  f.diamond(81, 81, blue)
  const all = read(f)
  assert.deepEqual(all.map((p) => p.kind).sort(), ['base', 'player', 'zone'])
  assert.equal(all.find((p) => p.kind === 'zone').side, 'ally')
})

test('A distinct vehicle overlapping a different-colour point remains selectable', () => {
  const f = frame()
  f.arrow(40, 143)
  f.diamond(54, 138, blue)
  f.box(61, 139, red, 9, 5)
  f.box(87, 144, red, 9, 3)
  const all = read(f)
  const me = all.find((p) => p.group === 'player')
  assert.equal(all.filter((p) => p.kind === 'zone').length, 1)
  assert.equal(all.filter((p) => p.group === 'enemy').length, 2)
  const nearest = new AutoSelection().update(me, all, d)
  assert.ok(distance(me, nearest, d) < 120)
})

test('Capture diamonds use printed letters, not screen order or ownership', () => {
  const f = frame()
  f.arrow()
  f.diamond(110, 63, red, [0x3e, 0x7f, 0xe3, 0xc0, 0xc0, 0xc0, 0xe3, 0x7f, 0x3e])
  f.diamond(193, 149, white, [0x18, 0x3c, 0x3c, 0x66, 0x66, 0x7e, 0xff, 0xc3, 0xc3])
  f.diamond(254, 221, blue, [0xfc, 0xfe, 0xc6, 0xc6, 0xfc, 0xc6, 0xc3, 0xff, 0xfe])
  f.diamond(144, 272, white)
  const all = read(f)
  const zones = all.filter((p) => p.kind === 'zone').sort((a, b) => a.y - b.y)
  assert.deepEqual(
    zones.map((p) => p.label),
    ['C', 'A', 'B', '•'],
  )
  assert.deepEqual(
    zones.map((p) => p.side),
    ['enemy', 'other', 'ally', 'other'],
  )
  assert.equal(
    all.some((p) => p.group === 'enemy' || p.group === 'ally'),
    false,
  )
})

test('A narrow B on a neutral point keeps its label alongside A and C', () => {
  const f = frame()
  f.diamond(166, 165, white, [0x7c, 0x46, 0x46, 0x6c, 0x7c, 0x66, 0x42, 0x46, 0x7c])
  assert.equal(read(f).find((p) => p.kind === 'zone')?.label, 'B')
})

test('Missing or ambiguous player arrows suppress automatic measurements', () => {
  for (const players of [0, 2]) {
    const f = frame()
    f.box(133, 87, red)
    for (let i = 0; i < players; i++) f.arrow(75 + i * 64, 197)
    const all = read(f)
    const me = all.find((p) => p.group === 'player')
    assert.equal(me, undefined)
    assert.equal(new AutoSelection().update(me, all, d), null)
  }
})

test('A vanished vehicle immediately clears its selection and is not extrapolated', () => {
  const f = frame(),
    next = frame()
  f.arrow()
  next.arrow()
  f.box(194, 62, red)
  const tracks = new Tracks(),
    selection = new AutoSelection()
  const first = read(f, tracks)
  const enemy = selection.update(
    first.find((p) => p.group === 'player'),
    first,
    d,
  )
  assert.equal(enemy?.kind, 'tank')
  selection.pick(enemy)
  const second = read(next, tracks, 250)
  assert.deepEqual(
    second.map((p) => p.kind),
    ['player'],
  )
  assert.equal(selection.update(second[0], second, d), null)
  assert.equal(selection.locked, false)
  assert.equal(selection.key, '')
})

test('Reject shifted, missing and incompatible grids, mismatched HUD and incomplete pixel buffers', () => {
  for (const options of [{ dx: 11 }, { dy: 13 }, { contrast: 0 }]) {
    const f = frame(options)
    f.arrow()
    f.box(135, 117, red)
    assert.deepEqual(detect(f, info), [])
  }
  const f = frame()
  f.arrow()
  f.box(135, 117, red)
  assert.ok(detect(f, info).length)
  for (const patch of [
    { valid: false },
    { hud_type: 0 },
    { grid_steps: [300, 225] },
    { grid_steps: [225, 150] },
    { grid_steps: [450, 450] },
    { grid_zero: null },
    { grid_size: [4096, 4096] },
  ])
    assert.deepEqual(detect(f, { ...info, ...patch }), [])
  assert.deepEqual(detect({ ...f, bytes: f.bytes.subarray(4) }, info), [])
})

test('A small solid gold square is not a player arrow', () => {
  const f = frame()
  f.box(97, 174, gold, 5, 5)
  assert.deepEqual(detect(f, info), [])
})

test('End to end: empty HTTP 200 on 8111, optional optical fallback and return of game coordinates', async (t) => {
  let at = 1000,
    native = null,
    reads = 0,
    stopped = false
  const view = {
    sample: async () => {
      reads++
      const f = frame()
      f.arrow()
      f.box(135, 117, red)
      f.box(220, 65, red, 32, 14)
      return f
    },
    stop: () => {
      stopped = true
    },
  }
  const service = createWarLogicServer({
    clock: () => at,
    view,
    read: async (path) => {
      if (path === '/map_info.json') return Buffer.from(JSON.stringify({ ...info, map_generation: 23 }))
      if (path === '/map_obj.json') return Buffer.from(native ? JSON.stringify(native) : '')
      return Buffer.from('{"valid":false}')
    },
  }).listen(0, '127.0.0.1')
  await once(service, 'listening')
  t.after(() => {
    if (service.listening) service.close()
  })
  const url = `http://127.0.0.1:${service.address().port}/api/snapshot`
  const get = async (query = '') => fetch(url + query).then((r) => r.json())
  assert.equal((await get('?minimap=0')).minimapStatus, 'off')
  assert.equal(reads, 0)
  const optical = await get()
  assert.equal(optical.source, 'minimap')
  assert.equal(optical.minimapStatus, 'active')
  assert.equal(reads, 1)
  const positions = new Tracks().update(optical.objects, at, d)
  const player = positions.find((p) => p.group === 'player')
  const enemy = new AutoSelection().update(player, positions, d)
  assert.equal(enemy.kind, 'tank')
  assert.ok(Math.abs(distance(player, enemy, d) - 100 * metresPerPixel) < 10)
  assert.equal((await get('?minimap=0')).objects, null)
  assert.equal((await fetch(url + '?minimap=1&minimap=0')).status, 400)
  assert.equal((await fetch(url + '?minimap=2')).status, 400)
  at += 300
  native = [{ icon: 'Player', x: 0.1, y: 0.3 }]
  const actual = await get()
  assert.equal(actual.source, '8111')
  assert.deepEqual(actual.objects, native)
  assert.equal(reads, 1)
  service.close()
  await once(service, 'close')
  assert.equal(stopped, true)
})
