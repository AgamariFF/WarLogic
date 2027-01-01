import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { limitsFromCsv, validLimits } from '../import-limits.mjs'

const revision = '2.63.0.54'
const catalog = [
  '\uFEFFName;CritAirSpd;CritAirSpdMach;CritGearSpd;CritFlapsSpd;Other',
  'profile_a;1100;1.4;305.5;320;discard',
  'profile_b;0,750,0.5,1210,1,1600;0,0.8,0.5,1.9,1,2.4;500;300;discard',
  'profile_c;550;0.7;0;300;discard',
  'profile_d;560;0.72;;300;discard',
  'rotor_model;350;0.6;200;100;discard',
  'unclassified;350;0.6;200;;discard',
  'event-b;1010;1.3;400;320;discard',
  'blocked;1020;1.2;400;320;discard',
].join('\r\n')
const names = [
  'Name;FmName;Type;English',
  'alias-a;profile_a;fighter;Example A',
  'event-b;profile_b;strike;Example B',
  'alias-c;profile_c;bomber;Example C',
  'heli;rotor_model;helicopter;Example D',
  'blocked;missing;fighter;Example E',
  'similar;profile-a;fighter;Example F',
  'second_alias;event-b;fighter;Example G',
].join('\n')
const fixed = { gear: 305.5, ias: 1100, mach: 1.4 }
const sweep = {
  gear: 500,
  ias: [
    [0, 750],
    [0.5, 1210],
    [1, 1600],
  ],
  mach: [
    [0, 0.8],
    [0.5, 1.9],
    [1, 2.4],
  ],
}
const sample = { version: 1, revision, profiles: { example: fixed } }

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'warlogic-limits-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const script = join(root, 'import-limits.mjs')
  await copyFile(new URL('../import-limits.mjs', import.meta.url), script)
  const { importLimits } = await import(pathToFileURL(script).href)
  const input = join(root, 'local input')
  const output = join(root, 'public', 'local', 'flight-limits.json')
  await mkdir(input)
  await writeFile(join(input, 'fm_data_db.csv'), catalog)
  await writeFile(join(input, 'fm_names_db.csv'), names)
  const requests = []
  async function request(url, opts) {
    requests.push({ url, opts })
    return new Response(url.endsWith('names_db.csv') ? names : catalog)
  }
  return { run: (args) => importLimits(args, request), input, output, requests }
}

test('Read exact IDs, prefer named models and exclude ambiguous data, helicopters and source labels', () => {
  const result = limitsFromCsv(catalog, names)
  assert.deepEqual(result, {
    version: 1,
    revision,
    profiles: {
      profile_a: fixed,
      'alias-a': fixed,
      profile_b: sweep,
      'event-b': sweep,
      profile_c: { gear: null, ias: 550, mach: 0.7 },
      'alias-c': { gear: null, ias: 550, mach: 0.7 },
      profile_d: { gear: null, ias: 560, mach: 0.72 },
      second_alias: { gear: 400, ias: 1010, mach: 1.3 },
    },
  })
  assert.equal(validLimits(result), true)
})

test('Support extra sweep knots and plateaus without inventing new thresholds', () => {
  const input = catalog.replace('0,750,0.5', '0,750,0.05,750,0.5').replace('0,0.8,0.5', '0,0.8,0.05,0.81,0.5')
  const result = limitsFromCsv(input, names)
  assert.deepEqual(result.profiles['event-b'].ias, [
    [0, 750],
    [0.05, 750],
    [0.5, 1210],
    [1, 1600],
  ])
  assert.deepEqual(result.profiles['event-b'].mach[1], [0.05, 0.81])
})

test('Reject impossible or incomplete scalar and variable profiles, including through an alias', () => {
  for (const bad of [
    ';1.2;400',
    'NaN;2;400',
    '12345;1;400',
    '500;0;300',
    '500;0.9;-30',
    '900;3;8888',
    '800;1;1e2',
  ]) {
    const result = limitsFromCsv(catalog.replace('1100;1.4;305.5', bad), names)
    assert.equal(result.profiles.profile_a, undefined)
    assert.equal(result.profiles['alias-a'], undefined)
  }
  for (const bad of [
    '0,750,0.7,1200,1,1550',
    '0,750,0,1100,1,1300',
    '0,750,0.5,1200,1',
    '0,750,0.5,1700,1,1300',
    '0,750,1,1500',
    '0.1,750,0.5,800,1,1300',
    '0,750,0.5,850,0.7,1000',
    '900',
  ]) {
    const result = limitsFromCsv(catalog.replace('0,750,0.5,1210,1,1600', bad), names)
    assert.equal(result.profiles.profile_b, undefined)
    assert.equal(result.profiles['event-b'], undefined)
  }
})

