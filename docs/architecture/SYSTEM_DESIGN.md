# OrderIt runtime

The storefront and admin share domain services. Only the API reads customer cookies. MongoDB owns inventory, payment and order state.

```mermaid
flowchart LR
  Customer --> Storefront[React storefront]
  Merchant --> Admin[React admin]
  Storefront <-->|REST and owner SSE| API[Express]
  Admin -->|REST| API
  API --> Auth[JWT and Zod]
  Auth --> Checkout[Cart and order services]
  Auth --> Discovery[Search and assistant]
  Checkout --> Payment[Payment service]
  Payment <-->|Test only| Gateway[Razorpay or simulator]
  Discovery --> Claude[Optional Claude]
  Checkout --> DB[(MongoDB)]
  Payment --> DB
  Discovery --> DB
  API --> Redis[(Optional Redis)]
  Redis --> Bull[BullMQ expiry worker]
  Bull --> DB
```

## Order and payment sequence

```mermaid
sequenceDiagram
 participant UI
 participant API
 participant Mongo
 participant Gateway
 UI->>API: Cart checkout with UUID
 API->>Mongo: Lookup prior order by owner and key
 API->>Mongo: Validate cart, hold stock, redeem coupon, write order and empty cart
 Mongo-->>API: Commit on replica set
 API-->>UI: Pending order
 UI->>API: Start payment
 API->>Gateway: Create or simulate test order
 Gateway-->>API: Provider order ID
 API-->>UI: Checkout session
 Gateway->>API: Signed capture event
 API->>API: Authenticate raw bytes and compare amount
 API->>Mongo: Commit hold and payment, or return prior result
 API-->>UI: Refresh signal after commit
 UI->>API: Read authorized order detail
```

## Inventory lifecycle and recovery

```mermaid
stateDiagram-v2
 [*] --> Available
 Available --> Held: Online checkout
 Available --> Committed: COD checkout
 Held --> Available: Cancel or expire
 Held --> Held: Retry before deadline
 Held --> Committed: Verified payment
 Committed --> Available: Eligible cancellation
 Committed --> Fulfilled: Delivered
```

## Retrieval

```mermaid
flowchart LR
 Q[User question] --> Intent
 Intent -->|Owner only| Orders[Order status projection]
 Intent --> Filters[Budget and taxonomy]
 Filters --> Text[Mongo text or regex]
 Filters --> Vector[Binary concepts]
 Text --> Fusion[Reciprocal rank fusion]
 Vector --> Fusion
 Fusion --> Facts[Product cards and specifications]
 Facts --> Rules[Local comparison and review tools]
 Facts --> Model[Optional Claude selection]
 Model -->|Failure| Rules
 Model --> Render[Render recognized catalog references]
```

## Local topology

```mermaid
flowchart TD
 UI[Client and admin containers] --> API[API container]
 API --> RS[Single member replica set]
 Worker[Worker container] --> RS
 Worker <-->|Scheduled sweep| Redis[Redis with AOF]
 API --> Redis
 Redis -->|Outage| Fallback[Local quotas and database reads]
 API --> Timer[Periodic overdue query]
 Timer --> RS
```

The local overlay passed HTTP readiness and worker schedule checks. After committed writes Redis pub/sub can broadcast order invalidations. REST refresh recovers missed updates. The following optional components were also started locally.

```mermaid
flowchart LR
  Mongo[(MongoDB)] --> Training[Worker thread every five minutes]
  Training --> Basis[TF-IDF latent basis]
  Basis --> Ranking[Cosine matches and rank fusion]
  Queue[BullMQ] --> Stock[Stock audit]
  Queue --> Payments[Sandbox reconciliation]
  Stock --> Mongo
  Payments --> Mongo
  Prometheus -->|Authenticated scrape| Express
  Grafana --> Prometheus
```
