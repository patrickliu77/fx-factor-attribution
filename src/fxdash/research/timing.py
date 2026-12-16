"""Walk-forward checks on one captured vintage, isolated from the production fit.

See docs/TIMING_DESIGN.md. All variants compare identical dates within a screen.
Only compact summaries cross the API boundary. The CLI can replay a previous
capture without mutating contract, run manifest, input archive or source caches.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import (
    DEFAULT_WINDOW, FX_INTERNAL_FACTORS, FX_REVIEW_THRESHOLD, MODEL_REVISION, OFFSETS, OUTPUT_DIR,
    PAIRS, WINDOWS, baseline_factors,
)
from ..data.vintages import replay_raw
from ..data.fx_quality import quality_events
from ..factors.build import _carry_loo, _dollar_loo, build_pair_panel, factor_stale_names
from ..task_runner import atomic_json
from .evaluate import bootstrap_rmse_difference, moving_block_indices

VERSION = "timing-1"
BLOCK = 21
DRAWS = 1000
SHOCK = FX_REVIEW_THRESHOLD
LAGS = 5
PERIODS = {
    "all": (2012, None), "early": (2012, 2017), "middle": (2018, 2022),
    "recent": (2023, 2025), "latest": (2026, None),
}
ARMS = ("base", "lag1", "lag2", "lag5", "own", "prior", "external", "basket", "bounded",
        "intercept", "lag_external", "shrink")


def bounded_returns(returns):
    """Bound peer influence using only the peer's own prior scale."""
    scale = returns.abs().rolling(126, min_periods=126).median().shift(1) / .67449
    limit = 6 * scale.where(scale > 0)
    return returns.clip(-limit, limit)


@dataclass
class Sample:
    dates: pd.DatetimeIndex
    y: np.ndarray
    x: np.ndarray
    lag1: np.ndarray
    lag2: np.ndarray
    lag35: np.ndarray
    own: np.ndarray
    bounded: np.ndarray
    screened: np.ndarray
    stale: np.ndarray


def make_sample(pair, panel, returns, bounded):
    # The union calendar preserves both FX holidays and observations lost to
    # factor joins. Shifting an already filtered DataFrame would bridge them.
    names = baseline_factors(pair)
    grid = returns.index
    rows = panel.reindex(grid)
    x = rows[names]
    valid = (np.isfinite(rows[["y", *names]]).all(axis=1)
             & rows.provisional.eq(False) & returns[pair].notna())
    contiguous = grid.to_series().diff().le(pd.Timedelta(days=7))
    complete = valid.rolling(LAGS+1).sum().eq(LAGS+1) & contiguous.rolling(LAGS).sum().eq(LAGS)
    extreme = returns.abs().ge(SHOCK).any(axis=1)
    screened = extreme.rolling(LAGS+1).sum().eq(0)
    peer = x.copy()
    peer["DOLLAR_LOO"] = _dollar_loo(bounded, pair)
    peer["CARRY_LOO"] = _carry_loo(bounded, pair)
    flags = [f"stale::{leg}" for f in names for leg in factor_stale_names(f)]
    stale = rows.reindex(columns=flags).eq(True).any(axis=1)

    def take(obj):
        return obj.loc[complete].to_numpy(dtype=float)

    return Sample(
        dates=grid[complete], y=take(rows.y), x=take(x), lag1=take(x.shift()),
        lag2=take(x.shift(2)), lag35=take(x.shift(3).rolling(3).mean()),
        own=take(rows[["y"]].shift()), bounded=take(peer),
        screened=screened[complete].to_numpy(bool), stale=stale[complete].to_numpy(bool),
    )


