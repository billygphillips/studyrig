// The dashboard when the API is busy, and a clean console on every dashboard page.
import { expect, test } from '@playwright/test'

// A busy server (the one-at-a-time guard) must not show the researcher an error: the page waits
// for Retry-After and asks again. The refusal is stubbed here; the API's own 503 is tested in
// tests/test_api_dashboard.py.
test('Data: a 503 with Retry-After is retried and the page shows the data', async ({ page }) => {
  const times = []
  let calls = 0
  await page.route('**/api/studies/strategy_demo/data', (route) => {
    calls += 1
    times.push(Date.now())
    if (calls === 1) {
      return route.fulfill({
        status: 503,
        headers: {
          'Retry-After': '1',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Retry-After',
        },
        json: { detail: 'Another data page or export is being prepared. Try again shortly.' },
      })
    }
    return route.fallback()
  })
  await page.goto('/studies/strategy_demo/data')
  await expect(page.locator('section[aria-labelledby="data-sessions"]')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(calls).toBe(2)
  // Retry-After: 1 was honoured (the default first delay is 500 ms).
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(900)
})

// A smoke test only: it runs against the production build, which has no StrictMode double mount,
// so it cannot catch the development-mode 503 (src/dashboard/useStudyFetch.test.js covers that).
test('the dashboard pages log no console errors', async ({ page }) => {
  const problems = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(error.message))
  for (const section of ['setup', 'design', 'data', 'results', 'power', 'export']) {
    await page.goto(`/studies/strategy_demo/${section}`)
    await expect(page.locator('#main h1')).toBeVisible()
    await page.waitForLoadState('networkidle')
  }
  expect(problems).toEqual([])
})
