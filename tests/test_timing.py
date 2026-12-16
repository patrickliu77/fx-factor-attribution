"""Regression tests for the exploratory timing study, isolated from real data."""
import copy
import hashlib
import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from fxdash.config import MODEL_REVISION, PAIRS, baseline_factors
from fxdash.factors.build import build_pair_panel
from fxdash.research import timing as study
from fxdash.research.evaluate import bootstrap_rmse_difference
from fxdash.web.timing import timing_report


def test_intercept_and_training_cutoff(rng):
    x = rng.normal(size=(90, 4))
    y = .1 + x @ np.array([.9, .2, -.5, .34]) + rng.normal(0, .25, 90)
    parts, intercept, rank = study.walk(x, y, 32)
    for t in [32, 60, 89]:
        design = np.column_stack((np.ones(32), x[t-32:t]))
        b = np.linalg.lstsq(design, y[t-32:t], rcond=None)[0]
        assert intercept[t-32] == pytest.approx(b[0])
        assert parts[t-32] == pytest.approx(x[t] * b[1:])
        assert rank[t-32] == 4
    x[61:] += 60
    y[60:] *= -300
    changed, alpha, _ = study.walk(x, y, 32)
    np.testing.assert_allclose(changed[:29], parts[:29])
    np.testing.assert_allclose(alpha[:29], intercept[:29])
    assert not np.allclose(changed[29:], parts[29:])


def test_degenerate_column_and_validation(rng):
    x = rng.normal(size=(30, 2))
    x[:, 1] = 1
    y = rng.normal(size=30)
    parts, _, ranks = study.walk(x, y, 12)
    assert (ranks == 1).all()
    assert (parts[:, 1] == 0).all()
    with pytest.raises(ValueError):
        study.walk(x, y, 30)
    x[-1, 0] = np.nan
    with pytest.raises(ValueError):
        study.walk(x, y, 12)


def test_lag_only_penalty_halves_orthogonal_lag():
    # Orthogonal, centred columns with variance 1. Intercept stays unpenalised.
    x = np.array([[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 1]], dtype=float)
    y = 5 + x @ [3., 2.]
    parts, alpha, _ = study.walk(x, y, 4, shrink_from=1)
    assert parts[0] == pytest.approx([3., 1.])
    assert alpha[0] == pytest.approx(5.)


def test_incident_propagates_only_through_the_training_window(synthetic_raw, monkeypatch):
    from fxdash.research import timing_sensitivity as sensitivity

    r = synthetic_raw.fx_returns.copy()
    panel = build_pair_panel("USDMXN", synthetic_raw)
    sample = study.make_sample("USDMXN", panel, r, study.bounded_returns(r))
    # In this short fixture the historical incident predates the first score.
    assert sensitivity.peer_influence("USDMXN", sample, r) is None
    monkeypatch.setattr(sensitivity, "INCIDENT", sample.dates[175:177])
    assert sensitivity.peer_influence("USDNOK", sample, r) is None
    before = sample.x.copy()
    result = sensitivity.peer_influence("USDMXN", sample, r)
    assert min(result["direct_abs_bp"]) > 0
    assert result["following_affected"] == sensitivity.WINDOW
    assert max(result["before_max_bp"], result["outside_window_max_bp"]) < 1e-8
    np.testing.assert_array_equal(sample.x, before)


def test_real_calendar_and_screen(synthetic_raw):
    pair = "USDJPY"
    r = synthetic_raw.fx_returns.copy()
    panel = build_pair_panel(pair, synthetic_raw)
    dates = r.index
    panel = panel.drop(dates[90])
    panel.loc[dates[110], "provisional"] = True
    panel.loc[dates[200], "stale::HY_EXCESS"] = True
    panel.loc[dates[201], "stale::GOLD"] = True
    r.loc[dates[350], "USDNOK"] = -.08
    sample = study.make_sample(pair, panel, r, study.bounded_returns(r))
    for k in (90, 110):
        assert not sample.dates.intersection(dates[k:k+6]).size
        assert dates[k+6] in sample.dates
    assert dates[-1] not in sample.dates
    assert set(sample.dates[~sample.screened]) == set(dates[350:356])
    assert not sample.stale[sample.dates.get_loc(dates[200])]
    assert sample.stale[sample.dates.get_loc(dates[201])]
    i = sample.dates.get_loc(dates[200])
    names = baseline_factors(pair)
    assert sample.lag1[i] == pytest.approx(panel.loc[dates[199], names].to_numpy(float))
    assert sample.lag2[i] == pytest.approx(panel.loc[dates[198], names].to_numpy(float))
    assert sample.lag35[i] == pytest.approx(panel.loc[dates[195:198], names].mean().values)
    assert sample.own[i, 0] == panel.loc[dates[199], "y"]
    screened = study.fit_sample(sample, 63, screen=True)
    assert screened.loc[dates[356], "trained_through"] == dates[349]


