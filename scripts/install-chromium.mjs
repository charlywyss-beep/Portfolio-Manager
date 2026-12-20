import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const browsersPath = path.join(rootDir, '.playwright-browsers');
const cliPath = path.join(rootDir, 'node_modules', '@playwright', 'test', 'cli.js');

const result = spawnSync(process.execPath, [cliPath, 'install', 'chromium'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    PLAYWRIGHT_BROWSERS_PATH: browsersPath,
  },
});

process.exit(result.status ?? 1);
