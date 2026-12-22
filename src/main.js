import './style.css';
import Sortable from 'sortablejs';
import * as E from './engine.js';
import * as ST from './stamps.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------- 状態 ----------
let pages = []; // {id, src, idx, rot, ann: []}
let sel = new Set();
let seq = 0;
const nid = (p) => p + Date.now().toString(36) + (++seq).toString(36);
let undoS = [], redoS = [];
let dirty = false;
let view = 'grid';

function pushUndo() {
  undoS.push(JSON.stringify(pages));
  if (undoS.length > 100) undoS.shift();
  redoS = [];
  dirty = true;
  updButtons();
}
function undo() {
  if (!undoS.length) return;
  commitText();
  redoS.push(JSON.stringify(pages));
  pages = JSON.parse(undoS.pop());
  afterChange();
}
function redo() {
  if (!redoS.length) return;
  commitText();
  undoS.push(JSON.stringify(pages));
  pages = JSON.parse(redoS.pop());
  afterChange();
}
function afterChange() {
  const ids = new Set(pages.map((p) => p.id));
  sel = new Set([...sel].filter((id) => ids.has(id)));
  ed.selId = null;
  if (view === 'edit') {
    if (!pages.length) return showGrid();
    ed.cur = Math.min(ed.cur, pages.length - 1);
    renderEditor();
  } else renderGrid();
  updButtons();
}
function updButtons() {
  $('bUndo').disabled = !undoS.length;
  $('bRedo').disabled = !redoS.length;
  $('bSave').disabled = !pages.length;
}

// ---------- 通知・ダイアログ ----------
let toastT;
function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), ms);
}
function modal(html) {
  $('modalBox').innerHTML = html;
  $('modal').hidden = false;
  return $('modalBox');
}
function closeModal() {
  $('modal').hidden = true;
  $('modalBox').innerHTML = '';
}
function confirmBox(title, msg, okLabel, danger) {
  return new Promise((res) => {
    const b = modal(`<h3>${esc(title)}</h3><p>${esc(msg)}</p><div class="btns"><button id="mNo">キャンセル</button><button id="mOk" class="${danger ? 'primary' : 'primary'}">${esc(okLabel)}</button></div>`);
    b.querySelector('#mNo').onclick = () => (closeModal(), res(false));
    b.querySelector('#mOk').onclick = () => (closeModal(), res(true));
  });
}

// ---------- ファイル読み込み ----------
let pickCb = null;
function pickFiles(cb) {
  pickCb = cb;
  $('file').value = '';
  $('file').click();
}
$('file').addEventListener('change', () => {
  const files = [...$('file').files];
  if (files.length && pickCb) pickCb(files);
});

async function readFiles(files) {
  const list = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!list.length) {
    toast('PDF ファイルを選んでください');
    return [];
  }
  const b = modal(`<h3>読み込み中…</h3><p id="mMsg"></p><div class="prog"><div id="mBar"></div></div>`);
  const items = [];
  const errs = [];
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    b.querySelector('#mMsg').textContent = `${f.name}（${i + 1} / ${list.length}）`;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const src = await E.loadSource(bytes, f.name.replace(/\.pdf$/i, ''));
      src.pages.forEach((_, k) => items.push({ id: nid('p'), src: src.id, idx: k, rot: 0, ann: [] }));
    } catch (e) {
      console.error(e);
      errs.push(f.name + (e && e.name === 'PasswordException' ? '（パスワード付きのため開けません）' : '（読み込めませんでした）'));
    }
    b.querySelector('#mBar').style.width = ((i + 1) / list.length) * 100 + '%';
  }
  closeModal();
  if (errs.length) toast(errs.join('\n'), 5000);
  return items;
}

async function addFiles(files, at) {
  const items = await readFiles(files);
  if (!items.length) return;
  pushUndo();
  if (at == null || at > pages.length) at = pages.length;
  pages.splice(at, 0, ...items);
  sel = new Set(items.map((p) => p.id));
  if (view === 'edit') showGrid();
  else renderGrid();
  updButtons();
  toast(`${items.length} ページ追加しました`);
}
const insertPos = () => {
  let last = -1;
  pages.forEach((p, i) => sel.has(p.id) && (last = i));
  return last < 0 ? pages.length : last + 1;
};

async function addBlank() {
  const src = await E.blankSource();
  const at = insertPos();
  pushUndo();
  const item = { id: nid('p'), src: src.id, idx: 0, rot: 0, ann: [] };
  pages.splice(at, 0, item);
  sel = new Set([item.id]);
  renderGrid();
  updButtons();
}

// ---------- 一覧 ----------
const thumbCache = new Map(); // key -> blob URL
const THUMB_W = 200;
const tkey = (p) => `${p.src}:${p.idx}:${p.rot}`;
let thumbQ = [], thumbBusy = 0;
const io = new IntersectionObserver((ents) => {
  for (const en of ents) if (en.isIntersecting) {
    io.unobserve(en.target);
    queueThumb(en.target);
  }
}, { root: $('grid'), rootMargin: '400px' });

function queueThumb(el) {
  thumbQ.push(el);
  pumpThumbs();
}
async function pumpThumbs() {
  while (thumbBusy < 2 && thumbQ.length) {
    const el = thumbQ.shift();
    const p = pages.find((x) => x.id === el.dataset.id);
    if (!p || !el.isConnected) continue;
    const key = tkey(p);
    if (thumbCache.has(key)) {
      setThumb(el, thumbCache.get(key));
      continue;
    }
    thumbBusy++;
    (async () => {
      try {
        const c = await E.renderPage(p, THUMB_W);
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
        const url = URL.createObjectURL(blob);
        thumbCache.set(key, url);
        c.width = c.height = 0;
        document.querySelectorAll(`.card .pg[data-key="${key}"]`).forEach((x) => setThumb(x, url));
      } catch (e) {
        console.error(e);
      }
      thumbBusy--;
      pumpThumbs();
    })();
  }
}
function setThumb(el, url) {
  let img = el.querySelector('img');
  if (!img) {
    img = document.createElement('img');
    img.alt = '';
    img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    el.prepend(img);
  }
  img.src = url;
}

function overlaySvg(p, hideId, extra = '') {
  const d = E.dispSize(p);
  return `<svg viewBox="0 0 ${d.w} ${d.h}" xmlns="http://www.w3.org/2000/svg"><g transform="${E.svgTransform(p.rot, d.bw, d.bh)}">${p.ann.map((a) => E.annSvg(a, a.id === hideId)).join('')}${extra}</g></svg>`;
}

const CHECK = '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>';
function cardHtml(p, i) {
  const d = E.dispSize(p);
  const src = E.sources.get(p.src);
  const sz = d.w / d.h > 1 / 1.1 ? 'width:100%' : 'height:100%';
  return `<div class="card${sel.has(p.id) ? ' sel' : ''}" data-id="${p.id}">
    <span class="chk">${CHECK}</span>
    <button class="edit" data-edit="${i}" title="このページに書き込む">✎ 書く</button>
    <div class="thumb"><div class="pg" data-id="${p.id}" data-key="${tkey(p)}" style="${sz};aspect-ratio:${d.w}/${d.h}">${p.ann.length ? overlaySvg(p) : ''}</div></div>
    <div class="num">${i + 1}</div>
    <div class="src">${esc(src.name)} p.${p.idx + 1}</div>
  </div>`;
}

