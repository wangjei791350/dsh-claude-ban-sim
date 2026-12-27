/** Pure scoring engine for the simulated community risk signals. */

import { isIP } from 'node:net';

import {
  RULES,
  RULE_LIST,
  RULE_VERSION,
  RULE_DATE,
  THRESHOLDS,
  UNSUPPORTED_REGIONS,
  TZ_MISMATCH_MINUTES,
  IP_RISK_THRESHOLD,
} from './rules.js';

const CATEGORY_ZH = {
  ipGeo: '地区',
  ipQuality: 'IP 类型/信誉',
  timezone: '时区',
  locale: '中文环境',
  language: '中文使用',
  ipChange: 'IP 跳变',
};

const CATEGORY_EN = {
  ipGeo: 'region',
  ipQuality: 'IP type/reputation',
  timezone: 'timezone',
  locale: 'Chinese locale',
  language: 'Chinese usage',
  ipChange: 'IP change',
};

const TYPE_ZH = {
  residential: '住宅 IP',
  mobile: '移动网络',
  business: '商业网络',
  hosting: '机房/云主机',
  datacenter: '机房/云主机',
  proxy: '代理',
  vpn: 'VPN',
  tor: 'Tor',
  relay: '中继',
  unknown: '未知',
};

const TYPE_EN = {
  residential: 'residential',
  mobile: 'mobile',
  business: 'business',
  hosting: 'hosting/datacenter',
  datacenter: 'datacenter',
  proxy: 'proxy',
  vpn: 'VPN',
  tor: 'Tor',
  relay: 'relay',
  unknown: 'unknown',
};

export { RULE_VERSION, THRESHOLDS, RULE_LIST as ruleList };

/** UTC offset (minutes) for an IANA time zone at the current instant, or null. */
export function timeZoneOffsetMinutes(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date());
    const name = parts.find((part) => part.type === 'timeZoneName')?.value;
    if (!name) return null;
    const match = /^(?:GMT|UTC)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/.exec(name);
    if (!match) return null;
    if (!match[1]) return 0;
    const sign = match[1] === '+' ? 1 : -1;
    const hours = Number(match[2]);
    const minutes = match[3] ? Number(match[3]) : 0;
    return sign * (hours * 60 + minutes);
  } catch {
    return null;
  }
}

