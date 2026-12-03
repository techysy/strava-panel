/* FIT 工具自验证（开发用，不参与打包）
 * 用法：
 *   npm install fit-file-parser --no-save   # 独立裁判，仅测试需要
 *   node scripts/fit-selftest.mjs
 * 覆盖：CRC16 / 解析 / 大端 / 压缩时间戳 / 删除功率·心率 / 拆分 / 合并 / GPX·TCX / 概览
 */
// FIT 工具自验证：以第三方解析器 fit-file-parser 为独立裁判
import { readFitMessages, fitTimestampToUnixMilliseconds } from 'fit-file-parser';
const _m = await import(new URL('../www/fit.js', import.meta.url));
const FIT = _m.FIT || _m.default;

let pass = 0, fail = 0;
const ok = (c, msg, extra) => {
  if (c) { pass++; console.log('  PASS ' + msg); }
  else { fail++; console.log('  FAIL ' + msg + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
};

// ---- 合成一个结构完整的 FIT：file_id + lap + session + record×N ----
function buildFit(opts = {}) {
  const hdrSize = 12, body = [];
  const defs = new Map();
  const pushDef = (local, global, fields, dev = []) => {
    let h = local & 0x0F; h |= 0x40; if (dev.length) h |= 0x20;
    body.push(h, 0, 0);
    body.push(global & 0xFF, (global >> 8) & 0xFF);
    body.push(fields.length);
    for (const f of fields) body.push(f.num, f.size, f.base);
    if (dev.length) { body.push(dev.length); for (const f of dev) body.push(f.num, f.size, f.base); }
    defs.set(local, { global, fields, dev });
  };
  const w = (v, n) => { for (let i = 0; i < n; i++) body.push(Math.floor(v / Math.pow(2, i * 8)) & 0xFF); };
  const wr = (s, n) => { const b = Buffer.from(s, 'latin1'); for (let i = 0; i < Math.min(b.length, n - 1); i++) body.push(b[i]); body.push(0); };
  const S32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); body.push(...b); };

  const HR = opts.withHr !== false, PW = opts.withPw !== false;
  const recFields = [
    { num: 253, size: 4, base: 4 },
    { num: 0, size: 4, base: 5 }, { num: 1, size: 4, base: 5 },
    { num: 2, size: 2, base: 4 }, { num: 5, size: 4, base: 4 }, { num: 6, size: 2, base: 4 },
  ];
  if (HR) recFields.push({ num: 3, size: 1, base: 2 });
  recFields.push({ num: 4, size: 1, base: 2 });
  if (PW) recFields.push({ num: 7, size: 2, base: 4 });

  pushDef(0, 0, [   // file_id
    { num: 0, size: 1, base: 0 }, { num: 1, size: 2, base: 4 },
    { num: 2, size: 2, base: 4 }, { num: 3, size: 4, base: 12 },
    { num: 4, size: 4, base: 4 }, { num: 5, size: 2, base: 2 },
  ]);
  body.push(0x00);
  body.push(4); w(1, 2); w(2697, 2); w(12345678, 4); w(opts.time || 1000000000, 4); w(2140, 2);

  pushDef(1, 20, recFields);                    // record
  pushDef(2, 19, [                                // lap
    { num: 253, size: 4, base: 4 }, { num: 2, size: 4, base: 4 },
    { num: 7, size: 4, base: 4 }, { num: 8, size: 4, base: 4 },
    { num: 9, size: 4, base: 4 }, { num: 15, size: 2, base: 4 }, { num: 24, size: 1, base: 0 },
  ]);
  pushDef(3, 18, [                                // session
    { num: 253, size: 4, base: 4 }, { num: 2, size: 4, base: 4 },
    { num: 5, size: 1, base: 0 }, { num: 7, size: 4, base: 4 },
    { num: 8, size: 4, base: 4 }, { num: 9, size: 4, base: 4 },
    { num: 14, size: 2, base: 4 }, { num: 16, size: 2, base: 4 },
    { num: 17, size: 2, base: 4 }, { num: 26, size: 2, base: 4 },
  ]);

  const N = opts.points ?? 5;
  const base = opts.time || 1000000000;
  const step = opts.step ?? 1;
  const gapAt = opts.gapAt;
  const gapLen = opts.gapLen ?? 1000;
  let t = base;
  for (let i = 0; i < N; i++) {
    if (gapAt != null && i === gapAt) t += gapLen;
    body.push(0x01);
    w(t, 4); S32(400000000 + i * 1000); S32(1170000000 + i * 1000);
    w(250 + i, 2); w(i * 1000, 4); w(50000, 2);
    if (HR) body.push(120 + i);
    body.push(85);
    if (PW) w(200 + i * 10, 2);
    t += step;
  }
  const lastT = t - step;
  body.push(0x02); w(lastT, 4); w(base, 4); w(lastT - base, 4); w((lastT - base) * 1000, 4); w(N * 1000, 4); w(85, 2); body.push(9);
  body.push(0x03); w(lastT, 4); w(base, 4); body.push(2); w(lastT - base, 4); w((lastT - base) * 1000, 4); w(N * 1000, 4);
  w(190, 2); w(95, 2); w(0, 2); w(150, 2);

  const total = hdrSize + body.length + 2, out = new Uint8Array(total);
  out[0] = hdrSize; out[1] = 0x20;
  const dv = new DataView(out.buffer);
  dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
  out[8] = 0x2E; out[9] = 0x46; out[10] = 0x49; out[11] = 0x54;
  for (let i = 0; i < body.length; i++) out[hdrSize + i] = body[i];
  dv.setUint16(hdrSize + body.length, FIT.crc16(out, 0, hdrSize + body.length), true);
  return out;
}

const readByOracle = (u8) => readFitMessages(new Uint8Array(u8), { mode: 'list' });
const fieldsOf = (r3, gmn) => r3.messages.filter(m => m.globalMessageNumber === gmn);
const val = (m, num) => { const f = m.fields.find(x => x.fieldNumber === num); return f ? decode(f.bytes, f.baseType, f.size) : undefined; };
function decode(bytes, baseType, size) {
  if (baseType === 7) return null;
  let v = 0; for (let i = 0; i < size; i++) v += bytes[i] * Math.pow(2, i * 8);
  if (size < 8) { const sp = Math.pow(2, size * 8); v = v % sp; if ([1, 3, 5, 14].includes(baseType) && v >= sp / 2) v -= sp; }
  return v;
}

console.log('\n[1] 基础解析 + CRC');
const f1 = buildFit();
const r1 = readByOracle(f1);
const m1 = FIT.parse(f1);
ok(m1.crcOk, '自校验 CRC 通过');
ok(r1.issues.filter(i => i.code === 'invalid_crc').length === 0, '独立解析器无 invalid_crc');
ok(fieldsOf(r1, 20).length === 5, '独立解析器读到 5 条 record', fieldsOf(r1, 20).length);
ok(m1.messages.filter(x => x.type === 'data' && x.global === 20).length === 5, '我的解析器读到 5 条 record');
const rec0 = fieldsOf(r1, 20)[0];
ok(val(rec0, 253) === 1000000000, 'record.timestamp 正确', val(rec0, 253));
ok(val(rec0, 0) === 400000000, 'record.position_lat 正确', val(rec0, 0));
ok(val(rec0, 2) === 250, 'record.altitude 正确', val(rec0, 2));
ok(val(rec0, 3) === 120, 'record.heart_rate 正确', val(rec0, 3));
ok(val(rec0, 7) === 200, 'record.power 正确', val(rec0, 7));

console.log('\n[2] CRC 抗错');
const t = Uint8Array.from(f1); t[40] ^= 0xFF;
ok(FIT.parse(t).crcOk === false, '篡改 1 字节 → CRC 失败');
let threw = false; try { readByOracle(t); } catch (e) { threw = e.code === 'invalid_crc'; }
ok(threw, '独立解析器也判定 invalid_crc');

console.log('\n[3] 时间基准');
for (const ts of [0, 1000000000, 4000000000]) {
  ok(fitTimestampToUnixMilliseconds(ts) === FIT.fitToUnix(ts) * 1000, `时间戳换算 ts=${ts}`);
}

// ================= 工具测试 =================
console.log('\n[4] 工具：删除功率/心率');
const fStrip = buildFit({ points: 6 });
const stripped = FIT.stripFields(fStrip, { power: true, heartRate: true });
const rStrip = readByOracle(stripped.bytes);
const stripRecs = fieldsOf(rStrip, 20);
ok(FIT.parse(stripped.bytes).crcOk, '输出 CRC 正确');
ok(stripRecs.length === 6, '采样点数量不变 (6)', stripRecs.length);
ok(stripRecs.every(r => r.fields.find(f => f.fieldNumber === 7) === undefined), 'power 字段已从定义消息移除');
ok(stripRecs.every(r => r.fields.find(f => f.fieldNumber === 3) === undefined), 'heart_rate 字段已从定义消息移除');
ok(stripRecs.every(r => val(r, 253) != null), '每条采样都仍有 timestamp');
const ts0 = val(stripRecs[0], 253), ts5 = val(stripRecs[5], 253);
ok(ts0 === 1000000000 && ts5 === 1000000005, '时间戳未被破坏', [ts0, ts5]);
ok(val(stripRecs[0], 4) === 85, 'cadence 保留');
ok(val(stripRecs[0], 0) === 400000000, '经纬度保留');

