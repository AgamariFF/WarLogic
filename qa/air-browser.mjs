import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createWarLogicServer } from '../server.mjs'
import { demo } from '../public/demo.js'
import { flightDemo } from '../public/flight.js'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const terrain = await readFile(new URL('../public/terrain.webp', import.meta.url))
const epoch = Date.now()

// Keep the map static so a layer toggle is the only cause of changed pixels.
// The player is 3,200 m south of the runway midpoint. This differs from the
// 2,560 m runway length, so one instrument cannot satisfy both checks.
function flight(t) {
  const sample = { ...demo(t, true), ...flightDemo(t) }
  const player = sample.objects.find((p) => p.icon === 'Player')
  sample.objects = [
    { ...player, x: 0.25, y: 0.625, dx: 0, dy: -1 },
    { type: 'airfield', color: 'blue', sx: 0.2, sy: 0.5, ex: 0.3, ey: 0.5 },
    { type: 'ground_model', icon: 'Tank', color: 'red', x: 0.7, y: 0.7 },
  ]
  return sample
}

// Feed the normal server exclusively from memory. Neither a game connection
// nor any Windows capture or HUD component is created.
let frame = flight(0)
const server = createWarLogicServer({
  clock: () => epoch + frame.at,
  read: async (path) => {
    if (path.startsWith('/map.img?')) return terrain
    const channels = {
      '/map_info.json': frame.info,
      '/map_obj.json': frame.objects,
      '/mission.json': frame.mission,
      '/state': frame.state,
      '/indicators': frame.indicators,
    }
    return Buffer.from(JSON.stringify(channels[path] ?? {}))
  },
})

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const action = (name) => page.locator(`[data-action="${name}"]`).first().click()
  const layer = (name) => page.locator(`#layerMenu [data-setting="${name}"]`)
  const gauges = page.locator('#instruments')
  const runway = gauges.filter({ hasText: 'ВПП' })
  const deltas = gauges.locator('[data-delta]:visible')
  const notes = gauges.locator('.air-notes')
  const count = async () => Number(await page.locator('#count').textContent())
  const canvas = page.locator('#surface')
  // Check the actual strip in the synthetic square map. Whole-canvas PNG
  // encodings can vary as the browser re-rasterises text after a resize.
  const runwayPixels = () =>
    canvas.evaluate((el) => {
      const side = Math.min(el.width, el.height)
      const left = (el.width - side) / 2 + 0.2 * side
      const data = el.getContext('2d').getImageData(left, el.height / 2 - 6, side * 0.1, 12).data
      let total = 0
      for (let i = 0; i < data.length; i += 4)
        if (data[i] < 110 && data[i + 1] > 205 && data[i + 2] > 160) total++
      return total
    })
  const update = async (next) => {
    const response = page.waitForResponse(
      async (r) => r.url().includes('/api/snapshot') && r.ok() && (await r.json()).at === epoch + next.at,
    )
    frame = next
    await response
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  }
  const checkRunway = async () => {
    await runway.waitFor()
    const text = await gauges.innerText()
    assert.match(text, /3[,.]20?\s*км|3\s*200\s*м/)
    assert.match(text, /2[,.]56\s*км|2\s*560\s*м/)
  }

  await page.goto('http://127.0.0.1:' + server.address().port + '/')
  await page.locator('#profile').filter({ hasText: 'Авиация' }).waitFor()
  await page.locator('canvas[data-image=ready]').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await checkRunway()
  assert.equal(await deltas.count(), 0)
  assert.doesNotMatch(await gauges.innerText(), /Мало топлива|Шасси|Закрылки/)

  await action('layers')
  const baseline = await count()
  const withRunway = await runwayPixels()
  assert.ok(withRunway > 30, 'The highlighted strip must be drawn')
  assert.equal(await layer('airGround').isChecked(), false)
  await layer('airGround').check()
  assert.equal(await count(), baseline + 1)
  assert.match(await page.locator('#list').innerText(), /Танк/)
  await layer('airGround').uncheck()
  assert.equal(await count(), baseline)
  assert.equal(await layer('airRunways').isChecked(), true)
  await layer('airRunways').uncheck()
  assert.ok((await runwayPixels()) < withRunway / 4, 'The runway should disappear from the map')
  await checkRunway()
  await layer('airRunways').check()
  assert.ok((await runwayPixels()) >= withRunway * 0.9, 'Restoring the layers should restore the map')
  await action('layers')

  await page.locator('[data-page=data]').click()
  const types = page.locator('#airTypes')
  await types.waitFor()
  assert.match(await types.innerText(), /ground_model/)
  assert.match(await types.innerText(), /airfield/)
  await page.locator('#param').fill('aircraft')
  await page.locator('#airTypes').filter({ hasText: 'ground_model' }).waitFor({ state: 'hidden' })
  assert.match(await types.innerText(), /aircraft/)
  await page.locator('#param').fill('')
  await page.locator('[data-page=battle]').click()

  await action('settings')
  await page.locator('[data-config=gauges]').click()
  const runwayInfo = page.locator('#content [data-setting=runwayInfo]')
  await runwayInfo.uncheck()
  await runway.waitFor({ state: 'hidden' })
  assert.ok(
    (await runwayPixels()) >= withRunway * 0.9,
    'Hiding the runway instrument should preserve the strip on the map',
  )
  await runwayInfo.check()
  await action('close')
  await checkRunway()

  // Advance the game's clock, keeping individual sample gaps under three seconds.
  for (const t of [2, 4, 6, 8, 9]) await update(flight(t))
  assert.equal(await deltas.count(), 0)
  const low = flight(10)
  low.state['Mfuel, kg'] = 0.14 * low.state['Mfuel0, kg']
  low.state['gear, %'] = 100
  low.state['flaps, %'] = 25
  await update(low)
  await deltas.nth(1).waitFor()
  const changes = (await deltas.allTextContents()).join(' ')
  const initial = flightDemo(0).state
  assert.ok(changes.includes('+' + (low.state['IAS, km/h'] - initial['IAS, km/h']) + ' км/ч'))
  assert.ok(changes.includes('+' + (low.state['H, m'] - initial['H, m']) + ' м'))
  const alerts = await notes.innerText()
  assert.match(alerts, /Шасси\s*100\s*%/)
  assert.match(alerts, /Закрылки\s*25\s*%/)
  assert.match(alerts, /Мало топлива/)
  await action('settings')
  await page.locator('[data-config=gauges]').click()
  const limit = page.locator('[data-setting=fuelLimit]')
  await limit.press('Home')
  assert.doesNotMatch(await notes.innerText(), /Мало топлива/)
  await limit.press('End')
  assert.match(await notes.innerText(), /Мало топлива/)
  await page.locator('[data-config=map]').click()
  await page.locator('[data-setting=minRunway]').press('End')
  await runway.waitFor({ state: 'hidden' })
  await page.locator('[data-setting=minRunway]').press('Home')
  await action('close')

  await page.setViewportSize({ width: 390, height: 844 })
  await checkRunway()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const strip = await gauges.boundingBox()
  const panel = await page.locator('.selection').boundingBox()
  assert.ok(strip && panel && strip.y + strip.height <= panel.y + 1, 'Mobile instruments overlap the panel')

  await update({ ...flight(11), state: { valid: false }, indicators: { valid: false } })
  await deltas.first().waitFor({ state: 'hidden' })
  assert.doesNotMatch(await gauges.innerText(), /Мало топлива|Шасси|Закрылки/)
  const missing = flight(12)
  missing.objects = missing.objects.filter((p) => p.icon !== 'Player')
  await update(missing)
  await runway.waitFor({ state: 'hidden' })
  assert.equal(await deltas.count(), 0)

  await page.setViewportSize({ width: 1366, height: 800 })
  await update(demo(13))
  await page.locator('#profile').filter({ hasText: 'Танки' }).waitFor()
  await gauges.waitFor({ state: 'hidden' })
  await update(flight(14))
  await checkRunway()
  await update({ ...flight(15), info: { valid: false }, objects: [], state: null, indicators: null })
  await page.locator('#waiting').waitFor()
  await gauges.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log(
    'Air OK: automatic profiles, runway, layers, flight trends, warnings, mobile and missing data',
  )
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
