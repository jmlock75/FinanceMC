import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// `base` is set for GitHub Pages, which serves the site from /<repo-name>/.
export default defineConfig({
  base: './',
  plugins: [react()],
  test: {
    globals: true,
    environment: 'node',
  },
});
