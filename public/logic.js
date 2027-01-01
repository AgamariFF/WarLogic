// All geometry is in the game's normalised map plane. North is the top edge.
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const pair = (v) => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1])
export function dimensions(info, ground = true) {
  if (!info?.valid || !pair(info.map_min) || !pair(info.map_max)) return null
  const w = info.map_max[0] - info.map_min[0],
    h = info.map_max[1] - info.map_min[1]
  if (!(w > 0 && h > 0 && w <= 1e7 && h <= 1e7 && w / h < 100 && h / w < 100)) return null
  const step =
    pair(info.grid_steps) && info.grid_steps[0] >= w / 300 && info.grid_steps[1] >= h / 300
      ? info.grid_steps
      : null
  const d = { w, h, gx: step ? step[0] / w : null, gy: step ? step[1] / h : null }
  // The ground grid may cover only a small rectangle of the full map.
  // Its world Y axis points north, unlike the image's downward Y axis.
  if (ground && pair(info.grid_zero) && pair(info.grid_size)) {
    const left = (info.grid_zero[0] - info.map_min[0]) / w
    const top = (info.map_max[1] - info.grid_zero[1]) / h
    const width = info.grid_size[0] / w
    const height = info.grid_size[1] / h
    if (
      width > 0 &&
      height > 0 &&
      (width < 1 || height < 1) &&
      left >= 0 &&
      top >= 0 &&
      left + width <= 1 &&
      top + height <= 1
    ) {
      d.grid = { left, top, width, height }
    }
  }
  return d
}
export const point = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)
export const onMap = (p) => point(p) && Math.min(p.x, p.y) >= 0 && Math.max(p.x, p.y) <= 1
export const distance = (a, b, d) =>
  point(a) && point(b) && d ? Math.hypot((b.x - a.x) * d.w, (b.y - a.y) * d.h) : null
export function direction(dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !(dx || dy)) return null
  return ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
}
export const bearing = (a, b, d) =>
  point(a) && point(b) && d ? direction((b.x - a.x) * d.w, (b.y - a.y) * d.h) : null
export const heading = (p) => direction(p?.dx, p?.dy)
export function azimuth(angle) {
  if (!Number.isFinite(angle)) return '—'
  return (
    (Math.round(angle) % 360) +
    '° ' +
    ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'][Math.round(angle / 45) % 8]
  )
}
export function rowName(i) {
  let label = ''
  while (i >= 0 && Number.isFinite(i)) {
    label = String.fromCharCode(65 + (i % 26)) + label
    i = Math.floor(i / 26) - 1
  }
  return label
}
export function sector(p, d) {
  if (!d?.gx || !d.gy || !onMap(p)) return '—'
  const { left = 0, top = 0, width = 1, height = 1 } = d.grid ?? {}
  const x = p.x - left,
    y = p.y - top
  if (x < 0 || y < 0 || x > width + Number.EPSILON || y > height + Number.EPSILON) return '—'
  const idx = (v, step, size) =>
    Math.min(Math.max(0, Math.ceil(size / step - 1e-9) - 1), Math.floor(v / step + 1e-9))
  return rowName(idx(y, d.gy, height)) + (idx(x, d.gx, width) + 1)
}
export function lengthText(m, auto = false) {
  if (!Number.isFinite(m)) return '—'
  if (auto && m >= 1000) return (m / 1000).toFixed(2).replace('.', ',') + ' км'
  return Math.round(m).toLocaleString('ru-RU') + ' м'
}
export function clean(value) {
  return String(value ?? '')
    .replace(/<\/?color[^>]*>/gi, '')
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
    .trim()
}
const palette = {
  red: [255, 0, 0],
  blue: [0, 0, 255],
  green: [0, 255, 0],
  white: [255, 255, 255],
}
export function affiliation(item, swap = false) {
  const name = String(item.color || '').toLowerCase()
  let rgb = item['color[]'] || palette[name]
  if (!rgb && /^#[\da-f]{6}$/.test(name))
    rgb = name
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16))
  if (!Array.isArray(rgb) || !pair(rgb) || !Number.isFinite(rgb[2])) return 'other'
  const [r, g, b] = rgb
  if (r > b * 1.35 && r > g * 1.25) return swap ? 'ally' : 'enemy'
  if (b > r * 1.3 && b > g * 1.06) return swap ? 'enemy' : 'ally'
  if (g > r * 1.15 && g > b * 1.15) return 'ally'
  return 'other'
}
export const isVisibleMarker = (item) =>
  onMap(item) && !item.hidden && item.visible !== false && !item.lastSeen
