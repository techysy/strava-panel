#!/usr/bin/env node
/**
 * Strava Panel — fnOS 后端服务 (零 npm 依赖, Node >= 22.13: node:sqlite + 原生 fetch)
 * 凭据管理 + Token 自动刷新 + SQLite 本地缓存 + 骑行数据 API —— 由 app.py 逐项移植。
 *
 * 数据目录结构 (SP_DATA_DIR / 兼容 DATA_DIR):
 *   strava.conf           # client_id / client_secret / refresh_token / api_token
 *   strava_tokens.json    # 缓存的 access_token (自动刷新)
 *   strava.db             # SQLite 缓存 (activities 表, schema 与 db.py 一致)
 *   system.log / strava-api.log / agent.log   # 三个日志源, 按日期归档到 logs/
 *
 * API (除 bootstrap/status 外均需 Authorization: Bearer <api_token>):
 *   GET  /api/bootstrap     # 免认证: 返回 api_token
 *   GET  /api/status        # 免认证: 凭据/授权/缓存状态
 *   GET  /api/info          # 服务状态 (版本/端口/数据统计/api_token)
 *   GET  /api/config        # 读取非敏感配置
 *   POST /api/config        # 保存凭据 (JSON)
 *   GET  /api/stats         # 骑行统计 (读 SQLite 缓存，快)
 *   GET  /api/weekly        # 每周聚合
 *   GET  /api/activities    # 最近活动列表 (读缓存; ?search=名称 ?ids=1,2)
 *   POST /api/coach/image   # 上传教练图片 (body=图片二进制; 返回 name)
 *   GET  /api/coach/image?name=  # 读取教练图片 (?base64=1 返回 data URL)
 *   POST /api/coach/message  # 删除单条教练消息 {id}
 *   GET  /api/sync          # 手动触发 Strava→SQLite 同步
 *   POST /api/sync          # 同上 (POST)
 *   GET  /api/sync/progress # 同步进度 (前端轮询)
 *   POST /api/strava/upload? # 上传活动文件到 Strava (body=原始字节; ?type=fit|tcx|gpx|json&fields={json}&name=)
 *   GET  /api/strava/upload/progress # 上传进度 (前端轮询)
 *   GET  /api/export?fmt=json|csv   # 导出全量数据 (给 agent)
 *   GET  /api/token/view    # 查看当前 api_token
 *   POST /api/token/recreate # 重新生成 api_token
 *   GET  /api/doc?lang=zh|en # API 使用指南 (Markdown)
 *   GET  /api/logs/list     # 日志来源/可查看日期
 *   GET  /api/logs          # 读取日志 (source/date/tail)
 *   GET  /api/logs/download # 下载日志
 *   GET  /api/oauth/start   # 发起 Strava OAuth 授权
 *   GET  /oauth/callback    # Strava 授权回调 (免认证)
 *   GET  /                  # 前端面板
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { StravaDB, PyFloat, pyRound, pyDump, pyStr, pyf } from './db.js';
import { tripWeather, tripTrains, tripGeocode, tripRouteWeather, TRIP_DESTINATIONS } from './trip.js';

const STRAVA_AUTH_URL = 'https://www.strava.com/oauth/token';
const STRAVA_API = 'https://www.strava.com/api/v3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 环境变量优先级:SP_PORT/SP_DATA_DIR/SP_HOST(全平台专用名)> PORT/DATA_DIR(fnOS cmd/main 兼容)> 默认值。
// SP_* 前缀避免与系统里常见的通用变量(PORT 等)冲突,桌面壳/CLI/Docker 统一注入 SP_*。
// 默认绑定 127.0.0.1:纯本机访问(桌面/CLI)免 Windows 防火墙弹窗;fnOS cmd/main 与
// Dockerfile 显式传 SP_HOST=0.0.0.0 供局域网访问。面板展示统一走 localhost(回调域名匹配)。
const PORT = process.env.SP_PORT || process.env.PORT || '20227';
const BIND_HOST = process.env.SP_HOST || '127.0.0.1';
const DATA_DIR = process.env.SP_DATA_DIR || process.env.DATA_DIR || '/tmp/strava-data';
const CONF_FILE = path.join(DATA_DIR, 'strava.conf');
const TOKEN_FILE = path.join(DATA_DIR, 'strava_tokens.json');
const DB_FILE = path.join(DATA_DIR, 'strava.db');
const WWW_DIR = path.join(__dirname, '..', 'www');

const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const nowStamp = () => {
  const d = new Date();
  return `${fmtDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};
const localIsoSeconds = () => {
  const d = new Date();
  return `${fmtDate(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};
const tokenUrlsafe = (bytes) => randomBytes(bytes).toString('base64url');
const chmod600 = (p) => { try { fs.chmodSync(p, 0o600); } catch { /* Windows 上 chmod 尽力而为 */ } };

// ---------- sync / token 串行化 ----------
// app.py 用 threading.Lock 串行 /api/sync 与 /api/config 的写入,RLock 串行 token 读写。
// Node 单线程, 只需把"读 config → 请求 Strava → 写 config/token"的异步过程排队,
// 防止轮询 refresh 与 exchange 授权写互相踩。
let _syncQueue = Promise.resolve();
const syncSerial = (fn) => {
  const run = _syncQueue.then(fn, fn);
  _syncQueue = run.then(() => {}, () => {});
  return run;
};
let _tokenQueue = Promise.resolve();
const tokenSerial = (fn) => {
  const run = _tokenQueue.then(fn, fn);
  _tokenQueue = run.then(() => {}, () => {});
  return run;
};
// 上传互斥：面板同一时刻只允许一个上传在跑（共享 UPLOAD_PROGRESS，避免互相覆盖）
let _uploadInFlight = false;

const db = new StravaDB(DB_FILE);

// 动态读取应用版本（单一来源 VERSION 文件，fallback 到已安装 manifest）.
function readAppVersion() {
  // 1) 优先：打包的 VERSION 文件（单一来源，改这一处即可）
  try {
    const vfile = path.join(__dirname, 'VERSION');
    const v = fs.readFileSync(vfile, 'utf8').trim();
    if (v) return v;
  } catch { /* 继续 fallback */ }
  // 2) fallback：已安装 manifest
  for (const p of ['/var/apps/strava/manifest', '/vol4/@appcenter/strava/manifest']) {
    try {
      for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
        const l = line.trim();
        if (l.startsWith('version') && l.includes('=')) return l.split('=', 2)[1].trim();
      }
    } catch { /* 下一个 */ }
  }
  return '';
}

const APP_VERSION = readAppVersion();

// 展示用版本串：v2.5.2 (7d62d06) —— 帮助区分同一版本多次打包的产物。
// build.json 缺失（开发树常见）或 dirty 时回退纯版本号；VERSION/tag/文件名/更新比较链路不受影响。
function displayVersion() {
  const b = buildInfo();
  if (!b || !b.commit || b.dirty) return APP_VERSION || '';
  return `${APP_VERSION} (${b.commit})`;
}

// 打包生成的构建信息 (scripts/gen-build-info.py 写入仓库根目录 build.json)
const BUILD_FILE = path.join(__dirname, '..', 'build.json');
let _buildInfoCache;                     // undefined = 未读
function buildInfo() {
  /** 惰性读取打包时的 build.json (commit/branch/channel 等), 结果缓存。
   * 开发树上 build.json 通常可能不存在/非法 → 返回 null, /api/status 的 "build" 为 null。 */
  if (_buildInfoCache !== undefined) return _buildInfoCache;
  let info = null;
  try {
    const data = JSON.parse(fs.readFileSync(BUILD_FILE, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) info = data;
  } catch { info = null; }
  _buildInfoCache = info;
  return info;
}

// ---------- 配置 ----------
function loadConfig() {
  const cfg = {};
  if (!fs.existsSync(CONF_FILE)) return cfg;
  for (const line of fs.readFileSync(CONF_FILE, 'utf8').split('\n')) {
    const l = line.trim();
    if (!l || l.startsWith('#') || !l.includes('=')) continue;
    const idx = l.indexOf('=');
    cfg[l.slice(0, idx).trim()] = l.slice(idx + 1).trim();
  }
  return cfg;
}

function saveConfig(cfg, onlyKeys = null) {
  /** 写入配置。onlyKeys 给定时只把这些键覆盖到磁盘当前值之上——exchange/refresh
   *  的 cfg 是跨越数秒网络等待的旧快照, 整文件回写会把等待期间用户保存的其他配置
   *  (甚至刚换的新凭据)静默回滚; 只写本次变更的键, 并发写互不覆盖。 */
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const merged = onlyKeys
    ? { ...loadConfig(), ...Object.fromEntries(onlyKeys.filter((k) => k in cfg).map((k) => [k, cfg[k]])) }
    : { ...loadConfig(), ...cfg };
  const lines = [
    `client_id=${merged.client_id || ''}`,
    `client_secret=${merged.client_secret || ''}`,
    `refresh_token=${merged.refresh_token || ''}`,
    `athlete_id=${merged.athlete_id || ''}`,
    `api_token=${merged.api_token || ''}`,
    `oauth_state=${merged.oauth_state || ''}`,
    `redirect_uri=${merged.redirect_uri || ''}`,
    `llm_base_url=${merged.llm_base_url || ''}`,
    `llm_api_key=${merged.llm_api_key || ''}`,
    `llm_model=${merged.llm_model || ''}`,
    `llm_models=${merged.llm_models || '[]'}`,
    `auto_sync=${String(merged.auto_sync || '0') === '1' ? '1' : '0'}`,
    `auto_sync_hours=${String(merged.auto_sync_hours || '24')}`,
    `intervals_athlete_id=${merged.intervals_athlete_id || ''}`,
    `intervals_api_key=${merged.intervals_api_key || ''}`,
    `coach_sports=${merged.coach_sports || 'Ride'}`,
    `coach_times=${merged.coach_times || ''}`,
    `coach_home_city=${merged.coach_home_city || ''}`,
  ];
  fs.writeFileSync(CONF_FILE, lines.join('\n') + '\n', 'utf8');
  chmod600(CONF_FILE); // 权限 600，仅属主可读
  // 仅当 refresh_token 实际变更时才清掉缓存的 access_token（凭据变了旧 token 作废）。
  // 不能无条件删——exchange/refresh 是"先 save 后写新 token"，若无条件删会误删刚换来的 token。
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const curRt = String(merged.refresh_token || '').trim();
      const cached = String(JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')).refresh_token || '').trim();
      if (curRt && cached && curRt !== cached) fs.rmSync(TOKEN_FILE);
    }
  } catch { /* 忽略清理失败 */ }
}

function hasCredentials() {
  const cfg = loadConfig();
  return Boolean(cfg.client_id && cfg.client_secret && cfg.refresh_token);
}

// ---------- API Token 保护 ----------
function getOrCreateApiToken() {
  const cfg = loadConfig();
  let tok = String(cfg.api_token || '').trim();
  if (!tok) {
    tok = tokenUrlsafe(32);
    cfg.api_token = tok;
    saveConfig(cfg, ['api_token']);
  }
  return tok;
}

function apiTokenValid(token) {
  if (!token) return false;
  const expected = loadConfig().api_token || '';
  if (!expected) return false;
  // 定长比较，避免逐字符早退带来的时序侧信道（本地服务也统一按此判定）
  const a = Buffer.from(String(token));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function recreateApiToken() {
  const cfg = loadConfig();
  cfg.api_token = tokenUrlsafe(32);
  saveConfig(cfg, ['api_token']);
  return cfg.api_token;
}

// ---------- Strava OAuth 授权 ----------
const OAUTH_AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
// read+activity:read_all 是面板同步必需；activity:write 供「FIT 工具 → 上传到 Strava」
// （POST /uploads）。一次授权可全带；老 token 缺 write 时上传入口会引导重新授权。
const OAUTH_SCOPE = 'read,activity:read_all,activity:write';
// 拉取骑行活动所需的最低 scope（缺它 /athlete/activities 会 401，面板同步必失败）
const REQUIRED_SCOPE = 'activity:read_all';
// 上传活动所需 scope（与 REQUIRED_SCOPE 分开校验：只读授权也能同步，但传不了）
const WRITE_SCOPE = 'activity:write';
// 单文件上传上限（Strava 无公开硬限；12MB 覆盖数小时超长码表文件绰绰有余）
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
// JSON 配置类接口的请求体上限（这些接口只传小 JSON，不该超过这个量级）
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

function scopeHas(scope, want) {
  /** scope 是否含 want。
   * Strava scope 可能逗号分隔('read,activity:read_all')或空格分隔('activity:read_all read')
   * (官方文档: comma- or URL-safe space-delimited)。两种都要处理，避免误判缺权限。 */
  if (!scope) return false;
  return String(scope).replace(/,/g, ' ').split(/\s+/).filter(Boolean).includes(want);
}
function scopeHasActivity(scope) {
  return scopeHas(scope, REQUIRED_SCOPE);
}
function scopeHasWrite(scope) {
  return scopeHas(scope, WRITE_SCOPE);
}

function isPrivateHost(host) {
  /** 判断 host(含端口) 是否为内网/本机地址。公网中转域名(如 office.app.5ddd.com)不算，
   * 不能用来推导 OAuth 回调(Strava 回调需落在可注册的真实地址)。 */
  const h = String(host || '').split(':')[0].trim().toLowerCase();
  if (!h || h === 'localhost' || h.startsWith('127.')) return true;
  const parts = h.split('.');
  if (parts.length === 4 && parts.every((p) => /^\d+$/.test(p))) {
    const a = Number(parts[0]); const b = Number(parts[1]);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return false; // 域名(含中转/公网)一律不自动推导
}

function getRedirectUri(requestHost = null) {
  /** 回调地址：优先用配置的；否则仅当请求来自内网/本机时才按 Host 推导，
   * 公网中转域名(office.app.5ddd.com 等)绝不推导成回调(会拉错/无法在 Strava 注册)。
   * request_host 形如 'localhost:20227'(来自 HTTP Host 头)，未带 scheme。 */
  const cfg = loadConfig();
  const uri = String(cfg.redirect_uri || '').trim();
  if (uri) return uri;
  // 仅内网/本机 Host 才自动推导；公网中转域名返回空(交由前端引导用户显式配置)
  if (requestHost && isPrivateHost(requestHost)) {
    const rh = String(requestHost).trim();
    if (rh && !rh.includes('://')) return `http://${rh}/oauth/callback`;
  }
  const host = process.env.NAS_IP || '';
  if (host && isPrivateHost(host)) {
    return `http://${host}:${parseInt(process.env.PORT || '20227', 10)}/oauth/callback`;
  }
  return '';
}

function buildOauthUrl(requestHost = null) {
  /** 生成 Strava OAuth 授权 URL，并保存 state 供回调校验。返回 [url|null, 信息]。 */
  const cfg = loadConfig();
  const clientId = String(cfg.client_id || '').trim();
  if (!clientId) return [null, '请先填写 Client ID'];
  const state = tokenUrlsafe(16);
  cfg.oauth_state = state;
  saveConfig(cfg, ['oauth_state']);
  const redirectUri = getRedirectUri(requestHost);
  if (!redirectUri) {
    // 未配置回调 且 请求来自公网中转域名(无法推导) → 提示用户显式配置
    return [null, '未配置回调地址(redirect_uri)；且当前经公网中转访问无法自动推导。请在设置页手动填写 Strava 注册的回调地址，如 http://localhost:20227/oauth/callback(域名需与 Strava 注册的 Callback Domain 完全一致)'];
  }
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    approval_prompt: 'force',
    scope: OAUTH_SCOPE,
    state,
  });
  return [`${OAUTH_AUTHORIZE_URL}?${params.toString()}`, redirectUri];
}

// fetch 带全程超时 (对齐 python urllib timeout=20)。
// 用 AbortSignal.timeout 而非「fetch settle 即清定时器」的 AbortController:后者在
// 响应头到达瞬间就停止计时, resp.json()/text() 的 body 阶段失去约束——对端发完头后
// 卡住会一直挂到 undici 默认 300s bodyTimeout, tokenSerial 里会连环堵死后续请求。
function fetchTimeout(url, opts = {}, ms = 20000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
}

