import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { build as bundle } from 'esbuild';
import { resolve } from 'node:path';
import { version } from './package.json';
import type { Plugin } from 'vite';

/** AI アプリから単独で起動される MCP サーバーを、依存も含めて 1 ファイルにまとめる */
function mcpServer(): Plugin {
  let outDir = '';
  return {
    name: 'inknel-mcp-server',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await bundle({
        entryPoints: [resolve(__dirname, 'electron/mcp/server.ts')],
        outfile: resolve(outDir, 'mcp.mjs'),
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node20',
        legalComments: 'none',
        define: { __INKNEL_VERSION__: JSON.stringify(version) },
      });
    },
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), mcpServer()],
    build: {
      outDir: 'out/main',
      lib: {
        entry: resolve(__dirname, 'electron/main.ts'),
        formats: ['es'],
        fileName: () => 'index.js',
      },
      rollupOptions: {
        output: {
          entryFileNames: 'index.js',
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      lib: {
        entry: resolve(__dirname, 'electron/preload.ts'),
        formats: ['cjs'],
        fileName: () => 'index.cjs',
      },
      rollupOptions: {
        output: {
          entryFileNames: 'index.cjs',
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    build: {
      outDir: 'out/renderer',
      rollupOptions: {
        input: resolve(__dirname, 'src/index.html'),
      },
    },
    plugins: [react()],
    optimizeDeps: {
      include: ['@codemirror/state', '@codemirror/view'],
    },
  },
});
