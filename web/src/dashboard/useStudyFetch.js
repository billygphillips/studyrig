import { useEffect, useState } from 'react'
import { ApiError } from '../api.js'

// Starts one dashboard read and returns the cleanup for it. This is the body of the hook's
// effect, kept apart so a test can run it the way React's development mode (StrictMode) does:
// set up, clean up at once, set up again.
//
// The request starts one tick later. StrictMode mounts a page, unmounts it and mounts it again
// in one go; without the delay the first mount's request would reach the server and the second
// would be refused by its one-at-a-time guard (a 503 in the console). The cleanup of that first
// mount runs in the same tick and cancels the timer, so only one request is sent. Cleaning up
// later aborts a request in flight (the user left the page); an aborted read is never an error.
export function startStudyLoad(load, { onData, onError, onUnauthorized }) {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    load({ signal: controller.signal })
      .then(onData)
      .catch((error) => {
        if (error.name === 'AbortError') return
        if (error instanceof ApiError && error.status === 401) onUnauthorized()
        else onError(error)
      })
  }, 0)
  return () => {
    clearTimeout(timer)
    controller.abort()
  }
}

// Loads one dashboard read for a page: { status: 'loading' | 'ready' | 'error', data, code } (code is the HTTP status of a failed read, if any). A 401
// (the researcher token went stale) is passed to the layout, which asks for the token again.
export default function useStudyFetch(load, onUnauthorized) {
  const [state, setState] = useState({ status: 'loading', data: null, code: null })
  useEffect(() => {
    setState({ status: 'loading', data: null, code: null })
    return startStudyLoad(load, {
      onData: (data) => setState({ status: 'ready', data, code: null }),
      onError: (error) => setState({ status: 'error', data: null, code: error.status ?? null }),
      onUnauthorized,
    })
  }, [load, onUnauthorized])
  return state
}
