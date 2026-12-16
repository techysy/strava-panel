/* 前端模块可执行性自检（零依赖，不参与打包）
 * 用法：node scripts/ui-selftest.mjs
 *
 * 背景：v2.6.1 曾把 trackmap.js 的 state() 函数误删、但 return 里仍引用，
 * 导致整个模块在解析期抛 ReferenceError —— TrackMap 从未定义，所有地图全挂。
 * 这类错误 node --check（只查语法）抓不到，CI 也只做语法检查就放行发版。
 * 本脚本用最小 Leaflet/DOM 桩真实执行各模块，确保「加载即成功」。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let pass = 0, fail = 0;
const ok = (c, msg, extra) => {
  if (c) { pass++; console.log('  PASS ' + msg); }
  else { fail++; console.log('  FAIL ' + msg + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
};

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

// ---- 最小 Leaflet + DOM 桩：只够让 IIFE 完成定义与导出 ----
function makeStub() {
  const chain = () => { const o = new Proxy(function () {}, { get: (t, k) => k === 'then' ? undefined : chain(), apply: () => chain() }); return o; };
  const L = {
    map: () => ({ remove(){}, invalidateSize(){}, setView(){}, fitBounds(){}, zoomIn(){}, zoomOut(){}, getCenter: () => ({ lat: 0, lng: 0 }), getZoom: () => 5, getContainer: () => stubEl(), addLayer(){}, on(){}, _container: stubEl() }),
    tileLayer: () => ({ addTo(){}, remove(){} }),
    polyline: () => ({ addTo(){}, remove(){} }),
    marker: () => ({ addTo(){}, remove(){}, bindTooltip(){}, on(){}, getLatLng: () => ({ lat: 0, lng: 0 }) }),
    divIcon: o => o, latLngBounds: () => ({ pad: () => ({}) }),
    control: o => ({ options: {}, onAdd: null, addTo(){}, ...(o || {}) }),
    DomUtil: { create: () => stubEl() },
    DomEvent: { disableClickPropagation(){}, disableScrollPropagation(){} },
  };
  function stubEl() {
    return {
      id: 'stub', style: {}, classList: { add(){}, remove(){}, toggle(){} },
      querySelector: () => stubEl(), querySelectorAll: () => [], appendChild(){}, remove(){},
      addEventListener(){}, insertAdjacentElement(){}, innerHTML: '', textContent: '',
    };
  }
  const document = { getElementById: () => null, createElement: () => stubEl(), querySelector: () => null, body: stubEl(), scripts: [] };
  const localStorage = { getItem: () => null, setItem(){} };
  return { L, document, localStorage, window: { addEventListener(){} } };
}

const MODULES = [
  ['../www/trackmap.js', 'TrackMap', ['show', 'clear', 'available', 'setTile', 'toggleFullscreen', 'rerenderFullscreen', 'state', 'drawOn', 'redrawTracks']],
  ['../www/fit.js', 'FIT', ['parse', 'summarize', 'cropRange', 'trackPointsIndexed', 'split', 'splitAt', 'gapIndices', 'combine', 'toGpx', 'toTcx', 'elevationInfo', 'edgeElevations', 'kmRangeForTsIndices', 'manualCalibrateElevation']],
  ['../www/gpx.js', 'GPX', ['parse', 'sample', 'profile', 'etaMinutes', 'edgeElevations', 'manualCalibrateElevation']],
  ['../www/fit-ui.js', 'FitUI', ['init', 'toggleCrop', 'toggleSplit', 'cropApply', 'cropApplyAll', 'cropReset', 'splitSuggest', 'splitClearCuts', 'splitGo', 'runSplit', 'undo', 'canUndo', 'openManualEle', 'runManualEle', 'listOpenedFiles', 'getStickerPayload', 'sendToSticker']],
  ['../www/sticker.js', 'Sticker', ['parseFitTrack', 'parseGpxTrack', 'parseDbActivity', 'computeStats', 'elevationInfo', 'edgeElevations', 'kmRangeForIndices', 'indexAtSegKm', 'manualCalibrateElevation', 'restoreElevation', 'formatMetric', 'resolveMetricList', 'normalizeHexColor', 'resolveRouteColor', 'colorLuminance', 'calcPhotoOutputSpec', 'clampRenderScale', 'fitStageFrameSize', 'calcPhotoStickerBox', 'measureCanvasVisualCenter', 'snapDragCenter', 'renderCanvas', 'PRESETS', 'BRAND_STYLES', 'FONTS', 'COLORS']],
  ['../www/sticker-ui.js', 'StickerUI', ['init', 'addFiles', 'importBuffer', 'openStagedPicker', 'closeStagedPicker', 'importFromFitStaged', 'importAllFromFitStaged', 'importFromTripGpx', 'refreshStagedBadge', 'openDbPicker', 'importDbActivity', 'onSliderInput', 'resetCrop', 'openManualEle', 'restoreElevation', 'setEleOverride', 'clearEleOverrides', 'setExtraField', 'resolveLocationNow', 'setPreset', 'setBrand', 'setFont', 'setColor', 'setCustomColor', 'activateCustomColor', 'onCustomHexInput', 'commitCustomHex', 'setEditTarget', 'setTransform', 'resetTransform', 'setPhotoAspect', 'setInspectorTab', 'togglePicker', 'toggleWidePreview', 'toggleStageFullscreen', 'toggleMetricsCollapse', 'toggleCp', 'addCpAt', 'renameCp', 'startRenameCp', 'commitRenameCp', 'cancelRenameCp', 'removeCp', 'setCpCursorIdx', 'onCpSliderInput', 'setCpKm', 'exportPng', 'exportComposedPhoto', 'copyComposedPhoto', 'copyPng', 'ensureVisible']],
  ['../www/model-catalog.js', 'ModelCatalog', ['vendorOf', 'displayName', 'groupLabel', 'subText', 'iconHtml', 'groupBy', 'contextText', 'logoUrl', 'providerHint']],
];

console.log('\n[1] 模块加载（解析期不得抛错）');
for (const [file, name, methods] of MODULES) {
  const stub = makeStub();
  let err = null, exported = null;
  try {
    // 以脚本方式在桩环境里执行（与浏览器 <script> 语义一致：顶层 const 进入全局词法作用域）
    const fn = new Function('L', 'document', 'localStorage', 'window',
      read(file).replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;');
    exported = fn(stub.L, stub.document, stub.localStorage, stub.window);
  } catch (e) { err = e.name + ': ' + e.message; }
  ok(!err, `${name} 可执行且导出成功`, err || undefined);
  if (exported) {
    const missing = methods.filter(m => exported[m] === undefined);
    ok(!missing.length, `${name} 导出 API 完整（${methods.length} 项）`, missing);
  }
}

console.log('\n[2] 模块间符号闭合（UI 引用的 TrackMap API 必须存在）');
{
  const stub = makeStub();
  const load = (f, name) => new Function('L', 'document', 'localStorage', 'window',
    read(f).replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')(stub.L, stub.document, stub.localStorage, stub.window);
  const TrackMap = load('../www/trackmap.js', 'TrackMap');
  const uiSrc = read('../www/fit-ui.js');
  const used = [...new Set([...uiSrc.matchAll(/TrackMap\.(\w+)\s*\(/g)].map(m => m[1]))];
  ok(used.length > 0, `fit-ui 调用 TrackMap（${used.join(', ')}）`);
  const undef = used.filter(m => typeof TrackMap[m] !== 'function');
  ok(!undef.length, 'fit-ui 用到的 TrackMap 方法全部存在', undef);
}

console.log('\n[3] 裁剪工具条里程单位（曾显示 9070.0 km / 实际 4.19 km）');
{
  const uiSrc = read('../www/fit-ui.js');
  // 抓 cropKm 实现并执行：输入已知两点（赤道上经度差 0.01° ≈ 1.1119 km）应得 ~1.11，不是 ~1111
  const m = uiSrc.match(/function cropKm\(i0, i1\) \{[\s\S]*?\n  \}/);
  ok(!!m, '找到 cropKm 实现');
  if (m) {
    const distM = uiSrc.match(/function TrackMapDist\(a, b\) \{[\s\S]*?\n  \}/)[0];
    const fn = new Function(distM + '\n' + m[0] + '\nlet crop={pts:[{lat:0,lon:0,idx:0},{lat:0,lon:0.01,idx:1}]}; return cropKm(0,1);');
    const km = fn();
    ok(km > 1.0 && km < 1.25, 'cropKm 返回千米（赤道 0.01° ≈ 1.11 km）', km);
    ok(km < 100, 'cropKm 无 1000 倍单位错误', km);
  }
}

console.log('\n[3.5] 大断点轨迹拆段（避免地图跨断点连成直线）');
{
  const uiSrc = read('../www/fit-ui.js');
  const m = uiSrc.match(/function splitTrackByGap\(pts, gapSec = 60\) \{[\s\S]*?\n  \}/);
  ok(!!m, '找到 splitTrackByGap 实现');
  if (m) {
    const fn = new Function(m[0] + '\nreturn splitTrackByGap;');
    const splitTrackByGap = fn();
    const pts = [
      { lat: 30, lon: 120, ts: 1000 },
      { lat: 30.001, lon: 120, ts: 1001 },
      { lat: 30.05, lon: 120.05, ts: 2000 },
      { lat: 30.051, lon: 120.05, ts: 2001 },
    ];
    const segs = splitTrackByGap(pts, 60);
    ok(segs.length === 2 && segs[0].length === 2 && segs[1].length === 2, '60s 以上大断点拆分为 2 条同色子段', segs.map(s => s.length));
  }
}

console.log('\n[4] index.html 脚本顺序与引用');
{
  const html = read('../www/index.html');
  const order = [...html.matchAll(/<script src="\/static\/([\w.-]+\.js)/g)].map(m => m[1]);
  ok(order[0] === 'leaflet.js', 'leaflet 最先加载', order);
  ok(order.indexOf('trackmap.js') > order.indexOf('leaflet.js'), 'trackmap 在 leaflet 之后', order);
  // 内联脚本里的 TrackMap / FIT / GPX / FitUI / Sticker 引用都必须有对应外部脚本
  const need = ['trackmap.js', 'fit.js', 'fit-ui.js', 'gpx.js', 'sticker.js', 'sticker-ui.js'];
  const missing = need.filter(n => !order.includes(n));
  ok(!missing.length, '六个工具模块均已引入', missing);
  // 手动海拔校准 DOM、入口与中英文 i18n 键检查
  ok(html.includes('id="manualEleMask"') && html.includes('function openManualEleModal('), '手动海拔校准弹窗 DOM 与控制器存在');
  ok(html.includes('tripOpenManualEle') && html.includes('tripToggleEleMenu'), '出行计划 GPX 校准菜单与手动校准入口存在');
  const fitUiSrc = read('../www/fit-ui.js');
  ok(fitUiSrc.includes("data-act=\"manual\"") && fitUiSrc.includes("fit_eleManual"), 'FIT 工具校准海拔菜单含手动输入入口');
  const i18nKeys = ['fit_eleManual', 'fit_eleManualTitle', 'fit_eleScopeRange', 'fit_eleScopeAll', 'fit_eleModeInterp', 'fit_eleModeOffset', 'trip_eleManual', 'trip_eleDem', 'stk_eleCalibBtn', 'stk_eleRestore', 'stk_eleApply', 'stk_eleManualDone', 'stk_eleRestored', 'stk_eleQuickLbl', 'stk_eleGainIn', 'stk_maxEleIn', 'stk_eleOverrideReset', 'stk_customColor', 'stk_customColorPick', 'stk_customColorUse', 'stk_customColorHexTip', 'stk_customColorInvalid', 'stk_snapX', 'stk_snapY', 'stk_snapBoth', 'stk_elemsLbl'];
  const missingI18n = i18nKeys.filter(k => (html.match(new RegExp('\\b' + k + ':', 'g')) || []).length < 2);
  ok(!missingI18n.length, '手动海拔校准与透明贴图校准/自定义颜色/磁吸/分组文案中英文成对齐全', missingI18n);
  ok(html.includes('id="stkEleCalibBtn"') && html.includes('id="stkEleRestoreBtn"') && html.includes('id="stkGainInput"') && html.includes('id="stkMaxEleInput"') && html.includes('id="stkEleClearOverrideBtn"'), '透明贴图海拔校准与爬升覆盖 DOM 控件存在');
  ok(html.includes('id="stkCustomColorPicker"') && html.includes('id="stkCustomColorBtn"') && html.includes('id="stkCustomColorHex"'), '透明贴图自定义轨迹取色器、激活按钮与 Hex 输入框 DOM 存在');
  ok(html.includes('id="stkSnapGuideV"') && html.includes('id="stkSnapGuideH"') && html.includes('id="stkSnapBadge"'), '透明贴图拖拽居中磁吸参考线 DOM 存在');
  ok(html.includes('id="stkPresetToggle"') && html.includes('id="stkFontToggle"') && html.includes('id="stkPresetDrawer"') && html.includes('id="stkFontDrawer"'), '透明贴图版式与字体折叠抽屉 DOM 存在');
  ok(html.includes('id="fitUndoBtn"') && html.includes('id="fitSplitUndoBtn"'), 'FIT 工具头部与拆分卡片撤销按钮 DOM 存在');
  const fitUndoI18n = ['fit_undo', 'fit_undoHint', 'fit_undone'].filter(k => (html.match(new RegExp('\\b' + k + ':', 'g')) || []).length < 2);
  ok(!fitUndoI18n.length, 'FIT 撤销文案中英文成对齐全', fitUndoI18n);
}

console.log('\n[5] 模型厂商映射（三处模型入口的同一口径）');
{
  const M = require('../www/model-catalog.js');
  const cases = [
    // [id, 期望展示名, 期望分组, 期望 logo 文件或 ''（兜底）]
    ['cbai/deepseek-v4.1-flash', 'DeepSeek v4.1-flash', 'DeepSeek', 'deepseek.png'],
    ['bcn/deepseek-v4.1-flash', 'DeepSeek v4.1-flash', 'DeepSeek', 'deepseek.png'],
    ['combo/DeepSeek-Flash', 'DeepSeek Flash', 'DeepSeek', 'deepseek.png'],
    ['mimo/mimo-v2.6-pro', 'MiMo v2.6-pro', 'MiMo', 'xiaomimimo.png'],
    ['cmc/gpt-6-luna', 'GPT 6-luna', 'GPT', 'openai.png'],
    ['dots/dots3-note-preview', 'Dots 3-note-preview', 'Dots', 'dotsstudio.png'],
    ['combo/GLM-5.3-Flash', 'GLM 5.3-Flash', 'GLM', 'zhipu.png'],
    ['combo/Qwen3.8-Flash', 'Qwen 3.8-Flash', 'Qwen', 'qwen.png'],
    ['croli/claude-opus-5.5', 'Claude opus-5.5', 'Claude', 'claude.png'],
    ['x/kimi-k2', 'Kimi k2', 'Kimi', 'kimi.png'],
    ['ollama/qwen2.5:14b', 'Qwen 2.5:14b', 'Qwen', 'qwen.png'],
  ];
  for (const [id, name, group, file] of cases) {
    ok(M.displayName(id) === name, `展示名 ${id} → ${name}`, M.displayName(id));
    ok(M.groupLabel(id, '默认') === group, `分组 ${id} → ${group}`, M.groupLabel(id, '默认'));
    ok(M.logoUrl(id) === (file ? '/static/vendor-logos/' + file : ''), `logo ${id} → ${file || '兜底'}`, M.logoUrl(id));
  }
  // 未命中：不空着、不硬套厂商，退回 provider 分组 + 通用图标
  const unknown = 'local/foo-bar';
  ok(M.vendorOf(unknown) === null, '未识别模型不硬套厂商', M.vendorOf(unknown));
  ok(M.displayName(unknown) === 'foo-bar', '未识别模型退回原短名', M.displayName(unknown));
  ok(M.groupLabel(unknown, '默认') === 'local', '未识别模型退回 provider 分组', M.groupLabel(unknown));
  ok(M.iconHtml(unknown, 'mc-ic').includes('#i-spark'), '未识别模型用 #i-spark 兜底');
  ok(!M.iconHtml(unknown, 'mc-ic').includes('<img'), '未识别模型不出 img');
  // 命中：出 img，且不把名字拼进 img 标签
  const hit = M.iconHtml('cbai/deepseek-v4.1-flash', 'mc-ic');
  ok(hit.includes('vendor-logos/deepseek.png') && hit.includes('vl-img'), '命中厂商出 logo 图');
  // 副行不得再把 provider 黏在名字后面（v3.0.0 截图里 `…flashcbai · 1000k` 的根因）
  ok(M.subText('cbai/deepseek-v4.1-flash', 524000) === 'cbai · 524k', '副行是「网关代号 · 上下文」且不黏进名字', M.subText('cbai/deepseek-v4.1-flash', 524000));
  ok(M.subText('local/foo-bar', null) === 'local', '未命中时副行交代 provider', M.subText('local/foo-bar', null));
  // 同名模型（cbai/bcn 同款）靠副行的网关代号区分
  ok(M.subText('cbai/deepseek-v4.1-flash', 1000000) !== M.subText('bcn/deepseek-v4.1-flash', 1000000), '同名跨网关条目可区分');
  // 分组标题已是网关代号时（combo 兜底组），条目里不重复一遍
  ok(M.providerHint('combo/10r-free', '默认') === '', '兜底组内不重复网关代号', M.providerHint('combo/10r-free', '默认'));
  ok(M.providerHint('cbai/deepseek-v4.1-flash', '默认') === 'cbai', '厂商组内保留网关代号', M.providerHint('cbai/deepseek-v4.1-flash', '默认'));
  // 分组不按 provider 拆散同一厂商，未命中按 provider 归堆
  const groups = M.groupBy(
    [{ id: 'cbai/deepseek-v4.1-flash' }, { id: 'bcn/deepseek-v4.1-flash' }, { id: 'combo/10r-free' }],
    m => m.id, '默认');
  ok(groups.length === 2, '同一厂商跨 provider 合并为一组', groups.map(g => g[0]));
  ok(groups[0][0] === 'DeepSeek' && groups[0][1].length === 2, 'DeepSeek 两组条目合并', groups[0]);
  // 每个规则指向的 logo 文件必须真实存在于 www/vendor-logos（防止改名后静默 404）
  const fsMod = require('node:fs');
  const dir = new URL('../www/vendor-logos/', import.meta.url);
  const missingLogos = [...new Set(M.RULES.map(r => r.file))].filter(f => !fsMod.existsSync(new URL(f, dir)));
  ok(!missingLogos.length, '映射表引用的 logo 文件全部存在', missingLogos);
}

console.log('\n[6] 透明贴图自定义轨迹颜色全链路联动（控件 / Canvas / 照片合成 / 地图裁切）');
{
  const elMap = new Map();
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...xs) => xs.forEach(x => set.add(x)),
      remove: (...xs) => xs.forEach(x => set.delete(x)),
      toggle: (x, force) => { const next = force !== undefined ? !!force : !set.has(x); if (next) set.add(x); else set.delete(x); return next; },
      contains: x => set.has(x),
    };
  };
  const canvasStrokes = [];
  const composedDraws = [];
  const makeEl = (id, tag = 'div') => {
    const el = {
      id, tagName: tag.toUpperCase(), style: {}, dataset: {}, value: '',
      classList: makeClassList(), children: [], _innerHTML: '',
      clientWidth: 640, clientHeight: 480, naturalWidth: 0, naturalHeight: 0,
      set innerHTML(v) {
        this._innerHTML = String(v || '');
        if (id === 'stkColorList') {
          this.children = [...this._innerHTML.matchAll(/data-stk-color="([^"]+)"/g)].map(m => ({
            dataset: { stkColor: m[1] },
            classList: makeClassList(),
          }));
        }
      },
      get innerHTML() { return this._innerHTML; },
      querySelectorAll(sel) {
        if (sel === '[data-stk-color]') return this.children;
        return [];
      },
      querySelector: () => makeEl('q'),
      appendChild() {}, remove() {}, addEventListener() {}, removeAttribute() {},
      setAttribute() {}, getBoundingClientRect: () => ({ width: 400, height: 500 }),
      toBlob(cb) { cb({ size: 128 }); },
      getContext() {
        return {
          _stroke: '',
          set strokeStyle(v) { this._stroke = v; },
          get strokeStyle() { return this._stroke; },
          clearRect() {}, save() {}, restore() {}, scale() {}, translate() {}, rotate() {},
          beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
          setLineDash() {}, measureText: s => ({ width: String(s || '').length * 10 }),
          stroke() { if (id === 'stkCanvas') canvasStrokes.push(this._stroke); },
          fill() {}, createLinearGradient: () => ({ addColorStop() {} }),
          fillText() {}, strokeText() {},
          drawImage(src) { composedDraws.push(src); },
        };
      },
    };
    elMap.set(id, el);
    return el;
  };
  const pickerEl = makeEl('stkCustomColorPicker', 'input'); pickerEl.value = '#38bdf8';
  const pickWrapEl = makeEl('stkCustomColorPickWrap', 'label');
  const swatchEl = makeEl('stkCustomColorSwatch', 'span');
  const customBtnEl = makeEl('stkCustomColorBtn', 'button');
  const customDotEl = makeEl('stkCustomColorDot', 'span');
  const hexInpEl = makeEl('stkCustomColorHex', 'input'); hexInpEl.value = '#38bdf8';
  const colorListEl = makeEl('stkColorList', 'div');
  const stkCanvasEl = makeEl('stkCanvas', 'canvas');
  const photoImgEl = makeEl('stkPhotoImg', 'img');
  const mapWrapEl = makeEl('stkMapWrap', 'div');
  const mapEl = makeEl('stkMap', 'div');
  const workEl = makeEl('stkWorkspace', 'div');

  const polylines = [];
  const L2 = {
    map: () => ({ remove(){}, invalidateSize(){}, setView(){}, fitBounds(){}, zoomIn(){}, zoomOut(){}, getCenter: () => ({ lat: 0, lng: 0 }), getZoom: () => 5, getContainer: () => mapEl, addLayer(){}, on(){}, _container: mapEl }),
    tileLayer: () => { const t = { addTo: () => t, remove(){} }; return t; },
    polyline: (latlngs, opts) => { polylines.push(opts); const p = { addTo: () => p, remove(){} }; return p; },
    marker: () => { const m = { addTo: () => m, remove(){}, bindTooltip: () => m, on: () => m, getLatLng: () => ({ lat: 0, lng: 0 }) }; return m; },
    divIcon: o => o,
    latLngBounds: () => ({ pad: () => ({}) }),
    control: o => ({ options: {}, onAdd: null, addTo(){}, ...(o || {}) }),
    DomUtil: { create: () => makeEl('dom') },
    DomEvent: { disableClickPropagation(){}, disableScrollPropagation(){} },
  };
  const store = new Map();
  const docListeners2 = new Map();
  let docModal2 = false;
  let docTmShell2 = false;
  const doc2 = {
    activeElement: null,
    getElementById: id => elMap.get(id) || null,
    createElement: tag => makeEl('dyn-' + Math.random().toString(36).slice(2, 6), tag),
    querySelector: sel => {
      if (sel === '.modal-mask.show') return docModal2 ? makeEl('modal') : null;
      if (sel === '.tm-shell') return docTmShell2 ? makeEl('shell') : null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener(ev, fn, cap) {
      const k = ev + (cap ? ':cap' : '');
      if (!docListeners2.has(k)) docListeners2.set(k, []);
      docListeners2.get(k).push(fn);
    },
    body: makeEl('body'),
    scripts: [],
  };
  const fireDocEsc2 = () => {
    let prevented = false;
    const ev = { key: 'Escape', code: 'Escape', defaultPrevented: false, preventDefault() { prevented = true; this.defaultPrevented = true; }, stopPropagation() {} };
    for (const fn of (docListeners2.get('keydown:cap') || [])) fn(ev);
    for (const fn of (docListeners2.get('keydown') || [])) fn(ev);
    return prevented;
  };
  const ls2 = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const win2 = { addEventListener(){}, ResizeObserver: class { observe(){} disconnect(){} } };
  const toasts = [];
  const loadInCtx = (file, extraArgs = {}) => {
    const keys = ['L', 'document', 'localStorage', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'toast', 'downloadBlob', ...Object.keys(extraArgs)];
    const vals = [L2, doc2, ls2, win2, win2.ResizeObserver, fn => { fn(); return 1; }, () => {}, (m, okFlg) => toasts.push({ m, okFlg }), () => {}, ...Object.values(extraArgs)];
    const src = read(file).replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;';
    return new Function(...keys, src)(...vals);
  };
  const GPX2 = loadInCtx('../www/gpx.js');
  const TrackMap2 = loadInCtx('../www/trackmap.js');
  const Sticker2 = loadInCtx('../www/sticker.js', { GPX: GPX2 });
  const StickerUI2 = loadInCtx('../www/sticker-ui.js', { Sticker: Sticker2, TrackMap: TrackMap2, GPX: GPX2 });

  const sampleGpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>Color Link Test</name><trkseg>
    <trkpt lat="30.000" lon="120.000"><ele>50</ele><time>2026-12-01T08:00:00Z</time></trkpt>
    <trkpt lat="30.010" lon="120.010"><ele>120</ele><time>2026-12-01T08:05:00Z</time></trkpt>
  </trkseg></trk></gpx>`;
  await StickerUI2.addFiles([{ name: 'color-test.gpx', text: async () => sampleGpx }]);

  ok(colorListEl.children[0].classList.contains('on') && !customBtnEl.classList.contains('on'), '初始默认预设高亮，自定义颜色按钮未激活');

  // 实时拖动取色预览（不重建 picker DOM，同步 Canvas + 地图轨迹 + 回显值）
  canvasStrokes.length = 0;
  polylines.length = 0;
  StickerUI2.setCustomColor('#8b5cf6', true);
  ok(doc2.getElementById('stkCustomColorPicker') === pickerEl, '实时拖动取色不销毁重建原生取色器节点');
  ok(pickerEl.value === '#8b5cf6' && hexInpEl.value === '#8b5cf6' && swatchEl.style.background === '#8b5cf6', '取色器、输入框与色块实时回显 #8b5cf6');
  ok(customBtnEl.classList.contains('on') && pickWrapEl.classList.contains('on') && !colorListEl.children[0].classList.contains('on'), '自定义色激活态互斥切换准确');
  ok(canvasStrokes.includes('#8b5cf6'), 'Canvas 2D 实时预览轨迹使用自定义色 #8b5cf6', canvasStrokes);
  ok(polylines.some(p => p.color === '#8b5cf6'), '地图裁切预览轨迹线同步变色为 #8b5cf6', polylines);

  // 切换预设 elev 后点击自定义激活按钮恢复
  canvasStrokes.length = 0;
  polylines.length = 0;
  StickerUI2.setColor('elev');
  ok(!customBtnEl.classList.contains('on') && polylines.some(p => p.color === '#fc4c02'), '切换 elev 后取消自定义激活且地图保持高对比橙');
  canvasStrokes.length = 0;
  polylines.length = 0;
  StickerUI2.activateCustomColor();
  ok(customBtnEl.classList.contains('on') && canvasStrokes.includes('#8b5cf6') && polylines.some(p => p.color === '#8b5cf6'), '点击激活当前自定义色立即恢复 #8b5cf6 全链路生效');

  // 十六进制校验与 3 位简写提交
  StickerUI2.onCustomHexInput('zzzz');
  ok(hexInpEl.classList.contains('invalid'), '输入非法十六进制字符串即时标红提示');
  canvasStrokes.length = 0;
  polylines.length = 0;
  const committed = StickerUI2.commitCustomHex('#0af');
  ok(committed === '#00aaff' && hexInpEl.value === '#00aaff' && !hexInpEl.classList.contains('invalid'), '3 位简写十六进制 #0af 校验并规范化为 #00aaff');
  ok(canvasStrokes.includes('#00aaff') && polylines.some(p => p.color === '#00aaff'), '规范化后的自定义色同步驱动 Canvas 与地图轨迹');
  hexInpEl.value = 'bad!';
  StickerUI2.commitCustomHex('bad!', true);
  ok(hexInpEl.value === '#00aaff' && !hexInpEl.classList.contains('invalid'), '失焦时非法输入自动回退到上次合法自定义色');

  // 照片合成模式试贴与导出合成图链路
  photoImgEl.naturalWidth = 1600;
  photoImgEl.naturalHeight = 1200;
  canvasStrokes.length = 0;
  composedDraws.length = 0;
  StickerUI2.setCustomColor('#14b8a6', false);
  await StickerUI2.exportComposedPhoto();
  ok(canvasStrokes.includes('#14b8a6') && composedDraws.includes(stkCanvasEl), '照片合成导出链路将最新自定义颜色贴图叠加进合成画布');

  // [7] FIT 工具已打开/暂存区与透明贴图联动（FitUI → StickerUI 直通 + 暂存区选择）
  const FIT2 = require('../www/fit.js');
  const Sticker3 = loadInCtx('../www/sticker.js', { FIT: FIT2, GPX: GPX2 });
  let switchedTo = '';
  const stagedListEl = makeEl('stkStagedList', 'div');
  const stagedMaskEl = makeEl('stkStagedMask', 'div');
  const stagedCntEl = makeEl('stkStagedCount', 'span');
  const stagedAllBtn = makeEl('stkStagedImportAllBtn', 'button');
  const stagedEmptyBtn = makeEl('stkStagedEmptyBtn', 'button');
  elMap.set('stkFileList', makeEl('stkFileList', 'div'));
  for (const id of ['fitFileList', 'fitPanel', 'fitOpSplit', 'fitOpCombine', 'fitOpUpload', 'fitOpMini', 'fitCombineHint', 'fitSplitTarget', 'fitStripTarget', 'fitConvertTarget', 'fitImportTarget', 'fitImportSrc', 'fitUploadTarget', 'fitMapWrap', 'fitEleCard']) {
    elMap.set(id, makeEl(id, 'div'));
  }
  let FitUI2 = null;
  let StickerUI3 = null;
  const win3 = {
    addEventListener(){},
    ResizeObserver: win2.ResizeObserver,
    getTripGpxForSticker: () => ({
      fileName: 'trip-route.gpx',
      xmlText: sampleGpx,
      pointsCount: 2,
      distanceKm: 1.48,
      hasEle: true,
      elevGain: 70,
    }),
  };
  const loadBridge = (file, extra = {}) => {
    const keys = ['L', 'document', 'localStorage', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'toast', 't', 'escapeHtml', 'switchNav', 'apiGet', ...Object.keys(extra)];
    const vals = [L2, doc2, ls2, win3, win3.ResizeObserver, fn => { fn(); return 1; }, () => {}, (m, okFlg) => toasts.push({ m, okFlg }), k => k, s => String(s), nav => { switchedTo = nav; }, async () => ({}), ...Object.values(extra)];
    const src = read(file).replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;';
    return new Function(...keys, src)(...vals);
  };
  // 构造极简合法 FIT 字节供 FitUI.addFiles 加载
  const SEMI = Math.pow(2, 31) / 180;
  const recFields = [
    { num: 253, size: 4, base: 6 }, { num: 0, size: 4, base: 5 },
    { num: 1, size: 4, base: 5 }, { num: 2, size: 2, base: 4 },
    { num: 5, size: 4, base: 6 }, { num: 13, size: 1, base: 1 },
  ];
  const fidFields = [
    { num: 0, size: 1, base: 0 }, { num: 1, size: 2, base: 4 },
    { num: 2, size: 2, base: 4 }, { num: 4, size: 4, base: 6 },
  ];
  const fitMsgs = [
    { type: 'def', local: 0, global: 0, fields: fidFields },
    { type: 'data', local: 0, global: 0, fields: fidFields, data: { 0: 4, 1: 1, 2: 1000, 4: 1165000000 } },
    { type: 'def', local: 1, global: 20, fields: recFields },
    { type: 'data', local: 1, global: 20, fields: recFields, data: { 253: 1165000000, 0: Math.round(30.0 * SEMI), 1: Math.round(120.0 * SEMI), 2: 3000, 5: 0, 13: 10 } },
    { type: 'data', local: 1, global: 20, fields: recFields, data: { 253: 1165000060, 0: Math.round(30.01 * SEMI), 1: Math.round(120.01 * SEMI), 2: 3100, 5: 140000, 13: 10 } },
  ];
  FIT2.tagDefs({ messages: fitMsgs });
  const fitBytes = FIT2.serialize(fitMsgs);

  const exactFitBuf = fitBytes.slice().buffer;
  let activeFitUi = null;
  const fitUiProxy = {
    listOpenedFiles: () => activeFitUi.listOpenedFiles(),
    getStickerPayload: (fid, useCrop) => activeFitUi.getStickerPayload(fid, useCrop),
  };
  StickerUI3 = loadBridge('../www/sticker-ui.js', { Sticker: Sticker3, TrackMap: TrackMap2, FIT: FIT2, GPX: GPX2, FitUI: fitUiProxy });
  activeFitUi = loadBridge('../www/fit-ui.js', { FIT: FIT2, TrackMap: TrackMap2, StickerUI: StickerUI3 });
  await activeFitUi.addFiles([{ name: 'staged-ride.fit', arrayBuffer: async () => exactFitBuf }]);
  const openedList = activeFitUi.listOpenedFiles();
  ok(openedList.length === 1 && openedList[0].name === 'staged-ride.fit', 'FitUI.listOpenedFiles 列出当前已打开 FIT 文件', openedList);

  const sent = activeFitUi.sendToSticker(0);
  ok(sent === true && switchedTo === 'sticker', 'FitUI.sendToSticker 一键发送已打开 FIT 至透明贴图并跳转页签', { sent, switchedTo });

  StickerUI3.openStagedPicker();
  ok(stagedMaskEl.classList.contains('show') && stagedListEl.innerHTML.includes('staged-ride.fit') && stagedListEl.innerHTML.includes('trip-route.gpx'), '暂存区选择器同时展示 FIT 已打开文件与出行计划 GPX', stagedListEl.innerHTML);
  const importedTrip = StickerUI3.importFromTripGpx();
  ok(importedTrip === true && !stagedMaskEl.classList.contains('show'), '可从暂存区选择器直接导入出行计划 GPX 并关闭弹窗');

  // [8] 透明贴图地图进入全屏后仍保留可拖拽 S/E 裁剪端点（不退化为纯拖动画布）
  const fsMarkerOpts = [];
  const makeFsMapInst = (containerEl) => {
    const inst = {
      _container: containerEl,
      _loaded: false,
      remove(){}, invalidateSize(){},
      setView(){ inst._loaded = true; },
      fitBounds(){ inst._loaded = true; },
      zoomIn(){}, zoomOut(){},
      getCenter: () => { if (!inst._loaded) throw new Error('Set map center and zoom first.'); return { lat: 30.0, lng: 120.0 }; },
      getZoom: () => 12,
      getContainer: () => containerEl, addLayer(){}, on(){}, off(){},
    };
    return inst;
  };
  const L3 = {
    ...L2,
    map: (host) => makeFsMapInst(host),
    marker: (latlng, opts) => {
      fsMarkerOpts.push(opts || {});
      const m = { addTo: () => m, remove(){}, bindTooltip: () => m, on: () => m, getLatLng: () => ({ lat: latlng[0], lng: latlng[1] }) };
      return m;
    },
  };
  const TrackMap3 = new Function('L', 'document', 'localStorage', 'window', 'ResizeObserver',
    read('../www/trackmap.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')(
    L3, doc2, ls2, win3, win3.ResizeObserver
  );
  const StickerUI4 = new Function('L', 'document', 'localStorage', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'toast', 't', 'escapeHtml', 'Sticker', 'TrackMap', 'GPX',
    read('../www/sticker-ui.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')(
    L3, doc2, ls2, win3, win3.ResizeObserver, fn => { fn(); return 1; }, () => {}, () => {}, k => k, s => String(s), Sticker3, TrackMap3, GPX2
  );
  await StickerUI4.addFiles([{ name: 'fs-crop.gpx', text: async () => sampleGpx }]);
  const stkMapSt = TrackMap3.state('stkMap');
  ok(!!(stkMapSt && typeof stkMapSt.fsRenderer === 'function' && typeof stkMapSt.onFullscreen === 'function'), '透明贴图 stkMap 注册全屏重绘与回调');
  fsMarkerOpts.length = 0;
  TrackMap3.toggleFullscreen(stkMapSt);
  // 等待 enterFullscreen 内 50ms 异步 rerenderFullscreen 完成
  await new Promise(r => setTimeout(r, 80));
  const draggableHandles = fsMarkerOpts.filter(o => o && o.draggable === true);
  ok(stkMapSt.fullscreen === true && draggableHandles.length === 2, '进入全屏后保留 2 个可拖拽 S/E 裁剪端点（draggable=true）', draggableHandles.length);
  docModal2 = true;
  fireDocEsc2();
  ok(stkMapSt.fullscreen === true, '有弹窗打开时按 Esc 不穿透关闭底层 TrackMap 全屏');
  docModal2 = false;
  fireDocEsc2();
  await new Promise(r => setTimeout(r, 60));
  ok(stkMapSt.fullscreen === false && stkMapSt.map._loaded === true, '按 Esc 退出 TrackMap 全屏状态恢复正常且重建小图完成视野初始化 (_loaded=true)', { fs: stkMapSt.fullscreen, loaded: stkMapSt.map._loaded });

  // [9] 贴图预览全屏开关 & GPS 逆地理编码自动填充城市
  const prevCardEl = makeEl('stkPreviewCard', 'div');
  const fullPreviewBtnEl = makeEl('stkFullPreviewBtn', 'button');
  makeEl('stkExtraFieldRow', 'div');
  const locNameEl = makeEl('stkLocNameInput', 'input');
  const locRegionEl = makeEl('stkLocRegionInput', 'input');
  const geoCalls = [];
  const StickerUI5 = loadBridge('../www/sticker-ui.js', {
    Sticker: Sticker3,
    TrackMap: TrackMap2,
    GPX: GPX2,
    apiGet: async (u) => {
      geoCalls.push(u);
      if (u.startsWith('/api/sticker/reverse-geocode')) return { ok: true, place: '禄丰市', region: '中国' };
      return {};
    },
  });
  await StickerUI5.addFiles([{ name: 'city-auto.gpx', text: async () => sampleGpx }]);
  await new Promise(r => setTimeout(r, 20));
  StickerUI5.setPreset('locationStamp');
  ok(geoCalls.some(u => u.startsWith('/api/sticker/reverse-geocode')) && locNameEl.value === '禄丰市' && locRegionEl.value === '中国', '载入 GPS 轨迹后自动调用逆地理编码并填充城市/国家', { geoCalls, place: locNameEl.value, region: locRegionEl.value });

  StickerUI5.toggleStageFullscreen();
  ok(prevCardEl.classList.contains('stk-stage-fs') && fullPreviewBtnEl.classList.contains('on') && doc2.body.classList.contains('stk-fs-lock'), '贴图预览支持切换进入全屏预览模式并锁定外层滚动');
  docModal2 = true;
  fireDocEsc2();
  ok(prevCardEl.classList.contains('stk-stage-fs'), '弹窗打开时按 Esc 不穿透关闭底层贴图全屏');
  docModal2 = false;
  fireDocEsc2();
  ok(!prevCardEl.classList.contains('stk-stage-fs') && !fullPreviewBtnEl.classList.contains('on') && !doc2.body.classList.contains('stk-fs-lock'), '按 Esc（捕获阶段）可靠退出贴图全屏预览并解除滚动锁定');
  StickerUI5.toggleStageFullscreen(true);
  StickerUI5.toggleStageFullscreen(false);
  ok(!prevCardEl.classList.contains('stk-stage-fs') && !fullPreviewBtnEl.classList.contains('on') && !doc2.body.classList.contains('stk-fs-lock'), '贴图预览支持退出全屏预览模式并解除滚动锁定');
  StickerUI5.clearAll();
  StickerUI5.toggleStageFullscreen(true);
  ok(!prevCardEl.classList.contains('stk-stage-fs') && !doc2.body.classList.contains('stk-fs-lock'), '无轨迹时不允许误入全屏空白状态');

  // [9.3] 展示指标卡片折叠/展开及状态持久化
  const metricsCardEl = makeEl('stkMetricsCard', 'div');
  const metricsBodyEl = makeEl('stkMetricsBody', 'div');
  const metricsToggleBtnEl = makeEl('stkMetricsToggleBtn', 'button');
  metricsToggleBtnEl.setAttribute = function (k, v) { this[k] = v; };
  const metricsToggleTxtEl = makeEl('stkMetricsToggleText', 'span');
  const metricsSumEl = makeEl('stkMetricsSummary', 'span');
  const StickerUIMet = loadBridge('../www/sticker-ui.js', { Sticker: Sticker3, TrackMap: TrackMap2, GPX: GPX2 });
  await StickerUIMet.addFiles([{ name: 'metrics-fold.gpx', text: async () => sampleGpx }]);
  ok(!metricsCardEl.classList.contains('collapsed') && metricsBodyEl.style.display !== 'none' && metricsToggleBtnEl['aria-expanded'] === 'true', '展示指标区默认展开并标记 aria-expanded=true');
  StickerUIMet.toggleMetricsCollapse();
  ok(metricsCardEl.classList.contains('collapsed') && metricsBodyEl.style.display === 'none' && metricsToggleBtnEl['aria-expanded'] === 'false' && store.get('sp-stk-metrics-collapsed') === '1', '点击收起展示指标区并持久化折叠状态');
  const StickerUIMetReload = loadBridge('../www/sticker-ui.js', { Sticker: Sticker3, TrackMap: TrackMap2, GPX: GPX2 });
  await StickerUIMetReload.addFiles([{ name: 'metrics-fold2.gpx', text: async () => sampleGpx }]);
  ok(metricsCardEl.classList.contains('collapsed') && metricsBodyEl.style.display === 'none' && !!metricsSumEl.textContent, '重进工作台后保留收起态并在头部显示已选指标摘要', { summary: metricsSumEl.textContent, txt: metricsToggleTxtEl.textContent });
  StickerUIMetReload.toggleMetricsCollapse(false);
  ok(!metricsCardEl.classList.contains('collapsed') && metricsBodyEl.style.display === '' && store.get('sp-stk-metrics-collapsed') === '0', '再次点击可重新展开展示指标区');

  // [9.4] 地点识别两种样式（地区+城市 / 城市+街道）即时切换、兜底、缓存与独立版兼容
  const locBtnRC = makeEl('stkLocBtnRC', 'button');
  locBtnRC.dataset.stkLocstyle = 'regionCity';
  locBtnRC.classList.add('on');
  const locBtnCS = makeEl('stkLocBtnCS', 'button');
  locBtnCS.dataset.stkLocstyle = 'cityStreet';
  const prevQsa2 = doc2.querySelectorAll;
  doc2.querySelectorAll = (sel) => (sel === '[data-stk-locstyle]' ? [locBtnRC, locBtnCS] : prevQsa2(sel));
  try {
    let geoCallCnt = 0;
    let mockGeoResp = {
      ok: true,
      place: '成都市',
      region: '中国',
      country: '中国',
      province: '四川省',
      city: '成都市',
      district: '春熙路街道',
      street: '梨花街',
      area: '中国 · 四川省',
      streetOrDistrict: '梨花街',
    };
    const StickerUI6 = loadBridge('../www/sticker-ui.js', {
      Sticker: Sticker3,
      TrackMap: TrackMap2,
      GPX: GPX2,
      apiGet: async (u) => {
        if (u.startsWith('/api/sticker/reverse-geocode')) { geoCallCnt++; return mockGeoResp; }
        return {};
      },
    });
    await StickerUI6.addFiles([{ name: 'chengdu.gpx', text: async () => sampleGpx }]);
    await new Promise(r => setTimeout(r, 20));
    StickerUI6.setPreset('locationStamp');
    ok(
      geoCallCnt === 1 && locNameEl.value === '成都市' && locRegionEl.value === '中国 · 四川省'
      && locBtnRC.classList.contains('on') && !locBtnCS.classList.contains('on'),
      '默认「地区 + 城市」样式填充 成都市 / 中国 · 四川省',
      { geoCallCnt, name: locNameEl.value, region: locRegionEl.value },
    );

    StickerUI6.setLocationStyle('cityStreet');
    ok(
      geoCallCnt === 1 && locNameEl.value === '梨花街' && locRegionEl.value === '成都市'
      && !locBtnRC.classList.contains('on') && locBtnCS.classList.contains('on'),
      '切换至「城市 + 街道」无需重复请求即可即时切换为 梨花街 / 成都市',
      { geoCallCnt, name: locNameEl.value, region: locRegionEl.value },
    );

    StickerUI6.setExtraField('locationName', '春熙路步行街');
    StickerUI6.setLocationStyle('regionCity');
    ok(locNameEl.value === '成都市' && locRegionEl.value === '中国 · 四川省', '手动微调街道后切回「地区 + 城市」显示仍准确');
    StickerUI6.setLocationStyle('cityStreet');
    ok(locNameEl.value === '春熙路步行街' && locRegionEl.value === '成都市', '切回「城市 + 街道」保留用户手动微调内容');

    mockGeoResp = {
      ok: true,
      place: '禄丰市',
      region: '中国',
      country: '中国',
      province: '云南省',
      city: '禄丰市',
      district: '南华镇',
      street: '',
      area: '中国 · 云南省',
      streetOrDistrict: '南华镇',
    };
    StickerUI6.resolveLocationNow();
    await new Promise(r => setTimeout(r, 20));
    ok(
      geoCallCnt === 2 && locNameEl.value === '南华镇' && locRegionEl.value === '禄丰市',
      '无街道时「城市 + 街道」自动兜底区县/镇名 (南华镇 / 禄丰市)',
      { geoCallCnt, name: locNameEl.value, region: locRegionEl.value },
    );
    StickerUI6.setLocationStyle('regionCity');
    ok(locNameEl.value === '禄丰市' && locRegionEl.value === '中国 · 云南省', '刷新后切回「地区 + 城市」同步更新为 禄丰市 / 中国 · 云南省');

    // 独立版（无后端 apiGet）两种样式切换与各自输入记忆
    store.delete('sp-stk-loc-style');
    const StickerUIStandalone = loadBridge('../www/sticker-ui.js', {
      Sticker: Sticker3,
      TrackMap: TrackMap2,
      GPX: GPX2,
      window: { ...win2, STICKER_STANDALONE: true },
    });
    await StickerUIStandalone.addFiles([{ name: 'standalone.gpx', text: async () => sampleGpx }]);
    StickerUIStandalone.setPreset('locationStamp');
    StickerUIStandalone.setExtraField('locationName', '杭州市');
    StickerUIStandalone.setExtraField('locationRegion', '中国 · 浙江省');
    StickerUIStandalone.setLocationStyle('cityStreet');
    ok(locNameEl.value === '' && locRegionEl.value === '', '独立版切换至「城市 + 街道」展示独立输入槽位且不报错');
    StickerUIStandalone.setExtraField('locationName', '龙井路');
    StickerUIStandalone.setExtraField('locationRegion', '杭州市');
    StickerUIStandalone.setLocationStyle('regionCity');
    ok(locNameEl.value === '杭州市' && locRegionEl.value === '中国 · 浙江省', '独立版切换回「地区 + 城市」保留原输入');
    StickerUIStandalone.setLocationStyle('cityStreet');
    ok(locNameEl.value === '龙井路' && locRegionEl.value === '杭州市', '独立版切回「城市 + 街道」保留街道输入');
  } finally {
    doc2.querySelectorAll = prevQsa2;
    store.delete('sp-stk-loc-style');
  }

  // [9.5] 路书中间位置 CP 打卡点添加、排序、勾选、删除与地图点选联动
  const cpNameEl = makeEl('stkCpName', 'input');
  const cpListEl = makeEl('stkCpList', 'div');
  const cpCountEl = makeEl('stkCpCount', 'span');
  const cpPosRangeEl = makeEl('stkCpPosRange', 'input');
  const cpKmInputEl = makeEl('stkCpKmInput', 'input');
  const cpCursorMetaEl = makeEl('stkCpCursorMeta', 'span');
  const miniProfEl = makeEl('stkMiniProfile', 'div');
  const cpMapClicks = [];
  const cpTooltips = [];
  const L5 = {
    ...L2,
    marker: (ll, opts) => {
      const m = L2.marker(ll, opts);
      m.bindTooltip = (lbl) => { cpTooltips.push(lbl); return m; };
      return m;
    },
    map: (host) => ({
      _container: host, remove(){}, invalidateSize(){}, setView(){}, fitBounds(){}, zoomIn(){}, zoomOut(){},
      getCenter: () => ({ lat: 30, lng: 120 }), getZoom: () => 12, getContainer: () => host, addLayer(){},
      on(ev, fn) { if (ev === 'click') cpMapClicks.push(fn); },
      off(ev, fn) { if (ev === 'click') { const idx = cpMapClicks.indexOf(fn); if (idx >= 0) cpMapClicks.splice(idx, 1); } },
    }),
  };
  const TrackMap5 = loadInCtx('../www/trackmap.js', {});
  const TrackMap5Real = new Function('L', 'document', 'localStorage', 'window', 'ResizeObserver',
    read('../www/trackmap.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')(
    L5, doc2, ls2, win3, win3.ResizeObserver
  );
  const StickerUI6 = new Function('L', 'document', 'localStorage', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'toast', 't', 'escapeHtml', 'Sticker', 'TrackMap', 'GPX',
    read('../www/sticker-ui.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')(
    L5, doc2, ls2, win3, win3.ResizeObserver, fn => { fn(); return 1; }, () => {}, () => {}, k => k, s => String(s), Sticker3, TrackMap5Real, GPX2
  );
  const multiPtGpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>五点山路</name><trkseg>
    <trkpt lat="30.000" lon="120.000"><ele>100</ele><time>2026-12-01T08:00:00Z</time></trkpt>
    <trkpt lat="30.010" lon="120.000"><ele>200</ele><time>2026-12-01T08:05:00Z</time></trkpt>
    <trkpt lat="30.020" lon="120.000"><ele>320</ele><time>2026-12-01T08:10:00Z</time></trkpt>
    <trkpt lat="30.030" lon="120.000"><ele>410</ele><time>2026-12-01T08:15:00Z</time></trkpt>
    <trkpt lat="30.040" lon="120.000"><ele>250</ele><time>2026-12-01T08:20:00Z</time></trkpt>
  </trkseg></trk></gpx>`;
  await StickerUI6.addFiles([{ name: 'mid-cp.gpx', text: async () => multiPtGpx }]);
  ok(cpPosRangeEl.min === '0' && cpPosRangeEl.max === '4' && cpPosRangeEl.value === '2', '载入 5 点轨迹后 CP 定位滑块默认居中点 idx=2', { min: cpPosRangeEl.min, max: cpPosRangeEl.max, value: cpPosRangeEl.value });
  ok(miniProfEl.innerHTML.includes('#0ea5e9'), '迷你海拔剖面渲染中间定位游标');

  cpNameEl.value = '终点打卡';
  StickerUI6.addCpAt('end');
  cpNameEl.value = '起点打卡';
  StickerUI6.addCpAt('start');

  // 1) 通过里程输入定位到约 1.11km (idx=1) 并添加中间 CP
  StickerUI6.setCpKm(1.11, false);
  ok(cpPosRangeEl.value === '1', '输入里程 1.11km 精准定位至 idx=1', cpPosRangeEl.value);
  cpNameEl.value = '补水站';
  const cpMid1 = StickerUI6.addCpAt('cursor');
  ok(cpMid1 && cpMid1.idx === 1 && cpMid1.name === '补水站', '在中间位置 idx=1 添加 CP「补水站」', cpMid1);

  // 2) 通过地图点击定位到第 4 点 (lat 30.030 -> idx=3) 并添加另一个中间 CP
  ok(cpMapClicks.length > 0, 'stkMap 已注册点击选点事件');
  cpMapClicks[cpMapClicks.length - 1]({ latlng: { lat: 30.0301, lng: 120.000 } });
  ok(cpPosRangeEl.value === '3', '点击地图轨迹吸附至中间点 idx=3', cpPosRangeEl.value);
  cpNameEl.value = '山顶垭口';
  const cpMid2 = StickerUI6.addCpAt('cursor');
  ok(cpMid2 && cpMid2.idx === 3 && cpCountEl.textContent === '(4/4)', '累计添加 4 个 CP (含 2 个中间点)', cpCountEl.textContent);

  // 验证按轨迹序排列（起点 → 补水站 → 山顶垭口 → 终点）
  const chipOrder = [...cpListEl.innerHTML.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
  ok(JSON.stringify(chipOrder) === JSON.stringify(['起点打卡', '补水站', '山顶垭口', '终点打卡']), 'CP 列表按轨迹里程自动排序', chipOrder);

  // 切换勾选与删除中间 CP
  StickerUI6.toggleCp(cpMid1.id, false);
  ok(cpCountEl.textContent === '(3/4)', '取消勾选中间 CP 后生效计数更新为 (3/4)', cpCountEl.textContent);
  StickerUI6.removeCp(cpMid1.id);
  ok(cpCountEl.textContent === '(3/3)', '删除中间 CP 后计数更新为 (3/3)', cpCountEl.textContent);

  // [9.6] 起终点与中间点、内置 CP 点重命名及全链路同步（芯片/海拔图/地图标注/画布）
  const findCpId = (name) => cpListEl.innerHTML.match(new RegExp(`data-cp-id="([^"]+)"(?:(?!data-cp-id=)[\\s\\S])*?<span>${name}</span>`))?.[1];
  const cpStart0 = findCpId('起点打卡');
  const cpEnd0 = findCpId('终点打卡');
  ok(!!cpStart0 && !!cpEnd0 && !!cpMid2?.id, '起点/终点/中间点均生成可编辑 CP 芯片与编辑按钮', { cpStart0, cpEnd0, hasEditBtn: cpListEl.innerHTML.includes('stk-cp-edit') });

  // 原地进入编辑 → 取消恢复 → 提交重命名 → 同步列表/迷你海拔/地图标注
  ok(StickerUI6.startRenameCp(cpStart0) === true && cpListEl.innerHTML.includes('id="stkCpRenameInp"') && cpListEl.innerHTML.includes('value="起点打卡"'), '点击起点 CP 进入原地重命名编辑态', cpListEl.innerHTML);
  StickerUI6.cancelRenameCp();
  ok(!cpListEl.innerHTML.includes('id="stkCpRenameInp"') && cpListEl.innerHTML.includes('<span>起点打卡</span>'), '取消编辑退出输入态并保持原名称');

  StickerUI6.startRenameCp(cpStart0);
  cpTooltips.length = 0;
  StickerUI6.commitRenameCp(cpStart0, '  松坪沟游客中心  ');
  ok(cpListEl.innerHTML.includes('<span>松坪沟游客中心</span>'), '提交起点 CP 重命名后列表芯片即时更新为「松坪沟游客中心」');
  ok(miniProfEl.innerHTML.includes('<title>松坪沟游客中心</title>'), '迷你海拔图同步更新起点 CP 名称提示');
  ok(cpTooltips.includes('松坪沟游客中心'), '地图标注同步更新起点 CP 名称', cpTooltips);

  // 空名称输入不覆盖原名
  StickerUI6.startRenameCp(cpEnd0);
  StickerUI6.commitRenameCp(cpEnd0, '   ');
  ok(cpListEl.innerHTML.includes('<span>终点打卡</span>'), '空白输入提交不覆盖原终点名称');

  // 终点 CP 与中间 CP 直接重命名
  cpTooltips.length = 0;
  StickerUI6.renameCp(cpEnd0, '云顶终点营地');
  StickerUI6.renameCp(cpMid2.id, '牛背山垭口');
  const renamedOrder = [...cpListEl.innerHTML.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
  ok(JSON.stringify(renamedOrder) === JSON.stringify(['松坪沟游客中心', '牛背山垭口', '云顶终点营地']), '起终点与中间 CP 全部支持重命名且保持轨迹序', renamedOrder);
  ok(cpTooltips.includes('云顶终点营地') && cpTooltips.includes('牛背山垭口'), '终点与中间 CP 重命名同步更新地图标注', cpTooltips);

  // 重复点击 + 标起点 S / + 标终点 E：留空不新增重复点而是进入原地重命名；填名则直接更新起终点名称
  cpNameEl.value = '新起点大本营';
  const updatedStart = StickerUI6.addCpAt('start');
  ok(updatedStart && updatedStart.id === cpStart0 && updatedStart.name === '新起点大本营' && cpCountEl.textContent === '(3/3)', '填名后再点「+ 标起点 S」直接更新起点名称且不生成重复点位', { updatedStart, count: cpCountEl.textContent });
  cpNameEl.value = '';
  const reClickedEnd = StickerUI6.addCpAt('end');
  ok(reClickedEnd && reClickedEnd.id === cpEnd0 && cpCountEl.textContent === '(3/3)' && cpListEl.innerHTML.includes('id="stkCpRenameInp"'), '留空再点「+ 标终点 E」不重复添加而直接进入该终点 CP 重命名');
  StickerUI6.cancelRenameCp();

  // 空输入框首次标起点 S / 终点 E 默认命名为「起点」/「终点」并支持重命名，且 GPX 内置 CP (manual=false) 也支持重命名
  const wptGpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1">
    <wpt lat="30.020" lon="120.000"><name>内置补给站</name><ele>320</ele></wpt>
    <trk><name>带内置点</name><trkseg>
      <trkpt lat="30.000" lon="120.000"><ele>100</ele><time>2026-12-01T08:00:00Z</time></trkpt>
      <trkpt lat="30.020" lon="120.000"><ele>320</ele><time>2026-12-01T08:10:00Z</time></trkpt>
      <trkpt lat="30.040" lon="120.000"><ele>250</ele><time>2026-12-01T08:20:00Z</time></trkpt>
    </trkseg></trk>
  </gpx>`;
  await StickerUI6.addFiles([{ name: 'wpt-rename.gpx', text: async () => wptGpx }]);
  cpNameEl.value = '';
  const defStart = StickerUI6.addCpAt('start');
  const defEnd = StickerUI6.addCpAt('end');
  ok(defStart && defStart.name === '起点' && defEnd && defEnd.name === '终点', '输入框留空点击「+ 标起点 S」「+ 标终点 E」默认命名为起点/终点', { s: defStart?.name, e: defEnd?.name });
  const wptId = findCpId('内置补给站');
  ok(!!wptId, '识别 GPX 内置 CP 芯片');
  StickerUI6.renameCp(wptId, '自定义内置点');
  StickerUI6.renameCp(defStart.id, '出发广场');
  StickerUI6.renameCp(defEnd.id, '终点门楼');
  const wptOrder = [...cpListEl.innerHTML.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
  ok(JSON.stringify(wptOrder) === JSON.stringify(['出发广场', '自定义内置点', '终点门楼']), '起点/内置/终点三类 CP 均支持重命名并同步更新', wptOrder);
}

console.log('\n[10] FIT 裁剪与拆分撤销（草稿调整 / 应用裁剪 / 切点编辑 / 列表拆分 / 全屏 / 快捷键安全边界）');
{
  const FIT4 = require('../www/fit.js');
  const elMap4 = new Map();
  const makeClassList4 = (init = []) => {
    const set = new Set(init);
    return {
      add: (...xs) => xs.forEach(x => set.add(x)),
      remove: (...xs) => xs.forEach(x => set.delete(x)),
      toggle: (x, force) => { const next = force !== undefined ? !!force : !set.has(x); if (next) set.add(x); else set.delete(x); return next; },
      contains: x => set.has(x),
    };
  };
  const makeEl4 = (id, tag = 'div', initCls = []) => {
    const listeners = new Map();
    const el = {
      id, tagName: tag.toUpperCase(), nodeType: 1, style: {}, dataset: {}, value: '', type: tag === 'input' ? 'text' : '',
      disabled: false, title: '', isContentEditable: false,
      classList: makeClassList4(initCls), children: [], parentElement: null,
      clientWidth: 640, clientHeight: 400, offsetHeight: 40,
      _innerHTML: '', _textContent: '',
      set innerHTML(v) {
        this._innerHTML = String(v || '');
        if (id === 'fitCropBar') {
          this._fcRange = makeEl4('fcRange', 'span');
          this._fcMeta = makeEl4('fcMeta', 'span');
          this._fcSegs = makeEl4('fcSegs', 'span');
          this._fcCutCount = makeEl4('fcCutCount', 'b');
          this._fcN = makeEl4('fcN', 'b');
          this._fcApplyAll = makeEl4('fcApplyAll', 'button');
          this._fcApplyAll.disabled = /fc-apply-all"[^>]*disabled/.test(this._innerHTML);
          this._fcApplyAll.querySelector = s => s === '.fc-n' ? this._fcN : null;
          this._fcUndo = makeEl4('fcUndo', 'button');
          this._fcUndo.disabled = /fc-undo"[^>]*disabled/.test(this._innerHTML);
        }
      },
      get innerHTML() { return this._innerHTML; },
      set textContent(v) { this._textContent = String(v ?? ''); },
      get textContent() { return this._textContent; },
      appendChild(child) {
        if (child) {
          if (child.parentElement && child.parentElement !== this && child.parentElement.children) {
            child.parentElement.children = child.parentElement.children.filter(c => c !== child);
          }
          child.parentElement = this;
          this.children.push(child);
        }
        return child;
      },
      remove() {
        if (this.parentElement && this.parentElement.children) {
          this.parentElement.children = this.parentElement.children.filter(c => c !== this);
        }
        this.parentElement = null;
      },
      insertAdjacentElement(_pos, node) { return this.appendChild(node); },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      dispatchEvent(ev) { for (const fn of (listeners.get(ev.type) || [])) fn(ev); },
      setAttribute() {},
      closest: () => null,
      querySelector(sel) {
        if (id === 'fitCropBar') {
          if (sel === '.fc-range') return this._innerHTML ? this._fcRange : null;
          if (sel === '.fc-meta') return this._fcMeta;
          if (sel === '.fc-segs') return this._fcSegs;
          if (sel === '.fc-cutcount') return this._fcCutCount;
          if (sel === '.fc-n') return this._fcN;
          if (sel === '.fc-apply-all') return this._fcApplyAll;
          if (sel === '.fc-undo') return this._fcUndo;
        }
        if (sel === '.tm-fs-head') return this._fsHead || null;
        if (sel === '.tm-fs-map') return this._fsMap || null;
        if (sel === '.tm-fs-extra') return this._fsExtra || null;
        if (sel === '.tm-full button') return this._fullBtn || null;
        if (sel === '.tm-tiles') return this._tiles || null;
        if (sel === '.tm-files') return this.children.find(c => c.classList && c.classList.contains('tm-files')) || null;
        if (sel === '.tm-float-ele') return this.children.find(c => c.classList && c.classList.contains('tm-float-ele')) || null;
        if (sel === '.fit-ele-body') return this._eleBody || (this._eleBody = makeEl4(''));
        if (sel === 'svg' || sel.startsWith('.pc-') || sel === '.prof-tip') return makeEl4('');
        return null;
      },
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ width: 400, height: 300, left: 0, top: 0 }),
    };
    if (id) elMap4.set(id, el);
    return el;
  };

  const tabFitEl = makeEl4('tab-fit', 'div', ['view', 'active']);
  const fitUndoBtnEl = makeEl4('fitUndoBtn', 'button'); fitUndoBtnEl.disabled = true;
  const fitSplitUndoBtnEl = makeEl4('fitSplitUndoBtn', 'button'); fitSplitUndoBtnEl.disabled = true;
  const fitSplitModeEl = makeEl4('fitSplitMode', 'select'); fitSplitModeEl.value = 'gap';
  const fitSplitGapEl = makeEl4('fitSplitGap', 'input'); fitSplitGapEl.type = 'number'; fitSplitGapEl.value = '300';
  const fitSplitCountEl = makeEl4('fitSplitCount', 'input'); fitSplitCountEl.type = 'number'; fitSplitCountEl.value = '2';
  const fitCropBarEl = makeEl4('fitCropBar', 'div');
  const fitMapWrapEl = makeEl4('fitMapWrap', 'div');
  const fitMapEl = makeEl4('fitMap', 'div');
  fitMapWrapEl.appendChild(fitMapEl);
  for (const id of ['fitFileList', 'fitInput', 'fitPanel', 'fitOpSplit', 'fitOpCombine', 'fitOpUpload', 'fitOpMini', 'fitCombineHint', 'fitSplitTarget', 'fitStripTarget', 'fitConvertTarget', 'fitImportTarget', 'fitImportSrc', 'fitUploadTarget', 'fitEleCard', 'fitEleProfile', 'fitEleStats', 'fitProfileMenuBtn', 'fitGapRow', 'fitCountRow', 'fitCropToggle', 'fitSplitToggle']) {
    makeEl4(id, 'div');
  }
  const bodyEl4 = makeEl4('body');
  let modalOpen = false;
  const docListeners4 = new Map();
  const doc4 = {
    activeElement: null,
    body: bodyEl4,
    scripts: [],
    getElementById: id => elMap4.get(id) || null,
    createElement: tag => {
      const el = makeEl4('', tag);
      if (tag === 'div') {
        el._fsHead = makeEl4('', 'div');
        el._fsMap = makeEl4('', 'div');
        el._fsExtra = makeEl4('', 'div');
        el._fullBtn = makeEl4('', 'button');
      }
      return el;
    },
    querySelector: sel => {
      if (sel === '.modal-mask.show') return modalOpen ? makeEl4('modal') : null;
      if (sel === '.tm-shell') return bodyEl4.children.find(c => c.classList && c.classList.contains('tm-shell')) || null;
      if (sel === '.tm-files') return bodyEl4.querySelector('.tm-files');
      return null;
    },
    querySelectorAll: () => [],
    addEventListener(ev, fn) { if (!docListeners4.has(ev)) docListeners4.set(ev, []); docListeners4.get(ev).push(fn); },
  };
  const win4 = { addEventListener(){}, ResizeObserver: class { observe(){} disconnect(){} } };
  const ls4 = { getItem: () => null, setItem(){} };
  const toasts4 = [];

  let activeMapInst4 = null;
  let activeHandles4 = [];
  let activeCuts4 = [];
  const makeMapInst4 = (host) => {
    const mapHandlers = new Map();
    const inst = {
      _container: host,
      remove(){}, invalidateSize(){}, setView(){}, fitBounds(){}, zoomIn(){}, zoomOut(){},
      getCenter: () => ({ lat: 30, lng: 120 }), getZoom: () => 12, getContainer: () => host, addLayer(){},
      on(ev, fn) { if (!mapHandlers.has(ev)) mapHandlers.set(ev, []); mapHandlers.get(ev).push(fn); },
      off(ev, fn) { if (mapHandlers.has(ev)) mapHandlers.set(ev, mapHandlers.get(ev).filter(f => f !== fn)); },
      _fire(ev, payload) { for (const fn of [...(mapHandlers.get(ev) || [])]) fn(payload); },
    };
    activeMapInst4 = inst;
    return inst;
  };
  const L4 = {
    map: host => makeMapInst4(host),
    tileLayer: () => { const tl = { addTo: () => tl, remove(){} }; return tl; },
    polyline: () => { const pl = { addTo: () => pl, remove(){} }; return pl; },
    marker: (latlng, opts = {}) => {
      const mHandlers = new Map();
      let cur = { lat: latlng[0], lng: latlng[1] };
      const m = {
        _opts: opts,
        addTo: () => m,
        remove() {
          activeHandles4 = activeHandles4.filter(x => x !== m);
          activeCuts4 = activeCuts4.filter(x => x !== m);
        },
        bindTooltip: () => m,
        on(ev, fn) { if (!mHandlers.has(ev)) mHandlers.set(ev, []); mHandlers.get(ev).push(fn); return m; },
        getLatLng: () => cur,
        _dragTo(lat, lon) {
          for (const fn of (mHandlers.get('dragstart') || [])) fn();
          cur = { lat, lng: lon };
          for (const fn of (mHandlers.get('drag') || [])) fn();
          for (const fn of (mHandlers.get('dragend') || [])) fn();
        },
        _click() {
          for (const fn of (mHandlers.get('click') || [])) fn({ originalEvent: {} });
        },
      };
      if (opts.icon && typeof opts.icon.className === 'string') {
        const clsList = opts.icon.className.split(/\s+/);
        if (clsList.includes('tm-s') || clsList.includes('tm-e')) activeHandles4.push(m);
        if (clsList.includes('tm-c')) activeCuts4.push(m);
      }
      return m;
    },
    divIcon: o => o,
    latLngBounds: () => ({ pad: () => ({}) }),
    control: o => ({ options: {}, onAdd: null, addTo(){}, ...(o || {}) }),
    DomUtil: { create: () => makeEl4('') },
    DomEvent: { disableClickPropagation(){}, disableScrollPropagation(){}, stopPropagation(){} },
  };
  const loadFitCtx = (file, extra = {}) => {
    const keys = ['L', 'document', 'localStorage', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'toast', 't', 'escapeHtml', 'chartColors', 'currentLang', 'apiGet', 'appConfirm3', ...Object.keys(extra)];
    const vals = [L4, doc4, ls4, win4, win4.ResizeObserver, fn => { fn(); return 1; }, () => {}, () => ({ bottom: '14' }), (m, okFlg) => toasts4.push({ m, okFlg }), k => k, s => String(s), () => ({ viz: '#00b3a4', muted: '#888', border: '#ccc', brand: '#fc4c02' }), 'zh', async () => ({}), async () => 'third', ...Object.values(extra)];
    const src = read(file).replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;';
    return new Function(...keys, src)(...vals);
  };
  const TrackMap4 = loadFitCtx('../www/trackmap.js');
  const FitUI4 = loadFitCtx('../www/fit-ui.js', { FIT: FIT4, TrackMap: TrackMap4 });

  // 构造含 6 个采样点且中间带 ≥600s 断点的合法 FIT 文件
  const SEMI4 = Math.pow(2, 31) / 180;
  const recFields4 = [
    { num: 253, size: 4, base: 6 }, { num: 0, size: 4, base: 5 },
    { num: 1, size: 4, base: 5 }, { num: 2, size: 2, base: 4 }, { num: 5, size: 4, base: 6 },
  ];
  const fidFields4 = [
    { num: 0, size: 1, base: 0 }, { num: 1, size: 2, base: 4 },
    { num: 2, size: 2, base: 4 }, { num: 4, size: 4, base: 6 },
  ];
  const coords4 = [
    [30.000, 120.000, 1165000000, 0],
    [30.005, 120.005, 1165000060, 70000],
    [30.010, 120.010, 1165000120, 140000],
    [30.020, 120.020, 1165000800, 280000], // +680s 断点
    [30.025, 120.025, 1165000860, 350000],
    [30.030, 120.030, 1165000920, 420000],
  ];
  const buildSampleFit = (tOffset = 0) => {
    const msgs = [
      { type: 'def', local: 0, global: 0, fields: fidFields4 },
      { type: 'data', local: 0, global: 0, fields: fidFields4, data: { 0: 4, 1: 1, 2: 1000, 4: 1165000000 + tOffset } },
      { type: 'def', local: 1, global: 20, fields: recFields4 },
      ...coords4.map(([la, lo, ts, dist], idx) => ({
        type: 'data', local: 1, global: 20, fields: recFields4,
        data: { 253: ts + tOffset, 0: Math.round(la * SEMI4), 1: Math.round(lo * SEMI4), 2: 3000 + idx * 10, 5: dist },
      })),
    ];
    FIT4.tagDefs({ messages: msgs });
    return FIT4.serialize(msgs);
  };
  const fitBufA = buildSampleFit(0).slice().buffer;
  const fitBufB = buildSampleFit(10000).slice().buffer;

  const fireKey4 = (opts) => {
    let prevented = false;
    const ev = {
      key: 'z', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, defaultPrevented: false,
      target: bodyEl4, preventDefault() { prevented = true; }, ...opts,
    };
    for (const fn of (docListeners4.get('keydown') || [])) fn(ev);
    return prevented;
  };

  FitUI4.init();
  ok(!FitUI4.canUndo() && fitUndoBtnEl.disabled && fitSplitUndoBtnEl.disabled, '初始无操作历史时禁用撤销按钮且 canUndo=false');
  await FitUI4.addFiles([
    { name: 'ride-a.fit', arrayBuffer: async () => fitBufA },
    { name: 'ride-b.fit', arrayBuffer: async () => fitBufB },
  ]);

  // 10.1 裁剪草稿区间拖拽调整 + 重置 + Ctrl+Z / Cmd+Z 撤销
  await FitUI4.toggleCrop();
  ok(activeHandles4.length === 2, '进入地图裁剪生成 S/E 两个可拖端点', activeHandles4.length);
  activeHandles4[0]._dragTo(coords4[1][0], coords4[1][1]); // S -> idx 1
  activeHandles4[1]._dragTo(coords4[4][0], coords4[4][1]); // E -> idx 4
  let opened4 = FitUI4.listOpenedFiles();
  ok(opened4[0].cropRange && opened4[0].cropRange.i0 === 1 && opened4[0].cropRange.i1 === 4, '拖放 S/E 端点更新裁剪草稿区间为 1..4', opened4[0].cropRange);
  ok(FitUI4.canUndo() && !fitUndoBtnEl.disabled && !fitCropBarEl.querySelector('.fc-undo').disabled, '拖放裁剪端点后头部与裁剪条撤销按钮同步启用');

  FitUI4.cropReset();
  ok(!FitUI4.listOpenedFiles()[0].hasCropDraft, '点击重置清空当前裁剪草稿');
  const prevReset = fireKey4({ ctrlKey: true, key: 'z' });
  opened4 = FitUI4.listOpenedFiles();
  ok(prevReset && opened4[0].cropRange && opened4[0].cropRange.i0 === 1 && opened4[0].cropRange.i1 === 4, 'Ctrl+Z 撤销重置并恢复草稿区间 1..4', opened4[0].cropRange);

  const prevCmd = fireKey4({ metaKey: true, key: 'Z' });
  opened4 = FitUI4.listOpenedFiles();
  ok(prevCmd && opened4[0].cropRange && opened4[0].cropRange.i0 === 1 && opened4[0].cropRange.i1 === 5, 'Cmd+Z 撤销上一步 E 端点拖拽，恢复区间 1..5', opened4[0].cropRange);

  // 10.2 确认裁剪（应用此文件 & 全部应用）+ 撤销恢复字节/文件名/草稿与模式
  FitUI4.cropApply();
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4[0].name === 'ride-a-crop.fit' && opened4[0].sum.points === 5 && !opened4[0].hasCropDraft, '应用此文件后字节与文件名更新为 ride-a-crop.fit (5点)', opened4[0]);
  ok(fireKey4({ ctrlKey: true, key: 'z' }), 'Ctrl+Z 触发撤销已应用的单文件裁剪');
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4[0].name === 'ride-a.fit' && opened4[0].sum.points === 6 && opened4[0].cropRange && opened4[0].cropRange.i0 === 1 && opened4[0].cropRange.i1 === 5, '撤销单文件裁剪后完整恢复原文件字节、原文件名与待应用草稿', opened4[0]);

  FitUI4.cropApplyAll();
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4[0].name === 'ride-a-crop.fit' && opened4[0].sum.points === 5 && fitCropBarEl.style.display === 'none', '全部应用落盘并退出裁剪模式', opened4[0]);
  ok(!fitUndoBtnEl.disabled && fireKey4({ ctrlKey: true, key: 'z' }), '退出裁剪后仍可通过头部按钮或 Ctrl+Z 撤销全部应用');
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4[0].name === 'ride-a.fit' && opened4[0].sum.points === 6 && fitCropBarEl.style.display !== 'none', '撤销全部应用后恢复原文件并自动回到裁剪模式', opened4[0]);

  // 10.3 地图拆分（点选/建议/拖拽/删除/重置切点 + 切分入列表）+ 撤销
  await FitUI4.toggleSplit(); // 由裁剪切到拆分
  activeMapInst4._fire('click', { latlng: { lat: coords4[2][0], lng: coords4[2][1] } }); // 加切点 idx=2
  ok(activeCuts4.length === 1, '地图点击新增 1 个切点', activeCuts4.length);
  FitUI4.splitSuggest(); // 自动建议断点 idx=3
  ok(activeCuts4.length === 2, '建议断点补充断点切点至 2 个', activeCuts4.length);
  activeCuts4[1]._dragTo(coords4[4][0], coords4[4][1]); // 拖切点 c3 -> 4
  FitUI4.splitClearCuts();
  ok(activeCuts4.length === 0, '清空切点后切点数归零');
  fireKey4({ ctrlKey: true, key: 'z' });
  ok(activeCuts4.length === 2, 'Ctrl+Z 撤销清空切点并恢复 2 个切点', activeCuts4.length);
  fireKey4({ ctrlKey: true, key: 'z' }); // 撤销拖动 c3->4

  const selBeforeSplit = FitUI4.listOpenedFiles().find(f => f.isSelected)?.id;
  FitUI4.splitGo('list');
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4.length === 5 && opened4.some(f => f.name === 'ride-a-part1.fit') && opened4[opened4.length - 1].isSelected, '地图切分入列表生成 3 段新文件并选中最后一段', opened4.map(f => [f.name, f.isSelected]));
  fireKey4({ ctrlKey: true, key: 'z' });
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4.length === 2 && opened4.find(f => f.isSelected)?.id === selBeforeSplit, '撤销地图切分入列表后移除衍生文件并恢复原选中状态', opened4);

  // 10.4 全屏模式下撤销兼容（按钮 + Ctrl+Z）
  const stFs4 = TrackMap4.state('fitMap');
  TrackMap4.toggleFullscreen(stFs4);
  await new Promise(r => setTimeout(r, 520));
  ok(stFs4.fullscreen === true && fitCropBarEl.parentElement === stFs4.fsShell.querySelector('.tm-fs-head'), '全屏拆分模式下裁剪/拆分条挂入全屏头部');
  const cutsBeforeFsClick = activeCuts4.length;
  activeCuts4[0]._click(); // 删除 1 个切点
  ok(activeCuts4.length === cutsBeforeFsClick - 1, '全屏模式下点击切点可删除切点', activeCuts4.length);
  ok(fireKey4({ ctrlKey: true, key: 'z' }) && activeCuts4.length === cutsBeforeFsClick && stFs4.fullscreen === true, '全屏模式下 Ctrl+Z 可撤销切点变更且保持全屏');
  fireKey4({ key: 'Escape', code: 'Escape' });
  await new Promise(r => setTimeout(r, 60));
  ok(stFs4.fullscreen === false, '按 Esc 退出 FIT 全屏模式成功');
  await FitUI4.toggleSplit(); // 退出拆分回到普通视图

  // 10.5 面板「拆分 -> 应用到列表」与撤销
  FitUI4.selectFile(0);
  const selBeforePanelSplit = FitUI4.listOpenedFiles().find(f => f.isSelected)?.id;
  FitUI4.runSplit('list');
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4.length === 4 && opened4.some(f => f.name === 'ride-a-part1.fit') && opened4[opened4.length - 1].isSelected, '面板按断点拆分入列表新增 2 个分段文件并选中最后一段', opened4.map(f => f.name));
  ok(FitUI4.undo() === true, '调用 FitUI.undo() 撤销面板拆分');
  opened4 = FitUI4.listOpenedFiles();
  ok(opened4.length === 2 && opened4.find(f => f.isSelected)?.id === selBeforePanelSplit, '撤销面板拆分后文件列表与选中状态准确恢复');

  // 10.6 快捷键安全边界（输入框聚焦 / 非 FIT 页签 / 弹窗打开 / Shift+Z 均不拦截）
  activeHandles4.length = 0;
  await FitUI4.toggleCrop();
  activeHandles4[0]._dragTo(coords4[2][0], coords4[2][1]);
  const draftSnap = FitUI4.listOpenedFiles()[0].cropRange;
  doc4.activeElement = fitSplitGapEl;
  const pInput = fireKey4({ ctrlKey: true, key: 'z', target: fitSplitGapEl });
  ok(!pInput && FitUI4.listOpenedFiles()[0].cropRange?.i0 === draftSnap?.i0, '输入框聚焦时 Ctrl+Z 不拦截浏览器原生撤销', { pInput, draftSnap });

  const taEl = makeEl4('chatText', 'textarea');
  doc4.activeElement = taEl;
  const pTa = fireKey4({ ctrlKey: true, key: 'z', target: taEl });
  ok(!pTa && FitUI4.listOpenedFiles()[0].cropRange?.i0 === draftSnap?.i0, '文本域聚焦时 Ctrl+Z 不拦截浏览器原生撤销', { pTa, draftSnap });

  doc4.activeElement = bodyEl4;
  tabFitEl.classList.remove('active');
  const pOtherTab = fireKey4({ ctrlKey: true, key: 'z', target: bodyEl4 });
  ok(!pOtherTab && FitUI4.listOpenedFiles()[0].cropRange?.i0 === draftSnap?.i0, '离开 FIT 页签后 Ctrl+Z 不触发 FIT 撤销', { pOtherTab, draftSnap });
  tabFitEl.classList.add('active');

  modalOpen = true;
  const pModal = fireKey4({ ctrlKey: true, key: 'z', target: bodyEl4 });
  ok(!pModal && FitUI4.listOpenedFiles()[0].cropRange?.i0 === draftSnap?.i0, '弹窗打开时 Ctrl+Z 不误触发底层 FIT 撤销', { pModal, draftSnap });
  modalOpen = false;

  const pShift = fireKey4({ ctrlKey: true, shiftKey: true, key: 'z', target: bodyEl4 });
  ok(!pShift && FitUI4.listOpenedFiles()[0].cropRange?.i0 === draftSnap?.i0, 'Ctrl+Shift+Z 不被当作撤销拦截', { pShift, draftSnap });
}

console.log('\n=== ' + pass + ' 通过 / ' + fail + ' 失败 ===');
process.exit(fail ? 1 : 0);
