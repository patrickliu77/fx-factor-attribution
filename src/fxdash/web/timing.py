"""Serve a verified, public projection of the optional offline timing study."""
from __future__ import annotations

from datetime import date
import hashlib
import json
import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from ..config import DEFAULT_WINDOW, MODEL_REVISION, OFFSETS, PAIRS, baseline_factors

Period = Literal["all", "early", "middle", "recent", "latest", "screen"]
Arm = Literal["base", "lag1", "lag2", "lag5", "own", "prior", "external", "basket", "bounded",
              "intercept", "lag_external", "shrink"]
_ARMS = frozenset(Arm.__args__)
_LEGACY_ARMS = _ARMS - {"lag_external", "shrink"}
Part = Literal["current", "lag1", "lag2", "lag35", "own", "alpha", "residual"]


class Public(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Metric(Public):
    rmse: float = Field(ge=0)
    mae: float = Field(ge=0)
    delta: float
    interval: tuple[float, float] | None
    skill: float | None
    rank_loss: int = Field(ge=0)


class Span(Public):
    start: date
    end: date
    trained_through: date
    n: int = Field(ge=2)


class Study(Span):
    stale_rows: int = Field(ge=0)
    zero_rmse: float
    target_ac1: float | None
    residual_ac1: float | None
    mean_alpha_bp: float
    observed_bp: float
    parts: dict[Arm, dict[Part, float]]
    metrics: dict[Arm, Metric]


class ClockStudy(Span):
    fixed: float
    other: float
    blend: float
    delta: float
    interval: tuple[float, float] | None
    contributions: dict[str, float]
    residual: float
    fixed_residual: float
    observed: float


class Clocks(Public):
    fixed: dict[Literal["usd_close", "foreign"], Literal[0, 1]]
    other: dict[Literal["usd_close", "foreign"], Literal[0, 1]]
    periods: dict[Period, ClockStudy]


class Pair(Public):
    periods: dict[Period, Study]
    factors: list[str]
    clocks: Clocks | None
    eligible: int
    provisional: int


class Event(Public):
    date: date
    pair: str
    bp: float


class Rejected(Public):
    date: date
    pair: str
    reason: Literal["cross_check", "invalid_bar"]


class Forward(Public):
    start: date
    target: int
    n: int
    end: date | None
    fixed: float | None
    blend: float | None


class Report(Public):
    version: Literal["timing-1"]
    as_of: date
    model_revision: str
    input_sha256: str = Field(pattern="^[a-f0-9]{64}$", exclude=True)
    window: int
    draws: int
    block: int
    threshold_bp: int
    pairs: dict[str, Pair]
    events: list[Event]
    quarantine: list[Rejected] = Field(default_factory=list)
    excluded_returns: int = Field(default=0, ge=0)
    forward: Forward | None

    def compatible(self, snapshot):
        manifest = snapshot.manifest
        if (self.input_sha256 != manifest["input_archive"]["sha256"]
                or not self.model_revision == MODEL_REVISION == manifest["model_revision"]
                or not self.as_of.isoformat() == snapshot.date_last == manifest["end"]
                or self.window != DEFAULT_WINDOW or set(self.pairs) != set(PAIRS)
                or any(row.pair not in PAIRS or row.date > self.as_of for row in self.events)
                or any(row.pair not in PAIRS for row in self.quarantine)):
            return False
        # Accept complete earlier timing-1 snapshots. Never mix variants
        # across pairs or periods within a single comparison.
        expected_arms = None
        for name, pair in self.pairs.items():
            if pair.factors != baseline_factors(name) or "all" not in pair.periods:
                return False
            for span in pair.periods.values():
                if expected_arms is None:
                    expected_arms = frozenset(span.metrics)
                    if expected_arms not in (_ARMS, _LEGACY_ARMS):
                        return False
                if (not span.trained_through < span.end <= self.as_of
                        or span.metrics.keys() != expected_arms
                        or span.metrics.keys() != span.parts.keys()
                        or any(not math.isclose(sum(parts.values()), span.observed_bp, abs_tol=1e-5)
                               for parts in span.parts.values())):
                    return False
            if pair.clocks:
                if pair.clocks.fixed != OFFSETS[name]:
                    return False
                for span in pair.clocks.periods.values():
                    if (not span.trained_through < span.end <= self.as_of
                            or set(span.contributions) != set(pair.factors)
                            or not math.isclose(sum(span.contributions.values()) + span.residual,
                                                span.observed, abs_tol=1e-5)):
                        return False
        return True


def timing_report(snapshot):
    unavailable = {"available": False, "data_version": snapshot.data_version}
    try:
        path = snapshot.output_dir / "diagnostics" / "timing.json"
        if not path.is_file() or path.stat().st_size > 2_000_000:
            return unavailable
        doc = json.loads(path.read_bytes())
        raw = json.dumps(doc["report"], sort_keys=True, allow_nan=False).encode()
        if hashlib.sha256(raw).hexdigest() != doc["sha256"]:
            return unavailable
        report = Report.model_validate(doc["report"])
        if not report.compatible(snapshot):
            return unavailable
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError):
        return unavailable
    return {**report.model_dump(mode="json"), "available": True, "data_version": snapshot.data_version}
