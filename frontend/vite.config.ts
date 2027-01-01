import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  server: {
    proxy: {
      // Dev-only proxy: Kentkart's Cloudflare WAF blocks Origin: http://localhost:*.
      // Production builds call https://service.kentkart.com/rl1 directly from the browser (0 Vercel cost).
      '/kk-api': {
        target: 'https://service.kentkart.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/kk-api/, '/rl1'),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.removeHeader('origin')
            proxyReq.removeHeader('referer')
          })
        },
      },
    },
  },
  plugins: [react(), {
    name: 'portal-offline-assets',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      if (!dir) return
      const worker = join(dir, 'service-worker.js')
      const assets = Object.keys(bundle).filter(name => /\.(js|css)$/.test(name)).sort()
      const hash = createHash('sha256')
      for (const name of ['index.html', ...assets]) hash.update(readFileSync(join(dir, name)))
      const source = readFileSync(worker, 'utf8')
        .replace('__REVISION__', hash.digest('hex').slice(0, 16))
        .replace('/* BUILD_ASSETS */', assets.map(name => JSON.stringify('/' + name) + ',').join('\n  '))
      writeFileSync(worker, source)
    },
  }],
})