function renderGrid() {
  $('gridView').classList.toggle('empty', !pages.length);
  const g = $('grid');
  io.disconnect();
  thumbQ = [];
  g.innerHTML = pages.map(cardHtml).join('');
  g.querySelectorAll('.pg').forEach((el) => {
    const url = thumbCache.get(el.dataset.key);
    if (url) setThumb(el, url);
    else io.observe(el);
  });
  updSel();
}
function updSel() {
  document.querySelectorAll('#grid .card').forEach((c) => c.classList.toggle('sel', sel.has(c.dataset.id)));
  $('gridView').classList.toggle('hassel', sel.size > 0);
  $('selInfo').textContent = pages.length ? (sel.size ? `${sel.size} / ${pages.length} ページ選択中` : `全 ${pages.length} ページ`) : '';
}

let lastTap = { id: null, t: 0 }, anchorIdx = null;
$('grid').addEventListener('click', (e) => {
  const eb = e.target.closest('[data-edit]');
  if (eb) return openEditor(+eb.dataset.edit);
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;
  const i = pages.findIndex((p) => p.id === id);
  const now = Date.now();
  if (lastTap.id === id && now - lastTap.t < 380) {
    lastTap = { id: null, t: 0 };
    sel.add(id);
    return openEditor(i);
  }
  lastTap = { id, t: now };
  if (e.shiftKey && anchorIdx != null) {
    const [a, b] = [Math.min(anchorIdx, i), Math.max(anchorIdx, i)];
    for (let k = a; k <= b; k++) sel.add(pages[k].id);
  } else {
    sel.has(id) ? sel.delete(id) : sel.add(id);
    anchorIdx = i;
  }
  updSel();
});

Sortable.create($('grid'), {
  animation: 150,
  draggable: '.card',
  filter: '.edit',
  preventOnFilter: false,
  delay: 220,
  delayOnTouchOnly: true,
  touchStartThreshold: 6,
  ghostClass: 'ghost-drag',
  chosenClass: 'drag-chosen',
  scroll: true,
  bubbleScroll: true,
  onEnd(ev) {
    if (ev.oldIndex === ev.newIndex) return;
    pushUndo();
    const [m] = pages.splice(ev.oldIndex, 1);
    pages.splice(ev.newIndex, 0, m);
    renderGrid();
  },
});

const selected = () => pages.filter((p) => sel.has(p.id));
function rotateSel(d) {
  if (!sel.size) return;
  pushUndo();
  selected().forEach((p) => (p.rot = (p.rot + d + 360) % 360));
  renderGrid();
}
function deleteSel() {
  if (!sel.size) return;
  pushUndo();
  const n = sel.size;
  pages = pages.filter((p) => !sel.has(p.id));
  sel.clear();
  renderGrid();
  updButtons();
  toast(`${n} ページ削除しました（「戻す」で元に戻せます）`);
}
function dupSel() {
  if (!sel.size) return;
  pushUndo();
  const out = [], ns = new Set();
  for (const p of pages) {
    out.push(p);
    if (sel.has(p.id)) {
      const c = JSON.parse(JSON.stringify(p));
      c.id = nid('p');
      c.ann.forEach((a) => (a.id = nid('a')));
      out.push(c);
      ns.add(c.id);
    }
  }
  pages = out;
  sel = ns;
  renderGrid();
}
function moveSel(dir) {
  if (!sel.size) return;
  pushUndo();
  if (dir < 0) {
    for (let i = 1; i < pages.length; i++)
      if (sel.has(pages[i].id) && !sel.has(pages[i - 1].id)) [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]];
  } else {
    for (let i = pages.length - 2; i >= 0; i--)
      if (sel.has(pages[i].id) && !sel.has(pages[i + 1].id)) [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]];
  }
  renderGrid();
  const first = document.querySelector('#grid .card.sel');
  first && first.scrollIntoView({ block: 'nearest' });
}

$('bSelAll').onclick = () => (pages.forEach((p) => sel.add(p.id)), updSel());
$('bSelNone').onclick = () => (sel.clear(), updSel());
$('bRotL').onclick = () => rotateSel(-90);
$('bRotR').onclick = () => rotateSel(90);
$('bDel').onclick = deleteSel;
$('bDup').onclick = dupSel;
$('bMoveL').onclick = () => moveSel(-1);
$('bMoveR').onclick = () => moveSel(1);
$('bExtract').onclick = () => sel.size && saveDialog(selected(), '_抜粋');
$('bInsert').onclick = () => pickFiles((f) => addFiles(f, insertPos()));
$('bBlank').onclick = addBlank;
$('bBlankBig').onclick = addBlank;
$('bEdit').onclick = () => {
  const i = pages.findIndex((p) => sel.has(p.id));
  openEditor(i < 0 ? 0 : i);
};
$('bOpen').onclick = () => pickFiles((f) => addFiles(f, pages.length));
$('bOpenBig').onclick = () => pickFiles((f) => addFiles(f, 0));
$('bUndo').onclick = undo;
$('bRedo').onclick = redo;
$('bSave').onclick = () => {
  commitText();
  pages.length && saveDialog(pages, '_編集済み');
};
$('bClear').onclick = async () => {
  if (!(await confirmBox('すべて閉じますか？', '開いている PDF と書き込みをすべて閉じます。保存していない変更は失われます。', 'すべて閉じる', true))) return;
  pages = [];
  sel.clear();
  undoS = [];
  redoS = [];
  dirty = false;
  E.sources.clear();
  thumbCache.forEach((u) => URL.revokeObjectURL(u));
  thumbCache.clear();
  renderGrid();
  updButtons();
};

// ドラッグ＆ドロップ（Windows など）
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('dragover');
  $('gridView').classList.add('dragover');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    document.body.classList.remove('dragover');
    $('gridView').classList.remove('dragover');
  }
});
window.addEventListener('dragover', (e) => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragover');
  $('gridView').classList.remove('dragover');
  addFiles([...e.dataTransfer.files], view === 'grid' && sel.size ? insertPos() : pages.length);
});

