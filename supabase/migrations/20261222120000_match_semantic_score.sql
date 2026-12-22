-- Add an optional embedding-based semantic-fit score next to the deterministic
-- rule score on job_matches. Computed by the Python ML pipeline
-- (discovery-py/jobdedo_discovery/ml/embed.py); NULL until computed. It augments
-- the rule `score`, which remains the source of truth.

alter table job_matches
  add column if not exists semantic_score numeric(5,2);

comment on column job_matches.semantic_score is
  'Embedding-based semantic fit 0-100 (all-MiniLM-L6-v2 cosine). NULL when not computed. Augments, never replaces, score.';
