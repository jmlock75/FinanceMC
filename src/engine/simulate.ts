/**
 * Monte Carlo simulation engine (SPEC §3.1).
 *
 * Each run advances one month at a time through an ordered pipeline:
 *   1. draw random variables   (returns monthly; inflation + catastrophes yearly)
 *   2. contributions           (accumulation phase)
 *   3. asset returns
 *   4. fees
 *   5. catastrophe effects
 *   6. rebalance
 *   7. withdrawals             (retirement phase)
 *   8. (future) taxes
 *   9. record outputs
 *
 * The portfolio is a list of accounts. v1 has a single tax-free-for-now
 * account; taxes and account types (401k / Roth / taxable) plug in later as
 * more account types plus a tax step, without changing the other steps.
 *
 * Holdings are stored as (balance, weights). Withdrawals and expenses are taken
 * pro rata, which leaves weights unchanged, so the portfolio's monthly growth
 * factor in retirement doesn't depend on how much is withdrawn. That's what
 * makes the exact "sustainable income" calculation below possible.
 */
import { boxMuller, geometricFromUniform, hashSeed, Rng } from './rng';
import { cholesky } from './linalg';
import { ANNUITY_PRICING, annuityAnnualIncome } from './annuityPricing';
import { SOCIAL_SECURITY, socialSecurityAnnualIncome } from './socialSecurity';
import {
  ASSETS,
  type Allocation,
  type Scenario,
  type SimulationResult,
} from './types';

const N_ASSETS = ASSETS.length;
const STREAM_RETURNS = 1;
const STREAM_INFLATION = 2;
const STREAM_CATASTROPHE = 3;
/** Uniform draws consumed per catastrophe type per year (fixed, for common random numbers). */
const CAT_DRAWS_PER_TYPE = 4;
const MIN_INFLATION = -0.1;

export function validateScenario(s: Scenario): string[] {
  const errors: string[] = [];
  const t = s.timeline;
  for (const [k, v] of Object.entries({ currentAge: t.currentAge, retirementAge: t.retirementAge, planToAge: t.planToAge })) {
    if (!Number.isInteger(v)) errors.push(`${k} must be a whole number.`);
  }
  if (t.retirementAge < t.currentAge) errors.push('Retirement age must be at or after current age.');
  if (t.planToAge <= t.retirementAge) errors.push('Plan-to age must be after retirement age.');
  if (t.planToAge - t.currentAge > 100) errors.push('Simulations are limited to 100 years.');
  if (t.startingBalance < 0) errors.push('Starting balance cannot be negative.');
  const checkAlloc = (a: Allocation, label: string) => {
    const sum = ASSETS.reduce((acc, id) => acc + a[id], 0);
    if (ASSETS.some((id) => a[id] < 0)) errors.push(`${label} cannot have negative weights.`);
    if (Math.abs(sum - 1) > 1e-6) errors.push(`${label} must add up to 100% (currently ${(sum * 100).toFixed(1)}%).`);
  };
  checkAlloc(s.portfolio.allocation, 'Allocation');
  if (s.portfolio.glidePath.enabled) {
    checkAlloc(s.portfolio.glidePath.endAllocation, 'Glide path end allocation');
    if (s.portfolio.glidePath.endAge <= s.portfolio.glidePath.startAge) errors.push('Glide path end age must be after its start age.');
  }
  const an = s.annuity;
  if (an.enabled) {
    if (!Number.isInteger(an.purchaseAge) || !Number.isInteger(an.startAge)) errors.push('Annuity ages must be whole numbers.');
    if (an.purchaseAge < t.currentAge || an.purchaseAge >= t.planToAge) errors.push('Annuity purchase age must be between current age and plan-to age.');
    if (an.startAge < an.purchaseAge || an.startAge >= t.planToAge) errors.push('Annuity income must start at or after the purchase age and before the plan-to age.');
    if (an.startAge - an.purchaseAge > ANNUITY_PRICING.maxDeferralYears) errors.push(`Annuity income must start within ${ANNUITY_PRICING.maxDeferralYears} years of buying it.`);
    if (an.premium < 0) errors.push('Annuity cost cannot be negative.');
  }
  const ss = s.socialSecurity;
  if (ss.enabled) {
    if (!Number.isInteger(ss.startAge) || ss.startAge < SOCIAL_SECURITY.earliestAge || ss.startAge > SOCIAL_SECURITY.latestAge)
      errors.push(`Social Security must start at a whole-number age from ${SOCIAL_SECURITY.earliestAge} to ${SOCIAL_SECURITY.latestAge}.`);
    if (!(ss.benefitAtFullAge >= 0)) errors.push('Social Security benefit cannot be negative.');
  }
  const p = s.market.inflation.persistence;
  if (p < 0 || p >= 1) errors.push('Inflation persistence must be between 0 and 1.');
  if (s.settings.runs < 1 || !Number.isInteger(s.settings.runs)) errors.push('Number of runs must be a positive whole number.');
  if (!Number.isInteger(s.settings.seed) || s.settings.seed < 0) errors.push('Random seed must be a whole number.');
  try {
    cholesky(s.market.correlations);
  } catch (e) {
    errors.push((e as Error).message);
  }
  return errors;
}

