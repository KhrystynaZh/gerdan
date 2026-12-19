// Gerdan — оболонка застосунку: екрани, маршрути, панелі, збереження.
import { FINISHES, LAYOUTS, BACKGROUNDS } from './data.js';
import { loadState, saveState, newId, exportFile, importFile } from './store.js';
import { Editor } from './editor.js';
import { swatchCss, clearBeadCache } from './beads.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
const fmt = (n) => n.toLocaleString('uk-UA');
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

// ---------- стан ----------
const state = loadState();
state.settings = { onlyStock: true, panelLeft: false, ...state.settings };
let current = null; // відкрита схема
let saveTimer = 0;
let lastScreen = '#/';

function persist(immediate = false) {
  clearTimeout(saveTimer);
  setSaveState('saving');
  const run = () => setSaveState(saveState(state) ? 'saved' : 'error');
  if (immediate) run();
  else saveTimer = setTimeout(run, 400);
}
function setSaveState(s) {
  const el = $('#save-state');
  if (!el) return;
  el.dataset.state = s;
  const time = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  el.lastElementChild.textContent =
    s === 'saving' ? 'Зберігаю…' : s === 'error' ? 'Не вдалося зберегти' : `Збережено в браузері · ${time}`;
}

const colorById = (id) => state.palette.find((p) => p.id === id);

// ---------- тост і діалог ----------
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function ask(title, text, actions) {
  const dlg = $('#dialog');
  $('#dlg-title').textContent = title;
  $('#dlg-text').textContent = text;
  const box = $('#dlg-actions');
  box.replaceChildren();
  return new Promise((resolve) => {
    actions.forEach((a) => {
      box.append(h('button', { class: a.primary ? (a.danger ? 'pri danger' : 'pri') : 'pill', value: a.value, type: 'submit' }, a.label));
    });
    dlg.onclose = () => resolve(dlg.returnValue);
    dlg.returnValue = '';
    dlg.showModal();
  });
}

// ---------- маршрути ----------
function route() {
  const hash = location.hash || '#/';
  const [, page, id] = hash.split('/');
  $$('.screen').forEach((s) => (s.hidden = true));
  if (page === 's' && id) {
    const sc = state.schemes.find((s) => s.id === id);
    if (!sc) return (location.hash = '#/');
    openEditor(sc);
    $('#screen-editor').hidden = false;
    lastScreen = hash;
  } else if (page === 'new') {
    renderWizard();
    $('#screen-wizard').hidden = false;
  } else if (page === 'palette') {
    renderPalette();
    $('#screen-palette').hidden = false;
  } else {
    renderGallery();
    $('#screen-gallery').hidden = false;
    lastScreen = '#/';
  }
  document.title = page === 's' && current ? `${current.name} — Gerdan` : 'Gerdan — схеми з бісеру';
}
window.addEventListener('hashchange', route);
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) location.hash = go.dataset.go;
});

// ---------- галерея ----------
function thumb(sc, maxW = 240, maxH = 150) {
  const px = Math.max(2, Math.min(9, Math.floor(Math.min(maxW / (sc.cols + 0.5), maxH / sc.rows))));
  const brick = sc.layout === 'brick';
  const cv = h('canvas', { width: Math.ceil((sc.cols + (brick ? 0.5 : 0)) * px), height: sc.rows * px, 'aria-hidden': 'true' });
  const g = cv.getContext('2d');
  for (let r = 0; r < sc.rows; r++) {
    const off = brick && r % 2 ? px / 2 : 0;
    for (let c = 0; c < sc.cols; c++) {
      const col = colorById(sc.cells[r * sc.cols + c]);
      if (!col) continue;
      g.fillStyle = col.hex;
      g.beginPath();
      g.roundRect ? g.roundRect(off + c * px + 0.3, r * px + 0.3, px - 0.6, px - 0.6, px * 0.3) : g.rect(off + c * px, r * px, px, px);
      g.fill();
    }
  }
  return cv;
}

