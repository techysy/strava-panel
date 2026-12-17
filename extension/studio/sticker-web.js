/* ============================================================================
 * Strava Sticker Studio — Standalone Static Runtime Glue
 * 主题/多语言/本地示例路线/移动端交互/Safari 导出兼容/海拔校准弹窗
 * ==========================================================================*/

window.STICKER_STANDALONE = true;

let currentLang = (() => {
  try {
    const saved = localStorage.getItem('sp-stk-lang');
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {}
  return /^en/i.test(navigator.language || '') ? 'en' : 'zh';
})();

let currentThemeMode = (() => {
  try {
    const saved = localStorage.getItem('sp-stk-theme-mode');
    if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved;
  } catch {}
  return 'auto';
})();

const I18N = {
  zh: {
    app_title: '透明运动数据贴图',
    app_sub: '免凭据全运动 · 骑行/跑步/徒步/游泳 FIT/GPX 本地裁切与照片合成',
    stk_title: '透明 PNG 贴图',
    stk_hint: '支持骑行、跑步、越野、徒步、游泳等全运动 FIT / GPX 文件——无需 Strava API 凭据或登录，直接精细裁切赛段并重算距离、爬升、均速/配速、功率与步频/踏频，一键导出透明背景 PNG 或直接合成照片（纯浏览器本地处理，不上传服务器）。',
    stk_emptyTitle: '选择或拖入 FIT / GPX 文件，生成透明数据贴图',
    stk_emptyBody: '支持精细裁切独立爬坡或间歇赛段，实时计算距离、爬升、均速/配速、功率与心率，导出真透明 PNG 或叠加照片一键保存。',
    stk_addCard: '选择 FIT / GPX 文件',
    stk_addSub: '支持 .fit / .gpx 拖放或切换',
    stk_trySample: '试一试示例路线',
    stk_onlyFitGpx: '仅支持 .fit 或 .gpx 文件',
    stk_croppedTag: '已裁切赛段',
    stk_cropCard: '赛段精细裁切',
    stk_cropTip: '可拖动地图 S/E 端点或下方滑块，精确截取独立赛段',
    stk_metrics: '展示指标（按裁切段重算）',
    stk_metricsCollapse: '收起',
    stk_metricsExpand: '展开',
    stk_metricsSelected: '已选 {n} 项',
    stk_preview: '贴图预览',
    stk_foldPreview: '收起预览',
    stk_unfoldPreview: '展开预览',
    stk_eleCalibBtn: '海拔校准',
    stk_eleRestore: '恢复原高程',
    stk_eleApply: '应用到贴图',
    stk_eleManualDone: '已校准 {n} 个轨迹点高程并刷新贴图',
    stk_eleRestored: '已恢复原始轨迹高程',
    stk_eleNoPts: '当前路线无可用轨迹点，可直接在下方手动覆盖爬升数值',
    stk_eleQuickLbl: '爬升校准',
    stk_eleGainIn: '累计爬升 (m)',
    stk_maxEleIn: '最高海拔 (m)',
    stk_eleOverrideReset: '还原',
    stk_eleOverrideCleared: '已还原自动重算数值',
    stk_eleTagTrack: '已校准轨迹高程',
    stk_eleTagManual: '已手动覆盖',
    stk_eleTagBoth: '轨迹已校 · 手动覆盖',
    stk_bgChecker: '透明格',
    stk_bgDark: '深色',
    stk_bgLight: '浅色',
    stk_bgPhoto: '选照片试贴',
    stk_changePhoto: '换照片',
    stk_wideOn: '加宽画布',
    stk_wideOff: '标准宽度',
    stk_fullPreviewOn: '全屏预览',
    stk_fullPreviewOff: '退出全屏',
    stk_tuneSticker: '整张贴图',
    stk_photoAspect: '照片画幅',
    stk_photoOrig: '原图比例',
    stk_tabStyle: '样式与微调',
    stk_tabCrop: '地图裁切与指标',
    stk_goCrop: '地图裁切/改指标 →',
    stk_goStyle: '← 返回样式',
    stk_secAppearance: '版式与配色',
    stk_secLayout: '画幅与显示',
    stk_secTune: '位置微调',
    stk_photoNote: '照片合成模式：单指拖拽移动位置，双指捏合或滚轮缩放，下方可直接导出或保存合成照片。',
    stk_exportPhoto: '导出合成图',
    stk_copyPhoto: '复制合成图',
    stk_exportPhotoOk: '已导出合成照片',
    stk_copyPhotoOk: '合成照片已复制到剪贴板',
    stk_bgExportNote: '注：背景仅作预览对照，导出与复制的 PNG 始终为真透明背景（Alpha=0）。',
    stk_preset: '版式',
    stk_brandLbl: '品牌标',
    stk_fontLbl: '字体',
    stk_routeColor: '轨迹色',
    stk_textStyle: '文字风',
    stk_customColor: '自定义',
    stk_customColorPick: '打开取色器选择自定义颜色',
    stk_customColorUse: '点击激活当前自定义颜色',
    stk_customColorHexTip: '输入十六进制色值（如 #38bdf8）',
    stk_customColorInvalid: '请输入有效的十六进制色值（如 #38bdf8 或 #3bf）',
    stk_themeLight: '纯白投影',
    stk_themeDark: '深黑浅晕',
    stk_themeGlass: '微磨砂卡',
    stk_aspect: '贴图画幅',
    stk_aspAuto: '自适应',
    stk_lw: '线宽',
    stk_thin: '细',
    stk_med: '中',
    stk_bold: '粗',
    stk_unit: '单位',
    stk_metric: '公制 km/m',
    stk_imperial: '英制 mi/ft',
    stk_spAuto: '自动',
    stk_spSpeed: '速度',
    stk_spPace: '配速',
    stk_nameLbl: '标题',
    stk_elemsLbl: '显示项',
    stk_titlePh: '赛段/活动标题（可留空）',
    stk_extraLbl: '样式参数',
    stk_extraTemp: '温度 (°C)',
    stk_extraStartTime: '开始时间',
    stk_locStyleRegionCity: '地区 + 城市',
    stk_locStyleCityStreet: '城市 + 街道',
    stk_locNamePh: '地点（如 南华镇）',
    stk_locCityPh: '城市 / 地点（如 成都市）',
    stk_locRegionPh: '地区（如 中国 · 四川省）',
    stk_locStreetPh: '街道 / 路名（如 梨花街）',
    stk_locStreetCityPh: '城市（如 成都市）',
    stk_locResolve: '自动识别',
    stk_locResolveFail: '未能从坐标识别地点（可手动填写）',
    stk_showRoute: '轨迹',
    stk_showStart: '起点',
    stk_showEnd: '终点',
    stk_showDate: '时间',
    stk_showCps: 'CP 点',
    stk_tuneLbl: '微调',
    stk_tuneRoute: '轨迹图形',
    stk_tuneText: '数据文字',
    stk_tuneScale: '大小',
    stk_tuneX: '左右',
    stk_tuneY: '上下',
    stk_tuneReset: '归位',
    stk_tuneTip: '预览区单指拖拽（近中心自动磁吸）· 双指捏合或滚轮缩放',
    stk_snapX: '水平居中',
    stk_snapY: '垂直居中',
    stk_snapBoth: '水平+垂直居中',
    stk_cpCard: '路书 CP 打卡点',
    stk_cpPh: '补给点/垭口/起终点名',
    stk_cpPos: '打卡点定位',
    stk_cpAddCur: '+ 添加此处 CP',
    stk_cpAddS: '+ 标起点 S',
    stk_cpAddE: '+ 标终点 E',
    stk_cpDefaultStart: '起点',
    stk_cpDefaultEnd: '终点',
    stk_cpRename: '重命名 CP',
    stk_cpRenameHint: '点击重命名',
    stk_cpPickHint: '拖动滑块、输入里程，或点击上方地图轨迹 / 海拔图定位后添加中间 CP',
    stk_cpPickPin: '待添加 CP · {km}',
    stk_cpAddAtKm: '+ 添加 CP ({km})',
    stk_cpEmpty: '文件未含内置 CP 点，可拖动定位滑块、输入里程或点击地图/海拔图后添加',
    stk_cpOut: '裁切外',
    stk_export: '导出透明 PNG',
    stk_copy: '复制 PNG',
    stk_exportOk: '已导出透明 PNG 贴图',
    stk_copyOk: '透明 PNG 已复制到剪贴板',
    stk_copyFail: '复制失败',
    stk_copyUnsupported: '当前浏览器不支持直接写入图片剪贴板，请使用导出功能',
    stk_rgbaNote: 'RGBA 真透明底',
    stk_iosSaveTitle: '保存贴图图片',
    stk_iosSaveTip: 'iPhone / iPad Safari 可长按上方图片选择「存储图像」保存到相册，或点击下方「系统分享 / 保存」。',
    stk_iosDownloadFile: '下载文件',
    stk_iosShareSave: '系统分享 / 保存',
    stk_sampleLoaded: '已加载示例运动路线（可裁切或替换为你自己的骑行/跑步/徒步 FIT/GPX）',
    fit_clearAll: '清空',
    fit_localNote: '纯浏览器离线处理 · 轨迹与照片永不上传服务器',
    fit_parseFail: '解析失败',
    fit_remove: '移除',
    fit_cropReset: '重置',
    fit_cropDone: '退出全屏',
    fit_cropRange: '点 {a} – {b} / {n}',
    fit_stripPower: '功率',
    fit_stripHr: '心率',
    fit_tagCad: '踏频',
    fit_tagGeo: '轨迹',
    fit_tagPoints: '点',
    fit_durH: '小时',
    fit_durM: '分',
    fit_durS: '秒',
    fit_eleManualTitle: '手动海拔校准',
    fit_eleOrigLegend: '原海拔',
    fit_elePrevLegend: '校准预览',
    fit_eleDragHint: '提示：可在剖面图上直接拖拽框选区段，绿色虚线为校准预览',
    fit_eleScope: '校准范围',
    fit_eleScopeRange: '指定区段',
    fit_eleScopeAll: '整条轨迹',
    fit_eleFromCrop: '带入裁剪区段',
    fit_eleFromProf: '带入剖面选区',
    fit_eleStartKm: '起点里程 (km)',
    fit_eleEndKm: '终点里程 (km)',
    fit_eleMode: '调整方式',
    fit_eleModeInterp: '起止海拔插值（隧道/局部）',
    fit_eleModeOffset: '海拔偏移（±m）',
    fit_eleStartM: '起点海拔 (m)',
    fit_eleEndM: '终点海拔 (m)',
    fit_eleUseEdge: '取边缘有效海拔',
    fit_eleElePh: '留空则按另一端平填',
    fit_eleOffsetM: '整体/区段偏移 (±m)',
    fit_eleOffsetPh: '如 +30 或 -15',
    fit_eleInterpHint: '两端都填时按距离线性平滑过渡；只填一端则整段按该海拔平直填充（适合隧道/平坦段）。',
    fit_eleOffsetHint: '对选定区段内的所有有效高程点统一加上偏移值。',
    fit_elePreviewPts: '命中 {n} 个点',
    fit_elePreviewGain: '爬升 {old}m → {now}m',
    fit_eleBadRange: '终点里程不能小于起点里程',
    fit_eleNeedOffset: '请输入有效的偏移数值（米）',
    fit_eleNeedVal: '请至少输入起点或终点海拔中的一项',
    fit_eleNoOffsetPts: '所选范围内没有可偏移的有效高程点',
    fit_eleManualNone: '所选范围内没有可校准的轨迹点',
    fit_eleFail: '海拔校准失败：',
    fit_toList: '应用',
    fit_actionRun: '执行并下载',
    map_street: '街道',
    map_light: '浅色',
    map_sat: '卫星',
    map_unavailable: '地图库未加载',
    modal_cancel: '取消',
    modal_save: '保存',
  },
  en: {
    app_title: 'SportSticker Studio',
    app_sub: 'All Sports · No API Keys · 100% Local FIT / GPX Crop & Photo Overlay',
    stk_title: 'Transparent PNG Sticker',
    stk_hint: 'Supports cycling, running, trail, hiking, swimming & more — drop local FIT or GPX files with zero credentials or login, crop any segment with recalculated metrics, and export a transparent PNG or composed photo locally.',
    stk_emptyTitle: 'Choose or drop a FIT / GPX file to craft a transparent sticker',
    stk_emptyBody: 'Isolate any climb or segment, customize 17 layouts & 14 fonts, and export a true transparent RGBA PNG or composed photo on any device.',
    stk_addCard: 'Choose FIT / GPX',
    stk_addSub: 'Drop .fit / .gpx or switch files',
    stk_trySample: 'Try Sample Track',
    stk_onlyFitGpx: 'Only .fit or .gpx files are supported',
    stk_croppedTag: 'Cropped',
    stk_cropCard: 'Segment Crop',
    stk_cropTip: 'Drag map S/E handles or sliders below to isolate a segment',
    stk_metrics: 'Metrics (recalculated for crop)',
    stk_metricsCollapse: 'Collapse',
    stk_metricsExpand: 'Expand',
    stk_metricsSelected: '{n} selected',
    stk_preview: 'Preview',
    stk_foldPreview: 'Hide Preview',
    stk_unfoldPreview: 'Show Preview',
    stk_eleCalibBtn: 'Calibrate Elev',
    stk_eleRestore: 'Restore Elev',
    stk_eleApply: 'Apply to Sticker',
    stk_eleManualDone: 'Calibrated {n} track points and refreshed sticker',
    stk_eleRestored: 'Original track elevations restored',
    stk_eleNoPts: 'No track points available — override climb manually below',
    stk_eleQuickLbl: 'Climb Calib',
    stk_eleGainIn: 'Elev Gain (m)',
    stk_maxEleIn: 'Max Elev (m)',
    stk_eleOverrideReset: 'Reset',
    stk_eleOverrideCleared: 'Restored auto-calculated values',
    stk_eleTagTrack: 'Track elev calibrated',
    stk_eleTagManual: 'Manual override',
    stk_eleTagBoth: 'Track + manual override',
    stk_bgChecker: 'Checker',
    stk_bgDark: 'Dark',
    stk_bgLight: 'Light',
    stk_bgPhoto: 'Test on Photo',
    stk_changePhoto: 'Change Photo',
    stk_wideOn: 'Wider Canvas',
    stk_wideOff: 'Standard Width',
    stk_fullPreviewOn: 'Fullscreen',
    stk_fullPreviewOff: 'Exit Fullscreen',
    stk_tuneSticker: 'Whole Sticker',
    stk_photoAspect: 'Photo Ratio',
    stk_photoOrig: 'Original',
    stk_tabStyle: 'Style & Adjust',
    stk_tabCrop: 'Map Crop & Metrics',
    stk_goCrop: 'Crop / Metrics →',
    stk_goStyle: '← Back to Style',
    stk_secAppearance: 'Style & Color',
    stk_secLayout: 'Aspect & Layers',
    stk_secTune: 'Adjust',
    stk_photoNote: 'Photo compose: drag sticker with one finger, pinch or scroll to resize, then export or save below.',
    stk_exportPhoto: 'Export Photo',
    stk_copyPhoto: 'Copy Photo',
    stk_exportPhotoOk: 'Composed photo exported',
    stk_copyPhotoOk: 'Composed photo copied to clipboard',
    stk_bgExportNote: 'Preview background is for contrast check only — exported PNG is always transparent (Alpha=0).',
    stk_preset: 'Layout',
    stk_brandLbl: 'Logo',
    stk_fontLbl: 'Font',
    stk_routeColor: 'Route',
    stk_textStyle: 'Text',
    stk_customColor: 'Custom',
    stk_customColorPick: 'Pick a custom route color',
    stk_customColorUse: 'Activate current custom color',
    stk_customColorHexTip: 'Enter hex color (e.g. #38bdf8)',
    stk_customColorInvalid: 'Enter a valid hex color (e.g. #38bdf8 or #3bf)',
    stk_themeLight: 'White Shadow',
    stk_themeDark: 'Dark Halo',
    stk_themeGlass: 'Frosted Card',
    stk_aspect: 'Sticker Ratio',
    stk_aspAuto: 'Auto',
    stk_lw: 'Stroke',
    stk_thin: 'Thin',
    stk_med: 'Med',
    stk_bold: 'Bold',
    stk_unit: 'Units',
    stk_metric: 'Metric km/m',
    stk_imperial: 'Imperial mi/ft',
    stk_spAuto: 'Auto',
    stk_spSpeed: 'Speed',
    stk_spPace: 'Pace',
    stk_nameLbl: 'Title',
    stk_elemsLbl: 'Layers',
    stk_titlePh: 'Segment or ride title (optional)',
    stk_extraLbl: 'Preset Fields',
    stk_extraTemp: 'Temp (°C)',
    stk_extraStartTime: 'Start Time',
    stk_locStyleRegionCity: 'Region + City',
    stk_locStyleCityStreet: 'City + Street',
    stk_locNamePh: 'Place (e.g. Nanhua)',
    stk_locCityPh: 'City / Place (e.g. Chengdu)',
    stk_locRegionPh: 'Region (e.g. China)',
    stk_locStreetPh: 'Street / Road (e.g. Market St)',
    stk_locStreetCityPh: 'City (e.g. Chengdu)',
    stk_locResolve: 'Auto Detect',
    stk_locResolveFail: 'Could not detect location (you can enter it manually)',
    stk_showRoute: 'Route',
    stk_showStart: 'Start',
    stk_showEnd: 'End',
    stk_showDate: 'Time',
    stk_showCps: 'CPs',
    stk_tuneLbl: 'Adjust',
    stk_tuneRoute: 'Route',
    stk_tuneText: 'Text',
    stk_tuneScale: 'Size',
    stk_tuneX: 'Pos X',
    stk_tuneY: 'Pos Y',
    stk_tuneReset: 'Reset',
    stk_tuneTip: 'Drag with one finger (snaps to center) · Pinch or scroll to resize',
    stk_snapX: 'H-Centered',
    stk_snapY: 'V-Centered',
    stk_snapBoth: 'Centered',
    stk_cpCard: 'Route Checkpoints (CP)',
    stk_cpPh: 'CP / Start / End name',
    stk_cpPos: 'CP Position',
    stk_cpAddCur: '+ Add at Pin',
    stk_cpAddS: '+ Add at S',
    stk_cpAddE: '+ Add at E',
    stk_cpDefaultStart: 'Start',
    stk_cpDefaultEnd: 'End',
    stk_cpRename: 'Rename CP',
    stk_cpRenameHint: 'Click to rename',
    stk_cpPickHint: 'Drag slider, enter distance, or click the map / elevation profile above to place a CP anywhere',
    stk_cpPickPin: 'CP pin · {km}',
    stk_cpAddAtKm: '+ Add CP ({km})',
    stk_cpEmpty: 'No embedded CPs — use the slider, km input, or click the map/profile to add one',
    stk_cpOut: 'outside',
    stk_export: 'Export PNG',
    stk_copy: 'Copy PNG',
    stk_exportOk: 'Transparent PNG exported',
    stk_copyOk: 'Transparent PNG copied to clipboard',
    stk_copyFail: 'Copy failed',
    stk_copyUnsupported: 'Clipboard image write unsupported here — use Export',
    stk_rgbaNote: 'RGBA transparent',
    stk_iosSaveTitle: 'Save Image',
    stk_iosSaveTip: 'On iPhone / iPad Safari, long-press the image above and tap "Save Image", or tap "Share / Save" below.',
    stk_iosDownloadFile: 'Download File',
    stk_iosShareSave: 'Share / Save',
    stk_sampleLoaded: 'Loaded sample track (crop it or drop your own FIT/GPX)',
    fit_clearAll: 'Clear',
    fit_localNote: 'Runs 100% locally in your browser · Files never leave your device',
    fit_parseFail: 'Parse failed',
    fit_remove: 'Remove',
    fit_cropReset: 'Reset',
    fit_cropDone: 'Done',
    fit_cropRange: 'Pts {a} – {b} / {n}',
    fit_stripPower: 'Power',
    fit_stripHr: 'HR',
    fit_tagCad: 'Cadence',
    fit_tagGeo: 'Track',
    fit_tagPoints: 'pts',
    fit_durH: 'h',
    fit_durM: 'min',
    fit_durS: 's',
    fit_eleManualTitle: 'Manual Elevation Calibration',
    fit_eleOrigLegend: 'Original',
    fit_elePrevLegend: 'Preview',
    fit_eleDragHint: 'Tip: drag across the profile chart to select a range (green dashed = preview)',
    fit_eleScope: 'Scope',
    fit_eleScopeRange: 'Range',
    fit_eleScopeAll: 'Full Track',
    fit_eleFromCrop: 'Use Crop Range',
    fit_eleFromProf: 'Use Selection',
    fit_eleStartKm: 'Start (km)',
    fit_eleEndKm: 'End (km)',
    fit_eleMode: 'Method',
    fit_eleModeInterp: 'Start/End Interp (tunnel)',
    fit_eleModeOffset: 'Offset (±m)',
    fit_eleStartM: 'Start Elev (m)',
    fit_eleEndM: 'End Elev (m)',
    fit_eleUseEdge: 'Use Edge Elev',
    fit_eleElePh: 'Leave blank to fill flat',
    fit_eleOffsetM: 'Offset (±m)',
    fit_eleOffsetPh: 'e.g. +30 or -15',
    fit_eleInterpHint: 'Fill both ends for linear interpolation; fill one end for flat fill.',
    fit_eleOffsetHint: 'Add a fixed vertical offset to all valid points in range.',
    fit_elePreviewPts: '{n} pts matched',
    fit_elePreviewGain: 'Gain {old}m → {now}m',
    fit_eleBadRange: 'End km must be >= start km',
    fit_eleNeedOffset: 'Enter a valid offset in meters',
    fit_eleNeedVal: 'Enter at least one of start or end elevation',
    fit_eleNoOffsetPts: 'No valid elevation points in selected range',
    fit_eleManualNone: 'No track points in selected range',
    fit_eleFail: 'Elevation calibration failed: ',
    fit_toList: 'Apply',
    fit_actionRun: 'Apply & Download',
    map_street: 'Street',
    map_light: 'Light',
    map_sat: 'Satellite',
    map_unavailable: 'Map library unavailable',
    modal_cancel: 'Cancel',
    modal_save: 'Save',
  },
};

function t(key, vars) {
  const dict = I18N[currentLang] || I18N.zh;
  let str = dict[key] ?? I18N.zh[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

let toastTimer = null;
function toast(msg, ok) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'show' + (ok === undefined ? '' : (ok ? ' ok' : ' err'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

function applyTheme() {
  let effective = currentThemeMode;
  if (effective === 'auto') {
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    effective = dark ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = effective;
  document.querySelectorAll('[data-theme-mode]').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.themeMode === currentThemeMode);
  });
}

function setThemeMode(mode) {
  currentThemeMode = ['auto', 'light', 'dark'].includes(mode) ? mode : 'auto';
  try { localStorage.setItem('sp-stk-theme-mode', currentThemeMode); } catch {}
  applyTheme();
}

function applyLang() {
  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
  document.querySelectorAll('[data-lang]').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.lang === currentLang);
  });
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-ph]').forEach(el => {
    el.placeholder = t(el.dataset.i18nPh);
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    el.title = t(el.dataset.i18nTitle);
  });
  if (typeof StickerUI !== 'undefined' && typeof StickerUI.relang === 'function') {
    StickerUI.relang();
  }
}

