import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startStudyLoad } from './useStudyFetch.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

function recorder() {
  const requests = []
  const load = ({ signal }) => {
    requests.push(signal)
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () =>
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
      )
      setTimeout(() => resolve({ rows: 1 }), 1)
    })
  }
  return { requests, load }
}

test('StrictMode (set up, clean up, set up) sends exactly one request', async () => {
  const { requests, load } = recorder()
  const seen = { data: [], errors: [] }
  const handlers = {
    onData: (d) => seen.data.push(d),
    onError: (e) => seen.errors.push(e),
    onUnauthorized: () => seen.errors.push('401'),
  }
  const first = startStudyLoad(load, handlers)
  first() // React unmounts the throwaway first mount at once
  const second = startStudyLoad(load, handlers)
  await tick()
  assert.equal(requests.length, 1)
  assert.deepEqual(seen.data, [{ rows: 1 }])
  assert.deepEqual(seen.errors, [])
  second()
})

test('leaving the page aborts the request, and the abort is not an error', async () => {
  // The request settles only when the test says so, so nothing depends on timer order.
  let signal
  let resolveRequest
  const load = (options) => {
    signal = options.signal
    return new Promise((resolve, reject) => {
      resolveRequest = resolve
      signal.addEventListener('abort', () =>
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
      )
    })
  }
  const errors = []
  const cleanup = startStudyLoad(load, {
    onData: () => errors.push('data'),
    onError: (e) => errors.push(e),
    onUnauthorized: () => errors.push('401'),
  })
  await tick() // the deferred request has started
  assert.ok(signal, 'the request started')
  assert.equal(signal.aborted, false)
  cleanup()
  assert.equal(signal.aborted, true)
  resolveRequest({ late: true }) // too late: the abort already rejected it
  await tick()
  assert.deepEqual(errors, [])
})
