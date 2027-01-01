import { createServer, get } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { GameView, markerSource } from './capture.mjs'
import { WindowsHud, hudService } from './hud.mjs'
import { existsSync } from 'node:fs'

const HOST = '127.0.0.1'
const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url))
const MIME = new Map(
  Object.entries({
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
  }),
)
const CSP =
  "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:"

// No redirect following, proxy settings, browser cookies or user-supplied upstream URLs.
function readLocal(port, path, limit, timeout) {
  return new Promise((accept, reject) => {
    const request = get(
      {
        host: HOST,
        port,
        path,
        agent: false,
        signal: AbortSignal.timeout(timeout),
      },
      (response) => {
        const chunks = []
        let size = 0
        response.on('error', reject)
        if (response.statusCode !== 200 || Number(response.headers['content-length']) > limit) {
          response.destroy(new Error('Unexpected game response'))
          return
        }
        response.on('data', (chunk) => {
          size += chunk.length
          if (size > limit) response.destroy(new Error('Response too large'))
          else chunks.push(chunk)
        })
        response.on('end', () => accept(Buffer.concat(chunks)))
      },
    )
    request.on('error', reject)
  })
}

function readGame(path) {
  const image = path.startsWith('/map.img?')
  return readLocal(8111, path, image ? 24 * 1024 ** 2 : 2 * 1024 ** 2, image ? 4000 : 800)
}

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const rows = (value) => Array.isArray(value) && value.every(record)
const pair = (value) => Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1])
const channels = {
  info: ['/map_info.json', (data) => record(data) && typeof data.valid === 'boolean', 220],
  objects: ['/map_obj.json', rows, 220],
  state: ['/state', record, 450],
  indicators: ['/indicators', record, 450],
  mission: ['/mission.json', record, 1000],
  hud: [
    '/hudmsg?lastEvt=0&lastDmg=0',
    (data) => record(data) && rows(data.events) && rows(data.damage),
    800,
  ],
  chat: ['/gamechat?lastId=0', rows, 800],
}

function rasterType(data) {
  if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
  if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp'
}

function telemetry(read, clock) {
  const cache = new Map()
  let map

  async function load(name, at) {
    const [path, validate] = channels[name]
    try {
      const text = (await read(path)).toString('utf8').trim()
      // The game can return an empty HTTP 200 instead of JSON in the hangar.
      if (!text && name === 'objects') return { at, value: null, empty: true }
      const value = JSON.parse(text)
      // Some responses may specify the bounds without an explicit validity flag.
      if (
        name === 'info' &&
        record(value) &&
        !('valid' in value) &&
        pair(value.map_min) &&
        pair(value.map_max)
      ) {
        value.valid = value.map_max[0] > value.map_min[0] && value.map_max[1] > value.map_min[1]
      }
      if (validate(value)) return { at, value }
    } catch {
      /* Each missing channel is reported separately. */
    }
    return { at, value: null }
  }

  function sample(name, at, fast = false) {
    const current = cache.get(name)
    const ttl = fast && (name === 'state' || name === 'indicators') ? 140 : channels[name][2]
    if (current && (current.pending || at - current.at < ttl)) return current.promise
    const entry = { pending: true, at }
    entry.promise = load(name, at).finally(() => {
      entry.pending = false
    })
    cache.set(name, entry)
    return entry.promise
  }

  async function snapshot(feed, fast = false) {
    const at = clock()
    const names = Object.keys(channels).filter((name) => feed || (name !== 'hud' && name !== 'chat'))
    const samples = Object.fromEntries(
      await Promise.all(names.map(async (name) => [name, await sample(name, at, fast)])),
    )
    const result = {
      at: samples.objects.at, stateAt: samples.state.at, indicatorsAt: samples.indicators.at,
      hud: null, chat: null, errors: [],
    }
    for (const name of names) {
      const { value, empty } = samples[name]
      result[name] = value
      if (value === null && !(empty && result.info?.valid === false)) result.errors.push(name)
    }
    result.online = !!(result.info || result.objects || result.state || result.indicators || result.mission)
    if (!result.info?.valid || (result.info.map_generation ?? -1) !== map?.gen) map = undefined
    return result
  }

  const matches = (info, gen) => info?.valid && (info.map_generation ?? -1) === gen

  async function loadImage(gen) {
    try {
      const bytes = await read('/map.img?gen=' + gen)
      const type = rasterType(bytes)
      if (!type) return { status: 502 }
      // The game can switch maps while the image is in transit.
      const { value } = await load('info', clock())
      if (!matches(value, gen)) {
        cache.delete('info')
        cache.delete('objects')
        return { status: 409 }
      }
      return { status: 200, type, bytes }
    } catch {
      return { status: 502 }
    }
  }

  async function image(gen) {
    if (!matches((await sample('info', clock())).value, gen)) return { status: 409 }
    if (map?.gen !== gen || clock() >= map.until) {
      map = { gen, until: clock() + 10000, promise: loadImage(gen) }
    }
    const entry = map
    const result = await entry.promise
    if (map !== entry && result.status === 200) return { status: 409 }
    if (map === entry && result.status !== 200) map = undefined
    return result
  }
  return { snapshot, image }
}

