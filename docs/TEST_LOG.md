# Strava Panel 测试记录

> 发版规则：本地验证 OK 后再发正式包；测试记录更新点/问题点，正式发布时聚合到 CHANGELOG。
> 版本体系：统一三段语义化版本号（X.Y.Z），测试包与正式包同号；`server/VERSION` 为唯一事实来源，改完跑 `bash scripts/sync-version.sh` 同步到 manifest / desktop/package.json / cli/package.json。
> 交付：新 fpk 放 `/vol1/1000/fnOS App/fpk/strava/`，旧 fpk 移 `../oldfpk/`。

---

## 3.2.0 (2026-12-16)

> 透明贴图独立版与移动端适配、Strava 新版式与逆地理编码、自定义配色、FIT 撤销/暂存直通与 CP 全量重命名。

### 更新点
- `sticker-web/` & `scripts/sync-sticker-web.mjs`：独立纯静态透明贴图工作室与移动端/iPad/Safari 触控手势、全屏预览/地图全屏及分享导出适配；补全 `fit_cropDone`、横屏 `.stk-tune-sliders` 单列自适应及触控热区/16px 防缩放规则。
- `www/sticker.js` & `www/sticker-ui.js` & `www/index.html`：新增 `rightRail` / `tempPill` / `timePill` / `locationStamp` 版式与 `avgTemp` 指标、自定义十六进制配色、全屏预览、指标区折叠持久化、中间 CP 定位（滑块/里程/地图/迷你海拔）及全部 CP 点（起/终/中/内置）原地重命名，并补齐主版手机竖屏适配与 `onpointerdown` 防失焦竞态。
- `server/app.js` & `desktop/`：新增 `/api/sticker/reverse-geocode`（多源逆地理编码与 FIFO 200 条缓存上限），`desktop/main.js` & `preload.js` 补充 `win-exit-fullscreen` 桌面全屏退出，更新各端应用图标。
- `www/fit-ui.js` & `www/trackmap.js`：FIT 裁剪/拆分全链路撤销（50 步、`Ctrl+Z`/`Cmd+Z` 安全边界）与暂存区直通透明贴图；强化 `TrackMap` 全屏退出重建与 `Esc` 捕获拦截。

### 验证
- `sticker-selftest` 472 / `ui-selftest` 176 / `gpx-selftest` 52 / `fit-selftest` 191 全绿；`sync-sticker-web.mjs` 8 个共享静态文件 SHA-256 校验一致。
- 无头 Edge（Playwright）完成 `www/` 与 `sticker-web/` 桌面端 E2E（CP 起/终/中/内置重命名、取消/空白保护）及 `390×844` / `844×390` / `768×1024` 移动端适配审计（零横向溢出、触控热区 >=24px）。

---

## 3.1.1 (2026-12-02)

> 透明贴图工作台并排重构、照片/贴图严格比例锁定与合成照片直接导出/复制。

### 更新点
- `www/sticker.js`：新增 `calcPhotoOutputSpec(photoW, photoH, photoAspect)` 与 `fitStageFrameSize(stageW, stageH, ratio)`，严格计算预览框尺寸及 `原图 / 9:16 / 1:1 / 16:9` 居中裁剪区域。
- `www/index.html` & `www/sticker-ui.js`：工作台改为左画布+底部输出栏、右双页签检查器（`样式与微调` / `地图裁切与指标`），消除重复 `stkCropCard` ID，补全「照片画幅」切换、「导出合成照片」主按钮、`copyComposedPhoto()` 与安全 `saveBlob()` 挂载下载。
- `scripts/sticker-selftest.mjs` & `scripts/ui-selftest.mjs`：补充比例裁剪、舞台内接矩形及新导出接口校验。

### 验证
- `sticker-selftest` 108 / `ui-selftest` 71 / `gpx-selftest` 42 / `fit-selftest` 175 全绿，`release-check.sh` 14 项通过。
- Electron `1280×860` 离线窗口实测：竖屏 `1080×1920` 照片、贴图右下角定位、1:1 比例切换及 `exportComposedPhoto()` 产出 `Dolphin Loop-composed.jpg` (81,592 bytes) 全部一屏完整展示通过。

---

## 3.1.0 (2026-12-02)

> 新增「透明贴图」本地工作室、真实照片自由叠图排版与桌面窗口唤醒修复。

### 更新点
- `www/sticker.js` & `www/sticker-ui.js` & `www/index.html`：新增「透明贴图」tab（9 套版式、Strava 三色矢量 SVG 品牌、字体选择、FIT/GPX/本地活动库导入、赛段裁切与 CP 打卡点、闭环起终点拆分、轨迹/文字/整张贴图位置与缩放微调、照片真实比例不裁切「大图编辑」与「导出合成照片」）。
- `www/fit.js` & `www/gpx.js`：扩展 FIT 贴图全量传感器点、无时间戳 Course 与 `course_point(32)`，GPX 支持 `<time>`/`<extensions>` 与沿线 `<wpt>`/`<rtept>` 打卡点。
- `server/app.js`：新增 `/api/sticker/db-summary` 与 `/api/sticker/activity`（读取本地活动与 `sticker-cache` Streams 缓存）。
- `desktop/main.js`：补充 `focusMainWindow()`、2s `timeout-fallback` 显示兜底与 `second-instance` 启动恢复。
- `.github/workflows/test.yml` & `scripts/release-check.sh`：接入 `scripts/sticker-selftest.mjs`。

### 验证
- `sticker-selftest` 104 / `ui-selftest` 71 / `gpx-selftest` 42 / `fit-selftest` 175 全绿；`node --check` 与 `release-check.sh` 14 项审查通过。
- Windows 本地桌面端 `C:\Users\YangYu\AppData\Local\Programs\StravaPanel` 热同步启动验证通过（窗口句柄非零、`127.0.0.1:20227` 返回 200）。

---

## 3.0.1 (2026-12-01)

> 修复大断点 FIT 文件合并、跨设备距离续算与地图/剖面断点展示。

### 更新点
- `www/fit.js` `combine` / `coalesceSameTs`：融合同文件同时间戳拆写的多条 `record`（保留手机/手表分条写出的 GPS 与海拔），按 `≥ 60s` 断点切分子段再排序去重合并，支持跨断点嵌插与子段镜像去重；先采样去重再算 `shift` 避免非重叠尾段误顺延；按段写入 `event`（`start`/`stop`/`stop_all`）、分段 `lap` 与 `session.num_laps`。
- `www/fit.js` `rewriteDistanceContinuous` / `distanceMeters` / `addEnhancedAltitude` / `parse`：缺失/无效 `distance` 段按段内 GPS 增量续算并补 field 5，屏蔽单点 `distance=0` 毛刺防双倍计入；修正 field 78 与压缩时间戳 field 253 的 `base` 为 `uint32(6)`。
- `www/fit-ui.js`：`renderMap` / `fsRenderer` 按 `≥ 60s` 断点拆分同色折线；`eleProfileData` 跨断点不累加直线跳变距离与坡度。

### 验证
- `fit-selftest` 175 / `ui-selftest` 67 / `gpx-selftest` 42 全绿；`release-check.sh` 14 项审查通过。

---

## 3.0.0 (2026-11-26)

> 全局 UI 一致性、模型选择对齐家族口径、AI 教练工具取数、高铁中转余票。

### 更新点
- **AI 教练工具取数**：教练可主动调用 geocode / weather / route_weather / trains 补全事实再回答（最多 3 轮：首答 + 2 次取数）；工具失败如实告知拿不到，不编造。
- **引用活动 / GPX 预览**：输入栏「引用活动」插入 `#id`，教练可取该活动明细；聊天里附 GPX 直接渲染路线小地图（素底）。
- **模型选择对齐飞鸽口径**：模型库/网关拉取/教练弹层统一为厂商 logo + 官方名（`deepseek-v4.1-flash` → **DeepSeek v4.1-flash**），未识别回落通用图标；按厂商家族分组，同名跨网关（cbai/bcn）用「网关代号 · 上下文」区分。
- **高铁中转余票**：无直达/直查无票时经枢纽拼两段，按换乘时间窗 + 总时长组合，只报两段都可购；接驳段纳入城际车。12306 反爬返回 HTML 时空结果不落盘，有旧缓存时降级。
- 交互强调统一 Strava 橙，图表保留低饱和青色；主按钮分别适配亮/暗主题对比度。
- FIT / AI 教练空态增加图形、操作入口、隐私说明；快捷提问只填充不发送，中英文同步。
- 活动表 50px 行高、删除悬停显示、今天/昨天标签、缺失值弱化。
- 设置表单收窄；图表 Y 轴单位、FTP 独立标签；同步状态与轻量页面过渡。
- **健壮性**：同步对账删除只在全量自然翻完时生效（避免 >2000 活动误删）；配置只回写变更键、同步/上传串行化、上传原子互斥；日志 compact 与导出日期限 8 位数字（防路径穿越）；db 迁移加 5s 写锁等待、图片列/归档列自动迁移；fit-ui 上传 150s 硬超时。

