import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Playwright force-kills the backend on Windows, so dev_local.py never reaches its cleanup and
 * the test run's temporary PostgreSQL would stay running.
 */
export default function globalTeardown(): void {
  const data = process.env['E2E_DATA'];
  if (!data || process.platform !== 'win32') return;
  const pgCtl = resolve(
    __dirname,
    '../../../backend/.venv/Lib/site-packages/pgserver/pginstall/bin/pg_ctl.exe',
  );
  spawnSync(pgCtl, ['-D', join(data, 'postgres'), '-m', 'immediate', 'stop'], { timeout: 20_000 });
  rmSync(data, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
}
