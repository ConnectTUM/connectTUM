# Backend architecture

The [system overview](system-overview.md) places the API between the browser, Supabase Auth and PostgreSQL. This guide follows the two execution paths inside the backend. **HTTP handlers** act on a caller's request. **The matching worker** discovers work from persisted state and runs without a request or browser session. They share service code, database mappings and a session factory.

## Application structure

The [backend package](../../backend/pyproject.toml) targets Python 3.12 or later. FastAPI serves the ASGI application, Pydantic defines data contracts, Pydantic Settings loads configuration, HTTPX calls Supabase Auth, and SQLAlchemy 2 uses asynchronous sessions with PostgreSQL and psycopg. Alembic runs separately from the API.

The diagram shows selected imports and calls. An arrow points from a component to a dependency. Core access checks call authentication services, while application services import core settings and errors.

```mermaid
flowchart TD
    Main["main.py"] --> Router["api/router.py and routes"]
    Main --> Worker["services/matching/worker.py"]
    Main --> Core["core settings, middleware and handlers"]
    Router --> Access["core auth and onboarding dependencies"]
    Router --> Services["Application services"]
    Router --> Contracts["schemas"]
    Router --> DB["db/session.py"]
    Access --> DB
    Access --> Auth["Auth services and Supabase client"]
    Router --> Auth
    Auth --> External["Supabase Auth"]
    Worker --> Services
    Services --> Core
    Auth --> Core
    Services --> Contracts
    Services --> Models["models"]
    Auth --> Models
    Models --> Base["db/base.py and external tables"]
    Models --> Enums["enums"]
    Contracts --> Enums
    DB --> Core
    Main --> DB
    Access --> Models
```

| Package | Responsibility and dependencies |
| --- | --- |
| [api/routes](../../backend/app/api/routes/) | Declares HTTP methods, parameters, response models and dependencies. Routes pass the current user's ID and a session into services. Some also set cookies, construct responses or wake the worker. |
| [core](../../backend/app/core/) | Provides settings, shared checks, middleware and error handling. [Authentication](../../backend/app/core/auth.py) imports the Supabase identity lookup and the account check from services. [Onboarding](../../backend/app/core/onboarding.py) queries the profile model directly. |
| [db](../../backend/app/db/) and [models](../../backend/app/models/__init__.py) | Define the declarative base, external table metadata, engine, session factory and mapped entities. The models package imports the mappings used by Alembic. |
| [enums](../../backend/app/enums/) and [schemas](../../backend/app/schemas/) | Supply shared vocabulary and Pydantic contracts. For example, [study values](../../backend/app/enums/study.py) appear in group and matching inputs. The [profile response](../../backend/app/schemas/profile.py) also uses the core completeness predicate. |
| [services](../../backend/app/services/) | Implements workflows, queries and mutations. Group and profile services use SQLAlchemy directly. Matching has its own query and locking module. Services also consume Pydantic models and raise HTTP-specific exceptions. |

These boundaries reflect recurring responsibilities. There is no uniform repository interface or conversion layer between services and routes. For example, a membership operation returns an ORM instance, while a matching operation can assemble a Pydantic response after committing.

## Initialization and lifetime

1. Importing [main.py](../../backend/app/main.py) loads the routers and their dependencies. Module-level settings objects and the [async engine and factory](../../backend/app/db/session.py) are constructed during imports. Missing required settings or invalid settings can prevent application construction.
2. [api/router.py](../../backend/app/api/router.py) builds the `/api/v1` router for authentication, groups, matching, notifications and profiles. It imports the push subscription router but includes it only when enabled. This decision occurs when the router is assembled.
3. The application constructor receives the lifespan context manager. Module initialization registers [exception handlers](../../backend/app/core/exceptions.py), then adds credentialed CORS for the configured frontend origin with all methods and headers allowed. It adds [APINoStoreMiddleware](../../backend/app/core/middleware.py) last, so it wraps CORS among the application middleware. It sets `Cache-Control: no-store` on response starts for `/api/v1` and its descendants.
4. The application includes the composed router and declares `GET /api/health` directly. This public handler returns a fixed status and has no database or identity dependency.
5. On entering lifespan, the application checks `worker_enabled`. If enabled, it constructs a [MatchingWorker](../../backend/app/services/matching/worker.py) with `AsyncSessionLocal` and the matching settings, publishes its process-local reference and starts an asyncio task. The API can serve requests without waiting for a successful scan. On exit, the lifespan cleanup clears the reference, cancels the task through `stop()` and awaits it, suppressing cancellation. There is no step that drains pending work before shutdown.

