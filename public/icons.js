const paths = {
  map: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2z M9 3v16m6-14v16',
  journal: 'M6 3h12a2 2 0 012 2v16H6a2 2 0 01-2-2V5a2 2 0 012-2z M4 19a2 2 0 012-2h14 M8 8h8m-8 4h5',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  help: 'M22 12a10 10 0 11-20 0 10 10 0 0120 0 M9 9a3 3 0 116 0c0 2-3 2-3 4.5 M12 17v.1',
  settings:
    'M9.5 3l.4-1h4.2l.7 2.5 2 .9 2.3-1.1 2.2 3.6-2 2v2.2l2 2-2.2 3.7-2.5-.7-1.9 1.1-.6 2.8H10l-.7-2.8-2-1.1-2.5.7-2.1-3.7 1.9-2V10L2.7 8l2.2-3.7 2.3 1.1 2-.9z M15.5 11.6a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0',
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  close: 'M5 5l14 14M19 5L5 19',
  center:
    'M4 12a8 8 0 1116 0 8 8 0 01-16 0M12 1v4m0 14v4M1 12h4m14 0h4 M9.5 12a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0',
  target:
    'M8 3H4a1 1 0 00-1 1v4m13-5h4a1 1 0 011 1v4 M3 16v4a1 1 0 001 1h4m13-5v4a1 1 0 01-1 1h-4 M7 12a5 5 0 1110 0 5 5 0 01-10 0',
  full: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  fit: 'M8 3v5H3m13-5v5h5M3 16h5v5m8 0v-5h5',
  ruler: 'M2 15L15 2l7 7L9 22z M6 11l3 3m0-6 2 2m1-5 3 3',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1116 0 M9 10a3 3 0 116 0 3 3 0 01-6 0',
  sort: 'M8 20V4L4 8 M8 4l4 4 M16 4v16l-4-4 M16 20l4-4',
  speed: 'M3 18a10 10 0 1118 0 H3z M12 14l5-6 M5 12h1m6-8v2m6 6h1',
  compass: 'M12 2a10 10 0 110 20 10 10 0 010-20 M16 8l-2.5 5.5L8 16l2.5-5.5z',
  grid: 'M3 3h18v18H3z M3 12h18 M12 3v18',
  arrow: 'M12 2l8 19-8-4-8 4z',
  graph: 'M3 6l7 7 4-4 7 8 M15 17h6v-6',
  flag: 'M5 22V3c6-4 8 5 15 0v11c-8 5-9-5-15 0',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15 M10 10v7m4-7v7',
  check: 'M4 13l5 5L20 6',
  live: 'M8 8a6 6 0 000 8m8 0a6 6 0 000-8 M5 5a10 10 0 000 14m14 0a10 10 0 000-14 M10.5 12a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0',
  search: 'M18 10.5a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0 M16 16l5 5',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12z M15 12a3 3 0 11-6 0 3 3 0 016 0',
  list: 'M8 6h13M8 12h13M8 18h13 M3 6h.1M3 12h.1M3 18h.1',
  dot: 'M19 12a7 7 0 11-14 0 7 7 0 0114 0',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 3v18l15-9z',
  air: 'M12 2l2 7 8 5v2l-8-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-8 2v-2l8-5z',
}
export const tank =
  'M2 13h20l-2.4 4.2c-.4.7-1.2 1.1-2 1.1H6.4a2.4 2.4 0 01-2-1.1z M2.3 11.8l1-2.3h2.5L7 6.3h6.6l1.5 2H23v1.5h-7.9l.4.5h4l2 1.5z'
export function icon(name, size = 20) {
  const solid = name === 'tank'
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${solid ? 'currentColor' : 'none'}" stroke="${solid ? 'none' : 'currentColor'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${solid ? tank : paths[name] || paths.dot}"/></svg>`
}
export function esc(s) {
  return String(s ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[c],
  )
}
