"""Embedding-based semantic matching (optional ``[ml]`` extra).

Embeds job text and a candidate profile with a small CPU sentence-transformer
(``all-MiniLM-L6-v2``) and scores their similarity as cosine mapped to 0-100.
Embeddings are cached on disk by content hash so repeated runs (and the
evaluation harness) are fast and deterministic.

Optional: if ``sentence-transformers`` is not installed, :func:`available`
returns ``False`` and callers fall back to the deterministic rule score. The
rule-based 7-factor score (``src/features/matching/score.ts``) remains the
source of truth; the semantic score is an additional signal.
"""

from __future__ import annotations

import functools
import hashlib
import json
import math
from pathlib import Path
from typing import Any

__all__ = [
    "MODEL_NAME",
    "available",
    "clear_memory_cache",
    "cosine",
    "embed",
    "job_embedding_text",
    "profile_embedding_text",
    "semantic_score",
    "semantic_score_for",
]

MODEL_NAME = "all-MiniLM-L6-v2"

# Truncate very long text before embedding (MiniLM caps at 256 word-pieces; a
# few thousand characters is already past that, so this only bounds work).
_MAX_CHARS = 4000

_CACHE_DIR = Path(__file__).resolve().parents[2] / ".cache" / "embeddings"
_CACHE_FILE = _CACHE_DIR / f"{MODEL_NAME}.json"

# In-memory cache mirrors the on-disk cache for the life of the process.
_mem: dict[str, list[float]] = {}
_loaded = False


@functools.lru_cache(maxsize=1)
def _model() -> Any | None:
    try:
        from sentence_transformers import SentenceTransformer
    except ImportError:
        return None
    try:
        return SentenceTransformer(MODEL_NAME)
    except Exception:
        return None


def available() -> bool:
    """True when the sentence-transformer model can be loaded."""
    return _model() is not None


def _content_hash(text: str) -> str:
    return hashlib.sha256(f"{MODEL_NAME}\n{text}".encode("utf-8")).hexdigest()


def _load_disk_cache() -> None:
    global _loaded
    if _loaded:
        return
    _loaded = True
    try:
        if _CACHE_FILE.exists():
            data = json.loads(_CACHE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                _mem.update({k: list(v) for k, v in data.items()})
    except Exception:
        pass


def _save_disk_cache() -> None:
    try:
        _CACHE_DIR.mkdir(parents=True, exist_ok=True)
        _CACHE_FILE.write_text(json.dumps(_mem), encoding="utf-8")
    except Exception:
        pass


def clear_memory_cache() -> None:
    """Drop the in-process cache (does not delete the disk cache)."""
    _mem.clear()
    global _loaded
    _loaded = False


def embed(text: str) -> list[float] | None:
    """Embed ``text``; cached by content hash. ``None`` when ML is unavailable."""
    model = _model()
    if model is None:
        return None
    _load_disk_cache()
    clipped = (text or "")[:_MAX_CHARS]
    key = _content_hash(clipped)
    cached = _mem.get(key)
    if cached is not None:
        return cached
    vector = model.encode([clipped], normalize_embeddings=False)[0]
    values = [float(x) for x in vector]
    _mem[key] = values
    _save_disk_cache()
    return values


def cosine(a: list[float], b: list[float]) -> float:
    """Cosine similarity of two equal-length vectors (0 when either is zero)."""
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def _to_score(cos: float) -> float:
    """Map a cosine similarity to a 0-100 semantic score (clamped)."""
    clamped = max(0.0, min(1.0, cos))
    return round(clamped * 100.0, 1)


def semantic_score(job_text: str, profile_text: str) -> float | None:
    """Semantic fit (0-100) between job text and profile text; None if no ML."""
    job_vec = embed(job_text)
    profile_vec = embed(profile_text)
    if job_vec is None or profile_vec is None:
        return None
    return _to_score(cosine(job_vec, profile_vec))


# --------------------------------------------------------------------------- #
# Text assembly                                                               #
# --------------------------------------------------------------------------- #


def _as_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(v) for v in value if str(v).strip()]
    return []


def job_embedding_text(job: dict[str, Any]) -> str:
    """Build the text embedded for a job: title + requirements + description."""
    parts: list[str] = []
    title = str(job.get("title") or "").strip()
    if title:
        parts.append(title)

    req = job.get("requirements")
    if isinstance(req, dict):
        parts.extend(_as_list(req.get("required_skills")))
        parts.extend(_as_list(req.get("preferred_skills")))
        parts.extend(_as_list(req.get("responsibilities")))
    parts.extend(_as_list(job.get("skills")))

    description = str(job.get("description") or "").strip()
    if description:
        parts.append(description)
    return "\n".join(parts).strip()


def profile_embedding_text(profile: dict[str, Any]) -> str:
    """Build the text embedded for a candidate: skills, projects, experience."""
    parts: list[str] = []

    skills = profile.get("skills")
    if isinstance(skills, list):
        names = [str(s.get("name")) for s in skills if isinstance(s, dict) and s.get("name")]
        parts.extend(names)

    projects = profile.get("projects")
    if isinstance(projects, list):
        for proj in projects:
            if not isinstance(proj, dict):
                continue
            title = str(proj.get("title") or "").strip()
            desc = str(proj.get("description") or "").strip()
            techs = _as_list(proj.get("technologies"))
            parts.append(" ".join([title, desc, " ".join(techs)]).strip())

    experiences = profile.get("experiences")
    if isinstance(experiences, list):
        for exp in experiences:
            if not isinstance(exp, dict):
                continue
            role = str(exp.get("role") or "").strip()
            org = str(exp.get("organization") or "").strip()
            bullets = _as_list(exp.get("responsibilities")) + _as_list(exp.get("achievements"))
            parts.append(" ".join([role, org, " ".join(bullets)]).strip())

    return "\n".join(p for p in parts if p).strip()


def semantic_score_for(job: dict[str, Any], profile: dict[str, Any]) -> float | None:
    """Convenience: semantic fit (0-100) for a job row and profile row."""
    return semantic_score(job_embedding_text(job), profile_embedding_text(profile))