## Configuration boundaries

Both configuration modules instantiate a subclass of Pydantic `BaseSettings` at module level. They read process environment variables and support a UTF-8 dotenv file relative to the working directory. Environment variables take precedence over file values. Both ignore extra entries. The [tracked example](../../backend/.env.example) lists general settings. The following values are code defaults and can differ at deployment.

| Source | Scope and defaults |
| --- | --- |
| [Settings](../../backend/app/core/config.py) | Requires the database URL, Supabase URL and publishable key. The frontend defaults to the local development origin on port 4200. Its validator requires an HTTP or HTTPS origin without a path, credentials, query or fragment. Local pending verification expires after 600 seconds. The refresh cookie defaults to Secure with a 30-day maximum age. |
| [MatchingSettings](../../backend/app/core/matching_config.py) | Uses the `MATCHING_` prefix. The worker defaults to enabled, a 30-second scan delay, a 300-second backoff cap, batches of 50, up to 500 candidates, three transaction attempts and a 24-hour proposal lifetime. |
| Delivery and subscriptions | `MATCHING_EXTERNAL_DELIVERY_ENABLED` and `MATCHING_PUSH_SUBSCRIPTIONS_ENABLED` each default to false. The former gates delivery staging and processing. The latter controls route inclusion. Delivery has separate limits for attempts, backoff, leases and sender timeouts. |

The API does not reload these objects per request. Turning off automatic scans leaves the matching routes and their request-time reconciliation available. Enabling subscription routes does not configure a delivery sender.

## HTTP request processing

FastAPI matches a route, resolves its dependency graph and validates inputs before calling the handler. Dependency resolution can itself involve validation and I/O. A client cannot assume every malformed input fails before any authentication or database work takes place.

| Example path | Execution boundary |
| --- | --- |
| `POST /api/v1/auth/register` | [Registration](../../backend/app/api/routes/auth.py) accepts a validated body and uses a database session without a bearer dependency. The service can return the same HTTP 202 response for an existing account or pending registration without requesting another email. |
| `POST /api/v1/auth/refresh` | Requires a trusted origin and reads the refresh cookie. It can return an error response directly and clear the cookie for selected failures. |
| `PATCH /api/v1/profiles/me` | [Profile routes](../../backend/app/api/routes/profile.py) require a current user and allow onboarding while the profile is incomplete. |
| `POST /api/v1/groups/{group_id}/members` | [Group routes](../../backend/app/api/routes/group.py) require the profile dependency. The join operation takes the user ID from the resolved account and the group UUID from the path. |

### Authenticated join

The sequence follows a successful student request. The dependency participant represents FastAPI resolving `get_db`, `get_current_user` and `require_complete_profile`. Database messages use the shared request session.

```mermaid
sequenceDiagram
    participant C as Client
    participant F as FastAPI and middleware
    participant D as Dependencies
    participant A as Supabase Auth
    participant P as PostgreSQL
    participant R as Group route
    participant G as Group service
    C->>F: POST /api/v1/groups/{group_id}/members
    F->>D: Resolve session, bearer identity and profile
    D->>A: Look up bearer identity via HTTPX
    A-->>D: Authenticated user ID
    D->>P: Load local account and student profile
    P-->>D: Account and profile records
    D-->>F: Eligible user and session
    F->>R: Invoke with validated UUID and dependencies
    R->>G: join_group(session, user_id, group_id)
    G->>P: Lock group and count members
    P-->>G: Group and current count
    G->>P: Insert membership and commit
    G->>P: Refresh membership
    P-->>G: Persisted membership
    G-->>R: GroupMember
    R-->>F: Return mapped object
    F-->>C: 201 GroupMemberResponse with no-store
```