function setLang(lang) {
  currentLang = lang === 'en' ? 'en' : 'zh';
  try { localStorage.setItem('sp-stk-lang', currentLang); } catch {}
  applyLang();
}

function setMobileStyleSec(sec) {
  const valid = ['appearance', 'layout', 'tune'].includes(sec) ? sec : 'appearance';
  const work = document.getElementById('stkWorkspace');
  if (work) work.dataset.styleSec = valid;
  document.querySelectorAll('[data-stk-sec]').forEach(b => {
    b.classList.toggle('on', b.dataset.stkSec === valid);
  });
}

function toggleMobilePreviewFold() {
  const work = document.getElementById('stkWorkspace');
  const btn = document.getElementById('stkPreviewFoldBtn');
  if (!work) return;
  const folded = work.classList.toggle('preview-folded');
  if (btn) btn.textContent = t(folded ? 'stk_unfoldPreview' : 'stk_foldPreview');
  if (!folded && typeof StickerUI !== 'undefined' && typeof StickerUI.ensureVisible === 'function') {
    StickerUI.ensureVisible();
  }
}

function chartColors() {
  const cs = getComputedStyle(document.documentElement);
  return {
    viz: (cs.getPropertyValue('--viz') || '#0f9488').trim(),
    brand: (cs.getPropertyValue('--brand') || '#fc4c02').trim(),
    muted: (cs.getPropertyValue('--text-3') || '#8b8f98').trim(),
  };
}

