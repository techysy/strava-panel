/* ============================================================================
 * sticker.js — 运动透明 PNG 贴图内核（FIT / GPX / 本地数据库活动 + Canvas 2D 透明渲染）
 *
 * 全部渲染在本地浏览器 Canvas 2D 完成（真透明 RGBA Alpha=0 PNG）。
 *
 * 核心能力：
 *   1. 支持 FIT（全量逐点）、GPX（含 <wpt> CP 点与扩展传感器）、以及 StravaPanel
 *      本地 SQLite 骑行库活动（含 Streams 逐点裁切与年度/月度里程联动统计）；
 *   2. 任意起止点区间 [i0, i1] 精确重算赛段指标，CP 打卡点跟随裁切重算相对公里数；
 *   3. 内置官方三色 Strava 矢量 Logo、14 套多风格字体栈、17 套精选透明贴图版式、
 *      独立起点/终点开关（闭环防重合双色合一点）及标题防碰撞排版。
 * ==========================================================================*/

const Sticker = (() => {
  const EARTH_R = 6371008.8;
  const GAP_SEC = 60;
  const ELE_THRESHOLD = 1;
  const TURN_CP_TYPES = new Set(['left', 'right', 'straight']);

  // 官方三色 STRAVA 矢量路径（viewBox 200 x 42，源自用户提供 SVG）
  const STRAVA_PATHS = [
    'M18.2798 39.5066C14.6493 39.5066 11.2605 39.0012 8.12 38.0034C4.97904 36.9987 2.27362 35.4969 0 33.4995L6.36343 25.9157C8.29747 27.4072 10.3377 28.4771 12.4725 29.1204C14.6111 29.766 16.7347 30.0889 18.8392 30.0889C19.9278 30.0889 20.7052 29.9519 21.1822 29.6836C21.6611 29.4102 21.894 29.0361 21.894 28.5633V28.4618C21.894 27.9485 21.5423 27.5185 20.8501 27.1859C20.1579 26.8459 18.8537 26.4914 16.9531 26.1192C14.9516 25.7093 13.0403 25.2314 11.2269 24.6897C9.40982 24.1512 7.81582 23.452 6.44168 22.6024C5.06522 21.7564 3.9715 20.6832 3.15493 19.3948C2.34023 18.1031 1.93265 16.5235 1.93265 14.6584V14.5564C1.93265 12.8576 2.26291 11.2776 2.92762 9.8196C3.58394 8.36069 4.55329 7.08483 5.82681 6.00183C7.1008 4.91463 8.68223 4.06778 10.5678 3.45291C12.445 2.8427 14.6111 2.5376 17.0589 2.5376C20.5171 2.5376 23.5467 2.94658 26.1445 3.76314C28.7423 4.57226 31.0737 5.79594 33.1475 7.42441L27.344 15.4713C25.6461 14.2462 23.8541 13.356 21.9713 12.7943C20.0825 12.233 18.3161 11.9521 16.6485 11.9521C15.7681 11.9521 15.1151 12.0881 14.6912 12.3601C14.2594 12.6317 14.0539 12.9899 14.0539 13.4296V13.5302C14.0539 14.0091 14.373 14.4167 15.0205 14.7572C15.6684 15.0949 16.9229 15.4526 18.787 15.8258C21.0625 16.231 23.1316 16.7243 25.0037 17.2982C26.867 17.8809 28.4759 18.616 29.8132 19.5178C31.1538 20.4168 32.1926 21.49 32.9202 22.75C33.6487 24.0063 34.0148 25.536 34.0148 27.3317V27.4365C34.0148 29.3007 33.6426 30.9851 32.8927 32.4761C32.1479 33.9714 31.0933 35.2333 29.7359 36.2715C28.3771 37.3042 26.7291 38.1012 24.7951 38.6625C22.8633 39.2252 20.6866 39.5066 18.2798 39.5066Z',
    'M45.7161 13.2767H35.2266V3.20215H68.1272V13.2767H57.6343V38.8394H45.7161V13.2767Z',
    'M88.385 20.1572C89.8117 20.1572 90.9339 19.8507 91.7444 19.2409C92.5591 18.6288 92.9685 17.7769 92.9685 16.6911V16.5881C92.9685 15.4366 92.5591 14.5768 91.7444 14.022C90.9339 13.4607 89.8253 13.1826 88.4376 13.1826H83.2406V20.1572H88.385ZM71.3242 3.20215H88.7422C91.9326 3.20215 94.5546 3.56827 96.607 4.29773C98.664 5.02626 100.315 6.02123 101.572 7.27752C102.661 8.36053 103.475 9.58514 104.02 10.9383C104.561 12.2966 104.835 13.8976 104.835 15.7217V15.8303C104.835 18.4416 104.206 20.6486 102.946 22.4457C101.694 24.2442 99.9799 25.6747 97.8036 26.7223L106.102 38.8394H92.5083L85.7853 28.6573H85.6884H83.2406V38.8394H71.3242V3.20215Z',
    'M180.815 23.5078L188.583 38.8395H200L180.815 0.967773L161.633 38.8395H173.054L180.815 23.5078Z',
    'M123.081 23.5078L130.846 38.8395H142.266L123.081 0.967773L103.906 38.8395H115.321L123.081 23.5078Z',
    'M151.276 18.5329L143.506 3.20215H132.086L151.276 41.0739L170.453 3.20215H159.041L151.276 18.5329Z',
  ];

  const BRAND_STYLES = [
    { id: 'strava-orange', zh: '橙色 Strava', en: 'Orange Strava', color: '#FC5200' },
    { id: 'strava-white',  zh: '白色 Strava', en: 'White Strava',  color: '#FFFFFF' },
    { id: 'strava-gray',   zh: '银灰 Strava', en: 'Silver Strava', color: '#B0B0B0' },
    { id: 'panel-text',    zh: 'Panel 文本',  en: 'Panel Text',    color: null },
    { id: 'none',          zh: '无品牌',      en: 'None',          color: null },
  ];

  const FONTS = [
    {
      id: 'sans', zh: '现代黑体', en: 'Modern Sans', sample: '42.8km',
      family: '"-apple-system", "SF Pro Display", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif',
      w: '800', labelW: '600', style: 'normal', tracking: 0,
    },
    {
      id: 'sport', zh: '硬朗赛道', en: 'Sport Condensed', sample: '42.8km',
      family: '"DIN Condensed", "DIN Alternate", "Bahnschrift Condensed", "Arial Narrow", "Bahnschrift", "PingFang SC", "Microsoft YaHei UI", sans-serif',
      w: '700', labelW: '600', style: 'normal', tracking: 0.02,
    },
    {
      id: 'aero', zh: '竞速斜体', en: 'Aero Italic', sample: '42.8km',
      family: '"Trebuchet MS", "Avenir Next", "Helvetica Neue", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
      w: '800', labelW: '700', style: 'italic', tracking: 0.02,
    },
    {
      id: 'display', zh: '海报特粗', en: 'Poster Black', sample: '42.8km',
      family: '"Arial Black", "Futura", "Avenir Next", "Impact", "Hiragino Sans", "SimHei", "PingFang SC", "Microsoft YaHei", sans-serif',
      w: '900', labelW: '700', style: 'normal', tracking: -0.01,
    },
    {
      id: 'impact', zh: '重磅窄标', en: 'Impact Tall', sample: '42.8km',
      family: '"Impact", "DIN Condensed", "Avenir Next Condensed", "Arial Narrow", "SimHei", "Microsoft YaHei", sans-serif',
      w: '900', labelW: '700', style: 'normal', tracking: 0.03,
    },
    {
      id: 'light', zh: '极细轻盈', en: 'Ultra Light', sample: '42.8km',
      family: '"Segoe UI Light", "Helvetica Neue", "PingFang SC", "DengXian Light", "Microsoft YaHei UI Light", sans-serif',
      w: '300', labelW: '300', style: 'normal', tracking: 0.04,
    },
    {
      id: 'round', zh: '圆润亲和', en: 'Soft Rounded', sample: '42.8km',
      family: '"YouYuan", "Arial Rounded MT Bold", "Hiragino Maru Gothic ProN", "Trebuchet MS", "PingFang SC", "Microsoft YaHei", sans-serif',
      w: '700', labelW: '600', style: 'normal', tracking: 0.01,
    },
    {
      id: 'wide', zh: '宽体机能', en: 'Wide Tech', sample: '42.8km',
      family: '"Verdana", "Copperplate", "Avenir", "Tahoma", "PingFang SC", "Microsoft YaHei UI", sans-serif',
      w: '700', labelW: '600', style: 'normal', tracking: 0.06,
    },
    {
      id: 'mono', zh: '等宽码表', en: 'Mono Telemetry', sample: '42.8km',
      family: '"Cascadia Mono", "Consolas", "SF Mono", "Menlo", "ui-monospace", "Courier New", monospace',
      w: '700', labelW: '600', style: 'normal', tracking: 0,
    },
    {
      id: 'terminal', zh: '复古电台', en: 'Retro Terminal', sample: '42.8km',
      family: '"Lucida Console", "Courier New", "Menlo", "Consolas", monospace',
      w: '700', labelW: '600', style: 'normal', tracking: 0.07,
    },
    {
      id: 'serif', zh: '杂志衬线', en: 'Editorial Serif', sample: '42.8km',
      family: '"Georgia", "Songti SC", "Hiragino Mincho ProN", "STSong", "SimSun", "Times New Roman", serif',
      w: '700', labelW: '600', style: 'normal', tracking: 0,
    },
    {
      id: 'editorialItalic', zh: '优雅斜衬', en: 'Vogue Italic', sample: '42.8km',
      family: '"Palatino Linotype", "Palatino", "Baskerville", "Book Antiqua", "Georgia", "Songti SC", "SimSun", serif',
      w: '700', labelW: '400', style: 'italic', tracking: 0.02,
    },
    {
      id: 'kaiti', zh: '中式楷韵', en: 'Chinese Kai', sample: '骑行 42.8',
      family: '"STKaiti", "KaiTi", "Kaiti SC", "BiauKai", "Hiragino Mincho ProN", "Songti SC", "Georgia", serif',
      w: '700', labelW: '600', style: 'normal', tracking: 0.02,
    },
    {
      id: 'script', zh: '手写签名', en: 'Signature Script', sample: 'Ride 42.8',
      family: '"Segoe Script", "Segoe Print", "Snell Roundhand", "Bradley Hand", "Marker Felt", "Zapfino", "KaiTi", cursive',
      w: '700', labelW: '600', style: 'normal', tracking: 0.01,
    },
  ];

  function fontSpec(fontId) {
    return FONTS.find(f => f.id === fontId) || FONTS[0];
  }

  function setCanvasFont(ctx, fSpec, px, opts = {}) {
    const spec = fSpec || FONTS[0];
    const size = Math.max(8, Math.round(px));
    const role = opts.role || 'value';
    let w = opts.weight || (role === 'label' ? (spec.labelW || '600') : (spec.w || '700'));
    if (role === 'label' && spec.w === '300') w = '300';
    const isItalic = opts.italic != null ? !!opts.italic : (spec.style === 'italic');
    ctx.font = `${isItalic ? 'italic ' : ''}${w} ${size}px ${spec.family}`;
    const trk = opts.tracking != null ? opts.tracking : (spec.tracking || 0);
    if ('letterSpacing' in ctx) {
      ctx.letterSpacing = trk ? `${(trk * size).toFixed(1)}px` : '0px';
    }
  }

  function haversineM(aLat, aLon, bLat, bLon) {
    const rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad;
    const dLon = (bLon - aLon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function validLatLon(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  }

  function stemName(name) {
    return String(name || 'Activity').replace(/\.(fit|gpx)$/i, '').trim() || 'Activity';
  }

  function getFitApi(fitMod) {
    if (fitMod) return fitMod;
    if (typeof FIT !== 'undefined') return FIT;
    if (typeof require === 'function') {
      try { return require('./fit.js'); } catch { /* ignore */ }
    }
    return null;
  }

  function getGpxApi(gpxMod) {
    if (gpxMod) return gpxMod;
    if (typeof GPX !== 'undefined') return GPX;
    if (typeof require === 'function') {
      try { return require('./gpx.js'); } catch { /* ignore */ }
    }
    return null;
  }

  function normalizeCps(rawCps, pts) {
    if (!Array.isArray(rawCps) || !rawCps.length || !pts.length) return [];
    const step = pts.length > 4000 ? Math.ceil(pts.length / 4000) : 1;
    const out = [];
    rawCps.forEach((raw, k) => {
      if (!raw) return;
      const hasLL = validLatLon(raw.lat, raw.lon);
      const hasDist = raw.distM != null && Number.isFinite(raw.distM);
      if (!hasLL && !hasDist) return;

      let bestIdx = 0, bestScore = Infinity;
      if (hasLL) {
        for (let i = 0; i < pts.length; i += step) {
          const p = pts[i];
          if (!validLatLon(p.lat, p.lon)) continue;
          const d = haversineM(raw.lat, raw.lon, p.lat, p.lon);
          if (d < bestScore) { bestScore = d; bestIdx = i; }
        }
        const lo = Math.max(0, bestIdx - step * 2), hi = Math.min(pts.length - 1, bestIdx + step * 2);
        for (let i = lo; i <= hi; i++) {
          const p = pts[i];
          if (!validLatLon(p.lat, p.lon)) continue;
          const d = haversineM(raw.lat, raw.lon, p.lat, p.lon);
          if (d < bestScore) { bestScore = d; bestIdx = i; }
        }
        if (bestScore > 5000 && Number.isFinite(bestScore)) return;
      } else {
        for (let i = 0; i < pts.length; i++) {
          if (pts[i].distM == null) continue;
          const d = Math.abs(pts[i].distM - raw.distM);
          if (d < bestScore) { bestScore = d; bestIdx = i; }
        }
      }

      const ref = pts[bestIdx];
      const lat = hasLL ? raw.lat : ref?.lat;
      const lon = hasLL ? raw.lon : ref?.lon;
      if (!validLatLon(lat, lon)) return;
      const type = String(raw.type || 'generic').toLowerCase();
      out.push({
        id: 'cp-' + k,
        idx: bestIdx,
        lat,
        lon,
        ele: raw.ele != null && Number.isFinite(raw.ele) ? raw.ele : (ref?.ele ?? null),
        name: String(raw.name || '').trim() || ('CP' + (out.length + 1)),
        type,
        enabled: !TURN_CP_TYPES.has(type),
        manual: !!raw.manual,
      });
    });
    out.sort((a, b) => a.idx - b.idx);
    return out;
  }

  function finalizeTrack(meta) {
    const pts = meta.pts || [];
    if (!pts.length && !meta.summaryStats) throw new Error('文件无有效轨迹点');
    let hasGps = false, hasEle = false, hasTime = false, hasPower = false, hasHr = false, hasCad = false, hasSpeed = false, hasTemp = false;
    for (const p of pts) {
      if (validLatLon(p.lat, p.lon)) hasGps = true;
      if (p.ele != null && Number.isFinite(p.ele)) hasEle = true;
      if (p.ts != null && Number.isFinite(p.ts)) hasTime = true;
      if (p.pw != null && Number.isFinite(p.pw)) hasPower = true;
      if (p.hr != null && Number.isFinite(p.hr) && p.hr > 0) hasHr = true;
      if (p.cad != null && Number.isFinite(p.cad) && p.cad > 0) hasCad = true;
      if (p.spd != null && Number.isFinite(p.spd)) hasSpeed = true;
      if (p.temp != null && Number.isFinite(p.temp)) hasTemp = true;
    }
    const ss = meta.summaryStats;
    if (ss) {
      if (ss.elevGain != null) hasEle = true;
      if (ss.moveTimeSec != null) hasTime = true;
      if (ss.avgPower != null) hasPower = true;
      if (ss.avgHr != null) hasHr = true;
      if (ss.avgCadence != null) hasCad = true;
      if (ss.avgSpeedKmh != null) hasSpeed = true;
      if (ss.avgTempC != null) hasTemp = true;
    }
    if (meta.avgTemp != null && Number.isFinite(meta.avgTemp)) hasTemp = true;
    return {
      kind: meta.kind,
      name: meta.name || '',
      title: meta.title || stemName(meta.name),
      sport: meta.sport || 'cycling',
      calories: meta.calories ?? null,
      avgTemp: meta.avgTemp ?? null,
      locationName: meta.locationName || '',
      locationRegion: meta.locationRegion || '',
      pts,
      cps: normalizeCps(meta.rawCps || [], pts),
      summaryStats: ss || null,
      dbStats: meta.dbStats || null,
      activityId: meta.activityId || null,
      hasGps,
      hasEle,
      hasTime,
      hasPower,
      hasHr,
      hasCad,
      hasSpeed,
      hasTemp,
    };
  }

  function parseFitTrack(u8, fileName, fitMod) {
    const api = getFitApi(fitMod);
    if (!api || typeof api.stickerData !== 'function') throw new Error('FIT 解析模块未就绪');
    const bytes = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
    const d = api.stickerData(bytes);
    if (!d.pts || !d.pts.length) throw new Error('FIT 文件无有效记录点');
    return finalizeTrack({
      kind: 'fit',
      name: fileName || 'activity.fit',
      title: d.sportName || stemName(fileName),
      sport: d.sport || 'cycling',
      calories: d.calories,
      avgTemp: d.avgTemp ?? null,
      pts: d.pts,
      rawCps: d.coursePoints || [],
    });
  }

  function parseGpxTrack(xmlText, fileName, gpxMod) {
    const api = getGpxApi(gpxMod);
    if (!api || typeof api.parse !== 'function') throw new Error('GPX 解析模块未就绪');
    const parsed = api.parse(xmlText);
    const pts = (parsed.points || []).map((p, idx) => ({
      idx,
      segIdx: p.segIdx ?? 0,
      ts: p.ts ?? null,
      lat: p.lat,
      lon: p.lon,
      ele: p.ele ?? null,
      distM: p.cumKm != null ? p.cumKm * 1000 : null,
      spd: p.spd ?? null,
      hr: p.hr ?? null,
      cad: p.cad ?? null,
      pw: p.pw ?? null,
      temp: p.temp ?? null,
    }));
    const sportRaw = String(parsed.sport || '').toLowerCase();
    let sport = 'cycling';
    if (sportRaw.includes('run')) sport = 'running';
    else if (sportRaw.includes('walk')) sport = 'walking';
    else if (sportRaw.includes('hik')) sport = 'hiking';
    else if (sportRaw.includes('swim')) sport = 'swimming';
    else if (sportRaw.includes('work') || sportRaw.includes('train') || sportRaw.includes('yoga') || sportRaw.includes('crossfit')) sport = 'workout';
    return finalizeTrack({
      kind: 'gpx',
      name: fileName || 'route.gpx',
      title: parsed.name || stemName(fileName),
      sport,
      calories: null,
      pts,
      rawCps: parsed.waypoints || [],
    });
  }

  // 解析本地数据库活动记录（/api/sticker/activity 返回 { activity, streams, dbStats }）
  function parseDbActivity(payload) {
    const act = payload && payload.activity;
    if (!act) throw new Error('活动数据为空');
    const streams = payload.streams || {};
    const typeRaw = String(act.type || '').toLowerCase();
    let sport = 'cycling';
    if (typeRaw.includes('run')) sport = 'running';
    else if (typeRaw.includes('walk')) sport = 'walking';
    else if (typeRaw.includes('hike')) sport = 'hiking';
    else if (typeRaw.includes('swim')) sport = 'swimming';
    else if (typeRaw.includes('work') || typeRaw.includes('weight') || typeRaw.includes('crossfit') || typeRaw.includes('yoga') || typeRaw.includes('train')) sport = 'workout';

    const startMs = Date.parse(act.start_date || act.start_date_local || '');
    const startUnix = Number.isFinite(startMs) ? Math.round(startMs / 1000) : null;
    const latlngArr = streams.latlng?.data || [];
    const timeArr = streams.time?.data || [];
    const distArr = streams.distance?.data || [];
    const altArr = streams.altitude?.data || [];
    const velArr = streams.velocity_smooth?.data || [];
    const pwArr = streams.watts?.data || [];
    const hrArr = streams.heartrate?.data || [];
    const cadArr = streams.cadence?.data || [];
    const tempArr = streams.temp?.data || [];
    const n = Math.max(latlngArr.length, timeArr.length, distArr.length, altArr.length, pwArr.length, hrArr.length, tempArr.length);

    const pts = [];
    for (let i = 0; i < n; i++) {
      const ll = latlngArr[i];
      const lat = Array.isArray(ll) && Number.isFinite(ll[0]) ? ll[0] : null;
      const lon = Array.isArray(ll) && Number.isFinite(ll[1]) ? ll[1] : null;
      const tSec = timeArr[i];
      pts.push({
        idx: i,
        ts: (startUnix != null && tSec != null && Number.isFinite(tSec)) ? startUnix + tSec : null,
        lat,
        lon,
        ele: altArr[i] != null && Number.isFinite(altArr[i]) ? altArr[i] : null,
        distM: distArr[i] != null && Number.isFinite(distArr[i]) ? distArr[i] : null,
        spd: velArr[i] != null && Number.isFinite(velArr[i]) ? velArr[i] : null,
        pw: pwArr[i] != null && Number.isFinite(pwArr[i]) ? pwArr[i] : null,
        hr: hrArr[i] != null && Number.isFinite(hrArr[i]) ? hrArr[i] : null,
        cad: cadArr[i] != null && Number.isFinite(cadArr[i]) ? cadArr[i] : null,
        temp: tempArr[i] != null && Number.isFinite(tempArr[i]) ? tempArr[i] : null,
      });
    }

    const distKm = Number(act.distance || 0) / 1000;
    const moveSec = act.moving_time != null ? Math.round(Number(act.moving_time)) : null;
    const elapsedSec = act.elapsed_time != null ? Math.round(Number(act.elapsed_time)) : moveSec;
    const avgSpdKmh = act.average_speed != null && Number(act.average_speed) > 0
      ? Number(act.average_speed) * 3.6
      : (moveSec > 0 && distKm > 0 ? distKm / (moveSec / 3600) : null);
    const avgPaceSec = (moveSec > 0 && distKm > 0.01) ? moveSec / distKm : null;
    const summaryStats = {
      i0: 0,
      i1: Math.max(0, pts.length - 1),
      pointCount: pts.length,
      startUnix,
      endUnix: startUnix != null && elapsedSec != null ? startUnix + elapsedSec : startUnix,
      distanceKm: distKm,
      elapsedSec,
      moveTimeSec: moveSec,
      avgSpeedKmh: avgSpdKmh,
      maxSpeedKmh: act.max_speed ? Number(act.max_speed) * 3.6 : null,
      avgPaceSec,
      elevGain: act.total_elevation_gain != null ? Math.round(Number(act.total_elevation_gain)) : null,
      elevLoss: null,
      minEle: null,
      maxEle: null,
      avgGradePct: null,
      avgPower: act.average_watts != null ? Math.round(Number(act.average_watts)) : null,
      maxPower: null,
      workKj: act.kilojoules != null ? Math.round(Number(act.kilojoules)) : null,
      avgHr: act.average_heartrate != null ? Math.round(Number(act.average_heartrate)) : null,
      maxHr: act.max_heartrate != null ? Math.round(Number(act.max_heartrate)) : null,
      avgCadence: act.average_cadence != null ? Math.round(Number(act.average_cadence)) : null,
      calories: act.kilojoules != null ? Math.round(Number(act.kilojoules)) : null,
      avgTempC: act.average_temp != null && Number.isFinite(Number(act.average_temp)) ? Math.round(Number(act.average_temp) * 10) / 10 : null,
      segments: [],
      profile: [],
      cps: [],
    };

    return finalizeTrack({
      kind: 'db',
      name: (act.name || `activity-${act.id}`) + '.db',
      title: act.name || `Activity #${act.id}`,
      sport,
      calories: summaryStats.calories,
      avgTemp: summaryStats.avgTempC,
      pts,
      summaryStats,
      dbStats: payload.dbStats || null,
      activityId: act.id,
    });
  }

  // ---- 赛段区间精确重算（支持任意 [i0, i1] 裁切，跨断点不虚增）----
  function computeStats(track, rawI0 = 0, rawI1 = null, opts = {}) {
    const pts = track && track.pts ? track.pts : [];
    const hasGainOvr = opts.elevGainOverride != null && opts.elevGainOverride !== '' && Number.isFinite(Number(opts.elevGainOverride));
    const hasMaxEleOvr = opts.maxEleOverride != null && opts.maxEleOverride !== '' && Number.isFinite(Number(opts.maxEleOverride));
    const hasTempOvr = opts.tempOverride != null && opts.tempOverride !== '' && Number.isFinite(Number(opts.tempOverride));
    if (!pts.length && track && track.summaryStats) {
      const base = { ...track.summaryStats, dbStats: track.dbStats || null };
      const rawMaxEle = base.maxEle ?? null;
      return {
        ...base,
        elevGain: hasGainOvr ? Math.max(0, Math.round(Number(opts.elevGainOverride))) : base.elevGain,
        maxEle: hasMaxEleOvr ? Math.round(Number(opts.maxEleOverride)) : base.maxEle,
        avgTempC: hasTempOvr ? Math.round(Number(opts.tempOverride) * 10) / 10 : (base.avgTempC ?? track.avgTemp ?? null),
        _rawMinEle: base.minEle ?? null,
        _rawMaxEle: rawMaxEle,
        elevGainOverridden: hasGainOvr,
        maxEleOverridden: hasMaxEleOvr,
        eleCalibrated: !!track.eleCalibrated,
      };
    }
    if (!pts.length) throw new Error('无轨迹点可统计');
    const gapSec = opts.gapSec ?? GAP_SEC;
    const i0 = Math.max(0, Math.min(pts.length - 1, Math.floor(rawI0) || 0));
    const i1 = Math.max(i0, Math.min(pts.length - 1, rawI1 == null ? pts.length - 1 : Math.floor(rawI1)));

    const moveThreshold = (track.sport === 'running' || track.sport === 'walking' || track.sport === 'hiking') ? 0.35 : 0.5;
    let distM = 0;
    let moveSec = 0;
    let activeSpanSec = 0;
    let maxSpdMs = 0;
    let elevGain = 0;
    let elevLoss = 0;
    let pendingEle = 0;
    let minEle = null;
    let maxEle = null;
    let startEle = null;
    let endEle = null;

    let pwSum = 0, pwW = 0, maxPower = null, workJ = 0;
    let hrSum = 0, hrW = 0, maxHr = null;
    let cadSum = 0, cadW = 0;
    let tempSum = 0, tempW = 0, minTempC = null, maxTempC = null;

    const profile = [];
    const segments = [];
    let curSeg = [];

    const first = pts[i0], last = pts[i1];
    const hasTime = first.ts != null && last.ts != null;
    const elapsedSec = hasTime ? Math.max(0, last.ts - first.ts) : null;

    let prev = null;
    let prevGps = null;
    let lastValidEle = null;
    let lastDistM = null;
    let pendingGpsM = 0;
    const cumKmAt = new Map();
    const useStreamsDist = track.kind === 'fit' || track.kind === 'db';

    for (let i = i0; i <= i1; i++) {
      const p = pts[i];
      const hasCoord = validLatLon(p.lat, p.lon);
      const dtRaw = (prev && p.ts != null && prev.ts != null) ? (p.ts - prev.ts) : null;
      const segChanged = prev != null && p.segIdx != null && prev.segIdx != null && p.segIdx !== prev.segIdx;
      let isSegBreak = segChanged;
      if (!isSegBreak && prev != null && dtRaw != null && dtRaw >= gapSec) {
        if (useStreamsDist) {
          isSegBreak = true;
        } else {
          const hopM = (hasCoord && prevGps) ? haversineM(prevGps.lat, prevGps.lon, p.lat, p.lon) : 0;
          const approxSpd = dtRaw > 0 ? hopM / dtRaw : 0;
          if (dtRaw >= 600 || approxSpd < moveThreshold) isSegBreak = true;
        }
      }

      if (isSegBreak) {
        if (pendingGpsM > 0) { distM += pendingGpsM; pendingGpsM = 0; }
        if (curSeg.length) { segments.push(curSeg); curSeg = []; }
        pendingEle = 0;
        lastValidEle = null;
        prevGps = null;
        lastDistM = null;
      }

      let stepM = 0;
      let dt = 0;
      if (prev && !isSegBreak) {
        const gpsHop = (() => {
          if (!hasCoord || !prevGps) return 0;
          const rawDm = haversineM(prevGps.lat, prevGps.lon, p.lat, p.lon);
          if (p.ts != null && prev.ts != null) {
            const rawDt = p.ts - prev.ts;
            if (rawDt <= 5 && rawDm > 500) return 0;
          }
          return rawDm;
        })();

        if (useStreamsDist) {
          if (p.distM != null && lastDistM != null && p.distM >= lastDistM) {
            stepM = p.distM - lastDistM;
            pendingGpsM = 0;
            lastDistM = p.distM;
          } else if (p.distM != null && lastDistM == null) {
            stepM = pendingGpsM;
            pendingGpsM = 0;
            lastDistM = p.distM;
          } else {
            pendingGpsM += gpsHop;
          }
        } else {
          stepM = gpsHop;
        }
        distM += stepM;

        if (p.ts != null && prev.ts != null && p.ts > prev.ts) {
          dt = p.ts - prev.ts;
          activeSpanSec += dt;
          const v = p.spd != null ? p.spd : (stepM / dt);
          const indoorActive = !track.hasGps && p.spd == null && ((p.pw != null && p.pw > 0) || (p.cad != null && p.cad > 0));
          if (v >= moveThreshold || indoorActive) moveSec += dt;
          if (v > maxSpdMs && v < 40) maxSpdMs = v;
        }
      } else if (p.spd != null && p.spd > maxSpdMs && p.spd < 40) {
        maxSpdMs = p.spd;
      }

      if (hasCoord) {
        const jumpBad = prevGps && p.ts != null && prev?.ts != null && !isSegBreak
          && (p.ts - prev.ts) <= 5 && haversineM(prevGps.lat, prevGps.lon, p.lat, p.lon) > 500;
        if (!jumpBad) {
          curSeg.push({ lat: p.lat, lon: p.lon, ele: p.ele, ts: p.ts, idx: p.idx ?? i });
          prevGps = p;
        }
      }

      if (p.ele != null && Number.isFinite(p.ele)) {
        if (startEle === null) startEle = p.ele;
        endEle = p.ele;
        if (minEle === null || p.ele < minEle) minEle = p.ele;
        if (maxEle === null || p.ele > maxEle) maxEle = p.ele;
        if (lastValidEle !== null) {
          pendingEle += p.ele - lastValidEle;
          if (pendingEle >= ELE_THRESHOLD) { elevGain += pendingEle; pendingEle = 0; }
          else if (pendingEle <= -ELE_THRESHOLD) { elevLoss += -pendingEle; pendingEle = 0; }
        }
        lastValidEle = p.ele;
        profile.push({ distKm: (distM + pendingGpsM) / 1000, ele: p.ele, breakBefore: isSegBreak });
      }

      const w = dt > 0 ? Math.min(dt, 10) : 1;
      if (p.pw != null && Number.isFinite(p.pw) && p.pw >= 0 && p.pw < 3000) {
        pwSum += p.pw * w;
        pwW += w;
        if (dt > 0) workJ += p.pw * Math.min(dt, 10);
        if (maxPower === null || p.pw > maxPower) maxPower = Math.round(p.pw);
      }
      if (p.hr != null && Number.isFinite(p.hr) && p.hr > 20 && p.hr < 250) {
        hrSum += p.hr * w;
        hrW += w;
        if (maxHr === null || p.hr > maxHr) maxHr = Math.round(p.hr);
      }
      if (p.cad != null && Number.isFinite(p.cad) && p.cad > 0 && p.cad < 300) {
        cadSum += p.cad * w;
        cadW += w;
      }
      if (p.temp != null && Number.isFinite(p.temp) && p.temp > -60 && p.temp < 70) {
        tempSum += p.temp * w;
        tempW += w;
        if (minTempC === null || p.temp < minTempC) minTempC = p.temp;
        if (maxTempC === null || p.temp > maxTempC) maxTempC = p.temp;
      }

      if (p.distM != null && lastDistM == null) lastDistM = p.distM;
      cumKmAt.set(i, (distM + pendingGpsM) / 1000);
      prev = p;
    }
    if (pendingGpsM > 0) distM += pendingGpsM;
    if (curSeg.length) segments.push(curSeg);

    const cps = (track.cps || [])
      .filter(cp => cp && cp.enabled !== false && cp.idx >= i0 && cp.idx <= i1)
      .map(cp => ({
        ...cp,
        segKm: cumKmAt.has(cp.idx) ? cumKmAt.get(cp.idx) : 0,
      }))
      .sort((a, b) => a.idx - b.idx);

    const fullRange = i0 === 0 && i1 === pts.length - 1;
    const ss = fullRange ? track.summaryStats : null;
    const distanceKm = ss ? ss.distanceKm : (distM / 1000);
    const effectiveTimeSec = hasTime ? (moveSec > 0 ? moveSec : activeSpanSec) : (ss?.moveTimeSec ?? null);
    const avgSpeedKmh = ss?.avgSpeedKmh ?? ((effectiveTimeSec && effectiveTimeSec > 0 && distanceKm > 0)
      ? (distanceKm * 1000 / effectiveTimeSec) * 3.6 : null);
    const avgPaceSec = ss?.avgPaceSec ?? ((effectiveTimeSec && effectiveTimeSec > 0 && distanceKm > 0.01)
      ? effectiveTimeSec / distanceKm : null);
    const avgGradePct = (distM >= 50 && startEle != null && endEle != null)
      ? ((endEle - startEle) / distM) * 100 : null;

    let calories = null;
    if (fullRange && track.calories != null) {
      calories = track.calories;
    } else if (workJ > 0) {
      calories = Math.round(workJ / 1000);
    } else if (track.calories != null && pts.length > 1 && effectiveTimeSec != null) {
      const fullSpan = Math.max(1, (pts[pts.length - 1].ts ?? 0) - (pts[0].ts ?? 0));
      calories = Math.round(track.calories * Math.min(1, (elapsedSec || effectiveTimeSec) / fullSpan));
    }

    const rawElevGain = (!track.eleCalibrated && ss?.elevGain != null)
      ? ss.elevGain
      : (minEle != null ? Math.round(elevGain) : null);
    const rawMinEle = minEle != null ? Math.round(minEle) : null;
    const rawMaxEle = maxEle != null ? Math.round(maxEle) : null;

    return {
      i0,
      i1,
      pointCount: i1 - i0 + 1,
      startUnix: first.ts ?? ss?.startUnix ?? null,
      endUnix: last.ts ?? ss?.endUnix ?? null,
      distanceKm,
      elapsedSec: ss?.elapsedSec ?? elapsedSec,
      moveTimeSec: ss?.moveTimeSec ?? (hasTime ? Math.round(moveSec || activeSpanSec) : null),
      avgSpeedKmh,
      maxSpeedKmh: ss?.maxSpeedKmh ?? (maxSpdMs > 0 ? maxSpdMs * 3.6 : null),
      avgPaceSec,
      elevGain: hasGainOvr ? Math.max(0, Math.round(Number(opts.elevGainOverride))) : rawElevGain,
      elevLoss: minEle != null ? Math.round(elevLoss) : null,
      minEle: rawMinEle,
      maxEle: hasMaxEleOvr ? Math.round(Number(opts.maxEleOverride)) : rawMaxEle,
      _rawMinEle: rawMinEle,
      _rawMaxEle: rawMaxEle,
      elevGainOverridden: hasGainOvr,
      maxEleOverridden: hasMaxEleOvr,
      eleCalibrated: !!track.eleCalibrated,
      avgGradePct,
      avgPower: ss?.avgPower ?? (pwW > 0 ? Math.round(pwSum / pwW) : null),
      maxPower,
      workKj: ss?.workKj ?? (workJ > 0 ? Math.round(workJ / 1000) : null),
      avgHr: ss?.avgHr ?? (hrW > 0 ? Math.round(hrSum / hrW) : null),
      maxHr,
      avgCadence: ss?.avgCadence ?? (cadW > 0 ? Math.round(cadSum / cadW) : null),
      calories,
      avgTempC: hasTempOvr ? Math.round(Number(opts.tempOverride) * 10) / 10 : (tempW > 0 ? Math.round((tempSum / tempW) * 10) / 10 : (ss?.avgTempC ?? track.avgTemp ?? null)),
      minTempC,
      maxTempC,
      segments,
      profile,
      cps,
      cumKmAt,
      dbStats: track.dbStats || null,
    };
  }

  function indexAtSegKm(track, i0 = 0, i1 = null, targetKm = 0, cumKmAt = null) {
    const pts = (track && track.pts) || [];
    if (!pts.length) return 0;
    const a = Math.max(0, Math.min(pts.length - 1, Math.floor(i0) || 0));
    const b = Math.max(a, Math.min(pts.length - 1, i1 == null ? pts.length - 1 : Math.floor(i1)));
    const want = Math.max(0, Number(targetKm) || 0);
    const map = cumKmAt instanceof Map ? cumKmAt : computeStats(track, a, b).cumKmAt;
    let bestIdx = a;
    let bestDiff = Infinity;
    for (let i = a; i <= b; i++) {
      const k = map && map.has(i) ? map.get(i) : 0;
      const d = Math.abs(k - want);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  // ---- 轨迹累计里程与手动海拔校准（GPX / FIT / 骑行库通用）----
  function buildCumKmList(track, gapSec = GAP_SEC) {
    const pts = (track && track.pts) || [];
    const n = pts.length;
    const out = new Array(n);
    if (!n) return out;
    const moveThreshold = (track.sport === 'running' || track.sport === 'walking' || track.sport === 'hiking') ? 0.35 : 0.5;
    const useStreamsDist = track.kind === 'fit' || track.kind === 'db';
    let distM = 0;
    let pendingGpsM = 0;
    let prev = null;
    let prevGps = null;
    let lastDistM = null;

    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const hasCoord = validLatLon(p.lat, p.lon);
      const dtRaw = (prev && p.ts != null && prev.ts != null) ? (p.ts - prev.ts) : null;
      const segChanged = prev != null && p.segIdx != null && prev.segIdx != null && p.segIdx !== prev.segIdx;
      let isSegBreak = segChanged;
      if (!isSegBreak && prev != null && dtRaw != null && dtRaw >= gapSec) {
        if (useStreamsDist) {
          isSegBreak = true;
        } else {
          const hopM = (hasCoord && prevGps) ? haversineM(prevGps.lat, prevGps.lon, p.lat, p.lon) : 0;
          const approxSpd = dtRaw > 0 ? hopM / dtRaw : 0;
          if (dtRaw >= 600 || approxSpd < moveThreshold) isSegBreak = true;
        }
      }
      if (isSegBreak) {
        if (pendingGpsM > 0) { distM += pendingGpsM; pendingGpsM = 0; }
        prevGps = null;
        lastDistM = null;
      }
      let jumpBad = false;
      if (prev && !isSegBreak) {
        let gpsHop = 0;
        if (hasCoord && prevGps) {
          const rawDm = haversineM(prevGps.lat, prevGps.lon, p.lat, p.lon);
          if (p.ts != null && prev.ts != null && (p.ts - prev.ts) <= 5 && rawDm > 500) {
            jumpBad = true;
          } else {
            gpsHop = rawDm;
          }
        }
        let stepM = 0;
        if (useStreamsDist) {
          if (p.distM != null && lastDistM != null && p.distM >= lastDistM) {
            stepM = p.distM - lastDistM;
            pendingGpsM = 0;
            lastDistM = p.distM;
          } else if (p.distM != null && lastDistM == null) {
            stepM = pendingGpsM;
            pendingGpsM = 0;
            lastDistM = p.distM;
          } else {
            pendingGpsM += gpsHop;
          }
        } else {
          stepM = gpsHop;
        }
        distM += stepM;
      }
      if (hasCoord && !jumpBad) prevGps = p;
      if (p.distM != null && lastDistM == null) lastDistM = p.distM;
      out[i] = (distM + pendingGpsM) / 1000;
      prev = p;
    }
    return out;
  }

  function rangeIndexBounds(cumKm, startKm = 0, endKm = null) {
    const totalKm = cumKm.length ? cumKm[cumKm.length - 1] : 0;
    const loKm = Math.max(0, Number.isFinite(Number(startKm)) ? Number(startKm) : 0);
    const hiKm = (endKm == null || endKm === '') ? totalKm : Number(endKm);
    if (!Number.isFinite(hiKm)) throw new Error('无效的终点里程');
    if (hiKm < loKm) throw new Error('终点里程不能小于起点里程');
    const eps = 1e-6;
    let firstIn = -1, lastIn = -1;
    for (let i = 0; i < cumKm.length; i++) {
      const k = cumKm[i];
      if (k >= loKm - eps && k <= hiKm + eps) {
        if (firstIn < 0) firstIn = i;
        lastIn = i;
      }
    }
    return { loKm, hiKm, totalKm, firstIn, lastIn };
  }

  function elevationInfo(track, maxSamples = 500) {
    const pts = (track && track.pts) || [];
    if (!pts.length) {
      return { points: 0, totalKm: 0, hasEle: false, minEle: null, maxEle: null, gain: 0, loss: 0, samples: [] };
    }
    const cumKm = buildCumKmList(track);
    const totalKm = cumKm[pts.length - 1] || 0;
    let minEle = null, maxEle = null, hasEle = false;
    for (const p of pts) {
      if (p.ele == null || !Number.isFinite(p.ele)) continue;
      hasEle = true;
      if (minEle === null || p.ele < minEle) minEle = p.ele;
      if (maxEle === null || p.ele > maxEle) maxEle = p.ele;
    }
    const st = computeStats(track, 0, pts.length - 1);
    const n = Math.max(2, Math.floor(maxSamples) || 500);
    const samples = [];
    if (pts.length <= n) {
      for (let i = 0; i < pts.length; i++) {
        samples.push({ cumKm: cumKm[i], ele: pts[i].ele ?? null, ts: pts[i].ts ?? null });
      }
    } else {
      for (let i = 0; i < n; i++) {
        const idx = Math.round(i * (pts.length - 1) / (n - 1));
        samples.push({ cumKm: cumKm[idx], ele: pts[idx].ele ?? null, ts: pts[idx].ts ?? null });
      }
    }
    return {
      points: pts.length,
      totalKm,
      hasEle,
      minEle,
      maxEle,
      gain: st.elevGain ?? 0,
      loss: st.elevLoss ?? 0,
      samples,
    };
  }

  function edgeElevations(track, startKm = 0, endKm = null) {
    const pts = (track && track.pts) || [];
    if (!pts.length) return { startEle: null, endEle: null, pointCount: 0, totalKm: 0 };
    const cumKm = buildCumKmList(track);
    const b = rangeIndexBounds(cumKm, startKm, endKm);
    if (b.firstIn < 0) return { startEle: null, endEle: null, pointCount: 0, totalKm: b.totalKm };
    let startEle = null, endEle = null;
    for (let i = b.firstIn - 1; i >= 0; i--) {
      if (pts[i].ele != null && Number.isFinite(pts[i].ele)) { startEle = pts[i].ele; break; }
    }
    if (startEle == null) {
      for (let i = b.firstIn; i <= b.lastIn; i++) {
        if (pts[i].ele != null && Number.isFinite(pts[i].ele)) { startEle = pts[i].ele; break; }
      }
    }
    for (let i = b.lastIn + 1; i < pts.length; i++) {
      if (pts[i].ele != null && Number.isFinite(pts[i].ele)) { endEle = pts[i].ele; break; }
    }
    if (endEle == null) {
      for (let i = b.lastIn; i >= b.firstIn; i--) {
        if (pts[i].ele != null && Number.isFinite(pts[i].ele)) { endEle = pts[i].ele; break; }
      }
    }
    return { startEle, endEle, pointCount: b.lastIn - b.firstIn + 1, totalKm: b.totalKm };
  }

  function kmRangeForIndices(track, i0 = 0, i1 = null) {
    const pts = (track && track.pts) || [];
    if (!pts.length) return null;
    const cumKm = buildCumKmList(track);
    const a = Math.max(0, Math.min(pts.length - 1, Math.floor(i0) || 0));
    const b = Math.max(a, Math.min(pts.length - 1, i1 == null ? pts.length - 1 : Math.floor(i1)));
    return { startKm: cumKm[a], endKm: cumKm[b] };
  }

  function manualCalibrateElevation(track, opts = {}) {
    const pts = (track && track.pts) || [];
    if (!pts.length) return { count: 0, totalKm: 0 };
    const cumKm = buildCumKmList(track);
    const { startKm = 0, endKm = null, mode = 'interp', startEle = null, endEle = null, offsetM = 0 } = opts || {};
    const b = rangeIndexBounds(cumKm, startKm, endKm);
    if (b.firstIn < 0) return { count: 0, totalKm: b.totalKm };

    let delta = 0, sEle = null, eEle = null;
    if (mode === 'offset') {
      delta = Number(offsetM);
      if (!Number.isFinite(delta)) throw new Error('无效的海拔偏移值');
    } else {
      sEle = (startEle != null && startEle !== '' && Number.isFinite(Number(startEle))) ? Number(startEle) : null;
      eEle = (endEle != null && endEle !== '' && Number.isFinite(Number(endEle))) ? Number(endEle) : null;
      if (sEle == null && eEle == null) throw new Error('请输入起点或终点海拔');
    }

    const span = b.hiKm - b.loKm;
    const updates = [];
    for (let i = b.firstIn; i <= b.lastIn; i++) {
      const p = pts[i];
      let val;
      if (mode === 'offset') {
        if (p.ele == null || !Number.isFinite(p.ele)) continue;
        val = p.ele + delta;
      } else {
        if (sEle != null && eEle == null) val = sEle;
        else if (eEle != null && sEle == null) val = eEle;
        else if (span <= 1e-9) val = sEle;
        else {
          const frac = Math.max(0, Math.min(1, (cumKm[i] - b.loKm) / span));
          val = sEle + (eEle - sEle) * frac;
        }
      }
      updates.push({ idx: i, ele: Math.round(val * 10) / 10 });
    }
    if (!updates.length) return { count: 0, totalKm: b.totalKm };

    if (!track._origEles) {
      track._origEles = pts.map(p => (p.ele != null && Number.isFinite(p.ele) ? p.ele : null));
    }
    if (!track._origCpEleMap && Array.isArray(track.cps)) {
      track._origCpEleMap = new Map(track.cps.map(c => [c.id, (c && c.ele != null && Number.isFinite(c.ele)) ? c.ele : null]));
    }
    for (const u of updates) pts[u.idx].ele = u.ele;
    track.eleCalibrated = true;
    track.hasEle = pts.some(p => p.ele != null && Number.isFinite(p.ele));
    if (Array.isArray(track.cps)) {
      for (const cp of track.cps) {
        if (cp && cp.idx != null && pts[cp.idx] && pts[cp.idx].ele != null) {
          cp.ele = pts[cp.idx].ele;
        }
      }
    }
    const st = computeStats(track, 0, pts.length - 1);
    return {
      count: updates.length,
      totalKm: b.totalKm,
      gain: st.elevGain,
      loss: st.elevLoss,
      maxEle: st.maxEle,
    };
  }

  function restoreElevation(track) {
    if (!track || !Array.isArray(track._origEles)) return false;
    const pts = track.pts || [];
    for (let i = 0; i < pts.length && i < track._origEles.length; i++) {
      pts[i].ele = track._origEles[i];
    }
    if (Array.isArray(track.cps) && track._origCpEleMap instanceof Map) {
      for (const cp of track.cps) {
        if (cp && track._origCpEleMap.has(cp.id)) {
          cp.ele = track._origCpEleMap.get(cp.id);
        } else if (cp && cp.idx != null && pts[cp.idx]) {
          cp.ele = pts[cp.idx].ele ?? null;
        }
      }
    }
    delete track._origEles;
    delete track._origCpEleMap;
    track.eleCalibrated = false;
    track.hasEle = pts.some(p => p.ele != null && Number.isFinite(p.ele))
      || !!(track.summaryStats && track.summaryStats.elevGain != null);
    return true;
  }

  // ---- 指标文案与单位格式化 ----
  function fmtDuration(sec) {
    if (sec == null || !Number.isFinite(sec)) return '--';
    const s = Math.max(0, Math.round(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
    if (m > 0) return `${m}m ${String(r).padStart(2, '0')}s`;
    return `${r}s`;
  }

  function fmtPace(secPerUnit) {
    if (secPerUnit == null || !Number.isFinite(secPerUnit) || secPerUnit <= 0) return '--';
    const total = Math.round(secPerUnit);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  const METRIC_META = {
    distance:    { zh: '距离',       en: 'Distance' },
    time:        { zh: '移动时间',   en: 'Time' },
    elapsed:     { zh: '总历时',     en: 'Elapsed' },
    elevGain:    { zh: '累计爬升',   en: 'Elev Gain' },
    speed:       { zh: '平均速度',   en: 'Avg Speed' },
    pace:        { zh: '平均配速',   en: 'Pace' },
    avgPower:    { zh: '平均功率',   en: 'Avg Power' },
    avgHr:       { zh: '平均心率',   en: 'Avg HR' },
    avgCadence:  { zh: '平均踏频',   en: 'Avg Cadence' },
    avgGrade:    { zh: '净坡度',     en: 'Avg Grade' },
    maxEle:      { zh: '最高海拔',   en: 'Max Elev' },
    calories:    { zh: '消耗热量',   en: 'Calories' },
    co2Saved:    { zh: '减少碳排',   en: 'CO2 Saved' },
    avgTemp:     { zh: '温度',       en: 'Temp' },
    yearTotalKm: { zh: '今年累计',   en: 'YTD Dist' },
    yearCount:   { zh: '今年次数',   en: 'YTD Rides' },
    monthTotalKm:{ zh: '本月累计',   en: 'Month Dist' },
  };

  function metricLabel(key, lang = 'zh') {
    const m = METRIC_META[key];
    if (!m) return key;
    return lang === 'en' ? m.en : m.zh;
  }

  function formatMetric(key, stats, opts = {}) {
    if (!stats) return null;
    const unit = opts.unit === 'imperial' ? 'imperial' : 'metric';
    const lang = opts.lang === 'en' ? 'en' : 'zh';
    const label = metricLabel(key, lang);
    const cadUnit = (opts.sport === 'running' || opts.sport === 'walking' || opts.sport === 'hiking') ? 'spm' : 'rpm';

    switch (key) {
      case 'distance': {
        const v = unit === 'imperial' ? stats.distanceKm * 0.621371 : stats.distanceKm;
        const u = unit === 'imperial' ? 'mi' : 'km';
        return { key, label, value: v.toFixed(v >= 100 ? 1 : 2), unit: u, text: `${v.toFixed(v >= 100 ? 1 : 2)} ${u}` };
      }
      case 'time': {
        if (stats.moveTimeSec == null) return null;
        const txt = fmtDuration(stats.moveTimeSec);
        return { key, label, value: txt, unit: '', text: txt };
      }
      case 'elapsed': {
        if (stats.elapsedSec == null) return null;
        const txt = fmtDuration(stats.elapsedSec);
        return { key, label, value: txt, unit: '', text: txt };
      }
      case 'elevGain': {
        if (stats.elevGain == null) return null;
        const v = unit === 'imperial' ? Math.round(stats.elevGain * 3.28084) : stats.elevGain;
        const u = unit === 'imperial' ? 'ft' : 'm';
        return { key, label, value: String(v), unit: u, text: `${v} ${u}` };
      }
      case 'speed': {
        if (stats.avgSpeedKmh == null) return null;
        const v = unit === 'imperial' ? stats.avgSpeedKmh * 0.621371 : stats.avgSpeedKmh;
        const u = unit === 'imperial' ? 'mph' : 'km/h';
        return { key, label, value: v.toFixed(1), unit: u, text: `${v.toFixed(1)} ${u}` };
      }
      case 'pace': {
        if (stats.avgPaceSec == null) return null;
        const sec = unit === 'imperial' ? stats.avgPaceSec / 0.621371 : stats.avgPaceSec;
        const u = unit === 'imperial' ? '/mi' : '/km';
        const v = fmtPace(sec);
        return { key, label, value: v, unit: u, text: `${v} ${u}` };
      }
      case 'avgPower': {
        if (stats.avgPower == null) return null;
        return { key, label, value: String(stats.avgPower), unit: 'W', text: `${stats.avgPower} W` };
      }
      case 'avgHr': {
        if (stats.avgHr == null) return null;
        return { key, label, value: String(stats.avgHr), unit: 'bpm', text: `${stats.avgHr} bpm` };
      }
      case 'avgCadence': {
        if (stats.avgCadence == null) return null;
        return { key, label, value: String(stats.avgCadence), unit: cadUnit, text: `${stats.avgCadence} ${cadUnit}` };
      }
      case 'avgGrade': {
        if (stats.avgGradePct == null) return null;
        const sign = stats.avgGradePct > 0.05 ? '+' : '';
        const val = `${sign}${stats.avgGradePct.toFixed(1)}%`;
        return { key, label, value: val, unit: '', text: val };
      }
      case 'maxEle': {
        if (stats.maxEle == null) return null;
        const v = unit === 'imperial' ? Math.round(stats.maxEle * 3.28084) : stats.maxEle;
        const u = unit === 'imperial' ? 'ft' : 'm';
        return { key, label, value: String(v), unit: u, text: `${v} ${u}` };
      }
      case 'calories': {
        if (stats.calories == null) return null;
        return { key, label, value: String(stats.calories), unit: 'kcal', text: `${stats.calories} kcal` };
      }
      case 'co2Saved': {
        if (!stats.distanceKm || stats.distanceKm <= 0) return null;
        // 对标 Strava 碳减排系数 (~0.2175 kg CO2 / km)
        const kg = (stats.distanceKm * 0.2175).toFixed(2);
        return { key, label, value: kg, unit: 'kg CO2', text: `${kg} kg CO2` };
      }
      case 'avgTemp': {
        if (stats.avgTempC == null) return null;
        const v = unit === 'imperial' ? Math.round(stats.avgTempC * 9 / 5 + 32) : Math.round(stats.avgTempC);
        const u = unit === 'imperial' ? '°F' : '°C';
        return { key, label, value: String(v), unit: u, text: `${v} ${u}` };
      }
      case 'yearTotalKm': {
        if (!stats.dbStats || stats.dbStats.yearKm == null) return null;
        const raw = Number(stats.dbStats.yearKm);
        const v = unit === 'imperial' ? raw * 0.621371 : raw;
        const u = unit === 'imperial' ? 'mi' : 'km';
        return { key, label: `${stats.dbStats.year || ''} ${label}`.trim(), value: v.toFixed(1), unit: u, text: `${v.toFixed(1)} ${u}` };
      }
      case 'yearCount': {
        if (!stats.dbStats || !stats.dbStats.yearCount) return null;
        const u = lang === 'en' ? 'rides' : '次';
        return { key, label, value: String(stats.dbStats.yearCount), unit: u, text: `${stats.dbStats.yearCount} ${u}` };
      }
      case 'monthTotalKm': {
        if (!stats.dbStats || stats.dbStats.monthKm == null) return null;
        const raw = Number(stats.dbStats.monthKm);
        const v = unit === 'imperial' ? raw * 0.621371 : raw;
        const u = unit === 'imperial' ? 'mi' : 'km';
        return { key, label, value: v.toFixed(1), unit: u, text: `${v.toFixed(1)} ${u}` };
      }
      default:
        return null;
    }
  }

  function resolveMetricList(stats, opts = {}) {
    const isFoot = opts.sport === 'running' || opts.sport === 'walking' || opts.sport === 'hiking';
    const speedKey = opts.speedMode === 'pace' ? 'pace'
      : opts.speedMode === 'speed' ? 'speed'
      : (isFoot ? 'pace' : 'speed');
    const order = Array.isArray(opts.metrics) && opts.metrics.length
      ? opts.metrics
      : ['distance', speedKey, 'time', 'elevGain', 'avgPower', 'avgHr'];
    const out = [];
    for (const rawKey of order) {
      const k = rawKey === 'speedOrPace' ? speedKey : rawKey;
      const item = formatMetric(k, stats, opts);
      if (item) out.push(item);
    }
    return out;
  }

  // ---- 预设版式定义（融合 Strava 全系列热门贴图风格，保留原 9 套 ID 向后兼容）----
  const PRESETS = [
    { id: 'classic',     zh: 'Strava 经典竖卡', en: 'Classic Stack' },
    { id: 'frostedCard', zh: '磨砂玻璃卡',      en: 'Frosted Card' },
    { id: 'magazine',    zh: '杂志大字海报',    en: 'Magazine Poster' },
    { id: 'pills',       zh: '胶囊气泡',        en: 'Bubble Pills' },
    { id: 'dotted',      zh: '点阵清单',        en: 'Dotted List' },
    { id: 'receipt',     zh: '运动小票',        en: 'Ride Receipt' },
    { id: 'medal',       zh: '赛事纪念牌',      en: 'Finisher Medal' },
    { id: 'cornerStamp', zh: '角标印章',        en: 'Corner Stamp' },
    { id: 'routeOnly',   zh: '纯轨迹轮廓',      en: 'Route Only' },
    { id: 'split',       zh: '左轨右数',        en: 'Route + Stats' },
    { id: 'leftRail',      zh: '左侧数据条',   en: 'Left Data Rail' },
    { id: 'rightRail',     zh: '右侧竖排',     en: 'Right Data Rail' },
    { id: 'bar',           zh: '底部横条',     en: 'Bottom Strip' },
    { id: 'minimalDual',   zh: '双行极简底栏', en: 'Minimal Dual Bar' },
    { id: 'stravaPro',     zh: 'Pro 宽幅条幅', en: 'Pro Banner' },
    { id: 'climb',         zh: '赛段爬坡剖面', en: 'Climb Profile' },
    { id: 'hud',           zh: 'HUD 仪表叠层', en: 'HUD Telemetry' },
    { id: 'badge',         zh: '极简角标',     en: 'Compact Badge' },
    { id: 'tempPill',      zh: '温度胶囊',     en: 'Temp Pill' },
    { id: 'timePill',      zh: '开始时间胶囊', en: 'Start Time Pill' },
    { id: 'locationStamp', zh: '地点印章',     en: 'Location Stamp' },
  ];

  const COLORS = [
    { id: '#fc4c02', zh: 'Strava 橙', en: 'Strava Orange', hex: '#fc4c02' },
    { id: '#ffffff', zh: '极光白',    en: 'Pure White',    hex: '#ffffff' },
    { id: '#06b6d4', zh: '电光青',    en: 'Electric Cyan', hex: '#06b6d4' },
    { id: '#22c55e', zh: '荧光绿',    en: 'Neon Green',    hex: '#22c55e' },
    { id: '#facc15', zh: '赛道黄',    en: 'Track Yellow',  hex: '#facc15' },
    { id: '#ec4899', zh: '品红',      en: 'Magenta',       hex: '#ec4899' },
    { id: 'elev',    zh: '海拔渐变',  en: 'Elev Gradient', hex: 'linear-gradient(135deg,#22c55e,#fc4c02,#ef4444)' },
  ];

  function normalizeHexColor(val) {
    if (typeof val !== 'string') return null;
    let s = val.trim();
    if (!s) return null;
    if (s.startsWith('#')) s = s.slice(1);
    if (/^[0-9a-fA-F]{3}$/.test(s)) {
      s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    }
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return '#' + s.toLowerCase();
  }

  function resolveRouteColor(raw) {
    if (raw === 'elev') return 'elev';
    return normalizeHexColor(raw) || '#fc4c02';
  }

  function colorLuminance(hex) {
    const norm = normalizeHexColor(hex);
    if (!norm) return 0.5;
    const r = parseInt(norm.slice(1, 3), 16) / 255;
    const g = parseInt(norm.slice(3, 5), 16) / 255;
    const b = parseInt(norm.slice(5, 7), 16) / 255;
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // ---- 经纬度等距投影（按中心纬度 cos(lat) 修正，支持轨迹比例与位置微调）----
  function projectSegments(segments, box, opts = {}) {
    const all = [];
    for (const seg of segments || []) {
      for (const p of seg) {
        if (validLatLon(p.lat, p.lon)) all.push(p);
      }
    }
    if (!all.length || box.w <= 10 || box.h <= 10) return { paths: [], start: null, end: null, empty: true };
    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    for (const p of all) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
    const midLat = (minLat + maxLat) / 2;
    const cosLat = Math.max(0.15, Math.cos(midLat * Math.PI / 180));
    const spanX = Math.max(1e-5, (maxLon - minLon) * cosLat);
    const spanY = Math.max(1e-5, maxLat - minLat);
    const rs = Math.max(0.4, Math.min(2.0, Number(opts && opts.routeScale) || 1));
    const rx = Number(opts && opts.routeX) || 0;
    const ry = Number(opts && opts.routeY) || 0;
    const scale = Math.min(box.w / spanX, box.h / spanY) * rs;
    const drawW = spanX * scale;
    const drawH = spanY * scale;
    const offX = box.x + (box.w - drawW) / 2 + rx;
    const offY = box.y + (box.h - drawH) / 2 + ry;
    const mapPt = (p) => ({
      x: offX + (p.lon - minLon) * cosLat * scale,
      y: offY + (maxLat - p.lat) * scale,
      ele: p.ele,
    });
    const paths = (segments || []).map(seg => {
      const step = seg.length > 2500 ? Math.ceil(seg.length / 2500) : 1;
      const out = [];
      for (let i = 0; i < seg.length; i += step) out.push(mapPt(seg[i]));
      if (seg.length > 1 && (seg.length - 1) % step !== 0) out.push(mapPt(seg[seg.length - 1]));
      return out;
    }).filter(seg => seg.length > 0);
    return {
      paths,
      start: mapPt(all[0]),
      end: mapPt(all[all.length - 1]),
      mapPt,
      empty: false,
    };
  }

  function elevColor(t) {
    const c = Math.max(0, Math.min(1, t));
    if (c < 0.5) {
      const k = c * 2;
      return `rgb(${Math.round(34 + (245 - 34) * k)},${Math.round(197 + (158 - 197) * k)},${Math.round(94 + (11 - 94) * k)})`;
    }
    const k = (c - 0.5) * 2;
    return `rgb(${Math.round(245 + (239 - 245) * k)},${Math.round(158 + (68 - 158) * k)},${Math.round(11 + (68 - 11) * k)})`;
  }

  function drawSplitStartEnd(ctx, pt, r) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r + 2.5, 0, Math.PI * 2);
    ctx.fill();
    // 左半绿(起点) + 右半红(终点)，闭环不互相吞噬
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.arc(pt.x, pt.y, r, Math.PI * 0.5, Math.PI * 1.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.arc(pt.x, pt.y, r, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawSingleDot(ctx, pt, r, fill) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r + 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawRoute(ctx, proj, stats, cfg) {
    if (!proj || proj.empty) return;
    const lw = Number(cfg.lineWidth) || 7;
    const routeColor = resolveRouteColor(cfg.routeColor);
    const rawMinE = stats._rawMinEle ?? stats.minEle;
    const rawMaxE = stats._rawMaxEle ?? stats.maxEle;
    const isElev = routeColor === 'elev' && rawMinE != null && rawMaxE != null && rawMaxE > rawMinE;
    const strokeColor = routeColor === 'elev' ? '#fc4c02' : routeColor;
    const lum = colorLuminance(strokeColor);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = cfg.routeAlpha ?? 0.96;
    if (!isElev && lum < 0.22 && cfg.textTheme !== 'dark') {
      ctx.shadowColor = 'rgba(255,255,255,0.42)';
    } else if (!isElev && lum > 0.85 && cfg.textTheme === 'dark') {
      ctx.shadowColor = 'rgba(0,0,0,0.38)';
    } else {
      ctx.shadowColor = cfg.textTheme === 'dark' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.42)';
    }
    ctx.shadowBlur = Math.max(4, lw * 1.1);
    ctx.shadowOffsetY = Math.max(1, lw * 0.25);

    if (!isElev) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = lw;
      for (const path of proj.paths) {
        if (path.length === 1) {
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          ctx.arc(path[0].x, path[0].y, lw * 0.7, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
        ctx.stroke();
      }
    } else {
      const span = rawMaxE - rawMinE;
      ctx.lineWidth = lw;
      for (const path of proj.paths) {
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          const e = (a.ele != null && b.ele != null) ? (a.ele + b.ele) / 2 : (a.ele ?? b.ele ?? rawMinE);
          ctx.strokeStyle = elevColor((e - rawMinE) / span);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();

    const showStart = cfg.showStart !== undefined ? !!cfg.showStart : (cfg.showEndpoints !== false);
    const showEnd = cfg.showEnd !== undefined ? !!cfg.showEnd : (cfg.showEndpoints !== false);
    const r = Math.max(5, lw * 0.95);
    const sameSpot = proj.start && proj.end && Math.hypot(proj.end.x - proj.start.x, proj.end.y - proj.start.y) <= r * 2.6;

    if (showStart && showEnd && sameSpot) {
      drawSplitStartEnd(ctx, proj.start, r + 1);
    } else {
      if (showStart && proj.start) drawSingleDot(ctx, proj.start, r, '#10b981');
      if (showEnd && proj.end) drawSingleDot(ctx, proj.end, r, '#ef4444');
    }

    // 路书 CP 点绘制（琥珀色标点 + 四方向避让）
    if (cfg.showCps !== false && Array.isArray(stats.cps) && stats.cps.length && typeof proj.mapPt === 'function') {
      const th = themeColors(cfg);
      const unitImp = cfg.unit === 'imperial';
      const fSpec = fontSpec(cfg.font);
      const cr = Math.max(4.5, lw * 0.78);
      const placedBoxes = [];
      if (showStart && proj.start) placedBoxes.push({ x1: proj.start.x - 16, y1: proj.start.y - 16, x2: proj.start.x + 16, y2: proj.start.y + 16 });
      if (showEnd && proj.end) placedBoxes.push({ x1: proj.end.x - 16, y1: proj.end.y - 16, x2: proj.end.x + 16, y2: proj.end.y + 16 });
      const overlaps = (b) => placedBoxes.some(o => !(b.x2 < o.x1 || b.x1 > o.x2 || b.y2 < o.y1 || b.y1 > o.y2));

      stats.cps.forEach((cp, idx) => {
        if (!validLatLon(cp.lat, cp.lon)) return;
        const pt = proj.mapPt({ lat: cp.lat, lon: cp.lon, ele: cp.ele });
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.48)';
        ctx.shadowBlur = 5;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, cr + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, cr, 0, Math.PI * 2);
        ctx.fill();

        if (!cfg.compactRouteLabels) {
          const distVal = unitImp ? (cp.segKm * 0.621371) : cp.segKm;
          const distStr = stats.distanceKm > 0.2 ? ` ${distVal.toFixed(1)}${unitImp ? 'mi' : 'km'}` : '';
          const txt = `${cp.name.slice(0, 14)}${distStr}`;
          const tw = Math.min(180, txt.length * 10 + 14);
          const thPx = 22;
          const cands = [
            { dx: cr + 7, dy: -thPx / 2, align: 'left' },
            { dx: -(cr + 7), dy: -thPx / 2, align: 'right' },
            { dx: 0, dy: -(cr + thPx + 4), align: 'center' },
            { dx: 0, dy: cr + 5, align: 'center' },
          ];
          let chosen = cands[idx % 2];
          for (const c of cands) {
            const x1 = c.align === 'left' ? pt.x + c.dx : (c.align === 'right' ? pt.x + c.dx - tw : pt.x - tw / 2);
            const box = { x1, y1: pt.y + c.dy, x2: x1 + tw, y2: pt.y + c.dy + thPx };
            if (!overlaps(box)) { chosen = c; placedBoxes.push(box); break; }
          }
          setCanvasFont(ctx, fSpec, 14, { weight: '700', tracking: 0 });
          ctx.textBaseline = 'middle';
          ctx.textAlign = chosen.align;
          ctx.fillStyle = th.fg;
          paintText(ctx, th, txt, pt.x + chosen.dx, pt.y + chosen.dy + thPx / 2, 180, 3);
        }
        ctx.restore();
      });
    }
  }

  function drawEleProfile(ctx, box, stats, cfg) {
    const prof = stats.profile || [];
    const rawMinE = stats._rawMinEle ?? stats.minEle;
    const rawMaxE = stats._rawMaxEle ?? stats.maxEle;
    if (prof.length < 2 || rawMinE == null || rawMaxE == null) return;
    const maxD = Math.max(0.01, prof[prof.length - 1].distKm || stats.distanceKm || 1);
    const minE = rawMinE;
    const spanE = Math.max(10, rawMaxE - minE);
    const resolved = resolveRouteColor(cfg.routeColor);
    const color = resolved !== 'elev' ? resolved : '#fc4c02';

    const pts = [];
    const step = prof.length > 260 ? Math.ceil(prof.length / 260) : 1;
    for (let i = 0; i < prof.length; i += step) {
      const p = prof[i];
      pts.push({
        x: box.x + (p.distKm / maxD) * box.w,
        y: box.y + box.h - ((p.ele - minE) / spanE) * (box.h * 0.82) - box.h * 0.08,
        brk: p.breakBefore,
      });
    }
    const last = prof[prof.length - 1];
    if ((prof.length - 1) % step !== 0) {
      pts.push({
        x: box.x + (last.distKm / maxD) * box.w,
        y: box.y + box.h - ((last.ele - minE) / spanE) * (box.h * 0.82) - box.h * 0.08,
        brk: last.breakBefore,
      });
    }
    if (pts.length < 2) return;

    ctx.save();
    const runs = [];
    let cur = [];
    for (const p of pts) {
      if (p.brk && cur.length) { runs.push(cur); cur = []; }
      cur.push(p);
    }
    if (cur.length) runs.push(cur);

    for (const run of runs) {
      if (run.length < 2) continue;
      const grad = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
      grad.addColorStop(0, hexToRgba(color, 0.36));
      grad.addColorStop(1, hexToRgba(color, 0.03));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(run[0].x, box.y + box.h);
      for (const p of run) ctx.lineTo(p.x, p.y);
      ctx.lineTo(run[run.length - 1].x, box.y + box.h);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(3, (Number(cfg.lineWidth) || 7) * 0.55);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y);
      ctx.stroke();
    }

    if (cfg.showCps !== false && Array.isArray(stats.cps) && stats.cps.length) {
      const th = themeColors(cfg);
      const fSpec = fontSpec(cfg.font);
      const unitImp = cfg.unit === 'imperial';
      let lastX = -999;
      stats.cps.forEach((cp, idx) => {
        const px = box.x + Math.max(0, Math.min(1, cp.segKm / maxD)) * box.w;
        const cpEle = cp.ele != null ? cp.ele : minE;
        const py = box.y + box.h - ((cpEle - minE) / spanE) * (box.h * 0.82) - box.h * 0.08;
        ctx.save();
        ctx.strokeStyle = 'rgba(245,158,11,0.65)';
        ctx.lineWidth = 1.5;
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(px, box.y + 22);
        ctx.lineTo(px, box.y + box.h);
        ctx.stroke();
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fill();

        if (px - lastX >= 68 || idx === 0) {
          const dv = unitImp ? (cp.segKm * 0.621371) : cp.segKm;
          const lbl = `${cp.name.slice(0, 10)} ${dv.toFixed(1)}${unitImp ? 'mi' : 'km'}`;
          setCanvasFont(ctx, fSpec, 13, { weight: '700', tracking: 0 });
          ctx.textBaseline = 'top';
          ctx.textAlign = px < box.x + 70 ? 'left' : (px > box.x + box.w - 70 ? 'right' : 'center');
          ctx.fillStyle = th.fg;
          paintText(ctx, th, lbl, px, box.y + 2, 130, 2.5);
          lastX = px;
        }
        ctx.restore();
      });
    }
    ctx.restore();
  }

  function hexToRgba(hex, alpha) {
    const norm = normalizeHexColor(hex) || '#fc4c02';
    const r = parseInt(norm.slice(1, 3), 16);
    const g = parseInt(norm.slice(3, 5), 16);
    const b = parseInt(norm.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function themeColors(cfg) {
    const darkText = cfg.textTheme === 'dark';
    return {
      fg: darkText ? '#111827' : '#ffffff',
      sub: darkText ? 'rgba(17,24,39,0.78)' : 'rgba(255,255,255,0.88)',
      brand: darkText ? '#fc4c02' : '#ffffff',
      shadow: darkText ? 'rgba(255,255,255,0.78)' : 'rgba(0,0,0,0.68)',
      halo: darkText ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.34)',
      glassBg: darkText ? 'rgba(255,255,255,0.68)' : 'rgba(12,14,20,0.48)',
      glassBorder: darkText ? 'rgba(17,24,39,0.12)' : 'rgba(255,255,255,0.16)',
    };
  }

  function applyTextShadow(ctx, th, blur = 12) {
    ctx.shadowColor = th.shadow;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2;
  }

  function paintText(ctx, th, text, x, y, maxW, haloW = 3) {
    if (th && th.halo && haloW > 0 && typeof ctx.strokeText === 'function') {
      ctx.save();
      ctx.strokeStyle = th.halo;
      ctx.lineWidth = haloW;
      ctx.lineJoin = 'round';
      maxW ? ctx.strokeText(text, x, y, maxW) : ctx.strokeText(text, x, y);
      ctx.restore();
    }
    maxW ? ctx.fillText(text, x, y, maxW) : ctx.fillText(text, x, y);
  }

  // 绘制三色 Strava 官方矢量 Logo 或文本标题，返回实际占用高度
  function resolveBrandSpec(cfg) {
    if (cfg.brandStyle) return BRAND_STYLES.find(b => b.id === cfg.brandStyle) || BRAND_STYLES[0];
    if (cfg.showBrand === false) return BRAND_STYLES[4];
    return BRAND_STYLES[0];
  }

  function drawBrandMark(ctx, x, y, targetH, align, cfg, th) {
    const spec = resolveBrandSpec(cfg);
    if (spec.id === 'none') return { w: 0, h: 0 };
    if (spec.color && typeof Path2D !== 'undefined') {
      const scale = targetH / 42;
      const w = 200 * scale;
      const dx = align === 'center' ? x - w / 2 : (align === 'right' ? x - w : x);
      ctx.save();
      ctx.translate(dx, y);
      ctx.scale(scale, scale);
      ctx.shadowColor = spec.color === '#FFFFFF' ? 'rgba(0,0,0,0.52)' : 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 8 / scale;
      ctx.fillStyle = spec.color;
      for (const d of STRAVA_PATHS) {
        const p2 = new Path2D(d);
        ctx.fill(p2);
      }
      ctx.restore();
      return { w, h: targetH };
    }
    const label = spec.color ? 'STRAVA' : 'STRAVA PANEL';
    const fSpec = fontSpec(cfg.font);
    ctx.save();
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = spec.color || th.brand;
    setCanvasFont(ctx, fSpec, Math.round(targetH * 0.86), { weight: fSpec.w === '300' ? '600' : '900' });
    paintText(ctx, th, label, x, y, 0, 2.5);
    const mw = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : 140;
    ctx.restore();
    return { w: mw, h: targetH };
  }

  function layoutDimensions(cfg) {
    const scale = Math.max(1, Math.min(3, Number(cfg.scale) || 2));
    const preset = cfg.preset || 'classic';
    const aspect = cfg.aspect || 'auto';
    let baseW = 760, baseH = 980;
    if (aspect === 'portrait') { baseW = 720; baseH = 1280; }
    else if (aspect === 'r34') { baseW = 780; baseH = 1040; }
    else if (aspect === 'r45') { baseW = 800; baseH = 1000; }
    else if (aspect === 'square') { baseW = 900; baseH = 900; }
    else if (aspect === 'landscape') { baseW = 1280; baseH = 720; }
    else {
      const autoMap = {
        classic:     [720, 1040],
        frostedCard: [780, 960],
        magazine:    [760, 1040],
        pills:       [740, 940],
        dotted:      [780, 920],
        receipt:     [680, 960],
        medal:       [800, 880],
        cornerStamp: [680, 680],
        routeOnly:   [860, 860],
        split:       [1060, 620],
        leftRail:      [980, 740],
        rightRail:     [760, 1080],
        bar:           [1120, 680],
        minimalDual:   [1080, 560],
        stravaPro:     [1120, 440],
        climb:         [960, 760],
        hud:           [980, 760],
        badge:         [640, 520],
        tempPill:      [640, 480],
        timePill:      [640, 480],
        locationStamp: [640, 440],
      };
      const pair = autoMap[preset];
      if (pair) { baseW = pair[0]; baseH = pair[1]; }
    }
    return { baseW, baseH, scale, width: Math.round(baseW * scale), height: Math.round(baseH * scale) };
  }

  function formatDateLine(stats) {
    if (!stats || !stats.startUnix) return '';
    const d = new Date(stats.startUnix * 1000);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatShortDateEn(stats) {
    if (!stats || !stats.startUnix) return '';
    const d = new Date(stats.startUnix * 1000);
    const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getMonth()];
    return `${mon} ${d.getDate()}, ${d.getFullYear()}`;
  }

  function drawHeaderCentered(ctx, W, pad, titleText, dateStr, cfg, th, fSpec) {
    let topY = pad;
    const bSpec = resolveBrandSpec(cfg);
    if (bSpec.id !== 'none') {
      drawBrandMark(ctx, W / 2, topY, 28, 'center', cfg, th);
      topY += 36;
    }
    if (titleText) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = th.sub;
      setCanvasFont(ctx, fSpec, 18, { role: 'label' });
      applyTextShadow(ctx, th, 10);
      paintText(ctx, th, titleText.slice(0, 32), W / 2, topY, W - pad * 2, 2.5);
      ctx.restore();
      topY += 26;
    }
    if (dateStr) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = th.sub;
      setCanvasFont(ctx, fSpec, 14, { role: 'label' });
      applyTextShadow(ctx, th, 10);
      paintText(ctx, th, dateStr, W / 2, topY, 0, 2);
      ctx.restore();
      topY += 20;
    }
    return topY;
  }

  function resolveAccentColor(cfg) {
    const rc = resolveRouteColor(cfg.routeColor);
    if (rc === 'elev' || rc === '#ffffff') return '#fc4c02';
    if (cfg.textTheme === 'dark' && colorLuminance(rc) > 0.9) return '#fc4c02';
    return rc;
  }

  function hasVisibleRoute(showRoute, stats) {
    return !!showRoute && Array.isArray(stats?.segments) && stats.segments.some(s => s && s.length > 0);
  }

  // Strava 官方运动图标 SVG 矢量路径（提取自 Strava CDN sports_bike_normal_small 与 strava.com/challenges）
  const SPORT_GLYPHS = {
    cycling: {
      w: 24,
      h: 24,
      paths: [
        'm4 4v2h1.70532l1.42755 2.4982-.83584 1.6717c-.41364-.1108-.84844-.1699-1.29703-.1699-2.76142 0-5 2.2386-5 5s2.23858 5 5 5c2.41896 0 4.43671-1.7178 4.89998-4h1.10002c.3589 0 .6902-.1923.8682-.5039l3.6073-6.31272.6385 1.73312c-1.279.9056-2.114 2.397-2.114 4.0835 0 2.7614 2.2386 5 5 5s5-2.2386 5-5-2.2386-5-5-5c-.3607 0-.7124.0382-1.0514.1107l-1.5145-4.1107h3.0659c.2761 0 .5.22386.5.5s-.2239.5-.5.5h-.5v2h.5c1.3807 0 2.5-1.11929 2.5-2.5s-1.1193-2.5-2.5-2.5h-4.5c-.327 0-.6333.15984-.8203.42803-.187.2682-.2311.61088-.118.91768l.6094 1.65429h-6.09085l-.57143-1h.99118v-2zm4.32544 6.5852 1.95136 3.4148h-3.65877zm3.17456 1.5243-1.77689-3.1095h3.55369zm-6.5-.1095c.12549 0 .24919.0077.37063.0227l-1.26506 2.5301c-.15499.31-.13843.6781.04378.9729s.50407.4743.85065.4743h2.82929c-.41183 1.1652-1.52307 2-2.82929 2-1.65685 0-3-1.3431-3-3s1.34315-3 3-3zm11.8483.9095 1.0591 2.8745 1.8766-.6914-1.132-3.0726c.1142-.0132.2303-.02.348-.02 1.6569 0 3 1.3431 3 3s-1.3431 3-3 3-3-1.3431-3-3c0-.8129.3233-1.5502.8483-2.0905z',
      ],
    },
    running: {
      w: 16,
      h: 16,
      paths: [
        'M5.783 0c-.492 0-.969.175-1.344.494l-2 1.7a.042.042 0 01-.013.008L.417 2.91A.625.625 0 000 3.5c0 1.05.134 1.834.387 2.459.258.636.622 1.063 1.009 1.418.193.178.381.331.563.48.545.446 1.04.851 1.488 1.735.693 1.714 1.576 3.093 2.954 4.03C7.784 14.56 9.584 15 12 15c1.368 0 2.312-.306 2.948-.785a2.596 2.596 0 001.002-1.554c.14-.657-.234-1.19-.6-1.484l-2.58-2.073a.708.708 0 01-.234-.346l-2.081-6.842A1.292 1.292 0 009.219 1h-.9c-.348 0-.682.14-.925.39l-.398.408-.335-1.14A.915.915 0 005.783 0zm-.534 1.446a.825.825 0 01.294-.16l.856 2.916 1.89-1.94a.042.042 0 01.03-.012h.9c.018 0 .034.012.04.03L10.087 5H8v1.25h2.467l.228.75H9v1.25h2.075l.266.872c.114.376.34.71.646.956l1.929 1.55c-.515.067-1.166.122-1.916.122-1.33 0-2.143-.27-2.723-.684-.592-.424-1.015-1.048-1.474-1.92-.15-.285-.302-.593-.463-.92-.75-1.523-1.7-3.453-3.662-5.444zM2.595 3.467c1.937 1.9 2.832 3.71 3.606 5.277.168.34.33.67.496.985.479.91 1.014 1.754 1.854 2.354.853.61 1.946.917 3.449.917 1.038 0 1.905-.097 2.516-.195l.062-.01a1.413 1.413 0 01-.38.421c-.357.268-1.009.534-2.198.534-2.275 0-3.796-.415-4.897-1.163-1.098-.746-1.86-1.88-2.506-3.487a.625.625 0 00-.021-.047C3.993 7.893 3.239 7.28 2.66 6.81c-.155-.125-.297-.24-.42-.354-.294-.27-.527-.55-.695-.967-.145-.358-.255-.844-.287-1.55z',
      ],
    },
    swimming: {
      w: 18,
      h: 16,
      paths: [
        'M12.03 1.544a.625.625 0 00-1.06 0c-.277.443-.57.738-.878.924-.305.184-.658.282-1.092.282s-.787-.098-1.092-.282c-.309-.186-.601-.481-.878-.924l-1.06.662c.354.566.776 1.021 1.292 1.332C7.782 3.853 8.364 4 9 4c.636 0 1.217-.147 1.738-.462.28-.169.533-.38.762-.629.23.249.482.46.762.63.52.314 1.102.461 1.738.461s1.217-.147 1.738-.462c.516-.31.938-.766 1.292-1.332l-1.06-.662c-.277.443-.57.738-.878.924-.305.184-.658.282-1.092.282s-.787-.098-1.092-.282c-.309-.186-.601-.481-.878-.924zM6.5 6.25c.216 0 .416.111.53.294.277.443.57.738.878.924.305.184.658.282 1.092.282.434 0 .787-.098 1.092-.282.309-.186.601-.481.878-.924a.625.625 0 011.06 0c.277.443.57.738.878.924.305.184.658.282 1.092.282s.787-.098 1.092-.282c.308-.186.601-.481.878-.924l1.06.662c-.354.566-.776 1.021-1.292 1.332C15.218 8.853 14.636 9 14 9s-1.217-.147-1.738-.462c-.28-.169-.533-.38-.762-.629-.23.249-.482.46-.762.63C10.218 8.852 9.636 9 9 9c-.636 0-1.217-.147-1.738-.462-.28-.169-.533-.38-.762-.629-.23.249-.482.46-.762.63C5.218 8.852 4.636 9 4 9s-1.217-.147-1.738-.462c-.516-.311-.938-.766-1.292-1.332l1.06-.662c.277.443.57.738.878.924.305.184.658.282 1.092.282.434 0 .787-.098 1.092-.282.309-.186.601-.481.878-.924a.625.625 0 01.53-.294zM6.5 11.25c.216 0 .416.111.53.294.277.443.57.738.878.924.305.184.658.282 1.092.282s.787-.098 1.092-.282c.309-.186.601-.481.878-.924l1.06.662c-.354.566-.776 1.021-1.292 1.332-.52.314-1.102.462-1.738.462s-1.217-.147-1.738-.462c-.28-.169-.533-.38-.762-.629-.23.249-.482.46-.762.63C5.218 13.851 4.636 14 4 14s-1.217-.147-1.738-.462c-.516-.311-.938-.766-1.292-1.332l1.06-.662c.277.443.57.738.878.924.305.184.658.282 1.092.282.434 0 .787-.098 1.092-.282.309-.186.601-.481.878-.924a.625.625 0 01.53-.294z',
      ],
    },
    walking: {
      w: 16,
      h: 16,
      paths: [
        'M6.545 3c.635 0 1.257.184 1.79.529l2.487 1.611.005-.007.478.32 3.12 1.425A2.697 2.697 0 0116 9.331V9.357c-.004.11-.05.787-.638 1.44-.603.67-1.673 1.203-3.507 1.203H1.52a1.52 1.52 0 01-.843-2.786l.101-.067A.498.498 0 001 8.733v-4.3c0-.584.474-1.058 1.058-1.058.478 0 .926.228 1.207.614l.553.761h.942l-.344-.902A.625.625 0 015 3zm3.584 3.18l-.58-.376-.709 1.063-1.04-.694.699-1.048-.844-.547a2.042 2.042 0 00-1.11-.328h-.638L6.574 6H3.182l-.928-1.275-.004-.006V8.75H12c.417 0 .675-.192 1.102-.545l.031-.025c.123-.102.262-.216.42-.326L11.223 6.79l-.717 1.077-1.04-.694zm4.474 2.516c-.224.085-.43.246-.705.474l-.031.025C13.462 9.53 12.893 10 12 10H1.706c-.072.068-.15.13-.234.187l-.102.067a.27.27 0 00.15.496h10.335c1.588 0 2.276-.454 2.578-.79.273-.302.312-.599.317-.644a1.443 1.443 0 00-.147-.62z',
      ],
    },
    hiking: {
      w: 16,
      h: 16,
      paths: [
        'M5.086 1.86C5.45 1.322 6.058 1 6.707 1h.626c.284 0 .532.191.605.465l.568 2.15a4.708 4.708 0 003.206 3.308l2.413.719A2.625 2.625 0 0116 10.157v.253c0 .217-.026.477-.134.738a4.426 4.426 0 01-1.311 1.73C13.775 13.504 12.632 14 11 14H9.333a.625.625 0 01-.16-.02l-2.307-.614-.41.437A.625.625 0 016 14H2.625A2.625 2.625 0 010 11.375v-.24c0-.445.151-.877.43-1.224l.423-.53.415-4.599A1.958 1.958 0 013.218 3h1.095zm1.621.39a.708.708 0 00-.586.311L4.976 4.25H3.218a.708.708 0 00-.705.645L2.143 9c1.471.011 2.22.204 2.827.406l.211.072c.457.156.79.271 1.486.271h5c.294 0 .456-.073.573-.157.14-.1.254-.241.43-.472l.016-.022c.103-.135.23-.303.393-.465l-1.724-.514a5.96 5.96 0 01-.452-.154L9.441 9.433l-.886-.882 1.186-1.19a5.96 5.96 0 01-.692-.542L7.937 7.935l-.886-.882 1.165-1.17c-.174-.242-.33-.498-.467-.767L6.433 6.437l-.885-.882 1.721-1.728-.417-1.577zm-5.302 8.442a.708.708 0 00-.155.442v.241c0 .76.616 1.375 1.375 1.375H5.73l.737-.783 2.948.783H11c1.36 0 2.223-.406 2.772-.846.558-.45.828-.967.94-1.235a.684.684 0 00.038-.26v-.252c0-.333-.12-.645-.325-.887a.788.788 0 00-.332.137c-.14.1-.253.241-.43.472l-.016.022c-.157.206-.372.49-.68.709-.34.244-.761.39-1.3.39h-5c-.909 0-1.414-.174-1.896-.34l-.196-.067c-.499-.166-1.142-.343-2.575-.343h-.241z',
      ],
    },
    workout: {
      w: 16,
      h: 16,
      paths: [
        'M7.475 1.32a.038.038 0 01.014-.015.045.045 0 01.02-.004c.01 0 .017.002.021.004a.038.038 0 01.015.014l2.894 4.341a1.292 1.292 0 002.133.024l.906-1.294a.327.327 0 01.268-.14H15V3h-1.254c-.515 0-.997.252-1.292.673l-.906 1.295a.039.039 0 01-.015.013.044.044 0 01-.02.004.045.045 0 01-.02-.004.038.038 0 01-.014-.014L8.585.626a1.292 1.292 0 00-2.161.018L5.005 2.85A.327.327 0 014.73 3H1v1.25h3.73c.537 0 1.037-.273 1.327-.724z',
        'M5.16 5.522a1.292 1.292 0 012.109.023l2.876 4.16a.039.039 0 00.014.014.045.045 0 00.02.004.044.044 0 00.02-.004.038.038 0 00.015-.014l1.305-1.992A1.577 1.577 0 0112.84 7H15v1.25h-2.162a.327.327 0 00-.273.148l-1.306 1.992a1.292 1.292 0 01-2.142.026L6.24 6.256a.038.038 0 00-.014-.014.044.044 0 00-.02-.004.044.044 0 00-.019.004.038.038 0 00-.015.013L5.2 7.598c-.297.41-.772.652-1.278.652H1V7h2.922c.105 0 .204-.05.265-.135z',
        'M5.22 10.282a.038.038 0 00-.015.014l-1.468 2.242a1.577 1.577 0 01-1.32.712H1V12h1.417c.11 0 .213-.055.274-.148l1.468-2.24a1.292 1.292 0 012.143-.027l2.885 4.172c.006.009.01.012.014.014a.044.044 0 00.02.004.044.044 0 00.019-.004.038.038 0 00.014-.012l.841-1.126A1.577 1.577 0 0111.36 12H15v1.25h-3.641c-.103 0-.2.05-.262.132l-.841 1.125a1.292 1.292 0 01-2.097-.039l-2.885-4.172a.039.039 0 00-.014-.014.045.045 0 00-.02-.004.045.045 0 00-.02.004z',
      ],
    },
  };

  function drawBikeGlyph(ctx, cx, cy, size, color) {
    drawSportGlyph(ctx, cx, cy, size, color, 'cycling');
  }

  function drawSportGlyph(ctx, cx, cy, size, color, sport) {
    const spec = SPORT_GLYPHS[sport] || SPORT_GLYPHS.cycling;
    if (typeof Path2D !== 'undefined' && spec) {
      const s = size / Math.max(spec.w, spec.h);
      ctx.save();
      ctx.translate(cx - (spec.w * s) / 2, cy - (spec.h * s) / 2);
      ctx.scale(s, s);
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 4 / s;
      ctx.fillStyle = color;
      for (const d of spec.paths) ctx.fill(new Path2D(d));
      ctx.restore();
      return;
    }

    // Node 无全局 Path2D 环境时的线稿降级绘制
    const s = size / 24;
    ctx.save();
    ctx.translate(cx - 12 * s, cy - 12 * s);
    ctx.scale(s, s);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (sport === 'running' || sport === 'walking') {
      ctx.beginPath(); ctx.arc(14.5, 5, 2.2, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(7, 11); ctx.lineTo(11, 8.5); ctx.lineTo(14, 11); ctx.lineTo(18, 10);
      ctx.moveTo(12.5, 10); ctx.lineTo(10.5, 15); ctx.lineTo(6.5, 19.5);
      ctx.moveTo(11.5, 14.5); ctx.lineTo(15.5, 17); ctx.lineTo(17.5, 20.5);
      ctx.stroke();
    } else if (sport === 'hiking') {
      ctx.beginPath();
      ctx.moveTo(3, 19); ctx.lineTo(9.5, 7); ctx.lineTo(14.5, 15.5); ctx.lineTo(17.5, 11); ctx.lineTo(21, 19); ctx.closePath();
      ctx.stroke();
    } else if (sport === 'swimming') {
      ctx.beginPath();
      ctx.moveTo(3, 13); ctx.lineTo(6, 10.5); ctx.lineTo(9, 13); ctx.lineTo(12, 10.5); ctx.lineTo(15, 13); ctx.lineTo(18, 10.5); ctx.lineTo(21, 13);
      ctx.moveTo(3, 18); ctx.lineTo(6, 15.5); ctx.lineTo(9, 18); ctx.lineTo(12, 15.5); ctx.lineTo(15, 18); ctx.lineTo(18, 15.5); ctx.lineTo(21, 18);
      ctx.stroke();
    } else if (sport === 'workout') {
      ctx.beginPath();
      ctx.moveTo(4, 6); ctx.lineTo(20, 6);
      ctx.moveTo(4, 12); ctx.lineTo(20, 12);
      ctx.moveTo(4, 18); ctx.lineTo(20, 18);
      ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(5.2, 16.8, 3.8, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(18.8, 16.8, 3.8, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(5.6, 6.8); ctx.lineTo(9.4, 6.8);
      ctx.moveTo(7.4, 6.8); ctx.lineTo(11.0, 16.8);
      ctx.moveTo(5.2, 16.8); ctx.lineTo(11.0, 16.8);
      ctx.moveTo(5.2, 16.8); ctx.lineTo(8.5, 9.6);
      ctx.moveTo(8.5, 9.6); ctx.lineTo(15.9, 9.6);
      ctx.moveTo(11.0, 16.8); ctx.lineTo(15.9, 9.6);
      ctx.moveTo(15.4, 7.6); ctx.lineTo(18.8, 16.8);
      ctx.moveTo(15.4, 7.6); ctx.lineTo(18.0, 7.6);
      ctx.arc(18.0, 9.4, 1.8, -Math.PI * 0.5, Math.PI * 0.5, false);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMetricRow(ctx, list, box, th, fSpec, opts = {}) {
    if (!list || !list.length) return;
    const slotW = box.w / list.length;
    const labelPx = opts.labelPx || 15;
    const valPx = opts.valPx || (list.length >= 5 ? 30 : 36);
    const gapY = opts.gapY || 22;
    const halo = opts.halo != null ? opts.halo : 3;
    const divColor = opts.dividerColor || '';
    const align = opts.align || 'center';
    ctx.save();
    ctx.textBaseline = 'top';
    list.forEach((it, idx) => {
      if (divColor && idx > 0) {
        const dx = box.x + slotW * idx;
        ctx.save();
        ctx.strokeStyle = divColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(dx, box.y + 4);
        ctx.lineTo(dx, box.y + gapY + valPx);
        ctx.stroke();
        ctx.restore();
      }
      const tx = align === 'left' ? (box.x + slotW * idx + 12) : (box.x + slotW * (idx + 0.5));
      ctx.textAlign = align;
      ctx.fillStyle = opts.labelColor || th.sub;
      setCanvasFont(ctx, fSpec, labelPx, { role: 'label' });
      paintText(ctx, th, it.label, tx, box.y, slotW - 14, halo ? 2.5 : 0);

      ctx.fillStyle = opts.valColor || th.fg;
      setCanvasFont(ctx, fSpec, valPx, { role: 'value' });
      paintText(ctx, th, it.text, tx, box.y + gapY, slotW - 12, halo);
    });
    ctx.restore();
  }

  function drawMetricTileGrid(ctx, list, box, cols, th, fSpec, opts = {}) {
    if (!list || !list.length) return;
    const c = Math.max(1, cols);
    const rows = Math.ceil(list.length / c);
    const gap = opts.gap ?? 10;
    const tileW = (box.w - gap * (c - 1)) / c;
    const tileH = (box.h - gap * (rows - 1)) / rows;
    const labelPx = Math.min(opts.labelPx || 14, Math.max(11, Math.round(tileH * 0.2)));
    const valPx = Math.min(opts.valPx || 28, Math.max(18, Math.round(tileH * 0.36)));
    const rad = opts.radius ?? 14;
    const halo = opts.halo ?? 0;
    ctx.save();
    list.forEach((it, idx) => {
      const col = idx % c;
      const row = Math.floor(idx / c);
      const x = box.x + col * (tileW + gap);
      const y = box.y + row * (tileH + gap);
      ctx.save();
      ctx.fillStyle = opts.tileBg || 'rgba(255,255,255,0.08)';
      ctx.strokeStyle = opts.tileBorder || 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1.2;
      roundRect(ctx, x, y, tileW, tileH, rad);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      const innerY = y + Math.max(10, (tileH - (labelPx + valPx + 8)) / 2);
      ctx.textAlign = opts.align || 'left';
      ctx.textBaseline = 'top';
      const tx = opts.align === 'center' ? x + tileW / 2 : x + 16;
      ctx.fillStyle = opts.labelColor || th.sub;
      setCanvasFont(ctx, fSpec, labelPx, { role: 'label' });
      paintText(ctx, th, it.label, tx, innerY, tileW - 24, halo ? 2 : 0);

      ctx.fillStyle = opts.valColor || th.fg;
      setCanvasFont(ctx, fSpec, valPx, { role: 'value' });
      paintText(ctx, th, it.text, tx, innerY + labelPx + 7, tileW - 24, halo);
    });
    ctx.restore();
  }

  function withTextTransform(ctx, ax, ay, cfg, fn) {
    const ts = Math.max(0.5, Math.min(1.8, Number(cfg.textScale) || 1));
    const tx = Number(cfg.textX) || 0;
    const ty = Number(cfg.textY) || 0;
    ctx.save();
    if (tx || ty || ts !== 1) {
      ctx.translate(ax + tx, ay + ty);
      ctx.scale(ts, ts);
      ctx.translate(-ax, -ay);
    }
    fn();
    ctx.restore();
  }

  function renderCanvas(canvas, track, stats, cfg = {}) {
    if (!canvas) throw new Error('canvas 不能为空');
    const dim = layoutDimensions(cfg);
    canvas.width = dim.width;
    canvas.height = dim.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法获取 Canvas 2D 上下文');

    ctx.clearRect(0, 0, dim.width, dim.height);
    ctx.save();
    ctx.scale(dim.scale, dim.scale);

    const W = dim.baseW, H = dim.baseH;
    const preset = cfg.preset || 'classic';
    const th = themeColors(cfg);
    const fSpec = fontSpec(cfg.font);
    const showRoute = cfg.showRoute !== false;
    const hasRoute = hasVisibleRoute(showRoute, stats);
    const accent = resolveAccentColor(cfg);
    const items = resolveMetricList(stats, {
      unit: cfg.unit,
      speedMode: cfg.speedMode,
      sport: track?.sport,
      lang: cfg.lang || 'zh',
      metrics: cfg.metrics,
    });
    const titleText = cfg.title != null ? String(cfg.title).trim() : (track?.title || '');
    const showDate = cfg.showDate === true;
    const dateStr = showDate ? formatDateLine(stats) : '';

    if (cfg.textTheme === 'glass' && preset !== 'receipt' && preset !== 'frostedCard') {
      const m = 24;
      ctx.save();
      ctx.fillStyle = th.glassBg;
      ctx.strokeStyle = th.glassBorder;
      ctx.lineWidth = 1.5;
      roundRect(ctx, m, m, W - m * 2, H - m * 2, 28);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    const pad = cfg.textTheme === 'glass' ? 54 : 38;

    if (preset === 'classic') {
      // 经典竖卡：先估算顶部高度保证轨迹与标题不撞车，再支持文字整体缩放与位置微调
      let estTop = pad;
      if (resolveBrandSpec(cfg).id !== 'none') estTop += 36;
      if (titleText) estTop += 26;
      if (dateStr) estTop += 20;
      if (showRoute) {
        const rTop = estTop + 20;
        const routeBox = { x: pad + 18, y: rTop, w: W - (pad + 18) * 2, h: Math.max(160, H - pad - rTop - 12) };
        const proj = projectSegments(stats.segments, routeBox, cfg);
        drawRoute(ctx, proj, stats, { ...cfg, routeAlpha: cfg.routeAlpha ?? 0.92 });
      }

      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        const topY = drawHeaderCentered(ctx, W, pad, titleText, dateStr, cfg, th, fSpec);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        applyTextShadow(ctx, th, 14);
        const list = items.slice(0, 7);
        const availH = Math.max(200, H - pad - topY - 12);
        const stepY = list.length ? Math.min(118, availH / list.length) : 100;
        let cy = topY + (availH - stepY * (list.length - 1)) / 2;
        const valPx = Math.min(list.length >= 6 ? 44 : 50, Math.max(24, Math.round(stepY * 0.48)));
        const lblPx = Math.min(19, Math.max(13, Math.round(valPx * 0.4)));

        for (const it of list) {
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, lblPx, { role: 'label' });
          paintText(ctx, th, it.label, W / 2, cy - valPx * 0.5, W - pad * 2, 2.5);

          ctx.fillStyle = th.fg;
          setCanvasFont(ctx, fSpec, valPx, { role: 'value' });
          paintText(ctx, th, it.text, W / 2, cy + Math.max(8, Math.round(valPx * 0.24)), W - pad * 2, 4);
          cy += stepY;
        }
        ctx.restore();
      });
    } else if (preset === 'routeOnly') {
      let topY = pad + 12;
      if (titleText || dateStr || resolveBrandSpec(cfg).id !== 'none') {
        let estTop = pad;
        if (resolveBrandSpec(cfg).id !== 'none') estTop += 36;
        if (titleText) estTop += 26;
        if (dateStr) estTop += 20;
        topY = estTop + 18;
      }
      const routeBox = { x: pad + 16, y: topY, w: W - (pad + 16) * 2, h: Math.max(180, H - pad - topY - 12) };
      const proj = projectSegments(stats.segments, routeBox, cfg);
      drawRoute(ctx, proj, stats, cfg);
      if (titleText || dateStr || resolveBrandSpec(cfg).id !== 'none') {
        withTextTransform(ctx, W / 2, pad + 30, cfg, () => {
          drawHeaderCentered(ctx, W, pad, titleText, dateStr, cfg, th, fSpec);
        });
      }
    } else if (preset === 'pills') {
      // 胶囊气泡：描边圆角胶囊堆叠 + 可选底轨
      if (showRoute) {
        const routeBox = { x: pad + 24, y: pad + 24, w: W - (pad + 24) * 2, h: H - (pad + 24) * 2 };
        drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, { ...cfg, routeAlpha: cfg.routeAlpha ?? 0.34 });
      }
      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        const bSpec = resolveBrandSpec(cfg);
        const pillH = H < 740 ? 44 : 52;
        const pillGap = 11;
        const pillPadX = 22;
        const borderCol = th.fg;
        const pillBg = cfg.textTheme === 'dark' ? 'rgba(255,255,255,0.52)' : 'rgba(15,18,24,0.42)';

        const measureW = (txt, px) => {
          setCanvasFont(ctx, fSpec, px, { role: 'value' });
          return typeof ctx.measureText === 'function' ? ctx.measureText(txt).width : txt.length * px * 0.6;
        };

        const rows = [];
        const headRow = [];
        if (bSpec.id !== 'none') headRow.push({ kind: 'brand', w: bSpec.color ? 148 : 185 });
        if (dateStr || stats.startUnix) {
          const dTxt = dateStr || formatShortDateEn(stats);
          headRow.push({ kind: 'text', txt: dTxt, w: Math.min(240, measureW(dTxt, 19) + pillPadX * 2) });
        }
        headRow.push({ kind: 'icon', w: 66 });
        rows.push(headRow);
        if (titleText) rows.push([{ kind: 'text', txt: titleText.slice(0, 26), w: Math.min(W - pad * 2, measureW(titleText.slice(0, 26), 20) + pillPadX * 2) }]);

        let curRow = [], curW = 0;
        const maxRowW = W - pad * 2;
        for (const it of items.slice(0, 7)) {
          const txt = `${it.label} ${it.text}`;
          const pw = Math.min(maxRowW, Math.round(measureW(txt, 21) + pillPadX * 2));
          if (curRow.length && curW + pillGap + pw > maxRowW) {
            rows.push(curRow);
            curRow = [{ kind: 'text', txt, w: pw }];
            curW = pw;
          } else {
            curRow.push({ kind: 'text', txt, w: pw });
            curW += (curRow.length > 1 ? pillGap : 0) + pw;
          }
        }
        if (curRow.length) rows.push(curRow);

        const totalH = rows.length * pillH + Math.max(0, rows.length - 1) * (pillGap + 2);
        let y = Math.max(pad, (H - totalH) / 2);

        rows.forEach((row, rIdx) => {
          const rowW = row.reduce((a, b) => a + b.w, 0) + Math.max(0, row.length - 1) * pillGap;
          let x = Math.max(pad, (W - rowW) / 2 + (rIdx % 2 === 1 ? 14 : -10));
          x = Math.min(W - pad - rowW, Math.max(pad, x));
          for (const p of row) {
            ctx.save();
            ctx.fillStyle = pillBg;
            ctx.strokeStyle = borderCol;
            ctx.lineWidth = 2;
            roundRect(ctx, x, y, p.w, pillH, pillH / 2);
            ctx.fill();
            ctx.stroke();
            if (p.kind === 'brand') {
              drawBrandMark(ctx, x + p.w / 2, y + (pillH - 22) / 2, 22, 'center', cfg, th);
            } else if (p.kind === 'icon') {
              drawSportGlyph(ctx, x + p.w / 2, y + pillH / 2, 25, th.fg, track?.sport);
            } else {
              ctx.fillStyle = th.fg;
              setCanvasFont(ctx, fSpec, H < 740 ? 19 : 22, { role: 'value' });
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(p.txt, x + p.w / 2, y + pillH / 2 + 1, p.w - 24);
            }
            ctx.restore();
            x += p.w + pillGap;
          }
          y += pillH + pillGap + 2;
        });
        ctx.restore();
      });
    } else if (preset === 'dotted') {
      const list = items.slice(0, 7);
      const rowStep = H < 760 ? 38 : 46;
      const listH = list.length * rowStep + 76;
      if (showRoute) {
        const routeBox = { x: pad + 18, y: pad + 12, w: W - (pad + 18) * 2, h: Math.max(140, H - pad * 2 - listH - 20) };
        drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, cfg);
      }
      const startY = showRoute ? (H - pad - listH + 14) : Math.max(pad, (H - listH) / 2);
      withTextTransform(ctx, W / 2, startY + listH / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 10);
        let y = startY;
        const bSpec = resolveBrandSpec(cfg);
        if (bSpec.id !== 'none') {
          drawBrandMark(ctx, pad, y, 26, 'left', cfg, th);
        }
        if (titleText) {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 18, { role: 'label' });
          paintText(ctx, th, titleText.slice(0, 26), W - pad, y + 4, (W - pad * 2) * 0.55, 2.5);
        }
        if (bSpec.id !== 'none' || titleText) y += 44;

        for (const it of list) {
          setCanvasFont(ctx, fSpec, 21, { role: 'label' });
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillStyle = th.sub;
          paintText(ctx, th, it.label, pad, y + 18, (W - pad * 2) * 0.45, 2.5);
          const lw = typeof ctx.measureText === 'function' ? ctx.measureText(it.label).width : it.label.length * 18;

          setCanvasFont(ctx, fSpec, 24, { role: 'value' });
          ctx.textAlign = 'right';
          ctx.fillStyle = th.fg;
          paintText(ctx, th, it.text, W - pad, y + 18, (W - pad * 2) * 0.5, 3);
          const vw = typeof ctx.measureText === 'function' ? ctx.measureText(it.text).width : it.text.length * 14;

          const dStart = pad + lw + 14;
          const dEnd = W - pad - vw - 14;
          if (dEnd > dStart + 16) {
            ctx.fillStyle = th.sub;
            for (let dx = dStart; dx <= dEnd; dx += 12) {
              ctx.beginPath();
              ctx.arc(dx, y + 19, 1.8, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          y += rowStep;
        }
        ctx.restore();
      });
    } else if (preset === 'receipt') {
      const cardM = H < 760 ? 28 : 46;
      const cw = W - cardM * 2;
      const tooth = 16;
      const darkPaper = cfg.textTheme === 'dark';
      const paperBg = darkPaper ? 'rgba(20,23,30,0.92)' : 'rgba(255,255,255,0.94)';
      const paperFg = darkPaper ? '#f8fafc' : '#111827';
      const paperSub = darkPaper ? 'rgba(248,250,252,0.7)' : 'rgba(17,24,39,0.62)';

      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.28)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = paperBg;
        ctx.beginPath();
        ctx.moveTo(cardM, cardM);
        ctx.lineTo(cardM + cw, cardM);
        ctx.lineTo(cardM + cw, H - cardM - tooth);
        const steps = Math.floor(cw / (tooth * 2));
        const stepW = cw / steps;
        for (let s = steps - 1; s >= 0; s--) {
          ctx.lineTo(cardM + s * stepW + stepW / 2, H - cardM);
          ctx.lineTo(cardM + s * stepW, H - cardM - tooth);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        const ip = cardM + 42;
        let y = cardM + (H < 760 ? 24 : 36);
        const receiptAccent = (!darkPaper && colorLuminance(accent) > 0.88) ? '#fc4c02' : accent;
        const bSpec = resolveBrandSpec(cfg);
        if (bSpec.id !== 'none') {
          const markCfg = bSpec.color === '#FFFFFF' ? { ...cfg, brandStyle: 'strava-orange' } : cfg;
          drawBrandMark(ctx, W / 2, y, 25, 'center', markCfg, { fg: paperFg, sub: paperSub, brand: receiptAccent, halo: '' });
          y += 38;
        }
        drawSportGlyph(ctx, W / 2, y + 16, 40, receiptAccent, track?.sport);
        y += 46;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        if (titleText) {
          ctx.fillStyle = paperFg;
          setCanvasFont(ctx, fSpec, 23, { role: 'value' });
          ctx.fillText(titleText.slice(0, 24), W / 2, y, cw - 84);
          y += 30;
        }
        if (dateStr) {
          ctx.fillStyle = paperSub;
          setCanvasFont(ctx, fSpec, 15, { role: 'label' });
          ctx.fillText(dateStr, W / 2, y);
          y += 22;
        }
        y += 8;
        ctx.strokeStyle = darkPaper ? 'rgba(255,255,255,0.2)' : 'rgba(17,24,39,0.16)';
        ctx.lineWidth = 2;
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(ip, y); ctx.lineTo(W - ip, y); ctx.stroke();
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
        y += 18;

        const list = items.slice(0, 6);
        const rowStep = H < 760 ? 36 : 44;
        for (const it of list) {
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillStyle = paperSub;
          setCanvasFont(ctx, fSpec, 19, { role: 'label' });
          ctx.fillText(it.label, ip, y + 16, cw * 0.44);
          ctx.textAlign = 'right';
          ctx.fillStyle = paperFg;
          setCanvasFont(ctx, fSpec, 22, { role: 'value' });
          ctx.fillText(it.text, W - ip, y + 16, cw * 0.5);
          y += rowStep;
        }

        if (showRoute) {
          const rH = (H - cardM - tooth - 22) - (y + 10);
          if (rH >= 85) {
            const routeBox = { x: ip + 10, y: y + 10, w: cw - 104, h: rH };
            const resolvedRc = resolveRouteColor(cfg.routeColor);
            const receiptRouteColor = (!darkPaper && resolvedRc !== 'elev' && colorLuminance(resolvedRc) > 0.88) ? '#fc4c02' : resolvedRc;
            drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, {
              ...cfg,
              routeColor: receiptRouteColor,
              lineWidth: Math.min(6, Number(cfg.lineWidth) || 5),
              textTheme: darkPaper ? 'light' : 'dark',
            });
          }
        }
        ctx.restore();
      });
    } else if (preset === 'split') {
      const portrait = W < H * 0.85;
      if (portrait) {
        const topRouteH = showRoute ? Math.round((H - pad * 2) * 0.44) : 0;
        if (showRoute) {
          drawRoute(ctx, projectSegments(stats.segments, { x: pad, y: pad, w: W - pad * 2, h: topRouteH }, cfg), stats, cfg);
        }
        const sy = showRoute ? (pad + topRouteH + 18) : pad;
        withTextTransform(ctx, W / 2, sy + (H - pad - sy) / 2, cfg, () => {
          ctx.save();
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          applyTextShadow(ctx, th, 12);
          let y = sy;
          if (resolveBrandSpec(cfg).id !== 'none') { drawBrandMark(ctx, pad, y, 24, 'left', cfg, th); y += 32; }
          if (titleText) {
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 24, { role: 'value' });
            paintText(ctx, th, titleText.slice(0, 26), pad, y, W - pad * 2, 2.5);
            y += 30;
          }
          if (dateStr) {
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 14, { role: 'label' });
            paintText(ctx, th, dateStr, pad, y, 0, 2);
            y += 22;
          }
          y += 10;
          const list = items.slice(0, 6);
          const cols = list.length > 2 ? 2 : 1;
          const rows = Math.ceil(list.length / cols);
          const rowH = Math.min(96, Math.max(64, (H - pad - y) / Math.max(1, rows)));
          const colW = cols === 2 ? (W - pad * 2 - 18) / 2 : (W - pad * 2);
          list.forEach((it, idx) => {
            const c = cols === 2 ? idx % 2 : 0;
            const r = cols === 2 ? Math.floor(idx / 2) : idx;
            const x = pad + c * (colW + 18);
            const yy = y + r * rowH;
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 16, { role: 'label' });
            paintText(ctx, th, it.label, x, yy, colW, 2.5);
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 34, { role: 'value' });
            paintText(ctx, th, it.text, x, yy + 22, colW, 3);
          });
          ctx.restore();
        });
      } else {
        const leftW = Math.round((W - pad * 2) * 0.54);
        if (showRoute) {
          const routeBox = { x: pad, y: pad + 16, w: leftW - 24, h: H - pad * 2 - 32 };
          drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, cfg);
        }

        const rx = showRoute ? (pad + leftW + 18) : pad;
        const rw = W - pad - rx;
        withTextTransform(ctx, rx + rw / 2, H / 2, cfg, () => {
          ctx.save();
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          applyTextShadow(ctx, th, 12);

          let y = pad + 8;
          if (resolveBrandSpec(cfg).id !== 'none') {
            drawBrandMark(ctx, rx, y, 24, 'left', cfg, th);
            y += 32;
          }
          if (titleText) {
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 24, { role: 'value' });
            paintText(ctx, th, titleText.slice(0, 26), rx, y, rw, 2.5);
            y += 30;
          }
          if (dateStr) {
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 14, { role: 'label' });
            paintText(ctx, th, dateStr, rx, y, 0, 2);
            y += 22;
          }
          y += 12;

          const list = items.slice(0, 6);
          const cols = list.length > 4 ? 2 : 1;
          const rows = Math.ceil(list.length / cols);
          const rowH = Math.min(92, Math.max(66, (H - pad - y) / Math.max(1, rows)));
          const colW = cols === 2 ? (rw - 16) / 2 : rw;

          list.forEach((it, idx) => {
            const c = cols === 2 ? idx % 2 : 0;
            const r = cols === 2 ? Math.floor(idx / 2) : idx;
            const x = rx + c * (colW + 16);
            const yy = y + r * rowH;
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 16, { role: 'label' });
            paintText(ctx, th, it.label, x, yy, colW, 2.5);

            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, cols === 2 ? 32 : 38, { role: 'value' });
            paintText(ctx, th, it.text, x, yy + 22, colW, 3);
          });
          ctx.restore();
        });
      }
    } else if (preset === 'bar') {
      const list = items.slice(0, 6);
      const wrap2Rows = W < 780 && list.length > 3;
      const barH = wrap2Rows ? 210 : 148;
      const headerH = (resolveBrandSpec(cfg).id !== 'none' || titleText) ? 62 : 12;
      if (showRoute) {
        const routeBox = { x: pad + 20, y: pad + headerH, w: W - (pad + 20) * 2, h: Math.max(120, H - pad * 2 - headerH - barH - 16) };
        drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, cfg);
      }

      const y0 = showRoute ? (H - pad - barH + 20) : ((H - (wrap2Rows ? 150 : 72)) / 2);
      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 12);
        ctx.textBaseline = 'top';

        if (resolveBrandSpec(cfg).id !== 'none' || titleText) {
          ctx.textAlign = 'left';
          const hx = pad;
          if (titleText) {
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 24, { role: 'value' });
            paintText(ctx, th, titleText.slice(0, 34), hx, pad, W - pad * 2 - 180, 2.5);
          }
          if (dateStr) {
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 14, { role: 'label' });
            paintText(ctx, th, dateStr, hx, pad + (titleText ? 30 : 0), 0, 2);
          }
          if (resolveBrandSpec(cfg).id !== 'none') {
            drawBrandMark(ctx, W - pad, pad + 2, 22, 'right', cfg, th);
          }
        }

        if (list.length) {
          if (wrap2Rows) {
            const half = Math.ceil(list.length / 2);
            drawMetricRow(ctx, list.slice(0, half), { x: pad, y: y0, w: W - pad * 2 }, th, fSpec, { labelPx: 15, valPx: 32, gapY: 22 });
            drawMetricRow(ctx, list.slice(half), { x: pad, y: y0 + 86, w: W - pad * 2 }, th, fSpec, { labelPx: 15, valPx: 32, gapY: 22 });
          } else {
            drawMetricRow(ctx, list, { x: pad, y: y0, w: W - pad * 2 }, th, fSpec, { labelPx: 16, valPx: list.length >= 5 ? 32 : 38, gapY: 26 });
          }
        }
        ctx.restore();
      });
    } else if (preset === 'climb') {
      const topBar = 68;
      const eleH = stats.profile && stats.profile.length >= 2 ? (H < 720 ? 130 : 156) : 0;
      const footH = 112;
      const routeH = showRoute ? Math.max(140, H - pad * 2 - topBar - eleH - footH - 20) : 0;
      if (showRoute) {
        const routeBox = { x: pad + 16, y: pad + topBar, w: W - (pad + 16) * 2, h: routeH };
        drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, cfg);
      }

      if (eleH > 0) {
        const eleY = showRoute ? (pad + topBar + routeH + 10) : (pad + topBar + 40);
        const eleUseH = showRoute ? eleH : Math.max(eleH, H - pad * 2 - topBar - footH - 60);
        drawEleProfile(ctx, { x: pad, y: eleY, w: W - pad * 2, h: eleUseH }, stats, cfg);
      }

      const list = items.slice(0, 6);
      withTextTransform(ctx, W / 2, H - pad - footH / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 12);
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, 26, { role: 'value' });
        paintText(ctx, th, titleText || 'SEGMENT', pad, pad, W - pad * 2 - 180, 2.5);
        if (dateStr) {
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 14, { role: 'label' });
          paintText(ctx, th, dateStr, pad, pad + 32, 0, 2);
        }
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, W - pad, pad + 2, 22, 'right', cfg, th);
        }
        if (list.length) {
          drawMetricRow(ctx, list, { x: pad, y: H - pad - footH + 16, w: W - pad * 2 }, th, fSpec, {
            labelPx: 15,
            valPx: list.length >= 5 ? 30 : 35,
            gapY: 24,
          });
        }
        ctx.restore();
      });
    } else if (preset === 'frostedCard') {
      // 磨砂玻璃卡：独立毛玻璃容器 + 主里程大数 + 2/3 列半透数据磁贴
      const m = 28;
      const cw = W - m * 2, ch = H - m * 2;
      const ip = m + 32;
      const darkCard = cfg.textTheme !== 'dark';
      const cardAccent = ((darkCard && colorLuminance(accent) < 0.18) || (!darkCard && colorLuminance(accent) > 0.88)) ? '#fc4c02' : accent;
      const cardBg = cfg.textTheme === 'dark'
        ? 'rgba(250,251,254,0.88)'
        : (cfg.textTheme === 'glass' ? 'rgba(18,22,32,0.58)' : 'rgba(14,17,24,0.74)');
      const cardBorder = cfg.textTheme === 'dark' ? 'rgba(17,24,39,0.12)' : 'rgba(255,255,255,0.22)';
      const cardTh = {
        fg: darkCard ? '#ffffff' : '#111827',
        sub: darkCard ? 'rgba(255,255,255,0.72)' : 'rgba(17,24,39,0.62)',
        brand: cardAccent,
        shadow: darkCard ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.5)',
        halo: '',
      };
      const tileBg = darkCard ? 'rgba(255,255,255,0.08)' : 'rgba(17,24,39,0.05)';
      const tileBorder = darkCard ? 'rgba(255,255,255,0.14)' : 'rgba(17,24,39,0.10)';

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.34)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = cardBg;
      ctx.strokeStyle = cfg.textTheme === 'glass' ? hexToRgba(cardAccent, 0.45) : cardBorder;
      ctx.lineWidth = 1.6;
      roundRect(ctx, m, m, cw, ch, 28);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      const hero = items[0] || null;
      const rest = items.slice(1, 7);
      const isWide = W > H * 1.15;

      let y = m + 28;
      const bSpec = resolveBrandSpec(cfg);
      if (bSpec.id !== 'none') {
        const markCfg = (bSpec.color === '#FFFFFF' && !darkCard) ? { ...cfg, brandStyle: 'strava-orange' } : cfg;
        drawBrandMark(ctx, ip, y, 22, 'left', markCfg, cardTh);
      }
      drawSportGlyph(ctx, W - ip - 14, y + 11, 24, cardAccent, track?.sport);
      if (dateStr) {
        ctx.save();
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillStyle = cardTh.sub;
        setCanvasFont(ctx, fSpec, 13, { role: 'label' });
        ctx.fillText(dateStr, W - ip - 38, y + 4);
        ctx.restore();
      }
      y += 34;
      if (titleText) {
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = cardTh.fg;
        setCanvasFont(ctx, fSpec, 22, { role: 'value' });
        ctx.fillText(titleText.slice(0, 32), ip, y, cw - 64);
        ctx.restore();
        y += 32;
      }

      if (isWide) {
        const leftW = Math.round((cw - 64) * 0.46);
        const rx = ip + leftW + 24;
        const rw = W - ip - rx;
        const bodyH = H - m - 28 - y;
        const heroH = hero ? 92 : 0;
        if (hasRoute) {
          const rBox = { x: ip, y: y + 6, w: leftW, h: Math.max(120, bodyH - heroH - 14) };
          ctx.save();
          ctx.fillStyle = tileBg;
          roundRect(ctx, rBox.x, rBox.y, rBox.w, rBox.h, 18);
          ctx.fill();
          ctx.restore();
          drawRoute(ctx, projectSegments(stats.segments, { x: rBox.x + 14, y: rBox.y + 14, w: rBox.w - 28, h: rBox.h - 28 }, cfg), stats, {
            ...cfg,
            textTheme: darkCard ? 'light' : 'dark',
          });
        }
        withTextTransform(ctx, W / 2, H / 2, cfg, () => {
          if (hero) {
            const hy = hasRoute ? (H - m - 24 - heroH) : (y + 20);
            ctx.save();
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillStyle = cardAccent;
            setCanvasFont(ctx, fSpec, 14, { role: 'label' });
            ctx.fillText(hero.label, ip, hy);
            ctx.fillStyle = cardTh.fg;
            setCanvasFont(ctx, fSpec, 48, { role: 'value' });
            ctx.fillText(hero.text, ip, hy + 20, leftW);
            ctx.restore();
          }
          if (rest.length) {
            const cols = rest.length <= 2 ? 1 : 2;
            drawMetricTileGrid(ctx, rest, { x: rx, y: y + 6, w: rw, h: bodyH - 8 }, cols, cardTh, fSpec, {
              tileBg, tileBorder, labelColor: cardTh.sub, valColor: cardTh.fg,
            });
          }
        });
      } else {
        const cols = rest.length <= 2 ? Math.max(1, rest.length) : (rest.length === 4 ? 2 : 3);
        const rows = Math.ceil(rest.length / cols);
        const gridH = rest.length ? (rows * (rows >= 2 ? 86 : 96) + (rows - 1) * 10) : 0;
        const heroH = hero ? 84 : 0;
        const availForRoute = H - m - 28 - y - heroH - gridH - 18;
        if (hasRoute && availForRoute >= 110) {
          const rBox = { x: ip, y: y + 4, w: cw - 64, h: availForRoute };
          ctx.save();
          ctx.fillStyle = tileBg;
          roundRect(ctx, rBox.x, rBox.y, rBox.w, rBox.h, 18);
          ctx.fill();
          ctx.restore();
          drawRoute(ctx, projectSegments(stats.segments, { x: rBox.x + 16, y: rBox.y + 16, w: rBox.w - 32, h: rBox.h - 32 }, cfg), stats, {
            ...cfg,
            textTheme: darkCard ? 'light' : 'dark',
          });
          y += availForRoute + 16;
        }
        withTextTransform(ctx, W / 2, H / 2, cfg, () => {
          let ty = y;
          if (!hasRoute && availForRoute > 40) ty += Math.round(availForRoute * 0.25);
          if (hero) {
            ctx.save();
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillStyle = cardAccent;
            setCanvasFont(ctx, fSpec, 15, { role: 'label' });
            ctx.fillText(hero.label, ip, ty);
            ctx.fillStyle = cardTh.fg;
            setCanvasFont(ctx, fSpec, 52, { role: 'value' });
            ctx.fillText(hero.text, ip, ty + 20, cw - 64);
            ctx.restore();
            ty += heroH;
          }
          if (rest.length) {
            drawMetricTileGrid(ctx, rest, { x: ip, y: ty, w: cw - 64, h: gridH }, cols, cardTh, fSpec, {
              tileBg, tileBorder, labelColor: cardTh.sub, valColor: cardTh.fg,
            });
          }
        });
      }
    } else if (preset === 'magazine') {
      // 杂志大字海报：特大主指标 + 细分割线 + 优雅底部多栏
      const hero = items[0] || null;
      const rest = items.slice(1, 5);
      const footH = rest.length ? 86 : 0;
      const isWide = W > H * 1.25;
      let topY = pad;
      const bSpec = resolveBrandSpec(cfg);
      if (bSpec.id !== 'none' || dateStr || stats.startUnix) {
        if (bSpec.id !== 'none') drawBrandMark(ctx, pad, topY, 22, 'left', cfg, th);
        const dTxt = dateStr || formatShortDateEn(stats);
        if (dTxt) {
          ctx.save();
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 14, { role: 'label' });
          applyTextShadow(ctx, th, 8);
          paintText(ctx, th, dTxt, W - pad, topY + 4, (W - pad * 2) * 0.48, 2);
          ctx.restore();
        }
        topY += 34;
      }
      ctx.save();
      ctx.strokeStyle = th.sub;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(pad, topY); ctx.lineTo(W - pad, topY); ctx.stroke();
      ctx.restore();
      topY += 16;

      if (titleText) {
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, 24, { role: 'value' });
        applyTextShadow(ctx, th, 10);
        paintText(ctx, th, titleText.slice(0, 32), pad, topY, W - pad * 2, 2.5);
        ctx.restore();
        topY += 36;
      }

      if (isWide) {
        const leftW = Math.round((W - pad * 2) * 0.48);
        if (hasRoute) {
          const rBox = { x: pad + leftW + 24, y: topY, w: W - pad * 2 - leftW - 24, h: Math.max(120, H - pad - topY - footH - 22) };
          drawRoute(ctx, projectSegments(stats.segments, rBox, cfg), stats, cfg);
        }
        withTextTransform(ctx, W / 2, H / 2, cfg, () => {
          if (hero) {
            ctx.save();
            applyTextShadow(ctx, th, 14);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillStyle = accent;
            setCanvasFont(ctx, fSpec, 16, { role: 'label' });
            paintText(ctx, th, hero.label, pad, topY + 12, leftW, 2);
            const bigPx = Math.min(104, Math.round(H * 0.16));
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, bigPx, { role: 'value' });
            paintText(ctx, th, hero.value, pad, topY + 34, leftW - 60, 4);
            if (hero.unit) {
              ctx.fillStyle = th.sub;
              setCanvasFont(ctx, fSpec, 24, { role: 'label' });
              paintText(ctx, th, hero.unit, pad, topY + 34 + bigPx + 4, leftW, 2.5);
            }
            ctx.restore();
          }
          if (rest.length) {
            const fy = H - pad - footH;
            ctx.save();
            ctx.strokeStyle = th.sub;
            ctx.globalAlpha = 0.45;
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(pad, fy - 14); ctx.lineTo(W - pad, fy - 14); ctx.stroke();
            ctx.restore();
            drawMetricRow(ctx, rest, { x: pad, y: fy, w: W - pad * 2 }, th, fSpec, {
              labelPx: 14, valPx: 30, gapY: 22,
              dividerColor: cfg.textTheme === 'dark' ? 'rgba(17,24,39,0.2)' : 'rgba(255,255,255,0.22)',
            });
          }
        });
      } else {
        const bigPx = Math.min(112, Math.max(66, Math.round(Math.min(W * 0.16, H * 0.12))));
        const heroBlockH = hero ? (bigPx + 58) : 0;
        const routeAvail = H - pad - topY - heroBlockH - footH - 28;
        if (hasRoute && routeAvail >= 120) {
          drawRoute(ctx, projectSegments(stats.segments, { x: pad + 18, y: topY + heroBlockH + 8, w: W - (pad + 18) * 2, h: routeAvail }, cfg), stats, cfg);
        }
        withTextTransform(ctx, W / 2, H / 2, cfg, () => {
          if (hero) {
            const hy = hasRoute ? topY : (topY + Math.max(0, routeAvail * 0.35));
            ctx.save();
            applyTextShadow(ctx, th, 14);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = accent;
            setCanvasFont(ctx, fSpec, 16, { role: 'label' });
            paintText(ctx, th, hero.label, W / 2, hy, W - pad * 2, 2);
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, bigPx, { role: 'value' });
            const heroStr = hero.unit ? `${hero.value} ${hero.unit}` : hero.text;
            paintText(ctx, th, heroStr, W / 2, hy + 24, W - pad * 2, 4.5);
            ctx.restore();
          }
          if (rest.length) {
            const fy = H - pad - footH;
            ctx.save();
            ctx.strokeStyle = th.sub;
            ctx.globalAlpha = 0.45;
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(pad, fy - 14); ctx.lineTo(W - pad, fy - 14); ctx.stroke();
            ctx.restore();
            drawMetricRow(ctx, rest, { x: pad, y: fy, w: W - pad * 2 }, th, fSpec, {
              labelPx: 14, valPx: rest.length >= 4 ? 26 : 32, gapY: 22,
              dividerColor: cfg.textTheme === 'dark' ? 'rgba(17,24,39,0.2)' : 'rgba(255,255,255,0.22)',
            });
          }
        });
      }
    } else if (preset === 'minimalDual') {
      // 双行极简底栏：上方纯净轨迹，底部两行极简信息带
      const list = items.slice(0, 6);
      const wrap2 = W < 760 && list.length > 3;
      const footH = wrap2 ? 210 : 140;
      if (hasRoute) {
        drawRoute(ctx, projectSegments(stats.segments, { x: pad + 16, y: pad + 8, w: W - (pad + 16) * 2, h: Math.max(120, H - pad * 2 - footH - 18) }, cfg), stats, cfg);
      }
      const fy = hasRoute ? (H - pad - footH) : Math.max(pad, (H - footH) / 2);
      withTextTransform(ctx, W / 2, fy + footH / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 11);
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        const headLeft = titleText ? titleText.slice(0, 32) : (dateStr || 'ACTIVITY');
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, 22, { role: 'value' });
        paintText(ctx, th, headLeft, pad, fy, W - pad * 2 - 180, 2.5);
        if (titleText && dateStr) {
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 13, { role: 'label' });
          paintText(ctx, th, dateStr, pad, fy + 26, W - pad * 2 - 180, 2);
        }
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, W - pad, fy + 2, 22, 'right', cfg, th);
        }
        const lineY = fy + (titleText && dateStr ? 48 : 34);
        ctx.save();
        ctx.strokeStyle = th.sub;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(pad, lineY); ctx.lineTo(W - pad, lineY); ctx.stroke();
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.95;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(pad, lineY); ctx.lineTo(pad + 54, lineY); ctx.stroke();
        ctx.restore();

        if (list.length) {
          const rowY = lineY + 14;
          if (wrap2) {
            const half = Math.ceil(list.length / 2);
            drawMetricRow(ctx, list.slice(0, half), { x: pad, y: rowY, w: W - pad * 2 }, th, fSpec, { labelPx: 14, valPx: 30, gapY: 20 });
            drawMetricRow(ctx, list.slice(half), { x: pad, y: rowY + 74, w: W - pad * 2 }, th, fSpec, { labelPx: 14, valPx: 30, gapY: 20 });
          } else {
            drawMetricRow(ctx, list, { x: pad, y: rowY, w: W - pad * 2 }, th, fSpec, { labelPx: 15, valPx: list.length >= 5 ? 30 : 34, gapY: 22 });
          }
        }
        ctx.restore();
      });
    } else if (preset === 'leftRail') {
      // 左侧竖排数据条：左栏半透条+色带竖排指标，右区纯享轨迹
      const railW = hasRoute ? Math.round(Math.min(340, Math.max(220, (W - pad * 2) * 0.34))) : Math.min(480, W - pad * 2);
      const railX = hasRoute ? pad : Math.round((W - railW) / 2);
      if (hasRoute) {
        const rx = pad + railW + 24;
        drawRoute(ctx, projectSegments(stats.segments, { x: rx, y: pad + 12, w: Math.max(120, W - pad - rx), h: H - pad * 2 - 24 }, cfg), stats, cfg);
      }
      withTextTransform(ctx, railX + railW / 2, H / 2, cfg, () => {
        ctx.save();
        if (cfg.textTheme !== 'glass') {
          ctx.fillStyle = cfg.textTheme === 'dark' ? 'rgba(255,255,255,0.52)' : 'rgba(12,14,20,0.38)';
          roundRect(ctx, railX, pad, railW, H - pad * 2, 18);
          ctx.fill();
        }
        // 左侧强调竖条
        ctx.fillStyle = accent;
        roundRect(ctx, railX + 10, pad + 18, 4, H - pad * 2 - 36, 2);
        ctx.fill();

        const ix = railX + 26;
        const iw = railW - 40;
        let y = pad + 20;
        applyTextShadow(ctx, th, 10);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, ix, y, 20, 'left', cfg, th);
          y += 28;
        }
        if (titleText) {
          ctx.fillStyle = th.fg;
          setCanvasFont(ctx, fSpec, 20, { role: 'value' });
          paintText(ctx, th, titleText.slice(0, 22), ix, y, iw, 2.5);
          y += 26;
        }
        if (dateStr) {
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 13, { role: 'label' });
          paintText(ctx, th, dateStr, ix, y, iw, 2);
          y += 20;
        }
        y += 10;
        const list = items.slice(0, 6);
        const availH = Math.max(160, H - pad - 18 - y);
        const rowH = list.length ? availH / list.length : 80;
        const valPx = Math.min(36, Math.max(20, Math.round(rowH * 0.44)));
        list.forEach((it, idx) => {
          const yy = y + idx * rowH;
          if (idx > 0) {
            ctx.save();
            ctx.strokeStyle = th.sub;
            ctx.globalAlpha = 0.22;
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(ix, yy - 4); ctx.lineTo(ix + iw, yy - 4); ctx.stroke();
            ctx.restore();
          }
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 14, { role: 'label' });
          paintText(ctx, th, it.label, ix, yy + 4, iw, 2);
          ctx.fillStyle = th.fg;
          setCanvasFont(ctx, fSpec, valPx, { role: 'value' });
          paintText(ctx, th, it.text, ix, yy + 22, iw, 3);
        });
        ctx.restore();
      });
    } else if (preset === 'hud') {
      // HUD 仪表叠层：四直角准星框 + 轨迹 + 集成海拔剖面与遥测格栅
      const tick = 20;
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      const bx0 = pad, by0 = pad, bx1 = W - pad, by1 = H - pad;
      ctx.beginPath();
      ctx.moveTo(bx0, by0 + tick); ctx.lineTo(bx0, by0); ctx.lineTo(bx0 + tick, by0);
      ctx.moveTo(bx1 - tick, by0); ctx.lineTo(bx1, by0); ctx.lineTo(bx1, by0 + tick);
      ctx.moveTo(bx0, by1 - tick); ctx.lineTo(bx0, by1); ctx.lineTo(bx0 + tick, by1);
      ctx.moveTo(bx1 - tick, by1); ctx.lineTo(bx1, by1); ctx.lineTo(bx1, by1 - tick);
      ctx.stroke();
      ctx.restore();

      const innerP = pad + 16;
      const topH = 44;
      const hasEle = stats.profile && stats.profile.length >= 2;
      const isNarrow = W < 780;
      const hudH = isNarrow ? (hasEle ? 280 : 170) : (hasEle ? 182 : 126);
      if (hasRoute) {
        drawRoute(ctx, projectSegments(stats.segments, { x: innerP + 8, y: innerP + topH, w: W - (innerP + 8) * 2, h: Math.max(120, H - innerP * 2 - topH - hudH - 16) }, cfg), stats, cfg);
      }

      const list = items.slice(0, 6);
      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 10);
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(innerP + 5, innerP + 11, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, 20, { role: 'value' });
        paintText(ctx, th, (titleText || 'TELEMETRY').slice(0, 28), innerP + 16, innerP, W - innerP * 2 - 200, 2.5);
        if (dateStr) {
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 13, { role: 'label' });
          paintText(ctx, th, dateStr, innerP + 16, innerP + 24, W - innerP * 2 - 200, 2);
        }
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, W - innerP, innerP + 1, 20, 'right', cfg, th);
        }

        const hudY = hasRoute ? (H - innerP - hudH) : Math.max(innerP + topH + 20, (H - hudH) / 2);
        const tileBg = cfg.textTheme === 'dark' ? 'rgba(255,255,255,0.56)' : 'rgba(12,16,24,0.50)';
        const tileBorder = cfg.textTheme === 'dark' ? 'rgba(17,24,39,0.16)' : 'rgba(255,255,255,0.18)';
        if (hasEle && !isNarrow) {
          const eleW = Math.round((W - innerP * 2) * 0.44);
          ctx.save();
          ctx.fillStyle = tileBg;
          ctx.strokeStyle = tileBorder;
          ctx.lineWidth = 1.2;
          roundRect(ctx, innerP, hudY, eleW, hudH, 12);
          ctx.fill(); ctx.stroke();
          ctx.restore();
          drawEleProfile(ctx, { x: innerP + 10, y: hudY + 10, w: eleW - 20, h: hudH - 20 }, stats, cfg);
          const gx = innerP + eleW + 14;
          const gw = W - innerP - gx;
          drawMetricTileGrid(ctx, list, { x: gx, y: hudY, w: gw, h: hudH }, list.length <= 2 ? 1 : (list.length <= 4 ? 2 : 3), th, fSpec, {
            tileBg, tileBorder, radius: 12, gap: 8, valPx: 26, labelPx: 13, halo: 2,
          });
        } else if (hasEle && isNarrow) {
          const eleH = 110;
          ctx.save();
          ctx.fillStyle = tileBg;
          ctx.strokeStyle = tileBorder;
          ctx.lineWidth = 1.2;
          roundRect(ctx, innerP, hudY, W - innerP * 2, eleH, 12);
          ctx.fill(); ctx.stroke();
          ctx.restore();
          drawEleProfile(ctx, { x: innerP + 10, y: hudY + 8, w: W - innerP * 2 - 20, h: eleH - 16 }, stats, cfg);
          drawMetricTileGrid(ctx, list, { x: innerP, y: hudY + eleH + 10, w: W - innerP * 2, h: hudH - eleH - 10 }, Math.min(3, Math.max(1, list.length)), th, fSpec, {
            tileBg, tileBorder, radius: 12, gap: 8, valPx: 26, labelPx: 13, halo: 2,
          });
        } else {
          drawMetricTileGrid(ctx, list, { x: innerP, y: hudY, w: W - innerP * 2, h: hudH }, Math.min(3, Math.max(1, list.length)), th, fSpec, {
            tileBg, tileBorder, radius: 12, gap: 8, valPx: 28, labelPx: 14, halo: 2,
          });
        }
        ctx.restore();
      });
    } else if (preset === 'medal') {
      // 赛事纪念牌：双环徽章框住轨迹/运动图标 + 荣耀距离 + 下方分栏统计
      const crestR = Math.round(Math.min((W - pad * 2) * 0.34, (H - pad * 2) * 0.25));
      const cx = W / 2;
      const topPad = resolveBrandSpec(cfg).id !== 'none' ? pad + 34 : pad + 8;
      const cy = topPad + crestR + 8;

      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, crestR, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = th.fg;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.arc(cx, cy, crestR - 10, 0, Math.PI * 2); ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.restore();

      const innerSq = Math.round((crestR - 20) * 1.32);
      if (hasRoute) {
        drawRoute(ctx, projectSegments(stats.segments, { x: cx - innerSq / 2, y: cy - innerSq / 2, w: innerSq, h: innerSq }, cfg), stats, cfg);
      } else {
        drawSportGlyph(ctx, cx, cy, Math.round(crestR * 0.65), accent, track?.sport);
      }

      const hero = items[0] || null;
      const rest = items.slice(1, 5);
      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 12);
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, cx, pad, 22, 'center', cfg, th);
        }
        let y = cy + crestR + 18;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, 24, { role: 'value' });
        paintText(ctx, th, (titleText || 'FINISHER').slice(0, 28), cx, y, W - pad * 2, 2.5);
        y += 30;
        if (dateStr) {
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 14, { role: 'label' });
          paintText(ctx, th, dateStr, cx, y, W - pad * 2, 2);
          y += 22;
        }
        if (hero) {
          y += 6;
          ctx.fillStyle = accent;
          setCanvasFont(ctx, fSpec, 46, { role: 'value' });
          paintText(ctx, th, hero.text, cx, y, W - pad * 2, 4);
          y += 54;
        }
        if (rest.length) {
          const rowY = Math.min(H - pad - 70, y + 10);
          drawMetricRow(ctx, rest, { x: pad, y: rowY, w: W - pad * 2 }, th, fSpec, {
            labelPx: 14, valPx: rest.length >= 4 ? 26 : 30, gapY: 20,
            dividerColor: cfg.textTheme === 'dark' ? 'rgba(17,24,39,0.2)' : 'rgba(255,255,255,0.22)',
          });
        }
        ctx.restore();
      });
    } else if (preset === 'cornerStamp') {
      // 角标印章：紧凑高对比方块印章，适合缩放在照片角落
      const m = pad;
      const bw = W - m * 2, bh = H - m * 2;
      if (hasRoute) {
        const rSize = Math.min(bw, bh) * 0.68;
        drawRoute(ctx, projectSegments(stats.segments, { x: W - m - rSize - 14, y: m + 56, w: rSize, h: rSize }, cfg), stats, {
          ...cfg,
          routeAlpha: cfg.routeAlpha ?? 0.36,
        });
      }
      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        ctx.strokeStyle = th.fg;
        ctx.lineWidth = 3;
        roundRect(ctx, m, m, bw, bh, 22);
        ctx.stroke();
        ctx.fillStyle = accent;
        roundRect(ctx, m + 16, m + 16, 10, 32, 5);
        ctx.fill();

        applyTextShadow(ctx, th, 11);
        const ip = m + 36;
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, ip, m + 20, 22, 'left', cfg, th);
        }
        drawSportGlyph(ctx, W - m - 32, m + 31, 26, accent, track?.sport);

        let y = m + 68;
        if (titleText) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 18, { role: 'label' });
          paintText(ctx, th, titleText.slice(0, 22), ip, y, bw - 56, 2);
          y += 26;
        }
        if (dateStr) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 13, { role: 'label' });
          paintText(ctx, th, dateStr, ip, y, bw - 56, 2);
          y += 22;
        }

        const hero = items[0] || null;
        const subItems = items.slice(1, 5);
        const subH = subItems.length > 2 ? 148 : (subItems.length ? 76 : 0);
        if (hero) {
          const heroY = Math.max(y + 12, (H - m - 24 - subH - 94));
          const heroPx = Math.min(72, Math.max(44, Math.round(Math.min(bw, bh) * 0.13)));
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillStyle = accent;
          setCanvasFont(ctx, fSpec, 15, { role: 'label' });
          paintText(ctx, th, hero.label, ip, heroY, bw - 56, 2);
          ctx.fillStyle = th.fg;
          setCanvasFont(ctx, fSpec, heroPx, { role: 'value' });
          paintText(ctx, th, hero.text, ip, heroY + 20, bw - 56, 4);
        }
        if (subItems.length) {
          const cols = 2;
          const sy = H - m - 22 - subH;
          const colW = (bw - 56 - 16) / 2;
          subItems.forEach((it, idx) => {
            const c = idx % cols;
            const r = Math.floor(idx / cols);
            const sx = ip + c * (colW + 16);
            const yy = sy + r * 72;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 14, { role: 'label' });
            paintText(ctx, th, it.label, sx, yy, colW, 2);
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 28, { role: 'value' });
            paintText(ctx, th, it.text, sx, yy + 19, colW, 3);
          });
        }
        ctx.restore();
      });
    } else if (preset === 'stravaPro') {
      // Pro 宽幅条幅：左迷你轨迹 + 中主距离与标题 + 右 2x2 数据矩阵（竖图自动堆叠）
      const hero = items[0] || null;
      const rest = items.slice(1, 5);
      const wide = W >= H * 1.15;
      if (wide) {
        const routeSq = hasRoute ? Math.min(H - pad * 2, Math.round(W * 0.24)) : 0;
        if (hasRoute) {
          const ry = Math.round((H - routeSq) / 2);
          ctx.save();
          ctx.strokeStyle = th.sub;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 1.5;
          roundRect(ctx, pad, ry, routeSq, routeSq, 16);
          ctx.stroke();
          ctx.restore();
          drawRoute(ctx, projectSegments(stats.segments, { x: pad + 14, y: ry + 14, w: routeSq - 28, h: routeSq - 28 }, cfg), stats, cfg);
        }
        const midX = hasRoute ? (pad + routeSq + 28) : pad;
        const rightW = rest.length ? Math.round((W - pad - midX) * 0.48) : 0;
        const midW = Math.max(180, W - pad - midX - (rightW ? rightW + 24 : 0));

        withTextTransform(ctx, W / 2, H / 2, cfg, () => {
          ctx.save();
          applyTextShadow(ctx, th, 12);
          ctx.textBaseline = 'top';
          ctx.textAlign = 'left';
          let my = pad + 8;
          if (resolveBrandSpec(cfg).id !== 'none') {
            drawBrandMark(ctx, midX, my, 22, 'left', cfg, th);
            my += 30;
          }
          if (titleText) {
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 22, { role: 'value' });
            paintText(ctx, th, titleText.slice(0, 24), midX, my, midW, 2.5);
            my += 28;
          }
          if (dateStr) {
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, 13, { role: 'label' });
            paintText(ctx, th, dateStr, midX, my, midW, 2);
            my += 20;
          }
          if (hero) {
            const heroY = Math.max(my + 8, H - pad - 88);
            ctx.fillStyle = accent;
            setCanvasFont(ctx, fSpec, 14, { role: 'label' });
            paintText(ctx, th, hero.label, midX, heroY, midW, 2);
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 52, { role: 'value' });
            paintText(ctx, th, hero.text, midX, heroY + 20, midW, 4);
          }
          if (rest.length) {
            const rx = W - pad - rightW;
            ctx.save();
            ctx.strokeStyle = th.sub;
            ctx.globalAlpha = 0.25;
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(rx - 14, pad + 12); ctx.lineTo(rx - 14, H - pad - 12); ctx.stroke();
            ctx.restore();
            const cols = rest.length > 2 ? 2 : 1;
            const rows = Math.ceil(rest.length / cols);
            const colW = (rightW - (cols - 1) * 16) / cols;
            const rowH = (H - pad * 2 - 16) / Math.max(1, rows);
            rest.forEach((it, idx) => {
              const c = idx % cols;
              const r = Math.floor(idx / cols);
              const x = rx + c * (colW + 16);
              const y = pad + 12 + r * rowH + Math.max(0, (rowH - 64) / 2);
              ctx.fillStyle = th.sub;
              setCanvasFont(ctx, fSpec, 14, { role: 'label' });
              paintText(ctx, th, it.label, x, y, colW, 2);
              ctx.fillStyle = th.fg;
              setCanvasFont(ctx, fSpec, 30, { role: 'value' });
              paintText(ctx, th, it.text, x, y + 20, colW, 3);
            });
          }
          ctx.restore();
        });
      } else {
        const hasBrand = resolveBrandSpec(cfg).id !== 'none';
        const hasTitle = !!titleText;
        const textH = (hasBrand ? 34 : 0) + (hasTitle ? 32 : 0) + (hero ? 98 : 0) + (rest.length ? 68 : 0);
        const avail = Math.max(200, H - pad * 2);
        const routeH = hasRoute ? Math.max(Math.round(avail * 0.34), avail - textH - 24) : 0;
        const totalUsed = (hasRoute ? routeH + 22 : 0) + textH;
        const topStart = pad + Math.max(0, Math.round((avail - totalUsed) / 2));
        if (hasRoute) {
          drawRoute(ctx, projectSegments(stats.segments, { x: pad, y: topStart, w: W - pad * 2, h: routeH }, cfg), stats, cfg);
        }
        withTextTransform(ctx, W / 2, H / 2, cfg, () => {
          ctx.save();
          applyTextShadow(ctx, th, 12);
          let y = hasRoute ? (topStart + routeH + 22) : topStart;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          if (hasBrand) { drawBrandMark(ctx, W / 2, y, 24, 'center', cfg, th); y += 34; }
          if (hasTitle) {
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 24, { role: 'value' });
            paintText(ctx, th, titleText.slice(0, 26), W / 2, y, W - pad * 2, 2.5);
            y += 32;
          }
          if (hero) {
            ctx.fillStyle = accent;
            setCanvasFont(ctx, fSpec, 15, { role: 'label' });
            paintText(ctx, th, hero.label, W / 2, y + 8, W - pad * 2, 2);
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, 56, { role: 'value' });
            paintText(ctx, th, hero.text, W / 2, y + 28, W - pad * 2, 4);
            y += 98;
          }
          if (rest.length) {
            drawMetricRow(ctx, rest, { x: pad, y: Math.min(H - pad - 68, y + 12), w: W - pad * 2 }, th, fSpec, { labelPx: 14, valPx: 28, gapY: 20 });
          }
          ctx.restore();
        });
      }
    } else if (preset === 'rightRail') {
      // Strava 新版右侧竖排旋转数据条：左上品牌标 + 居中轨迹(可切换隐藏) + 右边缘竖排三组双行指标
      const railW = Math.round(Math.min(164, Math.max(116, W * 0.20)));
      const bSpec = resolveBrandSpec(cfg);
      let topY = pad + 4;
      if (bSpec.id !== 'none') topY += 30;
      if (titleText) topY += 24;
      if (dateStr) topY += 20;

      if (hasRoute) {
        const routeBox = {
          x: pad,
          y: topY + 10,
          w: Math.max(120, W - pad * 2 - railW - 16),
          h: Math.max(120, H - pad - topY - 18),
        };
        drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, cfg);
      }

      const railX = W - pad - railW;
      const railCenterX = railX + railW / 2;
      withTextTransform(ctx, railCenterX, H / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 10);
        let hy = pad + 4;
        if (bSpec.id !== 'none') {
          drawBrandMark(ctx, pad, hy, 22, 'left', cfg, th);
          hy += 30;
        }
        if (titleText) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 15, { role: 'label' });
          paintText(ctx, th, titleText.slice(0, 24), pad, hy, Math.max(120, W - pad * 2 - railW - 20), 2);
          hy += 24;
        }
        if (dateStr) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 13, { role: 'label' });
          paintText(ctx, th, dateStr, pad, hy, Math.max(120, W - pad * 2 - railW - 20), 2);
        }

        const list = items.slice(0, 6);
        const pairs = [];
        for (let i = 0; i < list.length; i += 2) pairs.push(list.slice(i, i + 2));
        if (!pairs.length) {
          ctx.restore();
          return;
        }
        const railH = Math.max(220, H - pad * 2);
        const gCount = pairs.length;
        const gGap = gCount > 1 ? Math.max(16, Math.round(railH * 0.03)) : 0;
        const groupLen = Math.min(280, Math.max(110, Math.floor((railH - gGap * (gCount - 1)) / gCount)));
        const totalUsed = gCount * groupLen + Math.max(0, gCount - 1) * gGap;
        const bottomStart = H - pad - Math.max(0, (railH - totalUsed) / 2);
        const rowGap = Math.min(34, Math.max(24, Math.round(railW * 0.24)));
        const lblPx = Math.min(16, Math.max(12, Math.round(groupLen * 0.068)));
        const valPx = Math.min(22, Math.max(15, Math.round(groupLen * 0.095)));

        for (let g = 0; g < gCount; g++) {
          const pair = pairs[g];
          const gy = bottomStart - g * (groupLen + gGap);
          ctx.save();
          ctx.translate(railCenterX, gy);
          ctx.rotate(-Math.PI / 2);
          const ys = pair.length === 2 ? [-rowGap / 2, rowGap / 2] : [0];
          pair.forEach((it, idx) => {
            const ry = ys[idx];
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = th.sub;
            setCanvasFont(ctx, fSpec, lblPx, { role: 'label' });
            paintText(ctx, th, it.label, 0, ry, groupLen * 0.44, 2);

            ctx.textAlign = 'right';
            ctx.fillStyle = th.fg;
            setCanvasFont(ctx, fSpec, valPx, { role: 'value' });
            paintText(ctx, th, it.text, groupLen, ry, groupLen * 0.55, 2.5);
          });
          ctx.restore();
        }
        ctx.restore();
      });
    } else if (preset === 'tempPill' || preset === 'timePill') {
      // Strava 新版胶囊温度 / 开始时间贴纸：居中细线圆角胶囊 + 斜体数值 + 运动图标 + 底部品牌标
      const lang = cfg.lang === 'en' ? 'en' : 'zh';
      const isTime = preset === 'timePill';
      let pillVal = '';
      if (isTime) {
        const customT = cfg.startTimeText != null ? String(cfg.startTimeText).trim() : '';
        if (customT) {
          pillVal = customT;
        } else if (stats.startUnix) {
          const d = new Date(stats.startUnix * 1000);
          const p2 = n => String(n).padStart(2, '0');
          pillVal = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
        } else {
          pillVal = '--:--';
        }
      } else {
        const rawT = (cfg.tempC != null && cfg.tempC !== '' && Number.isFinite(Number(cfg.tempC)))
          ? Number(cfg.tempC)
          : stats.avgTempC;
        if (rawT != null && Number.isFinite(rawT)) {
          const v = cfg.unit === 'imperial' ? Math.round(rawT * 9 / 5 + 32) : Math.round(rawT);
          pillVal = `${v} ${cfg.unit === 'imperial' ? '°F' : '°C'}`;
        } else {
          pillVal = cfg.unit === 'imperial' ? '-- °F' : '-- °C';
        }
      }

      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        const valPx = Math.min(68, Math.max(38, Math.round(Math.min(W, H) * 0.115)));
        setCanvasFont(ctx, fSpec, valPx, { role: 'value', italic: true });
        const tw = typeof ctx.measureText === 'function' ? ctx.measureText(pillVal).width : pillVal.length * valPx * 0.62;
        const icSz = Math.round(valPx * 0.92);
        const icGap = Math.round(valPx * 0.28);
        const pillH = Math.round(valPx * 1.72);
        const pillW = Math.min(W - pad * 2, Math.max(220, Math.round(icSz + icGap + tw + valPx * 1.3)));
        const topLbl = isTime ? (lang === 'en' ? 'START TIME' : '开始时间') : '';
        const topLblH = topLbl ? 26 : 0;
        const bSpec = resolveBrandSpec(cfg);
        const bH = bSpec.id !== 'none' ? 18 : 0;
        const totalH = topLblH + pillH + (bH ? 16 + bH : 0) + (dateStr ? 22 : 0);
        const startY = Math.round((H - totalH) / 2);

        applyTextShadow(ctx, th, 10);
        if (topLbl) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 16, { role: 'label' });
          paintText(ctx, th, topLbl, W / 2, startY, W - pad * 2, 2);
        }

        const pillY = startY + topLblH;
        const pillX = Math.round((W - pillW) / 2);
        ctx.save();
        ctx.fillStyle = cfg.textTheme === 'dark' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.22)';
        ctx.strokeStyle = th.fg;
        ctx.lineWidth = 2;
        roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        const contentW = Math.min(pillW - 36, icSz + icGap + tw);
        const cx0 = W / 2 - contentW / 2;
        const midY = pillY + pillH / 2;
        drawSportGlyph(ctx, cx0 + icSz / 2, midY, icSz, accent, track?.sport);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, valPx, { role: 'value', italic: true });
        paintText(ctx, th, pillVal, cx0 + icSz + icGap, midY + 2, pillW - icSz - icGap - 32, 3);

        let footY = pillY + pillH + 16;
        if (bH > 0) {
          drawBrandMark(ctx, W / 2, footY, bH, 'center', cfg, th);
          footY += bH + 8;
        }
        if (dateStr) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.sub;
          setCanvasFont(ctx, fSpec, 13, { role: 'label' });
          paintText(ctx, th, dateStr, W / 2, footY, W - pad * 2, 2);
        }
        ctx.restore();
      });
    } else if (preset === 'locationStamp') {
      // Strava 新版地点横线印章：运动图标 + 地点名 / 横向分割线 / 左 STRAVA + 右国家地区
      const lang = cfg.lang === 'en' ? 'en' : 'zh';
      const sportFallback = {
        cycling: lang === 'en' ? 'CYCLING' : '骑行',
        running: lang === 'en' ? 'RUNNING' : '跑步',
        hiking:  lang === 'en' ? 'HIKING'  : '徒步',
        walking: lang === 'en' ? 'WALKING' : '步行',
        swimming:lang === 'en' ? 'SWIMMING': '游泳',
      }[track?.sport || 'cycling'] || (lang === 'en' ? 'ACTIVITY' : '运动');
      const locName = (cfg.locationName != null && String(cfg.locationName).trim())
        || track?.locationName
        || titleText
        || (lang === 'en' ? 'LOCATION' : '骑行地点');
      const locRegion = (cfg.locationRegion != null && String(cfg.locationRegion).trim())
        || track?.locationRegion
        || (dateStr || sportFallback);

      withTextTransform(ctx, W / 2, H / 2, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 10);
        const placePx = Math.min(54, Math.max(32, Math.round(Math.min(W, H) * 0.105)));
        const placeTxt = locName.slice(0, 24);
        const regTxt = locRegion ? locRegion.slice(0, 32) : '';
        setCanvasFont(ctx, fSpec, placePx, { role: 'value' });
        const rawTw = typeof ctx.measureText === 'function' ? ctx.measureText(placeTxt).width : placeTxt.length * placePx;
        const maxInnerW = W - pad * 2 - 20;
        const icSz = Math.round(placePx * 0.9);
        const icGap = Math.round(placePx * 0.28);
        const tw = Math.min(rawTw, maxInnerW - icSz - icGap);
        const topRowW = icSz + icGap + tw;
        const bSpec = resolveBrandSpec(cfg);
        const brandW = bSpec.id === 'none' ? 0 : (bSpec.color && typeof Path2D !== 'undefined' ? Math.round(200 * (17 / 42)) : 120);
        let regTw = 0;
        if (regTxt) {
          setCanvasFont(ctx, fSpec, 19, { role: 'label' });
          regTw = typeof ctx.measureText === 'function' ? ctx.measureText(regTxt).width : regTxt.length * 14;
        }
        const footMinW = brandW + (brandW && regTw ? 24 : 0) + regTw + 16;
        const blockW = Math.min(W - pad * 2, Math.max(260, Math.round(topRowW + 28), Math.round(footMinW)));
        const bx = Math.round((W - blockW) / 2);
        const footH = 22;
        const totalH = placePx + 12 + 12 + footH;
        const topY = Math.round((H - totalH) / 2);

        const rowStartX = W / 2 - topRowW / 2;
        drawSportGlyph(ctx, rowStartX + icSz / 2, topY + placePx / 2, icSz, accent, track?.sport);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = th.fg;
        setCanvasFont(ctx, fSpec, placePx, { role: 'value' });
        paintText(ctx, th, placeTxt, rowStartX + icSz + icGap, topY + placePx / 2 + 1, maxInnerW - icSz - icGap, 3);

        const lineY = topY + placePx + 10;
        ctx.save();
        ctx.strokeStyle = th.fg;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx, lineY);
        ctx.lineTo(bx + blockW, lineY);
        ctx.stroke();
        ctx.restore();

        const footY = lineY + 12;
        if (bSpec.id !== 'none') {
          drawBrandMark(ctx, bx, footY, 17, 'left', cfg, th);
        }
        if (regTxt) {
          ctx.textAlign = bSpec.id === 'none' ? 'center' : 'right';
          ctx.textBaseline = 'top';
          ctx.fillStyle = th.fg;
          setCanvasFont(ctx, fSpec, 19, { role: 'label' });
          const regMaxW = bSpec.id === 'none' ? (blockW - 8) : Math.max(120, blockW - brandW - 20);
          const regX = bSpec.id === 'none' ? (W / 2) : (bx + blockW);
          paintText(ctx, th, regTxt, regX, footY - 1, regMaxW, 2.5);
        }
        ctx.restore();
      });
    } else {
      // badge 极简角标（及未知版式兜底）
      const topH = resolveBrandSpec(cfg).id !== 'none' ? 38 : 10;
      if (showRoute) {
        const routeBox = { x: pad + 12, y: pad + topH, w: W - (pad + 12) * 2, h: Math.max(120, H - pad * 2 - topH - 120) };
        drawRoute(ctx, projectSegments(stats.segments, routeBox, cfg), stats, cfg);
      }

      const list = items.slice(0, 3);
      withTextTransform(ctx, W / 2, H - pad - 45, cfg, () => {
        ctx.save();
        applyTextShadow(ctx, th, 11);
        ctx.textBaseline = 'top';
        ctx.textAlign = 'center';
        if (resolveBrandSpec(cfg).id !== 'none') {
          drawBrandMark(ctx, W / 2, pad, 22, 'center', cfg, th);
        }
        if (list.length) {
          drawMetricRow(ctx, list, { x: pad, y: H - pad - 90, w: W - pad * 2 }, th, fSpec, { labelPx: 15, valPx: 32, gapY: 22 });
        }
        ctx.restore();
      });
    }

    ctx.restore();
    return dim;
  }

  function calcPhotoOutputSpec(photoW, photoH, photoAspect, opts = {}) {
    const pw = Math.max(1, Math.round(Number(photoW) || 1));
    const ph = Math.max(1, Math.round(Number(photoH) || 1));
    const map = { portrait: 9 / 16, r34: 3 / 4, r45: 4 / 5, square: 1, landscape: 16 / 9 };
    const targetRatio = map[photoAspect];
    let srcX = 0, srcY = 0, srcW = pw, srcH = ph;
    if (targetRatio) {
      const curRatio = pw / ph;
      if (curRatio > targetRatio) {
        srcW = Math.max(1, Math.round(ph * targetRatio));
        srcX = Math.max(0, Math.round((pw - srcW) / 2));
      } else if (curRatio < targetRatio) {
        srcH = Math.max(1, Math.round(pw / targetRatio));
        srcY = Math.max(0, Math.round((ph - srcH) / 2));
      }
    }
    let outW = srcW;
    let outH = srcH;
    const maxPixels = Number(opts && opts.maxPixels) || 0;
    const maxSide = Number(opts && opts.maxSide) || 0;
    let scale = 1;
    if (maxSide > 0 && Math.max(outW, outH) > maxSide) {
      scale = Math.min(scale, maxSide / Math.max(outW, outH));
    }
    if (maxPixels > 0 && outW * outH * scale * scale > maxPixels) {
      scale = Math.min(scale, Math.sqrt(maxPixels / (outW * outH)));
    }
    if (scale < 1) {
      outW = Math.max(1, Math.round(outW * scale));
      outH = Math.max(1, Math.round(outH * scale));
    }
    return {
      outW,
      outH,
      ratio: outW / outH,
      srcX,
      srcY,
      srcW,
      srcH,
      downscaled: scale < 1,
    };
  }

  function clampRenderScale(baseW, baseH, reqScale, maxPixels = 12500000, maxSide = 4096) {
    const bw = Math.max(1, Number(baseW) || 1);
    const bh = Math.max(1, Number(baseH) || 1);
    let s = Math.max(0.5, Number(reqScale) || 1);
    if (maxSide > 0 && Math.max(bw * s, bh * s) > maxSide) {
      s = Math.min(s, maxSide / Math.max(bw, bh));
    }
    if (maxPixels > 0 && bw * bh * s * s > maxPixels) {
      s = Math.min(s, Math.sqrt(maxPixels / (bw * bh)));
    }
    return Math.max(0.5, Math.floor(s * 100) / 100);
  }

  function fitStageFrameSize(stageW, stageH, ratio) {
    const sw = Math.max(80, Number(stageW) || 80);
    const sh = Math.max(80, Number(stageH) || 80);
    const r = Math.max(0.05, Number(ratio) || 1);
    if (sw / sh > r) {
      const h = sh;
      return { w: Math.max(40, Math.round(h * r)), h: Math.max(40, Math.round(h)) };
    }
    const w = sw;
    return { w: Math.max(40, Math.round(w)), h: Math.max(40, Math.round(w / r)) };
  }

  function calcPhotoStickerBox(photoW, photoH, baseW, baseH, cfg) {
    const pw = Math.max(1, Number(photoW) || 1);
    const ph = Math.max(1, Number(photoH) || 1);
    const ratio = Math.max(0.05, (Number(baseW) || 1) / Math.max(1, Number(baseH) || 1));
    const scale = Math.max(0.15, Math.min(1.6, Number(cfg && cfg.stickerScale) || 1));
    const sx = Math.max(-60, Math.min(60, Number(cfg && cfg.stickerX) || 0));
    const sy = Math.max(-60, Math.min(60, Number(cfg && cfg.stickerY) || 0));
    const refW = Math.min(pw * 0.78, ph * 0.78 * ratio);
    const w = refW * scale;
    const h = w / ratio;
    const cx = pw * (0.5 + sx / 100);
    const cy = ph * (0.5 + sy / 100);
    return {
      x: cx - w / 2,
      y: cy - h / 2,
      w,
      h,
      cx,
      cy,
      leftPct: (cx / pw) * 100,
      topPct: (cy / ph) * 100,
      widthPct: (w / pw) * 100,
    };
  }

  function measureCanvasVisualCenter(canvas) {
    const w = Number(canvas && canvas.width) || 0;
    const h = Number(canvas && canvas.height) || 0;
    if (w < 2 || h < 2 || typeof canvas.getContext !== 'function') return { cx: 0.5, cy: 0.5 };
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.getImageData !== 'function') return { cx: 0.5, cy: 0.5 };
    let data;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch {
      return { cx: 0.5, cy: 0.5 };
    }
    const step = Math.max(1, Math.floor(Math.max(w, h) / 160));
    let minX = w, maxX = -1, minY = h, maxY = -1;
    for (let y = 0; y < h; y += step) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x += step) {
        if (data[rowOff + x * 4 + 3] >= 32) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return { cx: 0.5, cy: 0.5 };
    return {
      cx: Math.max(0.05, Math.min(0.95, (minX + maxX + step) / 2 / w)),
      cy: Math.max(0.05, Math.min(0.95, (minY + maxY + step) / 2 / h)),
    };
  }

  function snapDragCenter(rawX, rawY, tolX = 0, tolY = 0, bypass = false, targetX = 0, targetY = 0) {
    const x = Number(rawX) || 0;
    const y = Number(rawY) || 0;
    if (bypass) {
      return { x, y, snapX: false, snapY: false };
    }
    const aimX = Number.isFinite(Number(targetX)) ? Number(targetX) : 0;
    const aimY = Number.isFinite(Number(targetY)) ? Number(targetY) : 0;
    const tx = Math.max(0, Number(tolX) || 0);
    const ty = Math.max(0, Number(tolY) || 0);
    const snapX = tx > 0 && Math.abs(x - aimX) <= tx;
    const snapY = ty > 0 && Math.abs(y - aimY) <= ty;
    return {
      x: snapX ? Math.round(aimX * 10) / 10 : x,
      y: snapY ? Math.round(aimY * 10) / 10 : y,
      snapX,
      snapY,
    };
  }

  return {
    PRESETS,
    COLORS,
    BRAND_STYLES,
    FONTS,
    METRIC_META,
    haversineM,
    parseFitTrack,
    parseGpxTrack,
    parseDbActivity,
    computeStats,
    elevationInfo,
    edgeElevations,
    kmRangeForIndices,
    indexAtSegKm,
    manualCalibrateElevation,
    restoreElevation,
    formatMetric,
    resolveMetricList,
    metricLabel,
    fmtDuration,
    fmtPace,
    projectSegments,
    layoutDimensions,
    normalizeHexColor,
    resolveRouteColor,
    colorLuminance,
    calcPhotoOutputSpec,
    clampRenderScale,
    fitStageFrameSize,
    calcPhotoStickerBox,
    measureCanvasVisualCenter,
    snapDragCenter,
    renderCanvas,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Sticker;
