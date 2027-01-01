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
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
  VITE_CLERK_PUBLISHABLE_KEY: '',
  JWT_SECRET: '',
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
     const { createServer } = await import('node:http');
     const server = createServer(api.default);
     await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
     try {
       const base = 'http://127.0.0.1:' + server.address().port;
       const health = await fetch(base + '/health');
       if (health.status !== 200 || !(await health.json()).ok) throw new Error('Health endpoint failed: ' + health.status);
       const balance = await fetch(base + '/balance');
       if (balance.status !== 401) throw new Error('Unauthenticated balance should return 401: ' + balance.status);
       const jwt = (await import('jsonwebtoken')).default;
       const forged = jwt.sign({ userId: 'synthetic-user' }, 'cxe_secret_fallback');
       const rejected = await fetch(base + '/balance', { headers: { Authorization: 'Bearer ' + forged } });
       if (rejected.status !== 401) throw new Error('Unconfigured or invalid authentication must fail closed: ' + rejected.status);
       for (const endpoint of ['/signin', '/signup']) {
         const legacy = await fetch(base + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
         if (legacy.status !== 503) throw new Error('Legacy password route must fail closed: ' + legacy.status);
       }
       console.log('Serverless entrypoint, public health, and fail-closed authentication verified');
     } finally { await new Promise(resolve => server.close(resolve)); }`,
  ]);
} finally {
  rmSync(output, { recursive: true, force: true });
}
