# ConnectTUM code documentation guidelines

## Purpose and scope

Maintain accurate, consistent documentation that supports code maintenance, troubleshooting, architectural review and safe evolution of ConnectTUM. Prefer accurate explanations of responsibilities, contracts, invariants and rationale over paraphrases of syntax. Cover handwritten production code, tests, templates, styles, migrations and configuration in bounded batches. Do not change functionality in a documentation task.

## Repository baseline

ConnectTUM consists of an Angular frontend, a FastAPI backend, PostgreSQL persistence, Alembic migrations, Bruno API collections, Docker Compose and GitHub Actions CI. Verify implementation details against the current repository, including dependency manifests and integration boundaries. Describe incomplete integrations as such and update documentation when implementation changes.

## Writing conventions

Use English, complete sentences and consistent domain vocabulary: search discovers existing groups; matching proposes compatible partners. Explain what is implemented, not what a feature is intended to do. Cite repository-relative paths in guides and use symbol names that actually exist. Mark unknown rationale as unknown rather than inventing it. Never include credentials, personal data or tokens in examples.

### TypeScript

Use JSDoc/TSDoc-style `/** ... */` comments for exported classes, interfaces, types, and nontrivial public methods. Use `@param`, `@returns` and `@throws` when they convey information beyond the signature; observable errors are not synchronous throws. Explain signal ownership, computed state, lifecycle, subscription cancellation, request ordering and error handling where relevant. Describe nontrivial private helpers and RxJS operator choices. Do not add tags that merely repeat types or decorators.

### Python

Use Google-style docstrings for meaningful modules, classes and functions, with Args, Returns and Raises sections where useful. Explain async transaction ownership, authorization dependencies, validation, side effects, rollback and concurrency guarantees only where supported by source. Document model relationships and constraints without claiming database guarantees that exist only in application code. Preserve existing docstrings that serve as runtime metadata; FastAPI route docstrings can change OpenAPI descriptions, so prefer ordinary comments on routes unless explicitly authorized.

### HTML and SCSS

Use short section comments for complex templates and styles. Explain conditional rendering, form state, accessibility intent and responsive layout when non-obvious. Avoid comments between inline text nodes or other locations where whitespace/rendering may change. Preserve Angular template syntax, bindings and i18n keys. Use SCSS comments for theme tokens, layout constraints and intentional overrides, not each declaration.

### Tests, migrations and configuration

Explain the invariant or regression protected by complex tests, fixture boundaries and why mocks are used. Do not change test names, assertions, fixtures or execution. Document migration intent, ordering, irreversible operations and security constraints from actual code; never rewrite applied migration operations. Explain configuration in Markdown where comments are unsupported (JSON) or would affect tooling. Exclude lockfiles, generated files, binaries and secrets. Preserve compiler directives, lint suppressions and tool annotations.

## Documentation-only workflow

1. Inspect the target files, their callers, contracts and relevant tests before writing.
2. Inventory the batch and state its scope; avoid unrelated edits.
3. Add or improve comments and documentation without modifying executable code, imports, types, strings, bindings, dependencies, configuration values or database operations. Python docstrings affect introspection; preserve runtime-consumed documentation.
4. Review the diff for semantic changes, misleading guarantees and stale references. Record discovered defects separately; do not fix them in this task.
5. Run relevant checks and report exact results, including checks not run. Do not claim a test passed unless executed successfully.
6. Stop at a reviewable checkpoint. Keep documentation changes reviewable and separate from functional changes.

## Verification commands

Run from the repository root, with dependencies and backend environment already configured:

```bash
cd backend
ruff check .
ruff format --check .
pytest -q
cd ../frontend
npx tsc --noEmit -p tsconfig.app.json
npx tsc --noEmit -p tsconfig.spec.json
npm run lint
npm run test -- --watch=false
npm run build
cd ..
git diff --check
git status --short --branch
```

For a Markdown-only batch, diff review is sufficient initially; run the full suite before final consolidation. Do not run live migrations or modify shared database data for documentation verification.

## Architecture and subsystem documentation

Each subsystem guide should identify entry points, responsibilities, dependencies, data contracts, normal request flow, failure paths, state ownership, security boundaries, tests and known limitations. Include repository-relative references and traceable request and data flows. Distinguish observed behaviour, inferred rationale and proposed future work. Keep architecture diagrams synchronized with the implementation rather than treating the conceptual design as proof of implementation.