def test_basket_bound_uses_prior_scale_and_excludes_target(synthetic_raw):
    r = synthetic_raw.fx_returns.copy()
    panel = build_pair_panel("USDJPY", synthetic_raw)
    r.iloc[250] = 1
    capped = study.bounded_returns(r)
    assert capped.iloc[250].values == pytest.approx(
        6*r.iloc[124:250].abs().median().values/.67449)
    assert capped.iloc[20].values == pytest.approx(r.iloc[20].values)
    a = study.make_sample("USDJPY", panel, r, capped)
    capped["USDJPY"] *= 100
    b = study.make_sample("USDJPY", panel, r, capped)
    assert a.bounded == pytest.approx(b.bounded)
    assert a.y == pytest.approx(panel.loc[a.dates, "y"].values)


def test_paired_intervals_match_direct_resampling(synthetic_raw):
    panel = build_pair_panel("USDEUR", synthetic_raw)
    r = synthetic_raw.fx_returns
    sample = study.make_sample("USDEUR", panel, r, study.bounded_returns(r))
    path = study.fit_sample(sample, 126)
    result = study.summarize(path, draws=100, block=19, seed=97)
    for arm in study.ARMS:
        expected = bootstrap_rmse_difference(path.base, path[arm], block=19, repetitions=100, seed=97)
        m = result["metrics"][arm]
        assert m["interval"] == pytest.approx([expected["low_bp"], expected["high_bp"]], abs=1e-6)
        assert m["skill"] == pytest.approx(1-(path[arm]**2).sum()/(path.y**2).sum(), abs=1e-6)
        assert sum(result["parts"][arm].values()) == pytest.approx(result["observed_bp"], abs=1e-5)
    assert study.summarize(path.tail(12), seed=0)["metrics"]["lag1"]["interval"] is None


@pytest.fixture(scope="module")
def _cache():
    return {}


@pytest.fixture
def report(synthetic_raw, _cache):
    if not _cache:
        _cache.update(study.evaluate(synthetic_raw, draws=20))
    return copy.deepcopy(_cache)


def test_selective_lags_match_direct_training_equations(synthetic_raw):
    """Both controls train on exactly the baseline sample, including the cutoff."""
    pair = "USDMXN"
    panel = build_pair_panel(pair, synthetic_raw)
    r = synthetic_raw.fx_returns
    s = study.make_sample(pair, panel, r, study.bounded_returns(r))
    n = 126
    path = study.fit_sample(s, n)
    k = s.x.shape[1]
    for arm, lag in [("shrink", s.lag1), ("lag_external", s.lag1[:, 2:])]:
        full = np.column_stack((s.x, lag))
        for i in (n, len(s.dates)-1):
            x, y = full[i-n:i], s.y[i-n:i]
            sd = x.std(axis=0)
            z = (x - x.mean(axis=0)) / sd
            if arm == "shrink":
                penalty = np.diag([0.] * k + [n] * k)
                beta = np.linalg.solve(z.T @ z + penalty, z.T @ (y-y.mean())) / sd
            else:
                beta = np.linalg.lstsq(z, y-y.mean(), rcond=None)[0] / sd
            row = path.loc[s.dates[i]]
            assert row.trained_through == s.dates[i-1]
            assert row[arm + "_current"] == pytest.approx(full[i,:k] @ beta[:k])
            assert row[arm + "_lag1"] == pytest.approx(full[i,k:] @ beta[k:])
            assert row[arm] == pytest.approx(s.y[i] - full[i] @ beta)


def test_previous_timing_reports_work_but_mixed_arms_do_not(tmp_path, report):
    h, day = "e"*64, "2021-07-31"
    s = SimpleNamespace(output_dir=tmp_path, date_last=day, data_version="v",
                        manifest={"input_archive": {"sha256": h}, "end": day,
                                  "model_revision": MODEL_REVISION})
    spans = [period for pair in report["pairs"].values() for period in pair["periods"].values()]
    for i, span in enumerate(spans):
        for field in ("metrics", "parts"):
            for arm in ("shrink", "lag_external"):
                del span[field][arm]
        if i == 0:
            study.save_report(tmp_path, report, capture_hash=h, as_of=day)
            assert not timing_report(s)["available"]
    study.save_report(tmp_path, report, capture_hash=h, as_of=day)
    assert timing_report(s)["available"]


def test_clock_models_share_targets_and_close(synthetic_raw, report):
    for name in PAIRS:
        clocks = report["pairs"][name]["clocks"]
        row = clocks["periods"]["all"]
        panel = build_pair_panel(name, synthetic_raw)
        other = build_pair_panel(name, synthetic_raw, overrides={name: clocks["other"]})
        common = panel.index[~panel.provisional].intersection(other.index[~other.provisional])
        assert len(common) == row["n"] + 126
        assert row["end"] == str(common[-1].date())
        assert row["trained_through"] == str(common[-2].date())
        assert row["observed"] == pytest.approx(
            sum(row["contributions"].values()) + row["residual"], abs=1e-5)
        e = []
        for f in (panel, other):
            x, y = f.loc[common, baseline_factors(name)].values, f.loc[common, "y"].values
            e.append(y[126:] - study.walk(x, y, 126)[0].sum(axis=1))
        assert row["blend"] == pytest.approx(1e4*np.sqrt(np.mean(np.mean(e, axis=0)**2)))


