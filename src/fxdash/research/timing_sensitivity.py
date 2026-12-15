"""Offline extensions to the walk-forward checks. See docs/TIMING_DESIGN.md."""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import FX_INTERNAL_FACTORS, OFFSETS, OUTPUT_DIR, PAIRS, baseline_factors
from ..factors.build import _dollar_loo, build_pair_panel
from ..task_runner import atomic_json
from .evaluate import bootstrap_rmse_difference
from .timing import DRAWS, PERIODS, bounded_returns, load_capture, make_sample, walk

WINDOW = 126
INCIDENT = pd.to_datetime(["2020-03-20", "2020-03-23"])


def score(reference, candidate, *, blocks=(21,), draws=DRAWS):
    """Annualisation is inappropriate for these daily reconstruction errors."""
    a, b = np.array(reference), np.array(candidate)
    rmse = np.sqrt(np.mean(np.square([a, b]), axis=1))*1e4
    return {"n": len(a), "base": float(rmse[0]), "candidate": float(rmse[1]),
            "delta": float(rmse[1]-rmse[0]), "mae_delta": float(np.mean(np.abs(b)-np.abs(a))*1e4),
            "intervals": [bootstrap_rmse_difference(a, b, block=k, repetitions=draws, seed=42)
                          for k in blocks]}


def _path(x, y, dates, window=WINDOW, **kwargs):
    errors = y[window:] - walk(x, y, window, **kwargs)[0].sum(axis=1)
    return pd.Series(errors, index=dates[window:]).loc["2012":]


def peer_influence(pair, sample, returns):
    """Keep the explained currency and every other factor exactly as observed."""
    if pair == "USDNOK" or not INCIDENT.isin(sample.dates[WINDOW:]).all():
        return None
    counterfactual = returns.loc[INCIDENT].copy()
    counterfactual.loc[:, "USDNOK"] = np.nan
    changed = sample.x.copy()
    k = baseline_factors(pair).index("DOLLAR_LOO")
    changed[sample.dates.get_indexer(INCIDENT), k] = _dollar_loo(counterfactual, pair)
    base = _path(sample.x, sample.y, sample.dates)
    alternative = _path(changed, sample.y, sample.dates)
    diffs = (alternative-base).abs()*1e4
    later = diffs[diffs.index > INCIDENT[-1]]
    return {
        "direct_abs_bp": [float(x) for x in diffs.loc[INCIDENT]],
        "following_affected": int((later > 1e-8).sum()),
        "following_max_bp": float(later.max()) if len(later) else None,
        "outside_window_max_bp": float(later.iloc[WINDOW:].max()) if len(later) > WINDOW else None,
        "before_max_bp": float(diffs.loc[:INCIDENT[0]].iloc[:-1].max()) if diffs.index[0] < INCIDENT[0] else None,
    }


def lag_controls(sample, screen, *, draws=DRAWS, window=WINDOW):
    mask = sample.screened if screen else np.ones(len(sample.y), dtype=bool)
    x, y, dates = sample.x[mask], sample.y[mask], sample.dates[mask]
    lagged = sample.lag1[mask]
    base = _path(x, y, dates, window)
    full = np.column_stack([x, lagged])
    shrink = _path(full, y, dates, window, shrink_from=x.shape[1])
    external = _path(np.column_stack([x, lagged[:, len(FX_INTERNAL_FACTORS):]]), y, dates, window)
    periods = {}
    for key, (start, end) in PERIODS.items():
        mask = (base.index.year >= start) & (base.index.year <= (end or 9999))
        if mask.any() and key != "all":
            periods[key] = score(base[mask], shrink[mask], draws=draws)
    effects, _, _ = walk(full[-window-1:], y[-window-1:], window, shrink_from=x.shape[1])
    latest = {"date": str(dates[-1].date()), "trained_through": str(dates[-2].date()),
              "current": (effects[0, :x.shape[1]]*1e4).tolist(),
              "lag": (effects[0, x.shape[1]:]*1e4).tolist(),
              "observed": float(y[-1]*1e4), "residual": float(shrink.iloc[-1]*1e4)}
    return {"shrink": score(base, shrink, draws=draws), "lag_external": score(base, external, draws=draws),
            "periods": periods, "latest": latest}


