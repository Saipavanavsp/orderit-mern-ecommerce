# Search experiment v1
Natural-language parsing extracts budget and metadata. Mongo text search falls back to regex. For relevance queries with known concepts and at most 500 candidates, binary concept vectors use names, descriptions, tags and specification values. Nonzero cosine matches combine with lexical ranks using 1/(60 + one-based rank). Each request reads fresh features. HYBRID_SEARCH=off selects the existing baseline including keyword relaxation.

Run `node server/evaluate.js`. Six hand-labeled cases in server/tests/search-v1.json use fixture indices from createCatalog. At K=2, both modes scored precision 0.667, recall 1, reciprocal rank 1, NDCG 1 and zero empty responses. Mean search times were 7.19 ms off and 6.27 ms on in one warm run. Fixed ordering and tiny fixtures preclude latency or quality conclusions. No learned embeddings or external vector store were tested.

## Catalog experiment v2

Run `node server/evaluate.js --catalog`. An isolated database receives all 240 seed products and their brand and category references. This experiment does not import customer interactions. Ten labeled, single-target queries live in server/tests/search-v2.json. The labels are indices into that seed file. Keep the ordering stable.

At startup and every five minutes the API hashes descriptions of up to 500 active products. A changed corpus triggers a worker thread that derives a latent basis from the normalized TF-IDF document Gram matrix. The observed basis had 48 dimensions over 2,418 terms. Projected product vectors are cached by product ID and content and recomputed when text changes. Candidate selection retains MongoDB filters. Cosine scores at least 0.35 contribute up to 24 additional matches. Keyword and concept retrieval continue during training.

|Mode|Precision@2|Recall@2|MRR@2|NDCG@2|Zero results|Mean ms|
|---|---:|---:|---:|---:|---:|---:|
|Keyword with relaxation|0.50|1.00|0.95|0.9631|0%|6.25|
|Hybrid|0.50|1.00|0.95|0.9631|0%|13.18|

Each query has only one labeled item so the maximum precision at two is 0.5. These ten queries demonstrate no ranking gain. Timing is from a single warm pass in fixed order.


Run node server/evaluate.js --catalog --expanded for 28 curated queries with one target each. The initial hybrid run missed a phone by treating quad camera as a category and demoted an exact tablet model. Feature parsing and numeric model matching were adjusted on these examples. Both modes then achieved precision@2 0.50, recall@2 1.00, MRR@2 0.9643, NDCG@2 0.9736 and zero empty queries. Average times were 6.27 ms lexical and 10.89 ms hybrid. This is a development set, with no demonstrated ranking advantage.
