import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const hostRequire = createRequire(new URL('../../../../package.json', import.meta.url))
const { build } = hostRequire('esbuild')

// Chỉ thay player VM trong bundle test để kiểm tra persistence sau thành công/lỗi.
// Parser, HTTP orchestration và storage đi qua public API thật; không gọi mạng.
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/resolver.js', import.meta.url))],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
  plugins: [{
    name: 'source-preference-player-fixture',
    setup(build) {
      build.onResolve({ filter: /vm-player\.js$/ }, () => ({ path: 'player', namespace: 'preference-fixture' }))
      build.onLoad({ filter: /.*/, namespace: 'preference-fixture' }, () => ({ contents: `
        export function installPlayer(root) {
          root.StreamfreeVM = {
            createPreviewContext: () => ({}),
            verifyScript: async code => code === 'fixture-reviewed-script',
            resolve: async options => {
              const response = await options.fetch('https://streamfree.vip/hls/fixture.m3u8?session=session-secret-sentinel');
              const playlist = await response.text();
              if (options.html.includes('data-fixture-fail')) throw new Error('Fixture player failed after manifest processing');
              return { playlist, baseUrl: options.playerUrl, title: 'Fixture video' };
            },
          };
        }
      ` }))
    },
  }],
})
const { createResolver, SCRIPT_HASHES } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)

const yanhh = 'https://yanhh3d.ee/tu-tien/tien-nghich/tap-202.html'
const hoathinh = 'https://hoathinh3d.ee/xem-phim-tien-nghich/tap-169-sv1.html'
const player = 'https://streamfree.vip/embed/vt/preferenceFixture'
const manifest = 'https://streamfree.vip/hls/11111111-2222-4333-8444-555555555555.m3u8?vid=preferenceFixture&snonce=nonce&cnonce=client&hash=session-secret-sentinel'
const yanhhKey = 'preferred-source:yanhh3d.ee'
const hoathinhKey = 'preferred-source:hoathinh3d.ee'
const sourceIds = ['tiktik', 'pro', 'vip4k', 'vip4k_v2', 'tiktm', 'pro_tm', 'vip4ktm', 'vip4ktm_v2']
const preferenceEntries = entries => entries.filter(([key]) => key.startsWith('preferred-source:'))
const preferenceReads = reads => reads.filter(key => key.startsWith('preferred-source:'))

function memoryStorage(entries = []) {
  const values = new Map(entries)
  const reads = [], writes = []
  return {
    values, reads, writes,
    async get(key) { reads.push(key); return { value: values.get(key) ?? null, version: 1 } },
    async set(key, value) { writes.push([key, value]); values.set(key, value); return { version: 1 } },
  }
}

function fixture(options = {}) {
  const { sources = sourceIds, failStage } = options
  const storage = Object.hasOwn(options, 'storage') ? options.storage : memoryStorage()
  const requests = [], selections = []
  const state = { sources, failStage }
  const bytes = text => new TextEncoder().encode(text)
  const api = {
    storage,
    crypto: { randomBytes: async size => new Uint8Array(size) },
    http: { request: async request => {
      requests.push(request)
      const url = new URL(request.url)
      const site = url.hostname.replace(/^www\./, '')
      if (url.pathname === '/player/player.php') {
        selections.push({ site, type: url.searchParams.get('type') })
        if (state.failStage === 'frame') return { status: 403 }
        return { status: 200, body: bytes(`<iframe src="${player}"></iframe>`) }
      }
      if (site === 'yanhh3d.ee' || site === 'hoathinh3d.ee') {
        const active = site === 'yanhh3d.ee'
          ? '<a class="ep-item active" data-post-id="1234" data-ep="tap-202"></a>'
          : `<li class="halim-episode active"><a data-post-id="13" data-ep="169" data-sv="1" href="${url.href}"></a></li>`
        const choices = state.sources.map(id => `<button data-type="${site === 'hoathinh3d.ee' && id === 'vip4k_v2' ? 'vip4kv2' : id}"></button>`).join('')
        return { status: 200, body: bytes(`<title>Fixture episode</title>${active}${choices}`) }
      }
      if (url.pathname.startsWith('/embed/')) {
        const scripts = Object.keys(SCRIPT_HASHES).map(path => `<script src="${path}"></script>`).join('')
        return { status: 200, body: bytes(scripts + (state.failStage === 'player' ? '<div data-fixture-fail></div>' : '')) }
      }
      if (Object.hasOwn(SCRIPT_HASHES, url.pathname)) return { status: 200, body: bytes('fixture-reviewed-script') }
      if (url.pathname === '/hls/fixture.m3u8') return { status: 200, body: bytes('#EXTM3U\n#EXTINF:1,\nhttps://photos.donghuavip15.com/segment.ts?session=session-secret-sentinel\n#EXT-X-ENDLIST\n') }
      throw new Error(`Unexpected fixture HTTP route: ${url.origin}${url.pathname}`)
    } },
  }
  return { storage, requests, selections, state, fresh: () => createResolver(api) }
}

