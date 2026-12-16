// A busy server (503 with Retry-After) and an aborted page: how the API client behaves.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, createApiClient, MAX_RETRY_AFTER_MS, retryAfterMs } from './api.js'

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

test('Retry-After is read only as whole seconds (real Response objects)', () => {
  const header = (value) =>
    new Response('{}', { status: 503, headers: value === null ? {} : { 'Retry-After': value } })
  assert.equal(retryAfterMs(header(null)), null)
  assert.equal(retryAfterMs(header('5')), 5000)
  assert.equal(retryAfterMs(header(' 1 ')), 1000)
  assert.equal(retryAfterMs(header('Wed, 21 Oct 2026 07:28:00 GMT')), null)
  assert.equal(retryAfterMs(header('-3')), null)
})

function realResponses(...statuses) {
  // [status, retryAfter] pairs as real Response objects; each call records when it was made.
  const times = []
  const answers = statuses.map(([status, retryAfter]) =>
    status === 200
      ? () => new Response('{"fine":true}', { status: 200 })
      : () =>
          new Response('{"detail":"busy"}', {
            status,
            headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
          }),
  )
  const fetchFn = async () => {
    times.push(Date.now())
    return answers.shift()()
  }
  return { fetchFn, times }
}

test('no Retry-After: the default delays are used, not an immediate retry', async () => {
  const { fetchFn, times } = realResponses([503], [504], [200])
  const client = createApiClient({
    baseUrl: base,
    fetchFn,
    storage,
    retryDelaysMs: [60, 120],
  })
  await client.studyData('s1')
  assert.ok(times[1] - times[0] >= 50, `first retry after ${times[1] - times[0]} ms`)
  assert.ok(times[2] - times[1] >= 100, `second retry after ${times[2] - times[1]} ms`)
})

test('an HTTP-date Retry-After falls back to the default delays', async () => {
  const { fetchFn, times } = realResponses([503, 'Wed, 21 Oct 2026 07:28:00 GMT'], [200])
  const client = createApiClient({ baseUrl: base, fetchFn, storage, retryDelaysMs: [60] })
  await client.studyData('s1')
  assert.ok(times[1] - times[0] >= 50)
})

test('Retry-After above the cap is capped', async () => {
  const { fetchFn, times } = realResponses([503, '60'], [200])
  const client = createApiClient({ baseUrl: base, fetchFn, storage, retryDelaysMs: [10] })
  await client.studyData('s1')
  const waited = times[1] - times[0]
  assert.ok(waited >= MAX_RETRY_AFTER_MS - 50 && waited < MAX_RETRY_AFTER_MS + 500, `${waited}`)
})
