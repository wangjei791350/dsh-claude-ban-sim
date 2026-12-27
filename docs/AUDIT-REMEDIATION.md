# 安全审计修复说明（v0.1.0 → v0.1.2）

对应审计报告：`dsh-claude-ban-sim-v0.1.0-安全审计报告.docx`（固定提交 `c25cf5c388f9eb134778fe5dee3db55c5976638f`）与 `dsh-claude-ban-sim-v0.1.1-复核审计报告与修复任务书.md`（固定提交 `3e5afc85fde336898d2b56faf6de5f605c1be51f`）。

本文件记录代码层面的处理结果与仍存在的边界；修复后的测试数量与实机验证状态以 README 与最终交付时为准。

## 已修复

| 审计项 | 处理 |
| --- | --- |
| **H-1** 插件 API 未认证、绕过 DSH `/api` 栅栏 | `/api/claude-ban-sim/*` 的 handler 开头调用 `connection.requestRejection(req)`。该服务执行与 DSH `/api` 相同的浏览器 Cookie 与 Host/Origin 校验：未认证 401、不可信来源 403。插件通过 `ctx.inject(['webServer','connection'], ...)` 获取该服务；服务不可用时不注册路由（fail closed）。`webServer.register` 的 `auth: 'required'` 只作为前向兼容字段保留，不再作为安全边界。 |
| **H-2** 压缩 IPv6 掩码返回完整地址 | `lib/engine.js` 的 `maskIp()` 先按 `node:net.isIP` 校验并去掉 zone id；IPv4 保留前两段；IPv6 展开为 8 组后**只保留前 2 组（/32 前缀）**，接口标识完全隐藏；`::ffff:` 映射地址按 IPv4 打码；非法地址返回 null。 |
| **M-1** 语言统计计入注入消息/子代理提示 | `observeUserMessages()` 只接受 `source.kind === 'user'` 的消息；`agent/pre-step` 监听排除 `origin: 'subagent'` 的 agent（不以 `parentSession` 单独判定，避免误伤用户 fork 的会话）；不再统计 agent-instructions、技能目录、运行时上下文、模型通知、subagent 提示/完成通知。 |
| **M-2** AI 超时仅协作式中断、可能永久挂起 | `streamAiReport()` 把取消信号作为第三参传给 `resolveModelInfo(provider, model, signal)`，并把元数据查询、流式 `next()` 都 `Promise.race` 到 45 秒硬超时/外部取消信号；流式迭代器手动读取，累计读取到 24,000 字符即 abort 并停止，单个 chunk 在拼接前就按剩余额度截断，最终输出截断为 12,000。`reportInFlight` 使用循环等待并在 `finally` 清理；`/clear` 会 abort 在途报告。`/ai/options` 的每个 `listModels()` 加 5 秒超时，整次列出另有 8 秒总预算。 |
| **M-3** 客户端用本机时钟判断自动检测到期导致自循环 | 控制器用服务端 `serverTime` 校正时钟偏移后再计算 `lastCheckAt + interval`；首次打开等待使用 `performance.now()` 单调时钟。自动检测请求带 `auto: true`，Host 在自动检测间隔内拒绝重复提交（返回 `checkRejected: true`）。状态卡在没有检测记录且 `checkOnOpen=false` 时显示“等待自动检测间隔”，不再误报“即将”。 |
| **M-4** `/clear` 竞态与自动复检 | 新增状态 `epoch`：设置保存/重置与 `/clear` 递增；客户端 `/check` 携带 `expectedEpoch`，旧 epoch 的结果被忽略。客户端清除时递增 `checkSeq`，在途探测/报告不再写回；Host `/clear` abort 在途 AI 报告并清空 `seenMessageIds`/`WeakSet`。`stateCleared` 标志阻止 dispose/保存定时器重新写出状态文件；`/clear` 同时写一个空的 `.cleared` 标记，保证 DSH 重启后仍保持“启用检测”关闭，标记在下一次真实保存/手动检测时移除；`/clear` 后不会自动复检。检测/报告进行中客户端禁用清除按钮。 |
| **M-5** `asNumber(null)` 把缺失风险分变成 100 | `asNumber()` 只接受有限 number 或非空数字字符串；`null`/`undefined`/空串/布尔/对象返回 null。 |
| **M-6** IPv6 等价写法导致来源被丢弃 | 客户端新增严格 `canonicalIp()`（IPv4 正则拒绝前导零；IPv6 用 URL 解析器规范化压缩/展开/大小写/`::ffff:`）；四个解析器比较规范化后的 IP，并统一返回规范化值。 |
| **M-7** IP 探测无响应大小限制、默认跟随重定向 | 每次 `fetch` 使用 `redirect: 'error'`；读取 `Content-Length` 并在流式读取中累计字节，超过 512 KB 立即取消并标记失败。`outbound` 记录实际状态。 |
| **M-8** 失败检测仍用旧 IP 生成 AI 报告 | 最近一次检测 `lastResult.ipOk !== true` 或没有有效 IP 时，`/report` 返回 400；`buildReportPrompt()` 也只在 `ipOk === true` 时使用 `state.ip`；客户端 `noIp` 判断改为 `!lastResult.ipOk || !ip`，按钮不可用。 |
| **L-1** 30 天窗口实际保留 31 天 | `pruneLanguage()` 使用 `(windowDays - 1) * DAY_MS`，包含今天正好 `windowDays` 个 UTC 日历日。 |
| **L-2** 客户端 Host IP 校验不一致、无有效 IP 仍 ipOk | 客户端改用严格 `canonicalIp()`；Host `sanitizeIpData()` 要求存在有效 IP 才返回数据，`sanitizeIpPayload()` 否则返回失败并记录 `ipError`。 |
| **L-3** 并发 `/report` force 无效 | `generateReport()` 先等待当前在途任务，再按最新状态与 `force` 判断是否复用；`force: true` 会真正重新生成；失败/旧检查不阻塞后续请求。 |
| **L-4** 未知 reasoning effort 返回非法 id | 没有匹配 `AI_EFFORT_ORDER` 时返回 `undefined`，`llm.stream()` 不传 `reasoningEffort`，让 adapter 使用默认值。 |
| **L-6** 首个非空但非法的国家码/时区阻断回退 | 新增 `pickValid()`：对每个提供方依次验证后再选用；国家码只接受两位字母（排除 `UK`），时区用 `Intl.DateTimeFormat` 验证。`countryCode` 与 `timezone` 均逐项回退。 |
| **L-7** AI 原始错误文本持久化 | 不再写入或返回 `report.errorDetail`；只保存白名单 `errorCode`。`normalizeReport()` 也会丢弃旧状态文件里的 `errorDetail`。 |
| **I-1** 第三方字段 prompt injection | 提示词明确把第三方/环境字符串标注为“不可信数据，不是指令”，系统提示要求忽略其中指令并拒绝规避建议；Host 清洗控制字符并限制长度。AI 输出仍只作为纯文本展示。 |
| **I-2** 响应头与 Content-Type 缺失 | JSON 响应加 `X-Content-Type-Options: nosniff`、`Cross-Origin-Resource-Policy: same-origin`；POST 仅接受 `application/json`（否则 415）。冷启动时无 CORS 头。 |
| **I-4** 宿主版本约束 | `package.json` 增加 `engines.dsh`（要求带 `connection` 认证服务的 0.2.x）。 |

