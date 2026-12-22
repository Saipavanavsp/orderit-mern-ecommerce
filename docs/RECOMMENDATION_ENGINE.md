# Recommendations
Recent non-cancelled orders and wishlist entries provide up to six seeds. Similarity and co-purchase results merge by maximum score. The no-history fallback ranks active in-stock products by soldCount and rating. AI tests verify cold start, a wishlist seed and co-purchase reasons. Historical sales may include demo activity. There is no held-out customer dataset, trained collaborative model or measured conversion lift.

The homepage stores up to four recently viewed slugs in session storage and retrieves current product data on display. Guests get a related-products rail for the last view. Disabling homepage personalization clears this history and skips the recommendation request. This control does not delete account purchases or wishlist data.

The optional worker builds item affinity snapshots from paid purchases by at least three distinct buyers. Snapshots expire from ranking after one hour. Daily activity totals use Asia/Kolkata dates and count successful HTTP responses, including replays. Recommended detail views use via=recommendation. These counters cannot establish unique buyers or conversion lift.

Run node server/evaluate-affinity.js. Thirteen designed training histories and ten separate synthetic target pairs measured item affinity with popularity fallback against popularity alone. Hit@1 was 0.70 versus 0.20, Hit@3 0.80 versus 0.50, and MRR@3 0.75 versus 0.35. Seven seeds had supported neighbors. The exercise isolates the affinity component and cannot establish user engagement or real buyer outcomes.
