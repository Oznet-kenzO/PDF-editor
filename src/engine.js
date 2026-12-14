// PDF の読み込み・描画・書き出し
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { PDFDocument, rgb, degrees, LineCapStyle, LineJoinStyle, pushGraphicsState, popGraphicsState, setLineJoin } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import hbWasmUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url';
import { subsetFont } from './subset.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const asset = (p) => new URL(p, document.baseURI).href;

// 文字の配置に使う定数（BIZ UDGothic: ascent 1802 / 2048）
export const ASC = 0.88;
export const LH = 1.3;
export const FONT_URL = asset('fonts/BIZUDGothic-Regular.ttf');

let srcSeq = 0;
export const sources = new Map();

export async function loadSource(bytes, name) {
  const pdf = await pdfjsLib.getDocument({
    data: bytes.slice(),
    cMapUrl: asset('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: asset('pdfjs/standard_fonts/'),
    wasmUrl: asset('pdfjs/wasm/'),
    iccUrl: asset('pdfjs/iccs/'),
    isEvalSupported: false,
  }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    pages.push({ w: vp.width, h: vp.height, rotate: p.rotate, vp });
  }
  const id = 's' + ++srcSeq;
  const src = { id, name, bytes, pdf, pages };
  sources.set(id, src);
  return src;
}

let blankId = null;
export async function blankSource() {
  if (blankId && sources.has(blankId)) return sources.get(blankId);
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]);
  const src = await loadSource(await doc.save(), '白紙');
  blankId = src.id;
  return src;
}

// 表示上のページサイズ（追加回転を反映）
export function dispSize(item) {
  const b = sources.get(item.src).pages[item.idx];
  return item.rot % 180 ? { w: b.h, h: b.w, bw: b.w, bh: b.h } : { w: b.w, h: b.h, bw: b.w, bh: b.h };
}

// 元の向き(base)座標 → 表示座標 の SVG 変換
export function svgTransform(rot, bw, bh) {
  switch (rot) {
    case 90: return `matrix(0 1 -1 0 ${bh} 0)`;
    case 180: return `matrix(-1 0 0 -1 ${bw} ${bh})`;
    case 270: return `matrix(0 -1 1 0 0 ${bw})`;
    default: return '';
  }
}
// 表示座標 → base 座標
export function toBase(rot, bw, bh, X, Y) {
  switch (rot) {
    case 90: return [Y, bh - X];
    case 180: return [bw - X, bh - Y];
    case 270: return [bw - Y, X];
    default: return [X, Y];
  }
}
// base 座標 → 表示座標
export function toDisp(rot, bw, bh, x, y) {
  switch (rot) {
    case 90: return [bh - y, x];
    case 180: return [bw - x, bh - y];
    case 270: return [y, bw - x];
    default: return [x, y];
  }
}

// ページを canvas に描画。cssWidth: 表示幅(px)
export async function renderPage(item, cssWidth, canvas) {
  const src = sources.get(item.src);
  const page = await src.pdf.getPage(item.idx + 1);
  const d = dispSize(item);
  const scale = cssWidth / d.w;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  // iPad のメモリ上限に配慮して canvas の画素数を制限
  let s = scale * dpr;
  const maxPx = 16e6;
  if (d.w * s * d.h * s > maxPx) s = Math.sqrt(maxPx / (d.w * d.h));
  const vp = page.getViewport({ scale: s, rotation: (page.rotate + item.rot) % 360 });
  canvas = canvas || document.createElement('canvas');
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}

// 書き込み(注釈)を SVG 文字列に
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function inkPath(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  if (pts.length === 1) d += `L${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) d += `L${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)}`;
  return d;
}
export function annSvg(a, hidden) {
  if (a.type === 'ink') {
    return `<path data-id="${a.id}" d="${inkPath(a.pts)}" fill="none" stroke="${esc(a.color)}" stroke-width="${a.width}" stroke-opacity="${a.opacity ?? 1}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (a.type === 'text') {
    if (hidden) return '';
    const lines = a.text.split('\n');
    return `<g data-id="${a.id}" transform="rotate(${-a.a} ${a.x} ${a.y})" fill="${esc(a.color)}" font-size="${a.size}" style="white-space:pre">` +
      lines.map((l, i) => `<text x="${a.x}" y="${a.y + a.size * (ASC + i * LH)}">${esc(l)}</text>`).join('') + '</g>';
  }
  return '';
}

