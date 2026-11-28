# FinanceMC — Spec (v0.19)

Status: **approved; build in progress** (steps 1–4 done: engine, single-scenario screen, strategy comparison, optimizer; next: GitHub Pages deploy).

**Terminology used throughout:**
- **Nominal dollars:** the actual dollar amount in that future year.
- **Today's dollars (real):** that amount adjusted back for inflation, so it can be compared with present-day spending.

---

## 1. Purpose & audience

- A Monte Carlo simulator of long-term personal finance outcomes, used to compare basic investment strategies by the *range* of outcomes they produce, not a single projection.
- Audience: the owner plus friends/family. No accounts, no logins.
- Not financial advice. A short disclaimer appears in the footer and on first load.

## 2. Constraints

- **Cost: $0.** Free hosting, no paid services, no backend.
- **Privacy:** all computation runs in the user's browser. No data is sent anywhere.
- The owner will not maintain the code by hand, so favor clarity and tests over cleverness.
- **Desktop-first.** Mobile layout is not required for v1, but avoid choices that would block it later.

## 3. Architecture

| Concern | Choice |
|---|---|
| Language | TypeScript |
| UI framework | React + Vite |
| Simulation | Pure TS module running in a **Web Worker** (UI never freezes) |
| Charts | Apache ECharts (fan charts, histograms, scatter) |
| Hosting | **GitHub Pages**, deployed automatically by GitHub Actions on push to `main` |
| Persistence | Scenario encoded in URL (shareable link) + browser `localStorage` for saved scenarios |
| Testing | Vitest for the simulation engine (statistical sanity tests, deterministic seeds) |

### 3.1 Engine design (built for future taxes/accounts)

The simulation advances one period (month) at a time through an ordered **pipeline of steps**, each a small, independent function operating on the simulation state:

1. Draw random variables for the period (returns, inflation, catastrophe events)
2. Apply contributions (accumulation phase)
3. Apply asset returns
4. Apply fees
5. Apply catastrophe effects
6. Rebalance (if scheduled)
7. Apply withdrawals (retirement phase)
8. *(future)* Taxes
9. Record outputs

Portfolio state holds a **list of account buckets**, each with a `type`. v1 has exactly one bucket of type `taxable-ignored` (no tax). Adding 401k / Roth / taxable later means adding bucket types and a tax step, not rewriting the engine.

## 4. Inputs

All inputs have a default, a suggested range (grounded in history where applicable), and a hover tooltip (see §6).

### 4.1 Timeline
- Current age, retirement age, plan-to age (end of simulation; treated as age at death)
- Starting balance

### 4.2 Accumulation
- **Initial annual contribution** (annual only; added at the start of each year until retirement) and **annual contribution increases** (on top of inflation)
- Contribution amount is in today's dollars; annual contribution growth % is growth **above inflation** (e.g. real raises). So a flat 0% keeps contributions constant in today's dollars.

### 4.3 Retirement withdrawals
Withdrawal rule (choose one):
- **Fixed real dollars:** $X/yr adjusted for inflation (the classic "4% rule" style)
- **Fixed percentage:** X% of current balance each year
- **Guardrails:** start at X%, cut spending by Y% if the withdrawal rate rises above an upper bound, raise it if it falls below a lower bound

### 4.4 Portfolio
- Allocation across asset classes: US stocks, international stocks, bonds, cash
- **Median return for each asset class**, shown right beside its allocation; hover shows the historical reference. (Volatility and correlations stay in the advanced Market assumptions panel.)
- Rebalancing: none / annual / quarterly
- Optional glide path: allocation shifts linearly from a start mix to an end mix between two ages
- Annual fee (expense ratio, %)

