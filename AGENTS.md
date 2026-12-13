# ConnectTUM repository instructions

## Scope and authority

Read `docs/CODE_DOCUMENTATION_GUIDELINES.md` before starting documentation work. Follow the current task's explicit file scope and these repository-wide rules. During documentation batches, the application is feature-frozen. Do not fix defects, refactor, rename symbols, change dependencies, or expand scope without explicit authorization.

## Repository map

- `backend/app/`: FastAPI entry point, routes, core security and configuration, database infrastructure, models, schemas, enums and services. Matching services are under `backend/app/services/matching/`.
- `backend/alembic/`: migration environment and revision history; `backend/tests/`: backend tests.
- `frontend/src/app/`: Angular bootstrap, routing, core infrastructure, feature modules, layout and shared components. Tests are colocated as `*.spec.ts`.
- `frontend/src/styles/`, `frontend/public/`: global styles, localization and PWA assets.
- `bruno/`: API request collections; `.github/workflows/ci.yml`, `compose.yaml` and the Dockerfiles: build and deployment tooling.

## Documentation workflow

1. Inspect Git status and the requested files, relevant callers, contracts and tests. Preserve existing user changes. Report unexpected overlapping edits before proceeding.
2. State the bounded scope. Trace actual implementation before describing behavior; distinguish observed behavior, inferred rationale and limitations. Do not treat conceptual designs or filenames as evidence of implemented functionality.
3. Follow the documentation guidelines: English, professional engineering terminology, meaningful contracts and invariants, repository-relative references, JSDoc/TSDoc and Google-style Python docstrings where appropriate. Avoid redundant syntax narration and personal or project-course commentary.
4. Change only documentation and safe comments. Preserve executable tokens, imports, types, strings, bindings, configuration values, migration operations, test behavior, compiler directives and runtime-consumed docstrings. In FastAPI routes prefer ordinary comments to new docstrings that alter OpenAPI metadata. Avoid template comments that change rendered whitespace and SCSS comments that alter emitted CSS. Explain strict JSON configuration in Markdown, not inline comments.
5. Do not touch generated assets, binaries, lockfiles, credentials or local environment files. Do not disclose secrets or use real user data in examples. Record defects and uncertainties in the task report rather than silently correcting them.
6. Review the complete diff, run relevant checks and stop at a reviewable checkpoint. Do not commit, push, merge, or modify Git history unless explicitly requested.

## Verification

For Markdown-only changes, review references and run `git diff --check`. For source documentation, use the relevant commands below from the indicated directories; run the full suite before final consolidation. Do not install or upgrade dependencies without approval. Report unavailable tooling or skipped checks accurately.

Backend (`backend/`, configured Python environment):

```sh
ruff check .
ruff format --check .
env -u MATCHING_TEST_DATABASE_URL pytest -q
```

Frontend (`frontend/`, installed dependencies):

```sh
npx tsc --noEmit -p tsconfig.app.json
npx tsc --noEmit -p tsconfig.spec.json
npm run lint
npm run test -- --watch=false
npm run build
```

Repository root:

```sh
git diff --check
git status --short --branch
```

Never run migrations, destructive database tests, or write to a shared database for documentation verification. PostgreSQL integration tests requiring `MATCHING_TEST_DATABASE_URL` may run only with explicit authorization and an isolated disposable database. Do not claim checks passed unless actually executed successfully.

## Batch handoff

Report changed files, documentation coverage, evidence for important claims, semantic-diff review, exact check results, skipped checks and reasons, and defects or uncertainties discovered. Stop after the requested batch; do not begin the next one automatically.