function renderGallery() {
  const box = $('#scheme-cards');
  box.replaceChildren(
    h('a', { class: 'new-card', href: '#/new' }, h('span', { class: 'plus' }, icon('plus')), 'Нова схема'),
    ...state.schemes
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((sc) => {
        const bg = BACKGROUNDS[sc.bg] || BACKGROUNDS.light;
        const done = (sc.progress?.done || []).length;
        const when = new Date(sc.updatedAt).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
        return h(
          'article',
          { class: 'scheme-card card' },
          h('a', { class: 'thumb', href: `#/s/${sc.id}`, style: `background:${bg.fill}`, 'aria-label': `Відкрити «${sc.name}»` }, thumb(sc)),
          h(
            'div',
            { class: 'scheme-info' },
            h('a', { class: 'scheme-name', href: `#/s/${sc.id}` }, sc.name),
            h('span', { class: 'muted' }, `${LAYOUTS[sc.layout].short} · ${sc.cols}×${sc.rows}`),
            h('span', { class: 'muted' }, done ? `Сплетено ${done} з ${sc.rows} рядів · ${when}` : `Змінено ${when}`),
          ),
          h(
            'div',
            { class: 'card-actions' },
            h('button', { class: 'ib sm', 'aria-label': `Дублювати «${sc.name}»`, title: 'Дублювати', onclick: () => duplicateScheme(sc) }, icon('plus')),
            h('button', { class: 'ib sm', 'aria-label': `Зберегти файл «${sc.name}»`, title: 'Зберегти у файл', onclick: () => downloadJson([sc], sc.name) }, icon('download')),
            h('button', { class: 'ib sm', 'aria-label': `Видалити «${sc.name}»`, title: 'Видалити', onclick: () => deleteScheme(sc) }, icon('trash')),
          ),
        );
      }),
  );
}

function duplicateScheme(sc) {
  const copy = JSON.parse(JSON.stringify(sc));
  copy.id = newId();
  copy.name = sc.name + ' (копія)';
  copy.updatedAt = Date.now();
  copy.progress = { row: 0, done: [] };
  state.schemes.push(copy);
  persist(true);
  renderGallery();
  toast('Створено копію');
}
async function deleteScheme(sc) {
  const res = await ask('Видалити схему?', `«${sc.name}» буде видалено з цього браузера. Цю дію не можна скасувати.`, [
    { label: 'Скасувати', value: 'no' },
    { label: 'Видалити', value: 'yes', primary: true, danger: true },
  ]);
  if (res !== 'yes') return;
  state.schemes = state.schemes.filter((s) => s.id !== sc.id);
  persist(true);
  renderGallery();
}

function downloadJson(schemes, name) {
  const data = exportFile(schemes, state.palette);
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${name.replace(/[\\/:*?"<>|]+/g, '_')}.gerdan.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$('#btn-export-all').addEventListener('click', () => {
  if (!state.schemes.length) return toast('Немає схем для експорту');
  downloadJson(state.schemes, 'gerdan-усі-схеми');
});
$('#btn-import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const n = importFile(JSON.parse(await file.text()), state);
    persist(true);
    clearBeadCache();
    renderGallery();
    toast(`Імпортовано ${n} ${plural(n, 'схему', 'схеми', 'схем')}`);
  } catch (err) {
    toast(err.message || 'Не вдалося прочитати файл');
  }
});

