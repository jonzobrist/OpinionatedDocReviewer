# ODR assessment evidence — 2026-11-07

Reviewed revision: `eb6ca46f6a0ebd5125ba1fa55cc3a1c08ebc1557`.

| Artifact | Result |
|---|---|
| [backend-tests.log](backend-tests.log) | 142 passed; 5 test-fixture JWT-key warnings |
| [frontend-tests.log](frontend-tests.log) | 47 passed; retries disabled |
| [frontend-types.log](frontend-types.log) | Two TypeScript errors |
| [frontend-build.log](frontend-build.log) | Offline Google Fonts fetch failure; no successful production build claimed |
| [assessment-probes.log](assessment-probes.log) | Two characterization probes pass, reproducing unwanted behavior |
| [assessment_probes.py](assessment_probes.py) | Synthetic ACL/coverage/read-side-inference probes; not application test changes |

## Reproduction recipe

Export the reviewed revision into a disposable directory using `git archive`. Do not copy `.env`, runtime data, or live configuration. Install backend dependencies there with `uv sync --frozen --extra test`. The observed backend runtime was Python 3.14.8.

Tests were executed inside Bubblewrap using `--unshare-all --die-with-parent`, a cleared environment, `/usr`, `/lib`, `/lib64`, and `/etc/hosts` read-only, fresh `/proc`, `/dev`, and temporary `/tmp`, plus the exported source writable at `/work`. Only PATH and temporary HOME were set. No real home, secrets, network, or original application checkout was mounted.

Commands inside that environment:

```sh
# /work/backend
.venv/bin/python -m pytest

# /work/frontend; Node 24.22.1
node node_modules/vitest/vitest.mjs run --retry=0
node node_modules/next/dist/bin/next build
node node_modules/typescript/bin/tsc --noEmit
```

The frontend dependencies were the original installed `node_modules`, mounted read-only at `/work/frontend/node_modules`. A fresh frontend lockfile install was NOT verified. Next telemetry was disabled for the build. No source substitutions were made to bypass Google Fonts failures.

For the extra probes, copy `assessment_probes.py` into the disposable export as `backend/tests/test_assessment_probes.py`, then run:

```sh
.venv/bin/python -m pytest -s tests/test_assessment_probes.py
```

The probes use existing test fixtures and synthetic data. They intentionally assert the observed insecure/misleading behavior so the findings are reproducible. When implementing fixes, invert these expectations into security/correctness regressions; do not add passing defect-characterization tests to CI as desired behavior.

The coverage probe is a helper-level reproduction, not a live-model end-to-end test. The read-side-inference probe counts mocked provider calls, not paid external calls. ACL testing uses header-auth test identities to isolate authorization; it does not establish an unauthenticated or cross-tenant exploit.