// 兼容 iOS / iPadOS Safari 的图片保存与系统分享弹窗
let activeExportObjectUrl = '';
window.openStickerExportModal = function openStickerExportModal(blob, fileName) {
  const mask = document.getElementById('stkExportMask');
  const img = document.getElementById('stkExportImg');
  const nameEl = document.getElementById('stkExportFileName');
  const dlLink = document.getElementById('stkExportDownloadLink');
  const shareBtn = document.getElementById('stkExportShareBtn');
  const closeBtn = document.getElementById('stkExportCloseBtn');
  if (!mask || !img) return;

  if (activeExportObjectUrl) {
    try { URL.revokeObjectURL(activeExportObjectUrl); } catch {}
    activeExportObjectUrl = '';
  }
  activeExportObjectUrl = URL.createObjectURL(blob);
  img.src = activeExportObjectUrl;
  img.alt = fileName;
  if (nameEl) nameEl.textContent = `${fileName} · ${(blob.size / 1024).toFixed(0)} KB`;
  if (dlLink) {
    dlLink.href = activeExportObjectUrl;
    dlLink.download = fileName;
  }

  const canShareFiles = typeof File !== 'undefined'
    && typeof navigator !== 'undefined'
    && typeof navigator.canShare === 'function'
    && typeof navigator.share === 'function';
  if (shareBtn) {
    shareBtn.style.display = canShareFiles ? '' : 'none';
    shareBtn.onclick = async () => {
      try {
        const file = new File([blob], fileName, { type: blob.type || 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: fileName });
          toast(t('stk_exportOk'), true);
          closeExport();
        }
      } catch (e) {
        if (!e || e.name !== 'AbortError') {
          toast(String(e.message || e), false);
        }
      }
    };
  }

  const closeExport = () => {
    mask.classList.remove('show');
    document.removeEventListener('keydown', onEsc);
    setTimeout(() => {
      if (activeExportObjectUrl) {
        try { URL.revokeObjectURL(activeExportObjectUrl); } catch {}
        activeExportObjectUrl = '';
      }
      img.removeAttribute('src');
    }, 300);
  };
  const onEsc = (e) => { if (e.key === 'Escape') closeExport(); };
  document.addEventListener('keydown', onEsc);
  if (closeBtn) closeBtn.onclick = closeExport;
  mask.onclick = (e) => { if (e.target === mask) closeExport(); };
  mask.classList.add('show');
};

