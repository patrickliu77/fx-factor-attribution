"""Returns are intervals between closes, with comparable dates on the main chart."""
import json
import shutil
import subprocess
from pathlib import Path

import pandas as pd
import pytest

from fxdash.web.market import MarketData, price_window


def test_five_daily_returns_include_base_close():
    market = MarketData.__new__(MarketData)
    days = pd.bdate_range("2026-12-07", "2026-12-15")
    market.levels = {"USDMXN": pd.Series([10., 20., 21., 22., 23., 24., 25.], index=days)}
    row = market.series("USDMXN", "5d")
    assert row["dates"][0] == "2026-12-08"
    assert len(row["dates"]) == 6
    assert row["chg_pct"] == pytest.approx(25)


@pytest.mark.parametrize("key,end,start", [
    ("1m", "2024-03-29", "2024-02-29"),
    ("1m", "2025-03-31", "2025-02-28"),
    ("6m", "2026-12-15", "2026-06-15"),
    ("6m", "2025-08-01", "2025-01-31"),  # Feb 1 was Saturday
    ("1y", "2024-02-29", "2023-02-28"),
    ("5y", "2026-12-15", "2021-12-15"),
    ("ytd", "2024-01-02", "2023-12-29"),
    ("ytd", "2026-12-15", "2025-12-31"),
])
def test_calendar_window_uses_last_session_on_or_before_anchor(key, end, start):
    days = pd.bdate_range("2020-01-01", end)
    closes = pd.Series(range(1, len(days)+1), index=days)
    result = price_window(closes, key)
    assert result.index[0] == pd.Timestamp(start)
    assert result.index[-1] == pd.Timestamp(end)


def test_short_history_and_missing_anchor():
    closes = pd.Series([10., 11., 12.], index=pd.to_datetime(["2025-12-30","2026-01-01","2026-01-02"]))
    for key in ("max", "ytd", "5d", "1m", "1y"):
        pd.testing.assert_series_equal(price_window(closes, key), closes)


def test_comparison_handles_different_calendars_and_short_samples():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is unavailable")
    path = Path(__file__).resolve().parents[1] / "src/fxdash/web/static/comparison.js"
    script = """
    import assert from 'node:assert/strict';
    const {alignPrices,comparisonPrices}=await import(MODULE);
    const row=(pair, dates)=>({pair, available:true, dates, values:dates.map((d,i)=>100+i)});
    const dates=['2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14','2026-12-15'];
    const a=row('USDMXN',dates), b=row('USDNOK',dates.filter(d=>d!=='2026-12-10'));
    const cut = [a,b].map(item=>row(item.pair,item.dates.slice(-6)));
    const target=dates.slice(1).filter(d=>d!=='2026-12-10');
    const data=await comparisonPrices(cut,'5d',async (pair,r)=>{
      assert.equal(r,'max');
      return pair===a.pair?a:b;
    });
    assert.deepEqual(data.dates,target);
    assert.equal(data.partial,false);
    assert.ok(Math.abs(data.lines[0].change-100*(107/101-1))<1e-9);
    const partial=await comparisonPrices(cut,'5d',()=>Promise.reject(Error()));
    assert.ok(partial.partial);
    assert.equal(alignPrices([a,row('OLD',['2025-01-01','2025-01-02'])],'5d').lines.length,1);
    assert.equal(alignPrices([a],'5d').dates.length,6);
    const years=row('USDMXN',['2023-12-28','2023-12-29','2024-01-02','2024-02-29','2024-03-29']);
    assert.equal(alignPrices([years],'ytd').dates[0],'2023-12-29');
    assert.equal(alignPrices([years],'1m').dates[0],'2024-02-29');
    assert.equal(alignPrices([years],'1y').partial,true);
    """.replace("MODULE", json.dumps(path.as_uri()))
    proc = subprocess.run([node, "--input-type=module", "-e", script], capture_output=True,
                          text=True, encoding="utf8", timeout=30)
    assert proc.returncode == 0, proc.stderr
