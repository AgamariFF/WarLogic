import { clamp, distance, heading, onMap, rowName, sector, lengthText } from './logic.js'
import { tank } from './icons.js'
const tankPath = new Path2D(tank)
const C = { enemy: '#ff6469', ally: '#61adff', other: '#d3dce5', player: '#52f1c7', ping: '#ffdb4d' }
const referenceColor = '#ff9984'
const referenceKinds = {
  field: { label: 'аэродром', icon: new Path2D('M-4 -6H4V6H-4ZM0 -5V-3M0 -1V1M0 3V5') },
  fuel: { label: 'топливный склад', icon: new Path2D('M0 -7Q-9 3 -3 6Q0 8 3 6Q9 3 0 -7Z') },
  supply: { label: 'склад', icon: new Path2D('M-6 5V-2L0 -6L6 -2V5ZM-3 5V0H3V5M-3 2.5H3') },
  assembly: { label: 'площадка', icon: new Path2D('M-5 -5H5V5H-5ZM-2 0H2M0 -2V2') },
  post: { label: 'опорный пункт', icon: new Path2D('M-4 6V-6L6 -3L-4 0') },
  site: { label: 'объект', icon: new Path2D('M0 -6L6 -3V3L0 6L-6 3V-3ZM-6 -3L0 0L6 -3M0 0V6') },
}
const rad = Math.PI / 180
function line(ctx, x, y, u, v) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(u, v)
  ctx.stroke()
}
function disk(ctx, x, y, r, fill, edge, width = 1) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (edge) {
    ctx.strokeStyle = edge
    ctx.lineWidth = width
    ctx.stroke()
  }
}
function chip(ctx, x, y, text, color = '#ffffff', viewportWidth) {
  ctx.font = '800 14px Manrope, sans-serif'
  const w = Math.ceil(ctx.measureText(text).width) + 22
  if (viewportWidth) x = clamp(x, w / 2 + 5, viewportWidth - w / 2 - 5)
  ctx.fillStyle = '#0b161df2'
  ctx.strokeStyle = color + '99'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.roundRect(x - w / 2, y - 14, w, 28, 8)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.fillText(text, x, y + 0.5)
}
function marker(ctx, p, x, y, selected, scale) {
  const color = C[p.side || p.group] || C.other
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  if (p.lastSeen) ctx.globalAlpha *= 0.6
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.shadowBlur = 6
  ctx.shadowColor = '#03070bd9'
  ctx.shadowOffsetY = 2
  if (p.kind === 'player') {
    const a = heading(p)
    disk(ctx, 0, 0, 23, '#0b433ba6', C.player + '88', 1.4)
    if (a === null) disk(ctx, 0, 0, 11, C.player, '#063829', 2)
    else {
      ctx.rotate(a * rad)
      ctx.fillStyle = C.player
      ctx.strokeStyle = '#073b32'
      ctx.lineWidth = 2.2
      const pointer = new Path2D('M0 -20 L14 15 L0 9 L-14 15Z')
      ctx.fill(pointer)
      ctx.stroke(pointer)
    }
  } else if (p.kind === 'ping') {
    disk(ctx, 0, 0, 22, C.ping + '33', C.ping + '99', 1.2)
    disk(ctx, 0, 0, 14, C.ping, '#48370b', 2)
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = '#282008'
    ctx.font = '800 22px Manrope, sans-serif'
    ctx.fillText('!', 0, 0)
  } else if (p.kind === 'zone') {
    disk(ctx, 0, 0, 26, color + '22', color + '88', 1)
    disk(ctx, 0, 0, 17, '#162329e8', color, 2)
    ctx.fillStyle = color
    ctx.font = '800 17px Manrope, sans-serif'
    ctx.fillText(p.label, 0, 0, 27)
  } else {
    if (p.group === 'enemy') {
      ctx.save()
      ctx.rotate(Math.PI / 4)
      ctx.beginPath()
      ctx.roundRect(-13, -13, 26, 26, 4)
      ctx.fillStyle = '#b93140'
      ctx.strokeStyle = p.blink ? '#fff' : '#ff8387'
      if (p.blink) ctx.lineWidth = 2.5
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    } else
      disk(ctx, 0, 0, p.group === 'ally' ? 14 : 11, p.group === 'ally' ? '#2168b3' : '#324451', color, 1.8)
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = '#fff'
    if (p.kind === 'tank') {
      ctx.save()
      ctx.scale(0.86, 0.86)
      ctx.translate(-12, -12)
      ctx.fill(tankPath)
      ctx.restore()
    } else if (p.kind === 'air') {
      ctx.save()
      ctx.rotate((heading(p) || 0) * rad)
      ctx.fill(new Path2D('M0 -10l2 7 8 5v2l-8-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-8 2v-2l8-5z'))
      ctx.restore()
    } else disk(ctx, 0, 0, 4, color)
  }
  if (selected) {
    ctx.shadowColor = '#000'
    ctx.shadowBlur = 3
    ctx.shadowOffsetY = 1
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    if (p.kind === 'zone') ctx.scale(1.25, 1.25)
    for (let i = 0; i < 4; i++) {
      ctx.beginPath()
      ctx.moveTo(-22, -13)
      ctx.lineTo(-22, -19)
      ctx.quadraticCurveTo(-22, -22, -19, -22)
      ctx.lineTo(-13, -22)
      ctx.stroke()
      ctx.rotate(Math.PI / 2)
    }
  }
  ctx.restore()
}

