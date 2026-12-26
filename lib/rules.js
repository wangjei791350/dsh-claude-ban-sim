/**
 * Signal definitions and simulation parameters.
 *
 * Evidence levels (same scale as the research folder):
 *   A  official policy / help centre / official report / official statement
 *   B  reproducible reverse engineering or public analysis
 *   C  community observation, inference, or heuristic
 *   D  myth / contradicted
 *
 * Every weight below is a SIMULATION PARAMETER, not a real provider's score.
 * The rules are labelled C unless a source is explicitly official.
 */

export const RULE_VERSION = '1.0.0';
export const RULE_DATE = '2026-12-26';

/** 0–100 simulated risk thresholds per strictness. */
export const THRESHOLDS = Object.freeze({
  loose: 80,
  standard: 60,
  strict: 35,
});

/** Regions the research identifies as unsupported (not the full official roster). */
export const UNSUPPORTED_REGIONS = Object.freeze(new Set(['CN', 'HK', 'MO', 'RU', 'IR', 'KP']));

/** Minutes of |system UTC offset − exit-IP UTC offset| treated as a mismatch. */
export const TZ_MISMATCH_MINUTES = 6 * 60;

/** A normalized provider risk score at or above this is a risk hit. */
export const IP_RISK_THRESHOLD = 70;

