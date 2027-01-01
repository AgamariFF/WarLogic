// Windows Graphics Capture is optional. Only the local process sees pixels.
// API clients receive normalised game markers, never a bitmap from the window.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { detect } from './minimap.mjs'
import { isPing, identify, dimensions, distance } from './public/logic.js'

const file = fileURLToPath(new URL('./native/WarLogicCapture.exe', import.meta.url))
export class GameView {
  child = null
  current = null
  nextStart = 0
  stop() {
    clearTimeout(this.idle)
    const child = this.child
    this.child = null
    if (child) {
      child.stdin.end()
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill()
      }, 900)
      timer.unref()
    }
  }
  open() {
    if (this.child) return this.child
    if (Date.now() < this.nextStart || !existsSync(file)) return
    this.nextStart = Date.now() + 2500
    const child = spawn(file, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    this.child = child
    const gone = () => {
      if (this.child === child) this.child = null
    }
    child.on('error', gone)
    child.on('exit', gone)
    child.stdin.on('error', gone)
    return child
  }
  async sample() {
    if (this.current) return this.current
    const child = this.open()
    if (!child) return null
    clearTimeout(this.idle)
    this.current = new Promise((resolve) => {
      let offset = 0,
        bytes = Buffer.alloc(12),
        width,
        height,
        side
      const finish = (frame) => {
        clearTimeout(timeout)
        child.stdout.removeListener('data', read)
        child.removeListener('exit', failed)
        child.removeListener('error', failed)
        resolve(frame)
      }
      const failed = () => {
        if (this.child === child) this.stop()
        finish(null)
      }
      const timeout = setTimeout(failed, 2500)
      function read(chunk) {
        let index = 0
        while (index < chunk.length) {
          const n = Math.min(chunk.length - index, bytes.length - offset)
          chunk.copy(bytes, offset, index, index + n)
          index += n
          offset += n
          if (offset !== bytes.length) continue
          if (side) return finish({ width, height, side, bytes })
          width = bytes.readUInt32LE(0)
          height = bytes.readUInt32LE(4)
          side = bytes.readUInt32LE(8)
          if (!side) return finish(null)
          if (side > 2400 || side > width || side > height || width > 16000 || height > 8000)
            return failed()
          bytes = Buffer.allocUnsafe(side * side * 4)
          offset = 0
        }
      }
      child.once('error', failed)
      child.once('exit', failed)
      child.stdout.on('data', read)
      child.stdin.write('sample\n')
    }).finally(() => {
      this.current = null
      this.idle = setTimeout(() => this.stop(), 1500)
      this.idle.unref()
    })
    return this.current
  }
}

// Capture points are stationary. Stabilise only their printed letters and
// centres while another symbol crosses them. Never retain a vehicle or side.
export class ObjectiveLabels {
  key = ''
  seen = []
  update(markers, key, at, frame, info) {
    if (key !== this.key || !markers.length) this.seen = []
    this.key = key
    const grid = info.grid_size
    const size = Math.round(frame.height * 0.3)
    if (!size || !info.map_max || !info.map_min || !markers.length) return markers
    const sx = ((info.map_max[0] - info.map_min[0]) / grid[0]) * size
    const sy = ((info.map_max[1] - info.map_min[1]) / grid[1]) * size
    const close = (a, b) => Math.hypot((a.x - b.x) * sx, (a.y - b.y) * sy) < (5 * frame.height) / 1080
    this.seen = this.seen.filter((p) => at >= p.at && at - p.at <= 1000)
    const labels = []
    const result = markers.filter((p) => p.icon !== 'capture_zone')
    for (const p of markers.filter((p) => p.icon === 'capture_zone')) {
      let found = this.seen.find((old) => close(old, p))
      if (!found) {
        found = { x: p.x, y: p.y, votes: [], count: 0 }
        this.seen.push(found)
      }
      found.at = at
      found.count++
      if (/^[ABC]$/.test(p.label)) {
        found.votes.push(p.label)
        if (found.votes.length > 9) found.votes.shift()
      }
      const score = (letter) => found.votes.filter((v) => v === letter).length
      const best = [...found.votes].sort((a, b) => score(b) - score(a))[0]
      const label = best || '•'
      found.label = label
      labels.push({ score: score(label), marker: { ...p, x: found.x, y: found.y, label } })
    }
    // Keep confirmed geometry for at most a second while the map is still
    // visible. Drop ownership immediately if the diamond is obscured.
    for (const p of this.seen) {
      if (
        p.at !== at &&
        p.count >= 3 &&
        p.label !== '•' &&
        markers.some((q) => q.icon === 'respawn_base_tank' || q.icon === 'capture_zone')
      ) {
        labels.push({
          score: 0,
          marker: {
            x: p.x,
            y: p.y,
            label: p.label,
            color: 'unknown',
            icon: 'capture_zone',
            type: 'capture_zone',
          },
        })
      }
    }
    const used = new Set()
    for (const { marker } of labels.sort((a, b) => b.score - a.score)) {
      if (used.has(marker.label)) marker.label = '•'
      used.add(marker.label)
      result.push(marker)
    }
    return result
  }
}