/** Target allocation at a given age, following the glide path if enabled. */
export function targetAllocation(s: Scenario, age: number): Float64Array {
  const out = new Float64Array(N_ASSETS);
  const gp = s.portfolio.glidePath;
  let f = 0;
  if (gp.enabled) {
    f = Math.min(1, Math.max(0, (age - gp.startAge) / (gp.endAge - gp.startAge)));
  }
  for (let i = 0; i < N_ASSETS; i++) {
    const id = ASSETS[i];
    out[i] = (1 - f) * s.portfolio.allocation[id] + f * (gp.enabled ? gp.endAllocation[id] : 0);
  }
  return out;
}

interface Account {
  type: 'untaxed';
  /** Nominal balance. */
  balance: number;
  /** Current asset weights (sum to 1). */
  weights: Float64Array;
}

/** Mutable state for one run. */
interface RunState {
  account: Account;
  /** Price level relative to today (today = 1). */
  cpi: number;
  /** This year's inflation rate. */
  inflation: number;
  monthlyInflationFactor: number;
  depletionAge: number;
  catastropheCostReal: number;
  catastropheMask: number;
  /** Scheduled lump expenses this year: month-in-year and today's-dollar cost; -1 = none. */
  expenseMonth: number;
  expenseCostReal: number;
  /** Income interruption: 0 none, 1 job loss, 2 disability. */
  interruptionType: number;
  interruptionStartMonth: number;
  interruptionMonthsLeft: number;
  careMonthsLeft: number;
  careStartMonth: number;
  /** Guardrails: current annual spending in today's dollars. */
  guardrailSpendingReal: number;
  /** Fixed percent: this year's monthly nominal withdrawal. */
  percentMonthlyNominal: number;
  /** Inflation-adjusted return index for drawdown. */
  returnIndex: number;
  returnIndexPeak: number;
  maxDrawdown: number;
  /** Sustainable-income tracking: balance with zero spending (a) and per-dollar spending sensitivity (b). */
  suA: number;
  suB: number;
  suMinRatio: number;
  /** Annuity: share purchased (actual path) and yearly nominal income at the purchase date per full unit. */
  annuityScale: number;
  /** Annuity share assumed in the sustainable-income path (full purchase if bought after retiring). */
  suAnnuityScale: number;
  annuityCpiAtPurchase: number;
}

/**
 * Pre-drawn random paths for a range of runs: monthly asset growth factors,
 * yearly inflation and yearly catastrophe uniforms. They depend only on the
 * shared situation (market assumptions, horizon, seed), never on the plan, so
 * the optimizer draws them once and reuses them for every candidate plan.
 */
export interface MarketPaths {
  runStart: number;
  runCount: number;
  currentAge: number;
  years: number;
  /** runCount x months x N_ASSETS gross monthly growth factors. */
  growth: Float64Array;
  /** runCount x years inflation rates. */
  inflation: Float64Array;
  /** runCount x years x CAT_DRAWS_PER_YEAR uniforms. */
  catUniforms: Float64Array;
}

const CAT_DRAWS_PER_YEAR = 5 * CAT_DRAWS_PER_TYPE;

