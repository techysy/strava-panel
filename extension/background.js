/* ============================================================================
 * SportSticker Studio MV3 Service Worker
 * 1. 逆地理编码三源代理（Photon → Nominatim → BigDataCloud）
 * 2. 活动配图跨域抓取转 dataURL（防 Canvas taint）
 * 3. 通过 chrome.storage.session 传递活动数据并打开独立工作台 Extension Page
 * ==========================================================================*/

const GEO_CACHE_MAX = 200;
const geoCache = new Map();
const STUDIO_KEY_PREFIX = 'sp_studio_';
const STUDIO_MAX_ITEMS = 5;
const STUDIO_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export function cleanGeo(v) {
  return String(v == null ? '' : v).trim();
}

export function buildGeoOut(fields = {}) {
  const country = cleanGeo(fields.country);
  const rawProvince = cleanGeo(fields.province);
  const city = cleanGeo(fields.city || fields.place);
  const province = (rawProvince && rawProvince !== city) ? rawProvince : '';
  const district = cleanGeo(fields.district);
  const street = cleanGeo(fields.street);
  const place = cleanGeo(fields.place) || city || district || province || rawProvince;
  const region = cleanGeo(fields.region) || country || rawProvince || province;
  const area = (country && province)
    ? `${country} · ${province}`
    : (country || province || region);
  const streetOrDistrict = street
    || (district && district !== city ? district : '')
    || district
    || city
    || place;
  return {
    ok: !!place,
    place,
    region,
    country,
    province,
    city: city || place,
    district,
    street,
    area,
    streetOrDistrict,
  };
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const ac = new AbortController();
  setTimeout(() => ac.abort(), ms);
  return ac.signal;
}

export async function reverseGeocodeCoords(latNum, lonNum, langRaw = 'zh', fetchFn = globalThis.fetch) {
  const lat = Number(latNum);
  const lon = Number(lonNum);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error('无效经纬度');
  }
  const lang = langRaw === 'en' ? 'en' : 'zh-CN,zh';
  const key = `${lat.toFixed(4)},${lon.toFixed(4)},${lang}`;
  if (geoCache.has(key)) return geoCache.get(key);

  let geo = null;

  // 1) Photon
  try {
    const pLang = langRaw === 'en' ? '&lang=en' : '';
    const u0 = `https://photon.komoot.io/reverse?lon=${encodeURIComponent(lon.toFixed(5))}&lat=${encodeURIComponent(lat.toFixed(5))}&radius=35${pLang}`;
    const r0 = await fetchFn(u0, {
      headers: { Accept: 'application/json' },
      signal: timeoutSignal(4500),
    });
    if (r0.ok) {
      const j0 = await r0.json();
      const p = j0?.features?.[0]?.properties || {};
      const rawCity = cleanGeo(p.city);
      const rawState = cleanGeo(p.state);
      const muni = !!(rawState && /市$/.test(rawState) && /区$/.test(rawCity));
      const pType = cleanGeo(p.type);
      const pKey = cleanGeo(p.osm_key);
      const pName = cleanGeo(p.name);
      const city = (muni ? rawState : rawCity)
        || cleanGeo(p.county)
        || cleanGeo(p.district)
        || rawState
        || (['city', 'town', 'village'].includes(pType) ? pName : '');
      const subByType = ['district', 'locality', 'suburb', 'town', 'village', 'hamlet'].includes(pType) && pName !== city ? pName : '';
      const district = (muni ? rawCity : '')
        || cleanGeo(p.district)
        || cleanGeo(p.locality)
        || subByType
        || cleanGeo(p.county);
      const isRoad = pType === 'street' || pKey === 'highway' || pKey === 'route';
      const street = cleanGeo(p.street) || (isRoad ? pName : '');
      const place = city || district || rawState || pName;
      const region = cleanGeo(p.country) || rawState;
      if (place) {
        geo = buildGeoOut({
          country: cleanGeo(p.country),
          province: muni ? '' : rawState,
          city,
          district,
          street,
          place,
          region,
        });
      }
    }
  } catch {}

  // 2) Nominatim
  if (!geo) {
    try {
      const u1 = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(5))}&lon=${encodeURIComponent(lon.toFixed(5))}&zoom=16&accept-language=${encodeURIComponent(lang)}`;
      const r1 = await fetchFn(u1, {
        headers: { Accept: 'application/json' },
        signal: timeoutSignal(4000),
      });
      if (r1.ok) {
        const j = await r1.json();
        const a = j?.address || {};
        const rawCity = cleanGeo(a.city || a.municipality);
        const rawState = cleanGeo(a.state || a.province || a.region);
        const town = cleanGeo(a.town);
        const county = cleanGeo(a.county);
        const village = cleanGeo(a.village);
        const suburb = cleanGeo(a.suburb);
        const cityDistrict = cleanGeo(a.city_district);
        const stateDistrict = cleanGeo(a.state_district);
        const city = rawCity || town || county || stateDistrict || rawState || village || cleanGeo(j?.name);
        const district = suburb || cityDistrict || cleanGeo(a.district) || cleanGeo(a.quarter) || cleanGeo(a.neighbourhood)
          || (town && town !== city ? town : '')
          || (village && village !== city ? village : '')
          || (county && county !== city ? county : '');
        const street = cleanGeo(a.road || a.pedestrian || a.cycleway || a.path || a.footway || a.street || a.residential);
        const place = rawCity || town || county || village || suburb || cityDistrict || stateDistrict || rawState || cleanGeo(j?.name);
        const region = cleanGeo(a.country) || rawState;
        if (place) {
          geo = buildGeoOut({
            country: cleanGeo(a.country),
            province: rawState,
            city,
            district,
            street,
            place,
            region,
          });
        }
      }
    } catch {}
  }

  // 3) BigDataCloud
  if (!geo) {
    try {
      const bLang = langRaw === 'en' ? 'en' : 'zh';
      const u2 = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat.toFixed(5))}&longitude=${encodeURIComponent(lon.toFixed(5))}&localityLanguage=${bLang}`;
      const r2 = await fetchFn(u2, { signal: timeoutSignal(4000) });
      if (r2.ok) {
        const j2 = await r2.json();
        const country = cleanGeo(j2.countryName);
        const rawState = cleanGeo(j2.principalSubdivision);
        const bCity = cleanGeo(j2.city);
        const bLoc = cleanGeo(j2.locality);
        const city = bCity || bLoc || rawState;
        const admins = Array.isArray(j2.localityInfo?.administrative) ? j2.localityInfo.administrative : [];
        const subAdmin = admins
          .filter(it => it && Number(it.adminLevel) >= 6 && cleanGeo(it.name) && cleanGeo(it.name) !== city && cleanGeo(it.name) !== rawState && cleanGeo(it.name) !== country)
          .sort((a, b) => Number(b.adminLevel || 0) - Number(a.adminLevel || 0))[0];
        const district = (bLoc && bLoc !== city ? bLoc : '') || cleanGeo(subAdmin?.name);
        const place = bCity || bLoc || rawState;
        if (place) {
          geo = buildGeoOut({
            country,
            province: rawState,
            city,
            district,
            street: '',
            place,
            region: country || rawState,
          });
        }
      }
    } catch {}
  }

  const out = geo || buildGeoOut({});
  if (out.place) {
    if (geoCache.size >= GEO_CACHE_MAX) geoCache.delete(geoCache.keys().next().value);
    geoCache.set(key, out);
  }
  return out;
}

