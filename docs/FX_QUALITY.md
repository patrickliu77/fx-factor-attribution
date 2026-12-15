# FX input quality and migration

Revision `2026-12-14.fx-quality-asof` keeps the original levels in the
input archive. Each capture also saves the rejected price dates and affected
return dates. Model checks shows the affected pairs and dates.

## Price policy

A nonpositive close or a contradictory range is invalid. When both bounds
are available, quarantine closes more than 1% above the high or below the low.
The cutoff is an explicit review choice. Small discrepancies can arise from
rounding or different observation windows. No change in the FX rate alone
triggers deletion. Keep the original vendor orientation for the range check.

Old caches only contain closes. Five reviewed values are pinned by pair,
date and normalised price in `data/fx_quality.py`. A revised price on that
date gets assessed afresh. On the December 14 capture the exclusions were:

| USD pair | Date | Review |
| --- | --- | --- |
| EUR and NOK | 2010-07-01 | Beyond the reported daily ranges |
| NOK | 2020-03-20 | Close 7.73532 below low 9.88803 |
| NOK | 2021-01-01 | Close 7.64978 below low 8.47977 |
| NOK | 2021-12-27 | Manual review of a cross-source discrepancy |

On December 27 the 7.99910 close was inside its own range. The
[Federal Reserve's noon series](https://fred.stlouisfed.org/series/DEXNOUS)
was 8.8391. The [ECB reference rates](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ%3AJOC_2021_522_R_0002)
imply 10.0405 / 1.1312 ≈ 8.8760 NOK per USD. These observations use
different cutoffs. The exclusion is a conservative research decision.
Neither reference replaces a missing close. Periods selected after reviewing
the data are subject to selection bias.

A price enters two adjacent log returns. Remove both, shifting to the next
actual print even across a holiday. Preserve the pair calendar for factor
alignment. Unaffected peers retain their observed returns and each basket
is recomputed from its available members. A missing side of a carry basket
makes that factor unavailable. The same return mask reaches PCA and the
timing study. Market charts omit rejected prices.

## Factor dates

Preserve the provider's local daily date. The US session gate rejects
unfinished or weekend bars. For each FX date use the latest external
observation dated on or before that session, with a seven-session carry
limit. Then shift both the series and its age by the configured offset.
A break between FX dates invalidates the first corresponding difference.
This uses observation dates. Actual publication times and historical
revisions still limit forecasting claims.

## Existing installations

Back up the output directory, including input archives and forward ledgers,
before replacing frozen rows. Run the following once from the repository
root with the scheduled writer idle. The replay checks the last captured
inputs, uses the saved alignment profile and requires a complete backfill.
The coverage exception below accounts for the reviewed dates leaving the
sample. Check the dates and row counts before adopting the output.

```powershell
$env:PYTHONPATH = "src"
$env:OPENBLAS_NUM_THREADS = "1"
$env:OMP_NUM_THREADS = "1"
$env:MKL_NUM_THREADS = "1"
.\.venv\Scripts\python.exe -m fxdash.run --mode backfill --replay-current --rewrite-history --allow-coverage-shrink --workers 4
```

For a fresh installation without an archive, use the normal initial
backfill in the README. Workers fit independent rolling paths. One parent
writes all results in the requested model order. The default remains
one worker. The replay leaves the live heartbeat and forward scores
unchanged. Daily runs refuse to merge changed historical quarantine
decisions into a frozen contract. Review the inputs before rebuilding.

The December 14 replay retained 229,230 records across all 54 combinations.
Ten FX returns were excluded. Two further USD/JPY sessions lost the entire
low-yield side of the leave-one-out carry basket. This accounts for the
108-row difference from the previous snapshot.
