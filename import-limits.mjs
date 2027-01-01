// Optional, one-shot import of game instrument limits. No live telemetry is read.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const revision = '2.63.0.54'
const commit = '1ba66ed25cd4ba4074c5ebb24d069ebee96ed118'
const upstream =
  'https://raw.githubusercontent.com/SpaceCapo/warthunder-byo-fm/' + commit + '/' + revision + '/fm/'
const sources = [
  ['fm_data_db.csv', '55c8f74dd746dac0b88c3dbc5e2a8eac33c24e051b3ce7161ed13be689a15be6'],
  ['fm_names_db.csv', '3b080344a95244cec10847afe4ffa67fd6811400c029033524870b04d2fb4a29'],
]
const cache = fileURLToPath(new URL('./public/local/flight-limits.json', import.meta.url))
const maxBytes = 1024 * 1024
const maxRows = 10000
const fixedWing = new Set(['fighter', 'strike', 'bomber'])
const identifier = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,95}$/.test(s) && s !== 'constructor'
const aircraft = (s) => identifier(s) && !/^(?:uav_|ucav_|zeppelin$|fau-1$)/.test(s)
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max

class LimitsError extends Error {}

function validScale(value, min, max) {
  if (!Array.isArray(value)) return between(value, min, max)
  return (
    value.length >= 2 &&
    value.length <= 16 &&
    value[0]?.[0] === 0 &&
    value.at(-1)?.[0] === 1 &&
    value.every(
      (point, i) =>
        Array.isArray(point) &&
        point.length === 2 &&
        between(point[0], 0, 1) &&
        between(point[1], min, max) &&
        (!i || (point[0] > value[i - 1][0] && point[1] >= value[i - 1][1])),
    )
  )
}

function validProfile(profile) {
  if (!object(profile) || Object.keys(profile).length !== 3) return false
  const { gear, ias, mach } = profile
  if (!(gear === null || between(gear, 50, 1200))) return false
  if (!validScale(ias, 80, 3500) || !validScale(mach, 0.1, 5)) return false
  if (!Array.isArray(ias)) return !Array.isArray(mach)
  return Array.isArray(mach) && mach.length === ias.length && ias.every(([x], i) => x === mach[i][0])
}

export function validLimits(value) {
  if (!object(value) || Object.keys(value).length !== 3 || value.version !== 1 || value.revision !== revision)
    return false
  if (!object(value.profiles)) return false
  const ids = Object.keys(value.profiles)
  return (
    ids.length > 0 &&
    ids.length <= maxRows &&
    ids.every((id) => aircraft(id) && validProfile(value.profiles[id]))
  )
}

// These tables have unquoted, semicolon-separated fields. Commas within
// CritAirSpd and CritAirSpdMach separate alternating sweep and limit values.
function table(csv, required) {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  const header = lines.shift().split(';')
  if (
    !lines.length ||
    lines.length > maxRows ||
    new Set(header).size !== header.length ||
    required.some((name) => !header.includes(name))
  ) {
    throw new LimitsError('Не удалось прочитать заголовок или строки таблицы.')
  }
  const rows = new Map()
  for (const line of lines) {
    const cells = line.split(';')
    const get = (column) => cells[header.indexOf(column)]
    const id = get('Name')
    if (cells.length !== header.length || !identifier(id) || rows.has(id))
      throw new LimitsError('В таблице есть неполная строка или повторяющийся идентификатор.')
    rows.set(id, get)
  }
  return rows
}

const decimal = (s) => (/^\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN)

function scale(s) {
  if (!s.includes(',')) return decimal(s)
  const fields = s.split(',')
  if (fields.length % 2 || fields.length > 32) return null
  const pairs = []
  for (let i = 0; i < fields.length; i += 2) pairs.push([decimal(fields[i]), decimal(fields[i + 1])])
  return pairs
}