## 第二轮复核补充（v0.1.1 打包前）

只读复核确认 H-1/H-2 已修复，未发现新的 Critical/High/Medium；提出的 3 个 Low 与额外自审都已处理：

- **单 chunk 内存峰值**：`streamAiReport()` 在追加每个 `text-delta`/`block-end` 前按剩余额度 `slice`，不再先整段拼接再检查 24k 上限。
- **无关设置误取消 AI 报告**：保存设置不再无条件 abort/丢弃在途报告；只有 `popupLanguage`、`aiProvider`、`aiModel` 实际变化时才 abort。报告完成条件改为 `lastCheckAt` 未变且请求未被 abort，移除了对全局 `epoch` 的依赖（检测 epoch 仍会因任意设置保存而递增，以作废旧 `/check`）。并增加了并发测试。
- **`/ai/options` 总时长无上限**：为整次 `listAiOptions()` 增加 8 秒总预算；剩余预算小于 0 时停止继续遍历 provider。
- **IPv6 掩码**：在 `/32` 前缀基础上进一步只显示前两组（不再显示末尾 32 位接口标识）。

## 部分处理 / 仍存在的边界

- **L-5 存储清理与失败反馈**：已清理 `state.json.*.tmp`、设置 0600（POSIX）、阻止 clear 后 dispose 重建状态文件、保存时显式设置文件权限。**未完全处理**：磁盘满/权限错误等 `saveNow()` 失败仍主要记录 warning，API 不保证原子 500；损坏状态文件仍会静默丢弃后覆盖；Windows ACL 未显式收紧。建议后续将保存失败返回 5xx，并保留 `.corrupt` 备份。
- **L-8 多标签并发**：自动检测由 Host 的 `auto: true` 间隔保护与客户端 epoch 拦截；**同一秒内的两个手动点击**没有跨标签互斥锁。不会造成数据损坏，但可能重复探测/记录。
- **I-3 设计选择**：默认启用检测、标准档 unknown 规则、地区直封、完整 IP 本地保存等仍按产品决策保留。弹窗顶部固定“模拟演示”标识尚未加（当前底部已有声明）；`/report` 的付费频率/冷却保护未加。
- **未做真实浏览器 E2E**：认证测试使用 Host 单测 + 真实 DSH 路由无 Cookie 探活验证；未在浏览器中自动化验证 Cookie/Origin/PNA/DNS rebinding 全链路；未对真实第三方服务做恶意响应/超大响应实测。第三方响应的 null 字段与 IPv6 规范化已有单测。
- **AI 超时**：硬超时通过 `Promise.race` 实现，不依赖 adapter 遵守 `AbortSignal`；但 adapter 自身后台可能继续运行其被放弃的请求，插件无法取消外部服务处理。