export const RULES = Object.freeze({
  ipGeo: {
    id: 'ip_geo',
    category: 'ipGeo',
    evidence: 'C',
    weight: 35,
    nameZh: '出口 IP 位于不支持地区',
    nameEn: 'Exit IP in an unsupported region',
    descZh: '出口 IP 的地理位置落在 CN / HK / MO / RU / IR / KP 等不支持地区。IP 出口只是信号，不等于实际物理位置。',
    descEn: 'The exit IP geolocates to an unsupported region such as CN, HK, MO, RU, IR or KP. It is a signal, not proof of physical location.',
    source: 'https://www.anthropic.com/legal/supported-regions',
    sourceLabel: 'Supported Regions Policy（真实公开资料，2026-11-12 生效）',
    sourceLabelEn: 'Supported Regions Policy (real-world public source, effective 2026-11-12)',
  },
  ipHosting: {
    id: 'ip_hosting',
    category: 'ipQuality',
    evidence: 'C',
    weight: 25,
    nameZh: '出口为机房 / 云主机类型',
    nameEn: 'Datacenter or cloud exit IP',
    descZh: '出口 IP 被识别为机房、云主机或 VPS。社区自测工具普遍把这列为高权重信号，官方未确认其为独立封禁条件。',
    descEn: 'The exit IP is classified as datacenter, cloud hosting or VPS. Community tools weigh this heavily; the provider has not confirmed it as an independent rule.',
    source: 'https://github.com/LinXiaoTao/FuckClaude',
    sourceLabel: '社区自测工具（真实公开来源，非官方）',
    sourceLabelEn: 'Community self-check tool (real-world source, unofficial)',
  },
  ipProxy: {
    id: 'ip_proxy',
    category: 'ipQuality',
    evidence: 'C',
    weight: 30,
    nameZh: '出口为代理 / VPN / 共享中转',
    nameEn: 'Proxy, VPN or shared relay exit',
    descZh: '出口 IP 被识别为代理、VPN、Tor 或多人共用的中转出口。共享出口可能被用于关联调查，但官方未公布固定规则。',
    descEn: 'The exit IP is classified as proxy, VPN, Tor or a shared relay exit. Shared exits can appear in association investigations; the official rules do not specify a fixed rule.',
    source: 'https://github.com/LinXiaoTao/FuckClaude',
    sourceLabel: '社区自测工具（真实公开来源，非官方）',
    sourceLabelEn: 'Community self-check tool (real-world source, unofficial)',
  },
  ipRisk: {
    id: 'ip_risk',
    category: 'ipQuality',
    evidence: 'C',
    weight: 25,
    nameZh: 'IP 信誉 / 风险评分偏高',
    nameEn: 'High IP reputation risk',
    descZh: '检测服务给出的 IP 风险评分达到 70/100，或将该 IP 标记为高风险。不同服务的口径不可直接比较。',
    descEn: 'The IP reputation provider reports a risk score of 70/100 or higher, or flags the IP. Scores from different providers are not directly comparable.',
    source: 'https://github.com/LinXiaoTao/FuckClaude',
    sourceLabel: '社区风险信号（非官方）',
    sourceLabelEn: 'Community risk signal (unofficial)',
  },
  timezone: {
    id: 'tz_mismatch',
    category: 'timezone',
    evidence: 'C',
    weight: 20,
    nameZh: '系统时区与出口 IP 时区不一致',
    nameEn: 'System timezone and exit-IP timezone differ',
    descZh: '系统/浏览器时区与出口 IP 所在时区的 UTC 偏移相差 6 小时以上（例如出口在美国、系统为 Asia/Shanghai）。',
    descEn: 'The system/browser UTC offset differs from the exit IP\x27s timezone offset by 6 hours or more (e.g. a US exit with Asia/Shanghai system time).',
    source: 'https://thereallo.dev/blog/claude-code-prompt-steganography',
    sourceLabel: '时区/域名标记技术分析（历史机制，非官方规则）',
    sourceLabelEn: 'Timezone/domain marking analysis (historical, unofficial rule)',
  },
  locale: {
    id: 'zh_locale',
    category: 'locale',
    evidence: 'C',
    weight: 8,
    nameZh: '中文语言环境',
    nameEn: 'Chinese locale environment',
    descZh: '系统或浏览器 language / languages 偏好包含中文（zh-*）。',
    descEn: 'The system or browser language/languages preference includes Chinese (zh-*).',
    source: 'https://github.com/LinXiaoTao/FuckClaude',
    sourceLabel: '社区自测信号（非官方）',
    sourceLabelEn: 'Community self-check signal (unofficial)',
  },
  language: {
    id: 'zh_usage',
    category: 'language',
    evidence: 'C',
    weight: 7,
    nameZh: '对话中中文占比偏高',
    nameEn: 'High Chinese share in outgoing messages',
    descZh: '统计期内你发出的对话消息中，汉字占汉字 + 拉丁字母的比例达到阈值。只统计字数，不保存原文。',
    descEn: 'Among your outgoing messages in the statistics window, Han characters reach the configured share of Han + Latin letters. Only character counts are stored, never the text.',
    source: 'https://github.com/LinXiaoTao/FuckClaude',
    sourceLabel: '社区自测信号（非官方）',
    sourceLabelEn: 'Community self-check signal (unofficial)',
  },
  ipChange: {
    id: 'ip_change',
    category: 'ipChange',
    evidence: 'C',
    weight: 10,
    nameZh: '出口地区在短时间内变化',
    nameEn: 'Exit region changed recently',
    descZh: '与上一次成功检测相比，出口 IP 的国家/地区发生变化，且两次检测间隔不超过 24 小时。',
    descEn: 'The exit IP country/region changed since the previous successful check, within a 24-hour window.',
    source: 'https://raw.githubusercontent.com/Pluviobyte/claudeasy/main/docs/data/ban-waves.md',
    sourceLabel: '社区封号记录（样本有偏差，非官方）',
    sourceLabelEn: 'Community ban log (biased sample, unofficial)',
  },
  combo: {
    id: 'combo',
    category: 'combo',
    evidence: 'C',
    weight: 10,
    nameZh: '多类信号组合',
    nameEn: 'Multiple signal categories',
    descZh: '至少 3 类不同信号同时命中（地区、IP 类型/信誉、时区、中文环境、中文使用、IP 跳变）时获得组合加成。',
    descEn: 'Bonus when at least three distinct signal categories hit together (region, IP type/reputation, timezone, Chinese locale, Chinese usage, IP change).',
    source: 'https://github.com/LinXiaoTao/FuckClaude',
    sourceLabel: '社区自测思路（非官方）',
    sourceLabelEn: 'Community self-check approach (unofficial)',
  },
});

/** Rules in display order. */
export const RULE_LIST = Object.freeze([
  'ipGeo',
  'ipHosting',
  'ipProxy',
  'ipRisk',
  'timezone',
  'locale',
  'language',
  'ipChange',
  'combo',
].map((key) => RULES[key]));
