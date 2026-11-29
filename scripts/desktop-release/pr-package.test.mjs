import assert from 'node:assert/strict';
import test from 'node:test';
import { packageReason, versionOnly } from './pr-package.mjs';

const native = 'desktop/token-usage-tauri/src-tauri/';
const bump = (from, to) => `--- a/x\n+++ b/x\n@@ -3 +3 @@\n-${from}\n+${to}\n`;
const lockBump = bump('version = "0.5.23"', 'version = "0.5.24"');

test('packaging is opt-in: label or native change, never a plain version bump', () => {
  const decide = (labels, changes) => packageReason({ labels, files: Object.keys(changes), diff: file => changes[file] });
  assert.equal(decide([], { 'README.md': bump('a', 'b'), 'scripts/x.mjs': bump('a', 'b') }), '');
  assert.match(decide(['bug', 'build-package'], { 'README.md': bump('a', 'b') }), /build-package/);
  assert.match(decide([], { [`${native}src/main.rs`]: bump('a', 'b') }), /src\/main\.rs/);
  assert.equal(decide([], {
    [`${native}Cargo.toml`]: lockBump, [`${native}Cargo.lock`]: lockBump,
    [`${native}tauri.conf.json`]: bump('  "version": "0.5.23",', '  "version": "0.5.24",'),
    'desktop/token-usage-tauri/package.json': bump('x', 'y'),
  }), '');
});

test('dependency and configuration edits are not mistaken for version bumps', () => {
  assert.equal(versionOnly(lockBump), true);
  assert.equal(versionOnly(lockBump.replace('-version', '-checksum = "a"\n-version').replace('+version', '+checksum = "b"\n+version')), false);
  assert.equal(versionOnly(bump('serde = "1.0.1"', 'serde = "1.0.2"')), false);
  assert.equal(versionOnly(bump('  "identifier": "a",', '  "identifier": "b",')), false);
  assert.equal(versionOnly(''), false);
});