A rejected bearer or incomplete student profile stops the request before the group handler. A full group produces a conflict inside the service. On success FastAPI uses [GroupMemberResponse](../../backend/app/schemas/group_member.py) to serialize the returned membership. A failure during refresh or response construction occurs after the commit and cannot undo it.

## Validation and API contracts

| Boundary | Example and limit |
| --- | --- |
| HTTP binding | Path annotations parse UUIDs, [notification query parameters](../../backend/app/api/routes/notification.py) bind to `PageParams`, and body models describe mutations. A valid UUID establishes neither existence nor ownership. |
| Pydantic and enums | [Group schemas](../../backend/app/schemas/group.py) check local meeting times and ordering. [MatchingRequestUpsert](../../backend/app/schemas/matching.py) reuses [study preferences and limits](../../backend/app/schemas/study.py), rejects extra fields such as caller-supplied status, and checks slot uniqueness and campus requirements. |
| Service rules | Matching [normalizes campuses](../../backend/app/services/matching/campus.py) and validates preferences beyond structural checks. Joining depends on the current member count. The profile service compares explicitly supplied changes with the stored profile and caller role. |
| Persistence | [GroupMember](../../backend/app/models/group_member.py) declares uniqueness for a group and user. [Matching models](../../backend/app/models/matching.py) declare checks and indexes for stored state. Database enforcement depends on the applied schema. The membership uniqueness constraint alone cannot enforce group capacity. |
| Output | Response models select and validate returned fields. [Matching views](../../backend/app/services/matching/views.py) query related data and construct caller-specific state. [Supabase response schemas](../../backend/app/schemas/supabase_auth.py) validate upstream payloads separately from client-facing [authentication contracts](../../backend/app/schemas/auth.py). |

A supported input type need not imply a complete workflow. The group creation schema accepts a language group variant, but the route returns HTTP 501 for it.

## Session and transaction ownership

[db/session.py](../../backend/app/db/session.py) creates an async engine with connection pre-ping and an `async_sessionmaker` with `expire_on_commit=False`. FastAPI's default dependency caching lets the endpoint, account check and profile check reuse one yielded session within a request. The session lifetime can span several transactions.

```mermaid
flowchart TD
    Factory["AsyncSessionLocal"] --> Request["get_db opens request session"]
    Factory --> Scan["Worker opens discovery session"]
    Factory --> Item["Worker opens session per discovered ID"]
    Request --> Checks["Auth and profile reads"]
    Checks --> Operation["Service operation on request session"]
    Item --> Unit["Matching operation on worker session"]
    Scan --> CloseScan["Collect IDs and close session"]
    Operation --> Write["Caller stages writes directly or through helpers"]
    Unit --> Write
    Write --> Commit["Owning operation commits"]
    Write --> Rollback["Rollback on failure or retry"]
    Operation --> Cleanup["get_db closes session on exit"]
    Unit --> CloseItem["Worker session context closes after item"]
```

The diagram separates session cleanup from write decisions. `get_db` yields inside an async context, rolls back exceptions propagated through the dependency and re-raises them. It does not commit successful requests. Closing a session releases its remaining resources. Services can explicitly roll back earlier, including on no-op paths. A flush sends pending changes to the database within the current transaction.

### Membership and group creation

The [group service](../../backend/app/services/group.py) locks the group row with `FOR UPDATE` on join and leave. Join checks capacity while holding the lock. A commit-time integrity error triggers rollback. Only the recognized membership uniqueness violation becomes an already-member conflict. Other integrity errors propagate. Leave deletes the caller's membership, checks the remaining count and deletes an empty group before committing. These paths coordinate through the same group row.

