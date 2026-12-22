# Trust boundaries
Treat browser prices, product descriptions, provider payloads and session identifiers as untrusted. MongoDB controls inventory and ownership. Compare signatures before acting on payment fields. Restrict operational counters to a separate bearer credential. Keep review decisions admin-only. Prevent private order data from entering provider prompts through server lookups.

Residual threats include stale sessions, deliberate reservation hoarding, prompt injection, cross-origin cookie misuse and provider callbacks after cancellation. Prioritize independent CSRF and revocation tests, quota isolation and capture reconciliation before deployment.
