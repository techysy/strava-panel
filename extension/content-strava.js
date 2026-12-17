/* ============================================================================
 * SportSticker Studio for Strava — Content Script
 * 1. 支持 Strava 活动页 (/activities/:id) 与路线页 (/routes/:id) 及 SPA 路由切换
 * 2. 左侧栏 nav.sidenav ul#pagenav.pagenav 注入入口
 * 3. section#heading 后（兜底 .activity-summary-container）挂载橙色折叠条 + Shadow DOM 直出贴纸卡
 * 4. 同源抓取 /activities/{id}/streams（含 export_gpx 兜底）与路线 #__NEXT_DATA__
 * 5. Shadow DOM 内直接运行 Sticker Canvas 2D、支持活动配图试贴、复制/下载 PNG 与打开独立工作室 Tab
 * ==========================================================================*/
(() => {
  'use strict';

  const HOST_ID = 'sp-stk-host';
  const SIDENAV_ID = 'sp-stk-sidenav-item';
  const PREFS_KEY = 'sp_stk_prefs_v1';
  const STREAM_TYPES = [
    'time', 'watts', 'watts_calc', 'heartrate', 'cadence',
    'distance', 'altitude', 'moving', 'velocity_smooth', 'latlng', 'temp',
  ];

  // ---- 纯函数工具（路由解析 / Polyline 解码 / Streams & DOM 解析）----
  function parseRouteFromPathname(pathname) {
    const p = String(pathname || '');
    let m = /^\/activities\/(\d+)(?:\/(overview))?\/?$/i.exec(p);
    if (m) return { kind: 'activity', id: m[1] };
    m = /^\/routes\/(\d+)\/?$/i.exec(p);
    if (m) return { kind: 'route', id: m[1] };
    m = /^\/activities\/(\d+)\/(?:analysis|segments|laps|heartrate|power|pace|elevation|zones|flyby)\/?$/i.exec(p);
    if (m) return { kind: 'activity-sub', id: m[1] };
    return null;
  }

  function decodeSignedPolylineInts(encoded) {
    if (typeof encoded !== 'string' || !encoded) return null;
    const out = [];
    let val = 0;
    let shift = 0;
    for (let i = 0; i < encoded.length; i++) {
      const b = encoded.charCodeAt(i) - 63;
      if (b < 0 || b > 63) return null;
      val += (b & 31) * (2 ** shift);
      shift += 5;
      if (b < 32) {
        out.push(val % 2 === 1 ? -(val + 1) / 2 : val / 2);
        val = 0;
        shift = 0;
      } else if (shift > 35) {
        return null;
      }
    }
    return shift === 0 ? out : null;
  }

  function decodeGooglePolyline(encoded, precision = 5) {
    const nums = decodeSignedPolylineInts(encoded);
    if (!nums || nums.length % 2 !== 0) return null;
    const factor = 10 ** precision;
    const pts = [];
    let lat = 0;
    let lon = 0;
    for (let i = 0; i < nums.length; i += 2) {
      lat += nums[i];
      lon += nums[i + 1];
      pts.push([lat / factor, lon / factor]);
    }
    return pts;
  }

  function decodeDrewsElevation(encoded) {
    const nums = decodeSignedPolylineInts(encoded);
    if (!nums || nums.length % 2 !== 0) return null;
    const pairs = [];
    let dist = 0;
    let ele = 0;
    for (let i = 0; i < nums.length; i += 2) {
      dist += nums[i];
      ele += nums[i + 1];
      pairs.push([dist / 10, ele / 100]);
    }
    return pairs;
  }

  function interpElevValue(pairs, d) {
    if (!pairs.length) return null;
    if (d <= pairs[0][0]) return pairs[0][1];
    const last = pairs[pairs.length - 1];
    if (d >= last[0]) return last[1];
    let lo = 0;
    let hi = pairs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pairs[mid][0] <= d) lo = mid;
      else hi = mid;
    }
    const [d0, e0] = pairs[lo];
    const [d1, e1] = pairs[hi];
    return d1 === d0 ? e1 : e0 + ((e1 - e0) * (d - d0)) / (d1 - d0);
  }

  function interpolateRouteElevation(pairs, distanceStream) {
    if (!Array.isArray(pairs) || !pairs.length || !Array.isArray(distanceStream) || !distanceStream.length) {
      return null;
    }
    const maxP = pairs[pairs.length - 1][0];
    const maxD = distanceStream[distanceStream.length - 1];
    const scale = maxP > 0 && maxD > 0 ? maxD / maxP : 1;
    const scaled = pairs.map(([d, e]) => [d * scale, e]);
    return distanceStream.map(d => Math.round(interpElevValue(scaled, d) * 100) / 100);
  }

  function computeDistanceStreamFromLatLng(latlng) {
    if (!Array.isArray(latlng) || !latlng.length) return [];
    const out = [0];
    let total = 0;
    for (let i = 1; i < latlng.length; i++) {
      const a = latlng[i - 1];
      const b = latlng[i];
      if (Array.isArray(a) && Array.isArray(b) && typeof Sticker !== 'undefined') {
        total += Sticker.haversineM(a[0], a[1], b[0], b[1]);
      }
      out.push(Math.round(total * 10) / 10);
    }
    return out;
  }

  function normalizeStravaStreams(raw) {
    const rawMap = {};
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        if (entry && typeof entry.type === 'string' && Array.isArray(entry.data)) {
          rawMap[entry.type] = entry.data;
        }
      }
    } else if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (Array.isArray(v)) rawMap[k] = v;
        else if (v && typeof v === 'object' && Array.isArray(v.data)) rawMap[k] = v.data;
      }
    }

    const out = {};
    for (const key of STREAM_TYPES) {
      if (Array.isArray(rawMap[key]) && rawMap[key].length) {
        out[key] = { data: rawMap[key] };
      }
    }

    let wattsEstimated = false;
    const hasRealWatts = !!(out.watts?.data?.some(v => typeof v === 'number' && v > 0));
    const hasCalcWatts = !!(out.watts_calc?.data?.some(v => typeof v === 'number' && v > 0));
    if (!hasRealWatts && hasCalcWatts) {
      out.watts = { data: out.watts_calc.data };
      wattsEstimated = true;
    }

    return { streams: out, wattsEstimated };
  }

  function normalizeUnitToken(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim().toLowerCase();
    if (s === 'meters' || s === 'metres' || s === 'metric') return 'metric';
    if (s === 'feet' || s === 'imperial') return 'imperial';
    return null;
  }

  function detectMeasurementUnit(doc) {
    const parseText = (txt) => {
      if (!txt) return null;
      let m = /_measurement_preference\s*=\s*["'](\w+)["']/.exec(txt);
      if (m) { const u = normalizeUnitToken(m[1]); if (u) return u; }
      m = /CurrentAthlete\(\{[\s\S]*?"measurement_preference"\s*:\s*"(\w+)"/.exec(txt);
      if (m) { const u = normalizeUnitToken(m[1]); if (u) return u; }
      m = /"defaultUnitSystem"\s*:\s*"(\w+)"/.exec(txt);
      if (m) { const u = normalizeUnitToken(m[1]); if (u) return u; }
      m = /"(?:measurementPreference|measurement_preference|measurement_units)"\s*:\s*"(\w+)"/.exec(txt);
      if (m) { const u = normalizeUnitToken(m[1]); if (u) return u; }
      m = /"current_measurement_preference"\s*,\s*"value"\s*:\s*"data:application\/x-ruby-marshal,([A-Za-z0-9+/=]+)"/.exec(txt);
      if (m) {
        try {
          const bin = atob(m[1]);
          if (/feet/.test(bin)) return 'imperial';
          if (/meters/.test(bin)) return 'metric';
        } catch {}
      }
      return null;
    };

    const nextText = doc.getElementById('__NEXT_DATA__')?.textContent;
    const fromNext = parseText(nextText);
    if (fromNext) return fromNext;

    for (const sc of Array.from(doc.scripts || [])) {
      if (sc.src || sc.id === '__NEXT_DATA__') continue;
      const txt = sc.textContent || '';
      if (!txt.includes('measurement') && !txt.includes('CurrentAthlete') && !txt.includes('defaultUnitSystem')) continue;
      const u = parseText(txt);
      if (u) return u;
    }

    const statUnit = doc.querySelector('.inline-stats abbr.unit')?.textContent?.trim().toLowerCase() || '';
    if (statUnit === 'mi' || statUnit === 'ft') return 'imperial';
    return 'metric';
  }

  function isOwnActivity(doc, activityId) {
    const cleanId = String(activityId || '').replace(/\D/g, '');
    if (!cleanId) return false;
    if (['edit', 'truncate', 'split'].some(act => doc.querySelector(`a[href="/activities/${cleanId}/${act}"]`) !== null)) {
      return true;
    }
    const curAthlete = (doc.querySelector('.global-nav li.user-menu > a[href^="/athletes/"], li.user-menu > a.nav-link[href^="/athletes/"]')?.getAttribute('href') || '').match(/^\/athletes\/(\d+)/)?.[1];
    const actAthlete = (doc.querySelector('.activity-summary-container a.avatar[href^="/athletes/"], .activity-summary-container a.avatar-athlete[href^="/athletes/"]')?.getAttribute('href') || '').match(/^\/athletes\/(\d+)/)?.[1];
    if (curAthlete && actAthlete && curAthlete === actAthlete) return true;
    return false;
  }

  function parseTemperatureFromText(text) {
    if (!text) return null;
    const m = /(-?\d+(?:\.\d+)?)\s*°\s*([CF])\b/i.exec(String(text));
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return null;
    const c = m[2].toUpperCase() === 'F' ? ((val - 32) * 5) / 9 : val;
    return Math.round(c * 10) / 10;
  }

  function splitLocationText(raw) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!s) return { locationName: '', locationRegion: '' };
    const parts = s.split(/\s*[,，·|/]\s*/).filter(Boolean);
    if (parts.length >= 2) {
      return {
        locationName: parts[0],
        locationRegion: parts.slice(1).join(' · '),
      };
    }
    return { locationName: s, locationRegion: '' };
  }

  function normalizeSportName(raw) {
    const s = String(raw || '').toLowerCase().trim();
    if (!s) return 'Ride';
    if (s.includes('trail') && s.includes('run')) return 'TrailRun';
    if (s.includes('run') || s.includes('跑')) return 'Run';
    if (s.includes('hike') || s.includes('徒步') || s.includes('登山')) return 'Hike';
    if (s.includes('walk') || s.includes('步行') || s.includes('健走')) return 'Walk';
    if (s.includes('swim') || s.includes('游泳')) return 'Swim';
    if (s.includes('weight') || s.includes('yoga') || s.includes('workout') || s.includes('crossfit') || s.includes('训练')) return 'Workout';
    if (s.includes('gravel')) return 'GravelRide';
    if (s.includes('mountain') || s.includes('mtb')) return 'MountainBikeRide';
    if (s.includes('ebike') || s.includes('e-bike')) return 'EBikeRide';
    if (s.includes('virtualride') || s.includes('virtual ride')) return 'VirtualRide';
    if (s.includes('ride') || s.includes('cycl') || s.includes('骑行')) return 'Ride';
    return raw.trim();
  }

  function parseDurationStrToSec(txt) {
    const s = String(txt || '').trim();
    let m = /^(\d+):(\d{1,2}):(\d{2})$/.exec(s);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (m) return Number(m[1]) * 60 + Number(m[2]);
    return null;
  }

  function parseNumFromStat(text) {
    const m = String(text || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  }

  function extractActivityPhotos(doc, inlineScripts) {
    const seen = new Map();
    const isNoiseUrl = (u) => {
      if (!u || !/^https?:\/\//i.test(u)) return true;
      const low = u.toLowerCase();
      return low.includes('avatar') || low.includes('/assets/') || low.includes('spacer') || low.endsWith('.svg') || low.includes('data:image');
    };
    const addPhoto = (url, thumbUrl) => {
      const clean = String(url || '').trim();
      const thumb = String(thumbUrl || clean).trim();
      if (isNoiseUrl(clean)) return;
      if (!seen.has(clean)) seen.set(clean, { url: clean, thumbUrl: isNoiseUrl(thumb) ? clean : thumb });
    };

    const selectors = [
      '.photo-slideshow img',
      '.activity-photos img',
      'ul.photos img',
      '.media-thumbnail img',
      'a[href*="/photos/"] img',
      '[data-testid*="photo"] img',
      '.feed-photo img',
      '.photo-wrapper img',
    ];
    for (const img of Array.from(doc.querySelectorAll(selectors.join(', ')))) {
      const thumb = img.getAttribute('src') || img.getAttribute('data-src') || '';
      const parentHref = img.closest('a')?.getAttribute('data-full-src') || img.getAttribute('data-full-url') || img.getAttribute('data-large-src') || '';
      let highRes = parentHref || thumb;
      if (!parentHref && img.srcset) {
        const parts = img.srcset.split(',').map(x => x.trim().split(/\s+/)).filter(x => x[0]);
        if (parts.length) highRes = parts[parts.length - 1][0];
      }
      addPhoto(highRes, thumb || highRes);
    }

    for (const txt of inlineScripts) {
      if (!txt.includes('cloudfront.net') && !txt.includes('photos')) continue;
      for (const m of txt.matchAll(/https:\/\/[a-z0-9.-]*cloudfront\.net\/pictures\/[^"'\s\\<>]+/gi)) {
        const u = m[0].replace(/\\u0026/g, '&');
        if (u.includes('/medium.') || u.includes('/small.')) continue;
        addPhoto(u, u);
      }
    }

    return [...seen.values()].slice(0, 30);
  }

  function extractActivityDomMeta(doc, activityId) {
    const inlineScripts = Array.from(doc.querySelectorAll('script:not([src])')).map(s => s.textContent || '');
    const joinedScripts = inlineScripts.join('\n');

    let title = doc.querySelector('h1.activity-name, [data-testid="activity-name"], .activity-heading h1')?.textContent?.trim() || '';
    if (!title && doc.title) {
      title = doc.title.replace(/\s*\|\s*[^|]+\|\s*Strava\s*$/i, '').replace(/\s*\|\s*Strava\s*$/i, '').trim();
    }

    let rawType = '';
    const typePatterns = [
      /"activity_type"\s*:\s*"([^"]+)"/i,
      /"activityType"\s*:\s*"([^"]+)"/i,
      /"sport_type"\s*:\s*"([^"]+)"/i,
      /"sportType"\s*:\s*"([^"]+)"/i,
      /Strava\.Pages\.Activities\.([A-Za-z]+)PageView/,
    ];
    for (const re of typePatterns) {
      const m = re.exec(joinedScripts);
      if (m && m[1]) { rawType = m[1]; break; }
    }
    if (!rawType) {
      rawType = doc.querySelector('section#heading .title, .activity-summary-container .title')?.textContent || '';
    }
    const sportType = normalizeSportName(rawType);

    let startDate = '';
    const datePatterns = [
      /"start_date_local"\s*:\s*"([^"]+)"/,
      /"startDateLocal"\s*:\s*"([^"]+)"/,
      /"start_date"\s*:\s*"([^"]+)"/,
      /"startTime"\s*:\s*"([^"]+)"/,
    ];
    for (const re of datePatterns) {
      const m = re.exec(joinedScripts);
      if (m && m[1]) { startDate = m[1]; break; }
    }
    if (!startDate) {
      const timeEl = doc.querySelector('section#heading time[datetime], .details-container time[datetime], time[datetime]');
      if (timeEl) startDate = timeEl.getAttribute('datetime') || '';
    }

    let startTimeText = '';
    const timeTextRaw = doc.querySelector('section#heading .details time, .activity-summary-container time')?.textContent || '';
    const hmMatch = /\b(\d{1,2}:\d{2})\b/.exec(timeTextRaw);
    if (hmMatch) startTimeText = hmMatch[1].padStart(5, '0');
    else if (startDate) {
      const dt = new Date(startDate);
      if (Number.isFinite(dt.getTime())) {
        startTimeText = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      }
    }

    let tempC = null;
    const weatherEls = doc.querySelectorAll('.weather-summary, .activity-weather, [class*="weather"], [data-testid*="weather"], .more-stats');
    for (const el of weatherEls) {
      const t = parseTemperatureFromText(el.textContent);
      if (t !== null) { tempC = t; break; }
    }
    if (tempC === null) {
      const tm = /"temperature"\s*:\s*(-?\d+(?:\.\d+)?)/.exec(joinedScripts);
      if (tm) tempC = Number(tm[1]);
    }

    const locRaw = doc.querySelector('section#heading .location, .activity-summary-container .location, [data-testid="location"], span.location')?.textContent || '';
    const { locationName, locationRegion } = splitLocationText(locRaw);

    // 解析页面展示的汇总指标（用于无 GPS / 无 Streams 时兜底）
    const summary = {
      distanceM: null,
      movingTimeSec: null,
      elevGainM: null,
      avgWatts: null,
      avgHr: null,
      avgCadence: null,
      calories: null,
    };

    for (const li of doc.querySelectorAll('.inline-stats li, .more-stats tr')) {
      const txt = (li.textContent || '').replace(/\s+/g, ' ').trim();
      const unitTxt = (li.querySelector('abbr.unit')?.textContent || '').trim().toLowerCase();
      const strongTxt = (li.querySelector('strong, td')?.textContent || txt).trim();
      if (unitTxt === 'km' && summary.distanceM == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null) summary.distanceM = Math.round(v * 1000);
      } else if (unitTxt === 'mi' && summary.distanceM == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null) summary.distanceM = Math.round(v * 1609.344);
      } else if (unitTxt === 'm' && summary.elevGainM == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null) summary.elevGainM = Math.round(v);
      } else if (unitTxt === 'ft' && summary.elevGainM == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null) summary.elevGainM = Math.round(v * 0.3048);
      } else if (unitTxt === 'w' && summary.avgWatts == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null && v > 0 && v < 2500) summary.avgWatts = Math.round(v);
      } else if ((unitTxt === 'bpm' || unitTxt === '次/分' || unitTxt === '拍/分') && summary.avgHr == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null && v > 25 && v < 250) summary.avgHr = Math.round(v);
      } else if ((unitTxt === 'rpm' || unitTxt === 'spm') && summary.avgCadence == null) {
        const v = parseNumFromStat(strongTxt);
        if (v != null && v > 0 && v < 300) summary.avgCadence = Math.round(v);
      } else if (!unitTxt && summary.movingTimeSec == null) {
        const sec = parseDurationStrToSec(strongTxt);
        if (sec != null && sec > 0) summary.movingTimeSec = sec;
      }
    }

    const photos = extractActivityPhotos(doc, inlineScripts);

    return {
      activityId,
      title: title || `Strava #${activityId}`,
      sportType,
      startDate,
      startTimeText,
      unit: detectMeasurementUnit(doc),
      owner: isOwnActivity(doc, activityId),
      tempC,
      locationName,
      locationRegion,
      summary,
      photos,
    };
  }

  function gpxTrackToPayload(track, meta = {}) {
    const pts = Array.isArray(track?.pts) ? track.pts : [];
    const firstTs = pts.find(p => p.ts != null)?.ts ?? null;
    const streams = {
      time: { data: [] },
      latlng: { data: [] },
      distance: { data: [] },
      altitude: { data: [] },
      velocity_smooth: { data: [] },
      watts: { data: [] },
      heartrate: { data: [] },
      cadence: { data: [] },
      temp: { data: [] },
    };
    let cumM = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i > 0 && p.lat != null && p.lon != null && pts[i - 1].lat != null && pts[i - 1].lon != null && typeof Sticker !== 'undefined') {
        cumM += Sticker.haversineM(pts[i - 1].lat, pts[i - 1].lon, p.lat, p.lon);
      }
      streams.time.data.push(firstTs != null && p.ts != null ? Math.max(0, p.ts - firstTs) : i);
      streams.latlng.data.push(p.lat != null && p.lon != null ? [p.lat, p.lon] : null);
      streams.distance.data.push(p.distM != null ? p.distM : Math.round(cumM * 10) / 10);
      streams.altitude.data.push(p.ele ?? null);
      streams.velocity_smooth.data.push(p.spd ?? null);
      streams.watts.data.push(p.pw ?? null);
      streams.heartrate.data.push(p.hr ?? null);
      streams.cadence.data.push(p.cad ?? null);
      streams.temp.data.push(p.temp ?? null);
    }
    for (const k of Object.keys(streams)) {
      if (!streams[k].data.some(v => v != null)) delete streams[k];
    }
    return {
      activity: {
        id: meta.activityId || 'gpx',
        name: meta.title || track.title || `Activity #${meta.activityId || ''}`,
        type: meta.sportType || track.sport || 'Ride',
        start_date_local: firstTs ? new Date(firstTs * 1000).toISOString() : (meta.startDate || ''),
        distance: meta.summary?.distanceM ?? Math.round(cumM),
        moving_time: meta.summary?.movingTimeSec ?? null,
        total_elevation_gain: meta.summary?.elevGainM ?? null,
        average_watts: meta.summary?.avgWatts ?? null,
        average_heartrate: meta.summary?.avgHr ?? null,
        average_cadence: meta.summary?.avgCadence ?? null,
        average_temp: meta.tempC ?? null,
      },
      streams,
      extras: {
        tempOverride: meta.tempC,
        startTimeText: meta.startTimeText || '',
        locationName: meta.locationName || '',
        locationRegion: meta.locationRegion || '',
      },
    };
  }

  async function fetchActivityPayload(activityId, doc = document, fetchFn = globalThis.fetch) {
    const meta = extractActivityDomMeta(doc, activityId);
    const qs = STREAM_TYPES.map(t => `stream_types[]=${encodeURIComponent(t)}`).join('&');
    const url = `/activities/${encodeURIComponent(activityId)}/streams?${qs}`;

    let streams = {};
    let wattsEstimated = false;
    let sourceKind = 'streams';

    try {
      const res = await fetchFn(url, {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (res.ok) {
        const json = await res.json();
        const norm = normalizeStravaStreams(json);
        streams = norm.streams;
        wattsEstimated = norm.wattsEstimated;
      }
    } catch {}

    const hasStreamPts = !!(streams.latlng?.data?.length || streams.time?.data?.length);
    if (!hasStreamPts) {
      try {
        const gpxRes = await fetchFn(`/activities/${encodeURIComponent(activityId)}/export_gpx`, {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (gpxRes.ok) {
          const xml = await gpxRes.text();
          if (xml && xml.includes('<gpx') && typeof Sticker !== 'undefined') {
            const gpxTrack = Sticker.parseGpxTrack(xml, `activity-${activityId}.gpx`);
            const fallback = gpxTrackToPayload(gpxTrack, meta);
            return {
              ...fallback,
              meta: { ...meta, sourceKind: 'gpx', wattsEstimated: false },
              photos: meta.photos,
            };
          }
        }
      } catch {}
      sourceKind = 'summary';
    }

    const payload = {
      activity: {
        id: activityId,
        name: meta.title,
        type: meta.sportType,
        start_date_local: meta.startDate,
        distance: meta.summary.distanceM ?? (streams.distance?.data?.length ? streams.distance.data[streams.distance.data.length - 1] : 0),
        moving_time: meta.summary.movingTimeSec,
        total_elevation_gain: meta.summary.elevGainM,
        average_watts: meta.summary.avgWatts,
        average_heartrate: meta.summary.avgHr,
        average_cadence: meta.summary.avgCadence,
        average_temp: meta.tempC,
      },
      streams,
      extras: {
        tempOverride: meta.tempC,
        startTimeText: meta.startTimeText,
        locationName: meta.locationName,
        locationRegion: meta.locationRegion,
      },
      meta: { ...meta, sourceKind, wattsEstimated },
      photos: meta.photos,
    };

    return payload;
  }

  function parseRouteNextJson(rawJson) {
    if (!rawJson || typeof rawJson !== 'object') return null;
    const pp = rawJson.props?.pageProps || rawJson.pageProps || {};
    return {
      buildId: typeof rawJson.buildId === 'string' ? rawJson.buildId : null,
      route: pp.route || null,
      unit: pp.defaultUnitSystem === 'imperial' ? 'imperial' : (pp.defaultUnitSystem === 'metric' ? 'metric' : null),
    };
  }

  function routeObjectToPayload(route, unitOverride = null) {
    if (!route || typeof route !== 'object') return null;
    let latlng = Array.isArray(route.polyline) ? route.polyline : null;
    const legs = Array.isArray(route.legs) ? route.legs : [];
    const legPaths = [];
    for (const leg of legs) {
      if (!leg || !Array.isArray(leg.paths)) continue;
      for (const p of leg.paths) {
        if (!p || typeof p !== 'object') continue;
        const poly = (p.polyline?.encoding === 'Google' && typeof p.polyline?.data === 'string')
          ? decodeGooglePolyline(p.polyline.data)
          : null;
        const ele = (p.elevation?.encoding === 'DrewsBadIdea' && typeof p.elevation?.data === 'string')
          ? decodeDrewsElevation(p.elevation.data)
          : null;
        legPaths.push({ length: p.length, polyline: poly, elevation: ele });
      }
    }
    if ((!latlng || !latlng.length) && legPaths.length && legPaths.every(x => Array.isArray(x.polyline))) {
      latlng = legPaths.flatMap(x => x.polyline);
    }
    if (!latlng || latlng.length < 2) return null;

    let distance = Array.isArray(route.distanceStream) && route.distanceStream.length === latlng.length
      ? route.distanceStream
      : computeDistanceStreamFromLatLng(latlng);

    let elevPairs = Array.isArray(route.elevation) && route.elevation.length ? route.elevation : null;
    if (!elevPairs && legPaths.length && legPaths.every(x => Array.isArray(x.elevation) && x.elevation.length)) {
      const merged = [];
      let offset = 0;
      for (const lp of legPaths) {
        for (const [d, e] of lp.elevation) merged.push([offset + d, e]);
        offset += lp.elevation[lp.elevation.length - 1][0];
      }
      elevPairs = merged;
    }
    const altitude = elevPairs ? interpolateRouteElevation(elevPairs, distance) : null;
    const expectedSec = Number(route.estimatedTime?.expectedTime);

    const streams = {
      latlng: { data: latlng },
      distance: { data: distance },
    };
    if (altitude && altitude.length === latlng.length) {
      streams.altitude = { data: altitude };
    }

    return {
      activity: {
        id: String(route.id || ''),
        name: route.title || `Route #${route.id || ''}`,
        type: normalizeSportName(route.routeType || 'Ride'),
        start_date_local: '',
        distance: Number(route.length || distance[distance.length - 1] || 0),
        moving_time: Number.isFinite(expectedSec) && expectedSec > 0 ? Math.round(expectedSec) : null,
        total_elevation_gain: route.elevationGain != null ? Math.round(Number(route.elevationGain)) : null,
      },
      streams,
      extras: {},
      meta: {
        activityId: String(route.id || ''),
        title: route.title || `Route #${route.id || ''}`,
        sportType: normalizeSportName(route.routeType || 'Ride'),
        unit: unitOverride || 'metric',
        sourceKind: 'route',
        wattsEstimated: false,
        tempC: null,
        locationName: '',
        locationRegion: '',
      },
      photos: [],
    };
  }

  async function fetchRoutePayload(routeId, doc = document, fetchFn = globalThis.fetch) {
    let parsed = null;
    const nextEl = doc.getElementById('__NEXT_DATA__');
    if (nextEl?.textContent) {
      try { parsed = parseRouteNextJson(JSON.parse(nextEl.textContent)); } catch {}
    }

    if (parsed?.route && String(parsed.route.id) === String(routeId)) {
      const out = routeObjectToPayload(parsed.route, parsed.unit || detectMeasurementUnit(doc));
      if (out) return out;
    }

    if (parsed?.buildId) {
      try {
        const res = await fetchFn(`/_next/data/${encodeURIComponent(parsed.buildId)}/routes/${encodeURIComponent(routeId)}.json`, {
          credentials: 'same-origin',
          headers: { 'x-nextjs-data': '1', Accept: 'application/json' },
        });
        if (res.ok) {
          const j = await res.json();
          const p2 = parseRouteNextJson(j);
          const out = routeObjectToPayload(p2?.route, p2?.unit || detectMeasurementUnit(doc));
          if (out) return out;
        }
      } catch {}
    }

    try {
      const htmlRes = await fetchFn(`/routes/${encodeURIComponent(routeId)}`, { credentials: 'same-origin' });
      if (htmlRes.ok) {
        const html = await htmlRes.text();
        const m = /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
        if (m) {
          const p3 = parseRouteNextJson(JSON.parse(m[1]));
          const out = routeObjectToPayload(p3?.route, p3?.unit || detectMeasurementUnit(doc));
          if (out) return out;
        }
      }
    } catch {}

    try {
      const gpxRes = await fetchFn(`/routes/${encodeURIComponent(routeId)}/export_gpx`, { credentials: 'same-origin' });
      if (gpxRes.ok) {
        const xml = await gpxRes.text();
        if (xml && xml.includes('<gpx') && typeof Sticker !== 'undefined') {
          const tk = Sticker.parseGpxTrack(xml, `route-${routeId}.gpx`);
          const out = gpxTrackToPayload(tk, { activityId: routeId, title: tk.title || `Route #${routeId}` });
          out.meta = {
            activityId: routeId,
            title: out.activity.name,
            sportType: out.activity.type,
            unit: detectMeasurementUnit(doc),
            sourceKind: 'route-gpx',
            wattsEstimated: false,
          };
          out.photos = [];
          return out;
        }
      }
    } catch {}

    throw new Error('未能提取 Strava 路线数据');
  }

  // ---- Chrome Runtime 通信 ----
  function sendBg(msg) {
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
        reject(new Error('扩展上下文不可用'));
        return;
      }
      chrome.runtime.sendMessage(msg, (resp) => {
        const err = chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message || '扩展通信失败'));
          return;
        }
        resolve(resp);
      });
    });
  }

  async function loadSavedPrefs() {
    const defaults = {
      preset: 'classic',
      brandStyle: 'strava-orange',
      font: 'sans',
      routeColor: '#fc4c02',
      textTheme: 'light',
      lineWidth: 7,
      scale: 2,
      unit: 'metric',
      showRoute: true,
      showStart: true,
      showEnd: true,
      showDate: false,
      metrics: ['distance', 'speedOrPace', 'time', 'elevGain', 'avgPower', 'avgHr'],
    };
    try {
      if (chrome?.storage?.local) {
        const res = await chrome.storage.local.get(PREFS_KEY);
        if (res && res[PREFS_KEY] && typeof res[PREFS_KEY] === 'object') {
          return { ...defaults, ...res[PREFS_KEY] };
        }
      }
    } catch {}
    return defaults;
  }

  function savePrefs(cfg) {
    try {
      if (!chrome?.storage?.local) return;
      chrome.storage.local.set({
        [PREFS_KEY]: {
          preset: cfg.preset,
          brandStyle: cfg.brandStyle,
          font: cfg.font,
          routeColor: cfg.routeColor,
          textTheme: cfg.textTheme,
          lineWidth: cfg.lineWidth,
          scale: cfg.scale,
          unit: cfg.unit,
          showRoute: cfg.showRoute,
          showStart: cfg.showStart,
          showEnd: cfg.showEnd,
          showDate: cfg.showDate,
          metrics: cfg.metrics,
        },
      });
    } catch {}
  }

  // ---- Shadow DOM 样式与组件状态 ----
  const SHADOW_CSS = `
    :host {
      display: block;
      margin: 14px 0 18px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #1e2025;
      --sp-orange: #fc4c02;
      --sp-border: #e2e4ea;
      --sp-bg: #ffffff;
      --sp-subtle: #f5f6f9;
      --sp-text: #1c1e24;
      --sp-muted: #666c7a;
    }
    * { box-sizing: border-box; }
    button, input { font-family: inherit; }

    .sp-bar {
      position: relative;
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 8px 14px;
      border-radius: 10px;
      background: linear-gradient(100deg, #ff8f32 0%, #fc5200 48%, #d23c00 100%);
      color: #ffffff;
      box-shadow: 0 6px 18px -10px rgba(180, 52, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.22);
      border: 1px solid rgba(255, 255, 255, 0.18);
      cursor: pointer;
      user-select: none;
    }
    .sp-bar.open {
      background: #ffffff;
      color: var(--sp-text);
      border: 1px solid var(--sp-border);
      border-bottom: none;
      border-radius: 10px 10px 0 0;
      box-shadow: none;
    }
    .sp-bar-brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      font-weight: 700;
      white-space: nowrap;
      flex: none;
    }
    .sp-bar-logo {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: rgba(255, 255, 255, 0.18);
      flex: none;
    }
    .sp-bar.open .sp-bar-logo {
      background: linear-gradient(135deg, #ff7a3d, #f24400);
    }
    .sp-chips {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      overflow: hidden;
      flex-wrap: nowrap;
    }
    .sp-chip {
      flex: none;
      display: inline-flex;
      align-items: center;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      background: rgba(255, 255, 255, 0.18);
      border: 1px solid rgba(255, 255, 255, 0.25);
      color: #ffffff;
    }
    .sp-bar.open .sp-chip {
      background: var(--sp-subtle);
      border-color: var(--sp-border);
      color: var(--sp-muted);
    }
    .sp-bar-actions {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .sp-bar-studio {
      padding: 5px 10px;
      border-radius: 7px;
      border: 1px solid rgba(255, 255, 255, 0.35);
      background: rgba(0, 0, 0, 0.14);
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .sp-bar-studio:hover { background: rgba(0, 0, 0, 0.25); }
    .sp-bar.open .sp-bar-studio {
      background: var(--sp-subtle);
      border-color: var(--sp-border);
      color: var(--sp-text);
    }
    .sp-bar-toggle {
      padding: 5px 10px;
      border-radius: 7px;
      border: none;
      background: #ffffff;
      color: #d23c00;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .sp-bar.open .sp-bar-toggle {
      background: var(--sp-subtle);
      color: var(--sp-muted);
    }

    .sp-card {
      background: var(--sp-bg);
      border: 1px solid var(--sp-border);
      border-radius: 0 0 10px 10px;
      padding: 14px;
      box-shadow: 0 12px 30px -16px rgba(20, 24, 34, 0.28);
    }
    .sp-grid {
      display: grid;
      grid-template-columns: minmax(280px, 1.05fr) minmax(300px, 1fr);
      gap: 14px;
      align-items: start;
    }
    @media (max-width: 860px) {
      .sp-grid { grid-template-columns: 1fr; }
    }

    .sp-preview-pane, .sp-ctrl-pane {
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
    }
    .sp-toolbar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .sp-pill {
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--sp-border);
      background: #fff;
      color: var(--sp-muted);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all .12s;
    }
    .sp-pill:hover { border-color: #c5c9d4; color: var(--sp-text); }
    .sp-pill.on {
      background: #fc4c02;
      border-color: #fc4c02;
      color: #fff;
    }
    .sp-btn {
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid var(--sp-border);
      background: #fff;
      color: var(--sp-text);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .sp-btn:hover { background: var(--sp-subtle); }
    .sp-btn.primary {
      background: #fc4c02;
      border-color: #fc4c02;
      color: #fff;
    }
    .sp-btn.primary:hover { background: #e34400; }
    .sp-btn:disabled { opacity: 0.55; cursor: not-allowed; }

    .sp-photos {
      display: flex;
      align-items: center;
      gap: 6px;
      overflow-x: auto;
      padding: 4px 2px;
      scrollbar-width: thin;
    }
    .sp-photo-thumb {
      flex: none;
      width: 44px;
      height: 44px;
      padding: 0;
      border-radius: 7px;
      border: 2px solid transparent;
      overflow: hidden;
      cursor: pointer;
      background: #14161b;
    }
    .sp-photo-thumb.on { border-color: #fc4c02; }
    .sp-photo-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }

    .sp-stage {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 250px;
      max-height: 420px;
      padding: 12px;
      border-radius: 10px;
      border: 1px solid var(--sp-border);
      overflow: hidden;
    }
    .sp-stage[data-bg="checker"] {
      background-color: #eceef2;
      background-image:
        linear-gradient(45deg, #dfe2ea 25%, transparent 25%),
        linear-gradient(-45deg, #dfe2ea 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #dfe2ea 75%),
        linear-gradient(-45deg, transparent 75%, #dfe2ea 75%);
      background-size: 16px 16px;
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    }
    .sp-stage[data-bg="dark"] { background: #14161c; }
    .sp-stage[data-bg="light"] { background: #f8f9fb; }
    .sp-stage[data-bg="photo"] { background: #111318; cursor: grab; }
    .sp-stage[data-bg="photo"]:active { cursor: grabbing; }
    .sp-canvas {
      max-width: 100%;
      max-height: 390px;
      width: auto;
      height: auto;
      display: block;
      object-fit: contain;
    }

    .sp-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }
    .sp-note {
      font-size: 11.5px;
      color: var(--sp-muted);
      line-height: 1.4;
    }
    .sp-status {
      font-size: 12px;
      color: #059669;
      min-height: 16px;
    }
    .sp-status.err { color: #dc2626; }

    .sp-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .sp-lbl {
      width: 52px;
      flex: none;
      font-size: 12px;
      font-weight: 600;
      color: var(--sp-muted);
    }
    .sp-inp {
      flex: 1 1 120px;
      min-width: 0;
      padding: 5px 8px;
      border-radius: 7px;
      border: 1px solid var(--sp-border);
      font-size: 12.5px;
      color: var(--sp-text);
      background: #fff;
    }
    .sp-preset-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
      gap: 5px;
      max-height: 146px;
      overflow-y: auto;
      padding: 6px;
      border: 1px solid var(--sp-border);
      border-radius: 8px;
      background: var(--sp-subtle);
    }
    .sp-opt {
      padding: 5px 6px;
      border-radius: 6px;
      border: 1px solid transparent;
      background: #fff;
      color: var(--sp-text);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .sp-opt:hover { border-color: #cbd1dc; }
    .sp-opt.on {
      background: #fff3ed;
      border-color: #fc4c02;
      color: #d23c00;
    }
    .sp-swatches {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 5px;
    }
    .sp-swatch {
      width: 20px;
      height: 20px;
      border-radius: 999px;
      border: 2px solid rgba(0, 0, 0, 0.14);
      cursor: pointer;
      padding: 0;
    }
    .sp-swatch.on {
      outline: 2px solid #fc4c02;
      outline-offset: 2px;
    }
    .sp-color-inp {
      width: 24px;
      height: 22px;
      padding: 0;
      border: 1px solid var(--sp-border);
      border-radius: 5px;
      background: transparent;
      cursor: pointer;
    }
    .sp-mchips {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .sp-mchip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 999px;
      border: 1px solid var(--sp-border);
      background: #fff;
      font-size: 11.5px;
      color: var(--sp-muted);
      cursor: pointer;
    }
    .sp-mchip.on {
      background: #fff3ed;
      border-color: #fc4c02;
      color: #d23c00;
      font-weight: 600;
    }
    .sp-loading-box {
      padding: 20px;
      text-align: center;
      color: var(--sp-muted);
      font-size: 13px;
    }
  `;

  function escapeTxt(s) {
    return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }

  function escapeAttr(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildLogoSvg() {
    return `<svg viewBox="0 0 64 64" width="18" height="18" aria-hidden="true">
      <path d="M16 42 C22 26, 30 34, 34 22 C37 14, 44 16, 48 24" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
      <circle cx="16" cy="42" r="4" fill="#10b981" stroke="#fff" stroke-width="2"/>
      <circle cx="48" cy="24" r="4" fill="#fff"/>
    </svg>`;
  }

  // ---- 页面管理器（挂载左栏 + Shadow DOM 卡片）----
  let activeRouteKey = '';
  let activePayload = null;
  let activePayloadPromise = null;
  let widgetOpen = false;
  let widgetState = null;

  function findHeadingAnchor(routeInfo) {
    if (routeInfo.kind === 'activity') {
      const h = document.querySelector('section#heading');
      if (h) return h;
      const sum = document.querySelector('.activity-summary-container');
      if (sum) return sum.closest('section') || sum.closest('.row') || sum;
    }
    if (routeInfo.kind === 'route') {
      const cand = document.querySelector('main header, [data-testid="route-header"], .route-header, main section');
      if (cand) return cand;
      const h1 = document.querySelector('main h1, h1');
      if (h1) return h1.closest('div') || h1;
    }
    return null;
  }

  function ensureSidenavEntry(routeInfo) {
    const nav = document.querySelector('nav.sidenav ul#pagenav.pagenav, .sidenav ul.pagenav');
    if (!nav) return;
    if (document.getElementById(SIDENAV_ID)) return;

    const li = document.createElement('li');
    li.id = SIDENAV_ID;
    li.style.cssText = 'margin:6px 0;padding:0 8px;';

    const wrap = document.createElement('div');
    wrap.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:6px',
      'padding:7px 10px',
      'border-radius:8px',
      'background:linear-gradient(100deg, #ff8f32 0%, #fc5200 100%)',
      'color:#ffffff',
      'font-size:13px',
      'font-weight:700',
      'box-shadow:0 3px 10px -6px rgba(200,55,0,0.65)',
    ].join(';');

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.style.cssText = 'flex:1;min-width:0;display:flex;align-items:center;gap:6px;background:transparent;border:none;color:#fff;font:inherit;cursor:pointer;padding:0;text-align:left;';
    mainBtn.innerHTML = buildLogoSvg() + '<span>SportSticker</span>';
    mainBtn.addEventListener('click', () => {
      if (routeInfo.kind === 'activity-sub') {
        location.assign(`/activities/${encodeURIComponent(routeInfo.id)}/overview#sportsticker`);
        return;
      }
      const host = document.getElementById(HOST_ID);
      if (host) host.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (widgetState && !widgetOpen) widgetState.setOpen(true);
    });

    const studioBtn = document.createElement('button');
    studioBtn.type = 'button';
    studioBtn.title = '在独立工作台打开地图裁切与完整编辑';
    studioBtn.textContent = '↗';
    studioBtn.style.cssText = 'flex:none;width:24px;height:24px;border-radius:6px;border:1px solid rgba(255,255,255,0.35);background:rgba(0,0,0,0.14);color:#fff;font-size:12px;font-weight:700;cursor:pointer;line-height:1;';
    studioBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openFullStudio();
    });

    wrap.append(mainBtn, studioBtn);
    li.appendChild(wrap);
    nav.appendChild(li);
  }

  async function ensurePayloadLoaded(routeInfo) {
    if (activePayload) return activePayload;
    if (activePayloadPromise) return activePayloadPromise;
    activePayloadPromise = (async () => {
      if (routeInfo.kind === 'route') {
        activePayload = await fetchRoutePayload(routeInfo.id, document);
      } else {
        activePayload = await fetchActivityPayload(routeInfo.id, document);
      }
      return activePayload;
    })();
    try {
      return await activePayloadPromise;
    } finally {
      activePayloadPromise = null;
    }
  }

  async function openFullStudio(selectedPhotoUrl = '') {
    try {
      const routeInfo = parseRouteFromPathname(location.pathname);
      if (!routeInfo) return;
      const payload = await ensurePayloadLoaded(routeInfo);
      const initialConfig = widgetState ? widgetState.getConfigSnapshot() : {};
      await sendBg({
        type: 'SP_OPEN_STUDIO',
        payload: {
          ...payload,
          initialConfig,
          selectedPhotoUrl: selectedPhotoUrl || (widgetState ? widgetState.getSelectedPhotoUrl() : ''),
          sourceUrl: location.href,
        },
      });
    } catch (err) {
      if (widgetState) widgetState.setStatus('打开工作台失败：' + (err?.message || err), true);
    }
  }

  async function mountShadowWidget(routeInfo) {
    if (routeInfo.kind === 'activity-sub') return;
    if (document.getElementById(HOST_ID)) return;
    const anchor = findHeadingAnchor(routeInfo);
    if (!anchor) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    anchor.insertAdjacentElement('afterend', host);

    const shadow = host.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = SHADOW_CSS;
    shadow.appendChild(styleEl);

    const root = document.createElement('div');
    shadow.appendChild(root);

    const prefs = await loadSavedPrefs();
    const state = {
      cfg: {
        ...prefs,
        aspect: 'auto',
        photoAspect: 'orig',
        speedMode: 'auto',
        locationStyle: 'regionCity',
        showCps: true,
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
      },
      previewBg: 'checker',
      track: null,
      stats: null,
      photos: [],
      selectedPhotoUrl: '',
      photoBitmap: null,
      photoCache: new Map(), // url -> ImageBitmap
      tempOverride: null,
      startTimeText: '',
      locationName: '',
      locationRegion: '',
      geoData: null,
      sourceKind: '',
      wattsEstimated: false,
      loading: true,
      errorMsg: '',
      statusMsg: '',
      statusErr: false,
    };

    function buildChips(payload) {
      if (!payload) return ['准备读取数据…'];
      const chips = [];
      try {
        const tk = state.track || Sticker.parseDbActivity(payload);
        const st = state.stats || Sticker.computeStats(tk, 0, Math.max(0, tk.pts.length - 1));
        if (st.distanceKm > 0) chips.push(`${st.distanceKm.toFixed(2)} km`);
        if (st.elevGain != null && st.elevGain > 0) chips.push(`↑${st.elevGain}m`);
        if (st.avgPower != null) chips.push(state.wattsEstimated ? `估算 ${st.avgPower}W` : `功率 ${st.avgPower}W`);
        if (st.avgHr != null) chips.push(`心率 ${st.avgHr}`);
        else if (routeInfo.kind === 'activity') chips.push('未含心率');
        if (st.avgTempC != null) chips.push(`${Math.round(st.avgTempC)}°C`);
        if (Array.isArray(payload.photos) && payload.photos.length) chips.push(`${payload.photos.length} 张配图`);
        if (state.sourceKind === 'route' || state.sourceKind === 'route-gpx') chips.push('路线数据');
        else if (state.sourceKind === 'gpx') chips.push('GPX 兜底');
      } catch {
        chips.push('点击生成贴纸');
      }
      return chips.length ? chips : ['点击生成贴纸'];
    }

    function applyPayloadToState(payload) {
      state.loading = false;
      state.errorMsg = '';
      state.sourceKind = payload.meta?.sourceKind || '';
      state.wattsEstimated = !!payload.meta?.wattsEstimated;
      state.photos = Array.isArray(payload.photos) ? payload.photos : [];
      state.tempOverride = payload.extras?.tempOverride ?? null;
      state.startTimeText = payload.extras?.startTimeText || '';
      state.locationName = payload.extras?.locationName || '';
      state.locationRegion = payload.extras?.locationRegion || '';
      if (payload.meta?.unit === 'imperial' || payload.meta?.unit === 'metric') {
        state.cfg.unit = payload.meta.unit;
      }
      state.track = Sticker.parseDbActivity(payload);
      state.cfg.title = state.track.title || '';
      if (!state.track.hasGps && state.cfg.preset === 'climb') state.cfg.preset = 'classic';
      recomputeStats();
    }

    function recomputeStats() {
      if (!state.track) return;
      const last = Math.max(0, state.track.pts.length - 1);
      state.stats = Sticker.computeStats(state.track, 0, last, {
        tempOverride: state.tempOverride,
      });
    }

    function renderStickerOffscreen() {
      if (!state.track || !state.stats) return null;
      const off = document.createElement('canvas');
      Sticker.renderCanvas(off, state.track, state.stats, {
        ...state.cfg,
        tempC: state.tempOverride != null ? state.tempOverride : state.stats.avgTempC,
        startTimeText: state.startTimeText,
        locationName: state.locationName,
        locationRegion: state.locationRegion,
        lang: 'zh',
      });
      return off;
    }

    function drawStageCanvas() {
      const canvas = root.querySelector('.sp-canvas');
      if (!canvas || !state.track || !state.stats) return;
      if (state.previewBg === 'photo' && state.photoBitmap) {
        const bm = state.photoBitmap;
        const spec = Sticker.calcPhotoOutputSpec(bm.width, bm.height, state.cfg.photoAspect, { maxPixels: 12000000, maxSide: 4096 });
        canvas.width = spec.outW;
        canvas.height = spec.outH;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, spec.outW, spec.outH);
        ctx.drawImage(bm, spec.srcX, spec.srcY, spec.srcW, spec.srcH, 0, 0, spec.outW, spec.outH);
        const off = renderStickerOffscreen();
        if (off) {
          const dim = Sticker.layoutDimensions(state.cfg);
          const box = Sticker.calcPhotoStickerBox(spec.outW, spec.outH, dim.baseW, dim.baseH, state.cfg);
          ctx.drawImage(off, box.x, box.y, box.w, box.h);
          off.width = 0;
          off.height = 0;
        }
        return;
      }
      Sticker.renderCanvas(canvas, state.track, state.stats, {
        ...state.cfg,
        tempC: state.tempOverride != null ? state.tempOverride : state.stats.avgTempC,
        startTimeText: state.startTimeText,
        locationName: state.locationName,
        locationRegion: state.locationRegion,
        lang: 'zh',
      });
    }

    function setStatus(msg, isErr = false) {
      state.statusMsg = msg;
      state.statusErr = isErr;
      const el = root.querySelector('.sp-status');
      if (el) {
        el.textContent = msg;
        el.classList.toggle('err', isErr);
      }
    }

    async function selectRemotePhoto(url) {
      if (!url) return;
      state.selectedPhotoUrl = url;
      setStatus('正在加载高清配图…');
      try {
        if (state.photoCache.has(url)) {
          state.photoBitmap = state.photoCache.get(url);
        } else {
          const resp = await sendBg({ type: 'SP_FETCH_IMAGE', url });
          if (!resp || !resp.ok || !resp.dataUrl) throw new Error(resp?.error || '图片拉取失败');
          const blob = await (await fetch(resp.dataUrl)).blob();
          const bm = await createImageBitmap(blob);
          state.photoCache.set(url, bm);
          state.photoBitmap = bm;
        }
        state.previewBg = 'photo';
        renderShell();
        setStatus('可直接在照片上拖拽或滚轮缩放贴纸位置');
      } catch (err) {
        setStatus(String(err?.message || err), true);
      }
    }

    async function resolveLocationByGeo() {
      if (!state.track || !state.track.hasGps) return;
      const pt = state.track.pts.find(p => p.lat != null && p.lon != null);
      if (!pt) return;
      setStatus('正在识别地点…');
      try {
        const resp = await sendBg({ type: 'SP_REVERSE_GEOCODE', lat: pt.lat, lon: pt.lon, lang: 'zh' });
        const geo = resp?.ok ? resp.geo : null;
        if (!geo || !geo.place) {
          setStatus('坐标未识别到地名，请手动输入', true);
          return;
        }
        state.geoData = geo;
        if (state.cfg.locationStyle === 'cityStreet') {
          state.locationName = geo.street || geo.district || geo.streetOrDistrict || geo.city || geo.place;
          state.locationRegion = geo.city || geo.province || geo.country || '';
        } else {
          state.locationName = geo.city || geo.place || geo.district || '';
          state.locationRegion = geo.area || geo.region || geo.country || '';
        }
        renderShell();
        setStatus(`已识别：${state.locationName}${state.locationRegion ? ' · ' + state.locationRegion : ''}`);
      } catch (err) {
        setStatus('识别失败：' + (err?.message || err), true);
      }
    }

    async function exportCanvas(composed) {
      if (!state.track || !state.stats) return;
      let canvas;
      let fileName;
      let mime = 'image/png';
      let quality;
      const base = (state.cfg.title || state.track.title || 'strava-sticker').replace(/[\\/:*?"<>|]/g, '_').trim() || 'strava-sticker';
      if (composed && state.previewBg === 'photo' && state.photoBitmap) {
        drawStageCanvas();
        canvas = root.querySelector('.sp-canvas');
        fileName = `${base}-composed.jpg`;
        mime = 'image/jpeg';
        quality = 0.95;
      } else {
        canvas = renderStickerOffscreen();
        fileName = `${base}-sticker.png`;
      }
      if (!canvas) return;
      canvas.toBlob((blob) => {
        if (!composed && canvas) { canvas.width = 0; canvas.height = 0; }
        if (!blob) { setStatus('导出编码失败', true); return; }
        const a = document.createElement('a');
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setStatus(composed ? '已下载合成照片' : '已下载透明 PNG 贴纸');
      }, mime, quality);
    }

    async function copyCanvas(composed) {
      if (!state.track || !state.stats) return;
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        setStatus('当前浏览器环境不支持图片剪贴板写入，请使用下载', true);
        return;
      }
      try {
        const p = Promise.resolve().then(() => new Promise((resolve, reject) => {
          let target;
          if (composed && state.previewBg === 'photo' && state.photoBitmap) {
            drawStageCanvas();
            target = root.querySelector('.sp-canvas');
          } else {
            target = renderStickerOffscreen();
          }
          if (!target) { reject(new Error('无画布可复制')); return; }
          target.toBlob(b => {
            if (!composed && target) { target.width = 0; target.height = 0; }
            if (b) resolve(b);
            else reject(new Error('编码失败'));
          }, 'image/png');
        }));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
        setStatus(composed ? '合成照片已复制到剪贴板' : '透明 PNG 已复制到剪贴板');
      } catch (err) {
        setStatus('复制失败：' + (err?.message || err), true);
      }
    }

    function bindDragOnStage(stageEl) {
      if (!stageEl || stageEl._spDragBound) return;
      stageEl._spDragBound = true;
      let drag = null;
      stageEl.addEventListener('pointerdown', (e) => {
        if (state.previewBg !== 'photo' || !state.photoBitmap || e.button !== 0) return;
        const rect = stageEl.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, bx: state.cfg.stickerX, by: state.cfg.stickerY, w: rect.width, h: rect.height };
        try { stageEl.setPointerCapture(e.pointerId); } catch {}
      });
      stageEl.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = ((e.clientX - drag.x0) / drag.w) * 100;
        const dy = ((e.clientY - drag.y0) / drag.h) * 100;
        state.cfg.stickerX = Math.max(-55, Math.min(55, Math.round((drag.bx + dx) * 10) / 10));
        state.cfg.stickerY = Math.max(-55, Math.min(55, Math.round((drag.by + dy) * 10) / 10));
        drawStageCanvas();
      });
      const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
      stageEl.addEventListener('pointerup', end);
      stageEl.addEventListener('pointercancel', end);
      stageEl.addEventListener('wheel', (e) => {
        if (state.previewBg !== 'photo' || !state.photoBitmap) return;
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.05 : -0.05;
        state.cfg.stickerScale = Math.max(0.15, Math.min(1.6, Math.round((state.cfg.stickerScale + step) * 100) / 100));
        drawStageCanvas();
      }, { passive: false });
    }

    function renderShell() {
      const chips = buildChips(activePayload);
      const hasPhotoMode = state.previewBg === 'photo' && !!state.photoBitmap;
      const chipHtml = chips.map(c => `<span class="sp-chip">${escapeTxt(c)}</span>`).join('');

      let cardHtml = '';
      if (widgetOpen) {
        if (state.loading) {
          cardHtml = `<div class="sp-card"><div class="sp-loading-box">正在从 Strava 同步轨迹与传感器数据…</div></div>`;
        } else if (state.errorMsg) {
          cardHtml = `<div class="sp-card"><div class="sp-loading-box" style="color:#dc2626">${escapeTxt(state.errorMsg)}</div></div>`;
        } else {
          const presetsHtml = Sticker.PRESETS.map(p =>
            `<button type="button" class="sp-opt${state.cfg.preset === p.id ? ' on' : ''}" data-sp-preset="${p.id}" title="${escapeTxt(p.zh)}">${escapeTxt(p.zh)}</button>`
          ).join('');
          const fontsHtml = Sticker.FONTS.map(f =>
            `<button type="button" class="sp-pill${state.cfg.font === f.id ? ' on' : ''}" data-sp-font="${f.id}">${escapeTxt(f.zh)}</button>`
          ).join('');
          const colorsHtml = Sticker.COLORS.map(c =>
            `<button type="button" class="sp-swatch${state.cfg.routeColor === c.id ? ' on' : ''}" data-sp-color="${c.id}" title="${escapeTxt(c.zh)}" style="background:${c.hex}"></button>`
          ).join('');
          const brandsHtml = Sticker.BRAND_STYLES.map(b =>
            `<button type="button" class="sp-pill${state.cfg.brandStyle === b.id ? ' on' : ''}" data-sp-brand="${b.id}">${escapeTxt(b.zh)}</button>`
          ).join('');
          const photosHtml = state.photos.length
            ? `<div class="sp-photos">
                <span class="sp-note" style="flex:none;font-weight:600">活动配图试贴：</span>
                ${state.photos.map((p, idx) => `<button type="button" class="sp-photo-thumb${state.selectedPhotoUrl === p.url && hasPhotoMode ? ' on' : ''}" data-sp-photo="${escapeAttr(p.url)}" title="第 ${idx + 1} 张配图"><img src="${escapeAttr(p.thumbUrl)}" alt="" loading="lazy"></button>`).join('')}
              </div>`
            : '';

          const isFoot = state.track.sport === 'running' || state.track.sport === 'walking' || state.track.sport === 'hiking';
          const speedKey = isFoot ? 'pace' : 'speed';
          const metricKeys = ['distance', speedKey, 'time', 'elevGain', 'avgPower', 'avgHr', 'avgCadence', 'avgGrade', 'maxEle', 'calories', 'avgTemp'];
          const metricsHtml = metricKeys.map(k => {
            const val = Sticker.formatMetric(k, state.stats, { unit: state.cfg.unit, lang: 'zh', sport: state.track.sport });
            if (!val) return '';
            const activeKey = k === speedKey && state.cfg.metrics.includes('speedOrPace') ? 'speedOrPace' : k;
            const on = state.cfg.metrics.includes(activeKey) || state.cfg.metrics.includes(k);
            return `<button type="button" class="sp-mchip${on ? ' on' : ''}" data-sp-metric="${k}">${escapeTxt(val.label)} ${escapeTxt(val.text)}</button>`;
          }).filter(Boolean).join('');

          const extraHtml = (() => {
            if (state.cfg.preset === 'tempPill') {
              return `<div class="sp-row">
                <span class="sp-lbl">温度°C</span>
                <input type="number" class="sp-inp" id="spTempInp" step="0.5" value="${state.tempOverride != null ? escapeAttr(String(state.tempOverride)) : (state.stats?.avgTempC != null ? escapeAttr(String(Math.round(state.stats.avgTempC))) : '')}" placeholder="如 3">
              </div>`;
            }
            if (state.cfg.preset === 'timePill') {
              return `<div class="sp-row">
                <span class="sp-lbl">开始时间</span>
                <input type="text" class="sp-inp" id="spTimeInp" maxlength="10" value="${escapeAttr(state.startTimeText)}" placeholder="如 08:15">
              </div>`;
            }
            if (state.cfg.preset === 'locationStamp') {
              return `<div class="sp-row">
                <span class="sp-lbl">地点</span>
                <input type="text" class="sp-inp" id="spLocNameInp" value="${escapeAttr(state.locationName)}" placeholder="地点（如 南华镇）">
                <input type="text" class="sp-inp" id="spLocRegionInp" value="${escapeAttr(state.locationRegion)}" placeholder="地区（如 四川省）">
                ${state.track?.hasGps ? '<button type="button" class="sp-btn" data-sp-act="resolveGeo">自动定位</button>' : ''}
              </div>`;
            }
            return '';
          })();

          cardHtml = `<div class="sp-card">
            <div class="sp-grid">
              <div class="sp-preview-pane">
                <div class="sp-toolbar">
                  <button type="button" class="sp-pill${state.previewBg === 'checker' ? ' on' : ''}" data-sp-bg="checker">透明格</button>
                  <button type="button" class="sp-pill${state.previewBg === 'dark' ? ' on' : ''}" data-sp-bg="dark">深色</button>
                  <button type="button" class="sp-pill${state.previewBg === 'light' ? ' on' : ''}" data-sp-bg="light">浅色</button>
                  <button type="button" class="sp-pill${hasPhotoMode ? ' on' : ''}" data-sp-act="pickLocalPhoto">本地照片试贴</button>
                  <input type="file" id="spLocalPhotoInp" accept="image/*" hidden>
                </div>
                ${photosHtml}
                <div class="sp-stage" data-bg="${hasPhotoMode ? 'photo' : state.previewBg}">
                  <canvas class="sp-canvas"></canvas>
                </div>
                <div class="sp-actions">
                  <div class="sp-toolbar">
                    <button type="button" class="sp-pill${state.cfg.scale === 1 ? ' on' : ''}" data-sp-scale="1">1x</button>
                    <button type="button" class="sp-pill${state.cfg.scale === 2 ? ' on' : ''}" data-sp-scale="2">2x</button>
                    <button type="button" class="sp-pill${state.cfg.scale === 3 ? ' on' : ''}" data-sp-scale="3">3x</button>
                  </div>
                  <div class="sp-toolbar">
                    ${hasPhotoMode ? '<button type="button" class="sp-btn primary" data-sp-act="exportPhoto">下载合成图</button>' : ''}
                    ${hasPhotoMode ? '<button type="button" class="sp-btn" data-sp-act="copyPhoto">复制合成图</button>' : ''}
                    <button type="button" class="sp-btn${hasPhotoMode ? '' : ' primary'}" data-sp-act="exportPng">下载透明 PNG</button>
                    <button type="button" class="sp-btn" data-sp-act="copyPng">复制 PNG</button>
                  </div>
                </div>
                <div class="sp-status${state.statusErr ? ' err' : ''}">${escapeTxt(state.statusMsg)}</div>
              </div>

              <div class="sp-ctrl-pane">
                <div class="sp-row">
                  <span class="sp-lbl">标题</span>
                  <input type="text" class="sp-inp" id="spTitleInp" value="${escapeAttr(state.cfg.title)}" placeholder="活动/赛段标题（可留空）">
                </div>
                <div class="sp-row" style="align-items:flex-start">
                  <span class="sp-lbl" style="padding-top:6px">版式</span>
                  <div style="flex:1;min-width:0"><div class="sp-preset-grid">${presetsHtml}</div></div>
                </div>
                <div class="sp-row">
                  <span class="sp-lbl">轨迹色</span>
                  <div class="sp-swatches">
                    ${colorsHtml}
                    <input type="color" class="sp-color-inp" id="spCustomColorInp" value="${/^#[0-9a-fA-F]{6}$/.test(state.cfg.routeColor) ? state.cfg.routeColor : '#fc4c02'}" title="自定义颜色">
                  </div>
                </div>
                <div class="sp-row">
                  <span class="sp-lbl">文字风</span>
                  <button type="button" class="sp-pill${state.cfg.textTheme === 'light' ? ' on' : ''}" data-sp-theme="light">纯白投影</button>
                  <button type="button" class="sp-pill${state.cfg.textTheme === 'dark' ? ' on' : ''}" data-sp-theme="dark">深黑浅晕</button>
                  <button type="button" class="sp-pill${state.cfg.textTheme === 'glass' ? ' on' : ''}" data-sp-theme="glass">微磨砂卡</button>
                  <span class="sp-lbl" style="width:auto;margin-left:6px">线宽</span>
                  <button type="button" class="sp-pill${state.cfg.lineWidth === 4 ? ' on' : ''}" data-sp-lw="4">细</button>
                  <button type="button" class="sp-pill${state.cfg.lineWidth === 7 ? ' on' : ''}" data-sp-lw="7">中</button>
                  <button type="button" class="sp-pill${state.cfg.lineWidth === 11 ? ' on' : ''}" data-sp-lw="11">粗</button>
                </div>
                <div class="sp-row">
                  <span class="sp-lbl">品牌标</span>
                  ${brandsHtml}
                </div>
                <div class="sp-row" style="align-items:flex-start">
                  <span class="sp-lbl" style="padding-top:4px">字体</span>
                  <div style="flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:4px;max-height:84px;overflow-y:auto">${fontsHtml}</div>
                </div>
                <div class="sp-row">
                  <span class="sp-lbl">显示</span>
                  <button type="button" class="sp-pill${state.cfg.unit === 'metric' ? ' on' : ''}" data-sp-unit="metric">公制 km</button>
                  <button type="button" class="sp-pill${state.cfg.unit === 'imperial' ? ' on' : ''}" data-sp-unit="imperial">英制 mi</button>
                  <button type="button" class="sp-pill${state.cfg.showRoute ? ' on' : ''}" data-sp-flag="showRoute">轨迹</button>
                  <button type="button" class="sp-pill${state.cfg.showStart ? ' on' : ''}" data-sp-flag="showStart">起点</button>
                  <button type="button" class="sp-pill${state.cfg.showEnd ? ' on' : ''}" data-sp-flag="showEnd">终点</button>
                  <button type="button" class="sp-pill${state.cfg.showDate ? ' on' : ''}" data-sp-flag="showDate">时间</button>
                </div>
                ${extraHtml}
                <div class="sp-row" style="align-items:flex-start">
                  <span class="sp-lbl" style="padding-top:4px">指标</span>
                  <div style="flex:1;min-width:0" class="sp-mchips">${metricsHtml}</div>
                </div>
              </div>
            </div>
          </div>`;
        }
      }

      root.innerHTML = `
        <div class="sp-bar${widgetOpen ? ' open' : ''}" role="button" tabindex="0">
          <span class="sp-bar-brand">
            <span class="sp-bar-logo">${buildLogoSvg()}</span>
            <span>SportSticker</span>
          </span>
          <span class="sp-chips">${chipHtml}</span>
          <span class="sp-bar-actions">
            <button type="button" class="sp-bar-studio" data-sp-act="openStudio">地图裁切 / 完整工作室 ↗</button>
            <button type="button" class="sp-bar-toggle" data-sp-act="toggle">${widgetOpen ? '收起 ×' : '生成贴纸 ⌄'}</button>
          </span>
        </div>
        ${cardHtml}
      `;

      bindShadowEvents();
      if (widgetOpen && !state.loading && !state.errorMsg) {
        drawStageCanvas();
        bindDragOnStage(root.querySelector('.sp-stage'));
      }
    }

    function bindShadowEvents() {
      const bar = root.querySelector('.sp-bar');
      if (bar) {
        bar.addEventListener('click', (e) => {
          if (e.target.closest('[data-sp-act="openStudio"]')) {
            e.stopPropagation();
            openFullStudio();
            return;
          }
          setOpen(!widgetOpen);
        });
        bar.addEventListener('keydown', (e) => {
          if (e.target === bar && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setOpen(!widgetOpen);
          }
        });
      }

      const titleInp = root.querySelector('#spTitleInp');
      if (titleInp) {
        titleInp.addEventListener('input', () => {
          state.cfg.title = titleInp.value;
          drawStageCanvas();
        });
      }

      const tempInp = root.querySelector('#spTempInp');
      if (tempInp) {
        tempInp.addEventListener('input', () => {
          const s = tempInp.value.trim();
          state.tempOverride = s === '' ? null : Number(s);
          recomputeStats();
          drawStageCanvas();
        });
      }

      const timeInp = root.querySelector('#spTimeInp');
      if (timeInp) {
        timeInp.addEventListener('input', () => {
          state.startTimeText = timeInp.value.trim();
          drawStageCanvas();
        });
      }

      const lnInp = root.querySelector('#spLocNameInp');
      if (lnInp) {
        lnInp.addEventListener('input', () => {
          state.locationName = lnInp.value;
          drawStageCanvas();
        });
      }

      const lrInp = root.querySelector('#spLocRegionInp');
      if (lrInp) {
        lrInp.addEventListener('input', () => {
          state.locationRegion = lrInp.value;
          drawStageCanvas();
        });
      }

      const colorInp = root.querySelector('#spCustomColorInp');
      if (colorInp) {
        colorInp.addEventListener('input', () => {
          state.cfg.routeColor = colorInp.value;
          savePrefs(state.cfg);
          drawStageCanvas();
        });
      }

      const localPhotoInp = root.querySelector('#spLocalPhotoInp');
      if (localPhotoInp) {
        localPhotoInp.addEventListener('change', async () => {
          const f = localPhotoInp.files?.[0];
          if (!f) return;
          try {
            state.photoBitmap = await createImageBitmap(f);
            state.selectedPhotoUrl = '';
            state.previewBg = 'photo';
            renderShell();
            setStatus('已载入本地照片，可拖拽贴纸位置');
          } catch (err) {
            setStatus('图片解析失败：' + (err?.message || err), true);
          }
          localPhotoInp.value = '';
        });
      }
    }

    if (!root._spDelegated) {
      root._spDelegated = true;
      root.addEventListener('click', (e) => {
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;

        const presetBtn = target.closest('[data-sp-preset]');
        if (presetBtn) {
          state.cfg.preset = presetBtn.dataset.spPreset;
          savePrefs(state.cfg);
          if (state.cfg.preset === 'locationStamp' && !state.locationName && state.track?.hasGps) {
            resolveLocationByGeo();
          }
          renderShell();
          return;
        }

        const fontBtn = target.closest('[data-sp-font]');
        if (fontBtn) {
          state.cfg.font = fontBtn.dataset.spFont;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const colorBtn = target.closest('[data-sp-color]');
        if (colorBtn) {
          state.cfg.routeColor = colorBtn.dataset.spColor;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const brandBtn = target.closest('[data-sp-brand]');
        if (brandBtn) {
          state.cfg.brandStyle = brandBtn.dataset.spBrand;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const themeBtn = target.closest('[data-sp-theme]');
        if (themeBtn) {
          state.cfg.textTheme = themeBtn.dataset.spTheme;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const lwBtn = target.closest('[data-sp-lw]');
        if (lwBtn) {
          state.cfg.lineWidth = Number(lwBtn.dataset.spLw) || 7;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const unitBtn = target.closest('[data-sp-unit]');
        if (unitBtn) {
          state.cfg.unit = unitBtn.dataset.spUnit === 'imperial' ? 'imperial' : 'metric';
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const flagBtn = target.closest('[data-sp-flag]');
        if (flagBtn) {
          const k = flagBtn.dataset.spFlag;
          state.cfg[k] = !state.cfg[k];
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const metricBtn = target.closest('[data-sp-metric]');
        if (metricBtn) {
          const k = metricBtn.dataset.spMetric;
          const isFoot = state.track?.sport === 'running' || state.track?.sport === 'walking' || state.track?.sport === 'hiking';
          const speedKey = isFoot ? 'pace' : 'speed';
          const has = state.cfg.metrics.includes(k) || (k === speedKey && state.cfg.metrics.includes('speedOrPace'));
          const clean = state.cfg.metrics.filter(x => x !== k && !(x === 'speedOrPace' && (k === 'speed' || k === 'pace')));
          if (!has) clean.push(k);
          state.cfg.metrics = clean;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const bgBtn = target.closest('[data-sp-bg]');
        if (bgBtn) {
          state.previewBg = bgBtn.dataset.spBg;
          renderShell();
          return;
        }

        const scaleBtn = target.closest('[data-sp-scale]');
        if (scaleBtn) {
          state.cfg.scale = Number(scaleBtn.dataset.spScale) || 2;
          savePrefs(state.cfg);
          renderShell();
          return;
        }

        const photoBtn = target.closest('[data-sp-photo]');
        if (photoBtn) {
          selectRemotePhoto(photoBtn.dataset.spPhoto);
          return;
        }

        const actBtn = target.closest('[data-sp-act]');
        if (!actBtn) return;
        const act = actBtn.dataset.spAct;
        if (act === 'pickLocalPhoto') root.querySelector('#spLocalPhotoInp')?.click();
        else if (act === 'resolveGeo') resolveLocationByGeo();
        else if (act === 'exportPng') exportCanvas(false);
        else if (act === 'copyPng') copyCanvas(false);
        else if (act === 'exportPhoto') exportCanvas(true);
        else if (act === 'copyPhoto') copyCanvas(true);
      });
    }

    async function setOpen(open) {
      widgetOpen = !!open;
      renderShell();
      if (widgetOpen && !activePayload) {
        state.loading = true;
        renderShell();
        try {
          const payload = await ensurePayloadLoaded(routeInfo);
          applyPayloadToState(payload);
        } catch (err) {
          state.loading = false;
          state.errorMsg = '读取活动数据失败：' + (err?.message || err);
        }
        renderShell();
      }
    }

    widgetState = {
      setOpen,
      setStatus,
      getSelectedPhotoUrl: () => (state.previewBg === 'photo' ? state.selectedPhotoUrl : ''),
      getConfigSnapshot: () => ({
        preset: state.cfg.preset,
        font: state.cfg.font,
        routeColor: state.cfg.routeColor,
        textTheme: state.cfg.textTheme,
        lineWidth: state.cfg.lineWidth,
        brandStyle: state.cfg.brandStyle,
        unit: state.cfg.unit,
      }),
    };

    renderShell();

    // 后台静默拉取 Streams，使折叠条立即显示传感器 Chips
    ensurePayloadLoaded(routeInfo)
      .then((payload) => {
        applyPayloadToState(payload);
        renderShell();
      })
      .catch(() => {
        state.loading = false;
      });

    if (location.hash === '#sportsticker') {
      setOpen(true);
    }
  }

  function refreshPage() {
    const routeInfo = parseRouteFromPathname(location.pathname);
    const key = routeInfo ? `${routeInfo.kind}:${routeInfo.id}` : '';
    if (key !== activeRouteKey) {
      activeRouteKey = key;
      activePayload = null;
      activePayloadPromise = null;
      widgetOpen = false;
      widgetState = null;
      document.getElementById(HOST_ID)?.remove();
      document.getElementById(SIDENAV_ID)?.remove();
    }
    if (!routeInfo) return;
    ensureSidenavEntry(routeInfo);
    mountShadowWidget(routeInfo);
  }

  // ---- 导出纯解析函数供 Node 自测 ----
  if (typeof globalThis !== 'undefined') {
    globalThis.__SP_STRAVA_CONTENT__ = {
      parseRouteFromPathname,
      decodeGooglePolyline,
      decodeDrewsElevation,
      interpolateRouteElevation,
      normalizeStravaStreams,
      detectMeasurementUnit,
      isOwnActivity,
      parseTemperatureFromText,
      splitLocationText,
      extractActivityDomMeta,
      routeObjectToPayload,
      gpxTrackToPayload,
    };
  }

  // ---- 启动与 SPA 监听 ----
  if (typeof document !== 'undefined' && typeof window !== 'undefined' && !globalThis.__SP_TEST_NO_BOOT__) {
    let timer = null;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        refreshPage();
      }, 120);
    };

    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
      window.navigation.addEventListener('navigatesuccess', schedule);
      window.navigation.addEventListener('currententrychange', schedule);
    }
    window.addEventListener('popstate', schedule);
    window.addEventListener('hashchange', schedule);

    if (typeof MutationObserver !== 'undefined' && document.body) {
      const mo = new MutationObserver(schedule);
      mo.observe(document.body, { childList: true, subtree: true });
    }

    refreshPage();
  }
})();