### 4.5 Annuity (optional, off by default)
- Off / On toggle. Inputs: buy at age X, income starts at age Y (X ≤ Y ≤ X + 30), cost Z (premium, today's dollars).
- **Income is calculated, not entered:** income per year = Z × payout rate(X, Y, inflation protection). The payout rate is a life-only, unisex approximation:
  - Gompertz buyer mortality, hazard exp((age − 90)/9)/9, improving 1%/yr.
  - Insurer interest 4.5%/yr once payments start, 4%/yr while waiting; costs folded into these rates.
  - Inflation-protected income is priced to grow at the long-run inflation assumption.
  - Calibration: immediate ≈ 6.5% at 60, 7.3% at 65, 8.4% at 70, 9.9% at 75, 12.2% at 80; deferred ≈ 11% for 55→65, ≈ 49% for 65→85.
  - The full grid (start age 55–90 × years waited 0–30) is shown in the income tooltip, with the user's cell highlighted.
- Inflation protection toggle: on = income rises with inflation (and starts lower); off (default) = income fixed in dollars from the purchase date.
- The premium comes out of the portfolio at age X. If the portfolio can't cover it, a proportionally smaller annuity is bought (reported as a share of runs).
- Income is paid from age Y to the plan-to age. Before retirement it is reinvested.
- In retirement: with **fixed-dollar spending**, annuity income covers part of the spending target and the portfolio pays the rest (excess is reinvested). With **fixed percent / guardrails**, annuity income is spent on top of the portfolio withdrawal.
- Sustainable income (§9.1) includes annuity income; a purchase after retiring is charged in full in that calculation.
- No early-death modelling: the plan-to age is treated as age at death (pricing still assumes normal mortality, so the simulation shows a long life).

### 4.6 Simulation settings
- Number of runs (default 5,000; range 100 to 20,000)
- Random seed: **four digits** (1000–9999), with a "new random seed" button directly beneath it
- Display: nominal dollars or **today's dollars (default)**
- Internal time step is monthly (more accurate timing of contributions, withdrawals and events); inputs are annual unless noted.

### 4.7 Defaults
Current age 51, retirement 60, plan-to 95, starting balance $4M, contributions $300k/yr (0%/yr increases on top of inflation; a warning explains the on-top-of-inflation meaning when set over 3%); $300k/yr fixed-dollar spending; portfolio 80% US stocks / 15% international stocks / 5% bonds / 0% cash, with median returns of 6% for both stock classes and 4.5% for bonds (cash stays 3%); annuity (off) bought at 65 for $200k with income from 85 (10 years before the plan-to age); $300k spending you need (optimizer only).

## 5. Random variables

Every random variable is listed here with its distribution, parameters, and default. Defaults are approximate long-run US historical figures and **must be checked against a cited source during the build**.

### 5.1 Asset returns (annual parameters, simulated monthly)

- **Distribution:** correlated **lognormal**: monthly log-returns are multivariate normal (Gaussian) with the given correlation matrix.
- Parameters are entered as **median annual return** and **annual volatility** (std. dev. of the annual log-return, which is close to the std. dev. of the annual % return at these levels); the engine converts them to monthly log-space parameters.

| Asset | Median annual return (nominal) | Volatility | Suggested range (return / vol) |
|---|---|---|---|
| US stocks | ~9% | ~17% | 4–12% / 12–22% |
| Intl stocks | ~8% | ~19% | 4–11% / 14–24% |
| Bonds | ~4.5% | ~6% | 2–6% / 3–10% |
| Cash | ~3% | ~1% | 0–5% / 0.5–2% |

Default correlations (editable in an advanced panel): US–Intl 0.75, Stocks–Bonds 0.1, Cash ≈ 0 with all.

### 5.2 Inflation
- **Distribution:** **AR(1)** process with Gaussian shocks: each year's inflation = long-run mean + φ × (last year's inflation − mean) + Gaussian noise. High-inflation years therefore tend to cluster, as they have historically.
- Parameters: long-run mean (~3%), persistence φ (~0.6), shock std. dev. (~1.5%). Defaults to be checked against a cited source during the build.
- Tooltip explains persistence in plain language ("how much this year's inflation carries into next year").

### 5.3 Catastrophes (toggle; default **ON**)

Market crashes are **not** a separate catastrophe; they are covered by regular return volatility (§5.1). Catastrophes are **life events that hit cash flow**. Each type has its own on/off switch and editable parameters.

