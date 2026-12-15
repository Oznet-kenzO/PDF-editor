// スタンプ（消防設備の図示記号・点検用・自分で登録したもの）
// 記号の形は JIS / パナソニック「配線図記号の読み方：自動火災報知装置」を参考に描いています。

const JP = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif';
const LAT = 'Arial,"Helvetica Neue",Helvetica,sans-serif';
const LW = 5; // 線の太さ（100 単位の箱に対して）

// 描画の道具
const arcDown = (c, cx, top, r) => { // 上が平らな半円
  c.beginPath(); c.moveTo(cx - r, top); c.lineTo(cx + r, top); c.arc(cx, top, r, 0, Math.PI); c.closePath(); c.stroke();
};
const line = (c, x0, y0, x1, y1) => { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
const circ = (c, cx, cy, r) => { c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); };
const rect = (c, x, y, w, h) => c.strokeRect(x, y, w, h);
const letter = (c, ch, cx, cy, size, font = LAT, bold = false) => {
  c.font = `${bold ? '700 ' : ''}${size}px ${font}`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(ch, cx, cy + size * 0.05);
};

// 組み込みスタンプ: w×h の箱に描く
export const BUILTIN = [
  // 自動火災報知設備
  { id: 'f_sado', g: 'fire', name: '差動式スポット型感知器', w: 100, h: 56, draw: (c) => { arcDown(c, 50, 4, 46); line(c, 6, 13, 94, 13); } },
  { id: 'f_teion', g: 'fire', name: '定温式スポット型感知器', w: 100, h: 56, draw: (c) => arcDown(c, 50, 4, 46) },
  { id: 'f_teion_wp', g: 'fire', name: '定温式スポット型（防水形）', w: 100, h: 56, draw: (c) => { arcDown(c, 50, 4, 46); line(c, 50, 4, 50, 50); } },
  { id: 'f_teion_ac', g: 'fire', name: '定温式スポット型（耐酸形）', w: 100, h: 56, draw: (c) => { arcDown(c, 50, 4, 46); line(c, 41, 4, 41, 49); line(c, 59, 4, 59, 49); } },
  { id: 'f_teion_sp', g: 'fire', name: '定温式スポット型（特種）', w: 140, h: 56, draw: (c) => { arcDown(c, 50, 4, 46); circ(c, 122, 38, 13); } },
  { id: 'f_smoke', g: 'fire', name: '煙感知器', w: 80, h: 92, draw: (c) => { rect(c, 4, 4, 72, 84); line(c, 4, 16, 76, 16); letter(c, 'S', 40, 54, 50); } },
  { id: 'f_smoke_combo', g: 'fire', name: '熱煙複合式スポット型感知器', w: 80, h: 100, draw: (c) => { rect(c, 4, 4, 72, 92); line(c, 4, 15, 76, 15); line(c, 4, 25, 76, 25); letter(c, 'S', 40, 63, 50); } },
  { id: 'f_flame', g: 'fire', name: '炎感知器', w: 100, h: 100, draw: (c) => { circ(c, 50, 50, 46); line(c, 50, 4, 12, 76); line(c, 50, 4, 88, 76); } },
  { id: 'f_p', g: 'fire', name: 'P型発信機', w: 100, h: 100, draw: (c) => { circ(c, 50, 50, 46); letter(c, 'P', 52, 51, 64); } },
  { id: 'f_bell', g: 'fire', name: '地区音響装置（ベル）', w: 100, h: 100, draw: (c) => { circ(c, 50, 50, 46); letter(c, 'B', 51, 51, 64); } },
  { id: 'f_lamp', g: 'fire', name: '表示灯', w: 100, h: 100, draw: (c) => {
    circ(c, 50, 50, 46);
    c.beginPath(); const x = 30, r = 46, dy = Math.sqrt(r * r - (50 - x) ** 2);
    c.moveTo(x, 50 - dy); c.arc(50, 50, r, Math.atan2(-dy, x - 50), Math.atan2(dy, x - 50), true);
    c.closePath(); c.fill();
  } },
  { id: 'f_recv', g: 'fire', name: '受信機', w: 190, h: 100, draw: (c) => { rect(c, 4, 4, 182, 92); line(c, 4, 4, 186, 96); line(c, 186, 4, 4, 96); line(c, 95, 4, 95, 96); line(c, 4, 50, 186, 50); } },
  { id: 'f_subrecv', g: 'fire', name: '副受信機', w: 190, h: 100, draw: (c) => { rect(c, 4, 4, 182, 92); line(c, 95, 4, 95, 96); line(c, 4, 50, 186, 50); } },
  { id: 'f_relay', g: 'fire', name: '中継器', w: 92, h: 100, draw: (c) => { rect(c, 4, 4, 84, 92); line(c, 4, 36, 88, 36); line(c, 46, 4, 46, 36); } },
  { id: 'f_box', g: 'fire', name: '機器収容箱', w: 180, h: 90, draw: (c) => rect(c, 4, 4, 172, 82) },
  { id: 'f_ohm', g: 'fire', name: '終端抵抗器', w: 100, h: 100, draw: (c) => letter(c, 'Ω', 50, 50, 96) },
  { id: 'f_det', g: 'fire', name: '差動式分布型感知器 検出部', w: 100, h: 100, draw: (c) => { line(c, 4, 4, 96, 4); line(c, 4, 96, 96, 96); line(c, 10, 4, 90, 96); line(c, 90, 4, 10, 96); } },
  { id: 'f_test', g: 'fire', name: '差動スポット試験器', w: 100, h: 100, draw: (c) => { rect(c, 4, 4, 92, 92); letter(c, 'T', 50, 52, 66); } },
  { id: 'f_ihou', g: 'fire', name: '移報器', w: 100, h: 100, draw: (c) => { rect(c, 4, 4, 92, 92); letter(c, 'R', 51, 52, 66); } },
  // 点検用
  { id: 'k_check', g: 'check', name: 'チェック', w: 100, h: 100, draw: (c) => { c.lineWidth = 12; c.beginPath(); c.moveTo(10, 52); c.lineTo(40, 84); c.lineTo(92, 14); c.stroke(); } },
  { id: 'k_maru', g: 'check', name: '○', w: 100, h: 100, draw: (c) => { c.lineWidth = 9; circ(c, 50, 50, 42); } },
  { id: 'k_batsu', g: 'check', name: '×', w: 100, h: 100, draw: (c) => { c.lineWidth = 10; line(c, 12, 12, 88, 88); line(c, 88, 12, 12, 88); } },
  { id: 'k_sankaku', g: 'check', name: '△', w: 100, h: 92, draw: (c) => { c.lineWidth = 9; c.beginPath(); c.moveTo(50, 8); c.lineTo(94, 86); c.lineTo(6, 86); c.closePath(); c.stroke(); } },
  ...['済', '良', '不良', '要確認', '要交換', '未点検', '撤去', '新設'].map((t) => textStampDef('k_t_' + t, t, t.length === 1 ? 'circle' : 'rect', 'check')),
];

