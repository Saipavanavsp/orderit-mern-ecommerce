# Local runbook
Use Node 22 or 24, npm and local MongoDB. Install with npm ci at the root and npm ci --prefix for server, client and admin. Copy missing environment files from their examples and generate independent random JWT secrets. Never overwrite a configured .env. Start MongoDB with `npm run db:local` if required, then `npm run dev`. Use `npm run seed` only on an empty disposable database. It clears existing collections.

For optional infrastructure set both JWT secrets in the root .env. Run `docker compose -f docker-compose.yml -f compose.worker.yml up --build`. The overlay uses a separate replica-data volume and the orderit database. Verify the replica primary, API readiness and worker logs. The worker also runs with `npm run worker --prefix server` when configured with REDIS_URL and replica-set MONGO_URI.

Check /api/v1/health/ready for Mongo connectivity. GET /metrics requires Authorization Bearer with METRICS_TOKEN. Correlate X-Request-ID with JSON logs. If expiry falls behind, inspect pending orders by expiresAt, check the replica primary and inspect BullMQ failures. Avoid manual stock increments before reconciling held quantities. For payment mismatch review test provider IDs against Payment records before retrying.

Before rollout take a database snapshot and rehearse restoring it into a separate staging database. Verify counts, indexes and unpaid reservations there. Before rollback pause checkout, drain active holds and reconcile pending refunds. Old binaries can decrement held stock twice. Restore a compatible release and verify in staging before resuming writes.

## Verified integrations

For a fresh loopback-only Redis instance on an unused port, run the following from the repository root. The script requires an empty Redis database 15. It intentionally fails one job, checks that only admins can inspect it, repairs a fixture, retries the job and verifies the restored balance after a worker restart. Remove only the container created by this command.

```sh
docker run --detach --rm --name orderit-redis-check -p 127.0.0.1:16379:6379 redis:7-alpine
node server/redis-check.js 16379
docker stop orderit-redis-check
```

For the disposable stack, supply fresh JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, METRICS_TOKEN and GRAFANA_PASSWORD through environment variables. Use at least 32 random characters each. The test override disables provider keys and exposes loopback ports only. Use a unique project name and an empty database volume. The monitoring overlay expects the API on port 5001 inside Docker.

```powershell
$config = @('compose','-p','orderit-local-check','-f','docker-compose.yml','-f','compose.worker.yml','-f','compose.test.yml','-f','compose.monitor.yml')
docker @config up --build --wait --wait-timeout 140
docker @config ps
Invoke-RestMethod http://127.0.0.1:15501/api/v1/health/ready
(Invoke-RestMethod http://127.0.0.1:19090/api/v1/targets).data.activeTargets
```

Open the shop on 15573, admin on 15574, Prometheus on 19090 and Grafana on 13000. Use the Grafana admin account and your generated password. Dashboard UID is orderit-commerce. Alerts cover missing API scrapes and the five-minute HTTP 5xx ratio. There is no external alert delivery service.

If a changed METRICS_TOKEN causes 404 on scrapes, refresh the Compose environment secret with `docker @config up -d --force-recreate --no-deps api worker prometheus` and verify the target after two intervals. Grafana persists the initial password in its volume. Stop with `docker @config down` to preserve data.
