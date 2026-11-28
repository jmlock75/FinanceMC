/**
 * Metadata for every input: label, units, limits, help text, and, for inputs
 * that drive a random variable, a description of that variable for the hover
 * tooltip (SPEC §6).
 *
 * "reference" text gives the source for each market and life-event default
 * (full links in SPEC §5).
 */
import { ASSETS, type AssetId, type Scenario } from './engine/types';

export type Unit = 'pct' | 'usd' | 'age' | 'years' | 'months' | 'count' | 'ratio';

export type Sketch =
  | { kind: 'lognormalReturn'; median: number; vol: number }
  | { kind: 'normal'; mean: number; sd: number }
  | { kind: 'lognormalCost'; median: number; spread: number }
  | { kind: 'geometric'; mean: number; unit: 'months' | 'years' }
  | { kind: 'chance'; annual: number; years: number };

export interface RandomVariableInfo {
  title: string;
  /** Plain-language name of the distribution, e.g. "Lognormal". */
  distribution: string;
  /** One or two sentences on what the distribution implies. */
  explanation: string;
  params: [string, string][];
  sketch: Sketch;
  /** Historical reference / suggested range. */
  reference?: string;
}

export interface FieldMeta {
  label: string;
  unit: Unit;
  min: number;
  max: number;
  step: number;
  help: string;
  suggested?: string;
  rv?: (s: Scenario) => RandomVariableInfo;
}

export const ASSET_LABELS: Record<AssetId, string> = {
  usStocks: 'US stocks',
  intlStocks: 'International stocks',
  bonds: 'Bonds',
  cash: 'Cash',
};


const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const usd = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;

const ASSET_REFERENCE: Record<AssetId, string> = {
  usStocks:
    'Default 6% is conservative. US stocks returned about 10% a year since 1928 (Damodaran, NYU Stern), but 2026 ten-year forecasts run about 5–7.6% (Invesco 5.0%, Capital Group 6.1%, PGIM 6.5%, BNY 7.6%) because prices are high. Volatility: about 19.5% since 1928, 16–17% since 1970. Suggested range 4–10% / 14–20%.',
  intlStocks:
    'Default 6% is cautious: most 2026 forecasts expect international to beat US (PGIM 7.2%, BNY 7.8%). Volatility runs a little above US stocks. Suggested range 4–9% / 15–22%.',
  bonds: '2026 ten-year forecasts for US investment-grade bonds: 4.3–4.9% (BNY, PGIM); long-run history about 4.5%. The broad bond index has run about 5–6% volatility. Suggested range 2–6% / 3–9%.',
  cash: 'T-bills have averaged about 3.3% a year since 1928 (Damodaran, NYU Stern), with low year-to-year volatility. Suggested range 0–5% / 0.5–2%.',
};

function assetRv(id: AssetId) {
  return (s: Scenario): RandomVariableInfo => {
    const a = s.market.assets[id];
    return {
      title: `${ASSET_LABELS[id]}: annual return`,
      distribution: 'Lognormal (correlated with the other assets)',
      explanation:
        'Each month a return is drawn at random. Returns can’t fall below −100% and have a longer upside tail, like real markets. Crashes are part of normal volatility; there is no separate crash event.',
      params: [
        ['Median annual return', pct(a.median)],
        ['Volatility (std. dev.)', pct(a.volatility)],
        ['Typical bad year (10th pct.)', pct(Math.exp(Math.log(1 + a.median) - 1.2816 * a.volatility) - 1)],
        ['Typical good year (90th pct.)', pct(Math.exp(Math.log(1 + a.median) + 1.2816 * a.volatility) - 1)],
      ],
      sketch: { kind: 'lognormalReturn', median: a.median, vol: a.volatility },
      reference: `Source: ${ASSET_REFERENCE[id]}`,
    };
  };
}

