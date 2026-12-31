import { createRequire } from 'node:module'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createWarLogicServer } from '../server.mjs'
const { chromium } = createRequire(import.meta.url)('playwright-core')
import assert from 'node:assert/strict'
import { demo } from '../public/demo.js'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const server = createWarLogicServer({
  read: async () => {
    throw new Error('Tests may not read the running game')
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
const errors = []
p.setDefaultTimeout(4500)
p.on('pageerror', (err) => {
  errors.push(err.message)
  console.error(err)
})
const s = (selector) => p.locator(selector),
  click = (selector) => s(selector).first().click(),
  txt = (selector) => s(selector).first().innerText()
const act = (name) => click('[data-action=' + name + ']')
const key = (k) => p.keyboard.press(k)
const mark = (x, y) => p.mouse.click(x, y)
const wait = (t) => p.waitForTimeout(t)
const game = demo(0)
let feedReads = 0,
  current = {
    ...game,
    objects: null,
    info: { ...game.info, map_generation: 5 },
    hud: { damage: [], events: [{ id: 7, msg: 'STALE' }] },
    chat: [],
  }
await p.route('**/api/snapshot*', async (r) => {
  const feed = r.request().url().includes('feed=1')
  if (feed) feedReads++
  await r.fulfill({
    json: { ...current, at: Date.now(), hud: feed ? current.hud : null, chat: feed ? current.chat : null },
  })
})
await p.route('**/api/map*', (r) =>
  r.fulfill({
    path: fileURLToPath(new URL('../public/terrain.webp', import.meta.url)),
    contentType: 'image/webp',
  }),
)
try {
  await p.goto('http://127.0.0.1:' + server.address().port + '/')
  await s('canvas[data-image=ready]').waitFor()
  await wait(250)
  await mark(400, 470)
  await mark(500, 470)
  assert.equal(await txt('.measurement strong'), '281 м')
  await key('e')
  await mark(440, 470)
  await key('e')
  await mark(550, 360)
  await key('n')
  assert.equal(await txt('.measurement strong'), '112 м')
  await key('ArrowRight')
  assert.equal(await txt('.measurement strong'), '522 м')
  await act('previous')
  assert.equal(await txt('.measurement strong'), '112 м')
  await act('move')
  await mark(600, 470)
  assert.equal(await txt('.measurement strong'), '562 м')
  await act('rename')
  await s('#pinName').fill('<img src=x onerror=alert()>')
  await key('Enter')
  assert.equal(await s('#selected img').count(), 0)
  await act('delete')
  await key('g')
  await s('#sectorInput').fill('x55')
  assert.equal(await s('[data-action=gridPin]').isDisabled(), true)
  await s('#sectorInput').fill('D5')
  await click('[data-cell="9"]')
  assert.equal(await s('[data-cell="9"]').getAttribute('aria-pressed'), 'true')
  await act('gridEnemy')
  assert.match(await txt('#selected'), /D5/)
  const info = current.info
  current.info = null
  await s('#waiting').waitFor()
  current.info = info
  await s('.measurement').waitFor()
  assert.match(await txt('#selected'), /D5/)
  await key('r')
  await mark(300, 360)
  await mark(400, 360)
  await mark(400, 460)
  assert.match(await txt('#hint'), /562 м/)
  await key('Backspace')
  assert.match(await txt('#hint'), /281 м/)
  await key('Escape')
  console.log('Manual positions, enemies, area, names and route OK')
  await act('layers')
  await click('[data-setting=rings]')
  await act('layers')
  await act('settings')
  await click('[data-setting=meCard]')
  assert.equal(await s('#selfInfo').isVisible(), false)
  await click('[data-config=view]')
  await click('[data-setting=auto]')
  await act('close')
  await act('help')
  await key('Escape')
  await act('in')
  await act('fit')
  await act('center')
  await click('[data-page=journal]')
  assert.equal(feedReads, 0)
  await act('enable')
  await wait(600)
  assert.ok(feedReads > 0)
  assert.doesNotMatch(await txt('#messages'), /STALE/)
  current.hud.events.push({ id: 8, msg: '<color=green>TEST EVENT</color>', time: 80 })
  await wait(550)
  assert.match(await txt('#messages'), /TEST EVENT/)
  await act('disable')
  await wait(350)
  assert.doesNotMatch(await txt('#messages'), /TEST EVENT/)
  await click('[data-page=data]')
  await s('#param').fill('grid')
  assert.match(await txt('#channels'), /grid_steps/)
  await s('#param').fill('')
  console.log('Layers, settings, help, feed opt-in and telemetry OK')
  await click('[data-page=battle]')
  current.objects = game.objects
  await wait(550)
  assert.doesNotMatch(await txt('#selfInfo'), /вручную/)
  current.info.map_generation = 6
  await wait(550)
  assert.equal(await txt('#count'), '15')
  await key('n')
  const d1 = await txt('.measurement strong')
  current.objects[1].x -= 0.003
  await wait(400)
  assert.notEqual(await txt('.measurement strong'), d1)
  current.objects.splice(1, 1)
  await wait(350)
  assert.equal(await s('.measurement').count(), 0)
  current.info.valid = false
  await wait(450)
  assert.equal(await s('#waiting').isVisible(), true)
  await act('demo')
  await s('#list .entry').first().waitFor()
  await click('#list .entry:nth-child(3)')
  assert.equal(await txt('.identity h3'), 'Тяжёлый танк')
  await key('h')
  assert.equal(await s('#compactTarget').isVisible(), true)
  await key('h')
  await act('pause')
  let paused = await txt('#selected')
  await wait(420)
  assert.equal(await txt('#selected'), paused)
  await act('source')
  await key('Escape')
  await act('pause')
  console.log('Live transition, auto measurement, target loss, generation change, demo pause OK')
  await act('profile')
  await click('[data-profile=air]')
  assert.equal(await s('#selfInfo').isVisible(), true)
  assert.match(await txt('#instruments'), /IAS/)
  await key('n')
  assert.match(await txt('#selected'), /Истребитель|Бомбардировщик/)
  await click('[data-page=data]')
  assert.match(await txt('#flightStats'), /Обороты/)
  await click('[data-page=battle]')
  await act('profile')
  await click('[data-profile=ground]')
  assert.equal(await s('#selfInfo').isVisible(), false)
  await act('settings')
  await click('[data-preset=default]')
  await act('close')
  assert.equal(await s('#selfInfo').isVisible(), true)
  await act('settings')
  await click('[data-config=panels]')
  await click('[data-setting=meCard]')
  await act('close')
  await p.reload()
  await s('#mode.demo').waitFor()
  assert.equal(await s('#selfInfo').isVisible(), false)
  await act('settings')
  await click('[data-preset=default]')
  await act('close')
  console.log('Aircraft, profile settings and reset OK')
  for (const w of [320, 360, 375, 390, 428, 600, 760, 768, 820, 900, 930, 1024, 1200, 1366, 1440, 1920]) {
    await p.setViewportSize({ width: w, height: w < 768 ? 720 : 800 })
    await wait(80)
    const over = await p.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'header,main,.selection,.contacts,#selfInfo,.maptools,.entry,#quick,#bottom',
        ),
      )
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className || el.id || el.tagName),
    )
    assert.deepEqual(over, [], 'Horizontal overflow at ' + w + 'px on ' + over.join(', '))
  }
  assert.deepEqual(errors, [])
  console.log('Browser checks complete')
} finally {
  server.close()
  await browser.close()
}
