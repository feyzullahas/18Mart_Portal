import { build, preview } from 'vite'
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'

const [label = 'current', reference] = process.argv.slice(2)
for (const name of [label, reference]) if (name) assert.match(name, /^[\w-]+$/)
const dir = '.perf/' + label
mkdirSync(dir, { recursive: true })
const outDir = '.perf/site'
const date = '2026-05-12'
const series = { time: [date], weathercode: [0], temperature_2m_max: [23],
  temperature_2m_min: [12], precipitation_probability_max: [0] }
const fixtures = {
  '/weather/current': { current: { temperature_2m: 19, apparent_temperature: 18,
    weathercode: 0, relative_humidity_2m: 50, wind_speed_10m: 8, precipitation: 0 } },
  '/weather/forecast': { hourly: { time: [] }, daily: series },
  '/bus/lines': { lines: [], stops_index: [] },
  '/meals/osem': [{ date, dateRaw: date, menu: [{ name: 'Pilav' }], isToday: true }],
  '/calendar/list': { calendars: [], sub_calendars: {} },
  '/meals/kyk': []
}
let slow = false
const hits = []
const api = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  hits.push(path)
  await wait(slow && path.startsWith('/meals') ? 4000 : 100)
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' })
  res.end(JSON.stringify(fixtures[path] ?? []))
})
await new Promise(resolve => api.listen(0, '127.0.0.1', resolve))
process.env.VITE_API_URL = 'http://127.0.0.1:' + api.address().port
let server, browser
const results = { runs: [], pixels: {} }
try {
  await build({ build: { outDir }, logLevel: 'warn' })
  const html = readFileSync(outDir + '/index.html','utf8')
  const entry = html.match(/src="(\/assets\/[^"]+\.js)"/)[1]
  results.entryGzip = gzipSync(readFileSync(outDir + entry)).length
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1' },
    plugins: [{ name: 'local-analytics', configurePreviewServer(s) {
      s.middlewares.use('/_vercel/insights/script.js', (_, res) => {
        res.setHeader('Content-Type','application/javascript')
        res.end('void 0')
      })
    }}] })
  const url = server.resolvedUrls.local[0]
  browser = await chromium.launch({ channel: 'chrome' })
  for (const [width, delayed] of [[390,false],[390,true],[390,false],[390,true],
    [390,false],[390,true],[320,false],[768,false],[1440,false]]) {
    slow = delayed
    hits.length = 0
    const c = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 768 })
    await c.route('https://**/*', r => r.abort())
    const p = await c.newPage()
    p.setDefaultTimeout(9000)
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    let loads = 0
    p.on('framenavigated', f => { if (f === p.mainFrame()) loads++ })
    await p.addInitScript(() => {
      new MutationObserver(() => {
        if (!window.readyAt && document.querySelector('main h1'))
          window.readyAt = performance.timeOrigin + performance.now()
      }).observe(document, { subtree: true, childList: true })
    })
    const start = Date.now()
    await p.goto(url, { waitUntil: 'commit' })
    await p.waitForFunction(() => !!navigator.serviceWorker.controller)
    await wait(300)
    await p.locator('main h1').waitFor()
    await p.getByText('19', {exact:false}).first().waitFor()
    await wait(550)
    const ms = Math.round(await p.evaluate(() => window.readyAt) - start)
    assert.ok(ms > 0)
    results.runs.push({ width, delayed, ms, loads, hits: hits.length })
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width)
    if (!delayed && !Object.hasOwn(results.pixels, width)) {
      const file = '/' + width + '.png'
      const shot = await p.screenshot({ path: dir + file, animations: 'disabled' })
      results.pixels[width] = null
      if (reference) {
        const a = PNG.sync.read(readFileSync('.perf/' + reference + file))
        const b = PNG.sync.read(shot)
        results.pixels[width] = pixelmatch(a.data,b.data,null,width,844,{threshold:0.1})
      }
      const nav = p.locator('nav:visible button')
      for (const i of [1,2,3,4,0]) {
        await nav.nth(i).click()
        await p.locator(['main h1','.meals-card','.bus-card','.portal-lock-action','.calendar-card'][i]).first().waitFor()
      }
      if (width === 320) {
        await c.setOffline(true)
        await p.reload({ waitUntil: 'commit' }).catch(() => {})
        await wait(800)
        results.offline = await p.locator('main h1').isVisible()
        if (results.offline) {
          for (const [index, selector] of [[1,'.meals-card'],[2,'.bus-card'],[4,'.calendar-card']]) {
            await nav.nth(index).click()
            await p.locator(selector).waitFor()
          }
        }
      }
      if (width === 390) {
        await p.evaluate(() => {
          localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'Test', email: 't@example.test' }))
          localStorage.setItem('token', 'test.' + btoa(JSON.stringify({ exp: 4102444800 })) + '.test')
        })
        await p.reload()
        await p.locator('.day-week .day-dates button').first().click()
        await p.locator('.day-week .day-dates button[aria-pressed=true]').waitFor()
        await p.getByRole('button', { name: 'Not ekle', exact: true }).click()
        await p.locator('.home-notes-input').waitFor()
        await nav.nth(3).click()
        await p.locator('.schedule-card').waitFor()
        await p.locator('.user-button').click()
        await p.getByText('Profilim').click()
        await p.locator('.profile-settings').waitFor()
      }
    }
    assert.deepEqual(errors, [])
    await c.close()
  }
  for (const delayed of [false,true]) {
    const times = results.runs.filter(r => r.width === 390 && r.delayed === delayed).map(r => r.ms)
    results[delayed ? 'slowMedian' : 'median'] = times.sort((a,b)=>a-b)[1]
  }
  console.log(results)
  writeFileSync(dir + '/results.json', JSON.stringify(results,null,2))
  if (reference) {
    assert.equal(results.offline, true)
    assert.ok(results.runs.every(r => r.loads === 1 && r.hits <= 5))
    assert.ok(results.slowMedian < 2000)
  }
  if (reference) assert.ok(Object.values(results.pixels).every(n => n === 0))
} finally {
  await browser?.close()
  await server?.close()
  api.close()
}
