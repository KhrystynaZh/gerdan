// Gerdan — оболонка застосунку: екрани, маршрути, панелі, збереження.
import './styles.css';
import { FINISHES, FINISH_FILTERS, COLOR_GROUPS, LAYOUTS, BACKGROUNDS } from './data';
import { loadState, saveState, newId, exportFile, importFile } from './store';
import { Editor, type Anchor } from './editor';
import { swatchCss, clearBeadCache, roundRectPath } from './beads';
import { loadCatalog, catalog, colorKey, findInCatalog } from './catalog';
import { DriveSync, driveConfigured, type DriveStatus } from './drive';
import { docFromState, resetTracker, trackChanges, type SyncDoc } from './sync';
import type { Axis, BeadColor, CanvasBg, CatalogEntry, ColorGroup, Finish, Layout, Scheme, Tool } from './types';

// ---------- DOM-помічники ----------
function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Немає елемента ${sel}`);
  return el;
}
function $$<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return [...root.querySelectorAll<T>(sel)];
}

type Attrs = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;
type Kid = Node | string | number | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Kid | Kid[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'style') el.style.cssText = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(typeof kid === 'object' ? kid : String(kid));
  }
  return el;
}

function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

const fmt = (n: number): string => n.toLocaleString('uk-UA');
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// ---------- стан ----------
const state = loadState();
let current: Scheme | null = null; // відкрита схема
let saveTimer = 0;
let lastScreen = '#/';
let localVersion = 0; // зростає з кожною локальною зміною
resetTracker(state);

function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (trackChanges(state)) {
    localVersion++;
    drive.schedule();
  }
  setSaveState(saveState(state) ? 'saved' : 'error');
}

function persist(immediate = false): void {
  clearTimeout(saveTimer);
  setSaveState('saving');
  if (immediate) saveNow();
  else saveTimer = window.setTimeout(saveNow, 400);
}

/** Зберегти відкладені зміни просто зараз (перед синхронізацією). */
function flushPersist(): void {
  if (saveTimer) saveNow();
}

function setSaveState(s: 'saving' | 'saved' | 'error'): void {
  const el = $('#save-state');
  el.dataset.state = s;
  const time = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  el.lastElementChild!.textContent =
    s === 'saving' ? 'Зберігаю…' : s === 'error' ? 'Не вдалося зберегти' : `Збережено в браузері · ${time}`;
}

const colorById = (id: number): BeadColor | undefined => state.palette.find((p) => p.id === id);
const isBugle = (c?: Pick<BeadColor, 'shape'>) => c?.shape === 'bugle';
const stickLen = (c: Pick<BeadColor, 'length'>) => Math.max(2, Math.min(5, c.length ?? 2));

/** Зразок кольору: кружечок для бісеринки, видовжений — для палички. */
function swatch(c: Pick<BeadColor, 'hex' | 'finish' | 'hexCore' | 'shape' | 'length'> | undefined, size = ''): HTMLElement {
  return h('span', {
    class: `sw${size ? ' ' + size : ''}${isBugle(c) ? ' stick' : ''}`,
    // довжина палички в клітинках — позначка біля зразка
    'data-len': c && isBugle(c) ? String(stickLen(c)) : undefined,
    title: c && isBugle(c) ? `Паличка на ${stickLen(c)} клітинки` : undefined,
    style: c ? `background:${swatchCss(c)}` : 'background:#EEF1F0',
  });
}

/** Підпис «покриття · паличка на N клітинок». */
const kindText = (c: Pick<BeadColor, 'finish' | 'shape' | 'length'>) => FINISHES[c.finish] + (isBugle(c) ? ` · паличка на ${stickLen(c)} кл.` : '');

// ---------- тост і діалог ----------
let toastTimer = 0;
function toast(msg: string): void {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 2600);
}

interface DialogAction {
  label: string;
  value: string;
  primary?: boolean;
  danger?: boolean;
}
function ask(title: string, text: string, actions: DialogAction[]): Promise<string> {
  const dlg = $<HTMLDialogElement>('#dialog');
  $('#dlg-title').textContent = title;
  $('#dlg-text').textContent = text;
  const box = $('#dlg-actions');
  box.replaceChildren(
    ...actions.map((a) =>
      h('button', { class: a.primary ? (a.danger ? 'pri danger' : 'pri') : 'pill', value: a.value, type: 'submit' }, a.label),
    ),
  );
  return new Promise((resolve) => {
    dlg.onclose = () => resolve(dlg.returnValue);
    dlg.returnValue = '';
    dlg.showModal();
  });
}

// ---------- маршрути ----------
function route(): void {
  const hash = location.hash || '#/';
  const [, page, id] = hash.split('/');
  $$('.screen').forEach((s) => (s.hidden = true));
  if (page === 's' && id) {
    const sc = state.schemes.find((s) => s.id === id);
    if (!sc) {
      location.hash = '#/';
      return;
    }
    $('#screen-editor').hidden = false;
    openEditor(sc);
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
  const go = (e.target as Element).closest<HTMLElement>('[data-go]');
  if (go?.dataset.go) location.hash = go.dataset.go;
});

// ---------- галерея ----------
function thumb(sc: Scheme, maxW = 240, maxH = 150): HTMLCanvasElement {
  const px = Math.max(2, Math.min(9, Math.floor(Math.min(maxW / (sc.cols + 0.5), maxH / sc.rows))));
  const brick = sc.layout === 'brick';
  const cv = h('canvas', { width: Math.ceil((sc.cols + (brick ? 0.5 : 0)) * px), height: sc.rows * px, 'aria-hidden': 'true' });
  const g = cv.getContext('2d')!;
  for (let r = 0; r < sc.rows; r++) {
    const off = brick && r % 2 ? px / 2 : 0;
    for (let c = 0; c < sc.cols; c++) {
      const col = colorById(sc.cells[r * sc.cols + c]);
      if (!col) continue;
      g.fillStyle = col.hex;
      roundRectPath(g, off + c * px + 0.3, r * px + 0.3, px - 0.6, px - 0.6, px * 0.3);
      g.fill();
    }
  }
  for (const t of sc.sticks ?? []) {
    const col = colorById(sc.cells[t.r * sc.cols + t.c]);
    if (!col) continue;
    const off = brick && t.r % 2 ? px / 2 : 0;
    g.fillStyle = col.hex;
    roundRectPath(g, off + t.c * px + 0.3, t.r * px + 0.3, (t.dir === 'h' ? t.len : 1) * px - 0.6, (t.dir === 'v' ? t.len : 1) * px - 0.6, px * 0.3);
    g.fill();
  }
  return cv;
}

function renderGallery(): void {
  const cards = state.schemes
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((sc) => {
      const bg = BACKGROUNDS[sc.bg] ?? BACKGROUNDS.light;
      const byRows = axisOf(sc) === 'rows';
      const done = doneLines(sc).length;
      const doneText = `Сплетено ${done} з ${lineCount(sc)} ${byRows ? 'рядів' : 'стовпчиків'}`;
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
          h('span', { class: 'muted' }, done ? `${doneText} · ${when}` : `Змінено ${when}`),
        ),
        h(
          'div',
          { class: 'card-actions' },
          h('button', { class: 'ib sm', 'aria-label': `Дублювати «${sc.name}»`, title: 'Дублювати', onclick: () => duplicateScheme(sc) }, icon('plus')),
          h('button', { class: 'ib sm', 'aria-label': `Зберегти файл «${sc.name}»`, title: 'Зберегти у файл', onclick: () => downloadJson([sc], sc.name) }, icon('download')),
          h('button', { class: 'ib sm', 'aria-label': `Видалити «${sc.name}»`, title: 'Видалити', onclick: () => void deleteScheme(sc) }, icon('trash')),
        ),
      );
    });
  $('#scheme-cards').replaceChildren(
    h('a', { class: 'new-card', href: '#/new' }, h('span', { class: 'plus' }, icon('plus')), 'Нова схема'),
    ...cards,
  );
}

function duplicateScheme(sc: Scheme): void {
  const copy: Scheme = JSON.parse(JSON.stringify(sc));
  copy.id = newId();
  copy.name = sc.name + ' (копія)';
  copy.updatedAt = Date.now();
  copy.progress = { row: 0, done: [] };
  state.schemes.push(copy);
  persist(true);
  renderGallery();
  toast('Створено копію');
}

async function deleteScheme(sc: Scheme): Promise<void> {
  const where = drive.connected ? 'з цього браузера і з Google Диска' : 'з цього браузера';
  const res = await ask('Видалити схему?', `«${sc.name}» буде видалено ${where}. Цю дію не можна скасувати.`, [
    { label: 'Скасувати', value: 'no' },
    { label: 'Видалити', value: 'yes', primary: true, danger: true },
  ]);
  if (res !== 'yes') return;
  state.schemes = state.schemes.filter((s) => s.id !== sc.id);
  persist(true);
  renderGallery();
}

function downloadJson(schemes: Scheme[], name: string): void {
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
$<HTMLInputElement>('#import-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const n = importFile(JSON.parse(await file.text()), state);
    persist(true);
    clearBeadCache();
    renderGallery();
    toast(`Імпортовано ${n} ${plural(n, 'схему', 'схеми', 'схем')}`);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Не вдалося прочитати файл');
  }
});

// ---------- майстер ----------
const wizard = $<HTMLFormElement>('#wizard-form');
const PRESETS: [number, number][] = [
  [30, 50],
  [40, 30],
  [12, 120],
  [64, 48],
];
const formInput = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

interface WizardValues {
  name: string;
  layout: Layout;
  cols: number;
  rows: number;
  bg: CanvasBg;
}
function wizardValues(): WizardValues {
  const f = new FormData(wizard);
  return {
    name: String(f.get('name') ?? '').trim() || 'Нова схема',
    layout: (f.get('layout') as Layout) || 'brick',
    cols: Math.max(3, Math.min(200, parseInt(String(f.get('cols')), 10) || 30)),
    rows: Math.max(3, Math.min(300, parseInt(String(f.get('rows')), 10) || 50)),
    bg: (f.get('bg') as CanvasBg) || 'light',
  };
}

function renderWizard(): void {
  $('#size-presets').replaceChildren(
    ...PRESETS.map(([c, r]) =>
      h(
        'button',
        {
          type: 'button',
          class: 'pill',
          onclick: () => {
            formInput(wizard, 'cols').value = String(c);
            formInput(wizard, 'rows').value = String(r);
            updateWizard();
          },
        },
        `${c} × ${r}`,
      ),
    ),
  );
  const bgBox = $('#bg-options');
  if (!bgBox.children.length) {
    bgBox.replaceChildren(
      ...(Object.entries(BACKGROUNDS) as [CanvasBg, (typeof BACKGROUNDS)[CanvasBg]][]).map(([k, b]) =>
        h(
          'label',
          { class: 'bg-opt' },
          h('input', { type: 'radio', name: 'bg', value: k, checked: k === 'light' }),
          h('span', { class: 'bg-sw', style: `background:${b.fill}` }),
          b.label,
        ),
      ),
    );
  }
  updateWizard();
}

function updateWizard(): void {
  const v = wizardValues();
  $$('#size-presets .pill').forEach((b, i) => b.classList.toggle('on', PRESETS[i][0] === v.cols && PRESETS[i][1] === v.rows));
  const cv = $<HTMLCanvasElement>('#wizard-preview');
  const g = cv.getContext('2d')!;
  const bg = BACKGROUNDS[v.bg];
  g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = bg.fill;
  roundRectPath(g, 0, 0, cv.width, cv.height, 10);
  g.fill();
  const pc = Math.min(12, v.cols);
  const pr = Math.min(8, v.rows);
  const s = 18;
  const x0 = (cv.width - (pc + 0.5) * s) / 2;
  const y0 = (cv.height - pr * s) / 2;
  const cols = ['#D7A93F', '#D4624C', '#6E9497', '#26384A'];
  for (let r = 0; r < pr; r++) {
    for (let c = 0; c < pc; c++) {
      const d = Math.abs(c - (pc - 1) / 2) + Math.abs(r - (pr - 1) / 2);
      const off = v.layout === 'brick' && r % 2 ? s / 2 : 0;
      roundRectPath(g, x0 + off + c * s + 1, y0 + r * s + 1, s - 2, s - 2, 5);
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
wizard.addEventListener('change', updateWizard);
wizard.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = wizardValues();
  const sc: Scheme = {
    id: newId(), name: v.name, cols: v.cols, rows: v.rows, layout: v.layout, bg: v.bg,
    cells: new Array<number>(v.cols * v.rows).fill(0), progress: { row: 0, done: [] }, updatedAt: Date.now(),
  };
  state.schemes.push(sc);
  persist(true);
  location.hash = `#/s/${sc.id}`;
});

