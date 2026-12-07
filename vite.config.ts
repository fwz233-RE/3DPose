import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: true,
    fs: {
      allow: ['.']
    }
  },
  build: {
    outDir: 'dist',
    target: 'es2022'
  }
})
