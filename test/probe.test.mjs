import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { apply } from '../index.js';
import { evaluate } from '../lib/engine.js';
import { DEFAULT_SETTINGS } from '../lib/settings.js';

const clientSource = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8');

function loadProbe(fakeFetch) {
  const start = clientSource.indexOf('async function probeIp(t) {');
  const end = clientSource.indexOf('\n    function createController(', start);
  assert.ok(start >= 0 && end > start, 'probeIp block should exist in client.js');
  const functionText = clientSource.slice(start, end);
  const t = (key) => key;
  const probe = new Function('fetch', 't', `return (${functionText});`)(fakeFetch, t);
  return { probe, t };
}

function evaluateQuality(ip) {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.checks = {
    ...settings.checks,
    ipGeo: false,
    ipQuality: true,
    timezone: false,
    locale: false,
    language: false,
    ipChange: false,
  };
  const env = {
    timezone: 'America/Los_Angeles',
    offsetMinutes: -480,
    locale: 'en-US',
    languages: ['en-US'],
  };
  return evaluate({ env, ip, language: null, settings, previousIp: null, now: 1700000000000 });
}

/** Boot only enough of the Host to exercise its real /check route. */
async function withHostPost(fn) {
  const originalHome = process.env.DSH_HOME;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-probe-host-'));
  process.env.DSH_HOME = tempHome;
  const disposers = [];
  let route = null;
  const ctx = {
    logger: { warn() {} },
    get() { return undefined; },
    effect(register) {
      const dispose = register();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    on() {},
    inject(deps, callback) {
      if (!Array.isArray(deps) || !deps.includes('webServer')) return;
      callback({
        effect(register) {
          const dispose = register();
          if (typeof dispose === 'function') disposers.push(dispose);
        },
        webServer: {
          register(registered) {
            route = registered;
            return () => {};
          },
        },
        connection: { requestRejection: () => undefined },
      });
    },
  };
  const post = async (pathname, body) => {
    const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
    req.method = 'POST';
    req.url = pathname;
    req.headers = { 'content-type': 'application/json' };
    const res = {
      status: 0, text: '', writableEnded: false, destroyed: false,
      writeHead(status) { this.status = status; },
      end(text) { this.text = String(text ?? ''); this.writableEnded = true; },
    };
    await route.handler(req, res);
    return { status: res.status, json: JSON.parse(res.text || 'null') };
  };
  apply(ctx);
  try {
    return await fn(post);
  } finally {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* best effort */
      }
    }
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
}

const ipinfo = {
  ip: '203.0.113.7',
  city: 'Los Angeles',
  region: 'California',
  country: 'US',
  org: 'AS64500 Example ISP',
  timezone: 'America/Los_Angeles',
};
const ipleak = {
  ip: '203.0.113.7',
  country_code: 'US',
  country_name: 'United States',
  region_name: 'California',
  city_name: 'Los Angeles',
  as_number: 64500,
  isp_name: 'Example ISP',
  time_zone: 'America/Los_Angeles',
};
const netcoffee = {
  ip: '203.0.113.7',
  countryCode: 'us',
  country: 'United States',
  region: 'California',
  city: 'Los Angeles',
  is_datacenter: true,
  isResidential: false,
  is_proxy: true,
  is_vpn: false,
  is_tor: false,
  is_abuser: false,
  is_mobile: false,
  company_type: 'hosting',
  asn: 64500,
  asOrganization: 'Example Hosting',
  isp: 'Example Hosting',
  trust_score: 45,
  intelligence: { threats: [] },
};
const ipure = {
  ip: '203.0.113.7',
  geo: { country: 'US', countryName: 'United States', region: 'California', city: 'Los Angeles', timezone: 'America/Los_Angeles' },
  asn: { asn: 64500, name: 'Example Hosting', org: 'Example Hosting' },
  flags: { isHosting: true, isProxy: true, isVpn: false, isTor: false, isRelay: false, isMobile: false },
  flagAgreement: { isHosting: 2, isProxy: 2 },
  risk: { purity: 30, riskPoints: 70 },
  blocklists: [{ label: 'Test', listed: true }],
};

