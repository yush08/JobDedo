"""Optional machine-learning helpers for the discovery engine.

Currently exposes embedding-based semantic matching
(:mod:`jobdedo_discovery.ml.embed`). Everything here is optional and lives
behind the ``[ml]`` extra (sentence-transformers). When that dependency is not
installed the public helpers report ``available() is False`` and callers fall
back to the deterministic rule-based match score.
"""
