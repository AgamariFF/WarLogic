// An entirely synthetic exercise. Positions are functions of time so the demo
// is deterministic and can also be used as a known test fixture.
const info = {
  valid: true,
  map_min: [-1400, -1400],
  map_max: [1400, 1400],
  grid_steps: [350, 350],
  map_generation: 1,
}
const mission = {
  status: 'running',
  objectives: [
    { primary: true, status: 'in_progress', text: 'Удерживайте две из трёх точек на карте' },
    { primary: false, status: 'completed', text: 'Доберитесь до точки A' },
  ],
}
const hud = {
  events: [
    { id: 1, time: 8, msg: 'Начались учения' },
    { id: 2, time: 44, msg: 'Союзники захватили точку A' },
    { id: 3, time: 76, msg: 'Противник захватил точку C' },
    { id: 4, time: 93, msg: 'Идёт захват точки B' },
  ],
  damage: [{ id: 1, time: 89, msg: 'Повреждена гусеница союзной машины' }],
}
const chat = [
  { id: 1, time: 59, sender: 'Экипаж 2', msg: 'Встречаемся у моста.' },
  { id: 2, time: 67, sender: 'Экипаж 1', msg: 'Принято!' },
]
export function demo(t, air = false) {
  const objects = []
  function put(icon, x, y, color, dir = 0, type = 'tank', label) {
    objects.push({
      id: objects.length,
      icon,
      type,
      x,
      y,
      color,
      dx: Math.sin((dir * Math.PI) / 180),
      dy: -Math.cos((dir * Math.PI) / 180),
      label,
    })
  }
  put(
    'Player',
    0.38 + 0.011 * Math.sin(t * 0.16),
    0.623 - 0.014 * Math.sin(t * 0.14),
    '#41ddac',
    38 + 8 * Math.sin(t * 0.09),
  )
  const groundTime = air ? 0 : t
  put(
    'MediumTank',
    0.612 - 0.013 * Math.sin(groundTime * 0.15),
    0.423 + 0.014 * Math.sin(groundTime * 0.17),
    'red',
    226,
  )
  put('HeavyTank', 0.307 + 0.012 * Math.sin(groundTime * 0.09), 0.276, 'red', 155)
  put('LightTank', 0.72, 0.6 + 0.026 * Math.sin(groundTime * 0.2), 'red', 338)
  put('TankDestroyer', 0.795, 0.345, 'red', 270)
  put('MediumTank', 0.525 + 0.012 * Math.sin(groundTime * 0.13), 0.236, 'red', 90)
  put('Tank', 0.25, 0.515 + 0.018 * Math.sin(groundTime * 0.11), 'blue', 22)
  put('MediumTank', 0.181, 0.647, 'blue', 57)
  put('LightTank', 0.557 + 0.02 * Math.sin(groundTime * 0.12), 0.677, 'blue', 44)
  put('HeavyTank', 0.277, 0.74, 'blue', 30)
  put('TankDestroyer', 0.35, 0.392, 'blue', 82)
  put('Tank', 0.636, 0.761, 'blue', 308)
  put('MediumTank', 0.123, 0.424, 'blue', 65)
  put('capture_zone', 0.215, 0.386, 'blue', 0, 'capture_zone', 'A')
  put('capture_zone', 0.549, 0.568, 'white', 0, 'capture_zone', 'B')
  put('capture_zone', 0.768, 0.487, 'red', 0, 'capture_zone', 'C')
  if (air) {
    for (const [i, p] of objects.entries()) {
      if (p.type !== 'tank') continue
      p.type = 'aircraft'
      if (i) p.icon = i % 4 ? 'fighter' : 'bomber'
      const angle = i
        ? t * 0.09 + i
        : Math.PI / 4 + (462 * t + 288 * (1 - Math.cos(t / 16))) / (3.6 * 25600 * 0.08)
      p.dx = Math.cos(angle)
      p.dy = -Math.sin(angle)
      if (i) {
        p.x += 0.05 * Math.sin(angle)
        p.y += 0.05 * Math.cos(angle)
      } else {
        p.x = 0.38 + 0.08 * (Math.sin(angle) - Math.SQRT1_2)
        p.y = 0.623 + 0.08 * (Math.cos(angle) - Math.SQRT1_2)
      }
    }
    objects.splice(-3)
    objects.push(
      { type: 'airfield', color: 'blue', sx: 0.535, sy: 0.822, ex: 0.603, ey: 0.767 },
      { type: 'airfield', color: 'blue', sx: 0.683, sy: 0.193, ex: 0.732, ey: 0.246 },
      { type: 'airfield', color: 'blue', sx: 0.386, sy: 0.72, ex: 0.395, ey: 0.725 },
    )
    objects.push({ icon: 'respawn_base_fighter', type: 'base', x: 0.21, y: 0.79, color: 'blue' })
    return {
      at: Math.round(t * 1000),
      online: true,
      info: { ...info, map_min: [-12800, -12800], map_max: [12800, 12800], grid_steps: [3200, 3200] },
      objects,
      mission: {
        status: 'running',
        objectives: [{ status: 'in_progress', text: 'Пройдите учебный маршрут и вернитесь на аэродром' }],
      },
      hud: { events: [{ time: 5, id: 1, msg: 'Начался учебный полёт' }], damage: [] },
      chat: [],
      errors: [],
    }
  }
  if (t % 14 >= 1 && t % 14 < 9) put('map_ping', 0.354, 0.423, 'yellow', 0, 'map_ping', '!')
  if (t % 14 >= 1 && t % 14 < 9) {
    objects[4].blink = true
    if (t % 1 >= 0.5) objects.splice(4, 1)
  }
  return {
    at: Math.round(t * 1000),
    online: true,
    info,
    objects,
    mission,
    hud,
    chat,
    errors: [],
    state: { valid: true, 'H, m': 36, 'RPM 1': Math.round(1550 + Math.cos(t * 0.56) * 110) },
    indicators: { valid: true, type: 'ground', compass: Math.round(38 + 8 * Math.sin(t * 0.09)) },
  }
}
