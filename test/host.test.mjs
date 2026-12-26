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
      if (deps.includes('webServer')) {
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
        });
      }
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

async function callRoute(route, method, pathname, body) {
  const bytes = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')];
  const req = Readable.from(bytes);
  req.method = method;
  req.url = pathname;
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
  return { status: res.status, json, text: res.text };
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
      content: [{ type: 'text', text: '这是一段用于测试中文语言统计的较长消息，确保汉字数量超过二十个字符。' }],
    };
    const nextEnter = async (messages) => ({ kind: 'enter', messages });
    await preStep({ messages: [zhMessage] }, () => nextEnter([zhMessage]));
    // Replaying the same id does not double count.
    await preStep({ messages: [zhMessage] }, () => nextEnter([zhMessage]));

    response = await callRoute(route, 'GET', `${base}/state`);
    const totalAfterZh = response.json.language.total;
    assert.ok(totalAfterZh >= 20, `expected >=20 chars, got ${totalAfterZh}`);
    assert.equal(response.json.language.han, totalAfterZh);
    const snapshotHan = response.json.language.han;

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

    // Clear removes the state file, resets data and settings.
    const stateFile = path.join(tempHome, 'claude-ban-sim', 'state.json');
    assert.equal(fs.existsSync(stateFile), true);
    response = await callRoute(route, 'POST', `${base}/clear`, {});
    assert.equal(response.status, 200);
    assert.equal(response.json.screen, 'none');
    assert.equal(response.json.settings.enabled, true);
    assert.equal(response.json.settings.checkOnOpen, true);
    assert.equal(response.json.lastCheckAt, 0);
    assert.equal(response.json.language.total, 0);
    assert.equal(response.json.historyCount, 0);
    assert.equal(response.json.ip, null);
    assert.equal(fs.existsSync(stateFile), false);

    // With detection disabled, messages are not counted.
    response = await callRoute(route, 'POST', `${base}/settings`, { enabled: false });
    assert.equal(response.status, 200);
    assert.equal(response.json.settings.enabled, false);
    await preStep({ messages: [{ id: 'msg-zh-2', role: 'user', content: '这是禁用检测后不应统计的中文消息，超过二十个字符的样本内容。' }] }, () =>
      nextEnter([{ id: 'msg-zh-2', role: 'user', content: '这是禁用检测后不应统计的中文消息，超过二十个字符的样本内容。' }]),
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

    let response = await callRoute(route, 'GET', `${base}/ai/options`);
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
