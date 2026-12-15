"""FX close review. Preserve the provider's prices and exact session grid.

Reviewed values are in USD/XXX. Pin the value as well as the date so a
vendor correction is usable. See docs/FX_QUALITY.md for the evidence.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .base import record

# Relative distance beyond the nearest bound. Small boundary mismatches are
# common across sessions, and do not by themselves warrant rejection.
RANGE_TOLERANCE = 0.01
REVIEWED = {
    "USDEUR": {"2010-07-01": 1 / 1.2507504225},
    "USDNOK": {
        "2010-07-01": 6.41900,
        "2020-03-20": 7.73532,
        "2021-01-01": 7.64978,
        "2021-12-27": 7.99910,
    },
}


def fx_sessions(raw, pair):
    """Original trading grid. Exclusion invalidates returns, not session dates."""
    observed = raw.fx_returns[pair].notna()
    excluded = getattr(raw, "fx_excluded", None)
    if excluded is not None:
        observed |= excluded[pair].reindex(observed.index, fill_value=False)
    return pd.DatetimeIndex(observed.index[observed])


def quality_events(raw):
    """Public audit fields. Do not expose provider responses or price histories."""
    rejected = getattr(raw, "fx_rejected", None)
    if rejected is None:
        return []
    events = []
    for pair in rejected:
        for stamp in rejected.index[rejected[pair]]:
            reason = "cross_check" if (pair, str(stamp.date())) == ("USDNOK", "2021-12-27") else "invalid_bar"
            events.append({"date": str(stamp.date()), "pair": pair, "reason": reason})
    return sorted(events, key=lambda row: (row["date"], row["pair"]))


def protect_history(previous, events):
    """A newly discovered bad price can change other pairs' frozen baskets."""
    if "fx_quarantine" not in previous:
        return
    frontier = previous["end"]
    def historical(rows):
        return {(r["date"], r["pair"]) for r in rows if r["date"] < frontier}

    changed = historical(previous["fx_quarantine"]) ^ historical(events)
    if changed:
        raise RuntimeError(f"FX review changed for saved history {sorted(changed)[:5]}. "
                           "Inspect the input archive and run a complete backfill with --rewrite-history.")


def quote_flags(pair, close, frame=None):
    """Close is already in USD/XXX. Bounds and the first cache column are
    in the vendor's original direction, even for EUR and AUD.
    """
    bad = ~np.isfinite(close) | (close <= 0)
    for day, value in REVIEWED.get(pair, {}).items():
        bad |= (close.index == pd.Timestamp(day)) & np.isclose(close, value, rtol=0, atol=5e-7)
    if frame is not None and {"High", "Low"} <= set(frame):
        bars = frame.reindex(close.index)
        price, high, low = bars.iloc[:, 0], bars.High, bars.Low
        bounds = np.isfinite(high) & np.isfinite(low)
        bad |= bounds & ((low <= 0) | (high < low)
                         | (price < low * (1 - RANGE_TOLERANCE))
                         | (price > high * (1 + RANGE_TOLERANCE)))
    return bad.astype(bool)


def apply_quality(raw, flags=None):
    """Mask both returns touching a rejected print, before peer baskets or PCA.

    Shift on each pair's printed dates, so a holiday cannot absorb the second
    mask. Keep rejected levels in the archived input for inspection. Reapplying
    the policy to an archived vintage must preserve its dynamic decisions.
    """
    from .panel import _fx_return_panel

    panel = _fx_return_panel(raw.fx_levels)
    rejected = pd.DataFrame(False, index=panel.index, columns=panel.columns)
    excluded = rejected.copy()
    for pair, levels in raw.fx_levels.items():
        prices = levels.dropna()
        bad = quote_flags(pair, prices)
        if raw.fx_rejected is not None and pair in raw.fx_rejected:
            bad |= raw.fx_rejected[pair].reindex(prices.index, fill_value=False)
        if flags is not None and pair in flags:
            bad |= flags[pair].reindex(prices.index, fill_value=False)
        rejected[pair] = bad.reindex(panel.index, fill_value=False)
        touched = bad | bad.shift(1, fill_value=False)
        excluded[pair] = touched.reindex(panel.index, fill_value=False) & panel[pair].notna()
        if bad.any():
            record("fx_close_quarantined", pair=pair, n=int(bad.sum()),
                   dates=prices.index[bad].strftime("%Y-%m-%d").tolist(),
                   returns=excluded.index[excluded[pair]].strftime("%Y-%m-%d").tolist())
    raw.fx_rejected = rejected
    raw.fx_excluded = excluded
    raw.fx_returns = panel.mask(excluded)
    return raw