function fakeFetch(mode) {
  return async (url) => {
    const target = String(url);
    let status = 200;
    let body;
    if (target === 'https://ipinfo.io/json') {
      if (mode === 'noCurrent') {
        status = 500;
        body = { error: 'unavailable' };
      } else {
        body = ipinfo;
      }
    } else if (target.startsWith('https://ipinfo.io/')) {
      body = ipinfo;
    } else if (target === 'https://ipleak.net/json/') {
      if (mode === 'noCurrent') {
        status = 500;
        body = { error: 'unavailable' };
      } else {
        body = ipleak;
      }
    } else if (target.startsWith('https://ipleak.net/json/')) {
      body = ipleak;
    } else if (target === 'https://ip.net.coffee/cdn-cgi/trace') {
      body = 'fl=test\nip=203.0.113.7\nloc=US\n';
    } else if (target.startsWith('https://ip.net.coffee/api/ip/lookup/')) {
      body = netcoffee;
    } else if (target.startsWith('https://ipure.dev/api/lookup')) {
      if (mode === 'ipure401') {
        status = 401;
        body = { error: 'need key', code: 'invalid_api_key' };
      } else {
        body = ipure;
      }
    } else {
      status = 404;
      body = { error: 'not found' };
    }
    if (mode === 'allFail') {
      status = 500;
      body = { error: 'down' };
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    };
  };
}

test('probe: combines all four sources and keeps a per-source audit', async () => {
  const { probe, t } = loadProbe(fakeFetch('ok'));
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.equal(result.data.ip, '203.0.113.7');
  assert.equal(result.data.countryCode, 'US');
  assert.equal(result.data.type, 'hosting');
  assert.equal(result.data.flags.hosting, true);
  assert.equal(result.data.flags.proxy, true);
  assert.equal(result.data.riskScore, 70); // max(100 - 45 trust, 100 - 30 purity)
  assert.equal(result.data.riskFlag, true);
  assert.equal(result.data.provider, 'Net.Coffee · IPinfo · IPure · IPLeak');
  assert.deepEqual(result.data.sources.map((source) => [source.id, source.ok]), [
    ['netcoffee', true],
    ['ipinfo', true],
    ['ipure', true],
    ['ipleak', true],
  ]);
  assert.equal(result.outbound.length, 4); // IPinfo/IPLeak current responses are reused
  assert.deepEqual([...new Set(result.outbound.map((entry) => entry.host))].sort(), ['ip.net.coffee', 'ipinfo.io', 'ipleak.net', 'ipure.dev']);
});

test('probe: a missing IPure report is a partial failure, not a total failure', async () => {
  const { probe, t } = loadProbe(fakeFetch('ipure401'));
  const result = await probe(t);
  assert.equal(result.ok, true);
  const ipureSource = result.data.sources.find((source) => source.id === 'ipure');
  assert.equal(ipureSource.ok, false);
  assert.equal(ipureSource.error, 'ip.err.ipure');
  assert.equal(result.data.provider, 'Net.Coffee · IPinfo · IPLeak');
  assert.equal(result.data.riskScore, 55); // only Net.Coffee trust_score is available
});

test('probe: falls back to Net.Coffee trace and target-IP lookups when fast IP probes fail', async () => {
  const { probe, t } = loadProbe(fakeFetch('noCurrent'));
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.equal(result.data.ip, '203.0.113.7');
  assert.equal(result.data.countryCode, 'US');
  assert.equal(result.data.sources.every((source) => source.ok), true);
  assert.equal(result.outbound.length, 7); // two failed current probes + trace + four lookups
});

test('probe: reports a clear error when no source can determine an exit IP', async () => {
  const { probe, t } = loadProbe(fakeFetch('allFail'));
  const result = await probe(t);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'err.ipDetect');
  assert.equal(result.outbound.length, 3); // IPinfo, IPLeak, then Net.Coffee trace fallback
});

