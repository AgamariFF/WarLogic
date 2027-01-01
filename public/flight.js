// Only fields with known units are converted into instruments. For example,
// the cockpit's raw "speed" is not interchangeable with "IAS, km/h".
const motion = [
  ['ias', 'Приборная IAS', 'IAS, km/h', ' км/ч'],
  ['tas', 'Истинная TAS', 'TAS, km/h', ' км/ч'],
  ['mach', 'Число Маха', 'M', '', 2],
  ['altitude', 'Высота', 'H, m', ' м'],
  ['climb', 'Верт. скорость', 'Vy, m/s', ' м/с', 1],
  ['g', 'Перегрузка', 'Ny', ' g', 1],
  ['aoa', 'Угол атаки', 'AoA, deg', '°', 1],
  ['slip', 'Скольжение', 'AoS, deg', '°', 1],
  ['rollRate', 'Скорость крена', 'Wx, deg/s', '°/с', 1],
]
const controls = [
  ['gear', 'Шасси', 'gear, %'],
  ['flaps', 'Закрылки', 'flaps, %'],
  ['airbrake', 'Возд. тормоз', 'airbrake, %'],
  ['aileron', 'Элероны', 'aileron, %'],
  ['elevator', 'Руль высоты', 'elevator, %'],
  ['rudder', 'Руль курса', 'rudder, %'],
]
const engines = [
  ['throttle', 'РУД', 'throttle #, %', ' %'],
  ['rpm', 'Обороты', 'RPM #', ' об/мин'],
  ['oil', 'Масло', 'oil temp #, C', ' °C'],
  ['water', 'Вода', 'water temp #, C', ' °C'],
  ['power', 'Мощность', 'power #, hp', ' л. с.'],
  ['thrust', 'Тяга', 'thrust #, kgs', ' кгс'],
  ['pressure', 'Наддув', 'manifold pressure #, atm', ' атм', 2],
  ['pitch', 'Шаг винта', 'pitch #, deg', '°', 1],
  ['mixture', 'Смесь', 'mixture #, %', ' %'],
  ['radiator', 'Радиатор', 'radiator #, %', ' %'],
  ['efficiency', 'КПД', 'efficiency #, %', ' %'],
]

function format(n, digits = 0) {
  return String(Number(n.toFixed(digits))).replace('.', ',')
}

function duration(seconds) {
  const mins = Math.floor(seconds / 60)
  if (mins >= 60) return Math.floor(mins / 60) + ' ч ' + (mins % 60) + ' мин'
  return mins ? mins + ' мин ' + (seconds % 60) + ' с' : seconds + ' с'
}

// Slope over a rolling sample compensates for whole-kg readings and irregular
// poll times. One sudden drop by itself is insufficient evidence of a rate.
function consumption(samples) {
  const first = samples[0],
    last = samples.at(-1)
  if (samples.length < 5 || last.at - first.at < 12000) return
  let t = 0,
    m = 0,
    tt = 0,
    tm = 0,
    drops = 0,
    changed = first.at
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]
    const x = (sample.at - first.at) / 1000,
      y = first.kg - sample.kg
    t += x
    m += y
    tt += x * x
    tm += x * y
    if (i && sample.kg < samples[i - 1].kg) {
      drops++
      changed = sample.at
    }
  }
  if (drops < 2 || last.at - changed > 20000) return
  const rate = (tm - (t * m) / samples.length) / (tt - (t * t) / samples.length)
  if (Number.isFinite(rate) && rate > 0) return rate
}

export class FlightComputer {
  #rows = []
  #samples = []
  #source = ''

