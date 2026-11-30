/**
 * P0 — honest work model: `unknown` instead of a guessed `onsite`.
 *
 * A source that publishes nothing about where the work happens now stores
 * the honesty sentinel `unknown` (the same rule employment_type and
 * experience_level already follow). On a fresh database the init migration
 * already declares the widened list and the `unknown` default; the statements
 * below make an existing database converge.
 *
 * Idempotent: `drop constraint if exists`, `alter column ... set default`.
 * Existing rows are NOT rewritten — stored values keep their history and are
 * only corrected through the normal, non-destructive discovery merge.
 */

alter table jobs drop constraint if exists jobs_work_model_check;
alter table jobs add constraint jobs_work_model_check
  check (work_model in ('remote','hybrid','onsite','unknown'));

alter table jobs alter column work_model set default 'unknown';