// ---------- редактор ----------
const editor = new Editor($<HTMLCanvasElement>('#board'), {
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
  onLineSelect: (i) => setTrackLine(i),
  onSelection: () => updateSelBar(),
  onZoom: (z) => {
    $<HTMLInputElement>('#zoom-range').value = String(z);
    $('#zoom-label').textContent = z + '%';
  },
  onToast: toast,
});

function openEditor(sc: Scheme): void {
  if (current !== sc) {
    current = sc;
    sc.progress = sc.progress || { row: 0, done: [] };
    editor.load(sc, state.palette);
    setMode('draw');
  } else {
    editor.setPalette(state.palette);
  }
  $<HTMLInputElement>('#scheme-name').value = sc.name;
  $('#scheme-meta').textContent = `${LAYOUTS[sc.layout].label} · ${sc.cols}×${sc.rows}`;
  $('#workspace').classList.toggle('panel-left', state.settings.panelLeft);
  if (!colorById(editor.color)) editor.color = state.palette[0]?.id ?? 0;
  setTool(editor.tool);
  setSaveState('saved');
  renderColorList();
  refreshHistoryButtons();
  requestAnimationFrame(() => editor.resize());
}

function setTool(t: Tool): void {
  editor.setTool(t);
  $$('.tool').forEach((b) => {
    b.classList.toggle('on', b.dataset.tool === t);
    b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  });
  updateSelBar();
}

// ---------- виділення ----------
function updateSelBar(): void {
  const bar = $('#sel-bar');
  bar.hidden = editor.tool !== 'select';
  if (bar.hidden) return;
  const has = editor.hasSelection;
  const floating = editor.isFloating;
  $('#sel-hint').textContent = floating
    ? 'Перетягніть блок на місце й натисніть «Готово»'
    : has
      ? 'Тягніть виділене, щоб перенести (з Alt — копія)'
      : 'Проведіть по схемі, щоб виділити прямокутник';
  for (const id of ['#sel-copy', '#sel-cut', '#sel-flip-x', '#sel-flip-y', '#sel-delete']) $<HTMLButtonElement>(id).disabled = !has;
  $('#sel-replace').title = has ? 'Замінити колір у виділеному' : 'Замінити колір у всій схемі (або спершу виділіть ділянку)';
  $<HTMLButtonElement>('#sel-paste').disabled = !editor.hasClipboard;
  $('#sel-cancel').hidden = !floating;
  $('#sel-done').hidden = !floating;
}

