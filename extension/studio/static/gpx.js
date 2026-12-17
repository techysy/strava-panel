/* ============================================================================
 * gpx.js — 原生 GPX 解析（出行计划用：路线里程 / 爬升 / 海拔剖面 / 沿途采样）
 *
 * 全部在浏览器本地完成，文件不上传任何服务器（与 fit.js 同一约定）。
 *
 * 为什么手写解析而不用 DOMParser：
 *   1. 项目零依赖约定（同 fit.js 手写 FIT 二进制解析）；
 *   2. scripts/gpx-selftest.mjs 需在 Node 下直接 import 验证，Node 无 DOMParser。
 *   GPX 的 trkpt/rtept 结构足够规整，正则+属性解析即可稳定提取。
 *
 * 支持形态：
 *   - <trkpt lat lon> 内含 <ele>（主流：Garmin / Strava / 两步路 导出）
 *   - 自闭合 <trkpt lat lon />
 *   - 单双引号、属性顺序任意、多余空白
 *   - 无 <trk> 时回退 <rtept>（路由点）
 * ==========================================================================*/

const GPX = (() => {
  const EARTH_R = 6371008.8;   // 平均地球半径（米），IUGG 推荐值
  const ELE_THRESHOLD = 1;     // 爬升/下降累计阈值（米）：低于此的抖动视为 GPS 噪声（与 fit.js 对齐）

  // ---- 属性解析：lat="1.2" / lon='3.4' 皆可 ----
  function parseAttrs(s) {
    const out = {};
    const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(s || ''))) out[m[1]] = m[3] !== undefined ? m[3] : m[4];
    return out;
  }

  // ---- 提取轨迹点 ----
  // 捕获组: 1=标签名 2=属性串 3=（/> 或 >inner</tag>） 4=inner
  function extractTextTag(inner, re) {
    const m = inner.match(re);
    if (!m) return '';
    return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
  }
  function extractNumTag(inner, re) {
    const m = inner.match(re);
    if (!m) return null;
    const v = parseFloat(m[1]);
    return Number.isFinite(v) ? v : null;
  }
  // 提取 GPX 路书标记点（<wpt>；若无 <trkpt> 且 <rtept> 自带 <name> 也一并收入）
  function extractWaypoints(xml) {
    const out = [];
    const collect = (tag, requireName) => {
      const re = new RegExp('<' + tag + '\\b([^>]*?)(?:/>|>([\\s\\S]*?)</\\s*' + tag + '\\s*>)', 'gi');
      let m;
      while ((m = re.exec(xml))) {
        const a = parseAttrs(m[1]);
        const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
        const inner = m[2] || '';
        const name = extractTextTag(inner, /<name\b[^>]*>([\s\S]*?)<\/\s*name\s*>/i);
        if (requireName && !name) continue;
        const em = inner.match(/<ele\b[^>]*>([\s\S]*?)<\/\s*ele\s*>/i);
        const ele = em ? parseFloat(em[1]) : null;
        const type = extractTextTag(inner, /<type\b[^>]*>([\s\S]*?)<\/\s*type\s*>/i);
        const sym = extractTextTag(inner, /<sym\b[^>]*>([\s\S]*?)<\/\s*sym\s*>/i);
        const desc = extractTextTag(inner, /<(?:desc|cmt)\b[^>]*>([\s\S]*?)<\/\s*(?:desc|cmt)\s*>/i);
        out.push({
          lat,
          lon,
          ele: Number.isFinite(ele) ? ele : null,
          name: name || desc || type || sym || '',
          desc,
          type,
          sym,
        });
      }
    };
    collect('wpt', false);
    if (!/<trkpt\b/i.test(xml)) collect('rtept', true);
    return out;
  }
  function extractByTag(xml, tag) {
    const re = new RegExp('<' + tag + '\\b([^>]*?)(?:/>|>([\\s\\S]*?)</\\s*' + tag + '\\s*>)', 'g');
    const pts = [];
    let m;
    while ((m = re.exec(xml))) {
      const a = parseAttrs(m[1]);
      const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;   // 明显坏点
      const inner = m[2] || '';
      const em = inner.match(/<ele\b[^>]*>([\s\S]*?)<\/\s*ele\s*>/);
      const ele = em ? parseFloat(em[1]) : null;
      const pt = { lat, lon, ele: Number.isFinite(ele) ? ele : null };
      // 按需提取时间戳与扩展传感器（不拖慢 20 万点纯高程解析）
      if (inner.indexOf('<time') !== -1) {
        const tm = inner.match(/<time\b[^>]*>([^<]+)<\/\s*time\s*>/);
        if (tm) {
          const ms = Date.parse(tm[1].trim());
          if (Number.isFinite(ms)) pt.ts = ms / 1000;
        }
      }
      if (inner.indexOf('<extensions') !== -1 || inner.indexOf('hr>') !== -1 || inner.indexOf('cad') !== -1 || inner.indexOf('power') !== -1 || inner.indexOf('watts') !== -1 || inner.indexOf('speed') !== -1 || inner.indexOf('temp') !== -1) {
        const hr = extractNumTag(inner, /<(?:[\w.-]+:)?hr\b[^>]*>([\s\S]*?)<\/\s*(?:[\w.-]+:)?hr\s*>/i);
        const cad = extractNumTag(inner, /<(?:[\w.-]+:)?cad(?:ence)?\b[^>]*>([\s\S]*?)<\/\s*(?:[\w.-]+:)?cad(?:ence)?\s*>/i);
        const pw = extractNumTag(inner, /<(?:[\w.-]+:)?(?:power|watts)\b[^>]*>([\s\S]*?)<\/\s*(?:[\w.-]+:)?(?:power|watts)\s*>/i);
        const spd = extractNumTag(inner, /<(?:[\w.-]+:)?speed\b[^>]*>([\s\S]*?)<\/\s*(?:[\w.-]+:)?speed\s*>/i);
        const temp = extractNumTag(inner, /<(?:[\w.-]+:)?a?temp\b[^>]*>([\s\S]*?)<\/\s*(?:[\w.-]+:)?a?temp\s*>/i);
        if (hr != null) pt.hr = hr;
        if (cad != null) pt.cad = cad;
        if (pw != null) pt.pw = pw;
        if (spd != null) pt.spd = spd;
        if (temp != null) pt.temp = temp;
      }
      pts.push(pt);
    }
    return pts;
  }

  function extractPoints(xml) {
    const trk = extractByTag(xml, 'trkpt');
    if (trk.length) return trk;
    return extractByTag(xml, 'rtept');   // 无轨迹段时回退路由点
  }

  // ---- 提取轨迹片段（支持多 <trkseg>、多 <trk>、多 <rte>）----
  // 分离非连续段，避免 Leaflet 在断开的两段之间画直线穿帮
  function extractSegments(xml) {
    const segments = [];
    const segRe = /<trkseg\b[\s\S]*?<\/trkseg>/gi;
    let sm;
    while ((sm = segRe.exec(xml))) {
      const pts = extractByTag(sm[0], 'trkpt');
      if (pts.length) segments.push(pts);
    }
    if (segments.length) return segments;

    const trkRe = /<trk\b[\s\S]*?<\/trk>/gi;
    let tm;
    while ((tm = trkRe.exec(xml))) {
      const pts = extractByTag(tm[0], 'trkpt');
      if (pts.length) segments.push(pts);
    }
    if (segments.length) return segments;

    const rteRe = /<rte\b[\s\S]*?<\/rte>/gi;
    let rm;
    while ((rm = rteRe.exec(xml))) {
      const pts = extractByTag(rm[0], 'rtept');
      if (pts.length) segments.push(pts);
    }
    if (segments.length) return segments;

    const all = extractPoints(xml);
    return all.length ? [all] : [];
  }

  // ---- 大圆距离（米）----
  function haversine(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const la1 = a.lat * rad, la2 = b.lat * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // ---- 爬升/下降：阈值累计法（Strava 同类思路）----
  // 连续小增量累加到 pending，越过阈值才计入 —— 平稳爬升不丢，GPS 抖动不涨。
  function elevationGainLoss(pts, threshold) {
    const th = Number.isFinite(threshold) ? threshold : ELE_THRESHOLD;
    let gain = 0, loss = 0, pending = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1].ele, b = pts[i].ele;
      if (a == null || b == null) continue;   // 缺高程段跳过（不断链，交由下一次比较）
      pending += b - a;
      if (pending >= th) { gain += pending; pending = 0; }
      else if (pending <= -th) { loss += -pending; pending = 0; }
    }
    return { gain, loss };
  }

  /**
   * 解析 GPX 文本。
   * @returns {{points:Array<{lat:number,lon:number,ele:number|null,cumKm:number}>,
   *            distanceKm:number, elevGain:number, elevLoss:number,
   *            minEle:number|null, maxEle:number|null, hasEle:boolean,
   *            bounds:{minLat:number,minLon:number,maxLat:number,maxLon:number}|null,
   *            center:{lat:number,lon:number}|null}}
   */
  function parse(text) {
    const xml = String(text == null ? '' : text);
    const rawSegments = extractSegments(xml);
    if (!rawSegments.length || !rawSegments[0].length) throw new Error('no track points');

    // 提取路线名称/运动类型（若 GPX 元数据或 trk 含 <name>/<type>）
    const trkBlock = xml.match(/<(?:trk|rte)\b[^>]*>([\s\S]*?)<(?:trkseg|trkpt|rtept)\b/i);
    const nameMatch = (trkBlock && trkBlock[1].match(/<name\b[^>]*>([\s\S]*?)<\/\s*name\s*>/i))
      || xml.match(/<metadata\b[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/\s*name\s*>[\s\S]*?<\/metadata>/i);
    const typeMatch = trkBlock && trkBlock[1].match(/<type\b[^>]*>([\s\S]*?)<\/\s*type\s*>/i);
    const trackName = nameMatch ? nameMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
    const trackType = typeMatch ? typeMatch[1].trim().toLowerCase() : '';

    // 累计里程：在各独立 segment 内部累计，跨非连续段不虚增距离
    let distM = 0;
    const points = [];
    const tracks = [];
    rawSegments.forEach((seg, segIdx) => {
      const segPts = [];
      for (let i = 0; i < seg.length; i++) {
        if (i > 0) distM += haversine(seg[i - 1], seg[i]);
        const s = seg[i];
        const pt = { lat: s.lat, lon: s.lon, ele: s.ele, cumKm: distM / 1000, segIdx };
        if (s.ts != null) pt.ts = s.ts;
        if (s.hr != null) pt.hr = s.hr;
        if (s.cad != null) pt.cad = s.cad;
        if (s.pw != null) pt.pw = s.pw;
        if (s.spd != null) pt.spd = s.spd;
        if (s.temp != null) pt.temp = s.temp;
        segPts.push(pt);
        points.push(pt);
      }
      if (segPts.length) tracks.push(segPts);
    });

    const gl = elevationGainLoss(points, ELE_THRESHOLD);
    const eles = points.map(p => p.ele).filter(v => v != null);
    let bounds = null, center = null;
    if (points.length) {
      let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
      for (const p of points) {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lon < minLon) minLon = p.lon;
        if (p.lon > maxLon) maxLon = p.lon;
      }
      bounds = { minLat, minLon, maxLat, maxLon };
      center = { lat: (minLat + maxLat) / 2, lon: (minLon + maxLon) / 2 };
    }

    // 海拔极值用循环求——Math.min(...eles) 在点数很大时（>12 万，1Hz 长轨迹）
    // 会因实参数量超限抛 RangeError: Maximum call stack size exceeded，
    // 整个 GPX 随之不可用。
    let minEle = null, maxEle = null;
    for (const e of eles) {
      if (minEle === null || e < minEle) minEle = e;
      if (maxEle === null || e > maxEle) maxEle = e;
    }

    const waypoints = extractWaypoints(xml);

    return {
      points,
      tracks,
      segments: tracks,
      waypoints,
      name: trackName,
      sport: trackType,
      distanceKm: distM / 1000,
      elevGain: gl.gain,
      elevLoss: gl.loss,
      minEle,
      maxEle,
      hasEle: eles.length > 0,
      bounds, center,
    };
  }

  /**
   * 沿里程等距采样（含起终点），供「沿途天气」按 ETA 取值。
   * @returns {Array<{lat:number,lon:number,ele:number|null,distKm:number}>}
   */
  function sample(parsed, n) {
    const pts = (parsed && parsed.points) || [];
    if (!pts.length) return [];
    const want = Math.max(2, Math.min(64, Math.floor(n) || 8));
    const total = parsed.distanceKm || pts[pts.length - 1].cumKm || 0;
    const out = [];
    for (let i = 0; i < want; i++) {
      const target = total * i / (want - 1);
      // 二分找第一个 cumKm >= target 的点（cumKm 单调不减）
      let lo = 0, hi = pts.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid].cumKm < target) lo = mid + 1; else hi = mid; }
      const p = pts[lo];
      out.push({ lat: p.lat, lon: p.lon, ele: p.ele, distKm: p.cumKm });
    }
    return out;
  }

  /**
   * 海拔剖面重采样（等距 buckets），供 SVG 面积图。无高程时返回 []。
   * @returns {Array<{distKm:number, ele:number}>}
   */
  function profile(parsed, buckets) {
    const pts = ((parsed && parsed.points) || []).filter(p => p.ele != null);
    if (pts.length < 2) return [];
    const n = Math.max(2, Math.min(2000, Math.floor(buckets) || 160));
    const total = pts[pts.length - 1].cumKm || 0;
    const out = [];
    for (let i = 0; i < n; i++) {
      const target = total * i / (n - 1);
      let lo = 0, hi = pts.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid].cumKm < target) lo = mid + 1; else hi = mid; }
      out.push({ distKm: pts[lo].cumKm, ele: pts[lo].ele });
    }
    return out;
  }

  /** 匀速行驶用时（分钟）。speed<=0 视为无效返回 null。 */
  function etaMinutes(distanceKm, speedKmh) {
    const d = Number(distanceKm), s = Number(speedKmh);
    if (!Number.isFinite(d) || !Number.isFinite(s) || s <= 0) return null;
    return d / s * 60;
  }

  // ======================= 坐标校正（GCJ-02 → WGS-84）=======================
  // 国内工具（两步路 / 六只脚等）导出的 GPX 可能是 GCJ-02 加密坐标：轨迹整体
  // 偏移约 300~600m、与底图道路错位。按 eviltransform 标准算法迭代逆变换还原；
  // 境外坐标原样保留。（与 fit.js 同一实现，锚点误差 <0.1m）
  const GCJ = { A: 6378245, EE: 0.00669342162296594323 };
  function outOfChina(lat, lon) { return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271; }
  function gcjDelta(lat, lon) {
    const PI = Math.PI, x = lon - 105.0, y = lat - 35.0;
    let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    let dLon = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    dLat += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    dLat += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
    dLat += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
    dLon += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    dLon += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
    dLon += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
    const rLat = lat / 180 * PI;
    let magic = Math.sin(rLat); magic = 1 - GCJ.EE * magic * magic;
    const sq = Math.sqrt(magic);
    dLat = (dLat * 180) / ((GCJ.A * (1 - GCJ.EE)) / (magic * sq) * PI);
    dLon = (dLon * 180) / (GCJ.A / sq * Math.cos(rLat) * PI);
    return [dLat, dLon];
  }
  function gcj02ToWgs84(lat, lon) {
    if (outOfChina(lat, lon)) return [lat, lon];
    let wLat = lat, wLon = lon;
    for (let i = 0; i < 5; i++) {
      const [dLat, dLon] = gcjDelta(wLat, wLon);
      wLat = lat - dLat; wLon = lon - dLon;
    }
    return [wLat, wLon];
  }
  function wgs84ToGcj02(lat, lon) {
    if (outOfChina(lat, lon)) return [lat, lon];
    const [dLat, dLon] = gcjDelta(lat, lon);
    return [lat + dLat, lon + dLon];
  }
  // 把 GPX 文本中所有境内 trkpt/rtept 的 lat/lon 属性替换为 WGS-84。
  // 属性级正则替换（非 XML 重建）：保留原文件的命名空间 / 元数据 / 扩展节点。
  function fixGcj02(xml) {
    const text = String(xml == null ? '' : xml);
    const ptRe = /<(trkpt|rtept|wpt)\b([^>]*?)(\/?)>/g;
    let count = 0;
    const outXml = text.replace(ptRe, (whole, tag, attrs, selfClose) => {
      const a = parseAttrs(attrs);
      const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || outOfChina(lat, lon)) return whole;
      const [wLat, wLon] = gcj02ToWgs84(lat, lon);
      count++;
      return '<' + tag + attrs
        .replace(/(\blat\s*=\s*)("[^"]*"|'[^']*')/, '$1"' + wLat.toFixed(7) + '"')
        .replace(/(\blon\s*=\s*)("[^"]*"|'[^']*')/, '$1"' + wLon.toFixed(7) + '"')
        + selfClose + '>';
    });
    return count ? { xml: outXml, count } : { xml: null, count: 0 };
  }
  // 把 GPX 文本中所有境内 trkpt/rtept 的 lat/lon 属性由 WGS-84 还原回 GCJ-02。
  function toGcj02(xml) {
    const text = String(xml == null ? '' : xml);
    const ptRe = /<(trkpt|rtept|wpt)\b([^>]*?)(\/?)>/g;
    let count = 0;
    const outXml = text.replace(ptRe, (whole, tag, attrs, selfClose) => {
      const a = parseAttrs(attrs);
      const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || outOfChina(lat, lon)) return whole;
      const [gLat, gLon] = wgs84ToGcj02(lat, lon);
      count++;
      return '<' + tag + attrs
        .replace(/(\blat\s*=\s*)("[^"]*"|'[^']*')/, '$1"' + gLat.toFixed(7) + '"')
        .replace(/(\blon\s*=\s*)("[^"]*"|'[^']*')/, '$1"' + gLon.toFixed(7) + '"')
        + selfClose + '>';
    });
    return count ? { xml: outXml, count } : { xml: null, count: 0 };
  }

  // ======================= 海拔校准（DEM 补全）=======================
  // 只负责「定位缺失/零海拔点 + 写回 <ele> 标签」；DEM 查询在 UI 层完成
  // （gpx.js 保持零依赖纯函数，与 fit.js 同一约定）。
  const _eleMissing = e => e == null || !Number.isFinite(e) || Math.abs(e) < 0.1;   // 0.0 视为待校准
  /** 返回 { count, pts }：需要补海拔的点（含 lat/lon，按 trkpt→rtept 顺序） */
  function elevationTargets(xml) {
    const pts = extractPoints(String(xml == null ? '' : xml)).filter(p => _eleMissing(p.ele));
    return { count: pts.length, pts: pts.map(p => ({ lat: p.lat, lon: p.lon })) };
  }
  /** 把 eles（与 elevationTargets 的 pts 一一对应，null 跳过）写回 GPX 文本 */
  function applyElevation(xml, eles) {
    const text = String(xml == null ? '' : xml);
    const ptRe = /<(trkpt|rtept|wpt)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\s*\1\s*>)/g;
    let count = 0, i = 0;
    const outXml = text.replace(ptRe, (whole, tag, attrs, inner) => {
      const a = parseAttrs(attrs);
      const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return whole;
      const em = (inner || '').match(/<ele\b[^>]*>([\s\S]*?)<\/\s*ele\s*>/);
      if (!_eleMissing(em ? parseFloat(em[1]) : null)) return whole;
      const v = eles ? eles[i++] : undefined;
      if (v == null || !Number.isFinite(v)) return whole;   // 未提供该点的值：不计入、不推进
      count++;
      const eleTag = '<ele>' + v.toFixed(1) + '</ele>';
      if (inner == null) return '<' + tag + attrs + '>' + eleTag + '</' + tag + '>';   // 自闭合 → 插入
      return em
        ? whole.replace(/<ele\b[^>]*>([\s\S]*?)<\/\s*ele\s*>/, eleTag)               // 零海拔占位 → 替换
        : '<' + tag + attrs + '>' + eleTag + inner + '</' + tag + '>';               // 无 ele → 插入
    });
    return count ? { xml: outXml, count } : { xml: null, count: 0 };
  }

  // ======================= 手动海拔校准（隧道 / 区段插值 / 整体偏移） =======================
  function _rangeBounds(pts, totalKm, startKm, endKm) {
    const loKm = Math.max(0, Number.isFinite(Number(startKm)) ? Number(startKm) : 0);
    const hiKm = (endKm == null || endKm === '') ? totalKm : Number(endKm);
    if (!Number.isFinite(hiKm)) throw new Error('invalid end km');
    if (hiKm < loKm) throw new Error('end km < start km');
    const eps = 1e-6;
    let firstIn = -1, lastIn = -1;
    for (let i = 0; i < pts.length; i++) {
      const k = pts[i].cumKm;
      if (k >= loKm - eps && k <= hiKm + eps) {
        if (firstIn < 0) firstIn = i;
        lastIn = i;
      }
    }
    return { loKm, hiKm, totalKm, firstIn, lastIn };
  }

  function edgeElevations(parsedOrXml, startKm = 0, endKm = null) {
    const parsed = typeof parsedOrXml === 'string' ? parse(parsedOrXml) : parsedOrXml;
    const pts = (parsed && parsed.points) || [];
    if (!pts.length) return { startEle: null, endEle: null, pointCount: 0, totalKm: 0 };
    const totalKm = parsed.distanceKm || pts[pts.length - 1].cumKm || 0;
    const b = _rangeBounds(pts, totalKm, startKm, endKm);
    if (b.firstIn < 0) return { startEle: null, endEle: null, pointCount: 0, totalKm };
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
    return { startEle, endEle, pointCount: b.lastIn - b.firstIn + 1, totalKm };
  }

  /**
   * 手动校准 GPX 海拔（支持区段起止海拔线性插值 / 单值平填 / 整体或区段偏移）
   * @param {string} xml
   * @param {{startKm?:number,endKm?:number|null,mode?:'interp'|'offset',startEle?:number|null,endEle?:number|null,offsetM?:number}} opts
   */
  function manualCalibrateElevation(xml, opts = {}) {
    const text = String(xml == null ? '' : xml);
    const parsed = parse(text);
    const totalKm = parsed.distanceKm || (parsed.points.length ? parsed.points[parsed.points.length - 1].cumKm : 0);
    const { startKm = 0, endKm = null, mode = 'interp', startEle = null, endEle = null, offsetM = 0 } = opts || {};
    const loKm = Math.max(0, Number.isFinite(Number(startKm)) ? Number(startKm) : 0);
    const hiKm = (endKm == null || endKm === '') ? totalKm : Number(endKm);
    if (!Number.isFinite(hiKm)) throw new Error('invalid end km');
    if (hiKm < loKm) throw new Error('end km < start km');

    let delta = 0, sEle = null, eEle = null;
    if (mode === 'offset') {
      delta = Number(offsetM);
      if (!Number.isFinite(delta)) throw new Error('invalid offset');
    } else {
      sEle = (startEle != null && startEle !== '' && Number.isFinite(Number(startEle))) ? Number(startEle) : null;
      eEle = (endEle != null && endEle !== '' && Number.isFinite(Number(endEle))) ? Number(endEle) : null;
      if (sEle == null && eEle == null) throw new Error('missing elevation input');
    }

    const targetTag = /<trkpt\b/i.test(text) ? 'trkpt' : 'rtept';
    const scanRe = /(<\/?\s*(?:trkseg|trk|rte)\b[^>]*>)|<(trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\s*\2\s*>)/gi;
    const eps = 1e-6;
    const span = hiKm - loKm;
    let distM = 0, prevPt = null, count = 0;

    const outXml = text.replace(scanRe, (whole, segBoundary, tag, attrs, inner) => {
      if (segBoundary) {
        prevPt = null;
        return whole;
      }
      if (!tag || tag.toLowerCase() !== targetTag) return whole;
      const a = parseAttrs(attrs);
      const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return whole;
      }
      const pt = { lat, lon };
      if (prevPt) distM += haversine(prevPt, pt);
      prevPt = pt;
      const cumKm = distM / 1000;
      if (cumKm < loKm - eps || cumKm > hiKm + eps) return whole;

      const em = (inner || '').match(/<ele\b[^>]*>([\s\S]*?)<\/\s*ele\s*>/i);
      const curEle = em ? parseFloat(em[1]) : null;
      let newEle;
      if (mode === 'offset') {
        if (curEle == null || !Number.isFinite(curEle)) return whole;
        newEle = curEle + delta;
      } else {
        if (sEle != null && eEle == null) newEle = sEle;
        else if (eEle != null && sEle == null) newEle = eEle;
        else if (span <= 1e-9) newEle = sEle;
        else {
          const frac = Math.max(0, Math.min(1, (cumKm - loKm) / span));
          newEle = sEle + (eEle - sEle) * frac;
        }
      }
      count++;
      const eleTag = '<ele>' + newEle.toFixed(1) + '</ele>';
      if (inner == null) return '<' + tag + attrs + '>' + eleTag + '</' + tag + '>';
      if (em) return '<' + tag + attrs + '>' + inner.replace(/<ele\b[^>]*>[\s\S]*?<\/\s*ele\s*>/i, eleTag) + '</' + tag + '>';
      return '<' + tag + attrs + '>' + eleTag + inner + '</' + tag + '>';
    });

    return count ? { xml: outXml, count, totalKm } : { xml: null, count: 0, totalKm };
  }

  return { parse, sample, profile, haversine, etaMinutes,
           outOfChina, gcj02ToWgs84, wgs84ToGcj02, fixGcj02, toGcj02, elevationTargets, applyElevation,
           edgeElevations, manualCalibrateElevation,
           ELE_THRESHOLD, EARTH_R };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GPX;
