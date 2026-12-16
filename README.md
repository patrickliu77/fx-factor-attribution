# FX Factor Attribution Dashboard

What accounted for today's move in the dollar? This project decomposes daily
returns on six USD pairs into currency baskets, external market factors and a
residual. It fits **54 rolling specifications** across six pairs, three training
windows and three estimators. The main view uses **126-observation OLS**.

[Open dashboard](https://patrickliu77.github.io/fx-factor-attribution/#/fx) ·
[Local setup](#running-locally) · [Model checks](#model-checks) ·
[中文模型讲义](docs/INTERVIEW_CN.md)

**Market data through 15 December 2026** · The 16 December build contains 229,284 daily attribution
records, including 72 provisional records. All six pairs have provisional results
for 15 December. The USD/MXN timing study uses confirmed observations through
14 December. [Check the current build](https://patrickliu77.github.io/fx-factor-attribution/build.json).

[![Six-month dollar performance and daily attribution for six pairs on 15 December 2026](docs/images/fx-overview-2026-12-15.png)](https://patrickliu77.github.io/fx-factor-attribution/#/fx)

## Explore the dashboard

| View | What to inspect |
|---|---|
| [FX](https://patrickliu77.github.io/fx-factor-attribution/#/fx) | Compare percentage returns or indexed levels. Hover or use the arrow keys to read a shared date. Select a pair to isolate its line. |
| [Daily attribution](https://patrickliu77.github.io/fx-factor-attribution/#/fx) | Switch between cards and a table sorted by absolute residual. Group columns sort by magnitude and retain the sign. |
| [Attribution](https://patrickliu77.github.io/fx-factor-attribution/#/attribution) | Select 1, 5 or 21 observations, a window and an estimator. Click a legend entry to isolate a contribution across pairs. |
| [Pair research](https://patrickliu77.github.io/fx-factor-attribution/#/research/USDMXN/21) | Select dates within the last 252 observations. Compare cumulative actual and explained returns, inspect individual factors, or export daily rows to CSV. |
| [Model checks](https://patrickliu77.github.io/fx-factor-attribution/#/checks) | Review screened quotes, compare lags on matched dates, adjust [USD/MXN timing weights](https://patrickliu77.github.io/fx-factor-attribution/#/checks/blend/USDMXN) and export CSV results. |
| [News](https://patrickliu77.github.io/fx-factor-attribution/#/news) | Browse linked sources and saved editions. The latest audio briefing in this snapshot dates to 18 September 2026. |
| [Methodology](https://patrickliu77.github.io/fx-factor-attribution/#/methodology) | Look up factor definitions, alignment assumptions, model fitting and source conventions in English or Chinese. |

**How to reconcile prices and attribution.** The price chart shows simple
returns. Five sessions require six closes. YTD starts at the last shared close
of the previous year. Month and year ranges use the last shared close on or
before the calendar boundary. For [USD/MXN over five sessions](https://patrickliu77.github.io/fx-factor-attribution/#/research/USDMXN/5),
the 8–15 December price change was −0.1689%. Adding the five daily log returns
dated 9–15 December gives −16.91 bp. Convert with `100 × expm1(log_bp / 10000)`.

The attribution chart sums saved rows, each using that day's rolling fit.
The error panel scores only confirmed rows. A provisional observation can
change on the next update. If a price has no matching attribution, the view
flags the date and withholds the full-period percentage. For example, USD/MXN
has a quote on 9 February 2026 but no attribution across the credit-series splice.

<details>
<summary>USD/MXN over 21 observations · cumulative returns and factor totals</summary>

[![Cumulative USD/MXN return, explained component and residual with individual factor totals](docs/images/period-2026-12-15.png)](https://patrickliu77.github.io/fx-factor-attribution/#/research/USDMXN/21)

</details>

<details>
<summary>Five-day attribution across all six pairs · 9–15 December 2026</summary>

[![Signed factor groups and residuals for the five trading days ending 15 December](docs/images/attribution-2026-12-15.png)](https://patrickliu77.github.io/fx-factor-attribution/#/attribution)

</details>

## How it works

![Market observations are aligned for each pair, fitted with three estimators, and saved as daily systematic, exogenous and residual contributions.](src/fxdash/web/static/figures/pipeline-en.svg)

All quotes measure units of foreign currency per US dollar. A positive return
means dollar strength. For each date `t`, the model estimates coefficients on
the preceding eligible observations, then applies them to the aligned factor
moves for `t`. The fitted intercept stays in the reported residual.

```text
return_bp[t]       = 10,000 × ln(price[t] / price[t−1])
contribution[i,t]  = 10,000 × beta[i, through t−1] × factor_move[i,t]
residual_bp[t]     = return_bp[t] − sum_i contribution[i,t]
```

**USD/MXN on 15 December 2026** fell **19.01 log bp** in the provisional
[daily results](https://patrickliu77.github.io/fx-factor-attribution/#/research/USDMXN).
The dollar and carry baskets contributed **+61.48 bp** and external markets
**−1.65 bp**. The residual of **−78.84 bp** more than offset the positive
basket contributions. The signed contributions add up to the observed return.
The cards use absolute contributions to show group shares.

![The rolling training window ends before the attribution date.](src/fxdash/web/static/figures/timeline-en.svg)

| Estimator | Factor set and fit |
|---|---|
| OLS | Least squares on the baseline factors |
| Ridge | The same factors with coefficient shrinkage |
| Post-Lasso | Lasso selection from an expanded menu followed by OLS on the selected columns |

The training windows contain **63, 126 or 252** observations. Ridge and Lasso
reselect penalties every 21 observations using three forward validation splits.
Each split learns its scaling from the training fold. Attribution uses coefficients
in the original factor units. Comparing post-Lasso to OLS also changes the set of
candidate factors.

The Attribution page sums daily contributions over the selected period. Its
PCA panel monitors common variation in the full currency panel. The pair-level
regressions use leave-one-out baskets. The pair comparison reports MAE and RMSE
on shared final dates across the three estimators.

## Factors and sources

The common factors are the mean return of available peer pairs, a carry basket,
changes in two US minus foreign yield spreads and the change in VIX. Carry is
the mean USD return against JPY and EUR less the mean against MXN and AUD.
Both baskets exclude the target pair. They use same-session peer returns, so
training through yesterday does not make this a pre-market forecast.

| Pair | Extra baseline factors | Short / long tenors | Foreign source | US / foreign offset |
|---|---|---|---|---|
| USD/EUR | None | 2Y / 10Y | Deutsche Bundesbank | 1 / 0 |
| USD/JPY | Gold | 2Y / 10Y | Japan Ministry of Finance | 1 / 1 |
| USD/CAD | WTI | 2Y / 10Y | Bank of Canada Valet | 1 / 1 |
| USD/NOK | Brent | 3Y / 10Y | Norges Bank | 1 / 1 |
| USD/AUD | Copper, gold | 2Y / 10Y | Reserve Bank of Australia F2 | 1 / 1 |
| USD/MXN | EMB | 364-day / derived long yield | Banxico SIE | 0 / 0 |

Yahoo Finance supplies FX, commodities and ETFs. FRED supplies US yields,
VIX and credit spreads. Mexico uses 364-day Cetes and a derived yield from the
7–10 year government bond benchmark, matched with US 1Y and 10Y yields.
Post-Lasso adds HYG less IEI log returns and the change in high-yield OAS.
AUD adds only the ETF spread under the eight-factor cap.

Offsets apply to the US-close and foreign-yield groups respectively. The
[alignment code](src/fxdash/data/alignment.py) finds the most recent source
observation dated on or before each FX session, including releases between FX
sessions. It limits carry-forward to seven trading days, then applies the
[pair offsets](src/fxdash/config.py). A value of 1 uses the preceding FX
session's aligned input. Daily labels cannot establish exact intraday availability.

Revision `2026-12-14.fx-quality-asof` preserves the original quotes and excludes
the two returns touching each rejected close. The December review identified
four closes more than 1% outside their reported ranges and one manually reviewed
NOK quote. A large move alone does not trigger removal. See the
[review evidence and migration procedure](docs/FX_QUALITY.md) before updating
an older local history. Regular updates preserve final records.

## Model checks

**Did yesterday's factors help?** The answer depends on how many coefficients
the model estimates and how strongly it regularises them. Here are the
[USD/MXN lag tests](https://patrickliu77.github.io/fx-factor-attribution/#/checks/shrink/USDMXN)
on 3,811 matched dates through 14 December 2026. All four fits retain the
current factors and use the same preceding 126 eligible observations.

| Additional inputs | RMSE (bp) | Change vs baseline (bp) | Paired 95% interval for change |
|---|---:|---:|---:|
| None | 65.35 | — | — |
| All factors at t−1 | 65.85 | +0.51 | [−1.20, +2.33] |
| External factors at t−1 | 64.98 | −0.37 | [−2.01, +1.36] |
| All factors at t−1, with L2 shrinkage on lag coefficients only | 64.10 | −1.24 | [−2.20, −0.22] |

Changes use unrounded errors. The shrinkage result varied over time. It raised
RMSE by 1.15 bp in 2012–17 and lowered it by 3.30 bp in 2018–22. The controls
are exploratory. The production fit has no extra lag block.

[![Matched USD/MXN lag tests by period, with paired uncertainty intervals across all six pairs](docs/images/lag-check-2026-12-15.png)](https://patrickliu77.github.io/fx-factor-attribution/#/checks/shrink/USDMXN)

**What changed when we moved the external inputs back one session?** On
3,871 matched USD/MXN dates through 14 December 2026, the baseline had a
reconstruction RMSE of **65.12 bp**. Moving the external inputs back raised it
to **68.54 bp**. Averaging the two daily estimates before scoring lowered it to
**61.88 bp**. The FX baskets stayed on the same day in both fits.

The equal blend lowered historical RMSE for three of six pairs. Only **1 of 126**
planned USD/MXN forward observations had been recorded by 15 December.
The daily dashboard still uses the original timing for each pair.

<details>
<summary>Check the daily errors and adjust the timing weights</summary>

[![USD/MXN timing weights, reconstruction errors and matched dates through 14 December](docs/images/model-checks-2026-12-15.png)](https://patrickliu77.github.io/fx-factor-attribution/#/checks/blend/USDMXN)

</details>

The [timing study](docs/TIMING_DESIGN.md) asks whether lagged factors improve
reconstruction. It scores held-out dates with realised factors from one archived
data vintage. Its intervals describe that history. They do not establish
tradability, causality or an optimal future weight.

- **Lags.** Additional lags follow the pair offsets. The main comparison requires
  five prior factor rows so the alternatives share evaluation dates.
- **Alternative timing.** Fit two regressions on shared confirmed dates. Blend
  their signed daily contributions, then compute RMSE across the resulting daily
  residuals. The sample can differ from the lag comparison.
- **Forward check.** A complete live update can add the first score for a new
  confirmed USD/MXN date. The comparison waits for 126 distinct dates.
  Replays never advance it or switch the daily model. Preserve
  `outputs/diagnostics/mxn_forward/` when migrating machines.

Full runs with reports enabled refresh `outputs/diagnostics/timing.json`.
If the report fails validation, attribution remains available. To regenerate
the default study from saved inputs or run separate experiments, use PowerShell
from the repository root after setup. The last two commands need new destinations.

```powershell
$env:PYTHONPATH = "src"
$env:OPENBLAS_NUM_THREADS = "1"
.\.venv\Scripts\python.exe -m fxdash.research.timing
.\.venv\Scripts\python.exe -m fxdash.research.timing --window 252 --out outputs/research/replay252
.\.venv\Scripts\python.exe -m fxdash.research.timing_sensitivity --out outputs/research/sensitivity.json
```

## Running locally

Use PowerShell from the repository root on Windows. The source repository
excludes `data/`, `outputs/`, `site/` and credentials. A fresh clone needs
market data before it can serve populated charts.

### 1. Create the environment

Install a persistent 64-bit Python 3.13 interpreter. The helper looks for a
suitable installation and accepts `-BasePython` with an explicit executable path.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops\setup_runtime.ps1
```

If you already have a compatible environment and restored data and results,
skip to step 3 to inspect the saved dashboard.

### 2. Prepare data and run the first backfill

- **Banxico.** Set `BANXICO_TOKEN` for online Mexican yield requests.
- **FRED.** Set `FRED_API_KEY` for API access. Without it the loader tries the
  public CSV export. Available history can vary by series.
- **Historical spread file.** Provide an authorised copy of
  `data/user/fred_BAMLH0A0HYM2.csv` with a header, dates in the first column and
  spread levels in percentage points in the second. The file must cover the
  historical segment starting in 2010 and overlap the live series. The
  [loader](src/fxdash/data/hy_oas.py) checks the overlap and splices at
  7 February 2026. A recent download alone may be insufficient.

The credential helper prompts locally. It stores the selected values in the
Windows user environment in plaintext. Omit any names you already manage
separately. Start a new PowerShell session if you ran the helper in a child shell.

```powershell
.\ops\configure_delivery_credentials.ps1 -Names BANXICO_TOKEN,FRED_API_KEY
$env:PYTHONPATH = "src"
$env:OPENBLAS_NUM_THREADS = "1"
$env:OMP_NUM_THREADS = "1"
$env:MKL_NUM_THREADS = "1"
.\.venv\Scripts\python.exe -m fxdash.run --mode backfill --start 2010-01-01
```

### 3. Start the dashboard

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops\serve.ps1
```

Open [localhost on port 8321](http://127.0.0.1:8321/#/fx). Pass `-Port 8322`
to the script to use [port 8322](http://127.0.0.1:8322/#/fx) instead. The server
reads saved attribution and reloads new results. Starting the server does not
schedule calculations, publish a site or send messages.

### 4. Update attribution

Run the following in a second terminal for an incremental update.

```powershell
$env:PYTHONPATH = "src"
.\.venv\Scripts\python.exe -m fxdash.run --mode live
```

For automatic updates, [register the Windows task](ops/README.md#registering-the-tasks)
`fxdash-live` with the desired local time. The registration script defaults to
19:30 and accepts `-At`. Check the actual trigger in Task Scheduler. The task
supervisor limits numerical library threads and records each attempt under
`outputs/task_runs/live/`. The dashboard distinguishes the latest attempt from
the last successful calculation.

## News notes

The optional narrative job screens the 126-observation OLS residuals. A pair
qualifies when the absolute residual reaches 50 bp and its absolute z score
reaches 2. The score divides the residual by the standard deviation of the
previous 126 residuals. At most three pairs are selected per date. A cited
headline provides context. The regression does not assign it a causal effect.

## Daily briefing and delivery

News generation, speech, subscriptions, publishing and cloud jobs each require
separate configuration. The weekday 09:00 New York target applies to configured
briefing jobs. A visible archive or subscription form cannot confirm that new
editions are being delivered. See the [news and delivery guide](docs/NEWS_AND_DELIVERY.md),
[Windows operations](ops/README.md) and [cloud operations](docs/CLOUD_OPERATIONS.md).

## Working on the project

| Area | Entry point or output |
|---|---|
| Market inputs and alignment | [Data sources](src/fxdash/data/) and [factor panels](src/fxdash/factors/build.py) |
| Rolling estimation | [Models](src/fxdash/models/), [attribution](src/fxdash/attribution/) and [schedule](src/fxdash/schedule/) |
| Saved results | `outputs/contract/`, `outputs/run_manifest.json`, `outputs/status.json` and `outputs/reports/` |
| Experiments | [Research modules](src/fxdash/research/) and [earlier offline evaluation](docs/RESEARCH_FINDINGS_20260908.md) |
| Dashboard | [FastAPI and static build](src/fxdash/web/), [browser assets](src/fxdash/web/static/) and [font licences](src/fxdash/web/static/fonts/README.md) |

Run the following checks from the repository root. Some tests use Node.js.
The browser audits additionally require Playwright, Chromium and a running
dashboard. Set `FXDASH_PLAYWRIGHT` to the file URL of Playwright's `index.mjs`
when it is installed outside the project.

```powershell
$env:PYTHONPATH = "src"
.\.venv\Scripts\python.exe -m pytest
node ops/render_methodology_figures.mjs --check
node ops/audit_frontend.mjs http://127.0.0.1:8321 outputs/research/frontend
node ops/audit_timing.mjs http://127.0.0.1:8321 outputs/research/timing-browser
```

To create a local static export, run
`python -m fxdash.web.build --out site/preview` in the activated project
environment with `PYTHONPATH=src`. Publication is a separate operation.
