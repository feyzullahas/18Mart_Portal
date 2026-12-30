import { JSDOM } from 'jsdom'
import { setTimeout as sleep } from 'node:timers/promises'

const headers = { 'User-Agent': '18MartPortal/1.0 (https://github.com/feyzullahas/18Mart_Portal)' }

export async function request(url, method = 'GET') {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers, method, signal: AbortSignal.timeout(20000) })
    if (response.ok) return response
    if (attempt >= 2 || (response.status !== 429 && response.status < 500)) {
      throw new Error('HTTP ' + response.status)
    }
    const delay = Number(response.headers.get('retry-after')) || 5 * (attempt + 1)
    if (delay > 60) throw new Error('HTTP ' + response.status)
    await sleep(delay * 1000)
  }
}

export function candidate(page, label, normalize) {
  const info = page.imageinfo?.[0]
  const meta = info?.extmetadata
  const license = meta?.LicenseShortName?.value
  if (!/^(CC BY(-SA)? [234]\.0|CC BY(-SA)? 2\.5|CC0|Public domain)$/.test(license)) return
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(info.mime)) return
  if (!(info.thumbwidth >= 220 && info.thumbheight >= 140)) return
  const file = page.title.slice(5)
  const title = normalize(file.replace(/\.[^.]+$/, ''))
  const term = normalize(label)
  if (title !== term && !title.startsWith(term + ' ')) return
  const categories = (page.categories ?? []).map(c => c.title.slice(9)).join(' ')
  const exactCategory = page.categories?.some(c => normalize(c.title.slice(9)) === term)
  if (!(exactCategory && title === term) && !/food|cuisine|dish|soup|dessert|pastr|salad|meal|drink|beverage|bread|kebab|pasta|cake|stew|fruit/i.test(categories)) return
  const author = JSDOM.fragment(meta.Attribution?.value || meta.Artist?.value || '')
    .textContent.replace(/\s+/g, ' ').trim()
  if (!author || author.length > 180 || /unknown|no machine-readable/i.test(author)) return
  const path = decodeURIComponent(new URL(info.url).pathname).replace(/^\/wikipedia\/commons\//, '')
  if (!/^[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(jpe?g|png|webp)$/i.test(path) ||
      path.split('/')[2] !== file.replaceAll(' ', '_')) return
  const photo = { name: label, author, license, path }
  if (info.width > 500) photo.thumbnail = true
  return photo
}

export async function searchPhoto(label, normalize) {
  if (!/^[\p{L} .'’-]{3,80}$/u.test(label)) return
  const query = new URLSearchParams({
    action: 'query', format: 'json', formatversion: 2, generator: 'search',
    gsrnamespace: 6, gsrlimit: 10, gsrsearch: 'intitle:"' + label + '" filetype:bitmap',
    prop: 'imageinfo|categories', cllimit: 'max', iiprop: 'url|mime|size|extmetadata',
    iiurlwidth: 400, iiextmetadatafilter: 'Artist|Attribution|LicenseShortName',
  })
  const data = await (await request('https://commons.wikimedia.org/w/api.php?' + query)).json()
  if (data.error) throw new Error(data.error.code)
  for (const page of data.query?.pages ?? []) {
    const photo = candidate(page, label, normalize)
    if (!photo) continue
    const [a, b, file] = photo.path.split('/').map(encodeURIComponent)
    const src = 'https://upload.wikimedia.org/wikipedia/commons/' +
      (photo.thumbnail ? 'thumb/' + a + '/' + b + '/' + file + '/500px-' + file : a + '/' + b + '/' + file)
    const response = await request(src, 'HEAD')
    if (response.headers.get('content-type')?.startsWith('image/')) return photo
  }
}
