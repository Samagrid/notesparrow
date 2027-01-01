import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Fonts, character maps and decoders that the PDF library loads when a PDF needs them. */
function pdfFiles(): Plugin {
  const root = join(import.meta.dirname, 'node_modules/pdfjs-dist');
  const files = new Map(['cmaps', 'standard_fonts', 'wasm', 'iccs'].flatMap((dir) => (
    readdirSync(join(root, dir))
      .filter((name) => !/quickjs/i.test(name)) // only for scripts inside PDFs, which are never run
      .map((name): [string, string] => [`pdfjs/${dir}/${name}`, join(root, dir, name)])
  )));
  return {
    name: 'pdf-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.get((request.url ?? '').slice(1).split('?')[0]!);
        if (!file) return next();
        if (file.endsWith('.wasm')) response.setHeader('Content-Type', 'application/wasm');
        if (file.endsWith('.js')) response.setHeader('Content-Type', 'text/javascript');
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, path] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
    },
  };
}

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [react(), pdfFiles()],
  clearScreen: false, // keep Rust's messages on screen
  envPrefix: ['VITE_', 'TAURI_ENV_DEBUG'],
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/prototypes/**'] },
  },
});
