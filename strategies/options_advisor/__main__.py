from __future__ import annotations
import argparse, contextlib, io, json, logging, re, sys, time
from datetime import datetime, timezone
from pathlib import Path
import yaml
from .data import live_snapshot, load_fixture
from .engine import analyze_snapshot
from .models import InputError, normalized_context
from .report import save, _json

def _data_root(value: str | None) -> Path:
    if value: return Path(value).expanduser()
    from src.core.config import DATA_DIR
    return DATA_DIR

def main(argv=None) -> int:
    started = time.monotonic()
    parser = argparse.ArgumentParser(description="Read-only options structure advisor")
    sub = parser.add_subparsers(dest="command", required=True)

    # analyze subcommand
    p_analyze = sub.add_parser("analyze")
    p_analyze.add_argument("--context")
    p_analyze.add_argument("--fixture")
    p_analyze.add_argument("--data-dir")

    # scan subcommand
    p_scan = sub.add_parser("scan")
    p_scan.add_argument("--config", help="Path to option_config.json")
    p_scan.add_argument("--symbols", help="Comma- or space-separated symbol whitelist")
    p_scan.add_argument("--limit", type=int, help="Maximum number of symbols to scan")
    p_scan.add_argument("--fixture", help="Path to fixture file or directory for offline mode")
    p_scan.add_argument("--offline", action="store_true", help="Explicit offline fixture mode (no network)")
    p_scan.add_argument("--data-dir", help="Data root directory")
    p_scan.add_argument("--account", help="Explicit IB account override")
    p_scan.add_argument("--no-ib", action="store_true", help="Skip IB connection")

    # init-config subcommand
    p_init = sub.add_parser("init-config")
    p_init.add_argument("--config", help="Target option_config.json path")

    args = parser.parse_args(argv)

    if args.command == "init-config":
        try:
            from data.option_config import init_option_config
            path = init_option_config(config_path=args.config)
            print(json.dumps({"ok": True, "path": str(path)}, separators=(",", ":")))
            return 0
        except (FileExistsError, OSError, ValueError) as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, separators=(",", ":")), file=sys.stderr)
            return 1

    if args.command == "scan":
        try:
            from .batch import run_batch_scan
            syms_filter = None
            if args.symbols:
                syms_filter = [s.strip() for s in re.split(r"[,\s]+", args.symbols) if s.strip()]
            offline_mode = args.offline or bool(args.fixture)
            summary_data, json_path, md_path = run_batch_scan(
                config_path=args.config,
                symbols_filter=syms_filter,
                limit=args.limit,
                offline=offline_mode,
                fixture_path=args.fixture,
                data_dir=args.data_dir,
                account_override=args.account,
                no_ib=args.no_ib,
            )
            print(json.dumps({"ok": True, "result": _json(summary_data), "summary_json": str(json_path), "summary_markdown": str(md_path)}, allow_nan=False, separators=(",", ":")))
            return 0
        except (InputError, OSError, ValueError) as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, separators=(",", ":")), file=sys.stderr)
            return 2

    # args.command == "analyze"
    if bool(args.context) == bool(args.fixture):
        parser.error("provide exactly one of --context or --fixture")
    try:
        if args.fixture:
            raw = load_fixture(Path(args.fixture))
        else:
            raw = yaml.safe_load(Path(args.context).read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                raise InputError("context must be a YAML object")
            # The generated timestamp becomes part of the persisted snapshot;
            # replaying that snapshot therefore cannot depend on a new clock.
            raw.setdefault("analysis_at", datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"))
            normalized_context(raw)  # reject invalid manual input before any provider call
            root = _data_root(args.data_dir)
            muted, old_disable = io.StringIO(), logging.root.manager.disable
            try:
                logging.disable(logging.CRITICAL)
                with contextlib.redirect_stdout(muted), contextlib.redirect_stderr(muted):
                    raw = live_snapshot(raw, root)
            except Exception:
                raise InputError("live data is unavailable; check read-only quote configuration") from None
            finally:
                logging.disable(old_disable)
        result = analyze_snapshot(raw)
        result["timings"] = raw.get("timings", [])
        result["warnings"] = list(dict.fromkeys(result.get("warnings", []) + raw.get("data_warnings", [])))
        result["total_elapsed_seconds"] = round(time.monotonic() - started, 6)
        result["timing_scope"] = "CLI input/acquisition/analysis before report serialization"
        root = _data_root(args.data_dir)
        json_path, md_path = save(result, raw, root)
    except (InputError, OSError, ValueError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, separators=(",", ":")), file=sys.stderr)
        return 2
    print(json.dumps({"ok": True, "result": _json(result), "report_json": str(json_path), "report_markdown": str(md_path)}, allow_nan=False, separators=(",", ":")))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