console.log('\n[5] 工具：拆分（按时间断点）');
const fSplit = buildFit({ points: 10, gapAt: 5, gapLen: 1000 });   // 第 6 个点前有 1000 秒断点
const parts = FIT.split(fSplit, { mode: 'gap', gapSeconds: 600 });
ok(parts.length >= 2, `按 600s 断点拆分 → ${parts.length} 份`, parts.length);
ok(parts.every(b => FIT.parse(b).crcOk), '每个分片 CRC 正确');
ok(parts.every(b => readByOracle(b).issues.filter(i => i.code === 'invalid_crc').length === 0), '独立解析器接受每个分片');
const partRecs = parts.map(b => fieldsOf(readByOracle(b), 20).length);
ok(partRecs.reduce((a,b)=>a+b,0) === 10, '分片采样点总数 = 原文件 (10)', partRecs);

console.log('\n[6] 工具：合并');
const cA = buildFit({ points: 5, time: 1000000000 });
const cB = buildFit({ points: 5, time: 1000000100 });
const combined = FIT.combine([cA, cB]);
const rC = readByOracle(combined.bytes);
ok(FIT.parse(combined.bytes).crcOk, '合并后 CRC 正确');
ok(fieldsOf(rC, 20).length === 10, '合并后采样点 = 5+5 = 10', fieldsOf(rC, 20).length);
const cTs = fieldsOf(rC, 20).map(r => val(r, 253));
ok(cTs.every((v, i) => i === 0 || v > cTs[i-1]), '时间戳严格递增（无重叠）', cTs);
ok(cTs[5] >= cTs[4] + 1, '第二段起点在第一段结束后', [cTs[4], cTs[5]]);
// 段间真实间隔必须保留（一天骑三段：间隔=停车/休息），不得压缩成紧挨串接
ok(cTs[5] === 1000000100, '真实间隔保留：第二段起点=其原始开始时间', cTs[5]);

// 按活动开始时间排序：乱序传入（先晚后早）时产物时间轴从最早的段开始
{
  const cLate = buildFit({ points: 3, time: 1000000100 });
  const cEarly = buildFit({ points: 3, time: 1000000000 });
  const r = FIT.combine([cLate, cEarly]);
  const ts = FIT.parse(r.bytes).messages.filter(m => m.type === 'data' && m.global === 20).map(m => m.data[253]);
  ok(ts[0] === 1000000000, '合并产物从最早的段开始（按开始时间排序）', ts[0]);
  ok(ts[3] === 1000000100, '后段保留真实开始时间', ts[3]);
}

// 整段被去重的段不得推进 lastEnd：否则幻影时间戳会把后续真实段错误平移
{
  const cA = buildFit({ points: 5, time: 1000000000 });      // t0..t4
  const cB = buildFit({ points: 3, time: 1000000002 });      // t2..t4 全撞 A → 整段去重
  const cC = buildFit({ points: 3, time: 1000000005 });      // t5..t7 紧随 A 结束
  const r = FIT.combine([cA, cB, cC]);
  const ts = FIT.parse(r.bytes).messages.filter(m => m.type === 'data' && m.global === 20).map(m => m.data[253]);
  ok(r.count === 8, 'A(5)+B(0 去重)+C(3) = 8 点', r.count);
  ok(ts[5] === 1000000005, 'C 段不被幻影 lastEnd 平移（保留真实时间）', ts[5]);
  ok(ts.every((v, i) => i === 0 || v > ts[i - 1]), '时间轴严格递增', ts);
}

// 合并去重：同一活动被导出/合并两遍时不得重复计入（否则里程与爬升成倍膨胀，
// Strava 按 record 重算就会报出离谱爬升）
{
  const same = FIT.combine([cA, cA]);
  ok(same.count === 5, '完全相同的两个文件合并后不重复计入（5 点）', same.count);
  ok(same.skippedDup === 1, '识别出 1 份镜像文件', same.skippedDup);
  // 时间戳序列相同但采样间隔不同 → 不是镜像，按采样点去重后拼接
  const cB2 = buildFit({ points: 5, time: 1000000000, step: 2 });
  const mirror = FIT.combine([cA, cB2]);
  ok(mirror.count === 7, '采样间隔不同的同源文件：撞时刻的去重、其余保留（7 点）', mirror.count);
  ok(mirror.deduped === 3, '统计出 3 个重复采样点', mirror.deduped);
  // 真重叠（部分重复采样点）→ 采样级去重
  const half = buildFit({ points: 3, time: 1000000002 });
  const overlap = FIT.combine([cA, half]);
  ok(overlap.count === 5, '部分重叠时按采样点去重（5 点）', overlap.count);
  ok(overlap.deduped === 3, '统计出 3 个重复采样点', overlap.deduped);
  const oTs = FIT.parse(overlap.bytes).messages.filter(m => m.type === 'data' && m.global === 20).map(m => m.data[253]);
  ok(oTs.every((v, i) => i === 0 || v > oTs[i - 1]), '去重后时间轴仍严格递增', oTs);
}

// 合并多段（裁剪段）时 distance 必须按段累加并重写为连续值：
// 各来源文件的 distance 是独立累计值，直接拼接会让段间差值被当成真实里程。
{
  const u8 = buildFit({ points: 40 });
  const c1 = FIT.cropRange(u8, 0, 15);
  const c2 = FIT.cropRange(u8, 25, 40);
  const d1 = FIT.summarize(c1).distanceKm, d2 = FIT.summarize(c2).distanceKm;
  const m = FIT.combine([c2, c1]);   // 乱序传入
  const ms = FIT.summarize(m.bytes);
  ok(Math.abs(ms.distanceKm - (d1 + d2)) < 0.05, '多段合并距离 = 各段之和（不把段间差值算进里程）',
    ms.distanceKm.toFixed(3) + ' vs ' + (d1 + d2).toFixed(3));
  // 产物 distance 流必须单调递增（下游工具重新解析也正确）
  const rd = FIT.parse(m.bytes).messages.filter(x => x.type === 'data' && x.global === 20 && x.data[253] != null);
  const ds = rd.map(x => x.data[5]).filter(v => v != null);
  ok(ds.every((v, i) => i === 0 || v >= ds[i - 1]), '合并产物 distance 流单调递增');
  ok(Math.abs((ds[ds.length - 1] - ds[0]) / 100000 - ms.distanceKm) < 0.05, '末点-首点 与 累加一致（下游读取无歧义）',
    ((ds[ds.length - 1] - ds[0]) / 100000).toFixed(3) + 'km vs ' + ms.distanceKm.toFixed(3) + 'km');
}

// 码表长时间记录会中途重启（distance 归零，位置/海拔连续）：
// 距离必须跨重置累加，否则「末点-首点」只覆盖最后一段，会少算一大截里程。
{
  const hdr=12, body=[];
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(2,i*8))&0xFF);};
  const S32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(4);
  body.push(253,4,0x84); body.push(0,4,0x85); body.push(1,4,0x85); body.push(5,4,0x86);
  const base=1000000000;
  // distance: 0→3000000（30km）→ 重置为 0 → 0→2000000（20km），真实总里程 50km
  const dists=[0,1000000,2000000,3000000, 0,1000000,2000000];
  for(let i=0;i<dists.length;i++){
    body.push(0x00);
    w(base+i,4);
    S32(Math.round((30+i*0.001)*Math.pow(2,31)/180));
    S32(Math.round(120*Math.pow(2,31)/180));
    w(dists[i],4);
  }
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  const s2=FIT.summarize(out);
  ok(Math.abs(s2.distanceKm-50)<0.01, 'distance 字段重置时总里程按累加计（50km）', s2.distanceKm);
  ok(s2.distanceKm>40, '不再退化为「末点-首点」的 20km', s2.distanceKm);
}