def designs(s):
    """Return named factor blocks so that every attribution reconciles."""
    now = {"current": s.x}
    one = {**now, "lag1": s.lag1}
    two = {**one, "lag2": s.lag2}
    k = len(FX_INTERNAL_FACTORS)
    return {
        "base": now, "lag1": one, "lag2": two,
        "lag5": {**two, "lag35": s.lag35}, "own": {**now, "own": s.own},
        "prior": {"lag1": s.lag1}, "external": {"current": s.x[:, k:]},
        "basket": {"current": s.x[:, :k]}, "bounded": {"current": s.bounded},
        "lag_external": {**now, "lag1": s.lag1[:, k:]}, "shrink": one,
    }


def walk(x, y, window, *, shrink_from=None):
    """Rows are ordered. Each coefficient only sees [t-window, t).

    Solve the centred, standardised design directly, including rank-deficient
    windows. Chunks bound the size of the sliding-window arrays on a laptop.
    The optional robustness check appends a penalty only for the added columns.
    Its returned rank refers to that augmented design.
    """
    if len(y) <= window or len(x) != len(y) or window < 2:
        raise ValueError("invalid timing sample")
    if not np.isfinite(x).all() or not np.isfinite(y).all():
        raise ValueError("non-finite timing input")
    n = len(y) - window
    beta = np.empty((n, x.shape[1]))
    intercept = np.empty(n)
    ranks = np.empty(n, dtype=int)
    if shrink_from is not None:
        if not 0 <= shrink_from < x.shape[1]:
            raise ValueError("invalid penalty block")
        penalty = np.sqrt(window) * np.eye(x.shape[1])[shrink_from:]
    xw = np.lib.stride_tricks.sliding_window_view(x, window, axis=0).swapaxes(1, 2)
    yw = np.lib.stride_tricks.sliding_window_view(y, window)
    for start in range(0, n, 128):
        sl = slice(start, min(start+128, n))
        xbar = xw[sl].mean(axis=1)
        ybar = yw[sl].mean(axis=1)
        centered = xw[sl] - xbar[:, None, :]
        sd = np.sqrt(np.mean(centered**2, axis=1))
        sd[sd == 0] = 1.
        z = centered / sd[:, None, :]
        target = yw[sl] - ybar[:, None]
        if shrink_from is not None:
            z = np.concatenate((z, np.broadcast_to(penalty, (len(z), *penalty.shape))), axis=1)
            target = np.pad(target, ((0, 0), (0, len(penalty))))
        for i in range(len(z)):
            b, _, rank, _ = np.linalg.lstsq(z[i], target[i], rcond=None)
            ranks[start+i] = rank
            beta[start+i] = b / sd[i]
        intercept[sl] = ybar - (beta[sl]*xbar).sum(axis=1)
    return x[window:] * beta, intercept, ranks


def fit_sample(sample, window, *, screen=False):
    mask = sample.screened if screen else np.ones(len(sample.y), dtype=bool)
    y = sample.y[mask]
    if len(y) <= window:
        raise ValueError("insufficient history for timing study")
    dates = sample.dates[mask]
    out = pd.DataFrame({"y": y[window:], "trained_through": dates[window-1:-1],
                        "stale": sample.stale[mask][window:]}, index=dates[window:])
    for arm, blocks in designs(sample).items():
        x = np.column_stack(list(blocks.values()))[mask]
        # Only penalise the extra lag block, with the fixed penalty from the
        # sensitivity study. The current factors and intercept remain free.
        shrink_from = sample.x.shape[1] if arm == "shrink" else None
        contrib, alpha, ranks = walk(x, y, window, shrink_from=shrink_from)
        out[arm] = y[window:] - contrib.sum(axis=1)
        out[arm+"_rank_loss"] = ranks < x.shape[1]
        if arm == "base":
            out["alpha"] = alpha
            out["intercept"] = out["base"] - alpha
            out["intercept_rank_loss"] = out["base_rank_loss"]
        start = 0
        for block, part in blocks.items():
            end = start + part.shape[1]
            out[arm+"_"+block] = contrib[:, start:end].sum(axis=1)
            start = end
    if not np.isfinite(out[list(ARMS)]).all().all():
        raise ValueError("invalid timing path")
    return out


