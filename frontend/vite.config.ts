import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Vite dev server proxies API calls to the FastAPI backend. Override the
// target with VITE_API_TARGET when running the backend on another port.
const apiTarget = process.env.VITE_API_TARGET ?? 'http://127.0.0.1:8000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
})