async function exchangeCode(code) {
  /** 用 authorization code 换 access_token + refresh_token，保存凭据。 */
  return tokenSerial(async () => {
    const cfg = loadConfig();
    log('strava', 'POST /oauth/token (authorization_code exchange)');
    let r;
    try {
      const resp = await fetchTimeout(STRAVA_AUTH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.client_id || '',
          client_secret: cfg.client_secret || '',
          code,
          grant_type: 'authorization_code',
        }).toString(),
      });
      if (!resp.ok) {
        // 抓取 Strava 拒绝 exchange 的具体原因(HTTP body)，供日志排查
        const body = (await resp.text().catch(() => '')).slice(0, 300);
        const err = new Error(`HTTP ${resp.status}`);
        err.body = body;
        throw err;
      }
      r = await resp.json();
    } catch (e) {
      log('strava', `exchange_code 失败: ${e.message || e} | body=${e.body || ''}`);
      throw e;
    }
    // 诊断：记录 Strava 返回的实际内容(关键字段脱敏)，确认 scope/refresh_token/athlete
    const athleteId = (r.athlete && typeof r.athlete === 'object') ? String(r.athlete.id || '') : '';
    log('strava',
      `exchange 返回: scope=${r.scope} athlete_id=${athleteId} `
      + `refresh_token前8=${String(r.refresh_token || '').slice(0, 8)} `
      + `有新refresh=${Boolean(r.refresh_token)}`);
    cfg.refresh_token = r.refresh_token || '';
    if (r.athlete && typeof r.athlete === 'object') cfg.athlete_id = String(r.athlete.id || '');
    cfg.oauth_state = '';
    // 只写本次变更的键:cfg 是跨越网络等待的旧快照, 整文件回写会回滚等待期间用户的并发保存
    saveConfig(cfg, ['refresh_token', 'athlete_id', 'oauth_state']);
    // 保存 access token
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeTokenFile({
      access_token: r.access_token,
      refresh_token: r.refresh_token || '',
      scope: r.scope || '',
      expires_at: r.expires_at,
    });
    return [true, null];
  });
}

function writeTokenFile(tok) {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tok), 'utf8');
  chmod600(TOKEN_FILE);
}

// ---------- Strava token ----------
async function refreshToken(cfg) {
  log('strava', 'POST /oauth/token (refresh_token)');
  const resp = await fetchTimeout(STRAVA_AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.client_id || '',
      client_secret: cfg.client_secret || '',
      grant_type: 'refresh_token',
      refresh_token: cfg.refresh_token || '',
    }).toString(),
  });
  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).slice(0, 300);
    const err = new Error(`HTTP ${resp.status}`);
    err.body = body;
    throw err;
  }
  const r = await resp.json();
  // 注意:同样必须先 saveConfig 再写 token 文件（saveConfig 会删 tokens.json）
  //   否则刷新成功的 token 也被随即删掉，缓存永远不存在 → 每次都重新刷新
  if (r.refresh_token) {
    cfg.refresh_token = r.refresh_token;
    // 同 exchangeCode:旧快照只回写 refresh_token, 不覆盖并发保存的其他配置
    saveConfig(cfg, ['refresh_token']);
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  writeTokenFile({
    access_token: r.access_token,
    refresh_token: r.refresh_token || cfg.refresh_token || '',
    scope: r.scope || '',
    expires_at: r.expires_at,
  });
  return [r.access_token, r.scope || ''];
}

function scopeErr(scope) {
  /** token 缺活动权限时的错误描述，用于状态提示而非直接当刷新失败 */
  return `scope 缺 ${REQUIRED_SCOPE}（当前: ${scope || '无'}），需重新 OAuth 授权`;
}

// 刷新失败负缓存:Strava 不可达(NAS 断网/网关抽风)时每次现场刷新都要吃满 20s 超时,
// 且 tokenSerial 串行——仪表盘并发的几个读接口会连环排队各挂 20s, 面板形同卡死。
// 失败后 60s 内直接复用上次错误, 不再发网络请求。
let _tokenFailUntil = 0;
let _tokenFailMsg = '';

async function getAccessToken() {
  /** 返回 [access_token|null, error]。token 需同时：有效 + scope 含 activity:read_all。
   * 若能刷新但 scope 缺活动权限（历史上用只读 scope 授权），返回 [null, 明确提示]，
   * 状态不再误报为"正常"。 */
  return tokenSerial(async () => {
    const cfg = loadConfig();
    if (!hasCredentials()) return [null, '未配置凭据'];
    // 1) 优先用缓存 token —— 仅当它未过期且含活动 scope 才直接复用
    if (fs.existsSync(TOKEN_FILE)) {
      try {
        const tok = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
        const exp = tok.expires_at;
        if (exp && exp > Math.floor(Date.now() / 1000) + 300
            && tok.access_token && scopeHasActivity(tok.scope || '')) {
          return [tok.access_token, null];
        }
        // 缓存缺失/过期/缺活动 scope 时，落到下面刷新，看能否拿到正确 scope
      } catch { /* 缓存文件坏了 → 走刷新 */ }
    }
    // 2) 否则刷新；60s 内刚失败过则直接复用上次错误，不再打网络
    if (Date.now() < _tokenFailUntil) return [null, _tokenFailMsg];
    try {
      const [token, scope] = await refreshToken(cfg);
      _tokenFailUntil = 0;
      // 刷新返回的 token 必须含活动 scope，否则视为不可用
      if (!scopeHasActivity(scope)) return [null, scopeErr(scope)];
      return [token, null];
    } catch (e) {
      _tokenFailMsg = `刷新失败: ${e.message || e}`;
      _tokenFailUntil = Date.now() + 60000;
      return [null, _tokenFailMsg];
    }
  });
}

// ---------- Strava API ----------
async function apiGet(token, apiPath, params = null) {
  let url = STRAVA_API + apiPath;
  if (params) url += '?' + new URLSearchParams(params).toString();
  log('strava', `GET ${apiPath} params=${params ? JSON.stringify(params) : ''}`);
  try {
    const resp = await fetchTimeout(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      const err = new Error(`HTTP ${resp.status}`);
      err.body = (await resp.text().catch(() => '')).slice(0, 300);
      throw err;
    }
    return await resp.json();
  } catch (e) {
    log('strava', `GET ${apiPath} 失败: ${e.message || e}`);
    throw e;
  }
}

function getActivitiesPage(token, page = 1, perPage = 100, after = null) {
  const params = { per_page: String(perPage), page: String(page) };
  if (after) params.after = String(after);
  return apiGet(token, '/athlete/activities', params);
}

// ---------- 上传活动到 Strava（代理，浏览器直连会被 CORS 拦） ----------
// UPLOAD_PROGRESS 供前端轮询；字段：state(pending|processing|uploading|complete|failed|duplicate|error)
const UPLOAD_PROGRESS = { running: false, state: '', message: '', upload_id: null, activity_id: null, error: null, done: false, name: '' };

function uploadErr(scope, name) {
  /** 统一构造可操作的错误：缺 scope 时把活动名带回来，前端「去授权」按钮可自动重放上传。
   * 前缀 SCOPES: 供前端识别（不展示给用户）。 */
  const miss = [];
  if (!scopeHas(scope, REQUIRED_SCOPE)) miss.push(REQUIRED_SCOPE);
  if (!scopeHas(scope, WRITE_SCOPE)) miss.push(WRITE_SCOPE);
  return { code: 'MISSING_SCOPES', scopes: miss, name: name || '',
    message: `SCOPES:token 缺少 ${miss.join(', ')}（当前: ${scope || '无'}），需重新授权` };
}

function currentScope() {
  /** 读取 token 文件里的 scope（缓存或刷新后的），供写权限预检。 */
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      return String(JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')).scope || '');
    }
  } catch { /* 坏了当作无 scope，交给上传前的校验 */ }
  return '';
}

// 上传表单字段白名单：只允许 Strava uploads#create 认可的键，杜绝注入未知参数
const UPLOAD_FIELDS = ['name', 'description', 'trainer', 'commute', 'private', 'external_id', 'activity_type', 'data_type'];
const UPLOAD_TYPES = new Set(['fit', 'tcx', 'gpx', 'gpx11', 'json']);

function setUpUpload(next) {
  Object.assign(UPLOAD_PROGRESS, { done: false, error: null, activity_id: null, upload_id: null }, next);
}