/** Draw one run's paths into the given buffers at the given offsets. */
function fillRunPaths(
  s: Scenario,
  run: number,
  years: number,
  growth: Float64Array,
  gOff: number,
  inflation: Float64Array,
  iOff: number,
  catU: Float64Array,
  cOff: number,
): void {
  const mu = new Float64Array(N_ASSETS);
  const sigma = new Float64Array(N_ASSETS);
  ASSETS.forEach((id, i) => {
    mu[i] = Math.log(1 + s.market.assets[id].median) / 12;
    sigma[i] = s.market.assets[id].volatility / Math.sqrt(12);
  });
  const L = cholesky(s.market.correlations);
  const retRng = new Rng(hashSeed(s.settings.seed, run, STREAM_RETURNS));
  const infRng = new Rng(hashSeed(s.settings.seed, run, STREAM_INFLATION));
  const catRng = new Rng(hashSeed(s.settings.seed, run, STREAM_CATASTROPHE));
  const inf = s.market.inflation;
  const z = new Float64Array(N_ASSETS);
  let infl = inf.initial;
  for (let y = 0; y < years; y++) {
    // Inflation: AR(1) around the long-run mean.
    infl = Math.max(MIN_INFLATION, inf.mean + inf.persistence * (infl - inf.mean) + inf.shockSd * infRng.normal());
    inflation[iOff + y] = infl;
    // Catastrophes: a fixed number of uniforms per year, whether or not events are on.
    for (let k = 0; k < CAT_DRAWS_PER_YEAR; k++) catU[cOff + y * CAT_DRAWS_PER_YEAR + k] = catRng.uniform();
    for (let mm = 0; mm < 12; mm++) {
      // Correlated monthly log-returns (always draws N_ASSETS normals).
      for (let i = 0; i < N_ASSETS; i++) z[i] = retRng.normal();
      const base = gOff + (y * 12 + mm) * N_ASSETS;
      for (let i = 0; i < N_ASSETS; i++) {
        let x = 0;
        for (let k = 0; k <= i; k++) x += L[i][k] * z[k];
        growth[base + i] = Math.exp(mu[i] + sigma[i] * x);
      }
    }
  }
}

/** Draw paths for runs [runStart, runStart + runCount). */
export function generatePaths(s: Scenario, runStart: number, runCount: number): MarketPaths {
  const years = s.timeline.planToAge - s.timeline.currentAge;
  const months = years * 12;
  const paths: MarketPaths = {
    runStart,
    runCount,
    currentAge: s.timeline.currentAge,
    years,
    growth: new Float64Array(runCount * months * N_ASSETS),
    inflation: new Float64Array(runCount * years),
    catUniforms: new Float64Array(runCount * years * CAT_DRAWS_PER_YEAR),
  };
  for (let r = 0; r < runCount; r++) {
    fillRunPaths(s, runStart + r, years, paths.growth, r * months * N_ASSETS, paths.inflation, r * years, paths.catUniforms, r * years * CAT_DRAWS_PER_YEAR);
  }
  return paths;
}

export interface SimulateOptions {
  /** Reuse pre-drawn paths (must match the scenario's market, horizon and seed); runs = paths.runCount. */
  paths?: MarketPaths;
  /** Skip the per-year balance and spending arrays (they come back empty). */
  lean?: boolean;
}

