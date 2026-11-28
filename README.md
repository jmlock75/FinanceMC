# FinanceMC

A free Monte Carlo retirement planner that runs entirely in your browser.

**Live site:** https://jmlock75.github.io/FinanceMC/

Enter your age, savings, contributions, retirement spending and portfolio mix. FinanceMC simulates thousands of possible market, inflation and life-event paths and shows:

- your portfolio's range of outcomes by age
- **sustainable income**: the steady yearly spending that lasts to your plan-to age (median, and the amount that lasts in 95% of runs)
- the chance your withdrawal plan runs out of money
- side-by-side comparison of up to four strategies
- an optimizer that searches stock/bond mixes, the earliest retirement age, or the least saving needed

Nothing is sent anywhere: all calculations run in your browser, and your inputs are saved only in your browser's local storage.

This is an educational tool, not financial advice. Results depend entirely on the assumptions you enter.

## Running locally

```
npm install
npm run dev
```

`npm test` runs the test suite and `npm run build` builds the site into `dist/`. Pushing to `main` deploys to GitHub Pages via the workflow in `.github/workflows/deploy.yml`.

See [SPEC.md](SPEC.md) for the full design.
