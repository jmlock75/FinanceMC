/**
 * Approximate pricing of a single-premium lifetime income annuity (SPEC §4.5).
 *
 * The income per year is premium × payout rate, where the payout rate depends
 * on the purchase age, the age income starts (up to 30 years later) and
 * whether income rises with inflation. It is the premium divided by the
 * expected present value of $1/yr of lifetime income, paid monthly:
 *
 * - Mortality: Gompertz law fitted to annuitant (buyer) mortality, unisex.
 *   Hazard μ(x) = exp((x − 90) / 9) / 9, i.e. a typical age at death of about 90
 *   for people healthy enough to buy annuities; life expectancy at 65 ≈ 22 years.
 *   Mortality improves 1%/yr over time (later cohorts live longer).
 * - Interest: 4.5%/yr once payments start; 4%/yr during the waiting period
 *   (insurers credit less on long deferrals). Insurer costs and profit are
 *   folded into these rates.
 * - Life-only: payments stop at death; no refund or death benefit.
 *
 * Calibration (level payments): roughly 6.5% at 60, 7.3% at 65, 8.4% at 70,
 * 10% at 75 and 12% at 80 for immediate annuities, and about 11% for 55→65 and
 * 50% for 65→85 deferrals, in line with typical 2025–26 quotes. Real quotes vary
 * with interest rates, sex, health and the insurer, so this is an estimate.
 */

export const ANNUITY_PRICING = {
  modalAge: 90,
  dispersion: 9,
  payoutRate: 0.045,
  deferralRate: 0.04,
  improvement: 0.01,
  maxDeferralYears: 30,
} as const;

const cache = new Map<string, number>();

/**
 * Yearly income per $1 of premium, as a fraction of the premium.
 * `growth` is the yearly rate income rises at from the purchase date (0 = fixed dollars).
 */
export function annuityPayoutRate(purchaseAge: number, startAge: number, growth = 0): number {
  const key = `${purchaseAge}|${startAge}|${growth}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const P = ANNUITY_PRICING;
  const dt = 1 / 12;
  const deferral = Math.max(0, startAge - purchaseAge);
  const months = Math.max(1, Math.round((120 - purchaseAge) * 12));
  let logSurvival = 0;
  let discount = 1;
  let value = 0;
  for (let k = 0; k < months; k++) {
    const t = k * dt;
    if (t >= deferral - 1e-9) value += Math.exp(logSurvival) * discount * Math.pow(1 + growth, t) * dt;
    const hazard = (Math.exp((purchaseAge + t - P.modalAge) / P.dispersion) / P.dispersion) * Math.pow(1 - P.improvement, t);
    logSurvival -= hazard * dt;
    discount /= Math.pow(1 + (t < deferral ? P.deferralRate : P.payoutRate), dt);
  }
  const rate = value > 0 ? 1 / value : 0;
  if (cache.size > 2000) cache.clear();
  cache.set(key, rate);
  return rate;
}

/**
 * Income per year in today's dollars (at the purchase date's prices) for an
 * annuity. Inflation-protected income is priced to grow at the long-run
 * inflation assumption.
 */
export function annuityAnnualIncome(a: { purchaseAge: number; startAge: number; premium: number; inflationAdjusted: boolean }, inflationMean: number): number {
  return a.premium * annuityPayoutRate(a.purchaseAge, a.startAge, a.inflationAdjusted ? Math.max(0, inflationMean) : 0);
}
