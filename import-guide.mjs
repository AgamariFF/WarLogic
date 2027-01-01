// Optional, one-shot import. Nothing in this module runs on server startup.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const revision = 'b6886becbcb1c20625648626359c1fbb602f0989'
const upstream = 'https://raw.githubusercontent.com/majorlier/nuclear-thunder-interactive-map/' + revision
const cache = fileURLToPath(new URL('./public/local/escalation.json', import.meta.url))
const sources = [
  ['archipelago', 'map_data.json', '21f0ee889dbcb1b5c5979a4f481d0b311f2c3dff65fc7347dc93b8f8c2cfefa7'],
  ['city', 'map_data_city.json', 'e64b0889d6dfaae7d953c311ab237798aad995e895d41ca329524685c2a28f2a'],
  [
    'kamchatka',
    'map_data_kamchatka.json',
    '1bca377cd1607a6e527f041527316cfeca026cc9f40495bee8f66d5b935be501',
  ],
  [
    'northern_islands',
    'map_data_northern_islands.json',
    '534bccbf18a4c3b5b0415451cccd82ec4e4c55a1eb734d43044c6ceb2b238dcc',
  ],
]
const categories = new Map([
  ['airfield', 'field'],
  ['fuel_factory', 'fuel'],
  ['ammo_factory', 'supply'],
  ['assembly_area', 'assembly'],
  ['strongpoint', 'post'],
])
const kinds = new Set([...categories.values(), 'site'])
const sourceLimit = 4 * 1024 * 1024
const cacheLimit = 1024 * 1024
const teamOK = (team) => team === 1 || team === 2
const position = (v) => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[2])
const keys = (v, allowed) =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => allowed.includes(k))

class GuideError extends Error {}

export function guidePoints(rows) {
  if (!Array.isArray(rows)) throw new GuideError('Ожидался список объектов карты.')
  const points = []
  for (const row of rows) {
    if (row?.source_group !== 'objectGroups' || row.runtime_position_kind !== 'fixed') continue
    if (row.route != null && !(Array.isArray(row.route) && row.route.length === 0)) continue
    if (!teamOK(row.team) || !position(row.world_pos)) continue
    const point = {
      team: row.team,
      kind: categories.get(row.category) ?? 'site',
      x: row.world_pos[0],
      z: row.world_pos[2],
    }
    const strip = row.runways?.[0]
    if (position(strip?.start) && position(strip?.end)) {
      point.strip = [strip.start[0], strip.start[2], strip.end[0], strip.end[2]]
    }
    points.push(point)
  }
  return points
}

function validPoint(p) {
  return (
    keys(p, ['team', 'kind', 'x', 'z', 'strip']) &&
    teamOK(p.team) &&
    kinds.has(p.kind) &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.z) &&
    (!Object.hasOwn(p, 'strip') ||
      (Array.isArray(p.strip) && p.strip.length === 4 && p.strip.every(Number.isFinite)))
  )
}

export function validGuide(value) {
  if (!keys(value, ['version', 'revision', 'maps']) || value.version !== 1 || value.revision !== revision) {
    return false
  }
  const missing = new Set(sources.map(([id]) => id))
  return (
    Array.isArray(value.maps) &&
    value.maps.length === missing.size &&
    value.maps.every(
      (map) =>
        keys(map, ['id', 'points']) &&
        missing.delete(map.id) &&
        Array.isArray(map.points) &&
        map.points.length > 0 &&
        map.points.every(validPoint),
    ) &&
    !missing.size
  )
}

async function collect(stream, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.byteLength
    if (size > limit) throw new GuideError('Размер данных превышает допустимый предел.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function localFile(file, limit) {
  const metadata = await stat(file)
  if (!metadata.isFile() || metadata.size > limit) throw new GuideError('Неверный тип или размер файла.')
  return collect(createReadStream(file, { end: limit }), limit)
}

async function download(name, hash, signal, request) {
  const response = await request(upstream + '/' + name, {
    signal,
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (response.status !== 200 || !response.body) throw new GuideError('Источник недоступен.')
  const data = await collect(response.body, sourceLimit)
  if (createHash('sha256').update(data).digest('hex') !== hash) {
    throw new GuideError('Контрольная сумма загруженной карты не совпала.')
  }
  return data
}

async function save(guide) {
  if (!validGuide(guide)) throw new GuideError('Получен неполный справочник.')
  const data = Buffer.from(JSON.stringify(guide))
  if (data.length > cacheLimit) throw new GuideError('Справочник слишком большой.')
  await mkdir(dirname(cache), { recursive: true })
  const temporary = cache + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, data, { flag: 'wx', flush: true })
    await rename(temporary, cache)
  } catch {
    await unlink(temporary).catch(() => {})
    throw new GuideError('Не удалось сохранить локальный справочник.')
  }
}

export async function importGuide(args, request = fetch) {
  const [mode, folder] = args
  const local = mode === '--from-dir' && args.length === 2 && folder && !folder.startsWith('--')
  if (!local && !(args.length === 1 && ['--download', '--ensure'].includes(mode))) {
    throw new GuideError('Запуск: node import-guide.mjs --from-dir ПАПКА | --download | --ensure')
  }
  if (mode === '--ensure') {
    try {
      if (validGuide(JSON.parse(await localFile(cache, cacheLimit)))) return 'Локальный справочник готов.'
    } catch {
      // A missing or damaged cache can be replaced only after all four maps validate.
    }
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
  try {
    const maps = await Promise.all(
      sources.map(async ([id, name, hash]) => {
        const data = local
          ? await localFile(resolve(folder, name), sourceLimit)
          : await download(name, hash, signal, request)
        const points = guidePoints(JSON.parse(data))
        if (!points.length) throw new GuideError('В файле ' + name + ' нет подходящих объектов.')
        return { id, points }
      }),
    )
    await save({ version: 1, revision, maps })
    return 'Локальный справочник обновлён. Карт — ' + maps.length + '.'
  } catch (error) {
    controller.abort()
    if (error instanceof GuideError) throw error
    if (error?.name === 'TimeoutError') throw new GuideError('Превышено время ожидания загрузки.')
    throw new GuideError(
      local ? 'Проверьте наличие и формат четырёх файлов карты.' : 'Не удалось загрузить карты с GitHub.',
    )
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(await importGuide(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof GuideError ? error.message : 'Не удалось подготовить справочник.')
    if (process.argv[2] === '--ensure') console.error('WarLogic продолжит запуск без нового справочника.')
    process.exitCode = 1
  }
}