// 内置示例骑行路线（方便移动端/访客直接试用）
window.loadDemoStickerTrack = async function loadDemoStickerTrack() {
  if (typeof StickerUI === 'undefined') return;
  const pts = [];
  const baseLat = 30.238;
  const baseLon = 120.118;
  const t0 = Date.UTC(2026, 9, 18, 0, 15, 0);
  const N = 72;
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    const angle = f * Math.PI * 1.45;
    const lat = baseLat + Math.sin(angle) * 0.022 + f * 0.015;
    const lon = baseLon + (1 - Math.cos(angle)) * 0.028 + Math.sin(f * Math.PI * 4) * 0.0025;
    const ele = Math.round(35 + Math.sin(Math.min(1, f * 1.25) * Math.PI * 0.85) * 325 + Math.sin(f * 12) * 8);
    const hr = Math.round(138 + Math.sin(f * Math.PI) * 32);
    const pw = Math.round(195 + Math.sin(f * Math.PI) * 95);
    const cad = Math.round(82 + Math.cos(f * Math.PI * 2) * 6);
    const ts = new Date(t0 + i * 25000).toISOString();
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele}</ele><time>${ts}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr><gpxtpx:cad>${cad}</gpxtpx:cad><power>${pw}</power></gpxtpx:TrackPointExtension></extensions></trkpt>`);
  }
  const cp1 = pts[24].match(/lat="([^"]+)" lon="([^"]+)"/);
  const cp2 = pts[50].match(/lat="([^"]+)" lon="([^"]+)"/);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="SportSticker Studio" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk><name>龙井-梅灵南路绕圈爬坡</name><type>cycling</type><trkseg>${pts.join('')}</trkseg></trk>
  <wpt lat="${cp1[1]}" lon="${cp1[2]}"><name>CP1 龙井村</name><ele>195</ele></wpt>
  <wpt lat="${cp2[1]}" lon="${cp2[2]}"><name>CP2 梅灵垭口</name><ele>355</ele></wpt>
</gpx>`;
  await StickerUI.addFiles([{ name: 'longjing-climb-demo.gpx', text: async () => xml }]);
  toast(t('stk_sampleLoaded'), true);
};