async function uploadToStrava(token, buf, dataType, fields, fname) {
  /** 上传一个活动文件到 Strava 并轮询到出结果。
   * Strava 上传是异步的：POST /uploads 先入队，再 GET /uploads/{id} 轮询直到
   * status=complete(拿 activity_id) 或 failed(读 error)。默认处理 <2s，轮询间隔 ≥1s。
   * 走服务端代理：Strava 写接口无浏览器 CORS 头，前端直连必被拦。 */
  const fd = new FormData();
  fd.append('file', new Blob([buf], {
    type: dataType === 'fit' ? 'application/octet-stream'
      : dataType === 'json' ? 'application/json' : 'application/xml',
  }), fname || `activity.${dataType}`);
  fd.append('data_type', dataType);
  for (const k of UPLOAD_FIELDS) {
    if (k === 'data_type') continue;
    if (fields[k] !== undefined && fields[k] !== null && String(fields[k]) !== '') {
      fd.append(k, String(fields[k]));
    }
  }
  setUpUpload({ running: true, state: 'uploading', message: '上传中…', name: fields.name || fname || '' });
  let up;
  try {
    const resp = await fetchTimeout(STRAVA_API + '/uploads', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd,
    }, 60000);
    const body = (await resp.text().catch(() => '')).slice(0, 400);
    if (resp.status === 429) throw Object.assign(new Error('Strava 频率限制（稍后重试）'), { status: 429 });
    if (resp.status === 401) throw Object.assign(new Error('授权已失效，需重新连接 Strava'), { status: 401 });
    if (!resp.ok) {
      // 422 常见是重复提交/字段问题；带原始体便于定位
      const err = new Error(`HTTP ${resp.status} ${body.slice(0, 160)}`);
      err.status = resp.status; err.body = body; throw err;
    }
    up = JSON.parse(body);
  } catch (e) {
    setUpUpload({ running: false, state: 'error', error: String(e.message || e), message: '上传失败' });
    log('strava', `upload 失败: ${e.message || e}`);
    throw e;
  }
  log('strava', `upload 入队 id=${up.id} data_type=${dataType} size=${buf.length}`);
  setUpUpload({ state: 'processing', upload_id: up.id, message: 'Strava 处理中…' });

  // 轮询：官方建议 ≥1s；均值 <2s，这里给足 60s 上限（超长文件分段处理可能偏久）
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    let st;
    try {
      const resp = await fetchTimeout(`${STRAVA_API}/uploads/${up.id}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      // 非 2xx(401 token 失效/404 id 无效/429 限流)的错误体里没有 activity_id 和
      // status 语义, 不判定会一直轮到 60s 假报「处理超时」, 掩盖真实原因
      if (!resp.ok) {
        const body = (await resp.text().catch(() => '')).slice(0, 200);
        throw Object.assign(new Error(`查询处理状态 HTTP ${resp.status} ${body}`), { status: resp.status });
      }
      st = await resp.json();
    } catch (e) {
      log('strava', `upload 轮询失败 id=${up.id}: ${e.message || e}`);
      setUpUpload({ running: false, state: 'error', upload_id: up.id, error: String(e.message || e), message: '查询处理状态失败' });
      throw e;
    }
    if (st && st.activity_id) {
      setUpUpload({ running: false, done: true, state: 'complete', activity_id: st.activity_id, upload_id: up.id, message: '已完成' });
      log('strava', `upload 完成 id=${up.id} → activity=${st.activity_id}`);
      return st;
    }
    // UploadStatus 官方字段（https://strava.github.io/api/v3/uploads/）：
    //   status: 'Your activity is still being processed.' → 处理中
    //           'There was an error processing your activity.' → 失败
    //           'Your activity is ready.' / 'The created activity has been deleted.' → 终态
    //   error:  string may be null —— 失败时带人类可读错误
    // 没有布尔 "errored" 字段（旧代码判 st.errored===true 永远为 false →
    // 失败上传被当「处理中」死轮询到 60s 超时，前端只见「处理超时」）。
    // 判定顺序：activity_id → 成功；error 非空或 status 含 error/deleted → 失败。
    const stStatus = st && typeof st.status === 'string' ? st.status : '';
    const processing = stStatus.includes('still being processed');
    const failed = !processing && (
      (st && st.error != null && String(st.error).trim() !== '') ||
      stStatus.includes('error processing') ||
      stStatus.includes('has been deleted')
    );
    if (failed) {
      const msg = String((st && st.error) || stStatus || 'Strava 处理该文件失败');
      const dup = /duplicate/i.test(msg);
      setUpUpload({ running: false, state: dup ? 'duplicate' : 'failed', error: msg, upload_id: up.id, message: dup ? '重复数据' : '处理失败' });
      log('strava', `upload ${dup ? '重复' : '失败'} id=${up.id}: ${msg}`);
      return { ...st, _dup: dup };
    }
    if (!processing && stStatus.includes('ready')) {
      // status=ready 但无 activity_id（罕见）；视为完成但无活动链接
      log('strava', `upload ready 无 activity_id id=${up.id}: ${JSON.stringify(st).slice(0, 200)}`);
      setUpUpload({ running: false, done: true, state: 'complete', upload_id: up.id, message: '已完成' });
      return { ...st, _readyNoId: true };
    }
    setUpUpload({ state: st && st.status ? String(st.status) : 'processing', message: `处理中：${(st && st.status) || '…'}` });
  }
  const msg = 'Strava 处理超时，可稍后在活动列表确认是否已生成';
  setUpUpload({ running: false, state: 'error', upload_id: up.id, error: msg, message: '处理超时' });
  return { id: up.id, _timeout: true, _error: msg };
}

// 上传成功后自动增量同步，让新活动进本地缓存与图表（失败不影响上传结果）
async function afterUploadSync() {
  try {
    const [tok] = await getAccessToken();
    if (tok) await syncSerial(() => syncFromStrava(tok, 1, 'incremental'));
  } catch (e) {
    log('strava', `上传后同步失败（不影响上传结果）: ${e.message || e}`);
  }
}

// 同步进度（供前端轮询 /api/sync/progress）
const SYNC_PROGRESS = { running: false, page: 0, fetched: 0, message: '', done: false, error: null };

async function syncFromStrava(token, limitPages = 20, mode = 'incremental') {
  /** 同步 Strava→SQLite。
   *  mode='incremental'(默认): 用 after=已知最新活动时间戳只拉新活动,拉到重叠即停;
   *  mode='full': 全量翻页重拉(用于回填历史字段/修正),upsert 覆盖。
   *  返回统计。同步期间更新 SYNC_PROGRESS 供前端轮询进度。 */
  SYNC_PROGRESS.running = true;
  SYNC_PROGRESS.error = null;
  SYNC_PROGRESS.message = mode === 'full' ? '开始全量同步' : '开始增量同步';
  const allActs = [];
  let page = 1;
  let skipped = 0;
  let complete = false; // 是否自然翻完(短页/空页)。耗尽 limitPages 上限时拉到的只是子集
  try {
    // 增量:以本地最新活动时间为 after 水位(留 1 天重叠,覆盖 Strava 落库延迟)
    let after = null;
    if (mode === 'incremental') {
      const latest = db.db.prepare("SELECT MAX(start_date) t FROM activities").get().t;
      if (latest) {
        const ts = Date.parse(latest) / 1000 - 86400;
        if (Number.isFinite(ts)) after = Math.floor(ts);
      }
    }
    while (page <= limitPages) {
      const acts = await getActivitiesPage(token, page, 100, after);
      SYNC_PROGRESS.page = page;
      if (!acts || acts.length === 0) { complete = true; break; }
      allActs.push(...acts);
      SYNC_PROGRESS.fetched = allActs.length;
      SYNC_PROGRESS.message = `已拉取第 ${page} 页 · ${allActs.length} 条`;
      log('strava', `同步进度(${mode}): 第 ${page} 页, 累计 ${allActs.length} 条`);
      // 增量:本页全部早于等于水位时间 → 已触及已知区间,停止翻页
      if (after) {
        const newest = acts[0] && acts[0].start_date ? Date.parse(acts[0].start_date) / 1000 : 0;
        if (newest <= after) { skipped = 1; break; }
      }
      page += 1;
      if (page > 1 && acts.length < 100) { complete = true; break; }
    }
    SYNC_PROGRESS.message = '写入本地数据库';
    const added = db.upsertActivities(allActs);
    // 远端对账删除：仅全量同步且自然翻完（短页/空页结束）时，拉到的 id 集合才是
    // 远端全集——本地多出来的（Strava 网页已删除的）跟着删。
    // 增量窗口只看到新活动、耗尽 limitPages 上限（20 页×100 条）只拉到子集，
    // 这两种情况绝不能拿去对账（会把没拉到的老活动误删光，活动数>2000 的账号必踩）。
    let pruned = 0;
    if (mode === 'full' && complete) {
      const ids = new Set(allActs.map(a => a.id));
      const local = db.count();
      if (ids.size * 2 < local) {
        // 兜底:待清理超过本地一半时几乎必然是翻页/权限异常, 宁可漏删不可误删
        log('system', `远端对账: 仅拉到 ${ids.size} 条但本地有 ${local} 条, 疑似翻页受限, 跳过对账删除`);
      } else {
        pruned = db.pruneNotIn(ids);
        if (pruned) log('system', `远端对账: 清理本地已删除于 Strava 的活动 ${pruned} 条`);
      }
    }
    SYNC_PROGRESS.done = true;
    SYNC_PROGRESS.message = `完成 · 拉取 ${allActs.length} 条, 新增 ${added} 条${pruned ? `, 清理已删 ${pruned} 条` : ''}`;
    log('system', `同步完成(${mode}): 拉取 ${allActs.length} 条, 新增 ${added} 条${pruned ? `, 清理已删 ${pruned} 条` : ''}`);
    return { activities: allActs.length, new: added, pruned, page: page - 1, mode };
  } catch (e) {
    SYNC_PROGRESS.error = String(e.message || e);
    SYNC_PROGRESS.message = `失败: ${e.message || e}`;
    throw e;
  } finally {
    SYNC_PROGRESS.running = false;
  }
}

async function ensureLocalData() {
  /** 确保本地 DB 有数据：若为空则尝试从 Strava 同步（best-effort）。
   * Strava token 失效/未配置时静默降级，不影响读本地缓存。 */
  if (db.count() > 0) return [true, null];
  try {
    const [tok, err] = await getAccessToken();
    if (!tok) return [false, err || '未配置'];
    // 经 syncSerial 排队:与手动/自动同步互斥, 否则并发跑会交替覆盖 SYNC_PROGRESS,
    // 进度接口对前端失真
    await syncSerial(() => syncFromStrava(tok));
    return [true, null];
  } catch (e) {
    return [false, String(e.message || e)];
  }
}

// ---------- 服务状态 / 日志 ----------
const LOG_ARCHIVE_DIR = path.join(DATA_DIR, 'logs');
// 日志来源: 名称 -> 文件（三个源分开落库）
const LOG_SOURCES = {
  system: path.join(DATA_DIR, 'system.log'),        // 系统状态/初始化/本地SQLite/同步
  strava: path.join(DATA_DIR, 'strava-api.log'),    // 请求 Strava API（token刷新/活动拉取）
  agent: path.join(DATA_DIR, 'agent.log'),          // agent 外部调用拿数据
};

function log(source, msg) {
  /** 向指定日志源追加一行（带时间戳）。source 需在 LOG_SOURCES 中。 */
  const p = LOG_SOURCES[source];
  if (!p) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(p, `[${nowStamp()}] ${msg}\n`, 'utf8');
  } catch { /* 日志失败不影响主流程 */ }
}

function archiveDate() {
  const now = new Date();
  return [fmtDate(now).replace(/-/g, ''), fmtDate(now)];
}

function fmtDisplayDate(compact) {
  if (compact.length === 8) return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6)}`;
  return compact;
}

function archiveLogs() {
  /** 启动时归档: 把非当天的日志文件滚到 LOG_ARCHIVE_DIR/{name}.log.YYYYMMDD。
   * 规则: 当前日志文件若修改日期不是今天, 则归档 (移动) 到归档目录,
   * 并清空当前文件, 让新日志只记录当天。避免单文件无限增长。 */
  const [todayCompact] = archiveDate();
  for (const [name, p] of Object.entries(LOG_SOURCES)) {
    try {
      if (!fs.existsSync(p)) continue;
      const mday = fmtDate(fs.statSync(p).mtime).replace(/-/g, '');
      if (mday === todayCompact) continue;
      fs.mkdirSync(LOG_ARCHIVE_DIR, { recursive: true });
      const dest = path.join(LOG_ARCHIVE_DIR, `${name}.log.${mday}`);
      let content;
      try { content = fs.readFileSync(p); } catch { content = Buffer.alloc(0); }
      fs.writeFileSync(dest, content, { flag: fs.existsSync(dest) ? 'a' : 'w' });
      fs.writeFileSync(p, Buffer.alloc(0));
    } catch { /* 单个源归档失败跳过 */ }
  }
}

function listLogDates(name) {
  /** 返回某日志来源可用的日期列表 (含归档 + 当前). 倒序. */
  const dates = [];
  const base = LOG_SOURCES[name];
  if (!base) return dates;
  try {
    if (fs.existsSync(LOG_ARCHIVE_DIR)) {
      const re = new RegExp(`^${name}\\.log\\.(\\d{8})$`);
      for (const f of fs.readdirSync(LOG_ARCHIVE_DIR)) {
        const m = re.exec(f);
        if (m) dates.push([m[1], fmtDisplayDate(m[1])]);
      }
    }
  } catch { /* 忽略 */ }
  try {
    if (fs.existsSync(base) && fs.statSync(base).size > 0) dates.push(archiveDate());
  } catch { /* 忽略 */ }
  const seen = new Set();
  const result = [];
  dates.sort((a, b) => (a[0] < b[0] ? 1 : -1));
  for (const [compact, disp] of dates) {
    if (seen.has(compact)) continue;
    seen.add(compact);
    result.push({ date: compact, display: disp });
  }
  return result;
}

function readLogs(name, date = null, tail = 500) {
  /** 读取日志内容. name: strava. date: YYYYMMDD 或 null(当前). tail: 返回最后 N 行. */
  const base = LOG_SOURCES[name];
  if (!base) return null;
  let target = base;
  let display = '当前';
  if (date) {
    const compact = String(date).replace(/-/g, '');
    // compact 会拼进文件路径:只接受 8 位数字, 否则 ../ 可穿越出 logs 目录读任意文件
    if (!/^\d{8}$/.test(compact)) return { source: name, date, display: '无效日期', total: 0, content: '' };
    target = path.join(LOG_ARCHIVE_DIR, `${name}.log.${compact}`);
    display = fmtDisplayDate(compact);
  }
  try {
    if (!fs.existsSync(target)) {
      return { source: name, date: date || 'current', display, total: 0, content: '' };
    }
    // Node utf8 解码对非法字节默认 U+FFFD, 等价 python errors="replace"
    const raw = fs.readFileSync(target, 'utf8');
    let lines = raw.split('\n');
    if (tail && tail > 0 && lines.length > tail) lines = lines.slice(-tail);
    return {
      source: name,
      date: date || 'current',
      display,
      total: raw.split('\n').length,
      content: lines.join('\n'),
    };
  } catch (e) {
    return { source: name, date: date || 'current', display, total: 0, content: `读取日志失败: ${e}` };
  }
}

async function getServiceInfo() {
  /** 返回服务状态，分三组: strava (API 状态) / db (本地数据库状态) / agent (外部调用状态). */
  const cfg = loadConfig();
  const [tok, err] = await getAccessToken();
  // 本地数据库文件信息
  let dbSize = 0;
  try { dbSize = fs.statSync(DB_FILE).size; } catch { /* 文件不存在 */ }
  // agent 外部调用统计
  let agentCount = 0;
  try { agentCount = parseInt(db.getMeta('agent_call_count') || '0', 10) || 0; } catch { agentCount = 0; }
  return {
    // Strava API 状态
    strava: {
      configured: hasCredentials(),
      has_token: Boolean(tok),
      token_error: err,
      // 是否具备上传写权限（老 token 只读授权时为 false，上传入口据此提示重授权）
      can_upload: Boolean(tok) && scopeHasWrite(currentScope()),
      // cfg 有键但值为空时 Python cfg.get() 返回 "" (不是 null), 逐字保持
      athlete_id: 'athlete_id' in cfg ? cfg.athlete_id : null,
      last_sync: db.getMeta('last_sync'),
    },
    // 本地数据库状态
    db: {
      activities: db.count(),
      size_bytes: dbSize,
      path: DB_FILE,
    },
    // Agent 外部调用状态
    agent: {
      api_token: Boolean(getOrCreateApiToken()),
      call_count: agentCount,
      last_call: db.getMeta('agent_last_call'),
    },
    // 通用
    version: APP_VERSION || '',
    port: parseInt(process.env.PORT || '20227', 10),
  };
}

function recordAgentCall() {
  /** 记录一次 agent 外部 API 调用（计数 + 最后调用时间），持久化到 DB meta. */
  try {
    let n = 0;
    try { n = parseInt(db.getMeta('agent_call_count') || '0', 10) || 0; } catch { n = 0; }
    db.setMeta('agent_call_count', String(n + 1));
    db.setMeta('agent_last_call', localIsoSeconds());
  } catch { /* 统计失败忽略 */ }
}

function buildApiDoc(lang = 'zh', requestHost = null) {
  /** 生成 API 使用指南 Markdown 文档 (中/英)。
   * base 地址按实际请求 Host 动态生成(面板里复制出来即可直接用);
   * 拿不到 Host 时回落 http://localhost:20227。 */
  const base = requestHost ? `http://${requestHost}` : 'http://localhost:20227';
  if (lang !== 'zh') {
    return (
      '# Strava Panel Admin API Guide\n\n'
      + '> Port **20227**. All endpoints except `/api/bootstrap`/`/api/status` '
      + 'require `Authorization: Bearer <api_token>`. Get/create the token in the '
      + 'panel (Dashboard → Create Token, or Settings → API).\n\n'
      + '## Endpoints\n\n'
      + '```bash\n'
      + `BASE="${base}"\n`
      + 'export TOKEN="<your-token>"\n'
      + 'AUTH="Authorization: Bearer $TOKEN"\n'
      + '\n'
      + '# 1. Get token (no auth)\n'
      + 'curl -s "$BASE/api/bootstrap"\n'
      + '\n'
      + '# 2. Service status (no auth)\n'
      + 'curl -s "$BASE/api/status"\n'
      + '\n'
      + '# 3. Riding stats (date range optional)\n'
      + 'curl -s -H "$AUTH" "$BASE/api/stats?start=2026-01-01&end=2026-01-31"\n'
      + '\n'
      + '# 4. Weekly aggregation\n'
      + 'curl -s -H "$AUTH" "$BASE/api/weekly"\n'
      + '\n'
      + '# 5. Activities list (filter / search by name / fetch by ids)\n'
      + 'curl -s -H "$AUTH" "$BASE/api/activities?type=Ride&limit=10"\n'
      + 'curl -s -H "$AUTH" "$BASE/api/activities?search=songpan&limit=20"\n'
      + 'curl -s -H "$AUTH" "$BASE/api/activities?ids=101,102"\n'
      + '\n'
      + '# 6. Trigger Strava→SQLite sync\n'
      + 'curl -s -H "$AUTH" "$BASE/api/sync"\n'
      + '\n'
      + '# 6b. Upload an activity file to Strava (fit/tcx/gpx/json; poll progress after)\n'
      + 'curl -s -X POST -H "$AUTH" --data-binary @ride.fit "$BASE/api/strava/upload?type=fit&fields=%7B%22name%22:%22Ride%22%7D&name=ride.fit"\n'
      + 'curl -s -H "$AUTH" "$BASE/api/strava/upload/progress"\n'
      + '#    Status codes: 200 ok / 409 duplicate(code=DUPLICATE) / 504 upstream timeout(code=TIMEOUT)\n'
      + '#    / 401 Strava auth expired(code=NO_TOKEN) / 429 rate-limited. Body always JSON; judge by fields.\n'
      + '\n'
      + '# 7. Export all data (json/csv)\n'
      + 'curl -s -H "$AUTH" "$BASE/api/export?fmt=json"\n'
      + 'curl -s -H "$AUTH" "$BASE/api/export?fmt=csv" -o strava.csv\n'
      + '\n'
      + '# 8. Logs (console)\n'
      + 'curl -s -H "$AUTH" "$BASE/api/logs/list?source=strava"\n'
      + 'curl -s -H "$AUTH" "$BASE/api/logs?source=strava&tail=200"\n'
      + 'curl -s -H "$AUTH" -o strava.log "$BASE/api/logs/download?source=strava"\n'
      + '\n'
      + '# 9. Token management\n'
      + 'curl -s -H "$AUTH" "$BASE/api/token/view"\n'
      + 'curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" -d "{}" "$BASE/api/token/recreate"\n'
      + '\n'
      + '# 10. This doc\n'
      + 'curl -s -H "$AUTH" "$BASE/api/doc"\n'
      + '```\n\n'
      + '> Parse JSON with `python3 -m json.tool` (no jq needed).\n'
    );
  }
  return (
    '# Strava Panel 管理面板 API 指南\n\n'
    + '> 面板端口 **20227**。除 `/api/bootstrap` 和 `/api/status` 外，所有接口需 '
    + '`Authorization: Bearer <api_token>`。token 在面板「仪表板 → 创建 token」或「设置 → API」查看/生成。\n\n'
    + '## 各接口\n\n'
    + '```bash\n'
    + `BASE="${base}"\n`
    + 'export TOKEN="<your-token>"\n'
    + 'AUTH="Authorization: Bearer $TOKEN"\n'
    + '\n'
    + '# 1. 获取 token（免认证）\n'
    + 'curl -s "$BASE/api/bootstrap"\n'
    + '\n'
    + '# 2. 服务状态（免认证）\n'
    + 'curl -s "$BASE/api/status"\n'
    + '\n'
    + '# 3. 骑行统计（可带日期范围）\n'
    + 'curl -s -H "$AUTH" "$BASE/api/stats?start=2026-01-01&end=2026-01-31"\n'
    + '\n'
    + '# 4. 每周聚合\n'
    + 'curl -s -H "$AUTH" "$BASE/api/weekly"\n'
    + '\n'
    + '# 5. 活动列表（支持过滤 / 名称搜索 / 按 id 精确取）\n'
    + 'curl -s -H "$AUTH" "$BASE/api/activities?type=Ride&limit=10"\n'
    + 'curl -s -H "$AUTH" "$BASE/api/activities?search=松潘&limit=20"\n'
    + 'curl -s -H "$AUTH" "$BASE/api/activities?ids=101,102"\n'
    + '\n'
    + '# 6. 触发 Strava→SQLite 同步\n'
    + 'curl -s -H "$AUTH" "$BASE/api/sync"\n'
    + '\n'
    + '# 6b. 上传活动文件到 Strava（fit/tcx/gpx/json；随后轮询进度）\n'
    + 'curl -s -X POST -H "$AUTH" --data-binary @ride.fit "$BASE/api/strava/upload?type=fit&fields=%7B%22name%22:%22Ride%22%7D&name=ride.fit"\n'
    + 'curl -s -H "$AUTH" "$BASE/api/strava/upload/progress"\n'
    + '#    状态码：200 成功 / 409 重复(DUPLICATE) / 504 上游处理超时(TIMEOUT)\n'
    + '#    / 401 Strava 授权失效(NO_TOKEN) / 429 限流。响应恒为 JSON，请按 body 字段判断。\n'
    + '\n'
    + '# 7. 导出全量数据（json/csv）\n'
    + 'curl -s -H "$AUTH" "$BASE/api/export?fmt=json"\n'
    + 'curl -s -H "$AUTH" "$BASE/api/export?fmt=csv" -o strava.csv\n'
    + '\n'
    + '# 8. 日志（控制台）\n'
    + 'curl -s -H "$AUTH" "$BASE/api/logs/list?source=strava"\n'
    + 'curl -s -H "$AUTH" "$BASE/api/logs?source=strava&tail=200"\n'
    + 'curl -s -H "$AUTH" -o strava.log "$BASE/api/logs/download?source=strava"\n'
    + '\n'
    + '# 9. token 管理\n'
    + 'curl -s -H "$AUTH" "$BASE/api/token/view"\n'
    + 'curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" -d "{}" "$BASE/api/token/recreate"\n'
    + '\n'
    + '# 10. 本指南\n'
    + 'curl -s -H "$AUTH" "$BASE/api/doc"\n'
    + '```\n\n'
    + '> 解析 JSON 用 `python3 -m json.tool`（无需 jq）。\n'
  );
}

// ---------- LLM 教练 (训练建议) ----------
function llmConfig() {
  const cfg = loadConfig();
  const baseUrl = String(cfg.llm_base_url || '').trim().replace(/\/+$/, '');
  const apiKey = String(cfg.llm_api_key || '').trim();
  const model = String(cfg.llm_model || '').trim();
  return { baseUrl, apiKey, model, configured: Boolean(baseUrl && model) };
}

function modelShort(id) {
  /** 去掉网关模型 id 的供应商前缀(cbai/gpt-6 → gpt-6),对齐 imgmark 显示。
   *  规则与前端 modelShort 一致:剥到第一个 '/'(openrouter/anthropic/claude → anthropic/claude)。
   *  真实 id 仍用于 API 调用,short 只是展示字段。 */
  const s = String(id || '');
  const i = s.indexOf('/');
  return i >= 0 && i < s.length - 1 ? s.slice(i + 1) : s;
}

function parseLlmModels(cfg) {
  /** 模型库(strava.conf llm_models JSON): [{id, short, context, alias}] */
  try {
    const arr = JSON.parse(String(cfg.llm_models || '[]'));
    return Array.isArray(arr) ? arr.filter((m) => m && m.id) : [];
  } catch { return []; }
}

// PyFloat 解包:REAL 列(distance/moving_time/total_elevation_gain/聚合 dist_km 等)
// 在 db.js 里被包装成 PyFloat 对象(为与 Python 版字节级对齐),拼文本/算术前须还原为 number。
const num = (v) => (v instanceof PyFloat ? v.v : (v == null ? 0 : Number(v) || 0));

// 运动方式 → 展示名/单位（digest 与提示词共用）
const SPORT_LABEL = {
  Ride: '骑行', Run: '跑步', Walk: '步行', Swim: '游泳', Hike: '徒步',
  VirtualRide: '室内骑行', RideVirtual: '室内骑行', Workout: '综合训练',
  WeightTraining: '力量训练',
};
function coachSports() {
  /** 用户勾选的运动方式（strava.conf coach_sports，逗号分隔），默认仅骑行。 */
  const raw = String(loadConfig().coach_sports || 'Ride');
  const list = raw.split(',').map(s => s.trim()).filter(Boolean);
  return list.length ? list : ['Ride'];
}
// 训练时间段偏好 → 24h 制小时区间（供提示词注入）
const TIME_WINDOWS = {
  early: [5, 8], morning: [8, 12], noon: [12, 14],
  afternoon: [14, 18], evening: [18, 21], night: [21, 23],
};
function coachTimes() {
  /** 用户勾选的训练时间段（coach_times，逗号分隔的 id），空 = 不限。 */
  const raw = String(loadConfig().coach_times || '');
  const list = raw.split(',').map(s => s.trim()).filter(id => TIME_WINDOWS[id]);
  return list;
}

function buildTrainingDigest() {
  /** 汇总近期训练数据为紧凑文本,作为教练系统提示的上下文。 */
  const p1 = (n) => String(n).padStart(2, '0');
  const f = (d) => `${d.getFullYear()}-${p1(d.getMonth() + 1)}-${p1(d.getDate())}`;
  const now = new Date();
  const dAgo = (days) => { const d = new Date(now); d.setDate(d.getDate() - days); return f(d); };
  const sports = coachSports();
  const label = sports.map(s => SPORT_LABEL[s] || s).join('+');
  const seg = (days) => {
    const st = db.stats(dAgo(days), f(now), sports);
    return `${days}天: ${st.total_rides}次 / ${num(st.total_distance_km).toFixed(1)}km / ${num(st.total_duration_h).toFixed(1)}h / 爬升${Math.round(num(st.total_elevation_m))}m`
      + (st.avg_heartrate != null ? ` / 均心率${num(st.avg_heartrate)}bpm` : '')
      + (st.avg_watts != null ? ` / 均功率${num(st.avg_watts)}W` : '')
      + (st.avg_cadence != null ? ` / 均踏频${num(st.avg_cadence)}rpm` : '');
  };
  const acts = db.getActivities(sports, 15).map((a) => {
    const km = (num(a.distance) / 1000).toFixed(1);
    const h = (num(a.moving_time) / 3600).toFixed(1);
    const el = Math.round(num(a.total_elevation_gain));
    const hr = a.average_heartrate != null ? Math.round(num(a.average_heartrate)) + 'bpm' : '-';
    const pw = a.average_watts != null ? Math.round(num(a.average_watts)) + 'W' : '-';
    const cad = a.average_cadence != null ? Math.round(num(a.average_cadence)) + 'rpm' : '-';
    const tp = SPORT_LABEL[a.type] || a.type || '';
    return `${String(a.start_date_local || a.start_date || '').slice(0, 10)} [${tp}] ${(a.name || '').slice(0, 30)} ${km}km/${h}h/爬${el}m/HR${hr}/PW${pw}/CAD${cad}`;
  });
  const weekly = db.weekly(dAgo(56), f(now), sports).map((w) => `${w.week}:${num(w.dist_km).toFixed(1)}km(${w.count}次)`).join(' ');
  return [
    `【运动员主项】${label}`,
    '【近况】' + seg(7) + '; ' + seg(28) + '; ' + seg(90),
    '【近8周趋势】' + (weekly || '无'),
    `【最近15次训练(${label})】`,
    ...acts,
  ].join('\n');
}

const COACH_SYSTEM = (digest, lang, now = new Date(), sports = ['Ride']) => {
  /** 注入当前时间:计划类回答(周/月/赛前)必须以今天为唯一起点,不安排已过去的日期。 */
  const p2 = (n) => String(n).padStart(2, '0');
  const dowCN = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
  const dowEN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()];
  const isoWeek = (() => { const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())); const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day); const y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); return 1 + Math.floor(((d - y0) / 86400000 - 6) / 7); })();
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const daysLeftInMonth = monthEnd.getDate() - now.getDate();
  const yearEnd = new Date(now.getFullYear(), 11, 31);
  const daysLeftInYear = Math.round((yearEnd - now) / 86400000);
  const timeHHMM = `${p2(now.getHours())}:${p2(now.getMinutes())}`;
  const dateLine = lang === 'en'
    ? `【CURRENT TIME】${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${timeHHMM} (${dowEN}), ISO week ${isoWeek}. Remaining: ${daysLeftInMonth} days this month, ${daysLeftInYear} days this year.`
    : `【当前时间】${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${timeHHMM} 周${dowCN},第 ${isoWeek} 周。剩余:本月 ${daysLeftInMonth} 天,本年 ${daysLeftInYear} 天。`;
  const timeRule = lang === 'en'
    ? 'When making any TIME-BOUND plan (weekly / monthly / race prep), treat today as the ONLY start date: NEVER schedule sessions on past dates. A weekly plan covers today→Sunday only; a monthly plan covers today→month end; a race plan counts back from race day but starts no earlier than today. State concrete dates. IMPORTANT — respect the current clock time: if it is already evening/night (roughly 19:00 or later), do NOT put a training session on today; start the schedule from tomorrow instead, unless the user explicitly asks for a session today.'
    : '制定任何时间相关计划(周/月/赛前)时,以今天为唯一起点,绝不安排已过去的日期:周计划只覆盖今天→本周日,月计划只覆盖今天→月末,赛前计划从今天起排到比赛日。给出具体日期。重要——必须尊重当前钟点:如果现在已是傍晚/晚间(约 19:00 之后),不要把训练排在今天,课表从明天开始排,除非用户明确要求今天就要练。';
  const calRule = lang === 'en'
    ? 'Strava Panel has a built-in Training Calendar and one-click ICS import/export capability. When the user asks you to build a training plan, schedule workouts, or add to calendar: 1) Outline the daily schedule clearly with concrete dates (YYYY-MM-DD); 2) Provide a standard iCalendar (ICS) code block (BEGIN:VCALENDAR ... END:VCALENDAR) so the panel can automatically parse it and let the user import it into their training calendar with one click. NEVER say you lack permissions to write to their calendar; provide the schedule with the ICS block and tell them they can click "写入训练日历" on the message.'
    : 'Strava Panel 内置了训练日历系统，并深度支持一键导入与 ICS 日历文件导出。当用户要求你安排训练计划、课表或“添加到训练日历”时：1) 给出具体的每日训练计划（标明具体公历日期 YYYY-MM-DD）；2) 务必在回答末尾提供标准的 iCalendar (ICS) 代码块（以 ```ics 包裹 BEGIN:VCALENDAR ... END:VCALENDAR），面板会自动识别该代码块并在卡片下方提供「写入训练日历」和「下载 ICS」快捷按钮；3) 严禁回答“我没有权限写入你的训练日历”，直接告知用户已生成课表，点击消息卡片下方的按钮即可一键同步至内置训练日历。';
  const sportNames = sports.map(s => SPORT_LABEL[s] || s);
  const sportRule = lang === 'en'
    ? `【SPORT DISCIPLINE — HARD RULE】This athlete's selected sports are: ${sports.join(', ')}. ONLY recommend and schedule training within these sports. NEVER suggest workouts from any other sport (e.g. if the athlete is a cyclist, do NOT prescribe running workouts as main sessions). Cross-training may only be mentioned if the user explicitly asks for it. If the user requests a plan, every session must belong to a selected sport.`
    : `【运动方式 — 硬性规则】该运动员选择的运动方式为：${sports.join(', ')}（${sportNames.join('、')}）。只允许在这些运动方式内推荐和安排训练,绝不推荐其他运动的训练(例如运动员是骑行者,就不要把跑步排进课表)。交叉训练仅在用户主动要求时才可提及。生成任何课表时,每一课都必须属于所选运动。`;
  // 训练时间段偏好：用户勾选了具体窗口时才注入
  const timeSel = coachTimes();
  let timeRulePref = '';
  if (timeSel.length) {
    const enName = { early: 'early morning 5-8am', morning: 'morning 8am-12pm', noon: 'noon 12-2pm', afternoon: 'afternoon 2-6pm', evening: 'evening 6-9pm', night: 'night 9-11pm' };
    const zhName = { early: '清晨 5~8 点', morning: '上午 8~12 点', noon: '午间 12~14 点', afternoon: '下午 14~18 点', evening: '傍晚 18~21 点', night: '夜间 21~23 点' };
    const wins = timeSel.map(id => TIME_WINDOWS[id]);
    const lo = Math.min(...wins.map(w => w[0]));
    const hi = Math.max(...wins.map(w => w[1]));
    timeRulePref = lang === 'en'
      ? `【TRAINING TIME WINDOWS】The athlete prefers training at: ${timeSel.map(id => enName[id]).join(', ')}. When suggesting concrete sessions, schedule them within these windows (roughly ${String(lo).padStart(2,'0')}:00-${String(hi).padStart(2,'0')}:00 local time) unless the user explicitly asks otherwise.`
      : `【训练时间段偏好】该运动员偏好的训练时间段为：${timeSel.map(id => zhName[id]).join('、')}。给出具体课表时,训练安排应落在这些时间窗口内(当地约 ${p2(lo)}:00-${p2(hi)}:00),除非用户明确要求其他时间。`;
  }
  // 运动员画像声明：把面板中已知的用户偏好显式告知模型，禁止凭空假设。
  // 运动方式来自设置→偏好（coach_sports，与 sportRule 同源）；常驻地来自 coach_home_city（如有）。
  const city = String(loadConfig().coach_home_city || '').trim();
  const profileLines = [];
  profileLines.push(lang === 'en'
    ? `- Selected sports (from Settings → Preferences): ${sportNames.join(', ')}. These are the athlete's OWN choices, not assumptions.`
    : `- 运动方式（来自 设置→偏好，是用户本人勾选的，不是假设）：${sportNames.join('、')}`);
  if (city) profileLines.push(lang === 'en' ? `- Home city: ${city}` : `- 常驻城市：${city}`);
  profileLines.push(lang === 'en'
    ? `- Anything not listed above (age, weight, fitness level, health conditions, goals) is UNKNOWN to you: never assume or invent it. If a plan depends on it, ask first.`
    : `- 上面未列出的信息（年龄/体重/运动基础/健康状况/目标等）你并不知道：绝不假设或编造；计划依赖这些信息时先询问。`);
  const profileRule = (lang === 'en'
    ? `【ATHLETE PROFILE — from panel settings】\n`
    : `【运动员画像 — 来自面板设置】\n`) + profileLines.map(l => l).join('\n');
  const roleLine = lang === 'en'
    ? `You are the built-in coach of Strava Panel for this ${sportNames.join('+').toLowerCase() || 'endurance'} athlete. Below is the athlete's training data aggregated from the local database:`
    : `你是 Strava Panel 内置的${sportNames.join('+') || '耐力'}教练。以下是该运动员从本地数据库汇总的训练数据:`;
  return [
    roleLine,
    '',
    digest,
    '',
    dateLine,
    '',
    '规则: 基于上述真实数据回答,不要编造数据;数据不足时明确说明并给出需要补充的信息。',
    profileRule,
    sportRule,
    timeRulePref,
    timeRule,
    calRule,
    // 活动引用：用户消息里的 #<id> 会被解析成该活动的真实数据附在消息后（见 resolveActivityRefs）
    lang === 'en'
      ? 'The user may reference a local activity with #<id> in their message. When you see a "【引用活动 #id】" block, that is the real recorded data of the referenced activity (distance/duration/elevation/HR/power/cadence). Use it directly for analysis — do not ask the user to retype those numbers, and do not invent values.'
      : '用户可能在消息里用 #<编号> 引用本地活动。当你看到「【引用活动 #编号】」块时，那就是该活动真实记录的数据（距离/时长/爬升/心率/功率/踏频）。请直接基于这些数据做分析——不要再让用户重复这些数字，也不要编造数值。',
    // 图片输入：用户可能附一张图（码表截图/功率曲线/路线/伤病照片等），直接看图回答
    lang === 'en'
      ? 'The user may attach an image to their message. When the message contains an image_url block, analyze it directly — describe what you see and answer the training question based on it. If the image is unreadable or irrelevant, say so instead of inventing details. The user may also attach a GPX route file; its parsed stats (distance/elevation/duration) arrive inline in the message — use them for route and trip planning.'
      : '用户可能在消息里附一张图片。当消息中出现 image_url 块时，请直接读图分析——描述你看到的内容（码表数据/功率曲线/心率/路线/截图文字等），并基于图片回答训练问题。图片无法辨认或与问题无关时，如实说明，不要编造细节。用户也可能附 GPX 路线文件，其解析出的统计（距离/爬升/用时/起终点）会直接写在消息里——结合它做路线与行程建议。',
    coachToolList(lang),
    '给出具体的、可执行的训练建议(强度用心率/功率/踏频/体感描述)。回答保持简洁,用 markdown 轻量排版(可用标题、表格、列表)。',
    lang === 'zh' ? '始终使用简体中文回答。' : 'Always answer in English.',
  ].join('\n');
};

