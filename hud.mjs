import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dimensions, isPing, isVisibleMarker } from './public/logic.js'
import { hudDistance } from './public/hud-distance.js'
import { manualUnit, radioHeight, validAircraft } from './public/radio-height.js'
import { flightCatalog, flightLimits } from './flight-limits.mjs'

const exe = fileURLToPath(new URL('./native/WarLogicHUD.exe', import.meta.url))
const exact = (v, keys) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k))
const range = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
const position = ['x', 'y', 'scale', 'opacity']
const layout = (p) =>
  range(p.x, 0, 100) && range(p.y, 0, 100) && range(p.scale, 60, 200) && range(p.opacity, 30, 100)

export function hudLine(p) {
  if (p?.action === 'hide' && exact(p, ['action'])) return 'hide'
  const preview = p?.action === 'preview'
  if (preview && p.sample === 'limits' && exact(p, ['action', ...position, 'sample', 'gear', 'height']) &&
      layout(p) && typeof p.gear === 'boolean' && typeof p.height === 'boolean') {
    return ['testflight', ...position.map((k) => p[k]), 0, 0, p.height ? 37 : 0, 0,
      p.gear ? 1 : 2, 2, 18].join(' ')
  }
  if (preview && exact(p, ['action', ...position, 'sample']) && layout(p)) {
    const args = position.map((k) => p[k])
    if (p.sample === 'agl') return ['testagl', 82, 1, ...args].join(' ')
    if (p.sample === 'both') return ['testboth', 455, 1, ...args, 82, 1].join(' ')
    if (p.sample === 'low') return ['testagl', 36, 0, ...args].join(' ')
    if (p.sample === 'lowBoth') return ['testboth', 455, 1, ...args, 36, 0].join(' ')
    return null
  }
  if (!preview && p?.action !== 'show') return null
  if (!exact(p, ['action', ...position, ...(preview ? [] : ['meters', 'approx'])]) || !layout(p))
    return null
  if (!preview && (!range(p.meters, 0, 9999999) || typeof p.approx !== 'boolean')) return null
  return [
    p.action,
    preview ? 455 : p.meters,
    preview ? 1 : Number(p.approx),
    p.x,
    p.y,
    p.scale,
    p.opacity,
  ].join(' ')
}

export function liveLine(placement, ping, agl, warning) {
  if (!exact(placement, position) || !layout(placement)) return 'hide'
  const signal = ping && hudLine({ action: 'show', ...placement, ...ping })
  const heightOK = agl?.status === 'altitude' && range(agl.meters, 0, 9999) && typeof agl.approx === 'boolean'
  if (warning && range(warning.kind, 1, 4) && range(warning.level, 1, 2) &&
      range(warning.delta, warning.level === 2 ? 0 : 1, 9999)) {
    return ['flight', ...position.map((k) => placement[k]),
      signal ? ping.meters + 1 : 0, signal ? Number(ping.approx) : 0,
      heightOK ? agl.meters + 1 : 0, heightOK ? Number(agl.approx) : 0,
      warning.kind, warning.level, warning.delta].join(' ')
  }
  if (!heightOK) return signal || 'hide'
  const height = [agl.meters, Number(agl.approx)]
  return signal
    ? ['both', ...signal.split(' ').slice(1), ...height].join(' ')
    : ['agl', ...height, ...position.map((k) => placement[k])].join(' ')
}

const validRadioConfig = (p) =>
  exact(p, ['aircraft', 'unit']) &&
  ((p.aircraft === '' && p.unit === 'auto') || (validAircraft(p.aircraft) && manualUnit(p.unit)))

const validLimits = (p) => exact(p, ['gear', 'speed', 'margin']) &&
  typeof p.gear === 'boolean' && typeof p.speed === 'boolean' && (p.gear || p.speed) &&
  range(p.margin, 0, 15)

export function distanceFromSnapshot(snapshot, now = Date.now()) {
  if (!snapshot?.online || !Array.isArray(snapshot.objects)) return null
  const d = dimensions(snapshot.info)
  const me = snapshot.objects.find((p) => p?.icon === 'Player' && isVisibleMarker(p))
  const visible = snapshot.objects.filter(isPing).map((p) => ({ ...p, kind: 'ping' }))
  return hudDistance({ d, me, visible, estimated: snapshot.source === 'minimap' }, snapshot.at, now)
}

export class WindowsHud {
  get available() {
    return process.platform === 'win32' && existsSync(exe)
  }
  child = null
  retryAt = 0
  write(line) {
    if (!this.available) return false
    if (!this.child) {
      if (line === 'hide') return true
      if (Date.now() < this.retryAt) return false
      const child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
      this.child = child
      const gone = () => {
        if (this.child === child) {
          this.child = null
          this.retryAt = Date.now() + 3000
        }
      }
      child.on('error', gone)
      child.on('exit', gone)
      child.stdin.on('error', gone)
    }
    if (this.child.stdin.destroyed || this.child.stdin.writableLength > 2048) return false
    this.child.stdin.write(line + '\n')
    if (line !== 'hide') {
      clearTimeout(this.idle)
      this.idle = setTimeout(() => this.close(), 5500)
      this.idle.unref()
    }
    return true
  }
  close() {
    clearTimeout(this.idle)
    const child = this.child
    this.child = null
    if (child) {
      child.stdin.end()
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill()
      }, 1000)
      timer.unref()
    }
  }
}