def _finite(x):
    return round(float(x), 6) if np.isfinite(x) else None


def _corr(series):
    if len(series) < 3 or not series.std():
        return None
    return _finite(series.autocorr())


def summarize(path, *, seed, block=BLOCK, draws=DRAWS):
    """Paired resampling of squared losses on adjacent eligible observations."""
    n = len(path)
    if n < 2:
        return None
    y = path.y.to_numpy() * 1e4
    errs = path[list(ARMS)].to_numpy() * 1e4
    losses = errs**2
    rmse = np.sqrt(losses.mean(axis=0))
    denominator = float(np.mean(y*y))
    ci = None
    if n >= 2*block:
        # Reuse one draw for every arm, without materialising a draws x n x
        # models tensor. Sum each moving block from its cumulative endpoints.
        indices = moving_block_indices(n, block, draws, seed)
        left = indices[:, ::block]
        sizes = np.minimum(block, n-np.arange(0, n, block))
        sums = np.vstack([np.zeros(len(ARMS)), losses.cumsum(axis=0)])
        boot = np.sqrt((sums[left+sizes] - sums[left]).sum(axis=1) / n)
        ci = np.quantile(boot - boot[:, :1], [.025, .975], axis=0)
    metrics = {}
    for j, key in enumerate(ARMS):
        metrics[key] = {
            "mae": _finite(np.abs(errs[:, j]).mean()), "rmse": _finite(rmse[j]),
            "delta": _finite(rmse[j]-rmse[0]),
            "interval": [_finite(v) for v in ci[:, j]] if ci is not None else None,
            "skill": _finite(1 - rmse[j]**2 / denominator) if denominator else None,
            "rank_loss": int(path[key+"_rank_loss"].sum()),
        }
    last = path.iloc[-1]
    parts = {}
    for arm in ARMS:
        prefix = ("base" if arm == "intercept" else arm) + "_"
        fields = {col[len(prefix):]: _finite(last[col]*1e4)
                  for col in path if col.startswith(prefix) and not col.endswith("rank_loss")}
        if arm == "intercept":
            fields["alpha"] = _finite(last.alpha*1e4)
        fields["residual"] = _finite(last[arm]*1e4)
        parts[arm] = fields
    return {
        "start": str(path.index[0].date()), "end": str(path.index[-1].date()), "n": n,
        "trained_through": str(last.trained_through.date()), "stale_rows": int(path.stale.sum()),
        "zero_rmse": _finite(np.sqrt(denominator)), "target_ac1": _corr(path.y),
        "residual_ac1": _corr(path.base), "mean_alpha_bp": _finite(path.alpha.mean()*1e4),
        "observed_bp": _finite(y[-1]), "parts": parts, "metrics": metrics,
    }