export function simulate(s: Scenario, opts: SimulateOptions = {}): SimulationResult {
  const errors = validateScenario(s);
  if (errors.length) throw new Error(errors.join(' '));

  const { currentAge, retirementAge, planToAge } = s.timeline;
  const paths = opts.paths;
  const lean = !!opts.lean;
  const runs = paths ? paths.runCount : s.settings.runs;
  const years = planToAge - currentAge;
  const months = years * 12;
  const retirementMonth = (retirementAge - currentAge) * 12;
  if (paths && (paths.years !== years || paths.currentAge !== currentAge)) throw new Error('Pre-drawn paths do not match the scenario timeline.');

  // Per-run buffers when drawing on the fly.
  const ownGrowth = new Float64Array(paths ? 0 : months * N_ASSETS);
  const ownInflation = new Float64Array(paths ? 0 : years);
  const ownCat = new Float64Array(paths ? 0 : years * CAT_DRAWS_PER_YEAR);
  const monthlyFeeFactor = Math.pow(1 - s.portfolio.annualFee, 1 / 12);

  // Target weights per year of age (glide path changes at most yearly).
  const targetByYear: Float64Array[] = [];
  for (let y = 0; y <= years; y++) targetByYear.push(targetAllocation(s, currentAge + y));

  const width = years + 1;
  const result: SimulationResult = {
    runs,
    years,
    ages: Array.from({ length: width }, (_, y) => currentAge + y),
    retirementAge,
    balanceNominal: new Float64Array(lean ? 0 : runs * width),
    balanceReal: new Float64Array(lean ? 0 : runs * width),
    spendingNominal: new Float64Array(lean ? 0 : runs * years),
    spendingReal: new Float64Array(lean ? 0 : runs * years),
    sustainableIncome: new Float64Array(runs),
    balanceAtRetirementReal: new Float64Array(runs),
    balanceAtRetirementNominal: new Float64Array(runs),
    depletionAge: new Float64Array(runs),
    maxDrawdown: new Float64Array(runs),
    catastropheCostReal: new Float64Array(runs),
    catastropheMask: new Uint8Array(runs),
    annuityPurchasedShare: new Float64Array(runs).fill(NaN),
  };

  const an = s.annuity;
  const annuityOn = an.enabled;
  const purchaseMonth = annuityOn ? (an.purchaseAge - currentAge) * 12 : -1;
  const annuityStartMonth = annuityOn ? (an.startAge - currentAge) * 12 : Infinity;
  /** Yearly income in today's dollars at the purchase date, priced from the premium and ages. */
  const annuityIncome = annuityOn ? annuityAnnualIncome(an, s.market.inflation.mean) : 0;
  // Social Security: today's-dollar benefit from the start age, rising with inflation.
  const ssOn = s.socialSecurity.enabled;
  const ssStartMonth = ssOn ? (s.socialSecurity.startAge - currentAge) * 12 : Infinity;
  const ssMonthlyReal = ssOn ? socialSecurityAnnualIncome(s.socialSecurity) / 12 : 0;

  const growth = new Float64Array(N_ASSETS);
  const cat = s.catastrophes;
  const inf = s.market.inflation;
  const wd = s.withdrawals;

  for (let run = 0; run < runs; run++) {
    let G = ownGrowth;
    let INF = ownInflation;
    let CU = ownCat;
    let gOff = 0;
    let iOff = 0;
    let cOff = 0;
    if (paths) {
      G = paths.growth;
      INF = paths.inflation;
      CU = paths.catUniforms;
      gOff = run * months * N_ASSETS;
      iOff = run * years;
      cOff = run * years * CAT_DRAWS_PER_YEAR;
    } else {
      fillRunPaths(s, run, years, G, 0, INF, 0, CU, 0);
    }

    const st: RunState = {
      account: { type: 'untaxed', balance: s.timeline.startingBalance, weights: Float64Array.from(targetByYear[0]) },
      cpi: 1,
      inflation: inf.initial,
      monthlyInflationFactor: 1,
      depletionAge: NaN,
      catastropheCostReal: 0,
      catastropheMask: 0,
      expenseMonth: -1,
      expenseCostReal: 0,
      interruptionType: 0,
      interruptionStartMonth: -1,
      interruptionMonthsLeft: 0,
      careMonthsLeft: 0,
      careStartMonth: -1,
      guardrailSpendingReal: 0,
      percentMonthlyNominal: 0,
      returnIndex: 1,
      returnIndexPeak: 1,
      maxDrawdown: 0,
      suA: 0,
      suB: 0,
      suMinRatio: Infinity,
      annuityScale: 0,
      suAnnuityScale: 0,
      annuityCpiAtPurchase: 1,
    };
    const acct = st.account;

    const rowB = run * width;
    const rowS = run * years;
    if (!lean) {
      result.balanceNominal[rowB] = acct.balance;
      result.balanceReal[rowB] = acct.balance;
    }
    let yearSpendNominal = 0;
    let yearSpendReal = 0;

    /** Pay a required amount from the portfolio; records depletion if it can't be paid in full. */
    const pay = (amountNominal: number, age: number): number => {
      if (amountNominal <= 0) return 0;
      const paid = Math.min(amountNominal, acct.balance);
      acct.balance -= paid;
      if (paid < amountNominal - 1e-6 && Number.isNaN(st.depletionAge)) st.depletionAge = age;
      return paid;
    };

    /** Add money to the portfolio, invested at the target mix. */
    const deposit = (amountNominal: number, target: Float64Array) => {
      if (amountNominal <= 0) return;
      const newBalance = acct.balance + amountNominal;
      for (let i = 0; i < N_ASSETS; i++) acct.weights[i] = (acct.balance * acct.weights[i] + amountNominal * target[i]) / newBalance;
      acct.balance = newBalance;
    };

    for (let m = 0; m < months; m++) {
      const yearIdx = (m / 12) | 0;
      const monthInYear = m % 12;
      const age = currentAge + m / 12;
      const ageYear = currentAge + yearIdx;
      const retired = m >= retirementMonth;
      const target = targetByYear[yearIdx];

      // ---- 1. Draw random variables ------------------------------------------------
      if (monthInYear === 0) {
        st.inflation = INF[iOff + yearIdx];
        st.monthlyInflationFactor = Math.pow(1 + st.inflation, 1 / 12);
        drawYearlyCatastrophes(st, CU, cOff + yearIdx * CAT_DRAWS_PER_YEAR, s, m, ageYear, retired, retirementMonth);
      }
      const gBase = gOff + m * N_ASSETS;
      for (let i = 0; i < N_ASSETS; i++) growth[i] = G[gBase + i];

      // Annuity purchase: the premium comes out of the portfolio (partially if it can't cover it).
      if (m === purchaseMonth) {
        const premiumNominal = an.premium * st.cpi;
        const paid = Math.min(premiumNominal, acct.balance);
        acct.balance -= paid;
        st.annuityScale = premiumNominal > 0 ? paid / premiumNominal : 1;
        st.annuityCpiAtPurchase = st.cpi;
        result.annuityPurchasedShare[run] = st.annuityScale;
        if (m > retirementMonth) {
          // Already retired: the sustainable-income path pays the full premium for the full income.
          st.suA -= premiumNominal;
          st.suAnnuityScale = 1;
        } else {
          st.suAnnuityScale = st.annuityScale;
        }
      }

      // Sustainable income tracking starts with the actual balance at retirement.
      if (m === retirementMonth) {
        st.suA = acct.balance;
        st.suB = 0;
        result.balanceAtRetirementReal[run] = acct.balance / st.cpi;
        result.balanceAtRetirementNominal[run] = acct.balance;
      }
      // Withdrawal amounts for fixed-percent and guardrails are set from the start-of-year balance.
      if (retired && monthInYear === 0) startWithdrawalYear(st, s, m === retirementMonth);

      // Income interruption bookkeeping.
      if (st.interruptionStartMonth === m) st.interruptionStartMonth = -1;
      const interrupted = st.interruptionStartMonth === -1 && st.interruptionMonthsLeft > 0;

      // ---- 2. Contributions --------------------------------------------------------
      if (!retired && !interrupted) {
        const c = s.contributions;
        const isPeriod = c.frequency === 'monthly' || monthInYear === 0;
        if (isPeriod && c.amount > 0) {
          const nominal = c.amount * Math.pow(1 + c.realGrowth, yearIdx) * st.cpi;
          const newBalance = acct.balance + nominal;
          for (let i = 0; i < N_ASSETS; i++) {
            acct.weights[i] = (acct.balance * acct.weights[i] + nominal * target[i]) / newBalance;
          }
          acct.balance = newBalance;
        }
      }

      // ---- 3. Returns and 4. fees ---------------------------------------------------
      let g = 0;
      for (let i = 0; i < N_ASSETS; i++) g += acct.weights[i] * growth[i];
      if (g > 0) for (let i = 0; i < N_ASSETS; i++) acct.weights[i] = (acct.weights[i] * growth[i]) / g;
      const monthGrowth = g * monthlyFeeFactor;
      acct.balance *= monthGrowth;
      st.cpi *= st.monthlyInflationFactor;

      st.returnIndex *= monthGrowth / st.monthlyInflationFactor;
      if (st.returnIndex > st.returnIndexPeak) st.returnIndexPeak = st.returnIndex;
      const dd = 1 - st.returnIndex / st.returnIndexPeak;
      if (dd > st.maxDrawdown) st.maxDrawdown = dd;

      // ---- 5. Catastrophe effects --------------------------------------------------
      let expenseReal = 0;
      if (st.expenseMonth === monthInYear) {
        expenseReal += st.expenseCostReal;
        st.expenseMonth = -1;
      }
      if (interrupted) {
        if (st.interruptionType === 2) expenseReal += cat.disability.annualDraw / 12;
        st.interruptionMonthsLeft--;
        if (st.interruptionMonthsLeft === 0) st.interruptionType = 0;
      }
      if (st.careStartMonth !== -1 && m >= st.careStartMonth && st.careMonthsLeft > 0) {
        expenseReal += cat.lateLifeCare.annualCost / 12;
        st.careMonthsLeft--;
        if (st.careMonthsLeft === 0) st.careStartMonth = -1;
      }
      const expenseNominal = expenseReal * st.cpi;
      if (expenseNominal > 0) {
        const paid = pay(expenseNominal, age);
        st.catastropheCostReal += paid / st.cpi;
      }

      // ---- 6. Rebalance -------------------------------------------------------------
      const reb = s.portfolio.rebalance;
      if ((reb === 'annual' && monthInYear === 11) || (reb === 'quarterly' && monthInYear % 3 === 2)) {
        acct.weights.set(targetByYear[Math.min(yearIdx + 1, years)]);
      }

      // ---- 7. Income (annuity, Social Security) and withdrawals ----------------------
      let annuityUnitNominal = 0;
      if (m >= annuityStartMonth) {
        annuityUnitNominal = (annuityIncome / 12) * (an.inflationAdjusted ? st.cpi : st.annuityCpiAtPurchase);
      }
      const ssNominal = m >= ssStartMonth ? ssMonthlyReal * st.cpi : 0;
      const annuityNominal = annuityUnitNominal * st.annuityScale + ssNominal;
      if (!retired) {
        // Income before retirement is reinvested.
        deposit(annuityNominal, targetByYear[yearIdx]);
      } else {
        let spentNominal: number;
        if (wd.rule === 'fixedReal') {
          // Income (annuity, Social Security) covers part of the spending target; the portfolio pays the rest, and any excess is reinvested.
          const targetNominal = (wd.fixedRealAmount / 12) * st.cpi;
          const need = targetNominal - annuityNominal;
          if (need >= 0) spentNominal = pay(need, age) + annuityNominal;
          else {
            deposit(-need, targetByYear[yearIdx]);
            spentNominal = targetNominal;
          }
        } else {
          // Percent and guardrails set the portfolio withdrawal; income (annuity, Social Security) is spent on top of it.
          const wantNominal = wd.rule === 'fixedPercent' ? st.percentMonthlyNominal : (st.guardrailSpendingReal / 12) * st.cpi;
          spentNominal = pay(wantNominal, age) + annuityNominal;
        }
        yearSpendNominal += spentNominal;
        yearSpendReal += spentNominal / st.cpi;

        // Sustainable income: B_t = a_t - W * b_t, linear in annual real spending W.
        st.suA = st.suA * monthGrowth - expenseNominal + annuityUnitNominal * st.suAnnuityScale + ssNominal;
        st.suB = st.suB * monthGrowth + st.cpi / 12;
        const ratio = st.suA / st.suB;
        if (ratio < st.suMinRatio) st.suMinRatio = ratio;
      }

      // ---- 8. (future) taxes --------------------------------------------------------

      // ---- 9. Record outputs --------------------------------------------------------
      if (monthInYear === 11 && !lean) {
        const y = yearIdx + 1;
        result.balanceNominal[rowB + y] = acct.balance;
        result.balanceReal[rowB + y] = acct.balance / st.cpi;
        result.spendingNominal[rowS + yearIdx] = yearSpendNominal;
        result.spendingReal[rowS + yearIdx] = yearSpendReal;
        yearSpendNominal = 0;
        yearSpendReal = 0;
      }
    }

    result.sustainableIncome[run] = Math.max(0, st.suMinRatio);
    result.depletionAge[run] = st.depletionAge;
    result.maxDrawdown[run] = st.maxDrawdown;
    result.catastropheCostReal[run] = st.catastropheCostReal;
    result.catastropheMask[run] = st.catastropheMask;
  }

  return result;
}

