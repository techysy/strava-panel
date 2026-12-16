/* ============================================================================
 * FIT 工具 UI —— 合并 / 拆分 / 删除功率·心率 / 转换 GPX·TCX / 上传到 Strava
 * 本地解析处理；上传仅把选定文件经本地服务代理推给 Strava（不经过其它服务器）。
 * ==========================================================================*/

const FitUI = (() => {
  let seq = 0;
  const fitFiles = [];    // { id, name, bytes, sum }
  const $ = id => document.getElementById(id);

  const fmtDur = s => {
    s = Math.max(0, Math.round(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return (h ? h + t('fit_durH') : '') + (h || m ? m + t('fit_durM') : '') + (h ? '' : ss + t('fit_durS'));
  };
  const fmtSize = b => b < 1024 ? b + ' B' : (b / 1024).toFixed(1) + ' KB';
  const fmtTime = u => u ? new Date(u * 1000).toLocaleString() : '-';
  const cropBytesRev = new WeakSet();   // 已应用过裁剪的文件（避免文件名反复叠加 -crop）
  let selectedFid = 0;   // 当前选中的目标文件 ID（单文件操作：删除字段/拆分/转GPX/裁剪）
  const UNDO_LIMIT = 50;
  const undoStack = [];
  let _dragUndoSnap = null;
  let _keyBound = false;
  const getSelectedFile = () => {
    return fitFiles.find(f => f.id === selectedFid) || fitFiles[0] || null;
  };

  // 列表 = 「添加文件」入口卡（与文件卡同排同规格）+ 各文件卡。
  // 拖放/点击都走隐藏的 <input>；fitFileList 本身也是拖放落点（整行可投）。
  function addCardHtml() {
    if (!fitFiles.length) {
      return `<div class="fit-empty" id="fitAddCard" onclick="FitUI.pickFiles()" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();FitUI.pickFiles()}">
        <div class="empty-icon"><svg class="ic" aria-hidden="true"><use href="#i-file"/></svg><span><svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg></span></div>
        <h3>${escapeHtml(t('fit_emptyTitle'))}</h3>
        <p>${escapeHtml(t('fit_emptyBody'))}</p>
        <span class="btn primary"><svg class="ic" aria-hidden="true"><use href="#i-upload"/></svg>${escapeHtml(t('fit_addCard'))}</span>
        <small><svg class="ic" aria-hidden="true"><use href="#i-key"/></svg>${escapeHtml(t('fit_localNote'))}</small>
      </div>`;
    }
    return `<div class="fit-file fit-add" id="fitAddCard" onclick="FitUI.pickFiles()" title="${escapeHtml(t('fit_addSub'))}">
      <svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>
      <div class="fa-t" data-i18n="fit_addCard">${escapeHtml(t('fit_addCard'))}</div>
      <div class="fa-s" data-i18n="fit_addSub">${escapeHtml(t('fit_addSub'))}</div>
    </div>`;
  }
  function notifyStickerStagedChanged() {
    if (typeof StickerUI !== 'undefined' && typeof StickerUI.refreshStagedBadge === 'function') {
      StickerUI.refreshStagedBadge();
    }
  }

  function effectiveCropRange(f) {
    if (!f) return null;
    if (cropMode && crop && crop.fid === f.id && crop.pts && crop.pts.length) {
      const full = crop.i0 === 0 && crop.i1 === crop.pts[crop.pts.length - 1].idx;
      return full ? null : { i0: crop.i0, i1: crop.i1 };
    }
    return cropDraft.get(f.id) || null;
  }

  function listOpenedFiles() {
    const sf = getSelectedFile();
    return fitFiles.map((f, idx) => {
      const range = effectiveCropRange(f);
      return {
        id: f.id,
        idx,
        name: f.name,
        sum: f.sum,
        isSelected: !!(sf && sf.id === f.id),
        hasCropDraft: !!range,
        cropRange: range ? { ...range } : null,
      };
    });
  }

  function getStickerPayload(fid, useCrop = true) {
    const f = fitFiles.find(x => x.id === fid);
    if (!f) return null;
    const range = useCrop ? effectiveCropRange(f) : null;
    if (range) {
      const stem = cropBytesRev.has(f) ? baseName(f.name) : baseName(f.name) + '-crop';
      const bytes = FIT.cropRange(f.bytes, range.i0, range.i1 + 1);
      return { id: f.id, name: stem + '.fit', bytes, cropped: true };
    }
    return { id: f.id, name: f.name, bytes: new Uint8Array(f.bytes), cropped: false };
  }

  function sendToSticker(idx, useCrop = true) {
    const f = (typeof idx === 'number' && fitFiles[idx]) ? fitFiles[idx] : getSelectedFile();
    if (!f) return false;
    if (typeof StickerUI === 'undefined' || typeof StickerUI.importBuffer !== 'function') return false;
    try {
      const payload = getStickerPayload(f.id, useCrop);
      if (!payload) return false;
      const ok = StickerUI.importBuffer(payload.name, payload.bytes, {
        source: 'fit-staged',
        fid: f.id,
        cropped: payload.cropped,
      });
      if (!ok) return false;
      if (typeof switchNav === 'function') switchNav('sticker');
      toast(t('fit_sentToSticker', { name: payload.name }), true);
      return true;
    } catch (e) {
      toast(t('fit_fail') + ' ' + e.message, false);
      return false;
    }
  }

  function renderList() {
    const box = $('fitFileList');
    if (!box) { notifyStickerStagedChanged(); return; }
    const sel = getSelectedFile();
    const fileCards = fitFiles.map((f, i) => {
      const s = f.sum;
      const tags = [];
      if (s.has.power) tags.push('<b class="t-pw">' + escapeHtml(t('fit_stripPower')) + '</b>');
      if (s.has.hr) tags.push('<b class="t-hr">' + escapeHtml(t('fit_stripHr')) + '</b>');
      if (s.has.cadence) tags.push('<b class="t-cad">' + escapeHtml(t('fit_tagCad')) + '</b>');
      if (s.has.lat) tags.push('<b class="t-geo">' + escapeHtml(t('fit_tagGeo')) + '</b>');
      // 目标选中：裁剪模式以 crop.fid 为准；非裁剪模式以 selectedFid 为准
      const cur = cropMode && crop && crop.fid === f.id;
      const isSel = (!cropMode && sel && sel.id === f.id) || cur;
      const dft = cropMode && cropDraft.has(f.id);
      const cropCls = (cur ? ' ff-crop-target' : '') + (isSel ? ' ff-selected' : '');
      const cropTag = (cur ? '<b class="t-crop">' + escapeHtml(t('fit_cropTarget')) + '</b>' : '')
        + (dft && !cur ? '<b class="t-crop t-draft">' + escapeHtml(t('fit_cropDraft')) + '</b>' : '');
      const clickAttr = ` onclick="FitUI.selectFile(${i})" style="cursor:pointer" title="${escapeHtml(cropMode ? t('fit_cropTargetHint') : f.name)}"`;
      const dur = s.duration || 0;
      const mov = s.moveTime;
      const timePart = (mov != null && mov > 0 && Math.abs(dur - mov) >= 10)
        ? `${escapeHtml(t('fit_elapsed'))} ${fmtDur(dur)} · ${escapeHtml(t('fit_moving'))} ${fmtDur(mov)}`
        : (mov != null && mov > 0 ? `${escapeHtml(t('fit_moving'))} ${fmtDur(mov)}` : fmtDur(dur));
      const elePart = (s.elevGain != null && s.elevGain > 0) ? ` · ↑${s.elevGain}m` : '';
      return `<div class="fit-file${cropCls}" data-i="${i}"${clickAttr}>
        <div class="ff-main">
          <div class="ff-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
          <div class="ff-meta">${s.points} ${escapeHtml(t('fit_tagPoints'))} · ${timePart} · ${s.distanceKm != null ? s.distanceKm.toFixed(2) + ' km' : escapeHtml(t('fit_noDist'))}${elePart} · ${fmtSize(s.size)}</div>
          <div class="ff-tags">${cropTag}${tags.join('')}${s.crcOk ? '' : '<b class="t-bad">' + escapeHtml(t('fit_tagCrcBad')) + '</b>'}</div>
        </div>
        <div class="ff-time">${fmtTime(s.startUnix)}</div>
        <button class="ff-stk" onclick="FitUI.sendToSticker(${i}); event.stopPropagation();" title="${escapeHtml(t('fit_toSticker'))}">
          <svg class="ic" aria-hidden="true"><use href="#i-image"/></svg>
        </button>
        <button class="ff-dl" onclick="FitUI.downloadFile(${i}); event.stopPropagation();" title="${escapeHtml(t('fit_download'))}">
          <svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>
        </button>
        <button class="ff-del" onclick="FitUI.remove(${i}); event.stopPropagation();" title="${escapeHtml(t('fit_remove'))}">×</button>
      </div>`;
    }).join('');
    box.innerHTML = addCardHtml() + fileCards;
    notifyStickerStagedChanged();
  }

  // 打开文件选择器（供「添加」卡片点击调用）
  function pickFiles() { const i = $('fitInput'); if (i) i.click(); }

  function selectFile(i) {
    if (!fitFiles[i]) return;
    selectedFid = fitFiles[i].id;
    if (cropMode) {
      cropSelectFile(i);
      return;
    }
    renderList();
    renderPanel();
  }

  async function addFiles(fileList) {
    const list = Array.from(fileList || []);
    if (!list.length) return;
    let addedCount = 0;
    for (const file of list) {
      if (!/\.fit$/i.test(file.name)) { toast(t('fit_onlyFit') + ': ' + file.name, false); continue; }
      const buf = new Uint8Array(await file.arrayBuffer());
      let sum;
      try { sum = FIT.summarize(buf); }
      catch (e) { toast(t('fit_parseFail') + ': ' + file.name + ' - ' + e.message, false); continue; }
      if (!sum.points) { toast(t('fit_noPoints') + ': ' + file.name, false); continue; }
      if (!sum.crcOk) { toast(t('fit_crcBad') + ': ' + file.name, false); }
      fitFiles.push({ id: ++seq, name: file.name, bytes: buf, sum });
      addedCount++;
    }
    if (!selectedFid && fitFiles.length) selectedFid = fitFiles[0].id;
    crop = null; cropDraft.clear();   // 文件集合变化，裁剪状态失效
    if (addedCount > 0) clearUndo();
    renderList();
    renderPanel();
  }

  // 下载列表中的任意文件（「应用到列表」的产物由此取回本地）
  function downloadFile(i) {
    const f = fitFiles[i];
    if (!f) return;
    download(new Blob([f.bytes], { type: 'application/octet-stream' }), f.name);
    toast(t('fit_downloadStarted', { name: f.name }), true);
  }
  function remove(i) {
    const [gone] = fitFiles.splice(i, 1);
    if (gone) {
      cropDraft.delete(gone.id);
      if (lastProfileRange && lastProfileRange.fid === gone.id) lastProfileRange = null;
      if (selectedFid === gone.id) selectedFid = fitFiles[0] ? fitFiles[0].id : 0;
      clearUndo();
    }
    if (crop && crop.fid === gone?.id) crop = null;
    if (!fitFiles.length) {
      crop = null;
      cropDraft.clear();
      cropMode = false;
      splitMode = false;
      cropHandles = null;
      fsProfileChannels = [];
      const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
      if (st && st.fullscreen) {
        try { TrackMap.toggleFullscreen(st); } catch (e) {}
      }
    }
    renderList();
    renderPanel();
    renderCropBar();
    renderFsSide();
  }
  function clearAll() {
    selectedFid = 0;
    fitFiles.length = 0;
    crop = null;
    cropDraft.clear();
    lastProfileRange = null;
    cropMode = false;
    splitMode = false;
    cropHandles = null;
    fsProfileChannels = [];
    clearUndo();
    const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
    if (st && st.fullscreen) {
      try { TrackMap.toggleFullscreen(st); } catch (e) {}
    }
    renderList();
    renderPanel();
    renderCropBar();
    renderFsSide();
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const baseName = (n) => n.replace(/\.fit$/i, '');

  // 派生产物入列表（合并/拆分结果）：命名去重（combined-2.fit 等），解析摘要，可选中/上传。
  // 不清裁剪草稿——列表新增文件不影响既有裁剪会话（按 fid 引用）。
  function pushDerived(name, bytes) {
    let sum; try { sum = FIT.summarize(bytes); } catch (e) { return null; }
    if (!sum.points) return null;
    let nm = name, n = 1; const stem = baseName(name);
    while (fitFiles.some(f => f.name === nm)) { n++; nm = `${stem}-${n}.fit`; }
    const f = { id: ++seq, name: nm, bytes, sum };
    fitFiles.push(f);
    return f;
  }

  // ---- 各工具执行 ----
  function runStrip(mode) {
    const f = getSelectedFile();
    const dropPw = $('fitDropPower').checked, dropHr = $('fitDropHr').checked;
    if (!f) return;
    try {
      const r = FIT.stripFields(f.bytes, { power: dropPw, heartRate: dropHr });
      if (mode === 'list') {
        const a = pushDerived(baseName(f.name) + '-stripped.fit', r.bytes);
        if (!a) { toast(t('fit_parseFail'), false); return; }
        selectedFid = a.id;
        clearUndo();
        renderList(); renderPanel();
        toast(t('fit_doneStrip', { n: r.count }), true);
        return;
      }
      download(new Blob([r.bytes], { type: 'application/octet-stream' }), baseName(f.name) + '-stripped.fit');
      renderMap([r.bytes]);
      toast(t('fit_doneStrip', { n: r.count }), true);
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }

  function runConvert(fmt) {
    const f = getSelectedFile();
    if (!f) return;
    try {
      const name = $('fitConvertName').value.trim() || baseName(f.name);
      if (fmt === 'gpx') {
        download(new Blob([FIT.toGpx(f.bytes, name)], { type: 'application/gpx+xml' }), name + '.gpx');
      } else {
        download(new Blob([FIT.toTcx(f.bytes, name)], { type: 'application/xml' }), name + '.tcx');
      }
      toast(t('fit_doneConvert'), true);
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }

  // ---- 海拔校准（Open-Meteo DEM）与 GCJ-02 坐标校正 ----
  let _eleBusy = false;
  const DEM_URL = 'https://api.open-meteo.com/v1/elevation';
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));
  // 把 HTTP 状态翻成可操作的中文：429 是免费接口限流（等一下就好），别让用户以为坏了
  const demHttpError = (status, retryAfter) => {
    if (status === 429) return 'DEM 查询被限流（HTTP 429）——免费接口每分钟有请求上限，已自动等待重试仍失败。请等 1 分钟后再试，或缩小文件点数';
    if (status >= 500) return 'DEM 服务暂时不可用（HTTP ' + status + '），稍后重试';
    return 'HTTP ' + status + (retryAfter ? '（需等待 ' + retryAfter + 's）' : '');
  };
  async function fetchDem(pts, onProgress) {
    const cache = new Map();
    const out = new Array(pts.length).fill(null);
    const BATCH = 100;   // Open-Meteo elevation 单次上限 100 坐标
    // 真实批数（去掉网格去重命中的）用于进度显示
    const batches = [];
    for (let i = 0; i < pts.length; i += BATCH) {
      const idxs = [], lats = [], lons = [];
      for (let j = i; j < Math.min(i + BATCH, pts.length); j++) {
        const k = pts[j].lat.toFixed(4) + ',' + pts[j].lon.toFixed(4);   // ~11m 网格去重
        if (cache.has(k)) { out[j] = cache.get(k); continue; }
        idxs.push(j); lats.push(pts[j].lat.toFixed(5)); lons.push(pts[j].lon.toFixed(5));
      }
      if (idxs.length) batches.push({ idxs, lats, lons });
    }
    const done = batches.length;
    let bi = 0;
    for (const { idxs, lats, lons } of batches) {
      bi++;
      if (onProgress) onProgress(bi, done);
      let d;
      {
        // 429/5xx 自动退避重试：免费接口限流是常态（连续校准多个文件极易触发），
        // 直接报错等于把「等 30 秒再点一次」这种本可自愈的问题甩给用户。
        // 最多 4 次尝试；429 优先尊重 Retry-After 响应头，否则指数退避 2/5/12s。
        // 超时保护按「每次尝试」独立计时（20 秒）——若覆盖整个重试序列，
        // 退避等待本身就会把定时器耗尽，误报「查询超时」。
        let lastErr = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt) {
            const wait = lastErr && lastErr.retryAfter
              ? Math.min(60, lastErr.retryAfter) * 1000
              : [0, 2000, 5000, 12000][attempt];
            if (wait) await sleepMs(wait);
            if (onProgress) onProgress(bi, done, attempt);
          }
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), 20000);
          try {
            const resp = await fetch(DEM_URL + '?latitude=' + lats.join(',') + '&longitude=' + lons.join(','), { signal: ac.signal });
            if (resp.status === 429 || resp.status >= 500) {
              const ra = parseInt(resp.headers.get('Retry-After') || '', 10);
              lastErr = { status: resp.status, retryAfter: Number.isFinite(ra) ? ra : 0 };
              continue;   // 退避后重试
            }
            if (!resp.ok) throw new Error(demHttpError(resp.status));
            d = await resp.json();
            lastErr = null;
            break;
          } catch (e) {
            if (e.name === 'AbortError') throw new Error('DEM 查询超时（20 秒无响应）');
            if (lastErr) continue;   // 刚才是 429/5xx 记下的待重试，继续退避
            throw e;                  // 网络错误等硬失败：直接抛
          } finally { clearTimeout(timer); }
        }
        if (lastErr) throw new Error(demHttpError(lastErr.status, lastErr.retryAfter));
      }
      // Open-Meteo 对越界坐标返回 HTTP 200 + {error:true}（无 elevation 字段），
      // 此时该批全部失败，必须报错而不是静默留 0（否则用户以为已补全）
      if (d && d.error) throw new Error(String(d.reason || 'DEM 查询失败'));
      const eles = d && Array.isArray(d.elevation) ? d.elevation : null;
      if (!eles) throw new Error('DEM 返回数据格式异常');
      if (eles.length !== idxs.length) {
        // 数量不符就不能一一对应（否则会给 A 点写入 B 点海拔）
        throw new Error('DEM 返回点数与请求不符（' + eles.length + '/' + idxs.length + '）');
      }
      eles.forEach((ele, k) => {
        if (ele == null || !Number.isFinite(ele)) return;
        out[idxs[k]] = ele;
        cache.set(pts[idxs[k]].lat.toFixed(4) + ',' + pts[idxs[k]].lon.toFixed(4), ele);
      });
      // 批间限速：连发几十批会撞每分钟请求上限，留出安全间隔（每批 ~150ms +
      // 请求本身耗时，600 次/分钟的上限远碰不到）
      if (bi < done) await sleepMs(150);
    }
    return out;
  }
  async function runEleCalib(mode) {
    const f = getSelectedFile();
    if (!f || _eleBusy) return;
    _eleBusy = true;
    const btn = $('fitEleBtn');
    const btnTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = t('fit_eleQuerying'); }
    try {
      // elevationTargets 也在 try 内：损坏文件会抛错，必须给出提示而非
      // 变成无人处理的 Promise rejection（用户看不到任何反馈）
      const t0 = FIT.elevationTargets(f.bytes);
      if (!t0.count) { toast(t('fit_eleNone'), true); return; }
      const eles = await fetchDem(t0.pts, (i, n, retrying) => {
        if (btn) btn.textContent = retrying
          ? t('fit_eleRetry', { i, n })
          : t('fit_eleProgress', { i, n });
      });
      const r = FIT.applyElevation(f.bytes, eles);
      if (!r.bytes) { toast(t('fit_eleNone'), true); return; }
      const outName = baseName(f.name) + '-ele.fit';
      if (mode === 'list') {
        const a = pushDerived(outName, r.bytes);
        if (!a) { toast(t('fit_parseFail'), false); return; }
        selectedFid = a.id;
        clearUndo();
        renderList(); renderPanel();
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
        if (st && st.fullscreen) TrackMap.rerenderFullscreen(st, { fit: false });
      } else {
        download(new Blob([r.bytes], { type: 'application/octet-stream' }), outName);
        renderMap([r.bytes]);
        const previewFile = { id: f.id, name: outName, bytes: r.bytes, sum: FIT.summarize(r.bytes) };
        renderProfile(previewFile);
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
        if (st && st.fullscreen) mountFsProfileFloat(st, st.map, previewFile);
      }
      toast(t('fit_eleDone', { n: r.count }), true);
    } catch (e) {
      toast(t('fit_eleFail') + (e.message || e), false);
    } finally {
      _eleBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = btnTxt; }
    }
  }
  // 「按 DEM 重校海拔」：整条用地形模型高程重写（Strava 校准海拔同思路）。
  // 修两类病：停表气压漂移的台阶、海拔基准整体偏移。与补缺式 runEleCalib
  // 的区别：那个只填 0/缺失点，这个全量重写 + 窗口平滑。
  function smoothSeries(arr, win) {
    const half = win >> 1, out = new Array(arr.length).fill(null);
    for (let i = 0; i < arr.length; i++) {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - half); j <= Math.min(arr.length - 1, i + half); j++) {
        if (arr[j] != null && Number.isFinite(arr[j])) { s += arr[j]; n++; }
      }
      if (n) out[i] = s / n;
    }
    return out;
  }
  async function runEleRecalib(mode) {
    const f = getSelectedFile();
    if (!f || _eleBusy) return;
    _eleBusy = true;
    const btn = $('fitEleBtn');
    const btnTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = t('fit_eleQuerying'); }
    try {
      const t0 = FIT.allPositionTargets(f.bytes);
      if (!t0.count) { toast(t('fit_eleNone'), true); return; }
      const eles = await fetchDem(t0.pts, (i, n, retrying) => {
        if (btn) btn.textContent = retrying
          ? t('fit_eleRetry', { i, n })
          : t('fit_eleProgress', { i, n });
      });
      // DEM 是 ~11m 网格量化值，逐点直写会有台阶、1m 阈值会放大——窗口 5 平滑
      const r = FIT.rewriteElevation(f.bytes, smoothSeries(eles, 5));
      if (!r.bytes) { toast(t('fit_eleNone'), true); return; }
      const outName = baseName(f.name) + '-dem.fit';
      if (mode === 'list') {
        const a = pushDerived(outName, r.bytes);
        if (!a) { toast(t('fit_parseFail'), false); return; }
        selectedFid = a.id;
        clearUndo();
        renderList(); renderPanel();
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
        if (st && st.fullscreen) TrackMap.rerenderFullscreen(st, { fit: false });
      } else {
        download(new Blob([r.bytes], { type: 'application/octet-stream' }), outName);
        renderMap([r.bytes]);
        const previewFile = { id: f.id, name: outName, bytes: r.bytes, sum: FIT.summarize(r.bytes) };
        renderProfile(previewFile);
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
        if (st && st.fullscreen) mountFsProfileFloat(st, st.map, previewFile);
      }
      toast(t('fit_recalibDone', { n: r.count }), true);
    } catch (e) {
      toast(t('fit_eleFail') + (e.message || e), false);
    } finally {
      _eleBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = btnTxt; }
    }
  }
  function runManualEle(mode, params) {
    const f = getSelectedFile();
    if (!f) return false;
    try {
      const r = FIT.manualCalibrateElevation(f.bytes, params);
      if (!r.bytes) {
        toast(t(params && params.mode === 'offset' ? 'fit_eleNoOffsetPts' : 'fit_eleManualNone'), false);
        return false;
      }
      const stem = baseName(f.name);
      const outName = (stem.endsWith('-ele') ? stem : stem + '-ele') + '.fit';
      if (mode === 'list') {
        const a = pushDerived(outName, r.bytes);
        if (!a) { toast(t('fit_parseFail'), false); return false; }
        selectedFid = a.id;
        clearUndo();
        renderList(); renderPanel();
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
        if (st && st.fullscreen) TrackMap.rerenderFullscreen(st, { fit: false });
      } else {
        download(new Blob([r.bytes], { type: 'application/octet-stream' }), outName);
        renderMap([r.bytes]);
        const previewFile = { id: f.id, name: outName, bytes: r.bytes, sum: FIT.summarize(r.bytes) };
        renderProfile(previewFile);
        const st = typeof TrackMap !== 'undefined' ? TrackMap.state('fitMap') : null;
        if (st && st.fullscreen) mountFsProfileFloat(st, st.map, previewFile);
      }
      toast(t('fit_eleManualDone', { n: r.count }), true);
      return true;
    } catch (e) {
      toast(t('fit_fail') + ' ' + (e.message || e), false);
      return false;
    }
  }
  function openManualEle() {
    const f = getSelectedFile();
    if (!f || _eleBusy) return;
    if (typeof openManualEleModal !== 'function') return;
    let info;
    try { info = FIT.elevationInfo(f.bytes, 500); }
    catch (e) { toast(t('fit_parseFail') + ': ' + (e.message || e), false); return; }
    if (!info || !info.points) { toast(t('fit_noPoints'), false); return; }

    let cropRange = null;
    if (cropMode && crop && crop.fid === f.id) {
      cropRange = FIT.kmRangeForTsIndices(f.bytes, crop.i0, crop.i1);
    } else if (cropDraft.has(f.id)) {
      const d = cropDraft.get(f.id);
      if (d) cropRange = FIT.kmRangeForTsIndices(f.bytes, d.i0, d.i1);
    }
    const profRange = (lastProfileRange && lastProfileRange.fid === f.id)
      ? { startKm: lastProfileRange.startKm, endKm: lastProfileRange.endKm }
      : null;
    const initialRange = (cropMode && crop && crop.fid === f.id && cropRange) ? cropRange : profRange;
    const gainTxt = info.hasEle ? (' · ↑' + Math.round(info.gain) + 'm') : '';

    openManualEleModal({
      subtitle: f.name + ' · ' + info.totalKm.toFixed(2) + ' km' + gainTxt,
      totalKm: info.totalKm,
      samples: info.samples,
      initialRange,
      cropRange,
      profRange,
      getEdgeElevations: (s, e) => FIT.edgeElevations(f.bytes, s, e),
      applyLabel: t('fit_toList'),
      downloadLabel: t('fit_actionRun'),
      onApply: (params) => runManualEle('list', params),
      onDownload: (params) => runManualEle('', params),
    });
  }
  function runGcjFix(mode) {
    const f = getSelectedFile();
    if (!f) return;
    try {
      const r = FIT.fixGcj02(f.bytes);
      if (!r.bytes) { toast(t('fit_gcjNone'), true); return; }
      if (mode === 'list') {
        const a = pushDerived(baseName(f.name) + '-wgs84.fit', r.bytes);
        if (!a) { toast(t('fit_parseFail'), false); return; }
        selectedFid = a.id;
        clearUndo();
        renderList(); renderPanel();
      } else {
        download(new Blob([r.bytes], { type: 'application/octet-stream' }), baseName(f.name) + '-wgs84.fit');
        renderMap([r.bytes]);
      }
      toast(t('fit_gcjDone', { n: r.count }), true);
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }

  // ---- 传感器导入：从另一个 FIT（心率带/手机/骑行台）按 GPS 位置或时间对齐
  //      借心率/功率/踏频。目标文件已有值的点不覆盖。
  function runSensorImport(mode) {
    const f = getSelectedFile();
    if (!f) return;
    const srcSel = $('fitImportSrc');
    if (!srcSel || !srcSel.value) { toast(t('fit_impPickSrc'), false); return; }
    const src = fitFiles.find(x => x.id === Number(srcSel.value));
    if (!src || src.id === f.id) { toast(t('fit_impPickSrc'), false); return; }
    const sensors = [];
    if ($('fitImpHr').checked) sensors.push('hr');
    if ($('fitImpPw').checked) sensors.push('pw');
    if ($('fitImpCad').checked) sensors.push('cad');
    if (!sensors.length) { toast(t('fit_impPickSensor'), false); return; }
    try {
      const r = FIT.importSensors(f.bytes, src.bytes, { sensors });
      if (!r.bytes) { toast(t('fit_impNone'), true); return; }
      const methodTxt = r.method === 'gps'
        ? t('fit_impMethodGps', { n: r.matched, m: Math.round(r.avgM || 0), s: Math.abs(r.offset) })
        : t('fit_impMethodTime', { s: Math.abs(r.offset) });
      const detail = [t('fit_impHr') + ' ' + r.fields.hr, t('fit_impPw') + ' ' + r.fields.pw, t('fit_impCad') + ' ' + r.fields.cad].filter(x => !x.endsWith(' 0')).join(' · ');
      const applyIt = (bytes, name) => {
        const a = pushDerived(name, bytes);
        if (!a) { toast(t('fit_parseFail'), false); return; }
        selectedFid = a.id;
        clearUndo();
        renderList(); renderPanel();
      };
      if (mode === 'list') applyIt(r.bytes, baseName(f.name) + '-sens.fit');
      else download(new Blob([r.bytes], { type: 'application/octet-stream' }), baseName(f.name) + '-sens.fit');
      toast(t('fit_impDone', { n: r.count }) + ' — ' + methodTxt + (detail ? ' · ' + detail : ''), true);
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }
  // 源文件下拉：排除当前选中目标。目标切换/文件增删后刷新。
  function refreshImportSrc() {
    const sel = $('fitImportSrc');
    if (!sel) return;
    const sf = getSelectedFile();
    const prev = Number(sel.value) || 0;
    const cands = fitFiles.filter(x => !sf || x.id !== sf.id);
    sel.innerHTML = cands.length
      ? cands.map(x => `<option value="${x.id}"${x.id === prev ? ' selected' : ''}>${escapeHtml(x.name)}</option>`).join('')
      : '';
    // 通道可用性按当前源文件实际数据勾选/禁用（没有的通道勾了也导不进来）
    const cur = cands.find(x => x.id === (Number(sel.value) || 0));
    const has = cur && cur.sum ? cur.sum.has : null;
    const map = { fitImpHr: 'hr', fitImpPw: 'pw', fitImpCad: 'cadence' };
    for (const [id, k] of Object.entries(map)) {
      const cb = $(id);
      if (!cb) continue;
      if (has) cb.disabled = !has[k];
      else cb.disabled = false;
    }
  }

  function runSplit(mode) {
    const f = getSelectedFile();
    if (!f) return;
    const smode = $('fitSplitMode').value;
    const opt = smode === 'gap'
      ? { mode: 'gap', gapSeconds: Number($('fitSplitGap').value) || 300 }
      : { mode: 'count', chunkSize: Number($('fitSplitCount').value) || 1000 };
    try {
      const files = FIT.split(f.bytes, opt);
      if (mode === 'list') {
        const snap = captureUndoState();
        const added = [];
        files.forEach((b, i) => { const a = pushDerived(baseName(f.name) + `-part${i + 1}.fit`, b); if (a) added.push(a); });
        if (!added.length) { toast(t('fit_parseFail'), false); return; }
        pushUndoSnap(snap);
        selectedFid = added[added.length - 1].id;
        renderList(); renderPanel(); renderFsSide(); syncUndoBtn();
        toast(t('fit_splitInList', { n: added.length }), true);
        return;
      }
      files.forEach((b, i) => {
        setTimeout(() => download(new Blob([b], { type: 'application/octet-stream' }),
          baseName(f.name) + `-part${i + 1}.fit`), i * 250);
      });
      renderMap(files);   // 拆分产物在地图上多色渲染
      toast(t('fit_doneSplit', { n: files.length }), true);
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }

  // 合并产物。mode='dl' 下载；mode='list' 作为一个新文件并入列表（可被选中上传/再处理）。
  function runCombine(mode) {
    if (fitFiles.length < 2) { toast(t('fit_needMulti'), false); return; }
    try {
      const r = FIT.combine(fitFiles.map(f => f.bytes));
      // 去重提示：同一活动被导出/合并多份时，明确告知已去掉重复采样点
      const dupNote = (r.skippedDup || r.deduped)
        ? t('fit_combineDedup', { d: r.skippedDup || 0, p: r.deduped || 0 }) : '';
      if (mode === 'list') {
        const added = pushDerived('combined.fit', r.bytes);
        if (!added) { toast(t('fit_parseFail'), false); return; }
        selectedFid = added.id;
        clearUndo();
        renderList(); renderPanel();
        toast(t('fit_combineInList', { name: added.name }) + dupNote, true);
      } else {
        download(new Blob([r.bytes], { type: 'application/octet-stream' }), 'combined.fit');
        renderMap([r.bytes]);   // 合并产物在地图上渲染
        toast(t('fit_doneCombine', { n: r.count }) + dupNote, true);
      }
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }

  // 轨迹小地图：多文件多色；拆分/合并/删除后的产物同样可渲染
  // 裁剪模式（cropMode=true）：单文件轨迹 + 可拖 S/E 端点，实时预览保留区间
  let cropMode = false;
  let splitMode = false;   // 在裁剪会话基础上叠加拆切点编辑（S/E 裁首尾 + C 切点）
  let _cutSeq = 0;         // 切点 id 计数（仅 UI 标记用）
  let cropHandles = null;   // { s: marker, e: marker } Leaflet 可拖端点
  const MAP_PALETTE = ['#fc4c02', '#00b3a4', '#3b82f6', '#a855f7', '#f59e0b', '#ec4899', '#10b981', '#6366f1'];
  // 单文件内存在大断点(≥60s)时拆成同色多段折线，避免地图跨断点拉出一条直线假轨迹
  function splitTrackByGap(pts, gapSec = 60) {
    if (!pts || pts.length < 2) return pts && pts.length ? [pts] : [];
    const out = [];
    let cur = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prevTs = pts[i - 1].ts, curTs = pts[i].ts;
      if (prevTs != null && curTs != null && curTs - prevTs >= gapSec) {
        out.push(cur);
        cur = [];
      }
      cur.push(pts[i]);
    }
    if (cur.length) out.push(cur);
    return out;
  }
  function buildMapTracks(bytesList) {
    const tracks = [];
    let ci = 0;
    for (const b of bytesList) {
      let pts; try { pts = FIT.trackPoints(b); } catch (e) { pts = []; }
      if (!pts.length) continue;
      const color = MAP_PALETTE[ci % MAP_PALETTE.length];
      ci++;
      for (const seg of splitTrackByGap(pts)) tracks.push({ latlngs: seg, color });
    }
    return tracks;
  }

  function renderMap(bytesList, fit) {
    const wrap = $('fitMapWrap');
    if (!wrap) return;
    if (!fitFiles.length && !bytesList) {
      wrap.style.display = 'none';
      if (typeof TrackMap !== 'undefined') TrackMap.clear('fitMap');
      syncCropBtn();
      return;
    }
    if (cropMode) { renderCropMap(fit); syncCropBtn(); return; }   // 非裁剪产物变化时也走裁剪渲染
    syncCropBtn();
    const src = bytesList || fitFiles.map(f => f.bytes);
    const tracks = buildMapTracks(src);
    if (!tracks.length || typeof TrackMap === 'undefined' || !TrackMap.available()) {
      wrap.style.display = 'none';
      if (typeof TrackMap !== 'undefined') TrackMap.clear('fitMap');
      return;
    }
    wrap.style.display = '';
    TrackMap.show('fitMap', tracks, fit === undefined ? undefined : { fit });
    const st = TrackMap.state('fitMap');
    if (st) registerFs(st);   // 地图实例此刻才存在 → 注册全屏回调
  }

  // ---- 海拔剖面（内嵌卡片 + 全屏右下玻璃浮窗，与 GPX 同款交互）----
  // 数据：选中文件轨迹抽稀 ~400 桶；hover 联动内嵌/全屏地图指示圆点。
  // 头部按钮：校准海拔（DEM 补全）与 GCJ-02 → WGS-84 校正。
  function eleProfileData(f) {
    let pts; try { pts = FIT.trackPoints(f.bytes); } catch (e) { return null; }
    if (!pts || pts.length < 2) return null;
    let d = 0; const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      const gap = pts[i].ts != null && pts[i - 1].ts != null && pts[i].ts - pts[i - 1].ts >= 60;
      if (!gap) d += TrackMapDist(pts[i - 1], pts[i]);
      cum.push(d);
    }
    const totalKm = d / 1000;
    const hasEle = pts.some(p => p.ele != null);
    const NB = 400, step = Math.max(1, Math.floor(pts.length / NB));
    const prof = [];
    let lastEle = null;
    for (let i = 0; i < pts.length; i += step) {
      if (pts[i].ele != null) lastEle = pts[i].ele;
      prof.push({
        distKm: cum[i] / 1000, ele: lastEle, _lat: pts[i].lat, _lon: pts[i].lon,
        hr: pts[i].hr, cad: pts[i].cad, pw: pts[i].pw, spd: pts[i].spd,
        temp: pts[i].temp, surface: pts[i].surface, ts: pts[i].ts,
      });
    }
    const lastPt = pts[pts.length - 1];
    if (lastPt.ele != null) lastEle = lastPt.ele;
    prof.push({
      distKm: totalKm, ele: lastEle, _lat: lastPt.lat, _lon: lastPt.lon,
      hr: lastPt.hr, cad: lastPt.cad, pw: lastPt.pw, spd: lastPt.spd,
      temp: lastPt.temp, surface: lastPt.surface, ts: lastPt.ts,
    });
    // 爬升/下降：优先尊重官方码表气压计真实统计（如 3166m），否则按 1m 阈值累积法实算（与 gpx.js 对齐）
    let gain = f && f.sum ? f.sum.elevGain : null;
    let loss = f && f.sum ? f.sum.elevLoss : null;
    if (gain == null || loss == null) {
      gain = 0; loss = 0; let pending = 0, prev = null, prevTs = null;
      for (const p of pts) {
        if (p.ele == null) continue;
        if (prev != null && p.ts != null && prevTs != null && p.ts - prevTs > 60) {
          pending = 0; prev = p.ele; prevTs = p.ts; continue;
        }
        if (prev != null) {
          pending += p.ele - prev;
          if (pending >= 1) { gain += pending; pending = 0; }
          else if (pending <= -1) { loss += -pending; pending = 0; }
        }
        prev = p.ele;
        if (p.ts != null) prevTs = p.ts;
      }
      gain = Math.round(gain); loss = Math.round(loss);
    }
    // 坡度（%）：相邻采样点的海拔差 / 水平距离；跨大断点或距离过近的点跳过
    for (let i = 0; i < prof.length; i++) {
      const a = prof[i], b = prof[i + 1];
      if (!a || !b || a.ele == null || b.ele == null) { if (a) a.grade = null; continue; }
      if (a.ts != null && b.ts != null && b.ts - a.ts >= 60) { a.grade = null; continue; }
      const dm = (b.distKm - a.distKm) * 1000;
      a.grade = dm > 8 ? ((b.ele - a.ele) / dm) * 100 : null;
    }
    // 各通道可用性（菜单里只列文件真有的通道）
    const avail = {};
    for (const k of ['grade', 'surface', 'spd', 'hr', 'cad', 'temp', 'pw']) {
      avail[k] = prof.some(p => p[k] != null);
    }
    return { prof, totalKm, hasEle, gain, loss, avail, fid: f ? f.id : 0 };
  }
  let lastProfileRange = null;
  // 复合剖面：海拔为底图，其他通道按各自量程叠加（右侧图例标注）。
  // 通道定义参照 gpx.studio 的剖面设置：坡度/路面/时速/心率/踏频/温度/功率
  // dropZero：0 表示「该时刻无数据」（停表/未记录），统计时剔除
  // dropBelow：低于此值视为静止（原始单位），用于排除停车时段
  // 坡度 0%（平路）与温度 0°C 是真实值，两者都不剔除
  const PROFILE_CHANNELS = [
    { key: 'grade',   color: '#f59e0b', unit: '%',    label: 'fit_chGrade' },
    { key: 'surface', color: '#8b5cf6', unit: '',     label: 'fit_chSurface' },
    { key: 'spd',     color: '#3b82f6', unit: 'km/h', label: 'fit_chSpeed', scale: 3.6, dropBelow: 0.5 },
    { key: 'hr',      color: '#ec4899', unit: 'bpm',  label: 'fit_chHr', dropZero: true },
    { key: 'cad',     color: '#10b981', unit: 'rpm',  label: 'fit_chCad', dropZero: true },
    { key: 'temp',    color: '#06b6d4', unit: 'C',    label: 'fit_chTemp' },
    { key: 'pw',      color: '#ef4444', unit: 'W',    label: 'fit_chPw', dropZero: true },
  ];
  const PROFILE_KEY = 'sp-fit-profile-channels';
  function loadProfileChannels() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (e) { /* 忽略非法值 */ }
    return [];
  }
  function saveProfileChannels(keys) {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(keys)); } catch (e) { /* 隐私模式忽略 */ }
  }
  // 路面类型（FIT record field 85 enum）→ i18n key
  const SURFACE_NAMES = ['fit_surfaceRoad', 'fit_surfaceGravel', 'fit_surfaceDirt', 'fit_surfaceGrass', 'fit_surfaceSand', 'fit_surfaceSnow', 'fit_surfaceIce', 'fit_surfaceRock', 'fit_surfaceWood', 'fit_surfaceOther'];
  // 路面类型配色
  function surfaceColor(v) {
    const map = ['#9ca3af', '#a16207', '#92400e', '#4d7c0f', '#d97706', '#e0f2fe', '#bae6fd', '#78716c', '#b45309', '#9ca3af'];
    return map[v] || '#9ca3af';
  }

  function drawEleProfile(container, pd, linkedMap, customChannels) {
    if (!container || !pd || !pd.prof.length) return;
    const prof = pd.prof;
    const C = chartColors();
    const rawActive = customChannels !== undefined ? customChannels : loadProfileChannels();
    const active = rawActive.filter(k => (pd.avail || {})[k]);
    const chans = PROFILE_CHANNELS.filter(c => active.indexOf(c.key) >= 0);
    const numChans = chans.filter(c => c.key !== 'surface');
    const hasSurf = chans.some(c => c.key === 'surface');
    const isFs = !!container.closest('.tm-float');
    const w = Math.max(280, container.clientWidth || (isFs ? 380 : 560));
    // 分层布局：海拔占主区，全屏浮窗下剖面更低更紧凑（基础高 70px vs 内嵌 108px），释放地图视野
    const baseH = isFs ? 70 : 108;
    const LANE = isFs ? 22 : 30;                       // 单条曲线带高度
    const surfH = hasSurf ? (isFs ? 10 : 12) : 0;      // 路面色带高度
    const laneH = numChans.length * LANE;
    const padL = isFs ? 36 : 48;
    const padR = isFs ? 34 : 44;
    const padT = isFs ? 4 : 8;
    const padB = isFs ? 12 : 16;
    const h = baseH + laneH + surfH;                   // 主区 + 各曲线带 + 路面带
    const iw = w - padL - padR;
    const elevH = h - padT - padB - laneH - surfH;     // 海拔主区高度
    const es = prof.filter(p => p.ele != null).map(p => p.ele);
    let eMin = es.length ? Math.min.apply(null, es) : 0, eMax = es.length ? Math.max.apply(null, es) : 0;
    if (eMax - eMin < 10) { const mid = (eMax + eMin) / 2; eMin = mid - 5; eMax = mid + 5; }
    const X = i => padL + iw * i / (prof.length - 1);
    const Y = e => padT + elevH - (e - eMin) / (eMax - eMin) * elevH;
    // 像素级采样：每 2px 取一点，线条平滑不锯齿
    const pxStep = Math.max(1, Math.floor(prof.length / Math.max(20, Math.floor(iw / 2))));
    const samp = [];
    for (let i = 0; i < prof.length; i += pxStep) samp.push(i);
    if (samp[samp.length - 1] !== prof.length - 1) samp.push(prof.length - 1);

    let svg = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" style="display:block;width:100%">';
    // 海拔主区（面积 + 线）
    const eline = samp.map(i => X(i).toFixed(1) + ',' + Y(prof[i].ele).toFixed(1)).join(' ');
    const earea = `M${X(samp[0]).toFixed(1)},${(padT + elevH).toFixed(1)} L${eline.split(' ').join(' L')} L${X(prof.length - 1).toFixed(1)},${(padT + elevH).toFixed(1)} Z`;
    svg += '<path d="' + earea + '" fill="' + C.viz + '" opacity="0.16"/>'
      + '<polyline points="' + eline + '" fill="none" stroke="' + C.viz + '" stroke-width="1.8" stroke-linejoin="round"/>'
      + '<text x="' + (padL - 4) + '" y="' + (padT + 8) + '" text-anchor="end" font-size="9" fill="' + C.muted + '">' + Math.round(eMax) + 'm</text>'
      + '<text x="' + (padL - 4) + '" y="' + (padT + elevH) + '" text-anchor="end" font-size="9" fill="' + C.muted + '">' + Math.round(eMin) + 'm</text>';
    // 各曲线独立横带
    const chanInfo = [];
    numChans.forEach((c, li) => {
      // 统计口径：踏频/功率/心率的 0 是「无数据」，时速 ≤0.5m/s 是停车时段，
      // 一律不计入均值与极值（否则均值被拉低、最小值恒为 0）。
      // 坡度 0%（平路）和温度 0°C 是真实值，两者都保留。
      const usable = v => {
        if (v == null) return false;
        if (c.dropZero && v === 0) return false;
        if (c.dropBelow != null && v <= c.dropBelow) return false;
        return true;
      };
      const vals = prof.map(p => p[c.key]).filter(usable);
      if (!vals.length) return;
      const s = c.scale || 1;
      const vmin = Math.min.apply(null, vals), vmax = Math.max.apply(null, vals);
      const span = (vmax - vmin) || 1;
      const top = padT + elevH + 4 + li * LANE;         // 本带顶部
      const bot = top + LANE - 6;                       // 本带底部
      const bh = bot - top;
      const Yc = v => bot - ((v * s - vmin * s) / (span * s)) * bh;
      const pts = [];
      samp.forEach(i => { const p = prof[i]; if (p[c.key] != null) pts.push(X(i).toFixed(1) + ',' + Yc(p[c.key]).toFixed(1)); });
      if (pts.length < 2) return;
      // 平均值：只统计有值的采样点（null 不计入）
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const fmt = v => (Math.abs(v) >= 100 ? Math.round(v) : (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)));
      svg += '<rect x="' + padL + '" y="' + top + '" width="' + iw + '" height="' + bh + '" rx="2" fill="' + c.color + '" opacity="0.07"/>'
        + '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + c.color + '" stroke-width="1.2" stroke-linejoin="round" opacity="0.9"/>'
        + '<text x="' + (padL - 4) + '" y="' + (top + 9) + '" text-anchor="end" font-size="8.5" fill="' + C.muted + '">' + escapeHtml(t(c.label)) + '</text>'
        + '<text x="' + (padL - 4) + '" y="' + (top + 18) + '" text-anchor="end" font-size="8" fill="' + c.color + '" opacity="0.85">'
        + 'ø ' + fmt(avg * s) + (c.unit ? ' ' + c.unit : '') + '</text>'
        + '<text x="' + (w - padR + 4) + '" y="' + (top + 9) + '" font-size="8.5" fill="' + c.color + '">'
        + Math.round(vmin * s) + (vmin === vmax ? '' : '~' + Math.round(vmax * s)) + '</text>';
      chanInfo.push({ c: c, vmin: vmin, vmax: vmax, avg: avg });
    });
    // 路面色带（分类数据 → 底部色块）
    if (hasSurf) {
      const yTop = padT + elevH + 4 + laneH;
      const yBot = yTop + surfH - 3;
      svg += '<rect x="' + padL + '" y="' + yTop + '" width="' + iw + '" height="' + (yBot - yTop) + '" fill="' + C.border + '" rx="2"/>'
        + '<text x="' + (padL - 4) + '" y="' + (yTop + 8) + '" text-anchor="end" font-size="8.5" fill="' + C.muted + '">' + escapeHtml(t('fit_chSurface')) + '</text>';
      let runStart = -1, runVal = null;
      for (let i = 0; i <= prof.length; i++) {
        const v = i < prof.length ? prof[i].surface : undefined;
        const cur = v == null ? runVal : v;
        if (cur !== runVal) {
          if (runStart >= 0 && runVal != null) {
            const x1 = X(runStart), x2 = X(Math.max(runStart, i - 1));
            svg += '<rect x="' + x1.toFixed(1) + '" y="' + yTop + '" width="' + Math.max(1, x2 - x1).toFixed(1) + '" height="' + (yBot - yTop) + '" fill="' + surfaceColor(runVal) + '"/>';
          }
          runStart = i; runVal = cur;
        }
      }
    }
    svg += '<rect class="pc-sel" x="0" y="' + padT + '" width="0" height="' + elevH + '" fill="' + C.brand + '" opacity="0"/>'
      + '<line class="pc-cursor" x1="0" y1="' + padT + '" x2="0" y2="' + (padT + elevH) + '" stroke="' + C.brand + '" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>'
      + '<circle class="pc-dot" r="4" fill="' + C.brand + '" stroke="#fff" stroke-width="1.5" opacity="0"/>'
      + '<text x="' + padL + '" y="' + (h - 4) + '" font-size="9" fill="' + C.muted + '">0 km</text>'
      + '<text x="' + (w - padR) + '" y="' + (h - 4) + '" text-anchor="end" font-size="9" fill="' + C.muted + '">' + pd.totalKm.toFixed(1) + ' km</text>'
      + '</svg><div class="prof-tip" style="opacity:0"></div>';
    // 图例（通道名 + 平均值 + 数值范围）
    if (chanInfo.length) {
      const items = chanInfo.map(ci => {
        const sc = ci.c.scale || 1;
        const lo = Math.round(ci.vmin * sc), hi = Math.round(ci.vmax * sc);
        const av = Math.abs(ci.avg * sc) >= 10 ? Math.round(ci.avg * sc) : (ci.avg * sc).toFixed(1);
        return '<span class="pl-legend"><i style="background:' + ci.c.color + '"></i>' + escapeHtml(t(ci.c.label))
          + '<em>ø' + av + (ci.c.unit ? ' ' + ci.c.unit : '') + ' · ' + lo + (lo === hi ? '' : '~' + hi) + '</em></span>';
      });
      svg += '<div class="pl-legends">' + items.join('') + '</div>';
    }
    container.innerHTML = svg;
    const svgEl = container.querySelector('svg'), cursor = container.querySelector('.pc-cursor'),
      dot = container.querySelector('.pc-dot'), tip = container.querySelector('.prof-tip'),
      selRect = container.querySelector('.pc-sel');
    let mapDot = null;
    let dragStart = null, dragMoved = false;
    const pxInfo = (clientX) => {
      const rect = svgEl.getBoundingClientRect();
      const px = (clientX - rect.left) * (w / rect.width);
      const frac = Math.max(0, Math.min(1, (px - padL) / iw));
      const idx = Math.round(frac * (prof.length - 1));
      return { frac, idx, px: Math.max(padL, Math.min(padL + iw, px)), km: prof[idx].distKm };
    };
    svgEl.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      dragStart = pxInfo(ev.clientX);
      dragMoved = false;
    });
    svgEl.addEventListener('mousemove', (ev) => {
      const rect = svgEl.getBoundingClientRect();
      const px = (ev.clientX - rect.left) * (w / rect.width);
      const frac = Math.max(0, Math.min(1, (px - padL) / iw));
      const i = Math.round(frac * (prof.length - 1));
      const p = prof[i];
      const cx = X(i), cy = Y(p.ele);
      cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('opacity', '1');
      dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.setAttribute('opacity', '1');
      if (dragStart) {
        const cur = pxInfo(ev.clientX);
        if (Math.abs(cur.px - dragStart.px) >= 4) dragMoved = true;
        if (dragMoved && selRect) {
          const x1 = Math.min(dragStart.px, cur.px), x2 = Math.max(dragStart.px, cur.px);
          const k1 = Math.min(dragStart.km, cur.km), k2 = Math.max(dragStart.km, cur.km);
          selRect.setAttribute('x', x1.toFixed(1));
          selRect.setAttribute('width', Math.max(1, x2 - x1).toFixed(1));
          selRect.setAttribute('opacity', '0.18');
          tip.textContent = k1.toFixed(2) + ' ~ ' + k2.toFixed(2) + ' km';
        }
      }
      if (!dragMoved) {
        // 提示：里程 + 海拔 + 所有可见通道的当前值
        const bits = [p.distKm.toFixed(1) + ' km'];
        if (p.ele != null) bits.push(Math.round(p.ele) + ' m');
        chans.forEach(c => {
          if (c.key === 'surface') { if (p.surface != null) bits.push(t('fit_chSurface') + ' ' + t(SURFACE_NAMES[p.surface] || 'fit_surfaceOther')); return; }
          if (p[c.key] != null) {
            const v = (c.scale ? p[c.key] * c.scale : p[c.key]);
            bits.push(t(c.label) + ' ' + (Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(1)) + (c.unit ? ' ' + c.unit : ''));
          }
        });
        tip.textContent = bits.join(' · ');
      }
      tip.style.opacity = '1';
      tip.style.left = (cx / w * 100) + '%';
      tip.style.top = (Math.min(cy, padT + elevH) / h * 100) + '%';
      if (linkedMap && p._lat != null) {
        if (!mapDot) mapDot = L.circleMarker([p._lat, p._lon], { radius: 6, color: '#fc4c02', weight: 2, fillColor: '#fff', fillOpacity: 0.9 }).addTo(linkedMap);
        else mapDot.setLatLng([p._lat, p._lon]);
      }
    });
    svgEl.addEventListener('mouseup', (ev) => {
      if (!dragStart) return;
      if (dragMoved && pd.fid) {
        const cur = pxInfo(ev.clientX);
        lastProfileRange = { fid: pd.fid, startKm: Math.min(dragStart.km, cur.km), endKm: Math.max(dragStart.km, cur.km) };
      }
      dragStart = null; dragMoved = false;
    });
    svgEl.addEventListener('mouseleave', () => {
      dragStart = null; dragMoved = false;
      cursor.setAttribute('opacity', '0'); dot.setAttribute('opacity', '0'); tip.style.opacity = '0';
      if (mapDot) { mapDot.remove(); mapDot = null; }
    });
  }
  function surfaceColor(v) {
    const map = ['#9ca3af', '#a16207', '#92400e', '#4d7c0f', '#d97706', '#e0f2fe', '#bae6fd', '#78716c', '#b45309', '#9ca3af'];
    return map[v] || '#9ca3af';
  }

  function renderProfile(fileOverride) {
    const card = $('fitEleCard');
    if (!card) return;
    const sf = fileOverride || getSelectedFile();
    if (!sf) { card.style.display = 'none'; return; }
    card.style.display = '';
    const body = $('fitEleProfile');
    const stats = $('fitEleStats');
    const pd = eleProfileData(sf);
    if (!pd) { body.innerHTML = ''; if (stats) stats.textContent = '-'; return; }
    // 无海拔时曲线菜单无意义（剖面以海拔为底图）→ 隐藏按钮
    const mbtn = $('fitProfileMenuBtn');
    if (mbtn) mbtn.style.display = pd.hasEle ? '' : 'none';
    const es = pd.prof.filter(p => p.ele != null).map(p => p.ele);
    const eMin = es.length ? Math.round(Math.min(...es)) : null, eMax = es.length ? Math.round(Math.max(...es)) : null;
    if (stats) {
      if (!pd.hasEle) stats.textContent = t('fit_eleNoData');
      else if (eMax === 0) stats.textContent = t('fit_eleZeroHint');
      else stats.textContent = '↑' + Math.round(pd.gain) + 'm · ↓' + Math.round(pd.loss) + 'm · ' + eMin + '~' + eMax + 'm';
    }
    if (!pd.hasEle) { body.innerHTML = ''; return; }
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    const linked = st && !st.fullscreen ? st.map : null;
    drawEleProfile(body, pd, linked);
  }
  // 剖面头部的动作菜单：「校准海拔」「转 WGS-84」各带「执行并下载 / 应用到列表」
  // 按钮带 ▾ 下拉菜单，点击对应按钮展开各自的菜单项。
  const FIT_ACTIONS = {
    ele: { run: () => runEleCalib(''), list: () => runEleCalib('list'),
           recalib: () => runEleRecalib(''), recalibList: () => runEleRecalib('list'),
           manual: () => openManualEle() },
    gcj: { run: () => runGcjFix(''), list: () => runGcjFix('list') },
  };
  function actionMenuHtml(kind) {
    const a = FIT_ACTIONS[kind];
    if (!a) return '';
    let html = '<div class="pl-menu-item" data-act="run">' + escapeHtml(t('fit_actionRun')) + '</div>'
      + '<div class="pl-menu-item" data-act="list">' + escapeHtml(t('fit_toList')) + '</div>';
    if (kind === 'ele') {
      html += '<div class="pl-menu-item" data-act="recalib">' + escapeHtml(t('fit_eleRecalib')) + '</div>'
        + '<div class="pl-menu-item" data-act="recalibList">' + escapeHtml(t('fit_eleRecalib') + ' · ' + t('fit_toList')) + '</div>'
        + '<div class="pl-menu-item" data-act="manual">' + escapeHtml(t('fit_eleManual')) + '</div>';
    }
    return html;
  }
  function toggleActionMenu(ev, kind) {
    if (ev) ev.stopPropagation();
    const btn = ev && ev.target && ev.target.closest ? ev.target.closest('button') : null;
    const wrap = btn ? btn.closest('.pl-menu-wrap') : null;
    const menu = wrap ? wrap.querySelector('.pl-menu') : null;
    if (!menu) return;
    const open = menu.style.display === 'none';
    closeProfileMenu();
    if (open) {
      menu.innerHTML = actionMenuHtml(kind);
      menu.dataset.kind = kind;
      menu.style.display = '';
    }
  }
  function onActionMenuClick(ev) {
    const item = ev.target && ev.target.closest ? ev.target.closest('.pl-menu-item') : null;
    if (!item) return;
    const menu = item.closest('.pl-menu');
    const kind = menu && menu.dataset.kind;
    const a = FIT_ACTIONS[kind];
    closeProfileMenu();
    if (!a) return;
    const act = item.dataset.act;
    if (typeof a[act] === 'function') a[act]();
    else if (act === 'list') a.list();
    else a.run();
  }

  // ---- 剖面曲线选择菜单（参照 gpx.studio 的「海拔剖面图设置」）----
  // 内嵌卡持久化到 localStorage；全屏浮窗独立控制，默认仅海拔，勾选临时生效（退出全屏重置）
  let fsProfileChannels = []; // 全屏浮窗临时独立控制，默认空（仅显示海拔）

  function profileMenuHtml(pd, customChannels) {
    const avail = (pd && pd.avail) || {};
    const active = customChannels !== undefined ? customChannels : loadProfileChannels();
    return PROFILE_CHANNELS.map(c => {
      const on = active.indexOf(c.key) >= 0;
      const ok = !!avail[c.key];
      return '<label class="pl-menu-item' + (ok ? '' : ' off') + '">'
        + '<input type="checkbox" data-k="' + c.key + '"' + (on ? ' checked' : '') + (ok ? '' : ' disabled') + '>'
        + '<span class="pl-dot" style="background:' + c.color + '"></span>'
        + escapeHtml(t(c.label)) + '</label>';
    }).join('');
  }
  function toggleProfileMenu(ev) {
    if (ev) ev.stopPropagation();
    const btn = ev && ev.target && ev.target.closest ? ev.target.closest('button') : null;
    const wrap = btn ? btn.closest('.pl-menu-wrap') : null;
    const menu = wrap ? wrap.querySelector('.pl-menu') : $('fitProfileMenu');
    if (!menu) return;
    const isFs = !!(btn && btn.closest('.tm-float-ele'));
    const open = menu.style.display === 'none';
    closeProfileMenu();
    if (open) {
      const sf = getSelectedFile();
      const pd = sf ? eleProfileData(sf) : null;
      menu.innerHTML = profileMenuHtml(pd, isFs ? fsProfileChannels : undefined);
      menu.style.display = '';
    }
  }
  function closeProfileMenu() {
    document.querySelectorAll('.pl-menu').forEach(m => { m.style.display = 'none'; });
  }
  function renderProfileMenu() {
    const menu = $('fitProfileMenu');
    if (!menu || menu.style.display === 'none') return;
    const sf = getSelectedFile();
    menu.innerHTML = profileMenuHtml(sf ? eleProfileData(sf) : null);
  }
  function onProfileMenuChange(ev) {
    const inp = ev.target;
    if (!inp || inp.type !== 'checkbox') return;
    const k = inp.dataset.k;
    if (!k) return;
    const isFs = !!inp.closest('.tm-float-ele');
    if (isFs) {
      // 全屏浮窗：仅在内存中临时记录，不写入 localStorage，退出全屏时自动重置
      const set = new Set(fsProfileChannels);
      if (inp.checked) set.add(k); else set.delete(k);
      fsProfileChannels = [...set];
      const fl = inp.closest('.tm-float-ele');
      if (fl) {
        const sf = getSelectedFile();
        const pd = sf ? eleProfileData(sf) : null;
        const body = fl.querySelector('.fit-ele-body');
        const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
        if (body && pd && pd.hasEle) drawEleProfile(body, pd, st?.map, fsProfileChannels);
        const menu = fl.querySelector('.pl-menu');
        if (menu && menu.style.display !== 'none') menu.innerHTML = profileMenuHtml(pd, fsProfileChannels);
        // 每勾一个通道浮窗高度 +LANE——高度变了必须重排文件列表，否则又盖回去
        layoutFsFloats();
      }
    } else {
      // 内嵌普通视图：存入 localStorage 跨会话记住用户偏好
      const set = new Set(loadProfileChannels());
      if (inp.checked) set.add(k); else set.delete(k);
      saveProfileChannels([...set]);
      renderProfile();      // 立即重绘内嵌剖面
      renderProfileMenu();  // 同步内嵌菜单
    }
  }
  // 全屏双浮窗布局：海拔剖面浮窗贴底，文件列表浮窗上移到其上方。
  // 两者都锚定右下角（right:12px;bottom:14px），多文件裁剪时海拔浮窗会盖住
  // 文件列表的下半部分——按海拔浮窗实际高度把列表顶上去，并压缩其 max-height。
  function layoutFsFloats() {
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    const host = st && st.fullscreen ? st.fsMapEl : null;
    const files = host && host.querySelector('.tm-files');
    if (!files) return;
    const ele = host.querySelector('.tm-float-ele');
    if (ele && ele.offsetHeight) {
      // 底距读 CSS 实际值（.tm-float 定义 bottom:14px），别和样式表脱钩
      const cssBottom = parseFloat(getComputedStyle(ele).bottom) || 14;
      const lift = Math.round(ele.offsetHeight + cssBottom + 8);
      files.style.bottom = lift + 'px';
      files.style.maxHeight = 'calc(100% - ' + (lift + 8) + 'px)';
    } else {
      files.style.bottom = '';
      files.style.maxHeight = '';
    }
  }
  // 全屏态：剖面 + 校正按钮收进右下玻璃浮窗（GPX 同款 .tm-float-glass），hover 联动全屏地图
  function mountFsProfileFloat(st, map, fileOverride) {
    const host = st && st.fsMapEl; if (!host) return;
    let fl = host.querySelector('.tm-float-ele'); if (fl) fl.remove();
    const sf = fileOverride || getSelectedFile();
    if (!sf) { layoutFsFloats(); return; }   // 海拔浮窗卸载后文件列表回落贴底
    const pd = eleProfileData(sf);
    fl = document.createElement('div');
    fl.className = 'tm-float tm-float-glass tm-float-ele';
    // 关键：阻止 Leaflet 地图捕获浮窗内的点击/拖拽/滚轮，否则浮窗内所有按钮与下拉菜单无法响应
    if (typeof L !== 'undefined' && L.DomEvent) {
      L.DomEvent.disableClickPropagation(fl);
      L.DomEvent.disableScrollPropagation(fl);
    }
    const statText = pd && pd.gain != null ? ` · ↑${Math.round(pd.gain)}m · ↓${Math.round(pd.loss)}m` : '';
    fl.innerHTML = '<div class="tm-float-t">' + escapeHtml(t('fit_eleProfile')) + statText + '</div>'
      + '<div class="fit-ele-head">'
      + '<div class="pl-menu-wrap"><button type="button" class="btn btn-sm" onclick="FitUI.toggleProfileMenu(event)" data-i18n-title="fit_chMenu" title="' + escapeHtml(t('fit_chMenu')) + '">'
      + '<svg class="ic" aria-hidden="true"><use href="#i-chart"/></svg></button><div class="pl-menu" style="display:none"></div></div>'
      + '<div class="pl-menu-wrap"><button type="button" class="btn btn-sm" onclick="FitUI.toggleActionMenu(event,\'ele\')" data-i18n-title="fit_eleHint" title="' + escapeHtml(t('fit_eleHint')) + '">'
      + escapeHtml(t('fit_eleRun')) + ' ▾</button><div class="pl-menu" style="display:none"></div></div>'
      + '<div class="pl-menu-wrap"><button type="button" class="btn btn-sm" onclick="FitUI.toggleActionMenu(event,\'gcj\')" data-i18n-title="fit_gcjHint" title="' + escapeHtml(t('fit_gcjHint')) + '">'
      + escapeHtml(t('fit_gcjRun')) + ' ▾</button><div class="pl-menu" style="display:none"></div></div>'
      + '</div><div class="fit-ele-body"></div>';
    host.appendChild(fl);
    const body = fl.querySelector('.fit-ele-body');
    // 全屏浮窗默认仅显示海拔（fsProfileChannels 初始为空），用户手动勾选临时生效
    if (pd && pd.hasEle) drawEleProfile(body, pd, map, fsProfileChannels);
    else body.innerHTML = '<div class="tt" style="color:var(--text-3);font-size:11px">' + escapeHtml(t('fit_eleNoData')) + '</div>';

    // 内部事件代理：保证即使事件被 stopPropagation 也能在浮窗内部直接触发
    fl.addEventListener('click', (e) => {
      const item = e.target && e.target.closest ? e.target.closest('.pl-menu-item') : null;
      if (item) { onActionMenuClick(e); return; }
      if (e.target && e.target.closest && e.target.closest('.pl-menu-wrap')) return;
      closeProfileMenu();
    });
    fl.addEventListener('change', (e) => {
      if (e.target && e.target.type === 'checkbox') {
        onProfileMenuChange(e);
      }
    });
    layoutFsFloats();
  }

  // ---- 裁剪模式：地图拖端点调整起止（草稿层 + 全局应用）----
  // crop = { i0, i1, pts, fid, cuts? } 当前编辑会话；cropDraft: Map<fileId,{i0,i1}> 未应用草稿。
  // 草稿语义：拖动松手即写入；切文件/退出都保留（内存级，刷新页面即失）；
  // 「全部应用」把所有草稿落到列表字节（后续可直接合并）；「应用此文件」单发。
  // splitMode 在裁剪会话上叠加拆切点（cuts = 保留区间内的 record 下标数组）：
  // 点地图加切点、点切点删、拖切点移动，S/E 仍是裁首尾 —— 选切点 + 同时裁剪。
  let crop = null;
  const cropDraft = new Map();
  let lastCropFid = 0;
  const fileByFid = () => (crop ? fitFiles.find(f => f.id === crop.fid) : null);
  const cropCuts = () => (crop && crop.cuts ? crop.cuts.filter(c => c > crop.i0 && c < crop.i1).sort((a, b) => a - b) : []);
  function openSessionFor(f) {
    _dragUndoSnap = null;
    try {
      const pts = FIT.trackPointsIndexed(f.bytes);
      if (pts.length < 2) return false;
      const maxIdx = pts[pts.length - 1].idx;
      const d = cropDraft.get(f.id);
      crop = { i0: d ? Math.min(d.i0, maxIdx) : 0, i1: d ? Math.min(d.i1, maxIdx) : maxIdx, pts, fid: f.id, cuts: [] };
      return true;
    } catch (e) { return false; }
  }
  // 当前会话状态落草稿（全区间视为无草稿）
  function saveDraft() {
    if (!crop) return;
    const f = fileByFid(); if (!f) return;
    const full = crop.i0 === 0 && crop.i1 === crop.pts[crop.pts.length - 1].idx;
    if (full) cropDraft.delete(f.id); else cropDraft.set(f.id, { i0: crop.i0, i1: crop.i1 });
  }
  // 进入编辑态（crop=仅裁剪；split=裁剪+切点）。二者共用单文件会话 + S/E 端点。
  function openEditor(split) {
    if (!fitFiles.length) return;
    cropMode = true; splitMode = !!split;
    if (!crop || !fileByFid()) {
      // 优先当前卡片选中的文件，其次上次编辑的文件，最后第一个有 GPS 的文件
      let f = selectedFid ? fitFiles.find(x => x.id === selectedFid) : null;
      if (!f || !openSessionFor(f)) {
        f = lastCropFid ? fitFiles.find(x => x.id === lastCropFid) : null;
        if (!f || !openSessionFor(f)) {
          f = fitFiles.find(ff => { try { return FIT.trackPointsIndexed(ff.bytes).length >= 2; } catch (e) { return false; } });
          if (!f || !openSessionFor(f)) { cropMode = false; splitMode = false; toast(t('fit_fail') + ' — no GPS', false); return; }
        }
      }
    }
    if (crop && !Array.isArray(crop.cuts)) crop.cuts = [];
    if (cropDraft.size) toast(t('fit_cropDraftBack', { n: cropDraft.size }), true);
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    if (st) registerFs(st);
    lastCropFid = crop.fid;
    renderList();
    renderPanel();
    renderCropMap();
    renderCropBar();
  }
  function enterCrop() { openEditor(false); }
  function enterSplit() { openEditor(true); }
  // 切换编辑目标文件（卡片/全屏侧栏点击）：当前会话存入草稿；拆分模式保留切点为空
  function cropSelectFile(i) {
    if (!cropMode || !fitFiles[i]) return;
    if (crop && crop.fid === fitFiles[i].id) return;
    saveDraft();
    if (!openSessionFor(fitFiles[i])) { toast(t('fit_fail') + ' — no GPS', false); return; }
    lastCropFid = fitFiles[i].id;
    renderList();
    renderCropMap(false);   // 切换文件不重设缩放
    renderCropBar();
    renderFsSide();
    refreshUploadTarget();
  }
  // 全屏回调注册（须在地图实例存在后调用；首次建图或进全屏前自动注册）
  function registerFs(st) {
    if (!st || st._fsRegistered) return;
    st._fsRegistered = true;
    // 容器从不可见变可见（tab 切回）时 Leaflet 补画轨迹 → 此刻补注册全屏回调
    st.onShow = () => { try { registerFs(st); } catch (e) {} };
    st.onFullscreen = (on) => {
      cropHandles = null;
      if (on && cropMode) {
        const bar = document.getElementById('fitCropBar');
        const head = st.fsShell?.querySelector('.tm-fs-head');
        if (bar && head) { head.appendChild(bar); head.style.display = 'flex'; }
        renderCropMap(); renderCropBar();
        renderFsSide();
      } else if (!on) {
        fsProfileChannels = [];   // 退出全屏重置浮窗曲线选择，恢复默认仅显示海拔
        if (cropMode) {
          const bar = document.getElementById('fitCropBar');
          const head = st.fsShell && st.fsShell.querySelector('.tm-fs-head');
          if (head) head.style.display = 'none';
          if (bar) $('fitMapWrap')?.insertAdjacentElement('afterend', bar);
          renderCropMap();
          renderCropBar();
        } else {
          renderMap();
        }
        renderProfile();
      }
    };
    st.fsRenderer = (map, _el, _extra, opts) => {
      if (!cropMode || !crop) {
        const tracks = buildMapTracks(fitFiles.map(f => f.bytes));
        if (tracks.length) { st.fsLayers = TrackMap.drawOn(map, tracks, { fit: opts?.fit !== false }); }
        mountFsProfileFloat(st, map);
        return;
      }
      // 全屏裁剪/拆分：三色轨迹 + 可拖 S/E 端点；拆分模式叠加可拖切点。
      // 切换文件或重绘时保持用户当前缩放比例，不重新 fitBounds
      const shouldFit = (opts && opts.fit !== undefined) ? opts.fit : (!st.cropHandles || !st.cropHandles.length);
      st.fsLayers = TrackMap.drawOn(map, cropTracks(), { fit: shouldFit, noAutoSE: true, handles: cropHandlesOpts(), cuts: cropCutsOpts() });
      mountFsProfileFloat(st, map);
    };
    // 退出全屏拦截：有未应用草稿时给友好提示（全部应用 / 仅退出保留草稿 / 取消）
    st.confirmExit = (proceed) => {
      saveDraft();
      if (!cropMode || !cropDraft.size) { proceed(); return; }
      appConfirm3(t('fit_cropExitTitle'), t('fit_cropExitBody', { n: cropDraft.size }),
        t('fit_cropExitOk'), t('fit_cropExitKeep'), t('modal_cancel')).then((v) => {
          if (v === 'ok') { cropApplyAll(); proceed(); }
          else if (v === 'third') { proceed(); }
        });
    };
  }
  // 确保全屏回调已注册。地图实例只在容器可见时才创建（TrackMap.show 在容器
  // 零尺寸时提前返回），若用户在别的 tab 里加载 FIT 文件，此时 state() 为 null，
  // registerFs 不会被调用 → 全屏时缺剖面浮窗/退出全屏不重绘。
  // 因此切到 FIT 工具 tab 时必须补注册；容器刚可见时 Leaflet 建图是异步的，
  // 故连续重试几帧直到拿到实例。
  let _fsRetry = 0;
  function ensureFs() {
    if (typeof TrackMap === 'undefined') return;
    const st = TrackMap.state('fitMap');
    if (st) { registerFs(st); return; }
    if (_fsRetry++ > 10) return;
    setTimeout(ensureFs, 100);
  }
  // 全屏裁剪文件浮窗（地图右下；有海拔浮窗时由 layoutFsFloats 抬升到其上方）：
  // 列表 + 当前目标 + 待应用徽标，点击快速切换编辑对象。空态（非裁剪/退出）自动移除。
  function renderFsSide() {
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    const host = st && st.fullscreen ? st.fsMapEl : null;
    let fl = host && host.querySelector('.tm-files');
    if (!host || !cropMode || !fitFiles.length) {
      const any = document.querySelector('.tm-files');
      if (any) any.remove();
      return;
    }
    if (!fl) {
      fl = document.createElement('div');
      fl.className = 'tm-float tm-float-glass tm-files';
      host.appendChild(fl);
    }
    fl.innerHTML = fitFiles.map((f, i) => {
      const cur = crop && crop.fid === f.id;
      const d = cropDraft.get(f.id);
      const badge = cur ? '<span class="si-badge edit">' + escapeHtml(t('fit_cropCur')) + '</span>'
        : d ? '<span class="si-badge draft">' + escapeHtml(t('fit_cropDraft')) + '</span>' : '';
      const range = d ? ' · ' + escapeHtml(t('fit_cropRange', { a: d.i0 + 1, b: d.i1 + 1, n: f.sum.points })) : '';
      return '<button class="tm-side-item' + (cur ? ' cur' : '') + '" onclick="FitUI.cropSelectFile(' + i + ')">'
        + '<span class="si-main"><span class="si-name" title="' + escapeHtml(f.name) + '">' + escapeHtml(f.name) + '</span>'
        + '<span class="si-meta">' + f.sum.points + ' pt · ' + (f.sum.distanceKm != null ? f.sum.distanceKm.toFixed(1) + ' km' : '-') + range + '</span></span>'
        + badge + '</button>';
    }).join('');
    layoutFsFloats();   // 文件列表后挂/重渲染时同样按海拔浮窗高度重排
  }
  async function exitCrop() {
    // 退出裁剪也先拦截未应用草稿（与退出全屏同一提示）
    let appliedAll = false;
    if (cropMode) {
      saveDraft();
      if (cropDraft.size) {
        const v = await appConfirm3(t('fit_cropExitTitle'), t('fit_cropExitBody', { n: cropDraft.size }),
          t('fit_cropExitOk'), t('fit_cropExitKeep'), t('modal_cancel'));
        if (v === false) return;
        if (v === 'ok') { cropApplyAll(); appliedAll = true; }
      }
      lastCropFid = crop ? crop.fid : lastCropFid;
    }
    if (!appliedAll && splitMode && crop && crop.cuts && crop.cuts.length) {
      pushUndo();
    }
    _dragUndoSnap = null;
    cropMode = false;
    splitMode = false;
    cropHandles = null;
    if (crop) crop.cuts = [];
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    renderList();
    renderPanel();
    if (st && st.fullscreen && !cropMode) {
      TrackMap.rerenderFullscreen(st, { fit: false });
    }
    renderCropBar();
    renderFsSide();
    syncCropBtn();
    syncUndoBtn();
  }
  // 两个入口互切：拆分态点「地图裁剪」→ 回纯裁剪；裁剪态点「地图拆分」→ 叠加切点
  async function toggleCrop() {
    if (splitMode) { openEditor(false); syncCropBtn(); return; }
    if (cropMode) await exitCrop(); else enterCrop(); syncCropBtn();
  }
  async function toggleSplit() {
    if (splitMode) { await exitCrop(); syncCropBtn(); return; }
    if (cropMode) { openEditor(true); syncCropBtn(); return; }
    enterSplit(); syncCropBtn();
  }
  // 裁剪入口按钮态（无文件/裁剪中禁用与高亮）
  function syncCropBtn() {
    const b = document.getElementById('fitCropToggle');
    if (b) {
      b.classList.toggle('on', cropMode && !splitMode);
      b.disabled = !fitFiles.length;
      b.textContent = (cropMode && !splitMode) ? t('fit_cropDone') : t('fit_crop');
    }
    const s = document.getElementById('fitSplitToggle');
    if (s) {
      s.classList.toggle('on', splitMode);
      s.disabled = !fitFiles.length;
      s.textContent = splitMode ? t('fit_splitDone') : t('fit_splitViz');
    }
  }

  function renderCropBar() {
    let bar = document.getElementById('fitCropBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'fitCropBar';
      bar.className = 'fit-cropbar';
      const wrap = $('fitMapWrap');
      if (wrap && typeof wrap.insertAdjacentElement === 'function') wrap.insertAdjacentElement('afterend', bar);
    }
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    const head = st && st.fullscreen && st.fsShell && typeof st.fsShell.querySelector === 'function'
      ? st.fsShell.querySelector('.tm-fs-head') : null;
    if (st && st.fullscreen && head) {
      if (cropMode && crop && fitFiles.length) {
        if (bar.parentElement !== head) head.appendChild(bar);
        head.style.display = 'flex';
      } else {
        head.style.display = 'none';
      }
    } else {
      const wrap = $('fitMapWrap');
      if (wrap && wrap.parentElement && bar.parentElement !== wrap.parentElement && typeof wrap.insertAdjacentElement === 'function') {
        wrap.insertAdjacentElement('afterend', bar);
      }
    }
    if (!cropMode || !crop || !fitFiles.length) { bar.style.display = 'none'; syncUndoBtn(); return; }
    bar.style.display = '';
    updateCropBarText();
    syncUndoBtn();
  }
  // 只刷新区间/里程/计数（拖拽中用），不重建按钮
  function updateCropBarText() {
    const bar = document.getElementById('fitCropBar');
    if (!bar || !cropMode || !crop) return;
    // 语言变化也要全量重建（fc-t/按钮文案不是 .fc-range/.fc-segs 这类局部节点）
    const wantMode = (splitMode ? 's' : 'c') + currentLang;
    if (!bar.querySelector('.fc-range') || bar.dataset.mode !== wantMode) { renderCropBarFull(bar); return; }
    const pts = crop.pts;
    bar.querySelector('.fc-range').textContent = t('fit_cropRange', { a: crop.i0 + 1, b: crop.i1 + 1, n: pts[pts.length - 1].idx + 1 });
    bar.querySelector('.fc-meta').textContent = cropKm(crop.i0, crop.i1).toFixed(1) + ' km';
    const n = cropDraft.size;
    const all = bar.querySelector('.fc-apply-all');
    if (all) { all.disabled = !n; all.querySelector('.fc-n').textContent = n; }
    const segs = bar.querySelector('.fc-segs');
    if (segs) segs.textContent = t('fit_splitSegs', { n: cropCuts().length + 1 });
    const cutBtn = bar.querySelector('.fc-cutcount');
    if (cutBtn) cutBtn.textContent = cropCuts().length;
    const fcUndo = bar.querySelector('.fc-undo');
    if (fcUndo) { fcUndo.disabled = !undoStack.length; fcUndo.title = t('fit_undoHint'); }
    refreshUploadTarget();   // 拖出新草稿后同步上传卡的「应用裁剪区间」可见性（签名去重，开销低）
  }
  function cropKm(i0, i1) {
    let d = 0, prev = null;
    for (const p of crop.pts) { if (p.idx < i0 || p.idx > i1) continue; if (prev) d += TrackMapDist(prev, p); prev = p; }
    return d / 1000;   // TrackMapDist 返回米，工具条按 km 显示
  }
  function renderCropBarFull(bar) {
    const pts = crop.pts;
    const n = cropDraft.size;
    bar.dataset.mode = (splitMode ? 's' : 'c') + currentLang;   // 语言入 key：切语言自动全量重建
    bar.style.display = '';
    const range = '<span class="fc-range">' + escapeHtml(t('fit_cropRange', { a: crop.i0 + 1, b: crop.i1 + 1, n: pts[pts.length-1].idx + 1 })) + '</span>'
      + '<span class="fc-meta">' + cropKm(crop.i0, crop.i1).toFixed(1) + ' km</span>';
    const undoDis = undoStack.length ? '' : 'disabled ';
    const undoBtn = '<button type="button" class="btn fc-undo" ' + undoDis + 'onclick="FitUI.undo()" title="' + escapeHtml(t('fit_undoHint')) + '" style="padding:4px 10px">' + escapeHtml(t('fit_undo')) + '</button>';
    if (splitMode) {
      bar.innerHTML = '<span class="fc-t">' + escapeHtml(t('fit_splitVizTitle')) + '</span>' + range
        + '<span class="fc-segs" style="font-weight:700;color:var(--viz)">' + escapeHtml(t('fit_splitSegs', { n: cropCuts().length + 1 })) + '</span>'
        + '<button class="btn" onclick="FitUI.splitSuggest()" style="padding:4px 10px">' + escapeHtml(t('fit_splitSuggest')) + '</button>'
        + undoBtn
        + '<button class="btn" onclick="FitUI.splitClearCuts()" style="padding:4px 10px">' + escapeHtml(t('fit_cropReset')) + ' <b class="fc-cutcount">' + cropCuts().length + '</b></button>'
        + '<button class="btn" onclick="FitUI.splitGo()" style="padding:4px 10px">' + escapeHtml(t('fit_splitGoDl')) + '</button>'
        + '<button class="btn" onclick="FitUI.splitGo(\'list\')" style="padding:4px 10px">' + escapeHtml(t('fit_splitGoList')) + '</button>'
        + '<button class="btn" onclick="FitUI.toggleSplit()" style="padding:4px 10px">' + escapeHtml(t('fit_splitDone')) + '</button>';
      return;
    }
    bar.innerHTML = '<span class="fc-t">' + escapeHtml(t('fit_cropTitle')) + '</span>' + range
      + '<button class="btn fc-apply-all" ' + (n ? '' : 'disabled ') + 'onclick="FitUI.cropApplyAll()" style="padding:4px 12px">' + escapeHtml(t('fit_cropApplyAll')) + ' <b class="fc-n">' + n + '</b></button>'
      + '<button class="btn" onclick="FitUI.cropApply()" style="padding:4px 10px">' + escapeHtml(t('fit_cropApplyOne')) + '</button>'
      + '<button class="btn" onclick="FitUI.cropDownload()" style="padding:4px 10px">' + escapeHtml(t('fit_cropDl')) + '</button>'
      + undoBtn
      + '<button class="btn" onclick="FitUI.cropReset()" style="padding:4px 10px">' + escapeHtml(t('fit_cropReset')) + '</button>'
      + '<button class="btn" onclick="FitUI.toggleCrop()" style="padding:4px 10px">' + escapeHtml(t('fit_cropDone')) + '</button>';
  }
  // 两点球面距离（米）——本地小工具，避免引 GPX 模块
  function TrackMapDist(a, b) {
    const R = 6371008.8, rad = Math.PI / 180;
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // 裁剪分段：目标文件三色（灰-裁掉/橙-保留/灰-裁掉）+ 可拖 S/E；
  // 其他文件淡灰背景（单文件时无）。全部轨迹都参与渲染，不再「全屏只剩一个文件」。
  function cropTracks() {
    if (!crop) return [];
    const pts = crop.pts;
    const segA = pts.filter(p => p.idx < crop.i0);
    const segKeep = pts.filter(p => p.idx >= crop.i0 && p.idx <= crop.i1);
    const segB = pts.filter(p => p.idx > crop.i1);
    const tracks = [];
    fitFiles.forEach((f) => {
      if (f.id === crop.fid) return;
      try {
        const bg = FIT.trackPointsIndexed(f.bytes, 400);
        if (bg.length > 1) tracks.push({ latlngs: bg, color: '#c9c9c9', weight: 2.2, opacity: 0.55 });
      } catch (e) { /* 无 GPS 文件跳过 */ }
    });
    if (segA.length > 1) tracks.push({ latlngs: segA, color: '#b6b6b6' });
    if (segKeep.length > 1) tracks.push({ latlngs: segKeep, color: '#fc4c02' });
    if (segB.length > 1) tracks.push({ latlngs: segB, color: '#b6b6b6' });
    return tracks;
  }

  function renderCropMap(fit) {
    const wrap = $('fitMapWrap');
    if (!wrap || !crop || !fitFiles.length || typeof TrackMap === 'undefined' || !TrackMap.available()) {
      if (wrap) wrap.style.display = 'none';
      if (typeof TrackMap !== 'undefined') TrackMap.clear('fitMap');
      return;
    }
    const st = TrackMap.state('fitMap');
    const st0 = TrackMap.state('fitMap');
    const firstFit = fit !== undefined ? fit : (!st0 || !st0.cropHandles || !st0.cropHandles.length);
    // 全屏态：由 st.fsRenderer 绘制到全屏地图（含可拖端点）
    if (st && st.fullscreen) { wrap.style.display = ''; TrackMap.rerenderFullscreen(st, { fit: firstFit }); return; }
    wrap.style.display = '';
    const tracks = cropTracks();
    TrackMap.show('fitMap', tracks, { fit: firstFit, noAutoSE: true, handles: cropHandlesOpts(), cuts: cropCutsOpts() });
  }
  // 吸附最近轨迹点，返回 { idx }（找不到则 null）
  function snapIdx(ll) {
    let best = null, bd = Infinity;
    for (const p of crop.pts) { const d = distM(ll, p); if (d < bd) { bd = d; best = p; } }
    return best ? best.idx : null;
  }
  // 端点配置（内嵌/全屏共用）：无裁剪会话返回 null（fsRenderer 兜底走普通渲染）。
  // 拖动中只更新区间并刷新工具条文本（不重建任何 Leaflet 对象，否则拖拽被打断）；
  // 松手（drop）才重绘折线并把端点吸附到新位置。
  function cropHandlesOpts() {
    if (!crop) return null;
    const pts = crop.pts;
    const apply = (kind, ll) => {
      const idx = snapIdx(ll);
      if (idx == null) return false;
      if (kind === 'a') crop.i0 = Math.min(idx, crop.i1 - 1);
      else crop.i1 = Math.max(idx, crop.i0 + 1);
      return true;
    };
    const ensureDragSnap = () => {
      if (!_dragUndoSnap) _dragUndoSnap = captureUndoState();
    };
    return {
      a: nearestPt(pts, crop.i0), b: nearestPt(pts, crop.i1),
      onDragStart: () => { ensureDragSnap(); },
      onDrag: (kind, ll) => { ensureDragSnap(); if (apply(kind, ll)) updateCropBarText(); },
      // 松手：区间落草稿 → 重画折线并重建端点（a/b 本身就是吸附后的最近轨迹点）。
      // 拖拽已结束，重建不打断下一次拖拽；不传 handles 会让 clearLayers 把端点删掉不补（S/E 消失的根因）。
      onDrop: (kind, ll) => {
        ensureDragSnap();
        const pre = _dragUndoSnap;
        _dragUndoSnap = null;
        apply(kind, ll);
        saveDraft();
        if (pre && pre.crop && (pre.crop.i0 !== crop.i0 || pre.crop.i1 !== crop.i1)) {
          pushUndoSnap(pre);
        }
        updateCropBarText();
        renderFsSide();
        syncUndoBtn();
        const st = TrackMap.state('fitMap');
        if (!st) return;
        TrackMap.redrawTracks(st, cropTracks(), { fit: false, noAutoSE: true, handles: cropHandlesOpts(), cuts: cropCutsOpts() });
      },
    };
  }
  // ---- 拆切点配置（split 模式内嵌/全屏共用）----
  // 点地图空白处 → 吸附加切点；点切点 → 删除；拖切点 → 移动。S/E 端点照常裁首尾。
  // 切点存 crop.cuts（保留区间内的 record 下标数组），label 按排序后的序号显示。
  function cropCutsOpts() {
    if (!splitMode || !crop) return null;
    const pts = crop.pts;
    const clamp = (idx) => Math.max(crop.i0 + 1, Math.min(crop.i1 - 1, idx));
    const sameArr = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const commit = (cuts) => {
      const prevCuts = Array.isArray(crop.cuts) ? [...crop.cuts] : [];
      const nextCuts = [...new Set(cuts.filter(c => c > crop.i0 && c < crop.i1))].sort((a, b) => a - b);
      if (!sameArr(prevCuts, nextCuts)) {
        pushUndo();
        crop.cuts = nextCuts;
      }
      const st = TrackMap.state('fitMap');
      if (st) {
        // 重绘切点与分段着色，视图不动（不 fit）
        if (st.fullscreen) TrackMap.rerenderFullscreen(st, { fit: false });
        else TrackMap.redrawTracks(st, cropTracks(), { fit: false, noAutoSE: true, handles: cropHandlesOpts(), cuts: cropCutsOpts() });
      }
      updateCropBarText();
      syncUndoBtn();
    };
    return {
      points: cropCuts().map((idx, i) => {
        const p = nearestPt(pts, idx);
        return p && Number.isFinite(p.lat) ? { id: 'c' + idx, lat: p.lat, lon: p.lon, label: String(i + 1) } : null;
      }).filter(Boolean),
      onMapClick: (ll) => {
        const idx = snapIdx(ll);
        if (idx == null) return;
        const c = clamp(idx);
        if (crop.cuts.includes(c)) return;
        commit([...crop.cuts, c]);
      },
      onCutDrag: () => {},
      onCutDrop: (id, ll) => {
        const idx = snapIdx(ll);
        const old = Number(String(id).slice(1));
        const at = crop.cuts.indexOf(old);
        if (at < 0) return;
        const next = [...crop.cuts];
        if (idx != null) next[at] = clamp(idx);
        commit(next);
      },
      onCutDelete: (id) => {
        const old = Number(String(id).slice(1));
        commit(crop.cuts.filter(c => c !== old));
      },
    };
  }
  // 一键按时间断点（沿用拆分卡的秒数输入）自动铺切点（并入已有，去重排序）
  function splitSuggest() {
    if (!splitMode || !crop) return;
    const f = fileByFid(); if (!f) return;
    const gs = Number($('fitSplitGap') && $('fitSplitGap').value) || 300;
    let cuts = [];
    try { cuts = FIT.gapIndices(f.bytes, gs); } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); return; }
    cuts = cuts.filter(c => c > crop.i0 && c < crop.i1);
    if (!cuts.length) { toast(t('fit_splitSuggestNone', { s: gs }), false); return; }
    const prevCuts = Array.isArray(crop.cuts) ? [...crop.cuts] : [];
    const nextCuts = [...new Set([...prevCuts, ...cuts])].sort((a, b) => a - b);
    if (nextCuts.length === prevCuts.length && nextCuts.every((v, i) => v === prevCuts[i])) return;
    pushUndo();
    crop.cuts = nextCuts;
    redrawEditorMap();
    updateCropBarText();
    syncUndoBtn();
  }
  function splitClearCuts() {
    if (!splitMode || !crop) return;
    if (!cropCuts().length) return;
    pushUndo();
    crop.cuts = [];
    redrawEditorMap(); updateCropBarText(); syncUndoBtn();
  }
  // 拆分执行：mode 省略=下载全部；'list'=产物入列表并选中最后一个
  function splitGo(mode) {
    if (!splitMode || !crop) return;
    const f = fileByFid(); if (!f) return;
    const cuts = cropCuts();
    if (!cuts.length) { toast(t('fit_splitNoCuts'), false); return; }
    try {
      const r = FIT.splitAt(f.bytes, { i0: crop.i0, i1: crop.i1, cuts });
      const stem = baseName(f.name);
      if (mode === 'list') {
        const snap = captureUndoState();
        const added = [];
        r.files.forEach((b, i) => { const a = pushDerived(`${stem}-part${i + 1}.fit`, b); if (a) added.push(a); });
        if (!added.length) { toast(t('fit_parseFail'), false); return; }
        pushUndoSnap(snap);
        selectedFid = added[added.length - 1].id;
        renderList(); renderPanel(); renderFsSide(); syncUndoBtn();
        toast(t('fit_splitInList', { n: added.length }), true);
        return;
      }
      r.files.forEach((b, i) => {
        setTimeout(() => download(new Blob([b], { type: 'application/octet-stream' }), `${stem}-part${i + 1}.fit`), i * 250);
      });
      toast(t('fit_doneSplit', { n: r.files.length }), true);
    } catch (e) { toast(t('fit_fail') + ' ' + e.message, false); }
  }
  // 编辑态局部重绘（加/删/拖切点后；不 fit 视图）
  function redrawEditorMap() {
    const st = TrackMap.state('fitMap');
    if (!st) return;
    if (st.fullscreen) { TrackMap.rerenderFullscreen(st, { fit: false }); return; }
    TrackMap.redrawTracks(st, cropTracks(), { fit: false, noAutoSE: true, handles: cropHandlesOpts(), cuts: cropCutsOpts() });
  }
  function nearestPt(pts, idx) {
    let best = null;
    for (const p of pts) { if (best === null || Math.abs(p.idx - idx) < Math.abs(best.idx - idx)) best = p; }
    return best;
  }
  function distM(a, b) {
    const R = 6371008.8, rad = Math.PI / 180;
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // 生成裁剪产物（cropRange 出合法 FIT 字节）；区间一律取草稿
  // （调用前须先 saveDraft()，当前会话也已在草稿里）；无草稿返回 null
  function buildCrop(f) {
    f = f || fileByFid();
    if (!f) return null;
    const range = cropDraft.get(f.id);
    if (!range) return null;
    // 已裁过的文件不再叠加 -crop 后缀（二次裁剪沿用原名）
    const stem = cropBytesRev.has(f) ? baseName(f.name) : baseName(f.name) + '-crop';
    try { return { bytes: FIT.cropRange(f.bytes, range.i0, range.i1 + 1), name: stem + '.fit', f }; }
    catch (e) { toast(t('fit_fail') + ' ' + e.message, false); return null; }
  }
  // 下载裁剪产物（原行为保留）
  function cropDownload() {
    const r = buildCrop();
    if (!r) return;
    const blob = new Blob([r.bytes], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = r.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(t('fit_cropDone2'), true);
  }
  // 应用到列表：裁剪结果原地替换文件字节，多文件「各自裁完 → 直接合并」不出页面
  function cropApply() {
    const snap = captureUndoState();
    saveDraft();
    const f = fileByFid();
    if (!f) return;
    const r = buildCrop(f);
    if (!r) { toast(t('fit_cropNoop'), false); return; }   // 全区间：没有草稿可言
    pushUndoSnap(snap);
    applyFileBytes(r);
    renderList(); renderPanel(); renderCropMap(); renderCropBar(); renderFsSide(); syncUndoBtn();
    toast(t('fit_cropApplied', { n: f.sum.points }), true);
  }
  // 全局应用：所有草稿（含当前会话）一次落到列表，退出裁剪态回到普通多轨迹渲染
  function cropApplyAll() {
    const snap = captureUndoState();
    saveDraft();
    if (!cropDraft.size) { toast(t('fit_cropNoop'), false); return; }
    let n = 0;
    const applied = [];
    for (const [fid] of [...cropDraft]) {
      const f = fitFiles.find(x => x.id === fid);
      if (!f) { cropDraft.delete(fid); continue; }
      const r = buildCrop(f);
      if (r) { applied.push(r); n++; }
    }
    if (!n) { toast(t('fit_cropNoop'), false); return; }
    pushUndoSnap(snap);
    for (const r of applied) applyFileBytes(r);
    cropDraft.clear();
    crop = null;
    cropMode = false; cropHandles = null; splitMode = false;
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    // 顺序要紧：先清裁剪态再重绘，renderPanel→renderMap 才会走普通多轨迹渲染
    renderList(); renderPanel();
    if (st && st.fullscreen && !cropMode) {
      TrackMap.rerenderFullscreen(st, { fit: false });
    }
    renderCropBar(); renderFsSide(); syncCropBtn(); syncUndoBtn();
    toast(t('fit_cropAppliedAll', { n }), true);
  }
  // 字节替换 + 元数据刷新（单个文件）
  function applyFileBytes(r) {
    const f = r.f;
    f.bytes = r.bytes;
    f.sum = FIT.summarize(r.bytes);
    f.name = r.name;
    cropBytesRev.add(f);
    cropDraft.delete(f.id);
    if (crop && crop.fid === f.id) openSessionFor(f);   // 新字节重建会话（回全区间）
  }
  function cropReset() {
    if (!crop || !crop.pts || !crop.pts.length) return;
    const maxIdx = crop.pts[crop.pts.length - 1].idx;
    if (crop.i0 === 0 && crop.i1 === maxIdx && !cropDraft.has(crop.fid)) return;
    pushUndo();
    crop.i0 = 0; crop.i1 = maxIdx;
    cropDraft.delete(crop.fid);
    renderList(); renderCropMap(); renderCropBar(); renderFsSide(); syncUndoBtn();
  }

  // ---- 裁剪/拆分撤销栈 + 快捷键（Ctrl+Z / Cmd+Z）----
  function captureUndoState() {
    return {
      files: fitFiles.map(f => ({
        id: f.id,
        name: f.name,
        bytes: f.bytes,
        sum: f.sum,
        cropRev: cropBytesRev.has(f),
        ref: f,
      })),
      selectedFid,
      cropMode,
      splitMode,
      lastCropFid,
      lastProfileRange: lastProfileRange ? { ...lastProfileRange } : null,
      cropDraft: new Map([...cropDraft.entries()].map(([k, v]) => [k, { i0: v.i0, i1: v.i1 }])),
      crop: crop ? {
        fid: crop.fid,
        i0: crop.i0,
        i1: crop.i1,
        pts: crop.pts,
        cuts: Array.isArray(crop.cuts) ? [...crop.cuts] : [],
      } : null,
    };
  }
  function pushUndoSnap(snap) {
    if (!snap) return;
    undoStack.push(snap);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    syncUndoBtn();
  }
  function pushUndo() {
    pushUndoSnap(captureUndoState());
  }
  function clearUndo() {
    undoStack.length = 0;
    _dragUndoSnap = null;
    syncUndoBtn();
  }
  function canUndo() {
    return undoStack.length > 0;
  }
  function syncUndoBtn() {
    const can = undoStack.length > 0;
    const tip = typeof t === 'function' ? t('fit_undoHint') : '';
    const label = typeof t === 'function' ? t('fit_undo') : 'Undo';
    for (const id of ['fitUndoBtn', 'fitSplitUndoBtn']) {
      const btn = $(id);
      if (!btn) continue;
      btn.disabled = !can;
      if (tip) btn.title = tip;
      if (label) btn.textContent = label;
    }
    const bar = $('fitCropBar');
    const fcUndo = bar && typeof bar.querySelector === 'function' ? bar.querySelector('.fc-undo') : null;
    if (fcUndo) {
      fcUndo.disabled = !can;
      if (tip) fcUndo.title = tip;
    }
  }
  function undo() {
    if (!undoStack.length) return false;
    const snap = undoStack.pop();
    _dragUndoSnap = null;
    fitFiles.length = 0;
    for (const item of snap.files) {
      const f = item.ref || { id: item.id, name: item.name, bytes: item.bytes, sum: item.sum };
      f.id = item.id;
      f.name = item.name;
      f.bytes = item.bytes;
      f.sum = item.sum;
      if (item.cropRev) cropBytesRev.add(f);
      else cropBytesRev.delete(f);
      fitFiles.push(f);
    }
    selectedFid = snap.selectedFid;
    cropMode = snap.cropMode;
    splitMode = snap.splitMode;
    lastCropFid = snap.lastCropFid;
    lastProfileRange = snap.lastProfileRange ? { ...snap.lastProfileRange } : null;
    cropDraft.clear();
    for (const [k, v] of snap.cropDraft.entries()) {
      cropDraft.set(k, { i0: v.i0, i1: v.i1 });
    }
    crop = snap.crop ? {
      fid: snap.crop.fid,
      i0: snap.crop.i0,
      i1: snap.crop.i1,
      pts: snap.crop.pts,
      cuts: [...snap.crop.cuts],
    } : null;
    cropHandles = null;
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    const keepView = !!(st && st.map);
    renderList();
    renderPanel(keepView ? false : undefined);
    if (st && st.fullscreen && !cropMode) {
      TrackMap.rerenderFullscreen(st, { fit: false });
    }
    renderCropBar();
    renderFsSide();
    syncCropBtn();
    syncUndoBtn();
    toast(t('fit_undone'), true);
    return true;
  }
  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const tp = String(el.type || 'text').toLowerCase();
      return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color'].includes(tp);
    }
    if (el.isContentEditable) return true;
    if (typeof el.closest === 'function' && el.closest('[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]')) return true;
    return false;
  }
  function isFitShortcutContext() {
    const st = (typeof TrackMap !== 'undefined') ? TrackMap.state('fitMap') : null;
    if (st && st.fullscreen) return true;
    if (typeof document.querySelector === 'function' && document.querySelector('.tm-shell')) return false;
    const tab = $('tab-fit');
    return !!(tab && tab.classList && tab.classList.contains('active'));
  }
  function onKeyDown(e) {
    if (!e || e.defaultPrevented || e.repeat) return;
    if (String(e.key || '').toLowerCase() !== 'z') return;
    const hasMod = (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.metaKey);
    if (!hasMod || e.shiftKey || e.altKey) return;
    if (!isFitShortcutContext()) return;
    if (typeof document.querySelector === 'function' && document.querySelector('.modal-mask.show')) return;
    if (isEditableTarget(e.target) || isEditableTarget(typeof document !== 'undefined' ? document.activeElement : null)) return;
    if (!undoStack.length) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    undo();
  }

  // 语言切换重渲染（index.html setLang 调用）：卡片标签/工具条/裁剪条/底图按钮
  // 都是运行时用 t() 拼的动态 DOM，applyI18n 的静态 data-i18n 覆盖不到。
  // _upSig 缓存的是含语言文案的 DOM 状态，须一并失效。renderMap 在裁剪模式下
  // 走 renderCropMap（fit:false），视图与切点状态保持不变。
  function relang() {
    _upSig = '';
    renderList();
    renderPanel();   // → renderMap：非裁剪全量重绘 / 裁剪态走 renderCropMap + syncCropBtn
    if (cropMode) { renderCropBar(); renderFsSide(); }
    syncUndoBtn();
    refreshAuthPill();   // 胶囊文案跟随语言
    renderProfileMenu(); // 剖面曲线菜单文案跟随语言
    // 底图切换按钮文案在 setTile 首建时写死，语言切换只刷这里（含全屏壳）
    const labKey = { light: 'map_light', street: 'map_street', sat: 'map_sat' };
    document.querySelectorAll('.tm-tiles button[data-k]').forEach(b => {
      if (labKey[b.dataset.k]) b.textContent = t(labKey[b.dataset.k]);
    });
  }

  function renderPanel(fit) {
    const n = fitFiles.length;
    $('fitPanel').style.display = n ? '' : 'none';
    if (!n) {
      const wrap = $('fitMapWrap');
      if (wrap) wrap.style.display = 'none';
      if (typeof TrackMap !== 'undefined') TrackMap.clear('fitMap');
      const eleCard = $('fitEleCard'); if (eleCard) eleCard.style.display = 'none';
      refreshAuthPill();
      syncCropBtn();
      syncUndoBtn();
      return;
    }
    const one = n >= 1;
    $('fitOpSplit').style.display = one ? '' : 'none';
    $('fitOpCombine').style.display = n >= 2 ? '' : 'none';
    const upOp = $('fitOpUpload'); if (upOp) upOp.style.display = one ? '' : 'none';
    $('fitOpMini').style.display = one ? '' : 'none';
    $('fitCombineHint').textContent = t('fit_combineHint', { n });
    const sf = getSelectedFile();
    const sfName = sf ? baseName(sf.name) : '-';
    $('fitSplitTarget').textContent = sfName;
    $('fitStripTarget').textContent = sfName;
    $('fitConvertTarget').textContent = sfName;
    const impTgt = $('fitImportTarget'); if (impTgt) impTgt.textContent = sfName;
    refreshImportSrc();
    refreshUploadTarget();
    renderMap(undefined, fit);
    renderProfile();
    syncUndoBtn();
  }

  // ---- 上传到 Strava（经本地服务代理，浏览器直连被 CORS 拦） ----
  let _uploadPending = null;   // 缺 write scope 时暂存 {bytes,fields}，授权后自动续传
  let _upSig = '';             // 上传卡上次渲染签名：无变化不动 DOM（拖拽高频回调下防重排）
  function refreshUploadTarget() {
    const sel = $('fitUploadTarget'); if (!sel) return;
    const sf = getSelectedFile();
    const sig = fitFiles.map(f => f.id + ':' + f.name).join('|') + '#' + (sf ? sf.id : 0) + '#' + (sf && cropDraft.has(sf.id) ? 1 : 0);
    if (sig === _upSig) return;
    _upSig = sig;
    sel.innerHTML = fitFiles.map((f, i) =>
      `<option value="${i}"${sf && f.id === sf.id ? ' selected' : ''}>${escapeHtml(f.name)}</option>`).join('');
    const row = $('fitUploadCropRow');
    if (row) row.style.display = (sf && cropDraft.has(sf.id)) ? '' : 'none';
  }
  function setUploadBusy(on) {
    const b = $('fitUploadBtn'); if (!b) return;
    b.disabled = on; b.textContent = on ? t('fit_uploading') : t('fit_uploadDo');
  }
  function showProg(msg) { const p = $('fitUploadProgress'); if (p) { p.style.display = ''; p.textContent = msg; } }
  function hideProg() { const p = $('fitUploadProgress'); if (p) p.style.display = 'none'; }
  function showResult(html, ok) {
    const r = $('fitUploadResult'); if (!r) return;
    r.style.display = ''; r.innerHTML = html; r.style.color = ok ? 'var(--ok,#16a34a)' : 'var(--err,#dc2626)';
  }
  async function pollUploadProgress() {
    try {
      const p = await apiGet('/api/strava/upload/progress');
      if (!p || !p.running) return;
      // 服务端 message 是固定中文；前端按 state 映射本地化文案
      showProg(p.state === 'uploading' ? t('fit_uploading') : t('fit_uploadProcessing'));
    } catch { /* 忽略轮询失败 */ }
  }
  async function runUpload() {
    const f = getSelectedFile(); if (!f) return;
    if (typeof ensureApiToken === 'function') await ensureApiToken();
    const cropRow = $('fitUploadCropRow');
    const useCrop = cropRow && cropRow.style.display !== 'none' && $('fitUploadUseCrop').checked;
    let bytes = f.bytes, shownName = baseName(f.name);
    if (useCrop) {
      const r = buildCrop(f);
      if (r) { bytes = r.bytes; shownName = baseName(r.name); }
      else { toast(t('fit_cropNoop'), false); }
    }
    const name = ($('fitUploadName').value || '').trim() || shownName;
    const fields = { name };
    if ($('fitUploadPrivate').checked) fields.private = '1';
    if ($('fitUploadCommute').checked) fields.commute = '1';
    await doUpload(bytes, fields);
  }
  async function doUpload(bytes, fields) {
    setUploadBusy(true); hideProg();
    const resEl = $('fitUploadResult'); if (resEl) resEl.style.display = 'none';
    const authEl = $('fitUploadAuthHint'); if (authEl) authEl.style.display = 'none';
    showProg(t('fit_uploading'));
    const poll = setInterval(pollUploadProgress, 1200);
    // 上传全程(文件体 + 服务端转 Strava + 轮询)最坏可到 ~150s:给 fetch 挂硬超时,
    // 防止服务端僵死/半开连接把按钮永久卡在「上传中」。超时后服务端可能仍在处理。
    const ac = new AbortController();
    const abortT = setTimeout(() => ac.abort(new Error('client_timeout')), 150000);
    try {
      const q = new URLSearchParams({ type: 'fit', fields: JSON.stringify(fields), name: fields.name }).toString();
      const resp = await fetch(`${API}/api/strava/upload?${q}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'Authorization': 'Bearer ' + apiToken },
        body: bytes,
        signal: ac.signal,
      });
      const d = await resp.json().catch(() => ({ error: '响应解析失败' }));
      if (d.code === 'MISSING_SCOPES') {
        _uploadPending = { bytes, fields };
        if (authEl) authEl.style.display = '';
        showResult(t('fit_uploadFail') + t('fit_uploadAuthNeed'), false);
        return;
      }
      if (d.ok && d.activity_id) {
        hideProg();
        const link = `https://www.strava.com/activities/${d.activity_id}`;
        showResult(`${escapeHtml(t('fit_uploadDoneT'))} · <a href="${link}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">${escapeHtml(t('fit_uploadView'))}</a>`, true);
        toast(t('fit_uploadDoneT'), true);
      } else if (d.code === 'DUPLICATE') {
        showResult(t('fit_uploadDup'), false);
      } else if (d.code === 'TIMEOUT') {
        showResult(t('fit_uploadTimeout'), false);
      } else {
        showResult(t('fit_uploadFail') + escapeHtml(d.error || '未知错误'), false);
      }
    } catch (e) {
      if (e && (e.message === 'client_timeout' || e.name === 'AbortError')) {
        showResult(t('fit_uploadFail') + t('fit_uploadTimeout'), false);
      } else {
        showResult(t('fit_uploadFail') + escapeHtml(String(e.message || e)), false);
      }
    } finally {
      clearTimeout(abortT); clearInterval(poll); hideProg(); setUploadBusy(false);
    }
  }
  // 缺 write scope → 走一次强制 OAuth，轮询 can_upload 成功后自动续传暂存上传
  let _reauthBusy = false;      // 防重入：反复点胶囊会开出多个授权窗口 + 多个轮询
  async function reauthForUpload() {
    if (_reauthBusy) return;
    _reauthBusy = true;
    if (typeof ensureApiToken === 'function') await ensureApiToken();
    const pill = $('fitUploadAuthPill'); if (pill) pill.style.display = 'none';   // 授权中隐藏状态胶囊，避免和进度文案重复
    showProg(t('fit_uploadReauthWait'));
    try {
      const r = await apiGet('/api/oauth/start');
      if (!r.url) { showResult(t('fit_uploadFail') + escapeHtml(r.error || ''), false); hideProg(); _reauthBusy = false; return; }
      let w = null; try { w = window.open(r.url, '_blank', 'width=520,height=700'); } catch { w = null; }
      // 弹窗被拦截时给一个可点的兜底链接（设置页同样做法），
      // 否则用户只能干等 2 分钟直到轮询超时
      if (!w) {
        showResult(t('fit_uploadAuthOpenHint') + ' <a href="' + escapeHtml(r.url) + '" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline">' + escapeHtml(t('fit_uploadAuthOpenLink')) + '</a>', false);
      }
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        try {
          const info = await apiGet('/api/info');
          if (info && info.strava && info.strava.can_upload) {
            clearInterval(timer);
            try { if (w && !w.closed) w.close(); } catch { /* noop */ }
            hideProg();
            showResult(t('fit_uploadReauthOk'), true);
            const pend = _uploadPending; _uploadPending = null;
            const authEl = $('fitUploadAuthHint'); if (authEl) authEl.style.display = 'none';
            _reauthBusy = false;
            if (pend) await doUpload(pend.bytes, pend.fields);
          }
        } catch { /* 轮询忽略 */ }
        if (tries > 120) { clearInterval(timer); hideProg(); showResult(t('fit_uploadReauthFail'), false); _reauthBusy = false; }
      }, 1000);
    } catch (e) {
      hideProg(); showResult(t('fit_uploadFail') + escapeHtml(String(e.message || e)), false);
      _reauthBusy = false;
    }
  }

  // 授权状态胶囊：can_upload=true → 绿「已授权」；false → 红胶囊可点击=授权按钮
  // unknown（未登录/请求失败）→ 隐藏。授权完成自动续传逻辑见 reauthForUpload。
  let _authPillTimer = null;
  async function refreshAuthPill() {
    const pill = $('fitUploadAuthPill'); if (!pill) return;
    const n = fitFiles.length;
    if (!n) { pill.style.display = 'none'; return; }
    let state = 'unknown';
    try {
      const info = await apiGet('/api/info');
      state = (info && info.strava && info.strava.can_upload) ? 'ok' : 'no';
    } catch { state = 'unknown'; }
    if (state === 'unknown') { pill.style.display = 'none'; return; }
    pill.style.display = '';
    pill.dataset.state = state;
    pill.textContent = state === 'ok' ? '✓ ' + t('fit_authOk') : t('fit_authNeed');
  }

  function init() {
    if (!_keyBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', onKeyDown);
      _keyBound = true;
    }
    const list = $('fitFileList');
    const input = $('fitInput');
    if (!list || !input) return;
    input.addEventListener('change', e => {
      const files = Array.from(e.target.files || []);
      input.value = '';
      if (files.length) addFiles(files);
    });
    // 整条列表都是拖放落点：「添加」卡片常驻首位，点击开选择器，拖入任意位置都收
    ['dragenter', 'dragover'].forEach(ev => list.addEventListener(ev, e => { e.preventDefault(); list.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => list.addEventListener(ev, e => { e.preventDefault(); list.classList.remove('over'); }));
    list.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });

    $('fitSplitMode').addEventListener('change', () => {
      const m = $('fitSplitMode').value;
      $('fitGapRow').style.display = m === 'gap' ? '' : 'none';
      $('fitCountRow').style.display = m === 'count' ? '' : 'none';
    });
    $('fitSplitMode').dispatchEvent(new Event('change'));
    // 剖面菜单事件代理：change 委托 + 动作点击 + 点击外部关闭
    document.addEventListener('change', (e) => {
      if (e.target && e.target.type === 'checkbox' && e.target.closest('.pl-menu-item')) {
        onProfileMenuChange(e);
      }
    });
    document.addEventListener('click', (e) => {
      if (e.target && e.target.closest) {
        if (e.target.closest('.pl-menu-item')) {
          onActionMenuClick(e);
          return;
        }
        if (e.target.closest('.pl-menu-wrap')) return;
      }
      closeProfileMenu();
    });
    renderList(); renderPanel();
    refreshAuthPill();
    if (_authPillTimer) clearInterval(_authPillTimer);
    _authPillTimer = setInterval(refreshAuthPill, 60000);   // 授权状态低频轮询（用户可能在别处完成授权）
  }

  return { init, relang, addFiles, remove, clearAll, pickFiles, downloadFile, runStrip, runConvert, runEleCalib, runManualEle, openManualEle, runGcjFix, runSensorImport, runSplit, runCombine, toggleCrop, toggleSplit, cropApply, cropApplyAll, cropDownload, cropReset, cropSelectFile, selectFile, splitSuggest, splitClearCuts, splitGo, undo, canUndo, runUpload, reauthForUpload, ensureFs, toggleProfileMenu, closeProfileMenu, toggleActionMenu, listOpenedFiles, getStickerPayload, sendToSticker };
})();
