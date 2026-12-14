# ConnectTUM system overview

ConnectTUM helps TUM students find people to study with. Students can **search for an existing study group** and join it, or **request a study partner** and decide whether to form a new group together. Both paths lead to the same group and membership records. Accounts, profiles, study preferences, proposal decisions and in-app notifications fall within the application boundary.

## System context

```mermaid
flowchart LR
    Student[Student] -->|Register, discover groups, respond to proposals| App[ConnectTUM]
    Admin[Administrator] -->|Open role-specific pages| App
    App -->|Sign-up, verification, sessions and identity checks| Auth[Supabase Auth]
    App -->|Read and write application records| DB[(PostgreSQL)]
```

ConnectTUM supplies the browser application, HTTP API, background matching logic and migrations for application data. The runtime requires a configured PostgreSQL database and Supabase Auth. Only backend code communicates with these services in the illustrated workflows. The browser calls the HTTP API. The diagram separates their interfaces. The database must expose the corresponding identity records in `auth.users`. The two dependencies cannot be configured independently with unrelated user IDs.

The administrator pages currently display descriptive text. The application has no corresponding reports or feedback API in the [router](../../backend/app/api/router.py). External delivery of matching notifications is also outside the active runtime shown here.

## Container architecture

The diagram follows the [Docker Compose development setup](../../compose.yaml). Angular executes in the browser. The frontend container serves the application and proxies API requests. The matching worker runs inside the backend process.

```mermaid
flowchart TB
    Browser["Browser · Angular application"]
    subgraph Dev["Docker Compose · development only"]
        Web["Frontend · Angular development server · 4200"]
        subgraph Backend["Backend · FastAPI process"]
            API["HTTP routes and services · 8000"]
            Worker["Optional matching worker · asyncio task"]
            Sessions["SQLAlchemy async session factory"]
            API -.->|Local wake signal| Worker
            API --> Sessions
            Worker --> Sessions
        end
        Web -->|Forward API requests| API
    end
    Browser -->|Load application and call relative API URLs| Web
    API -->|HTTPX requests| Auth[Supabase Auth]
    Sessions -->|SQL via psycopg| DB[(PostgreSQL)]
```

The arrows show who initiates each interaction. Requests and worker operations obtain separate sessions from the same factory. PostgreSQL holds the state they share. A wake signal can shorten the wait for a scan within one process. It carries no durable job data.

## Technology and repository map

| Area | Responsibilities and entry points |
| --- | --- |
| Browser | [Angular 22 and TypeScript](../../frontend/package.json) with RxJS, PrimeNG and Transloco. [Bootstrap](../../frontend/src/main.ts) loads the root application with [application providers](../../frontend/src/app/app.config.ts). |
| Presentation and client state | [Core](../../frontend/src/app/core/) provides session, HTTP, localization, theme and network infrastructure. [Features](../../frontend/src/app/features/) contain pages, feature state and data access. [Layout](../../frontend/src/app/layout/) provides navigation and the shell. [Shared](../../frontend/src/app/shared/) contains reusable UI and utilities. |
| HTTP application | [Python 3.12 or later and FastAPI](../../backend/pyproject.toml). [Application startup](../../backend/app/main.py) configures middleware, exception handlers, routes and worker lifetime. [Core](../../backend/app/core/) supplies settings and access checks. |
| Domain and contracts | [Routes](../../backend/app/api/routes/) bind HTTP inputs to dependencies and service calls. [Pydantic schemas](../../backend/app/schemas/) define request and response contracts. [Services](../../backend/app/services/) implement domain operations and the Supabase Auth client. |
| Persistence | [Database infrastructure](../../backend/app/db/) and [ORM models](../../backend/app/models/) use SQLAlchemy 2 with async sessions. [Alembic revisions](../../backend/alembic/versions/) describe schema changes. |
| Verification and runtime | [Backend tests](../../backend/tests/), frontend specifications beside their subjects, [Bruno API collections](../../bruno/), [Compose](../../compose.yaml) and [GitHub Actions](../../.github/workflows/ci.yml) support development and verification. |

## Browser and API communication

