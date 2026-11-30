import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../vite.config';

// The PDF worker is a module script. The web image once sent it as plain bytes, the browser refused it, and no PDF opened on a deployed site while every
// browser test (which serves the build another way) passed.
const NGINX = readFileSync(new URL('../../../deploy/docker/nginx.conf', import.meta.url), 'utf8');

describe('the PDF worker is served as a script', () => {
  it('is emitted with a .js name, other files keep theirs', () => {
    const output = config.build?.rollupOptions?.output;
    const name = !Array.isArray(output) && typeof output?.assetFileNames === 'function' ? output.assetFileNames : null;
    expect(name).not.toBeNull();
    const of = (file: string) => name?.({ type: 'asset', names: [file], originalFileNames: [file], source: '', name: file, originalFileName: file });
    expect(of('pdf.worker.min.mjs')).toBe('assets/[name]-[hash].js');
    expect(of('styles.css')).toBe('assets/[name]-[hash][extname]');
  });

  it('and the web server knows .mjs too', () => {
    const assets = NGINX.slice(NGINX.indexOf('location /assets/ {'), NGINX.indexOf('location /models/'));
    expect(assets).toMatch(/location ~ \\\.mjs\$ \{ types \{ \} default_type text\/javascript;/);
  });
});
