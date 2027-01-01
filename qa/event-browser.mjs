import { createRequire } from 'node:module'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createWarLogicServer } from '../server.mjs'
import { demo } from '../public/demo.js'
import { flightDemo } from '../public/flight.js'
const { chromium } = createRequire(import.meta.url)('playwright-core')
// No real map, event, aircraft, player data or online connections.
const map = demo(0, true)
map.info.hud_type = 0
const points = [
  [1, 'field', -0.31, 0.32, 1700],
  [1, 'field', 0.11, 0.35, 1800],
  [2, 'field', -0.3, -0.32, 2000],
  [2, 'field', 0.28, -0.28, 2300],
  [1, 'supply', -0.26, 0.12, 200],
  [1, 'assembly', 0.31, 0.06, 500],
  [2, 'post', 0.16, -0.15],
  [2, 'site', -0.02, -0.27],
  [2, 'supply', 0.22, -0.18],
  [2, 'fuel', 0.1, -0.33],
  [2, 'site', -0.03, -0.27],
].map(([team, kind, xx, zz, len]) => {
  const x = xx * 25600,
    z = zz * 25600
  return { team, kind, x, z, strip: len ? [x - len / 2, z, x + len / 2, z] : undefined }
})
const guide = { version: 1, maps: [{ id: 'city', points }] }
const airfields = points
  .filter((p) => p.strip)
  .map(({ team, strip: [a, b, c, d] }) => ({
    type: 'airfield',
    sx: a / 25600 + 0.5,
    sy: 0.5 - b / 25600,
    ex: c / 25600 + 0.5,
    ey: 0.5 - d / 25600,
    color: team === 1 ? 'blue' : 'red',
  }))
const other = map.objects.filter((p) => p.type !== 'airfield')
const server = createWarLogicServer({
  read: async () => {
    throw new Error('No game')
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
try {
  const p = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  p.setDefaultTimeout(4200)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  let fields = airfields,
    missing = false
  await p.route('**/local/escalation.json', (r) =>
    missing ? r.fulfill({ status: 404 }) : r.fulfill({ json: guide }),
  )
  await p.route('**/api/snapshot*', (r) =>
    r.fulfill({ json: { ...map, ...flightDemo(0), at: Date.now(), objects: [...other, ...fields] } }),
  )
  await p.route('**/api/map*', (r) =>
    r.fulfill({
      path: fileURLToPath(new URL('../public/terrain.webp', import.meta.url)),
      contentType: 'image/webp',
    }),
  )
  const click = (s) => p.locator(s).first().click()
  const pointsVisible = async (count) =>
    p
      .locator('#mode')
      .filter({ hasText: 'Эскалация' })
      .waitFor()
      .then(async () =>
        assert.ok((await p.locator('#mode').getAttribute('title')).endsWith('Точек ' + count)),
      )
  const inference = () => p.locator('#mode').filter({ hasText: 'Эскалация' })
  const coral = () =>
    p.locator('#surface').evaluate((el) => {
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
      let total = 0
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] === 255 && pixels[i + 1] === 153 && pixels[i + 2] === 132) total++
      return total
    })
  await p.goto('http://127.0.0.1:' + server.address().port + '/')
  await p.waitForSelector('canvas[data-image=ready]')
  await pointsVisible(7)
  const contacts = await p.innerText('#count')
  assert.ok((await coral()) > 80)
  await click('#layers')
  await click('#layerMenu [data-setting=escalation]')
  await inference().waitFor({ state: 'hidden' })
  assert.ok((await coral()) < 5)
  assert.equal(await p.innerText('#count'), contacts)
  await click('#layerMenu [data-setting=escalation]')
  await pointsVisible(7)
  await click('#layers')
  await click('[data-action=settings]')
  await click('[data-config=map]')
  await click('[data-setting=eventFields]')
  await pointsVisible(5)
  await click('[data-setting=eventFields]')
  await click('[data-action=close]')
  fields = airfields.slice(0, 4)
  await inference().waitFor({ state: 'hidden' })
  assert.ok((await coral()) < 5)
  fields = airfields.map((f) => ({ ...f, color: f.color === 'blue' ? 'red' : 'blue' }))
  await pointsVisible(4)
  await p.setViewportSize({ width: 360, height: 780 })
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  missing = true
  await p.reload()
  await p.waitForSelector('canvas[data-image=ready]')
  await click('#layers')
  await p.locator('#guideLayerInfo').filter({ hasText: 'WarLogic-Event.cmd' }).waitFor()
  assert.equal(await inference().count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Event OK: automatic match, canvas symbols, filters, teams, ordinary air RB, missing reference data',
  )
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