export function isPing(item) {
  return (
    isVisibleMarker(item) &&
    [item.icon, item.type].some((value) =>
      /^(?:map[_ -]?ping|ping|attention|attention[_ -]?to[_ -]?(?:the[_ -]?)?map|exclamation[_ -]?mark|!)$/i.test(
        String(value || ''),
      ),
    )
  )
}
export function identify(item, swap) {
  if (!isVisibleMarker(item)) return null
  if (item.icon === 'Player') return { group: 'player', kind: 'player', name: 'Вы' }
  if (isPing(item))
    return {
      group: 'other',
      side: 'other',
      kind: 'ping',
      name: 'Метка !',
      estimated: item.estimated === true,
    }
  const tag = [item.icon, item.type].join(' ').toLowerCase().replace(/[-_]/g, '')
  const side =
    item.blink === true && item.estimated === true && item.color === 'red'
      ? 'enemy'
      : affiliation(item, swap)
  const zone = /capturezone|defendingpoint|bombingpoint|capzone/.test(tag)
  let kind = 'other',
    name = 'Объект'
  if (zone) [kind, name] = ['zone', 'Точка захвата']
  else if (/respawn|spawnpoint/.test(tag)) [kind, name] = ['base', 'Возрождение']
  else if (/waypoint/.test(tag)) name = 'Ориентир'
  else if (/structure|airdefence|artillery|building|base/.test(tag)) name = 'Наземный объект'
  else if (/aircraft|airplane|fighter|bomber|helicopter|avion/.test(tag))
    [kind, name] = [
      'air',
      /fighter/.test(tag)
        ? 'Истребитель'
        : /bomber/.test(tag)
          ? 'Бомбардировщик'
          : /helicopter/.test(tag)
            ? 'Вертолёт'
            : 'Самолёт',
    ]
  else if (
    /tank|spaa|atgm|groundvehicle|groundmodel|ifv|armou?red|wheeled|tracked|vehicle|antiair|tdestroyer|spg/.test(
      tag,
    )
  ) {
    kind = 'tank'
    name = /spaa|antiair/.test(tag)
      ? 'ЗСУ'
      : /destroyer|spg/.test(tag)
        ? 'САУ'
        : /heavy/.test(tag)
          ? 'Тяжёлый танк'
          : /light/.test(tag)
            ? 'Лёгкий танк'
            : /medium/.test(tag)
              ? 'Средний танк'
              : /tank/.test(tag)
                ? 'Танк'
                : 'Техника'
  }
  const group = kind === 'tank' || kind === 'air' ? side : 'other'
  return { kind, group, name, side }
}

