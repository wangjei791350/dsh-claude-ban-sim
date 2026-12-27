/**
 * dsh-claude-ban-sim — Client half (Web UI).
 *
 * Registers:
 *   settings.section       — the control page
 *   settings.section.icon  — its navigation icon
 *   shell.overlay          — the simulated ban / appeal / restore notices
 *
 * Plain JS, no build step. React comes from the browser module table.
 * IP probes (once providers are configured) run here so they follow the
 * browser's egress; the Host only scores the normalized result.
 */

window.__ModuleLoader__.load({
  id: 'dsh-claude-ban-sim',
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect } = React;

    const NS = 'dsh-claude-ban-sim';
    const API = '/api/claude-ban-sim';
    const CHECK_KEYS = ['ipGeo', 'ipQuality', 'timezone', 'locale', 'language', 'ipChange'];
    const INTERVAL_OPTIONS = [5, 15, 30, 60, 120, 360, 720, 1440];
    // Fake legal links inside the simulated pages are decorative; they never navigate.
    const SIM_LINK = {
      href: '#',
      onClick: (event) => event.preventDefault(),
    };
    const DAY_MS = 24 * 60 * 60 * 1000;

    // ── Text ────────────────────────────────────────────────────────────────
    // [zh, en] pairs; both dictionaries are generated from this table so keys
    // can never drift apart.
    const STRINGS = {
      nav: ['安全审查（超认真版）', 'Security Review (Extra Serious)'],
      title: ['安全审查（超认真版）', 'Security Review (Extra Serious)'],
      subtitle: [
        '用社区信号给当前环境做一次模拟自检；不是官方判定。检测与记录在本机进行；IP 检测会访问你选择的站点，AI 报告会把打码后的检查摘要发给你选择的 AI 服务。',
        'A local, unofficial self-check based on community signals. IP checks contact the sites you enable; AI reports send a masked summary to the AI model you choose.',
      ],
      unofficial: ['虚构演示', 'Fictional demo'],
      loading: ['读取中…', 'Loading…'],
      errorTitle: ['请求失败', 'Request failed'],
      retry: ['重试', 'Retry'],
      cancel: ['取消', 'Cancel'],
      confirm: ['确认', 'Confirm'],

      'status.title': ['当前状态', 'Status'],
      'status.healthy': ['正常 / 未触发模拟封禁', 'Healthy / no simulated ban'],
      'status.unchecked': ['尚未检测', 'Not checked yet'],
      'status.banned': ['已模拟封禁', 'Simulated ban active'],
      'status.appeal': ['审核申请已提交', 'Review requested'],
      'status.restored': ['已恢复访问（待确认）', 'Access restored (pending acknowledgement)'],
      'status.restoredPast': ['上次检测曾触发模拟封禁（已解封）', 'Last check hit a simulated ban (now cleared)'],
      'status.lastCheck': ['上次检测', 'Last check'],
      'status.never': ['从未检测', 'Never'],
      'status.next': ['下次自动检测', 'Next auto check'],
      'status.imminent': ['即将', 'soon'],
      'status.waitForInterval': ['等待自动检测间隔', 'Waiting for the automatic-check interval'],
      'status.autoOff': ['自动检测已关闭；手动“立即检测”仍可用。', 'Auto detection is off; manual “Check now” is still available.'],
      'status.autoCheckOff': ['自动检测开关已关闭；手动“立即检测”仍可用。', 'Automatic checks are off; manual “Check now” is still available.'],
      'status.regionBan': ['出口 IP 位于不支持地区：按地区规则直接触发模拟封禁（与分数无关）。', 'The exit IP is in an unsupported region: the region rule directly triggered a simulated ban regardless of score.'],
      'status.score': ['仿真风险分', 'Simulated risk score'],
      'status.threshold': ['封禁阈值', 'Ban threshold'],
      'status.checkNow': ['立即检测', 'Check now'],
      'status.checking': ['检测中…', 'Checking…'],
      'status.viewNotice': ['查看封禁通知', 'Show ban notice'],
      'status.noticeDismissed': ['通知已关闭，可从设置页重新打开。', 'Notice dismissed; you can reopen it from Settings.'],
      'status.hits': ['命中信号', 'Hit signals'],
      'status.noHits': ['没有命中的信号。', 'No signals hit.'],
      'status.noResult': ['还没有检测结果。', 'No check result yet.'],
      'status.allChecks': ['全部检查项', 'All checks'],
      'status.ipUnavailable': ['本次检测没有取得 IP 数据。', 'No IP data was available for this check.'],

      'lang.title': ['弹窗语言', 'Popup language'],
      'lang.sub': ['只控制封禁通知、申诉、解封邮件和 IP 报告弹窗的语言；本设置页始终显示中文。', 'Controls only the notice, appeal, unban email and IP report popups; this settings page always stays in Chinese.'],
      'lang.label': ['弹窗语言', 'Popup language'],
      'lang.zh': ['中文（纯中文版）', 'Chinese (Chinese-only)'],
      'lang.en': ['English（纯英文版）', 'English (English-only)'],

      'det.title': ['检测设置', 'Detection'],
      'det.sub': ['自动检测只在 DSH 页面打开时运行时；关闭检测不删除历史数据。', 'Auto detection runs while the DSH page is open; turning it off does not delete history.'],
      'det.enabled': ['启用检测', 'Enable detection'],
      'det.enabledHint': ['总开关。关闭后不自动检测，也不统计你发出的消息；手动“立即检测”仍会运行一次。', 'Master switch. When off, no auto checks run and outgoing messages are not counted; “Check now” still runs once.'],
      'det.autoCheck': ['自动检测', 'Automatic checks'],
      'det.autoCheckHint': ['按间隔自动检测。关闭后仍可手动“立即检测”。', 'Run checks on the interval. When off, “Check now” still works manually.'],
      'det.checkOnOpen': ['打开 DSH 时立即检测', 'Check immediately when DSH opens'],
      'det.checkOnOpenHint': ['首次打开且没有检测记录时，立即检测一次；关闭后等待自动检测间隔。需要先开启“自动检测”。', 'When a page first opens with no check history, check once immediately; when off, wait for the interval. Requires “Automatic checks”.'],
      'det.interval': ['自动检测间隔', 'Auto-check interval'],
      'det.strictness': ['严格程度', 'Strictness'],
      'det.strictnessLoose': ['宽松（GPT）', 'Loose (GPT)'],
      'det.strictnessStandard': ['标准（Gemini）', 'Standard (Gemini)'],
      'det.strictnessStrict': ['严格（Claude）', 'Strict (Claude)'],
      'det.strictnessHint': ['严格度只改变封禁阈值，不改变证据等级。标准档会把“IP 类型与信誉”中的未知项按命中计；出口地区不支持时，三档无论分数都直接封禁。', 'Strictness only changes the ban threshold, not evidence levels. Standard counts unknown IP type/reputation checks as hits; an unsupported exit region bans directly in every tier regardless of score.'],
      'det.checksTitle': ['检测项目', 'Checks'],
      'det.checksHint': ['按需关闭项目；关闭后该项不参与评分。', 'Turn items off to exclude them from scoring.'],
      'det.languageHint': ['语言统计：从启用检测起，只统计你发出的消息；保留最近 30 天的按日字数，不保存原文。', 'Language stats: from the moment detection is enabled, only your outgoing messages are counted; daily counts for the last 30 days are kept, never the text.'],
      'unit.min': ['分钟', 'min'],
      'unit.hour': ['小时', 'h'],

      'chk.ipGeo.label': ['出口 IP 地区', 'Exit IP region'],
      'chk.ipGeo.hint': ['出口在 CN / HK / MO 等不支持地区（+35）', 'Exit in an unsupported region such as CN/HK/MO (+35)'],
      'chk.ipQuality.label': ['IP 类型与信誉', 'IP type and reputation'],
      'chk.ipQuality.hint': ['机房 / 代理 / 高风险（最高 +30）', 'Datacenter / proxy / high risk (up to +30)'],
      'chk.timezone.label': ['时区与出口一致性', 'Timezone consistency'],
      'chk.timezone.hint': ['系统时区与出口 IP 时区相差 ≥6 小时（+20）', 'System vs exit-IP timezone differ by ≥6h (+20)'],
      'chk.locale.label': ['中文语言环境', 'Chinese locale'],
      'chk.locale.hint': ['locale / languages 包含中文（+8）', 'locale / languages includes Chinese (+8)'],
      'chk.language.label': ['中文使用', 'Chinese usage'],
      'chk.language.hint': ['对话消息里汉字占比 ≥20%（+7）', 'Han characters ≥20% of outgoing message text (+7)'],
      'chk.ipChange.label': ['IP 地区跳变', 'Exit region change'],
      'chk.ipChange.hint': ['24 小时内出口国家/地区发生变化（+10）', 'Exit country changes within 24h (+10)'],

      'res.hit': ['命中', 'Hit'],
      'res.pass': ['通过', 'Pass'],
      'res.unknown': ['未知', 'Unknown'],
      'res.skipped': ['关闭', 'Off'],

      'ip.title': ['IP 体检与优化建议', 'IP check and suggestions'],
      'ip.sub': ['IP 探测在浏览器里发起；检测结果只回传到本机插件。', 'IP probes run in the browser; results are only sent to this local plugin.'],
      'ip.empty': ['还没有 IP 数据', 'No IP data yet'],
      'ip.emptyHint': ['点“立即检测”获取出口 IP 及其类型。', 'Use “Check now” to fetch the exit IP and its type.'],
      'ip.showFull': ['显示完整 IP', 'Show full IP'],
      'ip.hideFull': ['隐藏完整 IP', 'Hide full IP'],
      'ip.ip': ['出口 IP', 'Exit IP'],
      'ip.location': ['位置', 'Location'],
      'ip.type': ['类型', 'Type'],
      'ip.asn': ['ASN / 组织', 'ASN / org'],
      'ip.provider': ['来源', 'Provider'],
      'ip.updated': ['更新时间', 'Updated'],
      'ip.risk': ['风险评分', 'Risk score'],
      'ip.flags': ['标记', 'Flags'],
      'ip.maskedTag': ['默认打码显示', 'Masked by default'],
      'ip.singleSource': ['仅有一个第一轮 IP 来源成功；该结果未经交叉确认。', 'Only one first-stage IP source succeeded; this result was not cross-confirmed.'],
      'ip.btn': ['立即检测并更新 IP', 'Check now and refresh IP'],
      'ip.suggestTitle': ['优化建议', 'Suggestions'],
      'ip.suggestNone': ['未发现已收录的风险信号。', 'No configured signals hit.'],
      'ip.noIpError': ['本次没有取得 IP 数据', 'No IP data available from this check'],
      'ip.flagHosting': ['机房', 'Datacenter'],
      'ip.flagProxy': ['代理', 'Proxy'],
      'ip.flagVpn': ['VPN', 'VPN'],
      'ip.flagTor': ['Tor', 'Tor'],
      'ip.flagRelay': ['中继', 'Relay'],
      'ip.flagNone': ['无', 'None'],
      'ip.flagged': ['已标记为高风险', 'flagged high risk'],
      'ip.notFlagged': ['未标记高风险', 'not flagged'],
      'ip.sources': ['站点状态', 'Source status'],
      'ip.sourceOk': ['已返回', 'OK'],
      'ip.sourceFail': ['未返回', 'Failed'],
      'ip.providerTrace': ['Net.Coffee（仅出口 IP）', 'Net.Coffee (exit IP only)'],
      'ip.err.ipure': ['IPure 未收录此 IP，或首次检测需要 API Key / 网页验证', 'IPure has no report for this IP, or needs an API key / web verification for a first check'],
      'ip.err.rate': ['站点限流或免费额度已用完', 'Site rate limit or free quota reached'],
      'ip.err.bad': ['站点返回了无法解析的数据', 'Site returned an invalid response'],
      'err.ipDetect': ['未能从四个站点取得当前出口 IP；请检查网络后重试。', 'Could not get the current exit IP from the four sources. Check your network and retry.'],
      'err.ipConflict': ['出口 IP 来源不一致，无法确认结果；请稍后重试。', 'Exit-IP sources disagree, so the result is uncertain; try again later.'],
      'err.tooLarge': ['检测数据过大，未发送；请稍后重试。', 'The check payload is too large and was not sent; try again later.'],

      'sugg.geo': ['出口 IP 位于不支持地区：{country}。可切换到受支持地区的出口后再复测。', 'Exit IP is in an unsupported region: {country}. Switch to a supported-region exit and check again.'],
      'sugg.hosting': ['出口被识别为机房 / 云主机；社区信号权重较高，可优先更换为更干净的原生住宅出口。', 'Exit is classified as datacenter/cloud hosting. Community tools weigh this heavily; consider a cleaner residential exit.'],
      'sugg.proxy': ['出口被识别为代理 / VPN / 共享中转；可更换专用出口并避免多人共用节点。', 'Exit is classified as proxy/VPN/shared relay. Consider a dedicated exit and avoid shared nodes.'],
      'sugg.risk': ['IP 信誉评分偏高（或已被标记）；建议先在检测站点复核风险项，再更换 IP。', 'The IP reputation score is high (or flagged). Review the risk details with your provider, then consider changing the IP.'],
      'sugg.tz': ['系统时区是 {tz}，出口 IP 时区是 {ipTz}；把系统时区调整为与出口一致可减少这一信号。', 'System timezone is {tz} while the exit-IP timezone is {ipTz}. Align them to reduce this signal.'],
      'sugg.locale': ['界面 / 浏览器的语言偏好包含中文；这是低权重社区信号，不是官方规则。', 'The locale/language preference includes Chinese. This is a low-weight community signal, not an official rule.'],
      'sugg.usage': ['最近 {days} 天内你发出的消息中汉字占比为 {ratio}%；可自行决定是否调整使用语言。', 'Among your outgoing messages in the last {days} days, Han characters make up {ratio}%. Adjusting your language use is optional.'],
      'sugg.change': ['24 小时内出口地区发生变化；稳定使用同一出口有助于降低这一信号。', 'The exit region changed within 24 hours. A stable exit helps reduce this signal.'],
      'sugg.combo': ['多个类别的信号同时出现，会得到组合加成；优先处理 IP 类型、地区与时区是最有效的。', 'Several signal categories hit together, triggering the combo bonus. Fixing IP type, region and timezone has the most effect.'],
      'sugg.noIp': ['本次没有 IP 数据，无法给出 IP 相关建议。', 'No IP data was available, so no IP-specific advice can be given.'],

      'data.title': ['数据与清理', 'Data and cleanup'],
      'data.sub': ['所有状态保存在本机；可单独恢复默认设置，或清除全部本地数据。', 'All state stays on this machine. Restore default settings, or clear all local data.'],
      'data.path': ['本地数据文件', 'Local data file'],
      'data.retention': ['保留策略', 'Retention'],
      'data.retentionValue': ['最近 30 条检测结果；语言只保存最近 30 天的按日字数（当前 {days} 天）。', 'Last 30 check results; language keeps daily counts for 30 days (currently {days} days).'],
      'data.history': ['历史记录', 'History'],
      'data.historyValue': ['已保存 {count} 条（上限 30）', '{count} stored (limit 30)'],
      'data.langStats': ['语言统计', 'Language stats'],
      'data.langValue': ['已统计 {total} 字（汉字 {han} / 拉丁字母 {latin}），占比 {ratio}%', '{total} chars counted (Han {han} / Latin {latin}), share {ratio}%'],
      'data.clear': ['清除全部本地数据', 'Clear all local data'],
      'data.clearDisabled': ['检测进行中，完成后再清除', 'Wait for the running check before clearing'],
      'data.clearConfirm': ['再次点击确认清除', 'Click again to confirm'],
      'data.clearConfirmText': ['将删除状态文件、历史、语言统计、IP、AI 报告与当前封禁状态，恢复其他默认设置并关闭“启用检测”；不会自动重新检测。此操作不可撤销。', 'This deletes the state file, history, language counts, IP data, AI reports and the current ban state, restores other defaults and disables detection. It will not automatically re-check. This cannot be undone.'],
      'data.confirmClear': ['确认清除', 'Clear everything'],
      'data.clearing': ['清除中…', 'Clearing…'],
      'data.cleared': ['本地数据已清除。', 'Local data cleared.'],
      'data.reset': ['恢复默认设置', 'Restore default settings'],
      'data.resetHint': ['只恢复设置项（启用检测、自动检测、首次打开检测、间隔、严格度、弹窗语言、检测项目、AI 评估等），不删除检测记录、IP、封禁状态或 AI 报告；恢复后立即生效。', 'Only resets settings (detection, automatic and first-open checks, interval, strictness, popup language, check items, AI assessment, etc.). Check history, IP data, ban state and AI reports are kept; applies immediately.'],
      'data.resetConfirmText': ['将设置恢复为默认值：启用检测、自动检测和“打开 DSH 时立即检测”开启，标准档，中文弹窗，每 60 分钟；AI 自动评估关闭并清除自定义 AI 模型。检测记录和本地数据会保留。', 'Settings return to defaults: detection, automatic checks and “Check immediately when DSH opens” on; Standard tier; Chinese popup; every 60 minutes; automatic AI assessment off with custom AI model cleared. Check history and local data are kept.'],
      'data.confirmReset': ['确认恢复默认', 'Restore defaults'],
      'data.resetting': ['恢复中…', 'Restoring…'],
      'data.resetDone': ['设置已恢复默认。', 'Default settings restored.'],
      'data.fullIpHint': ['完整 IP 只在点击“显示完整 IP”后显示；日志中不写原始 IP。', 'The full IP is only shown after clicking “Show full IP”; raw IPs are never written to logs.'],

      'ev.title': ['评分规则与证据', 'Scoring rules and evidence'],
      'ev.sub': ['所有权重都是仿真参数，不是真实厂商的评分。证据等级：A 官方 / B 逆向或公开分析 / C 社区观察或推断 / D 误读。', 'Every weight is a simulation parameter, not a real provider\x27s score. Evidence: A official / B reverse-engineering or public analysis / C community observation or inference / D myth.'],
      'ev.version': ['规则版本', 'Rule version'],
      'ev.thresholds': ['封禁阈值', 'Ban thresholds'],
      'ev.thresholdLoose': ['宽松（GPT）', 'Loose (GPT)'],
      'ev.thresholdStandard': ['标准（Gemini）', 'Standard (Gemini)'],
      'ev.thresholdStrict': ['严格（Claude）', 'Strict (Claude)'],
      'ev.rules': ['规则列表', 'Rule list'],
      'ev.labelWeight': ['权重', 'Weight'],
      'ev.labelEvidence': ['证据', 'Evidence'],
      'ev.labelSource': ['来源', 'Source'],
      'ev.disclaimer': ['免责声明：本插件是本地模拟器；Deepropic 与 DSH 是为演示而虚构的名称，与任何真实公司或服务无关。命中的是“社区信号 + 自拟权重”的仿真结果，不代表任何真实厂商的判定，也不能预测真实封号。', 'Disclaimer: This is a local simulator. Deepropic and DSH are fictional names used for this demo, not any real company or service. Hits are a simulation built from community signals and self-defined weights; they do not represent any real provider\x27s decision and cannot predict a real ban.'],

      'overlay.demo': ['Deepropic / DSH 为虚构名称 · 仅供自测', 'Deepropic / DSH are fictional names · self-testing only'],
      'overlay.dismiss': ['关闭通知', 'Dismiss notice'],

      'ban.logout': ['退出登录', 'Log out'],
      'ban.logoutHint': ['关闭当前模拟通知', 'Dismiss this simulated notice'],
      'ban.hold': ['您的账户已暂停', 'Your account is on hold'],
      'ban.holdBody': ['由于检测到异常活动，我们已于 {when} 暂停您的账户。您的对话和数据是安全的。', 'We put your account on hold on {when} because of unusual activity. Your chats and data are safe.'],
      'ban.holdError': ['如果您认为此次冻结有误，可以申请账户审核。', 'If you think this hold is an error, you can request an account review.'],
      'ban.next': ['接下来会发生什么：', 'What happens next:'],
      'ban.step1.title': ['申请审核', 'Request a review'],
      'ban.step1.body': ['请向我们详细说明发生了什么。', 'Tell us more about what happened.'],
      'ban.step2.title': ['我们将审核您的账户', "We'll review your account"],
      'ban.step2.body': ['团队成员将一并审核您的请求和账户活动。', 'A team member will review your request and account activity together.'],
      'ban.step3.title': ['我们会通过邮件告知您结果', "We'll email you the outcome"],
      'ban.step3.body': ['审核大约需要 10 天。', 'Reviews take about 10 days.'],
      'ban.termsPre': ['请查看我们的', 'See our '],
      'ban.terms': ['服务条款', 'Terms of Service'],
      'ban.termsMid': ['和', ' and '],
      'ban.usage': ['使用政策', 'Usage Policy'],
      'ban.termsPost': ['，了解 DSH 可用于哪些用途。', ' for what DSH can be used for.'],
      'ban.learnMore': ['了解更多', 'Learn more'],
      'ban.requestReview': ['申请审核', 'Request a review'],
      'ban.viewEmail': ['查看通知邮件', 'View notification email'],
      'ban.reference': ['参考编号', 'Reference ID'],

      'banMail.subject': ['您的 DSH 访问权限已被暂停', 'Your access to DSH is on hold'],
      'banMail.from': ['Deepropic <no-reply@mail.deepropic.com>', 'Deepropic <no-reply@mail.deepropic.com>'],
      'banMail.to': ['收件人：您', 'To: You'],
      'banMail.hello': ['您好，', 'Hello,'],
      'banMail.bodyPre': ['针对您账户相关可疑信号的内部调查显示，您违反了我们的 ', 'An internal investigation of suspicious signals associated with your account indicates a violation of our '],
      'banMail.usage': ['使用政策', 'Usage Policy'],
      'banMail.bodyPost': ['。因此，我们已暂停您对 DSH 的访问权限。', '. As a result, we have put your access to DSH on hold.'],
      'banMail.after': ['您暂时无法使用 DSH，但仍可登录账户进行以下操作：', "You can't use DSH, but you can still log in to your account to:"],
      'banMail.bullet': ['申请复核此决定', 'Request a review of this decision'],
      'banMail.button': ['登录并申请审核', 'Log in to request a review'],
      'banMail.more': ['了解有关申诉流程的更多信息。', 'Learn more about the appeals process.'],
      'banMail.regards': ['此致', 'Regards'],
      'banMail.team': ['Deepropic 信任与安全团队', "Deepropic's Safeguards Team"],

      'appeal.title': ['我们已收到您的请求', 'We got your request'],
      'appeal.body': ['账户审核完成后，我们会通过邮件通知您。在此期间，您暂时无法使用 DSH，但可以稍后返回此页面查看状态。', "We'll email you after we review your account. Until then, you won't be able to use DSH, but you can come back to this page to check the status."],
      'appeal.step1.title': ['已收到请求', 'Request received'],
      'appeal.step1.body': ['提交于 {when}', 'Submitted on {when}'],
      'appeal.step2.title': ['我们将审核您的账户', "We'll review your account"],
      'appeal.step2.body': ['您的请求正在排队等待审核。', "You're next in line for review."],
      'appeal.step3.title': ['我们将通过邮件告知结果', "We'll email you the outcome"],
      'appeal.step3.body': ['预计于 {when}', 'Estimated by {when}'],

      'unban.subject': ['您可再次使用 DSH', 'You can use DSH again'],
      'unban.hello': ['您好，', 'Hello,'],
      'unban.body': [
        '本周早些时候，您的账户因违反我们的服务条款或可接受使用政策而被自动化系统禁用。经进一步调查，我们认为这是一个错误，您的账户已恢复。对于由此造成的不便，我们深表歉意，并感谢您的耐心等待。\n\n如有任何疑问，请通过 usersafety@deepropic.com 联系我们。',
        "We reviewed your account and believe we made a mistake. We've restored your access to DSH, and we apologize for the disruption.\n\nIf your paid plan on the web was cancelled during the hold, you'll need to subscribe again to use it. Plans through Google Play may come back when you open the DSH app on your Android device and sign in, so try that before you subscribe again. Plans through Apple may come back on their own.",
      ],
      'unban.open': ['打开 DSH', 'Open DSH'],
      'unban.regardsLine': ['', 'Regards'],
      'unban.regards': ['Deepropic 信任与安全团队', "Deepropic's Safeguards Team"],

      'disclaimer': [
        '本检测基于社区观察信号，不是官方审核：在这里通过，官方不一定通过；在这里未通过，官方大概率也通不过。',
        'This check uses community-observed signals and is not an official review: passing here does not mean passing officially, and failing here likely means failing official checks.',
      ],
      'cfg.save': ['保存配置', 'Save settings'],
      'cfg.saving': ['保存中…', 'Saving…'],
      'cfg.dirty': ['有未保存的修改', 'Unsaved changes'],
      'cfg.saved': ['所有修改已保存', 'All changes saved'],
      'cfg.pendingHint': ['修改只有在保存后才会生效；未保存前，检测仍使用当前已生效配置。', 'Changes take effect only after saving; checks keep using the active settings until then.'],
      'ai.title': ['AI 评估', 'AI review'],
      'ai.sub': ['可选：让你自己的 AI 解读当前的 IP 检查结果与建议，并以弹窗显示；不是官方结论。', 'Optional: let your own AI interpret the current IP check and suggestions in a popup; not an official finding.'],
      'ai.auto': ['自动 AI 评估', 'Auto AI review'],
      'ai.autoHint': ['开启后，每次取得 IP 结果都会自动生成并弹出 AI 报告（可能产生模型调用费用）；关闭后仍可手动生成。', 'When on, each check with IP data automatically generates and opens an AI report (model usage may cost money); when off, you can still generate one manually.'],
      'ai.model': ['AI 模型', 'AI model'],
      'ai.defaultOption': ['跟随新会话默认（{model}）', 'Follow new-session default ({model})'],
      'ai.defaultUnavailable': ['跟随新会话默认（未检测到）', 'Follow new-session default (not detected)'],
      'ai.overrideTag': ['当前配置：{model}', 'Current setting: {model}'],
      'ai.modelLoading': ['正在读取模型列表…', 'Loading model list…'],
      'ai.modelUnavailable': ['AI 服务当前不可用或未配置；你仍可保存设置，但生成报告会失败。', 'AI service is unavailable or not configured; settings can still be saved, but report generation will fail.'],
      'ai.refresh': ['刷新模型', 'Refresh models'],
      'ai.noModels': ['没有可选的模型；将使用新会话默认模型。', 'No selectable models; the new-session default will be used.'],
      'ai.modelNotLoaded': ['模型列表尚未加载；点击“刷新模型”后才会查询（可能向你的 AI 服务商请求模型列表）。', 'The model list is not loaded yet; click “Refresh models” to query it (this may request model listings from your AI provider).'],
      'ai.generate': ['立即生成 AI 报告', 'Generate AI report now'],
      'ai.generating': ['生成中…', 'Generating…'],
      'ai.generateHint': ['手动生成会把打码后的 IP 检查摘要发给你选择的 AI 服务；可能产生费用。', 'Manual generation sends the masked IP-check summary to your chosen AI service; model usage may cost money.'],
      'ai.privacy': ['只发送打码 IP、类型/信誉、评分和检查项摘要；不会发送聊天原文。', 'Only the masked IP, type/reputation, scores and check summaries are sent; raw chat text is never sent.'],
      'ai.noData': ['还没有可用的 IP 结果；先运行一次检测。', 'No IP result yet; run a check first.'],
      'report.get': ['获取IP报告', 'Get IP report'],
      'report.close': ['关闭报告', 'Close report'],
      'report.title': ['IP 检查报告', 'IP check report'],
      'report.kicker': ['本地模拟 · AI 辅助解读', 'Local simulation · AI-assisted review'],
      'report.sub': ['基于最近一次 IP 检测结果生成；IP 已打码，非官方结论。', 'Generated from the latest IP check; IP is masked and this is not an official finding.'],
      'report.aiTitle': ['AI 评估', 'AI assessment'],
      'report.localTitle': ['本地优化建议', 'Local suggestions'],
      'report.noIp': ['本次检测没有取得 IP 数据。', 'This check did not obtain IP data.'],
      'report.noAi': ['暂无 AI 文本。', 'No AI text available.'],
      'report.checkAt': ['检测时间', 'Checked at'],
      'report.score': ['风险分 / 阈值', 'Score / threshold'],
      'report.verdict': ['模拟结论', 'Simulated verdict'],
      'report.verdictBan': ['触发模拟封禁', 'Simulated ban triggered'],
      'report.verdictRegion': ['出口地区不支持，直接触发模拟封禁', 'Unsupported exit region directly triggered a simulated ban'],
      'report.verdictOk': ['未触发模拟封禁', 'No simulated ban'],
      'report.model': ['AI 模型', 'AI model'],
      'report.err.llm_unavailable': ['AI 服务当前不可用。', 'The AI service is currently unavailable.'],
      'report.err.no_model': ['未找到可用的 AI 模型。', 'No AI model is available.'],
      'report.err.timeout': ['AI 响应超时。', 'The AI request timed out.'],
      'report.err.aborted': ['AI 请求已取消。', 'The AI request was cancelled.'],
      'report.err.empty': ['AI 没有返回文本。', 'The AI returned no text.'],
      'report.err.ai_error': ['AI 调用失败，未取得评估。', 'The AI call failed, so no assessment was produced.'],
      'err.network': ['网络请求失败', 'Network request failed'],
      'err.timeout': ['请求超时', 'Request timed out'],
      'err.noProvider': ['尚未配置 IP 检测站点', 'No IP check provider is configured yet'],
      'err.generic': ['操作失败', 'Operation failed'],
      'err.save': ['设置保存失败', 'Failed to save settings'],
      'err.clear': ['清除失败', 'Failed to clear data'],
      'err.report': ['生成 AI 报告失败', 'Failed to generate the AI report'],
      'err.aiOptions': ['读取 AI 模型列表失败', 'Failed to load AI models'],
    };

    const ZH = {};
    const EN = {};
    for (const key of Object.keys(STRINGS)) {
      ZH[key] = STRINGS[key][0];
      EN[key] = STRINGS[key][1];
    }

    function fill(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) =>
        values && values[key] !== undefined ? String(values[key]) : match,
      );
    }

    // The settings page is always Chinese; popup surfaces use the saved
    // popupLanguage setting instead of the Harness UI locale.
    const configT = (key) => (ZH[key] !== undefined ? ZH[key] : EN[key] !== undefined ? EN[key] : key);
    function translationFor(lang) {
      const primary = lang === 'en' ? EN : ZH;
      const fallback = lang === 'en' ? ZH : EN;
      return (key) => (primary[key] !== undefined ? primary[key] : fallback[key] !== undefined ? fallback[key] : key);
    }

    function cloneSettings(settings) {
      const src = settings && typeof settings === 'object' ? settings : {};
      return {
        enabled: src.enabled === true,
        autoCheck: src.autoCheck !== false,
        checkOnOpen: src.checkOnOpen !== false,
        intervalMinutes: Number.isFinite(src.intervalMinutes) ? src.intervalMinutes : 60,
        strictness: src.strictness === 'loose' || src.strictness === 'strict' ? src.strictness : 'standard',
        popupLanguage: src.popupLanguage === 'en' ? 'en' : 'zh',
        checks: src.checks && typeof src.checks === 'object' ? { ...src.checks } : {},
        language: src.language && typeof src.language === 'object' ? { ...src.language } : { windowDays: 30, minChars: 20, minRatio: 0.2 },
        aiAuto: src.aiAuto === true,
        aiProvider: typeof src.aiProvider === 'string' ? src.aiProvider : '',
        aiModel: typeof src.aiModel === 'string' ? src.aiModel : '',
      };
    }

    function settingsPatchFrom(settings) {
      const cfg = cloneSettings(settings);
      return {
        enabled: cfg.enabled,
        autoCheck: cfg.autoCheck,
        checkOnOpen: cfg.checkOnOpen,
        intervalMinutes: cfg.intervalMinutes,
        strictness: cfg.strictness,
        popupLanguage: cfg.popupLanguage,
        checks: { ...cfg.checks },
        language: { ...cfg.language },
        aiAuto: cfg.aiAuto,
        aiProvider: cfg.aiProvider,
        aiModel: cfg.aiModel,
      };
    }

    function langOf(snapshot) {
      const active = snapshot && typeof snapshot === 'object' ? snapshot.active : null;
      return typeof active === 'string' && active.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function intervalLabel(minutes, t) {
      return minutes < 60
        ? `${minutes} ${t('unit.min')}`
        : `${minutes / 60} ${t('unit.hour')}`;
    }

    function formatDateTime(ms, lang) {
      const d = new Date(ms);
      if (!Number.isFinite(d.getTime())) return '—';
      try {
        if (lang === 'zh') {
          const parts = new Intl.DateTimeFormat('zh-CN', {
            year: 'numeric', month: 'numeric', day: 'numeric',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
          }).formatToParts(d);
          const get = (type) => parts.find((part) => part.type === type)?.value || '';
          return `${get('year')}年${get('month')}月${get('day')}日 ${get('hour')}:${get('minute')}`;
        }
        return new Intl.DateTimeFormat('en-US', {
          month: 'short', day: 'numeric', year: 'numeric',
          hour: 'numeric', minute: '2-digit',
        }).format(d);
      } catch {
        return d.toLocaleString();
      }
    }

    function formatEmailDate(ms, lang) {
      const d = new Date(ms);
      if (!Number.isFinite(d.getTime())) return '—';
      const pad = (n) => String(n).padStart(2, '0');
      const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      if (lang === 'zh') return date;
      try {
        const week = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(d);
        return `${week} ${date}`;
      } catch {
        return date;
      }
    }

    function formatSubmitted(ms, lang) {
      const d = new Date(ms);
      if (!Number.isFinite(d.getTime())) return '—';
      try {
        if (lang === 'zh') {
          const parts = new Intl.DateTimeFormat('zh-CN', {
            month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
          }).formatToParts(d);
          const get = (type) => parts.find((part) => part.type === type)?.value || '';
          return `${get('month')}月${get('day')}日 ${get('hour')}:${get('minute')}`;
        }
        return new Intl.DateTimeFormat('en-US', {
          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
        }).format(d);
      } catch {
        return d.toLocaleString();
      }
    }

    function formatEstimated(ms, lang) {
      const d = new Date(ms);
      if (!Number.isFinite(d.getTime())) return '—';
      try {
        if (lang === 'zh') {
          return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(d);
        }
        return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).format(d);
      } catch {
        return d.toLocaleString();
      }
    }

    const IP_TYPE_ZH = {
      residential: '住宅 IP', mobile: '移动网络', business: '商业网络',
      hosting: '机房 / 云主机', datacenter: '机房 / 云主机', proxy: '代理',
      vpn: 'VPN', tor: 'Tor', relay: '中继', unknown: '未知',
    };
    const IP_TYPE_EN = {
      residential: 'residential', mobile: 'mobile', business: 'business',
      hosting: 'hosting / datacenter', datacenter: 'hosting / datacenter', proxy: 'proxy',
      vpn: 'VPN', tor: 'Tor', relay: 'relay', unknown: 'unknown',
    };

    function ipTypeLabel(type, lang) {
      const key = typeof type === 'string' ? type.toLowerCase() : 'unknown';
      const map = lang === 'zh' ? IP_TYPE_ZH : IP_TYPE_EN;
      return map[key] || map.unknown;
    }

    // ── Styles ──────────────────────────────────────────────────────────────
    const CSS = `
.cbs-root{display:flex;flex-direction:column;gap:14px;padding:4px 0 24px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.cbs-head{display:flex;flex-direction:column;gap:6px}
.cbs-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cbs-title{margin:0;font-size:20px;font-weight:700;letter-spacing:-.3px}
.cbs-tag{font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;color:var(--dsw-alias-state-warn-primary);
  border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}
.cbs-subtitle{margin:0;font-size:12px;line-height:1.65;color:var(--dsw-alias-label-secondary);max-width:88ch}
.cbs-card{display:flex;flex-direction:column;gap:12px;padding:16px 18px;border-radius:14px;
  border:1px solid var(--dsw-alias-border-l1);
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 62%,transparent)}
.cbs-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.cbs-card-headtext{display:flex;flex-direction:column;gap:4px;min-width:0}
.cbs-card-title{margin:0;font-size:14px;font-weight:680;letter-spacing:-.1px}
.cbs-card-sub{margin:0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);max-width:82ch}
.cbs-card-right{flex:0 0 auto}
.cbs-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cbs-between{justify-content:space-between}
.cbs-grow{flex:1;min-width:0}
.cbs-col{display:flex;flex-direction:column;gap:4px;min-width:0}
.cbs-label{font-size:12.5px;font-weight:640;color:var(--dsw-alias-label-primary)}
.cbs-hint{font-size:11.5px;line-height:1.6;color:color-mix(in srgb,var(--dsw-alias-label-secondary) 78%,transparent)}
.cbs-prewrap{white-space:pre-line}
.cbs-divider{height:1px;background:var(--dsw-alias-border-l1);margin:2px 0}
.cbs-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}
.cbs-grid-2{grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.cbs-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.cbs-field-label{font-size:12px;font-weight:620;color:var(--dsw-alias-label-primary)}
.cbs-select{height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;padding:0 8px;cursor:pointer}
.cbs-select:focus-visible{outline:none;border-color:var(--dsw-alias-brand-primary)}
.cbs-switch{width:34px;height:20px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-layer-2);position:relative;cursor:pointer;padding:0;flex:0 0 auto}
.cbs-switch.on{background:var(--dsw-alias-brand-primary);border-color:transparent}
.cbs-switch:disabled{opacity:.5;cursor:not-allowed}
.cbs-switch-dot{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;
  background:var(--dsw-alias-bg-base);transition:left .15s ease;display:block}
.cbs-switch.on .cbs-switch-dot{left:16px}
.cbs-btn{height:30px;padding:0 14px;border-radius:8px;font-size:12px;font-weight:620;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 82%,transparent);
  color:var(--dsw-alias-label-primary)}
.cbs-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.cbs-btn.primary{border-color:transparent;color:#fff;background:var(--dsw-alias-brand-primary)}
.cbs-btn.primary:hover:not(:disabled){filter:brightness(.94)}
.cbs-btn.danger{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);
  color:var(--dsw-alias-state-error-primary);
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.cbs-btn:disabled{opacity:.5;cursor:not-allowed}
.cbs-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cbs-toggle-row{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
.cbs-checklist{display:flex;flex-direction:column;gap:10px}
.cbs-checkrow{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.cbs-checkmain{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.cbs-checkname{font-size:12.5px;font-weight:620}
.cbs-checkdetail{font-size:11.5px;line-height:1.55;color:color-mix(in srgb,var(--dsw-alias-label-secondary) 80%,transparent)}
.cbs-allchecks{display:flex;flex-direction:column;gap:10px;padding-top:10px}
.cbs-allcheck{display:flex;align-items:flex-start;gap:10px}
.cbs-allcheck.is-hit .cbs-checkname{color:var(--dsw-alias-state-error-primary)}
.cbs-checkstatus{font-size:10.5px;font-weight:650;padding:1px 7px;border-radius:999px;flex:0 0 auto;
  background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.cbs-allcheck.is-hit .cbs-checkstatus{color:var(--dsw-alias-state-error-primary);
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.cbs-weight{font-size:11px;font-weight:650;color:var(--dsw-alias-label-secondary);flex:0 0 auto}
.cbs-evidence{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;
  font-size:10.5px;font-weight:800;letter-spacing:0;flex:0 0 auto;border:1px solid transparent}
.cbs-ev-a{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.cbs-ev-b{color:#3b7ec9;background:rgba(59,126,201,.12)}
.cbs-ev-c{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 13%,transparent)}
.cbs-ev-d{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.cbs-state{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:650;
  padding:3px 9px 3px 8px;border-radius:999px;white-space:nowrap}
.cbs-state i{display:block;width:6px;height:6px;border-radius:50%;background:currentColor}
.cbs-state-danger{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.cbs-state-warn{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}
.cbs-state-ok{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.cbs-state-idle{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.cbs-scorewrap{display:flex;flex-direction:column;gap:7px}
.cbs-scoreline{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.cbs-scorenum{font-size:26px;font-weight:760;letter-spacing:-.5px;line-height:1;color:var(--dsw-alias-label-primary)}
.cbs-scoremeta{display:flex;flex-direction:column;gap:2px;min-width:0}
.cbs-scorelabel{font-size:12px;font-weight:620}
.cbs-scorebar{height:7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.cbs-scorebar>span{display:block;height:100%;border-radius:999px;background:var(--dsw-alias-state-warn-primary)}
.cbs-scorebar.danger>span{background:var(--dsw-alias-state-error-primary)}
.cbs-scorebar.ok>span{background:var(--dsw-alias-state-success-primary)}
.cbs-metarow{display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap}
.cbs-hitlist{display:flex;flex-direction:column;gap:10px}
.cbs-hitrow{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border-radius:10px;
  border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 18%,var(--dsw-alias-border-l1));
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,transparent)}
.cbs-hitrow .cbs-checkname{color:var(--dsw-alias-label-primary)}
.cbs-details{font-size:12px}
.cbs-details>summary{cursor:pointer;font-weight:620;color:var(--dsw-alias-label-secondary);padding:2px 0}
.cbs-rules{display:flex;flex-direction:column;gap:12px;padding-top:8px}
.cbs-rule{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:10px;
  border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 50%,transparent)}
.cbs-rule-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cbs-rule-name{font-size:12px;font-weight:640;flex:1;min-width:0}
.cbs-rule-weight{font-size:11px;font-weight:650;color:var(--dsw-alias-label-secondary)}
.cbs-rule-desc{margin:0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.cbs-rule-source{font-size:11px;line-height:1.5;word-break:break-word}
.cbs-rule-source a{color:var(--dsw-alias-brand-primary);text-decoration:none}
.cbs-rule-source a:hover{text-decoration:underline}
.cbs-ip{display:flex;flex-direction:column;gap:12px}
.cbs-sources{display:flex;flex-direction:column;gap:3px}
.cbs-source{display:flex;flex-wrap:wrap;align-items:baseline;gap:5px;line-height:1.4}
.cbs-source-name{font-size:11.5px;font-weight:650;color:var(--dsw-alias-label-primary)}
.cbs-source-state{font-size:10.5px;font-weight:600}
.cbs-source-state.is-ok{color:var(--dsw-alias-state-success-primary)}
.cbs-source-state.is-fail{color:var(--dsw-alias-state-error-primary)}
.cbs-source-err{font-size:10.5px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.cbs-ip-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cbs-kv{display:flex;flex-direction:column;gap:2px;min-width:0}
.cbs-k{font-size:10.5px;font-weight:600;letter-spacing:.02em;color:color-mix(in srgb,var(--dsw-alias-label-secondary) 75%,transparent)}
.cbs-v{font-size:12px;overflow-wrap:anywhere}
.cbs-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.cbs-suggestions{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px}
.cbs-suggestions li{font-size:12px;line-height:1.55}
.cbs-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;
  background:var(--dsw-alias-bg-layer-2);padding:2px 5px;border-radius:4px;overflow-wrap:anywhere}
.cbs-error{padding:10px 12px;border-radius:10px;font-size:12px;line-height:1.55;word-break:break-word;
  border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);
  color:var(--dsw-alias-state-error-primary)}
.cbs-disclaimer{padding:11px 13px;border-radius:11px;font-size:12.5px;line-height:1.65;font-weight:560;
  color:var(--dsw-alias-label-primary);
  border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 38%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 11%,transparent)}
.cbs-savebar{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:10px 12px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 94%,transparent);backdrop-filter:blur(8px)}
.cbs-savebar .cbs-btn.primary{min-width:96px}
.cbs-ai-refresh{display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap}
.cbs-footnote{margin:0;font-size:11px;line-height:1.65;color:color-mix(in srgb,var(--dsw-alias-label-secondary) 72%,transparent)}
.cbs-icon{display:block}

/* Simulated DSH notice (fixed colors on purpose: it reproduces a white page). */
.cbs-ov-backdrop{position:fixed;inset:0;z-index:2147483000;background:#f4f0e8;color:#1f1f1f;overflow:auto;
  pointer-events:auto;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif}
.cbs-ov-wrap{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;
  gap:18px;padding:46px 18px 88px;box-sizing:border-box}
.cbs-ov-card{width:100%;max-width:700px;background:#fff;border-radius:20px;padding:38px 52px 40px;box-sizing:border-box;
  box-shadow:0 2px 6px rgba(46,38,27,.05),0 22px 64px rgba(46,38,27,.14)}
.cbs-ov-card.cbs-mail{max-width:840px;padding:26px 26px 36px}
.cbs-ov-card.cbs-appeal{max-width:720px;padding:40px 50px 46px}
.cbs-ov-card.cbs-unban{max-width:680px;padding:40px 50px 44px}
.cbs-ov-card.cbs-report{max-width:820px;padding:34px 44px 38px}
.cbs-report .cbs-ov-head{margin-bottom:12px;align-items:flex-start}
.cbs-report-kicker{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#8b8377;text-align:right}
.cbs-report-h1{font-size:32px;margin:8px 0 8px}
.cbs-report-sub{margin-bottom:20px;color:#5e5a53;font-size:14px}
.cbs-report-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0 0 20px}
.cbs-report-summary-item{display:flex;flex-direction:column;gap:4px;padding:12px 14px;border:1px solid #e6e1d9;border-radius:12px;background:#faf8f4}
.cbs-report-summary-k{font-size:11px;font-weight:650;letter-spacing:.03em;color:#8b8377}
.cbs-report-summary-v{font-size:13.5px;font-weight:600;line-height:1.45;color:#2b2b2b}
.cbs-report-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 22px;padding:16px 18px;
  border:1px solid #ece7df;border-radius:12px;background:#fff;margin-bottom:18px}
.cbs-report-kv{min-width:0}
.cbs-report-k{font-size:11px;font-weight:650;color:#8b8377;margin-bottom:2px}
.cbs-report-v{font-size:13.5px;line-height:1.5;color:#2b2b2b;overflow-wrap:anywhere}
.cbs-report-error{padding:10px 14px;border-radius:10px;border:1px solid #e3b4ac;background:#fff6f4;color:#a13f31;
  font-size:13px;line-height:1.55;margin-bottom:16px}
.cbs-report-section{margin-top:20px;padding-top:18px;border-top:1px solid #ece7df}
.cbs-report-h2{margin:0 0 10px;font-family:Georgia,"Times New Roman",serif;font-size:20px;font-weight:600;color:#1f1f1f}
.cbs-report-ai{white-space:pre-wrap;font-size:14px;line-height:1.72;color:#2b2b2b;background:#faf8f4;
  border:1px solid #ece7df;border-radius:12px;padding:14px 16px;overflow-wrap:anywhere}
.cbs-report-model{margin-top:8px;font-size:11.5px;color:#8b8377}
.cbs-report-list{margin:0;padding-left:20px;font-size:14px;line-height:1.7;color:#2b2b2b}
.cbs-report-list li{margin:0 0 6px}
.cbs-report-muted{margin:0;font-size:13px;line-height:1.6;color:#6f675c}
.cbs-report-note{margin:22px 0 0;padding-top:14px;border-top:1px solid #ece7df;font-size:12px;line-height:1.6;color:#6f675c}
.cbs-ov-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:38px}
.cbs-ov-logo{display:inline-flex;align-items:center;gap:8px;text-decoration:none;color:inherit}
.cbs-ov-mark{display:block;flex:0 0 auto}
.cbs-ov-word{font-family:Georgia,"Times New Roman",serif;font-weight:700;font-size:29px;letter-spacing:-.02em;line-height:1}
.cbs-ov-logout{height:34px;padding:0 18px;border-radius:999px;border:1px solid #d7d2c8;background:#fff;color:#444;
  font-size:13px;font-weight:600;cursor:pointer}
.cbs-ov-logout:hover{background:#f7f4ee}
.cbs-ov-logout:disabled{opacity:.55;cursor:not-allowed}
.cbs-ov-lock{display:block;width:46px;height:54px;margin-bottom:24px}
.cbs-ov-h1{margin:0 0 20px;font-family:Georgia,"Times New Roman",serif;font-size:36px;font-weight:600;
  line-height:1.15;letter-spacing:-.02em;color:#1d1d1d}
.cbs-ov-p{margin:0 0 19px;font-size:16px;line-height:1.68;color:#2b2b2b}
.cbs-ov-label{font-weight:500}
.cbs-ov-link,.cbs-ov-textbtn,.cbs-mail-link{color:#2f5f86;text-decoration:underline;cursor:pointer;background:none;border:0;padding:0;font:inherit}
.cbs-ov-textbtn{font-size:13px}
.cbs-ov-steps{display:flex;flex-direction:column;gap:18px;margin:16px 0 22px;padding:20px 22px;
  border:1px solid #e6e1d9;border-radius:14px;background:#fff}
.cbs-ov-step{display:flex;gap:14px;align-items:flex-start}
.cbs-ov-stepnum{display:flex;align-items:center;justify-content:center;flex:0 0 auto;width:27px;height:27px;border-radius:50%;
  background:#f2eee8;color:#5e5a53;font-size:12.5px;font-weight:700;margin-top:1px}
.cbs-ov-steptitle{margin:0 0 3px;font-size:15px;font-weight:650;color:#222}
.cbs-ov-stepbody{margin:0;font-size:13.5px;line-height:1.52;color:#6b665e}
.cbs-ov-action{display:flex;justify-content:flex-start;margin:24px 0 0}
.cbs-ov-action-duo{gap:12px;flex-wrap:wrap}
.cbs-ov-action-duo .cbs-ov-btn{flex:1 1 180px}
.cbs-ov-learn{text-align:center;margin:-6px 0 0}
.cbs-ov-learn .cbs-ov-link{font-size:14px}
.cbs-ov-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 26px;border:0;border-radius:10px;
  background:#171717;color:#fff;font-size:14.5px;font-weight:650;cursor:pointer}
.cbs-ov-btn:hover{background:#000}
.cbs-ov-btn:disabled{opacity:.55;cursor:not-allowed}
.cbs-ov-ref{margin-top:28px;text-align:center;font-size:13px;color:#6d675f}
.cbs-ov-more{margin-top:16px;text-align:center}
.cbs-ov-foot{max-width:780px;text-align:center;font-size:12px;line-height:1.6;color:#8b8377}
.cbs-ov-footbtn{background:none;border:0;padding:0;color:#6f675c;font:inherit;text-decoration:underline;cursor:pointer}
.cbs-ov-error{max-width:700px;width:100%;box-sizing:border-box;padding:10px 14px;border-radius:10px;background:#fff;
  border:1px solid #e3b4ac;color:#a13f31;font-size:13px;line-height:1.5}
.cbs-mail-top{padding:2px 6px 14px;border-bottom:1px solid #ece7df}
.cbs-mail-subject{margin:0 0 14px;font-size:18px;font-weight:650;color:#1f1f1f;line-height:1.4}
.cbs-mail-sender{display:flex;align-items:center;gap:12px;min-width:0}
.cbs-mail-avatar{display:flex;align-items:center;justify-content:center;flex:0 0 auto;width:38px;height:38px;border-radius:50%;
  background:#95b1d2;color:#1b2a42;font-size:14px;font-weight:700}
.cbs-mail-meta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.cbs-mail-from{font-size:13px;font-weight:600;color:#2d2d2d;overflow-wrap:anywhere}
.cbs-mail-to{font-size:12px;color:#777}
.cbs-mail-time{font-size:12px;color:#777;white-space:nowrap}
.cbs-mail-body{padding:10px 26px 8px}
.cbs-mail-logo{display:flex;justify-content:center;margin:28px 0 38px}
.cbs-mail-body p{margin:0 0 18px;font-size:15.5px;line-height:1.7;color:#2b2b2b}
.cbs-mail-body ul{margin:0 0 18px;padding-left:22px}
.cbs-mail-body li{font-size:15.5px;line-height:1.65;color:#2b2b2b}
.cbs-mail-action{display:flex;justify-content:flex-start;margin:22px 0 22px}
.cbs-mail-body p:last-child{margin-bottom:0}
.cbs-regards{margin-top:28px}
.cbs-ov-pre{white-space:pre-line}
@media (max-width:640px){
  .cbs-ov-wrap{padding:16px 10px 46px}
  .cbs-ov-card{padding:24px 22px 28px;border-radius:16px}
  .cbs-ov-card.cbs-mail,.cbs-ov-card.cbs-appeal,.cbs-ov-card.cbs-unban,.cbs-ov-card.cbs-report{padding:20px 18px 26px}
  .cbs-report-h1{font-size:27px}
  .cbs-report-summary{grid-template-columns:1fr}
  .cbs-report-grid{grid-template-columns:1fr}
  .cbs-ov-head{margin-bottom:26px}
  .cbs-ov-h1{font-size:28px}
  .cbs-ov-p{font-size:15px}
  .cbs-ov-lock{width:40px;height:48px;margin-bottom:20px}
  .cbs-mail-body{padding:6px 6px 8px}
  .cbs-mail-logo{margin:22px 0 28px}
  .cbs-mail-subject{font-size:16px}
  .cbs-mail-sender{flex-wrap:wrap}
  .cbs-mail-time{margin-left:50px}
  .cbs-ov-btn{width:100%}
  .cbs-ov-action{justify-content:stretch}
  .cbs-mail-action{justify-content:stretch}
}
`;

    // ── API + controller ────────────────────────────────────────────────────
    function collectEnv() {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
        return {
          timezone: tz,
          offsetMinutes: -new Date().getTimezoneOffset(),
          locale: (typeof navigator !== 'undefined' && navigator.language) || null,
          languages: typeof navigator !== 'undefined' && Array.isArray(navigator.languages)
            ? Array.from(navigator.languages)
            : [],
        };
      } catch {
        return { timezone: null, offsetMinutes: null, locale: null, languages: [] };
      }
    }

    /**
     * Exit-IP probes. Runs in the browser so the result reflects this browser's
     * exit. The user selected four sources; each request is audited in outbound.
     * Only the source origin sees that request's normal HTTP metadata. IPure
     * may require its own API key for an uncached IP; other sources still work.
     */
    async function probeIp(t) {
      const outbound = [];
      const TIMEOUT_MS = 12000;
      const MAX_RESPONSE_BYTES = 512 * 1024;
      const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
      const canonicalIp = (value) => {
        if (typeof value !== 'string') return null;
        const text = value.trim();
        if (!text) return null;
        if (IPV4_RE.test(text)) return text;
        if (!text.includes(':')) return null;
        const bare = text.replace(/%.*$/, '');
        if (bare.length > 64) return null;
        try {
          const parsed = new URL(`http://[${bare}]/`);
          if (!parsed.hostname.startsWith('[') || !parsed.hostname.endsWith(']')) return null;
          const canonical = parsed.hostname.slice(1, -1).toLowerCase();
          return canonical.includes(':') ? canonical : null;
        } catch {
          return null;
        }
      };
      const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
      const STRING_LIMITS = Object.freeze({
        countryCode: 8,
        countryName: 100,
        region: 100,
        city: 100,
        asn: 40,
        org: 200,
        isp: 200,
        timezone: 80,
      });
      // Third-party strings are untrusted input. Bound them here so a malicious
      // provider response cannot make /check exceed the Host's 64 KB body limit.
      const asString = (value, max = 200) => {
        if (typeof value !== 'string') return null;
        const text = value.trim();
        if (!text) return null;
        return max > 0 ? text.slice(0, max) : text;
      };
      const optionalBoolean = (value) => (typeof value === 'boolean' ? value : undefined);
      const mergeRiskFlag = (...values) => {
        const flags = values.filter((value) => typeof value === 'boolean');
        if (!flags.length) return undefined;
        if (flags.some((value) => value === true)) return true;
        return false;
      };
      const asNumber = (value) => {
        if (typeof value === 'number') return Number.isFinite(value) ? value : null;
        if (typeof value === 'string') {
          const text = value.trim();
          if (!text) return null;
          const number = Number(text);
          return Number.isFinite(number) ? number : null;
        }
        return null;
      };
      const tooLarge = () => Object.assign(new Error('response too large'), { code: 'too_large' });
      const readLimitedText = async (res) => {
        const declared = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : null;
        if (declared && Number(declared) > MAX_RESPONSE_BYTES) throw tooLarge();
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let bytes = 0;
          let text = '';
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              bytes += value.byteLength;
              if (bytes > MAX_RESPONSE_BYTES) {
                try {
                  await reader.cancel();
                } catch {
                  /* ignore cancellation failure */
                }
                throw tooLarge();
              }
              text += decoder.decode(value, { stream: true });
            }
            return text + decoder.decode();
          } finally {
            try {
              reader.releaseLock();
            } catch {
              /* ignore */
            }
          }
        }
        const text = await res.text();
        const size = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length;
        if (size > MAX_RESPONSE_BYTES) throw tooLarge();
        return text;
      };

      const request = async (url, asText) => {
        const target = new URL(url);
        const entry = { host: target.host, status: null, ok: false, at: Date.now() };
        outbound.push(entry);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
          const res = await fetch(target.toString(), {
            method: 'GET',
            signal: controller.signal,
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
          });
          entry.status = res.status;
          entry.ok = res.ok;
          entry.at = Date.now();
          const text = await readLimitedText(res);
          let data = null;
          if (!asText) {
            try {
              data = JSON.parse(text);
            } catch {
              data = null;
            }
          }
          return { ok: res.ok, status: res.status, data, text };
        } catch (error) {
          entry.ok = false;
          entry.at = Date.now();
          return {
            ok: false,
            status: entry.status,
            data: null,
            text: '',
            error: error && error.code === 'too_large'
              ? 'too_large'
              : error && error.name === 'AbortError'
                ? 'timeout'
                : 'network',
          };
        } finally {
          clearTimeout(timer);
        }
      };

      const parseTrace = (text) => {
        const ipMatch = /(?:^|\n)ip=([^\s]+)/.exec(text || '');
        const locMatch = /(?:^|\n)loc=([A-Za-z]{2})(?:\s|$)/.exec(text || '');
        const ip = ipMatch ? canonicalIp(ipMatch[1]) : null;
        return {
          ip,
          loc: locMatch ? locMatch[1].toUpperCase() : null,
        };
      };

      const parseIpinfo = (raw, expectedIp) => {
        if (!isObject(raw) || raw.error || typeof raw.ip !== 'string' || canonicalIp(raw.ip) !== expectedIp) return null;
        const orgRaw = asString(raw.org, STRING_LIMITS.org);
        const asnMatch = orgRaw ? /^AS(\d+)/i.exec(orgRaw) : null;
        const org = orgRaw ? orgRaw.replace(/^AS\d+\s+/i, '').slice(0, STRING_LIMITS.org) : null;
        return {
          ip: expectedIp,
          countryCode: asString(raw.country, STRING_LIMITS.countryCode),
          countryName: null,
          region: asString(raw.region, STRING_LIMITS.region),
          city: asString(raw.city, STRING_LIMITS.city),
          asn: asnMatch ? asnMatch[1].slice(0, STRING_LIMITS.asn) : null,
          org,
          isp: null,
          timezone: asString(raw.timezone, STRING_LIMITS.timezone),
        };
      };

      const parseIpleak = (raw, expectedIp) => {
        if (!isObject(raw) || typeof raw.ip !== 'string' || canonicalIp(raw.ip) !== expectedIp) return null;
        const asn = asNumber(raw.as_number);
        const org = asString(raw.isp_name, STRING_LIMITS.org);
        return {
          ip: expectedIp,
          countryCode: asString(raw.country_code, STRING_LIMITS.countryCode),
          countryName: asString(raw.country_name, STRING_LIMITS.countryName),
          region: asString(raw.region_name, STRING_LIMITS.region),
          city: asString(raw.city_name, STRING_LIMITS.city),
          asn: asn === null ? null : String(asn).slice(0, STRING_LIMITS.asn),
          org,
          isp: asString(raw.isp_name, STRING_LIMITS.isp),
          timezone: asString(raw.time_zone, STRING_LIMITS.timezone),
        };
      };

      const parseIpure = (raw, expectedIp) => {
        if (!isObject(raw) || raw.error || typeof raw.ip !== 'string' || canonicalIp(raw.ip) !== expectedIp) return null;
        const geo = isObject(raw.geo) ? raw.geo : {};
        const asn = isObject(raw.asn) ? raw.asn : {};
        const flagsRaw = isObject(raw.flags) ? raw.flags : {};
        const risk = isObject(raw.risk) ? raw.risk : {};
        const agreement = isObject(raw.flagAgreement) ? raw.flagAgreement : {};
        const flags = {};
        for (const [key, sourceKey] of [
          ['hosting', 'isHosting'],
          ['proxy', 'isProxy'],
          ['vpn', 'isVpn'],
          ['tor', 'isTor'],
          ['relay', 'isRelay'],
        ]) {
          if (typeof flagsRaw[sourceKey] === 'boolean') flags[key] = flagsRaw[sourceKey];
        }
        const mobile = optionalBoolean(flagsRaw.isMobile);
        const purity = asNumber(risk.purity);
        const riskPoints = asNumber(risk.riskPoints);
        const blocked = Array.isArray(raw.blocklists)
          ? raw.blocklists.some((item) => isObject(item) && item.listed === true)
          : undefined;
        const asnNumber = asNumber(asn.asn);
        return {
          ip: expectedIp,
          countryCode: asString(geo.country, STRING_LIMITS.countryCode),
          countryName: asString(geo.countryName, STRING_LIMITS.countryName),
          region: asString(geo.region, STRING_LIMITS.region),
          city: asString(geo.city, STRING_LIMITS.city),
          asn: asnNumber === null ? null : String(asnNumber).slice(0, STRING_LIMITS.asn),
          org: asString(asn.name, STRING_LIMITS.org),
          isp: asString(asn.org, STRING_LIMITS.isp),
          timezone: asString(geo.timezone, STRING_LIMITS.timezone),
          agreement,
          flags,
          mobile,
          riskScore:
            purity !== null
              ? Math.max(0, Math.min(100, 100 - purity))
              : riskPoints !== null
                ? Math.max(0, Math.min(100, riskPoints))
                : null,
          riskFlag: blocked,
        };
      };

      const parseNetcoffee = (raw, expectedIp) => {
        if (!isObject(raw) || typeof raw.ip !== 'string' || canonicalIp(raw.ip) !== expectedIp) return null;
        const companyType = asString(raw.company_type, 40);
        const datacenterField = optionalBoolean(raw.is_datacenter);
        const hosting = datacenterField === true || companyType === 'hosting'
          ? true
          : datacenterField === false
            ? false
            : undefined;
        const mobile = optionalBoolean(raw.is_mobile);
        const isResidential = optionalBoolean(raw.isResidential);
        const trust = asNumber(raw.trust_score);
        const intelligence = isObject(raw.intelligence) ? raw.intelligence : {};
        const threats = Array.isArray(intelligence.threats) ? intelligence.threats : null;
        const riskSignals = [];
        if (typeof raw.is_abuser === 'boolean') riskSignals.push(raw.is_abuser);
        if (threats) riskSignals.push(threats.length > 0);
        const riskFlag = riskSignals.length ? riskSignals.some(Boolean) : undefined;
        const type = hosting === true
          ? 'hosting'
          : mobile === true
            ? 'mobile'
            : isResidential === true
              ? 'residential'
              : companyType === 'business'
                ? 'business'
                : 'unknown';
        const flags = {};
        if (typeof hosting === 'boolean') flags.hosting = hosting;
        for (const [key, sourceKey] of [['proxy', 'is_proxy'], ['vpn', 'is_vpn'], ['tor', 'is_tor']]) {
          if (typeof raw[sourceKey] === 'boolean') flags[key] = raw[sourceKey];
        }
        const asnNumber = asNumber(raw.asn);
        return {
          ip: expectedIp,
          countryCode: asString(raw.countryCode, STRING_LIMITS.countryCode),
          countryName: asString(raw.country, STRING_LIMITS.countryName),
          region: asString(raw.region, STRING_LIMITS.region),
          city: asString(raw.city, STRING_LIMITS.city),
          asn: asnNumber === null ? null : String(asnNumber).slice(0, STRING_LIMITS.asn),
          org: asString(raw.asOrganization, STRING_LIMITS.org),
          isp: asString(raw.isp, STRING_LIMITS.isp),
          timezone: null,
          type,
          mobile,
          flags,
          riskScore: trust !== null ? Math.max(0, Math.min(100, 100 - trust)) : null,
          riskFlag,
        };
      };

      const providerError = (res, id) => {
        if (res && res.error === 'too_large') return t('ip.err.bad');
        if (res && res.ok && isObject(res.data) && res.data.error && id === 'ipure') return t('ip.err.ipure');
        if (!res || !res.ok) {
          if (res && res.status === null) {
            return res.error === 'timeout' ? t('err.timeout') : t('err.network');
          }
          if (id === 'ipure' && res && (res.status === 401 || res.status === 403)) return t('ip.err.ipure');
          if (res && res.status === 429) return t('ip.err.rate');
          return res && res.status ? `HTTP ${res.status}` : t('err.network');
        }
        return t('ip.err.bad');
      };

      // Phase 1: learn this browser's exit IP quickly. IPinfo and IPLeak are
      // fast; Net.Coffee's raw trace is only a fallback when both fail (its
      // lookup endpoint is always used below for rich detail).
      const [ipinfoNowRes, ipleakNowRes] = await Promise.all([
        request('https://ipinfo.io/json', false),
        request('https://ipleak.net/json/', false),
      ]);
      const ipinfoNowIp =
        ipinfoNowRes.ok && isObject(ipinfoNowRes.data) ? canonicalIp(ipinfoNowRes.data.ip) : null;
      const ipleakNowIp =
        ipleakNowRes.ok && isObject(ipleakNowRes.data) ? canonicalIp(ipleakNowRes.data.ip) : null;
      let trace = { ip: null, loc: null };
      let primaryIp = null;
      let consensus = null;
      if (ipinfoNowIp && ipleakNowIp) {
        if (ipinfoNowIp !== ipleakNowIp) {
          // Two independent echo sources disagree: do not pick one silently and
          // do not query the rest around a possibly forged IP.
          return { ok: false, error: t('err.ipConflict'), conflict: true, outbound };
        }
        primaryIp = ipinfoNowIp;
        consensus = 'agree';
      } else if (ipinfoNowIp || ipleakNowIp) {
        primaryIp = ipinfoNowIp || ipleakNowIp;
        consensus = 'single';
      } else {
        const traceRes = await request('https://ip.net.coffee/cdn-cgi/trace', true);
        trace = traceRes.ok ? parseTrace(traceRes.text) : { ip: null, loc: null };
        primaryIp = trace.ip;
        consensus = primaryIp ? 'single' : null;
      }
      if (!primaryIp) {
        return { ok: false, error: t('err.ipDetect'), outbound };
      }

      // Phase 2: query every source for that same IP. If IPinfo/IPLeak already
      // returned data for it in phase 1, reuse that response to avoid extra calls.
      const reuseIpinfo = !!(ipinfoNowIp && ipinfoNowIp === primaryIp);
      const reuseIpleak = !!(ipleakNowIp && ipleakNowIp === primaryIp);
      const [netcoffeeRes, ipinfoRes, ipureRes, ipleakRes] = await Promise.all([
        request(`https://ip.net.coffee/api/ip/lookup/${encodeURIComponent(primaryIp)}`, false),
        reuseIpinfo
          ? Promise.resolve({ ok: true, status: 200, data: ipinfoNowRes.data, text: '' })
          : request(`https://ipinfo.io/${encodeURIComponent(primaryIp)}/json`, false),
        request(`https://ipure.dev/api/lookup?ip=${encodeURIComponent(primaryIp)}`, false),
        reuseIpleak
          ? Promise.resolve({ ok: true, status: 200, data: ipleakNowRes.data, text: '' })
          : request(`https://ipleak.net/json/${encodeURIComponent(primaryIp)}`, false),
      ]);

      const netcoffee =
        netcoffeeRes.ok && isObject(netcoffeeRes.data) ? parseNetcoffee(netcoffeeRes.data, primaryIp) : null;
      const ipinfo = ipinfoRes.ok && isObject(ipinfoRes.data) ? parseIpinfo(ipinfoRes.data, primaryIp) : null;
      const ipure = ipureRes.ok && isObject(ipureRes.data) ? parseIpure(ipureRes.data, primaryIp) : null;
      const ipleak = ipleakRes.ok && isObject(ipleakRes.data) ? parseIpleak(ipleakRes.data, primaryIp) : null;

      const sources = [
        { id: 'netcoffee', name: 'Net.Coffee', ok: !!netcoffee, error: netcoffee ? null : providerError(netcoffeeRes, 'netcoffee') },
        { id: 'ipinfo', name: 'IPinfo', ok: !!ipinfo, error: ipinfo ? null : providerError(ipinfoRes, 'ipinfo') },
        { id: 'ipure', name: 'IPure', ok: !!ipure, error: ipure ? null : providerError(ipureRes, 'ipure') },
        { id: 'ipleak', name: 'IPLeak', ok: !!ipleak, error: ipleak ? null : providerError(ipleakRes, 'ipleak') },
      ];

      const pick = (getter, list) => {
        for (const item of list) {
          if (!item) continue;
          const value = getter(item);
          if (value !== null && value !== undefined && value !== '') return value;
        }
        return null;
      };
      const pickValid = (getter, list, validate) => {
        for (const item of list) {
          if (!item) continue;
          const value = getter(item);
          if (value === null || value === undefined || value === '') continue;
          const accepted = validate(value);
          if (accepted !== null) return accepted;
        }
        return null;
      };
      const validCountry = (value) => {
        if (typeof value !== 'string') return null;
        const code = value.trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(code) || code === 'UK') return null;
        return code;
      };
      const validTimeZone = (value) => {
        if (typeof value !== 'string') return null;
        const zone = value.trim();
        if (!zone) return null;
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: zone });
          return zone.slice(0, 80);
        } catch {
          return null;
        }
      };
      const countryCode =
        pickValid((item) => item.countryCode, [netcoffee, ipure, ipinfo, ipleak], validCountry) ||
        validCountry(trace.loc);
      const countryName = pick((item) => item.countryName, [netcoffee, ipure, ipleak]);
      const city = pick((item) => item.city, [netcoffee, ipinfo, ipure, ipleak]);
      const region = pick((item) => item.region, [netcoffee, ipinfo, ipure, ipleak]);
      const asn = pick((item) => item.asn, [netcoffee, ipure, ipinfo, ipleak]);
      const org = pick((item) => item.org, [netcoffee, ipinfo, ipure, ipleak]);
      const isp = pick((item) => item.isp, [netcoffee, ipure, ipinfo, ipleak]);
      const timezone = pickValid((item) => item.timezone, [ipinfo, ipure, ipleak, netcoffee], validTimeZone);

      const flags = {};
      // Preserve the established precedence: Net.Coffee is the primary flag
      // source; without it IPure is used. When both respond, only IPure flags
      // confirmed by flagAgreement >= 2 add a true value. Missing fields stay
      // undefined instead of being fabricated as false.
      const primaryFlags = netcoffee ? netcoffee.flags : (ipure ? ipure.flags : {});
      for (const key of ['hosting', 'proxy', 'vpn', 'tor', 'relay']) {
        if (primaryFlags && typeof primaryFlags[key] === 'boolean') flags[key] = primaryFlags[key];
      }
      if (netcoffee && ipure) {
        const agreement = isObject(ipure.agreement) ? ipure.agreement : {};
        for (const [agreementKey, flagKey] of [
          ['isHosting', 'hosting'],
          ['isProxy', 'proxy'],
          ['isVpn', 'vpn'],
          ['isTor', 'tor'],
          ['isRelay', 'relay'],
        ]) {
          if (Number(agreement[agreementKey]) >= 2) flags[flagKey] = true;
        }
      }

      let type = 'unknown';
      if (flags.hosting === true) type = 'hosting';
      else if ((netcoffee && netcoffee.mobile === true) || (ipure && ipure.mobile === true)) type = 'mobile';
      else if (netcoffee && netcoffee.type && netcoffee.type !== 'unknown') type = netcoffee.type;

      const riskScores = [];
      if (netcoffee && Number.isFinite(netcoffee.riskScore)) riskScores.push(netcoffee.riskScore);
      if (ipure && Number.isFinite(ipure.riskScore)) riskScores.push(ipure.riskScore);
      const riskScore = riskScores.length ? Math.max(...riskScores) : null;
      const riskFlag = mergeRiskFlag(
        netcoffee && netcoffee.riskFlag,
        ipure && ipure.riskFlag,
      );
      const providerNames = [
        netcoffee ? 'Net.Coffee' : null,
        ipinfo ? 'IPinfo' : null,
        ipure ? 'IPure' : null,
        ipleak ? 'IPLeak' : null,
      ].filter(Boolean);

      const data = {
        ip: primaryIp,
        countryCode,
        countryName,
        city,
        region,
        asn,
        org,
        isp,
        timezone,
        type,
        flags,
        consensus,
        provider: providerNames.length ? providerNames.join(' · ') : t('ip.providerTrace'),
        sources,
        checkedAt: Date.now(),
      };
      if (riskScore !== null) data.riskScore = Math.round(riskScore);
      if (typeof riskFlag === 'boolean') data.riskFlag = riskFlag;
      return { ok: true, data, outbound };
    }

    function createController(t) {
      const listeners = new Set();
      let ui = { server: null, rules: null, checking: false, reportBusy: false, error: null };
      let disposed = false;
      let refreshTimer = 0;
      let refreshInFlight = false;
      let refreshSeq = 0;
      let pendingRefreshSeq = 0;
      const stateResponseSeq = new WeakMap();
      let rulesInFlight = false;
      let serverOffsetMs = 0;
      let checkSeq = 0;
      let autoFailureCount = 0;
      let autoBackoffUntil = 0;
      let aiOptionsCache = null;
      let aiOptionsCachedAt = 0;
      let aiOptionsInFlight = null;
      const AI_OPTIONS_CACHE_MS = 5 * 60 * 1000;
      const MAX_CHECK_BODY_BYTES = 64 * 1024;
      const monoNow = () =>
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      let openedAt = monoNow();

      function getSnapshot() {
        return ui;
      }

      function subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }

      function emit(patch) {
        ui = { ...ui, ...patch };
        for (const listener of Array.from(listeners)) {
          try {
            listener(ui);
          } catch {
            /* a listener must not break the poller */
          }
        }
      }

      function nextDelay() {
        if (ui.error) return 5000;
        if (ui.server && ui.server.screen === 'appeal') return 1500;
        return 30000;
      }

      function scheduleNext(delay) {
        if (disposed) return;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          refreshTimer = 0;
          refresh();
        }, delay ?? nextDelay());
      }

      async function request(path, options) {
        const { method = 'GET', body, timeoutMs = 20000 } = options || {};
        const stateSeq = path === '/state' ? pendingRefreshSeq : 0;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          let res;
          try {
            res = await fetch(API + path, {
              method,
              signal: controller.signal,
              credentials: 'same-origin',
              cache: 'no-store',
              headers: body === undefined ? undefined : { 'content-type': 'application/json' },
              body: body === undefined ? undefined : JSON.stringify(body),
            });
          } catch (error) {
            if (error && error.name === 'AbortError') throw new Error(t('err.timeout'));
            throw new Error(t('err.network'));
          }
          let json = null;
          try {
            json = await res.json();
          } catch {
            /* non-JSON response */
          }
          if (!res.ok || !json || json.ok === false) {
            throw new Error((json && json.error) || `HTTP ${res.status}`);
          }
          if (stateSeq) stateResponseSeq.set(json, stateSeq);
          return json;
        } finally {
          clearTimeout(timer);
        }
      }

      async function refreshRules() {
        if (rulesInFlight) return;
        rulesInFlight = true;
        try {
          const res = await request('/rules');
          emit({ rules: res });
        } catch {
          /* breadcrumb is optional; the page shows loading until retried */
        } finally {
          rulesInFlight = false;
        }
      }

      function syncServerClock(res) {
        if (res && stateResponseSeq.has(res) && stateResponseSeq.get(res) !== refreshSeq) {
          const error = new Error('stale state response');
          error.code = 'stale_refresh';
          throw error;
        }
        if (res && Number.isFinite(res.serverTime)) serverOffsetMs = res.serverTime - Date.now();
      }

      function resetAutoBackoff() {
        autoFailureCount = 0;
        autoBackoffUntil = 0;
      }

      function noteAutoBackoff() {
        const intervalMinutes = ui.server && ui.server.settings && Number.isFinite(ui.server.settings.intervalMinutes)
          ? ui.server.settings.intervalMinutes
          : 60;
        const baseMs = Math.min(Math.max(intervalMinutes * 60000, 60000), DAY_MS);
        autoFailureCount = Math.min(autoFailureCount + 1, 8);
        const delayMs = Math.min(baseMs * (2 ** Math.min(autoFailureCount - 1, 5)), DAY_MS);
        autoBackoffUntil = Date.now() + serverOffsetMs + delayMs;
      }

      function maybeAutoCheck() {
        const s = ui.server;
        if (
          !s ||
          !s.settings.enabled ||
          s.settings.autoCheck === false ||
          (s.report && s.report.open) ||
          s.screen !== 'none' ||
          ui.checking
        ) return;
        const intervalMs = s.settings.intervalMinutes * 60000;
        const hostNow = Date.now() + serverOffsetMs;
        if (autoBackoffUntil && hostNow < autoBackoffUntil) return;
        const elapsedDue = s.lastCheckAt
          ? hostNow - s.lastCheckAt >= intervalMs
          : monoNow() - openedAt >= intervalMs;
        const firstOpenDue = !s.lastCheckAt && s.settings.checkOnOpen !== false;
        if (firstOpenDue || elapsedDue) performCheck({ auto: true });
      }

      function invalidateRefresh() {
        refreshSeq += 1;
        refreshInFlight = false;
      }

      async function refresh() {
        if (disposed || refreshInFlight) return;
        refreshInFlight = true;
        pendingRefreshSeq = refreshSeq + 1;
        refreshSeq = pendingRefreshSeq;
        const seq = refreshSeq;
        try {
          const res = await request('/state');
          syncServerClock(res);
          emit({ server: res, error: null });
          if (!ui.rules) refreshRules();
          maybeAutoCheck();
        } catch (error) {
          if (error && error.code === 'stale_refresh') return;
          if (seq !== refreshSeq) return;
          emit({ error: (error && error.message) || t('err.network') });
        } finally {
          if (seq === refreshSeq) {
            refreshInFlight = false;
            scheduleNext(nextDelay());
          }
        }
      }

      function applyServer(res, patch) {
        syncServerClock(res);
        invalidateRefresh();
        emit({ server: res, error: null, ...(patch || {}) });
        scheduleNext(nextDelay());
      }

      async function performCheck(options) {
        if (ui.checking) return;
        const s = ui.server;
        if (!s) return;
        if (s.screen !== 'none') return;
        const forceIp = !!(options && options.forceIp);
        const isAuto = !!(options && options.auto);
        const seq = checkSeq;
        emit({ checking: true, error: null });
        try {
          const env = collectEnv();
          const checks = s.settings.checks || {};
          const needsIp = forceIp || ['ipGeo', 'ipQuality', 'timezone', 'ipChange'].some((key) => checks[key]);
          const ip = needsIp
            ? await probeIp(t)
            : { ok: false, skipped: true, error: null, outbound: [] };
          if (seq !== checkSeq) return;
          const body = { env, ip, auto: isAuto, expectedEpoch: s.epoch };
          const serialized = JSON.stringify(body);
          const bodyBytes = typeof TextEncoder !== 'undefined'
            ? new TextEncoder().encode(serialized).length
            : serialized.length;
          if (bodyBytes > MAX_CHECK_BODY_BYTES) throw new Error(t('err.tooLarge'));
          const res = await request('/check', {
            method: 'POST',
            body,
          });
          if (seq !== checkSeq) return;
          resetAutoBackoff();
          if (res.checkRejected) {
            applyServer(res, { checking: false });
            return;
          }
          let final = res;
          if (
            res.settings &&
            res.settings.aiAuto === true &&
            res.lastResult &&
            res.lastResult.ipOk === true
          ) {
            try {
              final = await request('/report', {
                method: 'POST',
                body: { force: false },
                timeoutMs: 60000,
              });
            } catch (error) {
              if (seq !== checkSeq) return;
              applyServer(res, { checking: false });
              emit({ error: (error && error.message) || t('err.report') });
              return;
            }
            if (seq !== checkSeq) return;
          }
          applyServer(final, { checking: false });
          maybeAutoCheck();
        } catch (error) {
          if (seq !== checkSeq) return;
          if (isAuto) noteAutoBackoff();
          emit({ checking: false, error: (error && error.message) || t('err.generic') });
          scheduleNext(nextDelay());
        }
      }

      async function generateReport(options) {
        if (ui.reportBusy) return null;
        const seq = checkSeq;
        emit({ reportBusy: true, error: null });
        try {
          const res = await request('/report', {
            method: 'POST',
            body: { force: !!(options && options.force) },
            timeoutMs: 60000,
          });
          if (seq !== checkSeq) return null;
          applyServer(res, { reportBusy: false });
          return res;
        } catch (error) {
          if (seq !== checkSeq) return null;
          emit({ reportBusy: false, error: (error && error.message) || t('err.report') });
          scheduleNext(nextDelay());
          return null;
        }
      }

      function peekAiOptions() {
        if (!aiOptionsCache || Date.now() - aiOptionsCachedAt >= AI_OPTIONS_CACHE_MS) return null;
        return aiOptionsCache;
      }

      async function getAiOptions(force) {
        if (!force) {
          const cached = peekAiOptions();
          if (cached) return cached;
        }
        if (aiOptionsInFlight) return aiOptionsInFlight;
        let task;
        task = (async () => {
          try {
            const res = await request('/ai/options', {
              method: 'POST',
              body: {},
              timeoutMs: 30000,
            });
            aiOptionsCache = res;
            aiOptionsCachedAt = Date.now();
            return res;
          } finally {
            if (aiOptionsInFlight === task) aiOptionsInFlight = null;
          }
        })();
        aiOptionsInFlight = task;
        return task;
      }

      function noteSettingsRestart(before, after) {
        if (!before || !after) return;
        const restarted = (!before.enabled && after.enabled)
          || (before.autoCheck === false && after.autoCheck !== false)
          || (before.checkOnOpen === false && after.checkOnOpen !== false);
        if (restarted) openedAt = monoNow();
      }

      async function updateSettings(patch) {
        const before = ui.server && ui.server.settings;
        try {
          const res = await request('/settings', { method: 'POST', body: patch });
          noteSettingsRestart(before, res && res.settings);
          applyServer(res);
          maybeAutoCheck();
          return res;
        } catch (error) {
          emit({ error: (error && error.message) || t('err.save') });
          throw error;
        }
      }

      async function resetSettings() {
        const before = ui.server && ui.server.settings;
        try {
          const res = await request('/settings/reset', { method: 'POST', body: {} });
          noteSettingsRestart(before, res && res.settings);
          applyServer(res);
          maybeAutoCheck();
          return res;
        } catch (error) {
          emit({ error: (error && error.message) || t('err.save') });
          throw error;
        }
      }

      async function postAction(path, fallback) {
        try {
          const res = await request(path, { method: 'POST', body: {} });
          applyServer(res);
          return res;
        } catch (error) {
          emit({ error: (error && error.message) || fallback || t('err.generic') });
          scheduleNext(nextDelay());
          return null;
        }
      }

      async function clearData() {
        checkSeq += 1;
        resetAutoBackoff();
        invalidateRefresh();
        emit({ checking: false, reportBusy: false });
        try {
          const res = await request('/clear', { method: 'POST', body: {} });
          syncServerClock(res);
          openedAt = monoNow();
          applyServer(res, { checking: false, reportBusy: false });
          return res;
        } catch (error) {
          emit({ error: (error && error.message) || t('err.clear') });
          throw error;
        }
      }

      function start() {
        disposed = false;
        openedAt = monoNow();
        const onVisibility = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') refresh();
        };
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
        refresh();
        refreshRules();
        return () => {
          disposed = true;
          if (refreshTimer) clearTimeout(refreshTimer);
          refreshTimer = 0;
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        };
      }

      return {
        getSnapshot,
        subscribe,
        start,
        refresh,
        performCheck,
        updateSettings,
        resetSettings,
        generateReport,
        getAiOptions,
        peekAiOptions,
        clearData,
        appeal: () => postAction('/appeal'),
        dismiss: () => postAction('/dismiss'),
        reopen: () => postAction('/reopen'),
        ack: () => postAction('/ack'),
        dismissReport: () => postAction('/report/dismiss'),
      };
    }

    function useController(controller) {
      const [snapshot, setSnapshot] = useState(() => controller.getSnapshot());
      useEffect(() => controller.subscribe(setSnapshot), [controller]);
      return snapshot;
    }

    function useLocaleSnapshot(locale) {
      const read = () => {
        try {
          return locale.getSnapshot ? locale.getSnapshot() : locale.getLocale();
        } catch {
          return { active: 'en' };
        }
      };
      const [snapshot, setSnapshot] = useState(read);
      useEffect(() => {
        const update = () => setSnapshot(read());
        let off;
        try {
          off = locale.subscribe(update);
        } catch {
          /* no subscription support — the initial snapshot is enough */
        }
        return () => {
          if (typeof off === 'function') off();
        };
      }, [locale]);
      return snapshot;
    }

    // ── Shared UI atoms ─────────────────────────────────────────────────────
    // Fictional Deepropic / DSH product mark: the user-supplied whale silhouette,
    // recoloured to scheme C (deep orange on warm white). Kept in sync with icon.svg
    // and assets/deepropic-dsh-logo.svg.
    const WHALE_PATH = 'M55.70 17.46 L55.26 17.21 L54.81 17.36 L53.57 18.60 L53.12 18.90 L52.43 19.19 L51.98 19.29 L50.34 19.29 L49.25 19.54 L48.16 20.09 L47.11 20.88 L47.02 20.78 L46.82 20.04 L46.22 19.04 L45.77 18.60 L44.78 17.95 L43.64 17.46 L43.14 17.11 L42.55 16.46 L42.20 15.67 L42.10 15.17 L41.85 14.58 L41.51 14.33 L41.11 14.43 L40.81 14.83 L40.46 15.52 L40.07 16.86 L39.97 17.51 L39.97 19.39 L40.31 21.08 L40.66 21.97 L41.06 22.72 L41.56 23.46 L42.15 24.16 L43.44 25.25 L43.54 25.25 L43.89 25.70 L43.84 26.14 L43.24 27.88 L42.99 28.03 L42.70 27.98 L41.41 27.33 L39.82 26.19 L35.75 22.12 L34.16 20.78 L32.67 19.79 L32.22 19.34 L31.98 18.95 L31.78 18.30 L31.88 17.56 L32.32 16.81 L33.02 16.17 L33.56 15.87 L33.56 15.67 L33.27 15.42 L32.37 15.22 L31.33 15.22 L29.89 15.42 L29.74 15.52 L28.95 15.67 L28.20 15.92 L28.10 16.02 L27.90 16.02 L27.66 16.17 L25.67 16.86 L24.43 16.66 L22.74 16.51 L21.40 16.51 L19.57 16.66 L17.73 17.01 L16.04 17.60 L15.00 18.10 L13.81 18.85 L12.77 19.69 L11.57 20.88 L10.58 22.17 L9.89 23.26 L9.19 24.65 L8.65 26.09 L8.30 27.43 L8.05 29.02 L8.05 32.55 L8.50 35.18 L8.89 36.42 L8.89 36.62 L9.49 38.06 L9.49 38.20 L10.33 39.89 L11.67 41.93 L13.01 43.52 L14.50 44.96 L16.49 46.49 L18.47 47.69 L20.61 48.63 L22.64 49.22 L23.98 49.47 L25.47 49.62 L28.85 49.57 L31.28 49.22 L33.07 48.73 L33.81 48.38 L33.96 48.38 L35.25 47.74 L36.49 46.94 L37.73 45.95 L37.93 45.95 L39.17 46.40 L41.16 46.69 L43.79 46.64 L45.28 46.30 L45.72 45.95 L45.97 45.45 L45.97 44.96 L45.87 44.71 L45.68 44.51 L43.49 43.52 L42.35 43.07 L42.05 43.02 L41.60 42.77 L41.51 42.57 L43.04 40.64 L44.38 38.65 L45.38 36.91 L46.12 35.38 L46.97 33.24 L47.71 30.71 L48.06 28.82 L48.26 26.64 L48.50 26.44 L48.90 26.44 L49.10 26.34 L49.40 26.34 L50.39 26.09 L51.78 25.50 L53.02 24.65 L54.16 23.51 L55.01 22.17 L55.60 20.53 L55.85 19.34 L55.95 18.35 L55.90 17.85 Z M33.56 30.76 L34.01 30.81 L34.26 31.01 L34.36 31.21 L34.36 31.65 L34.11 31.95 L33.71 32.10 L33.32 31.95 L33.07 31.60 L33.07 31.26 L33.17 31.06 Z M32.87 29.02 L33.37 28.53 L33.56 28.43 L34.41 28.33 L35.40 28.53 L36.44 29.12 L37.78 30.41 L39.02 32.10 L39.47 32.84 L39.87 33.79 L39.87 34.08 L39.67 34.43 L39.12 34.73 L38.23 34.98 L37.39 34.88 L36.64 34.53 L35.90 33.89 L35.50 33.24 L35.40 32.89 L35.50 31.01 L35.30 30.61 L35.00 30.26 L34.66 30.06 L34.16 29.92 L33.37 29.87 L33.07 29.72 L32.87 29.52 Z M11.23 27.53 L11.62 27.19 L12.86 26.94 L14.85 26.94 L15.10 27.04 L16.34 27.19 L18.18 27.68 L20.16 28.43 L21.90 29.32 L23.44 30.31 L25.03 31.55 L27.01 33.54 L29.00 36.12 L31.53 39.89 L32.72 41.43 L33.76 42.62 L34.95 43.81 L36.59 45.15 L36.94 45.35 L37.04 45.50 L36.64 45.60 L34.46 45.60 L33.56 45.45 L32.42 45.10 L31.48 44.61 L29.64 43.17 L26.96 41.28 L25.08 40.24 L24.28 39.99 L24.03 39.99 L23.69 40.14 L23.54 40.34 L23.49 40.59 L23.64 41.63 L23.98 42.42 L24.53 43.37 L24.53 43.76 L24.13 44.21 L23.39 44.51 L22.00 44.46 L20.56 44.01 L19.07 43.12 L17.33 41.78 L16.29 40.79 L15.45 39.84 L14.20 38.16 L13.21 36.42 L12.27 34.23 L11.77 32.69 L11.38 31.06 L11.08 28.48 L11.13 27.78 Z';

    function DshLogo({ size = 30, className = 'cbs-ov-mark' }) {
      return h(
        'svg',
        { viewBox: '0 0 64 64', width: size, height: size, className, 'aria-hidden': true },
        h('rect', { width: 64, height: 64, rx: 14, fill: '#FEF5E6' }),
        h('path', { d: WHALE_PATH, fill: '#DD6B29', fillRule: 'evenodd' }),
      );
    }

    function SectionIcon({ size = 16 }) {
      return h(DshLogo, { size, className: 'cbs-icon' });
    }

    function Card({ title, sub, right, children }) {
      const head = title || sub || right;
      return h(
        'section',
        { className: 'cbs-card' },
        head
          ? h(
              'div',
              { className: 'cbs-card-head' },
              h(
                'div',
                { className: 'cbs-card-headtext' },
                title ? h('div', { className: 'cbs-card-title' }, title) : null,
                sub ? h('div', { className: 'cbs-card-sub' }, sub) : null,
              ),
              right ? h('div', { className: 'cbs-card-right' }, right) : null,
            )
          : null,
        children,
      );
    }

    function Switch({ checked, onChange, disabled }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          className: `cbs-switch${checked ? ' on' : ''}`,
          disabled: !!disabled,
          onClick: () => onChange(!checked),
        },
        h('span', { className: 'cbs-switch-dot' }),
      );
    }

    function EvidenceBadge({ evidence }) {
      const grade = String(evidence || 'C').toUpperCase();
      return h('span', { className: `cbs-evidence cbs-ev-${grade.toLowerCase()}`, title: grade }, grade);
    }

    function ScoreBar({ score, danger }) {
      const value = Math.min(100, Math.max(0, Number(score) || 0));
      return h(
        'div',
        {
          className: `cbs-scorebar${danger ? ' danger' : ' ok'}`,
          role: 'progressbar',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': value,
        },
        h('span', { style: { width: `${value}%` } }),
      );
    }

    function CheckView({ check, t, lang, hit }) {
      const name = lang === 'zh' ? check.nameZh : check.nameEn;
      const detail = lang === 'zh' ? check.detailZh : check.detailEn;
      return h(
        hit ? 'div' : 'div',
        { className: hit ? 'cbs-hitrow' : 'cbs-allcheck' },
        h(EvidenceBadge, { evidence: check.evidence }),
        h(
          'div',
          { className: 'cbs-checkmain' },
          h('div', { className: 'cbs-checkname' }, name),
          h('div', { className: 'cbs-checkdetail' }, detail),
          !hit
            ? h(
                'div',
                { className: 'cbs-row' },
                h('span', { className: 'cbs-checkstatus' }, t(`res.${check.status}`)),
                check.status === 'hit' ? h('span', { className: 'cbs-weight' }, `+${check.weight}`) : null,
              )
            : null,
        ),
        hit ? h('span', { className: 'cbs-weight' }, `+${check.weight}`) : null,
      );
    }

    function CheckRow({ checkKey, checked, onToggle, disabled, t }) {
      return h(
        'div',
        { className: 'cbs-checkrow' },
        h(
          'div',
          { className: 'cbs-checkmain' },
          h('div', { className: 'cbs-checkname' }, t(`chk.${checkKey}.label`)),
          h('div', { className: 'cbs-checkdetail' }, t(`chk.${checkKey}.hint`)),
        ),
        h(Switch, { checked, onChange: onToggle, disabled }),
      );
    }

    // ── Settings page ───────────────────────────────────────────────────────
    function StatusCard({ s, ui, t, lang, onCheckNow, onReopen }) {
      const res = s.lastResult;
      const hits = res && Array.isArray(res.checks) ? res.checks.filter((c) => c.status === 'hit') : [];
      let label;
      let tone;
      if (s.screen === 'banned') {
        label = t('status.banned');
        tone = 'danger';
      } else if (s.screen === 'appeal') {
        label = t('status.appeal');
        tone = 'warn';
      } else if (s.screen === 'restored') {
        label = t('status.restored');
        tone = 'ok';
      } else if (!res) {
        label = t('status.unchecked');
        tone = 'idle';
      } else if (res.banned) {
        label = t('status.restoredPast');
        tone = 'warn';
      } else {
        label = t('status.healthy');
        tone = 'ok';
      }
      const threshold = res ? res.threshold : (s.thresholds && s.thresholds[s.settings.strictness]) || 60;
      const checkDisabled = ui.checking || s.screen !== 'none';
      let nextText = null;
      if (s.settings.enabled && s.settings.autoCheck !== false && s.screen === 'none') {
        if (!s.lastCheckAt) {
          nextText = s.settings.checkOnOpen === false ? t('status.waitForInterval') : t('status.imminent');
        } else {
          const nextAt = s.lastCheckAt + s.settings.intervalMinutes * 60000;
          const hostNow = Number.isFinite(s.serverTime) ? s.serverTime : Date.now();
          nextText = nextAt <= hostNow ? t('status.imminent') : formatDateTime(nextAt, lang);
        }
      }
      return h(
        Card,
        {
          title: t('status.title'),
          right: h('span', { className: `cbs-state cbs-state-${tone}` }, h('i'), label),
        },
        res
          ? h(
              'div',
              { className: 'cbs-scorewrap' },
              h(
                'div',
                { className: 'cbs-scoreline' },
                h('div', { className: 'cbs-scorenum' }, String(res.score), h('span', { className: 'cbs-hint' }, ' / 100')),
                h(
                  'div',
                  { className: 'cbs-scoremeta' },
                  h('div', { className: 'cbs-scorelabel' }, t('status.score')),
                  h('div', { className: 'cbs-hint' }, `${t('status.threshold')} ${threshold}`),
                ),
              ),
              h(ScoreBar, { score: res.score, danger: !!res.banned }),
            )
          : h('div', { className: 'cbs-hint' }, t('status.noResult')),
        h(
          'div',
          { className: 'cbs-metarow' },
          h(
            'span',
            { className: 'cbs-hint' },
            `${t('status.lastCheck')}: ${s.lastCheckAt ? formatDateTime(s.lastCheckAt, lang) : t('status.never')}`,
          ),
          nextText ? h('span', { className: 'cbs-hint' }, `${t('status.next')}: ${nextText}`) : null,
        ),
        !s.settings.enabled
          ? h('div', { className: 'cbs-hint' }, t('status.autoOff'))
          : s.settings.autoCheck === false
            ? h('div', { className: 'cbs-hint' }, t('status.autoCheckOff'))
            : null,
        res && res.ipOk === false && res.ipError
          ? h('div', { className: 'cbs-hint' }, `${t('status.ipUnavailable')} ${res.ipError}`)
          : null,
        res && res.banReason === 'unsupported_region'
          ? h('div', { className: 'cbs-hint' }, t('status.regionBan'))
          : null,
        hits.length
          ? h(
              'div',
              { className: 'cbs-hitlist' },
              h('div', { className: 'cbs-label' }, `${t('status.hits')} (${hits.length})`),
              hits.map((check) => h(CheckView, { key: check.id, check, t, lang, hit: true })),
            )
          : res
            ? h('div', { className: 'cbs-hint' }, t('status.noHits'))
            : null,
        res && Array.isArray(res.checks)
          ? h(
              'details',
              { className: 'cbs-details' },
              h('summary', null, `${t('status.allChecks')} (${res.checks.length})`),
              h(
                'div',
                { className: 'cbs-allchecks' },
                res.checks.map((check) => h(CheckView, { key: check.id, check, t, lang, hit: false })),
              ),
            )
          : null,
        s.overlayDismissed ? h('div', { className: 'cbs-hint' }, t('status.noticeDismissed')) : null,
        h(
          'div',
          { className: 'cbs-actions' },
          h(
            'button',
            { type: 'button', className: 'cbs-btn primary', onClick: onCheckNow, disabled: checkDisabled },
            ui.checking ? t('status.checking') : t('status.checkNow'),
          ),
          s.screen !== 'none'
            ? h('button', { type: 'button', className: 'cbs-btn', onClick: onReopen }, t('status.viewNotice'))
            : null,
        ),
      );
    }

    function DetectionCard({ s, t, busy, onChange }) {
      return h(
        Card,
        { title: t('det.title'), sub: t('det.sub') },
        h(
          'div',
          { className: 'cbs-toggle-row' },
          h(
            'div',
            { className: 'cbs-grow' },
            h('div', { className: 'cbs-label' }, t('det.enabled')),
            h('div', { className: 'cbs-hint' }, t('det.enabledHint')),
          ),
          h(Switch, { checked: s.settings.enabled, onChange: (value) => onChange({ enabled: value }), disabled: busy }),
        ),
        h(
          'div',
          { className: 'cbs-toggle-row' },
          h(
            'div',
            { className: 'cbs-grow' },
            h('div', { className: 'cbs-label' }, t('det.autoCheck')),
            h('div', { className: 'cbs-hint' }, t('det.autoCheckHint')),
          ),
          h(Switch, {
            checked: s.settings.autoCheck !== false,
            onChange: (value) => onChange({ autoCheck: value }),
            disabled: busy || !s.settings.enabled,
          }),
        ),
        h(
          'div',
          { className: 'cbs-toggle-row' },
          h(
            'div',
            { className: 'cbs-grow' },
            h('div', { className: 'cbs-label' }, t('det.checkOnOpen')),
            h('div', { className: 'cbs-hint' }, t('det.checkOnOpenHint')),
          ),
          h(Switch, {
            checked: s.settings.checkOnOpen !== false,
            onChange: (value) => onChange({ checkOnOpen: value }),
            disabled: busy || !s.settings.enabled || s.settings.autoCheck === false,
          }),
        ),
        h(
          'div',
          { className: 'cbs-grid cbs-grid-2' },
          h(
            'label',
            { className: 'cbs-field' },
            h('span', { className: 'cbs-field-label' }, t('det.interval')),
            h(
              'select',
              {
                className: 'cbs-select',
                value: s.settings.intervalMinutes,
                disabled: busy,
                onChange: (event) => onChange({ intervalMinutes: Number(event.target.value) }),
              },
              INTERVAL_OPTIONS.map((minutes) => h('option', { key: minutes, value: minutes }, intervalLabel(minutes, t))),
            ),
          ),
          h(
            'label',
            { className: 'cbs-field' },
            h('span', { className: 'cbs-field-label' }, t('det.strictness')),
            h(
              'select',
              {
                className: 'cbs-select',
                value: s.settings.strictness,
                disabled: busy,
                onChange: (event) => onChange({ strictness: event.target.value }),
              },
              ['loose', 'standard', 'strict'].map((level) =>
                h(
                  'option',
                  { key: level, value: level },
                  `${t(`det.strictness${level[0].toUpperCase()}${level.slice(1)}`)} · ≥${s.thresholds[level]}`,
                ),
              ),
            ),
          ),
        ),
        h('div', { className: 'cbs-hint' }, t('det.strictnessHint')),
        h('div', { className: 'cbs-divider' }),
        h('div', { className: 'cbs-label' }, t('det.checksTitle')),
        h('div', { className: 'cbs-hint' }, t('det.checksHint')),
        h(
          'div',
          { className: 'cbs-checklist' },
          CHECK_KEYS.map((key) =>
            h(CheckRow, {
              key,
              checkKey: key,
              checked: !!s.settings.checks[key],
              disabled: busy,
              t,
              onToggle: (value) => onChange({ checks: { [key]: value } }),
            }),
          ),
        ),
        h('div', { className: 'cbs-hint' }, t('det.languageHint')),
      );
    }

    function buildSuggestions(s, t, lang) {
      const res = s.lastResult;
      if (!res) return [];
      const hit = new Set((res.checks || []).filter((c) => c.status === 'hit').map((c) => c.id));
      const ip = s.ip;
      const out = [];
      if (hit.has('ip_geo') && ip) {
        const where = [ip.countryName, ip.countryCode && `(${ip.countryCode})`].filter(Boolean).join(' ') || '—';
        out.push(fill(t('sugg.geo'), { country: where }));
      }
      if (hit.has('ip_hosting')) out.push(t('sugg.hosting'));
      if (hit.has('ip_proxy')) out.push(t('sugg.proxy'));
      if (hit.has('ip_risk')) out.push(t('sugg.risk'));
      if (hit.has('tz_mismatch')) {
        out.push(fill(t('sugg.tz'), { tz: (s.env && s.env.timezone) || '—', ipTz: (ip && ip.timezone) || '—' }));
      }
      if (hit.has('zh_locale')) out.push(t('sugg.locale'));
      if (hit.has('zh_usage')) {
        out.push(
          fill(t('sugg.usage'), {
            days: (s.language && s.language.windowDays) || 30,
            ratio: (((s.language && s.language.ratio) || 0) * 100).toFixed(1),
          }),
        );
      }
      if (hit.has('ip_change')) out.push(t('sugg.change'));
      if (hit.has('combo')) out.push(t('sugg.combo'));
      if (res.ipOk === false && res.ipError && out.length === 0) out.push(t('sugg.noIp'));
      if (out.length === 0) out.push(t('ip.suggestNone'));
      return out;
    }

    function IpCard({ s, ui, t, lang, onCheckIp }) {
      const [showFull, setShowFull] = useState(false);
      const ip = s.ip;
      useEffect(() => {
        // A new IP (or a fresh check of the same IP) must not inherit the
        // previous "show full IP" consent.
        setShowFull(false);
      }, [ip?.ip, ip?.checkedAt]);
      const res = s.lastResult;
      const suggestions = buildSuggestions(s, t, lang);
      const sources = ip && Array.isArray(ip.sources) ? ip.sources : [];
      const flags = ip && ip.flags
        ? ['hosting', 'proxy', 'vpn', 'tor', 'relay'].filter((key) => ip.flags[key] === true)
        : [];
      const flagLabel = (key) =>
        ({
          hosting: t('ip.flagHosting'),
          proxy: t('ip.flagProxy'),
          vpn: t('ip.flagVpn'),
          tor: t('ip.flagTor'),
          relay: t('ip.flagRelay'),
        })[key] || key;
      const location = ip
        ? [ip.countryName, ip.countryCode && `(${ip.countryCode})`, ip.city].filter(Boolean).join(' · ') || '—'
        : '—';
      const riskText = ip && Number.isFinite(ip.riskScore)
        ? `${Math.round(ip.riskScore)} / 100`
        : ip && typeof ip.riskFlag === 'boolean'
          ? (ip.riskFlag ? t('ip.flagged') : t('ip.notFlagged'))
          : '—';
      return h(
        Card,
        { title: t('ip.title'), sub: t('ip.sub') },
        ip
          ? h(
              'div',
              { className: 'cbs-ip' },
              h(
                'div',
                { className: 'cbs-grid' },
                h(
                  'div',
                  { className: 'cbs-kv' },
                  h('div', { className: 'cbs-k' }, t('ip.ip')),
                  h(
                    'div',
                    { className: 'cbs-row' },
                    h(
                      'span',
                      { className: 'cbs-v cbs-mono' },
                      showFull && ip.ip ? ip.ip : ip.masked || '—',
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'cbs-btn',
                        style: { height: '24px', padding: '0 9px', fontSize: '11px' },
                        disabled: !ip.ip,
                        onClick: () => setShowFull((value) => !value),
                      },
                      showFull ? t('ip.hideFull') : t('ip.showFull'),
                    ),
                  ),
                  h('div', { className: 'cbs-hint' }, t('ip.maskedTag')),
                  ip.consensus === 'single'
                    ? h('div', { className: 'cbs-hint' }, t('ip.singleSource'))
                    : null,
                ),
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.location')), h('div', { className: 'cbs-v' }, location)),
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.type')), h('div', { className: 'cbs-v' }, ipTypeLabel(ip.type, lang))),
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.asn')), h('div', { className: 'cbs-v' }, [ip.asn, ip.org || ip.isp].filter(Boolean).join(' · ') || '—')),
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.risk')), h('div', { className: 'cbs-v' }, riskText)),
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.flags')), h('div', { className: 'cbs-v' }, flags.length ? flags.map(flagLabel).join(' / ') : t('ip.flagNone'))),
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.provider')), h('div', { className: 'cbs-v' }, ip.provider || '—')),
                sources.length
                  ? h(
                      'div',
                      { className: 'cbs-kv' },
                      h('div', { className: 'cbs-k' }, t('ip.sources')),
                      h(
                        'div',
                        { className: 'cbs-v cbs-sources' },
                        sources.map((src, index) =>
                          h(
                            'div',
                            { key: src.id || index, className: 'cbs-source' },
                            h('span', { className: 'cbs-source-name' }, src.name || src.id || '—'),
                            h(
                              'span',
                              { className: 'cbs-source-state ' + (src.ok ? 'is-ok' : 'is-fail') },
                              src.ok ? t('ip.sourceOk') : t('ip.sourceFail'),
                            ),
                            !src.ok && src.error ? h('span', { className: 'cbs-source-err' }, src.error) : null,
                          ),
                        ),
                      ),
                    )
                  : null,
                h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('ip.updated')), h('div', { className: 'cbs-v' }, formatDateTime(ip.checkedAt, lang))),
              ),
            )
          : h(
              'div',
              { className: 'cbs-col' },
              h('div', { className: 'cbs-label' }, t('ip.empty')),
              h('div', { className: 'cbs-hint' }, t('ip.emptyHint')),
            ),
        res && res.ipOk === false && res.ipError
          ? h('div', { className: 'cbs-hint' }, `${t('ip.noIpError')}: ${res.ipError}`)
          : null,
        h('div', { className: 'cbs-divider' }),
        h('div', { className: 'cbs-label' }, t('ip.suggestTitle')),
        suggestions.length
          ? h(
              'ul',
              { className: 'cbs-suggestions' },
              suggestions.map((suggestion, index) => h('li', { key: index }, suggestion)),
            )
          : h('div', { className: 'cbs-hint' }, t('ip.emptyHint')),
        h(
          'div',
          { className: 'cbs-actions' },
          h(
            'button',
            { type: 'button', className: 'cbs-btn', onClick: onCheckIp, disabled: ui.checking || s.screen !== 'none' },
            ui.checking ? t('status.checking') : t('ip.btn'),
          ),
        ),
      );
    }

    function LanguageCard({ s, t, busy, onChange }) {
      return h(
        Card,
        { title: t('lang.title'), sub: t('lang.sub') },
        h(
          'label',
          { className: 'cbs-field' },
          h('span', { className: 'cbs-field-label' }, t('lang.label')),
          h(
            'select',
            {
              className: 'cbs-select',
              value: s.settings.popupLanguage === 'en' ? 'en' : 'zh',
              disabled: busy,
              onChange: (event) => onChange({ popupLanguage: event.target.value }),
            },
            h('option', { value: 'zh' }, t('lang.zh')),
            h('option', { value: 'en' }, t('lang.en')),
          ),
        ),
      );
    }

    function AiCard({
      s, t, busy, onChange, aiOptions, optionsLoading, optionsError, onRefreshOptions,
      reportBusy, onGenerate,
    }) {
      const cfg = s.settings;
      const providers = aiOptions && Array.isArray(aiOptions.providers) ? aiOptions.providers : [];
      const defaultRoute = aiOptions && aiOptions.defaultRoute ? aiOptions.defaultRoute : null;
      const available = !!(aiOptions && aiOptions.available !== false);
      const loading = !!optionsLoading;
      const selected = cfg.aiProvider && cfg.aiModel ? `${cfg.aiProvider}::${cfg.aiModel}` : '';
      const overrideListed = providers.some(
        (provider) =>
          provider.id === cfg.aiProvider &&
          Array.isArray(provider.models) &&
          provider.models.some((model) => model.id === cfg.aiModel),
      );
      const defaultLabel = defaultRoute ? `${defaultRoute.provider} / ${defaultRoute.model}` : null;
      const selectDisabled = busy || loading || !available || !!optionsError;
      const noIp = !s.lastResult || s.lastResult.ipOk !== true || !s.ip;
      return h(
        Card,
        { title: t('ai.title'), sub: t('ai.sub') },
        h(
          'div',
          { className: 'cbs-toggle-row' },
          h(
            'div',
            { className: 'cbs-grow' },
            h('div', { className: 'cbs-label' }, t('ai.auto')),
            h('div', { className: 'cbs-hint' }, t('ai.autoHint')),
          ),
          h(Switch, {
            checked: cfg.aiAuto === true,
            onChange: (value) => onChange({ aiAuto: value }),
            disabled: busy,
          }),
        ),
        h(
          'div',
          { className: 'cbs-grid cbs-grid-2' },
          h(
            'label',
            { className: 'cbs-field' },
            h('span', { className: 'cbs-field-label' }, t('ai.model')),
            h(
              'select',
              {
                className: 'cbs-select',
                value: selected,
                disabled: selectDisabled,
                onChange: (event) => {
                  const value = event.target.value;
                  if (!value) {
                    onChange({ aiProvider: '', aiModel: '' });
                    return;
                  }
                  const cut = value.indexOf('::');
                  if (cut <= 0) return;
                  onChange({ aiProvider: value.slice(0, cut), aiModel: value.slice(cut + 2) });
                },
              },
              h(
                'option',
                { value: '' },
                defaultLabel ? fill(t('ai.defaultOption'), { model: defaultLabel }) : t('ai.defaultUnavailable'),
              ),
              selected && !overrideListed
                ? h('option', { value: selected }, fill(t('ai.overrideTag'), { model: `${cfg.aiProvider} / ${cfg.aiModel}` }))
                : null,
              providers.map((provider) =>
                h(
                  'optgroup',
                  { key: provider.id, label: provider.name || provider.id },
                  (provider.models || []).map((model) =>
                    h(
                      'option',
                      { key: `${provider.id}::${model.id}`, value: `${provider.id}::${model.id}` },
                      model.name || model.id,
                    ),
                  ),
                ),
              ),
            ),
          ),
          h(
            'div',
            { className: 'cbs-ai-refresh' },
            h(
              'button',
              {
                type: 'button',
                className: 'cbs-btn',
                onClick: onRefreshOptions,
                disabled: loading || busy,
              },
              loading ? t('ai.modelLoading') : t('ai.refresh'),
            ),
          ),
        ),
        loading
          ? h('div', { className: 'cbs-hint' }, t('ai.modelLoading'))
          : null,
        optionsError
          ? h('div', { className: 'cbs-hint' }, optionsError)
          : !aiOptions
            ? h('div', { className: 'cbs-hint' }, t('ai.modelNotLoaded'))
            : !available
              ? h('div', { className: 'cbs-hint' }, t('ai.modelUnavailable'))
              : providers.length === 0
                ? h('div', { className: 'cbs-hint' }, t('ai.noModels'))
                : null,
        h('div', { className: 'cbs-hint' }, t('ai.generateHint')),
        h('div', { className: 'cbs-hint' }, t('ai.privacy')),
        h(
          'div',
          { className: 'cbs-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'cbs-btn',
              onClick: onGenerate,
              disabled: busy || reportBusy || noIp,
            },
            reportBusy ? t('ai.generating') : t('ai.generate'),
          ),
          noIp ? h('span', { className: 'cbs-hint' }, t('ai.noData')) : null,
        ),
      );
    }

    function EvidenceCard({ ui, t, lang }) {
      const data = ui.rules;
      return h(
        Card,
        { title: t('ev.title'), sub: t('ev.sub') },
        h(
          'details',
          { className: 'cbs-details' },
          h('summary', null, `${t('ev.rules')}${data && Array.isArray(data.rules) ? ` (${data.rules.length})` : ''}`),
          !data
            ? h('div', { className: 'cbs-hint' }, t('loading'))
            : h(
                'div',
                { className: 'cbs-rules' },
                h(
                  'div',
                  { className: 'cbs-metarow' },
                  h('span', { className: 'cbs-hint' }, `${t('ev.version')}: ${data.ruleVersion} (${data.ruleDate})`),
                  h(
                    'span',
                    { className: 'cbs-hint' },
                    `${t('ev.thresholds')}: ${t('ev.thresholdLoose')} ${data.thresholds.loose} / ${t('ev.thresholdStandard')} ${data.thresholds.standard} / ${t('ev.thresholdStrict')} ${data.thresholds.strict}`,
                  ),
                ),
                data.rules.map((rule) =>
                  h(
                    'div',
                    { className: 'cbs-rule', key: rule.id },
                    h(
                      'div',
                      { className: 'cbs-rule-head' },
                      h(EvidenceBadge, { evidence: rule.evidence }),
                      h('span', { className: 'cbs-rule-name' }, lang === 'zh' ? rule.nameZh : rule.nameEn),
                      h('span', { className: 'cbs-rule-weight' }, `+${rule.weight}`),
                    ),
                    h('p', { className: 'cbs-rule-desc' }, lang === 'zh' ? rule.descZh : rule.descEn),
                    h(
                      'div',
                      { className: 'cbs-rule-source' },
                      h('span', { className: 'cbs-hint' }, `${t('ev.labelSource')}: `),
                      h(
                        'a',
                        { href: rule.source, target: '_blank', rel: 'noopener noreferrer' },
                        lang === 'zh' ? rule.sourceLabel : rule.sourceLabelEn || rule.sourceLabel,
                      ),
                    ),
                  ),
                ),
              ),
        ),
      );
    }

    function DataCard({ s, t, onClear, onResetSettings, otherBusy }) {
      const [confirming, setConfirming] = useState(false);
      const [busy, setBusy] = useState(false);
      const [cleared, setCleared] = useState(false);
      const [confirmingReset, setConfirmingReset] = useState(false);
      const [resetting, setResetting] = useState(false);
      const [resetDone, setResetDone] = useState(false);
      const han = (s.language && s.language.han) || 0;
      const latin = (s.language && s.language.latin) || 0;
      const total = (s.language && s.language.total) || 0;
      const ratio = (((s.language && s.language.ratio) || 0) * 100).toFixed(1);
      const handleClear = async () => {
        if (busy || resetting || otherBusy) return;
        setBusy(true);
        setCleared(false);
        setResetDone(false);
        setConfirmingReset(false);
        try {
          await onClear();
          setConfirming(false);
          setCleared(true);
        } catch {
          /* the controller surfaces the error */
        } finally {
          setBusy(false);
        }
      };
      const handleReset = async () => {
        if (resetting || busy) return;
        setResetting(true);
        setResetDone(false);
        setCleared(false);
        setConfirming(false);
        try {
          await onResetSettings();
          setConfirmingReset(false);
          setResetDone(true);
        } catch {
          /* the controller surfaces the error */
        } finally {
          setResetting(false);
        }
      };
      return h(
        Card,
        { title: t('data.title'), sub: t('data.sub') },
        h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('data.path')), h('div', { className: 'cbs-v cbs-code' }, s.storagePath || '—')),
        h(
          'div',
          { className: 'cbs-grid' },
          h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('data.retention')), h('div', { className: 'cbs-hint' }, fill(t('data.retentionValue'), { days: (s.language && s.language.windowDays) || 30 }))),
          h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('data.history')), h('div', { className: 'cbs-hint' }, fill(t('data.historyValue'), { count: s.historyCount || 0 }))),
          h('div', { className: 'cbs-kv' }, h('div', { className: 'cbs-k' }, t('data.langStats')), h('div', { className: 'cbs-hint' }, fill(t('data.langValue'), { total, han, latin, ratio }))),
        ),
        h('div', { className: 'cbs-hint' }, t('data.fullIpHint')),
        h(
          'div',
          { className: 'cbs-col' },
          h('div', { className: 'cbs-hint' }, t('data.resetHint')),
          confirmingReset
            ? h(
                'div',
                { className: 'cbs-col' },
                h('div', { className: 'cbs-hint' }, t('data.resetConfirmText')),
                h(
                  'div',
                  { className: 'cbs-actions' },
                  h(
                    'button',
                    { type: 'button', className: 'cbs-btn', onClick: handleReset, disabled: busy || resetting },
                    resetting ? t('data.resetting') : t('data.confirmReset'),
                  ),
                  h('button', { type: 'button', className: 'cbs-btn', onClick: () => setConfirmingReset(false), disabled: busy || resetting }, t('cancel')),
                ),
              )
            : h(
                'div',
                { className: 'cbs-actions' },
                h(
                  'button',
                  { type: 'button', className: 'cbs-btn', onClick: () => setConfirmingReset(true), disabled: busy || resetting },
                  t('data.reset'),
                ),
                resetDone ? h('span', { className: 'cbs-hint' }, t('data.resetDone')) : null,
              ),
        ),
        confirming
          ? h(
              'div',
              { className: 'cbs-col' },
              h('div', { className: 'cbs-error' }, t('data.clearConfirmText')),
              h(
                'div',
                { className: 'cbs-actions' },
                h(
                  'button',
                  { type: 'button', className: 'cbs-btn danger', onClick: handleClear, disabled: busy || resetting || otherBusy },
                  busy ? t('data.clearing') : t('data.confirmClear'),
                ),
                h('button', { type: 'button', className: 'cbs-btn', onClick: () => setConfirming(false), disabled: busy || resetting }, t('cancel')),
              ),
            )
          : h(
              'div',
              { className: 'cbs-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'cbs-btn danger',
                  onClick: () => setConfirming(true),
                  disabled: resetting || otherBusy,
                  title: otherBusy ? t('data.clearDisabled') : undefined,
                },
                t('data.clear'),
              ),
              cleared ? h('span', { className: 'cbs-hint' }, t('data.cleared')) : null,
            ),
      );
    }

    function SettingsPage(props) {
      const t = props.t || configT;
      const { controller } = props;
      const ui = useController(controller);
      const s = ui.server;
      const serverSettings = s ? s.settings : null;
      const [draft, setDraft] = useState(null);
      const [dirty, setDirty] = useState(false);
      const [saving, setSaving] = useState(false);
      const [aiOptions, setAiOptions] = useState(() => {
        try {
          return typeof controller.peekAiOptions === 'function' ? controller.peekAiOptions() : null;
        } catch {
          return null;
        }
      });
      const [aiOptionsLoading, setAiOptionsLoading] = useState(false);
      const [aiOptionsError, setAiOptionsError] = useState(null);
      const lang = 'zh';

      useEffect(() => {
        if (!serverSettings || dirty) return;
        setDraft(cloneSettings(serverSettings));
      }, [serverSettings, dirty]);

      const refreshAiOptions = async () => {
        setAiOptionsLoading(true);
        setAiOptionsError(null);
        try {
          // An explicit refresh is the only action that reloads the list; use
          // the controller cache for remounts and no network on page-open.
          const res = await controller.getAiOptions(true);
          setAiOptions(res);
        } catch (error) {
          setAiOptionsError((error && error.message) || t('err.aiOptions'));
        } finally {
          setAiOptionsLoading(false);
        }
      };

      const cfg = draft || (serverSettings ? cloneSettings(serverSettings) : null);
      const configS = s && cfg ? { ...s, settings: cfg } : s;

      const updateDraft = (patch) => {
        if (saving || !patch || typeof patch !== 'object') return;
        setDraft((previous) => {
          const base = cloneSettings(previous || serverSettings);
          const next = { ...base, ...patch };
          next.checks = patch.checks && typeof patch.checks === 'object'
            ? { ...base.checks, ...patch.checks }
            : { ...base.checks };
          next.language = patch.language && typeof patch.language === 'object'
            ? { ...base.language, ...patch.language }
            : { ...base.language };
          return next;
        });
        setDirty(true);
      };

      const saveDraft = async () => {
        if (!draft || saving || !dirty) return;
        setSaving(true);
        try {
          const res = await controller.updateSettings(settingsPatchFrom(draft));
          setDirty(false);
          setDraft(cloneSettings(res && res.settings ? res.settings : draft));
        } catch {
          /* ui.error already carries the message */
        } finally {
          setSaving(false);
        }
      };

      const clearData = async () => {
        await controller.clearData();
        setDirty(false);
        setDraft(null);
      };

      const resetSettings = async () => {
        await controller.resetSettings();
        setDirty(false);
        setDraft(null);
      };

      return h(
        'div',
        { className: 'cbs-root' },
        h(
          'header',
          { className: 'cbs-head' },
          h(
            'div',
            { className: 'cbs-title-row' },
            h('h2', { className: 'cbs-title' }, t('title')),
            h('span', { className: 'cbs-tag' }, t('unofficial')),
          ),
          h('p', { className: 'cbs-subtitle' }, t('subtitle')),
        ),
        h('div', { className: 'cbs-disclaimer', role: 'note' }, t('disclaimer')),
        ui.error
          ? h(
              'div',
              { className: 'cbs-error', role: 'alert' },
              `${t('errorTitle')}: ${ui.error} `,
              h('button', { type: 'button', className: 'cbs-btn', onClick: () => controller.refresh() }, t('retry')),
            )
          : null,
        s
          ? h(
              'div',
              { className: 'cbs-savebar' },
              h(
                'div',
                { className: 'cbs-grow' },
                h('div', { className: 'cbs-label' }, dirty ? t('cfg.dirty') : t('cfg.saved')),
                h('div', { className: 'cbs-hint' }, t('cfg.pendingHint')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'cbs-btn primary',
                  onClick: saveDraft,
                  disabled: !dirty || saving,
                },
                saving ? t('cfg.saving') : t('cfg.save'),
              ),
            )
          : null,
        !s && !ui.error
          ? h(Card, { title: t('loading') })
          : null,
        s && configS
          ? h(
              React.Fragment,
              null,
              h(StatusCard, {
                s, ui, t, lang,
                onCheckNow: () => controller.performCheck({ forceIp: false, manual: true }),
                onReopen: () => controller.reopen(),
              }),
              h(DetectionCard, { s: configS, t, busy: saving, onChange: updateDraft }),
              h(LanguageCard, { s: configS, t, busy: saving, onChange: updateDraft }),
              h(AiCard, {
                s: configS,
                t,
                busy: saving,
                onChange: updateDraft,
                aiOptions,
                optionsLoading: aiOptionsLoading,
                optionsError: aiOptionsError,
                onRefreshOptions: refreshAiOptions,
                reportBusy: ui.reportBusy,
                onGenerate: () => controller.generateReport({ force: true }),
              }),
              h(IpCard, {
                s, ui, t, lang,
                onCheckIp: () => controller.performCheck({ forceIp: true, manual: true }),
              }),
              h(EvidenceCard, { ui, t, lang }),
              h(DataCard, { s, t, onClear: clearData, onResetSettings: resetSettings, otherBusy: ui.checking || ui.reportBusy }),
            )
          : null,
        h('p', { className: 'cbs-footnote' }, t('ev.disclaimer')),
      );
    }

    // ── Simulated DSH notices ──────────────────────────────────────────────
    function DshBrand() {
      return h(
        'span',
        { className: 'cbs-ov-logo' },
        h(DshLogo, { size: 32 }),
        h('span', { className: 'cbs-ov-word' }, 'DSH'),
      );
    }

    function LockIcon({ className }) {
      return h(
        'svg',
        {
          viewBox: '0 0 48 58', className: className || 'cbs-ov-lock', 'aria-hidden': true,
          fill: 'none', stroke: '#1f1f1f', strokeWidth: 2.2,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        },
        h('rect', { x: 7, y: 23, width: 34, height: 30, rx: 4 }),
        h('path', { d: 'M14 23v-9a10 10 0 0 1 20 0v9' }),
        h('circle', { cx: 24, cy: 36, r: 4.6 }),
        h('path', { d: 'M24 40.6V45' }),
      );
    }

    function OvStep({ num, title, body }) {
      return h(
        'div',
        { className: 'cbs-ov-step' },
        h('span', { className: 'cbs-ov-stepnum' }, String(num)),
        h(
          'div',
          null,
          h('div', { className: 'cbs-ov-steptitle' }, title),
          h('p', { className: 'cbs-ov-stepbody' }, body),
        ),
      );
    }

    function BanPage({ snap, t, lang, busy, onAppeal, onDismiss, onShowMail }) {
      const banned = snap.banned || {};
      const when = formatDateTime(banned.at || Date.now(), lang);
      return h(
        'div',
        { className: 'cbs-ov-card cbs-ban-card', role: 'document' },
        h(
          'div',
          { className: 'cbs-ov-head' },
          h(DshBrand),
          h(
            'button',
            { type: 'button', className: 'cbs-ov-logout', onClick: onDismiss, disabled: busy, title: t('ban.logoutHint') },
            t('ban.logout'),
          ),
        ),
        h(LockIcon, { className: 'cbs-ov-lock' }),
        h('h1', { className: 'cbs-ov-h1' }, t('ban.hold')),
        h('p', { className: 'cbs-ov-p' }, fill(t('ban.holdBody'), { when })),
        h('p', { className: 'cbs-ov-p' }, t('ban.holdError')),
        h('p', { className: 'cbs-ov-p cbs-ov-label' }, t('ban.next')),
        h(
          'div',
          { className: 'cbs-ov-steps' },
          h(OvStep, { num: 1, title: t('ban.step1.title'), body: t('ban.step1.body') }),
          h(OvStep, { num: 2, title: t('ban.step2.title'), body: t('ban.step2.body') }),
          h(OvStep, { num: 3, title: t('ban.step3.title'), body: t('ban.step3.body') }),
        ),
        h(
          'p',
          { className: 'cbs-ov-p' },
          t('ban.termsPre'),
          h('a', { className: 'cbs-ov-link', ...SIM_LINK }, t('ban.terms')),
          t('ban.termsMid'),
          h('a', { className: 'cbs-ov-link', ...SIM_LINK }, t('ban.usage')),
          t('ban.termsPost'),
        ),
        h(
          'p',
          { className: 'cbs-ov-p cbs-ov-learn' },
          h('a', { className: 'cbs-ov-link', ...SIM_LINK }, t('ban.learnMore')),
        ),
        h(
          'div',
          { className: 'cbs-ov-action' },
          h(
            'button',
            { type: 'button', className: 'cbs-ov-btn', onClick: onAppeal, disabled: busy },
            t('ban.requestReview'),
          ),
        ),
        h(
          'div',
          { className: 'cbs-ov-ref' },
          `${t('ban.reference')}${lang === 'zh' ? '：' : ': '}${banned.refId || '—'}`,
        ),
        h(
          'div',
          { className: 'cbs-ov-more' },
          h('button', { type: 'button', className: 'cbs-ov-textbtn', onClick: onShowMail }, t('ban.viewEmail')),
        ),
      );
    }

    function BanMail({ snap, t, lang, onLogin }) {
      const banned = snap.banned || {};
      return h(
        'div',
        { className: 'cbs-ov-card cbs-mail' },
        h(
          'div',
          { className: 'cbs-mail-top' },
          h('div', { className: 'cbs-mail-subject' }, t('banMail.subject')),
          h(
            'div',
            { className: 'cbs-mail-sender' },
            h('div', { className: 'cbs-mail-avatar' }, 'D'),
            h(
              'div',
              { className: 'cbs-mail-meta' },
              h('div', { className: 'cbs-mail-from' }, t('banMail.from')),
              h('div', { className: 'cbs-mail-to' }, t('banMail.to')),
            ),
            h('div', { className: 'cbs-mail-time' }, formatEmailDate(banned.at || Date.now(), lang)),
          ),
        ),
        h(
          'div',
          { className: 'cbs-mail-body' },
          h('div', { className: 'cbs-mail-logo' }, h(DshBrand)),
          h('p', null, t('banMail.hello')),
          h(
            'p',
            null,
            t('banMail.bodyPre'),
            h('a', { className: 'cbs-mail-link', ...SIM_LINK }, t('banMail.usage')),
            t('banMail.bodyPost'),
          ),
          h('p', null, t('banMail.after')),
          h('ul', null, h('li', null, t('banMail.bullet'))),
          h(
            'div',
            { className: 'cbs-mail-action' },
            h('button', { type: 'button', className: 'cbs-ov-btn', onClick: onLogin }, t('banMail.button')),
          ),
          h(
            'p',
            null,
            h('a', { className: 'cbs-mail-link', ...SIM_LINK }, t('banMail.more')),
          ),
          h('p', null, t('banMail.regards')),
          h('p', null, t('banMail.team')),
        ),
      );
    }

    function AppealPage({ snap, t, lang }) {
      const banned = snap.banned || {};
      const submitted = banned.appealAt || Date.now();
      const estimated = submitted + 10 * DAY_MS;
      return h(
        'div',
        { className: 'cbs-ov-card cbs-appeal' },
        h('div', { className: 'cbs-mail-logo' }, h(DshBrand)),
        h('h1', { className: 'cbs-ov-h1' }, t('appeal.title')),
        h('p', { className: 'cbs-ov-p' }, t('appeal.body')),
        h(
          'div',
          { className: 'cbs-ov-steps' },
          h(OvStep, { num: 1, title: t('appeal.step1.title'), body: fill(t('appeal.step1.body'), { when: formatSubmitted(submitted, lang) }) }),
          h(OvStep, { num: 2, title: t('appeal.step2.title'), body: t('appeal.step2.body') }),
          h(OvStep, { num: 3, title: t('appeal.step3.title'), body: fill(t('appeal.step3.body'), { when: formatEstimated(estimated, lang) }) }),
        ),
      );
    }

    function UnbanEmail({ t, onAck, onGetReport, busy, reportBusy }) {
      return h(
        'div',
        { className: 'cbs-ov-card cbs-unban' },
        h('div', { className: 'cbs-mail-logo' }, h(DshBrand)),
        h('h1', { className: 'cbs-ov-h1' }, t('unban.subject')),
        h('p', { className: 'cbs-ov-p' }, t('unban.hello')),
        h('p', { className: 'cbs-ov-p cbs-ov-pre' }, t('unban.body')),
        h(
          'div',
          { className: 'cbs-ov-action cbs-ov-action-duo' },
          h(
            'button',
            { type: 'button', className: 'cbs-ov-btn', onClick: onAck, disabled: busy || reportBusy },
            t('unban.open'),
          ),
          h(
            'button',
            { type: 'button', className: 'cbs-ov-btn', onClick: onGetReport, disabled: busy || reportBusy },
            reportBusy ? t('ai.generating') : t('report.get'),
          ),
        ),
        t('unban.regardsLine') ? h('p', { className: 'cbs-ov-p cbs-regards' }, t('unban.regardsLine')) : null,
        h('p', { className: 'cbs-ov-p cbs-regards' }, t('unban.regards')),
      );
    }

    function ReportOverlay({ snap, t, lang }) {
      const report = snap.report || {};
      const ip = snap.ip;
      const res = snap.lastResult;
      const suggestions = buildSuggestions(snap, t, lang);
      const aiText = typeof report.text === 'string' ? report.text.trim() : '';
      const errorText = report.errorCode
        ? t(`report.err.${report.errorCode}`) === `report.err.${report.errorCode}`
          ? t('report.err.ai_error')
          : t(`report.err.${report.errorCode}`)
        : null;
      const flags = ip && ip.flags
        ? ['hosting', 'proxy', 'vpn', 'tor', 'relay'].filter((key) => ip.flags[key] === true)
        : [];
      const flagLabel = (key) =>
        ({
          hosting: t('ip.flagHosting'),
          proxy: t('ip.flagProxy'),
          vpn: t('ip.flagVpn'),
          tor: t('ip.flagTor'),
          relay: t('ip.flagRelay'),
        })[key] || key;
      const location = ip
        ? [ip.countryName, ip.countryCode && `(${ip.countryCode})`, ip.city].filter(Boolean).join(' · ') || '—'
        : '—';
      const riskText = ip && Number.isFinite(ip.riskScore)
        ? `${Math.round(ip.riskScore)} / 100`
        : ip && typeof ip.riskFlag === 'boolean'
          ? (ip.riskFlag ? t('ip.flagged') : t('ip.notFlagged'))
          : '—';
      const verdict = res
        ? res.banned
          ? res.banReason === 'unsupported_region'
            ? t('report.verdictRegion')
            : t('report.verdictBan')
          : t('report.verdictOk')
        : '—';
      const scoreText = res ? `${res.score} / ${res.threshold}` : '—';
      const modelText = report.provider && report.model ? `${report.provider} / ${report.model}` : null;
      return h(
        'div',
        { className: 'cbs-ov-card cbs-report', role: 'document' },
        h(
          'div',
          { className: 'cbs-ov-head' },
          h(DshBrand),
          h('span', { className: 'cbs-report-kicker' }, t('report.kicker')),
        ),
        h('h1', { className: 'cbs-ov-h1 cbs-report-h1' }, t('report.title')),
        h('p', { className: 'cbs-ov-p cbs-report-sub' }, t('report.sub')),
        h(
          'div',
          { className: 'cbs-report-summary' },
          h(
            'div',
            { className: 'cbs-report-summary-item' },
            h('span', { className: 'cbs-report-summary-k' }, t('report.verdict')),
            h('span', { className: 'cbs-report-summary-v' }, verdict),
          ),
          h(
            'div',
            { className: 'cbs-report-summary-item' },
            h('span', { className: 'cbs-report-summary-k' }, t('report.score')),
            h('span', { className: 'cbs-report-summary-v' }, scoreText),
          ),
          h(
            'div',
            { className: 'cbs-report-summary-item' },
            h('span', { className: 'cbs-report-summary-k' }, t('report.checkAt')),
            h('span', { className: 'cbs-report-summary-v' }, formatDateTime(report.checkAt || snap.lastCheckAt, lang)),
          ),
        ),
        !ip
          ? h('p', { className: 'cbs-ov-p cbs-report-muted' }, t('report.noIp'))
          : h(
              'div',
              { className: 'cbs-report-grid' },
              h('div', { className: 'cbs-report-kv' }, h('div', { className: 'cbs-report-k' }, t('ip.ip')), h('div', { className: 'cbs-report-v cbs-mono' }, ip.masked || '—')),
              h('div', { className: 'cbs-report-kv' }, h('div', { className: 'cbs-report-k' }, t('ip.location')), h('div', { className: 'cbs-report-v' }, location)),
              h('div', { className: 'cbs-report-kv' }, h('div', { className: 'cbs-report-k' }, t('ip.type')), h('div', { className: 'cbs-report-v' }, ipTypeLabel(ip.type, lang))),
              h('div', { className: 'cbs-report-kv' }, h('div', { className: 'cbs-report-k' }, t('ip.risk')), h('div', { className: 'cbs-report-v' }, riskText)),
              h('div', { className: 'cbs-report-kv' }, h('div', { className: 'cbs-report-k' }, t('ip.flags')), h('div', { className: 'cbs-report-v' }, flags.length ? flags.map(flagLabel).join(' / ') : t('ip.flagNone'))),
              h('div', { className: 'cbs-report-kv' }, h('div', { className: 'cbs-report-k' }, t('ip.provider')), h('div', { className: 'cbs-report-v' }, ip.provider || '—')),
            ),
        errorText ? h('div', { className: 'cbs-report-error', role: 'alert' }, errorText) : null,
        h(
          'div',
          { className: 'cbs-report-section' },
          h('h2', { className: 'cbs-report-h2' }, t('report.aiTitle')),
          aiText
            ? h('div', { className: 'cbs-report-ai' }, aiText)
            : h('p', { className: 'cbs-report-muted' }, t('report.noAi')),
          modelText ? h('div', { className: 'cbs-report-model' }, `${t('report.model')}: ${modelText}`) : null,
        ),
        h(
          'div',
          { className: 'cbs-report-section' },
          h('h2', { className: 'cbs-report-h2' }, t('report.localTitle')),
          suggestions.length
            ? h(
                'ul',
                { className: 'cbs-report-list' },
                suggestions.map((suggestion, index) => h('li', { key: index }, suggestion)),
              )
            : h('p', { className: 'cbs-report-muted' }, t('ip.suggestNone')),
        ),
        h('p', { className: 'cbs-report-note' }, t('disclaimer')),
      );
    }

    function OverlayView(props) {
      const { controller } = props;
      const ui = useController(controller);
      const snap = ui.server;
      const screen = snap && snap.screen;
      const refId = snap && snap.banned && snap.banned.refId;
      const popupLang = snap && snap.settings && snap.settings.popupLanguage === 'en' ? 'en' : 'zh';
      const t = translationFor(popupLang);
      const lang = popupLang;
      const [showMail, setShowMail] = useState(false);
      const [busy, setBusy] = useState(false);
      const reportOpen = !!(snap && snap.report && snap.report.open);
      const noticeOpen = !!snap && screen !== 'none' && !snap.overlayDismissed;
      const open = !!snap && (reportOpen || noticeOpen);
      const reportBusy = !!(ui && ui.reportBusy);

      useEffect(() => {
        setShowMail(false);
      }, [screen, refId]);

      useEffect(() => {
        if (!open) return undefined;
        const onKey = (event) => {
          if (event.key !== 'Escape' || busy) return;
          if (reportOpen) controller.dismissReport();
          else controller.dismiss();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [open, busy, reportOpen, controller]);

      if (!open) return null;

      const run = async (fn) => {
        if (busy) return;
        setBusy(true);
        try {
          await fn();
        } finally {
          setBusy(false);
        }
      };
      const dismiss = () => run(() => controller.dismiss());
      const dismissReport = () => run(() => controller.dismissReport());
      const appeal = () => run(() => controller.appeal());
      const ack = () => run(() => controller.ack());
      const getIpReport = () => run(() => controller.generateReport({ force: false }));

      let card = null;
      if (reportOpen) {
        card = h(ReportOverlay, { snap, t, lang });
      } else if (screen === 'banned') {
        card = showMail
          ? h(BanMail, { snap, t, lang, onLogin: () => setShowMail(false) })
          : h(BanPage, {
              snap, t, lang, busy,
              onAppeal: appeal,
              onDismiss: dismiss,
              onShowMail: () => setShowMail(true),
            });
      } else if (screen === 'appeal') {
        card = h(AppealPage, { snap, t, lang });
      } else if (screen === 'restored') {
        card = h(UnbanEmail, {
          t,
          onAck: ack,
          onGetReport: getIpReport,
          busy,
          reportBusy,
        });
      }

      return h(
        'div',
        { className: 'cbs-ov-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-label': reportOpen ? t('report.title') : t('title') },
        h(
          'div',
          { className: 'cbs-ov-wrap' },
          card,
          ui.error ? h('div', { className: 'cbs-ov-error', role: 'alert' }, ui.error) : null,
          h(
            'div',
            { className: 'cbs-ov-foot' },
            h(
              'button',
              {
                type: 'button',
                className: 'cbs-ov-footbtn',
                onClick: reportOpen ? dismissReport : dismiss,
                disabled: busy,
              },
              reportOpen ? t('report.close') : t('overlay.dismiss'),
            ),
            ' · ',
            t('overlay.demo'),
          ),
        ),
      );
    }

    // ── Client entry ────────────────────────────────────────────────────────
    function apply(ctx) {
      const t = configT;
      ctx.effect(() => {
        const offZh = ctx.locale.register(NS, 'zh', ZH);
        const offEn = ctx.locale.register(NS, 'en', EN);
        return () => {
          try {
            offZh();
          } catch {
            /* already disposed */
          }
          try {
            offEn();
          } catch {
            /* already disposed */
          }
        };
      }, 'dsh-claude-ban-sim: dictionaries');

      ctx.effect(() => {
        const style = document.createElement('style');
        style.setAttribute('data-plugin', 'dsh-claude-ban-sim');
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'dsh-claude-ban-sim: styles');

      const controller = createController(t);
      ctx.effect(() => controller.start(), 'dsh-claude-ban-sim: controller');

      const inject = () => ({ controller, t, locale: ctx.locale });
      ctx.slots.inject('settings.section', () =>
        ctx.slots.register(
          {
            name: 'settings.section',
            id: 'claude-ban-sim',
            order: 48,
            label: () => t('nav'),
            locale: NS,
            inject,
          },
          SettingsPage,
        ),
      );
      ctx.slots.inject('settings.section.icon', () =>
        ctx.slots.register(
          {
            name: 'settings.section.icon',
            id: 'claude-ban-sim',
            locale: NS,
          },
          (iconProps) => h(SectionIcon, { size: iconProps && typeof iconProps.size === 'number' ? iconProps.size : 16 }),
        ),
      );
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            name: 'shell.overlay',
            id: 'claude-ban-sim-notice',
            order: 2000,
            label: () => t('nav'),
            locale: NS,
            inject,
          },
          OverlayView,
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply,
      name: 'dsh-claude-ban-sim',
    };
  },
});
