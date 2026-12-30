import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative, so the built site works locally and from a sub-folder address.
  base: './',
  define: { __BUILT__: JSON.stringify(new Date().toISOString()) },
  // The calculator relies on the React Compiler for its speed.
  plugins: [react(), babel({ include: /src[\\/]calc[\\/].*\.tsx?$/, presets: [reactCompilerPreset()] })],
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500, license: { fileName: 'licenses.md' }, rollupOptions: { input: ['index.html', 'calculator.html'] } },
});
