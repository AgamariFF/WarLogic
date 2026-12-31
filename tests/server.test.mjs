import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { test } from 'node:test'
import { createWarLogicServer } from '../server.mjs'

const infoPath = '/map_info.json'
const objectPath = '/map_obj.json'
const chatPath = '/gamechat?lastId=0'
const hudPath = '/hudmsg?lastEvt=0&lastDmg=0'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

// Each test uses only its own loopback port and synthetic game data.
async function fixture(t) {
  const data = {
    [infoPath]: { valid: true, map_generation: 7 },
    [objectPath]: [{ x: 0.2, y: 0.8, icon: 'Player' }],
    '/state': { valid: false },
    '/indicators': { valid: true, speed: 10 },
    '/mission.json': { status: 'running', objectives: [] },
    [chatPath]: [{ id: 1, msg: 'Пример' }],
    [hudPath]: { events: [], damage: [{ id: 2, msg: 'Тест' }] },
    '/map.img?gen=7': png,
  }
  const calls = []
  let now = 1234567890000
  const server = createWarLogicServer({
    clock: () => now,
    read: async (path) => {
      calls.push(path)
      const value = data[path]
      if (value === undefined) throw new Error('Unavailable')
      if (typeof value === 'function') return value()
      return Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
    },
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const { port } = server.address()
  function get(path, headers = {}, method = 'GET') {
    return new Promise((resolve, reject) => {
      request({ host: '127.0.0.1', port, path, headers, method }, (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('error', reject)
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            bytes: Buffer.concat(chunks),
          }),
        )
      })
        .on('error', reject)
        .end()
    })
  }
  async function snapshot(feed = false) {
    const result = await get('/api/snapshot' + (feed ? '?feed=1' : ''))
    assert.equal(result.status, 200)
    return JSON.parse(result.bytes)
  }
  return {
    calls,
    data,
    port,
    get,
    snapshot,
    advance(ms) {
      now += ms
    },
  }
}

test('Snapshots are private by default, even with a cached feed', async (t) => {
  const { snapshot, calls, data } = await fixture(t)
  const first = await snapshot()
  assert.equal(first.online, true)
  assert.equal(first.at, 1234567890000)
  assert.deepEqual(first.errors, [])
  assert.equal(first.chat, null)
  assert.equal(first.hud, null)
  assert.deepEqual(first.objects, data[objectPath])
  assert.equal(calls.includes(chatPath) || calls.includes(hudPath), false)
  const withFeed = await snapshot(true)
  assert.deepEqual(withFeed.chat, data[chatPath])
  assert.deepEqual(withFeed.hud, data[hudPath])
  assert.deepEqual(await snapshot(), first)
})

test('Simultaneous readers share requests and positions refresh before mission data', async (t) => {
  const { snapshot, calls, advance, data } = await fixture(t)
  const results = await Promise.all([snapshot(), snapshot(), snapshot(true), snapshot()])
  assert.equal(calls.length, 7)
  assert.equal(new Set(calls).size, 7)
  data[objectPath][0].x = 0.7
  advance(250)
  const next = await snapshot()
  assert.equal(next.at, results[0].at + 250)
  assert.equal(next.objects[0].x, 0.7)
  assert.deepEqual(calls.slice(7).sort(), [infoPath, objectPath].sort())
})

test('An empty object response is normal in the hangar, but unavailable during a match', async (t) => {
  const { snapshot, data, advance } = await fixture(t)
  data[infoPath] = { valid: false }
  data[objectPath] = Buffer.alloc(0)
  const waiting = await snapshot()
  assert.equal(waiting.online, true)
  assert.equal(waiting.objects, null)
  assert.deepEqual(waiting.errors, [])
  advance(250)
  data[infoPath].valid = true
  assert.deepEqual((await snapshot()).errors, ['objects'])
})

test('Map bounds can supply a missing validity flag but never override false', async (t) => {
  const { snapshot, data, advance } = await fixture(t)
  data[infoPath] = { map_min: [-1200, -900], map_max: [1200, 900] }
  assert.equal((await snapshot()).info.valid, true)
  data[infoPath].valid = false
  advance(250)
  assert.equal((await snapshot()).info.valid, false)
})

