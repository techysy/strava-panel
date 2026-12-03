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
  let inspectorTab = 'style';
  let openPicker = '';
  let lastVisualCenter = { cx: 0.5, cy: 0.5 };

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
    if (typeof apiGet !== 'function') return;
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

  // ---- 文件列表与导入区 ----
  function addCardHtml() {
    const standalone = isStandaloneMode();
    const hasSample = typeof window !== 'undefined' && typeof window.loadDemoStickerTrack === 'function';
    if (!tracks.length) {
      const dbBtn = standalone
        ? (hasSample ? `<button type="button" class="btn" onclick="event.stopPropagation();window.loadDemoStickerTrack()"><svg class="ic" aria-hidden="true"><use href="#i-route"/></svg>${esc(tr('stk_trySample'))}</button>` : '')
        : `<button type="button" class="btn" onclick="event.stopPropagation();StickerUI.openDbPicker()"><svg class="ic" aria-hidden="true"><use href="#i-database"/></svg>${esc(tr('stk_fromDb'))}</button>`;
      return `<div class="fit-empty" id="stkAddCard" onclick="StickerUI.pickFiles()" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();StickerUI.pickFiles()}">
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
    const dbCard = standalone ? '' : `<div class="fit-file fit-add" onclick="StickerUI.openDbPicker()" title="${esc(tr('stk_fromDbSub'))}">
      <svg class="ic" aria-hidden="true"><use href="#i-database"/></svg>
      <div class="fa-t">${esc(tr('stk_fromDb'))}</div>
      <div class="fa-s">${esc(tr('stk_fromDbSub'))}</div>
    </div>`;
    return `<div class="fit-file fit-add" id="stkAddCard" onclick="StickerUI.pickFiles()" title="${esc(tr('stk_addSub'))}">
      <svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>
      <div class="fa-t">${esc(tr('stk_addCard'))}</div>
      <div class="fa-s">${esc(tr('stk_addSub'))}</div>
    </div>${dbCard}`;
  }

  function renderList() {
    const box = $('stkFileList');
    if (!box) return;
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
      return `<div class="fit-file${sel ? ' ff-selected' : ''}" onclick="StickerUI.selectFile(${idx})">
        <div class="ff-main">
          <div class="ff-name" title="${esc(item.name)}">${esc(item.name)}</div>
          <div class="ff-meta">${ptsTxt} · ${durTxt} · ${fs.distanceKm.toFixed(2)} km${eleTxt}</div>
          <div class="ff-tags">${tags.join('')}</div>
        </div>
        <button class="ff-del" onclick="StickerUI.remove(${idx}); event.stopPropagation();" title="${esc(tr('fit_remove'))}">×</button>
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
        const fullStats = Sticker.computeStats(track, 0, track.pts.length - 1);
        const item = {
          id: ++seq,
          name: file.name,
          track,
          fullStats,
          i0: 0,
          i1: Math.max(0, track.pts.length - 1),
          gainOverride: null,
          maxEleOverride: null,
        };
        tracks.push(item);
        activeId = item.id;
        cfg.title = track.title || '';
        enrichDbStats(item);
      } catch (e) {
        notify(tr('fit_parseFail') + ': ' + file.name + ' - ' + e.message, false);
      }
    }
    renderAll(true);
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

  function searchDbActivities(q) {
    clearTimeout(dbSearchTimer);
    dbSearchTimer = setTimeout(async () => {
      const listEl = $('stkDbList');
      const cntEl = $('stkDbCount');
      if (!listEl || typeof apiGet !== 'function') return;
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
          return `<button type="button" class="act-pick-item" onclick="StickerUI.importDbActivity(${Number(a.id)})">
            <span class="ap-name">${esc(a.name || ('#' + a.id))}</span>
            <span class="ap-meta">${esc(dt)} · ${esc(a.type || '')} · ${km} km · ${dur} · ↑${ele}m${pw}</span>
          </button>`;
        }).join('');
      } catch (e) {
        listEl.innerHTML = `<div class="tt" style="padding:18px;text-align:center">${esc(e.message || e)}</div>`;
      }
    }, 120);
  }

  async function importDbActivity(id) {
    closeDbPicker();
    if (typeof apiGet !== 'function') return;
    try {
      if (typeof ensureApiToken === 'function') await ensureApiToken();
      const d = await apiGet('/api/sticker/activity?id=' + encodeURIComponent(id));
      const track = Sticker.parseDbActivity(d);
      const fullStats = Sticker.computeStats(track, 0, Math.max(0, track.pts.length - 1));
      const item = {
        id: ++seq,
        name: d.activity?.name || `Activity #${id}`,
        track,
        fullStats,
        i0: 0,
        i1: Math.max(0, track.pts.length - 1),
        gainOverride: null,
        maxEleOverride: null,
      };
      tracks.push(item);
      activeId = item.id;
      cfg.title = track.title || '';
      if (!track.hasGps && cfg.preset === 'climb') cfg.preset = 'classic';
      renderAll(true);
      if (!track.hasGps) notify(tr('stk_dbNoStream'), true);
    } catch (e) {
      notify(tr('fit_parseFail') + ': ' + (e.message || e), false);
    }
  }

  function selectFile(i) {
    if (!tracks[i]) return;
    activeId = tracks[i].id;
    cfg.title = tracks[i].track.title || '';
    renderAll(true);
  }

  function remove(i) {
    if (!tracks[i]) return;
    const wasActive = tracks[i].id === activeId;
    tracks.splice(i, 1);
    if (wasActive) {
      activeId = tracks[0] ? tracks[0].id : 0;
      cfg.title = tracks[0] ? (tracks[0].track.title || '') : '';
    }
    renderAll(true);
  }

  function clearAll() {
    tracks.length = 0;
    activeId = 0;
    lastStats = null;
    cfg.title = '';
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
    if (!cfg.showCps || !item || !item.track || !Array.isArray(item.track.cps)) return [];
    return item.track.cps
      .filter(cp => cp && cp.enabled !== false && cp.idx >= item.i0 && cp.idx <= item.i1 && validCoord(cp))
      .map(cp => ({ lat: cp.lat, lon: cp.lon, kind: 'wp', label: cp.name }));
  }

  function snapGpsIdx(pts, ll) {
    let best = null, bd = Infinity;
    const step = pts.length > 4000 ? Math.ceil(pts.length / 4000) : 1;
    for (let i = 0; i < pts.length; i += step) {
      const p = pts[i];
      if (!validCoord(p)) continue;
      const d = Sticker.haversineM(ll.lat, ll.lon, p.lat, p.lon);
      if (d < bd) { bd = d; best = i; }
    }
    if (best == null) return null;
    const lo = Math.max(0, best - step * 2), hi = Math.min(pts.length - 1, best + step * 2);
    for (let i = lo; i <= hi; i++) {
      const p = pts[i];
      if (!validCoord(p)) continue;
      const d = Sticker.haversineM(ll.lat, ll.lon, p.lat, p.lon);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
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
          TrackMap.redrawTracks(st, buildMapTracks(item), { fit: false, noAutoSE: true, markers: mapMarkers(item), handles: mapHandlesOpts(item) });
        }
      },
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
    const st = TrackMap.state('stkMap');
    if (st && !fit) {
      TrackMap.redrawTracks(st, mapTracks, { fit: false, noAutoSE: true, markers, handles: mapHandlesOpts(item) });
    } else {
      TrackMap.show('stkMap', mapTracks, { fit: true, noAutoSE: true, markers, handles: mapHandlesOpts(item) });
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
  }

  function renderRangeSvg(item) {
    const host = $('stkMiniProfile');
    if (!host) return;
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
    const cpPins = (cfg.showCps && item.track.cps ? item.track.cps : [])
      .filter(cp => cp && cp.enabled !== false && cp.idx >= item.i0 && cp.idx <= item.i1)
      .map(cp => {
        const cx = ((cp.idx / maxI) * W).toFixed(1);
        return `<line x1="${cx}" y1="2" x2="${cx}" y2="${H}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="2,2"/><circle cx="${cx}" cy="6" r="3" fill="#f59e0b"/>`;
      }).join('');
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <polygon points="0,${H} ${poly.join(' ')} ${W},${H}" fill="rgba(148,163,184,0.18)"/>
      <polyline points="${poly.join(' ')}" fill="none" stroke="rgba(148,163,184,0.55)" stroke-width="1.5"/>
      <rect x="${x0}" y="0" width="${wSel}" height="${H}" fill="rgba(252,76,2,0.16)"/>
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

    renderRangeSvg(item);
    renderMetricToggles(item, st);
    renderEleCalibUi(item, st);
    renderCpBox(item, st);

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
      scale,
      lang: langCode(),
      routeColor: resolveRc(cfg.routeColor),
    });
    lastVisualCenter = Sticker.measureCanvasVisualCenter(canvas);
    syncPhotoStageUi(dim);
  }

  const PRESET_ICONS = {
    classic:     '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="1" width="14" height="14" rx="2" opacity=".45"/><path d="M6 5h8M5 8.5h10M7 12h6" stroke-linecap="round"/></svg>',
    frostedCard: '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="1.5" width="16" height="13" rx="2.5"/><path d="M5 5.5c2-2 4 1 6-1s2-1 4 0" stroke-linecap="round"/><rect x="4.5" y="9" width="5" height="3.5" rx="1"/><rect x="10.5" y="9" width="5" height="3.5" rx="1"/></svg>',
    magazine:    '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.5h14M5 6.5h10" stroke-linecap="round"/><path d="M5 6.5h10" stroke-width="2.6"/><path d="M3 11.5h14M6.5 11.5v3M13.5 11.5v3" stroke-linecap="round"/></svg>',
    pills:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="2" width="11" height="3.5" rx="1.7"/><rect x="6" y="6.5" width="11" height="3.5" rx="1.7"/><rect x="3" y="11" width="10" height="3.5" rx="1.7"/></svg>',
    dotted:      '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4c3-2 6 2 12-1" stroke-linecap="round"/><path d="M3 8.5h4M13 8.5h4M3 12h5M12 12h5" stroke-linecap="round"/><circle cx="10" cy="8.5" r=".7" fill="currentColor"/><circle cx="10" cy="12" r=".7" fill="currentColor"/></svg>',
    receipt:     '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 1.5h12v12l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z"/><path d="M6.5 5.5h7M6.5 8.5h7" stroke-linecap="round"/></svg>',
    medal:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="10" cy="6" r="4.2"/><path d="M6 12.5h8M4.5 14.5h11" stroke-linecap="round"/></svg>',
    cornerStamp: '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="1.5" width="14" height="13" rx="2.5"/><path d="M6 4.5v3M6 10h6M6 12.5h8" stroke-linecap="round"/></svg>',
    routeOnly:   '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 12.5C5 7 9 11 11 6.5S15 4 16.5 3.5" stroke-linecap="round"/><circle cx="4" cy="12.5" r="1.4" fill="currentColor"/><circle cx="16.5" cy="3.5" r="1.4" fill="currentColor"/></svg>',
    split:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 11.5C4.5 6 7 9 9.5 4.5" stroke-linecap="round"/><path d="M12 4.5h5M12 8h5M12 11.5h5" stroke-linecap="round"/></svg>',
    leftRail:    '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.5v11" stroke-width="2.2" stroke-linecap="round"/><path d="M5.5 4.5h3M5.5 8h3M5.5 11.5h3M11.5 11.5c2-5 4-2 5.5-7" stroke-linecap="round"/></svg>',
    bar:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7.5C6.5 3 10 8 16 3.5" stroke-linecap="round"/><path d="M3 12.5h3.5M8.2 12.5h3.5M13.5 12.5H17" stroke-linecap="round" stroke-width="2"/></svg>',
    minimalDual: '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 6.5C7 3 11 6.5 16 3" stroke-linecap="round"/><path d="M3 9.5h14" opacity=".6"/><path d="M3 12.5h4M8.5 12.5h4M14 12.5h3" stroke-linecap="round"/></svg>',
    stravaPro:   '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="4" width="5" height="8" rx="1"/><path d="M9 6h3.5M9 10h4.5" stroke-linecap="round"/><path d="M15.5 6h2M15.5 10h2" stroke-linecap="round"/></svg>',
    climb:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 5c3-2.5 7 1.5 14-2" stroke-linecap="round"/><path d="M3 11l4-3 4 1.5 6-3V11z" opacity=".8"/><path d="M3 13.5h14" stroke-linecap="round"/></svg>',
    hud:         '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 5V2.5h2.5M15.5 2.5H18V5M2 11v2.5h2.5M15.5 13.5H18V11" stroke-linecap="round"/><path d="M4.5 11.5l3.5-2.5 3 1.5 4.5-3" stroke-linecap="round"/></svg>',
    badge:       '<svg viewBox="0 0 20 16" width="18" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 7c2.5-3.5 6 0 10-3" stroke-linecap="round"/><path d="M4 12h3M8.5 12h3M13 12h3" stroke-linecap="round"/></svg>',
  };

  function renderControls(item) {
    const lang = langCode();
    const presetsEl = $('stkPresetList');
    if (presetsEl) {
      presetsEl.innerHTML = Sticker.PRESETS.map(p => {
        const name = lang === 'en' ? p.en : p.zh;
        const ic = PRESET_ICONS[p.id] || PRESET_ICONS.badge;
        return `<button type="button" class="stk-preset-opt${cfg.preset === p.id ? ' on' : ''}" onclick="StickerUI.setPreset('${p.id}')" title="${esc(name)}"><span class="stk-p-ic" aria-hidden="true">${ic}</span><span class="stk-p-name">${esc(name)}</span></button>`;
      }).join('');
    }
    const presetCurEl = $('stkPresetCur');
    if (presetCurEl) {
      const curP = Sticker.PRESETS.find(p => p.id === cfg.preset) || Sticker.PRESETS[0];
      presetCurEl.textContent = `${lang === 'en' ? curP.en : curP.zh} · ${Sticker.PRESETS.length}${lang === 'en' ? '' : ' 款'}`;
    }
    const brandEl = $('stkBrandList');
    if (brandEl) {
      brandEl.innerHTML = Sticker.BRAND_STYLES.map(b =>
        `<button type="button" class="stk-pill${cfg.brandStyle === b.id ? ' on' : ''}" onclick="StickerUI.setBrand('${b.id}')">${esc(lang === 'en' ? b.en : b.zh)}</button>`
      ).join('');
    }
    const fontEl = $('stkFontList');
    if (fontEl) {
      fontEl.innerHTML = Sticker.FONTS.map(f => {
        const name = lang === 'en' ? f.en : f.zh;
        const st = `font-family:${esc(f.family)};font-weight:${f.w || '700'};font-style:${f.style || 'normal'};letter-spacing:${f.tracking ? (f.tracking + 'em') : '0'}`;
        return `<button type="button" class="stk-font-opt${cfg.font === f.id ? ' on' : ''}" onclick="StickerUI.setFont('${f.id}')" title="${esc(name)}"><span class="stk-f-sample" style="${st}">${esc(f.sample || '42.8km')}</span><span class="stk-f-name">${esc(name)}</span></button>`;
      }).join('');
    }
    const fontCurEl = $('stkFontCur');
    if (fontCurEl) {
      const curF = Sticker.FONTS.find(f => f.id === cfg.font) || Sticker.FONTS[0];
      fontCurEl.textContent = `${lang === 'en' ? curF.en : curF.zh} · ${Sticker.FONTS.length}${lang === 'en' ? '' : ' 款'}`;
    }
    const colorsEl = $('stkColorList');
    if (colorsEl) {
      if (!colorsEl.children.length || colorsEl.dataset.lang !== lang) {
        colorsEl.dataset.lang = lang;
        colorsEl.innerHTML = Sticker.COLORS.map(c => {
          const title = lang === 'en' ? (c.en || c.zh) : c.zh;
          return `<button type="button" class="stk-swatch" data-stk-color="${c.id}" onclick="StickerUI.setColor('${c.id}')" title="${esc(title)}" style="background:${c.hex}"></button>`;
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
    if (item && lastStats) renderMetricToggles(item, lastStats);
  }

  function renderMetricToggles(item, stats) {
    const box = $('stkMetricChecks');
    if (!box) return;
    const lang = langCode();
    const isFoot = item.track.sport === 'running' || item.track.sport === 'walking' || item.track.sport === 'hiking';
    const speedKey = cfg.speedMode === 'pace' ? 'pace' : (cfg.speedMode === 'speed' ? 'speed' : (isFoot ? 'pace' : 'speed'));
    const allKeys = ['distance', speedKey, 'time', 'elapsed', 'elevGain', 'avgPower', 'avgHr', 'avgCadence', 'avgGrade', 'maxEle', 'calories', 'co2Saved', 'yearTotalKm', 'yearCount', 'monthTotalKm'];
    const html = allKeys.map(k => {
      const val = Sticker.formatMetric(k, stats, { unit: cfg.unit, lang, sport: item.track.sport });
      if (!val) return '';
      const activeKey = k === speedKey && cfg.metrics.includes('speedOrPace') ? 'speedOrPace' : k;
      const checked = cfg.metrics.includes(activeKey) || cfg.metrics.includes(k);
      return `<label class="stk-mchip${checked ? ' on' : ''}">
        <input type="checkbox" ${checked ? 'checked' : ''} onchange="StickerUI.toggleMetric('${k}', this.checked)">
        <span>${esc(val.label)}</span><b>${esc(val.text)}</b>
      </label>`;
    }).filter(Boolean).join('');
    box.innerHTML = html;
  }

  function renderCpBox(item, stats) {
    const card = $('stkCpCard');
    const box = $('stkCpList');
    if (!box) return;
    if (card) card.style.display = item.track.pts.length > 1 ? '' : 'none';
    const cps = item && item.track && Array.isArray(item.track.cps) ? item.track.cps : [];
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
      const d = kmById.get(cp.id);
      const kmTxt = inRange && d != null ? ` ${d.toFixed(1)}km` : (!inRange ? ` (${tr('stk_cpOut')})` : '');
      const delBtn = cp.manual
        ? `<button type="button" class="stk-cp-del" onclick="StickerUI.removeCp('${esc(cp.id)}'); event.preventDefault(); event.stopPropagation();" title="${esc(tr('fit_remove'))}">×</button>`
        : '';
      return `<label class="stk-mchip${checked && inRange ? ' on' : ''}" style="${inRange ? '' : 'opacity:.5'}">
        <input type="checkbox" ${checked ? 'checked' : ''} onchange="StickerUI.toggleCp('${esc(cp.id)}', this.checked)">
        <span>${esc(cp.name)}</span><b>${esc(kmTxt)}</b>${delBtn}
      </label>`;
    }).join('');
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

  function addCpAt(which) {
    const item = getActive();
    if (!item || !item.track.pts.length) return;
    const pts = item.track.pts;
    const targetIdx = which === 'start' ? item.i0 : item.i1;
    const rawIdx = nearestGpsIdx(pts, targetIdx, which === 'start' ? 1 : -1) ?? targetIdx;
    const p = pts[rawIdx];
    const inp = $('stkCpName');
    const customName = inp ? inp.value.trim() : '';
    const nextNum = (item.track.cps ? item.track.cps.length : 0) + 1;
    const cp = {
      id: 'cp-m-' + (++seq),
      idx: rawIdx,
      lat: p?.lat ?? null,
      lon: p?.lon ?? null,
      ele: p?.ele ?? null,
      name: customName || ('CP' + nextNum),
      type: 'generic',
      enabled: true,
      manual: true,
    };
    item.track.cps = item.track.cps || [];
    item.track.cps.push(cp);
    item.track.cps.sort((a, b) => a.idx - b.idx);
    if (inp) inp.value = '';
    cfg.showCps = true;
    renderControls(item);
    refreshStatsAndPreview(item);
    renderMap(item, false);
    renderList();
  }

  function removeCp(id) {
    const item = getActive();
    if (!item || !item.track.cps) return;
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
  function setPreset(id) { cfg.preset = id; redraw(); }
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
    openDbPicker,
    closeDbPicker,
    searchDbActivities,
    importDbActivity,
    selectFile,
    remove,
    clearAll,
    onSliderInput,
    resetCrop,
    openManualEle,
    restoreElevation,
    setEleOverride,
    clearEleOverrides,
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
    toggleCp,
    addCpAt,
    removeCp,
    setBgPreview,
    pickPreviewBg,
    toggleWidePreview,
    exportPng,
    exportComposedPhoto,
    copyComposedPhoto,
    copyPng,
    ensureVisible,
    relang: () => renderAll(false),
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = StickerUI;
