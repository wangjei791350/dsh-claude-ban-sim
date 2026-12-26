import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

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
