/* ============================================================================
 * Strava 浏览器贴纸扩展（MV3）自动化自测
 * 用法：node scripts/extension-selftest.mjs
 * ==========================================================================*/
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDir = path.join(rootDir, 'extension');

let pass = 0;
let fail = 0;
function ok(cond, msg, extra) {
  if (cond) {
    pass++;
    console.log('  PASS ' + msg);
  } else {
    fail++;
    console.log('  FAIL ' + msg + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : ''));
  }
}

function readUtf8(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

console.log('\n[1] Manifest / 文件完整性 / MV3 CSP 静态检查');
{
  const manifest = JSON.parse(readUtf8('extension/manifest.json'));
  const serverVer = readUtf8('server/VERSION').trim();
  ok(manifest.manifest_version === 3, 'manifest_version === 3');
  ok(manifest.version === serverVer, `扩展版本号与 server/VERSION 一致 (${manifest.version})`);
  ok(Array.isArray(manifest.permissions) && manifest.permissions.includes('storage'), '声明 storage 权限');
  const hp = manifest.host_permissions || [];
  ok(
    hp.some(x => x.includes('strava.com'))
    && hp.some(x => x.includes('photon.komoot.io'))
    && hp.some(x => x.includes('nominatim.openstreetmap.org'))
    && hp.some(x => x.includes('bigdatacloud.net'))
    && hp.some(x => x.includes('cloudfront.net')),
    'host_permissions 放行 strava.com、逆地理编码三源及图片 CDN',
  );

  const reqFiles = [
    'extension/background.js',
    'extension/content-strava.js',
    'extension/ext-bridge.js',
    'extension/icons/icon16.png',
    'extension/icons/icon32.png',
    'extension/icons/icon48.png',
    'extension/icons/icon128.png',
    'extension/shared/fit.js',
    'extension/shared/gpx.js',
    'extension/shared/sticker.js',
    'extension/studio/index.html',
    'extension/studio/sticker-web.js',
    'extension/studio/sticker-web.css',
    'extension/studio/static/sticker-ui.js',
    'extension/studio/static/trackmap.js',
    'extension/studio/static/leaflet.js',
  ];
  const missing = reqFiles.filter(f => !fs.existsSync(path.join(rootDir, f)));
  ok(!missing.length, `扩展必需文件全部就绪 (${reqFiles.length} 项)`, missing);

  const inlineEvRe = /\son(?:click|input|change|mousedown|mouseup|pointerdown|pointerup|keydown|keyup|submit|mouseover|mouseout|focus|blur|load|error)\s*=/i;
  for (const f of ['sticker-web/index.html', 'extension/studio/index.html', 'www/sticker-ui.js', 'extension/content-strava.js']) {
    const src = readUtf8(f);
    ok(!inlineEvRe.test(src), `${f} 无内联事件属性 (MV3 CSP 安全)`);
  }

  const studioHtml = readUtf8('extension/studio/index.html');
  ok(!/<script(?![^>]*\bsrc=)/i.test(studioHtml), 'extension/studio/index.html 无内联 <script>');
  ok(studioHtml.includes('<script src="../ext-bridge.js"></script>'), 'extension/studio/index.html 已注入 ext-bridge.js');

  const swHtml = readUtf8('sticker-web/index.html');
  const swJs = readUtf8('sticker-web/sticker-web.js');
  const swActs = [...new Set([...swHtml.matchAll(/data-sw-act="([^"]+)"/g)].map(m => m[1]))];
  const unboundActs = swActs.filter(a => !swJs.includes(`'${a}'`));
  ok(swActs.length > 0 && unboundActs.length === 0, `sticker-web 所有 data-sw-act (${swActs.length} 个) 均在 sticker-web.js 完成事件绑定`, unboundActs);

  const boundIds = [...swJs.matchAll(/on\('([^']+)'/g)].map(m => m[1]);
  const missingIds = [...new Set(boundIds)].filter(id => !swHtml.includes(`id="${id}"`));
  ok(boundIds.length > 0 && missingIds.length === 0, `sticker-web.js 绑定的输入元素 ID (${new Set(boundIds).size} 个) 在 index.html 均存在`, missingIds);

  for (const jsFile of ['extension/background.js', 'extension/content-strava.js', 'extension/ext-bridge.js', 'extension/studio/sticker-web.js', 'extension/studio/static/sticker-ui.js']) {
    execFileSync(process.execPath, ['--check', path.join(rootDir, jsFile)]);
  }
  ok(true, '扩展所有 JS 文件 node --check 语法通过');

  ok(
    readUtf8('extension/shared/sticker.js') === readUtf8('www/sticker.js')
    && readUtf8('extension/studio/static/sticker-ui.js') === readUtf8('www/sticker-ui.js'),
    'extension/shared 与 extension/studio/static 与 www/ 源码字节一致',
  );
}

console.log('\n[2] background.js 逆地理编码三源代理 / 图片代理 / Session 传递');
{
  const sessionStore = new Map();
  let createdTabUrl = '';
  globalThis.chrome = {
    runtime: {
      onMessage: { addListener: (fn) => { globalThis.__bgListener = fn; } },
      getURL: (p) => `chrome-extension://test-ext-id/${p}`,
    },
    action: { onClicked: { addListener: () => {} } },
    storage: {
      session: {
        get: async (k) => {
          if (k === null) return Object.fromEntries(sessionStore.entries());
          return { [k]: sessionStore.get(k) };
        },
        set: async (obj) => {
          for (const [k, v] of Object.entries(obj)) sessionStore.set(k, v);
        },
        remove: async (keys) => {
          for (const k of [].concat(keys)) sessionStore.delete(k);
        },
      },
    },
    tabs: {
      create: async ({ url }) => { createdTabUrl = url; return { id: 99 }; },
    },
  };

  const bg = await import('../extension/background.js');

  // Photon 直辖市归一化
  let photonCalls = 0;
  const g1 = await bg.reverseGeocodeCoords(39.98, 116.32, 'zh', async (url) => {
    photonCalls++;
    assert.ok(url.includes('photon.komoot.io'));
    return {
      ok: true,
      json: async () => ({
        features: [{ properties: { country: '中国', state: '北京市', city: '海淀区', street: '中关村大街' } }],
      }),
    };
  });
  ok(g1.ok && g1.city === '北京市' && g1.district === '海淀区' && g1.street === '中关村大街', 'Photon 逆地理编码与直辖市归一化正确', g1);

  // 同坐标走内存缓存
  await bg.reverseGeocodeCoords(39.98, 116.32, 'zh', async () => { photonCalls++; return { ok: false }; });
  ok(photonCalls === 1, '逆地理编码命中内存缓存不重复请求', photonCalls);

  // Photon 失败 -> Nominatim 兜底
  const g2 = await bg.reverseGeocodeCoords(30.66, 104.06, 'zh', async (url) => {
    if (url.includes('photon.komoot.io')) throw new Error('timeout');
    if (url.includes('nominatim.openstreetmap.org')) {
      return {
        ok: true,
        json: async () => ({
          address: { country: '中国', state: '四川省', city: '成都市', suburb: '锦江区', road: '春熙路' },
        }),
      };
    }
    return { ok: false };
  });
  ok(g2.ok && g2.city === '成都市' && g2.street === '春熙路' && g2.area === '中国 · 四川省', 'Photon 失败自动回退 Nominatim', g2);

  // Photon + Nominatim 失败 -> BigDataCloud 兜底
  const g3 = await bg.reverseGeocodeCoords(25.15, 102.07, 'zh', async (url) => {
    if (url.includes('bigdatacloud.net')) {
      return {
        ok: true,
        json: async () => ({
          countryName: '中国',
          principalSubdivision: '云南省',
          city: '禄丰市',
          locality: '南华镇',
        }),
      };
    }
    return { ok: false };
  });
  ok(g3.ok && g3.city === '禄丰市' && g3.district === '南华镇', 'Nominatim 失败自动回退 BigDataCloud', g3);

  // 图片转 dataUrl
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const imgRes = await bg.fetchImageAsDataUrl('https://dgtzuqphqg23d.cloudfront.net/pictures/demo.jpg', async () => ({
    ok: true,
    headers: { get: () => 'image/jpeg; charset=utf-8' },
    arrayBuffer: async () => pngBytes.buffer,
  }));
  ok(imgRes.mime === 'image/jpeg' && imgRes.dataUrl.startsWith('data:image/jpeg;base64,') && imgRes.bytes === 8, 'fetchImageAsDataUrl 转换正确', imgRes);

  // SP_OPEN_STUDIO 消息写入 storage.session 并打开 Extension Page
  const openResp = await new Promise((resolve) => {
    globalThis.__bgListener({ type: 'SP_OPEN_STUDIO', payload: { activity: { id: 42, name: 'Test Ride' }, streams: {} } }, {}, resolve);
  });
  ok(
    openResp.ok && openResp.sessionKey && createdTabUrl.includes('studio/index.html?session=' + openResp.sessionKey)
    && sessionStore.get(openResp.sessionKey)?.payload?.activity?.id === 42,
    'SP_OPEN_STUDIO 写入 chrome.storage.session 并创建 studio/index.html Tab',
    { openResp, createdTabUrl },
  );
  delete globalThis.chrome;
}

console.log('\n[3] content-strava.js Streams / GPX 兜底 / DOM 元数据 / 路线 __NEXT_DATA__ 解析');
{
  const GPX = new Function(readUtf8('extension/shared/gpx.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')();
  const Sticker = new Function('GPX', readUtf8('extension/shared/sticker.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')(GPX);
  globalThis.__SP_TEST_NO_BOOT__ = true;
  new Function('Sticker', readUtf8('extension/content-strava.js'))(Sticker);
  const C = globalThis.__SP_STRAVA_CONTENT__;

  ok(C.parseRouteFromPathname('/activities/123456')?.id === '123456', '识别活动页路径 /activities/:id');
  ok(C.parseRouteFromPathname('/activities/123456/overview')?.kind === 'activity', '识别活动页 /overview');
  ok(C.parseRouteFromPathname('/activities/123456/analysis')?.kind === 'activity-sub', '识别活动子页 /analysis');
  ok(C.parseRouteFromPathname('/routes/789012')?.kind === 'route', '识别路线页 /routes/:id');
  ok(C.parseRouteFromPathname('/athletes/123') === null, '非活动/路线页返回 null');

  const norm1 = C.normalizeStravaStreams({
    time: [0, 10, 20],
    latlng: [[30.1, 120.1], [30.101, 120.101], [30.102, 120.102]],
    watts_calc: [180, 200, 210],
  });
  ok(norm1.wattsEstimated === true && norm1.streams.watts.data[1] === 200, '无 watts 时自动使用 watts_calc 并标记估算功率');

  const norm2 = C.normalizeStravaStreams([
    { type: 'time', data: [0, 5] },
    { type: 'watts', data: [240, 260] },
    { type: 'watts_calc', data: [180, 190] },
  ]);
  ok(norm2.wattsEstimated === false && norm2.streams.watts.data[0] === 240, '存在真实 watts 时优先保留真实功率');

  ok(C.parseTemperatureFromText('3 °C') === 3 && C.parseTemperatureFromText('50 °F') === 10, '支持摄氏与华氏温度文本解析');
  const loc = C.splitLocationText('南华镇, 四川省');
  ok(loc.locationName === '南华镇' && loc.locationRegion === '四川省', '地点文本拆分为 locationName + locationRegion');

  // Mock DOM 提取活动元数据与照片
  const makeMockNode = (attrs = {}, text = '') => ({
    textContent: text,
    srcset: attrs.srcset || '',
    getAttribute: (k) => attrs[k] ?? null,
    closest: (sel) => (sel === 'a' && attrs['data-full-src']) ? { getAttribute: (k) => attrs[k] ?? null } : null,
    querySelector: () => null,
  });
  const mockDoc = {
    title: '261216 日常通勤，耐寒训练 | Ride | Strava',
    scripts: [
      { src: '', id: '', textContent: 'var _measurement_preference = "meters"; var x = {"activity_type":"Ride","start_date_local":"2026-12-16T08:15:00Z"};' },
    ],
    getElementById: () => null,
    querySelectorAll: (sel) => {
      if (sel === 'script:not([src])') return mockDoc.scripts;
      if (sel.includes('.weather-summary')) return [makeMockNode({}, '3 °C')];
      if (sel.includes('.inline-stats')) return [];
      if (sel.includes('.photo-slideshow')) {
        return [
          makeMockNode({ src: 'https://dgtzuqphqg23d.cloudfront.net/pictures/photo1-small.jpg', 'data-full-src': 'https://dgtzuqphqg23d.cloudfront.net/pictures/photo1-large.jpg' }),
          makeMockNode({ src: 'https://dgalywyr863hv.cloudfront.net/pictures/athletes/1/avatar.jpg' }),
          makeMockNode({ src: 'https://dgtzuqphqg23d.cloudfront.net/pictures/photo2.jpg' }),
        ];
      }
      return [];
    },
    querySelector: (sel) => {
      if (sel.includes('h1.activity-name')) return makeMockNode({}, '261216 日常通勤，耐寒训练');
      if (sel.includes('.location')) return makeMockNode({}, '南华镇, 四川省');
      if (sel.includes('/edit')) return makeMockNode({ href: '/activities/999/edit' });
      if (sel.includes('time')) return makeMockNode({ datetime: '2026-12-16T08:15:00Z' }, '8:15 AM');
      return null;
    },
  };
  const domMeta = C.extractActivityDomMeta(mockDoc, '999');
  ok(
    domMeta.title === '261216 日常通勤，耐寒训练'
    && domMeta.sportType === 'Ride'
    && domMeta.unit === 'metric'
    && domMeta.owner === true
    && domMeta.tempC === 3
    && domMeta.locationName === '南华镇'
    && domMeta.locationRegion === '四川省'
    && domMeta.photos.length === 2
    && domMeta.photos[0].url.includes('photo1-large.jpg'),
    'DOM 元数据提取标题/运动/温度/地点/照片（自动剔除头像）正确',
    domMeta,
  );

  // Google Polyline 解码（Google 官方示例编码 _p~iF~ps|U_ulLnnqC_mqNvxq`@ → (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)）
  const encPoly = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
  const decPts = C.decodeGooglePolyline(encPoly);
  ok(
    Array.isArray(decPts) && decPts.length === 3
    && Math.abs(decPts[0][0] - 38.5) < 1e-4 && Math.abs(decPts[0][1] - (-120.2)) < 1e-4
    && Math.abs(decPts[2][0] - 43.252) < 1e-4,
    'Google Polyline 解码正确',
    decPts,
  );

  // legs[].paths[] Google + DrewsBadIdea 高程编码路线解析
  // DrewsBadIdea (dist/10, ele/100): (0m, 100m) -> (1000m, 150m) => deltas: [0, 10000, 10000, 5000] => '?_pR_pRowH'
  const legRoutePayload = C.routeObjectToPayload({
    id: 778899,
    title: '分段路线编码测试',
    routeType: 'GravelRide',
    length: 1000,
    elevationGain: 50,
    legs: [{
      paths: [{
        length: 1000,
        polyline: { encoding: 'Google', data: encPoly },
        elevation: { encoding: 'DrewsBadIdea', data: '?_pR_pRowH' },
      }],
    }],
  });
  ok(
    legRoutePayload
    && legRoutePayload.streams.latlng.data.length === 3
    && Array.isArray(legRoutePayload.streams.altitude?.data)
    && Math.abs(legRoutePayload.streams.altitude.data[0] - 100) < 0.1
    && Math.abs(legRoutePayload.streams.altitude.data[2] - 150) < 0.1,
    '路线 legs[].paths[] Google + DrewsBadIdea 高程解码与插值正确',
    legRoutePayload?.streams?.altitude?.data,
  );

  // 路线对象 -> Payload -> Sticker.parseDbActivity
  const routePayload = C.routeObjectToPayload({
    id: 556677,
    title: '龙井爬坡路线',
    routeType: 'Ride',
    length: 4200,
    elevationGain: 280,
    polyline: [[30.23, 120.11], [30.24, 120.12], [30.25, 120.13]],
    distanceStream: [0, 1500, 3100],
    elevation: [[0, 50], [1500, 180], [3100, 330]],
    estimatedTime: { expectedTime: 900 },
  });
  const routeTrack = Sticker.parseDbActivity(routePayload);
  const routeStats = Sticker.computeStats(routeTrack, 0, routeTrack.pts.length - 1);
  ok(routeTrack.pts.length === 3 && Math.abs(routeStats.distanceKm - 4.2) < 0.05 && routeStats.elevGain === 280, '路线数据转 Sticker.parseDbActivity 与重算指标正确', { pts: routeTrack.pts.length, km: routeStats.distanceKm, gain: routeStats.elevGain });

  // GPX 兜底转换
  const gpxXml = `<?xml version="1.0"?><gpx version="1.1"><trk><name>GPX兜底测试</name><type>cycling</type><trkseg>
    <trkpt lat="30.00" lon="120.00"><ele>100</ele><time>2026-12-16T08:00:00Z</time></trkpt>
    <trkpt lat="30.01" lon="120.00"><ele>150</ele><time>2026-12-16T08:03:00Z</time></trkpt>
  </trkseg></trk></gpx>`;
  const gpxTrack = Sticker.parseGpxTrack(gpxXml, 'fb.gpx');
  const gpxPayload = C.gpxTrackToPayload(gpxTrack, { activityId: '888', title: 'GPX兜底测试', tempC: 5 });
  const parsedFromGpx = Sticker.parseDbActivity(gpxPayload);
  ok(parsedFromGpx.pts.length === 2 && parsedFromGpx.avgTemp === 5, 'GPX 兜底 Payload 经 Sticker.parseDbActivity 闭环正确');
}

console.log('\n[4] StickerUI.importActivityPayload + STICKER_GEO_RESOLVER 扩展桥接验证');
{
  const read = (f) => readUtf8(f);
  const makeEl = (id, tag = 'div') => ({
    id, tagName: tag.toUpperCase(), style: {}, value: '', innerHTML: '', textContent: '', checked: true,
    dataset: {}, children: [],
    classList: {
      _s: new Set(),
      add(...xs) { xs.forEach(x => this._s.add(x)); },
      remove(...xs) { xs.forEach(x => this._s.delete(x)); },
      toggle(x, f) { if (f === undefined) f = !this._s.has(x); f ? this._s.add(x) : this._s.delete(x); return f; },
      contains(x) { return this._s.has(x); },
    },
    setAttribute(k, v) { this[k] = v; },
    addEventListener() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
  });
  const els = new Map();
  for (const id of ['stkWorkspace', 'stkFileList', 'stkTitleInput', 'stkTempInput', 'stkLocNameInput', 'stkLocRegionInput', 'stkExtraFieldRow', 'stkLocResolveBtn', 'stkPhotoImg', 'stkCanvas', 'stkStage', 'stkPhotoFrame']) {
    els.set(id, makeEl(id, id.endsWith('Input') ? 'input' : 'div'));
  }
  const ctx2d = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 40 }) : () => {}) });
  els.get('stkCanvas').getContext = () => ctx2d;

  const docMock = {
    getElementById: (id) => els.get(id) || null,
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: (t) => makeEl('', t),
    addEventListener() {},
    documentElement: makeEl('html', 'html'),
    body: makeEl('body', 'body'),
  };
  const Sticker = new Function(read('www/sticker.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;')();
  const TrackMap = { available: () => false, state: () => null, clear() {} };
  const GPX = { parse: () => ({ pts: [] }) };
  let geoResolverCalls = 0;
  const winMock = {
    STICKER_STANDALONE: true,
    STICKER_GEO_RESOLVER: async (lat, lon, lang) => {
      geoResolverCalls++;
      return { ok: true, place: '成都市', region: '中国', country: '中国', province: '四川省', city: '成都市', district: '武侯区', street: '天府大道', area: '中国 · 四川省', streetOrDistrict: '天府大道' };
    },
    addEventListener() {},
  };

  const StickerUI = new Function(
    'L', 'document', 'localStorage', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'toast', 't', 'escapeHtml', 'Sticker', 'TrackMap', 'GPX',
    read('www/sticker-ui.js').replace(/^const (\w+) =/m, 'globalThis.__export =') + '\nreturn globalThis.__export;',
  )(undefined, docMock, { getItem: () => null, setItem() {} }, winMock, undefined, fn => { fn(); return 1; }, () => {}, () => {}, k => k, s => String(s), Sticker, TrackMap, GPX);

  const imported = StickerUI.importActivityPayload({
    activity: { id: 1001, name: 'Strava 桥接测试', type: 'Ride', distance: 2500, moving_time: 300, average_temp: 4 },
    streams: {
      time: { data: [0, 150, 300] },
      latlng: { data: [[30.57, 104.06], [30.58, 104.06], [30.59, 104.06]] },
      distance: { data: [0, 1200, 2500] },
      altitude: { data: [500, 520, 535] },
    },
    extras: { tempOverride: 4, startTimeText: '07:30' },
  }, { preset: 'locationStamp', skipEnrich: true });

  await new Promise(r => setTimeout(r, 20));
  ok(
    imported === true
    && geoResolverCalls === 1
    && els.get('stkLocNameInput').value === '成都市'
    && els.get('stkLocRegionInput').value === '中国 · 四川省'
    && els.get('stkLocResolveBtn').style.display !== 'none',
    'STICKER_STANDALONE 模式下 importActivityPayload + STICKER_GEO_RESOLVER 正常联动并启用自动定位按钮',
    { imported, geoResolverCalls, name: els.get('stkLocNameInput').value, region: els.get('stkLocRegionInput').value },
  );
}

console.log(`\n=== ${pass} 通过 / ${fail} 失败 ===\n`);
if (fail > 0) process.exit(1);
