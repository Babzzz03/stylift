// StyleLift's plan prices, in one place: the pricing page, Paystack and Stripe all read them from here.
// US dollars are the base, and every other currency except naira is converted from dollars at the daily reference rate.
// Naira is fixed instead, because a Paystack plan has a fixed amount: the four Paystack plans
// (PAYSTACK_TEST_PLAN_PRO_MONTHLY and the others) must be created at exactly these naira amounts.
// Yearly is ten months' price (two months free).
export const PLANS = {
  "pro:monthly": { plan: "pro", interval: "monthly", usd: 7, naira: 10000 },
  "pro:annual": { plan: "pro", interval: "annual", usd: 70, naira: 100000 },
  "team:monthly": { plan: "team", interval: "monthly", usd: 15, naira: 20000 },
  "team:annual": { plan: "team", interval: "annual", usd: 150, naira: 200000 },
};

/** How many decimals a currency is charged in (2 for USD, 0 for JPY). */
export const digitsOf = (currency) => new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;

/** Prices in NGN and USD are exact; the rest are conversions. */
export const isExact = (currency) => currency === "NGN" || currency === "USD";

/**
 * A plan's price in a currency, in its main unit (7, 10000, 5.52), or null without a rate.
 * rates: units of each currency per 1 NGN (the exchange service is asked for NGN rates).
 */
export function priceIn(key, currency, rates) {
  const p = PLANS[key];
  if (!p) return null;
  if (currency === "NGN") return p.naira;
  if (currency === "USD") return p.usd;
  const to = Number(rates?.[currency]), usd = Number(rates?.USD);
  if (!(to > 0 && usd > 0)) return null;
  return Number(((p.usd * to) / usd).toFixed(digitsOf(currency)));
}

/** Every plan's price in a currency ({ "pro-monthly": 7, … }), or null if any is missing. */
export function pricesIn(currency, rates) {
  const out = {};
  for (const key of Object.keys(PLANS)) {
    const v = priceIn(key, currency, rates);
    if (!(v > 0)) return null;
    out[key.replace(":", "-")] = v;
  }
  return out;
}