function mutateJson(fetchImpl, mutate) {
  return async (url, options) => {
    const res = await fetchImpl(url, options);
    let text = await res.text();
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        mutate(parsed, String(url));
        text = JSON.stringify(parsed);
      }
    } catch {
      /* non-JSON responses stay untouched */
    }
    return { ...res, text: async () => text };
  };
}

test('probe: equivalent IPv6 spellings are canonicalized and accepted by every source', async () => {
  const expanded = '2001:0db8:0000:0000:0000:0000:0000:0001';
  const fetchImpl = mutateJson(fakeFetch('ok'), (data, url) => {
    if (!('ip' in data)) return;
    if (url.startsWith('https://ipinfo.io/json')) data.ip = '2001:DB8::1';
    else if (url.startsWith('https://ipleak.net/json/')) data.ip = expanded;
    else if (url.startsWith('https://ipure.dev/')) data.ip = '2001:DB8:0:0:0:0:0:1';
    else data.ip = '2001:db8::1';
  });
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.equal(result.data.ip, '2001:db8::1');
  assert.equal(result.data.sources.every((source) => source.ok), true);
});

test('probe: null provider numbers stay unknown instead of becoming zero/100 risk', async () => {
  const fetchImpl = mutateJson(fakeFetch('ok'), (data, url) => {
    if (url.startsWith('https://ipinfo.io/')) data.org = null;
    if (url.startsWith('https://ipleak.net/')) data.as_number = null;
    if (url.startsWith('https://ip.net.coffee/')) {
      data.trust_score = null;
      data.asn = null;
    }
    if (url.startsWith('https://ipure.dev/')) {
      data.risk = { purity: null, riskPoints: null };
      if (data.asn) data.asn.asn = null;
    }
  });
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.equal(result.data.riskScore, undefined, 'no numeric risk score is fabricated from null');
  assert.equal(result.data.asn, null, 'null ASN is not converted to "0"');
  assert.equal(result.data.sources.every((source) => source.ok), true);
});

test('probe: oversized provider bodies are rejected instead of read without limit', async () => {
  const huge = 'x'.repeat(600 * 1024);
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => huge });
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'err.ipDetect');
  assert.equal(result.outbound.length, 3);
  assert.equal(result.outbound.every((entry) => entry.ok === false), true);
});

test('probe: requests refuse redirects', async () => {
  const calls = [];
  const base = fakeFetch('ok');
  const fetchImpl = async (url, options) => {
    calls.push(options || {});
    return base(url, options);
  };
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.ok(calls.length > 0);
  assert.equal(calls.every((options) => options.redirect === 'error'), true);
});

test('probe (M-C): sparse quality fields stay unknown and score 80 in standard tier', async () => {
  const fetchImpl = mutateJson(fakeFetch('ok'), (data, url) => {
    if (url.startsWith('https://ip.net.coffee/api/')) {
      for (const key of [
        'is_datacenter', 'isResidential', 'is_proxy', 'is_vpn', 'is_tor',
        'is_abuser', 'is_mobile', 'company_type', 'trust_score', 'intelligence',
      ]) delete data[key];
    }
    if (url.startsWith('https://ipure.dev/')) {
      delete data.flags;
      delete data.risk;
      delete data.blocklists;
      delete data.flagAgreement;
    }
  });
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.equal(result.data.consensus, 'agree');
  assert.deepEqual(result.data.flags, {});
  assert.equal(Object.hasOwn(result.data, 'riskFlag'), false);
  assert.equal(Object.hasOwn(result.data, 'riskScore'), false);
  assert.equal(result.data.type, 'unknown');

  const evaluated = evaluateQuality(result.data);
  const quality = evaluated.checks
    .filter((check) => ['ip_hosting', 'ip_proxy', 'ip_risk'].includes(check.id));
  assert.deepEqual(quality.map((check) => check.status), ['hit', 'hit', 'hit']);
  assert.equal(quality.every((check) => check.unknownAsHit === true), true);
  assert.equal(evaluated.score, 80);
});