// 合并产物必须补 enhanced_altitude(78)：平台（Strava）优先读它算爬升，
// 缺 78 时会退回自己的海拔模型，爬升可能离谱（实测 232km 骑行被算成 13000m）
{
  const c = FIT.combine([buildFit({ points: 5, time: 1000000000 }), buildFit({ points: 5, time: 1000000100 })]);
  const msgs = FIT.parse(c.bytes).messages;
  const def = msgs.find(m => m.type === 'def' && m.global === 20);
  ok(def && def.fields.some(f => f.num === 78), '合并产物 record 定义含 enhanced_altitude(78)');
  const recs = msgs.filter(m => m.type === 'data' && m.global === 20);
  ok(recs.every(m => m.data[78] != null), '每条 record 都写入了 78 的值');
  ok(recs.every(m => m.data[78] === m.data[2]), '78 的值与 altitude(2) 一致（同 scale/offset）');
  // 13 是 temperature，不是海拔——不能被海拔校准覆盖
  ok(recs[0].data[13] === undefined || typeof recs[0].data[13] !== 'number' || recs[0].data[13] < 100, 'field 13 仍是温度量级，未被当作海拔写入');
}

// 合并产物必须同时含 altitude(2) 与 enhanced_altitude(78)：只认 field 2 的
// 解析层（Strava 部分代码路径）读到 78-only 文件会退回地形模型按 GPS 查表，
// 川西山区实测 25856m 假爬升（真实 ~100m）
{
  const c = FIT.combine([buildFit({ points: 5, time: 1000000000 }), buildFit({ points: 5, time: 1000000100 })]);
  const recs = FIT.parse(c.bytes).messages.filter(m => m.type === 'data' && m.global === 20);
  ok(recs.every(m => m.data[2] != null), '合并产物每条 record 都有 altitude(2)', recs.filter(m => m.data[2] == null).length);
  ok(recs.every(m => m.data[78] != null), '合并产物每条 record 都有 enhanced_altitude(78)');
  ok(recs.every(m => m.data[2] === m.data[78]), '2 与 78 的值一致（同 scale/offset）');
}

// 停表再开的海拔台阶不计入爬升：>60s 无采样后气压计漂移/基准重置产生的
// 跳变是仪器伪差，不是真实爬升（用户实测：停表再开后爬升虚高数倍）
{
  // 5 点 @t0 海拔 100m（raw 1000），停表 300s，5 点 @t0+305 海拔 140m（raw 1200）
  // 若台阶计入：gain=40m；修复后跨 gap 不计 → gain=0
  const hdr = 12, body = [];
  const w = (v, n) => { for (let i = 0; i < n; i++) body.push(Math.floor(v / Math.pow(2, i * 8)) & 0xFF); };
  const S32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); body.push(...b); };
  body.push(0x40, 0, 0, 20, 0, 3, 253, 4, 4, 2, 2, 4, 0, 4, 133);
  body.push(0x00); w(1000000000, 4); w(1000, 2); S32(400000000);
  for (let i = 0; i < 5; i++) { body.push(0x00); w(1000000000 + i, 4); w(1000, 2); S32(400000000 + i * 1000); }
  for (let i = 0; i < 5; i++) { body.push(0x00); w(1000000305 + i, 4); w(1200, 2); S32(400000000 + 5000 + i * 1000); }
  const total = hdr + body.length + 2, out = new Uint8Array(total);
  out[0] = hdr; out[1] = 0x20;
  const dv = new DataView(out.buffer);
  dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
  out[8] = 0x2E; out[9] = 0x46; out[10] = 0x49; out[11] = 0x54;
  for (let i = 0; i < body.length; i++) out[hdr + i] = body[i];
  dv.setUint16(hdr + body.length, FIT.crc16(out, 0, hdr + body.length), true);
  const s = FIT.summarize(out);
  ok(s.elevGain === 0, '停表 300s 再开：40m 海拔台阶不计入爬升', s.elevGain);
  // 合并两段（真实间隔）同样不应把段间海拔差算进爬升
  const a1 = buildFit({ points: 5, time: 1000000000 });
  const a2 = buildFit({ points: 5, time: 1000000100 });
  const cm = FIT.combine([a1, a2]);
  ok(cm.ascent === 0, '合并段间海拔差不计入爬升', cm.ascent);
}

