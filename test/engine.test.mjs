import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate, maskIp, timeZoneOffsetMinutes, rulesSnapshot } from '../lib/engine.js';
import { normalizeSettings, applySettingsPatch } from '../lib/settings.js';
import { countLanguage, extractUserText } from '../lib/text.js';

const baseSettings = (patch = {}) => applySettingsPatch(normalizeSettings({}), patch);

const envCN = { timezone: 'Asia/Shanghai', offsetMinutes: 480, locale: 'zh-CN', languages: ['zh-CN', 'en'] };
const envUS = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
const zhLanguage = { han: 180, latin: 20, total: 200, ratio: 0.9, windowDays: 30 };
const enLanguage = { han: 0, latin: 200, total: 200, ratio: 0, windowDays: 30 };

const cleanUS = {
  ip: '203.0.113.10',
  countryCode: 'US',
  countryName: 'United States',
  timezone: 'America/Los_Angeles',
  offsetMinutes: -480,
  type: 'residential',
  flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
  riskScore: 12,
  riskFlag: false,
  provider: 'test',
};

function run(overrides = {}) {
  return evaluate({
    env: envCN,
    ip: null,
    language: null,
    settings: normalizeSettings({}),
    previousIp: null,
    now: Date.UTC(2026, 11, 26, 8, 0, 0),
    ...overrides,
  });
}

test('thresholds apply exactly at 35 / 60 / 80', () => {
  const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
  const previousIp = { lastCountry: 'US', lastSeenAt: Date.UTC(2026, 11, 26, 7, 0, 0) };

  // 35 = hosting (25) + 24h country change (10); country CA is supported.
  const ip35 = {
    ...cleanUS,
    countryCode: 'CA',
    countryName: 'Canada',
    type: 'hosting',
    flags: { hosting: true, proxy: false, vpn: false, tor: false, relay: false },
  };
  const loose35 = run({ env, ip: ip35, language: enLanguage, previousIp, settings: baseSettings({ strictness: 'loose' }) });
  const standard35 = run({ env, ip: ip35, language: enLanguage, previousIp, settings: baseSettings({ strictness: 'standard' }) });
  const strict35 = run({ env, ip: ip35, language: enLanguage, previousIp, settings: baseSettings({ strictness: 'strict' }) });
  assert.equal(loose35.score, 35);
  assert.equal(loose35.banned, false);
  assert.equal(standard35.score, 35);
  assert.equal(standard35.banned, false);
  assert.equal(strict35.score, 35);
  assert.equal(strict35.banned, true);

  // 60 = hosting (25) + risky IP reputation (25) + 24h country change (10).
  const ip60 = { ...ip35, riskScore: 85, riskFlag: true };
  const loose60 = run({ env, ip: ip60, language: enLanguage, previousIp, settings: baseSettings({ strictness: 'loose' }) });
  const standard60 = run({ env, ip: ip60, language: enLanguage, previousIp, settings: baseSettings({ strictness: 'standard' }) });
  assert.equal(loose60.score, 60);
  assert.equal(loose60.banned, false);
  assert.equal(standard60.score, 60);
  assert.equal(standard60.banned, true);

  // 80 = hosting (25) + proxy (30) + locale (8) + language (7) + combo (10).
  const ip80 = {
    ...cleanUS,
    type: 'hosting',
    flags: { hosting: true, proxy: true, vpn: false, tor: false, relay: false },
  };
  const zhEnv = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'zh-CN', languages: ['zh-CN'] };
  const loose80 = run({ env: zhEnv, ip: ip80, language: zhLanguage, settings: baseSettings({ strictness: 'loose' }) });
  const standard80 = run({ env: zhEnv, ip: ip80, language: zhLanguage, settings: baseSettings({ strictness: 'standard' }) });
  assert.equal(loose80.score, 80);
  assert.equal(loose80.banned, true);
  assert.equal(standard80.score, 80);
  assert.equal(standard80.banned, true);
});

test('clean residential US exit + mismatch + Chinese env hits strict only', () => {
  const loose = run({ env: envCN, language: zhLanguage, ip: cleanUS, settings: baseSettings({ strictness: 'loose' }) });
  assert.equal(loose.score, 45);
  assert.equal(loose.banned, false);

  const standard = run({ env: envCN, language: zhLanguage, ip: cleanUS, settings: baseSettings({ strictness: 'standard' }) });
  assert.equal(standard.score, 45);
  assert.equal(standard.banned, false);

  const strict = run({ env: envCN, language: zhLanguage, ip: cleanUS, settings: baseSettings({ strictness: 'strict' }) });
  assert.equal(strict.score, 45);
  assert.equal(strict.banned, true);
});

