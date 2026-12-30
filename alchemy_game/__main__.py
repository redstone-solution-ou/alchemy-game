"""Test a model behind an API of the OpenAI chat format on the games of the test set, and write a JSON result file.

The file holds the configuration, the counts, the summary of the scored games and the record of each game. A failed
call gives an error record for its game. The exit code is 0 when each game has a score, else 1.
"""
import argparse
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import benchmark
from .benchmark import CallError
from .openai_api import ApiModel


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m alchemy_game", description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", required=True, help="the root of the API, for example http://localhost:8000/v1")
    parser.add_argument("--model", required=True, help="the model id that the API knows")
    parser.add_argument("--api-key-env", default="OPENAI_API_KEY",
                        help="the environment variable with the API key (default: %(default)s)")
    parser.add_argument("--limit", type=int, help="the first N games of the test set (default: the 150 games)")
    parser.add_argument("--workers", type=int, default=1, help="the games that play at the same time (default: 1)")
    parser.add_argument("--output", type=Path, default=Path("alchemy_results.json"),
                        help="the JSON result file (default: %(default)s)")
    return parser


def run_games(items: list[dict], new_session, call_errors: tuple = (CallError,), workers: int = 1) -> list[dict]:
    """Play each game, `workers` games at the same time: the record of each game, or its error after a failed
    call."""
    def run(item: dict) -> dict:
        try:
            return {"id": item["id"], "status": "scored", "result": benchmark.run_item(item, new_session, call_errors)}
        except call_errors as error:
            return {"id": item["id"], "status": "error", "error": str(error)}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(run, items))


def results_of(config: dict, records: list[dict]) -> dict:
    """The content of the result file: the configuration, the counts, the summary and the records."""
    scored = [record["result"] for record in records if record["status"] == "scored"]
    counts = {"games": len(records), "scored": len(scored), "errors": len(records) - len(scored)}
    return {"config": config, "counts": counts, "summary": benchmark.summarize(scored) if scored else None,
            "records": records}


def main(argv=None, new_session=None) -> int:
    """Run the command. A caller can give its own model as `new_session`, for example the agent of the tests."""
    args = build_parser().parse_args(argv)
    new_session = new_session or ApiModel(args.base_url, args.model, os.environ.get(args.api_key_env, ""))
    items = benchmark.load_items()[:args.limit] if args.limit else benchmark.load_items()
    records = run_games(items, new_session, workers=args.workers)
    results = results_of({"base_url": args.base_url, "model": args.model}, records)
    args.output.write_text(json.dumps(results, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"counts": results["counts"], "points": (results["summary"] or {}).get("points")}))
    return 0 if results["counts"]["errors"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
