import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS } from '../lib/settings.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function loadStrings(src) {
  const match = src.match(/const STRINGS = (\{[\s\S]*?\n    \});/);
  assert.ok(match, 'STRINGS table found');
  return vm.runInNewContext(`(${match[1]})`, {});
}

function loadFormatSubmitted(src) {
  const start = src.indexOf('function formatSubmitted(');
  const end = src.indexOf('\n    function formatEstimated(', start);
  assert.ok(start >= 0 && end > start, 'formatSubmitted found');
  const code = src.slice(start, end);
  return vm.runInNewContext(`${code}\nformatSubmitted`, {});
}

test('Settings page copy: renamed title, tier labels, disclaimer and save controls', () => {
  const src = read('client.js');
  const strings = loadStrings(src);
  assert.equal(strings.nav[0], '安全审查（超认真版）');
  assert.equal(strings.title[0], '安全审查（超认真版）');
  assert.match(strings['det.strictnessLoose'][0], /宽松（GPT）/);
  assert.match(strings['det.strictnessStandard'][0], /标准（Gemini）/);
  assert.match(strings['det.strictnessStrict'][0], /严格（Claude）/);
  assert.match(strings['det.strictnessHint'][0], /未知项按命中计/);
  assert.match(strings['det.strictnessHint'][0], /地区不支持/);
  assert.match(strings.disclaimer[0], /官方不一定通过/);
  assert.match(strings.disclaimer[0], /官方大概率也通不过/);
  assert.equal(strings['cfg.save'][0], '保存配置');
  assert.match(strings['ai.defaultOption'][0], /新会话默认/);
  assert.match(strings['ai.auto'][0], /自动 AI 评估/);
  assert.equal(strings['det.autoCheck'][0], '自动检测');
  assert.equal(strings['report.get'][0], '获取IP报告');
  assert.equal(strings['data.reset'][0], '恢复默认设置');
  assert.match(strings['data.resetConfirmText'][0], /AI 自动评估关闭/);
  assert.match(src, /h\(DataCard, \{ s, t, onClear: clearData, onResetSettings: resetSettings, otherBusy: ui\.checking \|\| ui\.reportBusy \}\)/);
  assert.match(src, /controller\.resetSettings\(\)/);
  assert.match(strings['data.clearConfirmText'][0], /关闭“启用检测”/);
  assert.match(strings['data.clearConfirmText'][0], /不会自动重新检测/);

  // The settings page is pinned to zh; popups bind through translationFor.
  assert.match(src, /const lang = 'zh';/);
  assert.match(src, /const t = translationFor\(popupLang\);/);
  assert.match(src, /const configT = /);
  assert.match(src, /className: 'cbs-savebar'/);
  assert.match(src, /settingsPatchFrom\(draft\)/);
  assert.match(src, /onClick: onGetReport/);
  assert.match(src, /cbs-ov-action-duo/);
  assert.match(src, /className: 'cbs-disclaimer'/);
  assert.match(src, /cbs-ov-card cbs-report/);
});