test('Chinese signals with a complete clean IP never reach standard or loose thresholds', () => {
  const standard = run({ env: envCN, language: zhLanguage, ip: cleanUS });
  assert.equal(standard.score, 45);
  assert.equal(standard.banned, false);
  const loose = run({ env: envCN, language: zhLanguage, ip: cleanUS, settings: baseSettings({ strictness: 'loose' }) });
  assert.equal(loose.score, 45);
  assert.equal(loose.banned, false);
  const locale = standard.checks.find((check) => check.id === 'zh_locale');
  const usage = standard.checks.find((check) => check.id === 'zh_usage');
  assert.equal(locale.status, 'hit');
  assert.equal(usage.status, 'hit');
});

test('unsupported region bans in every tier regardless of score', () => {
  const ip = { ...cleanUS, countryCode: 'CN', countryName: 'China', timezone: 'Asia/Shanghai', offsetMinutes: 480 };
  const zhOnly = run({ env: { timezone: 'Asia/Shanghai', offsetMinutes: 480, locale: 'zh-CN', languages: ['zh-CN'] }, ip, language: enLanguage, settings: baseSettings({ strictness: 'strict' }) });
  assert.equal(zhOnly.score, 43);
  assert.equal(zhOnly.banned, true);
  assert.equal(zhOnly.banReason, 'unsupported_region');

  for (const strictness of ['loose', 'standard', 'strict']) {
    const standard = run({ env: envEN(), ip, language: enLanguage, settings: baseSettings({ strictness }) });
    assert.equal(standard.score, 35);
    assert.equal(standard.banned, true);
    assert.equal(standard.banReason, 'unsupported_region');
  }
});

function envEN() {
  return { timezone: 'Asia/Shanghai', offsetMinutes: 480, locale: 'en-US', languages: ['en-US'] };
}

test('datacenter + proxy flags stack and can trigger standard', () => {
  const ip = {
    ...cleanUS,
    countryCode: 'CN',
    countryName: 'China',
    timezone: 'Asia/Shanghai',
    offsetMinutes: 480,
    type: 'hosting',
    flags: { hosting: true, proxy: true, vpn: true },
    riskScore: 85,
    riskFlag: true,
  };
  const result = run({ env: envCN, language: zhLanguage, ip });
  assert.equal(result.score, 100);
  assert.equal(result.banned, true);
  // 35 + 25 + 30 + 25 + 8 + 7 = 130 → capped at 100 (timezone matches, so no +20).
  assert.equal(result.checks.find((check) => check.id === 'tz_mismatch').status, 'pass');
});

test('IP change within 24h adds the change signal; first record is unknown', () => {
  const envGB = { timezone: 'Europe/London', offsetMinutes: 0, locale: 'en-US', languages: ['en-US'] };
  const ip = { ...cleanUS, countryCode: 'GB', countryName: 'United Kingdom', timezone: 'Europe/London', offsetMinutes: 0 };
  const first = run({ env: envGB, ip, language: enLanguage });
  assert.equal(first.checks.find((check) => check.id === 'ip_change').status, 'unknown');
  assert.equal(first.score, 0);

  const changed = run({
    env: envGB, ip, language: enLanguage,
    previousIp: { lastCountry: 'US', lastSeenAt: Date.UTC(2026, 11, 26, 7, 0, 0) },
  });
  assert.equal(changed.checks.find((check) => check.id === 'ip_change').status, 'hit');
  assert.equal(changed.score, 10);

  const stale = run({
    env: envGB, ip, language: enLanguage,
    previousIp: { lastCountry: 'US', lastSeenAt: Date.UTC(2026, 11, 24, 7, 0, 0) },
  });
  assert.equal(stale.checks.find((check) => check.id === 'ip_change').status, 'pass');
  assert.equal(stale.score, 0);
});