  update(data) {
    this.#rows = []
    if (!data || data.online === false || data.info?.valid === false) {
      this.#samples = []
      return
    }
    const s = data.state?.valid === true ? data.state : {}
    const i = data.indicators?.valid === true ? data.indicators : {}
    const add = (group, key, label, value) => this.#rows.push({ key, label, value, group })
    const numeric = (group, key, label, n, unit, digits) => {
      if (Number.isFinite(n)) add(group, key, label, format(n, digits) + unit)
    }
    for (const [key, label, field, unit, digits] of motion) {
      numeric('motion', key, label, s[field], unit, digits)
    }
    const heading = Number.isFinite(i.compass) ? ((Math.round(i.compass) % 360) + 360) % 360 : null
    numeric('motion', 'heading', 'Курс', heading, '°')

    let fuelPct = null,
      fuelSeconds = null
    const kg = s['Mfuel, kg'],
      total = s['Mfuel0, kg']
    if (Number.isFinite(kg) && kg >= 0) {
      numeric('fuel', 'fuelKg', 'Топливо', kg, ' кг', 1)
      if (Number.isFinite(total) && total > 0 && kg <= total) {
        fuelPct = Number(((kg / total) * 100).toFixed(1))
        numeric('fuel', 'fuelPct', 'Доля топлива', fuelPct, ' %', 1)
      }
    }
    const source = JSON.stringify(
      [
        i.type,
        s.type,
        total,
        data.info?.map_generation,
        data.info?.map_min?.[0],
        data.info?.map_min?.[1],
        data.info?.map_max?.[0],
        data.info?.map_max?.[1],
      ].map((value) => (typeof value === 'string' || Number.isFinite(value) ? value : null)),
    )
    const rate = this.#sample(source, data.at, kg)
    if (rate && Number.isFinite(rate * 60)) {
      const burn = rate * 60 < 0.01 ? '< 0,01' : '≈ ' + format(rate * 60, 2)
      add('fuel', 'fuelRate', 'Расход', burn + ' кг/мин')
      const seconds = Math.round(kg / rate)
      if (Number.isSafeInteger(seconds)) {
        fuelSeconds = seconds
        add('fuel', 'fuelTime', 'Хватит на', '≈ ' + duration(seconds))
      }
    }

    for (let n = 1; n <= 16; n++) {
      for (const [key, label, field, unit, digits] of engines) {
        numeric('engine', key + n, label + ' ' + n, s[field.replace('#', n)], unit, digits)
      }
    }
    for (const [key, label, field] of controls) numeric('extra', key, label, s[field], ' %')
    // The dashboard can reuse these readings without parsing display strings.
    return { source, heading, fuelPct, fuelSeconds }
  }

  #sample(source, at, kg) {
    if (!Number.isFinite(kg) || kg <= 0 || !Number.isFinite(at)) {
      this.#samples = []
      return
    }
    const prev = this.#samples.at(-1)
    if (source !== this.#source || (prev && (kg > prev.kg || at < prev.at || at - prev.at > 10000))) {
      this.#samples = []
    }
    this.#source = source
    this.#samples = this.#samples.filter((p) => at - p.at <= 60000)
    if (!this.#samples.length || at - prev.at >= 200) this.#samples.push({ at, kg })
    return consumption(this.#samples)
  }

  metrics() {
    return this.#rows.map((row) => ({ ...row }))
  }
}

// Independent, synthetic readings. Time is in seconds, just like demo(t).
export function flightDemo(t = 0) {
  const wave = Math.sin(t / 16),
    rpm = 2450 + 100 * wave
  const tas = 462 + 18 * wave,
    h = 2350 + 180 * Math.sin(t / 24)
  return {
    state: {
      valid: true,
      'IAS, km/h': Math.round(tas * 0.89),
      'TAS, km/h': Math.round(tas),
      M: tas / 1188,
      'H, m': Math.round(h),
      'Vy, m/s': 7.5 * Math.cos(t / 24),
      Ny: 1 + 0.26 * Math.sin(t / 7),
      'AoA, deg': 4.2 + wave,
      'AoS, deg': 0.5 * wave,
      'Wx, deg/s': 3 * Math.cos(t / 12),
      'Mfuel, kg': 327 - (t % 1500) * 0.18,
      'Mfuel0, kg': 450,
      'throttle 1, %': 82 + 5 * wave,
      'RPM 1': rpm,
      'oil temp 1, C': 87 + wave,
      'water temp 1, C': 99 + 2 * wave,
      'power 1, hp': 1180 + 60 * wave,
      'manifold pressure 1, atm': 1.25 + 0.04 * wave,
      'radiator 1, %': 36,
      'gear, %': 0,
      'flaps, %': 0,
      'airbrake, %': 0,
      'aileron, %': 4 * wave,
      'elevator, %': 7 * Math.cos(t / 24),
      'rudder, %': 2 * wave,
    },
    indicators: { valid: true, type: 'demo_aircraft', compass: 98 + 18 * Math.sin(t / 12) },
  }
}