function copySelection(): boolean {
  if (!editor.copy()) return false;
  toast('Скопійовано. Ctrl+V або кнопка «Вставити» — щоб вставити');
  return true;
}
function pasteClipboard(): boolean {
  if (!editor.hasClipboard) return false;
  if (editor.tool !== 'select') setTool('select');
  return editor.paste();
}
$('#sel-copy').addEventListener('click', copySelection);
$('#sel-cut').addEventListener('click', () => editor.cut());
$('#sel-paste').addEventListener('click', pasteClipboard);
$('#sel-flip-x').addEventListener('click', () => editor.flip('x'));
$('#sel-flip-y').addEventListener('click', () => editor.flip('y'));
$('#sel-delete').addEventListener('click', () => editor.deleteSelection());
$('#sel-replace').addEventListener('click', openReplace);

// ---------- заміна кольору ----------
const replaceDlg = $<HTMLDialogElement>('#replace-dialog');
let replaceFrom = 0;

function colorLabel(c: BeadColor): string {
  return `${c.brand} ${c.code} — ${c.name}${isBugle(c) ? ` (паличка ×${stickLen(c)})` : ''}`;
}

function openReplace(): void {
  if (!current) return;
  const whole = !editor.hasSelection;
  $('#replace-where').textContent = whole ? 'Нічого не виділено, тож заміна буде в усій схемі.' : 'Заміна лише у виділеній ділянці.';
  const sel = $<HTMLSelectElement>('#replace-to');
  sel.replaceChildren(...state.palette.map((p) => h('option', { value: p.id }, colorLabel(p))));
  sel.value = String(editor.color);
  replaceFrom = 0;
  renderReplace();
  replaceDlg.showModal();
}

/** Перебудовує список «що замінити» під вибраний цільовий колір: форма й довжина мають збігатися. */
function renderReplace(): void {
  const to = colorById(Number($<HTMLSelectElement>('#replace-to').value));
  const toSw = $('#replace-to-sw');
  toSw.style.background = to ? swatchCss(to) : '';
  toSw.classList.toggle('stick', isBugle(to));
  const used = editor.colorsInArea();
  const fits = (u: (typeof used)[number]) =>
    !!to && u.id !== to.id && (isBugle(to) ? u.bugle && u.len === stickLen(to) : !u.bugle);
  if (!used.some((u) => fits(u) && u.id === replaceFrom)) replaceFrom = used.find(fits)?.id ?? 0;
  $('#replace-from').replaceChildren(
    ...used.map((u) => {
      const c = colorById(u.id);
      const ok = fits(u);
      return h(
        'button',
        {
          type: 'button',
          class: 'replace-chip',
          role: 'radio',
          'aria-checked': String(ok && u.id === replaceFrom),
          disabled: !ok,
          title: !ok && to ? (u.id === to.id ? 'Це той самий колір' : isBugle(to) ? 'Паличку можна замінити лише на паличку тієї самої довжини' : 'Бісеринку можна замінити лише на бісеринку') : undefined,
          onclick: () => {
            replaceFrom = u.id;
            renderReplace();
          },
        },
        swatch(c),
        h('span', {}, c ? c.code : '?'),
        h('span', { class: 'n' }, `${fmt(u.n)} шт`),
      );
    }),
  );
  const none = !used.length;
  $('#replace-note').textContent = none
    ? 'Тут немає жодної намистини.'
    : !replaceFrom
      ? isBugle(to)
        ? `Тут немає паличок на ${to ? stickLen(to) : 2} клітинки, які можна замінити на цей колір.`
        : 'Тут немає бісеринок, які можна замінити на цей колір.'
      : 'Бісеринки міняються на бісеринки, палички — на палички тієї самої довжини.';
  $<HTMLButtonElement>('#replace-ok').disabled = !replaceFrom;
}
$('#replace-to').addEventListener('change', renderReplace);

replaceDlg.addEventListener('close', () => {
  if (replaceDlg.returnValue !== 'ok' || !replaceFrom) return;
  const to = Number($<HTMLSelectElement>('#replace-to').value);
  const from = colorById(replaceFrom);
  const n = editor.replaceColor(replaceFrom, to);
  if (n) toast(`Замінено ${fmt(n)} шт: ${from?.code ?? ''} → ${colorById(to)?.code ?? ''}`);
});
$('#sel-cancel').addEventListener('click', () => editor.cancelFloat());
$('#sel-done').addEventListener('click', () => editor.commitFloat());

function selectColor(id: number): void {
  editor.color = id;
  const c = colorById(id);
  $('#cur-swatch').style.background = c ? swatchCss(c) : '';
  $('#cur-swatch').classList.toggle('stick', isBugle(c));
  if (c && isBugle(c)) $('#cur-swatch').dataset.len = String(stickLen(c));
  else delete $('#cur-swatch').dataset.len;
  updateStickDir();
  $('#cur-code').textContent = c ? c.code : '';
  $$('#color-list .color-row').forEach((r) => r.classList.toggle('on', Number(r.dataset.id) === id));
}

function setMode(m: 'draw' | 'track'): void {
  editor.setMode(m);
  $('#mode-draw').setAttribute('aria-selected', String(m === 'draw'));
  $('#mode-track').setAttribute('aria-selected', String(m === 'track'));
  $('#toolbar-wrap').classList.toggle('hidden', m !== 'draw');
  $('#panel-colors').hidden = m !== 'draw';
  $('#panel-track').hidden = m !== 'track';
  if (m === 'track') renderTrack();
  requestAnimationFrame(() => editor.resize());
}

function refreshHistoryButtons(): void {
  $<HTMLButtonElement>('#btn-undo').disabled = !editor.hist.length;
  $<HTMLButtonElement>('#btn-redo').disabled = !editor.fut.length;
}

function refreshCounts(): void {
  if (!current) return;
  const { map, total } = editor.counts();
  $('#total-beads').textContent = fmt(total);
  $('#st-size').textContent = `${current.cols} × ${current.rows} намистин`;
  $('#st-colors').textContent = `${map.size} ${plural(map.size, 'колір', 'кольори', 'кольорів')}`;
  $$('#color-list .color-row').forEach((row) => {
    const c = colorById(Number(row.dataset.id));
    if (!c) return;
    const used = map.get(c.id) ?? 0;
    const u = $('.used', row);
    u.textContent = `${fmt(used)} шт`;
    u.classList.toggle('over', used > c.qty);
  });
  if (editor.mode === 'track') renderTrack();
}

/** Кнопка напряму палички видна, лише коли вибрано паличку. */
function updateStickDir(): void {
  const btn = $('#btn-stick-dir');
  const c = colorById(editor.color);
  btn.hidden = !isBugle(c);
  const v = editor.stickDir === 'v';
  btn.querySelector('use')!.setAttribute('href', v ? '#i-stick-v' : '#i-stick-h');
  const label = `Напрям палички: ${v ? 'вертикально' : 'горизонтально'} (R)`;
  btn.title = label;
  btn.setAttribute('aria-label', label);
}
function toggleStickDir(): void {
  if (!isBugle(colorById(editor.color))) return;
  editor.stickDir = editor.stickDir === 'h' ? 'v' : 'h';
  if (editor.stickDir === 'v' && current?.layout === 'brick') toast('У цегляній кладці палички кладуться лише горизонтально');
  updateStickDir();
  editor.draw();
}
$('#btn-stick-dir').addEventListener('click', toggleStickDir);