// ---------- майстер ----------
const wizard = $('#wizard-form');
const PRESETS = [
  [30, 50],
  [40, 30],
  [12, 120],
  [64, 48],
];
function wizardValues() {
  const f = new FormData(wizard);
  return {
    name: String(f.get('name') || '').trim() || 'Нова схема',
    layout: f.get('layout'),
    cols: Math.max(3, Math.min(200, parseInt(f.get('cols'), 10) || 30)),
    rows: Math.max(3, Math.min(300, parseInt(f.get('rows'), 10) || 50)),
    bg: f.get('bg') || 'light',
  };
}
function renderWizard() {
  $('#size-presets').replaceChildren(
    ...PRESETS.map(([c, r]) =>
      h('button', {
        type: 'button',
        class: 'pill',
        onclick: () => {
          wizard.cols.value = c;
          wizard.rows.value = r;
          updateWizard();
        },
      }, `${c} × ${r}`),
    ),
  );
  if (!$('#bg-options').children.length) {
    $('#bg-options').replaceChildren(
      ...Object.entries(BACKGROUNDS).map(([k, b]) =>
        h('label', { class: 'bg-opt' },
          h('input', { type: 'radio', name: 'bg', value: k, form: 'wizard-form', checked: k === 'light' }),
          h('span', { class: 'bg-sw', style: `background:${b.fill}` }),
          b.label),
      ),
    );
  }
  updateWizard();
}
function updateWizard() {
  const v = wizardValues();
  $$('#size-presets .pill').forEach((b, i) => b.classList.toggle('on', PRESETS[i][0] === v.cols && PRESETS[i][1] === v.rows));
  const cv = $('#wizard-preview');
  const g = cv.getContext('2d');
  const bg = BACKGROUNDS[v.bg];
  g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = bg.fill;
  g.beginPath();
  g.roundRect ? g.roundRect(0, 0, cv.width, cv.height, 10) : g.rect(0, 0, cv.width, cv.height);
  g.fill();
  const pc = Math.min(12, v.cols), pr = Math.min(8, v.rows), s = 18;
  const x0 = (cv.width - (pc + 0.5) * s) / 2, y0 = (cv.height - pr * s) / 2;
  const cols = ['#D7A93F', '#D4624C', '#6E9497', '#26384A'];
  for (let r = 0; r < pr; r++) {
    for (let c = 0; c < pc; c++) {
      const d = Math.abs(c - (pc - 1) / 2) + Math.abs(r - (pr - 1) / 2);
      const off = v.layout === 'brick' && r % 2 ? s / 2 : 0;
      g.beginPath();
      g.roundRect ? g.roundRect(x0 + off + c * s + 1, y0 + r * s + 1, s - 2, s - 2, 5) : g.rect(x0 + off + c * s, y0 + r * s, s, s);
      if (d < 4.5) {
        g.fillStyle = cols[Math.floor(d) % cols.length];
        g.fill();
      } else {
        g.strokeStyle = bg.line;
        g.stroke();
      }
    }
  }
  $('#wizard-summary').replaceChildren(
    h('dt', {}, 'Розкладка'), h('dd', {}, LAYOUTS[v.layout].short),
    h('dt', {}, 'Розмір'), h('dd', {}, `${v.cols} × ${v.rows}`),
    h('dt', {}, 'Намистин'), h('dd', {}, fmt(v.cols * v.rows)),
    h('dt', {}, 'Фон'), h('dd', {}, BACKGROUNDS[v.bg].label),
  );
}
wizard.addEventListener('input', updateWizard);
document.addEventListener('change', (e) => {
  if (e.target.name === 'bg') updateWizard();
});
wizard.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = wizardValues();
  const sc = {
    id: newId(), name: v.name, cols: v.cols, rows: v.rows, layout: v.layout, bg: v.bg,
    cells: new Array(v.cols * v.rows).fill(0), progress: { row: 0, done: [] }, updatedAt: Date.now(),
  };
  state.schemes.push(sc);
  persist(true);
  location.hash = `#/s/${sc.id}`;
});

// ---------- редактор ----------
const editor = new Editor($('#board'), {
  onChange: () => {
    persist();
    refreshCounts();
    refreshHistoryButtons();
  },
  onPick: (id) => {
    selectColor(id);
    setTool('pencil');
    toast(`Колір ${colorById(id)?.code ?? ''} обрано`);
  },
  onRowSelect: (r) => setTrackRow(r),
  onZoom: (z) => {
    $('#zoom-range').value = z;
    $('#zoom-label').textContent = z + '%';
  },
  onToast: toast,
});

