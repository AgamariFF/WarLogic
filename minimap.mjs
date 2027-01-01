// Read only the visible tactical grid. No inference outside the minimap.
import { dimensions } from './public/logic.js'

const red = 1,
  blue = 2,
  gold = 3,
  white = 4,
  yellow = 5
function colour(b, g, r) {
  if (r >= 145 && r - g >= 88 && r - b >= 90 && g < 115) return red
  if (b >= 134 && b - g >= 60 && b - r >= 86 && r < 112) return blue
  // The alert is lemon yellow even when translucent. The player's arrow
  // has an amber border with a much larger difference between red and green.
  if (Math.min(r, g) >= 137 && Math.abs(r - g) <= 17 && Math.min(r, g) - b > 80) return yellow
  if (r >= 198 && g >= 158 && r - b > 38 && g - b > 24 && r >= g - 7 && r - g < 82) return gold
  if (Math.min(r, g, b) > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 37) return white
  return 0
}

export function inspect(frame, info) {
  const d = dimensions(info)
  if (!d?.grid || !d.gx || !d.gy || info.hud_type !== 1) return
  const { side, height, bytes } = frame
  const size = Math.round(height * 0.3)
  const offset = side - Math.round(height * 0.013) - size
  if (offset < 0 || size < 150 || offset + size > side || bytes.length !== side * side * 4) return
  const grid = d.grid,
    unit = height / 1080
  if (d.gx / grid.width < 0.04 || d.gy / grid.height < 0.04) return
  const cols = new Float32Array(size),
    rows = new Float32Array(size)
  const classes = new Uint8Array(size * size)
  for (let y = 0; y < size; y++) {
    let k = ((y + offset) * side + offset) * 4
    for (let x = 0; x < size; x++, k += 4) {
      const b = bytes[k],
        g = bytes[k + 1],
        r = bytes[k + 2]
      const lum = (r + g * 2 + b) / (4 * size)
      rows[y] += lum
      cols[x] += lum
      classes[y * size + x] = colour(b, g, r)
    }
  }
  function peaks(values, step, first = step) {
    const scores = []
    const span = Math.max(2, Math.round(2 * unit))
    for (let v = first; v < size - span - 2; v += step) {
      let best = -Infinity,
        at = -1
      for (let x = Math.round(v) - 2; x <= Math.round(v) + 2; x++) {
        const diff = 0.5 * (values[x - span] + values[x + span]) - values[x]
        if (diff > best) {
          best = diff
          at = x
        }
      }
      scores.push([at, Math.round(best)])
    }
    return scores
  }
  const linesX = peaks(cols, (d.gx / grid.width) * size),
    linesY = peaks(rows, (d.gy / grid.height) * size)
  const halfX = peaks(cols, (d.gx / grid.width) * size, ((d.gx / grid.width) * size) / 2)
  const halfY = peaks(rows, (d.gy / grid.height) * size, ((d.gy / grid.height) * size) / 2)
  const seen = new Uint8Array(classes.length)
  const queue = new Int32Array(classes.length)
  const parts = []
  for (let i = 0; i < classes.length; i++) {
    const c = classes[i]
    if (!c || seen[i]) continue
    let tail = 1,
      left = size,
      top = size,
      right = 0,
      bottom = 0,
      sx = 0,
      sy = 0
    queue[0] = i
    seen[i] = 1
    for (let front = 0; front < tail; front++) {
      const j = queue[front],
        x = j % size,
        y = Math.floor(j / size)
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
      sx += x
      sy += y
      for (let ny = Math.max(0, y - 1); ny <= Math.min(size - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(size - 1, x + 1); nx++) {
          const next = ny * size + nx
          if (!seen[next] && classes[next] === c) {
            queue[tail++] = next
            seen[next] = 1
          }
        }
      }
    }
    if (tail < Math.max(3, unit * unit * 3)) continue
    const width = right - left + 1,
      height = bottom - top + 1
    parts.push({ c, left, top, width, height, n: tail, x: sx / tail, y: sy / tail })
  }
  return { d, grid, size, unit, classes, linesX, linesY, halfX, halfY, parts }
}
// Four pairs of opposite bright edges separate a capture diamond from a
// vehicle symbol, which is much thinner. Check both neighbourhoods of each tip.
export function diamonds({ size, unit: u, classes }) {
  const found = []
  const R = Math.round(9 * u)
  const at = (x, y) => classes[Math.round(y) * size + Math.round(x)]
  for (let y = R + 1; y < size - R - 1; y++)
    for (let x = R + 1; x < size - R - 1; x++) {
      const c = at(x, y - R + 1)
      if (!c || c === gold || c === yellow || (at(x - R + 1, y) !== c && at(x + R - 1, y) !== c)) continue
      let rim = 0,
        outer = 0
      for (let i = 0; i < 4; i++) {
        const ax = [1, 0, -1, 0][i],
          ay = [0, 1, 0, -1][i]
        for (let j = 0; j <= 4; j++) {
          const px = ax * (4 - j) - ay * j,
            py = ay * (4 - j) + ax * j
          if (
            at(x + px * 1.94 * u, y + py * 1.94 * u) === c ||
            at(x + px * 1.7 * u, y + py * 1.7 * u) === c
          )
            rim++
          if (at(x + px * 2.85 * u, y + py * 2.85 * u) === c) outer++
        }
      }
      if (rim < 12 || outer > 8) continue
      const score = rim - outer * 0.8
      const collision = found.findIndex((q) => Math.hypot(x - q.x, y - q.y) < 14 * u)
      if (collision >= 0 && found[collision].score >= score) continue
      const obj = { x, y, c, score }
      if (collision >= 0) found[collision] = obj
      else found.push(obj)
    }
  return found
}

