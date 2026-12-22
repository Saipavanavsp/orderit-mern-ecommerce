# Data relationships
```mermaid
erDiagram
 USER ||--o{ ORDER : places
 USER ||--o| CART : owns
 USER ||--o| WISHLIST : saves
 ORDER ||--o{ PAYMENT : attempts
 ORDER ||--|{ SNAPSHOT : embeds
 PRODUCT ||--o{ SNAPSHOT : identifies
 CATEGORY ||--o{ PRODUCT : groups
 BRAND ||--o{ PRODUCT : supplies
 PRODUCT ||--o{ REVIEW : receives
 USER ||--o{ REVIEW : writes
 COUPON |o--o{ ORDER : discounts
```

Order embeds item prices, status history, address and a private risk assessment. Existing order numbers remain unique. The partial unique user and checkoutKey index excludes legacy orders. Status and expiresAt support sweeps. Risk decision and createdAt support review lists. A partial unique payment sessionKey applies to created attempts with keys. Product adjustments keep the most recent 100 inventory editor writes. See server/models for complete definitions. Validate indexes in staging before accepting writes.

The variantGroup index supports option discovery within a brand and category. Orders store a checkout digest and temporary gateway lease. Payment uses a provider, status and checkedAt index for reconciliation. Merchant review signals remain excluded from ordinary customer queries.
