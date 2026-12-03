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
  ['../www/fit-ui.js', 'FitUI', ['init', 'toggleCrop', 'cropApply', 'cropReset', 'openManualEle', 'runManualEle']],
  ['../www/sticker.js', 'Sticker', ['parseFitTrack', 'parseGpxTrack', 'parseDbActivity', 'computeStats', 'elevationInfo', 'edgeElevations', 'kmRangeForIndices', 'manualCalibrateElevation', 'restoreElevation', 'formatMetric', 'resolveMetricList', 'normalizeHexColor', 'resolveRouteColor', 'colorLuminance', 'calcPhotoOutputSpec', 'clampRenderScale', 'fitStageFrameSize', 'calcPhotoStickerBox', 'measureCanvasVisualCenter', 'snapDragCenter', 'renderCanvas', 'PRESETS', 'BRAND_STYLES', 'FONTS', 'COLORS']],
  ['../www/sticker-ui.js', 'StickerUI', ['init', 'addFiles', 'openDbPicker', 'importDbActivity', 'onSliderInput', 'resetCrop', 'openManualEle', 'restoreElevation', 'setEleOverride', 'clearEleOverrides', 'setPreset', 'setBrand', 'setFont', 'setColor', 'setCustomColor', 'activateCustomColor', 'onCustomHexInput', 'commitCustomHex', 'setEditTarget', 'setTransform', 'resetTransform', 'setPhotoAspect', 'setInspectorTab', 'togglePicker', 'toggleWidePreview', 'toggleCp', 'addCpAt', 'removeCp', 'exportPng', 'exportComposedPhoto', 'copyComposedPhoto', 'copyPng', 'ensureVisible']],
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
          clearRect() {}, save() {}, restore() {}, scale() {}, translate() {},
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
  const doc2 = {
    activeElement: null,
    getElementById: id => elMap.get(id) || null,
    createElement: tag => makeEl('dyn-' + Math.random().toString(36).slice(2, 6), tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    body: makeEl('body'),
    scripts: [],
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
}

console.log('\n=== ' + pass + ' 通过 / ' + fail + ' 失败 ===');
process.exit(fail ? 1 : 0);
