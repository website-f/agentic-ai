# IT device rent from the buying price

Owner decision (Fauzan, 2 Dec 2026, preset answer 1): "Ok. Just read buying price. For what old item, we charge 300 per
month for 36 month." Rule IT-RENT-PRICE (Policy): `months: 36`, `noPriceMonthly: 300`.

## What Prima does

- **Buying price.** A device's price is the unit price on the received (or partly received) IT purchase it came from, for
  the same kind of device; when the purchase holds several prices for that kind, the lowest is used. Prima never invents
  a price.
- **Monthly rent.** The buying price divided by 36, rounded to the sen; the 36th month takes what is left so the 36
  months add up to the price exactly.
- **Old devices with no price.** RM300 a month for 36 months.
- **Paid in full.** A device already billed 36 months on this basis is refused on a new bill ("paid in full").
- **Bill.** IT > Device rental bill, "Rent from: buying price" (the default). The board shows each device's price, its
  month's rent and which month of 36 it is. Bills show one line per kind, basis and rate. No Manager rate is needed;
  the configured-rates bill stays as it was.
- A bill records what was charged; it does not establish payment.

## Database

Module `db/modules/it-rent-price-v1.sql` (not on the release list; added to the staging catch-up off-list). It adds
`prima.it_buying_price` and `prima.it_rent_month`, and replaces `prima.it_operations_guard()` with the base function
plus a `buying_price` branch that recomputes every line from the purchase records and refuses any difference, a
stale device version or a device paid in full. The readiness check accepts the base function or this reviewed version
(`IT_OPERATIONS_GUARD_RENT_PRICE_PIN`). Rental corrections still apply to configured-rates bills only.

Code: `packages/core/src/it-rent-price.ts`, `packages/core/src/it-operations.ts`. Tests:
`packages/core/test/it-rent-price.test.ts`, `apps/api/test/it-rent-price-pg.test.ts`.
