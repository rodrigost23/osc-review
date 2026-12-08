import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  // relative paths so the build works on GitHub Pages sub-paths
  base: './',
  plugins: [react()],
  test: {
    environment: 'jsdom',
  },
})