// A live HTTP connection scopes the background work to open WarLogic tabs.
// Poll on the server so Chromium's background timer throttling cannot leave
// the HUD showing an old reading or miss a short-lived ping.
export function hudService(driver, snapshot, clock = Date.now, catalog = flightCatalog()) {
  const clients = new Map()
  let timer,
    running = false,
    previewUntil = 0,
    previewTimer
  const available = () => Boolean(driver?.available)
  function hide() {
    if (clock() >= previewUntil) driver?.write('hide')
  }
  function current() {
    return [...clients.values()].at(-1)
  }
  function schedule(ms = 0) {
    clearTimeout(timer)
    if (!running && clients.size) {
      timer = setTimeout(tick, ms)
      timer.unref()
    }
  }
  async function tick() {
    const client = current()
    if (!client || running) return
    running = true
    let next = 260
    try {
      const fast = Boolean(client.radio || client.limits)
      const frame = await snapshot(client.minimap, fast)
      if (client !== current()) {
        next = 0
        return
      }
      if (!frame?.info?.valid) next = 950
      else if (fast) next = 155
      const now = clock()
      const reading = client.ping && distanceFromSnapshot(frame, now)
      const agl = client.radio && radioHeight(frame, client.radio, now, client.scaleCache)
      const flight = client.limits && flightLimits(frame, client.limits, catalog, now, client.memory)
      if (clock() >= previewUntil) {
        const command = liveLine(client.layout, reading, agl, flight?.warning)
        const ok = driver.write(command)
        client.notify(!ok ? 'error' : reading ? 'active' : 'waiting', agl || null, flight || undefined)
      }
    } catch {
      if (client === current()) {
        hide()
        client.notify('error')
      }
      next = 950
    } finally {
      running = false
      schedule(next)
    }
  }
  function release(res) {
    const wasCurrent = clients.get(res) === current()
    if (!clients.delete(res) || !wasCurrent) return
    hide()
    schedule()
  }
  async function request(req, res, send, json) {
    if (req.method === 'GET') return json({ available: available() })
    if (req.method !== 'POST') return send(405)
    if (
      req.headers.origin !== 'http://' + req.headers.host ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    )
      return send(403)
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return send(415)
    const length = Number(req.headers['content-length'])
    if (!Number.isInteger(length) || length < 2 || length > 512) return send(413)
    let input
    try {
      let str = ''
      req.setEncoding('utf8')
      for await (const chunk of req) str += chunk
      input = JSON.parse(str)
    } catch {
      return send(400)
    }
    if (input?.action === 'preview') {
      const line = hudLine(input)
      if (!line) return send(400)
      if (!available() || !driver.write(line)) return send(503)
      previewUntil = clock() + 3000
      clearTimeout(previewTimer)
      previewTimer = setTimeout(() => {
        if (!clients.size) driver.close()
        else schedule()
      }, 3050)
      previewTimer.unref()
      return json({ ok: true })
    }
    // The only visible sample permitted from HTTP is the built-in preview.
    // Live distances are computed from local telemetry, never supplied by a page.
    const base = ['action', ...position, 'minimap']
    const withRadio = validRadioConfig(input?.radio)
    const withLimits = validLimits(input?.limits)
    const air = (withRadio || withLimits) &&
      exact(input, [...base, 'ping', ...(withRadio ? ['radio'] : []), ...(withLimits ? ['limits'] : [])]) &&
      typeof input.ping === 'boolean' && input.minimap === false
    if (
      !(exact(input, base) || air) ||
      input.action !== 'subscribe' ||
      !layout(input) ||
      typeof input.minimap !== 'boolean'
    )
      return send(400)
    if (!available()) return send(503)
    if (clients.size >= 8) return send(429)
    if (res.destroyed) return
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    })
    let last = '',
      sent = 0
    const client = {
      minimap: input.minimap,
      ping: !air || input.ping,
      radio: withRadio && input.radio,
      limits: withLimits && input.limits,
      memory: {},
      scaleCache: {},
      layout: Object.fromEntries(position.map((k) => [k, input[k]])),
      notify(state, agl, flight) {
        if (res.destroyed || res.writableEnded) return
        const message = JSON.stringify({ state, radio: agl?.status, unit: agl?.unit, flight })
        if (message !== last || clock() - sent >= 4000) {
          if (res.writableLength > 1024) {
            res.destroy()
            return
          }
          res.write(message + '\n')
          last = message
          sent = clock()
        }
      },
    }
    current()?.notify('standby')
    clients.set(res, client)
    res.on('close', () => release(res))
    client.notify('waiting')
    schedule()
  }
  function close() {
    clearTimeout(timer)
    clearTimeout(previewTimer)
    const responses = [...clients.keys()]
    clients.clear()
    for (const res of responses) res.end()
    driver?.close()
  }
  return { request, close }
}