Direct creation calls `stage_study_group` and commits in `create_study_group`. Matching calls the staging helper directly. On final acceptance, [transitions](../../backend/app/services/matching/transitions.py) validate the stored group specification, stage the group with both members and no designated creator, close the proposal, update requests and stage notifications. [Lifecycle](../../backend/app/services/matching/lifecycle.py) commits those changes with the final decision. A failure before that commit can roll back the whole set. The earlier acceptance was committed separately.

### Matching conflicts and retries

[Repository operations](../../backend/app/services/matching/repository.py) discover IDs before acquiring locks. For a proposal they lock requests in ID order, then the proposal and participants, and compare the locked set with discovery. The engine rechecks request status, preference versions and active participation before proposing a pair.

[run_unit_of_work](../../backend/app/services/matching/transactions.py) reruns an operation on the same session after rollback for stale discovery, any SQLAlchemy `IntegrityError`, or PostgreSQL serialization and deadlock errors (`40001` and `40P01`). The operation owns its commit. Other exceptions roll back and propagate. Exhaustion becomes an HTTP 409 in the lifecycle wrapper, no proposal in the engine, or a false result in orphan repair. The broad integrity retry can therefore obscure a persistent constraint failure.

A matching state or proposal GET can commit expiry or cancellation. A mutation can reconcile, commit and restart discovery, or persist expiry before returning a decision conflict. An HTTP error does not imply that all earlier changes were rolled back.

### Operations outside the transaction

Supabase calls and external sends cannot join the local transaction. For example, registration may succeed upstream before local pending registration is committed. A later rollback affects only local writes. [Alembic](../../backend/alembic/env.py) also has a separate execution context. It imports the models, uses `Base.metadata`, filters [external tables](../../backend/app/db/external_tables.py) during autogeneration and creates a separate non-pooled engine for online migrations. API startup does not apply migrations.

## Service collaboration

### Accounts, profiles and groups

- [Authentication](../../backend/app/services/auth.py) manages pending registrations, verification, account restrictions and recovery during login. Verification locks the pending record while awaiting Supabase, checks the returned identity and commits the user, initial profile and removal of the pending record together. [Supabase integration](../../backend/app/services/supabase_auth.py) owns HTTPX requests, provider error translation and upstream payload validation.
- [Profile management](../../backend/app/services/profile.py) locks the current profile for patching and applies only supplied fields. For a completed non-administrator profile it rejects explicit clearing of required academic and language fields. [Profile completeness](../../backend/app/core/profile.py) is computed from stored fields and reused by onboarding and response construction.
- [Discovery and membership](../../backend/app/services/group.py) share group queries and response construction. Browsing supports partial course filters. Study search uses normalized course or course-code equality and a schedule within the requested window. The caller's group list is independent of discovery filters. Discovery neither creates matching requests nor reserves capacity.

### Matching modules

[Matching routes](../../backend/app/api/routes/matching.py) delegate operations to lifecycle functions. New partner proposals originate in the engine. Both paths use the same persistent requests and proposals.

| Modules | Collaboration |
| --- | --- |
| [Compatibility](../../backend/app/services/matching/compatibility.py) and [campus](../../backend/app/services/matching/campus.py) | Evaluate preference snapshots, select feasible meeting details and rank candidates. Compatible pairs can yield a validated study group specification. |
| [Engine](../../backend/app/services/matching/engine.py) and [repository](../../backend/app/services/matching/repository.py) | Load a searching request, candidates and suppressed partners. Recheck the selected pair under locks, then commit a pending proposal, participants, request state and notifications. |
| [Lifecycle](../../backend/app/services/matching/lifecycle.py) and [transactions](../../backend/app/services/matching/transactions.py) | Coordinate request edits, stopping, resumption, proposal access and decisions. Lifecycle supplies operations to the bounded retry loop. |
| [Reconciliation](../../backend/app/services/matching/reconciliation.py) and [transitions](../../backend/app/services/matching/transitions.py) | Reconciliation delegates proposal repair to lifecycle and handles orphaned requests separately. Transitions change the locked records for cancellation, expiry, decline or acceptance and stage related writes. |
| [Views](../../backend/app/services/matching/views.py) and [worker](../../backend/app/services/matching/worker.py) | Views build API results from stored preferences and proposal data. The worker drives discovery and repair independently of response construction. |

