"""Optional NLP helpers for the discovery engine.

Currently exposes a spaCy ``PhraseMatcher``-based skill extractor
(:mod:`jobdedo_discovery.nlp.skills`). Everything here is optional: if spaCy or
PyYAML is not installed (the ``[nlp]`` extra), the public helpers return a
sentinel so callers fall back to the deterministic regex extractor in
:mod:`jobdedo_discovery.normalize`.
"""