test('a successful explicit source survives a fresh resolver and sets both preview and download defaults', async () => {
  const f = fixture()
  const result = await f.fresh().resolve({ url: yanhh, sourceId: 'vip4k_v2', userAgent: 'PreferenceTest/1', cookies: 'credential-sentinel' })
  assert.equal(result.kind, 'hls')
  assert.deepEqual(preferenceEntries(f.storage.writes), [[yanhhKey, 'vip4k_v2']])
  const previewRequests = f.requests.length
  const catalog = await f.fresh().preview({ url: yanhh })
  assert.equal(f.requests.length, previewRequests + 1)
  assert.equal(catalog.defaultSourceId, 'vip4k_v2')
  assert.equal(catalog.defaultHeight, 2160)
  assert.equal(catalog.defaultAvailable, true)
  assert.ok(catalog.heights.includes(catalog.defaultHeight))
  await f.fresh().resolve({ url: yanhh })
  assert.deepEqual(f.selections.map(item => item.type), ['vip4k_v2', 'vip4k_v2'])
  assert.deepEqual(preferenceEntries(f.storage.writes), [[yanhhKey, 'vip4k_v2']])
  assert.deepEqual(preferenceEntries([...f.storage.values]), [[yanhhKey, 'vip4k_v2']])
  for (const [key, value] of f.storage.values) {
    if (key.startsWith('script-')) assert.equal(value, 'fixture-reviewed-script')
    else assert.deepEqual([key, value], [yanhhKey, 'vip4k_v2'])
  }
})

test('website preferences remain separate and www URLs use the same canonical preference', async () => {
  const f = fixture()
  await f.fresh().resolve({ url: yanhh.replace('://', '://www.'), sourceId: 'pro_tm' })
  await f.fresh().resolve({ url: hoathinh, sourceId: 'vip4k_v2' })
  assert.equal((await f.fresh().preview({ url: yanhh })).defaultSourceId, 'pro_tm')
  assert.equal((await f.fresh().preview({ url: hoathinh.replace('://', '://www.') })).defaultSourceId, 'vip4k_v2')
  await f.fresh().resolve({ url: hoathinh.replace('://', '://www.') })
  assert.deepEqual(f.selections.at(-1), { site: 'hoathinh3d.ee', type: 'vip4kv2' })
  assert.deepEqual(preferenceEntries([...f.storage.values]), [[yanhhKey, 'pro_tm'], [hoathinhKey, 'vip4k_v2']])
})

test('explicit source and height override remembered choices and save only the successfully selected source', async () => {
  for (const [selection, expected] of [
    [{ sourceId: 'pro', height: 1080 }, 'pro'],
    [{ height: 1080 }, 'tiktik'],
    [{ height: 2160 }, 'vip4k'],
  ]) {
    const storage = memoryStorage([[yanhhKey, 'vip4k_v2']])
    const f = fixture({ storage })
    await f.fresh().resolve({ url: yanhh, ...selection })
    assert.equal(f.selections[0].type, expected)
    assert.deepEqual(preferenceReads(storage.reads), [])
    assert.deepEqual(preferenceEntries(storage.writes), [[yanhhKey, expected]])
    assert.equal((await f.fresh().preview({ url: yanhh })).defaultSourceId, expected)
  }
})