### Notifications and optional delivery

[Notification staging](../../backend/app/services/notification.py) inserts in the caller's transaction and ignores duplicate keys derived from proposal, recipient and kind. Only a new notification triggers delivery staging. The in-app API lists a recipient's page with an unread count across pages and can mark a record read.

[Push subscriptions](../../backend/app/services/push_subscription.py) validate HTTPS endpoints against allowed hosts, update keys for an existing owner, reject reassignment and scope deletion to the caller. [Subscription routes](../../backend/app/api/routes/push_subscription.py) are conditional. The application registers no concrete email or push sender with the [delivery service](../../backend/app/services/notification_delivery.py).

When enabled with registered senders, delivery processing claims due rows using `FOR UPDATE SKIP LOCKED`, marks attempts with a lease and commits before sending. It awaits each sender with a timeout, then records the result in a separate session conditional on the attempt still owning the claim. Retryable outcomes use capped backoff. A send and its result update can fail independently, so duplicate sends remain possible.

## Asynchronous execution and background processing

Request handlers await service calls, SQL and external I/O before returning their results. Matching request submission persists preferences and can signal the worker. It does not await partner selection.

```mermaid
flowchart TD
    Routes["Matching routes"] --> Life["Lifecycle"]
    Routes -.->|Selected mutations set local event| Worker["MatchingWorker"]
    Worker -->|Discover IDs| Repo["Repository"]
    Worker -->|Incomplete, expired or orphaned| Repair["Reconciliation"]
    Repair --> Life
    Repair --> Repo
    Worker -->|Searching requests| Engine["Engine"]
    Engine --> Repo
    Engine --> Compat["Compatibility"]
    Engine --> Notify["Stage notifications"]
    Life --> Repo
    Life --> Trans["Transitions"]
    Trans -->|Mutual acceptance| Groups["Stage study group"]
    Trans --> Notify
    Notify -->|If configured| Stage["Stage delivery rows"]
    Worker -->|Final phase| Send["Process due deliveries"]
```

The [worker loop](../../backend/app/services/matching/worker.py) starts a cycle immediately. It scans incomplete proposals, expired proposals, orphaned pending requests and searching requests in sequence, then processes due deliveries. Each scan closes its discovery session before processing IDs sequentially in fresh sessions. An item exception is logged and processing continues. A failure escaping the cycle increases the next wait with capped exponential backoff. Cancellation propagates to the shutdown path.

After a cycle, the worker waits for the delay or an asyncio event. Upsert, stop, resume and decline signal after successful service calls. Acceptance does not. Signals can coalesce and have no effect without a registered local worker. Other processes discover persisted changes through their own scans. The database supplies coordination through transactions, locks and constraints.

## Error handling

[Error definitions](../../backend/app/core/errors.py) associate an `ErrorCode` with an HTTP status and detail. [Registered handlers](../../backend/app/core/exceptions.py) distinguish the following paths.

| Source | HTTP behavior |
| --- | --- |
| `APIError`, a subclass of `HTTPException` | [ErrorResponse](../../backend/app/schemas/errors.py) places `code` and `detail` at the top level and the response builder preserves exception headers. Refresh and logout can call the builder directly to control cookie removal. |
| Other HTTP exceptions | Group and profile errors commonly have string `detail`. [MatchingConflictError](../../backend/app/core/matching_errors.py) carries `detail.code` and `detail.message` with HTTP 409. Missing or inaccessible proposals return a string detail with HTTP 404. These exceptions use FastAPI's HTTP exception handling. |
| Request validation | HTTP 422 includes a list under `detail`. [Authentication validation](../../backend/app/core/validation.py) restricts locations and messages and omits submitted values. Other routes delegate to FastAPI's validation handler. Services can also raise request validation errors, for example for an unsupported push endpoint. |
| Unhandled SQLAlchemy exceptions | The handlers log method, path and exception class. `OperationalError` maps to HTTP 503 and other `SQLAlchemyError` cases to HTTP 500, using the application error format. Service-specific handling can translate an error first. |
| Unexpected exception | The fallback returns plain text with HTTP 500 and explicitly sets no-store on versioned API paths. |