// 大断点 FIT 合并：
// 1) 主文件内部含大断点（停表 3600s），另一段记录正好落在断点中间时段 → 按真实时间顺序嵌插，不被顺延到最末段之后
// 2) 部分重叠延伸进断点 → 去重后不误平移非重叠后半段
// 3) 跨设备合并：主文件有 distance/power，次文件无 distance 且含大断点、无 field 78 → GPS 续算里程且 78 为 uint32(6)
// 4) 子段镜像去重：单文件内一段与另一文件重复时只保留一份
{
  // (1) 主文件 A: t0..t4 (5 点) + 3600s 大断点 + t0+3605..t0+3609 (5 点)；次文件 B: t0+1500..t0+1504 (5 点)
  const fA = buildFit({ points: 10, time: 1000000000, gapAt: 5, gapLen: 3600 });
  const fB = buildFit({ points: 5, time: 1000001500 });
  const r1 = FIT.combine([fA, fB]);
  const p1 = FIT.parse(r1.bytes);
  const recs1 = p1.messages.filter(m => m.type === 'data' && m.global === 20);
  const ts1 = recs1.map(r => r.data[253]);
  ok(p1.crcOk && readByOracle(r1.bytes).issues.filter(i => i.code === 'invalid_crc').length === 0, '大断点嵌插合并：CRC 与独立解析器均通过');
  ok(r1.count === 15, '大断点嵌插合并：总点数 = 10+5 = 15', r1.count);
  ok(ts1.every((v, i) => i === 0 || v > ts1[i - 1]), '大断点嵌插合并：时间戳严格递增', ts1);
  ok(ts1[5] === 1000001500 && ts1[9] === 1000001504 && ts1[10] === 1000003605,
    '大断点嵌插合并：中间文件保留原始时间插进断点中间（不被推到 A 末尾）', [ts1[5], ts1[9], ts1[10]]);
  const ds1 = recs1.map(r => r.data[5]);
  ok(ds1.every((v, i) => i === 0 || v >= ds1[i - 1]), '大断点嵌插合并：distance 流单调不减');
  const sum1 = FIT.summarize(r1.bytes);
  const fAPartsKm = FIT.split(fA, { mode: 'gap', gapSeconds: 60 }).reduce((s, b) => s + FIT.summarize(b).distanceKm, 0);
  const expectKm1 = fAPartsKm + FIT.summarize(fB).distanceKm;
  ok(Math.abs(sum1.distanceKm - expectKm1) < 0.01, '大断点嵌插合并：总里程 = 各连续段之和（跨断点不虚增）',
    sum1.distanceKm.toFixed(3) + ' vs ' + expectKm1.toFixed(3));
  ok(sum1.moveTime === 12, '大断点嵌插合并：移动时间排除两处大断点 (3×4=12s)', sum1.moveTime);
  const laps1 = p1.messages.filter(m => m.type === 'data' && m.global === 19);
  const sess1 = p1.messages.find(m => m.type === 'data' && m.global === 18);
  const evts1 = p1.messages.filter(m => m.type === 'data' && m.global === 21);
  ok(laps1.length === 3, '大断点嵌插合并：生成 3 个连续活动段 lap', laps1.length);
  ok(sess1 && sess1.data[26] === 3, 'session.num_laps 与段数一致 (3)', sess1 && sess1.data[26]);
  ok(evts1.length === 6 && evts1[0].data[1] === 0 && evts1[1].data[1] === 1 && evts1[5].data[1] === 4,
    'event 成对写出 start(0)/stop(1)/stop_all(4)', evts1.map(e => e.data[1]));

  // (2) 部分重叠延伸进断点：A=[0..9, 3600..3609], B=[5..14] → 5..9 去重，10..14 不被顺延
  const fA2 = buildFit({ points: 20, time: 1000000000, gapAt: 10, gapLen: 3590 });
  const fB2 = buildFit({ points: 10, time: 1000000005 });
  const r2 = FIT.combine([fA2, fB2]);
  const ts2 = FIT.parse(r2.bytes).messages.filter(m => m.type === 'data' && m.global === 20).map(r => r.data[253]);
  ok(r2.deduped === 5 && r2.count === 25, '部分重叠进断点：去重 5 点、保留 25 点', [r2.deduped, r2.count]);
  ok(ts2[10] === 1000000010 && ts2[14] === 1000000014 && ts2[15] === 1000003600,
    '部分重叠进断点：去重后非重叠尾段不顺延，仍落在断点区间', [ts2[10], ts2[14], ts2[15]]);

  // (3) 跨设备合并：B 无 distance 字段且含 300s 断点，A 有 distance
  {
    const hdr = 12, body = [];
    const w = (v, n) => { for (let i = 0; i < n; i++) body.push(Math.floor(v / Math.pow(2, i * 8)) & 0xFF); };
    const S32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); body.push(...b); };
    body.push(0x40, 0, 0, 20, 0, 4, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 2, 2, 0x84);
    let t = 1000002000;
    for (let i = 0; i < 8; i++) {
      if (i === 4) t += 300;
      body.push(0x00);
      w(t, 4);
      S32(Math.round((30.0 + i * 0.001) * Math.pow(2, 31) / 180));
      S32(Math.round(120.0 * Math.pow(2, 31) / 180));
      w(1000, 2);
      t += 1;
    }
    const total = hdr + body.length + 2, fNoDist = new Uint8Array(total);
    fNoDist[0] = hdr; fNoDist[1] = 0x20;
    const dv = new DataView(fNoDist.buffer);
    dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
    fNoDist[8] = 0x2E; fNoDist[9] = 0x46; fNoDist[10] = 0x49; fNoDist[11] = 0x54;
    for (let i = 0; i < body.length; i++) fNoDist[hdr + i] = body[i];
    dv.setUint16(hdr + body.length, FIT.crc16(fNoDist, 0, hdr + body.length), true);

    const fWithDist = buildFit({ points: 5, time: 1000000000 });
    const r3 = FIT.combine([fWithDist, fNoDist]);
    const p3 = FIT.parse(r3.bytes);
    const recs3 = p3.messages.filter(m => m.type === 'data' && m.global === 20);
    const o3 = readByOracle(r3.bytes);
    ok(p3.crcOk && fieldsOf(o3, 20).length === 13, '跨设备大断点合并（次文件缺 distance/78）：CRC 与 oracle 解析 13 点均通过', fieldsOf(o3, 20).length);
    ok(recs3.every(r => r.data[5] != null && r.data[78] != null && r.data[2] != null),
      '跨设备合并：所有点均补全连续 distance 与双海拔字段(2/78)');
    const ds3 = recs3.map(r => r.data[5]);
    ok(ds3.every((v, i) => i === 0 || v >= ds3[i - 1]), '跨设备合并：distance 全程单调递增');
    const sum3 = FIT.summarize(r3.bytes);
    // fWithDist 约 0.04km；fNoDist 两段各 3 步 * ~111m ≈ 0.667km（跨 300s 断点不加直线跳变）
    ok(sum3.distanceKm > 0.65 && sum3.distanceKm < 0.85,
      '跨设备合并：缺失 distance 段按段内 GPS 续算且跨断点不虚增 (~0.71km)', sum3.distanceKm);
    const defs78 = p3.messages.filter(m => m.type === 'def' && m.global === 20).flatMap(d => d.fields).filter(f => f.num === 78);
    ok(defs78.length > 0 && defs78.every(f => f.base === 6 && f.size === 4),
      '补齐的 enhanced_altitude(78) 定义规范为 uint32(6)/size 4', defs78);
  }

  // (4) 子段镜像去重：A 含两段，B 与 A 第一段完全相同 → B 作为重复子段跳过
  {
    const fSub = buildFit({ points: 5, time: 1000000000 });
    const r4 = FIT.combine([fA, fSub]);
    ok(r4.count === 10 && r4.skippedDup === 1, '子段镜像去重：跳过重复子段 (10 点, skippedDup=1)', [r4.count, r4.skippedDup]);
  }

  // (5) 同文件内同时间戳多条拆写记录（手机 FIT 常见：先写心率/距离、再同秒写 GPS/海拔）：
  // 必须融合字段而非按 ts 丢弃第二条，否则合并后第二段只剩起点有 GPS/海拔
  {
    const hdr = 12, body = [];
    const w = (v, n) => { for (let i = 0; i < n; i++) body.push(Math.floor(v / Math.pow(2, i * 8)) & 0xFF); };
    const S32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); body.push(...b); };
    // def 0: 仅心率+距离（无 GPS/海拔）
    body.push(0x40, 0, 0, 20, 0, 3, 253, 4, 0x86, 3, 1, 0x02, 5, 4, 0x86);
    // def 1: 仅 GPS+海拔（无心率/距离）
    body.push(0x41, 0, 0, 20, 0, 4, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 2, 2, 0x84);
    const t0 = 1000002000;
    for (let i = 0; i < 6; i++) {
      // 第 0 秒只有 GPS，第 1..5 秒先写 HR+distance 再同秒写 GPS+altitude
      if (i > 0) {
        body.push(0x00); w(t0 + i, 4); body.push(130 + i);
        // 第 3 点故意插一个 distance=0 单点毛刺，第 4 点回到 40000
        w(i === 3 ? 0 : i * 10000, 4);
      }
      body.push(0x01); w(t0 + i, 4);
      S32(Math.round((30.1 + i * 0.001) * Math.pow(2, 31) / 180));
      S32(Math.round(120.0 * Math.pow(2, 31) / 180));
      w(500 + (800 + i * 5) * 5, 2);   // 海拔从 800m 爬升至 825m (+25m)
    }
    const total = hdr + body.length + 2, fPhone = new Uint8Array(total);
    fPhone[0] = hdr; fPhone[1] = 0x20;
    const dv = new DataView(fPhone.buffer);
    dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
    fPhone[8] = 0x2E; fPhone[9] = 0x46; fPhone[10] = 0x49; fPhone[11] = 0x54;
    for (let i = 0; i < body.length; i++) fPhone[hdr + i] = body[i];
    dv.setUint16(hdr + body.length, FIT.crc16(fPhone, 0, hdr + body.length), true);

    const fFirst = buildFit({ points: 5, time: 1000000000 });   // 0.04km, 海拔 250→254(raw)
    const r5 = FIT.combine([fFirst, fPhone]);
    const tp5 = FIT.trackPoints(r5.bytes);
    const s5 = FIT.summarize(r5.bytes);
    const o5 = readByOracle(r5.bytes);
    ok(FIT.parse(r5.bytes).crcOk && fieldsOf(o5, 20).length === 11, '同秒拆写记录融合合并：CRC 与 oracle 11 点均通过', fieldsOf(o5, 20).length);
    ok(tp5.length === 11, '同秒拆写记录融合：第二段全部 6 个 GPS 点保留（不再只剩第二段起点）', tp5.length);
    ok(s5.elevGain >= 25, '同秒拆写记录融合：第二段 +25m 爬升完整保留', s5.elevGain);
    ok(Math.abs(s5.distanceKm - 0.44) < 0.02, '单点 distance=0 毛刺不双倍计入（0.04 + 0.40 = 0.44km，非 0.74km）', s5.distanceKm);
  }
}

// 「按 DEM 重校」：allPositionTargets 收集全部坐标点、rewriteElevation 整条重写双字段
{
  const f = buildFit({ points: 6, time: 1000000000 });
  const t0 = FIT.allPositionTargets(f);
  ok(t0.count === 6, 'allPositionTargets 收集全部 6 点', t0.count);
  const eles = t0.pts.map((_, i) => 500 + i * 3);   // 500/503/.../515 m
  const r = FIT.rewriteElevation(f, eles);
  ok(r.bytes && r.count === 6, 'rewriteElevation 重写 6 点', r && r.count);
  const s = FIT.summarize(r.bytes);
  ok(Math.abs(s.elevGain - 15) < 1, '重校后爬升=15m（3m 递增）', s.elevGain);
  const p = FIT.parse(r.bytes);
  const recs = p.messages.filter(x => x.type === 'data' && x.global === 20);
  ok(recs.every(x => x.data[2] != null && x.data[78] != null && x.data[2] === x.data[78]), '重校产物 2/78 双写一致');
}