def clock_check(pair, raw, panel, window, *, draws, block, save_path=None):
    """Secondary exploration. Refit each alignment on the same dates.

    Only the external legs shift. The comparison averages signed contributions
    after fitting, never betas expressed against differently dated exposures.
    Both clocks can contain later revisions. No change to the frozen offsets.
    """
    fixed = OFFSETS[pair]
    delay = 0 if fixed["usd_close"] == fixed["foreign"] == 1 else 1
    other = {"usd_close": delay, "foreign": delay}
    alternate = build_pair_panel(pair, raw, overrides={pair: other})
    ix = panel.index[~panel.provisional].intersection(alternate.index[~alternate.provisional])
    if len(ix) <= window:
        return None
    names = baseline_factors(pair)
    y = panel.loc[ix, "y"].to_numpy()
    if not np.array_equal(y, alternate.loc[ix, "y"].to_numpy()):
        raise ValueError("clock check has mismatched returns")
    paths = [walk(f.loc[ix, names].to_numpy(), y, window)[0] for f in (panel, alternate)]
    errors = pd.DataFrame({
        "fixed": y[window:] - paths[0].sum(axis=1),
        "other": y[window:] - paths[1].sum(axis=1),
        "blend": y[window:] - ((paths[0]+paths[1])*.5).sum(axis=1),
    }, index=ix[window:])
    if save_path is not None:
        errors.to_parquet(save_path / f"{pair}-{window}-clocks.parquet")
    periods = {}
    for key, (first, last) in PERIODS.items():
        sub = errors[errors.index.year >= first]
        if last is not None:
            sub = sub[sub.index.year <= last]
        if len(sub) < 2:
            continue
        scores = np.sqrt(sub.pow(2).mean())*1e4
        ci = bootstrap_rmse_difference(sub.fixed, sub.blend, block=block, repetitions=draws, seed=42)
        i = errors.index.get_loc(sub.index[-1])
        parts = (paths[0][i]+paths[1][i])*5000
        periods[key] = {
            "n": len(sub), "start": str(sub.index[0].date()), "end": str(sub.index[-1].date()),
            "trained_through": str(ix[i+window-1].date()),
            "fixed": _finite(scores.fixed), "other": _finite(scores.other), "blend": _finite(scores.blend),
            "fixed_residual": _finite(sub.fixed.iloc[-1]*1e4),
            "delta": _finite(scores.blend-scores.fixed),
            "interval": [_finite(ci["low_bp"]), _finite(ci["high_bp"])] if ci["available"] else None,
            "contributions": dict(zip(names, map(_finite, parts))),
            "residual": _finite(sub.blend.iloc[-1]*1e4), "observed": _finite(y[i+window]*1e4),
        }
    return {"fixed": dict(fixed), "other": other, "periods": periods}


def evaluate(raw, window=DEFAULT_WINDOW, *, panels=None, draws=DRAWS, block=BLOCK, save_path=None):
    r = raw.fx_returns
    capped = bounded_returns(r)
    events = [{"date": str(day.date()), "pair": pair, "bp": _finite(value*1e4)}
              for (day, pair), value in r.where(r.abs() >= SHOCK).stack().dropna().items()]
    results = {}
    for i, pair in enumerate(PAIRS):
        panel = panels[pair] if panels is not None else build_pair_panel(pair, raw)
        sample = make_sample(pair, panel, r, capped)
        periods = {}
        for screen in (False, True):
            path = fit_sample(sample, window, screen=screen)
            if save_path is not None:
                suffix = "-screen" if screen else ""
                path.to_parquet(save_path / f"{pair}-{window}{suffix}.parquet")
            for j, (key, (first, last)) in enumerate(PERIODS.items()):
                if screen and key != "all":
                    continue
                subset = path[path.index.year >= first]
                if last:
                    subset = subset[subset.index.year <= last]
                stats = summarize(subset, seed=12132026 + 100*i + j, draws=draws, block=block)
                if stats:
                    periods["screen" if screen else key] = stats
        clocks = clock_check(pair, raw, panel, window, draws=draws, block=block, save_path=save_path)
        results[pair] = {"periods": periods, "factors": baseline_factors(pair), "clocks": clocks,
                         "eligible": len(sample.dates), "provisional": int(panel.provisional.sum())}
    return {"version": VERSION, "window": window, "draws": draws, "block": block,
            "quarantine": quality_events(raw),
            "excluded_returns": int(raw.fx_excluded.sum().sum()) if getattr(raw, "fx_excluded", None) is not None else 0,
            "events": events, "threshold_bp": int(SHOCK*1e4), "pairs": results}


FORWARD_START = "2026-12-14"
FORWARD_COUNT = 126