The Supabase client maps HTTPX request failures and upstream server failures to HTTP 503. It translates recognized client errors by operation, preserves a validated numeric retry delay for rate limits and uses HTTP 502 for invalid provider responses. Worker failures follow the worker's logging and retry paths without an HTTP response.

## Security boundaries

- [Bearer authentication](../../backend/app/core/auth.py) rejects missing, ambiguous or malformed credentials, looks up the identity through Supabase and requires a corresponding local user. The account check rejects banned users and suspensions with no end or a future end.
- [Profile enforcement](../../backend/app/core/onboarding.py) applies to groups, matching, notifications and enabled subscriptions. Administrators bypass the completeness check after authentication. Proposal reads and decisions require participation. The group member list checks group existence but does not check caller membership.
- [Refresh cookies](../../backend/app/core/cookies.py) are HttpOnly, SameSite Strict and scoped to `/api/v1/auth`. Verification, login, refresh and logout also use an [exact Origin check](../../backend/app/core/csrf.py). Logout accepts an optional bearer and can clear the cookie without contacting Supabase. Registration and resend have no such origin dependency.
- Database operations use the configured connection. The [local user](../../backend/app/models/user.py) references externally managed identity data. Request authorization depends on the selected dependencies and service predicates. Worker operations run without those HTTP dependencies.

## Testing architecture

[Pytest configuration](../../backend/pyproject.toml) selects [backend/tests](../../backend/tests/). [conftest.py](../../backend/tests/conftest.py) sets test values for the general settings before application imports.

- [Group](../../backend/tests/api/test_group.py), [authentication](../../backend/tests/api/test_auth.py), [profile](../../backend/tests/api/test_profile.py) and [matching route tests](../../backend/tests/api/test_matching_routes.py) use FastAPI's `TestClient`. Fixtures override `get_db` with a test session and remove the override during teardown. Tests patch identity lookup or selected service calls to check validation, delegation and response formats.
- [Group service tests](../../backend/tests/services/test_group.py) simulate database outcomes. [Supabase client tests](../../backend/tests/services/test_supabase_auth.py) use HTTPX mock transport and patched requests. [Compatibility](../../backend/tests/services/test_matching_compatibility.py) and [delivery](../../backend/tests/services/test_notification_delivery_unit.py) tests exercise rules without live providers.
- [PostgreSQL matching tests](../../backend/tests/services/test_matching_postgres.py) skip without `MATCHING_TEST_DATABASE_URL`. Their harness uses its own engine, creates tables from metadata and truncates tables with cascade. It requires a disposable isolated database. It exercises concurrent operations, rollback, worker cycles and notification isolation independently of Alembic migration execution.

## Architectural constraints

- **Test isolation has two boundaries.** Overriding `get_db` affects request dependencies only. Context-managed clients run application lifespan. The shared test configuration does not disable the worker, so its independent factory can attempt a connection even with mocked route sessions.
- **Scan coverage depends on ordering.** Searches use bounded batches ordered by update time and ID. Unmatched records can remain at the front across cycles. There is no guaranteed wait bound or fair rotation.
- **Delivery counts describe processing.** The worker's `delivered` value counts claims returned by delivery processing, including attempts that fail or require retry. It cannot establish successful receipt.
- **Remote latency can extend local locks.** Email verification awaits the identity provider with a pending registration row locked. Async execution allows other tasks to run while the database lock remains held.