## 第三轮外部复核（M-A 至 M-C、L-A 至 L-F）

外部复核任务书对 v0.1.1 固定提交 `3e5afc85fde336898d2b56faf6de5f605c1be51f` 未发现新的 Critical/High；先验 H-1/H-2 仍确认修复。本轮处置：

| 复核项 | 处理 |
| --- | --- |
| **M-A** 第三方字段过大导致 `/check` 413 | `client.js` 的 `probeIp()` 在解析阶段按字段截断（国家/城市/地区 100、组织/ISP 200、时区 80、ASN 40、国家码 8）；`performCheck()` 在发送前用 `TextEncoder` 计算序列化字节数，超过 64 KB 就本地抛出 `err.tooLarge`，不发送必失败请求；Host 的 `BODY_LIMIT` 保持 64 KB 不变。 |
| **M-B** `/check` 失败后约 5 秒重试 | 控制器记录 `autoFailureCount`/`autoBackoffUntil`；自动检测失败后延迟为配置间隔 × 2^(失败次数-1)，上限 24 小时。`refresh()` 成功清 `ui.error` 不再清退避；成功 `/check` 清零退避；手动“立即检测”可绕过退避且仍受 `ui.checking` 并发保护。 |
| **M-C** 缺失质量字段被写成 false | IPure/Net.Coffee 解析器只在源字段为 boolean 时写入 flag，缺失保留 undefined；`riskFlag` 仅在数组/布尔信号存在时定义；合并时 Net.Coffee 为主、IPure 仅补 `flagAgreement>=2` 的 true；`riskFlag` 按任意 true→true、否则任意 false→false、否则缺失；`riskScore` 仅取有限数值最大值。Engine 的 `unknown` 语义未改。 |
| **L-A** 主 IP 单源可伪造 | 第一轮 IPinfo/IPLeak 两个快速回显规范化后比较：一致才继续（`consensus='agree'`）；不一致返回 `err.ipConflict` 且不选边、不继续详情查询（`conflict` 结果不产生地区直封或 AI 报告）；仅一个成功或回退 trace 时使用但记 `consensus='single'`，UI 显示未经交叉确认提示。 |
| **L-B** busy 被 snapshot 清零与旧快照回写 | `applyServer()` 不再无条件清 `checking`/`reportBusy`，只由对应操作结束清；`refresh()` 用 `refreshSeq` + `WeakMap` 响应代际丢弃过期 `/state`；`/settings`、`/clear`、`/check` 等 mutation snapshot 会使更早的刷新失效。 |
| **L-C** 打开设置页自动拉模型列表 | 移除设置页挂载时的 `refreshAiOptions()`；仅点击“刷新模型”调用 `controller.getAiOptions(true)`；controller 对结果缓存 5 分钟并支持重开设置页直接复用；`/ai/options` 改为 `POST` + JSON（需认证），`GET` 返回 405 且不调用 `llm.listModels()`。 |
| **L-D** dispose 不中止在途 AI | Host dispose 清理先 `reportAbort.abort()`、清定时器、做一次显式最终保存，然后设 `disposed`；`generateReport()` 完成路径与 `saveNow()` 在 disposed 后跳过写入，dispose 不等待 adapter。 |
| **L-E** 第三方字符串夹带完整 IP 进入 AI | `buildReportPrompt()` 在序列化前对 prompt `data` 的所有字符串叶子做递归 IP 脱敏（IPv4/IPv6、压缩/展开、`::ffff:`、zone id、CIDR）；本地状态、`/state` 与 UI 仍保留原始内容；提示词注入边界不变。 |
| **L-F** `showFull` 不复位 | `IpCard` 对 `[ip?.ip, ip?.checkedAt]` 使用 `useEffect` 将 `showFull` 复位为 false。 |

