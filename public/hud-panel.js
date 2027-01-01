import { hud, configureHud, previewHud } from './hud.js'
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
  if (hint) hint.hidden = settings.ping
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
    <small id="hudLayerHint" hidden>В меню «Слои» включите жёлтые метки «!» для текущего профиля.</small>
    <div id="hudScreen" aria-hidden="true">
      <span id="hudSample">≈ 455 м</span>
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
    <p>HUD показывает только расстояние до ближайшей видимой метки «!». Оставьте вкладку WarLogic открытой. Запустите War Thunder в оконном или безрамочном режиме на основном мониторе.</p>
  </div>`,
  )
  sync()
  $('hudPanel').addEventListener('input', ({ target }) => {
    const key = target.dataset.hud
    if (key) change({ [key]: key === 'enabled' ? target.checked : target.valueAsNumber })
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
