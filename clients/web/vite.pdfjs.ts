import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/*
 * The files pdf.js loads while it draws: character maps (text in East Asian PDFs), the fourteen standard fonts a PDF may leave out, and the
 * decoders for scanned pictures (JBIG2, JPEG 2000). They are served from our own origin under /pdfjs/<version>/ (never a CDN): copied into the
 * build, and read from the package by the dev server.
 */

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
const FOLDERS = ['cmaps', 'standard_fonts', 'wasm'];
const BASE = `pdfjs/${version}/`;
const TYPES: Record<string, string> = { '.wasm': 'application/wasm', '.js': 'text/javascript; charset=utf-8' };

const files = (): string[] => FOLDERS.flatMap((folder) => readdirSync(join(root, folder)).map((name) => `${folder}/${name}`));

export function pdfjsAssets(): Plugin {
  return {
    name: 'manythreads:pdfjs-assets',
    config: () => ({ define: { __PDFJS_ASSETS__: JSON.stringify(`/${BASE}`) } }),
    generateBundle() {
      for (const file of files()) this.emitFile({ type: 'asset', fileName: BASE + file, source: readFileSync(join(root, file)) });
    },
    configureServer(server) {
      const known = new Set(files());
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const file = path.startsWith(`/${BASE}`) ? path.slice(BASE.length + 1) : '';
        if (!known.has(file)) return next();
        res.setHeader('content-type', TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream');
        res.setHeader('content-length', statSync(join(root, file)).size);
        createReadStream(join(root, file)).pipe(res);
      });
    },
  };
}