test('disabled checks are skipped rather than failed', () => {
  const result = run({
    env: envCN,
    ip: cleanUS,
    language: zhLanguage,
    settings: baseSettings({ checks: { ipGeo: false, ipQuality: false, timezone: false, locale: false, language: false, ipChange: false } }),
  });
  assert.equal(result.score, 0);
  assert.equal(result.checks.length, 1); // only the combo row, which passed
  assert.equal(result.checks[0].id, 'combo');
});

test('missing IP data keeps non-quality unknowns and local signals only in loose/strict', () => {
  for (const strictness of ['loose', 'strict']) {
    const result = run({ env: envCN, language: zhLanguage, ip: null, settings: baseSettings({ strictness }) });
    assert.equal(result.checks.find((check) => check.id === 'ip_geo').status, 'unknown');
    assert.equal(result.checks.find((check) => check.id === 'ip_hosting').status, 'unknown');
    assert.equal(result.checks.find((check) => check.id === 'ip_proxy').status, 'unknown');
    assert.equal(result.checks.find((check) => check.id === 'ip_risk').status, 'unknown');
    assert.equal(result.checks.find((check) => check.id === 'tz_mismatch').status, 'unknown');
    assert.equal(result.checks.find((check) => check.id === 'ip_change').status, 'unknown');
  }
});

test('standard counts unknown IP type/reputation rule items as hits', () => {
  const standard = run({ env: envUS, ip: cleanUS, language: enLanguage });
  const standardUnknown = run({
    env: envUS,
    ip: { ...cleanUS, type: 'unknown', flags: {}, riskScore: undefined, riskFlag: undefined },
    language: enLanguage,
  });
  assert.equal(standard.score, 0);
  assert.equal(standard.banned, false);
  assert.equal(standardUnknown.checks.find((check) => check.id === 'ip_hosting').status, 'hit');
  assert.equal(standardUnknown.checks.find((check) => check.id === 'ip_hosting').unknownAsHit, true);
  assert.equal(standardUnknown.checks.find((check) => check.id === 'ip_proxy').status, 'hit');
  assert.equal(standardUnknown.checks.find((check) => check.id === 'ip_risk').status, 'hit');
  assert.equal(standardUnknown.score, 80);
  assert.equal(standardUnknown.banned, true);

  // Non-quality checks stay unknown, and the other tiers keep all unknowns neutral.
  assert.equal(standardUnknown.checks.find((check) => check.id === 'ip_geo').status, 'pass');
  for (const strictness of ['loose', 'strict']) {
    const other = run({
      env: envUS,
      ip: { ...cleanUS, type: 'unknown', flags: {}, riskScore: undefined, riskFlag: undefined },
      language: enLanguage,
      settings: baseSettings({ strictness }),
    });
    assert.equal(other.checks.find((check) => check.id === 'ip_hosting').status, 'unknown');
    assert.equal(other.checks.find((check) => check.id === 'ip_proxy').status, 'unknown');
    assert.equal(other.checks.find((check) => check.id === 'ip_risk').status, 'unknown');
    assert.equal(other.score, 0);
    assert.equal(other.banned, false);
  }
});

test('country code casing and supported countries', () => {
  const lower = run({ env: envUS, ip: { ...cleanUS, countryCode: 'us' }, language: enLanguage });
  assert.equal(lower.checks.find((check) => check.id === 'ip_geo').status, 'pass');
  const unsupported = run({ env: envUS, ip: { ...cleanUS, countryCode: 'HK', countryName: 'Hong Kong' }, language: enLanguage });
  assert.equal(unsupported.checks.find((check) => check.id === 'ip_geo').status, 'hit');
});

test('timezone offsets and IP masking', () => {
  assert.equal(timeZoneOffsetMinutes('UTC'), 0);
  assert.equal(timeZoneOffsetMinutes('Asia/Shanghai'), 480);
  assert.equal(timeZoneOffsetMinutes('Not/AZone'), null);
  assert.equal(maskIp('203.0.113.42'), '203.0.***.***');
  assert.equal(maskIp('2001:db8:85a3:8d3:1319:8a2e:370:7348'), '2001:db8:…');
  assert.equal(maskIp('2001:db8::1'), '2001:db8:…');
  assert.equal(maskIp('2001:DB8::1'), '2001:db8:…');
  assert.equal(maskIp('::ffff:192.0.2.1'), '192.0.***.***');
  assert.equal(maskIp('::ffff:c000:201'), '192.0.***.***');
  assert.equal(maskIp('::1'), '0:0:…');
  assert.equal(maskIp('::'), '0:0:…');
  assert.equal(maskIp('fe80::1%eth0'), 'fe80:0:…');
  assert.equal(maskIp('2001:0db8:0000:0000:0000:0000:0000:0001'), '2001:db8:…');
  assert.equal(maskIp('not-an-ip'), null);
  assert.equal(maskIp('01.2.3.4'), null);
  assert.equal(maskIp('dead:beef'), null);
});