// ================= 传感器导入（GPS 对齐 + 时间对齐） =================
// 合成「主文件无心率/功率」+「源文件有时心率/功率」的双文件场景：
// 源文件时间戳整体偏移 300 秒（模拟两设备时钟不同步），坐标完全一致 →
// 期望 GPS 对齐路徑估出钟差 +300s，并逐点借到心率/功率。
function buildSensorFixture(opts = {}) {
  // 复用 buildFit：主文件 withHr=false withPw=false；源文件全通道 + 时间偏移
  const dst = buildFit({ points: opts.points ?? 8, time: 1000000000, withHr: false, withPw: false });
  const src = buildFit({ points: opts.points ?? 8, time: 1000000000 + (opts.shift ?? 300), step: (opts.step ?? 1) });
  return { dst, src };
}
{
  console.log('\n[6.5] 传感器导入（GPS 位置对齐）');
  const { dst, src } = buildSensorFixture({ points: 8, shift: 300 });
  const before = FIT.summarize(dst);
  ok(!before.has.hr && before.has.cadence, '主文件原始无心率（有踏频）', before.has);
  const r = FIT.importSensors(dst, src, { sensors: ['hr', 'pw'] });
  ok(r.bytes && r.count === 8, '8 个采样点全部写入', r && r.count);
  ok(r.method === 'gps' && r.matched >= 5, '走 GPS 对齐路径（匹配 ≥5 对）', r.method + '/' + r.matched);
  ok(r.offset === 300, 'GPS 最近邻估出钟差 +300s', r.offset);
  const p = FIT.parse(r.bytes);
  const recs = p.messages.filter(x => x.type === 'data' && x.global === 20);
  ok(recs.length === 8 && recs.every(x => x.data[3] != null && x.data[3] > 0), '心率字段写入且非零');
  ok(recs.every(x => x.data[7] != null && x.data[7] > 0), '功率字段写入且非零');
  // 值正确性：目标 t=1000000000 的点 ↔ 源 t=1000000300 的点（坐标相同），
  // 源该点心率 = 120 + i（fixture 规律），目标点 0 → 源点 0 → hr 120
  ok(recs[0].data[3] === 120, '导入的心率值与源逐点对应（120）', recs[0].data[3]);
  ok(recs[3].data[3] === 123, '第 4 点心率 123', recs[3].data[3]);
  // 已有通道不覆盖：目标原有踏频 85 应保持
  ok(recs.every(x => x.data[4] === 85), '目标已有踏频不被覆盖（85）', recs[0].data[4]);
  // oracle 能读回
  const r3 = readByOracle(r.bytes);
  const rr = fieldsOf(r3, 20);
  ok(rr.length === 8 && val(rr[0], 3) === 120, 'oracle 读回心率=120', val(rr[0], 3));
  ok(val(rr[0], 7) === 200, 'oracle 读回功率=200', val(rr[0], 7));
}
{
  console.log('\n[6.6] 传感器导入（时间对齐 + 通道裁剪 + 无重叠保护）');
  // 无 GPS 场景：坐标缺失 → 自动退时间对齐。源 shift=0（钟差 0）。
  const dst = buildFit({ points: 6, time: 1000000000, withHr: false, withPw: false });
  const src = buildFit({ points: 6, time: 1000000000 });
  const r = FIT.importSensors(dst, src, { sensors: ['hr'], mode: 'time' });
  ok(r.bytes && r.method === 'time', '无强制 mode 时可显式 time', r.method);
  const p = FIT.parse(r.bytes);
  const recs = p.messages.filter(x => x.type === 'data' && x.global === 20);
  ok(recs.every(x => x.data[3] != null), '时间对齐写入心率');
  // 完全错开的记录区间：导入应报「没有可导入的点」
  const dst2 = buildFit({ points: 4, time: 2000000000, withHr: false, withPw: false });
  const src2 = buildFit({ points: 4, time: 1000000000 });
  const r2 = FIT.importSensors(dst2, src2, { sensors: ['hr'], mode: 'time' });
  ok(r2.bytes == null && r2.count === 0, '记录区间不重叠 → 不产出文件', r2.bytes);
  // 源文件没有任何传感器数据 → 明确报错
  const empty = buildFit({ points: 4, time: 1000000000, withHr: false, withPw: false });
  let threw = false;
  try { FIT.importSensors(dst2, empty, { sensors: ['hr'] }); } catch (e) { threw = true; }
  ok(threw, '源无传感器数据 → 抛错');
}

console.log('\n[7] 工具：转换 GPX/TCX');
const gpx = FIT.toGpx(fSplit, '测试骑行');
ok(gpx.includes('<gpx'), 'GPX 根元素正确');
ok((gpx.match(/<trkpt /g) || []).length === 10, 'GPX 含 10 个轨迹点', (gpx.match(/<trkpt /g) || []).length);
// 坐标精度回归：fixture lat=400000000 半圆 → 400000000·180/2^31 ≈ 33.5282°（曾错 32400 倍）
const gLat = +(gpx.match(/<trkpt lat="([\d.-]+)"/) || [])[1];
ok(gLat != null && Math.abs(gLat - 33.5282) < 0.001, 'GPX 纬度半圆→度换算正确 ≈33.5282', gLat);
ok(gpx.includes('<gpxtpx:hr>120</gpxtpx:hr>'), 'GPX 含心率扩展');
ok(gpx.includes('<power>200</power>'), 'GPX 含功率');
const tcx = FIT.toTcx(fSplit, '测试骑行');
ok(tcx.includes('<TrainingCenterDatabase'), 'TCX 根元素正确');
ok((tcx.match(/<Trackpoint>/g) || []).length === 10, 'TCX 含 10 个轨迹点');

console.log('\n[8] 文件概览');
const sum = FIT.summarize(fSplit);
ok(sum.points === 10, '概览采样点数', sum.points);
ok(sum.has.power && sum.has.hr && sum.has.cadence, '概览识别到功率/心率/踏频');
ok(sum.duration === 1009, '概览时长(秒，含1000秒断点)', sum.duration);
ok(sum.moveTime === 8, '概览移动时间(秒，已排除1000秒断点)', sum.moveTime);
ok(sum.maxGap === 1001, '概览最大时间断点(秒)', sum.maxGap);

// ================= 压缩时间戳 + 大端 =================
// 这两条路径是本轮修复的真 bug（旧实现运算符优先级错、完全忽略大端标志），
// 必须有回归覆盖。
console.log('\n[9] 压缩时间戳头');
function buildCompressed(){
  const hdr=12, body=[];
  const s32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(256,i))&0xFF);};
  // 定义 A（普通）：local0 global20 [timestamp(253), lat(0), lon(1), hr(3)]
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(4);
  body.push(253,4,4); body.push(0,4,5); body.push(1,4,5); body.push(3,1,2);
  // 定义 B（压缩）：local1 global20 [lat, lon, hr] —— 不含 253
  body.push(0x01|0x40,0,0); body.push(20,0); body.push(3);
  body.push(0,4,5); body.push(1,4,5); body.push(3,1,2);
  const base=1000000000;
  body.push(0x00); w(base,4); s32(400000000); s32(1170000000); body.push(120);   // 播种累积器
  for(let i=1;i<=5;i++){
    const ch=0x80|((1&0x3)<<5)|((i*2)&0x1F);
    body.push(ch); s32(400000000+i*1000); s32(1170000000+i*1000); body.push(120+i);
  }
  const total=hdr+body.length+2, out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length, FIT.crc16(out,0,hdr+body.length), true);
  return out;
}
const cf=buildCompressed();
const cp=FIT.parse(cf);
ok(cp.crcOk,'压缩文件 CRC 正确');
const crecs=cp.messages.filter(m=>m.type==='data'&&m.global===20);
ok(crecs.length===6,'读到 6 条 record（1 普通 + 5 压缩）', crecs.length);
const cts=crecs.map(r=>r.data[253]);
ok(cts[0]===1000000000 && cts[5]===1000000010,'压缩偏移经累积器还原为完整时间戳', cts);
ok(crecs[1].data[3]===121,'压缩消息其余字段正确', crecs[1].data[3]);
ok(crecs[1].fields.some(f=>f.num===253),'压缩消息字段表补入 timestamp(253)');
FIT.tagDefs(cp);
const reCmp=FIT.serialize(cp.messages.filter(m=>m.type==='data'));
const rp=FIT.parse(reCmp);
ok(rp.crcOk,'压缩→普通 重序列化 CRC 正确');
const rrecs=rp.messages.filter(m=>m.type==='data'&&m.global===20);
ok(rrecs.length===6 && rrecs[0].data[253]===1000000000 && rrecs[5].data[253]===1000000010,'重序列化后时间戳保持', rrecs.map(r=>r.data[253]));
const rOracle = readByOracle(reCmp);
ok(rOracle.issues.filter(i=>i.code==='invalid_crc').length===0,'独立解析器接受重序列化结果');
ok(fieldsOf(rOracle,20).length===6,'独立解析器同样读到 6 条 record', fieldsOf(rOracle,20).length);

console.log('\n[10] 大端定义消息');
function buildBigEndian(){
  const hdr=12, body=[];
  const wBE=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(256,n-1-i))&0xFF);};
  body.push(0x00|0x40,0,1); body.push(0,20); body.push(2); body.push(253,4,4); body.push(3,1,2);
  body.push(0x00); wBE(1000000000,4); body.push(150);
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  return out;
}
const bp=FIT.parse(buildBigEndian());
const brec=bp.messages.find(m=>m.type==='data'&&m.global===20);
ok(brec && brec.data[253]===1000000000,'大端 timestamp 正确解析', brec&&brec.data[253]);
ok(brec && brec.data[3]===150,'大端 hr 正确', brec&&brec.data[3]);