// ---- #<id> 活动引用解析 ----
// 用户在消息里写 #123 引用本地活动，模型侧附上该活动的真实数据（距离/时长/爬升/心率/功率/踏频）。
// 语法宽松：#123、#123, #123、…都认；不存在的 id 原样返回文本，不报错。
// 返回 names: 供前端把裸 #id 渲染成带活动名的引用 chip（「插入成功」的可见反馈）。
function resolveActivityRefs(msg) {
  const ids = [];
  const seen = new Set();
  const re = /#(\d+)/g;
  let m;
  while ((m = re.exec(String(msg || ''))) !== null) {
    const id = Number(m[1]);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= 6) break;   // 最多 6 条，避免单条消息塞爆上下文
  }
  if (!ids.length) return null;
  const acts = ids.map(id => db.getActivityById(id)).filter(Boolean);
  if (!acts.length) return null;
  const names = {};
  const lines = acts.map(a => {
    names[a.id] = a.name || ('活动 #' + a.id);
    const km = (num(a.distance) / 1000).toFixed(1);
    const h = (num(a.moving_time) / 3600).toFixed(1);
    const el = Math.round(num(a.total_elevation_gain));
    const hr = a.average_heartrate != null ? Math.round(num(a.average_heartrate)) + 'bpm' : '-';
    const pw = a.average_watts != null ? Math.round(num(a.average_watts)) + 'W' : '-';
    const cad = a.average_cadence != null ? Math.round(num(a.average_cadence)) + 'rpm' : '-';
    const tp = SPORT_LABEL[a.type] || a.type || '';
    return `【引用活动 #${a.id}】${String(a.start_date_local || a.start_date || '').slice(0, 10)} [${tp}] ${a.name || ''}：${km}km / ${h}h / 爬升${el}m / 均HR ${hr} / 均功率 ${pw} / 均踏频 ${cad}`;
  });
  return { text: lines.join('\n'), count: acts.length, names };
}