// ---------- 保存 ----------
function defaultName(items, suffix) {
  const s = E.sources.get(items[0].src);
  return (s && s.name !== '白紙' ? s.name : 'PDF') + suffix;
}
function saveDialog(items, suffix) {
  const b = modal(`<h3>PDF を保存</h3><p>${items.length} ページの PDF を作ります。ファイル名を決めてください。</p>
    <input type="text" id="mName" value="${esc(defaultName(items, suffix))}">
    <div class="btns"><button id="mNo">キャンセル</button><button id="mOk" class="primary">保存する</button></div>`);
  const inp = b.querySelector('#mName');
  b.querySelector('#mNo').onclick = closeModal;
  const go = async () => {
    let name = inp.value.trim().replace(/[\\/:*?"<>|]/g, '_') || 'PDF';
    if (!/\.pdf$/i.test(name)) name += '.pdf';
    b.innerHTML = `<h3>PDF を作成中…</h3><p>${esc(name)}</p><div class="prog"><div id="mBar"></div></div>`;
    let bytes;
    try {
      bytes = await E.exportPdf(items, (r) => (b.querySelector('#mBar').style.width = r * 100 + '%'));
    } catch (e) {
      console.error(e);
      b.innerHTML = `<h3>保存できませんでした</h3><p>元の PDF が保護されているなどの理由で作成できませんでした。<br><small>${esc(e.message || e)}</small></p><div class="btns"><button id="mNo" class="primary">閉じる</button></div>`;
      b.querySelector('#mNo').onclick = closeModal;
      return;
    }
    const file = new File([bytes], name, { type: 'application/pdf' });
    if (!isIOS) {
      download(file);
      closeModal();
      dirty = false;
      toast(`「${name}」を保存しました（ダウンロードフォルダ）`, 4000);
      return;
    }
    const canShare = navigator.canShare && navigator.canShare({ files: [file] });
    b.innerHTML = `<h3>PDF ができました</h3><p>「ファイルに保存」で保存先のフォルダを選べます。「ダウンロード」はファイルアプリの「ダウンロード」フォルダに保存されます。</p>
      <div class="btns"><button id="mNo">閉じる</button><button id="mDl">ダウンロード</button>${canShare ? '<button id="mShare" class="primary">ファイルに保存・共有</button>' : ''}</div>`;
    b.querySelector('#mNo').onclick = closeModal;
    b.querySelector('#mDl').onclick = () => {
      download(file);
      dirty = false;
      closeModal();
    };
    if (canShare) b.querySelector('#mShare').onclick = async () => {
      try {
        await navigator.share({ files: [file] });
        dirty = false;
        closeModal();
      } catch (e) {
        if (e.name !== 'AbortError') toast('共有できませんでした。「ダウンロード」を試してください');
      }
    };
  };
  b.querySelector('#mOk').onclick = go;
  inp.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && go());
  setTimeout(() => {
    if (!inp.isConnected) return;
    inp.focus();
    inp.setSelectionRange(0, inp.value.length);
  }, 50);
}
function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- 書き込み画面 ----------
const COLORS = {
  pen: ['#14110f', '#e02424', '#1d4ed8', '#15803d'],
  marker: ['#facc15', '#4ade80', '#f472b6', '#38bdf8'],
  text: ['#14110f', '#e02424', '#1d4ed8', '#15803d'],
  stamp: ['#e02424', '#14110f', '#1d4ed8', '#15803d'],
  shape: ['#e02424', '#14110f', '#1d4ed8', '#15803d'],
};
const SSIZES = [5, 6, 8, 10, 12, 14, 16, 20, 24, 30, 40, 50, 60, 80];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64];
const ed = {
  cur: 0, scope: null, tool: 'pen', zoom: 1, s: 1, selId: null, finger: !isIOS, fingerTouched: false,
  pen: { color: COLORS.pen[0], width: 1.5 },
  marker: { color: COLORS.marker[0], width: 12, straight: false },
  shape: { color: COLORS.shape[0], width: 2, kind: 'line' },
  text: { color: COLORS.text[0], size: 12 },
  stamp: { color: COLORS.stamp[0], size: 12, bsize: 12, sid: 'f_sado' },
  crop: false,
};
try {
  const sv = JSON.parse(localStorage.getItem('pdfedit.stampPref') || 'null');
  if (sv && ST.stampName(sv.sid)) Object.assign(ed.stamp, sv);
} catch {}
function saveStampPref() {
  try { localStorage.setItem('pdfedit.stampPref', JSON.stringify(ed.stamp)); } catch {}
}
function fillSSize(v) {
  const list = [...new Set([...SSIZES, v])].sort((a, b) => a - b);
  $('ssize').innerHTML = list.map((x) => `<option value="${x}">${x}</option>`).join('');
  $('ssize').value = v;
}
$('fsize').innerHTML = SIZES.map((s) => `<option value="${s}">${s}</option>`).join('');
$('finger').checked = ed.finger;
$('finger').onchange = () => {
  ed.finger = $('finger').checked;
  ed.fingerTouched = true;
};

const cur = () => pages[ed.cur];

function openEditor(i) {
  if (!pages.length) return;
  view = 'edit';
  ed.cur = Math.max(0, Math.min(i, pages.length - 1));
  // 2 ページ以上選んで開いたときは、選んだページだけを順に送る
  ed.scope = sel.size > 1 && sel.has(cur().id) ? new Set(sel) : null;
  ed.zoom = 1;
  ed.selId = null;
  document.body.classList.add('editing');
  $('gridView').hidden = true;
  $('editView').hidden = false;
  setTool(ed.tool);
  renderEditor();
}
function showGrid() {
  commitText();
  closeStampPanel();
  if (ed.crop) endCrop();
  view = 'grid';
  document.body.classList.remove('editing');
  $('editView').hidden = true;
  $('gridView').hidden = false;
  renderGrid();
  const c = document.querySelector(`#grid .card[data-id="${pages[ed.cur]?.id}"]`);
  c && c.scrollIntoView({ block: 'center' });
}
$('bBack').onclick = showGrid;

function setTool(t) {
  commitText();
  ed.tool = t;
  if (t !== 'select') ed.selId = null;
  document.querySelectorAll('#tools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  $('stage').dataset.tool = t;
  if (ed.crop) endCrop();
  if (t !== 'stamp') closeStampPanel();
  updProps();
  drawOverlay();
  if (t === 'stamp' && !panelShown && view === 'edit') openStampPanel();
}
document.querySelectorAll('#tools button').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));

