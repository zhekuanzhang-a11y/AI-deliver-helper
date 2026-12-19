import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'docs', 'product-intro.html');
const destDir = path.join(root, 'build');
const dest = path.join(destDir, 'intro.html');

fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(src, dest);
console.log('copied docs/product-intro.html -> build/intro.html');