// Match the printed character inside the diamond. Allow one pixel of
// anti-aliasing variation. An unrecognised symbol is never assigned by order.
const letters = {
  A: [
    '00011000',
    '00111100',
    '00111100',
    '01100110',
    '01100110',
    '01111110',
    '11111111',
    '11000011',
    '11000011',
  ],
  B: [
    '11111100',
    '11111110',
    '11000110',
    '11000110',
    '11111100',
    '11000110',
    '11000011',
    '11111111',
    '11111110',
  ],
  // The narrower, antialiased glyph in neutral white diamonds has a
  // one-pixel stem. Match its two bowls separately from the diagonal A.
  Bn: [
    '01111100',
    '01000110',
    '01000110',
    '01101100',
    '01111100',
    '01100110',
    '01000010',
    '01000110',
    '01111100',
  ],
  C: [
    '00111110',
    '01111111',
    '11100011',
    '11000000',
    '11000000',
    '11000000',
    '11100011',
    '01111111',
    '00111110',
  ],
}
function readLetter(frame, view, p) {
  const { size, unit } = view
  const offset = frame.side - Math.round(frame.height * 0.013) - size
  const ink = (x, y) => {
    const n = ((Math.round(y) + offset) * frame.side + Math.round(x) + offset) * 4
    return Math.max(frame.bytes[n], frame.bytes[n + 1], frame.bytes[n + 2]) < 110
  }
  let low = Infinity,
    label = '•'
  for (const [letter, rows] of Object.entries(letters)) {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        let misses = 0
        for (let j = 0; j < 9; j++)
          for (let i = 0; i < 8; i++) {
            const dark = ink(p.x + (i - 3.5 + dx) * unit, p.y + (j - 4 + dy) * unit)
            if (dark !== (rows[j][i] === '1')) misses++
          }
        if (misses < low) {
          low = misses
          label = letter[0]
        }
      }
  }
  return low <= 21 ? label : '•'
}