/** Set up this year's withdrawal for the fixed-percent and guardrails rules. */
function startWithdrawalYear(st: RunState, s: Scenario, firstYear: boolean): void {
  const wd = s.withdrawals;
  const balance = st.account.balance;
  if (wd.rule === 'fixedPercent') {
    st.percentMonthlyNominal = (wd.fixedPercent * balance) / 12;
  } else if (wd.rule === 'guardrails') {
    const gr = wd.guardrails;
    if (firstYear) {
      st.guardrailSpendingReal = (gr.initialRate * balance) / st.cpi;
    } else if (balance > 0) {
      const rate = (st.guardrailSpendingReal * st.cpi) / balance;
      if (rate > gr.initialRate * (1 + gr.band)) st.guardrailSpendingReal *= 1 - gr.adjustment;
      else if (rate < gr.initialRate * (1 - gr.band)) st.guardrailSpendingReal *= 1 + gr.adjustment;
    }
  }
}

/**
 * Yearly catastrophe events from this year's pre-drawn uniforms
 * (CAT_DRAWS_PER_TYPE per type, in a fixed order, drawn whether or not the
 * event is enabled or possible, so one setting never shifts another's draws).
 */
function drawYearlyCatastrophes(
  st: RunState,
  catU: Float64Array,
  off: number,
  s: Scenario,
  m: number,
  ageYear: number,
  retired: boolean,
  retirementMonth: number,
): void {
  const cat = s.catastrophes;
  if (!cat.enabled) return;
  const d = (type: number, j: number) => catU[off + type * CAT_DRAWS_PER_TYPE + j];

  // Draw slots (fixed, so each event keeps its own random draws): 0 unplanned expense,
  // 1 unused (formerly a second expense type), 2 job loss, 3 disability, 4 late-life care.
  // Mask bits follow CATASTROPHE_TYPES: 0 unplanned expense, 1 job loss, 2 disability, 3 care.

  // Unplanned expense (lump sum, any phase).
  const e = cat.unplannedExpense;
  if (e.enabled && d(0, 0) < e.annualProbability) {
    st.expenseCostReal = e.medianCost * Math.exp(e.spread * boxMuller(d(0, 1), d(0, 2))[0]);
    st.expenseMonth = Math.min(11, Math.floor(d(0, 3) * 12));
    st.catastropheMask |= 1 << 0;
  }

  // Job loss, disability (accumulation only, one interruption at a time).
  if (!retired && st.interruptionMonthsLeft === 0) {
    const events = [
      { type: 1, slot: 2, bit: 1, enabled: cat.jobLoss.enabled, p: cat.jobLoss.annualProbability, meanMonths: cat.jobLoss.meanMonths },
      { type: 2, slot: 3, bit: 2, enabled: cat.disability.enabled, p: cat.disability.annualProbability, meanMonths: cat.disability.meanYears * 12 },
    ];
    for (const ev of events) {
      if (!ev.enabled || d(ev.slot, 0) >= ev.p) continue;
      const start = m + Math.min(11, Math.floor(d(ev.slot, 3) * 12));
      if (start >= retirementMonth) continue;
      const duration = geometricFromUniform(d(ev.slot, 1), ev.meanMonths);
      st.interruptionType = ev.type;
      st.interruptionStartMonth = start;
      st.interruptionMonthsLeft = Math.min(duration, retirementMonth - start);
      st.catastropheMask |= 1 << ev.bit;
      break;
    }
  }

  // Late-life care (retirement, after startAge, one episode at a time).
  const care = cat.lateLifeCare;
  if (care.enabled && retired && ageYear >= care.startAge && st.careMonthsLeft === 0 && d(4, 0) < care.annualProbability) {
    st.careStartMonth = m + Math.min(11, Math.floor(d(4, 3) * 12));
    st.careMonthsLeft = geometricFromUniform(d(4, 1), care.meanYears * 12);
    st.catastropheMask |= 1 << 3;
  }
}
