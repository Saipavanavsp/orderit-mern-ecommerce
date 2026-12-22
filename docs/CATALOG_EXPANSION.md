# OrderIt catalog expansion

## Status on 2026-12-22

The live storefront now has **252 active listings, 42 per category**. The target of 2,400 remains open. An insert-only transaction path added 12 reviewed listings across the six categories and linked brands and subcategories. Existing products were left unchanged. The public API returned all 12 detail records with matching photo URLs, attribution and zero sellable stock. No frontend deployment or URL change was made. The bundled catalog contains 240 distinct source IDs. None has a recorded verification date or a match in licensed-images.json. This does not establish that they are invalid. Each needs a new review before inclusion in a rights-cleared release.

|Primary category|Bundled active baseline|Candidate IDs including baseline|Live additions|Required final total|
|---|---:|---:|---:|---:|
|Mobiles|40|50|2|400|
|Electronics|40|160|2|400|
|TV & Appliances|40|141|2|400|
|Home Appliances|40|160|2|400|
|Fashion|40|160|2|400|
|Accessories|40|160|2|400|
|Total|240|831|12|2400|

The local candidate file contains 704 entries with model numbers and two groups with matching normalized brand and model. The 591 additional candidate IDs are leads only. The live shortfall is 2,148 listings (358 per category). Additional Wikidata phone leads are unverified and overlap is unknown. No retail stock is inferred from a product page.

## Live duplicate audit

The read-only check in server/seed/auditLive.js counted 252 active products with 42 in each category. No duplicate SKU, slug, source ID or normalized title appeared. Only four live records had explicit model numbers. A local join to the original source IDs extended brand and model comparison to 220 products. No repeated normalized brand and model pairs appeared in those 220. The remaining 32 require identity checks before treating the catalog as fully deduplicated.

The reviewed manifest had zero unpublished entries. The 591 additional historical records and 428 Wikidata phone entities are leads. Even assuming no overlap, 1,019 leads would leave 1,129 products unsourced before license, availability and category checks. A supplier export needs product and model identifiers, listing and specification URLs, availability evidence, and image attribution and commercial use terms.

Run node server/seed/auditLive.js with ORDERIT_CATALOG_URI provided privately. The script reads catalog and taxonomy fields only and does not write to MongoDB.

## Evidence and rights

See [reviewed input](../server/seed/data/catalog-reviewed.json) for row-level URLs, verification dates, original summaries, image authors, license links and alt text. All twelve image URLs returned HTTP 200 with image content types. The initial five models were [Raspberry Pi 5](https://www.raspberrypi.com/products/raspberry-pi-5/), [Raspberry Pi 4 Model B](https://www.raspberrypi.com/products/raspberry-pi-4-model-b/), [Logitech MX Master 3S](https://www.logitech.com/en-us/products/mice/mx-master-3s.html), [Casio F-91W-1](https://www.casio.com/in/watches/casio/product.F-91W-1/) and [Google Pixel 9 Pro](https://support.google.com/pixelphone/answer/7158570?hl=en) with [the Indian listing](https://www.croma.com/google-pixel-9-pro-5g-16gb-ram-256gb-obsidian-/p/309165). The Pixel image is a camera detail. Confirm regional sale eligibility, image suitability, attribution on all surfaces and current availability before public release.

The Casio watches and iPhone carry sourced reference prices. Prices and stock are demo inputs. All twelve start with zero stock. The existing schema requires a numeric MRP, so an unknown MRP is represented internally by the demo price with zero discount. Never treat that value as an observed MRP without priceSourceUrl. No ratings or reviews are imported.

The remaining additions are the iPhone 17e, Apple TV 4K, AeroPress Original, Bialetti Moka Express, Casio A158WA-1, AirPods Pro 2 and Google TV Streamer Voice Remote. Each record includes product and photo source URLs. The current site displays credits in plain text in the descriptions. All 12 are active catalog entries with no merchant inventory confirmed.

Incremental publication used server/seed/addReviewed.js. This separate path checks the expected starting count, skips existing matching identities, enforces the category ceiling and only inserts zero-stock products. It does not replace the full-manifest reconciliation process. Never use the destructive seed command on the live database.

## Review workflow

Run from the repository root with dependencies installed.

~~~sh
npm run catalog:queue
npm run catalog:audit
node server/seed/catalogCli.js audit path/to/reviewed.json
npm test --prefix server -- catalog-import.test.js
~~~

The queue contains source identifiers and links to check, without copying review text or descriptions. It uses the existing local raw candidate file when available and falls back to the bundled products otherwise. It writes under the ignored server/seed/data/raw directory. Keep supplier exports and credentials outside source control.

The reviewed JSON array is a trusted editorial input. Inspect listing, model, specification and commercial image rights individually or use a licensed feed with documented coverage. A URL or HTTP response alone cannot establish rights, commercial availability or correctness. Preserve original licensing evidence. The validator checks structure and consistency, without fetching arbitrary URLs. It rejects unsupported license formats, future verification dates, unexpected review fields, duplicate brand/model keys, duplicate slugs and duplicate listing paths. Use one record per model, with colors and sizes grouped. Check variant and brand aliases manually. Unknown facts should be omitted.

For legacy records use legacySourceId matching the original source.sourceId. Confirm the identity manually. Existing active records are reconciled only during a complete local publication. Never run the destructive seed script to perform an expansion. When reviewing a corrected model, retain its original ID, SKU and slug. Imported fields must not overwrite existing sales, review counts, ratings, stock or reservations. Do not reuse an existing ID for a different item.

## Isolated database

Use a dedicated local replica set and set CATALOG_MONGO_URI to its orderit_catalog database. The CLI rejects remote URIs. Use a copy of the baseline for migration rehearsal. Quiesce catalog writers during reconciliation.

~~~powershell
$env:CATALOG_MONGO_URI='mongodb://127.0.0.1:27017/orderit_catalog?replicaSet=rs0'
node server/seed/catalogCli.js stage
node server/seed/catalogCli.js audit path/to/full-reviewed.json
node server/seed/catalogCli.js publish path/to/full-reviewed.json
~~~

Stage writes inactive draft products and corresponding taxonomy records in the isolated database. It refuses to update existing non-draft products. Publish requires the entire reviewed manifest, exactly 400 models per category, all requested subcategories and explicit coverage of every existing active product. Review the reported distribution manually. The twofold spread indicator is advisory. A transaction aborts on conflicting identities or count discrepancies. A complete manifest and a full 2,400-record migration have not been tested. The CLI does not publish to the live site.

## Validation

The first local replica-set tests exercised five reviewed draft records alongside a copy of all 240 bundled products. The active product documents were unchanged after staging. Tests also cover invalid inputs, duplicate rollback, draft visibility, idempotent import and count imbalance. The complete run passed 148 tests across 11 suites. Lint, scoped type checks, both frontend builds and Chrome workflows passed. Browser tests blocked external assets and logged preload warnings. The 28-query search evaluation retained recall@2 of 1 on the 240-item data. The vector trainer samples at most 500 records across the catalog and the ranker reads features for up to 2,400 candidates. Validate latency on the full dataset before rollout.
