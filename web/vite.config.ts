import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative base: the dsh host serves this build under /duet/.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
})