test('probe (M-C): explicit false flags remain known; missing risk stays unknown', async () => {
  const fetchImpl = mutateJson(fakeFetch('ok'), (data, url) => {
    if (url.startsWith('https://ip.net.coffee/api/')) {
      data.is_datacenter = false;
      data.is_proxy = false;
      data.is_vpn = false;
      data.is_tor = false;
      delete data.company_type;
      delete data.is_abuser;
      delete data.intelligence;
      delete data.trust_score;
    }
    if (url.startsWith('https://ipure.dev/')) {
      data.flags = {
        isHosting: false,
        isProxy: false,
        isVpn: false,
        isTor: false,
        isRelay: false,
        isMobile: false,
      };
      delete data.risk;
      delete data.blocklists;
      delete data.flagAgreement;
    }
  });
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.flags, {
    hosting: false,
    proxy: false,
    vpn: false,
    tor: false,
  });
  assert.equal(Object.hasOwn(result.data.flags, 'relay'), false, 'Net.Coffee does not return relay; absent is not false');
  assert.equal(Object.hasOwn(result.data, 'riskFlag'), false);
  assert.equal(Object.hasOwn(result.data, 'riskScore'), false);

  const evaluated = evaluateQuality(result.data);
  const quality = evaluated.checks
    .filter((check) => ['ip_hosting', 'ip_proxy', 'ip_risk'].includes(check.id));
  assert.deepEqual(quality.map((check) => [check.id, check.status]), [
    ['ip_hosting', 'pass'],
    ['ip_proxy', 'pass'],
    ['ip_risk', 'hit'],
  ]);
  assert.equal(quality[2].unknownAsHit, true, 'missing risk data is unknown and weighted as a hit in standard');
  assert.equal(evaluated.score, 25);
});

test('probe (M-A): oversized provider strings are capped and the Host /check route answers 200', async () => {
  const huge = 'X'.repeat(70000);
  const fetchImpl = mutateJson(fakeFetch('ok'), (data, url) => {
    if (url.startsWith('https://ip.net.coffee/api/')) {
      data.asOrganization = huge;
      data.country = huge;
      data.city = huge;
      data.region = huge;
      data.isp = huge;
    } else if (url.startsWith('https://ipure.dev/')) {
      data.geo.countryName = huge;
      data.geo.region = huge;
      data.geo.city = huge;
      data.asn.name = huge;
      data.asn.org = huge;
    } else if (url.startsWith('https://ipinfo.io/')) {
      data.org = huge;
      data.city = huge;
      data.region = huge;
    } else if (url.startsWith('https://ipleak.net/')) {
      data.country_name = huge;
      data.region_name = huge;
      data.city_name = huge;
      data.isp_name = huge;
      data.time_zone = huge;
    }
  });
  const { probe, t } = loadProbe(fetchImpl);
  const result = await probe(t);
  assert.equal(result.ok, true);
  const data = result.data;
  assert.ok(data.countryName.length <= 100);
  assert.ok(data.city.length <= 100);
  assert.ok(data.region.length <= 100);
  assert.ok(data.org.length <= 200);
  assert.ok(data.isp.length <= 200);
  assert.ok(!data.timezone || data.timezone.length <= 80);
  assert.ok(JSON.stringify(data).length < 64 * 1024);

  await withHostPost(async (post) => {
    const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };
    const response = await post('/api/claude-ban-sim/check', { env, ip: result, auto: false });
    assert.equal(response.status, 200, 'client caps must keep /check under Host 64 KB');
    assert.equal(response.json.ok, true);
    assert.equal(response.json.lastResult.ipOk, true);
  });
});