The [route table](../../frontend/src/app/app.routes.ts) lazy-loads an authentication layout for sign-in, registration, verification and onboarding, and an [application shell](../../frontend/src/app/layout/app-shell/app-shell.html) for discovery, automatic matching, groups, profile, settings and administrator pages. The default route redirects to study discovery. Startup initiates session restoration and profile tracking. Guards direct navigation according to session, role and profile state.

Feature services use Angular signals and RxJS to manage displayed state, pending operations and errors. The API remains the source of persisted domain state. For example, a study search follows this path.

1. The [study groups page](../../frontend/src/app/features/discovery/pages/study-groups/study-groups.ts) submits criteria to the [search service](../../frontend/src/app/features/discovery/data-access/study-group-search.service.ts). It issues one search per distinct availability slot and combines results by group ID.
2. The [group API client](../../frontend/src/app/features/groups/data-access/group-api.service.ts) builds HTTP query parameters under the relative [API base](../../frontend/src/app/core/api/api.config.ts) `/api/v1`. The [auth interceptor](../../frontend/src/app/core/auth/auth.interceptor.ts) adds a bearer token to eligible API requests marked as requiring authentication.
3. FastAPI resolves the current user, profile requirement and database session. The [group route](../../backend/app/api/routes/group.py) passes validated filters and the caller's ID to the [group service](../../backend/app/services/group.py). The client checks the JSON response shape before displaying results.

[Exception handlers](../../backend/app/core/exceptions.py) map application and database failures to API errors and sanitize authentication validation details. Other paths include ordinary HTTP errors, such as a conflict when joining a full group. Clients cannot assume a single error shape. [Middleware](../../backend/app/core/middleware.py) sets `Cache-Control: no-store` on versioned API responses.

The [Angular build](../../frontend/angular.json) includes a production service worker. [Registration](../../frontend/src/app/app.config.ts) is disabled in development mode. Its [cache configuration](../../frontend/ngsw-config.json) covers application assets and translations and excludes API paths from navigation fallback. It provides no offline queue for group or matching operations.

## Identity and access boundaries

- **External identity.** [Email request validation](../../backend/app/schemas/auth.py) restricts addresses to the TUM domains `tum.de` and `mytum.de`. The [authentication service](../../backend/app/services/auth.py) coordinates pending registration and local account creation with [Supabase Auth](../../backend/app/services/supabase_auth.py) over HTTP. Supabase handles password sign-in, email verification, session refresh and token-based identity lookup. Domain validation alone does not establish current enrollment.
- **Browser session.** The [auth routes](../../backend/app/api/routes/auth.py) return access credentials to the client and use an [HttpOnly, SameSite=Strict refresh cookie](../../backend/app/core/cookies.py) scoped to `/api/v1/auth`. Its Secure flag is configurable and defaults to true. Verification, login, refresh and logout require an [Origin matching the configured frontend](../../backend/app/core/csrf.py). FastAPI also configures credentialed CORS for that origin. The interceptor can recover a rejected access token and retry the request once.
- **Server authorization.** [get_current_user](../../backend/app/core/auth.py) resolves the bearer identity through Supabase, loads the local account and checks account restrictions. [Profile endpoints](../../backend/app/api/routes/profile.py) use this identity so a user can complete onboarding. Groups, matching and notifications also require [profile completion](../../backend/app/core/onboarding.py), with an explicit administrator exemption. Browser guards only control navigation.
- **Resource scope.** The [matching lifecycle](../../backend/app/services/matching/lifecycle.py) checks proposal participation. [Notification queries and updates](../../backend/app/services/notification.py) filter by recipient. The group member list has a different boundary. Its route requires the profile dependency, but the service looks up members by group ID without checking that the caller belongs to the group.

## Persistence and consistency

[Session management](../../backend/app/db/session.py) creates an async engine from the configured database URL. The request dependency yields a session and rolls it back on exceptions. Services choose when to commit. A request can perform more than one database operation, and an upstream authentication call cannot be rolled back by a local SQL transaction.