| Event | Phase | Frequency model | Severity model | Placeholder default |
|---|---|---|---|---|
| **Unplanned expense** (medical bills, home/car repairs, family support) | All | Bernoulli per year (prob. p) | Lump-sum withdrawal, Lognormal(median $M, spread s), in today's dollars | p = 8%/yr, median $25k, spread 1.0 (about the same expected cost as the former separate medical and other-expense events) |
| **Job loss / income interruption** | Accumulation | Bernoulli per year | Contributions paused for Geometric(mean m months) | p = 4%/yr, mean 6 months |
| **Disability** | Accumulation | Bernoulli per year | Contributions stop for Geometric(mean m years), capped at retirement age; optional living-cost draw of $Y/yr from the portfolio while disabled | p = 1%/yr, mean 3 yrs, draw $0 |
| **Late-life care costs** | Retirement, after age A | Bernoulli per year | Annual extra spending for a duration drawn from Geometric(mean m years) | p = 3%/yr after 75, $50k/yr, mean 2 yrs |

Only one of job loss / disability can be active at a time. Placeholder probabilities and sizes will be refined against cited sources during the build, and the sources shown in tooltips (§6).

## 6. Parameter tooltips (required for every random variable)

Hovering (or tapping, on mobile) any random-variable input shows:
- **What it is**, in plain language
- **Distribution** used (e.g. "Lognormal: returns can't go below −100% and have a long right tail")
- **Current parameters** (e.g. median 9%, volatility 17%)
- **Historical reference and suggested range**
- A **small sparkline of the distribution's shape**, so users can see what the random variable looks like
- For catastrophes: the implied odds over the plan (e.g. "5%/yr ≈ 92% chance of at least one crash over 50 years")

Non-random inputs get a shorter one-line tooltip.

## 7. Outputs

Per scenario:
- **Fan chart** of portfolio value over time (10th / 25th / 50th / 75th / 90th percentiles)
- **Chance your money lasts at each spending level** (default outcome chart): for each steady yearly spending level, the share of runs whose sustainable income reaches it. 95% sustainable income and the user's desired spending (fixed-dollar rule) are marked as points. The sustainable-income histogram was removed as unhelpful.
- **Ending balance** toggle: histogram with the y-axis as **% of runs**, where runs that ran out of money get their own "Ran out" bar (not merged into the lowest bin); or a "chance of at least X" curve that starts at the share with money left.
  - Companion toggle: **"chance of at least X" curve** (cumulative), e.g. "70% chance of at least $80k/yr".
  - Default metric: **sustainable income**; toggle to ending balance.
- **Annual withdrawal (personal spending) chart and table**: by age, shown in **both nominal dollars and today's dollars** side by side (percentile bands for each), so future spending can be compared directly with today's.
- **Key metrics** (tiles, in this order): median balance at retirement; median ending balance; median sustainable income (see §9); **95% sustainable income** (fixed 5th percentile: the steady spending that lasts in 95% of runs); withdrawal plan success (never running out before the plan-to age).
- **Catastrophe log:** how often each catastrophe fired across runs, and the outcome gap between runs with and without them
- The global nominal/today's-dollars toggle (§4.5) controls the balance charts and the balance figures (balance at retirement, ending balance) in the cards and the Compare table. Sustainable-income figures always stay in today's dollars (they are steady buying power, so they have no single nominal value) and say so when nominal is on. The withdrawal view always shows both.

## 8. Strategy comparison

- Up to **4 strategies**. "Add comparison strategy" copies the selected one; each can be renamed or removed.
- **Per strategy (plan):** retirement age, saving, retirement spending rule, portfolio (allocation, rebalancing, fee, glide path), annuity.
- **Shared by all (situation):** current age, plan-to age, starting balance, market assumptions (including median returns), life events, risk limit and spending you need (both optimizer only), simulation settings. Sidebar sections are badged "This strategy" or "Shared" once there is more than one strategy. No section mixes the two, except Portfolio, where each shared median-return field carries its own "Shared" tag. Retirement age sits at the top of the Retirement section (withdrawal rule and spending).
- All strategies use the **same random draws** (common random numbers), so differences reflect the strategy, not luck.
- Header toggle: **One strategy** (full results for the selected strategy) / **Compare**.
- Compare view:
  - Table: plan summary rows (rows identical across strategies are muted) and outcome rows (best value marked ▲), plus a run-by-run comparison with the first strategy (share of runs with higher / lower sustainable income).
  - "Chance of at least X" curves per strategy (sustainable income or ending balance) with the target marked. Overlaid histograms were rejected as unreadable.
  - Portfolio value by age: median (solid) and 10th percentile (dashed) per strategy; retirement-age markers.
  - Median yearly spending in retirement per strategy.
