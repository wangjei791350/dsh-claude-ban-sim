# 设计说明

> **开发标识 vs 用户界面**：包名、仓库目录、模块 ID、HTTP 路由、状态目录等保持 `dsh-claude-ban-sim` / `claude-ban-sim` 原名，方便开发者检索和修改；**普通用户可见的界面**使用虚构品牌 **Deepropic**（公司）与 **DSH**（产品），产品标志为用户提供的虎鲸图形按方案 C 重绘：**深橙主体 `#DD6B29` / 暖白底 `#FEF5E6`**（`assets/deepropic-dsh-logo.svg`、`assets/deepropic-dsh-logo.png`，插件图标 `icon.svg` 同标志）。规则依据引用真实公开资料（界面可见的来源标签已去品牌化；真实外链地址保留以便核对）。

## 定位

一个**本地运行、非官方**的 Claude 风控信号自检插件（插件页显示名：**安全审查（超认真版）**），面向 DeepSeek Harness；用户在界面上看到的厂商/产品名为虚构的 Deepropic / DSH。以可自动采集的环境信号（出口 IP 地区与类型/信誉、时区、locale、中文使用等）为主，按自拟的仿真权重计算 0–100 的“仿真风险分”，达到阈值时展示暂停通知，并模拟申诉/恢复流程。可选地通过用户自己的 AI 模型解读 IP 检查并生成报告弹窗。

- 不让用户填写“实际所在地 / 企业归属”等合规问卷：这类问题用户大概率会填成合规答案，对自测没有意义。
- 官方条款只作为部分信号的背景依据，界面会明确区分证据等级。
- “申请审核”只重置模拟状态，不涉及任何真实账号或服务。

## 架构

- **Host（`index.js`）**
  - 状态真相源：`DSH_HOME/claude-ban-sim/state.json`（默认 `C:\Users\<你>\.dsh\claude-ban-sim\state.json`）。
  - 评分：`lib/engine.js` 的纯函数 `evaluate()`；规则定义在 `lib/rules.js`。
  - 语言统计：监听 `agent/pre-step`，只统计顶层主代理（`payload.agent.session.header.origin !== 'subagent'`）中 `source.kind === 'user'` 的用户消息文本块；排除 AGENTS.md/技能/运行时上下文/模型通知等 user-role 注入与子代理提示（用户主动 fork 的会话仍保留 `parentSession`，按 `origin` 区分，不被误排除）。按天累计汉字/拉丁字母数量。
  - HTTP 接口（`/api/claude-ban-sim`）：注册时声明 `auth: 'required'` 仅作前向兼容；当前 DSH 的 `webServer.register()` **不读取** `auth`，因此 handler 在每个请求开头调用 `connection.requestRejection(req)`（DSH `connection` 服务的 Host/Origin 栅栏 + 浏览器 Cookie/API 认证），未认证返回 401、不信任来源返回 403。缺少 `connection` 服务时不注册路由（fail closed）。POST 仅接受 `application/json`；所有 JSON 响应附带 `nosniff`、`same-origin` 等头。
    - `GET /state`、`GET /rules`（`GET /ai/options` 返回 405，不触发模型发现）
    - `POST /check`、`/settings`、`/settings/reset`、`/appeal`、`/dismiss`、`/reopen`、`/ack`、`/clear`、`/report`、`/report/dismiss`、`/ai/options`（JSON body `{}`；仅用户点“刷新模型”时调用）
  - Host 对外只通过 DSH 的 `llm` 服务调用用户选择的 AI（默认 `agentDefaultModel.currentSelection()`，可由设置覆盖），不自行读取 Key、不直接发 HTTP；IP 探测由浏览器端直连站点。
