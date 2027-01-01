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
  pingReads = false,
  scoutReads = false,
  disabled = false,
  current = {
    ...game,
    source: '8111',
    minimapStatus: 'pings',
    objects: null,
    info: { ...game.info, map_generation: 5 },
    hud: { damage: [], events: [{ id: 7, msg: 'STALE' }] },
    chat: [],
  }
await p.route('**/api/snapshot*', async (r) => {
  const feed = r.request().url().includes('feed=1')
  if (feed) feedReads++
  disabled = r.request().url().includes('minimap=0')
  pingReads = r.request().url().includes('pings=1')
  scoutReads = r.request().url().includes('scouts=1')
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
  assert.equal(await s('[data-tool]').count(), 0)
  assert.equal(await s('.measurement').count(), 0)
  await mark(400, 470)
  await mark(500, 470)
  assert.equal(await s('.measurement').count(), 0)
  assert.equal(await txt('#count'), '0')
  current.objects = structuredClone(game.objects)
  await s('.measurement').waitFor()
  assert.match(await txt('.measurement strong'), /858/)
  assert.equal(await txt('#targetTitle'), 'Автовыбор')
  assert.equal(await s('#objectivesBar button').count(), 3)
  await click('#list .entry:nth-child(3)')
  assert.equal(await txt('#targetTitle'), 'Цель закреплена')
  assert.equal(await txt('.identity h3'), 'Тяжёлый танк')
  const locked = await txt('.measurement strong')
  const pingRow = '#objectivesBar button[data-kind=ping]'
  assert.equal(pingReads, true)
  current.objects.push({ type: 'map_ping', icon: 'map_ping', x: 0.38, y: 0.523, estimated: true })
  await s(pingRow).waitFor()
  assert.match(await txt(pingRow), /≈\s*280\s*м/)
  assert.deepEqual(await s('#objectivesBar i').allTextContents(), ['!', 'A', 'B', 'C'])
  assert.equal(await txt('#targetTitle'), 'Цель закреплена')
  assert.equal(await txt('.measurement strong'), locked)
  await act('layers')
  await click('[data-setting=pingRange]')
  assert.equal(await s(pingRow).count(), 0)
  assert.equal(await txt('#count'), '16')
  await click('[data-setting=pingRange]')
  await click('[data-setting=ping]')
  await wait(330)
  assert.equal(pingReads, false)
  assert.equal(await txt('#count'), '15')
  await click('[data-setting=ping]')
  await act('layers')
  current.objects.pop()
  await wait(410)
  assert.equal(await s(pingRow).count(), 0)
  assert.equal(await txt('#targetTitle'), 'Цель закреплена')
  assert.equal(await txt('.measurement strong'), locked)
  assert.equal(pingReads, true)
  console.log('Ping range, concurrent native tracks, independent visibility and disappearance OK')
  current.objects[2].x += 0.005
  await wait(480)
  assert.notEqual(await txt('.measurement strong'), locked)
  current.objects.splice(2, 1)
  await wait(450)
  assert.equal(await txt('#targetTitle'), 'Автовыбор')
  assert.match(await txt('.measurement strong'), /858/)
  await click('#objectivesBar button')
  assert.equal(await txt('#targetTitle'), 'Цель закреплена')
  await act('auto')
  assert.equal(await txt('#targetTitle'), 'Автовыбор')
  current.minimapStatus = 'scouts'
  const flashing = {
    type: 'tank',
    icon: 'Tank',
    color: 'red',
    blink: true,
    estimated: true,
    x: 0.36,
    y: 0.52,
  }
  current.objects.push(flashing)
  current.objects.find((o) => o.label === 'B').blink = 1
  await s('#selected .scout').waitFor()
  assert.equal(scoutReads, true)
  assert.match(await txt('#modeName'), /8111/)
  await click('#list .entry:has(.scout)')
  current.objects.pop()
  await s('#selected .lastSeen').waitFor({ timeout: 900 })
  assert.match(await txt('#selected'), /Последняя отметка/)
  assert.doesNotMatch(await txt('#selected'), /Скорость цели/)
  assert.equal(await s('#selected .spark').count(), 0)
  assert.equal(await txt('#targetTitle'), 'Цель закреплена')
  current.objects.push({ ...flashing, x: 0.361 })
  await s('#selected .scout:not(.lastSeen)').waitFor()
  assert.equal(await txt('#targetTitle'), 'Цель закреплена')
  await act('layers')
  await click('[data-setting=scouts]')
  await wait(350)
  assert.equal(scoutReads, false)
  assert.equal(await s('#list .scout').count(), 0)
  assert.equal(await s('#objectivesBar button').count(), 3)
  assert.equal(await txt('#targetTitle'), 'Автовыбор')
  await click('[data-setting=scouts]')
  await act('layers')
  await s('#selected .scout').waitFor()
  current.objects.pop()
  await s('#list .scout').waitFor({ state: 'detached', timeout: 2400 })
  assert.equal(scoutReads, true)
  console.log('Realistic battle icon, flash gap, lock, expiry and independent layer OK')
  current.objects = null
  await wait(450)
  assert.equal(await s('.measurement').count(), 0)
  current.objects = structuredClone(game.objects)
  current.source = 'minimap'
  current.minimapStatus = 'active'
  delete current.objects[0].dx
  delete current.objects[0].dy
  current.objects.push(...current.objects.splice(-3).reverse())
  current.objects.push({ icon: 'respawn_base_tank', color: 'red', x: 0.38, y: 0.63 })
  await s('.measurement').waitFor()
  assert.match(await txt('#modeName'), /Мини-карта/)
  assert.match(await txt('#selected'), /≈/)
  assert.match(await txt('#selected'), /858/)
  assert.doesNotMatch(await txt('#selfInfo'), /Курс/)
  assert.deepEqual(await s('#objectivesBar i').allTextContents(), ['A', 'B', 'C'])
  await p.mouse.move(400, 470)
  await mark(400, 470)
  assert.equal(await txt('#targetTitle'), 'Автовыбор')
  assert.equal(await txt('#count'), '16')
  for (const w of [320, 375, 390, 760, 768, 900, 930, 1024, 1366, 1920]) {
    await p.setViewportSize({ width: w, height: 820 })
    await wait(60)
    const wide = await p.evaluate(() =>
      Array.from(document.querySelectorAll('header,.selection,#selfInfo,.measurement,main,.entry'))
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.id || e.className || e.tagName, e.scrollWidth, e.clientWidth]),
    )
    assert.deepEqual(wide, [], 'Minimap overflow at ' + w + ': ' + JSON.stringify(wide))
  }
  await p.setViewportSize({ width: 1366, height: 768 })
  console.log('Zero clicks on auto, one-click lock, POIs, loss and automatic fallback OK')
  await act('layers')
  await click('[data-setting=objectiveBases]')
  assert.equal(await s('#objectivesBar button').count(), 4)
  await click('[data-setting=objectiveBases]')
  assert.equal(await s('#objectivesBar button').count(), 3)
  await click('[data-setting=cursor]')
  assert.equal(await s('[data-setting=cursor]').isChecked(), false)
  await click('[data-setting=cursor]')
  await click('[data-setting=rings]')
  await act('layers')
  await act('settings')
  await click('[data-global=minimap]')
  await wait(300)
  assert.equal(disabled, true)
  assert.equal(pingReads, false)
  await click('[data-global=minimap]')
  await wait(300)
  assert.equal(disabled, false)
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
  current.source = '8111'
  current.minimapStatus = 'unused'
  current.objects = structuredClone(game.objects)
  current.info.map_generation = 6
  await wait(550)
  assert.equal(await txt('#count'), '15')
  const d1 = await txt('.measurement strong')
  current.objects[1].x -= 0.003
  await wait(400)
  assert.notEqual(await txt('.measurement strong'), d1)
  current.objects.splice(1, 1)
  await wait(450)
  assert.equal(await s('.measurement').count(), 1)
  assert.doesNotMatch(await txt('.measurement strong'), /858/)
  current.objects = current.objects.filter((obj) => obj.icon !== 'Player')
  await wait(450)
  assert.equal(await s('.measurement').count(), 0)
  current.info.valid = false
  await wait(450)
  assert.equal(await s('#waiting').isVisible(), true)
  await click('#waiting [data-action=demo]')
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
  await s('#waiting').waitFor()
  assert.equal(await s('#mode.demo').count(), 0)
  await click('#waiting [data-action=demo]')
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