### 验证
- `ui-selftest` 65 / `fit-selftest` 153 / `gpx-selftest` 42 全绿；JS 语法与 `git diff --check` 通过。
- **模型选择**：ui-selftest 新增 [5] 厂商映射 30 项（11 条 id 的展示名/分组/logo、未命中兜底、同名跨网关可区分、兜底组不重复网关代号、映射表引用的 logo 文件必须真实存在）。
- **模型选择视觉**：隔离实例与线上 NAS v3.0.0 双向核对——浅/深色下 20 张 logo 均 `naturalWidth=640` 正常加载，名称无溢出（scrollWidth ≤ clientWidth），选中态带 logo 瓦片保持中性底、白字形 logo 瓦片为深色底，未识别模型（10r-free）回落 `#i-spark`；控制台无报错。
- **模型选择部署**：`nas-hot-deploy.sh` 热替换走完（打包 456K → md5 校验 → 原子交换 → appcenter 重启 → `/api/status` 就绪 → 首页标记命中 → bootstrap 报 v3.0.0），回滚备份 `{server,www}.bak-1795695826`；部署后 `/static/model-catalog.js` 与 `/static/vendor-logos/*.png` 均 200、属主 strava:strava。
- 隔离实例 `20229` 验证无配置空态、快捷提问实际填充、亮/暗主题、设置表单；未向模型发送请求。
- 隔离实例 `20229` 验证无配置空态、快捷提问实际填充、亮/暗主题、设置表单；未向模型发送请求。
- 隔离视觉回归实例使用真实活动数据库副本，表格 10 行无横向溢出，删除按钮默认隐藏；模拟功率数据验证 FTP 标签与单位。
- 本地桌面测试包版本统一为 3.0.0；未推送、未创建 Release。
- **视口自适应**（用户实测反馈）：活动页表格区按视口剩余高度动态计算每页行数（行高 50px），首页/功率页图表 flex 铺满剩余高度；实测头部高度写入 `--chrome-h`，不写死魔法数。807px 视口下三页 `scrollHeight == innerHeight`（无滚动条）；1.25× 缩放下活动页自动降为 8 行/页。
- **教练消息导出重做**（用户实测反馈）：原「导出图片」用 canvas 逐行画纯文本，表格/标题/加粗全丢。按用户澄清改为**「导出图片」渠道本身改用 SVG 渲染**（mdLite 排版结果嵌入 `foreignObject` + 内嵌样式，暗色跟随主题）→ data-URL 2× 栅格化为 PNG（blob URL 会把画布标脏已踩坑修复）；栅格化失败时直接落 SVG 文件兜底，不弹无产物。端到端拦截 downloadBlob 实测：PNG 53KB 产出、长报告 720×453@2x 148KB；UI 自测 16 全绿。
- **复制为图片**（用户反馈）：右键新增「复制为图片」——同一份 SVG 排版卡片栅格化为 PNG 直接写系统剪贴板（`ClipboardItem` promise 化 + 先算 blob 双路径兜底），IM 里 Ctrl+V 直接发，省去「下载→再发送」；不支持图片剪贴板的环境 toast 引导改用导出。stub 剪贴板端到端实测：PNG 29KB 写入成功、toast 文案正确；右键菜单四项渲染确认。
- **会话自动恢复**（用户反馈「最新会话不自动保存、重装后丢失」）：排查确认消息**一直有落库**（coach_memory/coach_sessions 完整），丢失的是「当前会话 id」——它只存在 JS 内存里，重启/重装后归 null，教练页默认显示空白新会话，历史只能手动从下拉里找。修复：当前会话 id 持久化到 localStorage（`sp-coach-session`），发消息/切换/删除/清空时同步写入；启动时校验 id 存在性，已删则回退最近会话。**二次修复**：升级后首次打开（无持久化 id）也自动回到最近一条有消息的会话，而非空白页。
- **会话召回三次修复**（用户反馈「#25 没召回，管理里都在」）：直接读用户 leveldb 发现 `sp-coach-session=21`——**持久化代码上线前**（14:37 包）就已存在，25 是 16:29 聊的，id 没更新；恢复逻辑忠实恢复 21，但用户要的是最新 25。再读库确认 #25 完整（4 条）。修复：持久化加时间戳 `sp-coach-session-ts`，无时间戳=升级前陈旧值 → 自动改用最近会话；用户主动切换会写时间戳，刷新后仍保持自己的选择（不被强拉回最新）。真实库副本实测：陈旧 21→自动选 25（4 条消息）、主动切 21→刷新后保持 21，两条路径均通过。
- **会话归档**（用户反馈「一个个删太费劲，应支持归档」）：coach_sessions 增 `archived` 列（老库自动 ALTER 迁移）；新增单条归档/恢复、批量归档（`?all=1`）、已归档列表接口。教练页会话下拉每行加归档按钮；设置→会话页加「归档全部」「显示已归档」工具条 + 已归档分区（恢复/删除）。归档不删数据，只从活跃列表收纳。真实库副本端到端实测：归档 11→10、已归档列表正确、恢复 10→11、批量归档 11→0 再全部恢复，UI 全流程（归档→显示已归档→恢复）通过。

---

## 2.9.0 (2026-11-11)

> FIT 传感器导入 + 产物兼容性四层修复（无法解析 / Strava 拒收根治）+ 上传轮询判错 + DEM 429 退避。

### 更新点
- 「导入传感器数据」：从另一 FIT 按 GPS 位置最近邻估钟差（中位数）对齐借心率/功率/踏频，已有值不覆盖；文件卡 ⬇ 下载按钮。
- serialize 四层修复：local type 回绕（>16 定义槽位抢占重发）、超长字段原始字节直写、float 位模式往返、base type 规范字节映射 + size/base 矛盾按 size 升级。
- 上传轮询对齐 Strava 官方 UploadStatus 语义（无 errored 字段）——失败立即返回真实原因。
- DEM 查询 429 自动退避重试（Retry-After / 2-5-12s）+ 批间限速 + 批次进度显示。
- 活动缓存删除：全量同步对账 + 表内单条手动删除。
- 装备清单按目的地海拔/实际天气动态生成。

### 验证
- fit-selftest 153 / gpx-selftest 42 / ui-selftest 16 全绿。
- **真实文件矩阵**：20 个码表文件 rewrite 链路 + 22 个产物全部过 python fitparse 严格解析（修复前 6 个产物损坏/被拒）。
- **端到端用户实测**：产物上传 Strava 成功（原 Error Processing Data），SAUCE 扩展全通道读出 1418 采样/功率 138w/爬升 35m；传感器导入 GPS 对齐 8/8 匹配、钟差 300s 精确估出。
- mock 服务器：429 退避重试成功 / 持续 429 报友好错误；上传失败 1.6s 返回（原 60s 超时）。
- release-check 14 项审计通过。

---

## 2.8.0 (2026-11-07)

> 运动类型过滤 + 车站模糊匹配 + 天气多模型校验 + Strava 天文爬升根治 + 停表漂移修正。

### 更新点
- 运动数据页「运动类型」多选弹窗（默认排除电助力/虚拟）；涨跌角标红涨绿跌修正。
- 12306 车站四级模糊匹配（实测淮口北→淮口南）。
- 天气 ECMWF/GFS/ICON 三模型交叉校验（实测 4 来源均差 2.7°C）。
- Strava 天文爬升根治三连：海拔 78/2 双写、剥离未注册 developer 字段、省略 total_ascent（用户实测 25856m→98m）。
- 停表海拔漂移：爬升跨 >60s gap 不计 + 「按 DEM 重校」整条重写（窗口 5 平滑）。
- 图表高度改固定值修超一屏不自适应；i18n 占位符全局替换。

### 验证
- fit-selftest 138 / gpx-selftest 42 / ui-selftest 16 全绿。
- 端到端：淮口北模糊解析查到 4 趟车；天气多模型返回 verification；真实 combined.fit 裁剪重写 field2/78 双写 2000/2000、dev 剥离、oracle 无 dev issue。
- release-check 14 项审计通过。

---

## 2.7.5 (2026-10-29)

> v2.7.0 后 3 个修复的发版：合并真实时间轴 + 全屏浮窗遮挡 + 发版竞态。

### 更新点
- combine 按段开始时间排序；段间真实间隔保留原始时间戳；整段去重不推进 lastEnd；排序键用 min/max 极值。
- 全屏双浮窗 layoutFsFloats：文件列表按海拔浮窗实际高度上移；通道勾选后重排；底距读 getComputedStyle。
- build-desktop create-release 改为 create||true + 无条件 edit。

### 验证
- fit-selftest 129 / gpx-selftest 42 / ui-selftest 16 全绿。
- 端到端场景（早/午/晚三段 + 重叠裁剪段，乱序合并）：6 断言全过——产物 2523 点、从早段开始、真实开始时间与间隔保留、历时覆盖全区间。
- release-check 14 项通过（2 处非阻塞警告：工作区本地构建产物、已 gitignored）。