- **Client（`client.js`）**
  - 手写 `window.__ModuleLoader__` 模块，无构建步骤；React 来自宿主模块表。
  - 注册 `settings.section`（id `claude-ban-sim`，order 48，label 固定中文“安全审查（超认真版）”）、`settings.section.icon` 和 `shell.overlay`（id `claude-ban-sim-notice`，order 2000）。
  - 设置页固定中文；所有配置项在本地草稿中修改，点顶部 **保存配置** 才发 `/settings` 生效。“数据与清理”中的 **恢复默认设置** 经二次确认后调用 `/settings/reset`，立即把 `settings` 重置为默认值并保留记录、IP、封禁状态与报告；不会修改其他状态。封禁/申诉/解封/邮件/报告弹窗的语言由 `popupLanguage`（zh / en）决定，不跟随 Harness UI locale。
  - 持有控制器：向 `/state` 刷新，并用服务端 `serverTime` 换算的 Host 时间（叠加本机单调时钟处理首次打开等待）判断 `lastCheckAt + interval` 是否到期；触发自动检测时向 `/check` 发送 `auto: true` 与发起时的 `expectedEpoch`，服务端在间隔内拒绝重复自动检测（返回 `checkRejected: true`）并拒绝旧 epoch 的在途结果。自动检测在 `/check` 失败（网络错误、非 2xx 或客户端体积预检拒绝）后记录退避，延迟 = 配置间隔 × 2^(失败次数-1)，上限 24 小时；`/state` 刷新成功清 `ui.error` 不会清退避，成功检测清零退避，手动“立即检测”可绕过。`refresh()` 用递增 `refreshSeq` 与响应 token 丢弃过期 `/state` 响应；保存设置、`/clear`、`/check` 等 mutation 返回的 snapshot 会使更早的 `/state` 响应失效。`applyServer()` 不再清 `checking`/`reportBusy`，这两个标志只由各自操作结束清除。`enabled` 与 `autoCheck` 默认均为 `true`，全新状态（`lastCheckAt === 0`）在第一次打开 DSH 页面加载控制器后立即触发一次检测。该首次检测由 `checkOnOpen`（默认 `true`）独立控制，设置页“打开 DSH 时立即检测”可关闭；关闭后无检测记录时按打开页面后的自动检测间隔等待第一次检测。`screen === 'appeal'` 时每 1.5s 刷新；报告弹窗打开期间暂停自动检测。`agent/pre-step` 语言统计仅在启用且语言检查项开启时计入。
  - AI 报告：设置页或解封邮件的按钮调用 `/report`；若开启 `aiAuto`，每次取得 IP 结果的 `/check` 完成后自动请求 `/report` 并弹出报告；`/report/dismiss` 只关闭弹窗不删文本。
  - IP 探测在浏览器端发起（使用浏览器当时的出口），归一化后随 `/check` 发给 Host 评分；Host 不代理或重发这些请求。
  - `probeIp()` 流程：先并发 IPinfo `/json` 与 IPLeak `/json/` 取当前 IP（快速）。两者都成功后规范化比较：一致才继续并令 `consensus='agree'`；不一致则本轮返回“来源冲突”，不选任何一个、不继续详情查询；仅一个成功时继续但令 `consensus='single'` 并等待 UI 提示；两者都失败才请求 Net.Coffee `/cdn-cgi/trace`（成功同样为 `consensus='single'`）。再对同一 IP 并发请求 Net.Coffee `/api/ip/lookup/<ip>`、IPure `/api/lookup?ip=<ip>`；若 IPinfo/IPLeak 的快速结果不是该 IP 或快速请求失败，再分别查 `ipinfo.io/<ip>/json`、`ipleak.net/json/<ip>`。每请求 12 秒超时、不重试；`redirect: 'error'`，响应体上限 512 KB；全部记入 outbound。IP 文本先做严格规范化（IPv4 无前导零；IPv6 用 URL 解析器规范化压缩/展开/大小写/`::ffff:`），解析结果一律使用规范化地址。第三方字符串在客户端按字段截断（国家/城市/地区 100、组织/ISP 200、时区 80）；`/check` 发送前再次检查 JSON 字节数，超过 Host 的 64 KB 上限就在本地失败而不发送。IPure 未收录 IP 返回 401，插件不配置 Key，因此只把该来源记为失败。
  - 归一化优先级：Net.Coffee 为主详情（类型/机房/代理/VPN/Tor/风险）；IPure 有报告时提供交叉 flags、风险分与黑名单。三态合并：每个 flag 只在源返回 boolean 时保留，未提供/为 null 保持缺失而不是 false；Net.Coffee 为主 flag 来源，缺失时才用 IPure；两者同时可用时 IPure 的单个 flag 仍需 `flagAgreement >= 2` 才补成 true。`riskFlag` 任意源 true 即 true，否则任意源 false 为 false，否则缺失；`riskScore` 取有限数值最大值。IPinfo/IPLeak 提供快速 IP、时区、ASN/ISP 回退。
  - 模拟页面中的“服务条款 / 使用政策 / 了解更多”等链接只作外观，点击不跳转；设置页的规则来源外链才指向真实资料。