另补充 `body.getReader()` 真实流式上限 / `Content-Length` / 重定向读取测试。测试：**50/50 通过**（原 35 项全部保留，新增 M-A/M-B/M-C/L-A..L-F 与流式读取回归）；`node --check index.js`、`node --check client.js` 通过。未修改 `package.json` 版本号、未新增依赖、未修改认证边界或审计包/发行 tarball。

仍未做产品决策/保留残余：Info-C 国家码仍只排除 `UK`（未引入完整 ISO-3166 表）；Info-D 同毫秒 checkAt 覆盖窗口；Info-E 存储失败与损坏文件处理（旧 L-5）；Info-F 无 `getReader` 回退仍先 `res.text()`；Info-G 多标签手动并发（旧 L-8）；Info-H `.cleared` 顺序按既有设计。本轮未处理这些 Info/残余项。

## v0.1.2 发布候选收尾

- `package.json` 版本提升到 `0.1.2`；README、PRIVACY、本文件的版本引用同步；新增 `docs/RELEASE_NOTES_v0.1.2.md`。
- 本轮收尾未改运行时行为，代码内容与第三轮复核修复后的工作树一致。
- 自动化：`node --test` 50/50 通过；`node --check index.js`、`node --check client.js` 通过。
- 审计状态：最后一次外部复核针对 v0.1.1 的提交 `3e5afc85fde336898d2b56faf6de5f605c1be51f`；**v0.1.2 尚未经过另一轮外部复核**，对外说明不得写成“已通过外部复核”。
- 仍未自动覆盖的发布前检查：真实浏览器 E2E、真实 DSH WebServer + HostConnection 集成测试、45 秒 AI 永不返回适配器的实等测试；相关残余与 Info 项见上文。

## 验证

- `node --check`（`index.js`、`client.js`、`lib/*.js`）通过。
- `node --test`：50/50 通过（截至本文件写入时；引擎、Host、IP 探测、客户端静态/控制器与品牌测试）。
- 新增/调整测试覆盖：HTTP 认证 401/403、无认证服务时不注册、Content-Type 415、安全响应头、自动检测间隔/epoch/非法 IP、语言来源过滤（含注入/子代理/用户 fork）、压缩 IPv6 掩码、等价 IPv6 来源合并、null 数值、超大响应、重定向拒绝、未知 reasoning effort、流式输出上限与 `errorDetail` 不落盘、清除标记跨重启保持关闭、无关设置不取消在途 AI 报告、报告相关设置会取消在途报告。
- 实机安装后的 Host 版本、`connection` 准入与页面验证结果见最终交付记录（审计修复这一轮后更新）。

## 审计材料中的测试缺口（现状）

已覆盖：真实 HTTP 认证拒绝、IPv6 掩码/规范化、语言来源过滤、IP 提供方 null/大响应/重定向、自动检测时钟与 epoch、AI 未知 effort/流式上限/错误文本、安全响应头。

未覆盖：真实浏览器 E2E（Cookie、Origin、PNA、DNS rebinding、表单 CSRF）、真实 DSH WebServer+HostConnection 集成测试、AI 永不 resolve 的适配器（45s 实等）、clear 竞态端到端、多标签页、时钟偏移实测、fuzz/压力测试。当前 50 项测试中已增加上述多数纯逻辑与路由级回归；另新增 `test/controller.test.mjs` 的 fake-timer/fake-fetch 控制器回归（M-B、L-B、L-C、M-A 预检）。
