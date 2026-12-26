import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('Fictional Deepropic / DSH brand asset and package identity', () => {
  const logo = read('assets/deepropic-dsh-logo.svg');
  const icon = read('icon.svg');
  assert.equal(icon, logo, 'plugin icon is the same whale mark as the saved product logo');
  assert.match(logo, /width="64" height="64"/);
  assert.match(logo, /fill="#FEF5E6"/);
  assert.match(logo, /fill="#DD6B29"/);
  assert.match(logo, /fill-rule="evenodd"/);
  assert.doesNotMatch(logo, /#D97757|#E07A52|#4D6BFE/);
  assert.ok(fs.existsSync(path.join(root, 'assets', 'deepropic-dsh-logo.png')));

  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'dsh-claude-ban-sim');
  assert.equal(pkg.author, '毣');
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 毣/);
  assert.ok(pkg.files.includes('assets'));
  assert.ok(pkg.files.includes('docs'));
  assert.equal(pkg.exports['./logo'], './assets/deepropic-dsh-logo.svg');

  const client = read('client.js');
  assert.ok(client.includes("id: 'dsh-claude-ban-sim'"));
  assert.ok(client.includes('WHALE_PATH'));
  assert.ok(client.includes("fill: '#FEF5E6'"));
  assert.ok(client.includes("fill: '#DD6B29'"));
});
