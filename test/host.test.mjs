import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { apply } from '../index.js';

function makeContext(services = {}) {
  const disposers = [];
  const warnings = [];
  const listeners = new Map();
  const routeBox = {};
  const connection = services.connection === undefined
    ? { requestRejection: () => undefined }
    : services.connection;
  const ctx = {
    logger: { warn: (...args) => warnings.push(args) },
    get(name) {
      return services[name];
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    on(name, listener) {
      listeners.set(name, listener);
    },
    inject(deps, callback) {
      const wantsWeb = deps.includes('webServer');
      const needsConnection = deps.includes('connection');
      if (!wantsWeb || (needsConnection && !connection)) return;
      callback({
        effect(fn) {
          const dispose = fn();
          if (typeof dispose === 'function') disposers.push(dispose);
        },
        webServer: {
          register(route) {
            routeBox.route = route;
            return () => {};
          },
        },
        connection: connection || undefined,
      });
    },
  };
  return {
    ctx,
    routeBox,
    warnings,
    listeners,
    dispose() {
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          /* best effort */
        }
      }
    },
  };
}

async function callRoute(route, method, pathname, body, headers = {}) {
  const bytes = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')];
  const req = Readable.from(bytes);
  req.method = method;
  req.url = pathname;
  req.headers = {
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...headers,
  };
  const res = {
    status: 0,
    headers: {},
    text: '',
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers || {};
    },
    end(text) {
      this.text = text === undefined ? '' : String(text);
      this.writableEnded = true;
    },
  };
  await route.handler(req, res);
  let json = null;
  try {
    json = JSON.parse(res.text);
  } catch {
    /* leave null */
  }
  return { status: res.status, json, text: res.text, headers: res.headers };
}

