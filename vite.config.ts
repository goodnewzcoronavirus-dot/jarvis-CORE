import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// Relative base so the build works at any GitHub Pages path.
// VITE_TARGET=artifact builds the version that runs inside Claude (dist-artifact/).
const artifact = process.env.VITE_TARGET === 'artifact'

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: artifact ? { alias: { '@mlc-ai/web-llm': fileURLToPath(new URL('./src/stubs/web-llm.ts', import.meta.url)) } } : {},
  build: artifact ? { outDir: 'dist-artifact', assetsInlineLimit: 0 } : {},
})
