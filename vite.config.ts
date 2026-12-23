/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173 },
  // The Habitat/Laboratory, the Stage (the camera picture with Mote in it, for OBS), the companion, and
  // the travel page (devices pretended side by side, docs/TRAVEL.md).
  build: { rollupOptions: { input: { main: 'index.html', stage: 'stage.html', companion: 'companion.html', travel: 'travel.html', settings: 'settings.html' } } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