test('Detection and first-open check are enabled by default and can be toggled', () => {
  assert.equal(DEFAULT_SETTINGS.enabled, true);
  assert.equal(DEFAULT_SETTINGS.autoCheck, true);
  assert.equal(DEFAULT_SETTINGS.checkOnOpen, true);
  const src = read('client.js');
  const strings = loadStrings(src);
  assert.match(strings['det.checkOnOpen'][0], /打开 DSH 时立即检测/);
  assert.ok(src.includes('checkOnOpen: cfg.checkOnOpen'));
  // Controller starts on module load, fetches /state, and runs due auto checks.
  assert.match(src, /function start\(\) \{[\s\S]*?refresh\(\);/);
  assert.match(src, /const res = await request\('\/state'\);\s*syncServerClock\(res\);\s*emit\(\{ server: res, error: null \}\);\s*if \(!ui\.rules\) refreshRules\(\);\s*maybeAutoCheck\(\);/);
  assert.match(src, /const hostNow = Date\.now\(\) \+ serverOffsetMs;/);
  assert.match(src, /const elapsedDue = s\.lastCheckAt\s*\?\s*hostNow - s\.lastCheckAt >= intervalMs\s*:\s*monoNow\(\) - openedAt >= intervalMs;/);
  // No previous check means it is due immediately when checkOnOpen is on, gated by enabled + autoCheck.
  assert.match(src, /!s\.settings\.enabled \|\|\s*s\.settings\.autoCheck === false/);
  assert.match(src, /const firstOpenDue = !s\.lastCheckAt && s\.settings\.checkOnOpen !== false;/);
  assert.match(src, /if \(firstOpenDue \|\| elapsedDue\) performCheck\(\{ auto: true \}\);/);
  assert.match(src, /status\.waitForInterval/);
  // Client forwards the host epoch so stale in-flight results are rejected.
  assert.match(src, /expectedEpoch: s\.epoch/);
  // Clear invalidates in-flight client work and does not auto-recheck.
  assert.match(src, /checkSeq \+= 1;/);
  assert.match(src, /emit\(\{ checking: false, reportBusy: false \}\);/);
  assert.match(strings['data.clearConfirmText'][1], /disables detection/);
  // The toggle exists in DetectionCard and is disabled when automatic checks are off.
  assert.match(src, /t\('det\.checkOnOpen'\)/);
  assert.match(src, /onChange: \(value\) => onChange\(\{ checkOnOpen: value \}\)/);
  // The reset-settings action calls the host endpoint without clearing data.
  assert.match(src, /request\('\/settings\/reset'/);
  assert.match(src, /async function resetSettings\(\)/);
});

test('Pure Chinese mail copy and the appeal submission date include a real month', () => {
  const src = read('client.js');
  const strings = loadStrings(src);
  for (const key of [
    'banMail.subject', 'banMail.hello', 'banMail.bodyPre', 'banMail.bodyPost',
    'banMail.after', 'banMail.bullet', 'banMail.button', 'banMail.more',
    'banMail.regards', 'banMail.team',
  ]) {
    const [zh, en] = strings[key];
    assert.match(zh, /[\u4e00-\u9fff]/, `${key} zh is Chinese`);
    assert.notEqual(zh, en, `${key} zh differs from en`);
    assert.doesNotMatch(zh, /^[A-Za-z][A-Za-z\s',.]*$/, `${key} zh is not English prose`);
  }

  const formatSubmitted = loadFormatSubmitted(src);
  const local = new Date(2026, 11, 26, 17, 4, 0).getTime();
  assert.equal(formatSubmitted(local, 'zh'), '12月26日 17:04');
  assert.doesNotMatch(formatSubmitted(local, 'zh'), /^\d{4}日/);
  assert.match(formatSubmitted(local, 'en'), /Dec 26/);
});

test('Client safeguards: lazy model list, showFull reset, single-source hint and bounded /check body', () => {
  const src = read('client.js');
  const strings = loadStrings(src);

  // L-C: opening settings must not trigger GET/POST /ai/options on mount.
  assert.equal(/useEffect\(\(\) => \{\s*refreshAiOptions\(\);/.test(src), false);
  assert.match(src, /const \[aiOptionsLoading, setAiOptionsLoading\] = useState\(false\)/);
  assert.match(src, /controller\.peekAiOptions\(\)/);
  assert.match(src, /controller\.getAiOptions\(true\)/);
  assert.match(src, /async function getAiOptions\(force\)/);
  assert.match(src, /request\('\/ai\/options',\s*\{\s*method: 'POST',\s*body: \{\},/s);
  assert.match(strings['ai.modelNotLoaded'][0], /刷新模型/);
  assert.match(src, /t\('ai\.modelNotLoaded'\)/);

  // L-F: a fresh IP/check timestamp resets the explicit "show full IP" consent.
  assert.match(src, /const ip = s\.ip;\s*useEffect\(\(\) => \{[\s\S]{0,220}?setShowFull\(false\);[\s\S]{0,80}?\}, \[ip\?\.ip, ip\?\.checkedAt\]\);/);

  // L-A: a single-source result is made visible in the UI.
  assert.match(src, /ip\.consensus === 'single'/);
  assert.match(src, /t\('ip\.singleSource'\)/);
  assert.match(strings['ip.singleSource'][0], /交叉确认/);

  // M-B: auto-check failures keep a backoff gate independent of refresh() clearing ui.error.
  assert.match(src, /if \(autoBackoffUntil && hostNow < autoBackoffUntil\) return;/);
  assert.match(src, /if \(isAuto\) noteAutoBackoff\(\);/);
  assert.match(src, /function resetAutoBackoff\(\)/);

  // M-A: client-side preflight before /check, with a 64 KB cap.
  assert.match(src, /const MAX_CHECK_BODY_BYTES = 64 \* 1024;/);
  assert.match(src, /if \(bodyBytes > MAX_CHECK_BODY_BYTES\) throw new Error\(t\('err\.tooLarge'\)\);/);
  assert.match(strings['err.tooLarge'][0], /未发送/);

  // L-B: server-snapshot application no longer resets unrelated operation flags.
  assert.match(src, /function applyServer\(res, patch\)/);
  assert.equal(src.includes('emit({ server: res, error: null, checking: false, reportBusy: false });'), false);
  assert.match(src, /applyServer\(final, \{ checking: false \}\);/);
  assert.match(src, /applyServer\(res, \{ reportBusy: false \}\);/);
});
