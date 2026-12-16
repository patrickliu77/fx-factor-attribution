# Timing study design

Recorded on December 13, 2026 before comparing candidate reconstruction losses.
The initial inspection already showed extreme NOK returns in 2020 and 2021 and
changing correlations with MXN. All comparisons are exploratory. The saved
sample has informed earlier design choices, including close offsets.

The December 14 rerun uses the [FX quote policy](FX_QUALITY.md) before this
study. The extreme-return stress screen below remains separate. The forward
test uses a fresh ledger for each model revision. A replay never counts a day.

## Question

Does yesterday's information help reconstruct today's USD/XXX return once the
realised, close-aligned factors are in the regression? The primary comparison is
rolling 126-observation OLS with the baseline factors versus the same regression
augmented with one additional lag of each factor. Other windows and arms are
sensitivity checks. A lag refers to an additional FX observation *after*
alignment. A US input already shifted by +1 thus reaches back two observations
in the first lag block.

## Design

* Use the latest hash-checked engine capture. Exclude provisional rows. Require
  all five lag rows on the original return calendar before selecting observations.
  Do not jump over a missing factor row or treat a long gap as one day.
* Fit the same preceding W eligible observations in every arm. Centre in each
  training window, use an unpenalised intercept, and score factor sums on the
  next observation with the intercept in the residual as in the saved attribution.
  A separate arm measures the effect of moving the intercept into the fit.
* Compare external-only, basket-only, own return at t−1, all X at t−1, all X at
  t−1 and t−2, and a further block averaging t−3 through t−5. A history-only
  control drops the current X and uses X at t−1. This still uses revised data.
* In a basket robustness check, cap each peer at six times its own trailing
  126-observation median absolute return divided by 0.67449, with the scale
  ending at t−1. Rebuild both leave-one-out baskets. Keep the target untouched.
* Report all matched days from 2012 onward and the subperiods 2012–17, 2018–22,
  2023–25 and 2026 onward. Repeat the full comparison excluding any date with
  an absolute FX log return of at least 800 bp anywhere in the panel and its use
  in subsequent lag blocks. This outcome-dependent stress screen can remove
  genuine shocks. It is never a production data-cleaning rule.
* Report MAE, RMSE, change in RMSE against baseline, and reduction in squared
  error relative to a zero-return reference. Use paired 21-observation moving
  blocks of the fixed error paths for descriptive 95% percentile intervals.
  Blocks do not refit the rolling regressions. There is no multiplicity adjustment
  or independent market replication. Do not select a production lag by minimising
  the observed errors.

## Interpretation

The input vintage contains realised observations and later revisions. An earlier
date label alone cannot establish what was available to trade. See the
[rolling origin explanation](https://otexts.com/fpp3/tscv.html) and the
[analysis of asynchronous trading by Lo and MacKinlay](https://www.nber.org/papers/w2960)
for reasons to distinguish the training cutoff, observation clock and availability.
The latter studies securities and gives a mechanism to investigate, without
establishing the cause of any pattern in this FX panel.

## Follow-ups after inspecting the first results

These checks are exploratory and were added after seeing the lag comparison.

1. Compare the frozen close offsets with both legs at 1 for EUR and MXN, or
   both at 0 otherwise. Refit on shared confirmed rows. Take a 50/50 average
   of the two signed contribution vectors. This comparison uses a different
   sample from the lag experiment, which requires five prior observations.
2. For USD/MXN, keep the first observed score from each complete live update's
   latest matching confirmed day starting 2026-12-14. No catch-up fills. Store
   both fixed and blended residuals against the input hash. Report the RMSEs
   after 126 distinct days. No automatic switch. This tests reconstruction
   under later vintages, with realised factors still in use.
3. Additional robustness checks at W=126, specified before computing them:
   penalise only the added standardised t−1 block using a squared L2 penalty
   with coefficient 1 on mean squared training loss. In an orthogonal,
   unit-variance design this halves the lag coefficients. Separately restrict
   extra t−1 regressors to the external factors, omitting the two lagged FX
   baskets. Use the main study's shared dates and repeat with the shock screen.
   The 16 December dashboard exposes these controls as `shrink` and
   `lag_external`. Each training window estimates its own column means and
   standard deviations before fitting. In the penalised fit the design gains
   a diagonal block of √W only on the lag columns and zero responses for
   those rows. Reported coefficients are back in factor units. Rank loss
   for this arm refers to the augmented design. The interval draws use the
   main lag comparison's shared seeds. Independent sensitivity runs use
   their own bootstrap seed, so interval endpoints can differ slightly.
4. Recheck the two-clock result on the six-row eligibility intersection of
   both alignments, with and without the shock screen. Compare descriptive
   paired intervals at block lengths 5, 21 and 63. No search for a winning block.
5. To audit cross-pair propagation, remove NOK only from the dollar basket on
   2020-03-20 and 2020-03-23, without modifying any target. Rerun the fit to
   count the direct changes on those dates and subsequent training-window
   effects. This is a counterfactual about a suspected data problem. It is
   neither a quote correction nor a feasible ex-ante exclusion rule.

## Interpretation checks

The sensitivity command also reports standardised design condition numbers,
maximum variance inflation factors across columns and the median correlation of
the two rates spreads. It excludes windows with minimum correlation eigenvalue
at or below 1e-12 from VIF summaries and reports how many were excluded.
The residual check counts both scaled and mean-centred alerts on the same
replayed rows. Both use the trailing 126 residuals excluding the observation
under review. The historical count is independent of news availability and
does not describe messages generated or sent.