test('Invalid and disconnected channels never masquerade as fresh positions', async (t) => {
  const { data, advance, snapshot } = await fixture(t)
  await snapshot()
  data[objectPath] = Buffer.from('{')
  data['/state'] = []
  data[chatPath] = [null]
  data[hudPath] = { damage: [] }
  advance(1000)
  const partial = await snapshot(true)
  assert.equal(partial.online, true)
  assert.equal(partial.objects, null)
  assert.deepEqual(partial.errors, ['objects', 'state', 'hud', 'chat'])
  for (const key of Object.keys(data)) delete data[key]
  advance(1000)
  const offline = await snapshot()
  assert.equal(offline.online, false)
  assert.deepEqual(offline.errors, ['info', 'objects', 'state', 'indicators', 'mission'])
  advance(1000)
  data[infoPath] = { valid: true, map_generation: 8 }
  data[objectPath] = []
  const resumed = await snapshot()
  assert.equal(resumed.online, true)
  assert.deepEqual(resumed.objects, [])
})

test('Maps require a current numeric generation and a supported raster format', async (t) => {
  const { get, calls, data, advance } = await fixture(t)
  assert.equal((await get('/api/map')).status, 400)
  assert.equal((await get('/api/map?gen=7&gen=8')).status, 400)
  assert.equal(calls.length, 0)
  assert.equal((await get('/api/map?gen=6')).status, 409)
  assert.deepEqual(calls, [infoPath])
  const [a, b] = await Promise.all([get('/api/map?gen=7'), get('/api/map?gen=7')])
  assert.equal(a.headers['content-type'], 'image/png')
  assert.deepEqual(a.bytes, png)
  assert.deepEqual(b.bytes, png)
  assert.equal(calls.filter((path) => path.startsWith('/map.img')).length, 1)
  data[infoPath].map_generation = 8
  data['/map.img?gen=8'] = Buffer.from('<svg></svg>')
  advance(250)
  assert.equal((await get('/api/map?gen=7')).status, 409)
  assert.equal((await get('/api/map?gen=8')).status, 502)
  data['/map.img?gen=8'] = png
  assert.equal((await get('/api/map?gen=8')).status, 200)
})

test('Discard an image when the map changes mid-download', async (t) => {
  const { data, get, snapshot } = await fixture(t)
  data['/map.img?gen=7'] = () => {
    data[infoPath].map_generation = 8
    return png
  }
  assert.equal((await get('/api/map?gen=7')).status, 409)
  assert.equal((await snapshot()).info.map_generation, 8)
})

test('Only same-origin loopback clients can read telemetry', async (t) => {
  const { get, calls, port } = await fixture(t)
  const path = '/api/snapshot'
  assert.equal((await get(path, { Host: 'example.com:' + port })).status, 403)
  assert.equal((await get(path, { Origin: 'http://localhost:8111' })).status, 403)
  assert.equal((await get(path, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await get(path + '?url=example.com')).status, 400)
  assert.equal((await get(path, {}, 'POST')).status, 405)
  assert.equal(calls.length, 0)
  const allowed = await get(path, { Host: 'localhost:' + port, Origin: 'http://localhost:' + port })
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers['access-control-allow-origin'], undefined)
  assert.equal(allowed.headers['cache-control'], 'no-store')
  assert.equal(allowed.headers['x-content-type-options'], 'nosniff')
  assert.match(allowed.headers['content-security-policy'], /frame-ancestors 'none'/)
})

test('Server identity check and static paths never touch the game', async (t) => {
  const { get, calls } = await fixture(t)
  assert.deepEqual(JSON.parse((await get('/api/health')).bytes), { app: 'WarLogic' })
  const js = await get('/logic.js?v=1')
  assert.equal(js.status, 200)
  assert.match(js.headers['content-type'], /^text\/javascript/)
  assert.equal((await get('/logo.svg', {}, 'HEAD')).bytes.length, 0)
  for (const path of [
    '/server.mjs',
    '/../server.mjs',
    '/%2e%2e/server.mjs',
    '/.git/config',
    '/api/unknown',
  ]) {
    assert.equal((await get(path)).status, 404)
  }
  assert.equal(calls.length, 0)
})
