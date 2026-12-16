"""Market layer: **display-only price levels** for the ticker and the trend
charts (SPEC_web §2.1).

Kept completely separate from the attribution numbers. contract holds only log
returns and the attribution decomposition, no price levels, while the ticker and
the six trend charts need exactly those levels, so this read-only adapter over
data/cache/ fills the gap.

Three rules hold:

- **Read-only**. Never write data/, never import the engine's data/ modules (the
  cache path rule is restated here).
- **Open and close fast**. pandas releases the handle as soon as the read is
  done, so the 19:30 pipeline never hits a PermissionError on write.
- **Never enters attribution**. No number this module produces takes part in, or
  corrects, contract's attribution conclusions; every number on the attribution
  side of the page still comes from contract.

When the cache is unavailable, degrade wholesale to available=False; the
frontend shows a placeholder and nothing is raised.
"""

from __future__ import annotations

import logging
import threading
import time
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import CACHE_DIR, FX_TICKERS, PAIRS
from ..data.fx_quality import quote_flags

log = logging.getLogger(__name__)

# ICE dollar index. It is not in data/cache (DXY is not a factor of this model,
# PLAN replaces it with DOLLAR_LOO), so this is the market layer's only network
# fetch, and it serves display only.
DXY_SYMBOL = "DX-Y.NYB"
DXY_TTL_S = 30 * 60
# an item whose last bar trails the session by more than this many days is
# dropped entirely. The upstream site occasionally misses a day (DXY really has
# no 2026-08-28 bar); one missing day still displays. Trailing by a week means
# the source is dead, and broadcasting its stale value as "today's change" would
# be a lie.
STALE_LIMIT_DAYS = 7
_dxy_lock = threading.Lock()
_dxy_cache = {"series": None, "at": 0.0, "attempted": False}

# display board. These were not picked to pad it out: oil, copper, gold, VIX and
# the US 10Y are all registered factors of this model (oil for NOK/CAD, copper
# for AUD, VIX is the risk leg, DGS10 is the US side of the rate-differential
# leg), so what scrolls on the ticker is exactly what drives the six
# decompositions below.
# (cache_name, code, label, kind, digits)
BOARD = [
    ("CL=F", "WTI", "WTI Crude", "px", 2),
    ("BZ=F", "BRENT", "Brent Crude", "px", 2),
    ("GC=F", "GOLD", "Gold", "px", 2),
    ("HG=F", "COPPER", "Copper", "px", 4),
    ("VIXCLS", "VIX", "VIX", "px", 2),
    ("DGS10", "US10Y", "US 10Y", "yield", 2),
]


def _fetch_dxy():
    """Fetch the DXY daily series. On failure retain a saved series if available,
    otherwise return None, and nothing is raised.

    Carries a 30-minute in-memory TTL: snapshot rebuilds (startup + the nightly
    hot reload) pass through here and should not hit the network every time.
    **Nothing is written to disk**; data/ stays read-only to the web layer.
    """
    with _dxy_lock:
        now = time.monotonic()
        cached = _dxy_cache["series"]
        attempted = cached is not None or _dxy_cache.get("attempted", False)
        if attempted and now - _dxy_cache["at"] < DXY_TTL_S:
            return cached
        # Keep the refresh inside the lock: concurrent snapshot builds share
        # one fetch, and a late response cannot replace a newer cached series.
        try:
            import yfinance as yf
            frame = yf.download(DXY_SYMBOL, period="10y", interval="1d",
                                progress=False, auto_adjust=False, threads=False)
            if frame is None or frame.empty:
                raise ValueError("empty frame")
            close = frame["Close"]
            if hasattr(close, "columns"):
                close = close.iloc[:, 0]
            close = _daily_index(close)
            if len(close) < 2:
                raise ValueError("too short")
        except Exception as exc:
            log.warning("DXY fetch failed, retaining any saved series: %s", exc)
        else:
            _dxy_cache["series"] = close
        # Cool down both successful and failed attempts, including a cold miss.
        # The quote's original trading-day labels remain in the saved series.
        _dxy_cache["attempted"] = True
        _dxy_cache["at"] = time.monotonic()
        return _dxy_cache["series"]


PAIR_LABEL = {
    "USDEUR": "USD/EUR", "USDJPY": "USD/JPY", "USDCAD": "USD/CAD",
    "USDNOK": "USD/NOK", "USDAUD": "USD/AUD", "USDMXN": "USD/MXN",
}

RANGES = ("1d", "5d", "1m", "6m", "ytd", "1y", "5y", "max")
_MONTHS = {"1m": 1, "6m": 6, "1y": 12, "5y": 60}
INTRADAY_RANGES = {"1d"}  # daily data cannot draw intraday, frontend shows a placeholder


