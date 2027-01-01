import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Test the same emitted ESM resolution that the Node serverless function uses,
// without reading production credentials or opening a database connection.
const buildRoot = join(process.cwd(), 'build');
mkdirSync(buildRoot, { recursive: true });
const output = mkdtempSync(join(buildRoot, 'serverless-smoke-'));
const env = {
  ...process.env,
  DATABASE_URL: 'postgresql://paper:paper@127.0.0.1:1/paper_test',
  REDIS_URL: '',
  CLERK_SECRET_KEY: '',
  CLERK_PUBLISHABLE_KEY: '',
};
function run(args) {
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Serverless smoke step failed (${result.status ?? result.signal})`);
}
try {
  run([
    'node_modules/typescript/bin/tsc', '--target', 'ES2022',
    '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--esModuleInterop',
    '--skipLibCheck', '--noEmitOnError', '--outDir', output, '--rootDir', '.', 'api/index.ts',
  ]);
  cpSync('backend/src/generated', join(output, 'backend/src/generated'), { recursive: true });
  run([
    '--input-type=module', '-e',
    `const api = await import(${JSON.stringify(pathToFileURL(join(output, 'api/index.js')).href)});
     if (typeof api.default !== 'function') throw new Error('Missing serverless handler');
     console.log('Serverless entrypoint loaded successfully');`,
  ]);
} finally {
  rmSync(output, { recursive: true, force: true });
}
