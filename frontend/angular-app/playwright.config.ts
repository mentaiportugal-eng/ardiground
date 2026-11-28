import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Workers re-evaluate this file, so keep one data directory per run via the environment.
process.env['E2E_DATA'] ??= mkdtempSync(join(tmpdir(), 'ardiground-e2e-'));

const backend = resolve(__dirname, '../../backend');
const python = JSON.stringify(
  resolve(backend, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'),
);

export default defineConfig({
  testDir: './e2e',
  globalTeardown: './e2e/global-teardown.ts',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  // CI's dev server compiles each page the first time it is opened, which sometimes outlasts an
  // expectation's timeout. A retry there tells a slow first load from a real failure; locally, none.
  retries: process.env['CI'] ? 2 : 0,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4200', screenshot: 'only-on-failure' },
  webServer: [
    {
      command: `${python} scripts/dev_local.py`,
      cwd: backend,
      url: 'http://127.0.0.1:8000/health',
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        ARDIGROUND_DEV_DATA: process.env['E2E_DATA'],
        GITHUB_CLIENT_ID: '',
        GITHUB_CLIENT_SECRET: '',
        ARDIGROUND_FAKE_AI: '1',
        // These tests cover both toolchain states by faking it, so a local install mustn't change them.
        ARDUINO_CLI_PATH: '',
        COMPILER_URL: '',
        // Pinned so values in backend/.env (which may hold a deployment's) never reach the tests.
        ENVIRONMENT: 'development',
        PUBLIC_BASE_URL: 'http://localhost:4200',
        ALLOWED_ORIGINS: 'http://localhost:4200',
        BACKOFFICE_BASE_URL: 'http://localhost:4400',
      },
    },
    {
      command: 'npx ng serve --port 4200 --proxy-config proxy.conf.json',
      url: 'http://localhost:4200',
      timeout: 180_000,
      reuseExistingServer: false,
    },
  ],
});