export function markerSource(view, readMarkers = detect) {
  let pending = null
  const labels = new ObjectiveLabels()
  return async function augment(result, enabled, includePings = false, includeScouts = false) {
    result.source = '8111'
    if (!enabled || !view) {
      result.minimapStatus = enabled ? 'unavailable' : 'off'
      return result
    }
    const info = result.info
    const supplement = !!result.objects?.length
    const missingPing = includePings && !result.objects?.some(isPing)
    if (
      !info?.valid ||
      !Array.isArray(info.grid_zero) ||
      !Array.isArray(info.grid_size) ||
      (supplement && !missingPing && !includeScouts) ||
      info.hud_type !== 1
    ) {
      result.minimapStatus = 'unused'
      labels.seen = []
      return result
    }
    // A delayed capture can span two telemetry updates. Share its analysis
    // between the map and HUD, never let two readers erase the same pixels.
    const key = JSON.stringify([info, supplement])
    while (pending?.busy && pending.key !== key) await pending.promise
    if (!pending || pending.key !== key || (!pending.busy && pending.at !== result.at)) {
      const task = { key, at: result.at, busy: true }
      task.promise = view
        .sample()
        .then((frame) => {
          if (!frame) {
            labels.seen = []
            return null
          }
          try {
            const rows = readMarkers(frame, info, supplement)
            if (supplement) {
              labels.seen = []
              // The shared result must be independent of the first reader's
              // switches. Apply per-tab filters only after awaiting the frame.
              return rows
                .filter((p) => isPing(p) || p.blink === true)
                .map((p) => ({ ...p, estimated: true }))
            }
            return labels.update(rows, key, result.at, frame, info)
          } finally {
            frame.bytes.fill(0)
          }
        })
        .catch(() => null)
        .finally(() => {
          task.busy = false
        })
      pending = task
    }
    const markers = await pending.promise
    // Keep the source and all track IDs stable as optical pings come and go.
    // Never append to the array shared with other readers in the 8111 cache.
    if (supplement) {
      result.minimapStatus = includeScouts ? 'scouts' : 'pings'
      if (markers?.length) {
        const d = dimensions(info)
        const tolerance = Math.max(8, Math.max(...info.grid_size) / 100)
        const vehicles = includeScouts
          ? result.objects.filter((o) => {
              const cls = identify(o)
              return cls?.group === 'enemy' && cls.kind === 'tank'
            })
          : []
        const extra = markers.filter((p) => {
          if (isPing(p)) return missingPing
          if (!includeScouts || !d || !p.blink) return false
          return !vehicles.some((other) => distance(other, p, d) <= tolerance)
        })
        if (extra.length) result.objects = [...result.objects, ...extra]
      }
      return result
    }
    result.minimapStatus = markers?.length ? 'active' : 'waiting'
    if (markers?.length) {
      result.source = 'minimap'
      result.objects = markers
    }
    return result
  }
}
