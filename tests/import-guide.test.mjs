import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const revision = 'b6886becbcb1c20625648626359c1fbb602f0989'
const files = [
  'map_data.json',
  'map_data_city.json',
  'map_data_kamchatka.json',
  'map_data_northern_islands.json',
]
const ids = ['archipelago', 'city', 'kamchatka', 'northern_islands']
const example = {
  source_group: 'objectGroups',
  runtime_position_kind: 'fixed',
  category: 'airfield',
  team: 1,
  world_pos: [-17.25, 500, 99],
  route: null,
  runways: [
    { start: [1, 22, 3], end: [4, 55, 6], ignored: 'unused' },
    { start: [51, 52, 53], end: [54, 55, 56] },
  ],
  ignored: 'unused',
}
const point = { team: 1, kind: 'field', x: -17.25, z: 99, strip: [1, 3, 4, 6] }

// The CLI writes relative to its own location. Test a private copy so that a
// developer's guide is never touched, even when a test fails midway.
async function fixture(t) {
  const parent = resolve(tmpdir())
  const root = await mkdtemp(join(parent, 'warlogic-guide-'))
  t.after(async () => {
    assert.equal(dirname(resolve(root)), parent)
    await rm(root, { recursive: true, force: true })
  })
  const script = join(root, 'import-guide.mjs')
  await copyFile(new URL('../import-guide.mjs', import.meta.url), script)
  const api = await import(pathToFileURL(script).href)
  const input = join(root, 'test maps')
  const output = join(root, 'public', 'local', 'escalation.json')
  await mkdir(input)
  async function populate() {
    for (const name of files) await writeFile(join(input, name), JSON.stringify([example]))
  }
  let requests = 0
  async function offline() {
    requests++
    throw new Error('Unexpected request')
  }
  const run = (args) => api.importGuide(args, offline)
  return { ...api, input, output, populate, run, requests: () => requests }
}

test('Only fixed locations are projected, preserving the horizontal axes and the first strip', async (t) => {
  const { guidePoints } = await fixture(t)
  const categories = ['airfield', 'fuel_factory', 'ammo_factory', 'assembly_area', 'strongpoint', 'other']
  const rows = categories.map((category) => ({ ...example, category }))
  const result = guidePoints(rows)
  assert.deepEqual(
    result,
    ['field', 'fuel', 'supply', 'assembly', 'post', 'site'].map((kind) => ({
      ...point,
      kind,
    })),
  )
  assert.deepEqual(guidePoints([{ ...example, team: 2, runways: [{ start: [0] }] }]), [
    { team: 2, kind: 'field', x: -17.25, z: 99 },
  ])
})

test('Moving, random, routed, unrelated and malformed records are excluded', async (t) => {
  const { guidePoints } = await fixture(t)
  const invalid = [
    { runtime_position_kind: 'random' },
    { runtime_position_kind: 'moving' },
    { runtime_position_kind: undefined },
    { source_group: 'ships' },
    { source_group: 'tankModels' },
    { route: [[1, 2, 3]] },
    { team: 0 },
    { team: '1' },
    { world_pos: [NaN, 1, 2] },
    { world_pos: [1, 2, Infinity] },
    { world_pos: [1, 2] },
  ]
  assert.deepEqual(guidePoints([null, ...invalid.map((patch) => ({ ...example, ...patch }))]), [])
  assert.throws(() => guidePoints({}))
})

test('Import all four synthetic maps and reuse a valid cache without any network access', async (t) => {
  const f = await fixture(t)
  await f.populate()
  await f.run(['--from-dir', f.input])
  const data = await readFile(f.output, 'utf8')
  const expected = { version: 1, revision, maps: ids.map((id) => ({ id, points: [point] })) }
  assert.deepEqual(JSON.parse(data), expected)
  assert.equal(f.validGuide(expected), true)
  await f.run(['--ensure'])
  assert.equal(f.requests(), 0)
  assert.equal(await readFile(f.output, 'utf8'), data)
  assert.deepEqual(await readdir(dirname(f.output)), ['escalation.json'])
})

test('One bad file cannot replace the last complete guide or leave a temporary file', async (t) => {
  const f = await fixture(t)
  await f.populate()
  await f.run(['--from-dir', f.input])
  const original = await readFile(f.output, 'utf8')
  for (const invalid of ['{bad', '[]', Buffer.alloc(4 * 1024 * 1024 + 1)]) {
    await writeFile(join(f.input, files[2]), invalid)
    await assert.rejects(f.run(['--from-dir', f.input]))
    assert.equal(await readFile(f.output, 'utf8'), original)
  }
  assert.equal(f.requests(), 0)
  assert.deepEqual(await readdir(dirname(f.output)), ['escalation.json'])
})

test('Old revisions, duplicate maps and malformed or extra point fields invalidate the cache', async (t) => {
  const { validGuide } = await fixture(t)
  const maps = ids.map((id) => ({ id, points: [point] }))
  const valid = { version: 1, revision, maps }
  for (const bad of [
    { ...valid, version: 2 },
    { ...valid, revision: 'other' },
    { ...valid, maps: maps.slice(1) },
    { ...valid, maps: [maps[0], ...maps.slice(0, 3)] },
    { ...valid, maps: [...maps.slice(0, 3), { ...maps[3], points: [] }] },
  ])
    assert.equal(validGuide(bad), false)
  for (const patch of [{ x: null }, { team: 3 }, { kind: 'invalid' }, { strip: [1, 2] }, { ignored: 1 }]) {
    const damaged = { ...maps[0], points: [{ ...point, ...patch }] }
    assert.equal(validGuide({ ...valid, maps: [damaged, ...maps.slice(1)] }), false)
  }
})

test('Download and damaged-cache recovery use the pinned set only and reject substituted bytes', async (t) => {
  const f = await fixture(t)
  await mkdir(dirname(f.output), { recursive: true })
  await writeFile(f.output, '{}')
  for (const mode of ['--ensure', '--download']) {
    const calls = []
    const request = async (url, opts) => {
      calls.push({ url, opts })
      return new Response(JSON.stringify([example]))
    }
    await assert.rejects(f.importGuide([mode], request), /Контрольная сумма/)
    assert.deepEqual(
      calls.map((call) => call.url).sort(),
      files
        .map(
          (name) =>
            'https://raw.githubusercontent.com/majorlier/nuclear-thunder-interactive-map/' +
            revision +
            '/' +
            name,
        )
        .sort(),
    )
    for (const { opts } of calls) {
      assert.equal(opts.redirect, 'error')
      assert.equal(opts.credentials, 'omit')
      assert.ok(opts.signal instanceof AbortSignal)
    }
    assert.equal(await readFile(f.output, 'utf8'), '{}')
  }
})

test('Unknown options and custom URLs are rejected before any request', async (t) => {
  const f = await fixture(t)
  for (const args of [
    [],
    ['--from-dir'],
    ['--unknown'],
    ['--ensure', 'x'],
    ['--download', 'https://example.invalid'],
  ]) {
    await assert.rejects(f.run(args))
  }
  assert.equal(f.requests(), 0)
})