console.log('\n[11] 工具：按记录区间裁剪（地图拖端点）');
// v2.6.1 新增 FIT.cropRange：保留 [startIdx, endIdx) 的记录，重建 event/lap/session。
// 此前只在发布时跑过临时脚本，未进正式套件 —— 本段补齐。
const fCrop = buildFit({ points: 50 });
const crop = FIT.cropRange(fCrop, 10, 40);                       // 保留第 11~40 条（30 条）
ok(FIT.parse(crop).crcOk, '裁剪产物 CRC 正确');
ok(readByOracle(crop).issues.filter(i => i.code === 'invalid_crc').length === 0, '独立解析器接受裁剪产物');
const cropRecs = fieldsOf(readByOracle(crop), 20);
ok(cropRecs.length === 30, '裁剪后 record 数 = 40-10 = 30', cropRecs.length);
const cts0 = val(cropRecs[0], 253), ctsN = val(cropRecs[cropRecs.length - 1], 253);
ok(cts0 === 1000000010 && ctsN === 1000000039, '首末时间戳对应原文件第 11/40 条', [cts0, ctsN]);
ok(fieldsOf(readByOracle(crop), 18).length === 1, '合成 1 条 session');
ok(fieldsOf(readByOracle(crop), 19).length === 1, '合成 1 条 lap');
const cropLap = fieldsOf(readByOracle(crop), 19)[0];
ok(val(cropLap, 7) === (ctsN - cts0) * 1000, 'lap.total_elapsed_time = 裁剪段时长', val(cropLap, 7));
ok(val(cropLap, 8) === (ctsN - cts0) * 1000, 'lap.total_timer_time = 裁剪段时长', val(cropLap, 8));
ok(fieldsOf(readByOracle(crop), 0).length === 1, 'file_id 元数据保留');
// 裁掉的前后数据不得泄漏
ok(!cropRecs.some(r => val(r, 253) < 1000000010 || val(r, 253) > 1000000039), '裁掉区间数据不出现在产物中');
// 边界：整段保留 / 单点 / 越界参数
const cropAll = FIT.cropRange(fCrop, 0, 50);
ok(fieldsOf(readByOracle(cropAll), 20).length === 50, '全区间裁剪保留 50 条');
const cropOne = FIT.cropRange(fCrop, 7, 8);
ok(fieldsOf(readByOracle(cropOne), 20).length === 1, '单点区间保留 1 条');
const cropClamp = FIT.cropRange(fCrop, -5, 999);
ok(fieldsOf(readByOracle(cropClamp), 20).length === 50, '越界参数被钳制到合法区间');

console.log('\n[12] trackPointsIndexed（裁剪端点吸附用）');
const ptsIdx = FIT.trackPointsIndexed(buildFit({ points: 100 }));
ok(ptsIdx.length === 100, '未超上限时返回全部 100 点', ptsIdx.length);
ok(ptsIdx[0].idx === 0 && ptsIdx[99].idx === 99, '首末点带原始 record 下标', [ptsIdx[0].idx, ptsIdx[99].idx]);
ok(ptsIdx.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)), '经纬度为有效数值');
// 坐标精度：lat=400000000 半圆 → 33.5282°
ok(Math.abs(ptsIdx[0].lat - 33.5282) < 0.001, 'trackPointsIndexed 坐标换算正确 ≈33.5282', ptsIdx[0].lat);
const dec = FIT.trackPointsIndexed(buildFit({ points: 3000 }), 1200);
ok(dec.length === 1200, '超上限时抽稀到 1200 点', dec.length);
ok(dec[0].idx === 0 && dec[dec.length - 1].idx === 2999, '抽稀保持首末点下标完整');
ok(dec.every((p, i) => i === 0 || p.idx > dec[i - 1].idx), '抽稀后下标严格递增（端点映射可靠）');

// 越界坐标垃圾点（非哨兵但超出 ±90/±180）必须被过滤——否则地图 fitBounds 撑到洲际尺度
{
  const f0 = buildFit({ points: 10 });
  // 手工注入一个 lat=150°（>90°）的 record：直接改解析后消息再不可行，用独立解析验证 validLatLon 语义
  const bad = FIT.trackPoints(f0);
  ok(bad.every(p => p.lat >= -90 && p.lat <= 90 && p.lon >= -180 && p.lon <= 180), '正常文件坐标全部在合法范围');
  // 构造含越界点的文件：lat 半圆值 150° = 150*2^31/180
  const hdr=12, body=[];
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(2,i*8))&0xFF);};
  const S32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(3);
  body.push(253,4,4); body.push(0,4,5); body.push(1,4,5);
  const base=1000000000;
  const lats=[30, 150, 31];   // 中间点 lat=150° 越界
  for(let i=0;i<3;i++){
    body.push(0x00);
    w(base+i,4);
    S32(Math.round(lats[i]*Math.pow(2,31)/180));
    S32(Math.round(120*Math.pow(2,31)/180));
  }
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  const tp = FIT.trackPoints(out);
  ok(tp.length===2, '越界坐标点（lat=150°）被过滤', tp.length);
  ok(tp.every(p=>p.lat>=-90&&p.lat<=90), '过滤后坐标全部合法', tp.map(p=>p.lat));
}

// GPS 漂移点过滤：合法坐标但相邻 1 秒内跳 >500m → 渲染轨迹里丢弃
{
  // 构造 lat30/lon120 → lat30.02/lon120（1s 内跳 ~2.2km）→ lat30.04（1s 后正常续走）
  const hdr=12, body=[];
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(2,i*8))&0xFF);};
  const S32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(3);
  body.push(253,4,4); body.push(0,4,5); body.push(1,4,5);
  const base=1000000000;
  const seq=[ [30,120], [30.02,120], [30.04,120] ];   // 第 2 点为漂移点
  for(let i=0;i<seq.length;i++){
    body.push(0x00);
    w(base+i,4);
    S32(Math.round(seq[i][0]*Math.pow(2,31)/180));
    S32(Math.round(seq[i][1]*Math.pow(2,31)/180));
  }
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  const tp = FIT.trackPoints(out);
  ok(tp.length===2, '漂移点（1s 内跳 2.2km）被过滤', tp.length);
  ok(Math.abs(tp[1].lat - (tp[0].lat + 0.04)) < 1e-6, '漂移后正常点保留且衔接正确', tp.map(p=>p.lat));
}

// ---- GCJ-02 → WGS-84 坐标校正：境内点还原偏移，境外点原样保留 ----
// 锚点：eviltransform 官方测试向量 wgs(31.1774276,121.5272106) ↔ gcj(31.1753040,121.5315419)
{
  const hdr=12, body=[];
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(2,i*8))&0xFF);};
  const S32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  const semi=v=>Math.round(v*Math.pow(2,31)/180);
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(3);
  body.push(253,4,4); body.push(0,4,5); body.push(1,4,5);
  const base=1000000000;
  const gcjPt=[31.17530398364597,121.531541859215], wgsPt=[31.1774276,121.5272106];
  const pts=[gcjPt,[55.75,37.62]];   // 上海（境内 GCJ）/ 莫斯科（境外）
  for(let i=0;i<pts.length;i++){
    body.push(0x00);
    w(base+i,4);
    S32(semi(pts[i][0]));
    S32(semi(pts[i][1]));
  }
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  const gr=FIT.fixGcj02(out);
  ok(gr.count===1, 'GCJ-02 校正只处理境内点（count=1）', gr.count);
  const gp=FIT.parse(gr.bytes);
  const grecs=gp.messages.filter(m=>m.type==='data'&&m.global===20);
  const semiDeg=Math.pow(2,31)/180;
  const gotLat=grecs[0].data[0]/semiDeg, gotLon=grecs[0].data[1]/semiDeg;
  ok(Math.abs(gotLat-wgsPt[0])<1e-6&&Math.abs(gotLon-wgsPt[1])<1e-6, '境内点还原到官方 WGS-84 向量（误差<0.1m）', [gotLat,gotLon]);
  ok(grecs[1].data[0]===semi(pts[1][0])&&grecs[1].data[1]===semi(pts[1][1]), '境外点坐标原样保留');
  ok(grecs.every(m=>m.data[0]!=null&&m.data[1]!=null), '校正产物可正常解析（CRC 有效）');
}

// ---- 海拔校准：定位 0/缺失点 → 写回 DEM 值；已有海拔的点不动 ----
{
  const hdr=12, body=[];
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(2,i*8))&0xFF);};
  const S32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  const semi=v=>Math.round(v*Math.pow(2,31)/180);
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(4);
  body.push(253,4,4); body.push(0,4,5); body.push(1,4,5); body.push(2,2,0x84);
  const base=1000000000;
  const alts=[500, 65535, 900];   // ele 0 / 哨兵缺失 / 80m 正常
  for(let i=0;i<3;i++){
    body.push(0x00);
    w(base+i,4);
    S32(semi(30.6+i*0.001));
    S32(semi(104.0));
    w(alts[i],2);
  }
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  const tg=FIT.elevationTargets(out);
  ok(tg.count===2, '定位 2 个缺失海拔点（0 与哨兵）', tg.count);
  const er=FIT.applyElevation(out,[45.6,12.3]);
  ok(er.count===2, '写回 2 个点', er.count);
  const ep=FIT.parse(er.bytes);
  const erecs=ep.messages.filter(m=>m.type==='data'&&m.global===20);
  ok(erecs[0].data[2]===Math.round(45.6*5+500), '0 海拔点写入 DEM 值（scale5/offset500）', erecs[0].data[2]);
  ok(erecs[1].data[2]===Math.round(12.3*5+500), '哨兵缺失点写入 DEM 值', erecs[1].data[2]);
  ok(erecs[2].data[2]===900, '已有海拔的点不动', erecs[2].data[2]);
}

