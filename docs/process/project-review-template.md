# Project review and forward-plan template

Use this document structure for the next portfolio project. It is a lightweight planning artifact, not a new service, scheduler, or agent skill. Copy it into that project's existing documentation and keep links to the evidence.

## 1. Decision brief

- Project, purpose, intended user, dated review, local path/canonical repository.
- Proposed outcome in user terms; distinguish confirmed direction from assumptions.
- Verdict: continue / stabilize / simplify / pause / retire, with reasons.
- Exact reviewed revision, dirty-state boundary, remote freshness, deployment status.
- Explicit scope and non-goals. Do not silently turn a review into implementation or publication.

## 2. Current reality

| Capability or claim | Implemented evidence | Execution evidence | Real-use evidence | Unknown |
|---|---|---|---|---|
| Main user journey | File/line/commit | Test/run/artifact | User observation | Missing verification |

Keep these evidence levels separate: **documented intent → implementation → tests → integrated workflow → real use**. A checkbox, recent commit, running process, or successful build does not establish all five.

## 3. Verification ledger

| Check | Exact command/environment | Result/date | Evidence link | Limitation |
|---|---|---|---|---|
| Regression suite | Runtime and dependency provenance | Actual count/status | Log | Mocked boundaries |
| Build/type/lint | Record independently | Passed/failed/not run | Log | Environmental blockers |
| User journey | Disposable fixtures; failure paths too | Observed outcome | Browser/API receipt | What was not exercised |

Inspect existing state before running. Protect live data and credentials; prefer a disposable checkout and execution boundary. Never treat missing local dependencies as proof the product is broken. Never convert a blocked check into a pass.

## 4. Consequential findings

For each: ID, consequence, evidence, confidence, affected scope, next action, and regression/acceptance check. Separate reproduced defects, source-level risks, historical reports, and open hypotheses. Prioritize trust, data access, data integrity, completion, and cost before feature breadth.

Check the meaningful seams: accepted input versus processed input; job finished versus work succeeded; stored output versus re-computation; identity versus resource authorization; component tests versus integrated execution.

## 5. Forward plan

| Local ID | Outcome / concrete next action | Owner | Dependency or blocker | Acceptance evidence | State |
|---|---|---|---|---|---|
| PROJECT-01 | Small reviewable slice | Named owner or unassigned | Specific dependency | Observable pass/fail criterion | Proposed/active/blocked/verified |

- Give a first slice, ordered milestones, stop rules, and explicit not-now list.
- Use existing open-source libraries, product capabilities, plugins, and workflows before designing new systems. Document why custom work is necessary when proposed.
- Inspect the live issue tracker before creating duplicates; local planning IDs are not remote issues.
- Never assign peers implicitly. Separate coordination owner, implementation owner, and accepting user.
- Commit dates only when capacity/dependencies support them; otherwise plan by evidence gates.

## 6. Product-value check

Define representative examples and a simpler baseline. Measure actual user benefit, failure modes, effort, latency, and cost. Set initial acceptance targets explicitly as proposals, not observations. Decide whether to continue, simplify, or stop using results, not accumulated code volume.

## 7. Closeout and continuity

- Save the dated assessment, plan, and minimal durable evidence in existing project documentation; link a verified private overview if useful.
- Update stale claims without erasing historical context. Keep private information out of public repositories/publication workflows.
- Final summary: verdict, three most important findings, observed verification, first action, open user decision.
- Mark a review complete separately from implementation. Mark implementation complete only after its acceptance evidence exists.
- Reassess on a milestone, material change, or explicit request—not by silently creating recurring nudges.