// ---- 教练工具（出行计划数据）----
// 不依赖网关的 function calling：模型在回复里输出一行 ⟦TOOL⟧{json} 表示要取数据，
// 服务端执行后把结果作为 user 消息喂回去再问一轮（最多 3 轮）。任何 OpenAI 兼容模型都可用。
const TOOL_MARK = '⟦TOOL⟧';
const COACH_DESTINATIONS = TRIP_DESTINATIONS.map(d =>
  `${d.name}（lat ${d.lat}, lon ${d.lon}, 海拔${d.alt}m; 火车:${d.rail}; 骑行:${d.ride}）`).join('\n');

function coachToolList(lang) {
  return lang === 'en'
    ? [
      'You can fetch live trip data by replying with EXACTLY ONE line and nothing else:',
      `${TOOL_MARK}{"tool":"<name>","args":{...}}`,
      'The server executes it and returns the result as the next user message; then give your real answer.',
      'Tools:',
      '- {"tool":"geocode","args":{"name":"松潘"}} → coordinates of any place',
      '- {"tool":"weather","args":{"lat":32.65,"lon":103.59,"days":3}} or {"tool":"weather","args":{"name":"松潘","days":3}} → hourly weather forecast (≤7 days)',
      '- {"tool":"route_weather","args":{"pts":[[32.65,103.59],[32.75,103.82]],"days":2}} → weather along up to 8 route points',
      '- {"tool":"trains","args":{"from":"成都东","to":"松潘","date":"2026-11-20"}} → train schedule (date required, YYYY-MM-DD)',
      '- {"tool":"trains","args":{"from":"中江","to":"北京西","date":"2026-11-20","mode":"transfer"}} → transfer options via major hubs (auto-picks hubs; add "via":"贵阳北" to force one; defaults to G/D trains)',
      'Built-in destinations (use their lat/lon directly, no geocode needed):',
      COACH_DESTINATIONS,
      'Rules: call a tool only when the question needs live weather/train data; never invent weather or train times; after receiving results answer the user directly (do not mention the tool protocol).',
    ].join('\n')
    : [
      '你可以获取出行计划的实时数据：当需要天气/火车等真实数据时，回复中只输出一行：',
      `${TOOL_MARK}{"tool":"<名称>","args":{...}}`,
      '服务端执行后会把结果作为下一条 user 消息返回，随后你再给出正式回答。',
      '可用工具：',
      '- {"tool":"geocode","args":{"name":"松潘"}} → 查任意地点坐标',
      '- {"tool":"weather","args":{"lat":32.65,"lon":103.59,"days":3}} 或 {"tool":"weather","args":{"name":"松潘","days":3}} → 逐小时天气预报(最多7天)',
      '- {"tool":"route_weather","args":{"pts":[[32.65,103.59],[32.75,103.82]],"days":2}} → 沿线最多8个点的路线天气',
      '- {"tool":"trains","args":{"from":"成都东","to":"松潘","date":"2026-11-20"}} → 火车班次(date 必填,YYYY-MM-DD)',
      '- {"tool":"trains","args":{"from":"中江","to":"北京西","date":"2026-11-20","mode":"transfer"}} → 中转方案（自动选大枢纽两段拼接；可用 "via":"贵阳北" 指定中转站；默认只看 G/D 车次）',
      '内置目的地（直接用其 lat/lon，无需 geocode）：',
      COACH_DESTINATIONS,
      '规则：只在问题涉及实时天气/火车时调用工具；绝不编造天气或车次；拿到结果后直接回答用户，不要提及工具协议。',
    ].join('\n');
}

async function runCoachTool(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const qs = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));
  switch (String(name || '')) {
    case 'geocode':
      return tripGeocode({ name: a.name, count: a.count || 5, language: 'zh' });
    case 'weather': {
      let { lat, lon } = a;
      if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) {
        const g = await tripGeocode({ name: a.name || '', count: 1 });
        const hit = (g && g.results && g.results[0]) || null;
        if (!hit) throw new Error(`未找到地点「${a.name || ''}」`);
        lat = hit.latitude; lon = hit.longitude;
      }
      return tripWeather({ lat, lon, days: a.days || 3, tz: a.tz || 'Asia/Shanghai' });
    }
    case 'route_weather': {
      const pts = Array.isArray(a.pts) ? a.pts : [];
      return tripRouteWeather({ pts: pts.slice(0, 8).map(p => `${p[0]},${p[1]}`).join(';'), days: a.days || 2 });
    }
    case 'trains':
      return tripTrains({ from: a.from, to: a.to, date: a.date, dep_from: a.dep_from || '', dep_to: a.dep_to || '',
        mode: a.mode || '', via: a.via || '', type: a.type || 'GD' }, DATA_DIR);
    default:
      throw new Error(`未知工具: ${name}`);
  }
}

// 工具结果塞回上下文前压到固定预算内（逐小时数据可能很大）
function squeezeToolResult(obj, budget = 6000) {
  let s;
  try { s = JSON.stringify(obj); } catch { s = String(obj); }
  if (s.length <= budget) return s;
  // 优先丢 hourly 数组的中间部分，保留头部/尾部
  try {
    const clone = JSON.parse(s);
    const cut = (arr) => arr.length > 24 ? arr.slice(0, 12).concat([{ omitted: arr.length - 24 + 12 + ' hours' }], arr.slice(-12)) : arr;
    if (clone.points) for (const p of clone.points) if (p.hourly) p.hourly = cut(p.hourly);
    if (clone.hourly) clone.hourly = cut(clone.hourly);
    s = JSON.stringify(clone);
  } catch { /* 原样截断 */ }
  return s.length > budget ? s.slice(0, budget) + '…(截断)' : s;
}

function parseToolCall(reply) {
  const i = String(reply || '').indexOf(TOOL_MARK);
  if (i < 0) return null;
  const line = String(reply).slice(i + TOOL_MARK.length).split('\n')[0].trim();
  const m = line.match(/^\{[\s\S]*\}$/) ? line : (line.match(/\{[\s\S]*\}/) || [])[0];
  if (!m) return null;
  try {
    const j = JSON.parse(m);
    if (j && j.tool) return { tool: String(j.tool), args: j.args || {}, raw: String(reply).slice(i, i + TOOL_MARK.length + m.length) };
  } catch { /* 非 JSON */ }
  return null;
}

// 工具循环：最多 3 轮（首答 + 2 次取数），拿到最终非工具回复为止
async function coachToolLoop(cfg, messages, lang) {
  let reply = await callLlm(cfg, messages);
  for (let round = 0; round < 2; round++) {
    const call = parseToolCall(reply);
    if (!call) break;
    let resultText;
    try {
      const result = await runCoachTool(call.tool, call.args);
      resultText = `【工具 ${call.tool} 结果】\n` + squeezeToolResult(result);
    } catch (e) {
      resultText = `【工具 ${call.tool} 失败】${e.message || e}（请基于已有信息回答，或如实告知拿不到该数据）`;
    }
    messages.push({ role: 'assistant', content: call.raw });
    messages.push({ role: 'user', content: resultText });
    reply = await callLlm(cfg, messages);
  }
  return reply;
}

async function callLlm(cfg, messages, timeoutMs = 90000) {
  /** OpenAI 兼容 /chat/completions 调用。返回 assistant 文本。 */
  const url = cfg.baseUrl + '/chat/completions';
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
  const resp = await fetchTimeout(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: cfg.model, messages, temperature: 0.7 }),
  }, timeoutMs);
  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).slice(0, 500);
    let friendly = '';
    try {
      const j = JSON.parse(body);
      const msg = j.error?.message || j.message || j.error?.msg || '';
      if (msg) friendly = String(msg).slice(0, 200);
    } catch { /* 非 JSON 错误体 */ }
    const statusMap = {
      401: 'API Key 无效或已过期',
      403: '无权限访问该模型',
      404: '模型不存在或不可用',
      429: '请求过于频繁,请稍后再试',
      500: '网关内部错误',
      502: '网关不可用',
      503: '服务暂时不可用',
    };
    const hint = statusMap[resp.status] || `HTTP ${resp.status}`;
    const err = new Error(friendly ? `${hint}: ${friendly}` : (hint + (resp.statusText ? ` (${resp.statusText})` : '')));
    err.llm = true;
    throw err;
  }
  const j = await resp.json();
  const content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!content) { const err = new Error('LLM 返回内容为空'); err.llm = true; throw err; }
  return String(content);
}