---

## 2.7.0 (2026-10-28)

> 聚合发版：v2.6.5 后全部更新（含未发布的 2.6.6 内容与测试包 2.6.6.1 轮次）。

### 更新点
- GPX 路线地图对齐 FIT：全屏海拔浮窗紧凑化（.tm-float-ele 70px/400px + 毛玻璃 + disableClick/ScrollPropagation + ↑↓统计）；爬升阈值 3m→1m 对齐。
- GPX 新增「校准海拔（DEM）」与「转 WGS-84」；转 WGS-84 支持再次点击还原（isGcjFixed 状态 + origGcjXml 备份 + toGcj02 正变换兜底），杜绝连续点击坐标漂移；已转状态下校准海拔与还原互通。
- trackmap.js exitFullscreen 重建地图 zoomDelta 0.5→1（修复全屏退出后地图无法缩小的残留路径）。

### 验证
- `node scripts/gpx-selftest.mjs`：42 通过 / 0 失败（新增 GCJ⇄WGS 互逆闭环 5 断言）。
- `node scripts/fit-selftest.mjs`：123 通过 / 0 失败。
- `node scripts/ui-selftest.mjs`：16 通过 / 0 失败。
- release-check 14 项审计（发版前执行，见当日运行记录）。

---

## 2.6.6 (2026-10-23)

> FIT 工具「上传到 Strava」——服务代理 + 写权限引导 + 裁剪产物直传。

### 实测记录（真实浏览器 + 隔离假凭据服务）
| 项 | 方法 | 结果 |
|---|---|---|
| 缺 write scope 拦截 | 假 token 只 `read,activity:read_all`，POST 上传 | ✓ 403 `{code:MISSING_SCOPES, scopes:[activity:write], name}`；前端显示授权引导 |
| 重新授权自动续传 | 点「重新授权」→ 轮询中翻转 token 为含 write | ✓ 检测到 can_upload → 自动重放暂存上传（日志见 `upload 失败: 授权已失效` = 真实打到 Strava 层） |
| NO_TOKEN 映射 | 假 access token → Strava 401 | ✓ 502 `{code:NO_TOKEN}` 前端「授权已失效，需重新连接 Strava」 |
| 类型白名单 | `?type=exe` | ✓ 400「不支持的文件类型」 |
| 空体 / 超大 | 0 字节；13MB | ✓ 400「文件为空」；413 TOO_LARGE（修复过 destroy→排空，否则客户端只见 100） |
| 并发互斥 | 连发两上传 | ✓ 第二个 409 BUSY |
| 表单字段 | fields 仅 name/private/commute 白名单透传 | ✓ 未知键丢弃 |
| can_upload 暴露 | GET /api/info | ✓ `strava.can_upload=true`（含 write scope 时） |
| 上传卡 UI | 加载文件后卡片可见、目标下拉列出文件、按钮可用 | ✓ 截图核对；有草稿时「应用裁剪区间」行出现 |
| 413/互斥回归 | 修 readBodyBuf 后重启服务复测 | ✓ 全绿 |

### 验证
- ui 16 / gpx 34 / fit 73 自测全绿；release-check 14/14。
- 真实 Strava 端到端（真 token 上传一条）待用户真机确认。

### 实测记录（可视化拆分 + 产物入列表 + relang，真实浏览器）
| 项 | 方法 | 结果 |
|---|---|---|
| 拆分入口 | 工具条「地图拆分」进会话（S/E 端点 + 切点提示条） | ✓ barMode=s，range=全区间 |
| 点地图加切点 | 坐标点两次（吸附最近轨迹点） | ✓ 3 段 / 切点标签 1、2；DOM 仅 S1+E1+C2 |
| 建议断点 | fixture-gap.fit（中段 ~4h 停顿）点「建议断点」 | ✓ 自动铺 1 切点 → 2 段 |
| 点切点删除 | 点切点「2」中心（stopPropagation） | ✓ 2→1 切点，未被地图点击加回 |
| 拖切点误删 | 同 tick 内 dragend→DOM click（模拟浏览器补发） | ✓ 实例级 500ms 守卫挡下，切点存活；窗口后再点正常删除 |
| 切点随裁剪修剪 | 拖 S 端点向内，区间外切点 | ✓ 自动清除（2→0，1 段） |
| 切分入列表 | 1 切点「切分入列表」 | ✓ part1(99pt/2.97km)+part2(501pt/6.07km) 进列表与上传下拉；toast 计数正确 |
| 切分并下载 | 「Split & download」 | ✓ 「拆分为 2 个文件」toast（字节生成+下载触发） |
| 全屏拆分 | ⛶ 进出，头部工具条/切点/S/E/浮窗 | ✓ 切点与缩放全程保持；全屏点图加切点正常 |
| 合并入列表 | 「应用到列表」（前轮） | ✓ combined.fit 进列表可选中 |
| relang | zh↔en 切换（卡片 meta/标签/工具条/裁剪条/底图按钮） | ✓ 动态 DOM 全量翻译；拆分条中切换语言切点/缩放不丢 |
| relang 接线坑 | `window.FitUI?.relang` 探测失效（classic script 顶层 const 不挂 window） | ✓ 改 `typeof FitUI` 探测 |

### 验证（本轮追加）
- ui 16 / gpx 34 / fit 73 自测全绿；release-check 14/14；node --check 全绿。

---

## 2.6.5 (2026-10-22)

> 全屏裁剪重做（草稿层 + 浮窗 + 细抓手）+ 移动时间智能识别 + 安装器蓝字链接。

### 实测记录（真实浏览器端到端）
| 项 | 方法 | 结果 |
|---|---|---|
| 移动时间（正常骑行） | 导入连续骑行 fixture-ride.fit | ✓ 卡片展示「300 点 · 移动 4分59秒 · 9.07 km · 6.9 KB」 |
| 移动时间（含停表/长间断） | 导入 4 小时间隔文件 fixture-gap.fit | ✓ 卡片展示「600 点 · 历时 4小时4分 · 移动 9分58秒 · 9.07 km · 13.6 KB」，成功滤除 4 小时间隔 |
| 产物 Session 计时 | 合并/拆分/裁剪产物 | ✓ makeLap/makeSession 写入过滤停顿后的实际移动秒数 |
| 退出全屏三键对话框 | 拖 S 端点造草稿 → ⛶ 退出 → 「全部应用并退出」 | ✓ 文件改名 `-crop`、点数/里程刷新、裁剪态关闭、toast「已应用 1 个文件的裁剪」 |
| 保留草稿 | 同上 → 「保留草稿」 | ✓ 退全屏不退出裁剪，草稿计数保持；重新进全屏端点/区间原样恢复 |
| 取消 | 同上 → 「取消」 | ✓ 停留全屏、草稿不动 |
| 无草稿退出 | 重置（计数 0）→ ⛶ 退出 | ✓ 不弹提示直接退出 |
| 重置 | 造草稿 → 「重置」 | ✓ 回全区间 1–300、计数归 0、按钮禁用、待应用徽标清除 |
| 文件浮窗位置 | 全屏裁剪 → 断言 `.tm-files` 右下角对齐 | ✓ right/bottom 各 12/14px 贴合；与海拔浮窗同位（裁剪态无海拔窗，不冲突） |
| 暗夜玻璃浮窗 | `data-theme=dark` 截图 | ✓ 84% 不透明 + 亮描边 + 深阴影，暗底图上清晰 |
| 细抓手 | S/E 即拖点（`.tm-crop-handle` 仅 hover 高亮） | ✓ 无笨重徽章遮挡轨迹 |
| 退出裁剪残留 | 进裁剪 → 退出裁剪 | ✓ 工具条隐藏、卡片徽标清除、自动 S/E 恢复（exitCrop 补 renderList/renderCropBar 修复） |
| GPX 回归 | 出行计划 GPX 全屏 → 退出 | ✓ 玻璃海拔浮窗右下、无裁剪浮窗、头部带隐藏、退出无提示、0 报错 |
| z-index 修复 | 全屏态弹出对话框 | ✓ modal 9600 / toast 9700 压在 tm-shell(9000) 之上，可点击 |
| 安装包蓝字 | installer.nsh 完成页 | 编译通过（-WX 0 警告）；本地打包验证通过 |

### 验证
- ui 16 / gpx 31 / fit 73 自测全绿；release-check 14/14。

---

## 2.6.4 (2026-10-22)

> 裁剪「应用到列表」— 补全多文件裁剪→合并闭环。

