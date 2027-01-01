import { createRequire } from 'node:module'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createWarLogicServer } from '../server.mjs'
import { demo } from '../public/demo.js'
const { chromium } = createRequire(import.meta.url)('playwright-core')

// Real web UI and HTTP subscriptions, synthetic telemetry and output device.
// Neither the game nor the desktop is touched by this test.
const lines = []
const hud = {
  available: true,
  write(line) {
    lines.push(line)
    return true
  },
  close() {},
}
const frame = demo(0)
const instruments = {}
const state = {}
const objects = frame.objects.filter((p) => p.type !== 'map_ping')
const marker = { type: 'map_ping', icon: 'map_ping', x: 0.38, y: 0.523, estimated: true }
const server = createWarLogicServer({
  hud,
  read: async (path) =>
    Buffer.from(
      JSON.stringify(
        {
          '/map_obj.json': objects,
          '/map_info.json': frame.info,
          '/mission.json': frame.mission,
          '/indicators': instruments,
          '/state': state,
        }[path] ?? {},
      ),
    ),
})
const waitLine = async (expected) => {
  for (let i = 0; i < 130; i++) {
    if (lines.at(-1) === expected) return
    await delay(30)
  }
  assert.fail('Expected ' + expected + ' but received ' + lines.slice(-5))
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (selector) => page.locator(selector).first().click()
  const action = (name) => click('[data-action=' + name + ']')
  const ready = async () => page.waitForSelector('canvas[data-image=ready]')
  const close = () => action('close')
  await page.route('**/api/map*', (r) =>
    r.fulfill({
      path: fileURLToPath(new URL('../public/terrain.webp', import.meta.url)),
      contentType: 'image/webp',
    }),
  )
  await page.goto('http://127.0.0.1:' + server.address().port + '/', { waitUntil: 'domcontentloaded' })
  await ready()
  await click('#hudButton')
  assert.equal(await page.isChecked('#hudEnabled'), false)
  assert.deepEqual(lines, [])
  await click('#hudEnabled')
  await waitLine('hide')
  objects.push(marker)
  await waitLine('show 280 1 50 78 100 90')
  await page.locator('#hudStatus').filter({ hasText: 'Получена дальность' }).waitFor()
  await page.locator('#hud-x').press('ArrowRight')
  await waitLine('show 280 1 51 78 100 90')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await ready()
  await click('#hudButton')
  assert.equal(await page.isChecked('#hudEnabled'), true)
  assert.equal(await page.inputValue('#hud-x'), '51')
  await waitLine('show 280 1 51 78 100 90')
  await action('hud-reset')
  await waitLine('show 280 1 50 78 100 90')
  await close()
  await action('layers')
  await click('[data-setting=ping]')
  await waitLine('hide')
  await click('[data-setting=ping]')
  await waitLine('show 280 1 50 78 100 90')
  await action('layers')
  // Suspend the browser event loop. Server polling must still get new
  // distances and remove the readout as soon as the marker disappears.
  const session = await page.context().newCDPSession(page)
  await session.send('Page.setWebLifecycleState', { state: 'frozen' })
  try {
    marker.y = 0.423
    await waitLine('show 560 1 50 78 100 90')
    objects.pop()
    await waitLine('hide')
  } finally {
    await session.send('Page.setWebLifecycleState', { state: 'active' })
  }
  objects.push(marker)
  await waitLine('show 560 1 50 78 100 90')
  const player = objects.find((p) => p.icon === 'Player')
  const initial = player.type
  player.type = 'aircraft'
  Object.assign(instruments, { valid: true, army: 'air', type: 'test_air', radio_altitude: 82,
    altitude_min: 300, altitude_10k: 300 })
  Object.assign(state, { valid: true, 'H, m': 300, 'IAS, km/h': 425 })
  await waitLine('both 560 1 50 78 100 90 82 1')
  await click('#hudButton')
  assert.equal(await page.isChecked('#hudAgl'), true)
  await page.locator('#hudUnit').selectOption('ft')
  await waitLine('both 560 1 50 78 100 90 25 0')
  await click('#hudAgl')
  await waitLine('show 560 1 50 78 100 90')
  await click('#hudAgl')
  await waitLine('both 560 1 50 78 100 90 25 0')
  await close()
  await action('layers')
  await click('[data-setting=ping]')
  await waitLine('agl 25 0 50 78 100 90')
  delete instruments.radio_altitude
  await waitLine('hide')
  await click('[data-setting=ping]')
  await action('layers')
  await waitLine('show 560 1 50 78 100 90')
  await click('#hudButton')
  await page.locator('#hudAglHint').filter({hasText: 'не передаёт'}).waitFor()
  await close()
  player.type = initial
  instruments.valid = state.valid = false
  await page.reload({waitUntil: 'domcontentloaded'})
  await ready()
  await click('#mode')
  await click('#dialog [data-action=demo]')
  await waitLine('hide')
  await click('#hudButton')
  assert.match(await page.innerText('#hudStatus'), /демо/)
  await click('#hudEnabled')
  await click('#hudPreview')
  await waitLine('preview 455 1 50 78 100 90')
  assert.deepEqual(errors, [])
  console.log('HUD OK: marker, AGL, missing data, units, settings, reload, layers, background, demo, preview')
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
