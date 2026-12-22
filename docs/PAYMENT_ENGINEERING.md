# Sandbox payment lifecycle
Empty keys select the local simulator. Only rzp_test_ key IDs with a secret enable the gateway. Set a separate RAZORPAY_WEBHOOK_SECRET and configure POST /api/v1/payments/webhook for payment.captured and refund.processed. Both use signed raw JSON. Captures require matching INR amount and session. Repeated provider payment IDs leave the paid state unchanged. A failed simulation leaves the hold available for retry until expiry.

Simulator cancellation records a refund immediately. Razorpay cancellation marks refund_pending. The reconciliation sweep checks provider payments and existing refunds. It atomically claims a refund before requesting one full sandbox refund. If a request times out, the claim remains and subsequent passes look for a provider record without submitting again. A late capture after cancellation opens a refund without restoring stock twice. A processed event or confirmed provider lookup closes it.

An order-level 60-second lease serializes gateway setup. Unknown remote outcomes, partial refunds and claims without a provider record require operator inspection. No real gateway was contacted.
