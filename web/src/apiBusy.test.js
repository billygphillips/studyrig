// A busy server (503 with Retry-After) and an aborted page: how the API client behaves.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, createApiClient } from './api.js'

const storage = { getItem: () => null, setItem() {}, removeItem() {} }
const base = 'https://api.example.test'

function busy(retryAfter) {
  return {
    ok: false,
    status: 503,
    json: async () => ({ detail: 'busy' }),
    headers: { get: (name) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
  }
}
const ok = { ok: true, status: 200, json: async () => ({ fine: true }) }

function scripted(answers) {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push({ url, init })
    const next = answers.shift()
    if (next instanceof Error) throw next
    return next
  }
  return { fetchFn, calls }
}

test('a busy read that clears on the retry returns the data', async () => {
  const { fetchFn, calls } = scripted([busy('0'), ok])
  const client = createApiClient({ baseUrl: base, fetchFn, storage })
  assert.deepEqual(await client.studyData('s1'), { fine: true })
  assert.equal(calls.length, 2)
})

test('a read that stays busy is retried twice, then reported as a 503', async () => {
  const { fetchFn, calls } = scripted([busy('0'), busy('0'), busy('0')])
  const client = createApiClient({ baseUrl: base, fetchFn, storage })
  await assert.rejects(client.studyData('s1'), (e) => e instanceof ApiError && e.status === 503)
  assert.equal(calls.length, 3)
})

test('Retry-After is read from the response', async () => {
  const { fetchFn } = scripted([busy('5')])
  const client = createApiClient({ baseUrl: base, fetchFn, storage, retryDelaysMs: [] })
  await assert.rejects(client.studyData('s1'), (e) => e.retryAfterMs === 5000)
})

test('aborting during the Retry-After wait stops the retry', async () => {
  const { fetchFn, calls } = scripted([busy('5'), ok])
  const client = createApiClient({ baseUrl: base, fetchFn, storage })
  const controller = new AbortController()
  const pending = client.studyData('s1', { signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  await assert.rejects(pending, (e) => e.name === 'AbortError')
  assert.equal(calls.length, 1)
})

test('an aborted fetch is an AbortError, not a network error', async () => {
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
  const { fetchFn } = scripted([abort])
  const client = createApiClient({ baseUrl: base, fetchFn, storage })
  await assert.rejects(client.studyData('s1'), (e) => e.name === 'AbortError')
})