def matched_clocks(sample, other, screen, *, draws=DRAWS):
    common = sample.dates.intersection(other.dates)
    if screen:
        common = common.intersection(sample.dates[sample.screened]).intersection(other.dates[other.screened])
    a = sample.dates.get_indexer(common)
    b = other.dates.get_indexer(common)
    y = sample.y[a]
    if not np.array_equal(y, other.y[b]):
        raise ValueError("unmatched clock targets")
    base = _path(sample.x[a], y, common)
    alt = _path(other.x[b], y, common)
    return score(base, .5*(base+alt), blocks=(5, 21, 63), draws=draws)


def design_checks(sample, pair):
    """Estimate conditioning and alert sensitivity on the main matched path."""
    names = baseline_factors(pair)
    n = WINDOW
    windows = np.lib.stride_tricks.sliding_window_view(sample.x, n, axis=0)[:-1].swapaxes(1, 2)
    dates = sample.dates[n:]
    eligible = dates.year >= 2012
    x = windows[eligible]
    x = x - x.mean(axis=1, keepdims=True)
    sd = x.std(axis=1, keepdims=True)
    x /= np.where(sd > 0, sd, 1.)
    gram = np.einsum("ijk,ijl->ikl", x, x)/n
    eigen = np.linalg.eigvalsh(gram)
    full = eigen[:, 0] > 1e-12
    result = {"windows": len(gram), "singular": int((~full).sum())}
    if full.any():
        # A pseudoinverse can produce misleadingly low VIFs under exact collinearity.
        vifs = np.linalg.inv(gram[full]).diagonal(axis1=1, axis2=2)
        i, j = np.unravel_index(vifs.argmax(), vifs.shape)
        result.update(
            median_rates_corr=float(np.median(gram[full, names.index("d2Y_DIFF"), names.index("d10Y_DIFF")])),
            median_baskets_corr=float(np.median(gram[full, 0, 1])),
            condition_quantiles=np.quantile(np.sqrt(eigen[full, -1]/eigen[full, 0]), [.5,.95,1]).tolist(),
            max_vif_quantiles=np.quantile(vifs.max(axis=1), [.5,.95,1]).tolist(),
            worst_vif_column=names[j], worst_vif_date=str(dates[eligible][full][i].date()),
        )
    effects = walk(sample.x, sample.y, n)[0]
    r = pd.Series(sample.y[n:] - effects.sum(axis=1), index=dates)
    history = r.shift(1).rolling(n)
    scale = history.std()
    valid = eligible & scale.gt(0)
    z = r[valid]/scale[valid]
    centered = (r[valid] - history.mean()[valid])/scale[valid]
    large = r[valid].abs() >= .005
    a, b = large & z.abs().ge(2), large & centered.abs().ge(2)
    result.update(alert_n=len(z), original_alerts=int(a.sum()), centered_alerts=int(b.sum()),
                  changed_alerts=int((a != b).sum()), above_three=int(z.abs().ge(3).sum()))
    return result


def evaluate_pair(raw, pair, *, draws=DRAWS):
    r = raw.fx_returns
    capped = bounded_returns(r)
    panel = build_pair_panel(pair, raw)
    sample = make_sample(pair, panel, r, capped)
    delay = 0 if OFFSETS[pair]["usd_close"] == OFFSETS[pair]["foreign"] == 1 else 1
    alt = build_pair_panel(pair, raw, overrides={pair: {"usd_close": delay, "foreign": delay}})
    other = make_sample(pair, alt, r, capped)
    result = {"peer": peer_influence(pair, sample, r), "design": design_checks(sample, pair)}
    for screen in (False, True):
        result["screen" if screen else "all"] = {
            **lag_controls(sample, screen, draws=draws),
            "clock": matched_clocks(sample, other, screen, draws=draws),
        }
    result["alternative_windows"] = {
        str(w): lag_controls(sample, False, draws=draws, window=w) for w in (63, 252)
    }
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=OUTPUT_DIR / "run_manifest.json")
    parser.add_argument("--out", type=Path, required=True, help="new JSON file")
    args = parser.parse_args(argv)
    if args.out.exists():
        parser.error("choose a new file")
    run, raw = load_capture(args.manifest)
    results = {pair: evaluate_pair(raw, pair) for pair in PAIRS}
    atomic_json(args.out, {"window": WINDOW, "input_sha256": run["input_archive"]["sha256"],
                            "as_of": run["end"], "pairs": results})


if __name__ == "__main__":
    main()
