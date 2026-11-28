/**
 * Social Security retirement benefit (SPEC §4.6).
 *
 * The user enters the yearly benefit at full retirement age (67 for anyone born
 * in 1960 or later), in today's dollars, as shown on their SSA statement. The
 * benefit actually paid depends on the age it starts, using SSA's rules:
 * - Early: 5/9% less per month for the first 36 months before 67, then 5/12%
 *   per month (so 70% at 62).
 * - Delayed: 2/3% more per month after 67, up to 70 (124% at 70).
 * Benefits rise with inflation every year (cost-of-living adjustments).
 */
import type { SocialSecurity } from './types';

export const SOCIAL_SECURITY = {
  fullRetirementAge: 67,
  earliestAge: 62,
  latestAge: 70,
} as const;

/** Share of the full-retirement-age benefit paid when benefits start at `startAge`. */
export function socialSecurityFactor(startAge: number): number {
  const months = Math.round((startAge - SOCIAL_SECURITY.fullRetirementAge) * 12);
  if (months >= 0) return 1 + Math.min(months, 36) * (2 / 3 / 100);
  const early = -months;
  return 1 - Math.min(early, 36) * (5 / 9 / 100) - Math.max(0, early - 36) * (5 / 12 / 100);
}

/** Yearly benefit in today's dollars at the chosen start age. */
export function socialSecurityAnnualIncome(ss: SocialSecurity): number {
  return ss.benefitAtFullAge * socialSecurityFactor(ss.startAge);
}
