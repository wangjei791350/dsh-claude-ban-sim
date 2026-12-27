import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = '/api/claude-ban-sim';
const clientSource = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createClock(start = 1700000000000) {
  let now = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms = 0) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    nextTimer(limit = Infinity) {
      let bestId = null;
      let bestAt = Infinity;
      for (const [id, timer] of timers) {
        if (timer.at <= limit && (timer.at < bestAt || (timer.at === bestAt && (bestId === null || id < bestId)))) {
          bestAt = timer.at;
          bestId = id;
        }
      }
      return bestId === null ? null : { id: bestId, at: bestAt };
    },
    fire(id) {
      const timer = timers.get(id);
      if (!timer) return;
      timers.delete(id);
      now = Math.max(now, timer.at);
      timer.fn();
    },
    setNow(value) {
      if (value > now) now = value;
    },
  };
}

async function flush() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function advance(clock, ms) {
  const end = clock.now() + ms;
  await flush();
  for (let i = 0; i < 10000; i += 1) {
    const next = clock.nextTimer(end);
    if (!next) break;
    clock.fire(next.id);
    await flush();
  }
  clock.setNow(end);
  await flush();
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => clone(body),
  };
}

function baseSettings(overrides = {}) {
  return {
    enabled: true,
    autoCheck: true,
    checkOnOpen: true,
    intervalMinutes: 5,
    strictness: 'standard',
    popupLanguage: 'zh',
    checks: {
      ipGeo: true,
      ipQuality: true,
      timezone: true,
      locale: true,
      language: true,
      ipChange: true,
    },
    language: { windowDays: 30, minChars: 20, minRatio: 0.2 },
    aiAuto: false,
    aiProvider: '',
    aiModel: '',
    ...overrides,
  };
}

function makeState(clock, overrides = {}) {
  const { settings, ...rest } = overrides;
  return {
    ok: true,
    serverTime: clock.now(),
    epoch: 0,
    screen: 'none',
    lastCheckAt: 0,
    lastResult: null,
    report: null,
    ip: null,
    historyCount: 0,
    settings: baseSettings(settings || {}),
    ...rest,
  };
}

function createTestController({ clock, fetchImpl, probe, collectEnv }) {
  const start = clientSource.indexOf('function createController(t) {');
  const end = clientSource.indexOf('\n    function useController(controller)', start);
  assert.ok(start >= 0 && end > start, 'createController block should exist in client.js');
  const code = clientSource.slice(start, end);
  const factory = new Function(
    'API', 'fetch', 'probeIp', 'collectEnv', 'setTimeout', 'clearTimeout',
    'performance', 'Date', 'DAY_MS',
    `return (${code});`,
  );
  const create = factory(
    API,
    fetchImpl,
    probe || (async () => ({ ok: false, skipped: true, error: null, outbound: [] })),
    collectEnv || (() => ({ timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] })),
    clock.setTimeout,
    clock.clearTimeout,
    { now: clock.now },
    { now: clock.now },
    24 * 60 * 60 * 1000,
  );
  return create((key) => key);
}

function routeOf(url, options = {}) {
  const text = String(url);
  assert.ok(text.startsWith(`${API}/`), `unexpected URL ${text}`);
  return {
    path: text.slice(API.length),
    method: String(options.method || 'GET').toUpperCase(),
    body: options.body ? JSON.parse(options.body) : undefined,
  };
}

