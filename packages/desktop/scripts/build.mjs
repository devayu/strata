import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');

const sharedOptions = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
};

const nativeAndRuntimeExternals = [
  'electron',
  '@strata/server',
  'pg',
  'pg-native',
  'mongodb',
  'kerberos',
  '@mongodb-js/zstd',
  'snappy',
  'aws4',
  'mongodb-client-encryption',
];

await Promise.all([
  build({
    ...sharedOptions,
    entryPoints: [resolve(pkgRoot, 'src/main.ts')],
    outfile: resolve(pkgRoot, 'dist/main.cjs'),
    external: nativeAndRuntimeExternals,
  }),
  build({
    ...sharedOptions,
    entryPoints: [resolve(pkgRoot, 'src/preload.ts')],
    outfile: resolve(pkgRoot, 'dist/preload.cjs'),
    external: ['electron'],
  }),
]);