- [Users](../../backend/app/models/user.py) and [pending registrations](../../backend/app/models/pending_registration.py) reference the externally managed [auth.users table](../../backend/app/db/external_tables.py). [Alembic](../../backend/alembic/env.py) excludes tables marked external from autogeneration. The [initial migration](../../backend/alembic/versions/acc9d755d68e_create_initial_application_schema.py) also assumes database roles such as `anon` and `authenticated`.
- Profiles, [groups](../../backend/app/models/group.py) and [memberships](../../backend/app/models/group_member.py) persist independently of the browser session. The group service locks the group row during joins and departures and checks capacity during a join. Search results are snapshots and reserve no seats.
- [Matching and notification models](../../backend/app/models/matching.py) store requests, availability, proposals, participants, notifications and optional delivery state. Matching uses [row locks](../../backend/app/services/matching/repository.py), state rechecks and [bounded retries](../../backend/app/services/matching/transactions.py) for selected conflicts. Operations can still fail or return a conflict.

The initial and [matching security migrations](../../backend/alembic/versions/d04b53f8c126_secure_matching.py) enable row-level security and revoke privileges on specified tables. Effective access depends on applied revisions and runtime database roles. The application also enforces access through API dependencies and service queries.

## Study discovery and partner matching

| Aspect | Existing group discovery | Partner matching |
| --- | --- | --- |
| Input | Course, time window and study preferences. The [discovery variant](../../frontend/src/app/features/discovery/data-access/study-discovery-variant.service.ts) also supports browsing with filters. | A saved request with course, objectives, availability and preferences for meeting format, duration and group capacity. |
| Operation | [Group queries](../../backend/app/services/group.py) search existing study groups whose scheduled session fits the supplied window. Full groups can still appear for their members. | The [engine](../../backend/app/services/matching/engine.py) evaluates pairs of searching requests using [compatibility rules](../../backend/app/services/matching/compatibility.py) and can persist a time-limited proposal. |
| Outcome | The user can join a result or create a group directly. [My Groups](../../frontend/src/app/features/groups/pages/my-groups/my-groups.ts) lists memberships and supports leaving. | The [matching API](../../backend/app/api/routes/matching.py) supports editing, stopping, resuming suspended searches and accepting or declining proposals. Both participants must accept before a group forms. |

On mutual acceptance, [proposal transitions](../../backend/app/services/matching/transitions.py) call the group service to stage a new study group with both participants. The lifecycle service commits the decision, group, memberships and completion notifications together. Decline, cancellation and expiry close proposals without creating a group. Reading matching state or a proposal can itself trigger reconciliation and commit a state change.

## Background work and notifications

FastAPI's [lifespan](../../backend/app/main.py) starts and stops the [matching worker](../../backend/app/services/matching/worker.py) when enabled. Each enabled application process can run its own task. The worker scans for incomplete and expired proposals, repairs orphaned pending requests, attempts new matches and invokes delivery processing. It backs off after cycle failures. Selected matching mutations wake the local task.

[Matching settings](../../backend/app/core/matching_config.py) use the `MATCHING_` prefix. Defaults describe code behavior before environment overrides.

| Capability | Default and operational boundary |
| --- | --- |
| Matching scans | Enabled with a 30-second scan interval and a 24-hour proposal lifetime. Disabling the worker leaves HTTP routes available but removes automatic scans from that process. |
| In-app notifications | Matching changes stage recipient-specific records with a deduplication key. The [notification API](../../backend/app/api/routes/notification.py) supports paging, unread counts and marking items read. [Notification state](../../frontend/src/app/features/notifications/data-access/notification-state.service.ts) and [matching state](../../frontend/src/app/features/matching/data-access/matching-state.service.ts) poll for non-administrator sessions. Updates can lag behind commits. |
| Push subscriptions | Disabled. The [router](../../backend/app/api/router.py) conditionally registers [subscription endpoints](../../backend/app/api/routes/push_subscription.py). The Angular notification client has no push enrollment workflow. |
| External matching notifications | Disabled. [Delivery processing](../../backend/app/services/notification_delivery.py) supports staging, claiming and retrying work for registered email or push senders. No application sender is registered. Enabling the flag alone cannot deliver messages. Supabase verification email is separate. |

## Runtime and deployment

