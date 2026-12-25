import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

// Compile dist/main.cjs and dist/preload.cjs before launching Electron.
await import('./build.mjs');

const electronBinary = require('electron');
const devUrl = process.env.STRATA_DEV_URL || 'http://localhost:5173';

const child = spawn(String(electronBinary), ['.'], {
  cwd: pkgRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    STRATA_DEV_URL: devUrl,
  },
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