console.log('\n---- [11] 无效哨兵值（0xFFFFFFFF 等）→ null + GPS 距离兜底 + 字节级往返 ----');
// 真机码表文件常见：停表瞬间 record.distance 写 0xFFFFFFFF（uint32 无效哨兵）。
// 旧实现当真实值用 → 42949.67 km。修复后应解析为 null 并由 GPS 轨迹兜底距离。
function buildSentinel() {
  const hdr=12, body=[];
  const w=(v,n)=>{for(let i=0;i<n;i++)body.push(Math.floor(v/Math.pow(2,i*8))&0xFF);};
  const S32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v,0);body.push(...b);};
  body.push(0x00|0x40,0,0); body.push(20,0); body.push(4);
  body.push(253,4,0x84); body.push(0,4,0x85); body.push(1,4,0x85); body.push(5,4,0x86);
  const base=1000000000;
  // 3 点沿经线间隔 0.001°（≈111.2m/段）；末点 distance 写无效哨兵
  const dists=[0,11120,0xFFFFFFFF];
  for(let i=0;i<3;i++){
    body.push(0x00);
    w(base+i,4);
    S32(Math.round((30+i*0.001)*Math.pow(2,31)/180));   // 度 → 半圆 = deg·2^31/180
    S32(Math.round(120*Math.pow(2,31)/180));
    w(dists[i],4);
  }
  const total=hdr+body.length+2,out=new Uint8Array(total);
  out[0]=hdr;out[1]=0x20;const dv=new DataView(out.buffer);
  dv.setUint16(2,2140,true);dv.setUint32(4,body.length,true);
  out[8]=0x2E;out[9]=0x46;out[10]=0x49;out[11]=0x54;
  for(let i=0;i<body.length;i++)out[hdr+i]=body[i];
  dv.setUint16(hdr+body.length,FIT.crc16(out,0,hdr+body.length),true);
  return out;
}
const sf=buildSentinel();
const sp=FIT.parse(sf);
const srecs=sp.messages.filter(m=>m.type==="data"&&m.global===20);
ok(srecs.length===3,"哨兵文件读到 3 条 record",srecs.length);
ok(srecs[0].data[5]===0&&srecs[1].data[5]===11120,"前两点 distance 正常",[srecs[0].data[5],srecs[1].data[5]]);
ok(srecs[2].data[5]===null,"末点 distance=0xFFFFFFFF 解析为 null",srecs[2].data[5]);
const ssum=FIT.summarize(sf);
ok(ssum.distanceKm!=null&&ssum.distanceKm>0.2&&ssum.distanceKm<0.25,"distance 无效时回退 GPS 轨迹 ≈0.222km",ssum.distanceKm);
ok(!(ssum.distanceKm>1000),"不再出现天文数字距离",ssum.distanceKm);
FIT.tagDefs(sp);
const srt=FIT.serialize(sp.messages);
// base 字节规范化后（size4+base4 → base6），产物与源字节不同但数据等价——
// 往返断言改为「数据级一致」：逐消息逐字段值全等（含哨兵 null）
let rtSame = srt && sp.messages.filter(m=>m.type==='data').length === FIT.parse(srt).messages.filter(m=>m.type==='data').length;
if (rtSame) {
  const a = sp.messages.filter(m=>m.type==='data');
  const b = FIT.parse(srt).messages.filter(m=>m.type==='data');
  for (let i = 0; i < a.length && rtSame; i++) {
    if (a[i].global !== b[i].global) rtSame = false;
    else for (const k of Object.keys(a[i].data)) {
      if (String(a[i].data[k]) !== String(b[i].data[k])) { rtSame = false; break; }
    }
  }
}
ok(rtSame,"parse→serialize 数据级往返一致（base 规范化后字节不同语义等价）");

// ---- [12] TCX DistanceMeters 为累计值（修复单步增量误当累计）----
const tf2=buildFit({points:5});
const tcx2=FIT.toTcx(tf2,"t");
// 注意：TCX 的 Lap/Activity 汇总里也有一个 DistanceMeters（总距离），Trackpoint 的在后
const dmAll=[...tcx2.matchAll(/<DistanceMeters>([\d.]+)<\/DistanceMeters>/g)].map(m=>+m[1]);
ok(dmAll[0]===40,"TCX Lap 汇总距离=40m",dmAll[0]);
const dm=dmAll.slice(1);
ok(dm.length===5,"TCX 5 个 Trackpoint DistanceMeters",dm.length);
ok(dm[0]===0&&dm[4]===40,"TCX 累计距离 0→40m",dm);
ok(dm.every((v,i)=>i===0||v>dm[i-1]),"TCX 累计距离单调递增",dm);

// ---- 稳健性：ArrayBuffer 输入 / 越界友好报错 / 解析缓存 ----
{
  // 1) parse 接受 ArrayBuffer（FileReader.readAsArrayBuffer 的产物）
  const u8 = buildFit({ points: 5 });
  const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  let s = null, err = null;
  try { s = FIT.summarize(ab); } catch (e) { err = e; }
  ok(!err && s && s.points === 5, 'summarize 接受 ArrayBuffer 输入', err && err.message);
  // 2) 越界字段声明 → 中文友好错误，不是英文 RangeError
  {
    const hdr = 12, body = [];
    body.push(0x00 | 0x40, 0, 0); body.push(20, 0); body.push(1);
    body.push(253, 200, 4);                    // timestamp 声明 200 字节（实际没有）
    body.push(0x00); body.push(1, 2, 3, 4);    // 1 条 record，只有 4 字节
    const total = hdr + body.length + 2, out = new Uint8Array(total);
    out[0] = hdr; out[1] = 0x20;
    const dv = new DataView(out.buffer);
    dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
    out[8] = 0x2E; out[9] = 0x46; out[10] = 0x49; out[11] = 0x54;
    for (let i = 0; i < body.length; i++) out[hdr + i] = body[i];
    dv.setUint16(hdr + body.length, FIT.crc16(out, 0, hdr + body.length), true);
    let msg = '';
    try { FIT.parse(out); } catch (e) { msg = String(e.message || e); }
    ok(msg.includes('损坏') && !msg.includes('RangeError') && !msg.includes('DataView'),
      '越界字段声明报中文友好错误', msg);
  }
  // 3) 解析缓存：同一份字节重复取轨迹/摘要，结果一致且不重复解析
  const big = buildFit({ points: 200 });
  const t1 = FIT.trackPoints(big);
  const t2 = FIT.trackPoints(big);
  ok(t1.length === t2.length && t1[0].lat === t2[0].lat, '重复调用 trackPoints 结果一致（走缓存）');
  const s1 = FIT.summarize(big), s2 = FIT.summarize(big);
  ok(s1.points === s2.points && s1.distanceKm === s2.distanceKm, '重复调用 summarize 结果一致（走缓存）');
  // 4) 缓存不得污染变异路径：combine 改写后原文件摘要不变
  const before = FIT.summarize(big).points;
  FIT.combine([big, buildFit({ points: 50, time: 1000001000 })]);
  ok(FIT.summarize(big).points === before, 'combine 变异不影响缓存中的原文件摘要');
}

// ---- 海拔字段：只写 field 78 (enhanced_altitude) 的文件也要能读出海拔 ----
// 部分国产码表导出只写 enhanced_altitude(78) 不写 altitude(2)，
// 只认 2 会让海拔整段丢失（剖面显示「无海拔数据」、GPX 不带海拔）。
{
  const hdr = 12, body = [];
  const w = (v, n) => { for (let i = 0; i < n; i++) body.push(Math.floor(v / Math.pow(2, i * 8)) & 0xFF); };
  const S32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); body.push(...b); };
  body.push(0x00 | 0x40, 0, 0); body.push(20, 0); body.push(4);
  body.push(253, 4, 4); body.push(0, 4, 5); body.push(1, 4, 5); body.push(78, 4, 4);
  const base = 1000000000;
  const eles = [800, 900, 850];          // 米 → raw = m*5+500
  for (let i = 0; i < 3; i++) {
    body.push(0x00);
    w(base + i, 4);
    S32(Math.round((30.6 + i * 0.001) * Math.pow(2, 31) / 180));
    S32(Math.round(104.0 * Math.pow(2, 31) / 180));
    w(Math.round(eles[i] * 5 + 500), 4);
  }
  const total = hdr + body.length + 2, out = new Uint8Array(total);
  out[0] = hdr; out[1] = 0x20;
  const dv = new DataView(out.buffer);
  dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
  out[8] = 0x2E; out[9] = 0x46; out[10] = 0x49; out[11] = 0x54;
  for (let i = 0; i < body.length; i++) out[hdr + i] = body[i];
  dv.setUint16(hdr + body.length, FIT.crc16(out, 0, hdr + body.length), true);

  const s78 = FIT.summarize(out);
  ok(s78.has && s78.has.ele === true, '只写 field 78 的文件识别出海拔', s78.has);
  const tp78 = FIT.trackPoints(out);
  ok(tp78.length === 3 && tp78.every(p => p.ele != null), 'trackPoints 从 field 78 取到海拔');
  ok(Math.abs(tp78[0].ele - 800) < 0.01, '海拔解码正确（scale5/offset500）', tp78[0].ele);
  const gpx78 = FIT.toGpx(out, 't');
  ok((gpx78.match(/<ele>/g) || []).length === 3, '转 GPX 时保留 field 78 的海拔');
  ok(FIT.elevationTargets(out).count === 0, '已有海拔的文件不被判为待校准');
}

