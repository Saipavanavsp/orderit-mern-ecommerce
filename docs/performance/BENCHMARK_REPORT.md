# Local catalog benchmark
Windows, Intel Core Ultra 7 255H, 25,123,946,496 bytes RAM, Node 24.19.0. Supertest and API shared one process. Temporary MongoDB replica set with five products including one inactive. Redis disabled. Each concurrent client made six sequential requests split equally across listing, detail and natural-language search. One warmup per route.

|Clients|Requests|Seconds|Requests/s|Mean ms|P50 ms|P95 ms|P99 ms|HTTP errors|Node CPU ms|Ending RSS bytes|
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|10|60|0.325|184.37|53.41|43.22|85.99|103.24|0|343|199524352|
|50|300|1.627|184.40|264.11|215.08|437.62|512.32|0|1845|272728064|
|100|600|3.075|195.10|501.37|383.44|934.80|1005.05|0|3280|314691584|

The mixed P95 exceeded 500 ms at 100 clients. The workload does not isolate non-AI routes. The following comparison supersedes this initial short run.

## Inventory contention

Run `node server/benchmark.js --commerce` on the same hardware and Node version. Each round creates isolated buyers, sets available stock to half the buyer count, adds one unit per cart, submits concurrent COD orders and repeats every successful checkout with its original key. Each round also requests the protected analytics summary. Durations exclude account creation.

|Buyers|Available|Orders|Replays|Duplicates|Final available|Seconds|
|---:|---:|---:|---:|---:|---:|---:|
|10|5|5|5|0|0|0.459|
|50|25|25|25|0|0|2.803|
|100|50|50|50|0|0|5.438|

The harness accepts HTTP 400 or 409 for losing buyers. It asserts the number of successful orders and checks every replay ID and final product balance. These short runs measure local correctness under contention.


## Revision comparison

Run node server/compare.js from the repository root with Git revision 3194cd7 available. Both versions used the installed dependencies, five product fixtures, a temporary MongoDB replica set, Supertest and 30 requests per client without Redis. Node 24.19.0 ran on an Intel Core Ultra 7 255H. The table reports the two high-concurrency runs with complete paired measurements.

|Clients|Original requests/s|Current requests/s|Original P95 ms|Current P95 ms|Current errors|
|---|---:|---:|---:|---:|---:|
|50|229.0|173.1|373.7|461.4|0|
|100|217.5|162.1|754.7|1004.8|0|

At ten clients the workspace served 194.8 requests/s with P95 85.6 ms and zero errors. The slowdown at higher concurrency needs profiling. Repeat with alternating run order and longer samples before attributing cost to any single feature.

With isolated Redis 7 on loopback port 57762, node server/redis-check.js 57762 measured P95 of 13.34 ms for 50 forced misses and 7.74 ms for 50 sequential hits. This separate workload cannot explain the mixed-read regression. The catalog evaluation examined one key and document for detail and twelve each for price-filtered category and newest listings with limit twelve. None of those three plans needed a collection scan or blocking sort.

## Follow-up after concurrent read sharing

The earlier regression prompted a change to coalesce identical overlapping public catalog reads and natural-language searches. Local promises are removed on settlement and invalidated on writes. The benchmark has three repeated URLs, so results depend on request overlap. At 30 iterations the new 100-client mixed P95 was 251 ms versus 698 ms on 3194cd7. The longer run below used 60 requests per client and 9,600 requests per revision on the same five fixtures. No HTTP errors occurred.

|Clients|Baseline P95 ms|Current P95 ms|Baseline req/s|Current req/s|Current seconds|Mean ms|P50 ms|P99 ms|CPU ms|RSS bytes|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|10|73.69|50.00|237.42|370.74|1.62|26.81|26.79|57.34|1812|268988416|
|50|381.54|179.24|219.51|466.84|6.43|106.56|98.92|264.32|6594|325177344|
|100|744.86|403.98|223.18|306.99|19.54|324.46|362.74|513.81|19625|411181056|

A separate listing and detail run used 30 requests per client without Redis and zero HTTP errors. At 10, 50 and 100 clients P95 was 66.23, 222.57 and 394.67 ms. MongoDB serverStatus query counter deltas were 212, 230 and 235, command deltas 2, 5 and 29 and ending resident memory 178, 182 and 193 MiB. These are database activity samples. No database CPU saturation or production capacity inference follows.

On fresh isolated Redis the 50 forced misses and 50 warm requests measured 12.17 and 6.42 ms P95. Including three taxonomy requests, hits were 51 of 103 (49.5%, deliberately controlled). One recovered expiry job took 15 ms from start to finish. The disconnect drill served 30 reads at half-second intervals and recovered a warm hit after reconnect and explicit invalidation. This is a short recovery check. Long soak tests and diverse URL distributions remain useful.
