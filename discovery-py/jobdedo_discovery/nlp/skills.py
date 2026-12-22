"""spaCy ``PhraseMatcher`` skill extractor driven by a curated vocabulary.

The vocabulary lives in :mod:`skills.yml` next to this module. Each entry has a
``canonical`` name and optional ``aliases``; every alias (and the canonical
form) is normalised back to the one canonical name. Matching is case-insensitive
by default; entries marked ``case_sensitive: true`` (e.g. ``Go``, ``R``, which
collide with common English words) are matched with their exact casing.

Everything here is optional. If spaCy or PyYAML is not installed, or the
vocabulary cannot be loaded, the public helpers return ``None`` so callers fall
back to the deterministic regex extractor in
:func:`jobdedo_discovery.normalize.extract_skills`.
"""

from __future__ import annotations

import functools
from importlib.resources import files

__all__ = [
    "SkillExtractor",
    "available",
    "canonicalize_skills",
    "extract_skills_nlp",
    "get_extractor",
]

# Upper bound on skills returned for one text (source order preserved).
_MAX_SKILLS = 20


class SkillExtractor:
    """Curated-vocabulary skill extractor backed by spaCy PhraseMatchers."""

    def __init__(self, vocab: list[dict]):
        import spacy
        from spacy.matcher import PhraseMatcher

        self._nlp = spacy.blank("en")
        # Two matchers sharing one vocab: case-insensitive (LOWER) for most
        # skills, case-sensitive (ORTH) for ambiguous short tokens.
        self._lower = PhraseMatcher(self._nlp.vocab, attr="LOWER")
        self._exact = PhraseMatcher(self._nlp.vocab, attr="ORTH")
        self._canonical_by_id: dict[int, str] = {}
        self._alias_to_canonical: dict[str, str] = {}

        for entry in vocab:
            canonical = str(entry["canonical"]).strip()
            if not canonical:
                continue
            aliases = [str(a).strip() for a in (entry.get("aliases") or []) if str(a).strip()]
            phrases = [canonical, *aliases]
            for phrase in phrases:
                self._alias_to_canonical[phrase.lower()] = canonical

            match_id = self._nlp.vocab.strings.add(canonical)
            self._canonical_by_id[match_id] = canonical
            patterns = [self._nlp.make_doc(p) for p in phrases]
            matcher = self._exact if entry.get("case_sensitive") else self._lower
            matcher.add(canonical, patterns)

    def extract(self, text: str, limit: int = _MAX_SKILLS) -> list[str]:
        """Canonical skills mentioned in ``text``, in first-occurrence order."""
        if not text or not text.strip():
            return []
        doc = self._nlp.make_doc(text)
        first_start: dict[str, int] = {}
        for matcher in (self._lower, self._exact):
            for match_id, start, _end in matcher(doc):
                canonical = self._canonical_by_id.get(match_id)
                if canonical is None:
                    continue
                prev = first_start.get(canonical)
                if prev is None or start < prev:
                    first_start[canonical] = start
        ordered = sorted(first_start, key=lambda c: first_start[c])
        return ordered[:limit]

    def canonicalize(self, tokens: list[str]) -> list[str]:
        """Map already-extracted tokens to canonical names, de-duplicated.

        Unknown tokens are kept as-is (so nothing is silently dropped).
        """
        out: list[str] = []
        seen: set[str] = set()
        for token in tokens:
            key = token.strip().lower()
            canonical = self._alias_to_canonical.get(key, token)
            dedupe = canonical.lower()
            if dedupe and dedupe not in seen:
                seen.add(dedupe)
                out.append(canonical)
        return out


@functools.lru_cache(maxsize=1)
def _load() -> SkillExtractor | None:
    try:
        import spacy  # noqa: F401
        import yaml
    except ImportError:
        return None
    try:
        raw = files("jobdedo_discovery.nlp").joinpath("skills.yml").read_text(encoding="utf-8")
        data = yaml.safe_load(raw) or {}
        vocab = data.get("skills") or []
        if not vocab:
            return None
        return SkillExtractor(vocab)
    except Exception:
        # Any load/build failure degrades to the regex fallback rather than
        # breaking discovery.
        return None


def get_extractor() -> SkillExtractor | None:
    """The shared extractor instance, or ``None`` when NLP is unavailable."""
    return _load()


def available() -> bool:
    """True when the spaCy extractor could be built."""
    return _load() is not None


def extract_skills_nlp(text: str, limit: int = _MAX_SKILLS) -> list[str] | None:
    """Canonical skills from ``text``, or ``None`` when NLP is unavailable."""
    extractor = _load()
    if extractor is None:
        return None
    return extractor.extract(text, limit)


def canonicalize_skills(tokens: list[str]) -> list[str] | None:
    """Canonicalise tokens, or ``None`` when NLP is unavailable."""
    extractor = _load()
    if extractor is None:
        return None
    return extractor.canonicalize(tokens)
