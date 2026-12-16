import { useEffect, useState } from 'react'
import { ApiError } from '../api.js'

// Loads one dashboard read for a page: { status: 'loading' | 'ready' | 'error', data, code } (code is the HTTP status of a failed read, if any). A 401
// (the researcher token went stale) is passed to the layout, which asks for the token again.
export default function useStudyFetch(load, onUnauthorized) {
  const [state, setState] = useState({ status: 'loading', data: null, code: null })
  useEffect(() => {
    const controller = new AbortController()
    setState({ status: 'loading', data: null, code: null })
    // The request starts one tick later. React's development mode (StrictMode) mounts a page,
    // unmounts it and mounts it again at once; without this, the first mount's request would
    // reach the server and the second would be refused by its one-at-a-time guard (a 503 in
    // the console). Cleanup in that same tick cancels the timer, so only one request is sent.
    // Aborting also stops a request for a page the user has already left.
    let started = false
    const timer = setTimeout(() => {
      started = true
      run()
    }, 0)
    function run() {
      load({ signal: controller.signal })
        .then((data) => setState({ status: 'ready', data, code: null }))
        .catch((error) => {
          if (error.name === 'AbortError') return
          if (error instanceof ApiError && error.status === 401) onUnauthorized()
          else setState({ status: 'error', data: null, code: error.status ?? null })
        })
    }
    return () => {
      clearTimeout(timer)
      if (started) controller.abort()
    }
  }, [load, onUnauthorized])
  return state
}