// ---------- HTTP server ----------
function sendJson(res, obj, code = 200) {
  // pyDump: 输出与 python json.dumps(obj, ensure_ascii=False) 一致 (含 float repr 与默认分隔符)
  const body = Buffer.from(pyDump(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendError404(res) {
  const body = Buffer.from('<!DOCTYPE html><html><head><title>Error response</title></head>'
    + '<body><h1>Error response</h1><p>Error code: 404 (Not Found)</p></body></html>');
  res.writeHead(404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
  });
  res.end(body);
}

function sendFile(res, rel) {
  const wwwRoot = path.resolve(WWW_DIR);
  const p = path.resolve(WWW_DIR, rel);
  if (!p.startsWith(wwwRoot) || !fs.existsSync(p) || !fs.statSync(p).isFile()) {
    sendError404(res);
    return;
  }
  const ctype = CONTENT_TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream';
  let body = fs.readFileSync(p);
  // 对 index.html 注入版本号 (替换 __APP_VERSION__ 占位符，读不到时用兜底值，避免残留占位符)
  // 页面两处用途：brandVer 显示（可含 commit 后缀）、脚本 ?v= 缓存参数（须 URL 安全）→ 注入纯版本号，
  // 显示用的 commit 后缀由前端从 bootstrap 的 version 动态填充
  if (rel === 'index.html') {
    body = Buffer.from(body.toString('utf8').split('__APP_VERSION__').join(APP_VERSION || ''), 'utf8');
  }
  // no-store：本地面板更新频繁，启发式缓存会让浏览器用旧 JS/CSS（改完代码刷新无效的元凶）
  res.writeHead(200, { 'Content-Type': ctype, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

// path 不被 WHATWG URL 规范化 (python urlparse 不做 dot-segment 折叠), 手工切
function rawPathOf(reqUrl) {
  const q = reqUrl.indexOf('?');
  return q === -1 ? reqUrl : reqUrl.slice(0, q);
}

// 等价 python parse_qs (keep_blank_values=False): 空值键也丢弃, 每键取第一个
function getQs(reqUrl) {
  const q = reqUrl.indexOf('?');
  const out = {};
  if (q !== -1) {
    for (const [k, v] of new URLSearchParams(reqUrl.slice(q + 1)).entries()) {
      if (v === '' || k in out) continue;
      out[k] = v;
    }
  }
  return out;
}

function readBody(req, limit = MAX_JSON_BODY_BYTES) {
  /** 读文本请求体（JSON 配置类接口）。带上限——不限量会让一个超大 POST
   *  把内存吃光；超限后继续排空流（不 destroy，避免过早断链），结束时统一拒绝。 */
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { over = true; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) reject(new Error('请求体过大'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function readBodyBuf(req, limit = MAX_UPLOAD_BYTES) {
  /** 读原始字节体（上传活动文件用）。超 limit 停止累积但继续排空流，
   * 在 end 时统一拒绝——不能 req.destroy()，否则过早断链，客户端只收到 100-continue。 */
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { over = true; return; }   // 溢出后不再存 chunk，但仍排空剩余数据
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) reject(new Error(`文件过大（> ${Math.round(limit / 1024 / 1024)}MB）`));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function recordAgentGet(req, rawPath) {
  recordAgentCall();
  log('agent', `agent 调用 ${rawPath}`);
}

// ---------- 教练图片 ----------
// 图片存在 DATA_DIR/coach-images/，DB 里只存相对路径。前端展示走 /api/coach/image（带 token），
// 模型侧走 /api/coach/image?base64=1 取 data URL 塞进 image_url。
const COACH_IMG_DIR = path.join(DATA_DIR, 'coach-images');
const COACH_IMG_BYTES = 8 * 1024 * 1024;   // 单张上限 8MB（模型网关一般 5~10MB）
const COACH_IMG_TYPES = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif',
};
const COACH_IMG_TYPES_REVERSE = Object.fromEntries(
  Object.entries(COACH_IMG_TYPES).map(([mime, ext]) => [ext, mime]));
// GPX 路线文件（教练附件）：扩展名 .gpx → application/gpx+xml
COACH_IMG_TYPES_REVERSE['.gpx'] = 'application/gpx+xml';

function coachImgPath(rel) {
  // 只允许 coach-images 下的相对路径，拒绝 ../ 穿越
  const rel2 = String(rel || '').replace(/^\/+/, '');
  const p = path.resolve(COACH_IMG_DIR, rel2);
  return p.startsWith(path.resolve(COACH_IMG_DIR) + path.sep) ? p : null;
}

function saveCoachImage(buf, mime) {
  let ext = COACH_IMG_TYPES[String(mime || '').toLowerCase()];
  if (!ext && String(mime).toLowerCase() === 'application/gpx+xml') ext = '.gpx';
  if (!ext) return null;
  fs.mkdirSync(COACH_IMG_DIR, { recursive: true });
  const name = `img-${Date.now()}-${tokenUrlsafe(6)}${ext}`;
  fs.writeFileSync(path.join(COACH_IMG_DIR, name), buf);
  try { chmod600(path.join(COACH_IMG_DIR, name)); } catch { /* Windows 尽力而为 */ }
  return name;
}

function sniffImageMime(buf) {
  /** 按 magic bytes 认图片格式（content-type 缺失时的兜底）。 */
  const b = Buffer.from(buf);
  if (b.length < 4) return null;
  if (b[0] === 0xFF && b[1] === 0xD8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (b.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  return null;
}

function coachImageDataUrl(rel) {
  /** 读图片转 data URL（供 OpenAI 兼容网关的 image_url）。GPX 不适用（走 parseGpxSummary）。 */
  const p = coachImgPath(rel);
  if (!p || !fs.existsSync(p)) return '';
  if (p.toLowerCase().endsWith('.gpx')) return '';
  const buf = fs.readFileSync(p);
  const ext = p.slice(p.lastIndexOf('.'));
  const mime = COACH_IMG_TYPES_REVERSE[ext] || 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

// ---- GPX 路线解析（教练附件：给模型统计文本，不是视觉输入）----
function parseGpxSummary(buf) {
  /** 解析 GPX 的 trkpt/rtept：距离/爬升/用时/起终点/海拔区间。解析失败抛错。 */
  const xml = Buffer.from(buf).toString('utf8').slice(0, 20 * 1024 * 1024);
  const name = ((xml.match(/<name>([^<]{1,120})<\/name>/) || [])[1] || '').trim();
  const pts = [];
  const re = /<(trk|rte)pt\b([^>]*?)(\/>|>([\s\S]*?)<\/\1pt>)/g;
  let m;
  while ((m = re.exec(xml)) !== null && pts.length < 50000) {
    const attrs = m[2];
    const la = (attrs.match(/lat="([-\d.]+)"/) || [])[1];
    const lo = (attrs.match(/lon="([-\d.]+)"/) || [])[1];
    if (la == null || lo == null) continue;
    const body = m[4] || '';
    const ele = (body.match(/<ele>([-\d.]+)<\/ele>/) || [])[1];
    const time = (body.match(/<time>([^<]+)<\/time>/) || [])[1];
    pts.push({ lat: parseFloat(la), lon: parseFloat(lo), ele: ele != null ? parseFloat(ele) : null, time });
  }
  if (pts.length < 2) throw new Error('GPX 中没有可用的轨迹点');
  const R = 6371, rad = Math.PI / 180;
  const hav = (a, b) => {
    const dLa = (b.lat - a.lat) * rad, dLo = (b.lon - a.lon) * rad;
    const s = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  };
  let dist = 0, gain = 0, prevEle = null;
  for (let i = 1; i < pts.length; i++) {
    dist += hav(pts[i - 1], pts[i]);
    const e = pts[i].ele;
    if (e != null && prevEle != null && e > prevEle) gain += e - prevEle;
    if (e != null) prevEle = e;
  }
  const eles = pts.map(p => p.ele).filter(v => v != null);
  const times = pts.map(p => p.time).filter(v => v);
  let durH = null;
  if (times.length >= 2) {
    const t0 = Date.parse(times[0]), t1 = Date.parse(times[times.length - 1]);
    if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) durH = (t1 - t0) / 3600000;
  }
  const fmt = (v, d = 1) => Number(v).toFixed(d);
  const f = (p) => `${fmt(p.lat, 4)},${fmt(p.lon, 4)}`;
  const lines = [
    `【GPX 路线 ${name ? name + ' ' : ''}#${pts.length} 点】`,
    `距离 ${fmt(dist)}km / 爬升 ${Math.round(gain)}m` + (durH != null ? ` / 用时 ${fmt(durH)}h（均速 ${fmt(dist / durH)}km/h）` : ' / 无时间信息'),
    `海拔 ${eles.length ? fmt(Math.min(...eles), 0) + '~' + fmt(Math.max(...eles), 0) + 'm' : '无数据'}`,
    `起点 ${f(pts[0])}（${fmt(pts[0].ele != null ? pts[0].ele : 0, 0)}m） → 终点 ${f(pts[pts.length - 1])}（${fmt(pts[pts.length - 1].ele != null ? pts[pts.length - 1].ele : 0, 0)}m）`,
  ];
  return lines.join('\n');
}

function pruneCoachImages(keepSet) {
  /** 清理不再被任何消息引用的图片文件（会话删除/清空记忆后调用）。 */
  try {
    if (!fs.existsSync(COACH_IMG_DIR)) return 0;
    let n = 0;
    for (const f of fs.readdirSync(COACH_IMG_DIR)) {
      if (keepSet.has(f)) continue;
      try { fs.unlinkSync(path.join(COACH_IMG_DIR, f)); n++; } catch { /* 单个失败忽略 */ }
    }
    return n;
  } catch { return 0; }
}

function requireApiToken(req, res, qs, rawPath) {
  /** 校验 API 访问 token（数据接口保护）。返回是否通过。 */
  // 从 Authorization header 或 ?token= 参数读取
  let token = null;
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) token = auth.slice(7).trim();
  if (!token) token = qs.token;
  if (!apiTokenValid(token)) {
    sendJson(res, { error: '无效的 API token，请使用 Authorization: Bearer ***' }, 401);
    return false;
  }
  // 记录一次 agent 外部调用（计数 + 最后调用时间 + 日志）
  recordAgentGet(req, rawPath);
  return true;
}

async function requireStravaToken(res) {
  const [tok, err] = await getAccessToken();
  if (!tok) {
    sendJson(res, { error: err || '未配置' }, 400);
    return null;
  }
  return tok;
}

// Python int(): 严格整数解析 (int("12.5")/int("abc") 抛错 → 路由 500 {error})
const strictInt = (v, dflt) => {
  const s = (v === undefined || v === null) ? String(dflt) : String(v).trim();
  if (!/^[+-]?\d+$/.test(s)) throw new Error(`invalid literal for int() with base 10: '${s}'`);
  return parseInt(s, 10);
};

let _intervalsCache = { ts: 0, data: null };
async function fetchIntervalsCurves(athleteId, apiKey) {
  if (Date.now() - _intervalsCache.ts < 1800000 && _intervalsCache.data) {
    return _intervalsCache.data;
  }
  const auth = Buffer.from('API_KEY:' + apiKey).toString('base64');
  const url = `https://intervals.icu/api/v1/athlete/${athleteId}/power-curves.json?type=Ride&curves=all,42d,1y`;
  const resp = await fetchTimeout(url, {
    headers: { 'Authorization': 'Basic ' + auth, 'Accept': 'application/json' }
  }, 15000);
  if (!resp.ok) throw new Error('Intervals.icu HTTP ' + resp.status);
  const json = await resp.json();
  if (json && Array.isArray(json.list)) {
    _intervalsCache = { ts: Date.now(), data: json.list };
    return json.list;
  }
  return null;
}

async function handleGet(req, res, rawPath, qs) {
  // Strava OAuth 回调（免认证：Strava 授权后重定向到这里）
  if (rawPath === '/oauth/callback') {
    const code = qs.code || '';
    const state = qs.state || '';
    const cfg = loadConfig();
    let ok = false;
    let err = '';
    if (!code) {
      err = '缺少授权 code';
    } else if (!state || state !== (cfg.oauth_state || '')) {
      err = 'state 校验失败（授权已过期或来自未知请求）';
    } else {
      try {
        [ok, err] = await exchangeCode(code);
      } catch (e) {
        err = String(e.message || e);
      }
    }
    // 返回一个简单的成功/失败页，可自动关闭
    let body;
    if (ok) {
      body = (`<html><body style='font-family:sans-serif;text-align:center;padding-top:60px;background:#fff'>`
        + `<div style='max-width:420px;margin:0 auto;padding:30px;border:1px solid #eee;border-radius:14px'>`
        + `<h2 style='color:#22c55e;margin:0 0 12px'>✓ Strava 授权成功</h2>`
        + `<p style='color:#666'>refresh_token 已保存，你可以返回面板查看骑行数据了。</p>`
        + `<p><a href='/' style='display:inline-block;margin-top:12px;padding:10px 26px;background:#fc4c02;color:#fff;border-radius:999px;text-decoration:none'>⬅ 返回面板</a></p>`
        + `</div>`
        + `<script>try{if(window.opener){window.opener.location.href='/';}setTimeout(function(){window.close();},1500);}catch(e){}</script>`
        + `</body></html>`);
    } else {
      body = (`<html><body style='font-family:sans-serif;text-align:center;padding-top:60px;background:#fff'>`
        + `<div style='max-width:420px;margin:0 auto;padding:30px;border:1px solid #eee;border-radius:14px'>`
        + `<h2 style='color:#ef4444;margin:0 0 12px'>✗ 授权失败</h2>`
        + `<p style='color:#666'>${err}</p>`
        + `<p><a href='/' style='display:inline-block;margin-top:12px;padding:10px 26px;background:#333;color:#fff;border-radius:999px;text-decoration:none'>⬅ 返回面板</a></p>`
        + `</div></body></html>`);
    }
    const buf = Buffer.from(body, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length });
    res.end(buf);
    return;
  }
  if (rawPath === '/api/bootstrap') {
    // 免认证：返回 API token + 版本号，供面板前端初始加载/填充 brandVer
    sendJson(res, {
      api_token: getOrCreateApiToken(),
      configured: hasCredentials(),
      version: displayVersion(),
    });
    return;
  }
  if (rawPath === '/api/status') {
    const cfg = loadConfig();
    const [tok, err] = await getAccessToken();
    sendJson(res, {
      configured: hasCredentials(),
      has_token: Boolean(tok),
      token_error: err,
      athlete_id: 'athlete_id' in cfg ? cfg.athlete_id : null,
      db_activities: db.count(),
      last_sync: db.getMeta('last_sync'),
      build: buildInfo(),
    });
    return;
  }
  if (rawPath === '/api/stats') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      // 优先读本地缓存；仅本地为空时才尝试 Strava 同步（降级不报错）
      await ensureLocalData();
      // 运动类型过滤（逗号分隔 Strava 类型，如 Ride,Run；缺省 Ride 兼容旧调用）
      const types = String(qs.types || 'Ride').split(',').map(s => s.trim()).filter(Boolean);
      const stats = db.stats(qs.start || null, qs.end || null, types);
      stats.weekly = db.weekly(qs.start || null, qs.end || null, types);
      stats.monthly = db.monthly(qs.start || null, qs.end || null, types);
      stats.daily = db.daily(qs.start || null, qs.end || null, types);
      stats.yearly = db.yearly(qs.start || null, qs.end || null, types);
      stats.last_sync = db.getMeta('last_sync');
      sendJson(res, stats);
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/history') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const sid = qs.session_id != null && qs.session_id !== '' ? Number(qs.session_id) : null;
      const cfg = loadConfig();
      sendJson(res, {
        session_id: sid,
        messages: db.getMemory(60, sid),
        sessions: db.listSessions(),
        count: db.countMemory(),
        llm: (() => { const c = llmConfig(); return { configured: c.configured, base_url: c.baseUrl, model: c.model, has_key: Boolean(c.apiKey), models: parseLlmModels(cfg) }; })(),
      });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/image') {
    // 教练消息里的图片：?name=img-xxx.jpg 直接返回二进制；?base64=1 返回 data URL
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const p = coachImgPath(qs.name);
    if (!p || !fs.existsSync(p)) { sendJson(res, { error: '图片不存在' }, 404); return; }
    const buf = fs.readFileSync(p);
    if (qs.base64 === '1') {
      const mime = COACH_IMG_TYPES_REVERSE[p.slice(p.lastIndexOf('.'))] || 'image/jpeg';
      sendJson(res, { ok: true, data_url: `data:${mime};base64,${buf.toString('base64')}` });
      return;
    }
    res.writeHead(200, {
      'Content-Type': COACH_IMG_TYPES_REVERSE[p.slice(p.lastIndexOf('.'))] || 'image/jpeg',
      'Content-Length': buf.length,
      'Cache-Control': 'private, max-age=86400',
    });
    return res.end(buf);
  }
  if (rawPath === '/api/coach/sessions/archived') {
    // 已归档会话列表(含消息数),供会话管理页「已归档」分区展示
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const all = db.listSessions(true);
      sendJson(res, { ok: true, sessions: all.filter(s => Number(s.archived) === 1) });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/models') {
    // 从网关拉模型列表(OpenAI 兼容 GET /models)。?base=&key=&model= 可传未保存的草稿值。
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const c = llmConfig();
    const baseUrl = String(qs.base || c.baseUrl || '').trim().replace(/\/+$/, '');
    let apiKey = String(qs.key || '').trim();
    if (qs.key === '__KEEP__' || !apiKey) apiKey = c.apiKey;
    if (!baseUrl) { sendJson(res, { ok: false, error: '请先填写 API 地址' }, 400); return; }
    try {
      const headers = { Accept: 'application/json' };
      if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
      const resp = await fetchTimeout(baseUrl + '/models', { headers }, 15000);
      if (!resp.ok) {
        const body = (await resp.text().catch(() => '')).slice(0, 200);
        throw new Error(`HTTP ${resp.status}: ${body || resp.statusText}`);
      }
      const j = await resp.json();
      const raw = Array.isArray(j) ? j : (j.data || j.models || []);
      const models = raw.map((m) => (typeof m === 'string'
        ? { id: m, short: modelShort(m) }
        : { id: String(m.id || m.name || m.model || ''), short: modelShort(String(m.id || m.name || m.model || '')), created: m.created || null, context: m.context_length || m.max_context_tokens || null }))
        .filter((m) => m.id);
      // 按 id 排序,并给当前配置模型打标记
      models.sort((a, b) => a.id.localeCompare(b.id));
      sendJson(res, { ok: true, models, current: String(qs.model || c.model || '') });
    } catch (e) {
      sendJson(res, { ok: false, error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/coach/plans') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const sid = qs.session_id != null && qs.session_id !== '' ? Number(qs.session_id) : null;
      sendJson(res, { ok: true, plans: db.listPlans(sid) });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/weekly') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      await ensureLocalData();
      sendJson(res, { weekly: db.weekly(qs.start || null, qs.end || null) });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/trip/weather') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      sendJson(res, await tripWeather(qs));
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/trip/trains') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      sendJson(res, await tripTrains(qs, DATA_DIR));
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/trip/destinations') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    sendJson(res, { ok: true, destinations: TRIP_DESTINATIONS });
    return;
  }
  if (rawPath === '/api/trip/geocode') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      sendJson(res, await tripGeocode(qs));
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/trip/routeweather') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      sendJson(res, await tripRouteWeather(qs));
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/powercurve') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const cfg = loadConfig();
      const intAthlete = cfg.intervals_athlete_id || 'i221776';
      const intKey = cfg.intervals_api_key || '7exid4luvhfgylhvfhpa94ull';
      let intList = null;
      if (intAthlete && intKey) {
        try { intList = await fetchIntervalsCurves(intAthlete, intKey); } catch (e) {}
      }

      if (intList && intList.length) {
        const byId = {};
        let weight = 73;
        for (const c of intList) {
          byId[c.id] = { durations: c.secs || [], watts: c.watts || [], eftp: c.eftp };
          if (c.weight) weight = c.weight;
        }
        let curKey = 'all';
        if (qs.range === '42d' || qs.range === '7d' || qs.range === '1m' || qs.range === '3m' || qs.range === '6m') curKey = '42d';
        else if (qs.range === '1y' || qs.range === 'ytd' || qs.range === '12m') curKey = '1y';

        const curve = byId[curKey] || byId['all'] || byId[intList[0].id];
        const all = byId['all'] || curve;
        sendJson(res, {
          source: 'intervals',
          weight,
          curve,
          all,
          unit: 'W',
          range: qs.range || 'all'
        });
        return;
      }

      await ensureLocalData();
      const now = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const dAgo = (days) => { const d = new Date(now); d.setDate(d.getDate() - days); return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`; };
      const rangeMap = {
        '7d': dAgo(7), '1m': dAgo(30), '3m': dAgo(90),
        '6m': dAgo(182), 'ytd': `${now.getFullYear()}-01-01`, '12m': dAgo(365),
      };
      const start = qs.start || (rangeMap[qs.range] || null);
      const end = qs.end || null;
      // 功率曲线仅骑行（本工具的生理衰减模型与 W/kg 换算都基于骑行语义）
      const curve = db.powerCurve(start, end);
      const all = db.powerCurve(null, null);
      sendJson(res, { source: 'local', weight: 73, curve, all, unit: 'W', range: qs.range || 'all' });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/activities') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      await ensureLocalData();
      // type 支持逗号分隔多类型（如 Run,TrailRun）；单类型/缺省行为不变
      const tRaw = String(qs.type || '').trim();
      const typeArg = tRaw ? tRaw.split(',').map(s => s.trim()).filter(Boolean) : null;
      // search：按活动名称模糊过滤（教练 @ / # 引用选择器用）。q 走 SQL LIKE，参数化防注入。
      const q = String(qs.search || qs.q || '').trim();
      let acts = db.getActivities(typeArg && typeArg.length === 1 ? typeArg[0] : typeArg, strictInt(qs.limit, 50), qs.start || null, qs.end || null);
      if (q) acts = acts.filter(a => String(a.name || '').toLowerCase().includes(q.toLowerCase()));
      // ids=1,2,3：按 id 精确取（引用选择器与 #id 解析共用，避免名称搜索漏掉目标）
      const idRaw = String(qs.ids || '').trim();
      if (idRaw) {
        const idList = idRaw.split(',').map(s => Number(s.trim())).filter(n => n > 0);
        if (idList.length) acts = idList.map(id => db.getActivityById(id)).filter(Boolean);
      }
      sendJson(res, { activities: acts, count: acts.length });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/sticker/db-summary') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      await ensureLocalData();
      const ref = /^\d{4}-\d{2}/.test(String(qs.date || '')) ? String(qs.date) : new Date().toISOString().slice(0, 10);
      const yr = ref.slice(0, 4);
      const ym = ref.slice(0, 7);
      const rawTypes = String(qs.types || '').split(',').map(s => s.trim()).filter(Boolean);
      const types = rawTypes.length ? rawTypes : [];
      const val = x => (x && typeof x === 'object' && 'v' in x ? x.v : (Number(x) || 0));
      const ySt = db.stats(`${yr}-01-01`, `${yr}-12-31`, types);
      const mSt = db.stats(`${ym}-01`, `${ym}-31`, types);
      const aSt = db.stats(null, null, types);
      sendJson(res, {
        year: yr, month: ym,
        yearKm: val(ySt.total_distance_km), yearCount: ySt.total_rides || 0,
        yearElevM: val(ySt.total_elevation_m), yearHours: val(ySt.total_duration_h),
        monthKm: val(mSt.total_distance_km), monthCount: mSt.total_rides || 0,
        allKm: val(aSt.total_distance_km), allCount: aSt.total_rides || 0,
      });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/sticker/activity') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      await ensureLocalData();
      const id = Number(qs.id);
      if (!Number.isFinite(id) || id <= 0) { sendJson(res, { error: '无效活动 id' }, 400); return; }
      const act = db.getActivityById(id);
      if (!act) { sendJson(res, { error: '本地数据库未找到该活动' }, 404); return; }

      const dateStr = String(act.start_date_local || act.start_date || new Date().toISOString()).slice(0, 10);
      const yr = dateStr.slice(0, 4);
      const ym = dateStr.slice(0, 7);
      const val = x => (x && typeof x === 'object' && 'v' in x ? x.v : (Number(x) || 0));
      const ySt = db.stats(`${yr}-01-01`, `${yr}-12-31`, act.type ? [act.type] : []);
      const mSt = db.stats(`${ym}-01`, `${ym}-31`, act.type ? [act.type] : []);
      const aSt = db.stats(null, null, act.type ? [act.type] : []);
      const dbStats = {
        year: yr, month: ym,
        yearKm: val(ySt.total_distance_km), yearCount: ySt.total_rides || 0,
        yearElevM: val(ySt.total_elevation_m), yearHours: val(ySt.total_duration_h),
        monthKm: val(mSt.total_distance_km), monthCount: mSt.total_rides || 0,
        allKm: val(aSt.total_distance_km), allCount: aSt.total_rides || 0,
      };

      const cacheDir = path.join(DATA_DIR, 'sticker-cache');
      const cacheFile = path.join(cacheDir, `${id}.json`);
      let streams = null;
      let streamSource = 'none';
      if (fs.existsSync(cacheFile)) {
        try {
          streams = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          streamSource = 'cache';
        } catch { streams = null; }
      }
      if (!streams) {
        const [tok] = await getAccessToken();
        if (tok) {
          try {
            streams = await apiGet(tok, `/activities/${id}/streams`, {
              keys: 'latlng,altitude,time,distance,velocity_smooth,watts,heartrate,cadence,temp',
              key_by_type: 'true',
            });
            streamSource = 'strava';
            try {
              fs.mkdirSync(cacheDir, { recursive: true });
              fs.writeFileSync(cacheFile, JSON.stringify(streams));
            } catch { /* 写缓存失败不影响返回 */ }
          } catch (e) {
            streamSource = 'unavailable:' + (e.message || 'err');
          }
        }
      }
      sendJson(res, { activity: act, streams, streamSource, dbStats });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/sticker/reverse-geocode') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const lat = Number(qs.lat);
    const lon = Number(qs.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      sendJson(res, { error: '无效经纬度' }, 400);
      return;
    }
    const lang = qs.lang === 'en' ? 'en' : 'zh-CN,zh';
    const key = `${lat.toFixed(4)},${lon.toFixed(4)},${lang}`;
    globalThis.__stkRevGeoCache = globalThis.__stkRevGeoCache || new Map();
    const cache = globalThis.__stkRevGeoCache;
    if (cache.has(key)) {
      sendJson(res, cache.get(key));
      return;
    }
    const cleanGeo = (v) => String(v == null ? '' : v).trim();
    const buildGeoOut = (fields) => {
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
    };
    try {
      let geo = null;
      try {
        const pLang = qs.lang === 'en' ? '&lang=en' : '';
        const u0 = `https://photon.komoot.io/reverse?lon=${encodeURIComponent(lon.toFixed(5))}&lat=${encodeURIComponent(lat.toFixed(5))}&radius=35${pLang}`;
        const r0 = await fetch(u0, {
          headers: { 'User-Agent': 'strava-panel-sticker/1.0', 'Accept': 'application/json' },
          signal: AbortSignal.timeout(4500),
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
      if (!geo) {
        try {
          const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(5))}&lon=${encodeURIComponent(lon.toFixed(5))}&zoom=16&accept-language=${encodeURIComponent(lang)}`;
          const r = await fetch(u, {
            headers: { 'User-Agent': 'strava-panel-sticker/1.0', 'Accept': 'application/json' },
            signal: AbortSignal.timeout(3500),
          });
          if (r.ok) {
            const j = await r.json();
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
      if (!geo) {
        try {
          const bLang = qs.lang === 'en' ? 'en' : 'zh';
          const u2 = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat.toFixed(5))}&longitude=${encodeURIComponent(lon.toFixed(5))}&localityLanguage=${bLang}`;
          const r2 = await fetch(u2, { signal: AbortSignal.timeout(3500) });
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
        if (cache.size >= 200) cache.delete(cache.keys().next().value);
        cache.set(key, out);
      }
      sendJson(res, out);
    } catch (e) {
      sendJson(res, { ok: false, place: '', region: '', country: '', province: '', city: '', district: '', street: '', area: '', streetOrDistrict: '', error: String(e.message || e) });
    }
    return;
  }
  if (rawPath === '/api/sync') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const tok = await requireStravaToken(res);
    if (!tok) return;
    try {
      const mode = qs.mode === 'full' ? 'full' : 'incremental';
      const result = await syncSerial(() => syncFromStrava(tok, 20, mode));
      sendJson(res, { ok: true, ...result });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/export') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      await ensureLocalData();
      const acts = db.getActivities(null, 100000);
      const fmt = qs.fmt || 'json';
      if (fmt === 'csv') {
        // celle 值按 Python str() 规则转文本 (None→'None', float→repr 格式), 再按 csv 规则转义
        const esc = (v) => {
          const s = pyStr(v);
          return /[,"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        };
        const rows = [['id', 'name', 'type', 'distance_km', 'moving_time_s', 'elevation_m', 'start_date']];
        for (const a of acts) {
          rows.push([a.id, a.name, a.type,
            pyf(pyRound((a.distance instanceof PyFloat ? a.distance.v : (a.distance || 0)) / 1000, 2)),
            a.moving_time, a.total_elevation_gain, a.start_date]);
        }
        const body = Buffer.from(rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n', 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="strava.csv"',
          'Content-Length': body.length,
        });
        res.end(body);
      } else {
        sendJson(res, { activities: acts, count: acts.length });
      }
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/config') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const cfg = loadConfig();
    // 本地面板（API token 保护）允许回显已存凭据，供设置页回填、免每次重输。
    // client_secret 仅在本机/局域网面板内返回（Bearer api_token 校验后）。
    sendJson(res, {
      client_id: cfg.client_id || '',
      client_secret: cfg.client_secret || '',
      redirect_uri: cfg.redirect_uri || '',
      configured: hasCredentials(),
      has_token: Boolean(cfg.refresh_token || ''),
      athlete_id: cfg.athlete_id || '',
      auto_sync: String(cfg.auto_sync || '0') === '1',
      auto_sync_hours: Number(cfg.auto_sync_hours) > 0 ? Number(cfg.auto_sync_hours) : 24,
      last_sync: db.getMeta('last_sync') || '',
      intervals_athlete_id: cfg.intervals_athlete_id || 'i221776',
      intervals_api_key: cfg.intervals_api_key || '',
      coach_sports: cfg.coach_sports || 'Ride',
      coach_times: cfg.coach_times || '',
      coach_home_city: cfg.coach_home_city || '',
    });
    return;
  }
  if (rawPath === '/api/info') {
    // 服务状态（含版本/端口/api_token，供仪表板）
    if (!requireApiToken(req, res, qs, rawPath)) return;
    sendJson(res, await getServiceInfo());
    return;
  }
  if (rawPath === '/api/sync/progress') {
    // 同步进度（前端轮询）
    if (!requireApiToken(req, res, qs, rawPath)) return;
    sendJson(res, SYNC_PROGRESS);
    return;
  }
  if (rawPath === '/api/strava/upload/progress') {
    // 上传进度（前端轮询）
    if (!requireApiToken(req, res, qs, rawPath)) return;
    sendJson(res, UPLOAD_PROGRESS);
    return;
  }
  if (rawPath === '/api/token/view') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    sendJson(res, { api_token: getOrCreateApiToken() });
    return;
  }
  if (rawPath === '/api/oauth/start') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    // 用请求实际 Host 推导回调地址（否则可能落到 localhost 导致授权后 code 回不来）
    const reqHost = req.headers.host || '';
    const [url, redirectUri] = buildOauthUrl(reqHost);
    if (!url) sendJson(res, { error: redirectUri }, 400);
    else sendJson(res, { url, redirect_uri: redirectUri });
    return;
  }
  if (rawPath === '/api/doc') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const lang = ['zh', 'en'].includes(qs.lang) ? qs.lang : 'zh';
    sendJson(res, { doc: buildApiDoc(lang, req.headers.host || '') });
    return;
  }
  if (rawPath === '/api/logs/list') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    let name = qs.source || 'strava';
    if (!(name in LOG_SOURCES)) name = 'strava';
    sendJson(res, {
      sources: Object.keys(LOG_SOURCES),
      dates: listLogDates(name),
      current: archiveDate()[0],
    });
    return;
  }
  if (rawPath === '/api/logs') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    let name = qs.source || 'strava';
    if (!(name in LOG_SOURCES)) name = 'strava';
    const date = qs.date || null;
    if (date && !/^\d{8}$/.test(String(date).replace(/-/g, ''))) { sendJson(res, { error: '无效日期' }, 400); return; }
    let tail;
    try { tail = strictInt(qs.tail, 500); } catch { tail = 500; }
    sendJson(res, readLogs(name, date, tail));
    return;
  }
  if (rawPath === '/api/logs/download') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    let name = qs.source || 'strava';
    if (!(name in LOG_SOURCES)) name = 'strava';
    const date = qs.date || null;
    // 日期会进文件名与 Content-Disposition 头:必须 8 位数字, 否则既可穿越也污染响应头
    if (date && !/^\d{8}$/.test(String(date).replace(/-/g, ''))) { sendJson(res, { error: '无效日期' }, 400); return; }
    const result = readLogs(name, date, 0);
    let fname = 'strava.log';
    if (date) fname = `strava.log.${String(date).replace(/-/g, '')}`;
    const body = Buffer.from(result.content || '', 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fname}"`,
      'Content-Length': body.length,
    });
    res.end(body);
    return;
  }
  if (rawPath === '/' || rawPath === '') {
    sendFile(res, 'index.html');
    return;
  }
  if (rawPath.startsWith('/static/')) {
    sendFile(res, rawPath.slice('/static/'.length));
    return;
  }
  sendError404(res);
}

async function handlePost(req, res, rawPath, qs) {
  if (rawPath === '/api/config') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      let data;
      try { data = JSON.parse(await readBody(req)); }
      catch { sendJson(res, { error: '请求体不是合法 JSON' }, 400); return; }
      // redirect_uri 必须是绝对 URL(http/https)，拒绝残缺的相对路径(如 /oauth/callback)
      // 否则 Strava 授权直接报错。
      if (data.redirect_uri) {
        const ru = String(data.redirect_uri).trim();
        if (!ru.startsWith('http://') && !ru.startsWith('https://')) {
          sendJson(res, { error: '回调地址必须是完整 URL(以 http:// 或 https:// 开头)，例如 http://localhost:20227/oauth/callback' }, 400);
          return;
        }
        data.redirect_uri = ru;
      }
      await syncSerial(async () => {
        const cfg = loadConfig();
        for (const k of ['client_id', 'client_secret', 'refresh_token', 'redirect_uri', 'intervals_athlete_id', 'intervals_api_key', 'coach_sports', 'coach_times', 'coach_home_city']) {
          if (data[k] !== undefined) cfg[k] = String(data[k]).trim();
        }
        saveConfig(cfg);
      });
      const [tok, err] = await getAccessToken();
      // 有凭据且有 token 时自动同步一次(同样走队列, 不与手动同步并发)
      if (tok) {
        try { await syncSerial(() => syncFromStrava(tok)); } catch { /* 同步失败不影响保存结果 */ }
      }
      // 保存成功即返回 ok（未拿到 token 时 err 提示 token 状态）
      sendJson(res, { ok: true, token_ok: Boolean(tok), error: err });
      return;
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
      return;
    }
  }
  if (rawPath === '/api/llm/config') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      let data;
      try { data = JSON.parse(await readBody(req)); }
      catch { sendJson(res, { error: '请求体不是合法 JSON' }, 400); return; }
      await syncSerial(() => {
        const cfg = loadConfig();
        if ('llm_base_url' in data) cfg.llm_base_url = String(data.llm_base_url || '').trim();
        if ('llm_model' in data) cfg.llm_model = String(data.llm_model || '').trim();
        // api_key 传空字符串表示保持不变;传 __CLEAR__ 清空
        if (data.llm_api_key && data.llm_api_key !== '__KEEP__') {
          cfg.llm_api_key = data.llm_api_key === '__CLEAR__' ? '' : String(data.llm_api_key).trim();
        }
        // 模型库(卡片):[{id,short,context,alias}] 整体覆盖保存
        if ('llm_models' in data) {
          const arr = Array.isArray(data.llm_models) ? data.llm_models : [];
          const norm = arr.filter((m) => m && m.id).slice(0, 50).map((m) => ({
            id: String(m.id).trim(),
            short: String(m.short || modelShort(m.id)).trim(),
            context: Number(m.context) || null,
            alias: String(m.alias || '').trim().slice(0, 40),
          }));
          cfg.llm_models = JSON.stringify(norm);
        }
        saveConfig(cfg);
      });
      const c = llmConfig();
      sendJson(res, { ok: true, configured: c.configured, base_url: c.baseUrl, model: c.model, has_key: Boolean(c.apiKey), models: parseLlmModels(loadConfig()) });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/test') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const c = llmConfig();
    if (!c.configured) { sendJson(res, { ok: false, error: '请先配置 API 地址与模型' }, 400); return; }
    try {
      const reply = await callLlm(c, [{ role: 'user', content: 'Reply with exactly: OK' }], 20000);
      sendJson(res, { ok: true, reply: reply.slice(0, 80) });
    } catch (e) {
      sendJson(res, { ok: false, error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/coach/chat') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const c = llmConfig();
    if (!c.configured) { sendJson(res, { error: '尚未配置模型:请到 设置 → 模型 填写 API 地址与模型名' }, 400); return; }
    try {
      let data;
      try { data = JSON.parse(await readBody(req)); }
      catch { sendJson(res, { error: '请求体不是合法 JSON' }, 400); return; }
      const msg = String(data.message || '').trim();
      // 附件（图片或 GPX）：前端先上传拿到 name，再随消息带上（最多 1 个）
      const image = String(data.image || '').trim() || null;
      if (!msg && !image) { sendJson(res, { error: '消息为空' }, 400); return; }
      // #<id> 引用本地活动：把该活动真实数据附进本次消息(存库的仍是用户原文,便于回溯)
      const refBlock = resolveActivityRefs(msg);
      // 会话:sid 缺省时新建;模型名允许会话级覆盖(网关拉列表后点选)
      const sid = db.ensureSession(data.session_id);
      const lang = data.lang === 'en' ? 'en' : 'zh';
      // 附件落库：仅允许本面板 coach-images/ 下的文件，防路径穿越
      let storedImage = null;
      if (image) {
        const p = coachImgPath(image);
        if (!p || !fs.existsSync(p)) { sendJson(res, { error: '附件不存在，请重新上传' }, 400); return; }
        storedImage = String(image).replace(/^\/+/, '');
      }
      db.addMemory('user', msg, sid, storedImage);
      const history = db.getMemory(40, sid);
      // 模型优先级:请求显式 model > 会话级 model(设置页配置) > 已保存默认配置
      const sessRow = db.db.prepare('SELECT model FROM coach_sessions WHERE id=?').get(sid);
      const modelId = String(data.model || '').trim() || (sessRow && sessRow.model ? sessRow.model : '');
      // 组消息:系统提示(含训练摘要+运动方式约束) + 历史对话(去掉刚写入又重复的最后一条由 history 天然包含)
      const messages = [{ role: 'system', content: COACH_SYSTEM(buildTrainingDigest(), lang, new Date(), coachSports()) }];
      for (const m of history.slice(0, -1)) messages.push({ role: m.role, content: m.content });
      // 引用块只进本次模型上下文，不写进 coach_memory（历史消息保持用户原文）
      const userText = refBlock ? msg + '\n\n' + refBlock.text : msg;
      // 附件：图片 → image_url 多模态；GPX → 解析成统计文本。
      // 历史里的附件不重复带（模型只看当前问题带的附件即可）
      let attachParts = [];
      if (storedImage) {
        if (storedImage.toLowerCase().endsWith('.gpx')) {
          try {
            const p = coachImgPath(storedImage);
            attachParts.push({ type: 'text', text: parseGpxSummary(fs.readFileSync(p)) });
          } catch (e) {
            attachParts.push({ type: 'text', text: `【GPX 附件解析失败】${e.message || e}` });
          }
        } else {
          let dataUrl = '';
          try { dataUrl = await coachImageDataUrl(storedImage); } catch { /* 读不到就降级纯文本 */ }
          if (dataUrl) attachParts.push({ type: 'image_url', image_url: { url: dataUrl } });
        }
      }
      if (attachParts.length) messages.push({ role: 'user', content: [{ type: 'text', text: userText }, ...attachParts] });
      else messages.push({ role: 'user', content: userText });
      const useCfg = modelId ? { ...c, model: modelId } : c;
      const reply = await coachToolLoop(useCfg, messages, lang);
      db.addMemory('assistant', reply, sid);
      // refNames 回给前端：把输入框里的裸 #id 渲染成带活动名的引用 chip
      sendJson(res, { ok: true, reply, session_id: sid, sessions: db.listSessions(), refNames: refBlock ? refBlock.names : null });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 502);
    }
    return;
  }
  if (rawPath === '/api/coach/image') {
    // 上传图片/GPX（body 直接是二进制，?name 可选带原始文件名用于扩展名判断）
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const buf = await readBodyBuf(req, COACH_IMG_BYTES);
      if (!buf.length) { sendJson(res, { error: '图片为空' }, 400); return; }
      const ctype = String(req.headers['content-type'] || '').split(';')[0].trim();
      const hintExt = String(qs.name || '').toLowerCase().endsWith('.gpx');
      // GPX：content-type 或扩展名任一命中即可（GPX 是文本，magic bytes 嗅探不到）
      if (ctype === 'application/gpx+xml' || hintExt) {
        const name = saveCoachImage(buf, 'application/gpx+xml');
        sendJson(res, { ok: true, name, url: '/api/coach/image?name=' + encodeURIComponent(name) });
        return;
      }
      // 允许不带 content-type（部分客户端直接 POST 裸字节）——按 magic bytes 猜
      let mime = COACH_IMG_TYPES[ctype.toLowerCase()] ? ctype.toLowerCase() : null;
      if (!mime) mime = sniffImageMime(buf);
      if (!mime) { sendJson(res, { error: '不支持的格式（仅 jpg/png/webp/gif/gpx）' }, 415); return; }
      const name = saveCoachImage(buf, mime);
      sendJson(res, { ok: true, name, url: '/api/coach/image?name=' + encodeURIComponent(name) });
    } catch (e) {
      const tooBig = /过大/.test(String(e.message || ''));
      sendJson(res, { error: String(e.message || e), code: tooBig ? 'TOO_LARGE' : undefined }, tooBig ? 413 : 500);
    }
    return;
  }
  if (rawPath === '/api/coach/message') {
    // 删除单条消息 {id}；会话删除/清空时也可批量 {session_id}
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const data = await readBody(req).then((b) => { try { return JSON.parse(b || '{}'); } catch { return {}; } });
      const id = Number(data.id) || 0;
      if (!id) { sendJson(res, { error: '缺少 id' }, 400); return; }
      const row = db.db.prepare('SELECT image FROM coach_memory WHERE id=?').get(id);
      const ok = db.deleteMemory(id);
      if (ok && row && row.image) {
        const p = coachImgPath(row.image);
        if (p) { try { fs.unlinkSync(p); } catch { /* 已删/被占用忽略 */ } }
      }
      sendJson(res, { ok: true, deleted: ok ? 1 : 0 });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/clear') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const data = await readBody(req).then((b) => { try { return JSON.parse(b || '{}'); } catch { return {}; } });
      const sid = data.session_id != null ? Number(data.session_id) : null;
      // 清记忆后图片不再被引用 → 一并清理文件（保留 set 之外的）
      const keep = new Set(db.memoryImages(sid).map(r => r.image));
      const cleared = db.clearMemory(sid);
      if (cleared) pruneCoachImages(keep);
      sendJson(res, { ok: true, cleared, sessions: db.listSessions() });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/strava/upload') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    // 互斥的检查-置位必须原子:先置位再 await。原实现隔了 getAccessToken/readBodyBuf
    // 两个 await 才置位, 并发上传都能通过 409 检查, 并行跑 uploadToStrava 互相覆盖
    // 进度且真的重复上传
    if (_uploadInFlight) {
      await readBodyBuf(req).catch(() => {}); // 先排空 body:不消费就应答, 客户端推大文件会被连接重置而非拿到 409
      sendJson(res, { error: '已有上传在处理中，请稍候', code: 'BUSY' }, 409);
      return;
    }
    _uploadInFlight = true;
    try {
      // 先排空请求体再做全部预检:409/400/413/403 若在消费 body 前应答, 客户端还在推
      // 文件就被断链拿不到结构化错误(缺 scope → 去授权 → 重放 的流程直接失效)
      let buf;
      try { buf = await readBodyBuf(req); }
      catch (e) { sendJson(res, { error: String(e.message || e), code: 'TOO_LARGE' }, 413); return; }
      if (!buf.length) { sendJson(res, { error: '文件为空' }, 400); return; }
      const dataType = String(qs.type || '').toLowerCase();
      if (!UPLOAD_TYPES.has(dataType)) { sendJson(res, { error: `不支持的文件类型: ${dataType || '(空)'}（仅 fit/tcx/gpx/json）` }, 400); return; }
      let fields = {};
      try { fields = JSON.parse(qs.fields || '{}'); } catch { sendJson(res, { error: 'fields 参数需为 JSON' }, 400); return; }
      // 写权限预检：token 缺 activity:write 时直接返回结构化错误 + 活动名，供前端「去授权后重放」
      {
        const [preTok, preErr] = await getAccessToken();
        if (!preTok) { sendJson(res, { error: preErr || '未配置' }, 400); return; }
        if (!scopeHasWrite(currentScope())) { sendJson(res, uploadErr(currentScope(), fields.name), 403); return; }
      }
      const fname = qs.name ? String(qs.name) : `activity.${dataType}`;
      const [tok] = await getAccessToken();
      if (!tok) { sendJson(res, { error: '未授权', code: 'NO_TOKEN' }, 400); return; }
      const res2 = await uploadToStrava(tok, buf, dataType, fields, fname);
      if (res2 && (res2._dup || res2._timeout)) {
        // 失败给语义正确的状态码:重复=409、上游处理超时=504。body 的 ok/code/error
        // 字段保持不变——前端与外部 agent 均按字段判断, 不受状态码影响
        sendJson(res, { ok: false, error: res2.error || res2._error || '处理异常',
          code: res2._dup ? 'DUPLICATE' : 'TIMEOUT', upload_id: res2.id },
          res2._dup ? 409 : 504);
        return;
      }
      await afterUploadSync();
      sendJson(res, { ok: true, activity_id: res2 && res2.activity_id, upload_id: res2 && res2.id });
    } catch (e) {
      // Strava 侧鉴权失效/限流失真透传(401 带 NO_TOKEN 区别于面板 api_token 的 401),
      // 其余包装成 502 网关错误
      sendJson(res, { error: String(e.message || e), code: e.status === 401 ? 'NO_TOKEN' : 'ERROR' },
        e.status === 401 ? 401 : (e.status === 429 ? 429 : 502));
    } finally {
      _uploadInFlight = false;
    }
    return;
  }
  if (rawPath === '/api/sync') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    const [tok, err] = await getAccessToken();
    if (!tok) { sendJson(res, { error: err || '未配置' }, 400); return; }
    try {
      const mode = qs.mode === 'full' ? 'full' : 'incremental';
      const result = await syncSerial(() => syncFromStrava(tok, 20, mode));
      sendJson(res, { ok: true, ...result });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/activities/delete') {
    // 删除本地缓存活动:{id}。只删本地缓存，不动 Strava 端（Strava 删除走官网）。
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      let data;
      try { data = JSON.parse(await readBody(req)); }
      catch { sendJson(res, { error: '请求体不是合法 JSON' }, 400); return; }
      const id = Number(data.id);
      if (!id || !Number.isFinite(id)) { sendJson(res, { error: '缺少活动 id' }, 400); return; }
      const deleted = db.deleteActivity(id);
      if (!deleted) { sendJson(res, { error: '活动不存在（可能已删除）' }, 404); return; }
      log('system', `删除本地活动缓存 #${id}`);
      sendJson(res, { ok: true, id, deleted });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/autosync') {
    // 自动同步配置:{auto_sync:bool, auto_sync_hours:number}
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      let data;
      try { data = JSON.parse(await readBody(req)); }
      catch { sendJson(res, { error: '请求体不是合法 JSON' }, 400); return; }
      await syncSerial(() => {
        const cfg = loadConfig();
        if ('auto_sync' in data) cfg.auto_sync = data.auto_sync ? '1' : '0';
        if ('auto_sync_hours' in data) {
          const h = Number(data.auto_sync_hours);
          cfg.auto_sync_hours = String(AUTO_SYNC_HOURS.includes(h) ? h : 24);
        }
        saveConfig(cfg);
      });
      applyAutoSync();
      const st = autoSyncState();
      sendJson(res, { ok: true, auto_sync: st.on, auto_sync_hours: st.hours, last_sync: db.getMeta('last_sync') || '' });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/session') {
    // 会话管理:重命名 {session_id, title} / 归档 {session_id, archived} / 删除 DELETE {session_id}
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      let data;
      try { data = JSON.parse(await readBody(req)); }
      catch { sendJson(res, { error: '请求体不是合法 JSON' }, 400); return; }
      const sid = Number(data.session_id);
      if (!sid) { sendJson(res, { error: '缺少 session_id' }, 400); return; }
      if (req.method === 'DELETE') {
        const deleted = db.deleteSession(sid);
        sendJson(res, { ok: true, session_id: sid, deleted, sessions: db.listSessions() });
        return;
      }
      if (data.archived !== undefined) {
        const archived = db.setArchived(sid, data.archived);
        sendJson(res, { ok: true, session_id: sid, archived, sessions: db.listSessions() });
        return;
      }
      const title = db.renameSession(sid, data.title);
      sendJson(res, { ok: true, session_id: sid, title, sessions: db.listSessions() });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/sessions/archive') {
    // 批量归档 {session_ids:[...]}；?all=1 归档全部活跃会话
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const data = await readBody(req).then(b => { try { return JSON.parse(b || '{}'); } catch { return {}; } });
      let ids = Array.isArray(data.session_ids) ? data.session_ids : [];
      if (qs.all === '1') ids = db.listSessions().map(s => s.id);
      const archived = db.archiveSessions(ids);
      sendJson(res, { ok: true, archived, sessions: db.listSessions() });
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/coach/plans') {
    if (!requireApiToken(req, res, qs, rawPath)) return;
    try {
      const data = await readBody(req).then((b) => { try { return JSON.parse(b || '{}'); } catch { return {}; } });
      if (req.method === 'GET') {
        const sid = qs.session_id != null ? Number(qs.session_id) : null;
        sendJson(res, { ok: true, plans: db.listPlans(sid) });
      } else if (req.method === 'POST') {
        const sid = data.session_id != null ? Number(data.session_id) : 0;
        if (Array.isArray(data.items) && data.items.length) {
          const added = db.addPlansBatch(sid, data.items);
          sendJson(res, { ok: true, added, plans: db.listPlans(sid) });
        } else {
          const date = String(data.date || '');
          const content = String(data.content || '');
          if (!date || !content) { sendJson(res, { error: '缺少 date 或 content' }, 400); return; }
          const id = db.addPlan(sid, date, content, data.status || 'planned');
          sendJson(res, { ok: true, id, plans: db.listPlans(sid) });
        }
      } else if (req.method === 'DELETE') {
        const id = Number(data.id || qs.id);
        if (!id) { sendJson(res, { error: '缺少 id' }, 400); return; }
        db.deletePlan(id);
        sendJson(res, { ok: true, plans: db.listPlans(data.session_id != null ? Number(data.session_id) : null) });
      } else if (req.method === 'PUT') {
        const id = Number(data.id);
        if (!id) { sendJson(res, { error: '缺少 id' }, 400); return; }
        db.updatePlan(id, data.content, data.status || 'planned');
        sendJson(res, { ok: true, plans: db.listPlans(data.session_id != null ? Number(data.session_id) : null) });
      }
    } catch (e) {
      sendJson(res, { error: String(e.message || e) }, 500);
    }
    return;
  }
  if (rawPath === '/api/token/recreate') {
    // 重新生成 API token（立即生效）
    if (!requireApiToken(req, res, qs, rawPath)) return;
    sendJson(res, { ok: true, api_token: recreateApiToken() });
    return;
  }
  sendError404(res);
}