// テキストの大きさ（base 単位）
const mctx = document.createElement('canvas').getContext('2d');
export function textBox(a) {
  mctx.font = `${a.size}px "BIZ UDGothic", sans-serif`;
  const lines = a.text.split('\n');
  const w = Math.max(a.size * 0.5, ...lines.map((l) => mctx.measureText(l).width));
  return { w, h: a.size * (lines.length - 1) * LH + a.size * 1.12 };
}

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

let fontBytes = null, hbBytes = null;
// 使う文字だけのフォントを作る（pdf-lib 内蔵の間引き機能は日本語の文字が欠けるため使わない）
async function getFontFor(text) {
  if (!fontBytes) fontBytes = await (await fetch(FONT_URL)).arrayBuffer();
  if (!hbBytes) hbBytes = await (await fetch(hbWasmUrl)).arrayBuffer();
  return subsetFont(hbBytes, fontBytes, text);
}

// 並び・回転・書き込みを反映した PDF を作る
export async function exportPdf(items, onProgress) {
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const libDocs = new Map();
  const getLib = async (id) => {
    if (!libDocs.has(id)) libDocs.set(id, await PDFDocument.load(sources.get(id).bytes, { ignoreEncryption: true, updateMetadata: false }));
    return libDocs.get(id);
  };
  // 同じ元 PDF のページはまとめてコピー（フォント等の重複を防ぐ）
  const copied = new Array(items.length);
  const bySrc = new Map();
  items.forEach((it, i) => {
    if (!bySrc.has(it.src)) bySrc.set(it.src, []);
    bySrc.get(it.src).push(i);
  });
  for (const [sid, list] of bySrc) {
    const lib = await getLib(sid);
    let rest = list;
    while (rest.length) {
      const seen = new Set(), now = [], later = [];
      for (const i of rest) (seen.has(items[i].idx) ? later : (seen.add(items[i].idx), now)).push(i);
      const pages = await out.copyPages(lib, now.map((i) => items[i].idx));
      now.forEach((i, k) => (copied[i] = pages[k]));
      rest = later;
    }
  }
  let font = null;
  const allText = items.flatMap((it) => it.ann.filter((a) => a.type === 'text').map((a) => a.text)).join('');
  if (allText.trim()) {
    font = await out.embedFont(await getFontFor(allText), { subset: false });
  }
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const base = sources.get(it.src).pages[it.idx];
    const page = out.addPage(copied[i]);
    page.setRotation(degrees((base.rotate + it.rot) % 360));
    const conv = (x, y) => base.vp.convertToPdfPoint(x, y);
    for (const a of it.ann) {
      if (a.type === 'ink' && a.pts.length) {
        const pts = a.pts.map(([x, y]) => conv(x, y));
        if (pts.length === 1) pts.push(pts[0]);
        const path = pts.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(2)} ${(-y).toFixed(2)}`).join('');
        page.pushOperators(pushGraphicsState(), setLineJoin(LineJoinStyle.Round));
        page.drawSvgPath(path, { x: 0, y: 0, borderColor: hexToRgb(a.color), borderWidth: a.width, borderOpacity: a.opacity ?? 1, borderLineCap: LineCapStyle.Round });
        page.pushOperators(popGraphicsState());
      } else if (a.type === 'text' && font) {
        const rad = (a.a * Math.PI) / 180;
        const dx = Math.sin(rad), dy = Math.cos(rad);
        a.text.split('\n').forEach((line, k) => {
          if (!line) return;
          const off = a.size * (ASC + k * LH);
          const [px, py] = conv(a.x + dx * off, a.y + dy * off);
          page.drawText(line, { x: px, y: py, size: a.size, font, color: hexToRgb(a.color), rotate: degrees(base.rotate + a.a) });
        });
      }
    }
    onProgress && onProgress((i + 1) / items.length);
  }
  return out.save();
}