function selAnn() {
  const p = cur();
  return p && ed.selId ? p.ann.find((a) => a.id === ed.selId) : null;
}
// ツールに応じた設定欄
function updProps() {
  const t = ed.tool;
  const sa = selAnn();
  const kind = editing ? 'text' : t === 'select' ? (sa ? (sa.type === 'text' ? 'text' : sa.type === 'stamp' ? 'stamp' : sa.opacity < 1 ? 'marker' : sa.type === 'shape' ? 'shape' : 'pen') : null) : t === 'eraser' || t === 'hand' ? null : t;
  const conf = kind && ed[kind];
  const curColor = editing ? editing.ann.color : sa ? sa.color : conf && conf.color;
  const sid = kind === 'stamp' ? (sa ? sa.sid : ed.stamp.sid) : null;
  const fixedColor = sid && ST.stampImage(sid)?.fixedColor;
  $('colors').style.display = kind && !fixedColor ? '' : 'none';
  if (kind) {
    $('colors').innerHTML = COLORS[kind].map((c) => `<button data-c="${c}" style="background:${c}" class="${c === curColor ? 'on' : ''}" title="色"></button>`).join('');
  }
  $('shapes').style.display = t === 'shape' ? '' : 'none';
  document.querySelectorAll('#shapes button').forEach((b) => b.classList.toggle('on', b.dataset.shape === ed.shape.kind));
  $('straightBox').style.display = t === 'marker' ? '' : 'none';
  const hasWidth = kind === 'pen' || kind === 'marker' || kind === 'shape';
  $('widthBox').style.display = hasWidth ? '' : 'none';
  if (hasWidth) {
    $('width').max = kind === 'marker' ? 30 : 12;
    $('width').value = sa ? sa.width : conf.width;
  }
  $('sizeBox').style.display = kind === 'text' ? '' : 'none';
  if (kind === 'text') $('fsize').value = editing ? editing.ann.size : sa ? sa.size : conf.size;
  $('ssizeBox').style.display = kind === 'stamp' ? '' : 'none';
  if (kind === 'stamp') fillSSize(sa ? Math.round((sa.w / ST.unitFactor(sa.sid)) * 10) / 10 : ed.stamp.size);
  $('bStampPick').style.display = t === 'stamp' ? '' : 'none';
  if (t === 'stamp') {
    const im = ST.stampImage(ed.stamp.sid, ed.stamp.color);
    $('stampCur').src = im ? im.url : '';
    $('stampCurName').textContent = ST.stampName(ed.stamp.sid);
  }
  $('bDelAnn').hidden = !(t === 'select' && sa);
  $('bRotAnn').hidden = !(t === 'select' && sa && (sa.type === 'text' || sa.type === 'stamp'));
}
$('colors').addEventListener('click', (e) => {
  const c = e.target.closest('[data-c]')?.dataset.c;
  if (!c) return;
  const sa = selAnn();
  if (editing) {
    editing.ann.color = c;
    ed.text.color = c;
    editing.ta.style.color = c;
  } else if (sa) {
    pushUndo();
    sa.color = c;
    drawOverlay();
  } else {
    ed[ed.tool].color = c;
    if (ed.tool === 'stamp') saveStampPref();
  }
  updProps();
});
$('shapes').addEventListener('click', (e) => {
  const k = e.target.closest('[data-shape]')?.dataset.shape;
  if (!k) return;
  ed.shape.kind = k;
  updProps();
});
$('straight').onchange = () => (ed.marker.straight = $('straight').checked);
$('ssize').onchange = () => {
  const v = +$('ssize').value;
  const sa = selAnn();
  if (sa && sa.type === 'stamp') {
    pushUndo();
    sa.w = +(v * ST.unitFactor(sa.sid)).toFixed(2);
    drawOverlay();
  } else {
    ed.stamp.size = v;
    if (!ST.stampImage(ed.stamp.sid)?.natW) ed.stamp.bsize = v;
    saveStampPref();
  }
};
$('bRotAnn').onclick = () => {
  const sa = selAnn();
  if (!sa) return;
  pushUndo();
  sa.a = (sa.a + 270) % 360;
  drawOverlay();
};
$('width').oninput = () => {
  const v = +$('width').value;
  const sa = selAnn();
  if (sa && (sa.type === 'ink' || sa.type === 'shape')) {
    if (!$('width')._u) pushUndo(), ($('width')._u = 1);
    sa.width = v;
    drawOverlay();
  } else ed[ed.tool].width = v;
};
$('width').onchange = () => ($('width')._u = 0);
$('fsize').onchange = () => {
  const v = +$('fsize').value;
  const sa = selAnn();
  if (editing) {
    editing.ann.size = v;
    ed.text.size = v;
    layoutTA();
  } else if (sa && sa.type === 'text') {
    pushUndo();
    sa.size = v;
    drawOverlay();
  } else ed.text.size = v;
};
$('bDelAnn').onclick = () => {
  const p = cur(), sa = selAnn();
  if (!sa) return;
  pushUndo();
  p.ann = p.ann.filter((a) => a !== sa);
  ed.selId = null;
  drawOverlay();
  updProps();
};

function fitScale() {
  const st = $('stage');
  const d = E.dispSize(cur());
  return Math.max(0.2, (st.clientWidth - 48) / d.w);
}
let renderTok = 0, rerenderT;
function layoutPage() {
  const p = cur();
  const d = E.dispSize(p);
  ed.s = fitScale() * ed.zoom;
  const w = $('wrap');
  w.style.width = d.w * ed.s + 'px';
  w.style.height = d.h * ed.s + 'px';
  $('bZoomFit').textContent = Math.round(ed.zoom * 100) + '%';
  if (editing) layoutTA();
}
async function renderCanvas() {
  const tok = ++renderTok;
  const p = cur();
  const d = E.dispSize(p);
  const c = document.createElement('canvas');
  await E.renderPage(p, d.w * ed.s, c);
  if (tok !== renderTok) return;
  c.id = 'pcanvas';
  $('pcanvas').replaceWith(c);
  $('wrap').style.backgroundImage = '';
}
function renderEditor() {
  const p = cur();
  if (!p) return;
  const d = E.dispSize(p);
  $('overlay').setAttribute('viewBox', `0 0 ${d.w} ${d.h}`);
  layoutPage();
  drawOverlay();
  renderCanvas();
  const list = navList(), at = list.indexOf(p);
  $('pageNo').innerHTML = list.length < pages.length
    ? `${at + 1} / ${list.length}<small>選択中（全体の ${ed.cur + 1} ページ目）</small>`
    : `${ed.cur + 1} / ${pages.length}`;
  $('bPrev').disabled = at <= 0;
  $('bNext').disabled = at >= list.length - 1;
  updProps();
}
function scheduleRerender() {
  clearTimeout(rerenderT);
  rerenderT = setTimeout(renderCanvas, 250);
}
// 図形の大きさを変えるつまみ。[p の x の添字, y の添字]
const shapeHandles = (a) => (a.shape === 'line' || a.shape === 'arrow' ? [[0, 1], [2, 3]] : [[0, 1], [2, 1], [2, 3], [0, 3]]);
function selShape(a) {
  if (a.type === 'shape') {
    const [x1, y1, x2, y2] = a.p, m = a.width / 2 + 4;
    return `<rect class="selbox" x="${Math.min(x1, x2) - m}" y="${Math.min(y1, y2) - m}" width="${Math.abs(x2 - x1) + 2 * m}" height="${Math.abs(y2 - y1) + 2 * m}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>` +
      shapeHandles(a).map(([i, j]) => `<circle class="handle" cx="${a.p[i]}" cy="${a.p[j]}" r="${7 / ed.s}" stroke-width="2" vector-effect="non-scaling-stroke"/>`).join('');
  }
  if (a.type === 'ink') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of a.pts) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
    const m = a.width / 2 + 4;
    return `<rect class="selbox" x="${x0 - m}" y="${y0 - m}" width="${x1 - x0 + 2 * m}" height="${y1 - y0 + 2 * m}" stroke-width="${1.5 / ed.s}" vector-effect="non-scaling-stroke"/>`;
  }
  const isS = a.type === 'stamp';
  const { w, h } = isS ? E.stampBox(a) : E.textBox(a);
  const r = (a.a * Math.PI) / 180, u = [Math.cos(r), -Math.sin(r)], dv = [Math.sin(r), Math.cos(r)], m = 3;
  const ox = isS ? -w / 2 : 0, oy = isS ? -h / 2 : 0;
  const pt = (tx, ty) => `${a.x + u[0] * (tx + ox) + dv[0] * (ty + oy)},${a.y + u[1] * (tx + ox) + dv[1] * (ty + oy)}`;
  return `<polygon class="selbox" points="${pt(-m, -m)} ${pt(w + m, -m)} ${pt(w + m, h + m)} ${pt(-m, h + m)}" vector-effect="non-scaling-stroke" stroke-width="1.5"/>`;
}
function drawOverlay() {
  const p = cur();
  if (!p || view !== 'edit') return;
  const d = E.dispSize(p);
  const sa = selAnn();
  $('overlay').innerHTML = `<g id="annG" transform="${E.svgTransform(p.rot, d.bw, d.bh)}">${p.ann.map((a) => E.annSvg(a, editing && editing.ann.id === a.id)).join('')}${sa ? selShape(sa) : ''}</g>`;
}
function goPage(i) {
  if (i < 0 || i >= pages.length) return;
  commitText();
  ed.cur = i;
  ed.selId = null;
  $('stage').scrollTop = 0;
  // 描画が終わるまで前のページの絵が残らないよう、縮小画像（なければ白紙）を出しておく
  const c = document.createElement('canvas');
  c.id = 'pcanvas';
  $('pcanvas').replaceWith(c);
  const th = thumbCache.get(tkey(cur()));
  $('wrap').style.backgroundImage = th ? `url(${th})` : '';
  renderEditor();
}
// ページ送りの対象
function navList() {
  const p = cur();
  return ed.scope && ed.scope.has(p.id) ? pages.filter((x) => ed.scope.has(x.id)) : pages;
}
function stepPage(d) {
  const list = navList();
  const p = list[list.indexOf(cur()) + d];
  if (p) goPage(pages.indexOf(p));
}
$('bPrev').onclick = () => stepPage(-1);
$('bNext').onclick = () => stepPage(1);
function setZoom(z, cx, cy) {
  const st = $('stage');
  const r = $('wrap').getBoundingClientRect();
  const sr = st.getBoundingClientRect();
  if (cx == null) (cx = sr.left + sr.width / 2), (cy = sr.top + sr.height / 2);
  const ux = (cx - r.left) / ed.s, uy = (cy - r.top) / ed.s;
  ed.zoom = Math.max(0.3, Math.min(6, z));
  layoutPage();
  const nr = $('wrap').getBoundingClientRect();
  st.scrollLeft += nr.left + ux * ed.s - cx;
  st.scrollTop += nr.top + uy * ed.s - cy;
  scheduleRerender();
}
$('bZoomIn').onclick = () => setZoom(ed.zoom * 1.25);
$('bZoomOut').onclick = () => setZoom(ed.zoom / 1.25);
$('bZoomFit').onclick = () => setZoom(1);
$('stage').addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(ed.zoom * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
}, { passive: false });
let lastW = 0;
new ResizeObserver(() => {
  const w = $('stage').clientWidth;
  if (view === 'edit' && w && w !== lastW) {
    lastW = w;
    layoutPage();
    scheduleRerender();
  }
}).observe($('stage'));

