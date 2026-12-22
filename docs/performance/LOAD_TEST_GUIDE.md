# Reproducing the local read test
Install server dependencies, then run `node server/benchmark.js` from the repository root. The harness starts an isolated database, uses the local Express app directly and accepts no target URL. Wait for the replica set to stop before repeating. Compare multiple runs on an idle machine. Use `npm test --prefix server -- orders.test.js` for correctness under write contention. No checkout throughput claim follows from these tests.

Run `node server/benchmark.js --commerce` for the 10, 50 and 100 buyer isolated checkout workload documented in BENCHMARK_REPORT.md.

From PowerShell at repository root run these sequentially. The comparison requires Git revision 3194cd7 and tar.

~~~powershell
$env:BENCH_ROUNDS='60'
node server/compare.js
$env:BENCH_ROUNDS='30'
node server/benchmark.js --catalog-only
Remove-Item Env:BENCH_ROUNDS
docker run --rm -d --name orderit-bench-redis -p 127.0.0.1:57765:6379 redis:7-alpine
node server/redis-check.js 57765
docker stop orderit-bench-redis
~~~

Use a new empty disposable Redis for each run. The script uses database 15.