// Match the printed exclamation and its circular rim separately. The two
// parts can be disconnected, even in a single frame, due to anti-aliasing.
const rays = Array.from({ length: 24 }, (_, i) => [
  Math.cos((i * Math.PI) / 12),
  Math.sin((i * Math.PI) / 12),
])
function pings({ parts, classes, size, unit: u }) {
  const found = []
  const lit = (x, y) => {
    x = Math.round(x)
    y = Math.round(y)
    return x >= 0 && y >= 0 && x < size && y < size && classes[y * size + x] === yellow
  }
  function score(x, y) {
    const stroke = (dy) =>
      lit(x, y + dy * u) || lit(x - 0.65 * u, y + dy * u) || lit(x + 0.65 * u, y + dy * u)
    if (!stroke(-2) || (!stroke(3) && !stroke(4))) return 0
    let mid = 0,
      sides = 0
    for (let i = -4; i <= 1; i++) {
      if (stroke(i)) mid++
      if (lit(x - 3.5 * u, y + i * u)) sides++
      if (lit(x + 3.5 * u, y + i * u)) sides++
    }
    if (mid < 4 || sides > 3) return 0
    let rim = 0,
      inner = 0,
      outer = 0
    for (const [dx, dy] of rays) {
      const on = (r) => lit(x + dx * r * u, y + dy * r * u)
      if (on(8.25)) rim += 2
      else if (on(7.25) || on(9.25) || on(10.25)) rim++
      if (on(5.5)) inner++
      if (on(12)) outer++
    }
    return rim >= 29 && inner <= 7 && outer <= 8 ? rim + mid - sides - inner - outer : 0
  }
  for (const p of parts) {
    if (p.c !== yellow) continue
    const ring = p.width >= 12 * u && p.height >= 12 * u && p.width <= 24 * u && p.height <= 24 * u
    const bar = p.width <= 5 * u && p.height >= 3 * u && p.height <= 11 * u
    if (!ring && !bar) continue
    const cx = Math.round(p.left + (p.width - 1) / 2)
    const cy = Math.round(p.top + (p.height - 1) / 2 + (!ring && p.height < 7 * u ? 1.5 * u : 0))
    const r = Math.max(1, Math.ceil(1.3 * u))
    let best = null
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        const value = score(x, y)
        if (value > 0 && (!best || best.value < value)) best = { x, y, value }
      }
    if (!best) continue
    const prev = found.find((old) => Math.hypot(old.x - best.x, old.y - best.y) < 10 * u)
    if (!prev) found.push(best)
    else if (prev.value < best.value) Object.assign(prev, best)
  }
  return found
}

function player(view) {
  const { parts, unit: u, classes, size } = view
  const points = []
  for (const part of parts.filter((p) => p.c === gold)) {
    if (points.some((p) => Math.hypot(p.x - part.x, p.y - part.y) < 9 * u)) continue
    let sx = 0,
      sy = 0,
      n = 0,
      glow = 0,
      light = 0
    let left = size,
      right = 0,
      top = size,
      bottom = 0
    const radius = Math.round(7 * u)
    for (
      let y = Math.max(0, Math.round(part.y) - radius);
      y <= Math.min(size - 1, Math.round(part.y) + radius);
      y++
    ) {
      for (
        let x = Math.max(0, Math.round(part.x) - radius);
        x <= Math.min(size - 1, Math.round(part.x) + radius);
        x++
      ) {
        const c = classes[y * size + x]
        if (c !== gold && c !== white) continue
        if (c === gold) glow++
        if (c === white) light++
        sx += x
        sy += y
        n++
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x)
        bottom = Math.max(bottom, y)
      }
    }
    const w = right - left + 1,
      h = bottom - top + 1
    if (
      glow < 5 * u * u ||
      n < 12 * u * u ||
      n > 88 * u * u ||
      w < 4 * u ||
      h < 4 * u ||
      w > 13 * u ||
      h > 13 * u ||
      n > 0.88 * w * h
    )
      continue
    points.push({ x: sx / n, y: sy / n, glow, light })
  }
  return points.length === 1 ? points[0] : null
}
// The intermittent ground symbol is smaller than a capture diamond, with
// a bright white border around the red silhouette. Sample all four edges
// independently so that a nearby white letter or line cannot qualify.
function framedContact({ classes, size, unit: u }, p) {
  if (
    p.c !== red ||
    p.width < 6 * u ||
    p.width > 13 * u ||
    p.height < 2 * u ||
    p.height > 11 * u ||
    p.n < 13 * u * u ||
    p.n > 90 * u * u
  )
    return false
  const lit = (x, y) => x >= 0 && x < size && y >= 0 && y < size && classes[y * size + x] === white
  const rim = Math.round(2 * u),
    delta = Math.max(1, Math.floor(u))
  const edge = (x, y, dx, dy) => {
    for (let i = Math.max(1, rim - delta); i <= rim + delta; i++)
      if (lit(x + dx * i, y + dy * i)) return true
    return false
  }
  let top = 0,
    bottom = 0,
    left = 0,
    right = 0
  const x2 = p.left + p.width - 1,
    y2 = p.top + p.height - 1
  for (let x = p.left; x <= x2; x++) {
    if (edge(x, p.top, 0, -1)) top++
    if (edge(x, y2, 0, 1)) bottom++
  }
  for (let y = p.top; y <= y2; y++) {
    if (edge(p.left, y, -1, 0)) left++
    if (edge(x2, y, 1, 0)) right++
  }
  return (
    Math.min(left, right) >= p.height * 0.5 &&
    Math.min(top, bottom) >= p.width * 0.45 &&
    top + bottom + left + right >= 1.38 * (p.width + p.height)
  )
}

