import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const vendorDir = path.resolve(__dirname, '../app/src/main/assets/www/vendor');
fs.mkdirSync(vendorDir, { recursive: true });

// 1. Bundle TipTap + ProseMirror extensions into a single local IIFE file
await esbuild.build({
  entryPoints: [path.resolve(__dirname, 'src/tiptap-entry.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome100', 'es2020'],
  outfile: path.join(vendorDir, 'dulos-tiptap.bundle.js'),
});

// 2. Copy prebuilt browser vendor scripts for 100% offline execution
const copies = [
  ['node_modules/jszip/dist/jszip.min.js', 'jszip.min.js'],
  ['node_modules/docx-preview/dist/docx-preview.min.js', 'docx-preview.min.js'],
  ['node_modules/mammoth/mammoth.browser.min.js', 'mammoth.browser.min.js'],
  ['node_modules/dompurify/dist/purify.min.js', 'purify.min.js'],
];

for (const [srcRel, destName] of copies) {
  const src = path.resolve(__dirname, srcRel);
  const dest = path.join(vendorDir, destName);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing vendor asset: ${src}`);
  }
  fs.copyFileSync(src, dest);
}

const files = fs.readdirSync(vendorDir);
console.log('Bundled offline vendor assets:');
for (const f of files) {
  const sz = (fs.statSync(path.join(vendorDir, f)).size / 1024).toFixed(1);
  console.log(`  - ${f} (${sz} KB)`);
}
