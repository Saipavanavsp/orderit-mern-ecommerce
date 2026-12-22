import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const server = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(server, 'coverage');
mkdirSync(root, { recursive: true });
const scratch = mkdtempSync(path.join(root, 'baseline-'));
const env = { ...process.env, NODE_ENV: 'test', BENCH_ROUNDS: process.env.BENCH_ROUNDS || '30',
  SMTP_HOST: '', ANTHROPIC_API_KEY: '', RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', REDIS_URL: '', ORDERIT_TEST_REDIS: '' };
try {
  const revision = '3194cd7';
  const archive = path.join(scratch, 'baseline.tar');
  const tree = execFileSync('git', ['archive', revision + ':server'], { cwd: path.dirname(server), maxBuffer: 32000000 });
  writeFileSync(archive, tree);
  execFileSync('tar', ['-xf', archive, '-C', scratch]);
  copyFileSync(path.join(server, 'benchmark.js'), path.join(scratch, 'benchmark.js'));
  for (const folder of [scratch, server]) {
    console.log(folder === scratch ? revision : 'workspace', env.BENCH_ROUNDS, 'requests per client');
    execFileSync(process.execPath, [path.join(folder, 'benchmark.js')], { env, stdio: 'inherit' });
  }
} finally {
  if (path.dirname(scratch) === root && path.basename(scratch).startsWith('baseline-')) {
    rmSync(scratch, { recursive: true });
  }
}