test('an unavailable preference falls back without overwriting it and is reused when offered again', async () => {
  const storage = memoryStorage([[yanhhKey, 'vip4k_v2']])
  const f = fixture({ storage, sources: ['tiktik'] })
  const catalog = await f.fresh().preview({ url: yanhh })
  assert.equal(catalog.defaultSourceId, 'tiktik')
  assert.equal(catalog.defaultHeight, 1080)
  await f.fresh().resolve({ url: yanhh })
  assert.equal(f.selections[0].type, 'tiktik')
  assert.equal(storage.values.get(yanhhKey), 'vip4k_v2')
  assert.deepEqual(preferenceEntries(storage.writes), [])
  f.state.sources = ['tiktik', 'vip4k_v2']
  assert.equal((await f.fresh().preview({ url: yanhh })).defaultSourceId, 'vip4k_v2')
})

test('a remembered nonlegacy 4K source remains a valid default when legacy source choices are absent', async () => {
  const f = fixture({ storage: memoryStorage([[yanhhKey, 'vip4k_v2']]), sources: ['pro', 'vip4k_v2'] })
  const catalog = await f.fresh().preview({ url: yanhh })
  assert.equal(catalog.defaultSourceId, 'vip4k_v2')
  assert.equal(catalog.defaultHeight, 2160)
  assert.equal(catalog.defaultAvailable, true)
  assert.ok(catalog.heights.includes(2160))
  await f.fresh().resolve({ url: yanhh })
  assert.equal(f.selections[0].type, 'vip4k_v2')
  assert.deepEqual(preferenceEntries(f.storage.writes), [])
})

test('failed player resolution and rejected explicit selections preserve the previous preference', async () => {
  for (const failStage of ['frame', 'player']) {
    const storage = memoryStorage([[yanhhKey, 'pro']])
    const f = fixture({ storage, failStage })
    await assert.rejects(f.fresh().resolve({ url: yanhh, sourceId: 'vip4k_v2' }), /HTTP 403|Fixture player failed/)
    assert.equal(storage.values.get(yanhhKey), 'pro')
    assert.deepEqual(preferenceEntries(storage.writes), [])
  }
  for (const selection of [{ sourceId: 'vip4k_v2' }, { sourceId: 'pro', height: 2160 }]) {
    const storage = memoryStorage([[yanhhKey, 'pro']])
    const f = fixture({ storage, sources: ['tiktik'] })
    await assert.rejects(f.fresh().resolve({ url: yanhh, ...selection }), /not offered|conflicts/)
    assert.deepEqual(f.selections, [])
    assert.equal(storage.values.get(yanhhKey), 'pro')
    assert.deepEqual(preferenceEntries(storage.writes), [])
  }
})

test('missing or malformed stored preferences keep existing defaults without repair writes', async () => {
  for (const value of [undefined, null, '', 'unknown', '__proto__', 42, ['pro'], { sourceId: 'pro' }]) {
    const storage = memoryStorage([[yanhhKey, value]])
    const f = fixture({ storage })
    assert.equal((await f.fresh().preview({ url: yanhh })).defaultSourceId, 'tiktik')
    await f.fresh().resolve({ url: yanhh })
    assert.equal(f.selections[0].type, 'tiktik')
    assert.deepEqual(preferenceEntries(storage.writes), [])
  }
})

test('unavailable or failing storage cannot prevent preview or a successful explicit resolution', async () => {
  for (const storage of [undefined, {}, {
    get: async () => { throw new Error('Storage unavailable') },
    set: async () => { throw new Error('Storage unavailable') },
  }]) {
    const f = fixture({ storage })
    assert.equal((await f.fresh().preview({ url: yanhh })).defaultSourceId, 'tiktik')
    assert.equal((await f.fresh().resolve({ url: yanhh, sourceId: 'pro' })).kind, 'hls')
    assert.equal(f.selections[0].type, 'pro')
  }
})

test('direct player and captured manifest resolution never read or write website preferences', async () => {
  for (const url of [player, manifest]) {
    const storage = memoryStorage([[yanhhKey, 'pro'], [hoathinhKey, 'vip4k_v2']])
    const f = fixture({ storage })
    assert.equal(await f.fresh().preview({ url }), null)
    assert.equal((await f.fresh().resolve({ url, userAgent: 'PreferenceTest/1' })).kind, 'hls')
    assert.deepEqual(preferenceReads(storage.reads), [])
    assert.deepEqual(preferenceEntries(storage.writes), [])
    assert.deepEqual(preferenceEntries([...storage.values]), [[yanhhKey, 'pro'], [hoathinhKey, 'vip4k_v2']])
    assert.deepEqual(f.selections, [])
  }
})