### 实测记录（真实浏览器端到端）
| 项 | 方法 | 结果 |
|---|---|---|
| 裁 A → 应用 | 拖 E（1–300→1–146）→ 应用裁剪 | 列表原地变 `fixture-ride-crop.fit` 146 点/4.40 km，toast 正确 |
| 切 B → 裁 → 应用 | 点 B 卡片 → 拖端点（1–300→1–122）→ 应用 | `fixture-ride2-crop.fit` 122 点/3.67 km |
| 直接合并 | 点合并 | `combined.fit` 268 点 = 146+122 |
| 合并产物校验 | Node 解析 + 第三方裁判 | CRC ✓、268 点、时间戳严格递增（无重叠）、maxGap 1s、独立解析器 0 issue |
| 回归 | ui/gpx/fit 三套件 | 16 + 31 + 72 全绿 |

### 验证
- [ ] 多文件各自裁剪 → 应用 → 合并全程不出页面
- [ ] 应用后文件名/点数/里程正确刷新，二次裁剪不叠加后缀
- [ ] npm 暂停发布确认（本次未发 npm）

---

## 2.6.3 (2026-10-22)

> 地图裁剪多文件 + 端点消失修复 + 全屏海拔浮窗重做。

### 实测记录（真实浏览器）
| 项 | 方法 | 结果 |
|---|---|---|
| 双文件裁剪 | 上传两个不同城市 fixture，进裁剪 | 7 条折线全渲染、2 端点、卡片高亮「裁剪目标」 |
| 切换裁剪目标 | 点第二张卡片 | 目标迁移、区间重置全长、端点重建 |
| 拖 E 端点松手 | 拖入 120px | 区间 1–300→1–155（4.8 km），**S/E 都在**（修复前剩 1 个） |
| 全屏多文件裁剪 | ⛶ 进入 | 4 条折线 + 2 端点 + 工具条在头部；退出全部保留 |
| 全屏海拔浮窗 | GPX 9.1 km 路线 | 半透明 bg+blur、宽 400px、左侧 6m/-6m、悬停「4.7 km · 0 m」贴标线、地图圆点联动 |
| 自测 | ui/gpx/fit 三套件 | 16 + 31 + 72 全绿 |

### 验证
- [ ] 多文件时地图所有轨迹可见（灰背景），点卡片切换裁剪目标
- [ ] 拖 S 或 E 端点松手后两个端点都不消失
- [ ] GPX 全屏海拔浮窗半透明、海拔信息在标线上、左侧有最高/最低

---

## 2.6.2 (2026-10-21)

> v2.6.1 地图故障修复 + 发布前自动化测试补齐。**教训：2.6.1 只跑了语法检查就发版，导致地图模块解析期崩溃、裁剪入口缺失、里程单位错 1000 倍全部漏到用户手里。**

### 问题与修复
- **trackmap.js 模块求值失败**：`state()` 被误删但导出表仍引用 → `TrackMap` 从未定义，所有地图失效。已修复；自测可复现该故障（删掉 state 后自测立即红）。
- **⛶ 压住图层切换**：全屏控件改挂 `topleft`（缩放下方），CSS 去掉为错位加的 `margin-right:86px`。
- **退出全屏路线消失**：`clearLayers` 提到 `map.remove()` 之前；补兜底重绘；去掉覆盖 fitBounds 的 `setView`。
- **全屏不能调首尾**：`drawOn` 支持 `handles`；新增 `redrawTracks`（只重画折线，保留端点与视图）；拖拽中只刷文本、松手才重绘。
- **`_leaflet_pos`**：隐藏容器不建图/不画标记，暂存 + `ResizeObserver` 补画。
- **裁剪入口缺失**：地图左下新增「地图裁剪」按钮（此前只有 FitUI 内部函数，页面无入口）。
- **裁剪里程 ×1000**：`cropKm` 补 `/1000`。

### 实测记录（真实浏览器 + 真实数据）
| 项 | 方法 | 结果 |
|---|---|---|
| 模块加载 | `node scripts/ui-selftest.mjs` | 16/16；删除 `state()` 后立即失败（负向验证） |
| FIT 解析/裁剪 | `fit-selftest.mjs` | 72/72（含新增 cropRange/trackPointsIndexed） |
| GPX 解析 | `gpx-selftest.mjs` | 31/31 |
| FIT 上传 → 地图 | 300 点 / 9.07 km 合成轨迹 | 卡片、轨迹、S/E、缩放、图层、⛶ 全部正常 |
| 裁剪拖端点 | 拖 E 端点向内 | 区间 1–300 → 1–98，里程 9.1 → 3.0 km |
| 全屏裁剪 | 进入全屏 | 橙/灰分色、S/E 可拖、工具条移入头部、0 报错 |
| 退出全屏 | 点 ✕ | 路线、端点、区间、视图全部保留，0 报错 |
| 下载裁剪产物 | 浏览器下载 → Node 解析 | CRC ✓、98 点、2.94 km、GPX 坐标正确 |
| 出行计划 GPX | 9.1 km 路线 | 距离/爬升/ETA 正确；全屏剖面浮窗 hover「5.3 km · 6 m」联动地图圆点 |
| tab 来回切换 | 出行计划 ↔ 运动数据 | 0 新增错误，切回后路线仍在 |
| 静态资源 | `/static/*.js` | `Cache-Control: no-store`，脚本带 `?v=2.6.2` |
| 教练画像 | POST 保存 → GET 回读 | 运动方式/城市 UTF-8 往返无损，提示词含「不是假设」「绝不假设或编造」条款 |

### 验证
- [ ] 已安装 2.6.2，FIT 工具地图正常显示，⛶ 在缩放下方不挡图层
- [ ] 裁剪拖 S/E 端点，里程随拖动变化，下载产物可被第三方导入
- [ ] 全屏进出后路线与端点仍在
- [ ] 出行计划导入 GPX 后地图/剖面/全屏悬停联动正常
- [ ] 询问教练「你知道我的运动方式吗」能答出偏好，未填信息会主动询问

---

## 2.6.1 (2026-10-21)

> 地图全屏 + FIT 可视化裁剪 + 海拔剖面悬停联动 + 教练运动员画像注入 + 静态缓存修复。v2.6.0 发版当日真机使用迭代。

### 地图全屏与控件重做
- 轨迹地图「⛶」全屏（fixed 覆盖层，进出保留视图）；缩放控件替换 Leaflet 默认灰条为面板视觉。
- 实测：GPX 全屏轨迹/底图/浮窗正常，进出视图保留。

### FIT 地图裁剪
- 「地图裁剪」模式：保留段橙/裁掉段灰，S/E 可拖端点吸附最近轨迹点，工具条显示点区间与保留里程，「下载裁剪」走 `FIT.cropRange`（复用 split 片段重建）；全屏时工具条移入头部。
- Node 断言：cropRange 0..49(含) → 50 点、首末 ts 正确、裁掉数据不出现、CRC ✓、lap/session 合成 ✓；trackPointsIndexed 100 点 idx 0~99 ✓。
- 实测：裁剪分段渲染、端点拖拽吸附、工具条文案正确。

### GPX 海拔剖面悬停联动
- 剖面悬停：十字光标 + 「35.1 km · 3249 m」提示 + 地图轨迹指示圆点（实测 lat 32.795 就近正确）；全屏时剖面变地图右下浮窗，联动全屏地图。

### 教练运动员画像注入
- COACH_SYSTEM 新增 profileRule：运动方式（声明为用户本人勾选）、常驻城市（coach_home_city 首次接入）、知识边界条款（未列出的信息禁止假设，先询问）。
- 链路实测：conf 解析 → GET /api/config 回读 → 提示词组装断言（注入位置/禁止假设条款/城市注入）全 ✓；真实 LLM 回复待用户真机验证。

### 静态资源缓存修复
- `sendFile` 补 `Cache-Control: no-store`（此前无缓存头，启发式缓存导致改 JS 刷新无效）；脚本标签注入 `?v=<版本>`（URL 安全纯版本号，`__APP_VERSION__` 注入点回归 APP_VERSION，commit 后缀由 brandVer 从 bootstrap 填充）。
- 此修复同时解决开发期「改完 JS 刷新无效」的调试顽疾。

### 验证
- [ ] 全屏：FIT/GPX 地图 ⛶ 进出，视图保留，浮窗剖面悬停联动
- [ ] FIT 裁剪：拖 S/E 端点分色预览、下载裁剪产物可正常导入第三方
- [ ] 教练：问「你知道我的运动方式吗」能准确答出偏好勾选组合；未填信息主动询问而非假设
- [ ] 界面版本号 `v2.6.1 (commit)`，安装包文件名 2.6.1

---

## 2.6.0 (2026-10-21)

> 多运动数据视图 + 轨迹小地图 + 会话管理 + FIT 解析器关键修复。2.5.2 发布后真机使用中迭代（2026-10-17 ~ 10-21）。