test('controller (M-B): auto-check failures back off, retry once at the interval, and recover', async () => {
  const clock = createClock();
  let checkMode = 'fail';
  const checkCalls = [];
  let probeCalls = 0;
  let state = makeState(clock);

  const fetchImpl = async (url, options = {}) => {
    const { path, method, body } = routeOf(url, options);
    if (method === 'GET' && path === '/rules') {
      return jsonResponse({ ok: true, rules: [], thresholds: { loose: 80, standard: 60, strict: 35 } });
    }
    if (method === 'GET' && path === '/state') {
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    if (method === 'POST' && path === '/check') {
      checkCalls.push(body);
      if (checkMode === 'fail') return jsonResponse({ ok: false, error: 'boom' }, 500);
      state.lastCheckAt = clock.now();
      state.lastResult = { ipOk: true, at: clock.now(), banned: false, banReason: null };
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    return jsonResponse({ ok: false, error: 'unexpected' }, 404);
  };
  const controller = createTestController({
    clock,
    fetchImpl,
    probe: async () => {
      probeCalls += 1;
      return { ok: true, data: { ip: '203.0.113.7' }, outbound: [] };
    },
  });

  await controller.refresh();
  await flush();
  assert.equal(checkCalls.length, 1);
  assert.equal(controller.getSnapshot().checking, false);

  // 30 seconds later, /state polling succeeded and cleared ui.error, but the
  // failed auto-check must not be retried every 5 seconds.
  await advance(clock, 30 * 1000);
  assert.equal(checkCalls.length, 1);

  // At the 5-minute interval, only one retry occurs; it fails and backs off 10 minutes.
  await advance(clock, 280 * 1000);
  assert.equal(checkCalls.length, 2);
  await advance(clock, 30 * 1000);
  assert.equal(checkCalls.length, 2);

  checkMode = 'ok';
  await advance(clock, 600 * 1000);
  assert.equal(checkCalls.length, 3);
  assert.equal(controller.getSnapshot().checking, false);
  assert.ok(probeCalls >= 3);

  // After recovery the normal 5-minute interval applies, not a retry loop.
  await advance(clock, 60 * 1000);
  assert.equal(checkCalls.length, 3);
});

test('controller (L-B): settings saves keep checking/reportBusy until their own operations finish', async () => {
  const clock = createClock();
  let checkCalls = 0;
  let reportCalls = 0;
  let state = makeState(clock, {
    lastCheckAt: clock.now(),
    lastResult: { ipOk: true, at: clock.now(), banned: false, banReason: null },
    settings: { autoCheck: false, checkOnOpen: false },
  });
  let releaseProbe;
  const probeGate = new Promise((resolve) => { releaseProbe = resolve; });
  let probeCalls = 0;
  let reportGate = Promise.resolve();
  const fetchImpl = async (url, options = {}) => {
    const { path, method, body } = routeOf(url, options);
    if (method === 'GET' && path === '/rules') return jsonResponse({ ok: true, rules: [], thresholds: {} });
    if (method === 'GET' && path === '/state') return jsonResponse({ ...clone(state), serverTime: clock.now() });
    if (method === 'POST' && path === '/settings') {
      state.settings = { ...state.settings, ...body };
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    if (method === 'POST' && path === '/check') {
      checkCalls += 1;
      state.lastCheckAt = clock.now();
      state.lastResult = { ipOk: true, at: clock.now(), banned: false, banReason: null };
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    if (method === 'POST' && path === '/report') {
      reportCalls += 1;
      await reportGate;
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    return jsonResponse({ ok: false, error: 'unexpected' }, 404);
  };
  const controller = createTestController({
    clock,
    fetchImpl,
    probe: async () => {
      probeCalls += 1;
      await probeGate;
      return { ok: true, data: { ip: '203.0.113.7' }, outbound: [] };
    },
  });
  await controller.refresh();
  await flush();

  const checkPromise = controller.performCheck({ forceIp: true, manual: true });
  await flush();
  assert.equal(controller.getSnapshot().checking, true);
  await controller.updateSettings({ strictness: 'loose' });
  await flush();
  assert.equal(controller.getSnapshot().checking, true, 'settings snapshot must not clear checking');
  await controller.performCheck({ forceIp: true, manual: true });
  assert.equal(probeCalls, 1, 'second check must not overlap the in-flight check');
  releaseProbe();
  await checkPromise;
  await flush();
  assert.equal(controller.getSnapshot().checking, false);
  assert.equal(checkCalls, 1);

  let releaseReport;
  reportGate = new Promise((resolve) => { releaseReport = resolve; });
  const reportPromise = controller.generateReport({ force: true });
  await flush();
  assert.equal(controller.getSnapshot().reportBusy, true);
  await controller.updateSettings({ intervalMinutes: 15 });
  await flush();
  assert.equal(controller.getSnapshot().reportBusy, true, 'settings snapshot must not clear reportBusy');
  releaseReport();
  await reportPromise;
  await flush();
  assert.equal(controller.getSnapshot().reportBusy, false);
  assert.equal(reportCalls, 1);
});

test('controller (L-B): stale /state after clear is discarded and cannot trigger an IP probe', async () => {
  const clock = createClock();
  let probeCalls = 0;
  let checkCalls = 0;
  let releaseState;
  let stateGate = new Promise((resolve) => { releaseState = resolve; });
  let state = makeState(clock, { lastCheckAt: 0 });

  const fetchImpl = async (url, options = {}) => {
    const { path, method } = routeOf(url, options);
    if (method === 'GET' && path === '/rules') return jsonResponse({ ok: true, rules: [], thresholds: {} });
    if (method === 'GET' && path === '/state') {
      const snapshotAtRequest = { ...clone(state), serverTime: clock.now() };
      await stateGate;
      return jsonResponse(snapshotAtRequest);
    }
    if (method === 'POST' && path === '/clear') {
      state = makeState(clock, { settings: { enabled: false }, epoch: 1 });
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    if (method === 'POST' && path === '/check') {
      checkCalls += 1;
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    return jsonResponse({ ok: false, error: 'unexpected' }, 404);
  };
  const controller = createTestController({
    clock,
    fetchImpl,
    probe: async () => {
      probeCalls += 1;
      return { ok: true, data: { ip: '203.0.113.7' }, outbound: [] };
    },
  });

  const refreshPromise = controller.refresh();
  await flush();
  await controller.clearData();
  releaseState();
  await refreshPromise;
  await flush();

  const snapshot = controller.getSnapshot();
  assert.equal(snapshot.server.settings.enabled, false);
  assert.equal(snapshot.server.epoch, 1);
  assert.equal(probeCalls, 0, 'stale enabled=true snapshot must not start an IP probe');
  assert.equal(checkCalls, 0);
});

test('controller (L-B): stale /state after a settings save cannot restore old settings', async () => {
  const clock = createClock();
  let releaseState;
  let stateGate = Promise.resolve();
  let state = makeState(clock, {
    lastCheckAt: clock.now(),
    settings: { autoCheck: false, checkOnOpen: false, intervalMinutes: 5 },
  });
  const fetchImpl = async (url, options = {}) => {
    const { path, method, body } = routeOf(url, options);
    if (method === 'GET' && path === '/rules') return jsonResponse({ ok: true, rules: [], thresholds: {} });
    if (method === 'GET' && path === '/state') {
      const snapshotAtRequest = { ...clone(state), serverTime: clock.now() };
      await stateGate;
      return jsonResponse(snapshotAtRequest);
    }
    if (method === 'POST' && path === '/settings') {
      state.settings = { ...state.settings, ...body };
      state.epoch += 1;
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    return jsonResponse({ ok: false, error: 'unexpected' }, 404);
  };
  const controller = createTestController({ clock, fetchImpl });
  await controller.refresh();
  await flush();

  stateGate = new Promise((resolve) => { releaseState = resolve; });
  const staleRefresh = controller.refresh();
  await flush();
  await controller.updateSettings({ intervalMinutes: 15 });
  releaseState();
  await staleRefresh;
  await flush();

  assert.equal(controller.getSnapshot().server.settings.intervalMinutes, 15);
});

test('controller (L-C): AI model options are discovered via POST and cached until explicitly refreshed', async () => {
  const clock = createClock();
  const calls = [];
  const options = {
    ok: true,
    available: true,
    defaultRoute: { provider: 'p', model: 'm' },
    providers: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }],
  };
  const fetchImpl = async (url, requestOptions = {}) => {
    const { path, method, body } = routeOf(url, requestOptions);
    calls.push({ path, method, body });
    if (method === 'POST' && path === '/ai/options') return jsonResponse(options);
    return jsonResponse({ ok: false, error: 'unexpected' }, 404);
  };
  const controller = createTestController({ clock, fetchImpl });

  const first = await controller.getAiOptions();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, {});
  assert.deepEqual(controller.peekAiOptions(), options);

  const cached = await controller.getAiOptions();
  assert.deepEqual(cached, first);
  assert.equal(calls.length, 1, 'second call must use the controller cache');

  await controller.getAiOptions(true);
  assert.equal(calls.length, 2, 'force refresh must reload');
});

test('controller (M-A): an oversized /check body fails locally instead of being sent to Host', async () => {
  const clock = createClock();
  let checkCalls = 0;
  let state = makeState(clock, {
    settings: { enabled: true, autoCheck: false, checkOnOpen: false },
  });
  const fetchImpl = async (url, options = {}) => {
    const { path, method } = routeOf(url, options);
    if (method === 'GET' && path === '/rules') return jsonResponse({ ok: true, rules: [], thresholds: {} });
    if (method === 'GET' && path === '/state') return jsonResponse({ ...clone(state), serverTime: clock.now() });
    if (method === 'POST' && path === '/check') {
      checkCalls += 1;
      return jsonResponse({ ...clone(state), serverTime: clock.now() });
    }
    return jsonResponse({ ok: false, error: 'unexpected' }, 404);
  };
  const controller = createTestController({
    clock,
    fetchImpl,
    probe: async () => ({
      ok: true,
      data: { ip: '203.0.113.7', padding: 'x'.repeat(70000) },
      outbound: [],
    }),
  });
  await controller.refresh();
  await flush();
  await controller.performCheck({ forceIp: true, manual: true });
  await flush();

  assert.equal(checkCalls, 0);
  assert.equal(controller.getSnapshot().error, 'err.tooLarge');
  assert.equal(controller.getSnapshot().checking, false);
});