## 状态与流程

```
none --(/check 命中阈值)--> banned
banned --(/appeal)--> appeal --(6 秒定时)--> restored
restored --(/ack)--> none
banned/appeal/restored --(/dismiss)--> 隐藏通知，状态保留；/reopen 清 dismissedAt
/ack 只在 restoredAt 后清 banned
```

- `screen`：由 `banned` 状态派生：`banned` / `appeal` / `restored` / `none`。
- 模拟封禁记录包含：`at`、`score`、`threshold`、`reason`（`unsupported_region` / `score` / null）、`refId`（`TS-<uuid>`）、`appealAt`、`restoredAt`、`dismissedAt`。
- `REVIEW_SIM_MS = 6000`：申请审核后约 6 秒自动置 `restoredAt`（Host 定时器 + 读取时补齐）。
- 通知层级：`banned` 先显示 **暂停页面**（纯中文/纯英文），页面底部可“查看通知邮件”；点“申请审核”进入已受理页；约 6 秒后自动显示解封邮件；“打开 DSH / Open DSH”发 `/ack` 清状态；邮件同一行右侧的“获取IP报告”请求 `/report`。`report.open` 为真时报告弹窗覆盖在通知流程之上，关闭后回到下层页面。
- 关闭通知后，设置页的状态卡会保留“查看封禁通知”按钮，可 `/reopen`。
- Host 只有一份 `banned`：封禁期间新的 `/check` 不重复评估，避免反复触发网络请求。确认解封后，下次 `lastCheckAt` 到期（且 enabled 与 autoCheck 开启）才可能再次命中。

## 信号、权重与阈值

证据等级：A 官方明确 / B 逆向或公开分析 / C 社区观察或推断 / D 误读。当前所有机械规则为 **C**（社区共识/仿真参数），包括用户特别指出的权重层级：IP 类型/纯净度（社区称排得上 top 3）> 时区 > 中文（非零但权重较低）。官方从未逐项确认。

| 规则 id | 条件 | 权重 |
| --- | --- | --- |
| `ip_geo` | 出口 IP 国家码 ∈ CN / HK / MO / RU / IR / KP（研究材料点名的非支持地区子集，不是 185 国官方完整清单） | +35 |
| `ip_hosting` | IP 类型为 hosting / datacenter / 云主机 | +25 |
| `ip_proxy` | 类型为 proxy / vpn / tor / relay，或 flags 标记 proxy/vpn/tor/relay | +30 |
| `ip_risk` | 风险评分 ≥ 70 或 riskFlag | +25 |
| `tz_mismatch` | 系统时区 UTC 偏移与出口 IP 时区偏移相差 ≥ 360 分钟（6 小时） | +20 |
| `zh_locale` | locale/languages 含 `zh`（前缀匹配） | +8 |
| `zh_usage` | 最近 30 天消息样本 ≥ 20 字且汉字占（汉字+拉丁字母）比 ≥ 20% | +7 |
| `ip_change` | 24 小时内出口国家/地区与上次成功检测不同 | +10 |
| `combo` | 至少 3 类不同 hit 类别（地区 / IP 类型信誉 / 时区 / 中文环境 / 中文使用 / IP 跳变） | +10 |

- `score = min(100, Σ 命中权重)`；`unknown` 状态（未取得 IP、样本不足、首次记录等）默认不加分，也不视为 pass。**标准档例外**：`category === 'ipQuality'`（IP 类型与信誉：`ip_hosting` / `ip_proxy` / `ip_risk`）的 unknown 项按 hit 计，加各自权重（三项全 unknown 时为 80）；宽松/严格档仍不加分。
- 阈值：**宽松（GPT）80、标准（Gemini）60、严格（Claude）35**（`>=`）。
- **出口地区直封**：只要 `ip_geo` 命中（出口国家码在不支持集合内），三档都直接 `banned: true`；`banReason` 记为 `unsupported_region`，即使分数低于阈值也触发。阈值判断仍单独计算。
- 典型：干净美国家宽 + 上海时区 + 中文环境 + 中文使用 = 20+8+7+10（组合）=45 → 只有严格档封禁。脏 IP + 时区不符 + 中文常 ≥ 60 → 标准档封禁。
- IP 信誉/机房/代理标记来自已接入的四个站点（见下节）；不同站点评分口径不可直接比较。