function renderColorList(): void {
  const q = $<HTMLInputElement>('#color-search').value.trim().toLowerCase();
  const only = state.settings.onlyStock;
  $('#only-stock').setAttribute('aria-checked', String(only));
  const items = state.palette.filter(
    (p) => (!only || p.stock) && (!q || `${p.brand} ${p.code} ${p.name}`.toLowerCase().includes(q)),
  );
  const list = $('#color-list');
  list.replaceChildren(
    ...items.map((p) =>
      h(
        'button',
        {
          class: 'color-row' + (p.stock ? '' : ' out'),
          'data-id': p.id,
          onclick: () => {
            selectColor(p.id);
            if (editor.tool === 'eraser' || editor.tool === 'picker' || editor.tool === 'hand') setTool('pencil');
          },
        },
        swatch(p),
        h(
          'span',
          { class: 'cr-text' },
          h('b', {}, `${p.brand} ${p.code}`),
          h('span', { class: 'muted ell' }, `${p.name} · ${kindText(p)}`),
          h('span', { class: 'stock' }, h('i', { class: p.stock ? 'dot ok' : 'dot' }), p.stock ? 'в наявності' : 'немає вдома'),
        ),
        h('span', { class: 'cr-num' }, h('b', { class: 'used' }, '0 шт'), h('span', { class: 'muted' }, `з ${fmt(p.qty)}`)),
      ),
    ),
  );
  if (!items.length) list.append(h('p', { class: 'muted empty' }, 'Нічого не знайдено'));
  selectColor(editor.color);
  refreshCounts();
}

// плетіння: по рядах (горизонтально) або по стовпчиках (вертикально)
const axisOf = (sc: Scheme): Axis => sc.progress.axis ?? 'rows';
const lineCount = (sc: Scheme): number => (axisOf(sc) === 'rows' ? sc.rows : sc.cols);
const lineIndex = (sc: Scheme): number => (axisOf(sc) === 'rows' ? sc.progress.row : (sc.progress.col ?? 0));
function doneLines(sc: Scheme): number[] {
  if (axisOf(sc) === 'rows') return sc.progress.done;
  return (sc.progress.doneCols ??= []);
}
function setDoneLines(sc: Scheme, list: number[]): void {
  if (axisOf(sc) === 'rows') sc.progress.done = list;
  else sc.progress.doneCols = list;
}

function setTrackLine(i: number): void {
  if (!current) return;
  const v = Math.max(0, Math.min(lineCount(current) - 1, i));
  if (axisOf(current) === 'rows') current.progress.row = v;
  else current.progress.col = v;
  persist();
  renderTrack();
  editor.draw();
}

function setAxis(axis: Axis): void {
  if (!current) return;
  current.progress.axis = axis;
  persist();
  renderTrack();
  editor.draw();
}

function renderTrack(): void {
  if (!current) return;
  const axis = axisOf(current);
  const byRows = axis === 'rows';
  const total = lineCount(current);
  const idx = lineIndex(current);
  const done = new Set(doneLines(current));
  $('#axis-rows').setAttribute('aria-checked', String(byRows));
  $('#axis-cols').setAttribute('aria-checked', String(!byRows));
  $('#track-done').textContent = `сплетено ${done.size} з ${total}`;
  $('#track-bar').style.width = `${(done.size / total) * 100}%`;
  $('#row-kind').textContent = byRows ? 'Поточний ряд' : 'Поточний стовпчик';
  $('#row-prev').setAttribute('aria-label', byRows ? 'Попередній ряд' : 'Попередній стовпчик');
  $('#row-next').setAttribute('aria-label', byRows ? 'Наступний ряд' : 'Наступний стовпчик');
  $('#row-num').textContent = String(idx + 1);
  const runs = editor.runs(axis, idx);
  const beads = runs.reduce((a, u) => a + (u.id && !u.cont ? u.n : 0), 0);
  $('#row-label').textContent = `${byRows ? 'Зліва направо' : 'Згори донизу'} · ${beads} шт.`;
  $('#row-runs').replaceChildren(
    ...runs.map((u) => {
      const c = colorById(u.id);
      return h(
        'span',
        { class: 'run' + (u.cont ? ' cont' : ''), title: u.cont ? 'Паличка з попереднього ряду — пропустіть' : '' },
        swatch(c, 'xs'),
        h('b', {}, u.cont ? '↳' : `${u.n}×`),
        c ? c.code + (u.stick ? (u.cont ? ' (паличка вже є)' : ' (паличка)') : '') : 'порожньо',
      );
    }),
  );
  const isDone = done.has(idx);
  const mark = $('#row-mark');
  mark.classList.toggle('soft', isDone);
  mark.lastElementChild!.textContent = isDone ? 'Позначено як сплетений' : byRows ? 'Ряд сплетено' : 'Стовпчик сплетено';
  const { map } = editor.counts();
  $('#usage').replaceChildren(
    ...state.palette
      .filter((p) => map.get(p.id))
      .map((p) => {
        const n = map.get(p.id) ?? 0;
        return h(
          'div',
          { class: 'usage-row' },
          swatch(p, 'xs'),
          h('span', { class: 'grow' }, `${p.brand} ${p.code}`),
          h('b', { class: n > p.qty ? 'over' : '' }, fmt(n)),
          h('span', { class: 'muted w64' }, `з ${fmt(p.qty)}`),
        );
      }),
  );
}

$('#row-prev').addEventListener('click', () => current && setTrackLine(lineIndex(current) - 1));
$('#row-next').addEventListener('click', () => current && setTrackLine(lineIndex(current) + 1));
$('#axis-rows').addEventListener('click', () => setAxis('rows'));
$('#axis-cols').addEventListener('click', () => setAxis('cols'));
$('#row-mark').addEventListener('click', () => {
  if (!current) return;
  const idx = lineIndex(current);
  const done = new Set(doneLines(current));
  if (done.has(idx)) done.delete(idx);
  else {
    done.add(idx);
    if (idx < lineCount(current) - 1) {
      if (axisOf(current) === 'rows') current.progress.row = idx + 1;
      else current.progress.col = idx + 1;
    }
  }
  setDoneLines(current, [...done].sort((a, b) => a - b));
  current.updatedAt = Date.now();
  persist();
  renderTrack();
  editor.draw();
});
$('#track-reset').addEventListener('click', async () => {
  const res = await ask('Скинути прогрес?', 'Позначки сплетених рядів і стовпчиків буде знято.', [
    { label: 'Скасувати', value: 'no' },
    { label: 'Скинути', value: 'yes', primary: true },
  ]);
  if (res !== 'yes' || !current) return;
  current.progress = { axis: axisOf(current), row: 0, done: [], col: 0, doneCols: [] };
  persist();
  renderTrack();
  editor.draw();
});

// панель інструментів
$$('.tool').forEach((b) =>
  b.addEventListener('click', () => {
    const t = b.dataset.tool as Tool;
    setTool(editor.tool === 'hand' && t === 'hand' ? 'pencil' : t);
  }),
);