export function limitsFromCsv(catalog, names) {
  const data = table(catalog, ['Name', 'CritAirSpd', 'CritAirSpdMach', 'CritGearSpd'])
  const aliases = table(names, ['Name', 'FmName', 'Type'])
  const excluded = new Set()
  const typed = new Set()
  for (const get of aliases.values()) {
    const model = get('FmName')
    if (!identifier(model)) throw new LimitsError('Неизвестный формат идентификатора модели.')
    if (fixedWing.has(get('Type'))) typed.add(model)
    else excluded.add(model)
  }

  const models = new Map()
  for (const [id, get] of data) {
    if (!aircraft(id) || excluded.has(id)) continue
    // The names table is partial. Unclassified rotorcraft in this revision
    // lack a flap column value. Omit ambiguous entries rather than guessing by name.
    if (!typed.has(id) && get('CritFlapsSpd') === '') continue
    const gear = get('CritGearSpd') === '' ? 0 : decimal(get('CritGearSpd'))
    const profile = {
      gear: gear === 0 ? null : gear,
      ias: scale(get('CritAirSpd')),
      mach: scale(get('CritAirSpdMach')),
    }
    if (validProfile(profile)) models.set(id, profile)
  }

  // An explicit aircraft-to-model mapping wins even if a model with the
  // same name exists. Never follow a second alias or invent a missing link.
  const profiles = new Map(models)
  for (const [id, get] of aliases) {
    profiles.delete(id)
    const profile = models.get(get('FmName'))
    if (aircraft(id) && fixedWing.has(get('Type')) && profile) profiles.set(id, profile)
  }
  const result = { version: 1, revision, profiles: Object.fromEntries(profiles) }
  if (!validLimits(result)) throw new LimitsError('Нет подходящих профилей самолётов.')
  return result
}

async function collect(stream) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.byteLength
    if (size > maxBytes) throw new LimitsError('Превышен допустимый размер данных.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function localFile(path) {
  const metadata = await stat(path)
  if (!metadata.isFile() || metadata.size > maxBytes) throw new LimitsError('Неверный тип или размер файла.')
  return collect(createReadStream(path, { end: maxBytes }))
}

async function download(name, hash, signal, request) {
  const response = await request(upstream + name, {
    signal,
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (response.status !== 200 || !response.body) throw new LimitsError('Источник недоступен.')
  const bytes = await collect(response.body)
  if (createHash('sha256').update(bytes).digest('hex') !== hash)
    throw new LimitsError('Контрольная сумма загруженного файла ' + name + ' не совпала.')
  return bytes
}

async function save(limits) {
  const data = Buffer.from(JSON.stringify(limits))
  if (data.length > maxBytes) throw new LimitsError('Справочник слишком большой.')
  await mkdir(dirname(cache), { recursive: true })
  const temporary = cache + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, data, { flag: 'wx', flush: true })
    await rename(temporary, cache)
  } catch {
    await unlink(temporary).catch(() => {})
    throw new LimitsError('Не удалось сохранить локальный справочник.')
  }
}

export async function importLimits(args, request = fetch) {
  const [mode, folder] = args
  const local = mode === '--from-dir' && args.length === 2 && folder && !folder.startsWith('--')
  if (!local && !(args.length === 1 && ['--download', '--ensure'].includes(mode)))
    throw new LimitsError('Запуск: node import-limits.mjs --from-dir ПАПКА | --download | --ensure')
  if (mode === '--ensure') {
    try {
      if (validLimits(JSON.parse(await localFile(cache)))) return 'Справочник скоростей готов.'
    } catch {
      // Only a successful import may replace a damaged cache.
    }
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
  try {
    const tables = await Promise.all(
      sources.map(async ([name, hash]) => {
        const bytes = local
          ? await localFile(resolve(folder, name))
          : await download(name, hash, signal, request)
        return bytes.toString('utf8')
      }),
    )
    const result = limitsFromCsv(...tables)
    await save(result)
    return 'Справочник скоростей обновлён. Профилей — ' + Object.keys(result.profiles).length + '.'
  } catch (error) {
    controller.abort()
    if (error instanceof LimitsError) throw error
    if (error?.name === 'TimeoutError') throw new LimitsError('Превышено время ожидания загрузки.')
    throw new LimitsError(
      local ? 'Проверьте файлы fm_data_db.csv и fm_names_db.csv.' : 'Не удалось загрузить таблицы с GitHub.',
    )
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(await importLimits(process.argv.slice(2)))
  } catch (error) {
    console.error(
      error instanceof LimitsError ? error.message : 'Не удалось подготовить справочник скоростей.',
    )
    if (process.argv[2] === '--ensure') console.error('WarLogic продолжит запуск без нового справочника.')
    process.exitCode = 1
  }
}