// ---------- 自动同步 ----------
// 周期由 strava.conf 的 auto_sync / auto_sync_hours 控制(设置页配置)。
// 每 60s 心跳一次:开关开启且距 last_sync 超过周期 → 触发一次增量同步。
// 复用 syncSerial 队列,与手动同步互斥;SYNC_PROGRESS.running 时跳过本轮。
const AUTO_SYNC_HOURS = [6, 12, 24, 48, 72];
let _autoSyncTimer = null;
function autoSyncState() {
  const cfg = loadConfig();
  const hours = AUTO_SYNC_HOURS.includes(Number(cfg.auto_sync_hours)) ? Number(cfg.auto_sync_hours) : 24;
  return { on: String(cfg.auto_sync || '0') === '1', hours };
}
function applyAutoSync() {
  if (_autoSyncTimer) { clearInterval(_autoSyncTimer); _autoSyncTimer = null; }
  if (!autoSyncState().on) return;
  _autoSyncTimer = setInterval(() => { autoSyncTick().catch(() => {}); }, 60000);
  if (_autoSyncTimer.unref) _autoSyncTimer.unref();
}
async function autoSyncTick() {
  try {
    const { on, hours } = autoSyncState();
    if (!on || SYNC_PROGRESS.running || !hasCredentials()) return;
    const last = db.getMeta('last_sync');
    const lastTs = last ? Date.parse(String(last).replace(' ', 'T')) : NaN;
    if (Number.isFinite(lastTs) && Date.now() - lastTs < hours * 3600000) return;
    const [tok] = await getAccessToken();
    if (!tok) return;
    log('system', `自动同步触发(周期 ${hours}h)`);
    const r = await syncSerial(() => syncFromStrava(tok, 20, 'incremental'));
    log('system', `自动同步完成:新增 ${r.new} / 共 ${r.activities}`);
  } catch (e) {
    log('system', `自动同步失败:${e.message || e}`);
  }
}