// 共享手动海拔校准弹窗（升级为 Pointer Events 以完整支持触摸拖选）
function openManualEleModal(cfg) {
  const mask = document.getElementById('manualEleMask');
  if (!mask || !cfg) return;
  const totalKm = Math.max(0, Number(cfg.totalKm) || 0);
  const samples = Array.isArray(cfg.samples) ? cfg.samples : [];
  const el = id => document.getElementById(id);

  el('manualEleSub').textContent = cfg.subtitle || '';
  const applyBtn = el('manualEleApplyBtn'), dlBtn = el('manualEleDlBtn');
  applyBtn.textContent = cfg.applyLabel || t('fit_toList');
  if (typeof cfg.onDownload === 'function') {
    dlBtn.style.display = '';
    dlBtn.textContent = cfg.downloadLabel || t('fit_actionRun');
    applyBtn.classList.remove('primary');
  } else {
    dlBtn.style.display = 'none';
    applyBtn.classList.add('primary');
  }

  const btnCrop = el('manualEleBtnCrop'), btnProf = el('manualEleBtnProf');
  btnCrop.style.display = cfg.cropRange ? '' : 'none';
  btnProf.style.display = cfg.profRange ? '' : 'none';

  const startKmEl = el('manualEleStartKm'), endKmEl = el('manualEleEndKm');
  const startMEl = el('manualEleStartM'), endMEl = el('manualEleEndM'), offsetMEl = el('manualEleOffsetM');
  const scopeRangeBtn = el('manualEleScopeRange'), scopeAllBtn = el('manualEleScopeAll');
  const modeInterpBtn = el('manualEleModeInterp'), modeOffsetBtn = el('manualEleModeOffset');
  const interpBox = el('manualEleInterpBox'), offsetBox = el('manualEleOffsetBox');
  const hintEl = el('manualEleHint');

  const fmtKm = k => (totalKm > 0 && totalKm < 2 ? Number(k).toFixed(3) : Number(k).toFixed(2));
  let scope = 'range';
  let mode = 'interp';
  let eleDirty = false;

  const init = cfg.initialRange || null;
  if (init && init.endKm > init.startKm) {
    startKmEl.value = fmtKm(Math.max(0, init.startKm));
    endKmEl.value = fmtKm(Math.min(totalKm, init.endKm));
  } else {
    startKmEl.value = '0';
    endKmEl.value = fmtKm(totalKm);
  }
  offsetMEl.value = '0';

  const getRange = () => {
    if (scope === 'all') return { loKm: 0, hiKm: totalKm, isAll: true };
    const lo = Math.max(0, Number(startKmEl.value));
    const hi = Number(endKmEl.value);
    return {
      loKm: Number.isFinite(lo) ? lo : 0,
      hiKm: Number.isFinite(hi) ? hi : totalKm,
      isAll: false,
    };
  };

  const prefillEdges = () => {
    const { loKm, hiKm, isAll } = getRange();
    if (typeof cfg.getEdgeElevations !== 'function') return;
    const edge = cfg.getEdgeElevations(loKm, isAll ? null : hiKm);
    startMEl.value = edge && edge.startEle != null ? Number(edge.startEle).toFixed(1) : '';
    endMEl.value = edge && edge.endEle != null ? Number(edge.endEle).toFixed(1) : '';
    eleDirty = false;
  };

  const calcGain = (arr) => {
    let gain = 0, pending = 0, prev = null;
    for (const v of arr) {
      if (v == null || !Number.isFinite(v)) continue;
      if (prev != null) {
        pending += v - prev;
        if (pending >= 1) { gain += pending; pending = 0; }
        else if (pending <= -1) { pending = 0; }
      }
      prev = v;
    }
    return Math.round(gain);
  };

  const renderPreview = () => {
    const { loKm, hiKm, isAll } = getRange();
    const validRange = hiKm >= loKm;
    const edge = (typeof cfg.getEdgeElevations === 'function' && validRange)
      ? cfg.getEdgeElevations(loKm, isAll ? null : hiKm)
      : { pointCount: 0 };

    const sEle = startMEl.value.trim() === '' ? null : Number(startMEl.value);
    const eEle = endMEl.value.trim() === '' ? null : Number(endMEl.value);
    const delta = offsetMEl.value.trim() === '' ? NaN : Number(offsetMEl.value);
    const hasInterp = mode === 'interp' && validRange && ((sEle != null && Number.isFinite(sEle)) || (eEle != null && Number.isFinite(eEle)));
    const hasOffset = mode === 'offset' && validRange && Number.isFinite(delta);
    const hasPreview = hasInterp || hasOffset;

    const origVals = samples.map(s => s.ele);
    const prevVals = samples.map(s => {
      if (!hasPreview) return s.ele;
      const inZone = isAll || (s.cumKm >= loKm - 1e-6 && s.cumKm <= hiKm + 1e-6);
      if (!inZone) return s.ele;
      if (mode === 'offset') return s.ele != null && Number.isFinite(s.ele) ? s.ele + delta : s.ele;
      if (sEle != null && Number.isFinite(sEle) && (eEle == null || !Number.isFinite(eEle))) return sEle;
      if (eEle != null && Number.isFinite(eEle) && (sEle == null || !Number.isFinite(sEle))) return eEle;
      const span = hiKm - loKm;
      if (span <= 1e-9) return sEle;
      const frac = Math.max(0, Math.min(1, (s.cumKm - loKm) / span));
      return sEle + (eEle - sEle) * frac;
    });

    const oldGain = calcGain(origVals);
    const newGain = calcGain(prevVals);
    el('manualElePreviewStat').textContent =
      t('fit_elePreviewPts', { n: edge.pointCount || 0 })
      + (hasPreview ? (' · ' + t('fit_elePreviewGain', { old: oldGain, now: newGain })) : '');

    const box = el('manualEleChart');
    if (!samples.length) { box.innerHTML = ''; return; }
    const C = chartColors();
    const w = Math.max(280, box.clientWidth || 480), h = 112, padL = 38, padR = 10, padT = 8, padB = 18;
    const iw = w - padL - padR, ih = h - padT - padB;
    const allEs = [...origVals, ...(hasPreview ? prevVals : [])].filter(v => v != null && Number.isFinite(v));
    let eMin = allEs.length ? Math.min(...allEs) : 0;
    let eMax = allEs.length ? Math.max(...allEs) : 100;
    if (eMax - eMin < 10) { const mid = (eMax + eMin) / 2; eMin = mid - 5; eMax = mid + 5; }
    const denomKm = totalKm > 0 ? totalKm : 1;
    const Xk = km => padL + iw * Math.max(0, Math.min(1, totalKm > 0 ? km / denomKm : 0));
    const Y = e => padT + ih - (e - eMin) / (eMax - eMin) * ih;

    let svg = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
    if (validRange && totalKm > 0) {
      const rx1 = Xk(loKm), rx2 = Xk(hiKm);
      svg += `<rect x="${rx1.toFixed(1)}" y="${padT}" width="${Math.max(2, rx2 - rx1).toFixed(1)}" height="${ih}" fill="${C.brand}" opacity="0.16"/>`;
    }
    const origSegs = [];
    let cur = [];
    for (let i = 0; i < samples.length; i++) {
      if (origVals[i] != null && Number.isFinite(origVals[i])) {
        const x = totalKm > 0 ? Xk(samples[i].cumKm) : (padL + iw * i / Math.max(1, samples.length - 1));
        cur.push(`${x.toFixed(1)},${Y(origVals[i]).toFixed(1)}`);
      } else if (cur.length) { origSegs.push(cur); cur = []; }
    }
    if (cur.length) origSegs.push(cur);
    for (const seg of origSegs) {
      if (seg.length >= 2) svg += `<polyline points="${seg.join(' ')}" fill="none" stroke="${C.viz}" stroke-width="1.6" stroke-linejoin="round" opacity="0.85"/>`;
    }
    if (hasPreview) {
      const pPts = [];
      for (let i = 0; i < samples.length; i++) {
        if (prevVals[i] == null || !Number.isFinite(prevVals[i])) continue;
        const x = totalKm > 0 ? Xk(samples[i].cumKm) : (padL + iw * i / Math.max(1, samples.length - 1));
        pPts.push(`${x.toFixed(1)},${Y(prevVals[i]).toFixed(1)}`);
      }
      if (pPts.length >= 2) {
        svg += `<polyline points="${pPts.join(' ')}" fill="none" stroke="#10b981" stroke-width="2" stroke-dasharray="4 3" stroke-linejoin="round"/>`;
      }
    }
    svg += `<text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="9" fill="${C.muted}">${Math.round(eMax)}m</text>`
      + `<text x="${padL - 4}" y="${padT + ih}" text-anchor="end" font-size="9" fill="${C.muted}">${Math.round(eMin)}m</text>`
      + `<text x="${padL}" y="${h - 4}" font-size="9" fill="${C.muted}">0 km</text>`
      + `<text x="${w - padR}" y="${h - 4}" text-anchor="end" font-size="9" fill="${C.muted}">${totalKm.toFixed(1)} km</text></svg>`;
    box.innerHTML = svg;

    const svgEl = box.querySelector('svg');
    if (svgEl && totalKm > 0) {
      const pxToKm = (clientX) => {
        const rect = svgEl.getBoundingClientRect();
        const px = (clientX - rect.left) * (w / rect.width);
        const frac = Math.max(0, Math.min(1, (px - padL) / iw));
        return frac * totalKm;
      };
      let downKm = null;
      let activePid = null;
      svgEl.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        downKm = pxToKm(ev.clientX);
        activePid = ev.pointerId;
        try { svgEl.setPointerCapture(ev.pointerId); } catch {}
      });
      svgEl.addEventListener('pointermove', (me) => {
        if (downKm == null || me.pointerId !== activePid) return;
        const curKm = pxToKm(me.clientX);
        if (Math.abs(curKm - downKm) < totalKm * 0.003) return;
        setScope('range', false);
        startKmEl.value = fmtKm(Math.min(downKm, curKm));
        endKmEl.value = fmtKm(Math.max(downKm, curKm));
        if (!eleDirty) prefillEdges();
        renderPreview();
      });
      const endSel = (ev) => {
        if (ev.pointerId === activePid) { downKm = null; activePid = null; }
      };
      svgEl.addEventListener('pointerup', endSel);
      svgEl.addEventListener('pointercancel', endSel);
    }
  };

  const setScope = (next, refresh = true) => {
    scope = next;
    scopeRangeBtn.classList.toggle('on', scope === 'range');
    scopeAllBtn.classList.toggle('on', scope === 'all');
    const isAll = scope === 'all';
    startKmEl.disabled = isAll;
    endKmEl.disabled = isAll;
    if (isAll) {
      startKmEl.value = '0';
      endKmEl.value = fmtKm(totalKm);
    }
    if (refresh) {
      if (!eleDirty) prefillEdges();
      renderPreview();
    }
  };

  const setMode = (next) => {
    mode = next;
    modeInterpBtn.classList.toggle('on', mode === 'interp');
    modeOffsetBtn.classList.toggle('on', mode === 'offset');
    interpBox.style.display = mode === 'interp' ? '' : 'none';
    offsetBox.style.display = mode === 'offset' ? '' : 'none';
    hintEl.textContent = t(mode === 'interp' ? 'fit_eleInterpHint' : 'fit_eleOffsetHint');
    renderPreview();
  };

  const collectParams = () => {
    const { loKm, hiKm, isAll } = getRange();
    if (!isAll && hiKm < loKm) { toast(t('fit_eleBadRange'), false); return null; }
    if (mode === 'offset') {
      const raw = offsetMEl.value.trim();
      const delta = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(delta)) { toast(t('fit_eleNeedOffset'), false); return null; }
      return { startKm: loKm, endKm: isAll ? null : hiKm, mode: 'offset', offsetM: delta };
    }
    const sEle = startMEl.value.trim() === '' ? null : Number(startMEl.value);
    const eEle = endMEl.value.trim() === '' ? null : Number(endMEl.value);
    if ((sEle == null || !Number.isFinite(sEle)) && (eEle == null || !Number.isFinite(eEle))) {
      toast(t('fit_eleNeedVal'), false); return null;
    }
    return { startKm: loKm, endKm: isAll ? null : hiKm, mode: 'interp', startEle: sEle, endEle: eEle };
  };

  const close = () => {
    mask.classList.remove('show');
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  scopeRangeBtn.onclick = () => setScope('range');
  scopeAllBtn.onclick = () => setScope('all');
  modeInterpBtn.onclick = () => setMode('interp');
  modeOffsetBtn.onclick = () => setMode('offset');

  btnCrop.onclick = () => {
    if (!cfg.cropRange) return;
    setScope('range', false);
    startKmEl.value = fmtKm(cfg.cropRange.startKm);
    endKmEl.value = fmtKm(cfg.cropRange.endKm);
    prefillEdges(); renderPreview();
  };
  btnProf.onclick = () => {
    if (!cfg.profRange) return;
    setScope('range', false);
    startKmEl.value = fmtKm(cfg.profRange.startKm);
    endKmEl.value = fmtKm(cfg.profRange.endKm);
    prefillEdges(); renderPreview();
  };
  el('manualElePrefillBtn').onclick = () => { prefillEdges(); renderPreview(); };

  startKmEl.oninput = endKmEl.oninput = () => { if (!eleDirty) prefillEdges(); renderPreview(); };
  startMEl.oninput = endMEl.oninput = () => { eleDirty = true; renderPreview(); };
  offsetMEl.oninput = () => renderPreview();

  el('manualEleClose').onclick = el('manualEleCancel').onclick = close;
  mask.onclick = (e) => { if (e.target === mask) close(); };

  applyBtn.onclick = async () => {
    const params = collectParams();
    if (!params || typeof cfg.onApply !== 'function') return;
    const ok = await cfg.onApply(params);
    if (ok) close();
  };
  dlBtn.onclick = async () => {
    const params = collectParams();
    if (!params || typeof cfg.onDownload !== 'function') return;
    const ok = await cfg.onDownload(params);
    if (ok) close();
  };

  setScope('range', false);
  setMode('interp');
  prefillEdges();
  mask.classList.add('show');
  requestAnimationFrame(renderPreview);
}

