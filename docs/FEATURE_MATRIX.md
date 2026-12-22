# Baseline source map
|Area|Existing implementation|Gap|
|---|---|---|
|Discovery|Products, ProductDetail, nlSearch, suggestions, reviews|No vector index verified|
|Personalization|recommendation service uses similarity and co-purchases, assistant has Claude client and candidate extraction|Grounding evaluation|
|Shopping|Cart, Wishlist, Checkout, coupon validation and GST|Concurrent retries|
|Orders|Orders page, history, simulated payment and COD|Pending expiry and live updates|
|Admin|Analytics, Inventory, Coupons, Reviews, Orders, Users and taxonomy|Risk review|
|Identity|Account, refresh and logout|Session threat review|

## Order outcomes
The sales dashboard reports payments by paid date and separately groups order outcomes by creation date in India. Gross includes collected orders even after refund. Net subtracts completed refunds. Pending refunds remain visible. Coupon discounts include cancelled orders. Repeat buyers have at least two currently paid orders in the period. Risk clearance counts are human decisions and cannot estimate true fraud rates. OIS-prefixed order numbers identify seed orders.