test('Host: state, settings, language counting, ban, appeal timer, ack, clear', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-test-'));
  process.env.DSH_HOME = tempHome;
  const harness = makeContext();
  try {
    apply(harness.ctx);
    const route = harness.routeBox.route;
    assert.ok(route, 'webServer route registered');
    assert.equal(route.kind, 'prefix');
    assert.equal(route.path, '/api/claude-ban-sim');
    assert.equal(route.auth, 'required');
    const base = '/api/claude-ban-sim';

    let response = await callRoute(route, 'GET', `${base}/state`);
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
    assert.equal(response.json.screen, 'none');
    assert.equal(response.json.settings.enabled, true);
    assert.equal(response.json.settings.autoCheck, true);
    assert.equal(response.json.settings.checkOnOpen, true);
    assert.equal(response.json.settings.popupLanguage, 'zh');
    assert.equal(response.json.settings.aiAuto, false);
    assert.equal(response.json.language.total, 0);

    response = await callRoute(route, 'GET', `${base}/rules`);
    assert.equal(response.status, 200);
    assert.equal(response.json.rules.length, 9);

    response = await callRoute(route, 'POST', `${base}/settings`, { enabled: true, strictness: 'loose', intervalMinutes: 120 });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, true);
    assert.equal(response.json.settings.intervalMinutes, 120);
    assert.equal(response.json.settings.strictness, 'loose');

    response = await callRoute(route, 'POST', `${base}/settings`, { intervalMinutes: 2 });
    assert.equal(response.status, 400);
    assert.equal(response.json.ok, false);

    response = await callRoute(route, 'POST', `${base}/settings`, { checkOnOpen: 'no' });
    assert.equal(response.status, 400);
    assert.equal(response.json.ok, false);

    // Chinese usage counts only while detection is enabled and language check is on.
    const preStep = harness.listeners.get('agent/pre-step');
    assert.equal(typeof preStep, 'function');
    const zhMessage = {
      id: 'msg-zh-1',
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: '这是一段用于测试中文语言统计的较长消息，确保汉字数量超过二十个字符。' }],
    };
    const topAgent = { session: { header: {} } };
    const nextEnter = async (messages) => ({ kind: 'enter', messages });
    await preStep({ agent: topAgent, messages: [zhMessage] }, () => nextEnter([zhMessage]));
    // Replaying the same id does not double count.
    await preStep({ agent: topAgent, messages: [zhMessage] }, () => nextEnter([zhMessage]));

    response = await callRoute(route, 'GET', `${base}/state`);
    const totalAfterZh = response.json.language.total;
    assert.ok(totalAfterZh >= 20, `expected >=20 chars, got ${totalAfterZh}`);
    assert.equal(response.json.language.han, totalAfterZh);
    let snapshotHan = response.json.language.han;

    // Runtime-injected user-role messages and subagent prompts must not be counted.
    const chineseSample = '这是一段不应被计入语言统计的注入消息样本，测试过滤规则是否正确。';
    const injected = [
      { source: { kind: 'agent-instructions' }, id: 'msg-injected-instructions', header: {}, text: chineseSample },
      { source: { kind: 'user' }, id: 'msg-injected-subagent', header: { origin: 'subagent', parentSession: 'parent-1' }, text: chineseSample },
      { source: { kind: 'subagent-settled' }, id: 'msg-injected-notice', header: {}, text: chineseSample },
      { source: { kind: 'model-selection' }, id: 'msg-injected-model', header: {}, text: chineseSample },
    ];
    for (const item of injected) {
      const message = {
        id: item.id,
        role: 'user',
        source: item.source,
        content: [{ type: 'text', text: item.text }],
      };
      const agent = { session: { header: item.header } };
      await preStep({ agent, messages: [message] }, () => nextEnter([message]));
    }
    response = await callRoute(route, 'GET', `${base}/state`);
    assert.equal(response.json.language.han, snapshotHan, 'injected messages do not change language counts');

    // A user-created fork may carry parentSession without subagent origin and
    // must still count real user messages in the top-level session.
    const forkMessage = {
      id: 'msg-user-fork',
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: '这是一段来自用户 fork 会话的真实消息，应当继续计入语言统计样本。' }],
    };
    await preStep(
      { agent: { session: { header: { parentSession: 'parent-chat' } } }, messages: [forkMessage] },
      () => nextEnter([forkMessage]),
    );
    response = await callRoute(route, 'GET', `${base}/state`);
    assert.ok(response.json.language.han > snapshotHan, 'forked session user message is counted');
    snapshotHan = response.json.language.han;

    // Settings-only reset keeps recorded data and restores defaults.
    response = await callRoute(route, 'POST', `${base}/settings`, {
      enabled: false,
      autoCheck: false,
      checkOnOpen: false,
      intervalMinutes: 120,
      strictness: 'loose',
      popupLanguage: 'en',
      aiAuto: true,
      aiProvider: 'provider-x',
      aiModel: 'model-x',
    });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, false);
    assert.equal(response.json.settings.popupLanguage, 'en');
    response = await callRoute(route, 'POST', `${base}/settings/reset`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, true);
    assert.equal(response.json.settings.autoCheck, true);
    assert.equal(response.json.settings.checkOnOpen, true);
    assert.equal(response.json.settings.intervalMinutes, 60);
    assert.equal(response.json.settings.strictness, 'standard');
    assert.equal(response.json.settings.popupLanguage, 'zh');
    assert.equal(response.json.settings.aiAuto, false);
    assert.equal(response.json.settings.aiProvider, '');
    assert.equal(response.json.settings.aiModel, '');
    assert.equal(response.json.language.han, snapshotHan);
    // Restore loose for the next non-banning check; other settings stay at defaults.
    response = await callRoute(route, 'POST', `${base}/settings`, { strictness: 'loose' });
    assert.equal(response.status, 200);

    const envCN = { timezone: 'Asia/Shanghai', offsetMinutes: 480, locale: 'zh-CN', languages: ['zh-CN', 'en'] };
    const ipPayload = {
      ok: true,
      data: {
        ip: '198.51.100.7',
        countryCode: 'CN',
        countryName: 'China',
        city: 'Shanghai',
        timezone: 'Asia/Shanghai',
        offsetMinutes: 480,
        asn: 'AS4134',
        org: 'Chinanet',
        type: 'hosting',
        flags: { hosting: true, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 80,
        riskFlag: true,
        provider: 'unit-test',
        sources: [
          { id: 'netcoffee', name: 'Net.Coffee', ok: true, error: null },
          { id: 'ipure', name: 'IPure', ok: false, error: 'needs key' },
        ],
      },
      outbound: [{ host: 'ip-test.invalid', status: 200, ok: true, at: Date.now() }],
    };

    // A non-banning check under loose: unknown IP quality stays neutral there.
    response = await callRoute(route, 'POST', `${base}/check`, {
      env: { timezone: 'Asia/Shanghai', offsetMinutes: 480, locale: 'en-US', languages: ['en-US'] },
      ip: { ok: false, error: 'simulated provider outage' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.json.screen, 'none');
    assert.equal(response.json.lastResult.ipOk, false);
    assert.equal(response.json.lastResult.ipError, 'simulated provider outage');
    assert.ok(response.json.lastResult.score < response.json.lastResult.threshold);

    // Restore the standard tier before the supported-signals test (CN still forces a ban).
    response = await callRoute(route, 'POST', `${base}/settings`, { strictness: 'standard' });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.strictness, 'standard');

    response = await callRoute(route, 'POST', `${base}/check`, { env: envCN, ip: ipPayload });
    assert.equal(response.status, 200);
    assert.equal(response.json.screen, 'banned');
    assert.ok(response.json.banned && response.json.banned.refId.startsWith('TS-'));
    assert.equal(response.json.banned.reason, 'unsupported_region');
    assert.equal(response.json.lastResult.banned, true);
    assert.equal(response.json.lastResult.banReason, 'unsupported_region');
    assert.ok(response.json.lastResult.score <= 100);
    assert.equal(response.json.ip.masked, '198.51.***.***');
    assert.equal(response.json.ip.sources.length, 2);
    assert.deepEqual(response.json.ip.sources[0], { id: 'netcoffee', name: 'Net.Coffee', ok: true, error: null });
    assert.equal(response.json.ip.sources[1].ok, false);
    assert.equal(response.json.ip.sources[1].error, 'needs key');
    assert.equal(response.json.historyCount, 2);
    assert.equal(response.json.outbound[0].host, 'ip-test.invalid');
    const bannedRef = response.json.banned.refId;

    // While banned, a new check is ignored (does not replace the ban).
    response = await callRoute(route, 'POST', `${base}/check`, { env: envCN, ip: { ok: false, error: 'x' } });
    assert.equal(response.json.banned.refId, bannedRef);

    // Dismiss, then reopen.
    response = await callRoute(route, 'POST', `${base}/dismiss`, {});
    assert.equal(response.json.overlayDismissed, true);
    response = await callRoute(route, 'POST', `${base}/reopen`, {});
    assert.equal(response.json.overlayDismissed, false);

    response = await callRoute(route, 'POST', `${base}/appeal`, {});
    assert.equal(response.json.screen, 'appeal');
    assert.ok(response.json.banned.appealAt > 0);
    // Ack before review settles must not clear the ban.
    response = await callRoute(route, 'POST', `${base}/ack`, {});
    assert.equal(response.json.screen, 'appeal');
    assert.notEqual(response.json.banned, null);

    // The simulated review completes after REVIEW_SIM_MS (6s).
    await new Promise((resolve) => setTimeout(resolve, 6400));
    response = await callRoute(route, 'GET', `${base}/state`);
    assert.equal(response.json.screen, 'restored');
    assert.ok(response.json.banned.restoredAt > 0);

    response = await callRoute(route, 'POST', `${base}/ack`, {});
    assert.equal(response.json.screen, 'none');
    assert.equal(response.json.banned, null);
    assert.equal(response.json.lastResult.banned, true);

    // Clear removes the state file, resets data and settings, and turns detection off.
    const stateFile = path.join(tempHome, 'claude-ban-sim', 'state.json');
    assert.equal(fs.existsSync(stateFile), true);
    response = await callRoute(route, 'POST', `${base}/clear`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.screen, 'none');
    assert.equal(response.json.settings.enabled, false);
    assert.equal(response.json.settings.autoCheck, true);
    assert.equal(response.json.settings.checkOnOpen, true);
    assert.equal(response.json.lastCheckAt, 0);
    assert.equal(response.json.language.total, 0);
    assert.equal(response.json.historyCount, 0);
    assert.equal(response.json.ip, null);
    assert.equal(fs.existsSync(stateFile), false);

    // With detection disabled (the post-clear default), messages are not counted.
    response = await callRoute(route, 'POST', `${base}/settings`, { enabled: false });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, false);
    const disabledMessage = {
      id: 'msg-zh-2',
      role: 'user',
      source: { kind: 'user' },
      content: '这是禁用检测后不应统计的中文消息，超过二十个字符的样本内容。',
    };
    await preStep({ agent: topAgent, messages: [disabledMessage] }, () =>
      nextEnter([disabledMessage]),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    response = await callRoute(route, 'GET', `${base}/state`);
    assert.equal(response.json.language.total, 0);

    assert.equal(harness.warnings.length, 0, `unexpected warnings: ${JSON.stringify(harness.warnings)}`);
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: plugin API calls connection admission before any handler', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-auth-test-'));
  process.env.DSH_HOME = tempHome;
  const harness = makeContext({
    connection: {
      requestRejection(req) {
        if (req.headers.cookie !== 'session=ok') return 401;
        if (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:58735') return 403;
        return undefined;
      },
    },
  });
  try {
    apply(harness.ctx);
    const route = harness.routeBox.route;
    assert.ok(route, 'route registered with connection service present');
    const base = '/api/claude-ban-sim';
    const stateFile = path.join(tempHome, 'claude-ban-sim', 'state.json');

    // No Cookie: 401 before the route can read or mutate anything.
    let response = await callRoute(route, 'GET', `${base}/state`);
    assert.equal(response.status, 401);
    assert.equal(response.json.error, 'unauthorized');

    // Wrong Origin: 403 from the connection Host/Origin fence.
    response = await callRoute(route, 'GET', `${base}/state`, undefined, {
      cookie: 'session=ok',
      origin: 'https://attacker.example',
    });
    assert.equal(response.status, 403);
    assert.equal(response.json.error, 'forbidden');

    // A valid request can persist state.
    response = await callRoute(route, 'POST', `${base}/settings`, { enabled: true }, { cookie: 'session=ok' });
    assert.equal(response.status, 200);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
    assert.match(response.headers['content-type'], /^application\/json/);
    assert.equal(fs.existsSync(stateFile), true);

    // Unauthenticated clear is refused and does not delete local state.
    response = await callRoute(route, 'POST', `${base}/clear`, {}, {});
    assert.equal(response.status, 401);
    assert.equal(fs.existsSync(stateFile), true);

    // JSON Content-Type is enforced for POST bodies.
    response = await callRoute(
      route,
      'POST',
      `${base}/clear`,
      {},
      { cookie: 'session=ok', 'content-type': 'text/plain' },
    );
    assert.equal(response.status, 415);
    assert.equal(fs.existsSync(stateFile), true);

    // Authenticated JSON request succeeds and clears the file.
    response = await callRoute(route, 'POST', `${base}/clear`, {}, { cookie: 'session=ok' });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, false);
    assert.equal(fs.existsSync(stateFile), false);
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: API route is not registered when connection auth is unavailable', () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-noauth-test-'));
  process.env.DSH_HOME = tempHome;
  const harness = makeContext({ connection: null });
  try {
    apply(harness.ctx);
    assert.equal(harness.routeBox.route, undefined, 'fail closed without connection service');
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: auto checks respect the interval, stale epochs are rejected, invalid IP is not ipOk', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-guard-test-'));
  process.env.DSH_HOME = tempHome;
  const harness = makeContext();
  try {
    apply(harness.ctx);
    const route = harness.routeBox.route;
    const base = '/api/claude-ban-sim';
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    const ipPayload = {
      ok: true,
      data: {
        ip: '198.51.100.7',
        countryCode: 'US',
        countryName: 'United States',
        timezone: 'America/Los_Angeles',
        offsetMinutes: -480,
        asn: 'AS64500',
        org: 'Example ISP',
        type: 'residential',
        flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 10,
        riskFlag: false,
        provider: 'unit-test',
      },
    };

    let response = await callRoute(route, 'POST', `${base}/check`, { env, ip: ipPayload, auto: true });
    assert.equal(response.status, 200);
    assert.equal(response.json.checkRejected, undefined);
    const firstCheckAt = response.json.lastCheckAt;
    assert.ok(firstCheckAt > 0);
    const epochBeforeSettings = response.json.epoch;

    // Same auto check before the interval is rejected and changes nothing.
    response = await callRoute(route, 'POST', `${base}/check`, { env, ip: ipPayload, auto: true });
    assert.equal(response.json.checkRejected, true);
    assert.equal(response.json.lastCheckAt, firstCheckAt);

    // Manual checks are not blocked by the automatic-check guard.
    await new Promise((resolve) => setTimeout(resolve, 5));
    response = await callRoute(route, 'POST', `${base}/check`, { env, ip: ipPayload, auto: false });
    assert.equal(response.json.checkRejected, undefined);
    assert.ok(response.json.lastCheckAt > firstCheckAt);

    // Saving settings increments epoch; an in-flight check from the old epoch is ignored.
    response = await callRoute(route, 'POST', `${base}/settings`, { intervalMinutes: 30 });
    assert.equal(response.status, 200);
    const currentEpoch = response.json.epoch;
    assert.notEqual(currentEpoch, epochBeforeSettings);
    const lastCheckAtBeforeStale = response.json.lastCheckAt;
    response = await callRoute(route, 'POST', `${base}/check`, {
      env,
      ip: ipPayload,
      auto: false,
      expectedEpoch: epochBeforeSettings,
    });
    assert.equal(response.json.checkRejected, true);
    assert.equal(response.json.lastCheckAt, lastCheckAtBeforeStale);

    // A payload with an invalid IP must not be reported as a successful IP check.
    response = await callRoute(route, 'POST', `${base}/check`, {
      env,
      ip: { ok: true, data: { ip: '01.2.3.4', countryCode: 'US' } },
      auto: false,
      expectedEpoch: currentEpoch,
    });
    assert.equal(response.status, 200);
    assert.equal(response.json.lastResult.ipOk, false);
    assert.match(response.json.lastResult.ipError, /IP 检测/);
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: clear stays disabled across a restart via an empty marker; manual check clears it', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-clear-marker-test-'));
  process.env.DSH_HOME = tempHome;
  const dataDir = path.join(tempHome, 'claude-ban-sim');
  const stateFile = path.join(dataDir, 'state.json');
  const markerFile = path.join(dataDir, '.cleared');
  const first = makeContext();
  let second = null;
  try {
    apply(first.ctx);
    const base = '/api/claude-ban-sim';
    let response = await callRoute(first.routeBox.route, 'POST', `${base}/clear`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, false);
    assert.equal(fs.existsSync(stateFile), false);
    assert.equal(fs.existsSync(markerFile), true);
    assert.equal(fs.statSync(markerFile).size, 0);
    first.dispose();
    // dispose after clear must not recreate the state file.
    assert.equal(fs.existsSync(stateFile), false);

    second = makeContext();
    apply(second.ctx);
    response = await callRoute(second.routeBox.route, 'GET', `${base}/state`);
    assert.equal(response.json.settings.enabled, false, 'restart stays disabled after clear');
    assert.equal(fs.existsSync(stateFile), false, 'viewing state does not write a file');
    assert.equal(fs.existsSync(markerFile), true);

    response = await callRoute(second.routeBox.route, 'POST', `${base}/check`, {
      env: { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] },
      ip: {
        ok: true,
        data: {
          ip: '198.51.100.7', countryCode: 'US', countryName: 'United States',
          timezone: 'America/Los_Angeles', offsetMinutes: -480, asn: 'AS64500', org: 'Example ISP',
          type: 'residential', flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
          riskScore: 10, riskFlag: false, provider: 'unit-test',
        },
      },
      auto: false,
    });
    assert.equal(response.status, 200);
    assert.equal(response.json.lastResult.ipOk, true);
    assert.equal(response.json.settings.enabled, false, 'manual check does not silently enable detection');
    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(fs.existsSync(markerFile), false, 'normal save clears the clear-marker');
  } finally {
    if (second) second.dispose();
    first.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: AI options and report use the default model, override, cache and failure fallback', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-ai-test-'));
  process.env.DSH_HOME = tempHome;
  const calls = [];
  let mode = 'ok';
  const llm = {
    listProviders() {
      return [
        { id: 'default-provider', name: 'Default Provider' },
        { id: 'override-provider', name: 'Override Provider' },
      ];
    },
    async listModels(provider) {
      if (provider === 'default-provider') return [{ id: 'default-model', name: 'Default Model' }];
      if (provider === 'override-provider') return [{ id: 'override-model', name: 'Override Model' }];
      return [];
    },
    async resolveModelInfo() {
      return { reasoning: { efforts: [{ id: 'high' }, { id: 'off' }] } };
    },
    stream(options) {
      calls.push(options);
      return (async function* () {
        if (mode === 'error') {
          yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'AUTH' } } };
          return;
        }
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: 'Assessment for ' };
        yield { type: 'text-delta', index: 0, text: 'masked IP.' };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'block fallback' } };
        yield { type: 'finish', reason: { kind: 'success' } };
      })();
    },
  };
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }),
  };
  const harness = makeContext({ llm, agentDefaultModel });
  try {
    apply(harness.ctx);
    const route = harness.routeBox.route;
    const base = '/api/claude-ban-sim';

    let response = await callRoute(route, 'POST', `${base}/ai/options`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.available, true);
    assert.deepEqual(response.json.defaultRoute, { provider: 'default-provider', model: 'default-model' });
    assert.deepEqual(response.json.providers.map((provider) => provider.id), ['default-provider', 'override-provider']);
    assert.equal(response.json.providers[0].models[0].id, 'default-model');

    response = await callRoute(route, 'POST', `${base}/settings`, { strictness: 'loose', popupLanguage: 'en' });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.popupLanguage, 'en');

    const ipPayload = {
      ok: true,
      data: {
        ip: '198.51.100.7',
        countryCode: 'US',
        countryName: 'United States',
        timezone: 'America/Los_Angeles',
        offsetMinutes: -480,
        asn: 'AS64500',
        org: 'Example ISP',
        type: 'residential',
        flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 10,
        riskFlag: false,
        provider: 'unit-test',
      },
    };
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    response = await callRoute(route, 'POST', `${base}/check`, { env, ip: ipPayload });
    assert.equal(response.json.lastResult.banned, false);

    response = await callRoute(route, 'POST', `${base}/report`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.report.open, true);
    assert.equal(response.json.report.language, 'en');
    assert.equal(response.json.report.provider, 'default-provider');
    assert.equal(response.json.report.model, 'default-model');
    assert.equal(response.json.report.text, 'Assessment for masked IP.');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].provider, 'default-provider');
    assert.equal(calls[0].model, 'default-model');
    assert.equal(calls[0].reasoningEffort, 'off');
    assert.match(calls[0].system, /Security Review/);
    assert.equal(calls[0].messages[0].role, 'user');
    const prompt = calls[0].messages[0].content[0].text;
    assert.ok(prompt.includes('198.51.***.***'));
    assert.equal(prompt.includes('198.51.100.7'), false);

    // Dismiss and reopen reuses the report for this check without another model call.
    response = await callRoute(route, 'POST', `${base}/report/dismiss`, {});
    assert.equal(response.json.report.open, false);
    response = await callRoute(route, 'POST', `${base}/report`, {});
    assert.equal(response.json.report.open, true);
    assert.equal(calls.length, 1);

    response = await callRoute(route, 'POST', `${base}/settings`, {
      aiProvider: 'override-provider',
      aiModel: 'override-model',
    });
    assert.equal(response.status, 200);
    response = await callRoute(route, 'POST', `${base}/report`, { force: true });
    assert.equal(response.status, 200);
    assert.equal(response.json.report.provider, 'override-provider');
    assert.equal(response.json.report.model, 'override-model');
    assert.equal(calls.length, 2);

    mode = 'error';
    response = await callRoute(route, 'POST', `${base}/report`, { force: true });
    assert.equal(response.status, 200);
    assert.equal(response.json.report.errorCode, 'ai_error');
    assert.equal(response.json.report.text, null);
    assert.equal(response.json.report.open, true);
    assert.equal(calls.length, 3);

    response = await callRoute(route, 'POST', `${base}/clear`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.report, null);
    assert.equal(harness.warnings.length, 0, `unexpected warnings: ${JSON.stringify(harness.warnings)}`);
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: report skips unknown reasoning IDs, caps runaway streams and never persists errorDetail', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-stream-test-'));
  process.env.DSH_HOME = tempHome;
  const calls = [];
  const llm = {
    async resolveModelInfo() {
      return { reasoning: { efforts: [{ id: 'none' }, { id: 'auto' }] } };
    },
    stream(options) {
      calls.push(options);
      return (async function* () {
        yield { type: 'text-delta', text: '汉'.repeat(30000) };
        yield { type: 'finish', reason: { kind: 'success' } };
      })();
    },
  };
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }),
  };
  const harness = makeContext({ llm, agentDefaultModel });
  try {
    apply(harness.ctx);
    const route = harness.routeBox.route;
    const base = '/api/claude-ban-sim';
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    const ip = {
      ok: true,
      data: {
        ip: '198.51.100.7', countryCode: 'US', countryName: 'United States',
        timezone: 'America/Los_Angeles', offsetMinutes: -480, asn: 'AS64500', org: 'Example ISP',
        type: 'residential', flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 10, riskFlag: false, provider: 'unit-test',
      },
    };
    let response = await callRoute(route, 'POST', `${base}/check`, { env, ip });
    assert.equal(response.json.lastResult.ipOk, true);
    response = await callRoute(route, 'POST', `${base}/report`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.report.errorCode, null);
    assert.equal(response.json.report.text.length, 12000);
    assert.equal(Object.prototype.hasOwnProperty.call(response.json.report, 'errorDetail'), false);
    assert.equal(calls.length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'reasoningEffort'), false);
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: only report-affecting settings cancel an in-flight AI report', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-report-settings-test-'));
  process.env.DSH_HOME = tempHome;
  const calls = [];
  const gates = [];
  const llm = {
    stream(options) {
      calls.push(options);
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      gates.push(release);
      return (async function* () {
        yield { type: 'text-delta', text: `report-${calls.length}-start` };
        await gate;
        yield { type: 'text-delta', text: '-end' };
        yield { type: 'finish', reason: { kind: 'success' } };
      })();
    },
  };
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }),
  };
  let harness = null;
  let pending = null;
  try {
    harness = makeContext({ llm, agentDefaultModel });
    apply(harness.ctx);
    const route = harness.routeBox.route;
    const base = '/api/claude-ban-sim';
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    const ip = {
      ok: true,
      data: {
        ip: '198.51.100.7', countryCode: 'US', countryName: 'United States',
        timezone: 'America/Los_Angeles', offsetMinutes: -480, asn: 'AS64500', org: 'Example ISP',
        type: 'residential', flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 10, riskFlag: false, provider: 'unit-test',
      },
    };
    let response = await callRoute(route, 'POST', `${base}/check`, { env, ip });
    assert.equal(response.json.lastResult.ipOk, true);

    const waitForCalls = async (count) => {
      for (let i = 0; i < 500 && calls.length < count; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      assert.equal(calls.length, count);
    };

    // Unrelated setting saves (strictness) must not cancel or drop the report.
    pending = callRoute(route, 'POST', `${base}/report`, {});
    await waitForCalls(1);
    response = await callRoute(route, 'POST', `${base}/settings`, { strictness: 'loose' });
    assert.equal(response.status, 200);
    gates[0]();
    response = await pending;
    pending = null;
    assert.equal(response.status, 200);
    assert.equal(response.json.report.errorCode, null);
    assert.equal(response.json.report.text, 'report-1-start-end');
    assert.equal(response.json.report.language, 'zh');
    const first = response.json.report;

    // Changing popupLanguage is report-relevant: abort and keep the previous report.
    pending = callRoute(route, 'POST', `${base}/report`, { force: true });
    await waitForCalls(2);
    response = await callRoute(route, 'POST', `${base}/settings`, { popupLanguage: 'en' });
    assert.equal(response.status, 200);
    gates[1]();
    response = await pending;
    pending = null;
    assert.equal(response.status, 200);
    assert.equal(response.json.report.text, first.text);
    assert.equal(response.json.report.language, 'zh');

    // Changing the AI route is report-relevant too.
    pending = callRoute(route, 'POST', `${base}/report`, { force: true });
    await waitForCalls(3);
    response = await callRoute(route, 'POST', `${base}/settings`, { aiProvider: 'p', aiModel: 'm' });
    assert.equal(response.status, 200);
    gates[2]();
    response = await pending;
    pending = null;
    assert.equal(response.status, 200);
    assert.equal(response.json.report.text, first.text);
    assert.equal(response.json.report.model, first.model);
    assert.equal(calls.length, 3);
  } finally {
    for (const release of gates) release();
    if (pending) await pending.catch(() => {});
    if (harness) harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host (L-C): GET model options has no side effect; POST is guarded and discovers models', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-ai-options-test-'));
  process.env.DSH_HOME = tempHome;
  let modelCalls = 0;
  const llm = {
    listProviders() {
      return [{ id: 'p1', name: 'Provider 1' }];
    },
    listModels(provider) {
      modelCalls += 1;
      assert.equal(provider, 'p1');
      return [{ id: 'm1', name: 'Model 1' }];
    },
    stream() {
      return null;
    },
  };
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'p1', model: 'm1' }),
  };
  const harness = makeContext({ llm, agentDefaultModel });
  let denied = null;
  try {
    apply(harness.ctx);
    const base = '/api/claude-ban-sim';
    let response = await callRoute(harness.routeBox.route, 'GET', `${base}/ai/options`);
    assert.equal(response.status, 405);
    assert.equal(modelCalls, 0, 'simple same-site/cross-site GET must not call provider listModels');

    response = await callRoute(harness.routeBox.route, 'POST', `${base}/ai/options`, {});
    assert.equal(response.status, 200);
    assert.equal(modelCalls, 1);
    assert.deepEqual(response.json.providers, [
      { id: 'p1', name: 'Provider 1', models: [{ id: 'm1', name: 'Model 1' }] },
    ]);

    denied = makeContext({
      llm,
      agentDefaultModel,
      connection: { requestRejection: () => 401 },
    });
    apply(denied.ctx);
    response = await callRoute(denied.routeBox.route, 'POST', `${base}/ai/options`, {});
    assert.equal(response.status, 401);
    assert.equal(modelCalls, 1, 'unauthenticated POST must not discover models');
  } finally {
    if (denied) denied.dispose();
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host (L-E): the AI prompt redacts IPv4/IPv6 embedded in provider strings while local state stays intact', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-prompt-redaction-test-'));
  process.env.DSH_HOME = tempHome;
  const calls = [];
  const llm = {
    stream(options) {
      calls.push(options);
      return (async function* () {
        yield { type: 'text-delta', text: 'Redacted assessment.' };
        yield { type: 'finish', reason: { kind: 'success' } };
      })();
    },
  };
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }),
  };
  const harness = makeContext({ llm, agentDefaultModel });
  try {
    apply(harness.ctx);
    const base = '/api/claude-ban-sim';
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    const ip = {
      ok: true,
      data: {
        ip: '198.51.100.7',
        countryCode: 'US',
        countryName: 'United States 203.0.113.10',
        city: 'City 2001:db8::1',
        region: 'Region [fe80::1%eth0]',
        timezone: 'America/Los_Angeles',
        offsetMinutes: -480,
        asn: 'AS64500',
        org: 'Org ::ffff:192.0.2.1',
        isp: 'ISP 203.0.113.11',
        type: 'residential',
        flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 10,
        riskFlag: false,
        consensus: 'single',
        provider: 'unit-test',
      },
    };
    let response = await callRoute(harness.routeBox.route, 'POST', `${base}/check`, { env, ip });
    assert.equal(response.status, 200);
    assert.equal(response.json.lastResult.ipOk, true);
    response = await callRoute(harness.routeBox.route, 'POST', `${base}/report`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.report.errorCode, null);
    assert.equal(calls.length, 1);
    const prompt = calls[0].messages[0].content[0].text;
    for (const raw of [
      '203.0.113.10', '203.0.113.11', '2001:db8::1', 'fe80::1', '192.0.2.1', '198.51.100.7',
    ]) {
      assert.equal(prompt.includes(raw), false, `AI prompt leaked ${raw}`);
    }
    assert.ok(prompt.includes('203.0.***.***'));
    assert.ok(prompt.includes('2001:db8:…'));
    assert.ok(prompt.includes('192.0.***.***'));

    // The local snapshot is the UI copy and still keeps the full IP/raw provider strings.
    response = await callRoute(harness.routeBox.route, 'GET', `${base}/state`);
    assert.equal(response.json.ip.ip, '198.51.100.7');
    assert.equal(response.json.ip.countryName, 'United States 203.0.113.10');
    assert.equal(response.json.ip.consensus, 'single');
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host (L-D): dispose aborts an in-flight AI report and blocks any later state write', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-dispose-test-'));
  process.env.DSH_HOME = tempHome;
  const calls = [];
  const signals = [];
  const gates = [];
  const llm = {
    stream(options) {
      calls.push(options);
      signals.push(options.signal);
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      gates.push(release);
      return (async function* () {
        yield { type: 'text-delta', text: 'partial' };
        await gate;
        yield { type: 'text-delta', text: '-tail' };
        yield { type: 'finish', reason: { kind: 'success' } };
      })();
    },
  };
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }),
  };
  const harness = makeContext({ llm, agentDefaultModel });
  let pending = null;
  let disposed = false;
  try {
    apply(harness.ctx);
    const base = '/api/claude-ban-sim';
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    const ip = {
      ok: true,
      data: {
        ip: '198.51.100.7', countryCode: 'US', countryName: 'United States',
        timezone: 'America/Los_Angeles', offsetMinutes: -480, asn: 'AS64500', org: 'Example ISP',
        type: 'residential', flags: { hosting: false, proxy: false, vpn: false, tor: false, relay: false },
        riskScore: 10, riskFlag: false, provider: 'unit-test',
      },
    };
    let response = await callRoute(harness.routeBox.route, 'POST', `${base}/check`, { env, ip });
    assert.equal(response.json.lastResult.ipOk, true);
    const stateFile = path.join(tempHome, 'claude-ban-sim', 'state.json');
    pending = callRoute(harness.routeBox.route, 'POST', `${base}/report`, {});
    for (let i = 0; i < 500 && calls.length < 1; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.equal(calls.length, 1);
    assert.ok(signals[0], 'stream received an abort signal');

    harness.dispose();
    disposed = true;
    assert.equal(signals[0].aborted, true, 'dispose must abort the in-flight AI report');
    const afterDispose = fs.readFileSync(stateFile, 'utf8');

    await Promise.race([
      pending,
      new Promise((_, reject) => setTimeout(() => reject(new Error('report route did not settle after dispose')), 1000)),
    ]);
    pending = null;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fs.readFileSync(stateFile, 'utf8'), afterDispose, 'disposed task rewrote state.json');

    gates[0]();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fs.readFileSync(stateFile, 'utf8'), afterDispose, 'late task rewrote state.json after dispose');
  } finally {
    for (const release of gates) release();
    if (pending) await pending.catch(() => {});
    if (!disposed) harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('Host: unknown routes and malformed bodies answer with JSON errors', async () => {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-ban-sim-test-'));
  process.env.DSH_HOME = tempHome;
  const harness = makeContext();
  try {
    apply(harness.ctx);
    const route = harness.routeBox.route;
    let response = await callRoute(route, 'GET', '/api/claude-ban-sim/nope');
    assert.equal(response.status, 404);
    assert.equal(response.json.ok, false);

    const req = Readable.from([Buffer.from('{bad json', 'utf8')]);
    req.method = 'POST';
    req.url = '/api/claude-ban-sim/check';
    req.headers = { 'content-type': 'application/json' };
    const res = {
      status: 0, text: '', writableEnded: false, destroyed: false, headers: {},
      writeHead(status) { this.status = status; },
      end(text) { this.text = String(text || ''); this.writableEnded = true; },
    };
    await route.handler(req, res);
    assert.equal(res.status, 400);
    assert.equal(JSON.parse(res.text).ok, false);
  } finally {
    harness.dispose();
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});