For local API development, use a Python 3.12+ virtual environment in `backend/` and install the [project and development tools](../../backend/pyproject.toml) with `python -m pip install ".[dev]"`. Configure local settings from [the example](../../backend/.env.example). Use the same identity project for Auth and the database, and set `FRONTEND_URL` to the exact browser origin without a trailing slash. The example disables Secure cookies for local HTTP. Review [schema prerequisites](database.md#persistence-infrastructure-and-provisioning) and [migration data loss](database.md#schema-evolution) before provisioning. Once configured, run `fastapi dev app/main.py` from `backend/` and follow the [frontend instructions](../../frontend/README.md#local-development).

[Compose](../../compose.yaml) requires a local `backend/.env`, publishes both ports on host loopback and mounts development sources. `depends_on` orders startup without a readiness check. The [frontend image](../../frontend/Dockerfile) runs Angular through the [Docker start script](../../frontend/package.json) under Compose. The [Docker proxy](../../frontend/proxy.docker.conf.json) forwards `/api/**` to `backend:8000`. The [local proxy](../../frontend/proxy.conf.json) targets `localhost:8000`. The [backend image](../../backend/Dockerfile) runs `fastapi dev`.

[Backend settings](../../backend/app/core/config.py) are loaded at import. The backend image copies the application and project manifest, omitting the Alembic revision files. Compose supplies no database, identity service, migration job or separate worker container. Schema provisioning is a separate operational step. A deployment serving a built frontend must provide routing for the relative API path and align the browser origin and cookie settings. The development configuration does not specify production hosting or TLS termination.

## Testing and continuous integration

The [CI workflow](../../.github/workflows/ci.yml) runs on pull requests and pushes to `main`.

- The frontend job installs locked dependencies, lints, builds Angular and runs tests without watch mode. [Discovery tests](../../frontend/src/app/features/discovery/data-access/study-group-search.service.spec.ts) illustrate mocked API calls.
- The backend job runs Ruff linting and pytest. [Route tests](../../backend/tests/api/test_matching_routes.py) exercise identity, request validation and service delegation. [Delivery tests](../../backend/tests/services/test_notification_delivery_unit.py) check the empty sender registry and retry arithmetic without executing delivery.
- The Docker job validates Compose, builds and starts the services, then probes the frontend root and checks `/api/health` both directly and through the frontend proxy. The [health handler](../../backend/app/main.py) returns a fixed response without querying dependencies.

The [PostgreSQL matching tests](../../backend/tests/services/test_matching_postgres.py) exercise concurrency, rollback, expiry and notification isolation. They skip without `MATCHING_TEST_DATABASE_URL`, which the workflow does not supply. Their setup truncates tables and requires an isolated disposable database. Standalone TypeScript checks, Ruff formatting and Prettier are outside the workflow.

### Manual API examples

The [Bruno collection](../../bruno/opencollection.yml) covers selected scenarios. Group requests inherit auth without a configured bearer. Supply the runtime access token for protected group calls. The creation example still uses `academic_goal` and lacks current study preferences and schedule fields. The profile update omits `native_language`, which may leave onboarding incomplete. The saved health example has an empty body, while the handler returns `{"status":"ok"}`. There are no requests for guided search, My Groups, matching, notifications or optional push subscriptions.

## Constraints and incomplete capabilities

- **Coverage of matching scans.** The [matching repository](../../backend/app/services/matching/repository.py) selects a bounded batch ordered by update time and ID and limits candidates. Repeated scans can revisit the same unmatched requests. The implementation provides no upper bound on wait time or guarantee that every compatible pair will be evaluated.
- **Dependency availability.** Protected requests depend on both remote identity lookup and local account data. A successful health probe establishes HTTP reachability only. It cannot confirm authentication, schema readiness or worker progress.
- **Partial feature surfaces.** [Language practice](../../frontend/src/app/features/discovery/pages/language-practice/language-practice.html), [reports](../../frontend/src/app/features/admin/pages/reports/reports.html) and [feedback](../../frontend/src/app/features/admin/pages/feedback/feedback.html) render headings and descriptions. The [group creation route](../../backend/app/api/routes/group.py) explicitly returns HTTP 501 for language group creation.