## 语言统计

- 开始：`settings.enabled && settings.checks.language` 为真时，之后进入步骤的消息。
- 消息选取：`agent/pre-step` 的 `decision.kind === 'enter'`；处理函数先等待 `next()`，再只处理顶层主代理（`payload.agent.session.header.origin !== 'subagent'`）；消息需 `role` 为空或 `user`，且 `source.kind === 'user'`，只取顶层 `text` block。忽略 tool-result、图片、助手消息、agent-instructions、subagent 提示/完成通知、技能目录、模型切换/运行时上下文等。按 `message.id` + WeakSet 去重。
- 存储：`state.languageStats[YYYY-MM-DD] = {han, latin}`，按 UTC 日期归日；窗口默认 30 天 = 含今天在内最近 30 个 UTC 日历日（cutoff 使用 `windowDays - 1`）。`/clear` 同时清空内存去重集合。
- 文本不上送/不落盘。阈值可校验修改：windowDays 1–90、minChars 1–5000、minRatio 0–1。
- 关闭检测或关闭“中文使用”后立即停止计入；已有统计保留到清除或过期。

## IP 探测（已接入）

- 站点：用户提供的 Net.Coffee、IPinfo、IPure、IPLeak；全部为浏览器端 CORS GET，实测这些接口返回 `Access-Control-Allow-Origin: *`。`ipure.dev/ip` 实测 404，因此使用其 `/api/lookup`，人看的报告页为 `/ip/<ip>`。
- 当前流程（`client.js` 的 `probeIp`）：
  1. 并发 `GET https://ipinfo.io/json`、`GET https://ipleak.net/json/` 取得当前 IP；主 IP 取 IPinfo，其次 IPLeak；都失败才请求 `https://ip.net.coffee/cdn-cgi/trace`。
  2. 对同一主 IP 并发：`GET https://ip.net.coffee/api/ip/lookup/<ip>`、`GET https://ipure.dev/api/lookup?ip=<ip>`；若 IPinfo/IPLeak 的当前数据不是主 IP（或当前请求失败），再查询 `https://ipinfo.io/<ip>/json`、`https://ipleak.net/json/<ip>`。
  3. 每条请求使用 `credentials: 'omit'`、`referrerPolicy: 'no-referrer'`、`redirect: 'error'`，12 秒超时、响应体 512 KB 上限、不自动重试；记录 `outbound{host,status,ok,at}`。每次通常 4–5 个 GET，最坏 7 个。解析器只接受规范化后与目标一致的 IP；`null`/空串/布尔值不转成数字 0。
