"""Quote integrity, session-grid preservation and walk-forward safety."""
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from fxdash import run
from fxdash.data.alignment import align_break_flags, align_to_index
from fxdash.data.fx_quality import apply_quality, fx_sessions, protect_history, quality_events, quote_flags
from fxdash.data.panel import RawData, _fx_return_panel
from fxdash.factors.build import build_pair_panel, _dollar_loo
from fxdash.web.market import MarketData


def test_review_is_price_specific_and_preserves_a_genuine_jump():
    dates = pd.to_datetime(["2020-03-19", "2020-03-20", "2020-03-23"])
    prices = pd.Series([10.77912, 7.7353200912, 11.75990], index=dates)
    assert quote_flags("USDNOK", prices).tolist() == [False, True, False]
    assert not quote_flags("USDMXN", prices).any()
    prices.iloc[1] = 11.54
    assert not quote_flags("USDNOK", prices).any()
    assert quote_flags("USDEUR", pd.Series([1/1.2507504225], index=[pd.Timestamp("2010-07-01")])).all()


def test_bounds_on_source_orientation_and_cache(tmp_path):
    dates = pd.bdate_range("2022-03-01", periods=5)
    frame = pd.DataFrame({"EURUSD=X": [1.25, 1.12, 1.101, 1.00, 1.06],
                          "Low": [1.20, 1.15, 1.0, 1.1, 1.0],
                          "High": [1.30, 1.20, 1.1, 1.0, 1.1]}, index=dates)
    frame.to_parquet(tmp_path/"EURUSD_X.parquet")
    assert quote_flags("USDEUR", 1/frame.iloc[:, 0], frame).tolist() == [False, True, False, True, False]
    source = MarketData.__new__(MarketData)
    source.cache_dir = tmp_path
    filtered = source._read("EURUSD=X", fx=("USDEUR", True))
    assert filtered.tolist() == [1.25, 1.101, 1.06]
    assert pd.read_parquet(tmp_path/"EURUSD_X.parquet").equals(frame)


def test_bad_print_excludes_both_returns_across_holiday_and_survives_replay():
    dates = pd.bdate_range("2023-01-02", periods=7)
    nok = pd.Series([10., 7., 10.2, 10., 10.5, 10.6], index=dates.delete(2))
    raw = RawData({"USDNOK": nok, "USDEUR": pd.Series(1., index=dates)},
                  pd.DataFrame(), {}, {}, {}, pd.Series(dtype=float), pd.Series(dtype=float))
    apply_quality(raw, {"USDNOK": nok.eq(7)})
    assert raw.fx_levels["USDNOK"].equals(nok)
    assert raw.fx_returns.USDNOK.iloc[1:4].isna().all()
    assert raw.fx_returns.USDNOK.iloc[4] == pytest.approx(np.log(10/10.2))
    assert raw.fx_excluded.USDNOK.sum() == 2
    assert fx_sessions(raw, "USDNOK").equals(nok.index[1:])
    assert quality_events(raw) == [{"date":"2023-01-03", "pair":"USDNOK", "reason":"invalid_bar"}]
    first = raw.fx_returns.copy()
    pd.testing.assert_frame_equal(apply_quality(raw).fx_returns, first)


def test_quarantine_does_not_retime_external_inputs_or_leak_into_baskets(synthetic_raw):
    raw = synthetic_raw
    raw.fx_returns = _fx_return_panel(raw.fx_levels)
    original = build_pair_panel("USDNOK", raw)
    day = original.index[100]
    before = raw.fx_returns.copy()
    apply_quality(raw, {"USDNOK": pd.Series(True,index=[day])})
    touched = before.USDNOK.loc[day:].dropna().index[:2]
    assert raw.fx_returns.USDNOK.loc[touched].isna().all()
    after = build_pair_panel("USDNOK", raw)
    pd.testing.assert_frame_equal(after, original.drop(touched))
    peers = _dollar_loo(raw.fx_returns, "USDMXN")
    expected = before.drop(columns=["USDNOK", "USDMXN"]).loc[touched].mean(axis=1)
    np.testing.assert_allclose(peers.loc[touched], expected)


def test_asof_uses_last_intervening_release_before_shift_and_preserves_breaks():
    dates = pd.to_datetime(["2021-07-01", "2021-07-06", "2021-07-07", "2021-07-08"])
    x = pd.Series([1., 2., 3., 9.], index=pd.to_datetime(["2021-07-01","2021-07-02","2021-07-05","2021-07-08"]))
    aligned, age = align_to_index(x, dates, offset=0, max_stale=1)
    np.testing.assert_allclose(aligned, [1., 3., np.nan, 9.])
    assert age.tolist() == [0,1,0,0]
    shifted, _ = align_to_index(x, dates, offset=1)
    np.testing.assert_allclose(shifted, [np.nan,1.,3.,3.])
    assert align_break_flags(x.eq(3), dates, 1).tolist() == [False, False, True, False]


def test_parallel_and_serial_fit_identical(synthetic_raw):
    args = SimpleNamespace(pairs=["USDMXN"], windows=[63], models=["ols","ridge"], workers=1)
    frames = {"USDMXN": build_pair_panel("USDMXN", synthetic_raw).iloc[:105]}
    serial = list(run._fits(frames, args))
    args.workers = 2
    for left, right in zip(serial, run._fits(frames, args), strict=True):
        assert left[:3] == right[:3]
        np.testing.assert_allclose(left[3].betas, right[3].betas)
        np.testing.assert_allclose(left[3].r2_full, right[3].r2_full)


@pytest.mark.parametrize("options", [[], ["--mode","live"], ["--rewrite-history","--pairs","USDNOK"]])
def test_archive_replay_requires_complete_explicit_backfill(options):
    with pytest.raises(SystemExit):
        run.main(["--replay-current", *options])


def test_no_silent_mixing_if_a_past_price_is_corrected():
    past = {"date": "2021-01-05", "pair": "USDNOK"}
    latest = {"date": "2021-01-06", "pair": "USDEUR"}
    last = {"end": "2021-01-06", "fx_quarantine": [past]}
    protect_history(last, [past, latest])
    with pytest.raises(RuntimeError, match="saved history"):
        protect_history(last, [])
    with pytest.raises(RuntimeError, match="saved history"):
        protect_history({**last, "fx_quarantine": []}, [past])


def test_vendor_timezone_and_bounds_survive_a_cache_roundtrip(tmp_path, monkeypatch):
    import yfinance
    from fxdash.data import base, yf_source

    dates = pd.date_range("2021-03-01", periods=3, tz="Asia/Tokyo")
    frame = pd.DataFrame({"Close":[9.1, 7.0, 9.3], "Low":[9.,9.,9.], "High":[9.5]*3}, index=dates)
    monkeypatch.setattr(base, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(base, "RETRIES", 1)
    monkeypatch.setattr(yf_source, "FX_TICKERS", {"NOK=X": ("USDNOK", False)})
    monkeypatch.setattr(yfinance, "download", lambda *a, **k: frame)
    live = {}
    prices = yf_source.fetch_fx_closes(flags=live)
    assert prices["USDNOK"].index.equals(dates.tz_localize(None))
    assert live["USDNOK"].tolist() == [False,True,False]
    monkeypatch.setattr(yfinance, "download", lambda *a, **k: None)
    offline = {}
    restored = yf_source.fetch_fx_closes(flags=offline)
    pd.testing.assert_series_equal(prices["USDNOK"], restored["USDNOK"], check_freq=False)
    pd.testing.assert_series_equal(live["USDNOK"], offline["USDNOK"], check_freq=False)
