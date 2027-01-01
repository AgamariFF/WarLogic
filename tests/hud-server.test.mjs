import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createWarLogicServer } from '../server.mjs'

const placement = { x: 50, y: 78, scale: 110, opacity: 84 }
const subscription = { action: 'subscribe', ...placement, minimap: false }
const preview = { action: 'preview', ...placement }
const player = { icon: 'Player', type: 'ground_model', x: 0.3, y: 0.4 }
const signal = { icon: 'map_ping', type: 'map_ping', x: 0.4, y: 0.6 }
const info = {
  valid: true,
  map_min: [0, 0],
  map_max: [3000, 2000],
  hud_type: 1,
  grid_size: [1600, 1600],
  grid_steps: [225, 225],
  grid_zero: [0, 1600],
}

async function start(t) {
  const lines = []
  const game = {
    objects: [player, { icon: 'Tank', color: 'red', x: 0.31, y: 0.4 }],
    pixels: 0,
    requests: 0,
  }
  const hud = {
    available: true,
    write(line) {
      lines.push(line)
      return true
    },
    close() {
      lines.push('closed')
    },
  }
  const server = createWarLogicServer({
    hud,
    view: {
      sample: async () => {
        game.pixels++
        return null
      },
      stop() {},
    },
    read: async (path) => {
      game.requests++
      return Buffer.from(
        JSON.stringify(path === '/map_info.json' ? info : path === '/map_obj.json' ? game.objects : game[path] ?? {}),
      )
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/api/hud'
  const send = (body, headers = {}, signal) =>
    fetch(url, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    })
  const waitFor = async (expect) => {
    for (let i = 0; i < 100; i++) {
      if (lines.at(-1) === expect) return
      await delay(20)
    }
    assert.fail('Not received: ' + expect + ' (got ' + lines.at(-1) + ')')
  }
  return { game, hud, send, lines, waitFor, url }
}

test('Only same-origin validated requests can preview the fixed HUD sample', async (t) => {
  const { send, lines, game, url } = await start(t)
  assert.deepEqual(await fetch(url).then((r) => r.json()), { available: true })
  assert.equal((await send(preview, { Origin: 'http://localhost:8111' })).status, 403)
  assert.equal((await send(preview, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await send({ ...preview, text: 'other' })).status, 400)
  assert.equal((await send({ ...preview, x: 101 })).status, 400)
  assert.equal((await send({ ...subscription, minimap: 'true' })).status, 400)
  assert.equal((await send({ action: 'show', ...placement, meters: 80, approx: false })).status, 400)
  assert.equal((await send({ ...preview, text: 'a'.repeat(600) })).status, 413)
  assert.deepEqual(lines, [])
  assert.equal((await send(preview)).status, 200)
  assert.deepEqual(lines, ['preview 455 1 50 78 110 84'])
  assert.equal(game.requests, 0)
})

test('HUD keeps sampling independently until disconnection and never displays an enemy distance', async (t) => {
  const { send, lines, game, waitFor } = await start(t)
  const ctl = new AbortController()
  const res = await send(subscription, {}, ctl.signal)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type'), /^application\/x-ndjson/)
  await waitFor('hide')
  game.objects.push(signal)
  await waitFor('show 500 0 50 78 110 84')
  game.objects.push({ ...signal, x: 0.3, y: 0.5, estimated: true })
  await waitFor('show 200 1 50 78 110 84')
  game.objects = [player]
  await waitFor('hide')
  game.objects = [player, signal]
  await waitFor('show 500 0 50 78 110 84')
  ctl.abort()
  await waitFor('hide')
  const n = lines.length
  await delay(360)
  assert.equal(game.pixels, 0)
  assert.equal(lines.length, n)
})

test('Live radio data never comes from HTTP input and drops independently of the yellow marker', async (t) => {
  const { game, waitFor, send } = await start(t)
  const radio = { aircraft: '', unit: 'auto' }
  const params = { ...subscription, radio, ping: true }
  for (const extra of [
    { meters: 92 }, { radio: { ...radio, value: 92 } }, { minimap: true },
    { radio: { unit: 'ft', aircraft: '' } }, { radio: { unit: 'km', aircraft: 'jet' } },
  ]) assert.equal((await send({ ...params, ...extra })).status, 400)
  game.objects = [{ ...player, type: 'aircraft' }, signal]
  game['/state'] = { valid: true, 'H, m': 250 }
  game['/indicators'] = { valid: true, army: 'air', type: 'jet', altitude_min: 250, altitude_10k: 250,
    radio_altitude: 82 }
  const ctl = new AbortController()
  assert.equal((await send(params, {}, ctl.signal)).status, 200)
  await waitFor('both 500 0 50 78 110 84 82 1')
  delete game['/indicators'].radio_altitude
  await waitFor('show 500 0 50 78 110 84')
  game.objects.pop()
  await waitFor('hide')
  game['/indicators'].radio_altitude = 97
  await waitFor('agl 97 1 50 78 110 84')
  ctl.abort()
  await waitFor('hide')
})

test('Unavailable drivers do not start subscriptions', async (t) => {
  const { send, hud, lines, game } = await start(t)
  hud.available = false
  assert.equal((await send(preview)).status, 503)
  assert.equal((await send(subscription)).status, 503)
  assert.equal(game.requests, 0)
  assert.deepEqual(lines, [])
})
