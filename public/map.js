import { clamp, distance, heading, onMap, rowName, sector, lengthText } from './logic.js'
import { tank } from './icons.js'
const tankPath = new Path2D(tank)
const C = { enemy: '#ff6469', ally: '#61adff', other: '#d3dce5', player: '#52f1c7', pin: '#ffd179' }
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
function chip(ctx, x, y, text, color = '#fff') {
  ctx.font = '800 14px Manrope, sans-serif'
  const w = Math.ceil(ctx.measureText(text).width) + 22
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
  const color = C[p.kind === 'pin' ? 'pin' : p.side || p.group] || C.other
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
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
  } else if (p.kind === 'zone') {
    disk(ctx, 0, 0, 26, color + '22', color + '88', 1)
    disk(ctx, 0, 0, 17, '#162329e8', color, 2)
    ctx.fillStyle = color
    ctx.font = '800 17px Manrope, sans-serif'
    ctx.fillText(p.label, 0, 0, 27)
  } else if (p.kind === 'pin') {
    ctx.fillStyle = p.group === 'enemy' ? C.enemy : C.pin
    ctx.strokeStyle = p.group === 'enemy' ? '#611b2b' : '#4a3825'
    const pin = new Path2D('M0 5C-3 0-13 -6-13 -15a13 13 0 0 1 26 0C13 -6 3 0 0 5Z')
    ctx.fill(pin)
    ctx.stroke(pin)
    disk(ctx, 0, -15, 4.7, '#342c20')
  } else {
    if (p.group === 'enemy') {
      ctx.save()
      ctx.rotate(Math.PI / 4)
      ctx.beginPath()
      ctx.roundRect(-13, -13, 26, 26, 4)
      ctx.fillStyle = '#b93140'
      ctx.strokeStyle = '#ff8387'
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
    if (p.kind === 'pin') ctx.translate(0, -12)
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
    this.zoom = this.min || 1
    this.draw()
  }
  locate(p, follow = false) {
    if (!p) return
    this.follow = follow
    this.cx = p.x
    this.cy = p.y
    if (follow && this.zoom < 1.4) this.zoom = 1.4
    this.draw()
  }
  hit(pt) {
    const list = this.model?.visible || []
    let best = null,
      nearest = 22 * this.markSize
    for (const p of list) {
      const q = this.pos(p),
        v = Math.hypot(pt.x - q.x, pt.y - q.y + (p.kind === 'pin' ? 10 : 0))
      if (v <= nearest) {
        nearest = v
        best = p
      }
    }
    return best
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
          this.follow = false
          this.hover = null
          c.style.cursor = 'grabbing'
          this.cx = this.drag.cx - dx / this.mw
          this.cy = this.drag.cy - dy / this.mh
          this.draw()
        }
      } else {
        this.hover = p
        c.style.cursor = this.model.tool ? 'crosshair' : this.hit(p) ? 'pointer' : 'grab'
        this.draw()
      }
    })
    const release = (e) => {
      pointers.delete(e.pointerId)
      if (e.type === 'pointerup' && this.drag && !this.drag.moved && this.model?.d) {
        const raw = local(e),
          pt = this.point(raw)
        if (onMap(pt)) this.action('click', { pt, p: this.hit(raw), shift: e.shiftKey })
      }
      this.drag = null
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
    const stepX = d.gx * this.mw,
      stepY = d.gy * this.mh
    for (const horizontal of [false, true]) {
      const step = horizontal ? stepY : stepX
      const origin = horizontal ? this.top : this.left
      const limit = horizontal ? this.h : this.w
      const count = Math.ceil(1 / (horizontal ? d.gy : d.gx))
      for (let i = 0; i <= count; i++) {
        const k = Math.round(origin + i * step) + 0.5
        if (k < -step || k > limit) continue
        if (step >= 20) {
          if (horizontal) line(ctx, 0, k, this.w, k)
          else line(ctx, k, 0, k, this.h)
        }
        if (i === count || step < 34) continue
        ctx.save()
        ctx.shadowBlur = 4
        ctx.shadowColor = '#000'
        const remaining = (horizontal ? this.mh : this.mw) - i * step
        const center = k + Math.min(step, remaining) / 2
        if (horizontal) ctx.fillText(rowName(i), Math.max(0, this.left) + 14, center)
        else ctx.fillText(i + 1, center, Math.max(0, this.top) + 13)
        ctx.restore()
      }
    }
    ctx.restore()
  }
  draw() {
    if (!this.model || !this.w || !this.h) return
    const { d, me, target, settings: s, visible, trail, ruler, tool } = this.model
    const cursor = document.getElementById('cursor')
    cursor.hidden = true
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
        for (const n of [250, 500, 1000, 1500, 2000]) {
          const r = n * this.unit
          if (r < 42 || r > Math.hypot(this.w, this.h) * 1.5) continue
          disk(ctx, a.x, a.y, r, null, '#eafffda6', 1)
          ctx.font = '700 11px Manrope, sans-serif'
          ctx.fillStyle = '#e4fffc'
          ctx.shadowColor = '#000'
          ctx.shadowBlur = 3
          ctx.fillText(n + ' м', a.x, a.y - r - 9)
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
      if (p === target) continue
      const q = this.pos(p)
      marker(ctx, p, q.x, q.y, false, this.markSize)
    }
    if (b) marker(ctx, target, b.x, b.y, true, this.markSize)
    if (a && s.own) marker(ctx, me, a.x, a.y, false, this.markSize)
    const label = (u, v, m, color) => {
      let x = (u.x + v.x) / 2,
        y = (u.y + v.y) / 2
      if (Math.hypot(u.x - v.x, u.y - v.y) < 160) y = Math.min(u.y, v.y) - 43
      chip(ctx, x, y, lengthText(m, s.auto), color)
    }
    if (a && b && s.range) label(a, b, distance(me, target, d), s.accent)
    if (ruler.length) {
      const points = ruler.map((p) => this.pos(p))
      if (this.hover && onMap(this.point(this.hover))) points.push(this.hover)
      for (let i = 1; i < points.length; i++) {
        const u = points[i - 1],
          v = points[i]
        link(u, v, C.pin)
        if (i === points.length - 1 && Math.hypot(u.x - v.x, u.y - v.y) > 36)
          label(u, v, distance(this.point(u), this.point(v), d), C.pin)
      }
      for (const pt of points) disk(ctx, pt.x, pt.y, 5, C.pin, '#463821', 2)
    }
    if (this.hover && !tool && !this.drag && onMap(this.point(this.hover))) {
      const p = this.hit(this.hover)
      if (p)
        chip(
          ctx,
          clamp(this.hover.x, 85, this.w - 85),
          Math.max(19, this.hover.y - 45),
          p.name + '  ·  ' + sector(p, d),
        )
      if (me && s.cursor && !p) {
        cursor.hidden = false
        const pt = this.point(this.hover)
        cursor.textContent = sector(pt, d) + '   ·   ' + lengthText(distance(me, pt, d), s.auto)
        cursor.style.left = clamp(this.hover.x + 18, 5, this.w - 138) + 'px'
        cursor.style.top = (this.hover.y > 64 ? this.hover.y - 41 : this.hover.y + 13) + 'px'
      }
    }
    ctx.restore()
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