function bindStickerWebUiEvents() {
  const on = (id, ev, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(ev, fn);
  };

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const langBtn = target.closest('[data-lang]');
    if (langBtn) { setLang(langBtn.dataset.lang); return; }

    const themeModeBtn = target.closest('[data-theme-mode]');
    if (themeModeBtn) { setThemeMode(themeModeBtn.dataset.themeMode); return; }

    const secBtn = target.closest('[data-stk-sec]');
    if (secBtn) { setMobileStyleSec(secBtn.dataset.stkSec); return; }

    if (typeof StickerUI === 'undefined') return;

    const bgBtn = target.closest('[data-stk-bg]');
    if (bgBtn) { StickerUI.setBgPreview(bgBtn.dataset.stkBg); return; }

    const scaleBtn = target.closest('[data-stk-scale]');
    if (scaleBtn) { StickerUI.setScale(Number(scaleBtn.dataset.stkScale)); return; }

    const itabBtn = target.closest('[data-stk-itab]');
    if (itabBtn) { StickerUI.setInspectorTab(itabBtn.dataset.stkItab); return; }

    const thBtn = target.closest('[data-stk-theme]');
    if (thBtn) { StickerUI.setTheme(thBtn.dataset.stkTheme); return; }

    const lwBtn = target.closest('[data-stk-lw]');
    if (lwBtn) { StickerUI.setLineWidth(Number(lwBtn.dataset.stkLw)); return; }

    const aspBtn = target.closest('[data-stk-aspect]');
    if (aspBtn) { StickerUI.setAspect(aspBtn.dataset.stkAspect); return; }

    const paspBtn = target.closest('[data-stk-paspect]');
    if (paspBtn) { StickerUI.setPhotoAspect(paspBtn.dataset.stkPaspect); return; }

    const unitBtn = target.closest('[data-stk-unit]');
    if (unitBtn) { StickerUI.setUnit(unitBtn.dataset.stkUnit); return; }

    const spBtn = target.closest('[data-stk-spmode]');
    if (spBtn) { StickerUI.setSpeedMode(spBtn.dataset.stkSpmode); return; }

    const locStBtn = target.closest('[data-stk-locstyle]');
    if (locStBtn) { StickerUI.setLocationStyle(locStBtn.dataset.stkLocstyle); return; }

    const tgtBtn = target.closest('[data-stk-target]');
    if (tgtBtn) { StickerUI.setEditTarget(tgtBtn.dataset.stkTarget); return; }

    const actBtn = target.closest('[data-sw-act]');
    if (!actBtn) return;
    const act = actBtn.dataset.swAct;
    if (act === 'demo' && typeof window.loadDemoStickerTrack === 'function') window.loadDemoStickerTrack();
    else if (act === 'clearAll') StickerUI.clearAll();
    else if (act === 'pickPreviewBg') StickerUI.pickPreviewBg();
    else if (act === 'toggleWide') StickerUI.toggleWidePreview();
    else if (act === 'toggleStageFs') StickerUI.toggleStageFullscreen();
    else if (act === 'toggleFold') toggleMobilePreviewFold();
    else if (act === 'exportPhoto') StickerUI.exportComposedPhoto();
    else if (act === 'copyPhoto') StickerUI.copyComposedPhoto();
    else if (act === 'exportPng') StickerUI.exportPng();
    else if (act === 'copyPng') StickerUI.copyPng();
    else if (act === 'goCrop') StickerUI.setInspectorTab('crop');
    else if (act === 'goStyle') StickerUI.setInspectorTab('style');
    else if (act === 'togglePreset') StickerUI.togglePicker('preset');
    else if (act === 'toggleFont') StickerUI.togglePicker('font');
    else if (act === 'activateCustomColor') StickerUI.activateCustomColor();
    else if (act === 'resolveLoc') StickerUI.resolveLocationNow();
    else if (act === 'resetTransform') StickerUI.resetTransform('all');
    else if (act === 'openManualEle') StickerUI.openManualEle();
    else if (act === 'restoreEle') StickerUI.restoreElevation();
    else if (act === 'resetCrop') StickerUI.resetCrop();
    else if (act === 'toggleMetricsBtn') { e.stopPropagation(); StickerUI.toggleMetricsCollapse(); }
    else if (act === 'toggleMetrics') StickerUI.toggleMetricsCollapse();
    else if (act === 'clearEleOverrides') StickerUI.clearEleOverrides();
    else if (act === 'addCpCursor') StickerUI.addCpAt('cursor');
    else if (act === 'addCpStart') StickerUI.addCpAt('start');
    else if (act === 'addCpEnd') StickerUI.addCpAt('end');
  });

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp && inp.dataset && inp.dataset.stkFlag && typeof StickerUI !== 'undefined') {
      StickerUI.toggleFlag(inp.dataset.stkFlag, inp.checked);
    }
  });

  on('stkCustomColorPicker', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setCustomColor(e.target.value, true); });
  on('stkCustomColorPicker', 'change', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setCustomColor(e.target.value, false); });
  on('stkCustomColorHex', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.onCustomHexInput(e.target.value); });
  on('stkCustomColorHex', 'keydown', (e) => {
    if (e.key === 'Enter' && typeof StickerUI !== 'undefined') {
      e.preventDefault();
      if (StickerUI.commitCustomHex(e.target.value, false)) e.target.blur();
    }
  });
  on('stkCustomColorHex', 'blur', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.commitCustomHex(e.target.value, true); });
  on('stkTitleInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setTitle(e.target.value); });
  on('stkTempInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setExtraField('temp', e.target.value); });
  on('stkStartTimeInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setExtraField('startTime', e.target.value); });
  on('stkLocNameInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setExtraField('locationName', e.target.value); });
  on('stkLocRegionInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setExtraField('locationRegion', e.target.value); });
  on('stkTuneScale', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setTransform('scale', e.target.value); });
  on('stkTuneX', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setTransform('x', e.target.value); });
  on('stkTuneY', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setTransform('y', e.target.value); });
  on('stkStartRange', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.onSliderInput('start', e.target.value); });
  on('stkEndRange', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.onSliderInput('end', e.target.value); });
  on('stkGainInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setEleOverride('gain', e.target.value); });
  on('stkMaxEleInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setEleOverride('maxEle', e.target.value); });
  on('stkCpKmInput', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setCpKm(e.target.value, true); });
  on('stkCpKmInput', 'change', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.setCpKm(e.target.value, false); });
  on('stkCpKmInput', 'keydown', (e) => {
    if (e.key === 'Enter' && typeof StickerUI !== 'undefined') {
      e.preventDefault();
      StickerUI.setCpKm(e.target.value, false);
    }
  });
  on('stkCpPosRange', 'input', (e) => { if (typeof StickerUI !== 'undefined') StickerUI.onCpSliderInput(e.target.value); });
  on('stkCpName', 'keydown', (e) => {
    if (e.key === 'Enter' && typeof StickerUI !== 'undefined') {
      e.preventDefault();
      StickerUI.addCpAt('cursor');
    }
  });
}

window.addEventListener('DOMContentLoaded', () => {
  applyTheme();
  applyLang();
  bindStickerWebUiEvents();

  // iOS / iPadOS Safari 文件选择器如果限制 accept=".fit,.gpx"，iCloud Drive 里的 .fit 文件会被置灰
  const ua = String(navigator.userAgent || '');
  const isAppleTouch = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(navigator.maxTouchPoints || 0) > 1);
  const stkInput = document.getElementById('stkInput');
  if (stkInput && isAppleTouch) {
    stkInput.removeAttribute('accept');
  }

  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', () => { if (currentThemeMode === 'auto') applyTheme(); });
    }
  }
});
