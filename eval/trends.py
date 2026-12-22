"""CLI: print trend analytics from the stored discovery data.

Reads the local JSON store (or any store export with the same shape) and reports
trends over India-eligible data/ML internships, excluding sample data.

Usage (from the repo root):
    python eval/trends.py
    python eval/trends.py --store path/to/store.json --json
    python eval/trends.py --markdown eval/trends.md

Nothing is invented: if no in-scope jobs are stored, it says so.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_STORE = REPO_ROOT / ".data" / "jobdedo.local.json"

sys.path.insert(0, str(REPO_ROOT / "discovery-py"))

from jobdedo_discovery.analytics.trends import TrendReport, compute_trends  # noqa: E402


def _index(rows: object, name_key: str = "name") -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(rows, list):
        for row in rows:
            if isinstance(row, dict) and row.get("id") and row.get(name_key):
                out[str(row["id"])] = str(row[name_key])
    return out


def _render_markdown(report: TrendReport) -> str:
    d = report.to_dict()
    lines = [
        "# Discovery trends",
        "",
        f"_Scope: {d['scope']}._ In-scope postings: **{d['total_jobs']}**.",
        "",
    ]
    if d["total_jobs"] == 0:
        lines.append(
            "> No in-scope jobs stored yet (India-eligible data/ML internships, "
            "excluding sample data). Run discovery to collect data."
        )
        return "\n".join(lines) + "\n"

    def table(title: str, rows: list[dict], a: str, b: str) -> None:
        lines.extend([f"## {title}", "", f"| {a} | {b} |", "|---|---|"])
        lines.extend(f"| {r['label']} | {r['count']} |" for r in rows)
        lines.append("")

    table("Top skills", d["top_skills"], "Skill", "Postings")
    if d["rising_skills"]:
        lines.extend(["## Rising skills (last 30d vs prior 30d)", "",
                      "| Skill | Recent % | Previous % | Delta pts |", "|---|---|---|---|"])
        lines.extend(
            f"| {r['label']} | {r['recent_pct']} | {r['previous_pct']} | +{r['delta']} |"
            for r in d["rising_skills"]
        )
        lines.append("")
    if d["falling_skills"]:
        lines.extend(["## Falling skills (last 30d vs prior 30d)", "",
                      "| Skill | Recent % | Previous % | Delta pts |", "|---|---|---|---|"])
        lines.extend(
            f"| {r['label']} | {r['recent_pct']} | {r['previous_pct']} | {r['delta']} |"
            for r in d["falling_skills"]
        )
        lines.append("")
    table("Postings per company", d["by_company"], "Company", "Postings")
    table("Postings per source", d["by_source"], "Source", "Postings")
    table("Work model", d["work_model_share"], "Model", "Postings")
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=Path, default=DEFAULT_STORE)
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--markdown", type=Path, help="write a Markdown report to this path")
    args = parser.parse_args()

    if not args.store.exists():
        raise SystemExit(f"Store not found: {args.store}")
    data = json.loads(args.store.read_text(encoding="utf-8"))
    report = compute_trends(
        data.get("jobs", []),
        companies=_index(data.get("companies")),
        sources=_index(data.get("sources")),
    )

    if args.markdown:
        args.markdown.write_text(_render_markdown(report), encoding="utf-8")
        print(f"Wrote {args.markdown}")
    if args.json:
        print(json.dumps(report.to_dict(), indent=2, ensure_ascii=False))
    else:
        print(_render_markdown(report))


if __name__ == "__main__":
    main()
