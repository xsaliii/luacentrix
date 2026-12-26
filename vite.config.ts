import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:3000'
const backendProxy = {
  target: apiProxyTarget,
  changeOrigin: true,
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': backendProxy,
      '/l/': backendProxy,
      '/p/': backendProxy,
      '/reward/': backendProxy,
      '/get/': backendProxy,
      '/getkey': backendProxy,
      '/go/': backendProxy,
    },
  },
  build: { chunkSizeWarningLimit: 1600 },
  worker: { format: 'es' },
})