### 数据页重构为「运动数据」（多运动视角）
- tab 更名「骑行数据」→「运动数据」、「最近骑行」→「最近活动」；统计卡/图表标题去骑行专属字样。
- 运动类型筛选收敛为「最近活动」标题栏「类型」下拉（复用 pop 弹层，选中 ✓ 高亮），7 项：全部/骑行/跑步/徒步/游泳/力量训练/其他（室内骑行等长尾并入「其他」）；只过滤列表，统计卡与趋势图恒为全部视角；标题跟随、偏好记忆 `sp-atype`、切类型重置回日期降序、脏偏好归位。
- 跑步/徒步/其他视角速度列显示配速 `M:SS /km`（表头「配速」↔「均速」联动，双语），排序沿用 average_speed 方向自动正确，≤0.1km/h 防除零；骑行视角恢复均速 km/h。
- 「组件设置」弹窗：统计卡勾选显隐 + 拖拽排序（`sp-cards` 记忆，恢复默认）；心率/功率卡转正为可管理项（仍受有数据才显示约束）。
- 后端：`/api/stats` 透传 types（缺省 Ride 兼容），db 层 monthly/daily/yearly 补齐 types；`/api/activities` type 支持逗号分隔多类型（修复多类型被当字面单串）。
- 种子实测：Ride/Run/Hike 各 1 条——types 过滤各自纯净；切跑步列表只剩跑步、标签「跑步次数」、标题「最近跑步」；弹窗拖拽保存后 DOM 顺序/显隐正确；配速快跑 5:00 /km 排在慢跑 6:40 /km 前（升序）。

### 轨迹小地图（Leaflet 本地离线）
- 新增 `www/trackmap.js` + vendor `leaflet.js/css`（零 CDN）。FIT：加载即渲染（多文件多色），拆分/合并/删除产物同图（拆分分色）；出行：GPX 轨迹 S/E + 沿途天气航点标记（tooltip 里程/ETA/天气）。
- 底图默认 **Esri Light Gray**（CARTO 免费瓦片 2026-10 起要求 API key，匿名返回 "API KEY REQUIRED" 占位图——已全部移除 CARTO 引用），街道/卫星可切记忆 `sp-tiles`。
- GPX 已导入文件卡片（名称/点数/距离/爬升 + 重选/移除），拖放区收缩「替换」形态；移除后卡片/摘要/剖面/地图一并清空。
- 实测：合成 FIT 拆分 2 段双色；GPX 地图 OSM/卫星瓦片加载、沿途天气 8 航点；类型下拉 7 项渲染正确。

### 会话删除 + 同步提示
- 会话下拉行 hover ×、`appConfirm` 确认；`DELETE /api/coach/session` 一并清会话行与 `coach_memory` 消息；删当前会话回空白新会话；toast「会话已删除（清掉 N 条消息）」。curl 实测：2 会话各 2 消息 → DELETE → `deleted:2` 列表剩 1。
- 同步完成提示改为「拉取 N 条，新增 M 条」（`sync_done_stats` 双语），替代易误读的 `(0 new / 2 total)`——后端语义为「本次拉取条数/其中新增」，total 非库内总数。

### FIT 解析器关键修复
- **距离 42949.67 km**：`0xFFFFFFFF` 无效哨兵按规范解码为 null，距离 GPS haversine 兜底；serialize 写回哨兵字节级往返。自测新增哨兵/往返/兜底断言。
- **FIT→GPX/TCX 坐标错 32400 倍**：半圆→度常数 `180·2³¹` 应为 `2³¹/180`，已修正 + 精度回归断言（lat=4e8 → 33.5282°）。
- TCX DistanceMeters 累计语义修复；FIT 文件列表 1/3 宽卡片网格。
- `fit-selftest` 51→62 断言全绿。

### 其他
- 默认值：最近活动进入回日期降序；功率曲线默认近 7 天 + 对比历史最佳。
- 版本号展示带 commit：`v2.6.0 (xxxxxxx)`（`displayVersion()` 拼 build.json，缺失/dirty 回退纯版本号；VERSION/tag/文件名/更新比较不受影响）。
- 功率曲线曾试水「跑步类型切换」（ICU 多类型取数 + 本地 types 过滤），评估后撤回——本工具功率语义（衰减模型/W/kg）基于骑行，曲线仅保留骑行；相关类型 seg 与透传已移除。
- 地图瓦片踩坑记录：CARTO 免费层改为强制 key（界面显示 "API KEY REQUIRED" 占位图），换 Esri Light Gray/Imagery（免 key 稳定）。

### 验证
- [ ] 运动数据页：类型下拉 7 项、切跑步列表只剩跑步且速度列显示配速
- [ ] 组件设置：取消勾选+拖拽保存后卡片显隐顺序正确、恢复默认回初始
- [ ] FIT 工具：拖入真机 .fit 距离正常（无天文数字）、卡片 3 列、地图渲染、拆分产物分色上地图
- [ ] FIT→GPX/TCX 转换产物在第三方平台轨迹位置正确（坐标修复验证）
- [ ] 出行计划：GPX 导入显示文件卡片与地图、沿途天气时间线与航点标记
- [ ] 会话下拉行 hover × 可删除、删当前会话回新会话
- [ ] 界面版本号显示 `v2.6.0 (commit)`，安装包文件名 2.6.0
- [ ] `node scripts/fit-selftest.mjs` 62/62、`node scripts/gpx-selftest.mjs` 31/31

---

## 2.5.2 (2026-10-16)

> 阻塞级功能修复 + **原生 FIT 文件工具**（新 tab）+ **出行计划**（新 tab）+ **教练运动方式过滤**。

### 新功能：出行计划（移植 Hermes skill cycling/outdoor-trip-planner）
- 新增「出行计划」tab，按 skill 流程实现：确认日期（一键下周末）→ 查目的地天气 → 查高铁余票 → 装备/穿衣提醒。
- 后端 `server/trip.js`（从 skill 移植，12306 查询逻辑 + Open-Meteo 天气 + 内置 5 个常用目的地：松潘/黄龙九寨/西昌邛海/米易梯田/峨眉山零公里）：
  - `GET /api/trip/weather?lat&lon&days` — Open-Meteo 逐时天气，聚合为逐日 6~18 点运动窗口（最高/最低温、最大降雨概率、代表天气）；
  - `GET /api/trip/trains?from&to&date&type` — 12306 余票（车站数据缓存 7 天到 DATA_DIR），支持城市/站名解析、G/D/C 车型过滤；
  - `GET /api/trip/destinations` — 目的地表。
  - 浏览器直连 12306 会被 CORS 拦，故全部走服务端代理；三个端点都吃面板 api_token。
- 前端：目的地选择联动经纬度/到达站/简介；天气表高亮所选日期；车票表含商务/一等/二等/软卧席位与可购状态；中英文全量 i18n。
- 已实测：松潘天气 7 天聚合正确；成都东→松潘 D280 余票查询正确（黄龙九寨站为松潘景区实际车站，12306 按城市返回，与官网行为一致）。

### 出行计划增强（自由目的地 / GPX 行程 / 逐时天气 / 余票筛选排序）
- **自由目的地**：天气卡新增地名搜索框，后端新增 `GET /api/trip/geocode?name&count&language` — 代理 Open-Meteo Geocoding API（免费无 key，与天气同源），返回候选（名称/省/国/经纬度/海拔）；点选即回填坐标+到达站，自定义目的地写入 localStorage `sp-trip-dests`（最近 8 条），目的地下拉顶部显示「最近使用」分组。
- **GPX 路线与行程**（新卡片）：新增 `www/gpx.js`（零依赖手写解析，浏览器内完成、文件不上传；同 `fit.js` 约定）——解析 `trkpt`/`rtept` 得距离（haversine 累计）、爬升/下降（±3m 阈值去噪）、海拔范围、bounds；输入匀速（默认 20，存 `sp-trip-speed`）+ 开始时间（默认 08:00，存 `sp-trip-start`）→ 纯匀速推算用时与到达时刻；SVG 海拔剖面图。「沿途天气」按里程等距取 ≤8 采样点 × ETA 时刻，经 `GET /api/trip/routeweather?pts=lat,lon;...` 取各点逐时预报，渲染时间线表（里程/预计时刻/天气/温度/降雨/风向风速）；出行日期超预报范围时提示。
  - **限流修复**：沿途天气所有采样点合并为**单次** Open-Meteo 请求（`latitude`/`longitude` 逗号分隔 → 响应数组，按索引对应），避免逐点并行触发免费层 HTTP 429；`fetchTimeout` 上调到 25s。