export function formatOffset(minutes) {
  if (!Number.isFinite(minutes)) return 'UTC?';
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

function ipv4Mask(ip) {
  const parts = ip.split('.');
  return `${parts[0]}.${parts[1]}.***.***`;
}

function expandIpv6(ip) {
  let source = ip;
  const dotted = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(source);
  if (dotted) {
    const octets = dotted[1].split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    source = `${source.slice(0, dotted.index)}${high}:${low}`;
  }
  const halves = source.split('::');
  let groups;
  if (halves.length === 2) {
    const head = halves[0] ? halves[0].split(':') : [];
    const tail = halves[1] ? halves[1].split(':') : [];
    const zeros = 8 - head.length - tail.length;
    if (zeros < 1) return null;
    groups = [...head, ...Array(zeros).fill('0'), ...tail];
  } else if (halves.length === 1) {
    groups = source.split(':');
  } else {
    return null;
  }
  if (groups.length !== 8 || !groups.every((group) => /^[0-9a-fA-F]{1,4}$/.test(group))) return null;
  return groups.map((group) => group.toLowerCase().padStart(4, '0'));
}

function trimHextet(hextet) {
  return hextet.replace(/^0+(?=.)/, '');
}

export function maskIp(ip) {
  if (typeof ip !== 'string') return null;
  const text = ip.trim().replace(/%.*$/, '');
  const family = isIP(text);
  if (family === 4) return ipv4Mask(text);
  if (family !== 6) return null;
  const groups = expandIpv6(text);
  if (!groups) return null;
  if (groups.slice(0, 5).every((group) => group === '0000') && groups[5] === 'ffff') {
    const a = parseInt(groups[6].slice(0, 2), 16);
    const b = parseInt(groups[6].slice(2), 16);
    const c = parseInt(groups[7].slice(0, 2), 16);
    const d = parseInt(groups[7].slice(2), 16);
    return `${a}.${b}.***.***`;
  }
  // Keep only the /32 network prefix; hide the interface identifier completely.
  return `${trimHextet(groups[0])}:${trimHextet(groups[1])}:…`;
}

function push(checks, ruleKey, status, detailZh, detailEn) {
  const rule = RULES[ruleKey];
  checks.push({
    id: rule.id,
    rule: ruleKey,
    category: rule.category,
    evidence: rule.evidence,
    weight: rule.weight,
    nameZh: rule.nameZh,
    nameEn: rule.nameEn,
    status,
    detailZh,
    detailEn,
  });
}

function valueOrDash(value) {
  return value === undefined || value === null || value === '' ? '—' : String(value);
}

function ipLabel(ip) {
  if (!ip) return '—';
  const code = ip.countryCode ? String(ip.countryCode).toUpperCase() : '';
  const name = ip.countryName ? String(ip.countryName) : '';
  if (name && code) return `${name} (${code})`;
  return name || code || '—';
}

function ipTypeLabel(type) {
  const key = typeof type === 'string' ? type.toLowerCase() : 'unknown';
  return {
    zh: TYPE_ZH[key] ?? TYPE_ZH.unknown,
    en: TYPE_EN[key] ?? TYPE_EN.unknown,
  };
}

function localeLanguages(env) {
  const list = [];
  if (typeof env.locale === 'string' && env.locale) list.push(env.locale);
  if (Array.isArray(env.languages)) {
    for (const lang of env.languages) {
      if (typeof lang === 'string' && lang) list.push(lang);
    }
  }
  return [...new Set(list)].slice(0, 12);
}

/**
 * Evaluate the local signals into a 0–100 simulated risk score.
 *
 * @param {object} input
 * @param {{timezone?: string|null, offsetMinutes?: number|null, locale?: string|null, languages?: string[]}} input.env
 * @param {object|null} input.ip normalized IP data or null
 * @param {{total:number, han:number, latin:number, ratio:number, windowDays:number}|null} input.language
 * @param {object} input.settings normalized settings
 * @param {{lastCountry?: string|null, lastSeenAt?: number}|null} input.previousIp
 * @param {number} [input.now]
 */
export function evaluate(input) {
  const { env = {}, ip = null, language = null, settings, previousIp = null, now = Date.now() } = input ?? {};
  const checks = [];
  const checkFlags = settings?.checks ?? {};
  const languageCfg = settings?.language ?? { windowDays: 30, minChars: 20, minRatio: 0.2 };
  const hasIp = !!(ip && (ip.ip || ip.countryCode || ip.timezone || ip.type));

  if (checkFlags.ipGeo) {
    if (!hasIp || !ip.countryCode) {
      push(checks, 'ipGeo', 'unknown', '未获取到出口 IP 的归属地', 'No exit-IP geolocation available');
    } else {
      const code = String(ip.countryCode).toUpperCase();
      const label = ipLabel(ip);
      if (UNSUPPORTED_REGIONS.has(code)) {
        push(checks, 'ipGeo', 'hit', `出口 IP 归属地：${label}`, `Exit IP geolocation: ${label}`);
      } else {
        push(checks, 'ipGeo', 'pass', `出口 IP 归属地：${label}`, `Exit IP geolocation: ${label}`);
      }
    }
  }

  if (checkFlags.ipQuality) {
    if (!hasIp) {
      push(checks, 'ipHosting', 'unknown', '未获取到出口 IP 类型', 'No exit-IP type available');
      push(checks, 'ipProxy', 'unknown', '未获取到出口 IP 类型', 'No exit-IP type available');
      push(checks, 'ipRisk', 'unknown', '未获取到 IP 风险信息', 'No IP risk information available');
    } else {
      const type = typeof ip.type === 'string' ? ip.type.toLowerCase() : 'unknown';
      const flags = ip.flags && typeof ip.flags === 'object' ? ip.flags : {};
      const typeKlass = ipTypeLabel(type);
      const hasTypeInfo = type !== 'unknown';

      const hosting = flags.hosting === true || type === 'hosting' || type === 'datacenter';
      if (hosting) {
        push(checks, 'ipHosting', 'hit', `识别为${typeKlass.zh}${ip.asn ? `（ASN ${ip.asn}）` : ''}`, `Classified as ${typeKlass.en}${ip.asn ? ` (ASN ${ip.asn})` : ''}`);
      } else if (hasTypeInfo || typeof flags.hosting === 'boolean') {
        push(checks, 'ipHosting', 'pass', `类型：${typeKlass.zh}${ip.asn ? `（ASN ${ip.asn}）` : ''}`, `Type: ${typeKlass.en}${ip.asn ? ` (ASN ${ip.asn})` : ''}`);
      } else {
        push(checks, 'ipHosting', 'unknown', '提供方未返回 IP 类型', 'Provider did not return an IP type');
      }

      const proxy = flags.proxy === true || flags.vpn === true || flags.tor === true || flags.relay === true || type === 'proxy' || type === 'vpn' || type === 'tor' || type === 'relay';
      const unknownProxyFlags = !['proxy', 'vpn', 'tor', 'relay'].some((k) => typeof flags[k] === 'boolean');
      if (proxy) {
        const marks = [];
        if (flags.proxy === true) marks.push('proxy');
        if (flags.vpn === true) marks.push('vpn');
        if (flags.tor === true) marks.push('tor');
        if (flags.relay === true) marks.push('relay');
        if (!marks.length) marks.push(type);
        push(checks, 'ipProxy', 'hit', `识别为代理/中转类出口（${marks.join(', ')}）`, `Classified as a proxy/relay exit (${marks.join(', ')})`);
      } else if (hasTypeInfo || !unknownProxyFlags) {
        push(checks, 'ipProxy', 'pass', '未识别为代理/VPN/Tor 出口', 'Not identified as a proxy, VPN or Tor exit');
      } else {
        push(checks, 'ipProxy', 'unknown', '提供方未返回代理标记', 'Provider did not return proxy flags');
      }

      const riskScore = Number.isFinite(ip.riskScore) ? ip.riskScore : null;
      const riskFlag = typeof ip.riskFlag === 'boolean' ? ip.riskFlag : null;
      if (riskScore === null && riskFlag === null) {
        push(checks, 'ipRisk', 'unknown', '提供方未返回 IP 风险评分', 'Provider did not return an IP risk score');
      } else {
        const risky = riskFlag === true || (riskScore !== null && riskScore >= IP_RISK_THRESHOLD);
        const detailPartsZh = [];
        const detailPartsEn = [];
        if (riskScore !== null) {
          detailPartsZh.push(`风险评分 ${riskScore}/100`);
          detailPartsEn.push(`risk score ${riskScore}/100`);
        }
        if (riskFlag === true) {
          detailPartsZh.push('已标记为高风险');
          detailPartsEn.push('flagged high risk');
        } else if (riskFlag === false) {
          detailPartsZh.push('未标记高风险');
          detailPartsEn.push('not flagged');
        }
        push(
          checks,
          'ipRisk',
          risky ? 'hit' : 'pass',
          risky ? `IP 风险偏高（${detailPartsZh.join('，')}）` : `IP 风险未见异常（${detailPartsZh.join('，')}）`,
          risky ? `Elevated IP risk (${detailPartsEn.join(', ')})` : `No elevated IP risk (${detailPartsEn.join(', ')})`,
        );
      }
    }
  }

  if (checkFlags.timezone) {
    if (!hasIp || !ip.countryCode) {
      push(checks, 'timezone', 'unknown', '未获取到出口 IP，无法比对时区', 'No exit-IP data to compare timezone');
    } else {
      const ipOffset = Number.isFinite(ip.offsetMinutes) ? ip.offsetMinutes : timeZoneOffsetMinutes(ip.timezone);
      const envOffset = Number.isFinite(env.offsetMinutes) ? env.offsetMinutes : timeZoneOffsetMinutes(env.timezone);
      if (ipOffset === null || envOffset === null) {
        push(checks, 'timezone', 'unknown', '系统时区或 IP 时区信息缺失', 'System or IP timezone is missing');
      } else {
        const diff = Math.abs(ipOffset - envOffset);
        const detailZh = `系统时区 ${valueOrDash(env.timezone)}（${formatOffset(envOffset)}） vs 出口 IP 时区 ${valueOrDash(ip.timezone || ipLabel(ip))}（${formatOffset(ipOffset)}）`;
        const detailEn = `System timezone ${valueOrDash(env.timezone)} (${formatOffset(envOffset)}) vs exit-IP timezone ${valueOrDash(ip.timezone || ipLabel(ip))} (${formatOffset(ipOffset)})`;
        if (diff >= TZ_MISMATCH_MINUTES) {
          push(checks, 'timezone', 'hit', `${detailZh}，相差约 ${Math.floor(diff / 60)} 小时`, `${detailEn}, about ${Math.floor(diff / 60)}h apart`);
        } else {
          push(checks, 'timezone', 'pass', detailZh, detailEn);
        }
      }
    }
  }

  if (checkFlags.locale) {
    const langs = localeLanguages(env);
    if (!langs.length) {
      push(checks, 'locale', 'unknown', '未获取到浏览器/系统语言', 'No browser/system languages available');
    } else {
      const zh = langs.find((lang) => /^zh(?:[-_]|$)/i.test(lang));
      const detailZh = `语言偏好：${langs.join(', ')}`;
      const detailEn = `Language preferences: ${langs.join(', ')}`;
      push(checks, 'locale', zh ? 'hit' : 'pass', detailZh, detailEn);
    }
  }

  if (checkFlags.language) {
    const total = language && Number.isFinite(language.total) ? language.total : 0;
    const ratio = language && Number.isFinite(language.ratio) ? language.ratio : 0;
    const minChars = Number(languageCfg.minChars) || 20;
    const minRatio = Number(isFinite(languageCfg.minRatio) ? languageCfg.minRatio : 0.2);
    if (total < minChars) {
      push(
        checks,
        'language',
        'unknown',
        `样本不足（已统计 ${total} 字，至少需要 ${minChars} 字）`,
        `Not enough samples (${total} chars counted, ${minChars} required)`,
      );
    } else {
      const detailZh = `中文占比 ${(ratio * 100).toFixed(1)}%（汉字 ${language.han} / 汉字+拉丁字母 ${total}，最近 ${language.windowDays ?? languageCfg.windowDays} 天）`;
      const detailEn = `Chinese share ${(ratio * 100).toFixed(1)}% (Han ${language.han} / Han+Latin ${total}, last ${language.windowDays ?? languageCfg.windowDays} days)`;
      push(checks, 'language', ratio >= minRatio ? 'hit' : 'pass', detailZh, detailEn);
    }
  }

  if (checkFlags.ipChange) {
    if (!hasIp || !ip.countryCode) {
      push(checks, 'ipChange', 'unknown', '未获取到出口 IP，无法比较历史', 'No exit IP available for comparison');
    } else {
      const code = String(ip.countryCode).toUpperCase();
      if (!previousIp || !previousIp.lastCountry || !previousIp.lastSeenAt) {
        push(checks, 'ipChange', 'unknown', '首次记录出口地区，暂无历史可比', 'First recorded exit region; no history to compare');
      } else if (now - previousIp.lastSeenAt > 24 * 60 * 60 * 1000) {
        push(checks, 'ipChange', 'pass', '距上次成功检测超过 24 小时，不计跳变', 'More than 24h since the last successful check; no change counted');
      } else if (String(previousIp.lastCountry).toUpperCase() !== code) {
        push(
          checks,
          'ipChange',
          'hit',
          `出口地区在 24 小时内由 ${String(previousIp.lastCountry).toUpperCase()} 变为 ${code}`,
          `Exit region changed from ${String(previousIp.lastCountry).toUpperCase()} to ${code} within 24h`,
        );
      } else {
        push(checks, 'ipChange', 'pass', `出口地区与上次相同（${code}）`, `Exit region unchanged (${code})`);
      }
    }
  }

  const strictness = settings?.strictness && THRESHOLDS[settings.strictness] !== undefined ? settings.strictness : 'standard';

  // Standard (Gemini) treats unknown IP type/reputation checks as hits.
  // The other tiers keep unknown as "not a hit".
  if (strictness === 'standard') {
    for (const check of checks) {
      if (check.category !== 'ipQuality' || check.status !== 'unknown') continue;
      check.status = 'hit';
      check.unknownAsHit = true;
      check.detailZh = `${check.detailZh}（标准档：该项未知按命中计）`;
      check.detailEn = `${check.detailEn} (standard: unknown counts as a hit)`;
    }
  }

  const hitCategories = new Set(checks.filter((check) => check.status === 'hit').map((check) => check.category));
  hitCategories.delete('combo');
  const comboDetailZh = hitCategories.size
    ? `命中 ${hitCategories.size} 类信号：${[...hitCategories].map((c) => CATEGORY_ZH[c] ?? c).join('、')}`
    : '暂未有信号类别命中';
  const comboDetailEn = hitCategories.size
    ? `${hitCategories.size} signal categories hit: ${[...hitCategories].map((c) => CATEGORY_EN[c] ?? c).join(', ')}`
    : 'No signal categories hit yet';
  push(checks, 'combo', hitCategories.size >= 3 ? 'hit' : 'pass', comboDetailZh, comboDetailEn);

  const rawScore = checks.reduce((sum, check) => sum + (check.status === 'hit' ? check.weight : 0), 0);
  const score = Math.min(100, rawScore);
  const threshold = THRESHOLDS[strictness];
  const hits = checks.filter((check) => check.status === 'hit').map((check) => check.id);
  const unsupportedRegion = hits.includes('ip_geo');
  const thresholdBanned = score >= threshold;
  const banned = unsupportedRegion || thresholdBanned;
  const banReason = unsupportedRegion ? 'unsupported_region' : thresholdBanned ? 'score' : null;

  return {
    at: now,
    ruleVersion: RULE_VERSION,
    ruleDate: RULE_DATE,
    score,
    threshold,
    strictness,
    banned,
    banReason,
    hits,
    checks,
  };
}

/** Metadata for the settings page's evidence panel. */
export function rulesSnapshot() {
  return {
    ruleVersion: RULE_VERSION,
    ruleDate: RULE_DATE,
    thresholds: THRESHOLDS,
    unsupportedRegions: [...UNSUPPORTED_REGIONS],
    tzMismatchMinutes: TZ_MISMATCH_MINUTES,
    ipRiskThreshold: IP_RISK_THRESHOLD,
    rules: RULE_LIST,
  };
}
