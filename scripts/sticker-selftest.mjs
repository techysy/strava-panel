/* 透明 PNG 贴图内核自验证（零外部文件依赖，可在 Node/CI 直接执行）
 * 用法：node scripts/sticker-selftest.mjs
 * 覆盖：FIT 全量逐点提取 / GPX 时间与扩展传感器解析 / 赛段精确裁切重算 /
 *       跨 >=60s 断点与 trkseg 防虚增 / 公制英制切换 / 5 套版式透明画布渲染
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FIT = require('../www/fit.js');
const GPX = require('../www/gpx.js');
const Sticker = require('../www/sticker.js');

let pass = 0, fail = 0;
const ok = (c, msg, extra) => {
  if (c) { pass++; console.log('  PASS ' + msg); }
  else { fail++; console.log('  FAIL ' + msg + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, eps) => a != null && Math.abs(a - b) <= eps;

// 构造合法 FIT 字节的微型构建器
const SEMI = Math.pow(2, 31) / 180;
function makeFit(recs, sport = 2, calories = 420) {
  const recFields = [
    { num: 253, size: 4, base: 6 },
    { num: 0, size: 4, base: 5 },
    { num: 1, size: 4, base: 5 },
    { num: 2, size: 2, base: 4 },
    { num: 3, size: 1, base: 2 },
    { num: 4, size: 1, base: 2 },
    { num: 5, size: 4, base: 6 },
    { num: 6, size: 2, base: 4 },
    { num: 7, size: 2, base: 4 },
  ];
  const sessFields = [
    { num: 253, size: 4, base: 6 },
    { num: 5, size: 1, base: 0 },
    { num: 11, size: 2, base: 4 },
  ];
  const fidFields = [
    { num: 0, size: 1, base: 0 },
    { num: 1, size: 2, base: 4 },
    { num: 2, size: 2, base: 4 },
    { num: 4, size: 4, base: 6 },
  ];
  const msgs = [
    { type: 'def', local: 0, global: 0, fields: fidFields },
    { type: 'data', local: 0, global: 0, fields: fidFields, data: { 0: 4, 1: 1, 2: 1000, 4: 1165000000 } },
    { type: 'def', local: 1, global: 20, fields: recFields },
    ...recs.map(r => ({
      type: 'data', local: 1, global: 20, fields: recFields,
      data: {
        253: r.ts,
        0: r.lat != null ? Math.round(r.lat * SEMI) : null,
        1: r.lon != null ? Math.round(r.lon * SEMI) : null,
        2: r.ele != null ? Math.round((r.ele + 500) * 5) : null,
        3: r.hr ?? null,
        4: r.cad ?? null,
        5: r.distM != null ? Math.round(r.distM * 100) : null,
        6: r.spd != null ? Math.round(r.spd * 1000) : null,
        7: r.pw ?? null,
      },
    })),
    { type: 'def', local: 2, global: 18, fields: sessFields },
    { type: 'data', local: 2, global: 18, fields: sessFields, data: { 253: recs[recs.length - 1].ts, 5: sport, 11: calories } },
  ];
  FIT.tagDefs({ messages: msgs });
  return FIT.serialize(msgs);
}

// 构造最小 Canvas 2D 桩，追踪 clearRect / fillText / 线路径渲染
function makeCanvasStub() {
  const ops = [];
  const grad = { addColorStop() {} };
  const ctx = {
    clearRect(x, y, w, h) { ops.push({ op: 'clearRect', x, y, w, h }); },
    save() {}, restore() {},
    scale(sx, sy) { ops.push({ op: 'scale', sx, sy }); },
    translate(tx, ty) { ops.push({ op: 'translate', tx, ty }); },
    rotate() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    setLineDash() {},
    measureText(s) { return { width: String(s || '').length * 10 }; },
    stroke() { ops.push({ op: 'stroke' }); },
    fill() { ops.push({ op: 'fill' }); },
    createLinearGradient() { return grad; },
    fillText(txt) { ops.push({ op: 'text', txt: String(txt) }); },
    strokeText() {},
  };
  return {
    width: 0, height: 0,
    getContext: (kind) => kind === '2d' ? ctx : null,
    _ops: ops,
  };
}

console.log('# Sticker selftest');

// ---- 1. FIT 全量逐点提取 + 赛段裁切精确统计 ----
{
  // 构造 2 段共 10 个点：前 5 点平路缓行，第 5->6 点间隔 300s（大断点且距离从断点处跳变），后 5 点爬坡强出力
  const baseTs = 1165000000;
  const recs = [
    { ts: baseTs + 0,   lat: 30.000, lon: 120.000, ele: 100, distM: 0,    spd: 5.0, pw: 120, hr: 125, cad: 80 },
    { ts: baseTs + 10,  lat: 30.001, lon: 120.000, ele: 100, distM: 100,  spd: 5.0, pw: 120, hr: 125, cad: 80 },
    { ts: baseTs + 20,  lat: 30.002, lon: 120.000, ele: 100, distM: 200,  spd: 5.0, pw: 120, hr: 125, cad: 80 },
    { ts: baseTs + 30,  lat: 30.003, lon: 120.000, ele: 100, distM: 300,  spd: 5.0, pw: 120, hr: 125, cad: 80 },
    { ts: baseTs + 40,  lat: 30.004, lon: 120.000, ele: 100, distM: 400,  spd: 5.0, pw: 120, hr: 125, cad: 80 },
    // 断点 300s（不应计入距离增量、移动时间或爬升台阶）
    { ts: baseTs + 340, lat: 30.050, lon: 120.050, ele: 500, distM: 1000, spd: 8.0, pw: 300, hr: 165, cad: 95 },
    { ts: baseTs + 350, lat: 30.052, lon: 120.050, ele: 520, distM: 1200, spd: 8.0, pw: 300, hr: 165, cad: 95 },
    { ts: baseTs + 360, lat: 30.054, lon: 120.050, ele: 540, distM: 1400, spd: 8.0, pw: 300, hr: 165, cad: 95 },
    { ts: baseTs + 370, lat: 30.056, lon: 120.050, ele: 560, distM: 1600, spd: 8.0, pw: 300, hr: 165, cad: 95 },
    { ts: baseTs + 380, lat: 30.058, lon: 120.050, ele: 580, distM: 1800, spd: 8.0, pw: 300, hr: 165, cad: 95 },
  ];
  const u8 = makeFit(recs, 2, 550);
  const track = Sticker.parseFitTrack(u8, 'commute-climb.fit', FIT);
  ok(track.pts.length === 10 && track.hasPower && track.hasHr && track.hasCad, 'FIT 解析保留全量传感器点位');

  // 全段统计：距离 = 400 + 800 = 1200m (1.20km)，移动时间 = 40+40 = 80s，爬升 = 80m（400m 断点台阶不计入）
  const full = Sticker.computeStats(track, 0, 9);
  ok(near(full.distanceKm, 1.2, 0.02), '全段距离排除跨断点 600m 虚增 (1.20km)', full.distanceKm);
  ok(full.moveTimeSec === 80, '全段移动时间排除 300s 断点 (80s)', full.moveTimeSec);
  ok(full.elevGain === 80, '全段爬升排除 400m 断点台阶 (+80m)', full.elevGain);
  ok(full.segments.length === 2, '全段轨迹按 60s 断点拆成 2 条连续段', full.segments.length);

  // 裁切独立爬坡赛段 [5..9]：0.80km / 40s / +80m / 均速 72.0 km/h / 均功 300W / 心率 165 / 踏频 95 / 净坡度 +10.0%
  const climb = Sticker.computeStats(track, 5, 9);
  ok(near(climb.distanceKm, 0.8, 0.01), '裁切爬坡段距离 = 0.80km', climb.distanceKm);
  ok(climb.moveTimeSec === 40, '裁切爬坡段用时 = 40s', climb.moveTimeSec);
  ok(climb.elevGain === 80, '裁切爬坡段爬升 = 80m', climb.elevGain);
  ok(near(climb.avgSpeedKmh, 72.0, 0.5), '裁切爬坡段均速 = 72.0 km/h', climb.avgSpeedKmh);
  ok(climb.avgPower === 300 && climb.avgHr === 165 && climb.avgCadence === 95, '裁切爬坡段独立均功/心率/踏频正确', { pw: climb.avgPower, hr: climb.avgHr, cad: climb.avgCadence });
  ok(near(climb.avgGradePct, 10.0, 0.2), '裁切爬坡段净坡度 = +10.0%', climb.avgGradePct);

  // 穿插缺失 distance 的纯心率采样不应把 GPS 距离叠加到真实 distance 累计值上
  const mixed = [
    { ts: baseTs + 0, lat: 30.000, lon: 120.000, ele: 100, distM: 0, spd: 5.0, hr: 130 },
    { ts: baseTs + 1, lat: 30.001, lon: 120.000, ele: 100, distM: null, spd: 5.0, hr: 131 },
    { ts: baseTs + 2, lat: 30.002, lon: 120.000, ele: 100, distM: 200, spd: 5.0, hr: 132 },
  ];
  const mTrack = Sticker.parseFitTrack(makeFit(mixed, 2, 100), 'mixed-null.fit', FIT);
  const mStats = Sticker.computeStats(mTrack, 0, 2);
  ok(near(mStats.distanceKm, 0.2, 0.01), 'FIT 穿插缺失 distance 记录不重复累加 GPS (0.20km)', mStats.distanceKm);
}

// ---- 2. GPX 扩展传感器 + 多段 + 配速/英制格式化 ----
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>Morning Tempo</name><type>running</type>
    <trkseg>
      <trkpt lat="30.0000" lon="120.0000"><ele>50</ele><time>2026-12-01T08:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr><gpxtpx:cad>180</gpxtpx:cad><power>240</power></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="30.0045" lon="120.0000"><ele>60</ele><time>2026-12-01T08:02:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>156</gpxtpx:hr><gpxtpx:cad>182</gpxtpx:cad><power>260</power></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="30.0090" lon="120.0000"><ele>80</ele><time>2026-12-01T08:04:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>162</gpxtpx:hr><gpxtpx:cad>184</gpxtpx:cad><power>280</power></gpxtpx:TrackPointExtension></extensions></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="31.0000" lon="121.0000"><ele>20</ele><time>2026-12-01T08:10:00Z</time></trkpt>
    </trkseg>
  </trk></gpx>`;
  const gtrack = Sticker.parseGpxTrack(xml, 'run.gpx', GPX);
  ok(gtrack.title === 'Morning Tempo' && gtrack.sport === 'running', 'GPX 标题与跑步类型提取正确', { title: gtrack.title, sport: gtrack.sport });
  ok(gtrack.hasTime && gtrack.hasHr && gtrack.hasCad && gtrack.hasPower, 'GPX <time> 与扩展心率/踏频/功率解析正常');

  const seg = Sticker.computeStats(gtrack, 0, 2);
  ok(near(seg.distanceKm, 1.0, 0.02), 'GPX 前 3 点直线距离 ~1.00km', seg.distanceKm);
  ok(seg.moveTimeSec === 240 && seg.elevGain === 30, 'GPX 裁切用时 240s / 爬升 30m', { t: seg.moveTimeSec, g: seg.elevGain });
  ok(near(seg.avgPaceSec, 240, 5), '跑步自动计算配速 ~4:00/km', seg.avgPaceSec);

  const itemsMetric = Sticker.resolveMetricList(seg, { unit: 'metric', sport: gtrack.sport, lang: 'en' });
  const itemsImp = Sticker.resolveMetricList(seg, { unit: 'imperial', sport: gtrack.sport, lang: 'en', metrics: ['distance', 'elevGain', 'avgCadence'] });
  ok(itemsMetric.some(x => x.key === 'pace' && x.unit === '/km'), '跑步默认显示配速 /km');
  ok(itemsImp.find(x => x.key === 'distance')?.unit === 'mi' && itemsImp.find(x => x.key === 'elevGain')?.unit === 'ft', '英制单位 mi / ft 正确');
  ok(itemsImp.find(x => x.key === 'avgCadence')?.unit === 'spm', '跑步步频单位为 spm');
}

// ---- 3. 5 套贴图版式透明画布渲染检查 ----
{
  const xml = `<gpx><trk><name>Test Ride</name><trkseg>
    <trkpt lat="30.00" lon="120.00"><ele>100</ele><time>2026-12-01T08:00:00Z</time><extensions><power>220</power><hr>148</hr></extensions></trkpt>
    <trkpt lat="30.01" lon="120.01"><ele>150</ele><time>2026-12-01T08:03:00Z</time><extensions><power>250</power><hr>158</hr></extensions></trkpt>
    <trkpt lat="30.02" lon="120.00"><ele>120</ele><time>2026-12-01T08:06:00Z</time><extensions><power>200</power><hr>142</hr></extensions></trkpt>
  </trkseg></trk></gpx>`;
  const trk = Sticker.parseGpxTrack(xml, 'test.gpx', GPX);
  const st = Sticker.computeStats(trk, 0, 2);
  for (const p of Sticker.PRESETS) {
    const cv = makeCanvasStub();
    let err = null;
    try {
      const dim = Sticker.renderCanvas(cv, trk, st, { preset: p.id, routeColor: 'elev', scale: 2, showEndpoints: true });
      ok(dim.width > 0 && dim.height > 0, `版式 ${p.id} 尺寸合法 (${dim.width}x${dim.height})`);
    } catch (e) { err = e.message; }
    ok(!err, `版式 ${p.id} 渲染无异常`, err);
    const cleared = cv._ops[0] && cv._ops[0].op === 'clearRect';
    const drewStroke = cv._ops.some(o => o.op === 'stroke');
    const drewText = cv._ops.some(o => o.op === 'text');
    ok(cleared && drewStroke && drewText, `版式 ${p.id} 先清透明底再画轨迹与数据`);
  }
}

// ---- 4. 路书 CP 点（GPX <wpt> 与 FIT course_point）提取、裁切与绘制 ----
{
  const gpxRoute = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>环湖 100 路书</name><trkseg>
    <trkpt lat="30.0000" lon="120.0000"><ele>100</ele></trkpt>
    <trkpt lat="30.0100" lon="120.0000"><ele>180</ele></trkpt>
    <trkpt lat="30.0200" lon="120.0000"><ele>260</ele></trkpt>
    <trkpt lat="30.0300" lon="120.0000"><ele>150</ele></trkpt>
  </trkseg></trk>
  <wpt lat="30.0001" lon="120.0000"><name>CP1 补给点</name><ele>105</ele></wpt>
  <wpt lat="30.0202" lon="120.0000"><name>CP2 垭口</name><ele>265</ele></wpt>
  <wpt lat="31.5000" lon="121.5000"><name>远端无效点</name></wpt>
  </gpx>`;
  const rt = Sticker.parseGpxTrack(gpxRoute, 'route-cp.gpx', GPX);
  ok(rt.cps && rt.cps.length === 2, 'GPX <wpt> 识别 2 个沿线 CP 点并过滤远端噪点', rt.cps?.map(c => c.name));
  ok(rt.cps[0].idx === 0 && rt.cps[1].idx === 2, 'CP 点正确吸附到最近轨迹点下标', rt.cps?.map(c => c.idx));

  // 裁切 [1..3]：只保留 CP2 垭口，且相对起点距离重算为第 1→2 段 (~1.11km)，不含区间外 CP1
  const cropSt = Sticker.computeStats(rt, 1, 3);
  ok(cropSt.cps.length === 1 && cropSt.cps[0].name === 'CP2 垭口', '裁切只保留区间内 CP 点', cropSt.cps);
  ok(near(cropSt.cps[0].segKm, 1.11, 0.05), '裁切段 CP 相对公里数重算准确 (~1.11km)', cropSt.cps[0].segKm);

  // 画布渲染需包含 CP2 标注文字（轨迹 + 海拔剖面）
  const cvClimb = makeCanvasStub();
  Sticker.renderCanvas(cvClimb, rt, cropSt, { preset: 'climb', showCps: true });
  const textDrawn = cvClimb._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(textDrawn.some(s => s.includes('CP2 垭口')), 'climb 贴图绘制 CP 点标注', textDrawn);

  // FIT Course + course_point (global 32)，含 summit CP 与默认静默的转向提示 left
  const cpFields = [
    { num: 2, size: 4, base: 5 },
    { num: 3, size: 4, base: 5 },
    { num: 4, size: 4, base: 6 },
    { num: 5, size: 1, base: 0 },
    { num: 6, size: 16, base: 7 },
  ];
  const recFields = [
    { num: 0, size: 4, base: 5 },
    { num: 1, size: 4, base: 5 },
    { num: 2, size: 2, base: 4 },
  ];
  const fidFields = [
    { num: 0, size: 1, base: 0 },
    { num: 1, size: 2, base: 4 },
    { num: 2, size: 2, base: 4 },
    { num: 4, size: 4, base: 6 },
  ];
  const cMsgs = [
    { type: 'def', local: 0, global: 0, fields: fidFields },
    { type: 'data', local: 0, global: 0, fields: fidFields, data: { 0: 6, 1: 1, 2: 1000, 4: 1165000000 } },
    { type: 'def', local: 1, global: 20, fields: recFields },
    { type: 'data', local: 1, global: 20, fields: recFields, data: { 0: Math.round(30.00 * SEMI), 1: Math.round(120.00 * SEMI), 2: 3000 } },
    { type: 'data', local: 1, global: 20, fields: recFields, data: { 0: Math.round(30.02 * SEMI), 1: Math.round(120.00 * SEMI), 2: 3500 } },
    { type: 'def', local: 2, global: 32, fields: cpFields },
    { type: 'data', local: 2, global: 32, fields: cpFields, data: { 2: Math.round(30.02 * SEMI), 3: Math.round(120.00 * SEMI), 4: 222000, 5: 1, 6: 'Summit CP' } },
    { type: 'data', local: 2, global: 32, fields: cpFields, data: { 2: Math.round(30.01 * SEMI), 3: Math.round(120.00 * SEMI), 4: 111000, 5: 6, 6: 'Turn Left' } },
  ];
  FIT.tagDefs({ messages: cMsgs });
  const courseU8 = FIT.serialize(cMsgs);
  const cTrack = Sticker.parseFitTrack(courseU8, 'course.fit', FIT);
  ok(cTrack.pts.length === 2, '兼容无 timestamp 的 FIT Course 路书轨迹点');
  ok(cTrack.cps.length === 2, '提取 FIT course_point 标记点', cTrack.cps.map(c => c.name));
  const cStats = Sticker.computeStats(cTrack, 0, 1);
  ok(cStats.cps.length === 1 && cStats.cps[0].name === 'Summit CP', '默认启用 summit 打卡点、静默 left 转向提示', cStats.cps);

  // 按里程定位中间 CP 下标 + 多中间 CP 排序与贴图渲染
  const midIdx = Sticker.indexAtSegKm(rt, 0, 3, 1.11, Sticker.computeStats(rt, 0, 3).cumKmAt);
  ok(midIdx === 1, 'indexAtSegKm 按 1.11km 精准命中中间轨迹点下标 1', midIdx);
  const cropMidIdx = Sticker.indexAtSegKm(rt, 1, 3, 1.11);
  ok(cropMidIdx === 2, '裁切段 [1..3] 内按相对 1.11km 精准命中点下标 2', cropMidIdx);

  rt.cps.push({ id: 'cp-mid', idx: 1, lat: rt.pts[1].lat, lon: rt.pts[1].lon, ele: rt.pts[1].ele, name: '半程水站', type: 'generic', enabled: true, manual: true });
  rt.cps.push({ id: 'cp-end', idx: 3, lat: rt.pts[3].lat, lon: rt.pts[3].lon, ele: rt.pts[3].ele, name: '终点折返', type: 'generic', enabled: true, manual: true });
  rt.cps.sort((a, b) => a.idx - b.idx);
  const fullWithMid = Sticker.computeStats(rt, 0, 3);
  ok(fullWithMid.cps.length === 4 && fullWithMid.cps[1].name === '半程水站' && near(fullWithMid.cps[1].segKm, 1.11, 0.05), '中间 CP 点按轨迹序排列且里程计算准确', fullWithMid.cps.map(c => [c.name, c.segKm]));
  const cvMultiCp = makeCanvasStub();
  Sticker.renderCanvas(cvMultiCp, rt, fullWithMid, { preset: 'climb', showCps: true });
  const multiTexts = cvMultiCp._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(multiTexts.some(s => s.includes('半程水站')) && multiTexts.some(s => s.includes('CP2 垭口')), '贴图同时渲染多个中间 CP 与已有打卡点标注', multiTexts);
}

// ---- 5. 骑行库 DB 关联、CO2 减排、9 套版式、字体与三色 Logo、闭环起终点防重合 ----
{
  const dbPayload = {
    activity: {
      id: 999001, name: '城市通勤绿道', type: 'Ride',
      distance: 15260, moving_time: 3146, elapsed_time: 3200,
      total_elevation_gain: 126, start_date: '2026-12-01T06:00:00Z',
      average_speed: 4.85, average_watts: 150, kilojoules: 470, average_heartrate: 138,
    },
    streams: {
      latlng: { data: [[30.00, 120.00], [30.02, 120.02], [30.0001, 120.0001]] },
      altitude: { data: [50, 176, 52] },
      time: { data: [0, 1500, 3146] },
      distance: { data: [0, 8000, 15260] },
      watts: { data: [140, 180, 130] },
      heartrate: { data: [130, 150, 134] },
    },
    dbStats: { year: '2026', yearKm: 2840.5, yearCount: 78, monthKm: 125.4 },
  };
  const dbTrack = Sticker.parseDbActivity(dbPayload);
  ok(dbTrack.kind === 'db' && dbTrack.hasGps && dbTrack.pts.length === 3, '骑行库 DB+Streams 导入正常');
  const dbSt = Sticker.computeStats(dbTrack, 0, 2);
  const co2 = Sticker.formatMetric('co2Saved', dbSt, { unit: 'metric' });
  const ytd = Sticker.formatMetric('yearTotalKm', dbSt, { unit: 'metric' });
  ok(co2 && co2.value === '3.32', 'CO2 减排换算准确 (15.26km → 3.32 kg CO2)', co2);
  ok(ytd && ytd.value === '2840.5', '关联数据库年度累计公里数准确', ytd);

  // 全部 17 套版式 + 14 套字体 + 三色品牌 + 闭环起终点 + 多画幅/中英/无轨迹渲染无报错
  const legacyPresets = ['classic', 'pills', 'dotted', 'receipt', 'routeOnly', 'split', 'bar', 'climb', 'badge'];
  const newStravaPresets = ['rightRail', 'tempPill', 'timePill', 'locationStamp'];
  const legacyFonts = ['sans', 'sport', 'display', 'serif', 'mono'];
  ok(Sticker.PRESETS.length === 21 && legacyPresets.every(id => Sticker.PRESETS.some(p => p.id === id)) && newStravaPresets.every(id => Sticker.PRESETS.some(p => p.id === id)), '21 套版式就绪且兼容原 9 个 preset id 并含 Strava 4 款新样式', Sticker.PRESETS.map(p => p.id));
  ok(Sticker.FONTS.length === 14 && legacyFonts.every(id => Sticker.FONTS.some(f => f.id === id)), '14 套字体就绪且兼容原 5 个 font id', Sticker.FONTS.map(f => f.id));
  ok(Sticker.FONTS.every(f => f.family && f.sample && f.zh && f.en && f.w), '14 套字体均含完整字体栈、样本与中英名称');
  ok(Sticker.BRAND_STYLES.length === 5, '三色 Strava 品牌就绪');

  for (const p of Sticker.PRESETS) {
    for (const f of Sticker.FONTS) {
      const cv = makeCanvasStub();
      let err = null;
      try {
        Sticker.renderCanvas(cv, dbTrack, dbSt, {
          preset: p.id, font: f.id, brandStyle: 'strava-orange',
          showStart: true, showEnd: true, showRoute: true, showDate: true,
        });
      } catch (e) { err = e.message; }
      ok(!err, `版式 ${p.id} + 字体 ${f.id} 渲染无异常`, err);
    }
  }

  // 全量画幅 × 文字主题 × 中英文 × 无轨迹场景边界校验
  let matrixFail = 0;
  for (const p of Sticker.PRESETS) {
    for (const aspect of ['auto', 'portrait', 'r34', 'r45', 'square', 'landscape']) {
      for (const textTheme of ['light', 'dark', 'glass']) {
        for (const lang of ['zh', 'en']) {
          for (const showRoute of [true, false]) {
            const cv = makeCanvasStub();
            try {
              const dim = Sticker.renderCanvas(cv, dbTrack, dbSt, {
                preset: p.id, aspect, textTheme, lang, showRoute, showDate: true,
                font: textTheme === 'glass' ? 'aero' : (lang === 'en' ? 'editorialItalic' : 'kaiti'),
              });
              if (!(dim.width > 0 && dim.height > 0 && cv._ops[0]?.op === 'clearRect' && cv._ops.some(o => o.op === 'text'))) matrixFail++;
            } catch { matrixFail++; }
          }
        }
      }
    }
  }
  ok(matrixFail === 0, '21 套版式 × 6 画幅 × 3 主题 × 中英 × 有无轨迹全组合渲染零报错 (1512 组)', matrixFail);

  // 多种运动类型（跑步/徒步/游泳）图标与斜体/极细字重指令生效
  const ctxCalls = [];
  const probeCanvas = {
    width: 0, height: 0,
    getContext: () => ({
      clearRect() {}, save() {}, restore() {}, scale() {}, translate() {}, rotate() {},
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
      setLineDash() {}, measureText: s => ({ width: String(s || '').length * 10 }),
      stroke() {}, fill() {}, createLinearGradient: () => ({ addColorStop() {} }),
      fillText() {}, strokeText() {},
      set font(v) { ctxCalls.push(v); },
    }),
  };
  for (const sport of ['running', 'hiking', 'swimming']) {
    const spTrack = { ...dbTrack, sport };
    let spErr = null;
    try { Sticker.renderCanvas(probeCanvas, spTrack, dbSt, { preset: 'frostedCard', font: 'aero' }); }
    catch (e) { spErr = e.message; }
    ok(!spErr, `运动类型 ${sport} + frostedCard 渲染正常`, spErr);
  }
  ok(ctxCalls.some(f => f.startsWith('italic ')), '竞速/优雅斜体字体在 Canvas ctx.font 中生效');
  ctxCalls.length = 0;
  Sticker.renderCanvas(probeCanvas, dbTrack, dbSt, { preset: 'magazine', font: 'light' });
  ok(ctxCalls.some(f => f.startsWith('300 ')), '极细轻盈字体 (300) 在 Canvas ctx.font 中生效');

  // 轨迹与文字图层位置/大小微调
  const segBox = { x: 0, y: 0, w: 400, h: 400 };
  const openSegs = [[{ lat: 30.0, lon: 120.0 }, { lat: 30.02, lon: 120.02 }]];
  const baseProj = Sticker.projectSegments(openSegs, segBox, {});
  const shiftedProj = Sticker.projectSegments(openSegs, segBox, { routeX: 45, routeY: -30 });
  ok(near(shiftedProj.paths[0][0].x - baseProj.paths[0][0].x, 45, 0.05), '轨迹 X 轴微调准确 (+45px)');
  ok(near(shiftedProj.paths[0][0].y - baseProj.paths[0][0].y, -30, 0.05), '轨迹 Y 轴微调准确 (-30px)');
  const scaledProj = Sticker.projectSegments(openSegs, segBox, { routeScale: 1.5 });
  const baseSpanX = Math.abs(baseProj.end.x - baseProj.start.x);
  const scaledSpanX = Math.abs(scaledProj.end.x - scaledProj.start.x);
  ok(baseSpanX > 1 && near(scaledSpanX / baseSpanX, 1.5, 0.02), '轨迹大小缩放比例准确 (1.5x)');
  const cvTune = makeCanvasStub();
  Sticker.renderCanvas(cvTune, dbTrack, dbSt, {
    preset: 'classic', textScale: 1.35, textX: 42, textY: -28,
    routeScale: 0.8, routeX: -18, routeY: 22,
  });
  ok(cvTune._ops.some(o => o.op === 'scale' && near(o.sx, 1.35, 0.001) && near(o.sy, 1.35, 0.001)), '文字层大小缩放生效 (1.35x)');
  ok(cvTune._ops.some(o => o.op === 'translate' && near(o.tx, 360 + 42, 0.1) && near(o.ty, 520 - 28, 0.1)), '文字层 XY 偏移生效 (+42/-28)');

  // 真实照片叠层定位与比例自适应
  const pBoxCenter = Sticker.calcPhotoStickerBox(1920, 1080, 720, 1040, { stickerScale: 1, stickerX: 0, stickerY: 0 });
  ok(near(pBoxCenter.leftPct, 50, 0.01) && near(pBoxCenter.topPct, 50, 0.01), '照片中心贴图百分比定位准确 (50%, 50%)');
  ok(near(pBoxCenter.w / pBoxCenter.h, 720 / 1040, 0.001), '横屏照片上保持贴图原始宽高比');
  const pBoxCorner = Sticker.calcPhotoStickerBox(1080, 1920, 860, 860, { stickerScale: 0.5, stickerX: -32, stickerY: 35 });
  ok(near(pBoxCorner.leftPct, 18, 0.01) && near(pBoxCorner.topPct, 85, 0.01), '竖屏照片支持自由拖拽至左下角 (18%, 85%)');
  ok(near(pBoxCorner.w / 1080, 0.78 * 0.5, 0.01), '竖屏照片贴图缩放尺寸比例准确');

  // 照片输出画幅裁剪与舞台严格比例计算
  const specOrig = Sticker.calcPhotoOutputSpec(1920, 1080, 'orig');
  ok(specOrig.outW === 1920 && specOrig.outH === 1080 && specOrig.srcX === 0, '照片原图比例零裁切保留全幅');
  const spec916 = Sticker.calcPhotoOutputSpec(1920, 1080, 'portrait');
  ok(near(spec916.outW / spec916.outH, 9 / 16, 0.002) && spec916.outH === 1080 && spec916.srcX > 0, '横图切 9:16 严格居中裁剪');
  const specSq = Sticker.calcPhotoOutputSpec(1080, 1920, 'square');
  ok(specSq.outW === 1080 && specSq.outH === 1080 && specSq.srcY === 420, '竖图切 1:1 严格居中裁剪');
  const spec34 = Sticker.calcPhotoOutputSpec(1920, 1080, 'r34');
  ok(near(spec34.outW / spec34.outH, 3 / 4, 0.002) && spec34.outH === 1080, '横图切 3:4 比例精确 (810x1080)');
  const spec45 = Sticker.calcPhotoOutputSpec(1920, 1080, 'r45');
  ok(near(spec45.outW / spec45.outH, 4 / 5, 0.002) && spec45.outH === 1080, '横图切 4:5 比例精确 (864x1080)');
  const dim34 = Sticker.layoutDimensions({ aspect: 'r34', scale: 2 });
  const dim45 = Sticker.layoutDimensions({ aspect: 'r45', scale: 2 });
  ok(near(dim34.baseW / dim34.baseH, 3 / 4, 0.001) && near(dim45.baseW / dim45.baseH, 4 / 5, 0.001), '贴图画幅 3:4 / 4:5 基准尺寸准确');
  const fitTall = Sticker.fitStageFrameSize(700, 480, 9 / 16);
  ok(fitTall.h === 480 && near(fitTall.w / fitTall.h, 9 / 16, 0.003), '舞台画框严格锁死 9:16 不溢出');

  const spec48mp = Sticker.calcPhotoOutputSpec(8064, 6048, 'orig', { maxPixels: 12000000, maxSide: 4096 });
  ok(spec48mp.downscaled === true && spec48mp.outW * spec48mp.outH <= 12005000 && Math.max(spec48mp.outW, spec48mp.outH) <= 4096 && near(spec48mp.ratio, 8064 / 6048, 0.002), '超大照片在移动/Safari 像素上限内等比缩放且保持原始宽高比', spec48mp);
  const clampedScale = Sticker.clampRenderScale(1560, 2080, 3, 12000000, 4096);
  ok(clampedScale < 3 && (1560 * clampedScale) * (2080 * clampedScale) <= 12005000, '3x 超大贴图渲染倍率在移动端自动受控降级防 Safari 内存溢出', clampedScale);

  // ---- 6. 透明贴图海拔/爬升校准（轨迹区段插值 / 平填 / 偏移 / 恢复原高程 / 手动覆盖）----
  const tunnelXml = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>Tunnel Ride</name><trkseg>
    <trkpt lat="30.0000" lon="120.0000"><ele>100</ele></trkpt>
    <trkpt lat="30.0090" lon="120.0000"><ele>120</ele></trkpt>
    <trkpt lat="30.0180" lon="120.0000"><ele>900</ele></trkpt>
    <trkpt lat="30.0270" lon="120.0000"><ele>160</ele></trkpt>
    <trkpt lat="30.0360" lon="120.0000"><ele>180</ele></trkpt>
  </trkseg></trk></gpx>`;
  const tTrack = Sticker.parseGpxTrack(tunnelXml, 'tunnel.gpx', GPX);
  const tOrig = Sticker.computeStats(tTrack, 0, 4);
  ok(tOrig.elevGain === 820, '校准前受隧道尖峰影响爬升虚高为 820m', tOrig.elevGain);

  const info = Sticker.elevationInfo(tTrack, 100);
  ok(info.points === 5 && near(info.totalKm, 4.0, 0.05) && info.hasEle, 'elevationInfo 统计 5 点 ~4km', info);
  const cropKm = Sticker.kmRangeForIndices(tTrack, 1, 3);
  ok(cropKm && near(cropKm.startKm, 1.0, 0.03) && near(cropKm.endKm, 3.0, 0.05), 'kmRangeForIndices 正确带入 S/E 裁切里程范围', cropKm);
  const edge = Sticker.edgeElevations(tTrack, 1.5, 2.5);
  ok(edge.startEle === 120 && edge.endEle === 160 && edge.pointCount === 1, 'edgeElevations 自动参考隧道边缘海拔 120m / 160m', edge);

  // 线性插值消除隧道尖峰
  const rInterp = Sticker.manualCalibrateElevation(tTrack, {
    startKm: cropKm.startKm, endKm: cropKm.endKm, mode: 'interp', startEle: 120, endEle: 160,
  });
  ok(rInterp.count === 3 && tTrack.eleCalibrated === true, '区段插值校准命中 3 点并标记 eleCalibrated', rInterp);
  ok(near(tTrack.pts[2].ele, 140, 0.5), '隧道中点(2km)线性插值为 140m', tTrack.pts[2].ele);
  const tAfterInterp = Sticker.computeStats(tTrack, 0, 4);
  ok(tAfterInterp.elevGain === 80 && tAfterInterp.maxEle === 180, '消除隧道尖峰后爬升恢复真实 80m / 最高 180m', { gain: tAfterInterp.elevGain, max: tAfterInterp.maxEle });

  // 整体海拔偏移 +30m
  const rOffset = Sticker.manualCalibrateElevation(tTrack, { startKm: 0, endKm: null, mode: 'offset', offsetM: 30 });
  ok(rOffset.count === 5 && near(tTrack.pts[0].ele, 130, 0.1) && near(tTrack.pts[4].ele, 210, 0.1), '整条轨迹 +30m 偏移准确');

  // 单值平填（只填起点海拔 250m）
  const rFlat = Sticker.manualCalibrateElevation(tTrack, { startKm: cropKm.startKm, endKm: cropKm.endKm, mode: 'interp', startEle: 250, endEle: null });
  ok(rFlat.count === 3 && tTrack.pts[1].ele === 250 && tTrack.pts[2].ele === 250 && tTrack.pts[3].ele === 250, '单值平填把区段高程拉平为 250m');

  // 恢复原始高程
  const restored = Sticker.restoreElevation(tTrack);
  const tRestored = Sticker.computeStats(tTrack, 0, 4);
  ok(restored && !tTrack.eleCalibrated && tTrack.pts[2].ele === 900 && tRestored.elevGain === 820, 'restoreElevation 完整恢复原始点高程与统计', tRestored.elevGain);

  // 骑行库活动（含 summaryStats）校准后不应再被陈旧 summaryStats.elevGain 覆盖
  const dbCalTrack = Sticker.parseDbActivity({
    activity: {
      id: 999002, name: '坡度校准测试', type: 'Ride',
      distance: 2000, moving_time: 200, elapsed_time: 200,
      total_elevation_gain: 126, start_date: '2026-12-01T06:00:00Z',
    },
    streams: {
      latlng: { data: [[30.00, 120.00], [30.009, 120.00], [30.018, 120.00]] },
      altitude: { data: [50, 176, 52] },
      time: { data: [0, 100, 200] },
      distance: { data: [0, 1000, 2000] },
    },
  });
  // 注意：time 间隔为 100s >= 60s 会被视为断点，这里用连续 30s 采样模拟真实骑行流
  dbCalTrack.pts.forEach((p, idx) => { p.ts = 1796104800 + idx * 30; });
  Sticker.manualCalibrateElevation(dbCalTrack, { startKm: 0, endKm: null, mode: 'interp', startEle: 100, endEle: 300 });
  const dbCalSt = Sticker.computeStats(dbCalTrack, 0, 2);
  ok(near(dbCalSt.elevGain, 200, 2) && dbCalSt.maxEle === 300, 'DB 活动轨迹高程校准后重算真实爬升 (~200m)，不再使用陈旧 summaryStats', dbCalSt);
  Sticker.restoreElevation(dbCalTrack);
  const dbRestSt = Sticker.computeStats(dbCalTrack, 0, 2);
  ok(dbRestSt.elevGain === 126, 'DB 活动恢复原高程后回退原始 summaryStats 爬升 (126m)', dbRestSt.elevGain);

  // 累计爬升 & 最高海拔手动覆盖（含极小 maxEle 覆盖不破坏爬坡剖面/轨迹渐变渲染 + 纯汇总 DB 活动）
  const ovrSt = Sticker.computeStats(tTrack, 0, 4, { elevGainOverride: 345, maxEleOverride: 50 });
  ok(ovrSt.elevGain === 345 && ovrSt.maxEle === 50 && ovrSt.elevGainOverridden && ovrSt.maxEleOverridden, '手动覆盖累计爬升(345m)与最高海拔(50m)立即生效');
  ok(ovrSt._rawMaxEle === 900 && ovrSt._rawMinEle === 100, '保留 _rawMinEle/_rawMaxEle 防止渲染渐变或剖面图变形');
  const cvOvr = makeCanvasStub();
  let ovrErr = null;
  try {
    Sticker.renderCanvas(cvOvr, tTrack, ovrSt, { preset: 'climb', routeColor: 'elev', metrics: ['distance', 'elevGain', 'maxEle'] });
  } catch (e) { ovrErr = e.message; }
  const ovrTexts = cvOvr._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(!ovrErr && ovrTexts.some(s => s.includes('345 m')) && ovrTexts.some(s => s.includes('50 m')), '手动覆盖数值立即渲染进透明贴图画布', ovrTexts);

  const summaryOnlyDb = Sticker.parseDbActivity({
    activity: { id: 888001, name: 'Indoor Ride', type: 'Ride', distance: 20000, moving_time: 2400, total_elevation_gain: 0 },
    streams: {},
  });
  const sumOvrSt = Sticker.computeStats(summaryOnlyDb, 0, 0, { elevGainOverride: 420, maxEleOverride: 880 });
  ok(sumOvrSt.elevGain === 420 && sumOvrSt.maxEle === 880, '无逐点流的纯汇总 DB 活动同样支持爬升/最高海拔手动覆盖', sumOvrSt);

  // ---- 7. 自定义轨迹十六进制颜色校验、全版式配色与旧配置兼容 ----
  ok(Sticker.normalizeHexColor('#38BDF8') === '#38bdf8', 'normalizeHexColor 规范化大写 6 位 hex');
  ok(Sticker.normalizeHexColor('a855f7') === '#a855f7', 'normalizeHexColor 补全无 # 前缀 hex');
  ok(Sticker.normalizeHexColor('#3bf') === '#33bbff', 'normalizeHexColor 展开 3 位简写 hex');
  ok(Sticker.normalizeHexColor('bad-hex') === null && Sticker.normalizeHexColor('#12345') === null, 'normalizeHexColor 拒绝非法色值');
  ok(Sticker.resolveRouteColor('elev') === 'elev', 'resolveRouteColor 合法保留 elev');
  ok(Sticker.resolveRouteColor('invalid') === '#fc4c02', 'resolveRouteColor 非法值兜底 #fc4c02');

  function makeColorSpyCanvas() {
    const strokes = [];
    const fills = [];
    const shadows = [];
    const gradStops = [];
    const ctx = {
      _stroke: '',
      _fill: '',
      _shadow: '',
      set strokeStyle(v) { this._stroke = v; },
      get strokeStyle() { return this._stroke; },
      set fillStyle(v) { this._fill = v; },
      get fillStyle() { return this._fill; },
      set shadowColor(v) { this._shadow = v; },
      get shadowColor() { return this._shadow; },
      clearRect() {}, save() {}, restore() {}, scale() {}, translate() {}, rotate() {},
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
      setLineDash() {}, measureText: s => ({ width: String(s || '').length * 10 }),
      stroke() { strokes.push(this._stroke); shadows.push(this._shadow); },
      fill() { fills.push(this._fill); },
      createLinearGradient() { return { addColorStop(o, c) { gradStops.push(c); } }; },
      fillText() {}, strokeText() {},
    };
    return {
      width: 0, height: 0,
      getContext: () => ctx,
      strokes, fills, shadows, gradStops,
    };
  }

  const colorXml = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>Color Palette Ride</name><trkseg>
    <trkpt lat="30.000" lon="120.000"><ele>100</ele><time>2026-12-01T08:00:00Z</time><extensions><power>210</power><hr>140</hr></extensions></trkpt>
    <trkpt lat="30.010" lon="120.010"><ele>180</ele><time>2026-12-01T08:00:20Z</time><extensions><power>240</power><hr>152</hr></extensions></trkpt>
    <trkpt lat="30.020" lon="120.005"><ele>260</ele><time>2026-12-01T08:00:40Z</time><extensions><power>260</power><hr>160</hr></extensions></trkpt>
  </trkseg></trk></gpx>`;
  const colorTrack = Sticker.parseGpxTrack(colorXml, 'color.gpx', GPX);
  const colorSt = Sticker.computeStats(colorTrack, 0, 2);

  let customAllOk = true;
  for (const p of Sticker.PRESETS) {
    const cv = makeColorSpyCanvas();
    Sticker.renderCanvas(cv, colorTrack, colorSt, { preset: p.id, routeColor: '8b5cf6', textTheme: 'light' });
    if (!cv.strokes.some(s => String(s).toLowerCase() === '#8b5cf6')) customAllOk = false;
  }
  ok(customAllOk, '全部 21 套版式均真实应用自定义十六进制轨迹/强调色 (#8b5cf6)');

  // 3 位简写色值渲染 + climb 剖面渐变成对生效
  const cvClimbCustom = makeColorSpyCanvas();
  Sticker.renderCanvas(cvClimbCustom, colorTrack, colorSt, { preset: 'climb', routeColor: '#3bf' });
  ok(cvClimbCustom.strokes.includes('#33bbff'), 'climb 版式 3 位简写自定义色 (#3bf → #33bbff) 生效', cvClimbCustom.strokes);
  ok(cvClimbCustom.gradStops.some(c => c.startsWith('rgba(51,187,255,')), 'climb 剖面填充渐变同步使用自定义色', cvClimbCustom.gradStops);

  // receipt 白纸兜底 vs 深纸保留 + frostedCard 深/亮高光适配
  const cvReceiptLight = makeColorSpyCanvas();
  Sticker.renderCanvas(cvReceiptLight, colorTrack, colorSt, { preset: 'receipt', routeColor: '#fefefe', textTheme: 'light' });
  ok(cvReceiptLight.strokes.includes('#fc4c02') && !cvReceiptLight.strokes.includes('#fefefe'), 'receipt 浅色纸张对近白自定义色自动回退高对比橙');
  const cvReceiptDark = makeColorSpyCanvas();
  Sticker.renderCanvas(cvReceiptDark, colorTrack, colorSt, { preset: 'receipt', routeColor: '#ffffff', textTheme: 'dark' });
  ok(cvReceiptDark.strokes.includes('#ffffff'), 'receipt 深色纸张保留纯白轨迹线', cvReceiptDark.strokes);

  // 极深/极浅自定义轨迹自适应投影描边协调
  const cvDarkRoute = makeColorSpyCanvas();
  Sticker.renderCanvas(cvDarkRoute, colorTrack, colorSt, { preset: 'classic', routeColor: '#111827', textTheme: 'light' });
  ok(cvDarkRoute.strokes.includes('#111827') && cvDarkRoute.shadows.includes('rgba(255,255,255,0.42)'), '极深自定义轨迹在深色默认主题下自动补浅色外轮廓投影');
  const cvBrightRoute = makeColorSpyCanvas();
  Sticker.renderCanvas(cvBrightRoute, colorTrack, colorSt, { preset: 'classic', routeColor: '#f8fafc', textTheme: 'dark' });
  ok(cvBrightRoute.strokes.includes('#f8fafc') && cvBrightRoute.shadows.includes('rgba(0,0,0,0.38)'), '极浅自定义轨迹在浅底主题下自动补深色阴影');

  // 非法旧配置与 elev 海拔渐变兼容
  const cvBadRc = makeColorSpyCanvas();
  Sticker.renderCanvas(cvBadRc, colorTrack, colorSt, { preset: 'hud', routeColor: 'not-a-hex' });
  ok(cvBadRc.strokes.includes('#fc4c02'), '非法 routeColor 配置安全回退默认橙 (#fc4c02)');
  const cvElevRc = makeColorSpyCanvas();
  Sticker.renderCanvas(cvElevRc, colorTrack, colorSt, { preset: 'classic', routeColor: 'elev' });
  ok(cvElevRc.strokes.some(s => String(s).startsWith('rgb(')), '旧配置 elev 海拔渐变渲染依然正常');

  // ---- 8. 预览/照片拖拽居中磁吸识别（含可见像素视觉中心补偿）----
  const snBoth = Sticker.snapDragCenter(1.4, -1.2, 1.8, 1.8, false);
  ok(snBoth.x === 0 && snBoth.y === 0 && snBoth.snapX && snBoth.snapY, '阈值内同时触发水平+垂直居中磁吸', snBoth);
  const snXOnly = Sticker.snapDragCenter(-0.9, 15.2, 1.5, 1.5, false);
  ok(snXOnly.x === 0 && snXOnly.y === 15.2 && snXOnly.snapX && !snXOnly.snapY, '仅 X 靠近中心时只磁吸水平居中', snXOnly);
  const snOut = Sticker.snapDragCenter(12, -14, 9, 9, false);
  ok(snOut.x === 12 && snOut.y === -14 && !snOut.snapX && !snOut.snapY, '超出阈值后顺滑脱离磁吸', snOut);
  const snBypass = Sticker.snapDragCenter(1.2, -0.8, 2.0, 2.0, true);
  ok(snBypass.x === 1.2 && snBypass.y === -0.8 && !snBypass.snapX && !snBypass.snapY, '按住 Alt (bypass=true) 时跳过磁吸保留微调值', snBypass);

  // 偏置可见内容的视觉中心测量 + 非零视觉中心目标磁吸
  const fakeVisW = 100, fakeVisH = 200;
  const fakePixels = new Uint8ClampedArray(fakeVisW * fakeVisH * 4);
  for (let y = 10; y <= 90; y++) {
    for (let x = 20; x <= 80; x++) {
      fakePixels[(y * fakeVisW + x) * 4 + 3] = 255;
    }
  }
  const fakeVisCanvas = {
    width: fakeVisW,
    height: fakeVisH,
    getContext: () => ({ getImageData: () => ({ data: fakePixels }) }),
  };
  const vc = Sticker.measureCanvasVisualCenter(fakeVisCanvas);
  ok(near(vc.cx, 0.5, 0.03) && near(vc.cy, 0.25, 0.03), '偏上绘制内容测得真实视觉垂直中心 (~0.25)', vc);
  const snVis = Sticker.snapDragCenter(0.5, 19.2, 1.8, 1.8, false, 0, 20.0);
  ok(snVis.x === 0 && snVis.y === 20 && snVis.snapX && snVis.snapY, '按视觉中心目标偏移(+20%)准确磁吸垂直居中', snVis);

  // ---- 9. Strava 新版贴纸样式（右侧竖排/温度胶囊/开始时间胶囊/地点印章）+ 温度解析 ----
  const tempXml = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><name>南华镇骑行</name><trkseg>
    <trkpt lat="30.000" lon="120.000"><ele>100</ele><time>2026-12-09T06:55:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:atemp>10</gpxtpx:atemp></gpxtpx:TrackPointExtension></extensions></trkpt>
    <trkpt lat="30.010" lon="120.010"><ele>120</ele><time>2026-12-09T07:10:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:atemp>10</gpxtpx:atemp></gpxtpx:TrackPointExtension></extensions></trkpt>
  </trkseg></trk></gpx>`;
  const tempTrack = Sticker.parseGpxTrack(tempXml, 'temp.gpx', GPX);
  ok(tempTrack.hasTemp === true, 'GPX <gpxtpx:atemp> 温度解析成功');
  const tempSt = Sticker.computeStats(tempTrack, 0, 1);
  ok(tempSt.avgTempC === 10, '统计均温 = 10°C', tempSt.avgTempC);
  const mTempC = Sticker.formatMetric('avgTemp', tempSt, { unit: 'metric' });
  const mTempF = Sticker.formatMetric('avgTemp', tempSt, { unit: 'imperial' });
  ok(mTempC?.text === '10 °C' && mTempF?.text === '50 °F', 'avgTemp 指标公英制 (°C / °F) 正确', { mTempC, mTempF });

  const cvTempPill = makeCanvasStub();
  Sticker.renderCanvas(cvTempPill, tempTrack, tempSt, { preset: 'tempPill', unit: 'metric' });
  const tpTexts = cvTempPill._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(tpTexts.includes('10 °C'), 'tempPill 渲染胶囊温度 10 °C', tpTexts);

  const cvTimePill = makeCanvasStub();
  Sticker.renderCanvas(cvTimePill, tempTrack, tempSt, { preset: 'timePill', lang: 'zh', startTimeText: '14:55' });
  const tmTexts = cvTimePill._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(tmTexts.includes('开始时间') && tmTexts.includes('14:55'), 'timePill 渲染开始时间标签与 14:55', tmTexts);

  const cvLoc = makeCanvasStub();
  Sticker.renderCanvas(cvLoc, tempTrack, tempSt, { preset: 'locationStamp', locationName: '南华镇', locationRegion: '中国' });
  const locTexts = cvLoc._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(locTexts.includes('南华镇') && locTexts.includes('中国'), 'locationStamp 渲染地点 南华镇 与地区 中国', locTexts);

  const cvLocRegionCity = makeCanvasStub();
  Sticker.renderCanvas(cvLocRegionCity, tempTrack, tempSt, { preset: 'locationStamp', locationName: '成都市', locationRegion: '中国 · 四川省' });
  const locRcTexts = cvLocRegionCity._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(locRcTexts.includes('成都市') && locRcTexts.includes('中国 · 四川省'), 'locationStamp 支持地区+城市组合 (成都市 / 中国 · 四川省)', locRcTexts);

  const cvLocStreet = makeCanvasStub();
  Sticker.renderCanvas(cvLocStreet, tempTrack, tempSt, { preset: 'locationStamp', locationName: '梨花街', locationRegion: '成都市', brandStyle: 'none' });
  const locStTexts = cvLocStreet._ops.filter(o => o.op === 'text').map(o => o.txt);
  ok(locStTexts.includes('梨花街') && locStTexts.includes('成都市'), 'locationStamp 支持城市+街道组合 (梨花街 / 成都市) 且无品牌标时正常绘制', locStTexts);

  let rightRailRotated = false;
  const rotCanvas = {
    width: 0, height: 0,
    getContext: () => ({
      clearRect() {}, save() {}, restore() {}, scale() {}, translate() {},
      rotate(rad) { if (Math.abs(rad + Math.PI / 2) < 0.01) rightRailRotated = true; },
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
      setLineDash() {}, measureText: s => ({ width: String(s || '').length * 10 }),
      stroke() {}, fill() {}, createLinearGradient: () => ({ addColorStop() {} }),
      fillText() {}, strokeText() {},
    }),
  };
  Sticker.renderCanvas(rotCanvas, tempTrack, tempSt, { preset: 'rightRail', showRoute: true });
  ok(rightRailRotated, 'rightRail 版式执行 -90° 竖排旋转绘制右侧指标条');

  // ---- 10. 官方 Strava 运动图标 Path2D 矢量渲染测试 ----
  const prevPath2D = globalThis.Path2D;
  try {
    globalThis.Path2D = class MockPath2D {
      constructor(d) { this.d = d; }
    };
    for (const sp of ['cycling', 'running', 'walking', 'hiking', 'swimming', 'workout']) {
      const filledPaths = [];
      const cvSp = {
        width: 0, height: 0,
        getContext: () => ({
          clearRect() {}, save() {}, restore() {}, scale() {}, translate() {}, rotate() {},
          beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
          setLineDash() {}, measureText: s => ({ width: String(s || '').length * 10 }),
          stroke() {},
          fill(arg) { if (arg && typeof arg.d === 'string') filledPaths.push(arg.d); },
          createLinearGradient: () => ({ addColorStop() {} }),
          fillText() {}, strokeText() {},
        }),
      };
      Sticker.renderCanvas(cvSp, { ...tempTrack, sport: sp }, tempSt, { preset: 'tempPill', unit: 'metric' });
      const expectedPaths = sp === 'workout' ? 3 : 1;
      // Strava brand mark calls fill(Path2D) 2 times; sport glyph adds expectedPaths
      ok(filledPaths.length >= 2 + expectedPaths, `Path2D 渲染 ${sp} 官方运动图标 (${filledPaths.length} 条路径)`, filledPaths.length);
    }
  } finally {
    if (prevPath2D === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = prevPath2D;
  }
}

console.log(`\n=== ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