// A map marker often has no stable ID. Require mutual, unambiguous proximity
// between snapshots. A blinking icon may briefly show its last observed
// location. No intermediate coordinates are inferred.
export const BLINK_GAP_MS = 1200
export class Tracks {
  prev = []
  seq = 0
  at = 0
  update(raw, at, d, swap = false, allowBlinkHold = true, allowOptical = true) {
    const next = []
    let zone = 0
    for (const item of raw || []) {
      const cls = identify(item, swap)
      if (!cls) continue
      const { x, y, dx, dy } = item
      const uid = ['string', 'number'].includes(typeof item.id) ? String(item.id) : null
      const tag = cls.group === 'player' ? 'self' : [cls.group, item.icon, item.type, uid].join('/')
      const label =
        cls.kind === 'ping'
          ? '!'
          : cls.kind === 'zone'
            ? String(item.zone_label || item.label || rowName(zone)).slice(0, 3)
            : ''
      if (cls.kind === 'zone') zone++
      if (cls.kind === 'tank' && cls.group === 'enemy' && (item.blink === true || Number(item.blink) > 0)) {
        if (!allowBlinkHold || (!allowOptical && item.estimated)) continue
        cls.blink = true
        cls.lastSeen = false
        cls.observedAt = at
        cls.optical = item.estimated === true
        cls.estimated = cls.optical
      }
      next.push({ ...cls, x, y, dx, dy, tag, label, uid, type: item.type, icon: item.icon })
    }
    const dt = (at - this.at) / 1000
    const old = dt >= 0 && dt < 1.8 ? this.prev : []
    const byTag = new Map()
    for (const p of old) {
      if (p.blink && (!allowBlinkHold || (!allowOptical && p.optical) || at - p.observedAt > BLINK_GAP_MS))
        continue
      if (!byTag.has(p.tag)) byTag.set(p.tag, [])
      byTag.get(p.tag).push(p)
    }
    const links = new Map()
    for (const p of next) {
      const group = byTag.get(p.tag)
      if (!group) continue
      const maxStep =
        p.kind === 'air' ||
        (p.kind === 'player' && /aircraft|airplane|fighter|bomber|helicopter/i.test(p.type))
          ? 1000
          : 50
      for (const prev of group) {
        const gap = prev.lastSeen ? (at - prev.observedAt) / 1000 : dt
        const radius = 6 + Math.max(0.25, gap) * maxStep
        const m = distance(p, prev, d)
        if (m > radius) continue
        for (const [a, b] of [
          [p, prev],
          [prev, p],
        ]) {
          const best = links.get(a)
          if (!best || m < best.m) links.set(a, { other: b, m, second: best?.m ?? Infinity })
          else best.second = Math.min(best.second, m)
        }
      }
    }
    const clear = (link) => link && link.second > link.m + Math.min(5, 1 + link.m * 0.35)
    for (const p of next) {
      const link = links.get(p),
        inverse = links.get(link?.other)
      const prev = clear(link) && clear(inverse) && inverse.other === p ? link.other : null
      p.key = prev?.key || 'obj' + ++this.seq
      p.path = (prev?.lastSeen ? [] : prev?.path || []).filter((q) => at - q.at <= 1800 && q.at < at)
      p.path.push({ x: p.x, y: p.y, at })
      const start = p.path[0],
        elapsed = (at - start.at) / 1000
      p.speed = elapsed >= 0.7 ? (distance(start, p, d) / elapsed) * 3.6 : null
      if (p.kind === 'zone') p.name = p.label === '•' ? 'Ориентир' : 'Точка ' + p.label
    }
    if (allowBlinkHold && d && Array.isArray(raw) && next.some((p) => p.group === 'player')) {
      const live = next.filter((p) => p.group === 'enemy' && p.kind === 'tank')
      for (const prev of old) {
        if (!prev.blink || (!allowOptical && prev.optical) || at - prev.observedAt > BLINK_GAP_MS) continue
        if (live.some((p) => p.key === prev.key || distance(p, prev, d) < 15)) continue
        next.push({ ...prev, lastSeen: true, speed: null, estimated: true, path: [] })
      }
    }
    this.at = at
    this.prev = next
    return next
  }
}
export function trend(samples) {
  if (samples.length < 2) return null
  const last = samples.at(-1),
    start = samples.find((p) => last.at - p.at <= 3500)
  return last.at - start.at >= 950 ? ((last.m - start.m) * 1000) / (last.at - start.at) : null
}