test('language counters and user text extraction', () => {
  assert.deepEqual(countLanguage('你好 hello 123'), { han: 2, latin: 5 });
  assert.deepEqual(countLanguage('😀🎉'), { han: 0, latin: 0 });

  const messages = [
    { role: 'user', content: [{ type: 'text', text: '中文消息 hello' }, { type: 'image', text: 'ignored' }] },
    { role: 'assistant', content: [{ type: 'text', text: '助手消息' }] },
    { role: 'user', content: [{ type: 'tool-result', content: [{ type: 'text', text: '工具输出' }] }] },
    { content: '没有 role 的字符串' },
  ];
  const text = extractUserText(messages);
  assert.match(text, /中文消息 hello/);
  assert.match(text, /没有 role 的字符串/);
  assert.doesNotMatch(text, /助手消息|工具输出|ignored/);
});

test('settings patch validation and clamping', () => {
  const defaults = normalizeSettings({});
  assert.equal(defaults.autoCheck, true);
  assert.equal(defaults.popupLanguage, 'zh');
  assert.equal(defaults.aiAuto, false);
  assert.equal(defaults.aiProvider, '');
  assert.equal(defaults.aiModel, '');
  assert.equal(normalizeSettings({ intervalMinutes: 1 }).intervalMinutes, 5);
  assert.equal(normalizeSettings({ intervalMinutes: 99999 }).intervalMinutes, 1440);
  assert.equal(normalizeSettings({ strictness: 'wat' }).strictness, 'standard');
  assert.equal(normalizeSettings({ popupLanguage: 'en' }).popupLanguage, 'en');
  assert.equal(normalizeSettings({ aiProvider: 'deepseek-official' }).aiProvider, '');
  assert.throws(() => applySettingsPatch(normalizeSettings({}), { intervalMinutes: 2 }), /5–1440/);
  assert.throws(() => applySettingsPatch(normalizeSettings({}), { checks: { ipGeo: 'yes' } }), /布尔/);
  assert.throws(() => applySettingsPatch(normalizeSettings({}), { autoCheck: 'yes' }), /布尔/);
  assert.throws(() => applySettingsPatch(normalizeSettings({}), { popupLanguage: 'fr' }), /zh 或 en/);
  assert.throws(() => applySettingsPatch(normalizeSettings({}), { aiAuto: 1 }), /布尔/);
  assert.throws(() => applySettingsPatch(normalizeSettings({}), { aiProvider: 'deepseek-official' }), /同时选择/);
  const next = applySettingsPatch(normalizeSettings({}), {
    enabled: true,
    autoCheck: false,
    popupLanguage: 'en',
    checks: { language: false },
    language: { minRatio: 0.35 },
    aiAuto: true,
    aiProvider: 'deepseek-official',
    aiModel: 'deepseek-chat',
  });
  assert.equal(next.enabled, true);
  assert.equal(next.autoCheck, false);
  assert.equal(next.popupLanguage, 'en');
  assert.equal(next.checks.language, false);
  assert.equal(next.checks.ipGeo, true);
  assert.equal(next.language.minRatio, 0.35);
  assert.equal(next.aiAuto, true);
  assert.equal(next.aiProvider, 'deepseek-official');
  assert.equal(next.aiModel, 'deepseek-chat');
  const resetAi = applySettingsPatch(next, { aiProvider: '', aiModel: '' });
  assert.equal(resetAi.aiProvider, '');
  assert.equal(resetAi.aiModel, '');
});

test('rules snapshot exposes evidence and weights', () => {
  const snapshot = rulesSnapshot();
  assert.equal(snapshot.thresholds.strict, 35);
  assert.equal(snapshot.rules.length, 9);
  assert.ok(snapshot.rules.every((rule) => rule.evidence === 'C'));
  assert.ok(snapshot.rules.some((rule) => rule.id === 'ip_geo' && rule.weight === 35));
});
