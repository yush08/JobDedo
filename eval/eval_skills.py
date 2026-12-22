"""Evaluate the skill extractor against hand-labelled gold data.

Reads eval/skills_gold.jsonl (see eval/make_skills_gold.py), runs the spaCy
skill extractor on each JD whose ``gold_skills`` have been filled in, and reports
precision, recall and F1 (both micro-averaged over all skill decisions and
macro-averaged per job).

Usage (from the repo root):

    python eval/eval_skills.py
    python eval/eval_skills.py --show-errors     # list FP/FN per job

Nothing is reported until gold labels exist; this script never invents labels.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
GOLD_PATH = Path(__file__).resolve().parent / "skills_gold.jsonl"

# Make the discovery package importable without installing it.
sys.path.insert(0, str(REPO_ROOT / "discovery-py"))

from jobdedo_discovery.nlp.skills import (  # noqa: E402
    available,
    canonicalize_skills,
    extract_skills_nlp,
)


def _norm_set(skills: list[str]) -> set[str]:
    """Canonicalise + lower-case a skill list into a comparison set."""
    canon = canonicalize_skills(skills) or skills
    return {s.strip().lower() for s in canon if s.strip()}


def load_rows() -> list[dict]:
    if not GOLD_PATH.exists():
        raise SystemExit(f"Gold file not found: {GOLD_PATH}. Run eval/make_skills_gold.py first.")
    rows = []
    for line in GOLD_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            rows.append(json.loads(line))
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--show-errors", action="store_true", help="print FP/FN per job")
    args = parser.parse_args()

    if not available():
        raise SystemExit(
            "The spaCy skill extractor is unavailable. Install the NLP extra:\n"
            "    pip install -e './discovery-py[nlp]'"
        )

    rows = load_rows()
    labelled = [r for r in rows if r.get("gold_skills")]

    print(f"Gold file: {GOLD_PATH}")
    print(f"Total JDs: {len(rows)} | labelled: {len(labelled)} | unlabelled: {len(rows) - len(labelled)}")
    if not labelled:
        print(
            "\nNo gold labels yet - nothing to score.\n"
            "Fill in the `gold_skills` arrays in eval/skills_gold.jsonl (canonical\n"
            "skill names, one JSON array per JD), then re-run this script.\n"
            "TODO(metrics): precision / recall / F1 pending hand labels."
        )
        return

    tp_total = fp_total = fn_total = 0
    macro_p = macro_r = macro_f1 = 0.0

    for row in labelled:
        text = f"{row.get('title', '')}\n{row.get('description', '')}"
        predicted = _norm_set(extract_skills_nlp(text) or [])
        gold = _norm_set(row["gold_skills"])

        tp = len(predicted & gold)
        fp = len(predicted - gold)
        fn = len(gold - predicted)
        tp_total += tp
        fp_total += fp
        fn_total += fn

        p = tp / (tp + fp) if (tp + fp) else 0.0
        r = tp / (tp + fn) if (tp + fn) else 0.0
        f1 = 2 * p * r / (p + r) if (p + r) else 0.0
        macro_p += p
        macro_r += r
        macro_f1 += f1

        if args.show_errors and (fp or fn):
            print(f"\n[{row.get('job_id')}] {row.get('title', '')[:60]}")
            if fp:
                print(f"  FP (predicted, not gold): {sorted(predicted - gold)}")
            if fn:
                print(f"  FN (gold, not predicted): {sorted(gold - predicted)}")

    n = len(labelled)
    micro_p = tp_total / (tp_total + fp_total) if (tp_total + fp_total) else 0.0
    micro_r = tp_total / (tp_total + fn_total) if (tp_total + fn_total) else 0.0
    micro_f1 = 2 * micro_p * micro_r / (micro_p + micro_r) if (micro_p + micro_r) else 0.0

    print("\n=== Skill extraction metrics ===")
    print(f"Labelled JDs : {n}")
    print(f"TP / FP / FN : {tp_total} / {fp_total} / {fn_total}")
    print(f"Micro  P / R / F1 : {micro_p:.3f} / {micro_r:.3f} / {micro_f1:.3f}")
    print(f"Macro  P / R / F1 : {macro_p / n:.3f} / {macro_r / n:.3f} / {macro_f1 / n:.3f}")


if __name__ == "__main__":
    main()
