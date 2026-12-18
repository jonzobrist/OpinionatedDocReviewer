# ODR project review — 2026-11-07

## Decision brief

**Verdict: retain and stabilize the existing product; do not restart it or expand the platform yet.** ODR has a substantial implementation and a passing behavioral test baseline. The immediate constraint is whether users can trust the scope, completion, permissions, and cost of a review—not a lack of personas or interfaces.

Proposed near-term outcome: Jon can review a real Markdown/text document, see a concise and grounded verdict, act on a few important locations, and reopen the same result without rerunning inference. **Direction update (2026-11-07): Jon selected broader product development, superseding the personal-use-first assumption.** This workflow is the technical foundation for a proposed focused private beta, not the entire product validation. Shared use requires the access-control gate below; audience, hosting, and public launch remain undecided.

This is a local project assessment, not a public research review or deployment approval. No application code, service configuration, secrets, Git remotes, or live data were changed. No external issues or messages were created. Implementation work is planned, not claimed complete.

## Evidence boundary

- Reviewed local commit: `eb6ca46f6a0ebd5125ba1fa55cc3a1c08ebc1557` (May 23, 2026). Checkout was clean at entry. Remote freshness was not checked.
- Scope: product/engineering docs, manifests, CI, document permissions, persona prompts, review queue/worker, parsing interfaces, meta-review generation/summary, frontend review state and tests.
- Execution: tracked source exported to a temporary directory; tests ran under Bubblewrap with no network, cleared environment, no host home/config/secrets mounted. Synthetic documents only. Backend dependencies installed from the frozen `uv.lock` into the temporary export; original environment was missing pytest.
- Frontend used existing `node_modules` mounted read-only with Node 24.22.1. This is an installed-dependency baseline, **not a verified fresh Bun-lock install**. Backend used Python 3.14.8.
- No real provider call, Redis worker lifecycle test, browser acceptance test, production health check, vulnerability-feed audit, or user-quality evaluation. These remain separate evidence gates.
- Memory search found no substantive additional ODR history. Historical survey material was treated as context, not current state.

## Implemented versus demonstrated

| Capability | Current evidence | Remaining proof |
|---|---|---|
| Document/version CRUD and anchored comments | API, DB models, git artifact storage; backend tests pass | Real upload → queued worker → reopen/history workflow |
| Configurable persona reviews | Prompt builder honors output requirements, reference notes, examples; parser/worker tests | Review usefulness and distinct perspectives on real documents |
| Meta-first result | Verdict, up to five attention points, clean sections, sources, ranking/dedupe exist | Honest coverage/failure semantics and user acceptance |
| Persona portability | Bundle API, format docs, portability tests | Team workflow and compatibility policy if sharing becomes a goal |
| Authentication/authorization | OIDC/local/header modes and document policy engine | Consistent authorization across meta endpoints; deployed mode unknown |
| Async processing | Redis/RQ queue, persona concurrency, retry code | Timeout/crash/retry/idempotency behavior with a real worker |
| Delivery gates | CI defines backend/frontend tests and build; separate security workflow | Fresh lockfile installation, type-clean build, actual CI status |

The architecture is a Next.js web client → FastAPI → SQLite metadata and git-backed document/review artifacts, with Redis/RQ driving provider calls. Postgres/S3/WebSockets in AGENTS.md are target assumptions, not verified current deployment. The frontend uses polling.

## Verification results

| Check | Observed result | Interpretation |
|---|---|---|
| Backend `python -m pytest` | **142 passed**, 5 warnings, 7.51s | Good regression baseline; warnings concern short JWT keys in test fixtures |
| Frontend `vitest run --retry=0` | **47 passed**, 10 files, 3.36s | One successful run without configured retries; does not disprove the documented race |
| TypeScript `tsc --noEmit` | **2 errors** | `tests/pageControls.test.tsx:926` TS2352; `tests/uploadFlow.test.ts:22` TS2578 |
| Next production build | Failed fetching three Google Fonts in network-disabled sandbox | Offline build is not self-contained; ordinary network-enabled build remains unverified |
| Assessment characterization probes | **2 passed** | Reproduced ACL bypass, repeated read-side inference, and clean-section coverage mismatch; passing probes describe defects, not correct behavior |

Evidence logs and characterization source: [evidence directory](../reviews/2026-11-07-evidence/README.md). No historical test count is used as current proof.

## Findings, ordered by consequence

### F1 — Document authorization is missing on meta-review routes

**Confirmed by API probe. High priority; blocks shared access.** A same-tenant user without document permission received 403 on document GET but 201 on meta-review creation and 200 on both latest/ensure. The latest response contained meta comments. This is a same-tenant document ACL bypass, not evidence of cross-tenant access or an unauthenticated exploit.

Evidence: `backend/app/api/meta_reviews.py:416`, `:453`, `:493` depend on tenant identity but do not enforce document permission; ordinary comments/review-job routes do. Route registration adds no document policy gate.

Next: resolve the owning document and use the existing permission helper; viewer for reads and editor for synthesis/force actions. Include explicit-deny policy, same-tenant unauthorized, cross-tenant, metadata-only, and allowed-user cases. Do not build a second authorization system.