async function staticFile(path) {
  const name = path === '/' ? 'index.html' : path.slice(1)
  const type = MIME.get(extname(name))
  if (!type || !name.split('/').every((part) => /^[a-z0-9_-][a-z0-9_.-]*$/i.test(part))) return
  try {
    const root = await realpath(PUBLIC)
    const file = await realpath(resolve(root, name))
    const rel = relative(root, file)
    if (isAbsolute(rel) || rel.startsWith('..')) return
    return { bytes: await readFile(file), type }
  } catch {
    return
  }
}

export function createWarLogicServer({ read = readGame, clock = Date.now, view = null, hud = null } = {}) {
  const game = telemetry(read, clock)
  const augment = markerSource(view)
  const overlay = hudService(
    hud,
    async (enabled, fast) => augment(await game.snapshot(false, fast), enabled, true, false),
    clock,
  )
  const service = createServer(async (req, res) => {
    const send = (status, type = 'text/plain', bytes = '') => {
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer',
      })
      res.end(bytes)
    }
    const json = (data) => send(200, 'application/json; charset=utf-8', JSON.stringify(data))
    const { host, origin, 'sec-fetch-site': site } = req.headers
    const suffix = req.socket.localPort === 80 ? '' : ':' + req.socket.localPort
    const openPage =
      req.headers['sec-fetch-mode'] === 'navigate' &&
      req.headers['sec-fetch-dest'] === 'document' &&
      /^\/(?:index\.html)?(?:\?|$)/.test(req.url)
    if (
      ![HOST + suffix, 'localhost' + suffix].includes(host) ||
      (origin !== undefined && origin !== 'http://' + host) ||
      (!openPage && site !== undefined && !['same-origin', 'none'].includes(site))
    )
      return send(403)
    if (req.method !== 'GET' && req.method !== 'HEAD' && !(req.method === 'POST' && req.url === '/api/hud'))
      return send(405)
    if (!req.url.startsWith('/') || req.url.startsWith('//')) return send(400)
    const [path, query] = req.url.split(/\?(.*)/s)
    try {
      if (req.url === '/api/hud') return await overlay.request(req, res, send, json)
      if (path === '/api/health') return json({ app: 'WarLogic' })
      if (path === '/api/snapshot') {
        const options = new URLSearchParams(query)
        const seen = new Set()
        for (const [key, value] of options) {
          if (
            seen.has(key) ||
            !['feed', 'minimap', 'pings', 'scouts'].includes(key) ||
            !['0', '1'].includes(value)
          )
            return send(400)
          seen.add(key)
        }
        const snapshot = await game.snapshot(options.get('feed') === '1')
        return json(
          await augment(
            snapshot,
            options.get('minimap') !== '0',
            options.get('pings') === '1',
            options.get('scouts') === '1',
          ),
        )
      }
      if (path === '/api/map') {
        if (!/^gen=(-1|\d{1,15})$/.test(query)) return send(400)
        const { status, type, bytes } = await game.image(Number(query.slice(4)))
        return send(status, type, bytes)
      }
      const file = await staticFile(path)
      return file ? send(200, file.type, file.bytes) : send(404)
    } catch {
      return send(500)
    }
  })
  // End long-lived HUD subscriptions before waiting for HTTP shutdown.
  const close = service.close.bind(service)
  service.close = (...args) => {
    overlay.close()
    return close(...args)
  }
  service.once('close', () => {
    overlay.close()
    view?.stop()
  })
  return service
}

function openBrowser(url) {
  const [command, ...args] =
    process.platform === 'win32'
      ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
      : [process.platform === 'darwin' ? 'open' : 'xdg-open']
  const child = spawn(command, [...args, url], { windowsHide: true, detached: true, stdio: 'ignore' })
  child.on('error', () => console.error('Откройте в браузере ' + url))
  child.unref()
}

async function start() {
  const port = Number(process.env.PORT ?? 8123)
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 8111) {
    throw new Error('Выберите PORT от 1 до 65535, кроме игрового порта 8111.')
  }
  const url = 'http://' + HOST + ':' + port + '/'
  const allowCapture = process.platform === 'win32' && process.argv.includes('--minimap')
  const view =
    allowCapture && existsSync(new URL('./native/WarLogicCapture.exe', import.meta.url))
      ? new GameView()
      : null
  const server = createWarLogicServer({ view, hud: new WindowsHud() })
  if (view) console.log('При отсутствии координат включено локальное чтение мини-карты окна War Thunder.')
  else if (allowCapture) console.log('Модуль мини-карты не собран. Используется только localhost:8111.')
  try {
    await new Promise((accept, reject) => {
      server.once('error', reject)
      server.listen(port, HOST, accept)
    })
    console.log('WarLogic   ' + url + '\nДля остановки нажмите Ctrl+C.')
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    const health = await readLocal(port, '/api/health', 1024, 800).catch(() => null)
    if (health?.toString() !== '{"app":"WarLogic"}')
      throw new Error('Порт ' + port + ' занят. Укажите другой PORT.')
    console.log('WarLogic уже запущен   ' + url)
  }
  if (process.argv.includes('--open')) openBrowser(url)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
