import { build } from 'esbuild';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outfile = path.join(here, '.bundle.mjs');

await build({
  entryPoints: [path.join(here, 'eval-core.js')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outfile,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'warning',
});

await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
