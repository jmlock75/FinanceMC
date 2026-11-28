/**
 * Scenario inputs. Conventions:
 * - All rates are fractions (0.09 = 9%).
 * - All dollar amounts are in TODAY'S dollars unless the name says "nominal".
 * - Ages are whole years.
 */

export const ASSETS = ['usStocks', 'intlStocks', 'bonds', 'cash'] as const;
export type AssetId = (typeof ASSETS)[number];
export type Allocation = Record<AssetId, number>;

export interface AssetAssumption {
  /** Median annual return (nominal). */
  median: number;
  /** Annual volatility: standard deviation of the annual log-return. */
  volatility: number;
}

export interface Timeline {
  currentAge: number;
  retirementAge: number;
  /** End of simulation, treated as age at death. */
  planToAge: number;
  startingBalance: number;
}

export interface Contributions {
  /** Amount per period (per month or per year, see frequency), today's dollars. The app always uses 'annual'; the engine still supports monthly. */
  amount: number;
  frequency: 'monthly' | 'annual';
  /** Annual growth of contributions ABOVE inflation (e.g. real raises). */
  realGrowth: number;
}

export type WithdrawalRule = 'fixedReal' | 'fixedPercent' | 'guardrails';

export interface Withdrawals {
  rule: WithdrawalRule;
  /** fixedReal: annual spending in today's dollars, adjusted for inflation each year. */
  fixedRealAmount: number;
  /** fixedPercent: fraction of the balance at the start of each year. */
  fixedPercent: number;
  guardrails: {
    /** Starting withdrawal rate (fraction of balance at retirement). */
    initialRate: number;
    /** How far (as a fraction of initialRate) the rate may drift before adjusting. */
    band: number;
    /** Size of each spending cut or raise (fraction of spending). */
    adjustment: number;
  };
}

export interface Portfolio {
  allocation: Allocation;
  rebalance: 'none' | 'annual' | 'quarterly';
  glidePath: {
    enabled: boolean;
    startAge: number;
    endAge: number;
    endAllocation: Allocation;
  };
  /** Annual fee (expense ratio). */
  annualFee: number;
}

export interface Market {
  assets: Record<AssetId, AssetAssumption>;
  /** Correlation matrix of monthly log-returns, rows/cols in ASSETS order. */
  correlations: number[][];
  inflation: {
    /** Long-run mean annual inflation. */
    mean: number;
    /** AR(1) persistence: how much of last year's deviation carries into this year (0 to <1). */
    persistence: number;
    /** Std. dev. of the yearly random shock. */
    shockSd: number;
    /** Inflation in the year before the simulation starts. */
    initial: number;
  };
}

export interface LumpExpenseEvent {
  enabled: boolean;
  /** Probability per year. */
  annualProbability: number;
  /** Median cost, today's dollars. */
  medianCost: number;
  /** Lognormal spread (std. dev. of log cost). */
  spread: number;
}

export interface Catastrophes {
  enabled: boolean;
  /** Unplanned large expenses (medical bills, home or car repairs, family emergencies, ...). */
  unplannedExpense: LumpExpenseEvent;
  jobLoss: {
    enabled: boolean;
    annualProbability: number;
    /** Mean months contributions are paused. */
    meanMonths: number;
  };
  disability: {
    enabled: boolean;
    annualProbability: number;
    /** Mean years contributions stop (always ends by retirement). */
    meanYears: number;
    /** Optional living-cost draw from the portfolio while disabled, today's $/yr. */
    annualDraw: number;
  };
  lateLifeCare: {
    enabled: boolean;
    /** Earliest age this can begin (only in retirement). */
    startAge: number;
    annualProbability: number;
    /** Extra spending per year while in care, today's dollars. */
    annualCost: number;
    meanYears: number;
  };
}

export interface Annuity {
  enabled: boolean;
  /** Age at which the annuity is bought (premium paid from the portfolio). */
  purchaseAge: number;
  /** Age at which income starts; paid until the plan-to age. */
  startAge: number;
  /** Premium in today's dollars (converted at the price level on the purchase date). */
  premium: number;
  /**
   * true: income rises with inflation every year.
   * false: income is fixed in dollars at the purchase date (typical for annuities),
   * so its real value shrinks over time.
   * The income itself is calculated from the premium and ages (see annuityPricing.ts).
   */
  inflationAdjusted: boolean;
}

export interface Analysis {
  /** Target sustainable income, today's dollars per year. */
  targetIncome: number;
  /** Risk limit for the optimizer: highest acceptable share of runs below the target. */
  maxShortfall: number;
}

export interface SimulationSettings {
  runs: number;
  seed: number;
}

export interface SocialSecurity {
  enabled: boolean;
  /** Yearly benefit at full retirement age (67), today's dollars, as on an SSA statement. Shared by all strategies. */
  benefitAtFullAge: number;
  /** Age benefits start (62–70); the benefit is reduced or increased for the start age. Set per strategy. */
  startAge: number;
}

export interface Scenario {
  name: string;
  timeline: Timeline;
  contributions: Contributions;
  withdrawals: Withdrawals;
  portfolio: Portfolio;
  market: Market;
  catastrophes: Catastrophes;
  annuity: Annuity;
  socialSecurity: SocialSecurity;
  analysis: Analysis;
  settings: SimulationSettings;
}

/** Catastrophe types in a fixed order; bit i of a run's mask = type i fired at least once. */
export const CATASTROPHE_TYPES = ['unplannedExpense', 'jobLoss', 'disability', 'lateLifeCare'] as const;
export type CatastropheType = (typeof CATASTROPHE_TYPES)[number];

/** Raw per-run output. Per-year arrays are row-major: index = run * width + year. */
export interface SimulationResult {
  runs: number;
  years: number;
  /** Ages for balance snapshots: currentAge .. planToAge (length years + 1). */
  ages: number[];
  retirementAge: number;
  /** End-of-year balances, length runs * (years + 1); column 0 is the starting balance. */
  balanceNominal: Float64Array;
  balanceReal: Float64Array;
  /** Personal spending (withdrawals) during each year of age, length runs * years. */
  spendingNominal: Float64Array;
  spendingReal: Float64Array;
  /** Highest constant today's-dollar annual spending that lasts retirement -> planToAge. */
  sustainableIncome: Float64Array;
  balanceAtRetirementReal: Float64Array;
  balanceAtRetirementNominal: Float64Array;
  /** Age at which a required payment could not be fully made; NaN if never. */
  depletionAge: Float64Array;
  /** Largest peak-to-trough fall of the inflation-adjusted investment return index. */
  maxDrawdown: Float64Array;
  /** Total catastrophe costs paid, today's dollars. */
  catastropheCostReal: Float64Array;
  /** Bitmask per run of catastrophe types that fired (see CATASTROPHE_TYPES). */
  catastropheMask: Uint8Array;
  /** Share of the annuity premium the portfolio could pay (1 = fully bought); NaN if no annuity. */
  annuityPurchasedShare: Float64Array;
}
