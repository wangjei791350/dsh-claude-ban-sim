/** Settings defaults and validation for dsh-claude-ban-sim. */

export const CHECK_KEYS = Object.freeze([
  'ipGeo',
  'ipQuality',
  'timezone',
  'locale',
  'language',
  'ipChange',
]);

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  autoCheck: true,
  checkOnOpen: true,
  intervalMinutes: 60,
  strictness: 'standard',
  popupLanguage: 'zh',
  checks: Object.freeze({
    ipGeo: true,
    ipQuality: true,
    timezone: true,
    locale: true,
    language: true,
    ipChange: true,
  }),
  language: Object.freeze({
    windowDays: 30,
    minChars: 20,
    minRatio: 0.2,
  }),
  aiAuto: false,
  aiProvider: '',
  aiModel: '',
});

const STRICTNESS = new Set(['loose', 'standard', 'strict']);

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const checksSrc = src.checks && typeof src.checks === 'object' && !Array.isArray(src.checks) ? src.checks : {};
  const langSrc = src.language && typeof src.language === 'object' && !Array.isArray(src.language) ? src.language : {};
  const checks = {};
  for (const key of CHECK_KEYS) {
    checks[key] = typeof checksSrc[key] === 'boolean' ? checksSrc[key] : DEFAULT_SETTINGS.checks[key];
  }
  const aiProvider = typeof src.aiProvider === 'string' ? src.aiProvider.trim().slice(0, 120) : '';
  const aiModel = typeof src.aiModel === 'string' ? src.aiModel.trim().slice(0, 200) : '';
  const aiPairValid = (aiProvider !== '') === (aiModel !== '');
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_SETTINGS.enabled,
    autoCheck: typeof src.autoCheck === 'boolean' ? src.autoCheck : DEFAULT_SETTINGS.autoCheck,
    checkOnOpen: typeof src.checkOnOpen === 'boolean' ? src.checkOnOpen : DEFAULT_SETTINGS.checkOnOpen,
    intervalMinutes: clampInt(src.intervalMinutes, 5, 1440, DEFAULT_SETTINGS.intervalMinutes),
    strictness: STRICTNESS.has(src.strictness) ? src.strictness : DEFAULT_SETTINGS.strictness,
    popupLanguage: src.popupLanguage === 'en' ? 'en' : 'zh',
    checks,
    language: {
      windowDays: clampInt(langSrc.windowDays, 1, 90, DEFAULT_SETTINGS.language.windowDays),
      minChars: clampInt(langSrc.minChars, 1, 5000, DEFAULT_SETTINGS.language.minChars),
      minRatio: clampNumber(langSrc.minRatio, 0, 1, DEFAULT_SETTINGS.language.minRatio),
    },
    aiAuto: typeof src.aiAuto === 'boolean' ? src.aiAuto : DEFAULT_SETTINGS.aiAuto,
    aiProvider: aiPairValid ? aiProvider : '',
    aiModel: aiPairValid ? aiModel : '',
  };
}

/**
 * Apply a validated partial settings patch.
 * Throws an Error with a user-facing (zh) message on invalid input.
 */
export function applySettingsPatch(current, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('设置内容无效');
  }
  const base = normalizeSettings(current);
  const merged = {
    ...base,
    checks: { ...base.checks },
    language: { ...base.language },
  };

  if ('enabled' in patch) {
    if (typeof patch.enabled !== 'boolean') throw new Error('enabled 必须是布尔值');
    merged.enabled = patch.enabled;
  }
  if ('autoCheck' in patch) {
    if (typeof patch.autoCheck !== 'boolean') throw new Error('autoCheck 必须是布尔值');
    merged.autoCheck = patch.autoCheck;
  }
  if ('checkOnOpen' in patch) {
    if (typeof patch.checkOnOpen !== 'boolean') throw new Error('checkOnOpen 必须是布尔值');
    merged.checkOnOpen = patch.checkOnOpen;
  }
  if ('intervalMinutes' in patch) {
    const n = Number(patch.intervalMinutes);
    if (!Number.isFinite(n)) throw new Error('检测间隔必须是数字');
    if (n < 5 || n > 1440) throw new Error('检测间隔必须在 5–1440 分钟之间');
    merged.intervalMinutes = Math.round(n);
  }
  if ('strictness' in patch) {
    if (!STRICTNESS.has(patch.strictness)) throw new Error('严格度只能是 loose / standard / strict');
    merged.strictness = patch.strictness;
  }
  if ('popupLanguage' in patch) {
    if (patch.popupLanguage !== 'zh' && patch.popupLanguage !== 'en') {
      throw new Error('弹窗语言只能是 zh 或 en');
    }
    merged.popupLanguage = patch.popupLanguage;
  }
  if ('aiAuto' in patch) {
    if (typeof patch.aiAuto !== 'boolean') throw new Error('aiAuto 必须是布尔值');
    merged.aiAuto = patch.aiAuto;
  }
  if ('aiProvider' in patch) {
    if (typeof patch.aiProvider !== 'string') throw new Error('AI 服务商必须是字符串');
    const provider = patch.aiProvider.trim();
    if (provider.length > 120) throw new Error('AI 服务商名称过长');
    merged.aiProvider = provider;
  }
  if ('aiModel' in patch) {
    if (typeof patch.aiModel !== 'string') throw new Error('AI 模型必须是字符串');
    const model = patch.aiModel.trim();
    if (model.length > 200) throw new Error('AI 模型名称过长');
    merged.aiModel = model;
  }
  if ((merged.aiProvider === '') !== (merged.aiModel === '')) {
    throw new Error('AI 服务商和模型需要同时选择，或同时留空以跟随默认');
  }
  if ('checks' in patch) {
    if (!patch.checks || typeof patch.checks !== 'object' || Array.isArray(patch.checks)) {
      throw new Error('检测项目必须是对象');
    }
    for (const key of CHECK_KEYS) {
      if (key in patch.checks) {
        if (typeof patch.checks[key] !== 'boolean') throw new Error(`检测项目 ${key} 必须是布尔值`);
        merged.checks[key] = patch.checks[key];
      }
    }
  }
  if ('language' in patch) {
    if (!patch.language || typeof patch.language !== 'object' || Array.isArray(patch.language)) {
      throw new Error('语言统计设置必须是对象');
    }
    const l = patch.language;
    if ('windowDays' in l) {
      const n = Number(l.windowDays);
      if (!Number.isFinite(n) || n < 1 || n > 90) throw new Error('统计窗口必须在 1–90 天之间');
      merged.language.windowDays = Math.round(n);
    }
    if ('minChars' in l) {
      const n = Number(l.minChars);
      if (!Number.isFinite(n) || n < 1 || n > 5000) throw new Error('最少样本字数必须在 1–5000 之间');
      merged.language.minChars = Math.round(n);
    }
    if ('minRatio' in l) {
      const n = Number(l.minRatio);
      if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error('中文占比阈值必须在 0–1 之间');
      merged.language.minRatio = n;
    }
  }
  return normalizeSettings(merged);
}
