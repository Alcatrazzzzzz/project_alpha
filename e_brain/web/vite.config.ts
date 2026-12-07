import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const api = 'http://127.0.0.1:8081'

export default defineConfig({
  plugins: [react()],
  // The graph chunk is imported lazily; prebundle it at startup so the first
  // browser visit does not trigger a mid-session dependency re-optimization.
  optimizeDeps: {
    include: ['3d-force-graph'],
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/health': { target: api, changeOrigin: true },
      '/graph': { target: api, changeOrigin: true },
      '/tags': { target: api, changeOrigin: true },
      '/events': { target: api, changeOrigin: true },
      '/links': { target: api, changeOrigin: true },
      '/search': { target: api, changeOrigin: true },
    },
  },
})
