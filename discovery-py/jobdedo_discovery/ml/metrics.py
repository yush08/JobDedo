"""Ranking metrics for matching evaluation: DCG, NDCG@k, Precision@k.

Pure functions (no ML dependency) so they are cheap to unit-test on
hand-computed examples. Relevance labels are integers 0-3; by convention a label
>= 2 counts as "relevant" for Precision@k.
"""

from __future__ import annotations

import math

__all__ = ["dcg_at_k", "ndcg_at_k", "precision_at_k", "RELEVANT_THRESHOLD"]

RELEVANT_THRESHOLD = 2


def dcg_at_k(relevances: list[float], k: int) -> float:
    """Discounted cumulative gain over the first ``k`` ranked items.

    Linear gain: sum of rel_i / log2(i + 2) for i = 0 .. k-1 (rank 1 => /log2(2)).
    """
    total = 0.0
    for i, rel in enumerate(relevances[:k]):
        total += rel / math.log2(i + 2)
    return total


def ndcg_at_k(ranked_relevances: list[float], k: int) -> float:
    """Normalised DCG@k: DCG of the given ranking over the ideal DCG.

    ``ranked_relevances`` are the gold labels in the order the system ranked the
    items. Returns 0.0 when the ideal DCG is 0 (no relevance in range).
    """
    dcg = dcg_at_k(ranked_relevances, k)
    ideal = dcg_at_k(sorted(ranked_relevances, reverse=True), k)
    if ideal == 0.0:
        return 0.0
    return dcg / ideal


def precision_at_k(
    ranked_relevances: list[float],
    k: int,
    threshold: int = RELEVANT_THRESHOLD,
) -> float:
    """Fraction of the top-``k`` ranked items that are relevant (label >= threshold).

    Denominator is ``k`` (standard Precision@k), even when fewer than ``k`` items
    exist — so a short list cannot inflate precision.
    """
    if k <= 0:
        return 0.0
    hits = sum(1 for rel in ranked_relevances[:k] if rel >= threshold)
    return hits / k