// 座標変換
function evBase(e) {
  const p = cur();
  const d = E.dispSize(p);
  const r = $('wrap').getBoundingClientRect();
  return E.toBase(p.rot, d.bw, d.bh, (e.clientX - r.left) / ed.s, (e.clientY - r.top) / ed.s);
}
function distSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  let t = l ? ((px - a[0]) * dx + (py - a[1]) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
function hitText(a, x, y, pad = 4) {
  const { w, h } = a._box || E.textBox(a);
  const r = (a.a * Math.PI) / 180;
  let rx = x - a.x, ry = y - a.y;
  if (a._box) {
    // スタンプは中心基準なので、左上基準に直す
    const u = [Math.cos(r), -Math.sin(r)], d = [Math.sin(r), Math.cos(r)];
    rx += (u[0] * w) / 2 + (d[0] * h) / 2;
    ry += (u[1] * w) / 2 + (d[1] * h) / 2;
  }
  const tx = rx * Math.cos(r) - ry * Math.sin(r);
  const ty = rx * Math.sin(r) + ry * Math.cos(r);
  return tx >= -pad && tx <= w + pad && ty >= -pad && ty <= h + pad;
}
function hitAnn(x, y, tol, inside) {
  const p = cur();
  for (let i = p.ann.length - 1; i >= 0; i--) {
    const a = p.ann[i];
    if (a.type === 'text' && hitText(a, x, y, tol)) return a;
    if (a.type === 'stamp') {
      const { w, h } = E.stampBox(a);
      if (hitText({ x: a.x - 0, y: a.y, a: a.a, _box: { w, h } }, x, y, tol)) return a;
    }
    if (a.type === 'shape') {
      const lim = a.width / 2 + tol;
      for (const l of E.shapeLines(a)) for (let k = 1; k < l.length; k++) if (distSeg(x, y, l[k - 1], l[k]) < lim) return a;
    }
    if (a.type === 'ink') {
      const lim = a.width / 2 + tol;
      if (a.pts.length === 1 && Math.hypot(x - a.pts[0][0], y - a.pts[0][1]) < lim) return a;
      for (let k = 1; k < a.pts.length; k++) if (distSeg(x, y, a.pts[k - 1], a.pts[k]) < lim) return a;
    }
  }
  // 選択のときは、ほかに何もなければ四角・丸の内側でもつかめる
  if (inside) for (let i = p.ann.length - 1; i >= 0; i--) {
    const a = p.ann[i];
    if (a.type !== 'shape' || (a.shape !== 'rect' && a.shape !== 'ellipse')) continue;
    const [x1, y1, x2, y2] = a.p;
    if (x > Math.min(x1, x2) && x < Math.max(x1, x2) && y > Math.min(y1, y2) && y < Math.max(y1, y2)) return a;
  }
  return null;
}
// 図形の動かしている点を整える。ほぼ水平・垂直の線、ほぼ正方形・正円はぴったりにする（Shift で強制）
function snapPoint(shape, ax, ay, x, y, force) {
  const dx = x - ax, dy = y - ay, w = Math.abs(dx), h = Math.abs(dy);
  if (shape === 'line' || shape === 'arrow') {
    if (force) {
      const t = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4, l = Math.hypot(dx, dy);
      return [ax + l * Math.cos(t), ay + l * Math.sin(t)];
    }
    if (h < w * 0.05) return [x, ay];
    if (w < h * 0.05) return [ax, y];
  } else if (force || Math.abs(w - h) < Math.max(w, h) * 0.07) {
    const m = Math.max(w, h);
    return [ax + (dx < 0 ? -m : m), ay + (dy < 0 ? -m : m)];
  }
  return [x, y];
}
const r2 = (v) => +v.toFixed(2);

// ---- ポインター操作 ----
const touches = new Map();
let act = null; // 現在の操作
let gesture = null;

const stage = $('stage');
stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.tedit')) return;
  if (e.pointerType === 'pen' && !ed.fingerTouched && ed.finger) {
    ed.finger = false;
    $('finger').checked = false;
  }
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      // 2 本指: ズーム・移動。描きかけの線は取り消す
      if (act && act.touch) cancelAct();
      const [a, b] = [...touches.values()];
      gesture = { d0: Math.hypot(a.x - b.x, a.y - b.y), z0: ed.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      return;
    }
    if (touches.size > 2) return;
  }
  if (e.button > 0) return;
  if (e.pointerType === 'mouse') e.preventDefault(); // 文字の範囲選択を防ぐ
  try { stage.setPointerCapture(e.pointerId); } catch {}
  const touch = e.pointerType === 'touch';
  const draw = !touch || ed.finger;
  const t = ed.tool;
  if (ed.crop) {
    const r = $('wrap').getBoundingClientRect();
    act = { kind: 'crop', id: e.pointerId, X0: (e.clientX - r.left) / ed.s, Y0: (e.clientY - r.top) / ed.s, touch };
    act.X1 = act.X0; act.Y1 = act.Y0;
    return;
  }
  if (t === 'hand' || !draw) {
    act = { kind: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, touch, bxy: evBase(e) };
    return;
  }
  const [x, y] = evBase(e);
  if (editing && t !== 'text') commitText();
  if (t === 'stamp') {
    act = { kind: 'stamp', id: e.pointerId, x: e.clientX, y: e.clientY, bx: x, by: y, touch };
    return;
  }
  if (t === 'shape' || (t === 'marker' && ed.marker.straight)) {
    const c = ed[t];
    const ann = { id: nid('a'), type: 'shape', shape: t === 'shape' ? c.kind : 'line', color: c.color, width: c.width, opacity: t === 'marker' ? 0.4 : 1, p: [r2(x), r2(y), r2(x), r2(y)] };
    const before = JSON.stringify(pages);
    cur().ann.push(ann);
    act = { kind: 'shape', id: e.pointerId, ann, i: 2, j: 3, before, touch };
  } else if (t === 'pen' || t === 'marker') {
    if (editing) commitText();
    const c = ed[t];
    const ann = { id: nid('a'), type: 'ink', color: c.color, width: c.width, opacity: t === 'marker' ? 0.4 : 1, pts: [[x, y]] };
    const before = JSON.stringify(pages);
    cur().ann.push(ann);
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', ann.color);
    el.setAttribute('stroke-width', ann.width);
    el.setAttribute('stroke-opacity', ann.opacity);
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
    el.setAttribute('d', E.inkPath(ann.pts));
    $('annG').appendChild(el);
    act = { kind: 'ink', id: e.pointerId, ann, el, before, touch };
  } else if (t === 'eraser') {
    if (editing) commitText();
    act = { kind: 'erase', id: e.pointerId, touch, done: false };
    eraseAt(x, y);
  } else if (t === 'text') {
    act = { kind: 'text', id: e.pointerId, x: e.clientX, y: e.clientY, bx: x, by: y, touch };
  } else if (t === 'select') {
    const sh = selAnn();
    const hd = sh && sh.type === 'shape' && shapeHandles(sh).find(([i, j]) => Math.hypot(x - sh.p[i], y - sh.p[j]) < 16 / ed.s);
    if (hd) {
      act = { kind: 'resize', id: e.pointerId, ann: sh, i: hd[0], j: hd[1], before: JSON.stringify(pages), moved: false, touch };
      return;
    }
    const a = hitAnn(x, y, 8 / ed.s, true);
    const prevSel = ed.selId;
    ed.selId = a ? a.id : null;
    drawOverlay();
    updProps();
    act = a ? { kind: 'move', id: e.pointerId, ann: a, lx: x, ly: y, moved: false, touch, t0: Date.now(), prevSel } : { kind: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY, touch };
  }
});
stage.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setZoom(gesture.z0 * (d / gesture.d0), mx, my);
      stage.scrollLeft -= mx - gesture.mx;
      stage.scrollTop -= my - gesture.my;
      gesture.mx = mx;
      gesture.my = my;
      return;
    }
  }
  if (!act || act.id !== e.pointerId) return;
  if (act.kind === 'pan') {
    stage.scrollLeft -= e.clientX - act.x;
    stage.scrollTop -= e.clientY - act.y;
    act.x = e.clientX;
    act.y = e.clientY;
  } else if (act.kind === 'ink') {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    const pts = act.ann.pts;
    const min = 0.6 / ed.s;
    for (const ce of evs.length ? evs : [e]) {
      const [x, y] = evBase(ce);
      const l = pts[pts.length - 1];
      if (Math.hypot(x - l[0], y - l[1]) >= min) pts.push([+x.toFixed(2), +y.toFixed(2)]);
    }
    act.el.setAttribute('d', E.inkPath(pts));
  } else if (act.kind === 'shape' || act.kind === 'resize') {
    const q = act.ann.p, { i, j } = act;
    const [x, y] = evBase(e);
    [q[i], q[j]] = snapPoint(act.ann.shape, q[2 - i], q[4 - j], x, y, e.shiftKey).map(r2);
    act.moved = true;
    drawOverlay();
  } else if (act.kind === 'erase') {
    const [x, y] = evBase(e);
    eraseAt(x, y);
  } else if (act.kind === 'crop') {
    const r = $('wrap').getBoundingClientRect();
    act.X1 = (e.clientX - r.left) / ed.s;
    act.Y1 = (e.clientY - r.top) / ed.s;
    drawCropRect(act);
  } else if (act.kind === 'move') {
    const [x, y] = evBase(e);
    if (!act.moved) {
      if (Math.hypot(x - act.lx, y - act.ly) * ed.s < 3) return;
      pushUndo();
      act.moved = true;
    }
    const dx = x - act.lx, dy = y - act.ly;
    if (act.ann.type === 'ink') act.ann.pts = act.ann.pts.map(([px, py]) => [+(px + dx).toFixed(2), +(py + dy).toFixed(2)]);
    else if (act.ann.type === 'shape') act.ann.p = act.ann.p.map((v, k) => r2(v + (k % 2 ? dy : dx)));
    else (act.ann.x += dx), (act.ann.y += dy);
    act.lx = x;
    act.ly = y;
    drawOverlay();
  }
});
function endPointer(e) {
  if (e.pointerType === 'touch') {
    touches.delete(e.pointerId);
    if (gesture) {
      if (touches.size < 2) gesture = null;
      if (!act || act.id === e.pointerId) act = null;
      return;
    }
  }
  if (!act || act.id !== e.pointerId) return;
  const a = act;
  act = null;
  if (a.kind === 'shape' && Math.hypot(a.ann.p[2] - a.ann.p[0], a.ann.p[3] - a.ann.p[1]) * ed.s < 5) {
    // タップしただけのときは何も描かない
    const p = cur();
    p.ann = p.ann.filter((x) => x !== a.ann);
    drawOverlay();
  } else if (a.kind === 'ink' || a.kind === 'shape' || (a.kind === 'resize' && a.moved)) {
    undoS.push(a.before);
    if (undoS.length > 100) undoS.shift();
    redoS = [];
    dirty = true;
    updButtons();
    drawOverlay();
  } else if (a.kind === 'text' && e.type === 'pointerup') {
    if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > 10) return;
    const hit = cur().ann.slice().reverse().find((t) => t.type === 'text' && hitText(t, a.bx, a.by));
    if (editing) {
      const same = hit && editing.ann.id === hit.id;
      commitText();
      if (same) return;
    }
    if (hit) startText(hit, false);
    else {
      const ang = cur().rot, off = ed.text.size * 0.6, r = (ang * Math.PI) / 180;
      startText({ id: nid('a'), type: 'text', x: a.bx - Math.sin(r) * off, y: a.by - Math.cos(r) * off, a: ang, size: ed.text.size, color: ed.text.color, text: '' }, true);
    }
  } else if (a.kind === 'pan' && a.touch && ed.tool === 'stamp' && e.type === 'pointerup' && Math.hypot(e.clientX - a.x0, e.clientY - a.y0) < 10) {
    // 指でのタップでもスタンプを押せる
    placeStamp(a.bxy[0], a.bxy[1]);
  } else if (a.kind === 'stamp' && e.type === 'pointerup') {
    if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > 12) return;
    placeStamp(a.bx, a.by);
  } else if (a.kind === 'crop') {
    finishCrop(a, e.type === 'pointerup');
  } else if (a.kind === 'move' && !a.moved && a.ann.type === 'text' && Date.now() - a.t0 < 400) {
    // 選択中の文字をもう一度タップで編集
    if (a.ann.id === a.prevSel) startText(a.ann, false);
  }
}
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', (e) => {
  // iPad の Apple Pencil は途中で cancel が来ることがあるので、線は残す
  endPointer(e);
});
function cancelAct() {
  if (act && act.kind === 'ink') {
    const p = cur();
    p.ann = p.ann.filter((x) => x !== act.ann);
    act.el.remove();
  } else if (act && act.kind === 'shape') {
    const p = cur();
    p.ann = p.ann.filter((x) => x !== act.ann);
    drawOverlay();
  } else if (act && act.kind === 'resize' && act.moved) {
    const old = JSON.parse(act.before)[ed.cur].ann.find((x) => x.id === act.ann.id);
    if (old) act.ann.p = old.p;
    drawOverlay();
  }
  act = null;
}
function eraseAt(x, y) {
  const a = hitAnn(x, y, 6 / ed.s);
  if (!a) return;
  if (!act.done) {
    pushUndo();
    act.done = true;
  }
  const p = cur();
  p.ann = p.ann.filter((z) => z !== a);
  drawOverlay();
}