- **逐时天气**：`tripWeather` 增补 `wind_direction_10m`/`wind_gusts_10m`，响应在兼容旧 `days` 结构外新增全量 `hourly[]`；前端逐时 SVG 图（温度折线 + 降雨概率柱 + 运动窗口高亮带），日期条切换、悬停 tooltip 显示该小时温度/天气/降雨/风+阵风+风向；点日表行也可切图。
- **余票筛选 + 排序**：高铁卡新增出发时间范围（两个 time 输入，前端按 "HH:MM" 字符串过滤，空=不限）；表头复刻骑行表排序模式，可按时刻/到达/历时（"HH:MM"→分钟）排序，默认出发时刻升序，每次新查询重置；`tripRenderTrains` 改为持有 `tripTrainData` + 重绘（同 rides 结构）。
- **自测**：新增 `scripts/gpx-selftest.mjs`（31 断言，仿 `fit-selftest.mjs`）——覆盖点提取/haversine/阈值爬升/等距采样/海拔剖面/坏点过滤/rtept 回退/ETA；`node scripts/gpx-selftest.mjs` 全绿。
- 已实测（浏览器端 + curl）：峨眉山/Kangding 地理编码候选回填正确；测试 GPX 77.8km/爬升538m/ETA 3h54min→11:54 与逻辑自测一致；沿途天气 8 采样点 ETA 时刻=里程÷匀速正确；成都东→峨眉山 8 趟余票按历时升/降序、时间范围 13:00-16:00 过滤为 3/8 趟、新查询恢复默认排序；EN/ZH 切换所有新文案正常；累计 0 页面错误。

### FIT 修复 + 轨迹地图（本轮）
- **FIT 距离天文数字（42949.67 km）修复**：record.distance 末点为 uint32 无效哨兵 `0xFFFFFFFF`（FIT 规范「字段存在但无值」），旧解析当真实值用。现按规范在解码层把全 1 哨兵（uint8/16/32、sint 最大正值、*z 的 0）还原为 `null`；`serialize` 把 `null` 写回哨兵，parse→serialize 字节级往返不变（自测断言）。
- **FIT→GPX/TCX 坐标错 32400 倍修复**：半圆→度换算常量写反（`180·2^31` 应为 `2^31/180`），所有转换产物坐标缩到赤道附近。已修正并加坐标精度回归断言（lat=4e8 半圆 → 33.5282°）。
- **距离兜底**：distance 字段无效/缺失时按 GPS 轨迹 haversine 累计（`FIT.trackPoints`/`distanceMeters`）；TCX 的 `DistanceMeters` 修正为「自起点累计」（旧实现误把单步增量当累计值）。
- **FIT 文件列表改 1/3 宽卡片网格**（`.fit-list` grid 3 列，窄屏 2/1 列），不再单文件占整行。
- **轨迹小地图**：新增 `www/trackmap.js` + 本地离线 Leaflet 1.9.4（`www/leaflet.js|css`，同 spot-studio 方案；瓦片为运行时请求）。**默认 CARTO 浅色素底图**（观感干净不花），街道/卫星可切换并记忆偏好 `sp-tiles`（旧键 `sp-map-tiles` 作废，避免测试期脏偏好）。FIT 工具：加载文件即渲染轨迹（多文件多色），**拆分/合并/删除功率后的产物同样上地图**（拆分各段分色）；出行计划：GPX 轨迹 + S/E 标记，沿途天气采样点以航点标记上地图（tooltip 含里程/ETA/天气）。divIcon 标记，不依赖 leaflet images 资源。
- **功率曲线锚点规整**：圆点与 hover 命中区只落在常见功率时间锚点（1s/5s/15s/30s/1m/2m/5m/10m/20m/30m/60m，对数轴均匀），不再对 200+ 原始采样点放命中区；数据粒度非整秒时最近邻匹配（容差 max(2s,10%)）。`fmtDuration` 整数化（2m50s/1h05m），修复悬停显示 `2.8333333333333335m` 的浮点尾巴；指标卡与 FTP 线同步改用最近邻取 20min 值。
- **GPX 已导入文件卡片**：导入后拖放区下方显示文件卡片（文件名 + 点数/距离/爬升 + 重选/移除），拖放区同步收缩为「点击或拖入以替换当前路线」形态；移除后卡片、摘要、剖面、地图一并清空恢复初始态。修「导入后用户不知道加载的什么文件」。
- 自测：`scripts/fit-selftest.mjs` 增至 61 断言（新增哨兵解析/字节往返/GPS 距离兜底/TCX 累计/坐标精度），全绿。
- 已实测（浏览器）：合成 FIT 卡片 3 列网格；拆分 2 段双色渲染；出行 GPX 地图 OSM 瓦片 10/10 加载、切卫星底图生效且记忆；沿途天气 8 航点标记；功率曲线 11 锚点命中区、悬停「20m · 126W (1.73 W/kg) · 全部 145W (1.99 W/kg)」。

### 数据页组件设置 + 运动类型视角
- **运动类型 seg（数据页顶部）**：全部/骑行/跑步/徒步/步行/游泳/室内骑行，单选持久化 `sp-atype`，**整页联动**——统计卡、月度图、最近骑行表、卡片标签（骑行次数↔活动次数/跑步次数）、表标题（最近骑行↔最近活动/最近跑步）全部跟随。映射：跑步→Run+TrailRun、徒步→Hike+Walk、全部→常见 13 类型并集。
- **组件设置弹窗（数据页右上角齿轮）**：统计卡显隐（勾选）+ 拖拽排序（HTML5 drag，顺序=数据页从左到右），持久化 `sp-cards`；此前隐藏的心率/功率卡转正为可管理项（仍受「有数据才显示」约束：偏好 on × 有数据）；「恢复默认」清配置回初始。弹窗复用 modalMask + 自定义行样式，视觉与现有语言一致。
- **后端**：`/api/stats` 透传 `types`（逗号分隔，缺省 Ride 向后兼容），db 层 `monthly/daily/yearly` 补齐 types 参数；`/api/activities` 的 `type` 支持多类型（如 `Run,TrailRun`），单类型/缺省行为不变。
- 已实测（API + 浏览器）：Ride/Run/Hike 各 1 条种子数据——types=Ride→1 条 30km、Run→8km、Hike→爬升 600m、全量→3 条 53km 缺省等价 Ride；activities 多类型过滤正确；切跑步后卡片 1 次/8km/标签「跑步次数」/表标题「最近跑步」/最近骑行表只剩跑步；弹窗取消勾选+拖拽排序保存后 DOM 顺序与显隐正确、恢复默认回初始；语言切换所有新文案联动。

### 数据页布局收敛 + 功率曲线支持跑步（真机反馈）
- **tab 更名**：「骑行数据」→「运动数据」，「最近骑行」→「最近活动」（en: Sports / Recent）；统计卡与图表标题去掉「骑行」字样（活动次数/运动距离/累计爬升），次数卡固定「活动次数」。
- **布局收敛**：数据页顶部砍掉独立的运动类型 seg（三排按钮太多）；运动类型选择**挪进「最近活动」面板标题栏**（seg-sm 尺寸，默认「全部」），只过滤最近列表——统计卡与趋势图恒为全部运动视角，不随类型重拉。
- **功率曲线支持跑步**：曲线图时间范围旁新增类型 seg（骑行/跑步/全部，默认骑行，持久化 `sp-pw-type`）；`db.powerCurve` 增加 types 参数，`/api/powercurve` 透传 `type`——本地曲线按所选运动类型过滤（跑步用 Strava 估算功率 `average_watts`，生理衰减模型不变）；Intervals.icu 源只有骑行数据，类型参数对其无影响。
- 已实测：切跑步 → 最近活动表标题「最近跑步」且只剩跑步记录；功率曲线类型 seg 渲染并记忆；`db.powerCurve` 种子验证 Run 20min=197W / Ride=266W / 全部=266W（各自只含对应类型，衰减模型一致）。

### 新功能：教练按运动方式过滤（修「骑行选手被推跑步课」）
- 训练建议页新增「运动方式」选择器（骑行/跑步/步行/徒步/游泳/室内骑行/综合训练，多选），存 `strava.conf` 的 `coach_sports`。
- 三层生效：① `COACH_SYSTEM` 注入硬性规则「只允许在所选运动内推荐训练，交叉训练仅用户主动要求时提及」；② `buildTrainingDigest` 按所选运动过滤 stats/weekly/最近活动（不再写死 Ride）；③ 教练角色行动态化（骑行教练/跑步教练/骑行+跑步教练）。
- `db.stats` / `db.weekly` / `db.getRides` / `db.getActivities` 支持类型数组，默认 `['Ride']` 保持向后兼容；已用真实数据验证类型过滤（Ride 2 / Ride+Run 3 / Run 1）。

### 新功能：FIT 文件工具（原生实现）
- 新增「FIT 工具」tab，四个能力全部在浏览器本地完成，**文件不上传任何服务器**：
  - **删除功率 / 心率**：从 record 定义消息里彻底摘掉字段（不是填 0），设备与平台不再显示；
  - **拆分**：按时间断点（码表自动分段记录）或固定条数切成多份，每份独立合法；
  - **合并**：多文件按时间自动衔接去重（时间轴不重叠、严格递增），重建 lap/session；
  - **转换 GPX / TCX**：轨迹、高程、心率、踏频、功率全字段映射。