export function textStampDef(id, text, shape, g = 'mine') {
  const n = [...text].length;
  if (shape === 'circle') {
    return { id, g, name: text, text, shape, w: 100, h: 100, draw: (c) => {
      c.lineWidth = 6; circ(c, 50, 50, 45);
      const sz = n === 1 ? 62 : n === 2 ? 40 : 30;
      c.font = `700 ${sz}px ${JP}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, 50, 52, 80);
    } };
  }
  const w = Math.max(60, 16 + n * 40);
  return { id, g, name: text, text, shape, w, h: 60, draw: (c) => {
    c.lineWidth = shape === 'none' ? 0 : 5;
    if (shape !== 'none') { c.beginPath(); c.roundRect ? c.roundRect(4, 4, w - 8, 52, 8) : c.rect(4, 4, w - 8, 52); c.stroke(); }
    c.font = `700 40px ${JP}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, w / 2, 32, w - 16);
  } };
}

// ---- 自分で登録したスタンプ（この端末に保存） ----
const KEY = 'pdfedit.stamps.v1';
let custom = [];
try { custom = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { custom = []; }
function saveCustom() {
  try { localStorage.setItem(KEY, JSON.stringify(custom)); return true; } catch { return false; }
}
export const customStamps = () => custom;
export function addImageStamp(name, url, ar, natW) {
  const s = { id: 'c_' + Date.now().toString(36), kind: 'image', name, url, ar, natW };
  custom.push(s);
  if (!saveCustom()) { custom.pop(); throw new Error('この端末に保存できませんでした（容量不足の可能性）'); }
  return s;
}
export function addTextStamp(text, shape) {
  const s = { id: 'c_' + Date.now().toString(36), kind: 'text', name: text, text, shape };
  custom.push(s);
  saveCustom();
  return s;
}
export function removeCustom(id) {
  custom = custom.filter((s) => s.id !== id);
  saveCustom();
}

// ---- 画像化 ----
const cache = new Map();
function defOf(id) {
  const b = BUILTIN.find((s) => s.id === id);
  if (b) return b;
  const c = custom.find((s) => s.id === id);
  if (!c) return null;
  if (c.kind === 'text') return { ...textStampDef(c.id, c.text, c.shape), name: c.name };
  return c;
}
// 「大きさ」1 あたりの幅（記号は 100 単位の箱を基準にそろえる）
export function unitFactor(id) {
  const d = defOf(id);
  return !d || d.kind === 'image' ? 1 : d.w / 100;
}
export function stampName(id) {
  return defOf(id)?.name || '';
}
// {url, ar, natW?} を返す。色付きの記号は色ごとに作る
export function stampImage(id, color = '#e02424') {
  const d = defOf(id);
  if (!d) return null;
  if (d.kind === 'image') return { url: d.url, ar: d.ar, natW: d.natW, fixedColor: true };
  const key = id + '|' + color;
  if (cache.has(key)) return cache.get(key);
  const S = 6;
  const cv = document.createElement('canvas');
  cv.width = Math.round(d.w * S);
  cv.height = Math.round(d.h * S);
  const c = cv.getContext('2d');
  c.scale(S, S);
  c.strokeStyle = c.fillStyle = color;
  c.lineWidth = LW;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  d.draw(c);
  const v = { url: cv.toDataURL('image/png'), ar: d.w / d.h };
  cache.set(key, v);
  return v;
}

// 図面の一部（canvas）からスタンプ用の画像を作る。白っぽい部分は透明にする
export function canvasToStampUrl(cv) {
  const c = cv.getContext('2d');
  const img = c.getImageData(0, 0, cv.width, cv.height);
  const p = img.data;
  for (let i = 0; i < p.length; i += 4) {
    const w = Math.min(p[i], p[i + 1], p[i + 2]);
    if (w >= 245) p[i + 3] = 0;
    else if (w > 200) p[i + 3] = Math.round(((245 - w) / 45) * p[i + 3]);
  }
  c.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}
