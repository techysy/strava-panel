/* ============================================================================
 * 运动贴图 UI —— FIT / GPX / 骑行库活动导入、赛段裁切、三色 Logo/字体/样式切换、透明 PNG 导出
 * 全部解析、统计与渲染在浏览器本地执行。
 * ==========================================================================*/

const StickerUI = (() => {
  let seq = 0;
  const tracks = [];   // { id, name, track, fullStats, i0, i1 }
  let activeId = 0;
  let lastStats = null;
  let rafDraw = 0;
  let rafMap = 0;
  let dbSearchTimer = 0;
  let photoSize = { w: 0, h: 0 };
  let widePreview = false;
  let stageFullscreen = false;
  let fsPlaceholder = null;
  let fsSavedScrollY = 0;
  let inspectorTab = 'style';
  let openPicker = '';
  let lastVisualCenter = { cx: 0.5, cy: 0.5 };
  let stageEscBound = false;
  let editingCpId = null;

  function loadMetricsCollapsed() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage.getItem('sp-stk-metrics-collapsed') === '1';
    } catch {}
    return false;
  }

  function saveMetricsCollapsed(val) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem('sp-stk-metrics-collapsed', val ? '1' : '0');
    } catch {}
  }

  let metricsCollapsed = loadMetricsCollapsed();

  function isEscapeKey(e) {
    return !!(e && (e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape'));
  }

  function hasVisibleEl(id) {
    const el = $(id);
    return !!(el && el.classList && typeof el.classList.contains === 'function' && el.classList.contains('show'));
  }

  function hasOtherOverlayAboveStage() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
    return !!(document.querySelector('.modal-mask.show') || document.querySelector('.tm-shell'));
  }

  function onStageEscKey(e) {
    if (!isEscapeKey(e) || e.defaultPrevented) return;
    if (editingCpId) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      cancelRenameCp();
      return;
    }
    if (hasVisibleEl('stkDbMask')) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      closeDbPicker();
      return;
    }
    if (hasVisibleEl('stkStagedMask')) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      closeStagedPicker();
      return;
    }
    if (!stageFullscreen) return;
    if (hasOtherOverlayAboveStage()) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    toggleStageFullscreen(false);
  }

  function ensureStageEscListener() {
    if (stageEscBound || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    stageEscBound = true;
    document.addEventListener('keydown', onStageEscKey, true);
  }

  function normHex(val) {
    if (typeof Sticker !== 'undefined' && typeof Sticker.normalizeHexColor === 'function') {
      return Sticker.normalizeHexColor(val);
    }
    if (typeof val !== 'string') return null;
    let s = val.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    return /^[0-9a-fA-F]{6}$/.test(s) ? ('#' + s.toLowerCase()) : null;
  }

  function resolveRc(val) {
    if (typeof Sticker !== 'undefined' && typeof Sticker.resolveRouteColor === 'function') {
      return Sticker.resolveRouteColor(val);
    }
    if (val === 'elev') return 'elev';
    return normHex(val) || '#fc4c02';
  }

  function loadSavedCustomColor() {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem('sp-stk-custom-color');
        const norm = normHex(saved);
        if (norm) return norm;
      }
    } catch {}
    return '#38bdf8';
  }

  function saveCustomColor(hex) {
    const norm = normHex(hex);
    if (!norm) return;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem('sp-stk-custom-color', norm);
    } catch {}
  }

  function loadSavedLocStyle() {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem('sp-stk-loc-style');
        if (saved === 'cityStreet' || saved === 'regionCity') return saved;
      }
    } catch {}
    return 'regionCity';
  }

  function saveLocStyle(style) {
    const s = style === 'cityStreet' ? 'cityStreet' : 'regionCity';
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem('sp-stk-loc-style', s);
    } catch {}
  }

  let customColor = loadSavedCustomColor();

  const cfg = {
    preset: 'classic',
    brandStyle: 'strava-orange',
    font: 'sans',
    routeColor: '#fc4c02',
    textTheme: 'light',
    aspect: 'auto',
    photoAspect: 'orig',
    scale: 2,
    lineWidth: 7,
    unit: 'metric',
    speedMode: 'auto',
    locationStyle: loadSavedLocStyle(),
    showRoute: true,
    showStart: true,
    showEnd: true,
    showDate: false,
    showCps: true,
    editTarget: 'route',
    stickerScale: 0.72,
    stickerX: 0,
    stickerY: 0,
    routeScale: 1,
    routeX: 0,
    routeY: 0,
    textScale: 1,
    textX: 0,
    textY: 0,
    title: '',
    metrics: ['distance', 'speedOrPace', 'time', 'elevGain', 'avgPower', 'avgHr'],
    previewBg: 'checker',
    previewBgUrl: '',
  };

  const $ = id => (typeof document !== 'undefined' ? document.getElementById(id) : null);

  function isStandaloneMode() {
    if (typeof window !== 'undefined' && window.STICKER_STANDALONE === true) return true;
    return typeof apiGet !== 'function';
  }

  function hasGeoResolver() {
    return typeof window !== 'undefined' && typeof window.STICKER_GEO_RESOLVER === 'function';
  }

  function canResolveLocation() {
    return hasGeoResolver() || (!isStandaloneMode() && typeof apiGet === 'function');
  }

  function isAppleTouchDevice() {
    if (typeof navigator === 'undefined') return false;
    const ua = String(navigator.userAgent || '');
    return /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(navigator.maxTouchPoints || 0) > 1);
  }

  function isMobileDevice() {
    if (typeof navigator === 'undefined') return false;
    if (isAppleTouchDevice()) return true;
    return /Android|Mobile|Tablet|webOS/i.test(String(navigator.userAgent || ''));
  }

  function photoMaxLimits() {
    if (isMobileDevice()) return { maxPixels: 12000000, maxSide: 4096 };
    return { maxPixels: 24000000, maxSide: 6144 };
  }

  function effectiveRenderScale(reqScale = cfg.scale) {
    const raw = Number(reqScale) || 2;
    if (!isMobileDevice()) return raw;
    if (typeof Sticker === 'undefined' || typeof Sticker.layoutDimensions !== 'function' || typeof Sticker.clampRenderScale !== 'function') {
      return raw;
    }
    const base = Sticker.layoutDimensions({ ...cfg, scale: 1 });
    return Sticker.clampRenderScale(base.baseW, base.baseH, raw, 12000000, 4096);
  }

  function tr(key, vars) {
    if (typeof t === 'function') return t(key, vars);
    return key;
  }

  function langCode() {
    return (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en' : 'zh';
  }

  function esc(s) {
    if (typeof escapeHtml === 'function') return escapeHtml(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function notify(msg, ok) {
    if (typeof toast === 'function') toast(msg, ok);
  }

  function getActive() {
    return tracks.find(x => x.id === activeId) || tracks[0] || null;
  }

  function validCoord(p) {
    return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lat >= -90 && p.lat <= 90 && p.lon >= -180 && p.lon <= 180;
  }

  function nearestGpsIdx(pts, targetIdx, dir = 1) {
    if (!pts.length) return null;
    if (validCoord(pts[targetIdx])) return targetIdx;
    for (let step = 1; step < pts.length; step++) {
      const a = targetIdx + dir * step;
      if (a >= 0 && a < pts.length && validCoord(pts[a])) return a;
      const b = targetIdx - dir * step;
      if (b >= 0 && b < pts.length && validCoord(pts[b])) return b;
    }
    return null;
  }

  // ---- 拉取本地数据库年度/月度联动统计（离线或未配置时静默跳过）----
  async function enrichDbStats(item) {
    if (!item || !item.track || item.track.dbStats) return;
    if (isStandaloneMode() || typeof apiGet !== 'function') return;
    try {
      if (typeof ensureApiToken === 'function') await ensureApiToken();
      const firstTs = item.fullStats?.startUnix;
      const d = firstTs ? new Date(firstTs * 1000).toISOString().slice(0, 10) : '';
      const qs = d ? `?date=${encodeURIComponent(d)}` : '';
      const info = await apiGet('/api/sticker/db-summary' + qs);
      if (info && info.yearKm != null) {
        item.track.dbStats = info;
        if (getActive()?.id === item.id) refreshStatsAndPreview(item);
      }
    } catch { /* 本地无库或离线时不影响贴图核心使用 */ }
  }

  // ---- 暂存区 / 已打开文件读取（FIT 工具 & 出行计划 GPX）----
  function getStagedFitFiles() {
    if (isStandaloneMode()) return [];
    if (typeof FitUI !== 'undefined' && typeof FitUI.listOpenedFiles === 'function') {
      try { return FitUI.listOpenedFiles() || []; } catch { return []; }
    }
    return [];
  }

  function getStagedTripGpx() {
    if (isStandaloneMode()) return null;
    if (typeof window !== 'undefined' && typeof window.getTripGpxForSticker === 'function') {
      try { return window.getTripGpxForSticker() || null; } catch { return null; }
    }
    return null;
  }

  function getStagedCount() {
    return getStagedFitFiles().length + (getStagedTripGpx() ? 1 : 0);
  }

  function cleanLocStr(v) {
    return String(v == null ? '' : v).trim();
  }

  function normalizeLocationStyle(style) {
    return style === 'cityStreet' ? 'cityStreet' : 'regionCity';
  }

  function normalizeGeoPayload(res) {
    if (!res || typeof res !== 'object') return null;
    const country = cleanLocStr(res.country);
    const province = cleanLocStr(res.province || res.state);
    const city = cleanLocStr(res.city || res.place);
    const district = cleanLocStr(res.district || res.suburb);
    const street = cleanLocStr(res.street);
    const area = cleanLocStr(res.area)
      || ((country && province && province !== city && province !== country) ? `${country} · ${province}` : '')
      || country
      || province
      || cleanLocStr(res.region);
    const streetOrDistrict = cleanLocStr(res.streetOrDistrict)
      || street
      || (district && district !== city ? district : '')
      || district
      || city;
    const place = cleanLocStr(res.place) || city || district || province;
    const region = cleanLocStr(res.region) || area || country || province;
    if (!place && !city && !street && !district && !area && !region) return null;
    return { country, province, city, district, street, area, streetOrDistrict, place, region };
  }

  function formatGeoForStyle(geo, style) {
    const g = normalizeGeoPayload(geo);
    if (!g) return { name: '', region: '' };
    if (normalizeLocationStyle(style) === 'cityStreet') {
      const name = g.street
        || (g.district && g.district !== g.city ? g.district : '')
        || g.streetOrDistrict
        || g.place
        || g.city;
      let reg = g.city || g.place || '';
      if (!reg || reg === name) {
        reg = g.province || g.country || g.region || '';
      }
      return { name, region: reg };
    }
    const name = g.city || g.place || g.district || g.province || '';
    let reg = g.area || g.region || g.country || g.province || '';
    if (reg === name) reg = g.country || '';
    return { name, region: reg };
  }

  function ensureLocByStyle(item) {
    if (!item) return null;
    if (!item._locByStyle) {
      const hasInit = !!(cleanLocStr(item.locationName) || cleanLocStr(item.locationRegion));
      item._locByStyle = {
        regionCity: { name: item.locationName || '', region: item.locationRegion || '', dirty: hasInit },
        cityStreet: { name: '', region: '', dirty: false },
      };
    }
    return item._locByStyle;
  }

  function syncItemLocationStyle(item, style = cfg.locationStyle) {
    if (!item) return;
    const st = normalizeLocationStyle(style);
    const byStyle = ensureLocByStyle(item);
    const slot = byStyle[st];
    if (slot && (slot.dirty || slot.name || slot.region)) {
      item.locationName = slot.name;
      item.locationRegion = slot.region;
    } else if (item._geoData) {
      const pair = formatGeoForStyle(item._geoData, st);
      byStyle[st] = { name: pair.name, region: pair.region, dirty: false };
      item.locationName = pair.name;
      item.locationRegion = pair.region;
    } else {
      item.locationName = '';
      item.locationRegion = '';
    }
  }

  function applyGeoToItem(item, res, force = false) {
    const geo = normalizeGeoPayload(res);
    if (!item || !geo) return false;
    const byStyle = ensureLocByStyle(item);
    item._geoData = geo;
    item._geoResolved = true;
    item._geoLang = langCode();
    item._geoLastFailAt = 0;
    for (const st of ['regionCity', 'cityStreet']) {
      if (force || !byStyle[st].dirty) {
        const pair = formatGeoForStyle(geo, st);
        byStyle[st] = { name: pair.name, region: pair.region, dirty: false };
      }
    }
    syncItemLocationStyle(item);
    return true;
  }

  function createTrackItem(name, track) {
    const fullStats = Sticker.computeStats(track, 0, Math.max(0, track.pts.length - 1));
    const lastIdx = Math.max(0, track.pts.length - 1);
    const initName = track.locationName || '';
    const initRegion = track.locationRegion || '';
    const hasInit = !!(cleanLocStr(initName) || cleanLocStr(initRegion));
    return {
      id: ++seq,
      name,
      track,
      fullStats,
      i0: 0,
      i1: lastIdx,
      cpIdx: Math.floor(lastIdx / 2),
      gainOverride: null,
      maxEleOverride: null,
      tempOverride: null,
      startTimeText: '',
      locationName: initName,
      locationRegion: initRegion,
      _locByStyle: {
        regionCity: { name: initName, region: initRegion, dirty: hasInit },
        cityStreet: { name: '', region: '', dirty: false },
      },
      _geoData: null,
      _geoResolved: false,
      _geoLang: '',
      _geoLastFailAt: 0,
      _geoBusy: false,
    };
  }

  function clampCpIdx(item) {
    if (!item || !item.track || !item.track.pts.length) return 0;
    const lo = Math.max(0, Math.min(item.track.pts.length - 1, item.i0 || 0));
    const hi = Math.max(lo, Math.min(item.track.pts.length - 1, item.i1 ?? (item.track.pts.length - 1)));
    if (item.cpIdx == null || !Number.isFinite(item.cpIdx)) {
      item.cpIdx = Math.round((lo + hi) / 2);
    }
    item.cpIdx = Math.max(lo, Math.min(hi, Math.round(item.cpIdx)));
    return item.cpIdx;
  }

  function getActiveStats(item) {
    if (!item) return null;
    if (lastStats && lastStats.i0 === item.i0 && lastStats.i1 === item.i1 && lastStats.cumKmAt instanceof Map) {
      return lastStats;
    }
    return Sticker.computeStats(item.track, item.i0, item.i1, {
      elevGainOverride: item.gainOverride,
      maxEleOverride: item.maxEleOverride,
      tempOverride: item.tempOverride,
    });
  }

  function segKmAtIdx(item, idx, statsOverride) {
    if (!item || !item.track || !item.track.pts.length) return 0;
    const st = statsOverride || getActiveStats(item);
    if (st && st.cumKmAt instanceof Map && st.cumKmAt.has(idx)) {
      return st.cumKmAt.get(idx) || 0;
    }
    return 0;
  }

  function formatCpCursorDist(km) {
    const imp = cfg.unit === 'imperial';
    const v = imp ? km * 0.621371 : km;
    return `${v.toFixed(1)}${imp ? 'mi' : 'km'}`;
  }

  function refreshStagedBadge() {
    const cnt = getStagedCount();
    const emptyBtn = $('stkStagedEmptyBtn');
    if (emptyBtn) {
      emptyBtn.textContent = cnt > 0 ? tr('stk_fromStagedCount', { n: cnt }) : tr('stk_fromStaged');
    }
    const cardTitle = $('stkStagedCardTitle');
    if (cardTitle) {
      cardTitle.textContent = cnt > 0 ? tr('stk_fromStagedCount', { n: cnt }) : tr('stk_fromStaged');
    }
    const cardSub = $('stkStagedCardSub');
    if (cardSub) {
      cardSub.textContent = cnt > 0 ? tr('stk_fromStagedSubCount', { n: cnt }) : tr('stk_fromStagedSub');
    }
  }

  function bindFileListEvents(box) {
    if (!box || box._stkFileListBound || typeof box.addEventListener !== 'function') return;
    box._stkFileListBound = true;
    box.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const delBtn = target.closest('[data-stk-remove]');
      if (delBtn && box.contains(delBtn)) {
        e.stopPropagation();
        remove(Number(delBtn.dataset.stkRemove));
        return;
      }
      const actEl = target.closest('[data-stk-action]');
      if (actEl && box.contains(actEl)) {
        const act = actEl.dataset.stkAction;
        if (act === 'demo') {
          e.stopPropagation();
          if (typeof window !== 'undefined' && typeof window.loadDemoStickerTrack === 'function') window.loadDemoStickerTrack();
          return;
        }
        if (act === 'open-staged') {
          e.stopPropagation();
          openStagedPicker();
          return;
        }
        if (act === 'open-db') {
          e.stopPropagation();
          openDbPicker();
          return;
        }
        if (act === 'pick-files') {
          pickFiles();
          return;
        }
      }
      const selEl = target.closest('[data-stk-select]');
      if (selEl && box.contains(selEl)) {
        selectFile(Number(selEl.dataset.stkSelect));
      }
    });
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target;
      const addCard = target && typeof target.closest === 'function' ? target.closest('#stkAddCard[data-stk-action="pick-files"]') : null;
      if (!addCard || !box.contains(addCard)) return;
      e.preventDefault();
      pickFiles();
    });
  }

  // ---- 文件列表与导入区 ----
  function addCardHtml() {
    const standalone = isStandaloneMode();
    const hasSample = typeof window !== 'undefined' && typeof window.loadDemoStickerTrack === 'function';
    const stagedCnt = standalone ? 0 : getStagedCount();
    const stagedLabel = stagedCnt > 0 ? tr('stk_fromStagedCount', { n: stagedCnt }) : tr('stk_fromStaged');
    const stagedSub = stagedCnt > 0 ? tr('stk_fromStagedSubCount', { n: stagedCnt }) : tr('stk_fromStagedSub');
    if (!tracks.length) {
      const dbBtn = standalone
        ? (hasSample ? `<button type="button" class="btn" data-stk-action="demo"><svg class="ic" aria-hidden="true"><use href="#i-route"/></svg>${esc(tr('stk_trySample'))}</button>` : '')
        : `<button type="button" class="btn" id="stkStagedEmptyBtn" data-stk-action="open-staged"><svg class="ic" aria-hidden="true"><use href="#i-file"/></svg>${esc(stagedLabel)}</button>
           <button type="button" class="btn" data-stk-action="open-db"><svg class="ic" aria-hidden="true"><use href="#i-database"/></svg>${esc(tr('stk_fromDb'))}</button>`;
      return `<div class="fit-empty" id="stkAddCard" data-stk-action="pick-files" role="button" tabindex="0">
        <div class="empty-icon"><svg class="ic" aria-hidden="true"><use href="#i-image"/></svg><span><svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg></span></div>
        <h3>${esc(tr('stk_emptyTitle'))}</h3>
        <p>${esc(tr('stk_emptyBody'))}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;pointer-events:auto">
          <span class="btn primary"><svg class="ic" aria-hidden="true"><use href="#i-upload"/></svg>${esc(tr('stk_addCard'))}</span>
          ${dbBtn}
        </div>
        <small><svg class="ic" aria-hidden="true"><use href="#i-key"/></svg>${esc(tr('fit_localNote'))}</small>
      </div>`;
    }
    const stagedCard = standalone ? '' : `<div class="fit-file fit-add" id="stkStagedCard" data-stk-action="open-staged" title="${esc(stagedSub)}">
      <svg class="ic" aria-hidden="true"><use href="#i-file"/></svg>
      <div class="fa-t" id="stkStagedCardTitle">${esc(stagedLabel)}</div>
      <div class="fa-s" id="stkStagedCardSub">${esc(stagedSub)}</div>
    </div>`;
    const dbCard = standalone ? '' : `<div class="fit-file fit-add" data-stk-action="open-db" title="${esc(tr('stk_fromDbSub'))}">
      <svg class="ic" aria-hidden="true"><use href="#i-database"/></svg>
      <div class="fa-t">${esc(tr('stk_fromDb'))}</div>
      <div class="fa-s">${esc(tr('stk_fromDbSub'))}</div>
    </div>`;
    return `<div class="fit-file fit-add" id="stkAddCard" data-stk-action="pick-files" title="${esc(tr('stk_addSub'))}">
      <svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>
      <div class="fa-t">${esc(tr('stk_addCard'))}</div>
      <div class="fa-s">${esc(tr('stk_addSub'))}</div>
    </div>${stagedCard}${dbCard}`;
  }

  function renderList() {
    const box = $('stkFileList');
    if (!box) return;
    bindFileListEvents(box);
    const cur = getActive();
    const cards = tracks.map((item, idx) => {
      const tk = item.track;
      const fs = item.fullStats;
      const sel = cur && cur.id === item.id;
      const cropped = tk.pts.length > 1 && (item.i0 > 0 || item.i1 < tk.pts.length - 1);
      const kindBadge = tk.kind === 'db' ? 'DB' : tk.kind.toUpperCase();
      const tags = [`<b>${kindBadge}</b>`];
      if (cropped) tags.push('<b class="t-crop">' + esc(tr('stk_croppedTag')) + '</b>');
      if (tk.hasPower) tags.push('<b class="t-pw">' + esc(tr('fit_stripPower')) + '</b>');
      if (tk.hasHr) tags.push('<b class="t-hr">' + esc(tr('fit_stripHr')) + '</b>');
      if (tk.hasCad) tags.push('<b class="t-cad">' + esc(tr('fit_tagCad')) + '</b>');
      if (tk.hasGps) tags.push('<b class="t-geo">' + esc(tr('fit_tagGeo')) + '</b>');
      if (tk.cps && tk.cps.length) tags.push('<b>' + tk.cps.length + ' CP</b>');
      const durTxt = fs.moveTimeSec != null ? Sticker.fmtDuration(fs.moveTimeSec) : '-';
      const eleTxt = fs.elevGain != null && fs.elevGain > 0 ? ` · ↑${fs.elevGain}m` : '';
      const ptsTxt = tk.pts.length ? `${tk.pts.length} ${esc(tr('fit_tagPoints'))}` : esc(tr('stk_summaryOnly'));
      return `<div class="fit-file${sel ? ' ff-selected' : ''}" data-stk-select="${idx}">
        <div class="ff-main">
          <div class="ff-name" title="${esc(item.name)}">${esc(item.name)}</div>
          <div class="ff-meta">${ptsTxt} · ${durTxt} · ${fs.distanceKm.toFixed(2)} km${eleTxt}</div>
          <div class="ff-tags">${tags.join('')}</div>
        </div>
        <button class="ff-del" data-stk-remove="${idx}" title="${esc(tr('fit_remove'))}">×</button>
      </div>`;
    }).join('');
    box.innerHTML = addCardHtml() + cards;
  }

  function pickFiles() {
    const inp = $('stkInput');
    if (inp) inp.click();
  }

  async function addFiles(fileList) {
    const list = Array.from(fileList || []);
    if (!list.length) return;
    for (const file of list) {
      const isFit = /\.fit$/i.test(file.name);
      const isGpx = /\.gpx$/i.test(file.name);
      if (!isFit && !isGpx) {
        notify(tr('stk_onlyFitGpx') + ': ' + file.name, false);
        continue;
      }
      try {
        let track;
        if (isFit) {
          const buf = new Uint8Array(await file.arrayBuffer());
          track = Sticker.parseFitTrack(buf, file.name);
        } else {
          const txt = await file.text();
          track = Sticker.parseGpxTrack(txt, file.name);
        }
        const item = createTrackItem(file.name, track);
        tracks.push(item);
        activeId = item.id;
        cfg.title = track.title || '';
        enrichDbStats(item);
        if (track.hasGps) maybeAutoResolveLocation(item, false);
      } catch (e) {
        notify(tr('fit_parseFail') + ': ' + file.name + ' - ' + e.message, false);
      }
    }
    renderAll(true);
  }

  function importBuffer(fileName, data, opts = {}) {
    if (!fileName || data == null) return false;
    const isFit = /\.fit$/i.test(fileName);
    const isGpx = /\.gpx$/i.test(fileName);
    if (!isFit && !isGpx) {
      notify(tr('stk_onlyFitGpx') + ': ' + fileName, false);
      return false;
    }
    try {
      let track;
      if (isFit) {
        const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
        track = Sticker.parseFitTrack(buf, fileName);
      } else {
        const txt = typeof data === 'string' ? data : new TextDecoder().decode(data);
        track = Sticker.parseGpxTrack(txt, fileName);
      }
      const item = createTrackItem(fileName, track);
      if (opts.source) item.stagedSource = opts.source;
      if (opts.fid != null) item.stagedFid = opts.fid;
      tracks.push(item);
      activeId = item.id;
      cfg.title = track.title || '';
      if (!track.hasGps && cfg.preset === 'climb') cfg.preset = 'classic';
      enrichDbStats(item);
      if (track.hasGps) maybeAutoResolveLocation(item, false);
      renderAll(true);
      return true;
    } catch (e) {
      notify(tr('fit_parseFail') + ': ' + fileName + ' - ' + (e.message || e), false);
      return false;
    }
  }

  function bindStagedListEvents(listEl) {
    if (!listEl || listEl._stkStagedBound || typeof listEl.addEventListener !== 'function') return;
    listEl._stkStagedBound = true;
    listEl.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const goFit = target.closest('[data-stk-action="go-fit"]');
      if (goFit && listEl.contains(goFit)) {
        closeStagedPicker();
        if (typeof switchNav === 'function') switchNav('fit');
        return;
      }
      const tripBtn = target.closest('[data-stk-action="import-trip"]');
      if (tripBtn && listEl.contains(tripBtn)) {
        importFromTripGpx();
        return;
      }
      const fitBtn = target.closest('[data-stk-staged-fit]');
      if (fitBtn && listEl.contains(fitBtn)) {
        e.stopPropagation();
        importFromFitStaged(Number(fitBtn.dataset.stkStagedFit), fitBtn.dataset.stkCrop === '1');
      }
    });
    listEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target;
      const itemEl = target && typeof target.closest === 'function' ? target.closest('.stk-staged-item[data-stk-staged-fit]') : null;
      if (!itemEl || !listEl.contains(itemEl)) return;
      e.preventDefault();
      importFromFitStaged(Number(itemEl.dataset.stkStagedFit), itemEl.dataset.stkCrop === '1');
    });
  }

  function renderStagedList() {
    const listEl = $('stkStagedList');
    const cntEl = $('stkStagedCount');
    const allBtn = $('stkStagedImportAllBtn');
    if (!listEl) return;
    bindStagedListEvents(listEl);
    const fitList = getStagedFitFiles();
    const tripGpx = getStagedTripGpx();
    const total = fitList.length + (tripGpx ? 1 : 0);
    if (cntEl) cntEl.textContent = total + ' ' + tr('stk_stagedUnit');
    if (allBtn) allBtn.style.display = fitList.length >= 2 ? '' : 'none';
    if (!total) {
      listEl.innerHTML = `<div class="tt" style="padding:18px;text-align:center">
        <div style="margin-bottom:10px">${esc(tr('stk_stagedEmpty'))}</div>
        <button type="button" class="btn btn-sm" data-stk-action="go-fit">${esc(tr('stk_goFitTool'))}</button>
      </div>`;
      return;
    }
    const parts = [];
    if (fitList.length) {
      parts.push(`<div class="tt" style="font-weight:700;padding:4px 2px 6px">${esc(tr('stk_stagedFitGroup'))} (${fitList.length})</div>`);
      for (const f of fitList) {
        const s = f.sum || {};
        const km = s.distanceKm != null ? `${s.distanceKm.toFixed(2)} km` : '-';
        const dur = s.moveTime != null ? Sticker.fmtDuration(s.moveTime) : (s.duration ? Sticker.fmtDuration(s.duration) : '-');
        const ele = (s.elevGain != null && s.elevGain > 0) ? ` · ↑${s.elevGain}m` : '';
        const badges = [];
        if (f.isSelected) badges.push(`<b class="stk-st-tag on">${esc(tr('stk_stagedCur'))}</b>`);
        if (f.hasCropDraft) badges.push(`<b class="stk-st-tag draft">${esc(tr('fit_cropDraft'))}</b>`);
        if (s.has?.power) badges.push(`<b class="stk-st-tag">${esc(tr('fit_stripPower'))}</b>`);
        if (s.has?.hr) badges.push(`<b class="stk-st-tag">${esc(tr('fit_stripHr'))}</b>`);
        const rawBtn = f.hasCropDraft
          ? `<button type="button" class="btn btn-sm" style="margin-left:auto;flex:none" data-stk-staged-fit="${Number(f.id)}" data-stk-crop="0">${esc(tr('stk_stagedImportFull'))}</button>`
          : '';
        parts.push(`<div class="act-pick-item stk-staged-item" role="button" tabindex="0" data-stk-staged-fit="${Number(f.id)}" data-stk-crop="${f.hasCropDraft ? '1' : '0'}">
          <div style="display:flex;align-items:center;gap:8px;width:100%">
            <div style="flex:1;min-width:0">
              <div class="ap-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span>${esc(f.name)}</span>${badges.join('')}
              </div>
              <div class="ap-meta">${s.points || 0} ${esc(tr('fit_tagPoints'))} · ${dur} · ${km}${ele}</div>
            </div>
            ${rawBtn}
          </div>
        </div>`);
      }
    }
    if (tripGpx) {
      parts.push(`<div class="tt" style="font-weight:700;padding:10px 2px 6px">${esc(tr('stk_stagedTripGroup'))}</div>`);
      const ele = tripGpx.hasEle ? ` · ↑${Math.round(tripGpx.elevGain || 0)}m` : '';
      parts.push(`<button type="button" class="act-pick-item" data-stk-action="import-trip">
        <span class="ap-name">${esc(tripGpx.fileName || 'route.gpx')}</span>
        <span class="ap-meta">${tripGpx.pointsCount || 0} ${esc(tr('fit_tagPoints'))} · ${Number(tripGpx.distanceKm || 0).toFixed(2)} km${ele}</span>
      </button>`);
    }
    listEl.innerHTML = parts.join('');
  }

  function openStagedPicker() {
    if (isStandaloneMode()) return;
    const mask = $('stkStagedMask');
    if (!mask) return;
    mask.classList.add('show');
    mask.onclick = (e) => { if (e.target === mask) closeStagedPicker(); };
    renderStagedList();
  }

  function closeStagedPicker() {
    const mask = $('stkStagedMask');
    if (mask) mask.classList.remove('show');
  }

  function importFromFitStaged(fid, useCrop = true) {
    if (typeof FitUI === 'undefined' || typeof FitUI.getStickerPayload !== 'function') return false;
    try {
      const payload = FitUI.getStickerPayload(fid, useCrop);
      if (!payload) return false;
      closeStagedPicker();
      const ok = importBuffer(payload.name, payload.bytes, { source: 'fit-staged', fid, cropped: payload.cropped });
      if (ok) notify(tr('stk_stagedImported', { name: payload.name }), true);
      return ok;
    } catch (e) {
      notify(tr('fit_parseFail') + ': ' + (e.message || e), false);
      return false;
    }
  }

  function importAllFromFitStaged() {
    const list = getStagedFitFiles();
    if (!list.length || typeof FitUI === 'undefined' || typeof FitUI.getStickerPayload !== 'function') return 0;
    closeStagedPicker();
    let count = 0;
    for (const f of list) {
      try {
        const payload = FitUI.getStickerPayload(f.id, true);
        if (payload && importBuffer(payload.name, payload.bytes, { source: 'fit-staged', fid: f.id, cropped: payload.cropped })) {
          count++;
        }
      } catch {}
    }
    if (count) notify(tr('stk_stagedImportedAll', { n: count }), true);
    return count;
  }

  function importFromTripGpx() {
    const g = getStagedTripGpx();
    if (!g || !g.xmlText) return false;
    closeStagedPicker();
    const ok = importBuffer(g.fileName || 'route.gpx', g.xmlText, { source: 'trip-gpx' });
    if (ok) notify(tr('stk_stagedImported', { name: g.fileName || 'route.gpx' }), true);
    return ok;
  }

  // ---- 从本地 SQLite 骑行库导入活动 ----
  function openDbPicker() {
    const mask = $('stkDbMask');
    if (!mask) return;
    mask.classList.add('show');
    mask.onclick = (e) => { if (e.target === mask) closeDbPicker(); };
    const inp = $('stkDbQ');
    if (inp) { inp.value = ''; setTimeout(() => inp.focus(), 40); }
    searchDbActivities('');
  }

  function closeDbPicker() {
    const mask = $('stkDbMask');
    if (mask) mask.classList.remove('show');
  }

  function bindDbListEvents(listEl) {
    if (!listEl || listEl._stkDbBound || typeof listEl.addEventListener !== 'function') return;
    listEl._stkDbBound = true;
    listEl.addEventListener('click', (e) => {
      const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-stk-db-id]') : null;
      if (btn && listEl.contains(btn)) {
        importDbActivity(Number(btn.dataset.stkDbId));
      }
    });
  }

  function searchDbActivities(q) {
    clearTimeout(dbSearchTimer);
    dbSearchTimer = setTimeout(async () => {
      const listEl = $('stkDbList');
      const cntEl = $('stkDbCount');
      if (!listEl || typeof apiGet !== 'function') return;
      bindDbListEvents(listEl);
      try {
        if (typeof ensureApiToken === 'function') await ensureApiToken();
        const qs = '?limit=40' + (q ? '&search=' + encodeURIComponent(q) : '');
        const d = await apiGet('/api/activities' + qs);
        const acts = d.activities || [];
        if (cntEl) cntEl.textContent = acts.length + ' ' + tr('stk_dbUnit');
        if (!acts.length) {
          listEl.innerHTML = `<div class="tt" style="padding:18px;text-align:center">${esc(tr('stk_dbEmpty'))}</div>`;
          return;
        }
        listEl.innerHTML = acts.map(a => {
          const km = (Number(a.distance || 0) / 1000).toFixed(2);
          const ele = Math.round(Number(a.total_elevation_gain || 0));
          const dur = Sticker.fmtDuration(Number(a.moving_time || 0));
          const dt = String(a.start_date_local || a.start_date || '').slice(0, 10);
          const pw = a.average_watts ? ` · ${Math.round(a.average_watts)}W` : '';
          return `<button type="button" class="act-pick-item" data-stk-db-id="${Number(a.id)}">
            <span class="ap-name">${esc(a.name || ('#' + a.id))}</span>
            <span class="ap-meta">${esc(dt)} · ${esc(a.type || '')} · ${km} km · ${dur} · ↑${ele}m${pw}</span>
          </button>`;
        }).join('');
      } catch (e) {
        listEl.innerHTML = `<div class="tt" style="padding:18px;text-align:center">${esc(e.message || e)}</div>`;
      }
    }, 120);
  }

  function importActivityPayload(payload, opts = {}) {
    if (!payload || !payload.activity) return false;
    try {
      const track = Sticker.parseDbActivity(payload);
      const displayName = opts.displayName || payload.displayName || payload.activity?.name || `Activity #${payload.activity?.id || ''}`.trim();
      const item = createTrackItem(displayName, track);
      if (payload.extras && typeof payload.extras === 'object') {
        const ex = payload.extras;
        if (ex.tempOverride != null && Number.isFinite(Number(ex.tempOverride))) {
          item.tempOverride = Number(ex.tempOverride);
        }
        if (typeof ex.startTimeText === 'string' && ex.startTimeText.trim()) {
          item.startTimeText = ex.startTimeText.trim();
        }
        if (typeof ex.locationName === 'string' && ex.locationName.trim()) {
          item.locationName = ex.locationName.trim();
          const byStyle = ensureLocByStyle(item);
          byStyle.regionCity.name = item.locationName;
          byStyle.regionCity.dirty = true;
        }
        if (typeof ex.locationRegion === 'string' && ex.locationRegion.trim()) {
          item.locationRegion = ex.locationRegion.trim();
          const byStyle = ensureLocByStyle(item);
          byStyle.regionCity.region = item.locationRegion;
          byStyle.regionCity.dirty = true;
        }
      }
      tracks.push(item);
      activeId = item.id;
      cfg.title = track.title || '';
      if (opts.preset && typeof Sticker !== 'undefined' && Array.isArray(Sticker.PRESETS) && Sticker.PRESETS.some(p => p.id === opts.preset)) {
        cfg.preset = opts.preset;
      } else if (!track.hasGps && cfg.preset === 'climb') {
        cfg.preset = 'classic';
      }
      if (opts.unit === 'imperial' || opts.unit === 'metric') {
        cfg.unit = opts.unit;
      }
      if (opts.font) cfg.font = opts.font;
      if (opts.routeColor) cfg.routeColor = resolveRc(opts.routeColor);
      if (opts.textTheme) cfg.textTheme = opts.textTheme;
      if (opts.lineWidth) cfg.lineWidth = Number(opts.lineWidth) || cfg.lineWidth;
      if (opts.brandStyle) cfg.brandStyle = opts.brandStyle;
      if (opts.photoUrl) {
        setPreviewPhotoUrl(opts.photoUrl, { skipRender: true });
      }
      if (!opts.skipEnrich && !isStandaloneMode()) enrichDbStats(item);
      if (track.hasGps && canResolveLocation() && !item.locationName) {
        maybeAutoResolveLocation(item, false);
      }
      renderAll(true);
      return true;
    } catch (e) {
      notify(tr('fit_parseFail') + ': ' + (e.message || e), false);
      return false;
    }
  }

  function setPreviewPhotoUrl(url, opts = {}) {
    if (!url) return false;
    if (cfg.previewBgUrl && cfg.previewBgUrl.startsWith('blob:') && cfg.previewBgUrl !== url) {
      try { URL.revokeObjectURL(cfg.previewBgUrl); } catch {}
    }
    photoSize = { w: 0, h: 0 };
    cfg.previewBgUrl = url;
    cfg.previewBg = 'photo';
    cfg.editTarget = 'sticker';
    inspectorTab = 'style';
    widePreview = true;
    if (!opts.skipRender) {
      const item = getActive();
      if (item) {
        renderControls(item);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => syncPhotoStageUi());
        } else {
          syncPhotoStageUi();
        }
      }
    }
    return true;
  }

  async function importDbActivity(id) {
    closeDbPicker();
    if (typeof apiGet !== 'function') return;
    try {
      if (typeof ensureApiToken === 'function') await ensureApiToken();
      const d = await apiGet('/api/sticker/activity?id=' + encodeURIComponent(id));
      const track = Sticker.parseDbActivity(d);
      const item = createTrackItem(d.activity?.name || `Activity #${id}`, track);
      tracks.push(item);
      activeId = item.id;
      cfg.title = track.title || '';
      if (!track.hasGps && cfg.preset === 'climb') cfg.preset = 'classic';
      if (track.hasGps) maybeAutoResolveLocation(item, false);
      renderAll(true);
      if (!track.hasGps) notify(tr('stk_dbNoStream'), true);
    } catch (e) {
      notify(tr('fit_parseFail') + ': ' + (e.message || e), false);
    }
  }

  function selectFile(i) {
    if (!tracks[i]) return;
    editingCpId = null;
    activeId = tracks[i].id;
    cfg.title = tracks[i].track.title || '';
    syncItemLocationStyle(tracks[i]);
    if (cfg.preset === 'locationStamp' && tracks[i].track.hasGps && !tracks[i].locationName) {
      maybeAutoResolveLocation(tracks[i], false);
    }
    renderAll(true);
  }

  function remove(i) {
    if (!tracks[i]) return;
    const wasActive = tracks[i].id === activeId;
    tracks.splice(i, 1);
    if (wasActive) {
      activeId = tracks[0] ? tracks[0].id : 0;
      cfg.title = tracks[0] ? (tracks[0].track.title || '') : '';
      if (tracks[0]) syncItemLocationStyle(tracks[0]);
    }
    if (!tracks.length) stageFullscreen = false;
    renderAll(true);
  }

  function clearAll() {
    editingCpId = null;
    tracks.length = 0;
    activeId = 0;
    lastStats = null;
    cfg.title = '';
    stageFullscreen = false;
    if (typeof TrackMap !== 'undefined') TrackMap.clear('stkMap');
    renderAll(false);
  }

  // ---- 地图与赛段裁剪交互 ----
  function buildMapTracks(item) {
    const pts = item.track.pts;
    if (!pts.length) return [];
    const splitGaps = (slicePts) => {
      const segs = [];
      let cur = [];
      let prev = null;
      for (const p of slicePts) {
        if (!validCoord(p)) continue;
        const brk = prev && ((p.segIdx != null && prev.segIdx != null && p.segIdx !== prev.segIdx)
          || (p.ts != null && prev.ts != null && p.ts - prev.ts >= 60));
        if (brk && cur.length) { segs.push(cur); cur = []; }
        cur.push(p);
        prev = p;
      }
      if (cur.length) segs.push(cur);
      return segs;
    };
    const thin = (arr, maxN = 900) => {
      if (arr.length <= maxN) return arr;
      const out = [];
      const step = (arr.length - 1) / (maxN - 1);
      for (let i = 0; i < maxN; i++) out.push(arr[Math.round(i * step)]);
      return out;
    };

    const out = [];
    if (item.i0 > 0) {
      for (const seg of splitGaps(pts.slice(0, item.i0 + 1))) {
        out.push({ latlngs: thin(seg, 450), color: '#94a3b8', weight: 2.5, opacity: 0.45 });
      }
    }
    const rawColor = resolveRc(cfg.routeColor);
    const lum = (typeof Sticker !== 'undefined' && typeof Sticker.colorLuminance === 'function') ? Sticker.colorLuminance(rawColor) : 0.5;
    const selColor = (rawColor === 'elev' || rawColor === '#ffffff' || lum > 0.95) ? '#fc4c02' : rawColor;
    for (const seg of splitGaps(pts.slice(item.i0, item.i1 + 1))) {
      out.push({ latlngs: thin(seg, 1200), color: selColor, weight: 4.5, opacity: 0.95 });
    }
    if (item.i1 < pts.length - 1) {
      for (const seg of splitGaps(pts.slice(item.i1))) {
        out.push({ latlngs: thin(seg, 450), color: '#94a3b8', weight: 2.5, opacity: 0.45 });
      }
    }
    return out;
  }

  function mapMarkers(item) {
    const list = [];
    if (cfg.showCps && item && item.track && Array.isArray(item.track.cps)) {
      for (const cp of item.track.cps) {
        if (cp && cp.enabled !== false && cp.idx >= item.i0 && cp.idx <= item.i1 && validCoord(cp)) {
          list.push({ lat: cp.lat, lon: cp.lon, kind: 'wp', label: cp.name });
        }
      }
    }
    if (item && item.track && item.track.hasGps && item.track.pts.length > 2) {
      const curIdx = clampCpIdx(item);
      const gpIdx = nearestGpsIdx(item.track.pts, curIdx, 1);
      if (gpIdx != null && validCoord(item.track.pts[gpIdx])) {
        const p = item.track.pts[gpIdx];
        const kmTxt = formatCpCursorDist(segKmAtIdx(item, curIdx));
        list.push({ lat: p.lat, lon: p.lon, kind: 'cp-pick', label: tr('stk_cpPickPin', { km: kmTxt }) });
      }
    }
    return list;
  }

  function snapGpsIdx(pts, ll, loIdx = 0, hiIdx = pts.length - 1) {
    if (!pts || !pts.length) return null;
    const loBound = Math.max(0, Math.min(pts.length - 1, Math.floor(loIdx) || 0));
    const hiBound = Math.max(loBound, Math.min(pts.length - 1, Math.floor(hiIdx)));
    const span = hiBound - loBound + 1;
    let best = null, bd = Infinity;
    const step = span > 4000 ? Math.ceil(span / 4000) : 1;
    for (let i = loBound; i <= hiBound; i += step) {
      const p = pts[i];
      if (!validCoord(p)) continue;
      const d = Sticker.haversineM(ll.lat, ll.lon, p.lat, p.lon);
      if (d < bd) { bd = d; best = i; }
    }
    if (best == null) return null;
    const lo = Math.max(loBound, best - step * 2), hi = Math.min(hiBound, best + step * 2);
    for (let i = lo; i <= hi; i++) {
      const p = pts[i];
      if (!validCoord(p)) continue;
      const d = Sticker.haversineM(ll.lat, ll.lon, p.lat, p.lon);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  function mapClickHandler(item) {
    return (ll) => {
      const cur = getActive();
      if (!cur || !item || cur.id !== item.id || !cur.track.pts.length) return;
      const idx = snapGpsIdx(cur.track.pts, ll, cur.i0, cur.i1);
      if (idx == null) return;
      setCpCursorIdx(idx, true);
    };
  }

  function mapHandlesOpts(item) {
    const pts = item.track.pts;
    if (!item.track.hasGps || pts.length < 2) return null;
    const ai = nearestGpsIdx(pts, item.i0, 1);
    const bi = nearestGpsIdx(pts, item.i1, -1);
    if (ai == null || bi == null) return null;
    const apply = (kind, ll) => {
      const idx = snapGpsIdx(pts, ll);
      if (idx == null) return false;
      if (kind === 'a') item.i0 = Math.min(idx, item.i1 - 1);
      else item.i1 = Math.max(idx, item.i0 + 1);
      return true;
    };
    return {
      a: pts[ai],
      b: pts[bi],
      onDrag: (kind, ll) => {
        if (!apply(kind, ll)) return;
        syncSliders(item);
        refreshStatsAndPreview(item);
      },
      onDrop: (kind, ll) => {
        apply(kind, ll);
        syncSliders(item);
        refreshStatsAndPreview(item);
        const st = TrackMap.state('stkMap');
        if (st) {
          TrackMap.redrawTracks(st, buildMapTracks(item), { fit: false, noAutoSE: true, markers: mapMarkers(item), handles: mapHandlesOpts(item), onMapClick: mapClickHandler(item) });
        }
      },
    };
  }

  function syncFsHead() {
    if (typeof TrackMap === 'undefined') return;
    const st = TrackMap.state('stkMap');
    if (!st || !st.fullscreen || !st.fsShell) return;
    const head = st.fsShell.querySelector('.tm-fs-head');
    if (!head) return;
    head.style.display = 'flex';
    let bar = head.querySelector('#stkFsCropBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'stkFsCropBar';
      bar.className = 'fit-cropbar';
      bar.innerHTML = '<span class="fc-t"></span><span class="fc-meta"></span>'
        + '<span class="stk-fs-cp">'
        + '<input type="text" id="stkFsCpName" class="fo-name" style="min-width:96px;max-width:140px;padding:3px 7px">'
        + '<button type="button" class="btn primary fc-cp-add" style="padding:4px 9px"></button>'
        + '</span>'
        + '<button type="button" class="btn fc-reset" style="padding:4px 10px"></button>'
        + '<button type="button" class="btn fc-done" style="padding:4px 10px"></button>';
      const fsCpInp = bar.querySelector('#stkFsCpName');
      if (fsCpInp && typeof fsCpInp.addEventListener === 'function') {
        fsCpInp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            addCpAt('cursor', null, 'stkFsCpName');
          }
        });
      }
      const fsAddBtn = bar.querySelector('.fc-cp-add');
      if (fsAddBtn && typeof fsAddBtn.addEventListener === 'function') {
        fsAddBtn.addEventListener('click', () => addCpAt('cursor', null, 'stkFsCpName'));
      }
      const fsRstBtn = bar.querySelector('.fc-reset');
      if (fsRstBtn && typeof fsRstBtn.addEventListener === 'function') {
        fsRstBtn.addEventListener('click', () => resetCrop());
      }
      const fsDoneBtn = bar.querySelector('.fc-done');
      if (fsDoneBtn && typeof fsDoneBtn.addEventListener === 'function') {
        fsDoneBtn.addEventListener('click', () => {
          const s = TrackMap.state('stkMap');
          if (s) TrackMap.toggleFullscreen(s);
        });
      }
      head.appendChild(bar);
    }
    const tEl = bar.querySelector('.fc-t');
    const mEl = bar.querySelector('.fc-meta');
    const cpWrap = bar.querySelector('.stk-fs-cp');
    const cpInp = bar.querySelector('#stkFsCpName');
    const cpAddBtn = bar.querySelector('.fc-cp-add');
    const rstBtn = bar.querySelector('.fc-reset');
    const doneBtn = bar.querySelector('.fc-done');
    if (tEl) tEl.textContent = tr('stk_cropTip');
    if (mEl) {
      const sumEl = $('stkCropSummary');
      mEl.textContent = sumEl ? sumEl.textContent : '';
    }
    const cur = getActive();
    if (cpWrap) cpWrap.style.display = (cur && cur.track && cur.track.pts.length > 1) ? '' : 'none';
    if (cpInp) cpInp.placeholder = tr('stk_cpPh');
    if (cpAddBtn && cur && cur.track && cur.track.pts.length > 1) {
      const curIdx = clampCpIdx(cur);
      cpAddBtn.textContent = tr('stk_cpAddAtKm', { km: formatCpCursorDist(segKmAtIdx(cur, curIdx)) });
    }
    if (rstBtn) rstBtn.textContent = tr('fit_cropReset');
    if (doneBtn) doneBtn.textContent = tr('fit_cropDone');
  }

  function registerMapFullscreen(st) {
    if (!st || st._stkFsRegistered) return;
    st._stkFsRegistered = true;
    st.fsRenderer = (map, _el, _extra, opts) => {
      const cur = getActive();
      if (!cur || !cur.track || !cur.track.hasGps) return;
      TrackMap.drawOn(map, buildMapTracks(cur), {
        fit: opts?.fit !== false,
        noAutoSE: true,
        markers: mapMarkers(cur),
        handles: mapHandlesOpts(cur),
        onMapClick: mapClickHandler(cur),
      });
      syncFsHead();
    };
    st.onFullscreen = (on) => {
      if (on) {
        syncFsHead();
        return;
      }
      const cur = getActive();
      if (cur) renderMap(cur, true);
    };
  }

  function renderMap(item, fit) {
    const wrap = $('stkMapWrap');
    if (!wrap) return;
    if (!item || !item.track.hasGps || typeof TrackMap === 'undefined' || !TrackMap.available()) {
      wrap.style.display = 'none';
      if (typeof TrackMap !== 'undefined') TrackMap.clear('stkMap');
      return;
    }
    wrap.style.display = '';
    const mapTracks = buildMapTracks(item);
    const markers = mapMarkers(item);
    const onMapClick = mapClickHandler(item);
    const st = TrackMap.state('stkMap');
    if (st && st.fullscreen) {
      registerMapFullscreen(st);
      TrackMap.redrawTracks(st, mapTracks, { fit: false, noAutoSE: true, markers, handles: mapHandlesOpts(item), onMapClick });
      syncFsHead();
      return;
    }
    if (st && !fit) {
      registerMapFullscreen(st);
      TrackMap.redrawTracks(st, mapTracks, { fit: false, noAutoSE: true, markers, handles: mapHandlesOpts(item), onMapClick });
      if (st.fullscreen) syncFsHead();
    } else {
      TrackMap.show('stkMap', mapTracks, { fit: true, noAutoSE: true, markers, handles: mapHandlesOpts(item), onMapClick });
      const nextSt = TrackMap.state('stkMap');
      if (nextSt) registerMapFullscreen(nextSt);
    }
  }

  // ---- 裁剪双滑块与迷你海拔条 ----
  function syncSliders(item) {
    const n = item.track.pts.length;
    const cropCard = $('stkCropCard');
    if (cropCard) cropCard.style.display = n > 1 ? '' : 'none';
    if (n <= 1) return;
    const s0 = $('stkStartRange'), s1 = $('stkEndRange'), fill = $('stkRangeFill');
    if (s0) { s0.max = String(n - 1); s0.value = String(item.i0); }
    if (s1) { s1.max = String(n - 1); s1.value = String(item.i1); }
    if (fill) {
      const p0 = (item.i0 / (n - 1)) * 100;
      const p1 = (item.i1 / (n - 1)) * 100;
      fill.style.left = p0 + '%';
      fill.style.width = Math.max(0.5, p1 - p0) + '%';
    }
    clampCpIdx(item);
    syncCpLocator(item);
  }

  function bindMiniProfilePicker(host) {
    if (!host || host._cpPickBound || typeof host.addEventListener !== 'function') return;
    host._cpPickBound = true;
    let picking = false;
    const pickAt = (clientX, immediateMap) => {
      const item = getActive();
      if (!item || !item.track || item.track.pts.length < 2) return;
      const rect = typeof host.getBoundingClientRect === 'function' ? host.getBoundingClientRect() : null;
      if (!rect || !rect.width || rect.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const rawIdx = Math.round(frac * (item.track.pts.length - 1));
      const clamped = Math.max(item.i0, Math.min(item.i1, rawIdx));
      setCpCursorIdx(clamped, immediateMap);
    };
    host.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      picking = true;
      pickAt(e.clientX, false);
    });
    host.addEventListener('pointermove', (e) => {
      if (!picking) return;
      pickAt(e.clientX, false);
    });
    const endPick = (e) => {
      if (!picking) return;
      picking = false;
      if (e && Number.isFinite(e.clientX)) pickAt(e.clientX, true);
      else {
        const item = getActive();
        if (item) renderMap(item, false);
      }
    };
    host.addEventListener('pointerup', endPick);
    host.addEventListener('pointercancel', endPick);
    host.addEventListener('click', (e) => {
      if (Number.isFinite(e.clientX)) pickAt(e.clientX, true);
    });
  }

  function renderRangeSvg(item) {
    const host = $('stkMiniProfile');
    if (!host) return;
    bindMiniProfilePicker(host);
    const pts = item.track.pts;
    const eles = pts.map((p, idx) => ({ idx, ele: p.ele })).filter(x => x.ele != null && Number.isFinite(x.ele));
    if (eles.length < 2) {
      host.innerHTML = '';
      host.style.display = 'none';
      return;
    }
    host.style.display = '';
    let minE = Infinity, maxE = -Infinity;
    for (const x of eles) { if (x.ele < minE) minE = x.ele; if (x.ele > maxE) maxE = x.ele; }
    const spanE = Math.max(5, maxE - minE);
    const W = 600, H = 56;
    const maxI = Math.max(1, pts.length - 1);
    const step = eles.length > 240 ? Math.ceil(eles.length / 240) : 1;
    const poly = [];
    for (let k = 0; k < eles.length; k += step) {
      const p = eles[k];
      const x = (p.idx / maxI) * W;
      const y = H - 4 - ((p.ele - minE) / spanE) * (H - 10);
      poly.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const last = eles[eles.length - 1];
    poly.push(`${((last.idx / maxI) * W).toFixed(1)},${(H - 4 - ((last.ele - minE) / spanE) * (H - 10)).toFixed(1)}`);
    const x0 = ((item.i0 / maxI) * W).toFixed(1);
    const x1 = ((item.i1 / maxI) * W).toFixed(1);
    const wSel = Math.max(2, Number(x1) - Number(x0));
    const curIdx = clampCpIdx(item);
    const curX = ((curIdx / maxI) * W).toFixed(1);
    const cpPins = (cfg.showCps && item.track.cps ? item.track.cps : [])
      .filter(cp => cp && cp.enabled !== false && cp.idx >= item.i0 && cp.idx <= item.i1)
      .map(cp => {
        const cx = ((cp.idx / maxI) * W).toFixed(1);
        return `<line x1="${cx}" y1="2" x2="${cx}" y2="${H}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="2,2"/><circle cx="${cx}" cy="6" r="3" fill="#f59e0b"><title>${esc(cp.name)}</title></circle>`;
      }).join('');
    const curPin = `<line x1="${curX}" y1="0" x2="${curX}" y2="${H}" stroke="#0ea5e9" stroke-width="1.5" stroke-dasharray="3,2"/><circle cx="${curX}" cy="${H - 8}" r="3.5" fill="#fff" stroke="#0ea5e9" stroke-width="2"/>`;
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <polygon points="0,${H} ${poly.join(' ')} ${W},${H}" fill="rgba(148,163,184,0.18)"/>
      <polyline points="${poly.join(' ')}" fill="none" stroke="rgba(148,163,184,0.55)" stroke-width="1.5"/>
      <rect x="${x0}" y="0" width="${wSel}" height="${H}" fill="rgba(252,76,2,0.16)"/>
      ${curPin}
      ${cpPins}
      <line x1="${x0}" y1="0" x2="${x0}" y2="${H}" stroke="#10b981" stroke-width="2"/>
      <line x1="${x1}" y1="0" x2="${x1}" y2="${H}" stroke="#ef4444" stroke-width="2"/>
    </svg>`;
  }

  function onSliderInput(which, rawVal) {
    const item = getActive();
    if (!item || item.track.pts.length < 2) return;
    const val = Math.max(0, Math.min(item.track.pts.length - 1, Math.floor(Number(rawVal) || 0)));
    if (which === 'start') item.i0 = Math.min(val, item.i1 - 1);
    else item.i1 = Math.max(val, item.i0 + 1);
    syncSliders(item);
    refreshStatsAndPreview(item);
    cancelAnimationFrame(rafMap);
    rafMap = requestAnimationFrame(() => renderMap(item, false));
  }

  function resetCrop() {
    const item = getActive();
    if (!item) return;
    item.i0 = 0;
    item.i1 = Math.max(0, item.track.pts.length - 1);
    item.gainOverride = null;
    item.maxEleOverride = null;
    renderAll(false);
  }

  // ---- 海拔/爬升校准：轨迹插值偏移弹窗 + 快速手动覆盖 ----
  function renderEleCalibUi(item, stats) {
    const restoreBtn = $('stkEleRestoreBtn');
    const hasCalib = !!(item && item.track && item.track.eleCalibrated);
    if (restoreBtn) restoreBtn.style.display = hasCalib ? '' : 'none';

    const calibBtn = $('stkEleCalibBtn');
    const hasPts = !!(item && item.track && item.track.pts && item.track.pts.length >= 2);
    if (calibBtn) calibBtn.style.display = hasPts ? '' : 'none';

    const hasGainOvr = item && item.gainOverride != null;
    const hasMaxOvr = item && item.maxEleOverride != null;
    const hasOvr = !!(hasGainOvr || hasMaxOvr);

    const tagEl = $('stkEleCalibTag');
    if (tagEl) {
      if (hasCalib && hasOvr) {
        tagEl.textContent = tr('stk_eleTagBoth');
        tagEl.style.display = '';
      } else if (hasCalib) {
        tagEl.textContent = tr('stk_eleTagTrack');
        tagEl.style.display = '';
      } else if (hasOvr) {
        tagEl.textContent = tr('stk_eleTagManual');
        tagEl.style.display = '';
      } else {
        tagEl.style.display = 'none';
      }
    }

    const clearBtn = $('stkEleClearOverrideBtn');
    if (clearBtn) clearBtn.style.display = hasOvr ? '' : 'none';

    const autoStats = (hasOvr && item)
      ? Sticker.computeStats(item.track, item.i0, item.i1)
      : stats;

    const gainInp = $('stkGainInput');
    if (gainInp) {
      gainInp.placeholder = (autoStats && autoStats.elevGain != null) ? String(autoStats.elevGain) : '-';
      if (gainInp !== document.activeElement) {
        gainInp.value = hasGainOvr ? String(item.gainOverride) : '';
      }
    }
    const maxInp = $('stkMaxEleInput');
    if (maxInp) {
      maxInp.placeholder = (autoStats && autoStats.maxEle != null) ? String(autoStats.maxEle) : '-';
      if (maxInp !== document.activeElement) {
        maxInp.value = hasMaxOvr ? String(item.maxEleOverride) : '';
      }
    }
  }

  function setEleOverride(which, rawVal) {
    const item = getActive();
    if (!item) return;
    const s = String(rawVal == null ? '' : rawVal).trim();
    if (s === '') {
      if (which === 'gain') item.gainOverride = null;
      else item.maxEleOverride = null;
      refreshStatsAndPreview(item);
      return;
    }
    const n = Number(s);
    if (!Number.isFinite(n)) return;
    if (which === 'gain') {
      if (n < 0) return;
      item.gainOverride = Math.round(n);
    } else {
      item.maxEleOverride = Math.round(n);
    }
    refreshStatsAndPreview(item);
  }

  function clearEleOverrides() {
    const item = getActive();
    if (!item) return;
    item.gainOverride = null;
    item.maxEleOverride = null;
    refreshStatsAndPreview(item);
    notify(tr('stk_eleOverrideCleared'), true);
  }

  function openManualEle() {
    const item = getActive();
    if (!item || !item.track || !item.track.pts || item.track.pts.length < 2) {
      notify(tr('stk_eleNoPts'), false);
      return;
    }
    if (typeof openManualEleModal !== 'function') return;
    const info = Sticker.elevationInfo(item.track, 500);
    if (!info || !info.points) {
      notify(tr('stk_eleNoPts'), false);
      return;
    }
    const isCropped = item.track.pts.length > 1 && (item.i0 > 0 || item.i1 < item.track.pts.length - 1);
    const cropRange = Sticker.kmRangeForIndices(item.track, item.i0, item.i1);
    const initialRange = isCropped ? cropRange : null;
    const gainTxt = info.hasEle ? (' · ↑' + Math.round(info.gain) + 'm') : '';

    openManualEleModal({
      subtitle: item.name + ' · ' + info.totalKm.toFixed(2) + ' km' + gainTxt,
      totalKm: info.totalKm,
      samples: info.samples,
      initialRange,
      cropRange,
      getEdgeElevations: (s, e) => Sticker.edgeElevations(item.track, s, e),
      applyLabel: tr('stk_eleApply'),
      onApply: (params) => {
        try {
          const r = Sticker.manualCalibrateElevation(item.track, params);
          if (!r || !r.count) {
            notify(tr(params && params.mode === 'offset' ? 'fit_eleNoOffsetPts' : 'fit_eleManualNone'), false);
            return false;
          }
          item.gainOverride = null;
          item.maxEleOverride = null;
          item.fullStats = Sticker.computeStats(item.track, 0, Math.max(0, item.track.pts.length - 1));
          renderAll(false);
          notify(tr('stk_eleManualDone', { n: r.count }), true);
          return true;
        } catch (e) {
          notify(tr('fit_eleFail') + (e.message || e), false);
          return false;
        }
      },
    });
  }

  function restoreElevation() {
    const item = getActive();
    if (!item || !item.track) return;
    const restored = Sticker.restoreElevation(item.track);
    if (!restored) return;
    item.gainOverride = null;
    item.maxEleOverride = null;
    item.fullStats = Sticker.computeStats(item.track, 0, Math.max(0, item.track.pts.length - 1));
    renderAll(false);
    notify(tr('stk_eleRestored'), true);
  }

  // ---- 实时指标汇总 + Canvas 预览刷新 ----
  function refreshStatsAndPreview(item) {
    const st = Sticker.computeStats(item.track, item.i0, item.i1, {
      elevGainOverride: item.gainOverride,
      maxEleOverride: item.maxEleOverride,
      tempOverride: item.tempOverride,
    });
    lastStats = st;

    const rangeEl = $('stkCropSummary');
    if (rangeEl) {
      const parts = item.track.pts.length > 1
        ? [tr('fit_cropRange', { a: item.i0 + 1, b: item.i1 + 1, n: item.track.pts.length }), `${st.distanceKm.toFixed(2)} km`]
        : [`${st.distanceKm.toFixed(2)} km`];
      if (st.moveTimeSec != null) parts.push(Sticker.fmtDuration(st.moveTimeSec));
      if (st.elevGain != null) parts.push(`↑${st.elevGain}m${st.elevGainOverridden ? '*' : ''}`);
      if (st.avgSpeedKmh != null) parts.push(`${st.avgSpeedKmh.toFixed(1)} km/h`);
      if (st.avgPower != null) parts.push(`${st.avgPower} W`);
      if (st.avgHr != null) parts.push(`${st.avgHr} bpm`);
      if (st.avgGradePct != null) parts.push(`${st.avgGradePct > 0.05 ? '+' : ''}${st.avgGradePct.toFixed(1)}%`);
      if (st.cps && st.cps.length && cfg.showCps) parts.push(`${st.cps.length} CP`);
      rangeEl.textContent = parts.join(' · ');
    }
    syncFsHead();

    renderRangeSvg(item);
    renderMetricToggles(item, st);
    renderEleCalibUi(item, st);
    renderCpBox(item, st);
    syncExtraPresetFields(item, st);

    const sumEl = $('stkStyleSummary');
    if (sumEl) {
      sumEl.innerHTML = `<b>${st.distanceKm.toFixed(2)} km</b> · ${cfg.metrics.length} ${esc(langCode() === 'en' ? 'metrics' : '项指标')}`;
    }
    const badgeEl = $('stkTabCropBadge');
    if (badgeEl) badgeEl.textContent = `(${st.distanceKm.toFixed(1)}km)`;

    cancelAnimationFrame(rafDraw);
    rafDraw = requestAnimationFrame(() => drawPreview(item, st));
  }

  function drawPreview(item, stats) {
    const canvas = $('stkCanvas');
    if (!canvas || !item || !stats) return;
    const scale = effectiveRenderScale(cfg.scale);
    const dim = Sticker.renderCanvas(canvas, item.track, stats, {
      ...cfg,
      tempC: item.tempOverride != null ? item.tempOverride : cfg.tempC,
      startTimeText: item.startTimeText || cfg.startTimeText,
      locationName: item.locationName || cfg.locationName,
      locationRegion: item.locationRegion || cfg.locationRegion,
      scale,
      lang: langCode(),
      routeColor: resolveRc(cfg.routeColor),
    });
    lastVisualCenter = Sticker.measureCanvasVisualCenter(canvas);
    syncPhotoStageUi(dim);
  }

  const PRESET_ICONS = {
    classic:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="1" width="14" height="14" rx="2" opacity=".45"/><path d="M6 5h8M5 8.5h10M7 12h6" stroke-linecap="round"/></svg>',
    frostedCard:   '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="1.5" width="16" height="13" rx="2.5"/><path d="M5 5.5c2-2 4 1 6-1s2-1 4 0" stroke-linecap="round"/><rect x="4.5" y="9" width="5" height="3.5" rx="1"/><rect x="10.5" y="9" width="5" height="3.5" rx="1"/></svg>',
    magazine:      '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.5h14M5 6.5h10" stroke-linecap="round"/><path d="M5 6.5h10" stroke-width="2.6"/><path d="M3 11.5h14M6.5 11.5v3M13.5 11.5v3" stroke-linecap="round"/></svg>',
    pills:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="2" width="11" height="3.5" rx="1.7"/><rect x="6" y="6.5" width="11" height="3.5" rx="1.7"/><rect x="3" y="11" width="10" height="3.5" rx="1.7"/></svg>',
    dotted:        '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4c3-2 6 2 12-1" stroke-linecap="round"/><path d="M3 8.5h4M13 8.5h4M3 12h5M12 12h5" stroke-linecap="round"/><circle cx="10" cy="8.5" r=".7" fill="currentColor"/><circle cx="10" cy="12" r=".7" fill="currentColor"/></svg>',
    receipt:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 1.5h12v12l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z"/><path d="M6.5 5.5h7M6.5 8.5h7" stroke-linecap="round"/></svg>',
    medal:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="10" cy="6" r="4.2"/><path d="M6 12.5h8M4.5 14.5h11" stroke-linecap="round"/></svg>',
    cornerStamp:   '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="1.5" width="14" height="13" rx="2.5"/><path d="M6 4.5v3M6 10h6M6 12.5h8" stroke-linecap="round"/></svg>',
    routeOnly:     '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 12.5C5 7 9 11 11 6.5S15 4 16.5 3.5" stroke-linecap="round"/><circle cx="4" cy="12.5" r="1.4" fill="currentColor"/><circle cx="16.5" cy="3.5" r="1.4" fill="currentColor"/></svg>',
    split:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 11.5C4.5 6 7 9 9.5 4.5" stroke-linecap="round"/><path d="M12 4.5h5M12 8h5M12 11.5h5" stroke-linecap="round"/></svg>',
    leftRail:      '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.5v11" stroke-width="2.2" stroke-linecap="round"/><path d="M5.5 4.5h3M5.5 8h3M5.5 11.5h3M11.5 11.5c2-5 4-2 5.5-7" stroke-linecap="round"/></svg>',
    rightRail:     '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3.5 11.5C5 6 8 9 10.5 4" stroke-linecap="round"/><path d="M14 2.5v3M14 6.8v3M14 11v2.8M16.5 2.5v3M16.5 6.8v3M16.5 11v2.8" stroke-linecap="round"/></svg>',
    bar:           '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7.5C6.5 3 10 8 16 3.5" stroke-linecap="round"/><path d="M3 12.5h3.5M8.2 12.5h3.5M13.5 12.5H17" stroke-linecap="round" stroke-width="2"/></svg>',
    minimalDual:   '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 6.5C7 3 11 6.5 16 3" stroke-linecap="round"/><path d="M3 9.5h14" opacity=".6"/><path d="M3 12.5h4M8.5 12.5h4M14 12.5h3" stroke-linecap="round"/></svg>',
    stravaPro:     '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="4" width="5" height="8" rx="1"/><path d="M9 6h3.5M9 10h4.5" stroke-linecap="round"/><path d="M15.5 6h2M15.5 10h2" stroke-linecap="round"/></svg>',
    climb:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 5c3-2.5 7 1.5 14-2" stroke-linecap="round"/><path d="M3 11l4-3 4 1.5 6-3V11z" opacity=".8"/><path d="M3 13.5h14" stroke-linecap="round"/></svg>',
    hud:           '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 5V2.5h2.5M15.5 2.5H18V5M2 11v2.5h2.5M15.5 13.5H18V11" stroke-linecap="round"/><path d="M4.5 11.5l3.5-2.5 3 1.5 4.5-3" stroke-linecap="round"/></svg>',
    badge:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 7c2.5-3.5 6 0 10-3" stroke-linecap="round"/><path d="M4 12h3M8.5 12h3M13 12h3" stroke-linecap="round"/></svg>',
    tempPill:      '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="4" width="16" height="8" rx="4"/><circle cx="7" cy="8" r="1.5"/><path d="M10.5 8h4.5" stroke-linecap="round"/></svg>',
    timePill:      '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="4.5" width="16" height="8" rx="4"/><path d="M6.5 2.2h7M9 8.5h5" stroke-linecap="round"/></svg>',
    locationStamp: '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 5.5h12M3 9h14M4 12.2h4M13 12.2h3" stroke-linecap="round"/></svg>',
  };

  function bindControlListEvents(presetsEl, brandEl, fontEl, colorsEl) {
    if (presetsEl && !presetsEl._stkBound && typeof presetsEl.addEventListener === 'function') {
      presetsEl._stkBound = true;
      presetsEl.addEventListener('click', (e) => {
        const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-stk-preset]') : null;
        if (btn && presetsEl.contains(btn)) setPreset(btn.dataset.stkPreset);
      });
    }
    if (brandEl && !brandEl._stkBound && typeof brandEl.addEventListener === 'function') {
      brandEl._stkBound = true;
      brandEl.addEventListener('click', (e) => {
        const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-stk-brand]') : null;
        if (btn && brandEl.contains(btn)) setBrand(btn.dataset.stkBrand);
      });
    }
    if (fontEl && !fontEl._stkBound && typeof fontEl.addEventListener === 'function') {
      fontEl._stkBound = true;
      fontEl.addEventListener('click', (e) => {
        const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-stk-font]') : null;
        if (btn && fontEl.contains(btn)) setFont(btn.dataset.stkFont);
      });
    }
    if (colorsEl && !colorsEl._stkBound && typeof colorsEl.addEventListener === 'function') {
      colorsEl._stkBound = true;
      colorsEl.addEventListener('click', (e) => {
        const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-stk-color]') : null;
        if (btn && colorsEl.contains(btn)) setColor(btn.dataset.stkColor);
      });
    }
  }

  function renderControls(item) {
    const lang = langCode();
    const presetsEl = $('stkPresetList');
    const brandEl = $('stkBrandList');
    const fontEl = $('stkFontList');
    const colorsEl = $('stkColorList');
    bindControlListEvents(presetsEl, brandEl, fontEl, colorsEl);
    if (presetsEl) {
      presetsEl.innerHTML = Sticker.PRESETS.map(p => {
        const name = lang === 'en' ? p.en : p.zh;
        const ic = PRESET_ICONS[p.id] || PRESET_ICONS.badge;
        return `<button type="button" class="stk-preset-opt${cfg.preset === p.id ? ' on' : ''}" data-stk-preset="${p.id}" title="${esc(name)}"><span class="stk-p-ic" aria-hidden="true">${ic}</span><span class="stk-p-name">${esc(name)}</span></button>`;
      }).join('');
    }
    const presetCurEl = $('stkPresetCur');
    if (presetCurEl) {
      const curP = Sticker.PRESETS.find(p => p.id === cfg.preset) || Sticker.PRESETS[0];
      presetCurEl.textContent = `${lang === 'en' ? curP.en : curP.zh} · ${Sticker.PRESETS.length}${lang === 'en' ? '' : ' 款'}`;
    }
    if (brandEl) {
      brandEl.innerHTML = Sticker.BRAND_STYLES.map(b =>
        `<button type="button" class="stk-pill${cfg.brandStyle === b.id ? ' on' : ''}" data-stk-brand="${b.id}">${esc(lang === 'en' ? b.en : b.zh)}</button>`
      ).join('');
    }
    if (fontEl) {
      fontEl.innerHTML = Sticker.FONTS.map(f => {
        const name = lang === 'en' ? f.en : f.zh;
        const st = `font-family:${esc(f.family)};font-weight:${f.w || '700'};font-style:${f.style || 'normal'};letter-spacing:${f.tracking ? (f.tracking + 'em') : '0'}`;
        return `<button type="button" class="stk-font-opt${cfg.font === f.id ? ' on' : ''}" data-stk-font="${f.id}" title="${esc(name)}"><span class="stk-f-sample" style="${st}">${esc(f.sample || '42.8km')}</span><span class="stk-f-name">${esc(name)}</span></button>`;
      }).join('');
    }
    const fontCurEl = $('stkFontCur');
    if (fontCurEl) {
      const curF = Sticker.FONTS.find(f => f.id === cfg.font) || Sticker.FONTS[0];
      fontCurEl.textContent = `${lang === 'en' ? curF.en : curF.zh} · ${Sticker.FONTS.length}${lang === 'en' ? '' : ' 款'}`;
    }
    if (colorsEl) {
      if (!colorsEl.children.length || colorsEl.dataset.lang !== lang) {
        colorsEl.dataset.lang = lang;
        colorsEl.innerHTML = Sticker.COLORS.map(c => {
          const title = lang === 'en' ? (c.en || c.zh) : c.zh;
          return `<button type="button" class="stk-swatch" data-stk-color="${c.id}" title="${esc(title)}" style="background:${c.hex}"></button>`;
        }).join('');
      }
    }
    syncColorControls();
    document.querySelectorAll('[data-stk-theme]').forEach(b => b.classList.toggle('on', b.dataset.stkTheme === cfg.textTheme));
    document.querySelectorAll('[data-stk-aspect]').forEach(b => b.classList.toggle('on', b.dataset.stkAspect === cfg.aspect));
    document.querySelectorAll('[data-stk-paspect]').forEach(b => b.classList.toggle('on', b.dataset.stkPaspect === cfg.photoAspect));
    document.querySelectorAll('[data-stk-scale]').forEach(b => b.classList.toggle('on', Number(b.dataset.stkScale) === cfg.scale));
    document.querySelectorAll('[data-stk-lw]').forEach(b => b.classList.toggle('on', Number(b.dataset.stkLw) === cfg.lineWidth));
    document.querySelectorAll('[data-stk-unit]').forEach(b => b.classList.toggle('on', b.dataset.stkUnit === cfg.unit));
    document.querySelectorAll('[data-stk-spmode]').forEach(b => b.classList.toggle('on', b.dataset.stkSpmode === cfg.speedMode));
    document.querySelectorAll('[data-stk-bg]').forEach(b => b.classList.toggle('on', b.dataset.stkBg === cfg.previewBg));

    const titleInp = $('stkTitleInput');
    if (titleInp && titleInp !== document.activeElement) titleInp.value = cfg.title;
    const rtCk = $('stkShowRoute'); if (rtCk) rtCk.checked = cfg.showRoute;
    const stCk = $('stkShowStart'); if (stCk) stCk.checked = cfg.showStart;
    const enCk = $('stkShowEnd');   if (enCk) enCk.checked = cfg.showEnd;
    const dtCk = $('stkShowDate');  if (dtCk) dtCk.checked = cfg.showDate;
    const cpCk = $('stkShowCps');   if (cpCk) cpCk.checked = cfg.showCps;
    syncInspectorTabs();
    syncPickerDrawers();
    syncPhotoStageUi();
    syncTransformControls();
    syncMetricsCollapseUi();
    if (item && lastStats) renderMetricToggles(item, lastStats);
  }

  function syncMetricsCollapseUi(selectedCount) {
    const card = $('stkMetricsCard');
    if (card && card.classList) card.classList.toggle('collapsed', !!metricsCollapsed);
    const body = $('stkMetricsBody');
    if (body && body.style) body.style.display = metricsCollapsed ? 'none' : '';
    const btn = $('stkMetricsToggleBtn');
    if (btn) btn.setAttribute?.('aria-expanded', metricsCollapsed ? 'false' : 'true');
    const txt = $('stkMetricsToggleText');
    if (txt) txt.textContent = tr(metricsCollapsed ? 'stk_metricsExpand' : 'stk_metricsCollapse');
    const sum = $('stkMetricsSummary');
    if (sum) {
      const cnt = Number.isFinite(selectedCount) ? selectedCount : cfg.metrics.length;
      sum.textContent = tr('stk_metricsSelected', { n: cnt });
    }
  }

  function toggleMetricsCollapse(force) {
    metricsCollapsed = force !== undefined ? !!force : !metricsCollapsed;
    saveMetricsCollapsed(metricsCollapsed);
    syncMetricsCollapseUi();
    return metricsCollapsed;
  }

  function bindMetricCheckEvents(box) {
    if (!box || box._stkMetricBound || typeof box.addEventListener !== 'function') return;
    box._stkMetricBound = true;
    box.addEventListener('change', (e) => {
      const inp = e.target;
      if (inp && inp.dataset && inp.dataset.stkMetric) {
        toggleMetric(inp.dataset.stkMetric, inp.checked);
      }
    });
  }

  function renderMetricToggles(item, stats) {
    const box = $('stkMetricChecks');
    if (!box) { syncMetricsCollapseUi(); return; }
    bindMetricCheckEvents(box);
    const lang = langCode();
    const isFoot = item.track.sport === 'running' || item.track.sport === 'walking' || item.track.sport === 'hiking';
    const speedKey = cfg.speedMode === 'pace' ? 'pace' : (cfg.speedMode === 'speed' ? 'speed' : (isFoot ? 'pace' : 'speed'));
    const allKeys = ['distance', speedKey, 'time', 'elapsed', 'elevGain', 'avgPower', 'avgHr', 'avgCadence', 'avgGrade', 'maxEle', 'calories', 'avgTemp', 'co2Saved', 'yearTotalKm', 'yearCount', 'monthTotalKm'];
    let checkedCount = 0;
    const html = allKeys.map(k => {
      const val = Sticker.formatMetric(k, stats, { unit: cfg.unit, lang, sport: item.track.sport });
      if (!val) return '';
      const activeKey = k === speedKey && cfg.metrics.includes('speedOrPace') ? 'speedOrPace' : k;
      const checked = cfg.metrics.includes(activeKey) || cfg.metrics.includes(k);
      if (checked) checkedCount++;
      return `<label class="stk-mchip${checked ? ' on' : ''}">
        <input type="checkbox" data-stk-metric="${k}" ${checked ? 'checked' : ''}>
        <span>${esc(val.label)}</span><b>${esc(val.text)}</b>
      </label>`;
    }).filter(Boolean).join('');
    box.innerHTML = html;
    syncMetricsCollapseUi(checkedCount);
  }

  function syncCpLocator(item, statsOverride) {
    const locBox = $('stkCpLoc');
    if (!item || !item.track || item.track.pts.length <= 1) {
      if (locBox) locBox.style.display = 'none';
      return;
    }
    if (locBox) locBox.style.display = '';
    const st = statsOverride || getActiveStats(item);
    const curIdx = clampCpIdx(item);
    const rng = $('stkCpPosRange');
    if (rng) {
      rng.min = String(item.i0);
      rng.max = String(item.i1);
      rng.value = String(curIdx);
      rng.disabled = item.i1 <= item.i0;
    }
    const unitImp = cfg.unit === 'imperial';
    const segKm = segKmAtIdx(item, curIdx, st);
    const totalKm = Math.max(0, st?.distanceKm ?? segKmAtIdx(item, item.i1, st));
    const dispVal = unitImp ? segKm * 0.621371 : segKm;
    const dispTotal = unitImp ? totalKm * 0.621371 : totalKm;
    const unitTxt = unitImp ? 'mi' : 'km';
    const dec = dispTotal > 0 && dispTotal < 2 ? 2 : 1;

    const kmInp = $('stkCpKmInput');
    if (kmInp) {
      kmInp.max = dispTotal > 0 ? dispTotal.toFixed(2) : '0';
      kmInp.step = dispTotal > 0 && dispTotal < 2 ? '0.05' : '0.1';
      kmInp.disabled = totalKm <= 0;
      if (typeof document === 'undefined' || kmInp !== document.activeElement) {
        kmInp.value = dispVal.toFixed(dec);
      }
    }
    const unitEl = $('stkCpKmUnit');
    if (unitEl) unitEl.textContent = unitTxt;

    const metaEl = $('stkCpCursorMeta');
    if (metaEl) {
      const p = item.track.pts[curIdx];
      const parts = [`${dispVal.toFixed(dec)} / ${dispTotal.toFixed(dec)} ${unitTxt}`];
      if (p && p.ele != null && Number.isFinite(p.ele)) {
        const eleVal = unitImp ? Math.round(p.ele * 3.28084) : Math.round(p.ele);
        parts.push(`${eleVal}${unitImp ? 'ft' : 'm'}`);
      }
      metaEl.textContent = parts.join(' · ');
    }
  }

  const CP_EDIT_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';

  function defaultCpName(which, existing) {
    if (which === 'start' || which === 'end') {
      const key = which === 'start' ? 'stk_cpDefaultStart' : 'stk_cpDefaultEnd';
      const localized = tr(key);
      const base = (localized && localized !== key)
        ? localized
        : (which === 'start' ? (langCode() === 'en' ? 'Start' : '起点') : (langCode() === 'en' ? 'End' : '终点'));
      if (!existing.some(c => c && c.name === base)) return base;
    }
    let nextNum = existing.length + 1;
    while (existing.some(c => c && c.name === 'CP' + nextNum)) nextNum++;
    return 'CP' + nextNum;
  }

  function bindCpBoxEvents(box) {
    if (!box || box._stkCpBound || typeof box.addEventListener !== 'function') return;
    box._stkCpBound = true;
    box.addEventListener('pointerdown', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const okOrCancel = target.closest('.stk-cp-ok, .stk-cp-cancel');
      if (okOrCancel && box.contains(okOrCancel)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const nameOrEdit = target.closest('.stk-cp-name, .stk-cp-edit');
      if (nameOrEdit && box.contains(nameOrEdit) && $('stkCpRenameInp')) {
        e.preventDefault();
      }
    });
    box.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const actEl = target.closest('[data-stk-cp-act]');
      if (!actEl || !box.contains(actEl)) return;
      const act = actEl.dataset.stkCpAct;
      const cpId = actEl.dataset.cpId;
      if (act === 'remove') {
        e.preventDefault();
        e.stopPropagation();
        removeCp(cpId);
      } else if (act === 'ok') {
        e.preventDefault();
        e.stopPropagation();
        const inp = $('stkCpRenameInp');
        commitRenameCp(cpId, inp ? inp.value : '');
      } else if (act === 'cancel') {
        e.preventDefault();
        e.stopPropagation();
        cancelRenameCp();
      } else if (act === 'rename') {
        startRenameCp(cpId);
      }
    });
    box.addEventListener('change', (e) => {
      const inp = e.target;
      if (inp && inp.dataset && inp.dataset.stkCpAct === 'toggle') {
        toggleCp(inp.dataset.cpId, inp.checked);
      }
    });
    box.addEventListener('keydown', (e) => {
      const inp = e.target;
      if (!inp || inp.id !== 'stkCpRenameInp') return;
      const cpId = inp.dataset?.cpRename;
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        commitRenameCp(cpId, inp.value);
      } else if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        cancelRenameCp();
      }
    });
    box.addEventListener('focusout', (e) => {
      const inp = e.target;
      if (!inp || inp.id !== 'stkCpRenameInp') return;
      commitRenameCp(inp.dataset?.cpRename, inp.value);
    });
  }

  function renderCpBox(item, stats) {
    const card = $('stkCpCard');
    const box = $('stkCpList');
    if (!box) return;
    bindCpBoxEvents(box);
    if (card) card.style.display = item.track.pts.length > 1 ? '' : 'none';
    syncCpLocator(item, stats);
    const cps = item && item.track && Array.isArray(item.track.cps) ? item.track.cps : [];
    if (editingCpId && !cps.some(c => c && c.id === editingCpId)) editingCpId = null;
    const cntEl = $('stkCpCount');
    const activeCount = (stats && stats.cps ? stats.cps.length : 0);
    if (cntEl) cntEl.textContent = cps.length ? `(${activeCount}/${cps.length})` : '';
    if (!cps.length) {
      box.innerHTML = `<span class="tt">${esc(tr('stk_cpEmpty'))}</span>`;
      return;
    }
    const kmById = new Map((stats?.cps || []).map(c => [c.id, c.segKm]));
    box.innerHTML = cps.map(cp => {
      const inRange = cp.idx >= item.i0 && cp.idx <= item.i1;
      const checked = cp.enabled !== false;
      const isEditing = editingCpId === cp.id;
      const d = kmById.get(cp.id);
      const unitImp = cfg.unit === 'imperial';
      const dStr = d != null ? (unitImp ? (d * 0.621371).toFixed(1) + 'mi' : d.toFixed(1) + 'km') : '';
      const kmTxt = inRange && dStr ? dStr : (!inRange ? `(${tr('stk_cpOut')})` : '');
      const delBtn = cp.manual
        ? `<button type="button" class="stk-cp-del" data-stk-cp-act="remove" data-cp-id="${esc(cp.id)}" title="${esc(tr('fit_remove'))}" aria-label="${esc(tr('fit_remove'))}">×</button>`
        : '';
      if (isEditing) {
        return `<div class="stk-mchip stk-cp-chip editing${checked && inRange ? ' on' : ''}" data-cp-id="${esc(cp.id)}" style="${inRange ? '' : 'opacity:.5'}">
          <input type="checkbox" data-stk-cp-act="toggle" data-cp-id="${esc(cp.id)}" ${checked ? 'checked' : ''} aria-label="${esc(cp.name)}">
          <input type="text" id="stkCpRenameInp" class="stk-cp-rename-inp" data-cp-rename="${esc(cp.id)}" value="${esc(cp.name)}" maxlength="40" placeholder="${esc(tr('stk_cpPh'))}">
          ${kmTxt ? `<b>${esc(kmTxt)}</b>` : ''}
          <button type="button" class="stk-cp-act stk-cp-ok" data-stk-cp-act="ok" data-cp-id="${esc(cp.id)}" title="${esc(tr('modal_save'))}" aria-label="${esc(tr('modal_save'))}">✓</button>
          <button type="button" class="stk-cp-act stk-cp-cancel" data-stk-cp-act="cancel" data-cp-id="${esc(cp.id)}" title="${esc(tr('modal_cancel'))}" aria-label="${esc(tr('modal_cancel'))}">✕</button>
        </div>`;
      }
      return `<div class="stk-mchip stk-cp-chip${checked && inRange ? ' on' : ''}" data-cp-id="${esc(cp.id)}" style="${inRange ? '' : 'opacity:.5'}">
        <input type="checkbox" data-stk-cp-act="toggle" data-cp-id="${esc(cp.id)}" ${checked ? 'checked' : ''} aria-label="${esc(cp.name)}">
        <button type="button" class="stk-cp-name" data-stk-cp-act="rename" data-cp-id="${esc(cp.id)}" title="${esc(tr('stk_cpRenameHint'))}"><span>${esc(cp.name)}</span></button>
        ${kmTxt ? `<b>${esc(kmTxt)}</b>` : ''}
        <button type="button" class="stk-cp-act stk-cp-edit" data-stk-cp-act="rename" data-cp-id="${esc(cp.id)}" title="${esc(tr('stk_cpRename'))}" aria-label="${esc(tr('stk_cpRename'))}">${CP_EDIT_SVG}</button>
        ${delBtn}
      </div>`;
    }).join('');
  }

  function setCpCursorIdx(rawIdx, immediateMap = true) {
    const item = getActive();
    if (!item || !item.track || item.track.pts.length < 2) return 0;
    const idx = Math.max(item.i0, Math.min(item.i1, Math.round(Number(rawIdx) || 0)));
    item.cpIdx = idx;
    syncCpLocator(item);
    renderRangeSvg(item);
    syncFsHead();
    if (immediateMap) {
      renderMap(item, false);
    } else {
      cancelAnimationFrame(rafMap);
      rafMap = requestAnimationFrame(() => renderMap(item, false));
    }
    return idx;
  }

  function onCpSliderInput(rawVal) {
    setCpCursorIdx(rawVal, false);
  }

  function setCpKm(rawVal, fromInput = false) {
    const item = getActive();
    if (!item || !item.track || item.track.pts.length < 2) return 0;
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return clampCpIdx(item);
    const st = getActiveStats(item);
    const unitImp = cfg.unit === 'imperial';
    const wantKm = Math.max(0, unitImp ? num / 0.621371 : num);
    const idx = typeof Sticker.indexAtSegKm === 'function'
      ? Sticker.indexAtSegKm(item.track, item.i0, item.i1, wantKm, st?.cumKmAt)
      : clampCpIdx(item);
    return setCpCursorIdx(idx, !fromInput);
  }

  function toggleCp(id, checked) {
    const item = getActive();
    if (!item || !item.track.cps) return;
    const cp = item.track.cps.find(c => c.id === id);
    if (!cp) return;
    cp.enabled = !!checked;
    refreshStatsAndPreview(item);
    renderMap(item, false);
  }

  function addCpAt(which = 'cursor', explicitIdx = null, nameInputId = 'stkCpName') {
    const item = getActive();
    if (!item || !item.track.pts.length) return;
    const pts = item.track.pts;
    let targetIdx;
    if (which === 'start') targetIdx = item.i0;
    else if (which === 'end') targetIdx = item.i1;
    else if (explicitIdx != null && Number.isFinite(Number(explicitIdx))) {
      targetIdx = Math.max(0, Math.min(pts.length - 1, Math.round(Number(explicitIdx))));
    } else {
      targetIdx = clampCpIdx(item);
    }
    const dir = which === 'end' ? -1 : 1;
    let rawIdx = nearestGpsIdx(pts, targetIdx, dir) ?? targetIdx;
    if (which === 'cursor' && (rawIdx < item.i0 || rawIdx > item.i1) && validCoord(pts[targetIdx])) {
      rawIdx = targetIdx;
    }
    const p = pts[rawIdx];
    const inp = $(nameInputId || 'stkCpName') || $('stkCpName');
    const customName = inp ? inp.value.trim() : '';
    const existing = item.track.cps || [];
    if (which === 'start' || which === 'end') {
      const existingAnchor = existing.find(c =>
        c && c.manual && c.idx === rawIdx && (c.anchor === which || !c.anchor)
      );
      if (existingAnchor) {
        existingAnchor.anchor = which;
        existingAnchor.enabled = true;
        cfg.showCps = true;
        if (customName) {
          existingAnchor.name = customName;
          if (inp) inp.value = '';
          editingCpId = null;
          renderControls(item);
          refreshStatsAndPreview(item);
          renderMap(item, false);
          renderList();
        } else {
          renderControls(item);
          refreshStatsAndPreview(item);
          renderMap(item, false);
          renderList();
          startRenameCp(existingAnchor.id);
        }
        return existingAnchor;
      }
    }
    const cp = {
      id: 'cp-m-' + (++seq),
      idx: rawIdx,
      lat: p?.lat ?? null,
      lon: p?.lon ?? null,
      ele: p?.ele ?? null,
      name: customName || defaultCpName(which, existing),
      type: 'generic',
      anchor: (which === 'start' || which === 'end') ? which : undefined,
      enabled: true,
      manual: true,
    };
    editingCpId = null;
    item.track.cps = existing;
    item.track.cps.push(cp);
    item.track.cps.sort((a, b) => a.idx - b.idx);
    if (inp) inp.value = '';
    cfg.showCps = true;
    renderControls(item);
    refreshStatsAndPreview(item);
    renderMap(item, false);
    renderList();
    return cp;
  }

  function renameCp(id, newName) {
    const item = getActive();
    if (!item || !item.track || !Array.isArray(item.track.cps)) return null;
    const cp = item.track.cps.find(c => c && c.id === id);
    if (!cp) return null;
    const next = String(newName ?? '').trim();
    if (!next) {
      if (editingCpId === id) {
        editingCpId = null;
        renderCpBox(item, lastStats || getActiveStats(item));
      }
      return null;
    }
    if (editingCpId === id) editingCpId = null;
    if (cp.name !== next) {
      cp.name = next;
      refreshStatsAndPreview(item);
      renderMap(item, false);
      renderList();
    } else {
      renderCpBox(item, lastStats || getActiveStats(item));
    }
    return cp;
  }

  function startRenameCp(id) {
    const item = getActive();
    if (!item || !item.track || !Array.isArray(item.track.cps)) return false;
    const cp = item.track.cps.find(c => c && c.id === id);
    if (!cp) return false;
    if (editingCpId && editingCpId !== id) {
      const prevInp = $('stkCpRenameInp');
      if (prevInp) renameCp(editingCpId, prevInp.value);
      else editingCpId = null;
    }
    editingCpId = id;
    renderCpBox(item, lastStats || getActiveStats(item));
    const box = $('stkCpList');
    const inp = (box && typeof box.querySelector === 'function' ? box.querySelector('[data-cp-rename]') : null) || $('stkCpRenameInp');
    if (inp) {
      if (typeof inp.focus === 'function') inp.focus();
      if (typeof inp.select === 'function') inp.select();
    }
    return true;
  }

  function commitRenameCp(id, rawName) {
    if (editingCpId !== id) return null;
    return renameCp(id, rawName);
  }

  function cancelRenameCp() {
    if (!editingCpId) return false;
    editingCpId = null;
    const item = getActive();
    if (item) renderCpBox(item, lastStats || getActiveStats(item));
    return true;
  }

  function removeCp(id) {
    const item = getActive();
    if (!item || !item.track.cps) return;
    if (editingCpId === id) editingCpId = null;
    item.track.cps = item.track.cps.filter(c => c.id !== id);
    refreshStatsAndPreview(item);
    renderMap(item, false);
    renderList();
  }

  function renderAll(fitMap = true) {
    renderList();
    const item = getActive();
    const work = $('stkWorkspace');
    if (!work) return;
    if (!item) {
      if (stageFullscreen) {
        stageFullscreen = false;
        syncStageFullscreenHost();
      }
      work.style.display = 'none';
      return;
    }
    work.style.display = '';
    syncSliders(item);
    renderControls(item);
    refreshStatsAndPreview(item);
    renderMap(item, fitMap);
    renderList();
  }

  // ---- 工作台页签 + 图层微调 + 严格比例自适应 ----
  function clampNum(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, n));
  }

  function syncInspectorTabs() {
    document.querySelectorAll('[data-stk-itab]').forEach(b => b.classList.toggle('on', b.dataset.stkItab === inspectorTab));
    const work = $('stkWorkspace');
    if (work && work.dataset) work.dataset.itab = inspectorTab;
    const pStyle = $('stkPaneStyle'); if (pStyle) pStyle.style.display = inspectorTab === 'style' ? '' : 'none';
    const pCrop = $('stkPaneCrop');   if (pCrop)  pCrop.style.display  = inspectorTab === 'crop'  ? '' : 'none';
  }

  function syncPickerDrawers() {
    const pBtn = $('stkPresetToggle');
    const fBtn = $('stkFontToggle');
    const pDrawer = $('stkPresetDrawer');
    const fDrawer = $('stkFontDrawer');
    if (pBtn && pBtn.classList) pBtn.classList.toggle('on', openPicker === 'preset');
    if (fBtn && fBtn.classList) fBtn.classList.toggle('on', openPicker === 'font');
    if (pDrawer) pDrawer.style.display = openPicker === 'preset' ? '' : 'none';
    if (fDrawer) fDrawer.style.display = openPicker === 'font' ? '' : 'none';
  }

  function togglePicker(which) {
    const w = which === 'preset' || which === 'font' ? which : '';
    openPicker = openPicker === w ? '' : w;
    syncPickerDrawers();
  }

  function setInspectorTab(tab) {
    inspectorTab = tab === 'crop' ? 'crop' : 'style';
    syncInspectorTabs();
    const item = getActive();
    if (inspectorTab === 'crop' && item) {
      setTimeout(() => {
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('stkMap') : null;
        if (st && st.map && typeof st.map.invalidateSize === 'function') st.map.invalidateSize();
        renderMap(item, true);
      }, 40);
    } else if (inspectorTab === 'style') {
      requestAnimationFrame(() => syncPhotoStageUi());
    }
  }

  function getActivePhotoSpec() {
    const img = $('stkPhotoImg');
    const pw = photoSize.w || (img && img.naturalWidth) || 1600;
    const ph = photoSize.h || (img && img.naturalHeight) || 1200;
    return Sticker.calcPhotoOutputSpec(pw, ph, cfg.photoAspect, photoMaxLimits());
  }

  function applyPhotoOverlayStyle(dimOverride) {
    const canvas = $('stkCanvas');
    if (!canvas) return;
    const hasPhoto = cfg.previewBg === 'photo' && !!cfg.previewBgUrl;
    if (!hasPhoto) {
      canvas.style.left = '';
      canvas.style.top = '';
      canvas.style.width = '';
      canvas.style.height = '';
      canvas.style.transform = '';
      return;
    }
    const spec = getActivePhotoSpec();
    const dim = dimOverride || Sticker.layoutDimensions(cfg);
    const box = Sticker.calcPhotoStickerBox(spec.outW, spec.outH, dim.baseW, dim.baseH, cfg);
    canvas.style.left = `${box.leftPct.toFixed(3)}%`;
    canvas.style.top = `${box.topPct.toFixed(3)}%`;
    canvas.style.width = `${box.widthPct.toFixed(3)}%`;
    canvas.style.height = 'auto';
    canvas.style.transform = 'translate(-50%, -50%)';
  }

  function syncStageFullscreenHost() {
    const prevCard = $('stkPreviewCard');
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    const bodyEl = typeof document !== 'undefined' ? document.body : null;
    if (stageFullscreen) {
      if (docEl && docEl.classList) docEl.classList.add('stk-fs-lock');
      if (bodyEl && bodyEl.classList) bodyEl.classList.add('stk-fs-lock');
      if (prevCard && bodyEl && prevCard.parentNode && prevCard.parentNode !== bodyEl
        && typeof document.createComment === 'function'
        && typeof prevCard.parentNode.insertBefore === 'function'
        && typeof bodyEl.appendChild === 'function') {
        if (!fsPlaceholder) {
          fsPlaceholder = document.createComment('stk-preview-anchor');
          prevCard.parentNode.insertBefore(fsPlaceholder, prevCard);
        }
        if (typeof window !== 'undefined' && typeof window.scrollY === 'number') {
          fsSavedScrollY = window.scrollY;
        }
        bodyEl.appendChild(prevCard);
      }
      return;
    }
    if (fsPlaceholder && fsPlaceholder.parentNode && prevCard
      && typeof fsPlaceholder.parentNode.insertBefore === 'function') {
      fsPlaceholder.parentNode.insertBefore(prevCard, fsPlaceholder);
      if (typeof fsPlaceholder.remove === 'function') fsPlaceholder.remove();
      else fsPlaceholder.parentNode.removeChild(fsPlaceholder);
      fsPlaceholder = null;
    }
    if (docEl && docEl.classList) docEl.classList.remove('stk-fs-lock');
    if (bodyEl && bodyEl.classList) bodyEl.classList.remove('stk-fs-lock');
    if (fsSavedScrollY && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      const y = fsSavedScrollY;
      fsSavedScrollY = 0;
      window.scrollTo(0, y);
    } else {
      fsSavedScrollY = 0;
    }
  }

  function syncPhotoStageUi(dimOverride) {
    const hasPhoto = cfg.previewBg === 'photo' && !!cfg.previewBgUrl;
    if (!hasPhoto && cfg.editTarget === 'sticker') cfg.editTarget = 'route';
    const work = $('stkWorkspace');
    if (work) work.classList.toggle('stk-photo-wide', !!widePreview);
    const wideBtn = $('stkWideBtn');
    if (wideBtn) {
      wideBtn.classList.toggle('on', !!widePreview);
      wideBtn.textContent = tr(widePreview ? 'stk_wideOff' : 'stk_wideOn');
    }
    if (stageFullscreen && !getActive()) stageFullscreen = false;
    syncStageFullscreenHost();
    const prevCard = $('stkPreviewCard');
    if (prevCard && prevCard.classList) {
      prevCard.classList.toggle('stk-stage-fs', !!stageFullscreen);
    }
    const fullBtn = $('stkFullPreviewBtn');
    if (fullBtn) {
      fullBtn.classList.toggle('on', !!stageFullscreen);
      fullBtn.textContent = tr(stageFullscreen ? 'stk_fullPreviewOff' : 'stk_fullPreviewOn');
    }
    const chgBtn = $('stkChangePhotoBtn'); if (chgBtn) chgBtn.style.display = hasPhoto ? '' : 'none';
    const paRow = $('stkPhotoAspectRow');  if (paRow) paRow.style.display = hasPhoto ? '' : 'none';
    const stBtn = $('stkTargetStickerBtn'); if (stBtn) stBtn.style.display = hasPhoto ? '' : 'none';

    const exPhotoBtn = $('stkExportPhotoBtn');
    const cpPhotoBtn = $('stkCopyPhotoBtn');
    const exPngBtn = $('stkExportPngBtn');
    if (exPhotoBtn) exPhotoBtn.style.display = hasPhoto ? '' : 'none';
    if (cpPhotoBtn) cpPhotoBtn.style.display = hasPhoto ? '' : 'none';
    if (exPngBtn) {
      exPngBtn.classList.toggle('primary', !hasPhoto);
    }
    const noteEl = $('stkStageNote');
    if (noteEl) noteEl.textContent = tr(hasPhoto ? 'stk_photoNote' : 'stk_bgExportNote');

    const stage = $('stkStage');
    const frame = $('stkPhotoFrame');
    const img = $('stkPhotoImg');
    if (stage) {
      stage.dataset.bg = cfg.previewBg;
      stage.style.backgroundImage = '';
    }
    if (img) {
      if (hasPhoto && img.dataset.url !== cfg.previewBgUrl) {
        img.dataset.url = cfg.previewBgUrl;
        img.src = cfg.previewBgUrl;
      } else if (!hasPhoto && img.dataset.url) {
        img.dataset.url = '';
        img.removeAttribute('src');
      }
    }

    const dim = dimOverride || Sticker.layoutDimensions(cfg);
    const spec = hasPhoto ? getActivePhotoSpec() : null;
    const targetRatio = spec ? spec.ratio : (dim.baseW / Math.max(1, dim.baseH));
    if (frame) {
      frame.style.aspectRatio = String(targetRatio);
      if (stage && stage.clientWidth >= 100 && stage.clientHeight >= 100) {
        const sz = Sticker.fitStageFrameSize(stage.clientWidth - 20, stage.clientHeight - 20, targetRatio);
        frame.style.width = `${sz.w}px`;
        frame.style.height = `${sz.h}px`;
      } else {
        frame.style.width = '';
        frame.style.height = '';
      }
    }
    const info = $('stkCanvasSize');
    if (info) {
      const pTag = langCode() === 'en' ? 'Photo' : '照片';
      info.textContent = spec
        ? `${dim.width}×${dim.height} · ${pTag} ${spec.outW}×${spec.outH}`
        : `${dim.width} × ${dim.height} px · ${tr('stk_rgbaNote')}`;
    }
    applyPhotoOverlayStyle(dim);
  }

  function setPhotoAspect(a) {
    cfg.photoAspect = ['portrait', 'r34', 'r45', 'square', 'landscape'].includes(a) ? a : 'orig';
    document.querySelectorAll('[data-stk-paspect]').forEach(b => b.classList.toggle('on', b.dataset.stkPaspect === cfg.photoAspect));
    syncPhotoStageUi();
    syncTransformControls();
  }

  function toggleWidePreview() {
    widePreview = !widePreview;
    syncPhotoStageUi();
    requestAnimationFrame(() => syncPhotoStageUi());
    const item = getActive();
    if (item && inspectorTab === 'crop') {
      setTimeout(() => renderMap(item, false), 60);
    }
  }

  function toggleStageFullscreen(force) {
    const next = force !== undefined ? !!force : !stageFullscreen;
    if (next && !getActive()) {
      stageFullscreen = false;
      syncStageFullscreenHost();
      return;
    }
    if (next) ensureStageEscListener();
    if (next === stageFullscreen && force !== undefined) {
      syncStageFullscreenHost();
      return;
    }
    stageFullscreen = next;
    syncPhotoStageUi();
    requestAnimationFrame(() => syncPhotoStageUi());
  }

  function syncTransformControls() {
    const hasPhoto = cfg.previewBg === 'photo' && !!cfg.previewBgUrl;
    if (!hasPhoto && cfg.editTarget === 'sticker') cfg.editTarget = 'route';
    const target = cfg.editTarget === 'sticker' ? 'sticker' : (cfg.editTarget === 'text' ? 'text' : 'route');
    document.querySelectorAll('[data-stk-target]').forEach(b => b.classList.toggle('on', b.dataset.stkTarget === target));
    const isSticker = target === 'sticker';
    const isText = target === 'text';
    const sc = isSticker ? cfg.stickerScale : (isText ? cfg.textScale : cfg.routeScale);
    const ox = isSticker ? cfg.stickerX : (isText ? cfg.textX : cfg.routeX);
    const oy = isSticker ? cfg.stickerY : (isText ? cfg.textY : cfg.routeY);
    const sEl = $('stkTuneScale');
    if (sEl) {
      sEl.min = isSticker ? '0.15' : (isText ? '0.5' : '0.4');
      sEl.max = isSticker ? '1.60' : (isText ? '1.8' : '2.0');
      sEl.step = '0.02';
      sEl.value = String(Math.round(sc * 100) / 100);
    }
    const xEl = $('stkTuneX');
    if (xEl) {
      xEl.min = isSticker ? '-60' : '-450';
      xEl.max = isSticker ? '60' : '450';
      xEl.step = isSticker ? '0.5' : '1';
      xEl.value = String(isSticker ? Math.round(ox * 10) / 10 : Math.round(ox));
    }
    const yEl = $('stkTuneY');
    if (yEl) {
      yEl.min = isSticker ? '-60' : '-450';
      yEl.max = isSticker ? '60' : '450';
      yEl.step = isSticker ? '0.5' : '1';
      yEl.value = String(isSticker ? Math.round(oy * 10) / 10 : Math.round(oy));
    }
    const unitSuffix = isSticker ? '%' : 'px';
    const sVal = $('stkTuneScaleVal'); if (sVal) sVal.textContent = `${Math.round(sc * 100)}%`;
    const xVal = $('stkTuneXVal');     if (xVal) xVal.textContent = `${Math.round(ox)}${unitSuffix}`;
    const yVal = $('stkTuneYVal');     if (yVal) yVal.textContent = `${Math.round(oy)}${unitSuffix}`;
  }

  function schedulePreviewRedraw() {
    const item = getActive();
    if (!item || !lastStats) return;
    cancelAnimationFrame(rafDraw);
    rafDraw = requestAnimationFrame(() => drawPreview(item, lastStats));
  }

  function setEditTarget(target) {
    const hasPhoto = cfg.previewBg === 'photo' && !!cfg.previewBgUrl;
    if (target === 'sticker' && hasPhoto) cfg.editTarget = 'sticker';
    else if (target === 'text') cfg.editTarget = 'text';
    else cfg.editTarget = 'route';
    syncTransformControls();
  }

  function setTransform(prop, rawVal) {
    if (cfg.editTarget === 'sticker') {
      if (prop === 'scale') cfg.stickerScale = Math.round(clampNum(rawVal, 0.15, 1.6, 0.72) * 100) / 100;
      else if (prop === 'x') cfg.stickerX = Math.round(clampNum(rawVal, -60, 60, 0) * 10) / 10;
      else if (prop === 'y') cfg.stickerY = Math.round(clampNum(rawVal, -60, 60, 0) * 10) / 10;
      syncTransformControls();
      applyPhotoOverlayStyle();
      return;
    }
    const isText = cfg.editTarget === 'text';
    if (prop === 'scale') {
      const val = Math.round(clampNum(rawVal, isText ? 0.5 : 0.4, isText ? 1.8 : 2.0, 1) * 100) / 100;
      if (isText) cfg.textScale = val;
      else cfg.routeScale = val;
    } else if (prop === 'x') {
      const val = Math.round(clampNum(rawVal, -450, 450, 0));
      if (isText) cfg.textX = val;
      else cfg.routeX = val;
    } else if (prop === 'y') {
      const val = Math.round(clampNum(rawVal, -450, 450, 0));
      if (isText) cfg.textY = val;
      else cfg.routeY = val;
    }
    syncTransformControls();
    schedulePreviewRedraw();
  }

  function resetTransform(scope = 'all') {
    if (scope === 'all' || scope === 'sticker') {
      cfg.stickerScale = 0.72; cfg.stickerX = 0; cfg.stickerY = 0;
    }
    if (scope === 'all' || scope === 'route') {
      cfg.routeScale = 1; cfg.routeX = 0; cfg.routeY = 0;
    }
    if (scope === 'all' || scope === 'text') {
      cfg.textScale = 1; cfg.textX = 0; cfg.textY = 0;
    }
    syncTransformControls();
    applyPhotoOverlayStyle();
    schedulePreviewRedraw();
  }

  // ---- 样式控制 ----
  function redraw() {
    const item = getActive();
    if (!item) return;
    renderControls(item);
    refreshStatsAndPreview(item);
  }
  function syncExtraPresetFields(item, stats) {
    const row = $('stkExtraFieldRow');
    if (!row) return;
    const p = cfg.preset;
    const showTemp = p === 'tempPill';
    const showTime = p === 'timePill';
    const showLoc = p === 'locationStamp';
    row.style.display = (showTemp || showTime || showLoc) ? '' : 'none';
    const tBox = $('stkExtraTempBox'); if (tBox) tBox.style.display = showTemp ? '' : 'none';
    const tmBox = $('stkExtraTimeBox'); if (tmBox) tmBox.style.display = showTime ? '' : 'none';
    const lBox = $('stkExtraLocBox'); if (lBox) lBox.style.display = showLoc ? '' : 'none';
    const geoBtn = $('stkLocResolveBtn');
    if (geoBtn) geoBtn.style.display = (showLoc && canResolveLocation() && item?.track?.hasGps) ? '' : 'none';

    const tInp = $('stkTempInput');
    if (tInp) {
      const autoT = stats?.avgTempC != null ? String(Math.round(stats.avgTempC)) : '-';
      tInp.placeholder = autoT;
      if (tInp !== document.activeElement) tInp.value = item?.tempOverride != null ? String(item.tempOverride) : '';
    }
    const tmInp = $('stkStartTimeInput');
    if (tmInp) {
      let autoTm = '--:--';
      if (stats?.startUnix) {
        const d = new Date(stats.startUnix * 1000);
        autoTm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }
      tmInp.placeholder = autoTm;
      if (tmInp !== document.activeElement) tmInp.value = item?.startTimeText || '';
    }
    const locStyle = normalizeLocationStyle(cfg.locationStyle);
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-stk-locstyle]').forEach(b => {
        if (b && b.classList) b.classList.toggle('on', b.dataset?.stkLocstyle === locStyle);
      });
    }
    const lnInp = $('stkLocNameInput');
    if (lnInp && lnInp !== document.activeElement) {
      lnInp.value = item?.locationName || '';
      lnInp.placeholder = locStyle === 'cityStreet' ? tr('stk_locStreetPh') : tr('stk_locCityPh');
    }
    const lrInp = $('stkLocRegionInput');
    if (lrInp && lrInp !== document.activeElement) {
      lrInp.value = item?.locationRegion || '';
      lrInp.placeholder = locStyle === 'cityStreet' ? tr('stk_locStreetCityPh') : tr('stk_locRegionPh');
    }
  }

  function setExtraField(which, rawVal) {
    const item = getActive();
    if (!item) return;
    const s = String(rawVal == null ? '' : rawVal);
    if (which === 'temp') {
      const trimmed = s.trim();
      if (trimmed === '') {
        item.tempOverride = null;
      } else {
        const n = Number(trimmed);
        if (!Number.isFinite(n)) return;
        item.tempOverride = n;
      }
      refreshStatsAndPreview(item);
      return;
    }
    if (which === 'startTime') {
      item.startTimeText = s.trim();
      if (lastStats) drawPreview(item, lastStats);
      return;
    }
    if (which === 'locationName') {
      item.locationName = s;
      const byStyle = ensureLocByStyle(item);
      const st = normalizeLocationStyle(cfg.locationStyle);
      byStyle[st].name = s;
      byStyle[st].region = item.locationRegion || '';
      byStyle[st].dirty = true;
      if (lastStats) drawPreview(item, lastStats);
      return;
    }
    if (which === 'locationRegion') {
      item.locationRegion = s;
      const byStyle = ensureLocByStyle(item);
      const st = normalizeLocationStyle(cfg.locationStyle);
      byStyle[st].name = item.locationName || '';
      byStyle[st].region = s;
      byStyle[st].dirty = true;
      if (lastStats) drawPreview(item, lastStats);
    }
  }

  function setLocationStyle(style) {
    const prev = normalizeLocationStyle(cfg.locationStyle);
    const next = normalizeLocationStyle(style);
    const item = getActive();
    if (item) {
      const byStyle = ensureLocByStyle(item);
      if (item.locationName || item.locationRegion) {
        byStyle[prev].name = item.locationName || '';
        byStyle[prev].region = item.locationRegion || '';
      }
    }
    cfg.locationStyle = next;
    saveLocStyle(next);
    if (item) {
      syncItemLocationStyle(item, next);
      if (!item.locationName && !item._geoResolved && canResolveLocation() && item.track?.hasGps) {
        maybeAutoResolveLocation(item, false);
      }
    }
    syncExtraPresetFields(item, lastStats);
    if (item && lastStats) drawPreview(item, lastStats);
  }

  async function maybeAutoResolveLocation(item, force = false) {
    if (!item || !item.track || !item.track.hasGps || !canResolveLocation()) return;
    if (item._geoBusy) return;
    if (!force) {
      const byStyle = ensureLocByStyle(item);
      const curSlot = byStyle[normalizeLocationStyle(cfg.locationStyle)];
      if (curSlot?.dirty || item._geoResolved) return;
      if (item._geoLastFailAt && Date.now() - item._geoLastFailAt < 5000) return;
    }
    const pts = item.track.pts || [];
    const idx = nearestGpsIdx(pts, item.i0 || 0, 1);
    if (idx == null || !pts[idx]) return;
    item._geoBusy = true;
    const btn = $('stkLocResolveBtn');
    if (btn) btn.disabled = true;
    try {
      let res;
      if (hasGeoResolver()) {
        res = await window.STICKER_GEO_RESOLVER(pts[idx].lat, pts[idx].lon, langCode());
      } else {
        if (typeof ensureApiToken === 'function') await ensureApiToken();
        const qs = `?lat=${encodeURIComponent(pts[idx].lat.toFixed(5))}&lon=${encodeURIComponent(pts[idx].lon.toFixed(5))}&lang=${encodeURIComponent(langCode())}`;
        res = await apiGet('/api/sticker/reverse-geocode' + qs);
      }
      if (res && applyGeoToItem(item, res, force)) {
        if (getActive()?.id === item.id) {
          syncExtraPresetFields(item, lastStats);
          if (lastStats) drawPreview(item, lastStats);
        }
      } else {
        item._geoLastFailAt = Date.now();
        if (force) notify(tr('stk_locResolveFail'), false);
      }
    } catch {
      item._geoLastFailAt = Date.now();
      if (force) notify(tr('stk_locResolveFail'), false);
    } finally {
      item._geoBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  function resolveLocationNow() {
    const item = getActive();
    if (!item) return;
    maybeAutoResolveLocation(item, true);
  }

  function setPreset(id) {
    cfg.preset = id;
    const item = getActive();
    if (id === 'locationStamp' && item) {
      syncItemLocationStyle(item);
      maybeAutoResolveLocation(item, false);
    }
    redraw();
  }
  function setBrand(id) { cfg.brandStyle = id; redraw(); }
  function setFont(id) { cfg.font = id; redraw(); }
  function syncColorControls() {
    const activeColor = resolveRc(cfg.routeColor);
    const isPreset = activeColor === 'elev' || (typeof Sticker !== 'undefined' && Array.isArray(Sticker.COLORS) && Sticker.COLORS.some(c => c.id === activeColor));
    const isCustomActive = !isPreset;
    if (isCustomActive) customColor = activeColor;

    const colorsEl = $('stkColorList');
    if (colorsEl && typeof colorsEl.querySelectorAll === 'function') {
      colorsEl.querySelectorAll('[data-stk-color]').forEach(btn => {
        btn.classList.toggle('on', btn.dataset.stkColor === activeColor);
      });
    }
    const pickWrap = $('stkCustomColorPickWrap');
    if (pickWrap) pickWrap.classList.toggle('on', isCustomActive);
    const swatch = $('stkCustomColorSwatch');
    if (swatch) swatch.style.background = customColor;
    const picker = $('stkCustomColorPicker');
    if (picker && String(picker.value || '').toLowerCase() !== customColor) picker.value = customColor;
    const customBtn = $('stkCustomColorBtn');
    if (customBtn) customBtn.classList.toggle('on', isCustomActive);
    const customDot = $('stkCustomColorDot');
    if (customDot) customDot.style.background = customColor;
    const hexInp = $('stkCustomColorHex');
    if (hexInp && (typeof document === 'undefined' || hexInp !== document.activeElement)) {
      hexInp.value = customColor;
      if (hexInp.classList) hexInp.classList.remove('invalid');
    }
  }

  function scheduleColorRedraw(item, live) {
    syncColorControls();
    if (!item) return;
    if (live) {
      schedulePreviewRedraw();
      if (typeof cancelAnimationFrame === 'function' && typeof requestAnimationFrame === 'function') {
        cancelAnimationFrame(rafMap);
        rafMap = requestAnimationFrame(() => renderMap(item, false));
      } else {
        renderMap(item, false);
      }
      return;
    }
    refreshStatsAndPreview(item);
    renderMap(item, false);
  }

  function setColor(id) {
    const resolved = resolveRc(id);
    cfg.routeColor = resolved;
    const isPreset = resolved === 'elev' || (typeof Sticker !== 'undefined' && Array.isArray(Sticker.COLORS) && Sticker.COLORS.some(c => c.id === resolved));
    if (!isPreset) {
      customColor = resolved;
      saveCustomColor(resolved);
    }
    scheduleColorRedraw(getActive(), false);
  }

  function setCustomColor(rawVal, live = false) {
    const norm = normHex(rawVal);
    if (!norm) return null;
    customColor = norm;
    cfg.routeColor = norm;
    if (!live) saveCustomColor(norm);
    scheduleColorRedraw(getActive(), !!live);
    return norm;
  }

  function activateCustomColor() {
    const hexInp = $('stkCustomColorHex');
    if (hexInp) {
      const typed = normHex(hexInp.value);
      if (typed) customColor = typed;
    }
    cfg.routeColor = customColor;
    saveCustomColor(customColor);
    scheduleColorRedraw(getActive(), false);
    return customColor;
  }

  function onCustomHexInput(rawVal) {
    const hexInp = $('stkCustomColorHex');
    const s = String(rawVal == null ? '' : rawVal).trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(s)) {
      if (hexInp && hexInp.classList) hexInp.classList.remove('invalid');
      const norm = normHex(s);
      customColor = norm;
      cfg.routeColor = norm;
      saveCustomColor(norm);
      scheduleColorRedraw(getActive(), true);
      return norm;
    }
    if (/^#?[0-9a-fA-F]{0,5}$/.test(s)) {
      if (hexInp && hexInp.classList) hexInp.classList.remove('invalid');
      return null;
    }
    if (hexInp && hexInp.classList) hexInp.classList.add('invalid');
    return null;
  }

  function commitCustomHex(rawVal, silentOnInvalid = false) {
    const hexInp = $('stkCustomColorHex');
    const norm = normHex(rawVal);
    if (norm) {
      if (hexInp) {
        if (hexInp.classList) hexInp.classList.remove('invalid');
        hexInp.value = norm;
      }
      customColor = norm;
      cfg.routeColor = norm;
      saveCustomColor(norm);
      scheduleColorRedraw(getActive(), false);
      return norm;
    }
    if (silentOnInvalid) {
      if (hexInp) {
        if (hexInp.classList) hexInp.classList.remove('invalid');
        hexInp.value = customColor;
      }
    } else {
      if (hexInp && hexInp.classList) hexInp.classList.add('invalid');
      notify(tr('stk_customColorInvalid'), false);
    }
    return null;
  }
  function setTheme(id) { cfg.textTheme = id; redraw(); }
  function setAspect(id) { cfg.aspect = id; redraw(); }
  function setScale(n) { cfg.scale = Number(n) || 2; redraw(); }
  function setLineWidth(n) { cfg.lineWidth = Number(n) || 7; redraw(); }
  function setUnit(u) { cfg.unit = u === 'imperial' ? 'imperial' : 'metric'; redraw(); }
  function setSpeedMode(m) { cfg.speedMode = m; redraw(); }
  function setTitle(val) { cfg.title = String(val || ''); const item = getActive(); if (item && lastStats) drawPreview(item, lastStats); }
  function toggleFlag(key, val) {
    cfg[key] = !!val;
    redraw();
    if (key === 'showCps') {
      const item = getActive();
      if (item) renderMap(item, false);
    }
  }
  function toggleMetric(k, checked) {
    const clean = cfg.metrics.filter(x => x !== k && !(x === 'speedOrPace' && (k === 'speed' || k === 'pace')));
    if (checked) clean.push(k);
    cfg.metrics = clean;
    redraw();
  }
  function setBgPreview(mode) {
    if (mode === 'photo' && !cfg.previewBgUrl) { pickPreviewBg(); return; }
    cfg.previewBg = mode;
    if (mode === 'photo' && cfg.previewBgUrl) cfg.editTarget = 'sticker';
    else if (mode !== 'photo' && cfg.editTarget === 'sticker') cfg.editTarget = 'route';
    const item = getActive();
    if (item) renderControls(item);
  }
  function pickPreviewBg() {
    const inp = $('stkBgInput');
    if (inp) inp.click();
  }

  // ---- 导出真透明 Alpha PNG / 合成照片 / 复制剪贴板 ----
  function makePngBlob(canvas, type = 'image/png', quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('图片编码失败')), type, quality);
    });
  }

  function saveBlob(blob, fileName) {
    if (typeof downloadBlob === 'function') {
      downloadBlob(blob, fileName);
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    if (document.body) document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  }

  async function deliverExportBlob(blob, fileName, okMsg) {
    if (isAppleTouchDevice() && typeof window !== 'undefined' && typeof window.openStickerExportModal === 'function') {
      window.openStickerExportModal(blob, fileName);
      notify(okMsg, true);
      return;
    }
    const canTryShare = isMobileDevice()
      && typeof navigator !== 'undefined'
      && typeof File !== 'undefined'
      && typeof navigator.canShare === 'function'
      && typeof navigator.share === 'function';
    if (canTryShare) {
      try {
        const file = new File([blob], fileName, { type: blob.type || 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: fileName });
          notify(okMsg, true);
          return;
        }
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (typeof window !== 'undefined' && typeof window.openStickerExportModal === 'function') {
          window.openStickerExportModal(blob, fileName);
          return;
        }
      }
    }
    saveBlob(blob, fileName);
    notify(okMsg, true);
  }

  async function writeClipboardImage(blobFactory) {
    if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
      return false;
    }
    // Safari 要求在点击同步上下文里把 Promise<Blob> 直接传给 ClipboardItem，不能先 await
    try {
      const p = Promise.resolve().then(blobFactory);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
      return true;
    } catch (e) {
      if (e && e.name === 'TypeError') {
        const blob = await blobFactory();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return true;
      }
      throw e;
    }
  }

  function buildComposedPhotoCanvas(item, stats) {
    const stkCanvas = $('stkCanvas');
    const img = $('stkPhotoImg');
    if (!item || !stkCanvas || !stats || !img || !img.naturalWidth) return null;
    drawPreview(item, stats);
    const pw = img.naturalWidth;
    const ph = img.naturalHeight;
    const spec = Sticker.calcPhotoOutputSpec(pw, ph, cfg.photoAspect, photoMaxLimits());
    const out = document.createElement('canvas');
    out.width = spec.outW;
    out.height = spec.outH;
    const ctx = out.getContext('2d');
    ctx.drawImage(img, spec.srcX, spec.srcY, spec.srcW, spec.srcH, 0, 0, spec.outW, spec.outH);
    const dim = Sticker.layoutDimensions(cfg);
    const box = Sticker.calcPhotoStickerBox(spec.outW, spec.outH, dim.baseW, dim.baseH, cfg);
    ctx.drawImage(stkCanvas, box.x, box.y, box.w, box.h);
    return out;
  }

  async function exportComposedPhoto() {
    const item = getActive();
    const out = buildComposedPhotoCanvas(item, lastStats);
    if (!out) return;
    try {
      const blob = await makePngBlob(out, 'image/jpeg', 0.95);
      const base = (cfg.title || item.track.title || 'sticker').replace(/[\\/:*?"<>|]/g, '_').trim() || 'sticker';
      await deliverExportBlob(blob, `${base}-composed.jpg`, tr('stk_exportPhotoOk'));
    } catch (e) {
      notify(String(e.message || e), false);
    } finally {
      out.width = 0;
      out.height = 0;
    }
  }

  async function copyComposedPhoto() {
    const item = getActive();
    const out = buildComposedPhotoCanvas(item, lastStats);
    if (!out) return;
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
        notify(tr('stk_copyUnsupported'), false);
        out.width = 0;
        out.height = 0;
        return;
      }
      const ok = await writeClipboardImage(() => makePngBlob(out, 'image/png').finally(() => {
        out.width = 0;
        out.height = 0;
      }));
      if (!ok) {
        notify(tr('stk_copyUnsupported'), false);
        return;
      }
      notify(tr('stk_copyPhotoOk'), true);
    } catch (e) {
      out.width = 0;
      out.height = 0;
      notify(tr('stk_copyFail') + ': ' + (e.message || e), false);
    }
  }

  async function exportPng() {
    const item = getActive();
    const canvas = $('stkCanvas');
    if (!item || !canvas || !lastStats) return;
    drawPreview(item, lastStats);
    try {
      const blob = await makePngBlob(canvas);
      const base = (cfg.title || item.track.title || 'sticker').replace(/[\\/:*?"<>|]/g, '_').trim() || 'sticker';
      const segSuffix = (item.track.pts.length > 1 && (item.i0 > 0 || item.i1 < item.track.pts.length - 1)) ? '-seg' : '';
      await deliverExportBlob(blob, `${base}${segSuffix}-sticker.png`, tr('stk_exportOk'));
    } catch (e) {
      notify(String(e.message || e), false);
    }
  }

  async function copyPng() {
    const item = getActive();
    const canvas = $('stkCanvas');
    if (!item || !canvas || !lastStats) return;
    drawPreview(item, lastStats);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
        notify(tr('stk_copyUnsupported'), false);
        return;
      }
      const ok = await writeClipboardImage(() => makePngBlob(canvas));
      if (!ok) {
        notify(tr('stk_copyUnsupported'), false);
        return;
      }
      notify(tr('stk_copyOk'), true);
    } catch (e) {
      notify(tr('stk_copyFail') + ': ' + (e.message || e), false);
    }
  }

  function ensureVisible() {
    renderList();
    const item = getActive();
    if (item) {
      requestAnimationFrame(() => syncPhotoStageUi());
      if (inspectorTab === 'crop') renderMap(item, false);
      if (lastStats) drawPreview(item, lastStats);
    }
  }

  function init() {
    const inp = $('stkInput');
    if (inp) {
      inp.addEventListener('change', () => { addFiles(inp.files); inp.value = ''; });
    }
    const bgImg = $('stkPhotoImg');
    if (bgImg) {
      bgImg.addEventListener('load', () => {
        if (bgImg.naturalWidth && bgImg.naturalHeight) {
          photoSize = { w: bgImg.naturalWidth, h: bgImg.naturalHeight };
          syncPhotoStageUi();
        }
      });
    }
    const bgInp = $('stkBgInput');
    if (bgInp) {
      bgInp.addEventListener('change', () => {
        const f = bgInp.files && bgInp.files[0];
        if (!f) return;
        if (cfg.previewBgUrl) { try { URL.revokeObjectURL(cfg.previewBgUrl); } catch {} }
        photoSize = { w: 0, h: 0 };
        cfg.previewBgUrl = URL.createObjectURL(f);
        cfg.previewBg = 'photo';
        cfg.editTarget = 'sticker';
        inspectorTab = 'style';
        widePreview = true;
        bgInp.value = '';
        const item = getActive();
        if (item) {
          renderControls(item);
          requestAnimationFrame(() => syncPhotoStageUi());
        }
      });
    }
    if (typeof window !== 'undefined') {
      let rafResize = 0;
      window.addEventListener('resize', () => {
        cancelAnimationFrame(rafResize);
        rafResize = requestAnimationFrame(() => syncPhotoStageUi());
      });
    }
    ensureStageEscListener();
    const drop = $('stkFileList');
    if (drop) {
      drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer?.files); });
    }
    const canvas = $('stkCanvas');
    const dragHost = $('stkPhotoFrame') || canvas;
    const updateSnapGuides = (snapX, snapY, mode) => {
      const gV = $('stkSnapGuideV');
      const gH = $('stkSnapGuideH');
      const badge = $('stkSnapBadge');
      const hasPhoto = cfg.previewBg === 'photo' && !!cfg.previewBgUrl;
      let cxPct = '50%';
      let cyPct = '50%';
      if (hasPhoto && mode !== 'sticker') {
        const spec = getActivePhotoSpec();
        const dim = Sticker.layoutDimensions(cfg);
        const box = Sticker.calcPhotoStickerBox(spec.outW, spec.outH, dim.baseW, dim.baseH, cfg);
        cxPct = `${box.leftPct.toFixed(3)}%`;
        cyPct = `${box.topPct.toFixed(3)}%`;
      }
      if (gV) {
        gV.style.left = cxPct;
        gV.classList.toggle('on', !!snapX);
      }
      if (gH) {
        gH.style.top = cyPct;
        gH.classList.toggle('on', !!snapY);
      }
      if (badge) {
        if (snapX && snapY) {
          badge.textContent = tr('stk_snapBoth');
          badge.classList.add('on');
        } else if (snapX) {
          badge.textContent = tr('stk_snapX');
          badge.classList.add('on');
        } else if (snapY) {
          badge.textContent = tr('stk_snapY');
          badge.classList.add('on');
        } else {
          badge.classList.remove('on');
        }
      }
    };
    if (dragHost && canvas) {
      let dragState = null;
      let pinchState = null;
      const activePointers = new Map();
      const pinchDist = () => {
        const pts = [...activePointers.values()];
        if (pts.length < 2) return 0;
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      };
      const curTargetScale = () => {
        if (cfg.previewBg === 'photo' && cfg.editTarget === 'sticker') return cfg.stickerScale;
        return cfg.editTarget === 'text' ? cfg.textScale : cfg.routeScale;
      };
      dragHost.addEventListener('pointerdown', e => {
        if ((e.pointerType === 'mouse' && e.button !== 0) || !getActive()) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (typeof dragHost.setPointerCapture === 'function') {
          try { dragHost.setPointerCapture(e.pointerId); } catch {}
        }
        if (activePointers.size === 2) {
          dragState = null;
          updateSnapGuides(false, false);
          pinchState = {
            startDist: Math.max(12, pinchDist()),
            baseScale: curTargetScale(),
            mode: (cfg.previewBg === 'photo' && cfg.editTarget === 'sticker') ? 'sticker' : (cfg.editTarget === 'text' ? 'text' : 'route'),
          };
          dragHost.classList.add('dragging');
          return;
        }
        if (activePointers.size > 2) return;
        const hasPhoto = cfg.previewBg === 'photo' && !!cfg.previewBgUrl;
        if (hasPhoto && cfg.editTarget === 'sticker') {
          const rect = dragHost.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          dragState = {
            mode: 'sticker',
            id: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            baseX: cfg.stickerX,
            baseY: cfg.stickerY,
            rectW: rect.width,
            rectH: rect.height,
          };
        } else {
          const dim = Sticker.layoutDimensions(cfg);
          const rect = canvas.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const isText = cfg.editTarget === 'text';
          dragState = {
            mode: isText ? 'text' : 'route',
            id: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            baseX: isText ? cfg.textX : cfg.routeX,
            baseY: isText ? cfg.textY : cfg.routeY,
            scaleX: dim.baseW / rect.width,
            scaleY: dim.baseH / rect.height,
          };
        }
        dragHost.classList.add('dragging');
        canvas.classList.add('dragging');
      });
      dragHost.addEventListener('pointermove', e => {
        if (activePointers.has(e.pointerId)) {
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }
        if (pinchState && activePointers.size >= 2) {
          const ratio = pinchDist() / pinchState.startDist;
          if (pinchState.mode === 'sticker') {
            cfg.stickerScale = Math.round(clampNum(pinchState.baseScale * ratio, 0.15, 1.6, 0.72) * 100) / 100;
            syncTransformControls();
            applyPhotoOverlayStyle();
          } else {
            const isText = pinchState.mode === 'text';
            const next = Math.round(clampNum(pinchState.baseScale * ratio, isText ? 0.5 : 0.4, isText ? 1.8 : 2.0, 1) * 100) / 100;
            if (isText) cfg.textScale = next;
            else cfg.routeScale = next;
            syncTransformControls();
            schedulePreviewRedraw();
          }
          return;
        }
        if (!dragState || e.pointerId !== dragState.id) return;
        const SNAP_PX = 9;
        if (dragState.mode === 'sticker') {
          const dxPct = ((e.clientX - dragState.startX) / dragState.rectW) * 100;
          const dyPct = ((e.clientY - dragState.startY) / dragState.rectH) * 100;
          const rawX = Math.round(clampNum(dragState.baseX + dxPct, -60, 60, 0) * 10) / 10;
          const rawY = Math.round(clampNum(dragState.baseY + dyPct, -60, 60, 0) * 10) / 10;
          const tolX = Math.min(4, Math.max(0.8, (SNAP_PX / dragState.rectW) * 100));
          const tolY = Math.min(4, Math.max(0.8, (SNAP_PX / dragState.rectH) * 100));
          const spec = getActivePhotoSpec();
          const dim = Sticker.layoutDimensions(cfg);
          const box0 = Sticker.calcPhotoStickerBox(spec.outW, spec.outH, dim.baseW, dim.baseH, {
            ...cfg,
            stickerX: 0,
            stickerY: 0,
          });
          const aimRawX = -((box0.w * (lastVisualCenter.cx - 0.5)) / spec.outW) * 100;
          const aimRawY = -((box0.h * (lastVisualCenter.cy - 0.5)) / spec.outH) * 100;
          const aimX = Math.abs(aimRawX) < 0.6 ? 0 : Math.round(clampNum(aimRawX, -55, 55, 0) * 10) / 10;
          const aimY = Math.abs(aimRawY) < 0.6 ? 0 : Math.round(clampNum(aimRawY, -55, 55, 0) * 10) / 10;
          const snapped = Sticker.snapDragCenter(rawX, rawY, tolX, tolY, !!e.altKey, aimX, aimY);
          cfg.stickerX = snapped.x;
          cfg.stickerY = snapped.y;
          updateSnapGuides(snapped.snapX, snapped.snapY, 'sticker');
          syncTransformControls();
          applyPhotoOverlayStyle();
          return;
        }
        const dx = Math.round((e.clientX - dragState.startX) * dragState.scaleX);
        const dy = Math.round((e.clientY - dragState.startY) * dragState.scaleY);
        const rawX = clampNum(dragState.baseX + dx, -450, 450, 0);
        const rawY = clampNum(dragState.baseY + dy, -450, 450, 0);
        const tolX = Math.max(4, Math.round(SNAP_PX * dragState.scaleX));
        const tolY = Math.max(4, Math.round(SNAP_PX * dragState.scaleY));
        const snapped = Sticker.snapDragCenter(rawX, rawY, tolX, tolY, !!e.altKey);
        if (dragState.mode === 'text') { cfg.textX = snapped.x; cfg.textY = snapped.y; }
        else { cfg.routeX = snapped.x; cfg.routeY = snapped.y; }
        updateSnapGuides(snapped.snapX, snapped.snapY, dragState.mode);
        syncTransformControls();
        schedulePreviewRedraw();
      });
      const endDrag = e => {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) pinchState = null;
        if (dragState && e.pointerId === dragState.id) dragState = null;
        if (!activePointers.size) {
          dragHost.classList.remove('dragging');
          canvas.classList.remove('dragging');
          updateSnapGuides(false, false);
        }
      };
      dragHost.addEventListener('pointerup', endDrag);
      dragHost.addEventListener('pointercancel', endDrag);
      dragHost.addEventListener('wheel', e => {
        if (!getActive()) return;
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.05 : -0.05;
        if (cfg.previewBg === 'photo' && cfg.editTarget === 'sticker') {
          cfg.stickerScale = Math.round(clampNum(cfg.stickerScale + step, 0.15, 1.6, 0.72) * 100) / 100;
          syncTransformControls();
          applyPhotoOverlayStyle();
          return;
        }
        const isText = cfg.editTarget === 'text';
        const cur = isText ? cfg.textScale : cfg.routeScale;
        const next = Math.round(clampNum(cur + step, isText ? 0.5 : 0.4, isText ? 1.8 : 2.0, 1) * 100) / 100;
        if (isText) cfg.textScale = next;
        else cfg.routeScale = next;
        syncTransformControls();
        schedulePreviewRedraw();
      }, { passive: false });
    }
    renderAll(false);
    syncColorControls();
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.addEventListener('DOMContentLoaded', init);
  }

  return {
    init,
    pickFiles,
    addFiles,
    importBuffer,
    openStagedPicker,
    closeStagedPicker,
    importFromFitStaged,
    importAllFromFitStaged,
    importFromTripGpx,
    refreshStagedBadge,
    openDbPicker,
    closeDbPicker,
    searchDbActivities,
    importDbActivity,
    importActivityPayload,
    setPreviewPhotoUrl,
    selectFile,
    remove,
    clearAll,
    onSliderInput,
    resetCrop,
    openManualEle,
    restoreElevation,
    setEleOverride,
    clearEleOverrides,
    setExtraField,
    setLocationStyle,
    resolveLocationNow,
    setPreset,
    setBrand,
    setFont,
    setColor,
    setCustomColor,
    activateCustomColor,
    onCustomHexInput,
    commitCustomHex,
    setTheme,
    setAspect,
    setPhotoAspect,
    setInspectorTab,
    togglePicker,
    setScale,
    setLineWidth,
    setUnit,
    setSpeedMode,
    setTitle,
    setEditTarget,
    setTransform,
    resetTransform,
    toggleFlag,
    toggleMetric,
    toggleMetricsCollapse,
    toggleCp,
    addCpAt,
    renameCp,
    startRenameCp,
    commitRenameCp,
    cancelRenameCp,
    removeCp,
    setCpCursorIdx,
    onCpSliderInput,
    setCpKm,
    setBgPreview,
    pickPreviewBg,
    toggleWidePreview,
    toggleStageFullscreen,
    exportPng,
    exportComposedPhoto,
    copyComposedPhoto,
    copyPng,
    ensureVisible,
    relang: () => {
      const item = getActive();
      if (cfg.preset === 'locationStamp' && item && item._geoResolved && item._geoLang !== langCode() && canResolveLocation()) {
        const byStyle = ensureLocByStyle(item);
        const cur = byStyle[normalizeLocationStyle(cfg.locationStyle)];
        if (!cur?.dirty) maybeAutoResolveLocation(item, true);
      }
      renderAll(false);
    },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = StickerUI;