- 实现要点：`www/fit.js`（解析内核：CRC16 半字节表、定义/数据消息、大端、压缩时间戳累积器、字段级 size 精确读写）+ `www/fit-ui.js`（拖拽多文件、概览标签、四工具面板）。
- 质量保障：`scripts/fit-selftest.mjs`（51 项断言，以第三方 `fit-file-parser` 为独立裁判，覆盖 CRC 抗错、压缩时间戳重序列化往返、大端解析、四工具输出字节级验证）。运行：`npm install fit-file-parser --no-save && node scripts/fit-selftest.mjs`。
- 中途发现并修复的解析器真 bug（自验证抓出）：CRC 表算法用错（单次查表 → 半字节双查表）、uint32 被基类型掩码截断高 16 位、压缩时间戳头运算符优先级错、大端定义消息被忽略。

### 修复（2.5.2 真机验收发现）
- **「写入训练日历」报"未识别到有效的日历事件"**：ICS 解析正则只认 `DTSTART:20261018` / `DTSTART;VALUE=DATE:...` 两种裸格式，而 LLM 常输出 `DTSTART;TZID=Asia/Shanghai:20261018T080000`、带连字符、冒号后带空格等形态 → 全部匹配失败。新正则兼容 8 种变体（9/9 用例通过，含多事件跳过无 SUMMARY 畸形项）。
- **晚间 22:00 仍把训练排在今天**：系统提示词只注入日期没注入钟点，LLM 无从知道"今天已晚"。现在 dateLine 含 HH:MM，timeRule 加"约 19:00 后课表从明天开始，除非用户明确要求今天"；三个计划模板（周/月/赛前）同步加晚间提示。
- **表格单元里字面 `<br>` 显示**：LLM 在表格单元格用 `<br>` 换行，mdLite 先整体转义导致显示成文本。转义后定向还原（跳过代码块，`<script>` 注入仍被转义，已验证）。
- **设置 → 偏好（新子页）**：运动员运动方式勾选（骑行/跑步/步行/徒步/游泳/室内骑行/力量训练/综合训练），与训练建议页「运动方式」弹窗共用同一 `coach_sports` 状态，双向同步。

### 修复（偏好页布局 + 运动时间偏好）
- **偏好勾选布局错乱**：全局 `input{width:100%;padding:10px}` 把复选框撑满整行、文字竖排。已将 checkbox/radio 从全局输入框样式隔离（`width:auto;accent-color`），并重排为 chip 网格（两列、选中态描边高亮），运动方式/运动时间分组展示。
- **新增「运动时间」偏好**：设置 → 偏好勾选常练时间段（清晨/上午/午间/下午/傍晚/夜间），存 `coach_times`；教练提示词注入「训练时间段偏好」硬规则 —— 具体课表优先落在所选窗口内（如上午+傍晚 → 08:00-21:00），未勾选时不注入。真实 COACH_SYSTEM 渲染验证 5/5 通过。

### 致命修复（功能此前完全不可用）
- **「写入训练日历」批量接口 100% 崩溃**：`db.addPlansBatch` 用了 `this.db.transaction()`，但项目是 `node:sqlite` 的 `DatabaseSync`，**无此方法**（那是 better-sqlite3 的 API）。任何批量写入都返回 `this.db.transaction is not a function`。改用显式 `BEGIN`/`COMMIT`/`ROLLBACK`，并验证中途抛错时已写入行一并回滚、事务状态干净可继续写。
- **训练建议页加载即抛错**：`loadCoach()` 调用了从未定义的 `setCoachView()`，异常被 `catch(e){}` 静默吞掉，导致后续 `loadCal()` 根本不执行（日历数据不加载）。已删除该调用与残留的 `coachCurView`，并把静默 catch 改为 `console.error`。
- **功率曲线 `curIdx20 is not defined`**：`renderPowerCurve` 引用了未定义的 `curIdx20`，估算 FTP 卡片直接抛 ReferenceError。已按同文件 `allIdx20` 的写法补齐定义。

### 正确性修复
- **ICS 转义与折行对称**：解析侧未还原 iCalendar 转义（`,` `;` `\n` 会以字面反斜杠显示）；导出侧未转义，生成的 ICS 对 Apple/Google 日历非法。已补 `icsEscape`/`icsUnescape` 与 RFC 5545 的 75 字节折行 + 解析侧反向展开，往返 5 组用例无损。
- **检查更新会把降级误判为新版本**：旧比较逻辑用「任一段更大」判定，当前 2.6.0、远端 2.5.9 时会提示可更新。改为逐段数值比较（12 组用例通过，含 2.10.0 > 2.9.0 这类数值而非字符串的比较）。
- **日历增删改失败无任何提示**：`calCellClick`/`calAddPlan` 的 catch 完全静默，失败时点了没反应也不知道原因；`calDeletePlan` 更是没有 catch（unhandled rejection）。现统一补 console 日志 + Toast 提示。

### 工具链修复
- **测试包打的是陈旧代码**：`npm run dist` 不会同步源码，`extraResources` 取自 `desktop/build/app` 暂存副本，必须走 `desktop/build.ps1`（第 1 步 robocopy 汇集 `server/` + `www/`）。此前跳过了这步。
- **版本号统一为三段语义化**：此前 `server/VERSION` 用四位累加测试号（2.5.1.x）而 `package.json` 固定 2.5.1，导致界面显示与安装包文件名对不上。现统一为 `X.Y.Z`（当前 2.5.2），`server/VERSION` 为唯一事实来源，跑 `bash scripts/sync-version.sh` 一并同步 manifest / desktop/package.json / cli/package.json / desktop/package-lock.json。

### 验证
- [ ] 功率曲线页正常渲染，估算 FTP 卡片有值，控制台无 `curIdx20` 报错
- [ ] 训练建议页进入不报错，「训练日历」弹窗数据正常加载
- [ ] AI 回复含 ICS 时，点「写入训练日历」成功落库多条，无报错
- [ ] 日历增删改失败时有 Toast 提示
- [ ] 界面版本号显示 v2.5.2，安装包文件名为 2.5.2
- [ ] FIT 工具：拖入真实码表 .fit 文件，概览（点数/时长/功率/心率标签）正确
- [ ] FIT 工具：删除功率/心率后的文件能上传 Strava 且不显示对应曲线
- [ ] FIT 工具：合并/拆分产物能被 Garmin Connect / Wahoo 等第三方正常导入（真机验证）
- [ ] FIT 工具：GPX/TCX 转换结果导入其他平台无异常
- [ ] `node scripts/fit-selftest.mjs` 51/51 通过
- [ ] 出行计划：选目的地后经纬度/简介联动正确，查天气返回 7 天且高亮所选日期
- [ ] 出行计划：查高铁返回车次表（首次查询约 5~10 秒拉车站表，之后走缓存）
- [ ] 教练：运动方式只勾「骑行」时，让 AI 排周计划，课表里不出现跑步等其它运动
- [ ] 教练：勾「骑行+跑步」后，digest 统计包含两类活动，回复可同时覆盖两项
- [ ] 教练：切换语言后运动方式按钮文案同步（骑行 ↔ Cycling）

---

## 2.5.1.3 (2026-10-16)

> 基于 v2.5.0。训练建议页改为默认空白新会话,历史需手动选择。

### 更新点
- **训练建议默认空白新会话**：进入训练建议页不再自动加载全部历史对话,默认空白;需要回顾历史时通过「会话」下拉选择对应会话加载。
- **新会话重置模型覆盖**：点「新会话」同时清空会话级模型覆盖,回退默认配置,避免残留上一会话的选择。

### 验证
- [ ] 训练建议页首次进入为空白(顶部会话标记显示「新会话」)
- [ ] 「会话」下拉选择历史会话后正确加载消息
- [ ] 新会话发消息后正常落库,再次选择可回看

---

## 正式版 v1.2.3 (2026-09-03)

> 在 v1.2.2 基础上，本会话彻底打通 Strava OAuth 全链路 + 图表对齐官方 + 多项体验修复。真机验证通过后升正式版。

### 核心修复（OAuth 授权彻底打通）
- **save_config 误删 token**：无条件删 `strava_tokens.json` → 授权/刷新成功即丢 token。改仅 refresh_token 变更才清；exchange/refresh 先 save 再写 token。
- **并发竞态**：`/api/info` 每秒轮询 refresh 与授权写 token 互相覆盖。用 `RLock` 串行化。
- **scope 空格分隔误判**：Strava 返回 `activity:read_all read`(空格)，原按逗号 split 误判缺权限。改兼容逗号/空格。
- **回调地址**：不再自动跟随公网中转域名；拒绝残缺相对路径；引导显式配置完整内网 URL。
- **凭据回显免重输**：设置页自动回填已存凭据；/api/config 拒绝非绝对 URL 的 redirect_uri。

### 图表对齐官方 Strava
- 时间筛选合并一组 7 选项；粒度 7D/1M日、3M/6M周、YTD/12M月、All年。
- 每日/周/月空桶补全(0值)；Y轴×1.2顶部留白；平滑曲线；0值天不标数值；移动端按钮自适应。

