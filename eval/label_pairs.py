"""Interactive labelling CLI for (profile, job) matching pairs.

Samples jobs the pipeline has stored, shows a short summary, and asks YOU for a
relevance label 0-3. Appends to eval/labels.csv and resumes where you left off.

Relevance scale (graded):
    0 = irrelevant
    1 = weakly related
    2 = relevant (counts as relevant for Precision@k)
    3 = strong match

Commands at the prompt: 0/1/2/3 to label, [s]kip, [q]uit & save.

Usage (from the repo root):
    python eval/label_pairs.py
    python eval/label_pairs.py --count 60 --store path/to/store.json

This script NEVER generates labels itself — every label is yours.
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_STORE = REPO_ROOT / ".data" / "jobdedo.local.json"
LABELS_PATH = Path(__file__).resolve().parent / "labels.csv"
FIELDNAMES = ["job_id", "label", "title", "company"]
SEED = 7


def load_store(store_path: Path) -> dict:
    if not store_path.exists():
        raise SystemExit(
            f"Store not found: {store_path}\n"
            "Run a discovery run first, or pass --store with a stored dataset."
        )
    return json.loads(store_path.read_text(encoding="utf-8"))


def company_name(job: dict) -> str:
    comp = job.get("company")
    if isinstance(comp, dict):
        return str(comp.get("name") or "")
    return str(comp or "")


def load_existing_ids() -> set[str]:
    if not LABELS_PATH.exists():
        return set()
    ids: set[str] = set()
    with LABELS_PATH.open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            if row.get("job_id"):
                ids.add(str(row["job_id"]))
    return ids


def append_label(row: dict) -> None:
    exists = LABELS_PATH.exists()
    with LABELS_PATH.open("a", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=FIELDNAMES)
        if not exists:
            writer.writeheader()
        writer.writerow(row)


def summarise(job: dict) -> str:
    title = str(job.get("title") or "")
    comp = company_name(job)
    loc = str(job.get("location_text") or "")
    skills = ", ".join(str(s) for s in (job.get("skills") or [])[:10])
    desc = " ".join(str(job.get("description") or "").split())[:400]
    return (
        f"\n{'=' * 72}\n"
        f"{title}  —  {comp}\n"
        f"Location: {loc}\n"
        f"Skills:   {skills}\n"
        f"{'-' * 72}\n"
        f"{desc}...\n"
        f"{'=' * 72}"
    )


def profile_summary(data: dict) -> str:
    profile = data.get("profile") or {}
    personal = profile.get("personal") or {}
    skills = ", ".join(str(s.get("name")) for s in (data.get("skills") or []) if s.get("name"))
    headline = personal.get("headline") or personal.get("full_name") or "(profile)"
    return f"Profile: {headline}\nYour skills: {skills or '(none set)'}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=50, help="jobs to offer for labelling")
    parser.add_argument("--store", type=Path, default=DEFAULT_STORE)
    args = parser.parse_args()

    data = load_store(args.store)
    jobs = [
        j
        for j in data.get("jobs", [])
        if isinstance(j, dict) and not j.get("is_sample") and (j.get("description") or "").strip()
    ]
    if not jobs:
        raise SystemExit("No stored (non-sample) jobs with descriptions to label.")

    rng = random.Random(SEED)
    rng.shuffle(jobs)
    jobs = jobs[: args.count]

    done = load_existing_ids()
    remaining = [j for j in jobs if str(j.get("id")) not in done]

    print(profile_summary(data))
    print(f"\n{len(done)} already labelled; {len(remaining)} to go (of {len(jobs)} sampled).")
    print("Enter 0-3 to label, [s]kip, [q]uit & save. Labels append to eval/labels.csv.")

    for idx, job in enumerate(remaining, start=1):
        print(summarise(job))
        print(f"[{idx}/{len(remaining)}]")
        while True:
            try:
                choice = input("Relevance 0-3 (s=skip, q=quit): ").strip().lower()
            except EOFError:
                print("\nNo input stream — exiting without inventing labels.")
                return
            if choice == "q":
                print("Saved. Re-run to continue where you stopped.")
                return
            if choice == "s":
                break
            if choice in {"0", "1", "2", "3"}:
                append_label(
                    {
                        "job_id": str(job.get("id")),
                        "label": choice,
                        "title": str(job.get("title") or ""),
                        "company": company_name(job),
                    }
                )
                break
            print("  Please enter 0, 1, 2, 3, s or q.")

    print("\nAll sampled jobs have been offered. Thank you!")


if __name__ == "__main__":
    # Guard: refuse to run non-interactively (no stdin) so no labels are faked.
    if not sys.stdin or not sys.stdin.isatty():
        print(
            "label_pairs.py is interactive and needs a terminal. "
            "Run it directly in a shell; it will not generate labels on its own."
        )
    main()