type ToggleKey = 'symV' | 'symH' | 'showGrid';
function toggleBtn(id: string, key: ToggleKey): void {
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
// розмір полотна
const resizeDlg = $<HTMLDialogElement>('#resize-dialog');
const resizeForm = $<HTMLFormElement>('#resize-form');
const ANCHORS: Anchor[] = ['start', 'center', 'end'];
const ANCHOR_Y = { start: 'згори', center: 'по центру', end: 'знизу' } as const;
const ANCHOR_X = { start: 'зліва', center: 'по центру', end: 'справа' } as const;
$('#anchor-grid').replaceChildren(
  ...ANCHORS.flatMap((ay) =>
    ANCHORS.map((ax) =>
      h('label', { class: 'anchor-cell', title: `${ANCHOR_Y[ay]} ${ANCHOR_X[ax]}` },
        h('input', { type: 'radio', name: 'anchor', value: `${ax}|${ay}`, 'aria-label': `${ANCHOR_Y[ay]} ${ANCHOR_X[ax]}`, checked: ax === 'center' && ay === 'center' }),
        h('span', { 'aria-hidden': 'true' })),
    ),
  ),
);

function resizePlan() {
  const f = new FormData(resizeForm);
  const cols = Math.max(3, Math.min(200, parseInt(String(f.get('cols')), 10) || current!.cols));
  const rows = Math.max(3, Math.min(300, parseInt(String(f.get('rows')), 10) || current!.rows));
  const [ax, ay] = String(f.get('anchor') || 'center|center').split('|') as [Anchor, Anchor];
  return { cols, rows, ax, ay };
}

function sidesText(diff: number, a: Anchor, unit: [string, string, string], sides: [string, string]): string {
  if (!diff) return '';
  const n = Math.abs(diff);
  const verb = diff > 0 ? 'додасться' : 'обріжеться';
  const word = plural(n, ...unit);
  if (a === 'center') return `${verb} ${n} ${word} порівну з обох боків`;
  return `${verb} ${n} ${word} ${a === 'start' ? sides[1] : sides[0]}`;
}

function updateResizeNote(): void {
  if (!current) return;
  const { cols, rows, ax, ay } = resizePlan();
  const parts = [
    sidesText(cols - current.cols, ax, ['стовпчик', 'стовпчики', 'стовпчиків'], ['зліва', 'справа']),
    sidesText(rows - current.rows, ay, ['ряд', 'ряди', 'рядів'], ['згори', 'знизу']),
  ].filter(Boolean);
  const lost = cols < current.cols || rows < current.rows;
  $('#resize-note').textContent = parts.length
    ? `Буде ${cols} × ${rows}: ${parts.join('; ')}.${lost ? ' Намистини за межами нового розміру зникнуть.' : ''} Історію скасування буде очищено.`
    : 'Розмір не змінюється.';
}
resizeForm.addEventListener('input', updateResizeNote);
resizeForm.addEventListener('change', updateResizeNote);

$('#btn-resize').addEventListener('click', () => {
  if (!current) return;
  formInput(resizeForm, 'cols').value = String(current.cols);
  formInput(resizeForm, 'rows').value = String(current.rows);
  $('#resize-current').textContent = `Зараз: ${current.cols} × ${current.rows} намистин (${LAYOUTS[current.layout].short.toLowerCase()}).`;
  updateResizeNote();
  resizeDlg.returnValue = '';
  resizeDlg.showModal();
});
resizeDlg.addEventListener('close', () => {
  if (resizeDlg.returnValue !== 'ok' || !current) return;
  const { cols, rows, ax, ay } = resizePlan();
  if (cols === current.cols && rows === current.rows) return;
  editor.resizeGrid(cols, rows, ax, ay);
  $('#scheme-meta').textContent = `${LAYOUTS[current.layout].label} · ${cols}×${rows}`;
  refreshCounts();
  refreshHistoryButtons();
  toast(`Новий розмір: ${cols} × ${rows}`);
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
$<HTMLInputElement>('#scheme-name').addEventListener('change', (e) => {
  if (!current) return;
  const input = e.target as HTMLInputElement;
  current.name = input.value.trim() || 'Без назви';
  input.value = current.name;
  current.updatedAt = Date.now();
  document.title = `${current.name} — Gerdan`;
  persist();
});
$<HTMLInputElement>('#zoom-range').addEventListener('input', (e) => editor.setZoom(Number((e.target as HTMLInputElement).value)));
$('#zoom-in').addEventListener('click', () => editor.setZoom(editor.zoom * 1.25));
$('#zoom-out').addEventListener('click', () => editor.setZoom(editor.zoom / 1.25));
$('#zoom-fit').addEventListener('click', () => editor.fit());
$('#btn-export-one').addEventListener('click', () => current && downloadJson([current], current.name));
$('#btn-pdf').addEventListener('click', printScheme);

// клавіатура
const KEYS: Record<string, Tool> = { b: 'pencil', g: 'fill', i: 'picker', e: 'eraser', h: 'hand', m: 'select' };
window.addEventListener('keydown', (e) => {
  if ($('#screen-editor').hidden || $<HTMLDialogElement>('#dialog').open || !current) return;
  if ((e.target as Element).closest('input, textarea, select')) return;
  // літери беремо з фізичної клавіші, щоб скорочення працювали й в українській розкладці
  const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) editor.redo();
    else editor.undo();
  } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
    e.preventDefault();
    editor.redo();
  } else if ((e.ctrlKey || e.metaKey) && editor.mode === 'draw' && ['c', 'x', 'v', 'a'].includes(k)) {
    const done = k === 'c' ? copySelection() : k === 'x' ? editor.cut() : k === 'v' ? pasteClipboard() : (setTool('select'), editor.selectAll(), true);
    if (done) e.preventDefault();
  } else if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  } else if (KEYS[k] && editor.mode === 'draw') setTool(KEYS[k]);
  else if (k === ' ' && !editor.spaceHeld) {
    e.preventDefault();
    editor.spaceHeld = true;
    editor.updateCursor();
  } else if (k === 'r' && editor.mode === 'draw') toggleStickDir();
  else if (editor.tool === 'select' && (k === 'delete' || k === 'backspace')) {
    if (editor.deleteSelection()) e.preventDefault();
  } else if (editor.tool === 'select' && k === 'escape') {
    if (editor.isFloating) editor.cancelFloat();
    else editor.dropSelection();
  } else if (editor.tool === 'select' && k === 'enter') editor.commitFloat();
  else if (k === '+' || k === '=') editor.setZoom(editor.zoom * 1.25);
  else if (k === '-') editor.setZoom(editor.zoom / 1.25);
  else if (k === '0') editor.fit();
  else if (editor.mode === 'track' && ['arrowdown', 'arrowup', 'arrowleft', 'arrowright'].includes(k)) {
    e.preventDefault();
    const fwd = axisOf(current) === 'rows' ? 'arrowdown' : 'arrowright';
    const back = axisOf(current) === 'rows' ? 'arrowup' : 'arrowleft';
    if (k === fwd) setTrackLine(lineIndex(current) + 1);
    else if (k === back) setTrackLine(lineIndex(current) - 1);
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    editor.spaceHeld = false;
    editor.updateCursor();
  }
});

