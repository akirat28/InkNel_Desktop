import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

test('ビルド済み InkNel の Electron スモークテスト', () => {
  const profile = mkdtempSync(join(tmpdir(), 'inknel-electron-test-'));
  try {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    const entry = fileURLToPath(new URL('./smoke-app.mjs', import.meta.url));
    const result = spawnSync(require('electron'), [entry, profile], {
      env,
      stdio: 'inherit',
      timeout: 90_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `Electron exited with ${result.status ?? result.signal}`);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