export class BattleMap {
  constructor(canvas, action) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false })
    this.action = action
    this.reset()
    new ResizeObserver(() => this.resize()).observe(canvas)
    this.bind()
    document.fonts.ready.then(() => this.draw())
  }
  reset() {
    this.cx = 0.5
    this.cy = 0.5
    this.zoom = 1
    this.initial = true
    this.follow = false
    this.hover = null
    this.drag = null
  }
  resize() {
    this.w = this.canvas.clientWidth
    this.h = this.canvas.clientHeight
    this.ratio = Math.min(2, window.devicePixelRatio || 1)
    this.canvas.width = this.w * this.ratio
    this.canvas.height = this.h * this.ratio
    this.draw()
  }
  background(url) {
    if (this.url === url) return
    this.image = null
    this.url = url
    clearTimeout(this.retry)
    this.canvas.dataset.image = url ? 'loading' : 'none'
    if (!url) return
    const load = () => {
      const img = new Image()
      img.onload = () => {
        if (this.url !== url) return
        this.image = img
        this.canvas.dataset.image = 'ready'
        this.draw()
      }
      img.onerror = () => {
        if (this.url !== url) return
        this.canvas.dataset.image = 'error'
        this.retry = setTimeout(load, 4000)
      }
      img.src = url
    }
    load()
  }
  set(model) {
    this.model = model
    if (!this.w || !this.h) this.resize()
    else this.draw()
  }
  geometry() {
    const { d, me } = this.model
    const contain = Math.min(this.w / d.w, this.h / d.h)
    this.base = Math.min(Math.max(this.w / d.w, this.h / d.h), contain * 1.65)
    this.min = contain / this.base
    // Until the first interaction, keep the full play area in view as the window changes size.
    if (this.initial && !this.model.demo) {
      const area = d.grid
      const inside =
        area &&
        (!me ||
          (me.x >= area.left &&
            me.x <= area.left + area.width &&
            me.y >= area.top &&
            me.y <= area.top + area.height))
      this.cx = inside ? area.left + area.width / 2 : 0.5
      this.cy = inside ? area.top + area.height / 2 : 0.5
      this.zoom = inside
        ? (Math.min(this.w / (d.w * area.width), this.h / (d.h * area.height)) * 0.9) / this.base
        : this.min
    }
    this.zoom = clamp(this.zoom, this.min, 12)
    this.unit = this.base * this.zoom
    this.mw = d.w * this.unit
    this.mh = d.h * this.unit
    if (this.follow && me) {
      this.cx = me.x
      this.cy = me.y
    }
    const margin = (size, viewport) => Math.min(0.5, viewport / size / 2)
    const mx = margin(this.mw, this.w),
      my = margin(this.mh, this.h)
    this.cx = clamp(this.cx, mx, 1 - mx)
    this.cy = clamp(this.cy, my, 1 - my)
    this.left = this.w / 2 - this.cx * this.mw
    this.top = this.h / 2 - this.cy * this.mh
  }
  pos(p) {
    return { x: this.left + p.x * this.mw, y: this.top + p.y * this.mh }
  }
  point(p) {
    return { x: (p.x - this.left) / this.mw, y: (p.y - this.top) / this.mh }
  }
  scale(by, pt = { x: this.w / 2, y: this.h / 2 }) {
    if (!this.model?.d) return
    this.initial = false
    const before = this.point(pt)
    this.zoom *= by
    this.geometry()
    const after = this.point(pt)
    this.cx += before.x - after.x
    this.cy += before.y - after.y
    this.draw()
  }
  fit() {
    this.reset()
    this.initial = false
    this.zoom = this.min || 1
    this.draw()
  }
  locate(p, follow = false) {
    if (!p) return
    this.initial = false
    this.follow = follow
    this.cx = p.x
    this.cy = p.y
    if (follow && this.zoom < 1.4) this.zoom = 1.4
    this.draw()
  }
  hit(pt) {
    const list = this.model?.visible || []
    let best = null,
      ping = null,
      pingRadius = 14 * this.markSize,
      nearest = 22 * this.markSize
    for (const p of list) {
      const q = this.pos(p),
        v = Math.hypot(pt.x - q.x, pt.y - q.y)
      if (p.kind === 'ping' && v <= pingRadius) {
        ping = p
        pingRadius = v
      }
      if (v <= nearest) {
        nearest = v
        best = p
      }
    }
    return ping || best
  }
  bind() {
    const c = this.canvas,
      pointers = new Map()
    const local = (e) => {
      const box = c.getBoundingClientRect()
      return { x: e.clientX - box.left, y: e.clientY - box.top }
    }
    const gap = () => {
      const [a, b] = pointers.values()
      return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
    }
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        this.scale(Math.exp(-clamp(e.deltaY, -150, 150) * 0.002), local(e))
      },
      { passive: false },
    )
    c.addEventListener('pointerdown', (e) => {
      if (!this.model?.d || e.button !== 0) return
      c.setPointerCapture(e.pointerId)
      const p = local(e)
      pointers.set(e.pointerId, p)
      this.drag = { p, cx: this.cx, cy: this.cy, moved: pointers.size > 1 }
      if (pointers.size === 2) this.gap = gap()
    })
    c.addEventListener('pointermove', (e) => {
      if (!this.model?.d) return
      const p = local(e)
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p)
      if (pointers.size === 2) {
        const [a, b] = pointers.values()
        const g = gap()
        this.scale(g / this.gap, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
        this.gap = g
      } else if (this.drag && pointers.size === 1) {
        const dx = p.x - this.drag.p.x,
          dy = p.y - this.drag.p.y
        if (Math.hypot(dx, dy) > 4) this.drag.moved = true
        if (this.drag.moved) {
          this.initial = false
          this.follow = false
          this.hover = null
          c.style.cursor = 'grabbing'
          this.cx = this.drag.cx - dx / this.mw
          this.cy = this.drag.cy - dy / this.mh
          this.draw()
        }
      } else {
        this.hover = e.pointerType === 'touch' ? null : p
        c.style.cursor = this.hit(p) && this.model.me ? 'pointer' : 'grab'
        this.draw()
      }
    })
    const release = (e) => {
      pointers.delete(e.pointerId)
      if (e.type === 'pointerup' && this.drag && !this.drag.moved && this.model?.d) {
        const raw = local(e),
          pt = this.point(raw)
        const p = this.hit(raw)
        if (p && onMap(pt) && this.model.me) this.action('click', { p })
      }
      this.drag =
        pointers.size === 1
          ? { p: pointers.values().next().value, cx: this.cx, cy: this.cy, moved: true }
          : null
      this.hover = null
      c.style.cursor = ''
      this.draw()
    }
    c.addEventListener('pointerup', release)
    c.addEventListener('pointercancel', release)
    c.addEventListener('pointerleave', () => {
      this.hover = null
      this.draw()
    })
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.action('cancel')
    })
  }
  grid(ctx, d) {
    if (!d.gx) return
    ctx.save()
    ctx.font = '800 12px Manrope, sans-serif'
    ctx.fillStyle = '#f0f6f7dd'
    ctx.strokeStyle = '#e6edec44'
    ctx.lineWidth = 1
    const area = d.grid ?? { left: 0, top: 0, width: 1, height: 1 }
    const left = this.left + area.left * this.mw
    const top = this.top + area.top * this.mh
    const width = area.width * this.mw,
      height = area.height * this.mh
    ctx.beginPath()
    ctx.rect(left, top, width, height)
    ctx.clip()
    for (const horizontal of [false, true]) {
      const step = horizontal ? d.gy * this.mh : d.gx * this.mw
      const start = horizontal ? top : left
      const size = horizontal ? height : width
      const count = Math.max(1, Math.ceil(size / step - 1e-9))
      for (let i = 0; i <= count; i++) {
        const offset = Math.min(i * step, size)
        const k = Math.round(start + offset) + 0.5
        if (step >= 20) {
          if (horizontal) line(ctx, left, k, left + width, k)
          else line(ctx, k, top, k, top + height)
        }
        if (i === count || step < 34) continue
        const center = k + Math.min(step, size - offset) / 2
        ctx.save()
        ctx.shadowBlur = 4
        ctx.shadowColor = '#000'
        if (horizontal) ctx.fillText(rowName(i), Math.max(0, left) + 14, center)
        else ctx.fillText(i + 1, center, Math.max(0, top) + 13)
        ctx.restore()
      }
    }
    ctx.restore()
  }
  // References are drawn separately from live objects. Clusters exist only in
  // screen coordinates for this frame and never enter selection or tracking.
  references(ctx, points) {
    const scale = clamp(this.markSize, 0.86, 1.16)
    const spacing = 34 * scale
    const groups = []
    for (const p of points) {
      if (!onMap(p) || !Object.hasOwn(referenceKinds, p.kind)) continue
      const { x, y } = this.pos(p)
      if (x < -16 || y < -16 || x > this.w + 16 || y > this.h + 16) continue
      const group = groups.find((g) => Math.abs(g.x - x) < spacing && Math.abs(g.y - y) < spacing)
      if (group) {
        group.count++
        group.x += (x - group.x) / group.count
        group.y += (y - group.y) / group.count
        group.kinds.add(p.kind)
      } else groups.push({ x, y, count: 1, kinds: new Set([p.kind]) })
    }
    let hint
    for (const { x, y, count, kinds } of groups) {
      const hover =
        !this.drag &&
        this.hover &&
        (Math.hypot(this.hover.x - x, this.hover.y - y) < 15 * scale ||
          Math.hypot(this.hover.x - x - 10 * scale, this.hover.y - y + 10 * scale) <= 6 * scale)
      const entries = [...kinds].map((kind) => referenceKinds[kind])
      if (hover) {
        const names = entries.map((entry) => entry.label).join(', ')
        hint =
          'Возможно · ' +
          (entries.length > 2 || (entries.length > 1 && this.w < 390)
            ? 'группа из ' + count + ' точек'
            : names)
      }
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(scale, scale)
      ctx.lineJoin = 'round'
      ctx.lineWidth = 1.5
      ctx.strokeStyle = hover ? '#ffdbd1' : referenceColor
      ctx.fillStyle = hover ? '#482c31' : '#271f26dc'
      ctx.setLineDash([3.5, 2.5])
      ctx.beginPath()
      ctx.roundRect(-11, -11, 22, 22, 6)
      ctx.fill()
      ctx.stroke()
      ctx.setLineDash([])
      if (count === 1) ctx.stroke(entries[0].icon)
      else {
        ctx.fillStyle = '#ffd2c8'
        ctx.font = '800 12px Manrope, sans-serif'
        ctx.fillText(String(count), 0, 0, 17)
      }
      disk(ctx, 10, -10, 6, referenceColor, '#331e24')
      ctx.fillStyle = '#331e24'
      ctx.font = '800 10px Manrope, sans-serif'
      ctx.fillText('?', 10, -10)
      ctx.restore()
    }
    return hint
  }
  runways(ctx, fields) {
    const { me, visible } = this.model
    const placed = []
    for (const field of fields) {
      if (!field || ![field.sx, field.sy, field.ex, field.ey].every(Number.isFinite)) continue
      const start = this.pos({ x: field.sx, y: field.sy })
      const end = this.pos({ x: field.ex, y: field.ey })
      const dx = end.x - start.x,
        dy = end.y - start.y
      const length = Math.hypot(dx, dy)
      if (
        !length ||
        Math.max(start.x, end.x) < -10 ||
        Math.min(start.x, end.x) > this.w + 10 ||
        Math.max(start.y, end.y) < -10 ||
        Math.min(start.y, end.y) > this.h + 10
      )
        continue
      const x = (start.x + end.x) / 2,
        y = (start.y + end.y) / 2
      // At overview scale a short strip becomes an oriented symbol. Keep
      // the nearest one in clusters, preserving the order from telemetry.
      if (length < 28 && placed.some((p) => Math.hypot(p.x - x, p.y - y) < 25)) continue
      const nearest = me && field === fields[0]
      const color = nearest ? C.player : '#a7cef4'
      const half = Math.max(length / 2, nearest ? 10 : 7)
      const width = clamp(length * 0.08, nearest ? 8 : 6, nearest ? 13 : 10)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(Math.atan2(dy, dx))
      ctx.fillStyle = '#0c1b25ed'
      ctx.strokeStyle = color
      ctx.lineWidth = nearest ? 1.7 : 1.15
      ctx.beginPath()
      ctx.roundRect(-half, -width / 2, half * 2, width, 1.5)
      ctx.fill()
      ctx.stroke()
      ctx.lineWidth = 1.2
      if (length > 34) {
        for (const edge of [-half + 3, half - 3]) line(ctx, edge, 2 - width / 2, edge, width / 2 - 2)
      }
      ctx.setLineDash(length > 34 ? [5, 4] : [3, 2])
      const inset = length > 34 ? 6 : 2
      line(ctx, -half + inset, 0, half - inset, 0)
      ctx.restore()
      placed.push({ x, y, dx, dy, nearest })
      if (placed.length >= 24) break
    }
    const main = placed[0]
    if (!main?.nearest) return
    const length = Math.hypot(main.dx, main.dy)
    const nx = -main.dy / length,
      ny = main.dx / length
    const offset = 11 + 19 * Math.abs(nx) + 9 * Math.abs(ny)
    const occupied = [...placed, this.pos(me), ...visible.map((p) => this.pos(p))]
    for (const side of [1, -1]) {
      const x = main.x + nx * offset * side
      const y = main.y + ny * offset * side
      if (
        x < Math.max(0, this.left) + 21 ||
        x > Math.min(this.w, this.left + this.mw) - 21 ||
        y < Math.max(0, this.top) + 11 ||
        y > Math.min(this.h, this.top + this.mh) - 11 ||
        occupied.some((p) => p !== main && Math.abs(p.x - x) < 38 && Math.abs(p.y - y) < 29)
      )
        continue
      ctx.save()
      ctx.fillStyle = '#0b161de6'
      ctx.beginPath()
      ctx.roundRect(x - 19, y - 9, 38, 18, 5)
      ctx.fill()
      ctx.fillStyle = C.player
      ctx.font = '800 11px Manrope, sans-serif'
      ctx.fillText('ВПП', x, y)
      ctx.restore()
      break
    }
  }
  draw() {
    if (!this.model || !this.w || !this.h) return
    const { d, me, target, settings: s, visible, trail, estimated } = this.model
    const ctx = this.ctx
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#101a21'
    ctx.fillRect(0, 0, this.w, this.h)
    if (!d) return
    this.geometry()
    this.markSize = (this.w < 550 ? 0.86 : 1) * s.size
    ctx.save()
    ctx.beginPath()
    ctx.rect(this.left, this.top, this.mw, this.mh)
    ctx.clip()
    if (this.image) {
      ctx.drawImage(this.image, this.left, this.top, this.mw, this.mh)
      ctx.fillStyle = 'rgba(4,14,22,' + s.shade * 0.01 + ')'
      ctx.fillRect(0, 0, this.w, this.h)
    }
    const edge = ctx.createRadialGradient(
      this.w / 2,
      this.h / 2,
      0,
      this.w / 2,
      this.h / 2,
      Math.hypot(this.w, this.h) / 2,
    )
    edge.addColorStop(0.4, '#05101700')
    edge.addColorStop(1, '#040f19a6')
    ctx.fillStyle = edge
    ctx.fillRect(0, 0, this.w, this.h)
    if (s.grid) this.grid(ctx, d)
    const refs = this.model.referencePoints
    const referenceHint = refs?.length && this.references(ctx, refs)
    if (this.model.runways?.length) this.runways(ctx, this.model.runways)
    if (this.model.air && s.airLabels) {
      const previous = []
      for (const p of visible) {
        if (!p.gameLabel || previous.length >= 8) continue
        const q = this.pos(p)
        if (
          q.x < 0 ||
          q.y < 38 ||
          q.x > this.w ||
          q.y > this.h ||
          previous.some((t) => Math.abs(t.x - q.x) < 154 && Math.abs(t.y - q.y) < 38)
        )
          continue
        previous.push(q)
        ctx.save()
        chip(
          ctx,
          q.x,
          q.y - 30,
          p.gameLabel.length > 17 ? p.gameLabel.slice(0, 16) + '…' : p.gameLabel,
          '#d7e6f7',
          this.w,
        )
        ctx.restore()
      }
    }
    const a = me && this.pos(me),
      b = target && this.pos(target)
    if (a) {
      if (s.trail && trail.length > 1) {
        ctx.beginPath()
        for (const pt of trail) {
          const q = this.pos(pt)
          ctx.lineTo(q.x, q.y)
        }
        ctx.strokeStyle = '#69edc5aa'
        ctx.lineWidth = 2
        ctx.stroke()
      }
      if (s.rings) {
        ctx.save()
        ctx.setLineDash([6, 6])
        for (const n of this.model.air
          ? [1000, 2000, 5000, 10000, 20000, 50000, 100000]
          : [250, 500, 1000, 1500, 2000]) {
          const r = n * this.unit
          if (r < 42 || r > Math.hypot(this.w, this.h) * 1.5) continue
          disk(ctx, a.x, a.y, r, null, '#eafffda6', 1)
          ctx.font = '700 11px Manrope, sans-serif'
          ctx.fillStyle = '#e4fffc'
          ctx.shadowColor = '#000'
          ctx.shadowBlur = 3
          ctx.fillText(this.model.air ? lengthText(n, s.auto) : n + ' м', a.x, a.y - r - 9)
        }
        ctx.restore()
      }
      const theta = heading(me)
      if (s.beam && s.own && theta !== null) {
        ctx.save()
        ctx.translate(a.x, a.y)
        ctx.rotate(theta * rad)
        const beam = ctx.createLinearGradient(0, 0, 0, -115)
        beam.addColorStop(0, '#3dffc369')
        beam.addColorStop(1, '#3dffc300')
        ctx.fillStyle = beam
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.lineTo(-49, -115)
        ctx.lineTo(49, -115)
        ctx.fill()
        ctx.restore()
      }
    }
    const link = (u, v, color) => {
      ctx.save()
      ctx.strokeStyle = '#06131588'
      ctx.lineWidth = 4
      line(ctx, u.x, u.y, v.x, v.y)
      ctx.setLineDash([8, 5])
      ctx.strokeStyle = color
      ctx.lineWidth = 2.3
      line(ctx, u.x, u.y, v.x, v.y)
      ctx.restore()
    }
    if (a && b && s.line) link(a, b, s.accent)
    for (const p of visible) {
      if (p === target || p.kind === 'ping') continue
      const q = this.pos(p)
      marker(ctx, p, q.x, q.y, false, this.markSize)
    }
    if (b && target.kind !== 'ping') marker(ctx, target, b.x, b.y, true, this.markSize)
    if (a && s.own) marker(ctx, me, a.x, a.y, false, this.markSize)
    const label = (u, v, m, color) => {
      let x = (u.x + v.x) / 2,
        y = (u.y + v.y) / 2
      if (Math.hypot(u.x - v.x, u.y - v.y) < 160) y = Math.min(u.y, v.y) - 43
      chip(ctx, x, y, (estimated || target.estimated ? '≈ ' : '') + lengthText(m, s.auto), color)
    }
    if (a && b && s.range) label(a, b, distance(me, target, d), target.kind === 'ping' ? C.ping : s.accent)
    for (const p of visible) {
      if (p === target || p.kind !== 'ping') continue
      const q = this.pos(p)
      marker(ctx, p, q.x, q.y, false, this.markSize)
    }
    if (b && target.kind === 'ping') marker(ctx, target, b.x, b.y, true, this.markSize)
    ctx.restore()
    if (this.hover && !this.drag && onMap(this.point(this.hover))) {
      const p = this.hit(this.hover)
      const y = this.hover.y < 60 ? this.hover.y + 38 : this.hover.y - 38
      const overPlayer =
        s.own && a && Math.hypot(a.x - this.hover.x, a.y - this.hover.y) < 23 * this.markSize
      if (!p && referenceHint && !overPlayer) {
        chip(ctx, this.hover.x, y, referenceHint, referenceColor, this.w)
      } else if (p || (me && s.cursor)) {
        const point = this.point(this.hover)
        const where = sector(p || point, d)
        const label = p?.lastSeen ? 'Последняя отметка' : p ? p.name : where === '—' ? '' : where
        const ping = p?.kind === 'ping'
        const toMarker = ping || p?.blink
        let detail = where === '—' ? '' : where
        if (me && (s.cursor || toMarker)) {
          detail =
            (p && !toMarker ? 'До курсора ' : '') +
            (estimated || p?.estimated ? '≈ ' : '') +
            lengthText(distance(me, toMarker ? p : point, d), s.auto)
        }
        const text = [label, detail].filter(Boolean).join('  ·  ')
        chip(ctx, this.hover.x, y, text, ping ? C.ping : p ? '#ffffff' : s.accent, this.w)
      }
    }
    const meters = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000]
      .filter((n) => n * this.unit <= Math.min(116, this.w / 4))
      .at(-1)
    if (meters && s.scale) {
      ctx.save()
      const x = this.w - 25,
        y = this.h - 23,
        w = meters * this.unit
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 2
      ctx.shadowColor = '#000'
      ctx.shadowBlur = 4
      ctx.beginPath()
      ctx.moveTo(x - w, y - 5)
      ctx.lineTo(x - w, y)
      ctx.lineTo(x, y)
      ctx.lineTo(x, y - 5)
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.font = '800 12px Manrope, sans-serif'
      ctx.fillText(lengthText(meters, true), x - w / 2, y - 15)
      ctx.restore()
    }
  }
}