function openEditor(sc) {
  if (current !== sc) {
    current = sc;
    sc.progress = sc.progress || { row: 0, done: [] };
    editor.load(sc, state.palette);
    setMode('draw');
  } else {
    editor.setPalette(state.palette);
    requestAnimationFrame(() => editor.resize());
  }
  $('#scheme-name').value = sc.name;
  $('#scheme-meta').textContent = `${LAYOUTS[sc.layout].label} · ${sc.cols}×${sc.rows}`;
  $('#workspace').classList.toggle('panel-left', !!state.settings.panelLeft);
  if (!colorById(editor.color)) editor.color = state.palette[0]?.id ?? 0;
  setTool(editor.tool);
  setSaveState('saved');
  renderColorList();
  refreshCounts();
  refreshHistoryButtons();
  requestAnimationFrame(() => editor.resize());
}

function setTool(t) {
  editor.setTool(t);
  $$('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  $$('.tool').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
}
function selectColor(id) {
  editor.color = id;
  const c = colorById(id);
  $('#cur-swatch').style.background = c ? swatchCss(c) : '';
  $('#cur-code').textContent = c ? c.code : '';
  $$('#color-list .color-row').forEach((r) => r.classList.toggle('on', +r.dataset.id === id));
}
function setMode(m) {
  editor.setMode(m);
  $('#mode-draw').setAttribute('aria-selected', String(m === 'draw'));
  $('#mode-track').setAttribute('aria-selected', String(m === 'track'));
  $('#toolbar-wrap').classList.toggle('hidden', m !== 'draw');
  $('#panel-colors').hidden = m !== 'draw';
  $('#panel-track').hidden = m !== 'track';
  if (m === 'track') renderTrack();
  requestAnimationFrame(() => editor.resize());
}
function refreshHistoryButtons() {
  $('#btn-undo').disabled = !editor.hist.length;
  $('#btn-redo').disabled = !editor.fut.length;
}

function refreshCounts() {
  if (!current) return;
  const { map, total } = editor.counts();
  $('#total-beads').textContent = fmt(total);
  $('#st-size').textContent = `${current.cols} × ${current.rows} намистин`;
  $('#st-colors').textContent = `${map.size} ${plural(map.size, 'колір', 'кольори', 'кольорів')}`;
  $$('#color-list .color-row').forEach((row) => {
    const c = colorById(+row.dataset.id);
    const used = map.get(c.id) || 0;
    const u = row.querySelector('.used');
    u.textContent = `${fmt(used)} шт`;
    u.classList.toggle('over', used > c.qty);
  });
  if (editor.mode === 'track') renderTrack();
}

function renderColorList() {
  const q = $('#color-search').value.trim().toLowerCase();
  const only = state.settings.onlyStock;
  const sw = $('#only-stock');
  sw.setAttribute('aria-checked', String(only));
  const items = state.palette.filter(
    (p) => (!only || p.stock) && (!q || `${p.brand} ${p.code} ${p.name}`.toLowerCase().includes(q)),
  );
  const list = $('#color-list');
  list.replaceChildren(
    ...items.map((p) =>
      h('button', { class: 'color-row' + (p.stock ? '' : ' out'), 'data-id': p.id, onclick: () => {
        selectColor(p.id);
        if (['eraser', 'picker', 'hand'].includes(editor.tool)) setTool('pencil');
      } },
        h('span', { class: 'sw', style: `background:${swatchCss(p)}` }),
        h('span', { class: 'cr-text' },
          h('b', {}, `${p.brand} ${p.code}`),
          h('span', { class: 'muted ell' }, `${p.name} · ${FINISHES[p.finish]}`),
          h('span', { class: 'stock' }, h('i', { class: p.stock ? 'dot ok' : 'dot' }), p.stock ? 'в наявності' : 'немає вдома')),
        h('span', { class: 'cr-num' }, h('b', { class: 'used' }, '0 шт'), h('span', { class: 'muted' }, `з ${fmt(p.qty)}`)),
      ),
    ),
  );
  if (!items.length) list.append(h('p', { class: 'muted empty' }, 'Нічого не знайдено'));
  selectColor(editor.color);
  refreshCounts();
}

// плетіння
function setTrackRow(r) {
  current.progress.row = Math.max(0, Math.min(current.rows - 1, r));
  persist();
  renderTrack();
  editor.draw();
}
function renderTrack() {
  if (!current) return;
  const pr = current.progress;
  const done = new Set(pr.done);
  $('#track-done').textContent = `сплетено ${done.size} з ${current.rows}`;
  $('#track-bar').style.width = `${(done.size / current.rows) * 100}%`;
  $('#row-num').textContent = pr.row + 1;
  const runs = editor.rowRuns(pr.row);
  const beads = runs.reduce((a, u) => a + (u.id ? u.n : 0), 0);
  $('#row-label').textContent = `Послідовність · ${beads} нам.`;
  $('#row-runs').replaceChildren(
    ...runs.map((u) => {
      const c = colorById(u.id);
      return h('span', { class: 'run' },
        h('span', { class: 'sw xs', style: c ? `background:${swatchCss(c)}` : 'background:#EEF1F0' }),
        h('b', {}, `${u.n}×`), c ? c.code : 'порожньо');
    }),
  );
  const isDone = done.has(pr.row);
  const mark = $('#row-mark');
  mark.classList.toggle('soft', isDone);
  mark.lastElementChild.textContent = isDone ? 'Позначено як сплетений' : 'Ряд сплетено';
  const { map } = editor.counts();
  $('#usage').replaceChildren(
    ...state.palette.filter((p) => map.get(p.id)).map((p) =>
      h('div', { class: 'usage-row' },
        h('span', { class: 'sw xs', style: `background:${swatchCss(p)}` }),
        h('span', { class: 'grow' }, `${p.brand} ${p.code}`),
        h('b', { class: map.get(p.id) > p.qty ? 'over' : '' }, fmt(map.get(p.id))),
        h('span', { class: 'muted w64' }, `з ${fmt(p.qty)}`)),
    ),
  );
}
$('#row-prev').addEventListener('click', () => setTrackRow(current.progress.row - 1));
$('#row-next').addEventListener('click', () => setTrackRow(current.progress.row + 1));
$('#row-mark').addEventListener('click', () => {
  const pr = current.progress;
  const done = new Set(pr.done);
  if (done.has(pr.row)) done.delete(pr.row);
  else {
    done.add(pr.row);
    if (pr.row < current.rows - 1) pr.row++;
  }
  pr.done = [...done].sort((a, b) => a - b);
  current.updatedAt = Date.now();
  persist();
  renderTrack();
  editor.draw();
});
$('#track-reset').addEventListener('click', async () => {
  const res = await ask('Скинути прогрес?', 'Позначки сплетених рядів буде знято.', [
    { label: 'Скасувати', value: 'no' },
    { label: 'Скинути', value: 'yes', primary: true },
  ]);
  if (res !== 'yes') return;
  current.progress = { row: 0, done: [] };
  persist();
  renderTrack();
  editor.draw();
});

// панель інструментів
$$('.tool').forEach((b) => b.addEventListener('click', () => setTool(editor.tool === 'hand' && b.dataset.tool === 'hand' ? 'pencil' : b.dataset.tool)));
function toggleBtn(id, key) {
  const b = $(id);
  b.addEventListener('click', () => {
    editor[key] = !editor[key];
    b.setAttribute('aria-pressed', String(editor[key]));
    b.classList.toggle('on', editor[key]);
    editor.draw();
  });
}
toggleBtn('#sym-v', 'symV');
toggleBtn('#sym-h', 'symH');
toggleBtn('#btn-grid', 'showGrid');
$('#btn-grid').classList.add('on');
$('#btn-undo').addEventListener('click', () => editor.undo());
$('#btn-redo').addEventListener('click', () => editor.redo());
$('#btn-clear').addEventListener('click', async () => {
  const res = await ask('Очистити полотно?', 'Усі намистини буде прибрано. Дію можна скасувати кнопкою «Скасувати».', [
    { label: 'Ні', value: 'no' },
    { label: 'Очистити', value: 'yes', primary: true, danger: true },
  ]);
  if (res === 'yes') editor.clearAll();
});
$('#mode-draw').addEventListener('click', () => setMode('draw'));
$('#mode-track').addEventListener('click', () => setMode('track'));
$('#btn-swap').addEventListener('click', () => {
  state.settings.panelLeft = !state.settings.panelLeft;
  $('#workspace').classList.toggle('panel-left', state.settings.panelLeft);
  persist();
  requestAnimationFrame(() => editor.resize());
});
$('#only-stock').addEventListener('click', () => {
  state.settings.onlyStock = !state.settings.onlyStock;
  persist();
  renderColorList();
});
$('#color-search').addEventListener('input', renderColorList);
$('#scheme-name').addEventListener('change', (e) => {
  current.name = e.target.value.trim() || 'Без назви';
  e.target.value = current.name;
  current.updatedAt = Date.now();
  document.title = `${current.name} — Gerdan`;
  persist();
});
$('#zoom-range').addEventListener('input', (e) => editor.setZoom(+e.target.value));
$('#zoom-in').addEventListener('click', () => editor.setZoom(editor.zoom * 1.25));
$('#zoom-out').addEventListener('click', () => editor.setZoom(editor.zoom / 1.25));
$('#zoom-fit').addEventListener('click', () => editor.fit());
$('#btn-export-one').addEventListener('click', () => downloadJson([current], current.name));
$('#btn-pdf').addEventListener('click', printScheme);

// клавіатура
const KEYS = { b: 'pencil', g: 'fill', i: 'picker', e: 'eraser', h: 'hand' };
window.addEventListener('keydown', (e) => {
  if ($('#screen-editor').hidden || $('#dialog').open) return;
  if (e.target.closest('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    e.shiftKey ? editor.redo() : editor.undo();
  } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
    e.preventDefault();
    editor.redo();
  } else if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  } else if (KEYS[k] && editor.mode === 'draw') setTool(KEYS[k]);
  else if (k === ' ' && !editor.spaceHeld) {
    e.preventDefault();
    editor.spaceHeld = true;
    editor.updateCursor();
  } else if (k === '+' || k === '=') editor.setZoom(editor.zoom * 1.25);
  else if (k === '-') editor.setZoom(editor.zoom / 1.25);
  else if (k === '0') editor.fit();
  else if (editor.mode === 'track' && (k === 'arrowdown' || k === 'arrowup')) {
    e.preventDefault();
    setTrackRow(current.progress.row + (k === 'arrowdown' ? 1 : -1));
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    editor.spaceHeld = false;
    editor.updateCursor();
  }
});

