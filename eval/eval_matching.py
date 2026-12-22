"""Evaluate rule-only, semantic-only and hybrid matching against hand labels.

Inputs (from the repo root):
  * eval/labels.csv            - job_id,label (0-3), from eval/label_pairs.py
  * .data/jobdedo.local.json   - stored jobs, the profile, and rule match scores

For each method it ranks the labelled jobs and reports NDCG@5, NDCG@10 and
Precision@5 (label >= 2 counts as relevant). Hybrid sweeps the weight w from 0.0
to 1.0 in 0.1 steps:  hybrid = w * rule_score + (1 - w) * semantic_score.

Writes a table to eval/results.md and a chart to eval/ndcg_by_weight.png.

Requires the ML extra for semantic/hybrid:  pip install -e './discovery-py[ml]'
Rule scores come from match rows the app has already persisted; run matching in
the app (or against your filled-in profile) so those rows exist.

Nothing is invented: if labels or scores are missing, the affected rows are
reported and excluded, and a TODO is written rather than a fabricated number.
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
STORE_PATH = REPO_ROOT / ".data" / "jobdedo.local.json"
LABELS_PATH = Path(__file__).resolve().parent / "labels.csv"
RESULTS_PATH = Path(__file__).resolve().parent / "results.md"
CHART_PATH = Path(__file__).resolve().parent / "ndcg_by_weight.png"

sys.path.insert(0, str(REPO_ROOT / "discovery-py"))

from jobdedo_discovery.ml import embed  # noqa: E402
from jobdedo_discovery.ml.metrics import ndcg_at_k, precision_at_k  # noqa: E402

WEIGHTS = [round(i / 10, 1) for i in range(0, 11)]  # 0.0 .. 1.0


def load_labels() -> dict[str, int]:
    if not LABELS_PATH.exists():
        return {}
    out: dict[str, int] = {}
    with LABELS_PATH.open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            jid = str(row.get("job_id") or "").strip()
            lab = str(row.get("label") or "").strip()
            if jid and lab.isdigit():
                out[jid] = int(lab)
    return out


def load_store() -> dict:
    if not STORE_PATH.exists():
        raise SystemExit(f"Store not found: {STORE_PATH}")
    return json.loads(STORE_PATH.read_text(encoding="utf-8"))


def rank_relevances(scored: list[tuple[str, float]], labels: dict[str, int]) -> list[float]:
    """Gold labels in the order induced by sorting items by score (desc)."""
    ordered = sorted(scored, key=lambda kv: kv[1], reverse=True)
    return [float(labels[jid]) for jid, _ in ordered]


def metrics_for(scored: list[tuple[str, float]], labels: dict[str, int]) -> dict[str, float]:
    rels = rank_relevances(scored, labels)
    return {
        "ndcg5": ndcg_at_k(rels, 5),
        "ndcg10": ndcg_at_k(rels, 10),
        "p5": precision_at_k(rels, 5),
    }


def write_todo(reason: str) -> None:
    RESULTS_PATH.write_text(
        "# Matching evaluation\n\n"
        f"> **TODO(metrics):** {reason}\n\n"
        "Run `python eval/label_pairs.py` to label pairs, then re-run "
        "`python eval/eval_matching.py`.\n",
        encoding="utf-8",
    )
    print(f"TODO: {reason}")


def main() -> None:
    labels = load_labels()
    if not labels:
        write_todo("no labels yet in eval/labels.csv")
        return

    store = load_store()
    jobs_by_id = {str(j.get("id")): j for j in store.get("jobs", []) if isinstance(j, dict)}
    rule_by_id = {
        str(m.get("job_id")): float(m.get("score"))
        for m in store.get("matches", [])
        if isinstance(m, dict) and m.get("score") is not None
    }
    profile = {
        "skills": store.get("skills", []),
        "projects": store.get("projects", []),
        "experiences": store.get("experiences", []),
    }

    if not embed.available():
        write_todo(
            "the [ml] extra (sentence-transformers) is not installed, so semantic "
            "and hybrid scores cannot be computed. Install with "
            "`pip install -e './discovery-py[ml]'`."
        )
        return

    profile_text = embed.profile_embedding_text(profile)

    rule: dict[str, float] = {}
    semantic: dict[str, float] = {}
    missing_job = missing_rule = 0
    for jid in labels:
        job = jobs_by_id.get(jid)
        if job is None:
            missing_job += 1
            continue
        if jid not in rule_by_id:
            missing_rule += 1
            continue
        sem = embed.semantic_score(embed.job_embedding_text(job), profile_text)
        if sem is None:
            continue
        rule[jid] = rule_by_id[jid]
        semantic[jid] = sem

    usable = sorted(rule.keys() & semantic.keys())
    if len(usable) < 3:
        write_todo(
            f"only {len(usable)} labelled jobs have both a rule score and a job "
            f"record (missing job rows: {missing_job}, missing rule scores: "
            f"{missing_rule}). Label more pairs and ensure match rows exist."
        )
        return

    rule_pairs = [(jid, rule[jid]) for jid in usable]
    sem_pairs = [(jid, semantic[jid]) for jid in usable]

    rows: list[tuple[str, dict[str, float]]] = [
        ("rule-only", metrics_for(rule_pairs, labels)),
        ("semantic-only", metrics_for(sem_pairs, labels)),
    ]
    for w in WEIGHTS:
        hybrid = [(jid, w * rule[jid] + (1 - w) * semantic[jid]) for jid in usable]
        rows.append((f"hybrid w={w:.1f}", metrics_for(hybrid, labels)))

    best = max(
        (r for r in rows if r[0].startswith("hybrid")),
        key=lambda r: r[1]["ndcg10"],
    )

    # ---- results.md ----
    lines = [
        "# Matching evaluation",
        "",
        f"Labelled jobs scored: **{len(usable)}** "
        f"(relevant = label >= 2). Generated by `eval/eval_matching.py`.",
        "",
        "| Method | NDCG@5 | NDCG@10 | Precision@5 |",
        "|---|---|---|---|",
    ]
    for name, m in rows:
        lines.append(f"| {name} | {m['ndcg5']:.3f} | {m['ndcg10']:.3f} | {m['p5']:.3f} |")
    lines += [
        "",
        f"**Best hybrid weight by NDCG@10:** `{best[0]}` "
        f"(NDCG@10 = {best[1]['ndcg10']:.3f}).",
        "",
        "`hybrid = w * rule_score + (1 - w) * semantic_score` (both on 0-100).",
        "",
    ]
    RESULTS_PATH.write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    print(f"\nWrote {RESULTS_PATH}")

    _write_chart(rows)


def _write_chart(rows: list[tuple[str, dict[str, float]]]) -> None:
    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("matplotlib not installed; skipping chart (pip install matplotlib).")
        return

    hybrid = [(float(name.split("=")[1]), m["ndcg10"]) for name, m in rows if name.startswith("hybrid")]
    rule = next(m["ndcg10"] for name, m in rows if name == "rule-only")
    sem = next(m["ndcg10"] for name, m in rows if name == "semantic-only")
    xs = [w for w, _ in hybrid]
    ys = [v for _, v in hybrid]

    fig, ax = plt.subplots(figsize=(7, 4.5))
    ax.plot(xs, ys, marker="o", label="hybrid NDCG@10")
    ax.axhline(rule, linestyle="--", color="tab:green", label=f"rule-only ({rule:.3f})")
    ax.axhline(sem, linestyle=":", color="tab:orange", label=f"semantic-only ({sem:.3f})")
    ax.set_xlabel("weight w on rule score")
    ax.set_ylabel("NDCG@10")
    ax.set_title("Hybrid matching: NDCG@10 vs rule/semantic weight")
    ax.set_xticks(xs)
    ax.legend()
    fig.tight_layout()
    fig.savefig(CHART_PATH, dpi=120)
    print(f"Wrote {CHART_PATH}")


if __name__ == "__main__":
    main()
