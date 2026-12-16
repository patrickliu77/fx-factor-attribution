"""Date coverage, signed cumulative contributions and confirmed-only diagnostics."""
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from fxdash.web.market import MarketData


def test_quote_coverage_skips_missing_fits_without_bridging_the_return():
    market = MarketData.__new__(MarketData)
    dates = ["2026-02-05", "2026-02-06", "2026-02-09", "2026-02-10", "2026-02-11"]
    market.levels = {"USDMXN": pd.Series([19,20,18,19,20], index=pd.to_datetime(dates))}
    fitted = [dates[1], dates[3], dates[4]]
    returns = np.log([20/19, 19/18, 20/19])
    assert market.return_coverage("USDMXN", fitted, returns) == {
        "skipped":["2026-02-09"], "unverified":[],
    }
    assert market.return_coverage("USDMXN", fitted[1:], returns[1:]) == {
        "skipped":[], "unverified":[],
    }
    # A frozen outcome can differ from a revised price. Do not relabel or
    # silently adjust the stored attribution in that case.
    mismatch = market.return_coverage("USDMXN", fitted, [returns[0], np.log(19/20), np.nan])
    assert mismatch["unverified"] == fitted[1:]
    assert market.return_coverage("USDNOK", fitted, returns) is None
    assert market.return_coverage("USDMXN", [], []) is None


def test_quote_coverage_does_not_invent_a_base_price():
    market = MarketData.__new__(MarketData)
    market.levels = {"USDJPY": pd.Series([154,155], index=pd.to_datetime(["2026-01-02","2026-01-05"]))}
    dates = ["2026-01-02","2026-01-05","2026-01-06"]
    assert market.return_coverage("USDJPY", dates, [0,np.log(155/154),0]) == {
        "skipped":[], "unverified":["2026-01-02","2026-01-06"],
    }


def test_period_math_and_csv_are_based_on_the_same_saved_rows():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is unavailable")
    module = Path(__file__).resolve().parents[1] / "src/fxdash/web/static/period.js"
    script = """
    import assert from "node:assert/strict";
    const {periodSummary,periodCsv} = await import(MODULE);
    const data={
      pair:"USDMXN",model:"ols",window:126,
      dates:["2026-02-05","2026-02-06","2026-02-10","2026-02-11"],
      factors:["A","B"],y:[.01,.02,-.01,.30],provisional:[false,false,false,true],
      contributions:{A:[.008,.012,-.023,.01],B:[-.001,.01,.01,-.01]},
      systematic:[.008,.012,-.023,.01],exogenous:[-.001,.01,.01,-.01],
      residual:[.003,-.002,.003,.30],
      stale_events:[{date:"2026-02-11",flags:["dVIX"]}],
      quote_coverage:{skipped:["2026-02-09"],unverified:[]},
    };
    const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9, a+" vs "+b);
    const s=periodSummary(data,1,3);
    assert.equal(s.score.n,2);
    assert.equal(s.provisional,1);
    assert.equal(s.carriedDays,1);
    assert.equal(s.covered,false);
    near(s.score.rmse,Math.sqrt((20**2+30**2)/2));
    near(s.score.zero,Math.sqrt((200**2+100**2)/2));
    near(s.score.mae,25);
    near(s.score.skill,1-1300/50000);
    near(s.actual,.31); near(s.residual,.301);
    near(s.contributions.A,-.001); near(s.contributions.B,.01);
    near(s.trail.actual.at(-1),3100);
    near(s.trail.explained.at(-1),90);
    near(s.trail.residual.at(-1),3010);
    s.trail.actual.forEach((v,i)=>near(v,s.trail.explained[i]+s.trail.residual[i]));
    const csv=periodCsv(data,s).trim().split("\\r\\n");
    assert.equal(csv.length,4);
    const header=csv[0].split(",");
    assert.equal(csv[2].split(",")[header.indexOf("skipped_quotes_before")],"2026-02-09");
    assert.equal(csv[3].split(",")[header.indexOf("carried_inputs")],"dVIX");
    near(Number(csv[3].split(",").at(-1)),3010);
    assert.ok(periodSummary(data,2,3).covered);
    assert.equal(periodSummary(data,2,3).score,null);
    assert.equal(periodSummary(data,3,3).provisional,1);
    assert.equal(periodSummary(data,3,2),null);
    assert.equal(periodSummary(data,0,4),null);
    assert.equal(periodSummary({...data,quote_coverage:null},0,1).covered,false);
    assert.equal(periodSummary({...data,y:[null]},0,0),null);
    assert.equal(periodSummary({...data,contributions:{A:[.008]}},0,0),null);
    assert.equal(periodSummary({...data,residual:[0]},0,0),null);
    assert.equal(periodSummary({...data,provisional:[]},0,0),null);
    const zero=periodSummary({...data,y:[0,0],residual:[-.007,-.022]},0,1);
    assert.equal(zero.score.skill,null);
    """.replace("MODULE", json.dumps(module.as_uri()))
    proc = subprocess.run([node, "--input-type=module", "-e", script], capture_output=True,
                          text=True, encoding="utf8", timeout=30)
    assert proc.returncode == 0, proc.stderr
