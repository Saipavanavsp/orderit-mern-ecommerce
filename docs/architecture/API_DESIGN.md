# API contracts
[Generated endpoint list](../API.md) and /api-docs cover the versioned API. POST /api/v1/orders accepts an optional checkoutKey UUID. Use a new key for each intended purchase and reuse the original for retries. A changed validated address or payment method under an existing key returns 409. Legacy records without a digest still return the original order. GET /api/v1/orders/{id}/events uses the customer cookie and emits refresh signals only. PUT /api/v1/admin/orders/{id}/review accepts cleared or flagged and returns 409 on a repeat. PATCH /api/v1/admin/products/{id}/stock accepts expected and stock. Refresh on conflict.

Operational metrics live outside the versioned API. See the [runbook](../OPERATIONS_RUNBOOK.md).

Customer PUT /orders/{id}/return accepts one request within seven days after delivery. Packed cancellation requests await merchant review. The original direct processing to shipping and shipping to delivery paths remain valid. Admin GET /admin/jobs returns queue state and POST /admin/jobs/{jobId}/retry retries an eligible failure. All paths use the API prefix.