test('probe (L-A): primary IP consensus, conflict, single source and trace fallback', async () => {
  const env = { timezone: 'America/Los_Angeles', offsetMinutes: -480, locale: 'en-US', languages: ['en-US'] };

  let result = await loadProbe(fakeFetch('ok')).probe((key) => key);
  assert.equal(result.ok, true);
  assert.equal(result.data.consensus, 'agree');

  // Both phase-1 echo sources return different, otherwise valid IPs.
  const conflictFetch = mutateJson(fakeFetch('ok'), (data, url) => {
    if (url === 'https://ipleak.net/json/') data.ip = '198.51.100.9';
  });
  const conflict = await loadProbe(conflictFetch).probe((key) => key);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error, 'err.ipConflict');
  assert.equal(Object.hasOwn(conflict, 'data'), false);
  assert.equal(conflict.outbound.length, 2, 'no phase-2 lookups around a disputed IP');

  // Only IPinfo's current echo succeeds.
  const base = fakeFetch('ok');
  const singleFetch = async (url, options) => {
    if (String(url) === 'https://ipleak.net/json/') {
      return { ok: false, status: 500, text: async () => '{"error":"down"}' };
    }
    return base(url, options);
  };
  const single = await loadProbe(singleFetch).probe((key) => key);
  assert.equal(single.ok, true);
  assert.equal(single.data.ip, '203.0.113.7');
  assert.equal(single.data.consensus, 'single');

  // Both fast probes fail: Net.Coffee trace is a single-source fallback too.
  const fallback = await loadProbe(fakeFetch('noCurrent')).probe((key) => key);
  assert.equal(fallback.ok, true);
  assert.equal(fallback.data.consensus, 'single');

  await withHostPost(async (post) => {
    let response = await post('/api/claude-ban-sim/check', { env, ip: conflict, auto: false });
    assert.equal(response.status, 200);
    assert.equal(response.json.lastResult.ipOk, false);
    assert.notEqual(response.json.lastResult.banReason, 'unsupported_region', 'a conflict must not trigger a direct region ban');
    response = await post('/api/claude-ban-sim/report', {});
    assert.equal(response.status, 400, 'a conflict must not allow an AI report');
  });
});

test('probe: body.getReader path is used with streaming and Content-Length limits', async () => {
  const base = fakeFetch('ok');
  let cancelled = 0;
  const readerFetch = async (url, options) => {
    const original = await base(url, options);
    if (!original.ok) {
      return { ok: false, status: original.status, headers: { get: () => null }, body: null, text: original.text };
    }
    const bytes = new TextEncoder().encode(await original.text());
    let sent = false;
    return {
      ok: true,
      status: original.status,
      headers: { get: () => null },
      body: {
        getReader() {
          return {
            async read() {
              if (sent) return { done: true };
              sent = true;
              return { done: false, value: bytes };
            },
            async cancel() { cancelled += 1; },
            releaseLock() {},
          };
        },
      },
      text: async () => { throw new Error('text() must not be used when body.getReader exists'); },
    };
  };
  const normal = await loadProbe(readerFetch).probe((key) => key);
  assert.equal(normal.ok, true);
  assert.equal(normal.data.ip, '203.0.113.7');
  assert.equal(cancelled, 0);

  const huge = new TextEncoder().encode('x'.repeat(600 * 1024));
  const hugeFetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) return { done: true };
            sent = true;
            return { done: false, value: huge };
          },
          async cancel() { cancelled += 1; },
          releaseLock() {},
        };
      },
    },
    text: async () => { throw new Error('should not be called'); },
  });
  const tooLarge = await loadProbe(hugeFetch).probe((key) => key);
  assert.equal(tooLarge.ok, false);
  assert.ok(cancelled >= 1, 'streaming cap must cancel the reader');

  const headerFetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: (name) => (name === 'content-length' ? String(600 * 1024) : null) },
    body: null,
    text: async () => { throw new Error('Content-Length rejection happens before reading'); },
  });
  const rejected = await loadProbe(headerFetch).probe((key) => key);
  assert.equal(rejected.ok, false);
});