def price_window(series: pd.Series, key: str) -> pd.Series:
    """Include the base close. A return over five sessions needs six prices."""
    if len(series) < 2 or key == "max":
        return series
    if key == "5d":
        return series.iloc[-6:]
    end = series.index[-1]
    if key == "ytd":
        anchor = pd.Timestamp(end.year - 1, 12, 31)
    else:
        anchor = end - pd.DateOffset(months=_MONTHS[key])
    # A weekend or a holiday belongs to the preceding close. Short histories
    # begin at the first price on file and never interpolate an artificial bar.
    start = max(0, series.index.searchsorted(anchor, side="right") - 1)
    return series.iloc[start:]


def _nyse_holidays(years) -> set:
    """Federal holidays minus Columbus Day and Veterans Day (the market is open
    on both), approximating the NYSE calendar."""
    try:
        from pandas.tseries.holiday import USFederalHolidayCalendar
    except Exception:
        return set()
    cal = USFederalHolidayCalendar()
    lo, hi = f"{min(years)}-01-01", f"{max(years)}-12-31"
    named = cal.holidays(start=lo, end=hi, return_name=True)
    return {
        pd.Timestamp(day).normalize()
        for day, name in named.items()
        if name not in ("Columbus Day", "Veterans Day")
    }


def is_trading_day(now=None) -> bool:
    """Whether today (US Eastern) is a trading day. Weekends and US market
    holidays are both no (the ticker is hidden on non-trading days)."""
    now_et = (pd.Timestamp.now(tz="America/New_York") if now is None
              else pd.Timestamp(now).tz_convert("America/New_York"))
    today = now_et.normalize().tz_localize(None)
    if today.weekday() >= 5:
        return False
    return today not in _nyse_holidays([today.year])


def _daily_index(series):
    """Normalise a time index from any source to tz-naive midnight dates.

    Yahoo's timestamps carry a timezone and a time of day. Skipping the
    normalisation has two consequences, both of which really happened: today's
    bar is judged later than session midnight and dropped entirely (so DXY runs
    permanently a day behind everything else); and comparing a tz-aware index
    with a naive Timestamp raises, so one broken source wipes out the whole board.
    """
    idx = pd.to_datetime(series.index, errors="coerce")
    if getattr(idx, "tz", None) is not None:
        idx = idx.tz_localize(None)
    values = pd.to_numeric(series, errors="coerce").to_numpy(dtype=float, na_value=np.nan)
    out = pd.Series(values, index=idx.normalize())
    out = out[~out.index.isna() & np.isfinite(values)]
    return out[~out.index.duplicated(keep="last")].sort_index()


def _finite(value):
    if value is None:
        return None
    value = float(value)
    return value if np.isfinite(value) else None