// ---- 文字入力 ----
let editing = null; // {ann, ta, isNew, orig}
function startText(ann, isNew) {
  const ta = document.createElement('textarea');
  ta.className = 'tedit';
  ta.value = ann.text;
  ta.spellcheck = false;
  ta.autocapitalize = 'off';
  ta.setAttribute('autocomplete', 'off');
  ta.style.color = ann.color;
  editing = { ann, ta, isNew, orig: JSON.stringify(ann) };
  $('wrap').appendChild(ta);
  ed.selId = null;
  layoutTA();
  drawOverlay();
  updProps();
  ta.addEventListener('input', layoutTA);
  ta.addEventListener('blur', () => setTimeout(() => editing && editing.ta === ta && document.activeElement !== ta && !document.activeElement?.closest('#editBar') && commitText(), 0));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ta.blur(), commitText();
    e.stopPropagation();
  });
  ta.focus();
}
function layoutTA() {
  if (!editing) return;
  const { ann, ta } = editing;
  ann.text = ta.value;
  const p = cur();
  const d = E.dispSize(p);
  const [X, Y] = E.toDisp(p.rot, d.bw, d.bh, ann.x, ann.y);
  const s = ed.s;
  const fs = ann.size * s;
  const { w } = E.textBox({ ...ann, text: ann.text || ' ' });
  const lines = ann.text.split('\n').length;
  ta.style.fontSize = fs + 'px';
  ta.style.lineHeight = E.LH;
  ta.style.left = X * s + 'px';
  ta.style.top = Y * s + 'px';
  ta.style.width = w * s + fs + 'px';
  ta.style.height = lines * E.LH * fs + 4 + 'px';
  // 入力欄の 1 行目の文字の位置を、保存後の文字の位置にそろえる
  ta.style.transform = `rotate(${p.rot - ann.a}deg) translate(-1.5px, ${-((E.LH - 1) / 2 + (1 - E.ASC - 0.12)) * fs - 1.5}px)`;
}
function commitText() {
  if (!editing) return;
  const { ann, ta, isNew, orig } = editing;
  editing = null;
  ann.text = ta.value.replace(/\s+$/, '');
  ta.remove();
  const p = pages.find((pg) => pg.ann.includes(ann)) || cur();
  if (isNew) {
    if (ann.text) {
      pushUndo();
      p.ann.push(ann);
    }
  } else {
    const now = JSON.stringify(ann);
    if (now !== orig || !ann.text) {
      const o = JSON.parse(orig);
      Object.assign(ann, o);
      pushUndo();
      if (!JSON.parse(now).text) p.ann = p.ann.filter((x) => x !== ann);
      else Object.assign(ann, JSON.parse(now));
    }
  }
  drawOverlay();
  updProps();
}