- Each strategy keeps a fixed color (4-slot categorical palette, validated for color-vision deficiency).
- Results are cached per strategy, so editing one strategy reruns only that one.
- Share links and autosave hold all strategies.

## 9. Optimizer

Goal: find the plan settings that best match the user's tolerance for bad long-term outcomes.

### 9.1 Default objective (v1)
> **Maximize median sustainable income**, subject to: **P(sustainable income < target) ≤ X%**

Withdrawals and markets are simulated all the way from retirement to the plan-to age (death), including inflation and catastrophes.

**Definition:** for each simulated run, **sustainable income** = the highest constant annual spending, in today's dollars, that the portfolio can fund every year from retirement to the plan-to age without running out, given that run's market, inflation and catastrophe path.
- This can be computed exactly in one pass per run (the balance path is linear in the spending amount), so it adds little compute cost.
- Across runs this gives a distribution: the optimizer maximizes its median and requires that no more than X% of runs fall below the target.

User sets:
- Spending you need (today's dollars/yr), set only in the optimizer panel
- Risk limit X: maximum acceptable shortfall probability (default 5%), set only in the optimizer panel.

The optimizer always measures plans with **steady (constant real) spending**. The withdrawal rules in §4.3 (e.g. guardrails) apply only in the regular simulation and comparison views. Rule-aware optimizing is a possible future feature.

### 9.2 Search modes (what the optimizer may change)
More saving and later retirement always raise income, so they are never maximized freely. Instead:
- **Best mix** (main mode): for the strategy's current saving and retirement age, find the allocation (and optional glide path) that does best on the objective while meeting the risk limit.
- **Earliest retirement:** the earliest retirement age (within user bounds) that meets the risk limit, using the best mix at each age.
- **Least saving:** the smallest yearly contribution (within user bounds) that meets the risk limit, using the best mix at each amount.

**Allocation search space:** total stock share from 0% to 100% in 5% steps. The US/international split keeps the strategy's current ratio; cash stays at the strategy's current %; bonds take the rest. With glide path on, the search also covers the ending stock share and the age the shift finishes.

### 9.3 Objective choice
- **Median sustainable income** (default), or
- **95% sustainable income:** the 5th percentile of sustainable income (tends toward more balanced mixes).
Both subject to P(sustainable income < target) ≤ X. The results say when the risk limit isn't binding, and note that results depend heavily on the return assumptions.

**No feasible plan:** show the plan with the lowest shortfall chance and how far it misses (e.g. "best possible is 18%; your limit is 10%").

### 9.4 Method
- Optimizes the selected strategy (header: **Optimize**). Random paths (returns, inflation, life-event draws) are generated once and reused for every candidate; only sustainable income is computed (no chart data). Work is split across up to 6 Web Workers by run range, so each worker holds only its slice of the paths.
- **Quick pass** over every candidate at up to 1,000 runs (scaled down for large searches to ~400,000 plan-runs in total, never below 500), then the best candidates (top 8 in best-mix mode; top 2 plus the 2 lowest-shortfall per level otherwise, within a 3-point margin of the limit) are **rechecked at the full run count**. The strategy's own plan is scored the same way for reference.
- **Glide paths** (optional): start at the current age; end share in 10% steps below the start share; end age at retirement −5 / 0 / +5 / +10 in best-mix mode, at retirement in the other modes (where start shares are also limited to 10% steps).
- Typical times on an 8-core machine: best mix with glide paths (380 plans) ≈ 6 s; earliest retirement over 16 ages with glide paths (1,040 plans) ≈ 9 s. Progress bar and Cancel.
- **Output:** headline answer (with notes when the risk limit isn't binding or the answer sits at the edge of the search range); a table (best-mix: top 5; other modes: best plan at each level) with the current plan for reference; a **trade-off scatter** of every candidate (objective vs. shortfall) with the risk limit shaded, the recommendation and the current plan marked. "Add as strategy" adds the plan as a new strategy and opens Compare.
- Optimizer settings are saved in the browser (not in share links). The spending you need and risk limit are shared scenario inputs.

### 9.5 Future objectives
User-chosen constraints such as "P(running out of money before age N) ≤ X" (the safe-spending objective and the least-saving search are now in v1, §9.2–9.3).

## 10. Out of scope for v1 (planned later)

- Taxes and account types (401k, Roth, taxable, RMDs). The engine is designed for these (§3.1).
- Social Security / pensions as income streams (easy to add as pipeline steps)
- Historical bootstrap returns model
- Real-time market data, user accounts

## 11. Decision log

- v0.2: AR(1) inflation; no separate crash event; desktop-first; median sustainable income objective with full simulation to plan-to age; withdrawals reported in nominal and today's dollars.
- v0.3: sustainable-income definition confirmed; optimizer uses steady spending; disability added; medical expense split out with $50k median; default numbers to be verified against cited sources during the build.

- v0.19: balance cards and Compare balance rows follow the dollars toggle; income figures stay in today's dollars, labeled when nominal is on.
- v0.18: new defaults (age 51, $4M, $300k/yr saving, retire 60, $300k/yr spending, 80/15/5 stocks/intl/bonds, 6% stock returns).
- v0.17: perpetual income (balance at retirement × perpetual withdrawal rate) removed entirely: metric, Compare row and input.
- v0.16: "Safe spending" renamed "95% sustainable income" and fixed at the 5th percentile; risk limit removed from the inputs (optimizer only); result tiles reordered (balance at retirement, ending balance, median income, 95% income, plan success); perpetual-income tile removed.
- v0.15: spending floor removed from the inputs and results (it duplicated safe spending vs. plan success); it lives only in the optimizer as "Spending you need". Compare outcome curves mark each strategy's safe spending.
- v0.14: safe spending (risk-limit percentile of sustainable income) replaces the 10th percentile everywhere (results tile, compare row, optimizer objective); risk limit default 5% and shown under Retirement; sustainable-income histogram replaced by the "chance your money lasts" curve; ending-balance histogram gets a separate "Ran out" bar.
- v0.13: "Target income" renamed "Spending floor" (the least yearly income you could live with; a yardstick, not what is spent) and moved under Retirement with a Shared tag; Goal section removed, perpetual withdrawal rate moved to Simulation.
- v0.12: "Add strategy" button renamed "Add comparison strategy"; Post-retirement spending section renamed Retirement and now holds retirement age.
- v0.11: annual contribution increases default to 0%; "Mixed" section badge removed (retirement age moved to Pre-retirement saving; shared median returns tagged individually); medical and other large expense merged into one Unplanned expense event.
- v0.10: contributions are annual only (monthly option removed from the UI; saved monthly amounts convert to yearly totals); fields renamed "Initial annual contribution" and "Annual contribution increases".
- v0.9: contribution growth defaults to 3% above inflation, relabeled "Growth above inflation", with a warning above 3%; annuity income starts by default at 85 (plan-to age − 10).
- v0.8: sections renamed Pre-retirement saving / Post-retirement spending; sub-group toggles are Off / On; annuity income calculated from cost and ages (§4.5), deferral capped at 30 years.
- v0.7: optimizer built (§9.4): shared pre-drawn paths, parallel workers, adaptive quick pass, trimmed glide search in per-level modes.
- v0.6: optimizer design settled (§9): best-mix / earliest-retirement / least-saving modes; search over total stock share; median or 10th-percentile objective; infeasible fallback.
- v0.5: internal time step stays monthly (owner decision); strategy comparison built (§8): plan vs shared fields, compare view.
- v0.4 (build feedback): contributions default to annual; default age 50 (with $400k / $20k/yr); median returns beside allocation; four-digit seed with reseed button beneath; annuity added (§4.5).
- v0.3: histogram y-axis is % of runs, with a cumulative "chance of at least X" toggle; histogram defaults to sustainable income, with ending balance as a toggle.

No open questions remain.