def monitor(output_dir, report, capture_hash, *, live):
    """First observation of each new confirmed MXN close, without historical fills.

    Store one small record per date, keyed to the input vintage and rule. A
    revision or skipped job cannot replace it or create synthetic past entries.
    Only a complete live run may add a record. Replays can read the tally.
    """
    root = Path(output_dir) / "diagnostics" / "mxn_forward" / VERSION / MODEL_REVISION
    clock = report["pairs"]["USDMXN"]["clocks"]
    period = (clock or {}).get("periods", {}).get("all")
    if not period or report["window"] != 126:
        return None
    day = period["end"]
    files = sorted(root.glob("????-??-??.json"))
    if (live and day >= FORWARD_START and len(files) < FORWARD_COUNT
            and (not files or day > files[-1].stem)):
        # Atomically link a complete record without replacing a concurrent write.
        from tempfile import TemporaryDirectory
        root.mkdir(exist_ok=True, parents=True)
        dest = root / f"{day}.json"
        with TemporaryDirectory(dir=root) as tmp:
            source = Path(tmp) / "score.json"
            atomic_json(source, {"date": day, "sha256": capture_hash,
                                 "fixed": period["fixed_residual"], "blend": period["residual"]})
            try:
                dest.hardlink_to(source)
            except FileExistsError:
                pass
        files = sorted(root.glob("????-??-??.json"))
    scores = []
    for path in files[:FORWARD_COUNT]:
        if path.stem > day:
            break
        row = json.loads(path.read_bytes())
        if path.stem != row["date"] or path.stem < FORWARD_START:
            raise ValueError("invalid forward date")
        scores.append([float(row["fixed"]), float(row["blend"])])
    summary = {"start": FORWARD_START, "target": FORWARD_COUNT, "n": len(scores),
               "end": files[len(scores)-1].stem if scores else None, "fixed": None, "blend": None}
    if len(scores) == FORWARD_COUNT:
        # Avoid tuning on a running scoreboard.
        a, b = np.sqrt(np.mean(np.square(scores), axis=0))
        summary.update(fixed=_finite(a), blend=_finite(b))
    return summary


def save_report(output_dir, report, *, capture_hash, as_of, live=False):
    """Tie a compact derived result to the exact input used by one run."""
    data = {**report, "as_of": as_of, "model_revision": MODEL_REVISION, "input_sha256": capture_hash}
    data["forward"] = monitor(output_dir, report, capture_hash, live=live)
    checksum = hashlib.sha256(json.dumps(data, sort_keys=True, allow_nan=False).encode()).hexdigest()
    atomic_json(Path(output_dir) / "diagnostics" / "timing.json", {"report": data, "sha256": checksum})


def load_capture(manifest):
    run = json.loads(manifest.read_bytes())
    source = run["input_archive"]
    capture = OUTPUT_DIR / source["manifest"]
    if run["model_revision"] != MODEL_REVISION or json.loads(capture.read_bytes())["sha256"] != source["sha256"]:
        raise ValueError("incompatible model or snapshot")
    return run, replay_raw(capture)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=OUTPUT_DIR / "run_manifest.json")
    parser.add_argument("--window", type=int, choices=WINDOWS, default=DEFAULT_WINDOW)
    parser.add_argument("--out", type=Path, help="new directory for saved paths and summary")
    args = parser.parse_args(argv)
    if not args.out and (args.window != DEFAULT_WINDOW or args.manifest != OUTPUT_DIR / "run_manifest.json"):
        parser.error("a custom replay needs --out")
    run, raw = load_capture(args.manifest)
    source = run["input_archive"]
    if args.out:
        args.out.mkdir(parents=True, exist_ok=False)
    result = evaluate(raw, args.window, save_path=args.out)
    if not args.out:
        if json.loads(args.manifest.read_bytes())["input_archive"] != source:
            raise RuntimeError("inputs advanced during replay")
        save_report(OUTPUT_DIR, result, capture_hash=source["sha256"], as_of=run["end"])
    else:
        atomic_json(args.out / "summary.json", {**result, "input_sha256": source["sha256"],
                                                "model_revision": MODEL_REVISION, "as_of": run["end"]})
    for pair, row in result["pairs"].items():
        print(pair, {k: round(m["delta"], 3) for k, m in row["periods"]["all"]["metrics"].items()})


if __name__ == "__main__":
    main()