// 文字の編集中は、ツールバーを押しても入力欄のフォーカスを外さない
$('editBar').addEventListener('pointerdown', (e) => {
  if (editing && !e.target.closest('select, input, [data-tool], #bBack')) e.preventDefault();
});
$('fsize').addEventListener('change', () => editing && editing.ta.focus());

// ---------- キーボード ----------
document.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  if (!$('modal').hidden) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
  } else if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    $('bSave').click();
  } else if (view === 'edit') {
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') stepPage(-1);
    else if (e.key === 'ArrowRight' || e.key === 'PageDown') stepPage(1);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selAnn()) $('bDelAnn').click();
    else if (e.key === 'Escape') showGrid();
  } else if (view === 'grid') {
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel.size) deleteSel();
    else if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      $('bSelAll').click();
    }
  }
});

window.addEventListener('beforeunload', (e) => {
  if (dirty && pages.length) {
    e.preventDefault();
    e.returnValue = '';
  }
});

renderGrid();
updButtons();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
// テスト用
window.__app = { get pages() { return pages; }, ed, E };

// ---------- スタンプ選び ----------
function placeStamp(x, y) {
  const im = ST.stampImage(ed.stamp.sid, ed.stamp.color);
  if (!im) return;
  pushUndo();
  cur().ann.push({ id: nid('a'), type: 'stamp', sid: ed.stamp.sid, x: +x.toFixed(2), y: +y.toFixed(2), w: +(ed.stamp.size * ST.unitFactor(ed.stamp.sid)).toFixed(2), a: cur().rot, color: ed.stamp.color });
  drawOverlay();
}
const GROUPS = [['fire', '自動火災報知設備'], ['check', '点検用']];
let panelShown = false;
function stampBtn(id, extra = '') {
  const im = ST.stampImage(id, ed.stamp.color);
  if (!im) return '';
  return `<button data-sid="${id}" class="${id === ed.stamp.sid ? 'on' : ''}" title="${esc(ST.stampName(id))}"><img src="${im.url}" alt=""><span>${esc(ST.stampName(id))}</span>${extra}</button>`;
}
function openStampPanel() {
  panelShown = true;
  const P = $('stampPanel');
  const mine = ST.customStamps();
  P.innerHTML = GROUPS.map(([g, label]) => `<h4>${label}</h4><div class="sgrid">${ST.BUILTIN.filter((s) => s.g === g).map((s) => stampBtn(s.id)).join('')}</div>`).join('') +
    `<h4>自分で登録したスタンプ ${mine.length ? '<button id="sDelMode" class="ghost">削除する</button>' : ''}</h4>` +
    (mine.length ? `<div class="sgrid">${mine.map((s) => stampBtn(s.id, '<b class="del" data-del="' + s.id + '">×</b>')).join('')}</div>` : '<p class="snote">まだありません。下のボタンから登録できます。</p>') +
    `<div class="sactions"><button id="sCrop" class="accent">図面から切り抜いて登録</button><button id="sText">文字スタンプを作る</button><button id="sClose" class="primary">閉じる</button></div>
    <p class="snote">自動火災報知設備の記号は JIS の図示記号をもとにしています。お使いの凡例と形が違うものは「図面から切り抜いて登録」で、凡例の記号をそのままスタンプにできます。登録したスタンプはこの端末に保存されます。</p>`;
  P.hidden = false;
}
function closeStampPanel() {
  $('stampPanel').hidden = true;
  $('stampPanel').classList.remove('deleting');
}
$('bStampPick').onclick = () => ($('stampPanel').hidden ? openStampPanel() : closeStampPanel());
$('stampPanel').addEventListener('click', async (e) => {
  const P = $('stampPanel');
  const del = e.target.closest('[data-del]');
  if (del) {
    e.stopPropagation();
    const id = del.dataset.del;
    if (!(await confirmBox('スタンプを削除しますか？', `「${ST.stampName(id)}」を一覧から削除します。すでに押したスタンプも表示されなくなります。`, '削除する'))) return;
    ST.removeCustom(id);
    if (ed.stamp.sid === id) ed.stamp.sid = 'f_sado';
    openStampPanel();
    P.classList.add('deleting');
    drawOverlay();
    updProps();
    return;
  }
  const b = e.target.closest('[data-sid]');
  if (b) {
    if (P.classList.contains('deleting')) return;
    ed.stamp.sid = b.dataset.sid;
    const im = ST.stampImage(ed.stamp.sid);
    ed.stamp.size = im && im.natW ? Math.round(im.natW * 10) / 10 : ed.stamp.bsize || 12;
    saveStampPref();
    closeStampPanel();
    updProps();
    toast('ページをタップするとスタンプを押せます');
    return;
  }
  if (e.target.id === 'sDelMode') P.classList.toggle('deleting');
  else if (e.target.id === 'sClose') closeStampPanel();
  else if (e.target.id === 'sCrop') startCrop();
  else if (e.target.id === 'sText') textStampDialog();
});
function textStampDialog() {
  closeStampPanel();
  const b = modal(`<h3>文字スタンプを作る</h3><p>スタンプにする文字を入れてください（例：消、済、要是正）。</p>
    <input type="text" id="mName" maxlength="8" placeholder="文字">
    <p style="margin:12px 0 6px">形</p>
    <div class="btns" style="justify-content:flex-start;margin:0" id="mShape"><button data-s="circle" class="on">丸で囲む</button><button data-s="rect">四角で囲む</button><button data-s="none">囲まない</button></div>
    <div class="btns"><button id="mNo">キャンセル</button><button id="mOk" class="primary">作る</button></div>`);
  let shape = 'circle';
  b.querySelector('#mShape').onclick = (e) => {
    const x = e.target.closest('[data-s]');
    if (!x) return;
    shape = x.dataset.s;
    b.querySelectorAll('#mShape button').forEach((y) => y.classList.toggle('on', y === x));
  };
  b.querySelector('#mNo').onclick = closeModal;
  b.querySelector('#mOk').onclick = () => {
    const t = b.querySelector('#mName').value.trim();
    if (!t) return;
    const s = ST.addTextStamp(t, shape);
    ed.stamp.sid = s.id;
    ed.stamp.size = ed.stamp.bsize || 12;
    saveStampPref();
    closeModal();
    updProps();
    toast('ページをタップするとスタンプを押せます');
  };
  setTimeout(() => b.querySelector('#mName')?.focus(), 50);
}