export function detect(frame, info, supplement = false) {
  const view = inspect(frame, info)
  if (!view) return []
  const { size, grid, unit: u, parts, linesX, linesY } = view
  // Fail closed on menus, enlarged/rotated maps and unsupported HUD scales.
  const aligned = (lines) =>
    lines.length >= 3 &&
    lines.filter(([x, contrast]) => x >= 0 && contrast >= 6).length >= Math.ceil(lines.length * 0.6)
  if (!aligned(linesX) || !aligned(linesY) || (aligned(view.halfX) && aligned(view.halfY))) return []
  const xy = (p) => ({
    x: grid.left + (grid.width * (p.x + 0.5)) / size,
    y: grid.top + (grid.height * (p.y + 0.5)) / size,
  })
  const tint = (c) => (c === red ? 'red' : c === blue ? 'blue' : 'white')
  const alerts = pings(view).map((p) => ({
    ...xy(p),
    type: 'map_ping',
    icon: 'map_ping',
    label: '!',
    color: 'yellow',
    estimated: true,
  }))
  const framed = new Set(parts.filter((p) => framedContact(view, p)))
  for (const p of framed) {
    const center = { x: p.left + (p.width - 1) / 2, y: p.top + (p.height - 1) / 2 }
    alerts.push({ ...xy(center), icon: 'Tank', type: 'tank', color: 'red', estimated: true, blink: true })
  }
  if (supplement) return alerts
  const me = player(view)
  // A vehicle can touch its team's spawn symbol. Allow for the attached
  // pixels so the diamond-shaped end of a base cannot become another zone.
  const bases = parts.filter(
    (p) =>
      (p.c === blue || p.c === red) &&
      p.width >= 24 * u &&
      p.width <= 47 * u &&
      p.height >= 9 * u &&
      p.height <= 26 * u &&
      p.n >= 135 * u * u &&
      p.width >= p.height * 1.25,
  )
  const zones = diamonds(view).filter(
    (p) =>
      p.score >= 10 && !bases.some((q) => Math.abs(p.x - q.x) < 24 * u && Math.abs(p.y - q.y) < 16 * u),
  )
  if (zones.length > 6) return []
  const out = []
  if (me) out.push({ ...xy(me), icon: 'Player', type: 'tank' })
  out.push(...alerts)
  for (const p of zones)
    out.push({
      ...xy(p),
      type: 'capture_zone',
      icon: 'capture_zone',
      label: readLetter(frame, view, p),
      color: tint(p.c),
    })
  for (const p of bases)
    out.push({ ...xy(p), icon: 'respawn_base_tank', type: 'respawn_base_tank', color: tint(p.c) })
  for (const p of parts) {
    if (framed.has(p) || (p.c !== red && p.c !== blue)) continue
    if (
      p.width < 6 * u ||
      p.width > 13 * u ||
      p.height < 2 * u ||
      p.height > 11 * u ||
      p.n < 13 * u * u ||
      p.n > 85 * u * u
    )
      continue
    if (p.x < 5 * u || p.y < 5 * u || p.x > size - 5 * u || p.y > size - 5 * u) continue
    // Drop fragments of the icon itself. A compact, contrasting vehicle
    // marker can be drawn right across the edge of a friendly point.
    const fragment = (q) => q.c === p.c || p.n < 20 * u * u || p.width < 7 * u || p.width > 11 * u
    if (zones.some((q) => fragment(q) && Math.hypot(p.x - q.x, p.y - q.y) < 11 * u)) continue
    if (bases.some((q) => fragment(q) && Math.abs(p.x - q.x) < 19 * u && Math.abs(p.y - q.y) < 8 * u))
      continue
    out.push({ ...xy(p), icon: 'Tank', type: 'tank', color: tint(p.c) })
  }
  return out.length <= 80 ? out : []
}
