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

Rule-based vs. embedding-based (semantic) vs. hybrid matching. Requires the ML
extra: `pip install -e './discovery-py[ml]'`.

1. **Label (profile, job) pairs by hand** — interactive and resumable; it never
   generates labels and refuses to run without a terminal:

   ```bash
   python eval/label_pairs.py          # 0-3 relevance, appends eval/labels.csv
   ```

2. **Evaluate** rule-only, semantic-only and hybrid (weight `w` swept 0→1):

   ```bash
   python eval/eval_matching.py        # NDCG@5, NDCG@10, Precision@5
   ```

   Writes `eval/results.md` and `eval/ndcg_by_weight.png`. Until labels exist it
   writes a TODO instead of inventing numbers. Rule scores are read from match
   rows the app has already persisted; semantic scores are computed from the
   stored profile, so fill in your profile before evaluating.

## Trends (Phase 6)

Report trends over India-eligible data/ML internships (sample data excluded):

```bash
python eval/trends.py                     # prints a Markdown report
python eval/trends.py --json              # machine-readable
python eval/trends.py --markdown eval/trends.md
```

The same trend families are shown live on the app's Analytics page (computed in
TypeScript over all non-sample jobs). No extra dependencies.