class MarketData:
    """Price-level snapshot. A failed build means available=False and the
    frontend takes the placeholder branch."""

    def __init__(self, cache_dir=None):
        self.cache_dir = Path(cache_dir or CACHE_DIR)
        self.levels = {}
        self.board = []
        self.session_date = None

        for ticker, (pair, invert) in FX_TICKERS.items():
            series = self._read(ticker, fx=(pair, invert))
            if series is None:
                continue
            series = series[series > 0]
            if invert:
                series = 1.0 / series
                series = series[np.isfinite(series.to_numpy(dtype=float))]
            if len(series) < 2:
                continue
            self.levels[pair] = series

        self.available = bool(self.levels)
        if not self.available:
            return

        # align the whole board to FX's last trading day. Without this the board
        # mixes dates: a commodity cache may hold an unclosed bar that the
        # pipeline itself (last_closed_bar_date) already rejected, and taking the
        # last value blindly would broadcast that bar's move as the day's change.
        # One session, one date.
        session = max(s.index[-1] for s in self.levels.values())
        self.session_date = session.strftime("%Y-%m-%d")

        for pair in PAIRS:
            if pair in self.levels:
                quote = self._quote(
                    PAIR_LABEL.get(pair, pair), pair, self.levels[pair],
                    kind="fx", digits=4, pair=pair, asof=session,
                )
                if quote is not None:
                    self.board.append(quote)
        dxy = self._quote("Dollar Index", "DXY", _fetch_dxy(),
                          kind="index", digits=2, asof=session)
        if dxy is not None:
            self.board.append(dxy)
        for name, code, label, kind, digits in BOARD:
            series = self._read(name)
            quote = self._quote(label, code, series, kind=kind, digits=digits,
                                asof=session)
            if quote is not None:
                self.board.append(quote)

    def _read(self, name: str, fx=None):
        safe = name.replace("=", "_").replace("^", "").replace("/", "_")
        path = self.cache_dir / (safe + ".parquet")
        if not path.exists():
            return None
        try:
            frame = pd.read_parquet(path)  # open and close fast
            if frame.empty or not len(frame.columns):
                return None
            series = _daily_index(frame.iloc[:, 0])
            if fx:
                pair, invert = fx
                checks = pd.DataFrame({"close": series})
                for field in ("High", "Low"):
                    if field in frame:
                        checks[field] = _daily_index(frame[field])
                flags = quote_flags(pair, 1.0 / series if invert else series, checks)
                series = series[~flags & (series.index.dayofweek < 5)]
        except Exception as exc:
            log.warning("market cache unreadable %s: %s", path.name, exc)
            return None
        return series if len(series) >= 2 else None

    @staticmethod
    def _quote(label, code, series, *, kind, digits, pair=None, asof=None):
        """One quote. A broken item just means one item fewer, never a broken board."""
        if series is None or not len(series):
            return None
        try:
            series = _daily_index(series)
            if asof is not None:
                asof = pd.Timestamp(asof)
                if asof.tz is not None:
                    asof = asof.tz_localize(None)
                asof = asof.normalize()
                series = series[series.index <= asof]
        except Exception as exc:
            log.warning("board item %s unavailable: %s", code, exc)
            return None
        if len(series) < 2:
            return None
        if asof is not None and (asof - series.index[-1]).days > STALE_LIMIT_DAYS:
            log.warning("board item %s trails the session by more than %d days, hidden",
                        code, STALE_LIMIT_DAYS)
            return None
        last, prev = float(series.iloc[-1]), float(series.iloc[-2])
        if kind == "yield":
            # bp for a yield is the level difference times 100, not the return of a yield
            chg_bp = (last - prev) * 100.0
            chg_pct = ((last / prev) - 1.0) * 100.0 if prev else None
        else:
            chg_pct = ((last / prev) - 1.0) * 100.0 if prev else None
            chg_bp = chg_pct * 100.0 if chg_pct is not None else None
        return {
            "code": code, "label": label, "pair": pair, "kind": kind,
            "digits": digits,
            "last": _finite(last),
            "prev": _finite(prev),
            "chg_bp": _finite(chg_bp),
            "chg_pct": _finite(chg_pct),
            "direction": 0 if last == prev else (1 if last > prev else -1),
            "date": series.index[-1].strftime("%Y-%m-%d"),
        }

    def series(self, pair: str, range_key: str) -> dict:
        series = self.levels.get(pair)
        if series is None:
            return {"available": False, "reason": "no_cache"}
        if range_key in INTRADAY_RANGES:
            return {"available": False, "reason": "intraday_pending",
                    "range": range_key}

        block = price_window(series, range_key)
        if len(block) < 2:
            return {"available": False, "reason": "too_short", "range": range_key}

        values = block.to_numpy(dtype=float)
        first, last = float(values[0]), float(values[-1])
        return {
            "available": True,
            "pair": pair,
            "label": PAIR_LABEL.get(pair, pair),
            "range": range_key,
            "dates": [d.strftime("%Y-%m-%d") for d in block.index],
            "values": [_finite(v) for v in values],
            "first": _finite(first),
            "last": _finite(last),
            "min": _finite(values.min()),
            "max": _finite(values.max()),
            "chg_pct": _finite(((last / first) - 1.0) * 100.0) if first else None,
            "chg_bp": _finite(((last / first) - 1.0) * 10000.0) if first else None,
            "direction": 0 if last == first else (1 if last > first else -1),
            "digits": 4,
        }

    def return_coverage(self, pair: str, dates: list[str], returns) -> dict | None:
        """Cross-check the attribution calendar against independently cached quotes.

        Diagnostic only. A missing regression row must never become a synthetic
        zero or get folded into the residual of the following business day.
        """
        prices = self.levels.get(pair)
        if prices is None or not dates:
            return None
        requested = pd.DatetimeIndex(dates)
        ix = prices.index.get_indexer(requested)
        valid = ix > 0
        values = prices.to_numpy(dtype=float)
        close_changes = np.log(values[ix[valid]]) - np.log(values[ix[valid]-1])
        matches = np.zeros(len(dates), dtype=bool)
        matches[valid] = np.isclose(close_changes, np.asarray(returns)[valid], rtol=0, atol=1e-9)
        missing = prices.loc[dates[0]:dates[-1]].index.difference(requested)
        return {
            "skipped": missing.strftime("%Y-%m-%d").tolist(),
            "unverified": requested[~matches].strftime("%Y-%m-%d").tolist(),
        }

    def ticker(self, now=None) -> dict:
        return {
            "available": self.available,
            "trading_day": is_trading_day(now),
            "session_date": self.session_date,
            "items": self.board,
        }