@pytest.mark.parametrize("pair", PAIRS)
def test_replay_matches_production_ols_on_identical_rows(synthetic_raw, pair):
    from fxdash.attribution.engine import attribute
    from fxdash.models.rolling import rolling_fit

    r = synthetic_raw.fx_returns
    panel = build_pair_panel(pair, synthetic_raw)
    sample = study.make_sample(pair, panel, r, study.bounded_returns(r))
    frame = panel.loc[sample.dates]
    fit = rolling_fit(frame, pair, 126, "ols", baseline_factors(pair))
    result = attribute(frame, fit)
    parts, _, _ = study.walk(sample.x, sample.y, 126)
    np.testing.assert_allclose(parts, result.contributions, rtol=0, atol=1e-12)
    np.testing.assert_allclose(result.residual, sample.y[126:]-parts.sum(axis=1), rtol=0, atol=1e-12)


def test_sensitivity_matches_regularized_contributions(synthetic_raw):
    from fxdash.research.timing_sensitivity import evaluate_pair

    data = evaluate_pair(synthetic_raw, "USDMXN", draws=8)
    audit = data["design"]
    assert audit["windows"] == data["all"]["shrink"]["n"]
    assert audit["max_vif_quantiles"][0] >= 1
    assert audit["alert_n"] == audit["windows"] - 126
    assert audit["changed_alerts"] >= abs(audit["original_alerts"] - audit["centered_alerts"])
    for run in [data["all"], data["screen"], *data["alternative_windows"].values()]:
        last = run["latest"]
        assert last["trained_through"] < last["date"]
        assert sum(last["current"] + last["lag"]) + last["residual"] == pytest.approx(last["observed"])
        assert run["shrink"]["n"] == run["lag_external"]["n"]
        assert run["shrink"]["base"] == run["lag_external"]["base"]


def test_vif_excludes_exactly_collinear_windows(synthetic_raw):
    from fxdash.research.timing_sensitivity import design_checks

    pair = "USDJPY"
    r = synthetic_raw.fx_returns
    sample = study.make_sample(pair, build_pair_panel(pair, synthetic_raw), r, study.bounded_returns(r))
    sample.x = sample.x.copy()
    sample.x[:, 1] = sample.x[:, 0]
    stats = design_checks(sample, pair)
    assert stats["windows"] == stats["singular"] > 0
    assert "max_vif_quantiles" not in stats


def test_private_data_and_stale_reports_are_never_served(tmp_path, report):
    h = "c"*64
    day = "2021-07-31"
    s = SimpleNamespace(output_dir=tmp_path, date_last=day, data_version="v",
                        manifest={"input_archive": {"sha256": h}, "end": day,
                                  "model_revision": MODEL_REVISION})
    unavailable = {"available": False, "data_version": "v"}
    assert timing_report(s) == unavailable
    study.save_report(tmp_path, report, capture_hash=h, as_of=day)
    result = timing_report(s)
    assert result["available"] and h not in json.dumps(result)
    s.manifest["input_archive"]["sha256"] = "d"*64
    assert timing_report(s) == unavailable
    s.manifest["input_archive"]["sha256"] = h
    s.date_last = "2021-08-01"
    assert timing_report(s) == unavailable
    s.date_last = day
    path = tmp_path / "diagnostics/timing.json"
    doc = json.loads(path.read_bytes())
    doc["report"]["draws"] += 1
    path.write_text(json.dumps(doc))
    assert timing_report(s) == unavailable
    doc["report"]["pairs"]["USDJPY"]["private"] = "sensitive"
    doc["sha256"] = hashlib.sha256(json.dumps(doc["report"], sort_keys=True).encode()).hexdigest()
    path.write_text(json.dumps(doc))
    assert timing_report(s) == unavailable
    path.write_bytes(b"{")
    assert timing_report(s) == unavailable


def test_forward_uses_first_confirmed_score_without_backfills_or_early_results(tmp_path, report, monkeypatch):
    monkeypatch.setattr(study, "FORWARD_COUNT", 2)
    span = report["pairs"]["USDMXN"]["clocks"]["periods"]["all"]
    def run(day, live=True):
        span["end"] = day
        return study.monitor(tmp_path, report, "a"*64, live=live)
    assert run("2026-12-11")["n"] == 0
    assert run("2026-12-14", live=False)["n"] == 0
    span.update(fixed_residual=3., residual=2.)
    assert run("2026-12-15")["fixed"] is None
    span.update(fixed_residual=4., residual=1.)
    assert run("2026-12-15")["n"] == 1
    assert run("2026-12-14")["n"] == 0
    final = run("2026-12-16")
    assert final["fixed"] == pytest.approx(np.sqrt(12.5))
    assert final["blend"] == pytest.approx(np.sqrt(2.5))
    assert run("2026-12-17") == final
