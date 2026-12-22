# Interview questions
**Why one API?** Checkout coordinates stock, coupons, orders and payments within a MongoDB transaction. Splitting these domains would introduce distributed failure handling.

**What stops overselling?** Each update predicates on sufficient available stock. Replica-set transactions roll back a multi-item attempt. Standalone serialization only covers one process.

**What happens during a retry?** User plus checkout key selects an existing order. Created payment sessions have a partial unique key. The provider payment ID identifies repeated captures. External order creation can still race.

**What survives an outage?** Deadlines persist on orders. An API timer and optional BullMQ worker revisit overdue holds. MongoDB stores pending order emails with recoverable leases. Redis generation bumps invalidate public catalog reads. During downtime, local quotas and Mongo reads continue.

**How does search work?** Price and metadata constrain candidates before reciprocal rank fusion. Concept matches cover nine feature groups and the learned basis projects catalog text into up to 48 dimensions. The six-query evaluation found no ranking gain.

**What grounds the assistant?** The application supplies current cards and reconstructs selected product facts using known slugs. Customer order lookup uses authenticated identity. General model output still needs evaluation.

**How are suggestions personalized?** Wishlist and purchase seeds drive similarity and co-purchase scores. Popular in-stock items serve new users.

**Where does scaling fail first?** The measured mixed-read tail rose to 935 ms with 100 clients. Profile repeated catalog scans and database round trips before extrapolating. Redis carries invalidations between API processes and REST refresh covers missed messages.