function inflationRv(s: Scenario): RandomVariableInfo {
  const i = s.market.inflation;
  const longRunSd = i.shockSd / Math.sqrt(1 - i.persistence ** 2);
  return {
    title: 'Inflation',
    distribution: 'AR(1) process with Gaussian (normal) shocks',
    explanation:
      'Each year: inflation = long-run mean + persistence × (last year − mean) + a random shock. High-inflation years tend to follow each other, as they have historically.',
    params: [
      ['Long-run mean', pct(i.mean)],
      ['Persistence', i.persistence.toFixed(2)],
      ['Yearly shock std. dev.', pct(i.shockSd)],
      ['Resulting spread of yearly inflation', `±${pct(longRunSd)} (1 std. dev.)`],
    ],
    sketch: { kind: 'normal', mean: i.mean, sd: longRunSd },
    reference: 'Source: US CPI has averaged about 3.3% a year since 1913 (BLS, via the Minneapolis Fed), with multi-year high-inflation stretches such as the 1970s. The Fed targets 2%, so a 3% average is mildly conservative. Persistence and shock size are a modelling judgment that reproduces those stretches.',
  };
}

type LumpKey = 'unplannedExpense';
const LUMP_LABEL: Record<LumpKey, string> = { unplannedExpense: 'Unplanned expense' };

function planYears(s: Scenario, phase: 'all' | 'working' | 'care'): number {
  const t = s.timeline;
  if (phase === 'all') return t.planToAge - t.currentAge;
  if (phase === 'working') return t.retirementAge - t.currentAge;
  return Math.max(0, t.planToAge - Math.max(s.catastrophes.lateLifeCare.startAge, t.retirementAge));
}

const chanceOver = (p: number, years: number) => 1 - (1 - p) ** years;

function lumpRv(key: LumpKey) {
  return (s: Scenario): RandomVariableInfo => {
    const e = s.catastrophes[key];
    const years = planYears(s, 'all');
    return {
      title: LUMP_LABEL[key],
      distribution: 'Yes/no each year (Bernoulli); cost is Lognormal',
      explanation:
        'Each year there is a fixed chance this happens. When it does, the cost is drawn from a lognormal distribution: usually near the median, occasionally much larger. It is paid from the portfolio.',
      params: [
        ['Chance per year', pct(e.annualProbability)],
        [`Chance of at least one in ${years} years`, pct(chanceOver(e.annualProbability, years), 0)],
        ['Median cost', usd(e.medianCost)],
        ['1 in 10 events costs more than', usd(e.medianCost * Math.exp(1.2816 * e.spread))],
      ],
      sketch: { kind: 'lognormalCost', median: e.medianCost, spread: e.spread },
      reference: 'Judgment-based default: there is no single published rate for large one-off costs. It is set to about $3,000 a year on average across medical bills, home and car repairs and helping family; adjust to your situation.',
    };
  };
}

function jobLossRv(s: Scenario): RandomVariableInfo {
  const e = s.catastrophes.jobLoss;
  const years = planYears(s, 'working');
  return {
    title: 'Job loss / income interruption',
    distribution: 'Yes/no each year (Bernoulli); length is Geometric',
    explanation:
      'Each working year there is a fixed chance of losing income. Contributions pause for a random number of months: each month there is the same chance it ends, so short gaps are common and long ones rare.',
    params: [
      ['Chance per year', pct(e.annualProbability)],
      [`Chance of at least one before retirement (${years} yrs)`, pct(chanceOver(e.annualProbability, years), 0)],
      ['Average length', `${e.meanMonths} months`],
    ],
    sketch: { kind: 'geometric', mean: e.meanMonths, unit: 'months' },
    reference: 'Source: layoffs of established workers run roughly 2–4% a year (BLS displaced-worker surveys). Unemployment lasted 21.6 weeks on average in 2024, about 5 months (median 9.6 weeks; BLS Current Population Survey).',
  };
}

function disabilityRv(s: Scenario): RandomVariableInfo {
  const e = s.catastrophes.disability;
  const years = planYears(s, 'working');
  return {
    title: 'Disability',
    distribution: 'Yes/no each year (Bernoulli); length is Geometric',
    explanation:
      'Each working year there is a fixed chance of a disability. Contributions stop for a random number of years (always ending by retirement). Optionally, living costs are drawn from the portfolio meanwhile.',
    params: [
      ['Chance per year', pct(e.annualProbability)],
      [`Chance before retirement (${years} yrs)`, pct(chanceOver(e.annualProbability, years), 0)],
      ['Average length', `${e.meanYears} years`],
      ['Living-cost draw', e.annualDraw > 0 ? `${usd(e.annualDraw)}/yr` : 'None'],
    ],
    sketch: { kind: 'geometric', mean: e.meanYears, unit: 'years' },
    reference: 'Source: about 1 in 4 (23%) of today’s 20-year-olds will become disabled before retirement age, with the risk rising with age (Social Security Administration). About 1% a year fits workers in their 40s and 50s.',
  };
}

