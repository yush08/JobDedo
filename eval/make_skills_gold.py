"""Build eval/skills_gold.jsonl from job descriptions the pipeline has stored.

Samples real (non-sample) jobs from the local JSON store and writes one JSON
object per line with the description and an EMPTY ``gold_skills`` list for a
human to fill in by hand. It never invents labels.

Usage (from the repo root):

    python eval/make_skills_gold.py                 # 50 from .data/jobdedo.local.json
    python eval/make_skills_gold.py --count 80
    python eval/make_skills_gold.py --store path/to/store.json

Re-running preserves any labels already added: a job already present in
skills_gold.jsonl keeps its existing ``gold_skills`` (only new jobs are added).
"""

from __future__ import annotations

import argparse
import json
import random
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_STORE = REPO_ROOT / ".data" / "jobdedo.local.json"
GOLD_PATH = Path(__file__).resolve().parent / "skills_gold.jsonl"
SEED = 42


def load_jobs(store_path: Path) -> list[dict]:
    if not store_path.exists():
        raise SystemExit(
            f"Store not found: {store_path}\n"
            "Run a discovery run first, or pass --store with a stored dataset."
        )
    data = json.loads(store_path.read_text(encoding="utf-8"))
    jobs = data.get("jobs", []) if isinstance(data, dict) else []
    real = [
        j
        for j in jobs
        if isinstance(j, dict)
        and not j.get("is_sample")
        and (j.get("description") or "").strip()
    ]
    return real


def load_existing() -> dict[str, dict]:
    if not GOLD_PATH.exists():
        return {}
    out: dict[str, dict] = {}
    for line in GOLD_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        row = json.loads(line)
        out[str(row.get("job_id"))] = row
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=50, help="target number of JDs")
    parser.add_argument("--store", type=Path, default=DEFAULT_STORE)
    args = parser.parse_args()

    jobs = load_jobs(args.store)
    existing = load_existing()

    # Deterministic sample for reproducibility; stable order by job id.
    rng = random.Random(SEED)
    sampled = jobs if len(jobs) <= args.count else rng.sample(jobs, args.count)

    rows: dict[str, dict] = dict(existing)
    added = 0
    for job in sampled:
        job_id = str(job.get("id"))
        if job_id in rows:
            continue  # keep any hand labels already there
        rows[job_id] = {
            "job_id": job_id,
            "title": job.get("title", ""),
            "company": (job.get("company") or {}).get("name", "")
            if isinstance(job.get("company"), dict)
            else job.get("company", ""),
            "source": job.get("source_job_id", "") or job.get("dedupe_key", ""),
            "description": job.get("description", ""),
            # EMPTY — fill these in by hand (canonical skill names).
            "gold_skills": [],
        }
        added += 1

    ordered = sorted(rows.values(), key=lambda r: str(r.get("job_id")))
    with GOLD_PATH.open("w", encoding="utf-8") as fh:
        for row in ordered:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    labelled = sum(1 for r in ordered if r.get("gold_skills"))
    print(f"Wrote {len(ordered)} rows to {GOLD_PATH} (+{added} new).")
    print(f"{labelled} rows have gold labels; {len(ordered) - labelled} still need labelling.")


if __name__ == "__main__":
    main()