export function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function fetchImageAsDataUrl(rawUrl, fetchFn = globalThis.fetch) {
  let u;
  try {
    u = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('无效图片 URL');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('仅支持 HTTP(S) 图片地址');
  }
  const isStravaHost = /(^|\.)strava\.com$/i.test(u.hostname);
  const res = await fetchFn(u.toString(), {
    credentials: isStravaHost ? 'include' : 'omit',
    signal: timeoutSignal(15000),
  });
  if (!res.ok) {
    throw new Error(`图片拉取失败 (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  if (!buf.byteLength) throw new Error('图片内容为空');
  if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error('图片体积过大');
  const rawCt = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const mime = rawCt.startsWith('image/') ? rawCt : 'image/jpeg';
  const b64 = arrayBufferToBase64(buf);
  return {
    dataUrl: `data:${mime};base64,${b64}`,
    mime,
    bytes: buf.byteLength,
  };
}

async function pruneSessionPayloads() {
  if (!chrome?.storage?.session) return;
  try {
    const all = await chrome.storage.session.get(null);
    const now = Date.now();
    const entries = Object.entries(all || {})
      .filter(([k]) => k.startsWith(STUDIO_KEY_PREFIX))
      .map(([k, v]) => ({ k, t: Number(v?.createdAt || 0) }))
      .sort((a, b) => b.t - a.t);
    const toRemove = [];
    entries.forEach((entry, idx) => {
      if (idx >= STUDIO_MAX_ITEMS || (entry.t && now - entry.t > STUDIO_MAX_AGE_MS)) {
        toRemove.push(entry.k);
      }
    });
    if (toRemove.length) await chrome.storage.session.remove(toRemove);
  } catch {}
}

async function openStudioWithPayload(payload) {
  if (!chrome?.storage?.session || !chrome?.tabs?.create) {
    throw new Error('扩展存储或标签页接口不可用');
  }
  await pruneSessionPayloads();
  const sessionKey = `${STUDIO_KEY_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await chrome.storage.session.set({
    [sessionKey]: {
      createdAt: Date.now(),
      payload,
    },
  });
  const url = chrome.runtime.getURL(`studio/index.html?session=${encodeURIComponent(sessionKey)}`);
  const tab = await chrome.tabs.create({ url });
  return { ok: true, sessionKey, tabId: tab?.id ?? null };
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'SP_REVERSE_GEOCODE') {
      reverseGeocodeCoords(msg.lat, msg.lon, msg.lang)
        .then(geo => sendResponse({ ok: true, geo }))
        .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
      return true;
    }

    if (msg.type === 'SP_FETCH_IMAGE') {
      fetchImageAsDataUrl(msg.url)
        .then(res => sendResponse({ ok: true, ...res }))
        .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
      return true;
    }

    if (msg.type === 'SP_OPEN_STUDIO') {
      openStudioWithPayload(msg.payload)
        .then(res => sendResponse(res))
        .catch(err => sendResponse({ ok: false, error: String(err?.message || err) }));
      return true;
    }

    return false;
  });
}

if (typeof chrome !== 'undefined' && chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(() => {
    if (!chrome.tabs?.create) return;
    chrome.tabs.create({ url: chrome.runtime.getURL('studio/index.html') });
  });
}
