import { hud, configureHud, previewHud, hudUnit, radioHint, alertsOn, limitHint } from './hud.js'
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

let lowExample = true
export function syncHudLayer() {
  const hint = $('hudLayerHint')
  if (!hint) return
  const radio = hud.air && hud.agl
  const warnings = alertsOn()
  const low = radio && lowExample
  const showAlert = warnings && (!radio || low)
  hint.hidden = settings.ping || radio || warnings
  $('flightAlerts').hidden = !hud.air
  $('hudGearAlert').checked = hud.gearAlert
  $('hudSpeedAlert').checked = hud.speedAlert
  $('hudMargin').value = hud.margin
  $('hudMargin').disabled = !warnings
  const limits = $('limitHint')
  const note = limitHint()
  if (limits.textContent !== note) limits.textContent = note
  const demo = $('hudSampleLimit')
  demo.hidden = !showAlert
  if (showAlert) {
    const example = hud.gearAlert ? 'ШАССИ · +18 км/ч' : 'СКОРОСТЬ · +18 км/ч'
    if (demo.textContent !== example) demo.textContent = example
  }
  $('hudRadioRow').hidden = !hud.air
  $('hudAgl').checked = hud.agl
  $('hudAgl').disabled = hud.available === false && !hud.agl
  const label = $('hudAglHint')
  const message = radioHint()
  if (label.textContent !== message) label.textContent = message
  $('hudUnitRow').hidden = !(radio && hud.aircraft && hud.hasRadio)
  const unit = $('hudUnit')
  if (unit.value !== hudUnit()) unit.value = hudUnit()
  const top = $('hudSampleHeight')
  const center = $('hudSampleDuplicate')
  top.hidden = !radio
  top.classList.toggle('low', !!low)
  const text = low ? 'AGL 36 м' : 'AGL ≈ 82 м'
  if (top.textContent !== text) top.textContent = text
  center.hidden = !low
  $('hudExample').hidden = !radio
  $('hudScenario').value = low ? 'low' : 'normal'
  $('hudSampleDistance').hidden = showAlert || (radio && !settings.ping)
  const sample = $('hudSample')
  sample.hidden = radio && !settings.ping && !showAlert
  sample.classList.toggle('with-warning', !!showAlert)
  for (const id of ['hud-x', 'hud-y', 'hudReset']) $(id).disabled = sample.hidden
  $('hudMoveHint').textContent = sample.hidden ? 'Высота закреплена сверху' : 'Перетащите метку или предупреждение'
  // Match the native overlap rule without changing the saved position.
  if (!sample.hidden) {
    sample.style.setProperty('--y', hud.y + '%')
    if (radio) {
      const screen = $('hudScreen')
      const gap = Math.max(2, top.offsetHeight / 8)
      for (const fixed of [top, center]) {
        if (fixed.hidden) continue
        const a = sample.getBoundingClientRect()
        const b = fixed.getBoundingClientRect()
        if (a.right + gap > b.left && a.left < b.right + gap && a.top < b.bottom + gap && a.bottom + gap > b.top)
          sample.style.setProperty('--y', b.bottom - screen.getBoundingClientRect().top + gap + a.height / 2 + 'px')
      }
    }
  }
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
  const screen = $('hudScreen')
  screen.style.setProperty('--x', hud.x + '%')
  screen.style.setProperty('--size', hud.scale / 100)
  screen.style.setProperty('--hud-opacity', hud.opacity / 100)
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
    ok = await previewHud(lowExample)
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
      <span>Высота над землёй <b class="hud-tag">AGL</b><small id="hudAglHint"></small><small class="low-hint">Всегда сверху. Ниже 40 м — красный дубль в центре.</small></span>
      <input type="checkbox" data-hud="agl" id="hudAgl" aria-label="Высота над землёй" aria-describedby="hudAglHint">
    </label>
    <label id="hudUnitRow" hidden>Шкала прибора этого самолёта
      <select id="hudUnit" aria-label="Шкала прибора этого самолёта">
        <option value="auto">Авто</option><option value="m">Метры</option><option value="ft">Футы</option>
      </select>
    </label>
    <section id="flightAlerts" hidden aria-label="Предупреждения о скорости">
      <div class="alert-heading">
        <strong>Пределы полёта</strong>
        <label>Предупреждать
          <select id="hudMargin" aria-label="Запас до предела">
            <option value="0">На пределе</option>
            <option value="2">За 2 %</option>
            <option value="5">За 5 %</option>
            <option value="10">За 10 %</option>
            <option value="15">За 15 %</option>
          </select>
        </label>
      </div>
      <div class="alert-switches">
        <label class="check">Шасси<input type="checkbox" id="hudGearAlert" data-hud="gearAlert"></label>
        <label class="check">Скорость и Мах<input type="checkbox" id="hudSpeedAlert" data-hud="speedAlert"></label>
      </div>
      <small id="limitHint"></small>
    </section>
    <small id="hudLayerHint" hidden>В меню «Слои» включите жёлтые метки «!» для текущего профиля.</small>
    <label id="hudExample" hidden>Учебный пример
      <select id="hudScenario" aria-label="Учебный пример">
        <option value="normal">От 40 м</option><option value="low">Ниже 40 м</option>
      </select>
    </label>
    <div id="hudScreen" aria-hidden="true">
      <span id="hudSampleHeight" class="hud-alt-example" hidden>AGL ≈ 82 м</span>
      <span id="hudSampleDuplicate" class="hud-alt-example low" hidden>AGL 36 м</span>
      <span id="hudSample"><span id="hudSampleLimit" hidden></span><span id="hudSampleDistance">≈ 455 м</span></span>
    </div>
    <div class="hud-tools">
      <small id="hudMoveHint"></small>
      <button id="hudReset" data-action="hud-reset">Сбросить позицию</button>
    </div>
    <div class="hud-controls">${controls.map(slider).join('')}</div>
    <button id="hudPreview" data-action="hud-preview" class="primary" aria-describedby="hudFeedback">
      ${icon('eye', 19)}Проверить на экране
    </button>
    <small id="hudFeedback" role="status">Пример на 3 секунды, даже вне игры</small>
    <p>Жёлтым показана дальность до «!». Янтарным — запас скорости, красным — достижение предела или превышение со знаком «+». Оставьте вкладку открытой.</p>
  </div>`,
  )
  sync()
  $('hudPanel').addEventListener('input', ({ target }) => {
    const key = target.dataset.hud
    if (target.id === 'hudScenario') {
      lowExample = target.value === 'low'
      syncHudLayer()
    }
    if (target.id === 'hudMargin') change({ margin: Number(target.value) })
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
    if (!e.isPrimary || e.button !== 0 || $('hudSample').hidden || e.target.closest('.hud-alt-example')) return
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
