import { readFile, writeFile, appendFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'vite'
import { request, searchPhoto } from './commons.mjs'

const file = 'src/services/dishPhotos.json'
const catalog = JSON.parse(await readFile(file, 'utf8'))
const vite = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
const lookup = await vite.ssrLoadModule('/src/services/dishPhotoLookup.ts')
await vite.close()
const { normalize, dishOptions, dishPhotos } = lookup
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' })
const [year, month] = today.split('-').map(Number)
const sources = [['ÖSEM', 'osem', 'menu']]
for (const date of [new Date(Date.UTC(year, month - 1)), new Date(Date.UTC(year, month))]) {
  const y = date.getUTCFullYear(), m = date.getUTCMonth() + 1
  sources.push(['KYK ' + y + '-' + m, 'kyk?year=' + y + '&month=' + m, 'dinner'])
}

const report = { date: today, sources: {}, added: [], missing: [], errors: [] }
const pending = new Map()
for (const [source, endpoint, key] of sources) {
  try {
    const days = await (await request('https://api.18martportal.tech/meals/' + endpoint)).json()
    if (!Array.isArray(days)) throw new Error('Geçersiz menü yanıtı')
    let count = 0
    for (const day of days) {
      if (day.isError || !Array.isArray(day[key])) throw new Error('Menü verisi alınamadı')
      for (const { name } of day[key]) {
        const options = dishOptions(name)
        const matches = options.map(label => dishPhotos(label)[0])
        for (const [index, label] of options.entries()) {
          count++
          const match = matches[index]
          const term = normalize(label)
          if (match && (match.term === term || !matches.some((other, i) =>
            i !== index && other?.src === match.src))) continue
          if (!term) continue
          if (!pending.has(term)) pending.set(term, { label, sources: [] })
          const item = pending.get(term)
          if (!item.sources.includes(source)) item.sources.push(source)
        }
      }
    }
    report.sources[source] = count || 'Menü boş veya henüz yayınlanmadı'
  } catch (error) {
    report.errors.push({ source, reason: error.message })
  }
}

// Keep Commons requests sequential. A failed lookup never removes a curated entry.
for (const item of pending.values()) {
  await sleep(2100)
  try {
    const photo = await searchPhoto(item.label, normalize)
    if (!photo || catalog.some(p => p.path === photo.path || normalize(p.name) === normalize(item.label))) {
      report.missing.push({ ...item, reason: 'Uygun ve benzersiz görsel bulunamadı' })
      continue
    }
    catalog.push(photo)
    report.added.push({ ...item, ...photo })
  } catch (error) {
    report.missing.push({ ...item, reason: error.message })
    report.errors.push({ source: item.label, reason: error.message })
  }
}
const json = JSON.stringify(report, null, 2) + '\n'
await writeFile('meal-photo-report.json', json)
console.log(json)
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY,
    '## Yemek görselleri · ' + today + '\n\n' + report.added.length + ' eklendi, ' +
    report.missing.length + ' eksik, ' + report.errors.length + ' hata.\n\n' +
    [
      ...Object.entries(report.sources).map(([source, count]) => source + ' · ' + count),
      ...report.added.map(item => 'Eklendi · ' + item.label + ' · ' + item.sources.join(', ')),
      ...report.missing.map(item => 'Eksik · ' + item.label + ' · ' + item.sources.join(', ') + ' · ' + item.reason),
      ...report.errors.map(item => 'Hata · ' + item.source + ' · ' + item.reason),
    ].map(line => '    ' + line.replace(/[\r\n]/g, ' ')).join('\n') + '\n')
}
if (report.added.length && process.argv.includes('--write')) {
  await writeFile(file, JSON.stringify(catalog, null, 2) + '\n')
}
if (report.errors.length) process.exitCode = 1