### F2 — “Clean” currently overstates review coverage

**Confirmed helper behavior and static data flow. High priority; blocks trustworthy verdicts.** Upload limit defaults to 500,000 characters, while persona input truncates to 12,000. Clean sections are inferred from absence of overlapping meta comments across the full document. A probe places a heading beyond 12,000 characters: it never reaches the persona prompt but is returned as clean by the helper.

Evidence: `backend/app/core/config.py:85`; `backend/app/reviews/worker.py:400`; `backend/app/api/meta_reviews.py:185–225,342–386`. This probe does not claim a live-model end-to-end reproduction.

Next: record reviewed ranges and reviewer outcomes. Distinguish **no issues raised within reviewed scope**, **not reviewed**, and **review incomplete**. Initially disclose or reject over-limit input rather than claiming whole-document review; chunking is a later option only if needed. No substantive review can certify factual correctness merely by producing no comments.

### F3 — Job completion does not mean reviewers succeeded

**Confirmed source and existing test. High priority.** Provider failures become fallback comments; the job is then marked completed. The existing `test_run_review_job_provider_failure_path_persists_deterministic_fallback_comment` explicitly expects this. Meta synthesis failure is also logged without changing completed persona-job state.

Evidence: `backend/app/reviews/worker.py:215–295`; `backend/tests/test_review_worker.py:917`. Distinguishing stages is reasonable, but the product must expose those distinctions.

Next: persist per-persona outcomes and separate persona-stage, synthesis-stage, and overall review readiness. Exclude operational errors from substantive review input. All-failed and partial reviews must not appear as successful clean reviews; retries must not duplicate successful output.

### F4 — Reading a result can invoke the model again

**Confirmed by API probe. High priority for stable results, latency, and cost.** Two identical full latest-meta GETs caused two verdict-provider invocations with `META_VERDICT_USE_LLM=true`. Metadata-only reads avoid this branch. No claim is made that every frontend polling tick incurs a call.

Evidence: `backend/app/api/meta_reviews.py:342–386,493–533`. The verdict is built during response serialization. The meta input hash covers comments but does not itself version the complete model/prompt configuration (`meta_reviewer.py:116`).

Next: generate and persist the verdict once per explicit synthesis run. Make GETs provider-free. Record provider/model, prompt/config version, coverage, and synthesis status; explicit regeneration creates traceable new results.

### F5 — Queue deadline conflicts with the internal work budget

**Static risk, not runtime-reproduced.** RQ job timeout is 60s. A persona can attempt three 30s calls plus backoff; meta groups then run within the same worker function. Default budgets therefore permit valid work to exceed the outer deadline. Cancellation of a future also does not guarantee cancellation of an already-running provider request.

Evidence: `backend/app/reviews/queue.py:13–20`; `backend/app/reviews/worker.py:350–374,275–285`; sequential meta-group loop in `meta_reviewer.py:863`.

Next: define explicit stage budgets, make queue deadlines compatible, test slow-provider and killed-worker cases, and guarantee idempotent persistence/recovery. Do not merely increase timeouts without controlling retries and total cost.

### F6 — Green behavioral tests do not establish release readiness

**Observed.** Type checking fails in two test files. Frontend config retries tests twice and documents a known review-mode polling race. The main page is 4,116 lines. A tested `useReviewPolling` hook exists, but the page still uses an inline poller; hook tests alone do not prove page integration.

Evidence: `frontend/vitest.config.ts`; `frontend/app/page.tsx:306`; `frontend/src/lib/hooks/useReviewPolling.ts`; verification logs.

Next: fix type errors, verify a fresh frozen dependency install, establish a successful production build, add page-level failure/race regressions, and refactor only the state boundaries needed to fix those cases. Preserve working behavior; no rewrite.

### F7 — Planning documents have drifted from implementation

**Observed.** THEORY still presents persona contract integration as the highest-leverage unfinished work; it is implemented and tested. Persona portability is posed as an open implementation question despite an existing API. BETA_READINESS is dated February 11 and reports 12/9 tests. TODO has unchecked test work already represented by current tests.

Next: use this dated assessment as the baseline, reconcile historical checklists, and distinguish product hypotheses from missing code. Avoid blindly reopening historical issues or creating a new task-management system.

## What remains unknown

- What Jon currently uses, preferred document types, recurring pain points, and which initial audience and recurring review job should anchor the broader product.
- Current deployed URL/version, real provider configuration, latency/cost, operational owner, backup/restore success, and current GitHub issue/PR status.
- Actual review precision, missed critical issues, redundant feedback, usefulness of different personas, and improvement over one strong review prompt.
- Canonical product relationship to VOS and opinionated-obsidian. No consolidation or migration is assumed.

## Recommendation and stop rule

Execute the [roadmap](2026-11-07-roadmap.md) in evidence-gated slices. If ODR does not yield better actionable feedback or less review effort than a single-reviewer baseline on the same documents, simplify the persona/meta workflow before adding features. A passing suite protects implementation behavior; it does not validate the product thesis.
