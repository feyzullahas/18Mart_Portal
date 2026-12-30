import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
})
try {
  const { dishPhotos } = await vite.ssrLoadModule('/src/services/dishPhotoLookup.ts')
  for (const row of [
    'Ali Nazik',
    'Köz Biber Çorba / Tarhana Çorba',
    'Galeta Unlu Tavuk + Garnitür / Sebze Graten',
    'Tavuk Fajita / Et Fajita / İmam Bayıldı',
    'Ayran veya Meyve Suyu',
    'Nohut Yemeği - Ispanak Graten',
  ]) {
    const labels = row.split(/ \/ | veya | - /).map(s => s.split(' + ')[0])
    const photos = dishPhotos(row)
    assert.deepEqual(photos.map(photo => photo.label), labels)
    assert.equal(new Set(photos.map(photo => photo.src)).size, labels.length)
  }
} finally {
  await vite.close()
}
