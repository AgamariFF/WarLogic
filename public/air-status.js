import { FlightComputer } from './flight.js'

const interval = 10000
const maxGap = 3000
const number = (value) => (Number.isFinite(value) ? value : null)
const percent = (value) => (Number.isFinite(value) && value >= 0 && value <= 100 ? value : null)

// Retain the samples bracketing the left edge of the ten-second window.
// A missing channel clears just its own series. Never extrapolate over a gap.
function change(series, at, value) {
  if (at === null || value === null) {
    series.length = 0
    return null
  }
  if (series.at(-1)?.at === at) series.pop()
  series.push({ at, value })
  const start = at - interval
  while (series.length > 1 && series[1].at <= start) series.shift()
  const [a, b] = series
  if (!b || a.at > start) return null
  const fraction = (start - a.at) / (b.at - a.at)
  return number(value - (a.value + fraction * (b.value - a.value)))
}

export class FlightStatus extends FlightComputer {
  #at = null
  #source = null
  #speeds = []
  #heights = []

  update(frame) {
    const at = number(frame?.at)
    if (this.#at !== null && (at === null || at < this.#at || at - this.#at > maxGap)) {
      super.update(null)
      this.#source = null
    }
    this.#at = at
    const readings = super.update(frame)
    if (this.#source !== readings?.source) {
      this.#speeds.length = 0
      this.#heights.length = 0
      this.#source = readings?.source
    }
    const s = readings && frame.state?.valid === true ? frame.state : {}
    const ias = number(s['IAS, km/h'])
    const altitude = number(s['H, m'])
    return {
      speedDelta: change(this.#speeds, at, ias),
      altDelta: change(this.#heights, at, altitude),
      fuelSeconds: readings?.fuelSeconds ?? null,
      fuelPct: readings?.fuelPct ?? null,
      gear: percent(s['gear, %']),
      flaps: percent(s['flaps, %']),
      brake: percent(s['airbrake, %']),
      ias,
      altitude,
      vertical: number(s['Vy, m/s']),
      load: number(s.Ny),
      heading: readings?.heading ?? null,
    }
  }
}