function careRv(s: Scenario): RandomVariableInfo {
  const e = s.catastrophes.lateLifeCare;
  const years = planYears(s, 'care');
  return {
    title: 'Late-life care costs',
    distribution: 'Yes/no each year (Bernoulli); length is Geometric',
    explanation: `From age ${e.startAge} (in retirement), each year there is a fixed chance care begins. It adds extra yearly spending for a random number of years.`,
    params: [
      ['Chance per year', pct(e.annualProbability)],
      [`Chance of at least one episode (${years} yrs)`, pct(chanceOver(e.annualProbability, years), 0)],
      ['Extra cost', `${usd(e.annualCost)}/yr`],
      ['Average length', `${e.meanYears} years`],
    ],
    sketch: { kind: 'geometric', mean: e.meanYears, unit: 'years' },
    reference: 'Source: about half of people who reach 65 will need paid long-term care (HHS/ASPE). Care lasts about 2.2 years for men and 3.7 for women on average. 2024 costs: home health aide about $77,000 a year, assisted living about $71,000, private nursing-home room about $127,000 (Genworth Cost of Care Survey).',
  };
}

const allocationMeta = (id: AssetId, end = false): FieldMeta => ({
  label: ASSET_LABELS[id],
  unit: 'pct',
  min: 0,
  max: 1,
  step: 0.01,
  help: end ? `Share in ${ASSET_LABELS[id].toLowerCase()} at the end of the glide path.` : `Share of the portfolio in ${ASSET_LABELS[id].toLowerCase()}.`,
});

