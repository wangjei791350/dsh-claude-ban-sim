# dsh-claude-ban-sim v0.1.2 发布说明

> 适用于 dsh-claude-ban-sim v0.1.2 的 GitHub Release。

## 概要

- **v0.1.2 安全修复版**：适用于 DSH (`>=0.2.2-rc.1 <0.3.0`) 的本地、非官方安全审查模拟插件。
- 修复了 v0.1.0 中已披露的安全问题，并处理了第三轮外部复核报告中的 M-A/M-B/M-C 与 L-A 至 L-F。
- 测试：`node --test` **50/50 通过**；`node --check index.js`、`node --check client.js` 通过。
- **安全升级**：v0.1.0 存在已知的 High 级问题（插件 API 缺少认证、压缩 IPv6 掩码不完整），使用 v0.1.0 的用户应升级，且不要在非本机回环或共享环境中启用 v0.1.0。

## 主要修复（相对上一版公开实现）

### 安全与边界

- 所有 `/api/claude-ban-sim/*` 路由通过 DSH `connection.requestRejection(req)` 做浏览器 Cookie 与 Host/Origin 准入；未认证返回 401，不可信来源返回 403；不支持 `connection` 时不注册路由（fail closed）。
- IPv6 掩码只保留 `/32` 前缀（前两组）；客户端与 Host 对 IPv4/IPv6 采用一致的严格规范化。
- POST 只接受 `application/json`，JSON 响应带 `nosniff` 与 `same-origin` 等响应头；`/check` 请求体仍限制 64 KB。
- `/clear` 使用 epoch、`stateCleared` 与 `.cleared` 标记处理在途检测/报告与跨重启的“保持关闭”语义；dispose 会中止在途 AI 报告并阻止后续状态写入。
- 外部 HTTP 读取有 512 KB 响应上限、重定向拒绝和取消；AI 流式读取有单 chunk 与总长度上限及 45 秒硬超时。
- AI 提示词使用打码 IP，并在发送前对第三方字符串中的完整 IPv4/IPv6（含压缩/展开、映射、zone id、CIDR）做脱敏；模型列表只在用户主动刷新时请求。
- 报告与状态只记录白名单错误码，不持久化 AI 原始错误文本。

### 正确性与使用体验

- 标准档仍将“IP 类型与信誉”的未知项按命中计；出口 IP 位于不支持地区时三档均直接触发模拟封禁（社区规则解释与残余限制见 `docs/AUDIT-REMEDIATION.md`）。
- 第一轮 IPinfo / IPLeak 结果不一致时记为来源冲突，不选边、不触发地区直封、不生成 AI 报告；只有单一来源时提示“未经交叉确认”。
- 自动检测失败按配置间隔逐次翻倍退避（上限 24 小时）；保存设置、打开设置页、旧 `/state` 响应回写、多标签重复自动检测等竞态已处理。
- 打开设置页不会自动拉取模型列表；列表改为点击“刷新模型”后经 `POST /ai/options` 获取并缓存 5 分钟。
- 来源字符串按字段截断，发送前检查 `/check` 体积并在超限时本地失败（M-A）。
- 缺失的质量字段保持未知，不再被解析为 `false`（M-C）；IP 质量字段、来源一致性、IP 跳变与语言统计的判定均有回归测试。

## 审计状态（请如实对外说明）

- 最后一次**外部复核**针对 v0.1.1 的提交 `3e5afc85fde336898d2b56faf6de5f605c1be51f`：未发现新的 Critical/High，先验 H-1/H-2 仍确认修复；提出 3 项 Medium（M-A、M-B、M-C）与 6 项 Low（L-A 至 L-F）。
- 这 9 项均已在 v0.1.2 的代码中处理，并补充了对应回归测试（总计 50 项）。
- **上述复核后的修复尚未再次经过外部审计。** 因此本版本应描述为“已修复已披露发现并补齐回归测试的发布候选”，而不是“已通过外部复核”。如要对外声称“通过外部复核”，需要针对 v0.1.2 的最终提交再做一轮复核。

## 已知限制 / 未覆盖项

- 未做真实浏览器 E2E（Cookie、Origin、PNA、DNS rebinding、表单 CSRF）；未做真实 DSH WebServer + HostConnection 集成测试。
- 未实等验证 AI 适配器永不返回时 45 秒超时路径；未对真实第三方服务做恶意/超大响应实测。
- 残余 Info/产品项：完整 ISO-3166 国家码表、同一毫秒 `checkAt` 的覆盖窗口、保存失败与损坏状态文件的更完整处理、无 `getReader` 时的回退读取仍先读完整文本、多标签页同时手动检测、`.cleared` 标记写入顺序。
- AI 提示词注入：第三方字段被明确标注为不可信数据且 AI 输出仅作纯文本展示，但该残余风险未完全消除；`/report` 仍有付费调用但没有冷却/限流。
- 完整的残余列表与处理状态见 `docs/AUDIT-REMEDIATION.md`。

## 安装

- 从 GitHub Releases 下载 `dsh-claude-ban-sim-0.1.2.tgz`，或通过 DSH 插件管理器安装本仓库/本地目录。
- 升级后刷新 DSH Web 页面。DSH 最低版本与 `engines` 要求：`>=0.2.2-rc.1 <0.3.0`；Node `>=20`。
- 本地状态保存于 `%USERPROFILE%\.dsh\claude-ban-sim\state.json`（或 `DSH_HOME\claude-ban-sim\state.json`）；清除/卸载说明见 README 与 `docs/PRIVACY.md`。

## 校验

- 测试结果：50/50；`node --check` 通过。
- 发布附件 `dsh-claude-ban-sim-0.1.2.tgz` 的 SHA-256 见 GitHub Release 页面的说明；本文件不内嵌 tarball 哈希，避免循环依赖。