// ---- [13] 手动海拔校准（隧道区段插值 / 单值平填 / 整体偏移 / GPS 缺失隧道 / 78+2 双写与爬升刷新） ----
{
  console.log('\n[13] 手动海拔校准（隧道插值 / 单值平填 / 整体偏移）');
  // 构造 11 点文件（0~10 km，每点 1 km）：中间 3~7 km 为隧道 DEM 尖峰（海拔飙到 900m），
  // 两端平缓 500 -> 510 -> 520 ... -> 600 m；同时带入错误的 session(22)=5000 / lap(21)=5000
  const hdr = 12, body = [];
  const w = (v, n) => { for (let i = 0; i < n; i++) body.push(Math.floor(v / Math.pow(2, i * 8)) & 0xFF); };
  const S32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); body.push(...b); };
  const semi = v => Math.round(v * Math.pow(2, 31) / 180);
  // def 0: record [timestamp(253), lat(0), lon(1), altitude(2), distance(5)]
  body.push(0x40, 0, 0, 20, 0, 5, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 2, 2, 0x84, 5, 4, 0x86);
  // def 1: lap [timestamp(253), start_time(2), total_ascent(21)]
  body.push(0x41, 0, 0, 19, 0, 3, 253, 4, 0x86, 2, 4, 0x86, 21, 2, 0x84);
  // def 2: session [timestamp(253), start_time(2), total_ascent(22), total_descent(23)]
  body.push(0x42, 0, 0, 18, 0, 4, 253, 4, 0x86, 2, 4, 0x86, 22, 2, 0x84, 23, 2, 0x84);
  const base = 1000000000;
  for (let i = 0; i <= 10; i++) {
    body.push(0x00);
    w(base + i * 10, 4);
    // 4~6 km 模拟隧道内 GPS 缺失（无效哨兵 0x7FFFFFFF）但里程照常推进
    if (i >= 4 && i <= 6) {
      S32(0x7FFFFFFF); S32(0x7FFFFFFF);
    } else {
      S32(semi(30.0 + i * 0.009)); S32(semi(104.0));
    }
    const ele = (i >= 3 && i <= 7) ? 900 : (500 + i * 10);
    w(Math.round(ele * 5 + 500), 2);
    w(i * 100000, 4);   // i km (cm)
  }
  body.push(0x01); w(base + 100, 4); w(base, 4); w(5000, 2);
  body.push(0x02); w(base + 100, 4); w(base, 4); w(5000, 2); w(5000, 2);
  const total = hdr + body.length + 2, fTun = new Uint8Array(total);
  fTun[0] = hdr; fTun[1] = 0x20;
  const dv = new DataView(fTun.buffer);
  dv.setUint16(2, 2140, true); dv.setUint32(4, body.length, true);
  fTun[8] = 0x2E; fTun[9] = 0x46; fTun[10] = 0x49; fTun[11] = 0x54;
  for (let i = 0; i < body.length; i++) fTun[hdr + i] = body[i];
  dv.setUint16(hdr + body.length, FIT.crc16(fTun, 0, hdr + body.length), true);

  // 1) elevationInfo 与 edgeElevations（自动参考 2km=520m 与 8km=580m）
  const info = FIT.elevationInfo(fTun);
  ok(info.points === 11 && Math.abs(info.totalKm - 10) < 0.01, 'elevationInfo 统计 11 点 / 10 km', info);
  const edge = FIT.edgeElevations(fTun, 3, 7);
  ok(edge.pointCount === 5, '3~7km 区间命中 5 点（含无 GPS 隧道点）', edge.pointCount);
  ok(edge.startEle === 520 && edge.endEle === 580, '区间边缘相邻有效海拔自动预填 520m / 580m', edge);
  const kr = FIT.kmRangeForTsIndices(fTun, 2, 8);
  ok(kr && Math.abs(kr.startKm - 2) < 0.01 && Math.abs(kr.endKm - 8) < 0.01, 'kmRangeForTsIndices 映射裁剪区段里程', kr);

  // 2) 区段线性插值（3km=530m -> 7km=570m）
  const cal = FIT.manualCalibrateElevation(fTun, { startKm: 3, endKm: 7, mode: 'interp', startEle: 530, endEle: 570 });
  ok(cal.bytes && cal.count === 5, '手动区段插值校准 5 点（含 GPS 缺失点）', cal.count);
  const calParsed = FIT.parse(cal.bytes);
  ok(calParsed.crcOk && readByOracle(cal.bytes).issues.filter(i => i.code === 'invalid_crc').length === 0, '手动校准产物 CRC 与独立解析器均通过');
  const calRecs = calParsed.messages.filter(m => m.type === 'data' && m.global === 20);
  ok(calRecs.every(r => r.data[2] != null && r.data[78] != null && r.data[2] === r.data[78]), '校准产物全部 record 2/78 双写同步一致');
  const defs78 = calParsed.messages.filter(m => m.type === 'def' && m.global === 20).flatMap(d => d.fields).filter(f => f.num === 78);
  ok(defs78.length > 0 && defs78.every(f => f.base === 6 && f.size === 4), '补写 enhanced_altitude(78) 为 uint32(6)/size 4');
  // 5km 处应为 (530+570)/2 = 550m -> raw = 550*5+500 = 3250
  ok(calRecs[5].data[2] === 3250 && calRecs[5].data[78] === 3250, '隧道中点(5km)线性插值为 550m (raw 3250)', [calRecs[5].data[2], calRecs[5].data[78]]);
  ok(calRecs[1].data[2] === Math.round(510 * 5 + 500), '区间外点(1km)保持原海拔 510m');
  const calSum = FIT.summarize(cal.bytes);
  ok(Math.abs(calSum.elevGain - 100) <= 1, '清除陈旧 session/lap 爬升后重算真实爬升 = 100m', calSum.elevGain);

  // 3) 单值平直填充（只填起点海拔 600m）
  const flat = FIT.manualCalibrateElevation(fTun, { startKm: 3, endKm: 7, mode: 'interp', startEle: 600, endEle: null });
  const flatRecs = FIT.parse(flat.bytes).messages.filter(m => m.type === 'data' && m.global === 20);
  ok([3, 4, 5, 6, 7].every(i => flatRecs[i].data[2] === Math.round(600 * 5 + 500)), '单值平直填充：3~7km 全为 600m');

  // 4) 整体海拔偏移（+25m / -30m）
  const offUp = FIT.manualCalibrateElevation(cal.bytes, { startKm: 0, endKm: null, mode: 'offset', offsetM: 25 });
  const offRecs = FIT.parse(offUp.bytes).messages.filter(m => m.type === 'data' && m.global === 20);
  ok(offRecs[0].data[2] === Math.round(525 * 5 + 500) && offRecs[10].data[2] === Math.round(625 * 5 + 500), '整条轨迹 +25m 偏移正确');
  const offDown = FIT.manualCalibrateElevation(cal.bytes, { startKm: 0, endKm: 2, mode: 'offset', offsetM: -30 });
  const offDownRecs = FIT.parse(offDown.bytes).messages.filter(m => m.type === 'data' && m.global === 20);
  ok(offDownRecs[0].data[2] === Math.round(470 * 5 + 500) && offDownRecs[10].data[2] === Math.round(600 * 5 + 500), '区段 0~2km -30m 偏移不影响 10km 处');

  // 5) 非法参数/空区间保护
  let badRange = false;
  try { FIT.manualCalibrateElevation(fTun, { startKm: 8, endKm: 3, mode: 'interp', startEle: 500 }); } catch (e) { badRange = true; }
  ok(badRange, '终点里程 < 起点里程抛错');
  const emptyRange = FIT.manualCalibrateElevation(fTun, { startKm: 50, endKm: 60, mode: 'interp', startEle: 500 });
  ok(emptyRange.bytes === null && emptyRange.count === 0, '越界空区间返回 count=0 / bytes=null');
}

console.log('\n=== ' + pass + ' 通过 / ' + fail + ' 失败 ===');
process.exit(fail ? 1 : 0);
