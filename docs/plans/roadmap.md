# Revision review roadmap · 2026-12-18

**Goal** — Reduce active human review time while preserving detection of unintended meaning changes. Start with an accepted version and a revision. End with a small set of decisions a person can verify against both texts.

## 1. Make incomplete review visible · in progress

The worker now records the length of the common input prefix on each job. Successful retries can reduce that shared extent. A completed job means the reviewers finished. If input was shortened, the status message gives the character boundary. Summaries suppress clean sections and unconditional clean verdicts for shortened or unknown coverage, including legacy and imported results without local evidence. Reopening uses the stored extent even after configuration changes.

New runs split long inputs at paragraph, line or sentence boundaries where possible. Hard splits overlap, and findings map back to document offsets. Each reviewer publishes only after all passages succeed. Retries currently repeat the entire reviewer. Next, persist submitted, failed and inconclusive ranges per reviewer and retry missing ranges. Include deletions on the baseline side. Verify every changed passage is accounted for, with no gaps hidden by overlapping chunks. Test the final section, split sentences, moved text, retry and export/import. Until then, manually inspect omitted text.

## 2. Establish the benchmark · in progress

[Offline benchmark](../../backend/benchmarks/meaning.py) contains 20 synthetic pairs with one decision each. Eight critical and six other material cases require attention. Six controls cover equivalent edits, intentional changes and unchanged text. The labels are provisional. “Skip” means no interruption for the stated intent. Keep these changes inspectable.

From the repository root, run the text-inequality baseline, export unlabeled inputs, or score a candidate.

```sh
cd backend
python -m benchmarks.meaning
python -m benchmarks.meaning --inputs > /tmp/odr-inputs.json
python -m benchmarks.meaning --predictions predictions.json
```

Predictions are a JSON object keyed by all two-digit case IDs, each mapped to a boolean. True means interrupt the reviewer. The baseline flags 19 changes, including five false alarms. Report critical and other misses separately. False alarm share is unnecessary alerts divided by alerts, undefined when there are none. This exercise measures triage only. It makes no provider calls and cannot establish comprehension or human time saved.

Next, collect permissioned representative pairs, have independent reviewers label consequences and resolve disagreements, and reserve unseen cases. Compare manual diff, current single-version review and assisted revision review on matched documents with counterbalanced assignments. Record active minutes, passages reopened, material misses, false alarms and repeated decisions. Check reader interpretations independently of the author's brief.

Provisional pilot targets are at least 70% lower median active time, zero seeded critical misses, at least 95% recall on other material changes, at most 15% false alarms among alerts, under 5% repeated findings on unchanged approved text, and no observed additional material misses versus manual review. Report sample sizes and uncertainty. Require every changed passage accounted for. These are goals, not measured results.

## 3. Compare versions · next

Add an authorized baseline version from the same document and a short revision purpose to the review API. Distinguish moved passages from deletion and insertion. Anchor evidence on both sides. Detect shifts in obligation, negation, scope, exceptions, certainty, quantities, timing, agency and definitions. Trace effects into unchanged references. Run the candidate against the benchmark and inspect every miss before hiding any edits.

## 4. Present human decisions

Offer a confirmable audience, takeaway and protected wording brief. Collect an independent reader interpretation before comparing it with author intent. Show each consequential mismatch with source links and accept, restore, revise or escalate actions. Keep every finding accessible. Save decisions with their context and invalidate them on relevant changes. Test that a second revision avoids repeating unchanged decisions.

## Private beta gates

Continue the [pilot safeguards](reliable-pilot.md) alongside this work. Verify tenant isolation, authorization, queue behavior, backup/restore, authenticated deployment, real-provider results and browser navigation through reopening a second version. Defer additional generic personas, marketplace work and infrastructure expansion until pilot evidence justifies them.