test('Reject missing columns, duplicate keys, unsafe IDs and invalid local cache entries', () => {
  assert.throws(() => limitsFromCsv(catalog.replace('CritGearSpd', 'Missing'), names))
  assert.throws(() => limitsFromCsv(catalog, names.replace('FmName', 'Name')))
  assert.throws(() => limitsFromCsv(catalog, names.replace('event-b', 'alias-a')))
  assert.throws(() => limitsFromCsv(catalog.replace('profile_b', 'profile_a'), names))
  assert.throws(() => limitsFromCsv(catalog.replace('profile_a', '__proto__'), names))
  assert.throws(() => limitsFromCsv(catalog, names.replace('profile_a', '../other')))
  assert.throws(() => limitsFromCsv(catalog, names.replace('alias-a', 'constructor')))
  for (const bad of [
    null,
    [],
    {},
    { ...sample, revision: 'old' },
    { ...sample, version: 2 },
    { ...sample, extra: true },
    { ...sample, profiles: {} },
    { ...sample, profiles: { 'bad id': fixed } },
  ])
    assert.equal(validLimits(bad), false)
  for (const profile of [
    null,
    {},
    { ...fixed, gear: 0 },
    { ...fixed, mach: Infinity },
    { ...fixed, title: 'ignore' },
    { ...sweep, ias: [null, ...sweep.ias] },
    {
      ...sweep,
      mach: [
        [0, 1],
        [1, 1.2],
      ],
    },
  ])
    assert.equal(validLimits({ ...sample, profiles: { test: profile } }), false)
})

test('Local import and a subsequent ensure work offline, preserving the cache on bad input', async (t) => {
  const f = await fixture(t)
  const args = ['--from-dir', f.input]
  await f.run(args)
  const good = await readFile(f.output, 'utf8')
  assert.deepEqual(JSON.parse(good), limitsFromCsv(catalog, names))
  await f.run(['--ensure'])
  for (const bad of ['', 'Name;CritAirSpd', catalog + '\nmissing', Buffer.alloc(1024 * 1024 + 1)]) {
    await writeFile(join(f.input, 'fm_data_db.csv'), bad)
    await assert.rejects(f.run(args))
    assert.equal(await readFile(f.output, 'utf8'), good)
  }
  assert.equal(f.requests.length, 0)
  assert.deepEqual(await readdir(dirname(f.output)), ['flight-limits.json'])
})

test('Only the two pinned CSVs are requested and a failed checksum never replaces the cache', async (t) => {
  const f = await fixture(t)
  await mkdir(dirname(f.output), { recursive: true })
  await writeFile(f.output, '{}')
  const base =
    'https://raw.githubusercontent.com/SpaceCapo/warthunder-byo-fm/1ba66ed25cd4ba4074c5ebb24d069ebee96ed118/2.63.0.54/fm/'
  for (const mode of ['--ensure', '--download']) {
    f.requests.length = 0
    await assert.rejects(f.run([mode]), /Контрольная сумма/)
    assert.deepEqual(f.requests.map(({ url }) => url).sort(), [
      base + 'fm_data_db.csv',
      base + 'fm_names_db.csv',
    ])
    for (const { opts } of f.requests) {
      assert.equal(opts.redirect, 'error')
      assert.equal(opts.credentials, 'omit')
      assert.equal(opts.referrerPolicy, 'no-referrer')
      assert.ok(opts.signal instanceof AbortSignal)
    }
    assert.equal(await readFile(f.output, 'utf8'), '{}')
  }
})

test('Unknown switches and custom URLs are rejected before network access', async (t) => {
  const f = await fixture(t)
  for (const args of [
    [],
    ['--from-dir'],
    ['--unknown'],
    ['--ensure', 'x'],
    ['--download', 'https://example.invalid'],
  ])
    await assert.rejects(f.run(args))
  assert.equal(f.requests.length, 0)
})
