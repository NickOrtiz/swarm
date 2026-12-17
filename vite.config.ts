/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173 },
  // Two pages: the Habitat/Laboratory and the Stage (the camera picture with Mote in it, for OBS).
  build: { rollupOptions: { input: { main: 'index.html', stage: 'stage.html', companion: 'companion.html' } } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