// ---------- друк / PDF ----------
function printScheme(): void {
  if (!current) return;
  const img = editor.renderImage(18);
  const { map, total } = editor.counts();
  $('#print-area').replaceChildren(
    h(
      'div',
      { class: 'print-head' },
      h('img', { src: `${import.meta.env.BASE_URL}icons/icon-192.png`, alt: '', width: 40, height: 40 }),
      h('div', {}, h('h1', {}, current.name), h('p', {}, `${LAYOUTS[current.layout].label} · ${current.cols}×${current.rows} · ${fmt(total)} шт. бісеру`)),
    ),
    h('img', { class: 'print-img', src: img.toDataURL('image/png'), alt: `Схема «${current.name}»` }),
    h(
      'table',
      { class: 'legend' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Виробник і код'), h('th', {}, 'Назва'), h('th', {}, 'Покриття'), h('th', {}, 'Кількість'))),
      h(
        'tbody',
        {},
        ...state.palette
          .filter((p) => map.get(p.id))
          .map((p) =>
            h(
              'tr',
              {},
              h('td', {}, h('span', { class: 'sw xs', style: `background:${p.hex}` })),
              h('td', {}, `${p.brand} ${p.code}`),
              h('td', {}, p.name),
              h('td', {}, kindText(p)),
              h('td', {}, fmt(map.get(p.id) ?? 0)),
            ),
          ),
      ),
    ),
  );
  toast('У вікні друку оберіть «Зберегти як PDF»');
  setTimeout(() => window.print(), 150);
}

// ---------- моя палітра ----------
type FinishFilter = Finish | 'all';
let finishFilter: FinishFilter = 'all';
let groupFilter: ColorGroup | 'all' = 'all';
let shapeFilter: 'all' | 'bead' | 'bugle' = 'all';
let brandFilter = 'all';
let paletteView: 'mine' | 'catalog' = 'mine';
let editingId: number | null = null;
const addForm = $<HTMLFormElement>('#add-color');
const addField = (name: string) => addForm.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;

function matchesFilters(c: { brand: string; code: string; name: string; finish: Finish; group?: ColorGroup; shape?: BeadColor['shape'] }): boolean {
  const q = $<HTMLInputElement>('#palette-search').value.trim().toLowerCase();
  return (
    (finishFilter === 'all' || c.finish === finishFilter) &&
    (shapeFilter === 'all' || (c.shape ?? 'bead') === shapeFilter) &&
    (groupFilter === 'all' || c.group === groupFilter) &&
    (brandFilter === 'all' || c.brand === brandFilter) &&
    (!q || `${c.brand} ${c.code} ${c.name}`.toLowerCase().includes(q))
  );
}

function fillSelect(sel: HTMLSelectElement, options: [string, string][], value: string): void {
  sel.replaceChildren(...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
}

function renderPalette(): void {
  const only = !!state.settings.paletteOnlyStock;
  const isCatalog = paletteView === 'catalog';
  $('#pv-mine').setAttribute('aria-selected', String(!isCatalog));
  $('#pv-catalog').setAttribute('aria-selected', String(isCatalog));
  $('#pv-catalog').textContent = catalog().length ? `Каталог · ${catalog().length}` : 'Каталог';
  $('#palette-only-stock').hidden = isCatalog;
  $('#palette-only-stock').setAttribute('aria-checked', String(only));
  $('#palette-count').textContent = `${state.palette.filter((p) => p.stock).length} в наявності · ${state.palette.length} усього`;

  $('#finish-filter').replaceChildren(
    ...([['all', 'Усі покриття'], ...Object.entries(FINISH_FILTERS)] as [FinishFilter, string][]).map(([k, l]) =>
      h('button', { class: 'pill' + (finishFilter === k ? ' on' : ''), 'aria-pressed': String(finishFilter === k), onclick: () => { finishFilter = k; renderPalette(); } }, l),
    ),
  );
  fillSelect($<HTMLSelectElement>('#group-filter'), [['all', 'Усі кольори'], ...(Object.entries(COLOR_GROUPS) as [string, string][])], groupFilter);
  fillSelect($<HTMLSelectElement>('#shape-filter'), [['all', 'Усі форми'], ['bead', 'Бісеринки'], ['bugle', 'Палички (стеклярус)']], shapeFilter);
  const brands = [...new Set([...catalog().map((c) => c.brand), ...state.palette.map((p) => p.brand)])].sort();
  fillSelect($<HTMLSelectElement>('#brand-filter'), [['all', 'Усі виробники'], ...brands.map((b): [string, string] => [b, b])], brandFilter);

  if (isCatalog) {
    renderCatalogGrid();
    updateAddSwatch();
    return;
  }

  const used = new Map<number, number>();
  state.schemes.forEach((s) => s.cells.forEach((v) => v && used.set(v, (used.get(v) ?? 0) + 1)));
  const items = state.palette.filter((p) => (!only || p.stock) && matchesFilters(p));
  const upd = (p: BeadColor, patch: Partial<BeadColor>) => {
    Object.assign(p, patch);
    persist();
    renderPalette();
  };
  $('#palette-grid').replaceChildren(
    ...items.map((p) =>
      h(
        'div',
        { class: 'card pal-card' + (p.stock ? '' : ' out') },
        h(
          'div',
          { class: 'pal-top' },
          swatch(p, 'sw-xl'),
          h(
            'div',
            { class: 'grow' },
            h('b', {}, `${p.brand} ${p.code}`),
            h('div', { class: 'muted' }, `${p.name} · ${kindText(p)}`),
            used.get(p.id) ? h('div', { class: 'muted' }, `у схемах: ${fmt(used.get(p.id) ?? 0)}`) : null,
          ),
          h('button', { class: 'ib sm', 'aria-label': `Редагувати ${p.code}`, title: 'Редагувати', onclick: () => startEdit(p) }, icon('pencil')),
        ),
        h(
          'div',
          { class: 'pal-bottom' },
          h(
            'div',
            { class: 'stepper' },
            h('button', { class: 'ib', 'aria-label': 'Менше на 50', onclick: () => upd(p, { qty: Math.max(0, p.qty - 50) }) }, icon('minus')),
            h('input', {
              class: 'qty', type: 'number', min: 0, value: p.qty, 'aria-label': `Кількість ${p.code}`,
              onchange: (e: Event) => upd(p, { qty: Math.max(0, parseInt((e.target as HTMLInputElement).value, 10) || 0) }),
            }),
            h('button', { class: 'ib', 'aria-label': 'Більше на 50', onclick: () => upd(p, { qty: p.qty + 50 }) }, icon('plus')),
          ),
          h('button', { class: 'stock-btn' + (p.stock ? ' on' : ''), 'aria-pressed': String(p.stock), onclick: () => upd(p, { stock: !p.stock }) }, p.stock ? 'В наявності' : 'Немає'),
        ),
      ),
    ),
  );
  if (!items.length) $('#palette-grid').append(h('p', { class: 'muted empty' }, 'Нічого не знайдено. Перегляньте каталог, щоб додати бісер.'));
  updateAddSwatch();
}

function renderCatalogGrid(): void {
  const mine = new Set(state.palette.map(colorKey));
  const items = catalog().filter(matchesFilters);
  $('#palette-grid').replaceChildren(
    ...items.map((c) => {
      const has = mine.has(c.key);
      return h(
        'div',
        { class: 'card pal-card cat-card' },
        h(
          'div',
          { class: 'pal-top' },
          swatch(c, 'sw-xl'),
          h(
            'div',
            { class: 'grow' },
            h('b', {}, `${c.brand} ${c.code}`),
            h('div', { class: 'muted' }, c.name),
            h('div', { class: 'muted' }, `${kindText(c)}${c.group ? ' · ' + COLOR_GROUPS[c.group].toLowerCase() : ''}`),
          ),
        ),
        has
          ? h('span', { class: 'in-palette' }, icon('check'), 'У моїй палітрі')
          : h('button', { class: 'pill add-btn', onclick: () => addFromCatalog(c) }, icon('plus'), 'Додати в палітру'),
      );
    }),
  );
  if (!catalog().length) $('#palette-grid').append(h('p', { class: 'muted empty' }, 'Каталог завантажується…'));
  else if (!items.length) $('#palette-grid').append(h('p', { class: 'muted empty' }, 'Нічого не знайдено'));
}

function addFromCatalog(c: CatalogEntry): void {
  const id = Math.max(0, ...state.palette.map((p) => p.id)) + 1;
  state.palette.push({ id, brand: c.brand, code: c.code, name: c.name, finish: c.finish, hex: c.hex, hexCore: c.hexCore, group: c.group, shape: c.shape, length: c.length, qty: 0, stock: true });
  persist(true);
  renderPalette();
  toast(`${c.brand} ${c.code} додано. Вкажіть кількість у «Моїх кольорах».`);
}

$('#pv-mine').addEventListener('click', () => { paletteView = 'mine'; renderPalette(); });
$('#pv-catalog').addEventListener('click', () => { paletteView = 'catalog'; renderPalette(); });
$('#palette-search').addEventListener('input', renderPalette);
$<HTMLSelectElement>('#group-filter').addEventListener('change', (e) => { groupFilter = (e.target as HTMLSelectElement).value as ColorGroup | 'all'; renderPalette(); });
$<HTMLSelectElement>('#shape-filter').addEventListener('change', (e) => { shapeFilter = (e.target as HTMLSelectElement).value as typeof shapeFilter; renderPalette(); });
$<HTMLSelectElement>('#brand-filter').addEventListener('change', (e) => { brandFilter = (e.target as HTMLSelectElement).value; renderPalette(); });
$('#palette-only-stock').addEventListener('click', () => {
  state.settings.paletteOnlyStock = !state.settings.paletteOnlyStock;
  persist();
  renderPalette();
});
$('#palette-back').addEventListener('click', () => (location.hash = lastScreen));

function updateAddSwatch(): void {
  const finish = addField('finish').value as Finish;
  const lined = finish === 'silver_lined';
  const bugle = addField('shape').value === 'bugle';
  $('#core-field').hidden = !lined;
  $('#length-field').hidden = !bugle;
  $('#add-swatch').classList.toggle('stick', bugle);
  $('#add-swatch').style.background = swatchCss({ hex: addField('hex').value, finish, hexCore: lined ? addField('hexCore').value : undefined });
}
addForm.addEventListener('input', updateAddSwatch);

function startEdit(p: BeadColor): void {
  editingId = p.id;
  addField('hex').value = p.hex;
  addField('brand').value = p.brand;
  addField('code').value = p.code;
  addField('name').value = p.name;
  addField('finish').value = p.finish;
  addField('hexCore').value = p.hexCore ?? '#ffffff';
  addField('shape').value = p.shape ?? 'bead';
  addField('length').value = String(stickLen(p));
  addField('qty').value = String(p.qty);
  $('#catalog-hint').textContent = '';
  $('#add-title').textContent = `Редагування ${p.brand} ${p.code}`;
  $('#add-submit').lastElementChild!.textContent = 'Зберегти зміни';
  $('#add-cancel').hidden = false;
  updateAddSwatch();
  addForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function stopEdit(): void {
  editingId = null;
  addForm.reset();
  $('#catalog-hint').textContent = '';
  $('#add-title').textContent = 'Новий колір';
  $('#add-submit').lastElementChild!.textContent = 'Додати до палітри';
  $('#add-cancel').hidden = true;
  updateAddSwatch();
}
$('#add-cancel').addEventListener('click', stopEdit);

// Автопідстановка за виробником і кодом: спершу власна палітра, потім базовий каталог.
loadCatalog().then(() => {
  if (!$('#screen-palette').hidden) renderPalette();
});

/** Форма й довжина, вибрані у формі нового кольору. */
function formShape(): Pick<BeadColor, 'shape' | 'length'> {
  return addField('shape').value === 'bugle' ? { shape: 'bugle', length: Number(addField('length').value) } : {};
}

function lookupColor(brand: string, code: string): Omit<CatalogEntry, 'key'> | undefined {
  const { shape, length } = formShape();
  const key = colorKey({ brand, code, shape, length });
  return state.palette.find((p) => colorKey(p) === key) ?? findInCatalog(brand, code, shape, length);
}

function tryAutofill(): void {
  if (editingId) return;
  const hint = $('#catalog-hint');
  const code = addField('code').value;
  const found = lookupColor(addField('brand').value, code);
  if (!found) {
    hint.textContent = code.trim() ? 'Коду немає в каталозі — задайте колір вручну або з фото.' : '';
    return;
  }
  addField('name').value = found.name;
  addField('finish').value = found.finish;
  addField('hex').value = found.hex.toLowerCase();
  addField('hexCore').value = (found.hexCore ?? '#ffffff').toLowerCase();
  hint.textContent = `Знайдено в каталозі: ${found.name}. Колір приблизний — за потреби уточніть.`;
  updateAddSwatch();
}
addField('code').addEventListener('input', tryAutofill);
addField('brand').addEventListener('change', tryAutofill);
addField('shape').addEventListener('change', tryAutofill);
addField('length').addEventListener('change', tryAutofill);

addForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const finish = addField('finish').value as Finish;
  const brand = addField('brand').value.trim();
  const code = addField('code').value.trim();
  const data = {
    brand,
    code,
    name: addField('name').value.trim() || 'Без назви',
    finish,
    hex: addField('hex').value,
    hexCore: finish === 'silver_lined' ? addField('hexCore').value : undefined,
    shape: addField('shape').value === 'bugle' ? ('bugle' as const) : undefined,
    length: addField('shape').value === 'bugle' ? Number(addField('length').value) : undefined,
    group: findInCatalog(brand, code, formShape().shape, formShape().length)?.group ?? findInCatalog(brand, code)?.group,
    qty: Math.max(0, parseInt(addField('qty').value, 10) || 0),
  };
  if (!data.brand || !data.code) return toast('Вкажіть виробника і код');
  if (editingId) {
    const target = colorById(editingId);
    if (target) Object.assign(target, data);
    toast(`Колір ${data.code} оновлено`);
    stopEdit();
  } else {
    if (state.palette.some((p) => colorKey(p) === colorKey(data))) return toast('Такий колір уже є в палітрі');
    const id = Math.max(0, ...state.palette.map((p) => p.id)) + 1;
    state.palette.push({ id, ...data, stock: true });
    editor.color = id;
    toast(`Додано ${data.brand} ${data.code} — його обрано для малювання`);
    addField('code').value = '';
    addField('name').value = '';
    $('#catalog-hint').textContent = '';
  }
  clearBeadCache();
  persist(true);
  renderPalette();
});

// колір із фото: середній колір невеликої ділянки під пальцем
$('#btn-camera').addEventListener('click', () => $('#camera-file').click());
$<HTMLInputElement>('#camera-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const bmp = await createImageBitmap(file);
  const cv = $<HTMLCanvasElement>('#photo-canvas');
  const scale = Math.min(1, 280 / bmp.width);
  cv.width = Math.round(bmp.width * scale);
  cv.height = Math.round(bmp.height * scale);
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
  $('#photo-picker').hidden = false;
});
$<HTMLCanvasElement>('#photo-canvas').addEventListener('pointerdown', (e) => {
  const cv = e.currentTarget as HTMLCanvasElement;
  const rect = cv.getBoundingClientRect();
  const x = Math.round(((e.clientX - rect.left) / rect.width) * cv.width);
  const y = Math.round(((e.clientY - rect.top) / rect.height) * cv.height);
  const d = cv.getContext('2d')!.getImageData(Math.max(0, x - 3), Math.max(0, y - 3), 7, 7).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
    n++;
  }
  const hex = '#' + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
  addField('hex').value = hex;
  updateAddSwatch();
  toast(`Колір ${hex} узято з фото`);
});

