import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createResolver, SCRIPT_HASHES } from '../src/resolver.js'

const playerUrl = 'https://streamfree.vip/embed/vt/cacheTest'
const bytes = value => new TextEncoder().encode(value)

function fixture(t, { storage, invalidNetwork = false } = {}) {
  const originalHashes = { ...SCRIPT_HASHES }
  const scripts = new Map(Object.keys(SCRIPT_HASHES).map((pathname, index) => [
    pathname, `throw new Error("Fixture script ${index} must never execute");`,
  ]))
  for (const [pathname, code] of scripts) {
    SCRIPT_HASHES[pathname] = createHash('sha256').update(code).digest('hex')
  }
  t.after(() => Object.assign(SCRIPT_HASHES, originalHashes))
  const html = [...scripts.keys()].map(pathname => `<script src="${pathname}"></script>`).join('')
  const requests = []
  const api = {
    ...(storage ? { storage } : {}),
    crypto: { randomBytes: async size => new Uint8Array(size) },
    http: { request: async request => {
      requests.push(request.url)
      if (request.url === playerUrl) return { status: 200, body: bytes(html) }
      const code = scripts.get(new URL(request.url).pathname)
      assert.notEqual(code, undefined, 'Only pinned static script requests are expected')
      return { status: 200, body: bytes(invalidNetwork ? 'invalid script' : code) }
    } },
  }
  const resolveUntilPlayer = async resolver => {
    // HTML thiếu session: dừng sau cache/integrity, trước khi chạy player script.
    await assert.rejects(resolver.resolve({ url: playerUrl }), /player session is incomplete/)
  }
  return { api, requests, scripts, resolveUntilPlayer }
}

test('persistent cache survives a new resolver with the actual storage API shape', async t => {
  const values = new Map()
  let reads = 0, writes = 0
  const storage = {
    get: async key => { reads++; return { value: values.get(key) ?? null, version: 1 } },
    set: async (key, value) => { writes++; values.set(key, value); return { version: 1 } },
  }
  const f = fixture(t, { storage })
  await f.resolveUntilPlayer(createResolver(f.api))
  assert.equal(writes, 2)
  assert.equal(f.requests.length, 3)
  await f.resolveUntilPlayer(createResolver(f.api))
  assert.equal(reads, 4)
  assert.equal(writes, 2)
  assert.equal(f.requests.length, 4)
  assert.equal(f.requests[3], playerUrl)
})

test('corrupt persisted scripts are replaced only with integrity-verified downloads', async t => {
  const values = new Map()
  const storage = {
    get: async () => ({ value: 'corrupt cached script', version: 1 }),
    set: async (key, value) => { values.set(key, value); return { version: 2 } },
  }
  const f = fixture(t, { storage })
  await f.resolveUntilPlayer(createResolver(f.api))
  assert.equal(f.requests.length, 3)
  assert.equal(values.size, 2)
  for (const [pathname, code] of f.scripts) {
    assert.equal(values.get(`script-${SCRIPT_HASHES[pathname]}`), code)
  }
})

test('corrupt persisted and network scripts fail integrity without being stored or executed', async t => {
  let writes = 0
  const f = fixture(t, {
    storage: {
      get: async () => ({ value: 'corrupt cached script', version: 1 }),
      set: async () => { writes++ },
    },
    invalidNetwork: true,
  })
  await assert.rejects(createResolver(f.api).resolve({ url: playerUrl }), /script integrity check failed/)
  assert.equal(writes, 0)
})

test('missing or failing persistent storage falls back to verified network scripts', async t => {
  const f = fixture(t)
  for (const storage of [undefined, {}, {
    get: async () => { throw new Error('Storage unavailable') },
    set: async () => { throw new Error('Storage unavailable') },
  }]) {
    await f.resolveUntilPlayer(createResolver({ ...f.api, storage }))
  }
  assert.equal(f.requests.length, 9)
})
