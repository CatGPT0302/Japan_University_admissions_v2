import { rmSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  // The CSS minifier drops the unprefixed backdrop-filter, which turns the glass off outside Safari.
  build: { cssMinify: false },
  base: './',
  plugins: [
    react(),
    {
      // Unreviewed data must never reach a public build.
      name: 'drop-preview-data',
      apply: 'build',
      closeBundle() {
        if (mode !== 'preview') rmSync('dist/preview.json', { force: true })
      },
    },
  ],
}))