### 验证（真机 NAS 实测）
- [x] OAuth 授权(Apple ID)成功 → conf 存新 refresh_token + athlete_id=121173304
- [x] /api/status `has_token:true`
- [x] 数据同步拉到 1139 条活动，last_sync 更新
- [x] /api/stats 近7天返回 8 个含 0 的每日桶
- [x] 后端 py_compile + 前端 JS 语法
- [x] 图标换官方 Strava 徽标

---

## 正式版 v1.2.2 (2026-09-02)

> 基于 1.2.1.x 测试系列验收后聚合的正式版（升第 3 位）。

### 修复（正式版聚合）
- **假绿状态修复**：token 有效性增加 scope 校验（须含 `activity:read_all`）。read-only token（历史上只读 scope 授权）不再显示"正常"，改为提示"scope 缺 activity:read_all，需重新 OAuth 授权"；同步不再反复 401。
- **OAuth 回调修复**：回调地址兜底不再 `http://localhost/`，改按请求 Host 推导；设置页自动回填完整回调地址便于在 Strava 注册。
- ⚠️ fnpack 升 1.2.4 后拒绝旧四位点号版本（`1.2.1.14` 非法，仅接受 `x.y.z`/`x.y.z-r`）。本正式版用三位 `1.2.2`。

### 验证
- [x] 后端 py_compile + 前端 JS 语法
- [x] scope 校验单测：缓存 read-only / 刷新 read-only / 刷新正确 scope / 缓存有效 4 场景
- [x] fnpack 1.2.4 打包 url + iframe

---

## 1.2.1.1 (2026-08-10)

> 侧边栏多 Tab 管理面板重构（对齐 Hugo Blog 管理面板），基于 v1.2.0 大改。

### 更新点
- **🧭 侧边栏多 Tab 管理面板** — 重构为「仪表板 / 骑行数据 / 设置」三区，对齐 Hugo Blog 管理面板结构；顶部不再重复显示页标题（侧边栏承载导航）
- **📊 三组服务状态卡片** — 仪表板分「🔗 Strava API / 🗄️ 本地数据库 / 🤖 Agent 外部调用」三组展示：
  - Strava API：凭据、授权、最后同步、Athlete ID
  - 本地数据库：缓存活动数、DB 大小、DB 路径
  - Agent 外部调用：API token、调用次数、最后调用、端口、版本（`record_agent_call()` 记录每次受保护 API 调用）
- **📜 日志控制台** — 读取 `strava.log`，按日期归档查看、刷新、下载（`/api/logs/list`、`/api/logs`、`/api/logs/download`）；启动时自动按天归档到 `logs/`
- **🔗 Strava OAuth 授权** — 设置 → 凭据页「连接 Strava」按钮，独立窗口完成 Strava 授权，授权后自动回填并保存 refresh_token（`/api/oauth/start` + `/oauth/callback`，含 state 校验）
- **🔑 API token 管理** — `/api/token/view` 查看、`/api/token/recreate` 重新生成（立即生效，无需重启）
- **🤖 API 使用指南** — `/api/doc?lang=zh|en` 自动生成 Markdown 文档，设置页可一键复制给 agent
- **🗄️ 数据管理** — 设置页新增同步 / 导出 CSV / 导出 JSON 入口
- **📄 骑行数据页** — 统计卡片 + 年度/月度切换 + 每周图表 + 最近骑行分页表格
- **⚡ 数据接口优先读本地 SQLite** — `/api/stats`、`/api/weekly`、`/api/activities`、`/api/export` 直接读本地缓存，不再依赖 Strava token；仅本地为空时才尝试调 Strava 同步（`ensure_local_data()` 静默降级）
- **🏷 顶部状态标签简化** — 改为整体健康指示（运行正常 ✓ / 需关注 / 未配置 / 连接失败），不再与仪表盘三组状态重复
- **🛡 版本号注入防御** — `__APP_VERSION__` 占位符读不到版本时也替换为空，避免残留占位符
- **🔧 版本号体系改为 1.2.1** — manifest 版本号统一为 `1.2.1`（基于 v1.2.0 连续递增，废弃 v2.0.0）
- **🔢 版本号单一来源机制** — 新增 `app/server/VERSION` 声明变量文件（唯一手动改处）；`scripts/build.sh` 自动累加测试版第4位并打包；后端 APP_VERSION 从 VERSION 读
- **🏷 版本号显示改 hugo 方式** — `/api/bootstrap` 返回 `version`，前端动态填充 brandVer（不再依赖 `__APP_VERSION__` 占位符注入，兼容旧后端）
- **📜 日志多源落库** — 日志控制台分三个源切换：`system.log`（系统/初始化/SQLite/同步）、`strava-api.log`（请求 Strava API）、`agent.log`（agent 调用拿数据），各源独立归档
- **📅 骑行数据周期切换** — 默认「本月份」，新增「所有数据」选项（查看全部数据），原有「本年度」「上年度」保留
- **🏷 服务状态徽章** — 三组服务状态里的布尔项（凭据/授权/API token）用彩色徽章显示（绿✓正常 / 橙✗异常），数值/路径用文本
- **🗂 服务状态聚合卡片** — 每个业务一张聚合卡片（Strava API / 本地数据库 / Agent 外部调用），内部多行 label-value 展示，不再每个字段一张小卡片
- **📐 响应式卡片布局** — 服务状态三张业务卡片放入响应式网格（宽屏三卡并排、窄屏自动堆叠），对齐 Hugo 管理面板的耐用布局；「立即同步」改为主按钮
- **🔍 周期筛选边界** — `/api/stats` 同时传 `start` + `end` 明确周期边界；「上年度」限定为完整去年（去年 1/1–12/31），不再跨到今年
- **📈 月度面积折线图** — 骑行数据图表改为「每月骑行距离」面积折线图（参考官方 Strava app，纯 SVG 零依赖）：橙色渐变面积 + 折线 + 数据点 + 月/距轴，`/api/stats` 新增 `monthly` 字段
- **⏳ 同步进度提醒** — 「立即同步」时前端轮询 `/api/sync/progress` 实时显示进度（已拉取第 N 页 · M 条 → 写入本地 → 完成），不再静默等待；同步期间 `strava-api.log` 记录每页进度
- **🔐 OAuth 授权窗口体验修复** — ①移动端检测：移动端同窗口跳转授权页，授权完成后自动跳回面板；②桌面端保留独立弹窗并优化关闭；③`/oauth/callback` 成功/失败页加「返回面板」按钮 + `window.opener` 自动跳回，解决移动端回不到原窗口

### 问题点（已解决 / 待解决）
- **`Unexpected token '<'` 报错** — 根因：运行中的后端进程仍是旧代码（未重启），但它从磁盘实时 serve 了新的 index.html，前端请求新接口（/api/info 等）时旧后端返回 404 HTML，`res.json()` 解析失败。**待解决**：需在 App Center 重启应用加载新后端。
- **`v_APP_VERSION_` 版本占位符未替换** — 根因同上（旧进程无版本注入逻辑）。已做防御：新代码读不到版本时也替换占位符为空，重启后自动显示 v1.2.1。
- **顶部页标题与侧边栏重复** — 已去重：topbar 移除「仪表板/骑行数据」标题，仅保留汉堡、状态、语言、主题。

### 验证状态
- [x] 后端语法（py_compile）+ 前端 JS 语法（node --check）
- [x] 数据接口读本地 DB（本地造数据，Strava token 失效仍返回缓存数据）
- [x] 三组服务状态卡片渲染 + Agent 调用计数递增
- [x] 日志控制台（list / 读取 / 归档 / 下载）
- [x] Strava OAuth（/api/oauth/start 生成 URL + state 校验 + code 交换）
- [x] API token 查看/重新生成
- [x] /api/doc 生成 + 顶部标题去重
- [x] fpk 打包成功（url + iframe 双版，manifest 版本 1.2.1）
- [ ] 交付目录整理：新 1.2.1.1 fpk 入 `fpk/strava/`，旧 fpk 移 `fpk/oldfpk/`
- [ ] App Center 重启后回归（含 OAuth 授权、三组状态、日志控制台） — **待办**

---

## ⚠️ 已知坑 / Pitfall

- **应用重启必须走 App Center** — 运行中的进程由 fnOS 以应用用户启动，SSH 的 `yangyu` 无权限杀掉 `strava` 用户进程（sudo 需密码）。改代码后必须到 App Center 对 Strava Panel 做「停止→启动」加载新后端，不能只刷新页面/重开桌面图标。
- **前端新界面 ≠ 后端新代码** — index.html 每次从磁盘实时读取，改前端立即生效；但 server/app.js 是进程启动时载入内存的，改后端必须重启进程才生效。若看到新界面 + 旧接口 404，是后端进程没重启。
- **OAuth 回调地址需在 Strava 注册** — 面板「连接 Strava」用的 redirect_uri 需在 Strava API 设置里添加（如 `http://<NAS-IP>:20227/oauth/callback`），否则授权后回调失败。
