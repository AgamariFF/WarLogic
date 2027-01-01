import { hud, configureHud, previewHud, hudUnit, radioHint } from './hud.js'
import { settings } from './preferences.js'
import { $, fill } from './panels.js'
import { icon } from './icons.js'

const controls = [
  ['x', 'По горизонтали', 0, 100],
  ['y', 'По вертикали', 0, 100],
  ['scale', 'Размер', 60, 200],
  ['opacity', 'Непрозрачность', 30, 100],
]
const slider = ([key, name, min, max]) => `<label>
  <span>${name}</span><output for="hud-${key}"></output>
  <input type="range" id="hud-${key}" data-hud="${key}" min="${min}" max="${max}" step="1" aria-label="${name}">
</label>`

export function syncHudLayer() {
  const hint = $('hudLayerHint')
  if (!hint) return
  const radio = hud.air && hud.agl
  hint.hidden = settings.ping || radio
  $('hudRadioRow').hidden = !hud.air
  $('hudAgl').checked = hud.agl
  $('hudAgl').disabled = hud.available === false && !hud.agl
  const label = $('hudAglHint')
  const message = radioHint()
  if (label.textContent !== message) label.textContent = message
  $('hudUnitRow').hidden = !(radio && hud.aircraft && hud.hasRadio)
  const unit = $('hudUnit')
  if (unit.value !== hudUnit()) unit.value = hudUnit()
  $('hudSampleHeight').hidden = !radio
  $('hudSampleDistance').hidden = radio && !settings.ping
  $('hudSample').classList.toggle('with-radio', !!radio)
  $('hudSample').classList.toggle('with-both', !!radio && settings.ping)
}

function sync() {
  const trigger = $('hudButton')
  const unavailable = hud.available === false
  const state = unavailable ? 'недоступен' : hud.enabled ? 'включён' : 'выключен'
  trigger.dataset.enabled = String(hud.enabled)
  trigger.dataset.unavailable = String(unavailable)
  trigger.title = 'HUD · ' + state
  trigger.setAttribute('aria-label', trigger.title)
  if (!$('hudPanel')) return
  const status = $('hudStatus')
  if (status.textContent !== hud.status) status.textContent = hud.status
  $('hudEnabled').checked = hud.enabled
  $('hudEnabled').disabled = unavailable && !hud.enabled
  $('hudPreview').disabled = !hud.available || checking
  for (const [key] of controls) {
    const input = $('hud-' + key)
    const value = hud[key]
    if (input.valueAsNumber !== value) input.valueAsNumber = value
    const output = input.previousElementSibling
    if (output.value !== value + '%') output.value = value + '%'
    input.setAttribute('aria-valuetext', value + '%')
  }
  const sample = $('hudSample')
  sample.style.setProperty('--x', hud.x + '%')
  sample.style.setProperty('--y', hud.y + '%')
  sample.style.setProperty('--size', hud.scale / 100)
  sample.style.opacity = hud.opacity / 100
  syncHudLayer()
}

function change(values) {
  configureHud(values)
  sync()
}

export function resetHudPosition() {
  change({ x: 50, y: 78 })
}

let checking = false
export async function checkHud() {
  if (checking || !hud.available) return
  const feedback = $('hudFeedback')
  checking = true
  feedback.textContent = 'Запуск проверки…'
  sync()
  let ok = false
  try {
    ok = await previewHud()
  } catch {
    // Keep the panel usable if the local server stops during a check.
  }
  feedback.textContent = ok ? 'Пример виден на экране 3 секунды' : 'Не удалось показать пример'
  const finish = () => {
    checking = false
    if (ok) feedback.textContent = 'Пример на 3 секунды, даже вне игры'
    sync()
  }
  if (ok) setTimeout(finish, 3000)
  else finish()
}

export function showHudPanel() {
  fill(
    $('content'),
    `<div id="hudPanel">
    <label class="check">
      <span>Показывать поверх игры<small id="hudStatus" role="status"></small></span>
      <input type="checkbox" data-hud="enabled" id="hudEnabled" aria-label="Показывать поверх игры" aria-describedby="hudStatus">
    </label>
    <label class="check" id="hudRadioRow" hidden>
      <span>Высота над землёй <b class="hud-tag">AGL</b><small id="hudAglHint"></small></span>
      <input type="checkbox" data-hud="agl" id="hudAgl" aria-label="Высота над землёй" aria-describedby="hudAglHint">
    </label>
    <label id="hudUnitRow" hidden>Шкала прибора этого самолёта
      <select id="hudUnit" aria-label="Шкала прибора этого самолёта">
        <option value="auto">Авто</option><option value="m">Метры</option><option value="ft">Футы</option>
      </select>
    </label>
    <small id="hudLayerHint" hidden>В меню «Слои» включите жёлтые метки «!» для текущего профиля.</small>
    <div id="hudScreen" aria-hidden="true">
      <span id="hudSample"><span id="hudSampleDistance">≈ 455 м</span><span id="hudSampleHeight" hidden>AGL ≈ 82 м</span></span>
    </div>
    <div class="hud-tools">
      <small>Перетащите плашку на схеме</small>
      <button data-action="hud-reset">Сбросить позицию</button>
    </div>
    <div class="hud-controls">${controls.map(slider).join('')}</div>
    <button id="hudPreview" data-action="hud-preview" class="primary" aria-describedby="hudFeedback">
      ${icon('eye', 19)}Проверить на экране
    </button>
    <small id="hudFeedback" role="status">Пример на 3 секунды, даже вне игры</small>
    <p>Жёлтым показана дальность до ближайшей «!». Бирюзовым в авиации — радиовысота, если её передаёт игра. Оставьте вкладку открытой. В игре нужен оконный или безрамочный режим на основном мониторе.</p>
  </div>`,
  )
  sync()
  $('hudPanel').addEventListener('input', ({ target }) => {
    const key = target.dataset.hud
    if (key) change({ [key]: target.type === 'checkbox' ? target.checked : target.valueAsNumber })
    if (target.id === 'hudUnit' && hud.aircraft)
      change({ units: { ...hud.units, [hud.aircraft]: target.value } })
  })
  const screen = $('hudScreen')
  let drag
  const move = (e) => {
    const rect = screen.getBoundingClientRect()
    const percent = (n) => Math.min(100, Math.max(0, Math.round(n * 100)))
    const x = percent((e.clientX - rect.left - drag.x) / rect.width)
    const y = percent((e.clientY - rect.top - drag.y) / rect.height)
    if (x !== hud.x || y !== hud.y) change({ x, y })
  }
  screen.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    const rect = screen.getBoundingClientRect()
    drag =
      e.target === screen
        ? { x: 0, y: 0 }
        : {
            x: e.clientX - rect.left - (rect.width * hud.x) / 100,
            y: e.clientY - rect.top - (rect.height * hud.y) / 100,
          }
    screen.setPointerCapture(e.pointerId)
    move(e)
  })
  screen.addEventListener('pointermove', (e) => {
    if (e.isPrimary && drag && screen.hasPointerCapture(e.pointerId)) move(e)
  })
}

window.addEventListener('warlogic-hud', sync)
sync()