// ---------- друк / PDF ----------
function printScheme() {
  const img = editor.renderImage(18);
  const { map, total } = editor.counts();
  const area = $('#print-area');
  area.replaceChildren(
    h('div', { class: 'print-head' },
      h('img', { src: 'icons/icon-192.png', alt: '', width: 40, height: 40 }),
      h('div', {}, h('h1', {}, current.name), h('p', {}, `${LAYOUTS[current.layout].label} · ${current.cols}×${current.rows} · ${fmt(total)} намистин`))),
    h('img', { class: 'print-img', src: img.toDataURL('image/png'), alt: `Схема «${current.name}»` }),
    h('table', { class: 'legend' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Виробник і код'), h('th', {}, 'Назва'), h('th', {}, 'Покриття'), h('th', {}, 'Кількість'))),
      h('tbody', {}, ...state.palette.filter((p) => map.get(p.id)).map((p) =>
        h('tr', {},
          h('td', {}, h('span', { class: 'sw xs', style: `background:${p.hex}` })),
          h('td', {}, `${p.brand} ${p.code}`), h('td', {}, p.name), h('td', {}, FINISHES[p.finish]),
          h('td', {}, fmt(map.get(p.id))))))),
  );
  toast('У вікні друку оберіть «Зберегти як PDF»');
  setTimeout(() => window.print(), 150);
}

// ---------- моя палітра ----------
let finishFilter = 'all';
let editingId = null;
const addForm = $('#add-color');

function renderPalette() {
  const only = !!state.settings.paletteOnlyStock;
  $('#palette-only-stock').setAttribute('aria-checked', String(only));
  $('#palette-count').textContent = `${state.palette.filter((p) => p.stock).length} в наявності · ${state.palette.length} усього`;
  $('#finish-filter').replaceChildren(
    ...[['all', 'Усі'], ['glossy', 'Глянцеві'], ['matte', 'Матові'], ['transparent', 'Прозорі'], ['metallic', 'Металік']].map(([k, l]) =>
      h('button', { class: 'pill' + (finishFilter === k ? ' on' : ''), onclick: () => { finishFilter = k; renderPalette(); } }, l)),
  );
  const used = new Map();
  state.schemes.forEach((s) => s.cells.forEach((v) => v && used.set(v, (used.get(v) || 0) + 1)));
  const items = state.palette.filter((p) => (!only || p.stock) && (finishFilter === 'all' || p.finish === finishFilter));
  const upd = (p, patch) => {
    Object.assign(p, patch);
    persist();
    renderPalette();
  };
  $('#palette-grid').replaceChildren(
    ...items.map((p) =>
      h('div', { class: 'card pal-card' + (p.stock ? '' : ' out') },
        h('div', { class: 'pal-top' },
          h('span', { class: 'sw sw-xl', style: `background:${swatchCss(p)}` }),
          h('div', { class: 'grow' },
            h('b', {}, `${p.brand} ${p.code}`),
            h('div', { class: 'muted' }, `${p.name} · ${FINISHES[p.finish]}`),
            used.get(p.id) ? h('div', { class: 'muted' }, `у схемах: ${fmt(used.get(p.id))}`) : null),
          h('button', { class: 'ib sm', 'aria-label': `Редагувати ${p.code}`, title: 'Редагувати', onclick: () => startEdit(p) }, icon('pencil'))),
        h('div', { class: 'pal-bottom' },
          h('div', { class: 'stepper' },
            h('button', { class: 'ib', 'aria-label': 'Менше на 50', onclick: () => upd(p, { qty: Math.max(0, p.qty - 50) }) }, icon('minus')),
            h('input', { class: 'qty', type: 'number', min: 0, value: p.qty, 'aria-label': `Кількість ${p.code}`, onchange: (e) => upd(p, { qty: Math.max(0, parseInt(e.target.value, 10) || 0) }) }),
            h('button', { class: 'ib', 'aria-label': 'Більше на 50', onclick: () => upd(p, { qty: p.qty + 50 }) }, icon('plus'))),
          h('button', { class: 'stock-btn' + (p.stock ? ' on' : ''), 'aria-pressed': String(p.stock), onclick: () => upd(p, { stock: !p.stock }) }, p.stock ? 'В наявності' : 'Немає'))),
    ),
  );
  updateAddSwatch();
}
$('#palette-only-stock').addEventListener('click', () => {
  state.settings.paletteOnlyStock = !state.settings.paletteOnlyStock;
  persist();
  renderPalette();
});
$('#palette-back').addEventListener('click', () => (location.hash = lastScreen));

function updateAddSwatch() {
  const f = new FormData(addForm);
  $('#add-swatch').style.background = swatchCss({ hex: f.get('hex'), finish: f.get('finish') });
}
addForm.addEventListener('input', updateAddSwatch);

function startEdit(p) {
  editingId = p.id;
  addForm.hex.value = p.hex;
  addForm.brand.value = p.brand;
  addForm.code.value = p.code;
  addForm.name.value = p.name;
  addForm.finish.value = p.finish;
  addForm.qty.value = p.qty;
  $('#add-title').textContent = `Редагування ${p.brand} ${p.code}`;
  $('#add-submit').lastElementChild.textContent = 'Зберегти зміни';
  $('#add-cancel').hidden = false;
  updateAddSwatch();
  addForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function stopEdit() {
  editingId = null;
  addForm.reset();
  $('#add-title').textContent = 'Новий колір';
  $('#add-submit').lastElementChild.textContent = 'Додати до палітри';
  $('#add-cancel').hidden = true;
  updateAddSwatch();
}
$('#add-cancel').addEventListener('click', stopEdit);

// Автопідстановка за виробником і кодом: спершу власна палітра, потім довідник data/catalog.json.
let catalog = [];
fetch('data/catalog.json')
  .then((r) => (r.ok ? r.json() : { entries: [] }))
  .then((d) => (catalog = d.entries || []))
  .catch(() => {});
function lookupColor(brand, code) {
  const b = brand.trim().toLowerCase();
  const c = code.trim().toLowerCase().replace(/^0+(?=\d)/, '');
  const norm = (x) => String(x).trim().toLowerCase().replace(/^0+(?=\d)/, '');
  const match = (p) => p.brand.toLowerCase() === b && norm(p.code) === c;
  return state.palette.find(match) || catalog.find(match);
}
function tryAutofill() {
  if (editingId) return;
  const found = lookupColor(addForm.brand.value, addForm.code.value);
  const hint = $('#catalog-hint');
  if (!found) {
    hint.textContent = addForm.code.value.trim() ? 'Коду немає в довіднику — задайте колір вручну або з фото.' : '';
    return;
  }
  addForm.name.value = found.name;
  addForm.finish.value = found.finish;
  addForm.hex.value = found.hex.toLowerCase();
  hint.textContent = `Знайдено в довіднику: ${found.name}. Колір приблизний — за потреби уточніть.`;
  updateAddSwatch();
}
addForm.code.addEventListener('input', tryAutofill);
addForm.brand.addEventListener('change', tryAutofill);

addForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(addForm);
  const data = {
    brand: String(f.get('brand')).trim(),
    code: String(f.get('code')).trim(),
    name: String(f.get('name')).trim() || 'Без назви',
    finish: f.get('finish'),
    hex: f.get('hex'),
    qty: Math.max(0, parseInt(f.get('qty'), 10) || 0),
  };
  if (!data.brand || !data.code) return toast('Вкажіть виробника і код');
  if (editingId) {
    Object.assign(colorById(editingId), data);
    toast(`Колір ${data.code} оновлено`);
    stopEdit();
  } else {
    if (state.palette.some((p) => p.brand === data.brand && p.code === data.code)) return toast('Такий колір уже є в палітрі');
    const id = Math.max(0, ...state.palette.map((p) => p.id)) + 1;
    state.palette.push({ id, ...data, stock: true });
    editor.color = id;
    toast(`Додано ${data.brand} ${data.code} — його обрано для малювання`);
    addForm.code.value = '';
    addForm.name.value = '';
  }
  clearBeadCache();
  persist(true);
  renderPalette();
});

// колір із фото: беремо середній колір невеликої ділянки
$('#btn-camera').addEventListener('click', () => $('#camera-file').click());
$('#camera-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const bmp = await createImageBitmap(file);
  const cv = $('#photo-canvas');
  const scale = Math.min(1, 280 / bmp.width);
  cv.width = Math.round(bmp.width * scale);
  cv.height = Math.round(bmp.height * scale);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  $('#photo-picker').hidden = false;
});
$('#photo-canvas').addEventListener('pointerdown', (e) => {
  const cv = e.currentTarget;
  const rect = cv.getBoundingClientRect();
  const x = Math.round(((e.clientX - rect.left) / rect.width) * cv.width);
  const y = Math.round(((e.clientY - rect.top) / rect.height) * cv.height);
  const d = cv.getContext('2d').getImageData(Math.max(0, x - 3), Math.max(0, y - 3), 7, 7).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  const hex = '#' + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
  addForm.hex.value = hex;
  updateAddSwatch();
  toast(`Колір ${hex} узято з фото`);
});

// ---------- старт ----------
window.addEventListener('beforeunload', () => saveState(state));
route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
