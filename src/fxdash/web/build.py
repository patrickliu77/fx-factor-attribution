"""Static site builder (SPEC_web §7).

Renders the dashboard into a directory that GitHub Pages can serve: index.html and
the static assets copied as they are, every API response the frontend can request
written as a file under api/, and build.json.

    python -m fxdash.web.build                 # -> <repo>/site
    python -m fxdash.web.build --out some/dir

The build goes through the FastAPI app with a test client, so no business logic is
duplicated and the web layer's three iron rules are inherited: read outputs/ only,
never touch the pipeline's files, the only new math is summation. The one thing the
build adds is a timestamp: the page carries build.json so the browser can compute
how old the page is, which is the heartbeat of the publish step.

Static hosting ignores query strings, so a request's parameters are encoded into its
file name; file_for() below and staticPath() in app.js implement the same rule.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid
from datetime import datetime
from pathlib import Path

from fastapi.testclient import TestClient

from ..config import CACHE_DIR, OUTPUT_DIR, REPO_ROOT, display_path
from .app import STATIC_DIR, create_app
from .market import RANGES as MARKET_RANGES

DEFAULT_OUT = REPO_ROOT / "site"
API_PREFIX = "/api"
log = logging.getLogger(__name__)


def file_for(request: str) -> str:
    """Static file for one API request: drop the leading slash, append the query
    parameters sorted by key as ".key-value", then ".json".

    "/overview?window=126&model=ols" -> "api/overview.model-ols.window-126.json"
    """
    path, _, query = request.partition("?")
    params = sorted(kv.split("=", 1) for kv in query.split("&") if kv) if query else []
    suffix = "".join(f".{key}-{value}" for key, value in params)
    return f"api{path}{suffix}.json"


def request_set(meta: dict) -> list[str]:
    """Every request app.js can make.

    Pairs, windows and models come from /meta, which derives them from the data,
    never from config; the range table is the market layer's own. The FX and News
    pages are pinned to the default window and model, the Attribution page can ask
    for any combination, and the price charts can ask for any range of any pair.
    """
    pairs = list(meta["pairs"])
    windows = list(meta["windows"])
    models = list(meta["models"])
    default_window = meta.get("default_window") or windows[0]
    default_model = meta.get("default_model") or models[0]
    canonical = f"?window={default_window}&model={default_model}"
    requests = [
        "/meta",
        "/status",
        "/market/ticker",
        "/narrative/status",
        "/briefing/operations",
        "/research/timing",
        "/news",
        "/overview" + canonical,
        "/narrative/daily" + canonical,
    ]
    requests += [f"/attribution/weekly?window={w}&model={m}" for w in windows for m in models]
    requests += [f"/attribution/weekly?window={w}&model={m}&days={d}"
                 for w in windows for m in models for d in (1, 21)]
    requests += [f"/pairs/{p}/series?window={w}&model={m}&observations=252"
                 for p in pairs for w in windows for m in models]
    requests += [f"/pairs/{p}/news" for p in pairs]
    requests += [f"/research/comparison?window={w}" for w in windows]
    requests += [f"/pca?window={w}" for w in windows]
    requests += [f"/market/series/{p}?range={r}" for p in pairs for r in MARKET_RANGES]
    return requests


def _tz_offset(moment: datetime) -> str:
    """'-0500' -> '-05:00'. The page reads naive pipeline timestamps in this offset."""
    text = moment.strftime("%z")
    return f"{text[:3]}:{text[3:]}" if text else "+00:00"


def _source_commit() -> str | None:
    try:
        done = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=REPO_ROOT,
                              capture_output=True, text=True, timeout=10)
        return done.stdout.strip() or None
    except Exception:
        return None


def validate_target(out: Path, *, app=None, output_dir=None, cache_dir=None) -> Path:
    """Refuse roots and any overlap with source code or pipeline inputs."""
    out = Path(out)
    if out.is_symlink() or getattr(out, "is_junction", lambda: False)():
        raise ValueError("build target must not be a link or junction")
    target = out.resolve()
    repo = REPO_ROOT.resolve()
    if target == Path(target.anchor) or target == Path.home().resolve() or repo.is_relative_to(target):
        raise ValueError("build target is a protected root")
    store = getattr(getattr(app, "state", None), "store", None)
    protected = [repo / name for name in ("src", "tests", "ops", "docs", ".git", "data", "outputs")]
    protected += [Path(output_dir or getattr(store, "output_dir", None) or OUTPUT_DIR),
                  Path(cache_dir or getattr(store, "cache_dir", None) or CACHE_DIR)]
    for path in protected:
        resolved = path.resolve()
        if target.is_relative_to(resolved) or resolved.is_relative_to(target):
            raise ValueError("build target overlaps source code or pipeline inputs")
    return target


def remove_build_tree(target: Path) -> None:
    """Remove a validated generated tree, including Windows read-only Git packs."""
    target = target.resolve()
    def on_error(function, name, error_info):
        error = error_info[1]
        path = Path(name)
        if (not isinstance(error, PermissionError) or not path.resolve().is_relative_to(target)
                or function not in (os.unlink, os.remove, os.rmdir)):
            raise error
        # Git pack files are read-only on Windows. Change only the failed entry
        # inside the validated build tree, then retry that same operation once.
        path.chmod(path.stat().st_mode | stat.S_IWRITE)
        function(name)
    shutil.rmtree(target, onerror=on_error)


def build(out: Path, *, app=None, output_dir=None, cache_dir=None,
          now: datetime | None = None) -> dict:
    """Render one snapshot and replace `out` after the complete export succeeds.

    Returns the manifest that is also written as build.json. Failed rendering
    leaves the previous site available.
    """
    out = validate_target(out, app=app, output_dir=output_dir, cache_dir=cache_dir)
    app = app or create_app(output_dir, cache_dir=cache_dir)
    if out.exists() and not out.is_dir():
        raise ValueError("build target must be a directory")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f".{out.name}.build-", dir=out.parent) as folder:
        staged = Path(folder)
        with app.state.store.pin():
            manifest = _render(staged, app=app, now=now)
        _install_build(staged, out)
    return manifest


def _install_build(staged: Path, out: Path) -> None:
    """Windows cannot replace a nonempty directory; keep a rollback copy."""
    backup = out.with_name(f".{out.name}.previous-{uuid.uuid4().hex}")
    had_previous = out.exists()
    if had_previous:
        out.rename(backup)
    try:
        staged.rename(out)
    except BaseException:
        if had_previous:
            backup.rename(out)
        raise
    if had_previous:
        try:
            remove_build_tree(backup)
        except OSError as exc:
            # Installation succeeded. A locked old file should not report the
            # complete new export as failed; keep its backup for later cleanup.
            log.warning("previous build retained at %s: %s", backup, exc)


def _render(out: Path, *, app, now: datetime | None = None) -> dict:
    """Write the export into a private staging directory."""

    # static assets as they are. build.json is never taken from the source tree:
    # its presence is what tells app.js it is running from a build
    for src in STATIC_DIR.rglob("*"):
        if src.is_dir() or src.name == "build.json":
            continue
        dst = out / src.relative_to(STATIC_DIR)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
    (out / ".nojekyll").write_bytes(b"")

    client = TestClient(app)
    meta_response = client.get(API_PREFIX + "/meta")
    meta_response.raise_for_status()
    meta = meta_response.json()

    files: list[str] = []
    requests: dict[str, str] = {}
    briefing = None
    media_files = []
    for request in request_set(meta):
        response = meta_response if request == "/meta" else client.get(API_PREFIX + request)
        response.raise_for_status()
        rel = file_for(request)
        target = out / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(response.content)
        files.append(rel)
        requests[request] = rel
        if request == "/news":
            payload = response.json()
            current = payload.get("briefing") or {}
            archive = payload.get("briefing_archive") or {}
            editions = [current] + archive.get("history", []) + archive.get("catchup_history", [])
            from ..narrative import audio_briefing, audio_script
            for edition in editions:
                # Retain verified older voice versions for the editions in this
                # export, even when the page now selects the neural recording.
                attachments = [item for version in audio_script.VERSIONS for item in
                    audio_briefing.inspect(app.state.store.output_dir, edition, version=version)["languages"].values()]
                for item in attachments:
                    if item.get("state") != "ready" or item["url"] in media_files:
                        continue
                    # Fetch the same verified allowlisted endpoint as the browser.
                    # No copying of arbitrary manifest paths or the outputs tree.
                    rel_media = item["url"]
                    media = client.get("/" + rel_media)
                    media.raise_for_status()
                    import hashlib
                    if hashlib.sha256(media.content).hexdigest() != item["audio_sha256"]:
                        raise ValueError("audio_changed_during_build")
                    target_media = out / rel_media
                    if not target_media.resolve().is_relative_to(out):
                        raise ValueError("audio_path_outside_build")
                    target_media.parent.mkdir(parents=True, exist_ok=True)
                    target_media.write_bytes(media.content)
                    media_files.append(rel_media)
            if current.get("mode") in {"edition", "catchup"} and current.get("edition_hash"):
                briefing = {"date": current["date"], "edition_hash": current["edition_hash"]}
                if current["mode"] == "catchup":
                    briefing["mode"] = "catchup"

    # An explicit zoned clock must not be rewritten to the runner's timezone.
    moment = now if now is not None and now.utcoffset() is not None else (now or datetime.now()).astimezone()
    manifest = {
        "built_at": moment.isoformat(timespec="seconds"),
        "tz_offset": _tz_offset(moment),
        "data_version": meta.get("data_version"),
        "model_revision": meta.get("model_revision"),
        "as_of": (meta.get("date_range") or {}).get("last"),
        "source_commit": _source_commit(),
        "files": sorted(files),
        "requests": requests,
        "briefing": briefing,
        "media_files": sorted(media_files),
    }
    (out / "build.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Render the dashboard as a static site.")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="target directory, replaced after a complete build")
    parser.add_argument("--output-dir", default=None,
                        help="pipeline outputs/ to read (default: the repository's)")
    parser.add_argument("--cache-dir", default=None,
                        help="data/cache/ for price levels (default: the repository's)")
    args = parser.parse_args(argv)

    manifest = build(Path(args.out), output_dir=args.output_dir, cache_dir=args.cache_dir)
    total = sum((Path(args.out) / f).stat().st_size for f in manifest["files"])
    print(f"site      {display_path(args.out)}")
    print(f"built_at  {manifest['built_at']}   as_of {manifest['as_of']}   "
          f"data_version {manifest['data_version']}")
    print(f"api files {len(manifest['files'])}   {total / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
