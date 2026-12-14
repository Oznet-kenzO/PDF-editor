// pdf.js の補助データ（日本語 CMap・標準フォントなど）を public/pdfjs にコピーする
import { cpSync, mkdirSync } from 'node:fs';
const src = 'node_modules/pdfjs-dist/';
const dst = 'public/pdfjs/';
mkdirSync(dst, { recursive: true });
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(src + d, dst + d, { recursive: true });
}
console.log('pdf.js assets copied');