// ---------- 図面から切り抜いて登録 ----------
function startCrop() {
  closeStampPanel();
  commitText();
  ed.crop = true;
  $('cropBar').hidden = false;
  $('stage').dataset.tool = 'crop';
}
function endCrop() {
  ed.crop = false;
  $('cropBar').hidden = true;
  $('stage').dataset.tool = ed.tool;
  drawOverlay();
}
$('bCropCancel').onclick = endCrop;
function drawCropRect(a) {
  drawOverlay();
  const x = Math.min(a.X0, a.X1), y = Math.min(a.Y0, a.Y1);
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('class', 'croprect');
  r.setAttribute('x', x);
  r.setAttribute('y', y);
  r.setAttribute('width', Math.abs(a.X1 - a.X0));
  r.setAttribute('height', Math.abs(a.Y1 - a.Y0));
  r.setAttribute('vector-effect', 'non-scaling-stroke');
  $('overlay').appendChild(r);
}
async function finishCrop(a, ok) {
  const X = Math.min(a.X0, a.X1), Y = Math.min(a.Y0, a.Y1);
  const W = Math.abs(a.X1 - a.X0), H = Math.abs(a.Y1 - a.Y0);
  if (!ok || W * ed.s < 8 || H * ed.s < 8) {
    drawOverlay();
    return;
  }
  endCrop();
  const scale = Math.max(2, Math.min(12, 480 / Math.max(W, H)));
  let url;
  try {
    const cv = await E.renderRegion(cur(), X, Y, W, H, scale);
    url = ST.canvasToStampUrl(cv);
  } catch (err) {
    console.error(err);
    toast('切り抜きに失敗しました');
    return;
  }
  const b = modal(`<h3>スタンプとして登録</h3>
    <div style="text-align:center;background:#fff;border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:12px"><img src="${url}" style="max-width:100%;max-height:140px"></div>
    <p>名前を付けてください（例：消火器、誘導灯）。</p>
    <input type="text" id="mName" maxlength="20" placeholder="名前">
    <div class="btns"><button id="mNo">キャンセル</button><button id="mOk" class="primary">登録する</button></div>`);
  b.querySelector('#mNo').onclick = closeModal;
  const go = () => {
    const name = b.querySelector('#mName').value.trim() || '登録したスタンプ';
    try {
      const s = ST.addImageStamp(name, url, W / H, Math.round(W * 10) / 10);
      ed.stamp.sid = s.id;
      ed.stamp.size = s.natW;
      saveStampPref();
      closeModal();
      setTool('stamp');
      toast(`「${name}」を登録しました。ページをタップすると押せます`, 3500);
    } catch (err) {
      toast(err.message, 4000);
    }
  };
  b.querySelector('#mOk').onclick = go;
  b.querySelector('#mName').addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && go());
  setTimeout(() => b.querySelector('#mName')?.focus(), 50);
}