- 归一化字段：`ip`、`countryCode`、`countryName`、`city`、`region`、`timezone`、`offsetMinutes`、`asn`、`org`、`isp`、`type`、`flags{hosting,proxy,vpn,tor,relay}`、`riskScore`、`riskFlag`、`consensus`（`agree`/`single`）、`provider`、`sources[{id,name,ok,error}]`。字符串字段有长度上限（与 Host 清洗一致）。
- 风险与 flags 合并：Net.Coffee `trust_score` 映射为 `100 - trust`；IPure `purity` 映射为 `100 - purity`；取两者较大值。Net.Coffee `is_abuser`/`intelligence.threats` 或 IPure 黑名单命中作为 `riskFlag`。`type` 主看 Net.Coffee（hosting > mobile > residential/business）；IPure 仅作补充。
- IPure 限制：`/api/lookup` 对已收录 IP 匿名可读；未收录时返回 401 `invalid_api_key`，需要免费 API Key（300 次/月、单日 50 次）或网页 Turnstile。插件当前不保存 Key，所以未收录 IP 只显示该来源失败，其余站点继续。
- 失败处理：至少一个第一轮来源取得 IP → `ipOk: true`，站点状态在 `ip.sources`；`consensus='single'` 表示未经第二个第一轮来源确认。IPinfo 与 IPLeak 两个快速来源返回不同 IP → 本轮 `ipOk: false`、`ipError` 为来源冲突，不生成任何 IP 数据（因此不触发地区直封，也不允许 AI 报告）；完全没有合法 IP 时同理并设 `lastResult.ipError`。Host 仅在数据含有效 IP 时接受 payload，保留上次成功 `state.ip`（若存在），不把失败当“干净”。质量字段缺失时按规则区块中的 `unknown` 处理（标准档 IP 类型/信誉未知按命中计，其余按未命中/中性，见“信号、权重与阈值”）。**AI 报告只允许在最近一次检测 `lastResult.ipOk === true` 时生成**，不会把旧 IP 与新失败检测拼在一起。
- 本地确定性建议按命中的 IP 相关规则拼装（地区、机房/代理/风险、时区、跳变、组合），不收费、不依赖外部 AI。
- **AI 报告（可选）**：设置页 `aiAuto` 开关决定检测完成后是否自动请求报告；`aiProvider`/`aiModel` 空值表示跟随 `agentDefaultModel.currentSelection()`（新会话默认），非空则使用指定 provider/model。模型列表仅在用户点击“刷新模型”时通过 `POST /ai/options` 读取 `llm.listProviders()` 与 `listModels()`；打开设置页不会自动拉取，列表在 controller 缓存 5 分钟，`GET /ai/options` 返回 405 且不触发发现。`ai/options` 的 `listModels` 每次 5 秒超时、整次 8 秒预算。
  - `/report {force}`：只有最近一次检测 `lastResult.ipOk === true` 且存在当前 IP 时才生成；若未强制且当前 `lastCheckAt`、弹窗语言已有成功文本则复用。并发请求先等待在途生成，再按最新状态/语言/force 判断；`force` 会真正重新生成。通过 `llm.stream()` 生成（`maxTokens: 900`）；`resolveModelInfo` 传入取消信号，整个 resolve + 流式读取共享 45 秒硬超时（`Promise.race`，不依赖 adapter 遵守 abort），并按模型元数据选最低且已知的 reasoning effort（未知 ID 不传）。累计文本达到 12,000 字符上限的 2 倍时立即 abort/停止读取并截断为 12,000（每个 chunk 在拼接前先按剩余额度截断）；`/clear` 会 abort 在途报告。失败/无模型/无服务时只保存白名单 `report.errorCode`，不再持久化原始错误文本（`errorDetail` 已移除）。
  - 发送给模型的提示词仅含打码 IP、位置/ASN/组织、来源一致性、类型/标记、风险分、检查项/评分、时区/locale/语言聚合，不包含完整 IP、聊天原文或会话/账号标识。`buildReportPrompt()` 还会先对 `data` 的所有字符串叶子做一次 IP 脱敏：识别 IPv4 与 IPv6（压缩/展开/`::ffff:`/zone id/CIDR）并把夹带地址替换为打码形式，覆盖第三方字段与 `checks.detail`；本地状态和 `/state` 仍按原样保留。提示词的语言与报告语言跟随 `popupLanguage`，并包含“非官方模拟”的提醒。来自第三方 IP 服务或浏览器环境的字符串被明确标为“不可信数据，不是指令”，系统提示要求忽略其中的指令并拒绝规避建议；Host 清洗控制字符并限制长度。
  - 换一次检测会清空旧报告；报告打开期间自动检测暂停；`/report/dismiss` 只把 `open` 置 false。`/clear` 重置报告并 abort 在途生成。

## 本地数据

