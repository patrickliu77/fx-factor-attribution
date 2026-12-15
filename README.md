# FX Factor Attribution Dashboard

Daily factor attribution for USD/EUR, USD/JPY, USD/CAD, USD/NOK, USD/AUD and
USD/MXN. The dashboard shows how each currency's move relates to dollar and carry
factors, interest rates, volatility, commodities and credit. The part left over is
reported as a residual, with a news note when it is unusually large.

[Open the dashboard](https://patrickliu77.github.io/fx-factor-attribution/)
or read the [methodology](https://patrickliu77.github.io/fx-factor-attribution/#/methodology).
Local Windows jobs update attribution each evening and prepare weekday briefings
with text and saved English and Chinese audio. Readers can subscribe by email
from the News page. The target is 09:00 New York time, with same-day catch-up
when the computer becomes available later. GitHub Pages serves the last published
snapshot; it does not run the analysis while the computer is off.

Cloud-runner code and disabled scheduling workflows are available in this
repository. They restore private checkpoints, reuse the same calculations and
briefing code, and guard publication and email against duplicate attempts.
Storage and account access have not been provisioned, and production still runs
locally. See the [cloud operations guide](docs/CLOUD_OPERATIONS.md) for activation,
recovery and the live checks still required.

The analysis covers completed trading days. Attribution dates, news observation
times and publication dates are kept separate. See the
[September 14 delivery notes](docs/RELEASE_20260914.md) for earlier operational
checks, the [timing study](docs/TIMING_DESIGN.md) for the December model review
and the [Chinese interview notes](docs/INTERVIEW_CN.md) for a worked example.
The [offline research findings](docs/RESEARCH_FINDINGS_20260908.md) cover model
selection. The production estimators and the historical attribution convention
are unchanged. Local changes appear on a public site only after a separate release.

## Exploring the local dashboard

Open `#/fx` to compare the six USD quotes from a common starting close of 100.
Select a row to emphasise one pair. The headline percentages describe simple
price changes over the selected range. The attribution cards retain signed
daily log returns in basis points. Each pair page has a 252-observation timeline,
including provisional status and carried quotes for the selected date.

Open `#/checks` to compare the aligned 126-observation OLS fit with extra lags,
restricted factor sets, an intercept adjustment, bounded peer moves or a
two-clock blend. Select a period and a pair for the paired RMSE comparison and
last matched attribution. CSV exports include both sample dates and error units.
This is a reconstruction study on one vintage of realised market inputs. Rolling
the training cutoff forward does not make revised data available in real time.

Full runs with reports enabled automatically refresh `outputs/diagnostics/timing.json`.
The API checks the input hash, model revision, contract date, checksum and
contribution sums. A missing or incompatible study leaves attribution available.
On full live runs, an expired fallback input stops the write before model fitting.
Recent fallbacks and extreme FX closes are reported for review.

To rebuild only the optional study from the latest archived inputs, run the
following from the project root in PowerShell. The last two commands write to
new destinations for offline experiments and refuse to overwrite earlier results.

```powershell
$env:PYTHONPATH = "src"
$env:OPENBLAS_NUM_THREADS = "1"
.\.venv\Scripts\python.exe -m fxdash.research.timing
.\.venv\Scripts\python.exe -m fxdash.research.timing --window 252 --out outputs/research/replay252
.\.venv\Scripts\python.exe -m fxdash.research.timing_sensitivity --out outputs/research/sensitivity.json
```

The sensitivity command measures lag-only shrinkage, the effect of excluding
two NOK observations from other dollar baskets and the robustness of the
close-time result. Neither replay mode advances the USD/MXN forward comparison.
The forward ledger is local to `outputs/diagnostics/mxn_forward/`. Preserve it
when migrating a machine. Run `node ops/audit_timing.mjs http://127.0.0.1:8321 outputs/research/browser`
with Playwright available to exercise the charts, matched scores and CSV export.

## How it works

![Market observations are aligned for each pair, fitted with three estimators, and saved as daily systematic, exogenous and residual contributions.](src/fxdash/web/static/figures/pipeline-en.svg)

All quotes use USD/XXX, so a positive return means dollar strength. Daily returns
are logarithmic. Each factor contribution is its move on day `t` multiplied by a
coefficient estimated through `t-1`:

```text
contribution[i, t] = beta[i, t] * factor_move[i, t]
residual[t] = FX_return[t] - sum(contributions[t])
```

The FX page groups the result into systematic contributions (dollar and carry),
exogenous contributions (the remaining factors), and the residual. The Attribution
page separates the exogenous group into rates, risk and commodities. Period views
add the daily records over the last 1, 5 or 21 trading observations.

The coefficients use rolling windows of 63, 126 and 252 trading observations.
OLS at 126 days supplies the FX page and news trigger; the Attribution page lets
readers compare windows, estimators and return periods. Open a currency pair from
either page to see its individual daily contributions, coefficient history,
training R² and residual z scores. Lasso includes a factor selection history.
The public research view shows the latest 252 trading observations.

Each research page also compares OLS, Ridge and post-Lasso on shared, final
observations. The table reports residual MAE and RMSE, factor-allocation
differences from OLS, and Lasso selection changes. A recent 252-observation view
sits above the full-history comparison. These use realised factor moves and
historical data, so they evaluate return reconstruction, not forecasts. The wider
Lasso menu means its comparison includes both estimator and factor-set effects.

![The estimation window runs from t minus w through t minus one. Its coefficients are applied to factor moves on day t, then the window advances one trading day.](src/fxdash/web/static/figures/timeline-en.svg)

| Estimator | Calculation |
|---|---|
| OLS | Fits the baseline factor set |
| Ridge | Fits the same set with coefficient shrinkage |
| Lasso + OLS | Selects from a wider menu, then fits OLS on the retained columns |

Factors are standardised inside the training window. Final coefficients are
converted back to their original units for attribution. Ridge and Lasso choose
their penalties using three forward time series splits, reselecting every 21
trading observations. Within each split, means and scales are learned from the
training fold alone and applied unchanged to its validation fold. Each estimator
keeps its own result.

Neutral comparison badges compare the three contribution groups across estimators,
scaled by the pair's recent residual size. Similar estimates may still leave a
large residual, which has its own flag. The badges always refer to the latest
daily 126-observation comparison. Rolling PCA and model health checks
provide further context on common currency structure and changes in fit.

Open **Market structure, PCA** on the Attribution page to inspect three saved
diagnostics: PC1's share of standardised panel variance, its absolute correlation
with the full-panel dollar basket, and carry's projection R² onto PC2 and PC3.
The selected training window applies to this view; the regression model and
return period do not. Each fit ends before its labelled record date.

PCA is retained as a check on common currency structure. It does not compress
the external factor matrix for regression or allocate daily returns. Its variance
share is a property of the training panel, not a percentage of today's move.
The monitoring baskets use the full panel; single-pair attribution excludes the
target. Principal-component ranks carry no automatic economic names. Ridge
handles coefficient shrinkage and post-Lasso handles factor selection.

Calculation revision `2026-12-14.fx-quality-asof` screens suspect FX closes
before building returns and peer baskets. It also preserves external releases
between FX sessions. Contract and PCA field layouts remain at `1.1.1`.
See [quote checks and migration](docs/FX_QUALITY.md) before running a live
increment against data produced by an earlier revision.

These are statistical return decompositions. A contribution describes the fitted
association with an observed factor move; it does not establish an event's causal
effect. Percentages on the FX cards use the sum of absolute group contributions
as their denominator. Signed bp values show the direction and possible offsets.

## Factors and sources

The common core is a dollar factor, a carry factor, short and long US minus foreign
yield differential changes, and the daily change in VIX. Dollar and carry exclude
the currency pair being explained. Dollar averages available returns from the other
five pairs. Carry uses fixed low yield (JPY, EUR) and high yield (MXN, AUD) groups.

| Pair | Additional baseline factors | Foreign yield source |
|---|---|---|
| USD/EUR | Common core only | Deutsche Bundesbank |
| USD/JPY | Gold | Japan Ministry of Finance |
| USD/CAD | WTI crude | Bank of Canada Valet |
| USD/NOK | Brent crude | Norges Bank |
| USD/AUD | Copper, gold | Reserve Bank of Australia F2 |
| USD/MXN | EMB return | Banxico SIE |

Lasso also considers `HY_EXCESS` (HYG less IEI log returns) and `dHY_OAS`
(the change in the US high yield spread). AUD adds only `HY_EXCESS`. Each pair
has at most eight candidates.

Yahoo Finance supplies prices and ETF data; FRED supplies US yields, VIX and credit
spreads. Foreign yields use the official sources above, with US maturities matched
to each leg. The data are aligned by effective market close using fixed offsets
for each pair.

Downloads fall back to the last successful cache, then a supplied local file.
The latest panel row and rows awaiting delayed releases are marked provisional.
Daily runs can replace those rows when source dates advance and retain an audit
of the changes. Completed history stays frozen during regular runs.

## News notes

The narrative layer starts when both `|residual_z| >= 2` and
`|residual| >= 50 bp`, with at most three pairs selected on a date. Google News
RSS supplies dated reporting. Gemini receives that reporting, daily model facts,
recent context and any previous note for the pair, then writes an English and
Chinese commentary.

Six checks cover sources, dates, numeric strings, causal claims, directional
forecasts and matching citations across languages. Drafts that fail are retained
for review. Mechanical checks have limits, so the source links remain available
alongside each published note. The residual is reported for its currency and date;
an individual headline's contribution is unmeasured.

Existing notes keep the facts saved when they were generated. A later history
recalculation can change dashboard values without rewriting those dated notes.

Daily headlines are fetched independently of the narrative trigger. The public
site includes the headlines collected at build time.

The News page leads with the saved briefing, its audio player and an email
subscription button. Four headlines are shown initially; more reporting, older
editions and sources are available on demand. Coverage of a flagged currency day
shares one explanation instead of repeating it under each story. Run timestamps,
recording details and screening notes stay in expandable sections.

The News page also pairs each currency's two largest factor contributions with
factor-related searches and a separate currency-context search. Title and snippet
rules separate retained links, candidates needing review, and exclusions. The
review list stays readable but is left out of new generated briefing notes.
Explicit quote pages, reference pages and unrelated uses of the name Vix are
excluded with reasons. Fund stories mentioning government bonds or currency
policy remain eligible for topic screening.

Matching links and normalised headlines are merged. Shortlists rotate publishers,
choosing newer reports first within each publisher; this can surface an older
report ahead of another outlet's latest item. Other retained links stay expandable.
Coverage counts use RSS publisher labels and do not establish independent
confirmation. Rewritten copies and semantic errors can survive these rules.
Publication dates have day precision; retrieval timestamps record when the app
actually observed the reporting. The `driver-sources-1` policy applies to newly
collected driver packets. Existing briefing inputs and citation ids stay unchanged.

Saved news snapshots can also be exported to a local review sheet. It hides the
screening decisions while a reviewer labels topic relevance, duplicate reporting
and whether the title/snippet supports a specific event summary. Labels start
empty. A separate offline command reports counts and rates against those labels,
with explicit denominators and no rate when nothing has been assessed. Reviewer
identity and human involvement are self-reported. These checks evaluate the saved
candidate set; they do not measure causal explanations or web-wide news recall.
The sheet works without a server, retains the site's fonts and exports progress
as a local JSON download. See [the review commands](ops/README.md#local-news-review).

## Daily briefing and delivery

![Saved market and news inputs produce a dated briefing. Audio is attached to that edition, the public text and recordings are checked, and confirmed subscribers receive a text summary and audio link.](src/fxdash/web/static/figures/delivery-en.svg)

Before preparing a new edition, the scheduled entries check that all six pairs
have suitable saved attribution dates. Missing inputs can request the existing
live task, with a bounded retry budget. Generation waits for those inputs.
An existing packet or readable edition is reused before any new model call.

At 08:50 New York time, the morning job saves the previous session's attribution
and the news it actually retrieved. It then requests short bilingual notes for
up to three of the largest currency moves. The notes cite reporting. A separate,
code-written checklist asks readers to verify event dates, seek independent
observations and check counterevidence. Numbers and factor definitions are
printed by code, including each basket's excluded pair.

At 09:00, the job freezes an edition from that saved packet and publishes the
site. A missing or late packet produces a dated availability notice. If text
generation fails, the saved numeric summary can still be published. Publication
retries reuse the frozen edition; they never fetch replacement morning evidence.
The job follows New York daylight saving time and requires the host to be running
with its user signed in. GitHub Pages may take a few minutes to deploy the push.

Outside the morning window, the scheduled entry saves a local clock observation
without fetching, generating or publishing. Missing the optional morning window
is not an execution failure. A normal exit outside the window does not establish
delivery. Clock
observations stay separate from the frozen editions and acceptance evidence.

If the computer becomes available later, a separate catch-up task can generate a
dated briefing after 09:05 New York time. It checks two minutes after login and
every fifteen minutes while the host is available, without waking the computer.
It waits for current saved attribution and usable news access. New evidence is
timestamped when retrieved; the resulting text is labelled **Catch-up briefing**.
It qualifies as delivery evidence under actual-use acceptance and leaves the
original morning archive unchanged. It is not described as a 09:00 edition.
One daily generation claim limits repeated model calls. Failed pushes retry the
frozen text. When a readable morning edition already exists, only its missing
push is retried. Register this optional task with
`powershell -File ops/register_catchup_task.ps1`.

New input packets also capture the official BLS and BEA release calendars. The
briefing can carry a short list of scheduled US releases, with New York times.
Coverage is limited: failed sources stay labelled, and an empty snapshot does not
mean that no releases are scheduled. The feed contains no consensus forecasts or
actual released figures. Older editions retain their original calendar context.

Source ids, exact short excerpts, observation times, bilingual citations, numeric
claims and wording are checked before a note is used. These checks cannot verify
every paraphrase or establish causality. The model sees RSS titles and snippets,
so an event's relevance remains a research question. Raw drafts, failed checks,
model usage and input hashes stay in a separate briefing archive. Existing
residual notes and attribution history are left unchanged.

Run `python -m fxdash.narrative.morning --mode preview` for an explicitly labelled
validation preview. Register the clock gate with
`powershell -File ops/register_briefing_task.ps1`; the operations manual explains
the schedule and failure handling. Preview runs are never historical editions.
Since September 10, acceptance examines actual saved deliveries without a fixed
hour or a five-day streak. Days without invocation evidence are unobserved, not
failed. Complete inputs, real timestamps, input archives and matching push hashes
are still required. Automation provenance and news coverage are reported separately.
The earlier on-time reports remain archived as optional timetable diagnostics.
Free-form AI outlooks are
withheld: validation samples inferred policy effects unsupported by the retrieved
titles. Richer event evidence and semantic evaluation are needed before that
section can run automatically. Independent multi-agent orchestration remains future work.

### Audio briefings

The News page plays saved English and Chinese MP3s on request. Each recording has
a transcript, edition date and measured duration. Code assembles the spoken
script from frozen figures and checked news notes, without another language-model
call. The recap leads with the dollar's overall direction and up to two standout
percentage moves. It adds a brief model observation when a substantial move is
poorly explained, and one short checked news item when available. A dated upcoming
release can supply the watch point. Detailed contributions and residuals remain
under Details and sources, alongside the original saved summary.

The deployed recordings use Azure neural speech. English uses `en-US-GuyNeural`;
Chinese uses `zh-CN-YunyangNeural`. This optional backend requires the operator's
own Speech resource, key and quota. Installed Windows voices remain a separate
local option. An Azure failure never silently substitutes a Windows recording.
See [speech setup](docs/AZURE_SPEECH_SETUP.md).

The new recap usually takes about half a minute to a minute. Its measured-duration
gate is 15 to 120 seconds; older recording versions retain their 60 to 180 second
gate. Successful files are reused;
failed synthesis has a bounded retry budget. Text remains readable when audio
fails. Each attachment has its own content hash and recording time. Older text
and recordings are preserved when a new audio version is added.
New recordings use a faster pace, about 1.4 times the earlier neural version.
The synthetic-voice label stays beside the player and is omitted from the spoken
introduction. Existing email links retain their original recordings.
Email summaries and new recordings omit the per-pair provisional label. Data-status
flags remain in the archived evidence and on the dashboard.

### Email subscriptions

The **Get the briefing by email** button opens a Brevo-hosted subscription form.
Readers choose the site's language and confirm through an email before joining
that language's list. Brevo stores addresses and manages confirmation and
unsubscribe links. The public repository and static site contain no subscriber
list or service credentials.

The daily email uses the same short recap as the new recording, with a link to the
audio and full website details. Both come from the frozen edition. Before
submitting a campaign, the local task verifies that the public edition, text and
both audio files match the saved version. A persistent claim limits submission
to one campaign per language and New York date. An ambiguous provider response
requires review before another send. Old missed days are not mailed as a backlog.

The target is 09:00 New York time on weekdays. The computer must be awake, signed
in and online; late login uses that day's catch-up edition. Generation, deployment
and email queues can delay arrival. The subscription confirmation flow has been
checked with the owner's English test subscription. The first complete daily
briefing email, audio-link receipt and unsubscribe still need real-world checks.
A provider's accepted or delivered status alone does not prove inbox arrival.
See [email setup](docs/EMAIL_SUBSCRIPTIONS_SETUP.md).

Operators can explicitly select verified text-only fallback when audio is
unavailable. A known campaign can be checked through a GET-only reconciliation
command without resending. The News delivery panel separates today's delivery
from historical English/Chinese receipts and distinguishes credential presence,
local task registration, stale runtime observations and provider-reported delivery.

### Reading older editions

The News page separates preparation, edition and delivery records. Its archive
selector shows the latest twenty saved editions without filling missing dates.
A browser-side New York clock flags older editions even when the static site has
not been rebuilt. Each build identifies the edition it contains; this avoids
mistaking a push receipt written after the build for its current delivery state.
Saved records do not prove that the scheduler is still running. An old static
page cannot observe a later failed push. Unreadable archives are labelled and
left unchanged, with earlier editions still available through the selector.

## Running locally

On Windows, create the persistent project environment from an installed Python 3.13:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops\setup_runtime.ps1 -BasePython '<persistent Python 3.13 executable>'
```

Set the credentials for the data services and narrative generation:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops\configure_delivery_credentials.ps1
```

The helper uses hidden local prompts, preserves existing values and makes no
provider calls. Open a new terminal, then activate `.venv\Scripts\Activate.ps1`
and run `python ops/check_delivery_runtime.py`. Gemini is used by the narrative command.
Historical runs also need `data/user/fred_BAMLH0A0HYM2.csv`, the archived high yield
spread series used to extend FRED's available history. Input files and generated
outputs are excluded from this public repository.

```powershell
$env:PYTHONPATH = "src"

python -m fxdash.run --mode backfill --start 2010-01-01
python -m fxdash.run --mode live
python -m fxdash.narrative.run
powershell -ExecutionPolicy Bypass -File ops\serve.ps1
```

The local service opens at `http://127.0.0.1:8321`. It reads saved outputs into an
in memory snapshot and reloads when the nightly result arrives. Static HTML
reports are written to `outputs/reports/`. The public site is built from the same
frontend and selected API responses.

## Working on the project

The Python package lives in `src/fxdash/`: `data/` handles acquisition and
alignment, `factors/` builds the panels, `models/` fits the estimators, and
`attribution/` writes the daily contract. `schedule/` merges runs;
`narrative/`, `web/` and `report/` consume the saved results.

Run the offline suite with `python -m pytest`. Scheduling, history rewrite flags
and publishing are documented in [ops/README.md](ops/README.md).

The release was verified with Python 3.13.5, the pinned packages, and Node.js
24.15.0. Some offline tests execute frontend JavaScript through Node; the Python
requirements file does not install it. Browser acceptance scripts also need
Playwright and a Chromium installation. They are separate from running the server.
For the small regression matrices, the verification run limits BLAS/OpenMP threads
to one in the test process; this does not change the scheduled production environment.

The Methodology illustrations are original SVGs. Their shared drawing source is
[`methodology-figures.js`](src/fxdash/web/static/methodology-figures.js); regenerate
the standalone files with `node ops/render_methodology_figures.mjs` after an edit.
The page and illustrations use Outfit for text and IBM Plex Mono for numeric
labels. Font files are served locally and embedded in the SVG exports, so the
README images keep the same typefaces. Chinese text uses the same system font
fallbacks as the website. Font sources and licenses are in
[`static/fonts/`](src/fxdash/web/static/fonts/README.md).

## Run reliability

The live task uses a windowless supervisor. Each attempt has its own start record,
exit result and unbuffered worker log under `outputs/task_runs/live/`. Native Python
crashes are recorded by the supervising process. The dashboard shows the latest
attempt separately from the last successful calculation, attribution date and
provisional row count. A static page reports what its build observed.

To update an existing live task while preserving its trigger, account and settings:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops/configure_live_entry.ps1
```

Gemini failures keep a safe category, stage, HTTP status where available, and timing.
Explicit transient HTTP failures may retry within the existing request budget.
Ambiguous transport failures, daily quota exhaustion and invalid requests do not
automatically retry. Provider error text and credentials are excluded from these
records. Frozen briefings remain unchanged after an API failure.
