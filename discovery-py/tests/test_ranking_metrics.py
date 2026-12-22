"""Hand-computed tests for the ranking metrics (jobdedo_discovery.ml.metrics)."""

from __future__ import annotations

import math

from jobdedo_discovery.ml.metrics import dcg_at_k, ndcg_at_k, precision_at_k


def test_dcg_matches_hand_computation() -> None:
    # rels [3, 2, 0]: 3/log2(2) + 2/log2(3) + 0/log2(4)
    expected = 3 / math.log2(2) + 2 / math.log2(3) + 0 / math.log2(4)
    assert dcg_at_k([3, 2, 0], 3) == expected
    # k truncates: only the first item counts.
    assert dcg_at_k([3, 2, 0], 1) == 3 / math.log2(2)


def test_ndcg_perfect_ranking_is_one() -> None:
    # Already in ideal (descending) order -> NDCG == 1.
    assert ndcg_at_k([3, 2, 1, 0], 4) == 1.0


def test_ndcg_worst_then_best_is_less_than_one() -> None:
    ranked = [0, 1, 2, 3]  # reverse of ideal
    value = ndcg_at_k(ranked, 4)
    assert 0.0 < value < 1.0
    # Hand check: DCG = 0 + 1/log2(3) + 2/log2(4) + 3/log2(5)
    dcg = 0 + 1 / math.log2(3) + 2 / math.log2(4) + 3 / math.log2(5)
    idcg = 3 / math.log2(2) + 2 / math.log2(3) + 1 / math.log2(4) + 0 / math.log2(5)
    assert math.isclose(value, dcg / idcg, rel_tol=1e-12)


def test_ndcg_all_zero_is_zero() -> None:
    assert ndcg_at_k([0, 0, 0], 5) == 0.0


def test_precision_at_k_counts_relevant_over_k() -> None:
    # labels >= 2 are relevant. Top-5 of [3,2,1,2,0,3] -> relevant: 3,2,2 = 3/5.
    assert precision_at_k([3, 2, 1, 2, 0, 3], 5) == 3 / 5


def test_precision_denominator_is_k_even_when_list_short() -> None:
    # Only 2 items, both relevant, but Precision@5 divides by 5.
    assert precision_at_k([3, 2], 5) == 2 / 5


def test_precision_threshold_is_two() -> None:
    # Label 1 is NOT relevant; label 2 is.
    assert precision_at_k([1, 1, 1], 3) == 0.0
    assert precision_at_k([2, 2, 2], 3) == 1.0