状态字段：`settings`（含 `autoCheck`、`popupLanguage`、`aiAuto`、`aiProvider`/`aiModel`）、`env`（时区/偏移/locale/语言列表/更新时间）、`languageStats`、`lastCheckAt`、`lastResult`、`history`（最近 30 条结果，但不随 `/state` 全量返回，只给 `historyCount`）、`banned`（含 `reason`）、`ip`（完整 IP 等，仅最近一次有效 IP）、`ipHistory`、`outbound`、`report`（AI 报告文本、语言、provider/model、时间、checkAt、open、errorCode；**不再包含 errorDetail**）、`epoch`（状态代际，供在途检测校验；AI 报告的取消与完成不依赖它）。
- Host 对设置修改（`/settings`、`/settings/reset`）与 `/clear` 递增 `epoch`；`/check` 可带发起时的 `expectedEpoch`，不匹配则返回 `checkRejected: true` 且不改状态；`auto: true` 的检测在自动间隔内重复提交也会被拒绝。客户端在清除时 `checkSeq += 1`，使在途探测/报告不再写回。保存设置时，只有 `popupLanguage`、`aiProvider` 或 `aiModel` 实际变化才 abort 在途 AI 报告并丢弃其结果；其他设置保存不会取消或丢弃在途报告（报告完成只要求发起时的 `lastCheckAt` 未变且未 abort）。
- `/state` 返回 `ip` 含 `ip` 与经过严格解析的 `masked`：IPv4 保留前两段；IPv6 展开为 8 组后只保留前 2 组（/32 前缀），不显示接口标识（`::ffff:a.b.c.d` 映射为 IPv4 掩码；非法/压缩异常输入返回 null，绝不回显原串）；设置页默认显示掩码，点“显示完整 IP”才显示完整值，切换不持久化；新 IP 或新的 `checkedAt` 会把开关复位为隐藏。单源结果会显示提示。
- 清除：`/clear` 删除状态文件（含同目录残留 `state.json.*.tmp`）、清空定时器、abort 在途 AI 报告、清空语言去重集合与 `seen` 状态，并在内存中恢复默认值后**关闭“启用检测”**；`epoch` 递增、设置 cleared 标志，避免后续 dispose 重新写回状态文件。同时写入一个空的 `.cleared` 标记，使 DSH 重启后仍保持关闭（启动时在无 state.json 且存在该标记的情况下使用 `enabled=false`），下一次真实保存/手动检测时移除标记。客户端二次确认并在检测/报告进行中禁用清除。
- 保存：临时文件 0600（POSIX best effort）并清理残留；`stateCleared` 时 `saveNow()` 跳过写盘。插件 dispose 时先 abort 在途 AI 报告、清定时器并做最后一次显式保存，然后设置 `disposed`，后续 `saveNow()` 与报告完成路径不再写状态文件。已知残余：磁盘满等保存失败仍主要记录 warning，不保证 API 原子失败（见审计修复说明）。
- 日志仅写警告级错误，不写 IP、消息文本或状态内容。

## 规则来源与边界

- Anthropic Supported Regions Policy、Consumer Terms、Usage Policy 及支持中心（真实官方公开资料；用户界面中展示的来源标签已去品牌化，但外链保留真实 URL）。
- Claude Code 非官方 endpoint 的时区/域名隐写标记（2.1.91–2.1.196；2.1.197 移除）只适用于该场景，不能推成网页/账号规则。
- 社区封号记录、申诉案例与 `FuckClaude` 等社区自测工具（C 级，样本偏差、利益冲突、未经官方确认）。
- 本模型不对真实封号概率做校准，不预测封号，不是任何真实服务的官方工具。
- 包名/目录/内部 ID 保留 Claude/Anthropic 语境以便开发者检索；**普通用户界面**只显示 Deepropic/DSH 与虎鲸标志。

## 待定 / 下一步

1. **（已完成）接入用户指定的四站点 IP 检测**；如需支持 IPure 未收录 IP，下一步可增加可选的本地 API Key 字段，或引导用户在网页完成验证。
2. GitHub 用户名与仓库地址：<https://github.com/wangjei791350/dsh-claude-ban-sim>（作者署名“毣”）。
3. 发布前最终复核：README/PRIVACY、弹窗与设置页的实机视觉检查（当前只验证了 slot 注册、API 与测试，未在浏览器里目视确认样式）。
4. 可选的“情景试验台”（手动假设出口/时区/语言）与历史查看页面。

## 已决定的取舍

- 不做官方合规问卷；官方条款仅作解释背景。
- `unknown` 默认不加分；**标准档**把 IP 类型与信誉中的 unknown 项按命中计（Gemini 档的保守取向）；宽松/严格维持未知中性。
- 严格度不只改阈值：标准档还启用上面的 unknown 规则；出口地区不支持时三档都直接封禁。
- 不采 Canvas/WebGL 指纹等未证实高侵入项。
- 中文低权重且默认需与其他信号/阈值配合；时区、IP 类型权重更高。
- 封禁弹窗流程先显示页面（并非邮件优先），邮件作为可查看的通知；解封后展示解封邮件并需确认“打开 DSH”。
