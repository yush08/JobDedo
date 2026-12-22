# Evaluation harness

Offline evaluation for JobDedo's discovery ML. Metrics are **never invented** —
each number here comes from running a script in this repo against hand labels.

## Skill extraction (Phase 4)

The spaCy skill extractor lives in
`discovery-py/jobdedo_discovery/nlp/skills.py` with the curated vocabulary in
`skills.yml`. Evaluate it against hand-labelled gold data:

1. **Generate the gold file** (50 real stored JDs, labels empty):

   ```bash
   python eval/make_skills_gold.py
   ```

   This writes `eval/skills_gold.jsonl`, one JSON object per JD with an empty
   `gold_skills` array. Re-running keeps any labels you have already added.

2. **Label by hand.** For each line, fill `gold_skills` with the canonical skill
   names that genuinely appear in that JD (e.g. `["Python", "SQL", "PyTorch"]`).
   Use the canonical names from `skills.yml`; aliases you write (e.g. `sklearn`)
   are canonicalised automatically during scoring.

3. **Score:**

   ```bash
   python eval/eval_skills.py            # precision / recall / F1
   python eval/eval_skills.py --show-errors   # list FP/FN per JD
   ```

   Until labels exist the script prints a TODO and scores nothing.

Requires the NLP extra: `pip install -e './discovery-py[nlp]'`.

## Matching (Phase 5)

See `eval/label_pairs.py`, `eval/eval_matching.py` and `eval/results.md`
(embedding-based and hybrid matching). Requires `pip install -e './discovery-py[ml]'`.