// ---------- Google Диск ----------
const drive = new DriveSync({
  getLocal: () => {
    flushPersist();
    return docFromState(state);
  },
  localVersion: () => localVersion,
  apply: applySynced,
  onStatus: renderDrive,
});

/** Приймає злиті дані з Диска й оновлює відкритий екран. */
function applySynced(doc: SyncDoc): void {
  const open = current;
  let reopen: Scheme | null = null;
  state.palette = doc.palette;
  state.sync = { deleted: doc.deleted, paletteDeleted: doc.paletteDeleted, paletteUpdatedAt: doc.paletteUpdatedAt };
  state.schemes = doc.schemes.map((sc) => {
    if (open && sc.id === open.id) {
      if (sc.updatedAt === open.updatedAt) return open; // не змінилася — лишаємо той самий об'єкт
      reopen = sc;
    }
    return sc;
  });
  saveState(state);
  resetTracker(state);

  const onEditor = !$('#screen-editor').hidden;
  if (onEditor && open) {
    if (!state.schemes.some((sc) => sc.id === open.id)) {
      current = null;
      toast('Цю схему видалено на іншому пристрої');
      location.hash = '#/';
      return;
    }
    const mode = editor.mode;
    if (reopen) {
      current = null;
      openEditor(reopen);
      setMode(mode);
      toast('Схему оновлено з Google Диска');
    } else {
      editor.setPalette(state.palette);
      renderColorList();
      refreshCounts();
    }
  } else if (!$('#screen-gallery').hidden) renderGallery();
  else if (!$('#screen-palette').hidden) renderPalette();
}