export const FIELDS: Record<string, FieldMeta> = {
  'timeline.currentAge': { label: 'Current age', unit: 'age', min: 18, max: 90, step: 1, help: 'Your age today. The simulation starts now.' },
  'timeline.retirementAge': { label: 'Retirement age', unit: 'age', min: 18, max: 99, step: 1, help: 'Contributions stop and withdrawals start at this age.' },
  'timeline.planToAge': { label: 'Plan-to age', unit: 'age', min: 19, max: 110, step: 1, help: 'The simulation ends here; treated as age at death. Planning long is safer.' },
  'timeline.startingBalance': { label: 'Starting balance', unit: 'usd', min: 0, max: 1e9, step: 1000, help: 'What you have invested today.' },

  'contributions.amount': { label: 'Initial annual contribution', unit: 'usd', min: 0, max: 1e7, step: 500, help: 'How much you add this year, in today’s dollars. It is invested at the start of each year. Later contributions rise with inflation plus your annual contribution increases. Contributions stop at retirement and pause during a job loss or disability.' },
  'contributions.realGrowth': { label: 'Annual contribution increases', unit: 'pct', min: -0.1, max: 0.2, step: 0.005, help: 'How much more you contribute each year, for example from raises. Contributions already rise with inflation automatically; this is the extra increase on top. 0% keeps them flat in today’s dollars. This is not an investment return.', suggested: 'With 3% inflation, a 3% increase here means about 6% more actual dollars each year. Up to about 3% is typical.' },

  'withdrawals.fixedRealAmount': { label: 'Desired spending', unit: 'usd', min: 0, max: 1e7, step: 1000, help: 'Your total yearly spending in retirement, in today’s dollars, raised with inflation every year. Social Security and any annuity income cover part of it; your savings pay the rest. Pensions aren’t modelled separately: subtract a pension from this amount.' },
  'withdrawals.fixedPercent': { label: 'Withdrawal rate', unit: 'pct', min: 0, max: 0.2, step: 0.0025, help: 'Share of the balance withdrawn each year. Spending rises and falls with the market, but never runs out.' },
  'withdrawals.guardrails.initialRate': { label: 'Starting rate', unit: 'pct', min: 0, max: 0.2, step: 0.0025, help: 'First-year spending as a share of the balance at retirement; then held steady in today’s dollars unless a guardrail is hit.' },
  'withdrawals.guardrails.band': { label: 'Guardrail band', unit: 'pct', min: 0, max: 1, step: 0.05, help: 'How far the current withdrawal rate may drift from the starting rate (as a share of it) before spending is adjusted.' },
  'withdrawals.guardrails.adjustment': { label: 'Adjustment size', unit: 'pct', min: 0, max: 0.5, step: 0.01, help: 'How much spending is cut (or raised) when a guardrail is hit.' },

  'portfolio.annualFee': { label: 'Annual fee', unit: 'pct', min: 0, max: 0.03, step: 0.0005, help: 'Fund expense ratio plus any advisory fee, charged on the balance.', suggested: 'Index funds: 0.03–0.2%' },
  'portfolio.glidePath.startAge': { label: 'Shift starts at', unit: 'age', min: 18, max: 110, step: 1, help: 'Age at which the mix begins moving toward the end allocation.' },
  'portfolio.glidePath.endAge': { label: 'Shift ends at', unit: 'age', min: 18, max: 110, step: 1, help: 'Age at which the end allocation is reached.' },
  ...Object.fromEntries(ASSETS.map((id) => [`portfolio.allocation.${id}`, allocationMeta(id)])),
  ...Object.fromEntries(ASSETS.map((id) => [`portfolio.glidePath.endAllocation.${id}`, allocationMeta(id, true)])),

  ...Object.fromEntries(
    ASSETS.flatMap((id) => [
      [`market.assets.${id}.median`, { label: 'Median return', unit: 'pct', min: -0.1, max: 0.3, step: 0.0025, help: `Median annual return for ${ASSET_LABELS[id].toLowerCase()}, before inflation. Half of simulated years do better, half worse.`, rv: assetRv(id) } satisfies FieldMeta],
      [`market.assets.${id}.volatility`, { label: 'Volatility', unit: 'pct', min: 0, max: 0.6, step: 0.0025, help: 'Annual standard deviation of returns.', rv: assetRv(id) } satisfies FieldMeta],
    ]),
  ),
  'market.inflation.mean': { label: 'Long-run mean', unit: 'pct', min: -0.02, max: 0.15, step: 0.0025, help: 'Average yearly inflation over the long run.', rv: inflationRv },
  'market.inflation.persistence': { label: 'Persistence', unit: 'ratio', min: 0, max: 0.95, step: 0.05, help: 'How much of this year’s inflation carries into next year (0 = none, 0.9 = very sticky).', rv: inflationRv },
  'market.inflation.shockSd': { label: 'Yearly shock', unit: 'pct', min: 0, max: 0.1, step: 0.0025, help: 'Size of the random yearly surprise in inflation (std. dev.).', rv: inflationRv },
  'market.inflation.initial': { label: 'Last year’s inflation', unit: 'pct', min: -0.05, max: 0.2, step: 0.0025, help: 'Starting point; with persistence, this year leans toward it.', rv: inflationRv },

  ...Object.fromEntries(
    (['unplannedExpense'] as LumpKey[]).flatMap((k) => [
      [`catastrophes.${k}.annualProbability`, { label: 'Chance per year', unit: 'pct', min: 0, max: 0.5, step: 0.005, help: 'Probability of a large unplanned expense in any given year: medical bills, home or car repairs, helping family, and the like.', rv: lumpRv(k) } satisfies FieldMeta],
      [`catastrophes.${k}.medianCost`, { label: 'Median cost', unit: 'usd', min: 0, max: 1e7, step: 1000, help: 'Typical cost in today’s dollars.', rv: lumpRv(k) } satisfies FieldMeta],
      [`catastrophes.${k}.spread`, { label: 'Cost spread', unit: 'ratio', min: 0, max: 2, step: 0.05, help: 'How variable the cost is (std. dev. of log cost). Higher means more very large bills.', rv: lumpRv(k) } satisfies FieldMeta],
    ]),
  ),
  'catastrophes.jobLoss.annualProbability': { label: 'Chance per year', unit: 'pct', min: 0, max: 0.5, step: 0.005, help: 'Probability of losing income in a working year.', rv: jobLossRv },
  'catastrophes.jobLoss.meanMonths': { label: 'Average length', unit: 'months', min: 1, max: 60, step: 1, help: 'Average months contributions are paused.', rv: jobLossRv },
  'catastrophes.disability.annualProbability': { label: 'Chance per year', unit: 'pct', min: 0, max: 0.2, step: 0.001, help: 'Probability of a disability starting in a working year.', rv: disabilityRv },
  'catastrophes.disability.meanYears': { label: 'Average length', unit: 'years', min: 1, max: 40, step: 0.5, help: 'Average years contributions stop. Always ends by retirement.', rv: disabilityRv },
  'catastrophes.disability.annualDraw': { label: 'Living-cost draw', unit: 'usd', min: 0, max: 1e6, step: 1000, help: 'Optional yearly amount taken from the portfolio while disabled, today’s dollars.', rv: disabilityRv },
  'catastrophes.lateLifeCare.startAge': { label: 'Possible from age', unit: 'age', min: 50, max: 110, step: 1, help: 'Earliest age care can begin (only in retirement).', rv: careRv },
  'catastrophes.lateLifeCare.annualProbability': { label: 'Chance per year', unit: 'pct', min: 0, max: 0.5, step: 0.005, help: 'Probability care begins in a given year after the start age.', rv: careRv },
  'catastrophes.lateLifeCare.annualCost': { label: 'Extra cost per year', unit: 'usd', min: 0, max: 1e7, step: 1000, help: 'Added yearly spending while in care, today’s dollars.', rv: careRv },
  'catastrophes.lateLifeCare.meanYears': { label: 'Average length', unit: 'years', min: 0.5, max: 30, step: 0.5, help: 'Average years of care.', rv: careRv },

  'annuity.purchaseAge': { label: 'Buy at age', unit: 'age', min: 18, max: 110, step: 1, help: 'Age at which you pay the premium. It comes out of the portfolio; if the portfolio can’t cover it, a smaller annuity is bought.' },
  'annuity.startAge': { label: 'Income starts at age', unit: 'age', min: 18, max: 110, step: 1, help: 'Age at which payments begin: at the purchase age or up to 30 years later. Payments continue for life (in the simulation, to the plan-to age). Waiting longer buys more income per dollar.' },
  'socialSecurity.benefitAtFullAge': {
    label: 'Yearly benefit at 67',
    unit: 'usd',
    min: 0,
    max: 200_000,
    step: 500,
    help: 'Your Social Security benefit at full retirement age (67), per year in today’s dollars. Find it on your statement at ssa.gov/myaccount (multiply the monthly figure by 12). For a couple, add both benefits. The 2026 average for retired workers is about $2,071 a month ($24,850 a year). Shared by all strategies.',
  },
  'socialSecurity.startAge': {
    label: 'Start benefits at age',
    unit: 'age',
    min: 62,
    max: 70,
    step: 1,
    help: 'Starting before 67 permanently reduces the benefit (70% at 62); waiting past 67 raises it 8% a year (124% at 70). Benefits rise with inflation every year. Set per strategy, so you can compare claiming ages.',
  },
  'annuity.premium': { label: 'Cost (premium)', unit: 'usd', min: 0, max: 1e8, step: 1000, help: 'What you pay for the annuity, in today’s dollars. The yearly income is calculated from this, the purchase age and the start age.' },

  'analysis.targetIncome': { label: 'Spending you need', unit: 'usd', min: 0, max: 1e7, step: 1000, help: 'The yearly retirement spending (today’s dollars) the optimizer must be able to support. A plan qualifies when its chance of falling short of this is within your risk limit. Shared by all strategies.' },
  'analysis.maxShortfall': { label: 'Risk limit', unit: 'pct', min: 0.005, max: 0.5, step: 0.005, help: 'The chance of falling short of the spending you need that you can accept. The optimizer only recommends plans within this limit. Shared by all strategies.' },
  'settings.runs': { label: 'Number of runs', unit: 'count', min: 100, max: 20000, step: 100, help: 'More runs give smoother, more stable results but take longer.' },
  'settings.seed': { label: 'Random seed', unit: 'count', min: 1000, max: 9999, step: 1, help: 'A four-digit number. Same seed = same random draws, so results are reproducible. Change it to see a different set of runs.' },
};

/** Read a value from the scenario by dotted path. */
export function getIn(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], obj);
}

/** Return a copy of the scenario with the value at `path` replaced. */
export function setIn<T>(obj: T, path: string, value: unknown): T {
  const copy = structuredClone(obj);
  const keys = path.split('.');
  let o = copy as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] as Record<string, unknown>;
  o[keys[keys.length - 1]] = value;
  return copy;
}