async function main() {
  const port = parseInt(PORT, 10);
  // 启动时归档非当天的日志
  archiveLogs();
  log('system', `Strava Panel 启动 (v${APP_VERSION || '?'}, port=${port}, data=${DATA_DIR})`);

  const server = http.createServer((req, res) => {
    const rawPath = rawPathOf(req.url || '/');
    const qs = getQs(req.url || '');
    (async () => {
      if (req.method === 'GET') return handleGet(req, res, rawPath, qs);
      if (['POST', 'PUT', 'DELETE'].includes(req.method)) return handlePost(req, res, rawPath, qs);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        return res.end();
      }
      sendError404(res);
    })().catch((e) => {
      if (!res.headersSent) sendJson(res, { error: String(e.message || e) }, 500);
      else res.end();
    });
  });
  // 端口被占(热部署新旧进程交叠/重复启动)给一行可读退出信息, 而非裸 EADDRINUSE 调用栈
  server.on('error', (e) => {
    if (e && e.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用(BIND_HOST=${BIND_HOST}): 旧实例可能尚未退出, 稍后重试或改用 SP_PORT`);
    } else {
      console.error(`服务监听失败: ${(e && e.message) || e}`);
    }
    process.exit(1);
  });
  // TCP backlog / keep-alive 默认值即可; Node 的 listen 自动处理 SO_REUSEAddr
  await new Promise((resolve) => server.listen(port, BIND_HOST, resolve));
  applyAutoSync();
  const as = autoSyncState();
  if (as.on) log('system', `自动同步已启用(每 ${as.hours}h)`);
  console.log(`Strava Panel listening on ${port}`);
  console.log(`Data dir: ${DATA_DIR}`);
  console.log(`DB: ${DB_FILE}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