const timeOf = (t?: number) => (t ? new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : '');
const INVITE_KEY = 'gerdan:invite-hidden';

/** Короткий підпис для індикатора в редакторі. */
function driveLabel(s: DriveStatus): string {
  switch (s) {
    case 'off': return 'Google Диск';
    case 'connecting': return 'Вхід…';
    case 'syncing': return 'Синхронізація…';
    case 'synced': return `Диск · ${timeOf(drive.account?.lastSync)}`;
    case 'needs-auth': return 'Увійти знову';
    case 'offline': return 'Диск · офлайн';
    case 'error': return 'Диск · помилка';
  }
}

/** Докладний стан для меню акаунта. */
function driveStatusText(s: DriveStatus): string {
  switch (s) {
    case 'off': return '';
    case 'connecting': return 'Вхід…';
    case 'syncing': return 'Синхронізація…';
    case 'synced': return `Синхронізовано о ${timeOf(drive.account?.lastSync)}`;
    case 'needs-auth': return 'Сеанс Google завершився. Увійдіть знову, щоб продовжити синхронізацію. Зміни поки зберігаються в цьому браузері.';
    case 'offline': return 'Немає інтернету. Синхронізація продовжиться, щойно з\'явиться мережа.';
    case 'error': return 'Не вдалося синхронізувати. Спробуйте ще раз.';
  }
}

const driveIcon = (s: DriveStatus) => (s === 'error' || s === 'offline' || s === 'needs-auth' ? 'i-cloud-off' : s === 'syncing' || s === 'connecting' ? 'i-sync' : 'i-cloud-done');

function fillAvatar(el: HTMLElement): void {
  const acc = drive.account;
  const letter = (acc?.name || acc?.email || 'G').trim().charAt(0).toUpperCase();
  el.textContent = letter;
  if (!acc?.photo) return;
  const img = document.createElement('img');
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.src = acc.photo;
  img.onload = () => el.replaceChildren(img);
}

function renderDrive(s: DriveStatus = drive.status): void {
  const signedIn = drive.connected;
  const acc = drive.account;

  // індикатор у редакторі
  for (const el of $$('[data-drive]')) {
    el.dataset.state = s;
    el.querySelector('use')!.setAttribute('href', '#' + driveIcon(s));
    el.querySelector('span')!.textContent = driveLabel(s);
    el.title = s === 'needs-auth' ? 'Сеанс Google завершився — натисніть, щоб увійти знову' : 'Синхронізація з Google Диском';
  }
  $('#drive-state').hidden = !signedIn;

  // кнопка входу / акаунт у галереї
  $$('.topbar [data-signin]').forEach((b) => (b.hidden = signedIn));
  const chip = $('#account-chip');
  chip.hidden = !signedIn;
  chip.dataset.state = s;
  chip.querySelector('.sync-badge use')!.setAttribute('href', '#' + driveIcon(s));
  if (signedIn) {
    const name = acc?.name || acc?.email || 'Акаунт Google';
    chip.title = `${name}${acc?.email && acc.name ? ` (${acc.email})` : ''} · ${driveStatusText(s)}`;
    chip.setAttribute('aria-label', `Акаунт Google: ${name}`);
    $$('.avatar').forEach(fillAvatar);
    $$('.account-name').forEach((e) => (e.textContent = name));
    $('#acc-email').textContent = acc?.name ? (acc.email ?? '') : '';
  }
  const status = $('#acc-status');
  status.textContent = driveStatusText(s);
  status.dataset.state = s;
  $('#acc-reauth').hidden = s !== 'needs-auth';
  $('#acc-sync').hidden = s === 'needs-auth';

  $('#signin-invite').hidden = signedIn || localStorage.getItem(INVITE_KEY) === '1';
  $('#storage-note').textContent = signedIn
    ? 'Схеми й палітра синхронізуються з вашим Google Диском.'
    : 'Схеми зберігаються в цьому браузері.';
}

async function connectDrive(): Promise<void> {
  try {
    await drive.connect();
    const who = drive.account?.name || drive.account?.email;
    toast(who ? `Ви увійшли як ${who}` : 'Ви увійшли через Google');
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Не вдалося увійти через Google');
  }
}

async function signIn(): Promise<void> {
  if (!driveConfigured) {
    await ask(
      'Вхід через Google ще не налаштовано',
      'Для входу потрібен Google OAuth Client ID. Його задають змінною VITE_GOOGLE_CLIENT_ID під час збирання застосунку (див. README, розділ «Google Диск»).',
      [{ label: 'Зрозуміло', value: 'ok', primary: true }],
    );
    return;
  }
  return connectDrive();
}
$$('[data-signin]').forEach((b) => b.addEventListener('click', () => void signIn()));
$('#invite-close').addEventListener('click', () => {
  localStorage.setItem(INVITE_KEY, '1');
  renderDrive();
});

// меню акаунта (popover): відкривається з плашки акаунта або з індикатора в редакторі
const accountMenu = $('#account-menu');
const accountChip = $('#account-chip');
let menuAnchor: HTMLElement = accountChip;
function openAccountMenu(anchor: HTMLElement): void {
  menuAnchor = anchor;
  renderDrive();
  const r = anchor.getBoundingClientRect();
  accountMenu.style.top = `${Math.round(r.bottom + 8)}px`;
  accountMenu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
  accountMenu.showPopover();
}
let menuClosedAt = 0;
accountChip.addEventListener('click', () => {
  // натискання на плашку при відкритому меню спершу закриває його як «клік поза меню» — тоді не відкриваємо знову
  if (accountMenu.matches(':popover-open')) return accountMenu.hidePopover();
  if (Date.now() - menuClosedAt < 400) return;
  openAccountMenu(accountChip);
});
accountMenu.addEventListener('toggle', () => {
  const open = accountMenu.matches(':popover-open');
  menuAnchor.setAttribute('aria-expanded', String(open));
  if (open) ($('#acc-reauth').hidden ? $('#acc-sync') : $('#acc-reauth')).focus();
});
// toggle приходить асинхронно, а beforetoggle — одразу, ще до click по плашці
accountMenu.addEventListener('beforetoggle', (e) => {
  if ((e as ToggleEvent).newState === 'closed') menuClosedAt = Date.now();
});
$('#drive-state').addEventListener('click', (e) => {
  if (drive.status === 'needs-auth') void connectDrive();
  else openAccountMenu(e.currentTarget as HTMLElement);
});
$('#acc-sync').addEventListener('click', () => {
  accountMenu.hidePopover();
  void drive.sync();
});
$('#acc-reauth').addEventListener('click', () => {
  accountMenu.hidePopover();
  void connectDrive();
});
$('#acc-signout').addEventListener('click', async () => {
  accountMenu.hidePopover();
  await drive.disconnect();
  toast('Ви вийшли з Google. Схеми лишилися в цьому браузері');
});

// коли повертаємося у вкладку або з'являється мережа — підтягуємо зміни з інших пристроїв
let lastAutoSync = 0;
function autoSync(): void {
  if (!drive.connected || document.hidden || Date.now() - lastAutoSync < 15000) return;
  lastAutoSync = Date.now();
  void drive.sync();
}
document.addEventListener('visibilitychange', autoSync);
window.addEventListener('online', autoSync);
window.setInterval(autoSync, 120000);

// ---------- старт ----------
window.addEventListener('beforeunload', () => saveNow());
route();
renderDrive();
autoSync();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
}
