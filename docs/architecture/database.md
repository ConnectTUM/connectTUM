# Database architecture and security

PostgreSQL holds ConnectTUM's application records and the identity keys they reference. FastAPI handlers and the matching worker coordinate through persisted rows. The [system overview](system-overview.md) describes the runtime topology, the [backend guide](backend.md) covers request execution and the [frontend guide](frontend.md) describes browser snapshots. This guide distinguishes what the schema enforces from what depends on callers using the service operations.

## Persistence infrastructure and provisioning

The [backend dependencies](../../backend/pyproject.toml) include SQLAlchemy 2, psycopg 3 and Alembic. [Settings](../../backend/app/core/config.py) supply the database URL separately from the Supabase Auth HTTP configuration. The [async engine](../../backend/app/db/session.py) uses connection pre-ping and binds `AsyncSessionLocal` with `expire_on_commit=False`. Instances can retain values after commit. A later read may require an explicit refresh to observe changes made elsewhere.

[Declarative Base](../../backend/app/db/base.py) supplies one metadata collection. Importing [app.models](../../backend/app/models/__init__.py) registers the application mappings. [External table metadata](../../backend/app/db/external_tables.py) describes only the UUID primary key of `auth.users`. This stub resolves foreign keys to the identity table managed outside ConnectTUM. It is not a definition of the full Supabase schema.

Provisioning has three dependencies visible in the source.

1. The target database must already expose `auth.users.id` and the identities returned by the configured [Supabase Auth client](../../backend/app/services/supabase_auth.py). A remote HTTP identity lookup alone cannot satisfy a local foreign key.
2. Application DDL generally uses unqualified table names. The security statements explicitly target `public`, including `public.alembic_version`. Schema resolution must agree with those targets. The named roles referenced by the revocations must exist, and the migration connection needs authority to create the objects, reference the external key and apply the security statements.
3. Schema evolution runs separately. [Application startup](../../backend/app/main.py) starts the optional worker without invoking Alembic or creating tables. The health handler does not verify schema readiness. The [Compose definition](../../compose.yaml) supplies neither a database nor a migration job.

## Entity relationships and deletion

The diagram shows cardinalities permitted by the foreign keys and uniqueness constraints after the recorded upgrades. Solid lines indicate foreign keys that form part of the child primary key. Dashed lines indicate other foreign keys. `auth_users` represents `auth.users`. For each line, the child on the right references exactly one row on the left unless the left end shows zero or one. The diagram omits identifiers embedded in JSON. Those values have no foreign key semantics.

```mermaid
erDiagram
    auth_users ||..o| pending_registrations : identifies
    auth_users ||--o| users : identifies
    users ||--o| profiles : owns
    users |o..o{ groups : creates
    users ||..o{ group_members : joins
    groups ||..o{ group_members : contains
    users ||..o| matching_requests : owns
    matching_requests ||..o{ matching_availability_slots : specifies
    matching_requests ||--o{ match_proposal_participants : participates
    match_proposals ||--o{ match_proposal_participants : includes
    groups |o..o{ match_proposals : fulfills
    users ||..o{ notifications : receives
    users ||..o{ push_subscriptions : registers
    notifications ||..o{ notification_deliveries : generates
    push_subscriptions |o..o{ notification_deliveries : targets
```

The foreign keys use `ON DELETE CASCADE` except for the creator and result-group references, which use `SET NULL`. Separately, ORM collections such as `Group.members` and `MatchingRequest.availability` declare `delete-orphan` and `passive_deletes=True`. Removing a child from a managed collection can schedule its deletion. Deleting a parent with an unloaded collection can rely on database cascades. These ORM settings do not install database triggers.

### Identities, pending registrations and profiles

- [Pending registrations](../../backend/app/models/pending_registration.py) retain names and an expiry while verification is pending. Email is the primary key. The required, unique `auth_user_id` allows at most one pending record per external identity.
- [Users](../../backend/app/models/user.py) reuse the external UUID as their primary key, have a unique email and hold the application role, account status and optional suspension deadline. The pending and established tables each enforce uniqueness independently. There is no cross-table exclusion between them.
- [Profiles](../../backend/app/models/profile.py) use the local user ID as both primary and foreign key. Registration can store pending names. Successful verification or eligible login recovery creates the named profile with the local account. The database permits a user without a profile and allows incomplete academic and language fields. The [profile response](../../backend/app/schemas/profile.py) computes completeness through a [shared predicate](../../backend/app/core/profile.py).

Deleting an external identity cascades to its pending registration and local user. Deleting the local user cascades to the profile, memberships, matching request, notifications and push subscriptions. A local deletion does not delete the upstream identity. Groups created by the user retain their rows with `created_by` set to null.

### Groups and memberships

[Groups](../../backend/app/models/group.py) share one table for study and language groups. Study rows use course, preference and weekly schedule fields. Language rows have optional language, offered-level and desired-level fields. The [creation schema](../../backend/app/schemas/group.py) defines both variants, but the [route](../../backend/app/api/routes/group.py) returns HTTP 501 for language creation. The study-specific database check has no equivalent requiring complete language data.

[Group memberships](../../backend/app/models/group_member.py) implement the many-to-many association. Each row has its own UUID and join timestamp. The pair `(group_id, user_id)` is unique. Deleting either parent cascades to its memberships. The optional creator reference is independent of membership. A creator can leave while other members remain.

The leave operation deletes a group when the last member leaves. A cascading account deletion bypasses that operation and can leave an empty group. Deleting a group sets related proposals' `group_id` to null, preserving the proposal and its specification.

### Matching requests, availability and proposals

The [matching mappings](../../backend/app/models/matching.py) and [matching migration](../../backend/alembic/versions/c93a42e7b015_add_matching.py) cover the following records and the notification tables below.

| Entity | Ownership, lifecycle and constraints |
| --- | --- |
| `matching_requests` | A unique user reference permits one request per user across all statuses. The service reuses it across preference edits, suspension, stopping and subsequent searches. Stopping sets the request inactive and retains preferences. |
| `matching_availability_slots` | Each slot belongs to a request. The request, weekday and both times form a unique combination. Different overlapping windows remain possible. Deleting the request removes its slots. |
| `match_proposals` | A proposal holds a proposed group specification, status, creation and expiry instants, and an optional result group. The result reference is non-unique. The database permits multiple proposals to reference one group and does not tie the reference to completed status. The acceptance path stages a new group. |
| `match_proposal_participants` | The composite primary key joins one proposal to one request. Each row captures the request's preference version, decision, optional decision time and active flag. The engine creates two participants. The database permits other counts. Deleting either parent removes the corresponding participation rows. |

Deleting a request can remove a participant without deleting the proposal. Deleting a proposal leaves the requests and any resulting group intact. Closing a proposal normally retains its participants and marks them inactive, preserving decision history while permitting future proposals.

### Notifications, subscriptions and delivery

- [Notifications](../../backend/app/services/notification.py) belong to one recipient. A null `read_at` represents an unread record. Marking it read updates the recipient's row. The JSONB payload can include proposal and group IDs and an expiry. Deleting a referenced proposal or group does not rewrite these values.
- [Push subscriptions](../../backend/app/services/push_subscription.py) belong to a user and have globally unique endpoints. Registration validates the endpoint, locks an existing row and updates its key material only for the same owner. Deletion filters by subscription and user ID.
- [Notification deliveries](../../backend/app/services/notification_delivery.py) belong to a notification and optionally reference a push subscription. The service uses a subscription ID as the push destination key and the recipient ID for email. A unique constraint covers notification, channel and destination key. Deleting a notification or referenced subscription cascades to associated deliveries, including completed delivery records.

## Representation and integrity boundaries

PostgreSQL and the application enforce different parts of each contract. The following database guarantees describe the migration definitions. A deployed instance may have a different revision or additional objects.

| Concern | Database enforcement | Application responsibility |
| --- | --- | --- |
| Identifiers and defaults | UUID keys predominate. The initial schema supplies server defaults for student role and active status. Later defaults include preference version 1, active participation and zero delivery attempts. | Python `uuid4` defaults or explicit service-generated IDs supply new UUIDs. The migrations declare no UUID generator for those keys. ORM defaults such as a searching request or pending proposal do not supply a server default for direct SQL inserts. |
| Enumerated values | Native PostgreSQL enums constrain [role and status](../../backend/app/enums/user.py) and [group type](../../backend/app/enums/group.py). String checks restrict request and proposal statuses and participant decisions. | [Matching enums](../../backend/app/enums/matching.py) guide state transitions. [Notification kinds, channels and delivery statuses](../../backend/app/enums/notification.py) are stored as strings without equivalent value checks. |
| Preferences and normalization | Arrays hold study objectives and matching formats and campuses. Study groups require a nonempty objective array, a course key, ambition, collaboration preference, meeting format and schedule. Online groups require null campus, while hybrid and in-person groups require a campus. | [Study schemas](../../backend/app/schemas/study.py) validate values and uniqueness. [Group normalization](../../backend/app/services/group.py) removes whitespace and lowercases course names for lookup. Matching also [normalizes campuses](../../backend/app/services/matching/campus.py). The study check permits a null `course_name` even though creation requires it. SQL does not derive the course key or validate every array element against the [study vocabulary](../../backend/app/enums/study.py). |
| Times | Event timestamps are time-zone aware. Weekly windows use weekday 1–7 and local `TIME` values with start before end. Proposal expiry must follow creation. Several creation and update timestamps default to `now()` on insert. | Input schemas reject offset-bearing meeting times. Windows do not encode a time zone or cross midnight. SQLAlchemy `onupdate` expressions and explicit service assignments maintain update times on applicable writes. The revisions install no general timestamp update trigger. |
| Structured data | JSONB stores profile learning languages, proposal specifications and notification payloads. The migrations impose no schema for their internal fields. | [Profile](../../backend/app/schemas/profile.py) and [notification](../../backend/app/schemas/notification.py) contracts describe typed data. Acceptance revalidates the stored proposal specification as `StudyGroupCreate`. |
| Capacity and availability | Group capacity must be at least two. Matching capacity bounds are ordered with a minimum of two. Duration bounds are ordered within 1–1440 minutes. | Membership counts are queried, with no cross-row capacity constraint. [Matching input](../../backend/app/schemas/matching.py) requires 1–28 availability slots. SQL does not require that a request have any slots. |
| Participation and decisions | The partial unique index `uq_active_proposal_request` allows at most one row per request where `active` is true. Inactive history is unrestricted by that index. | Services align active flags with proposal status, compare preference versions, record decision times and require mutual consent. The index cannot enforce these relationships or require exactly two participants. |
| Deduplication | Notification keys are globally unique. Delivery uniqueness is per notification, channel and destination. Attempts cannot be negative. | The notification service constructs the key from proposal ID, recipient ID and kind. SQL cannot ensure a key describes its payload or that a delivery's subscription belongs to the notification recipient. |

## Transactions and concurrency

The request dependency yields a session, rolls back escaping exceptions and closes the session. Service operations choose when to commit. A flush sends pending SQL within the current transaction. The engine configuration does not select a custom isolation level. The [worker](../../backend/app/services/matching/worker.py) closes its discovery session and opens a fresh session per discovered item. The worker opens separate transactions for individual writes. A local transaction can remain open during a Supabase HTTP call, but rolling it back cannot reverse provider actions or earlier commits.

### Registration, profiles and group membership

- **Registration and verification.** The [auth service](../../backend/app/services/auth.py) requests upstream sign-up and inserts pending data with conflict handling on email. Verification locks the pending row, checks local expiry and awaits Supabase while holding the lock. It checks the returned identity, inserts the user and profile, deletes the pending record and commits those local changes together. An upstream success can survive local rollback. Login recovery can finalize a matching pending registration for an upstream-confirmed identity.
- **Profile updates.** The [profile service](../../backend/app/services/profile.py) reloads the row with `FOR UPDATE`, applies only supplied fields, commits and refreshes. For already complete non-administrator profiles, it rejects clearing required academic or language fields. There is no client-supplied version comparison in this update. A later writer can overwrite fields supplied by an earlier writer.
- **Group creation and membership.** The [group service](../../backend/app/services/group.py) validates distinct initial members, capacity and any creator's inclusion. It flushes the group and stages memberships. Direct creation commits with the creator as a member. Join and leave both lock the group row before counting or deleting memberships. Join rejects full groups and translates the named duplicate membership constraint after rollback. Other integrity failures propagate. Leave commits removal and any empty-group deletion together. Capacity depends on writers following this locking protocol.

### Proposal creation and mutual acceptance

[Lifecycle operations](../../backend/app/services/matching/lifecycle.py) compare normalized preferences with the stored request and availability. Changed preferences replace slots and increment the version. An unchanged active submission can return without a write. The [repository](../../backend/app/services/matching/repository.py) suppresses pairs with declined, expired, cancelled or completed history while both preference versions still match.

The [engine](../../backend/app/services/matching/engine.py) discovers candidates without row locks, ranks compatible requests, locks the selected requests in ID order and rechecks status, versions, participation and suppression. It commits the pending proposal, participant snapshots, request status changes and staged notifications together.

The sequence shows the successful second acceptance of a still-valid pair. Each decision has its own transaction. The service calls inside the second transaction share one session. The diagram groups logical writes independently of SQLAlchemy's flush order.

```mermaid
sequenceDiagram
    participant L as Matching lifecycle
    participant R as Repository
    participant T as Transitions
    participant G as Group service
    participant N as Notification service
    participant DB as PostgreSQL
    Note over L,DB: First acceptance, separate transaction
    L->>R: Check participation and lock proposal records
    R->>DB: Lock requests, proposal and participants
    L->>T: Record first acceptance
    T-->>L: Other decision still pending
    L->>DB: Commit first decision
    Note over L,DB: Second acceptance, new transaction
    L->>L: Sample decision time before discovery
    L->>R: Resolve caller and discover participant request IDs
    R->>DB: Lock requests by ID, proposal, then participants by request ID
    R-->>L: Locked records with participant set rechecked
    L->>L: Check expiry at sampled time, pending state, active flags and versions
    L->>T: Record second acceptance
    T->>G: Stage validated group with both users
    G->>DB: Flush group
    G-->>T: Return group after staging memberships
    T->>T: Complete proposal and requests, deactivate participants
    T->>N: Stage completion notifications for both recipients
    N->>DB: Insert with deduplication
    T-->>L: Return true for staged group
    L->>DB: Commit final decision, group, memberships and related changes
    DB-->>L: Commit succeeds
```

[Transitions](../../backend/app/services/matching/transitions.py) use the non-committing group helper with no designated creator. An exception before the second commit can roll back that decision and group formation together, leaving the first acceptance intact. A replay of the same recorded decision follows the existing proposal path even after closure, subject to the [view](../../backend/app/services/matching/views.py) still having a partner to display. A conflicting decision is rejected.

### Cancellation, expiry and recovery

Editing preferences during a pending proposal or stopping matching can cancel the proposal and release the partner. Decline closes the proposal and returns pending requests to searching. At or after expiry, an accepting participant returns to searching and a nonresponding participant's pending request becomes suspended. If a pending proposal has fewer than two participants, cancellation takes precedence over expiry.

[Reconciliation](../../backend/app/services/matching/reconciliation.py) also locks and restores a request stuck in `proposal_pending` without active participation. The worker scans for these cases. Reads of matching state or a proposal can reconcile pending proposals too. Lifecycle operations may commit reconciliation before restarting discovery or returning a conflict. An error response therefore does not imply that every earlier database change was undone.

The [transaction helper](../../backend/app/services/matching/transactions.py) rolls back and retries stale discovery, SQLAlchemy integrity errors, serialization failures and deadlocks. The default `lock_retry_attempts` of three gives `try_match` and `repair_orphaned_request` three total attempts each. Lifecycle `_run` adds one, allowing four total, including any restart after committing reconciliation. Other exceptions roll back and propagate. Exhaustion becomes a lifecycle conflict, no proposal in the engine or a false result in orphan repair. Retrying every integrity error can obscure a persistent constraint violation.

### Notification staging and delivery claims

[Notification staging](../../backend/app/services/notification.py) uses PostgreSQL conflict suppression and returns the inserted ID. Only a new notification is eligible for delivery staging in the same transaction. [Matching settings](../../backend/app/core/matching_config.py) disable external delivery and push subscription routes by default. [Router inclusion](../../backend/app/api/router.py) and sender registration are separate. No concrete sender is registered by the application.

When enabled with registered senders, [delivery processing](../../backend/app/services/notification_delivery.py) selects due pending or previously claimed rows with `FOR UPDATE SKIP LOCKED`. It checks destination availability and push ownership, increments attempts, sets a lease deadline in `next_attempt_at` and commits claims before contacting a sender. It records each outcome in another session, conditional on the ID, sending status and attempt number. Retryable failures use capped backoff. For a matching claim with a `GONE` push result, `_record_result` deletes the subscription by ID without checking whether its keys changed after the claim. This can remove a renewed subscription and cascade to its deliveries.

A lease can expire after the provider acted but before the result was recorded. The sender receives an idempotency key, but neither a unique delivery row nor the claim protocol establishes exactly-once delivery.

## Schema evolution

[alembic.ini](../../backend/alembic.ini) locates the scripts. [env.py](../../backend/alembic/env.py) loads the application settings and imports the mappings for `Base.metadata`. Online migration uses its own async engine with `NullPool` and runs migration logic through `run_sync`. Offline configuration uses the URL and literal binds. The `include_object` hook excludes tables marked `external` from autogeneration. It does not remove the identity stub from metadata.

The five tracked revisions form one chain. The last row is the repository head. No deployed revision was inspected.

| Revision | Predecessor | Upgrade and reversal implications |
| --- | --- | --- |
| [acc9d755d68e](../../backend/alembic/versions/acc9d755d68e_create_initial_application_schema.py) | None | Creates groups, pending registrations, users, memberships and profiles, native enum types and identity references. Applies security statements to these tables and the Alembic version table. Downgrade drops the five application tables and three enum types without restoring prior version-table privileges. |
| [97cd27e5d63c](../../backend/alembic/versions/97cd27e5d63c_add_study_group_schedule.py) | `acc9d755d68e` | Adds course key, schedule, optional creator, checks and a study index including the legacy academic goal. No backfill precedes the required study-field check, so existing study rows can block the upgrade. Downgrade drops the new columns and their data. |
| [b82f31d6a904](../../backend/alembic/versions/b82f31d6a904_add_study_preferences.py) | `97cd27e5d63c` | **Deletes all study groups**, cascading to memberships. Replaces `academic_goal` with preferences and campus rules and rebuilds the study index. Downgrade refuses to proceed while study groups exist. Recreating the old column cannot recover deleted data. |
| [c93a42e7b015](../../backend/alembic/versions/c93a42e7b015_add_matching.py) | `b82f31d6a904` | Creates seven matching, notification and delivery tables with constraints and indexes. The matching security statements come in the next revision. Downgrade removes all seven tables and their records. |
| [d04b53f8c126](../../backend/alembic/versions/d04b53f8c126_secure_matching.py) | `c93a42e7b015` | Enables row-level security and revokes privileges on those seven tables. Downgrade deliberately performs no SQL. Reverting only this revision leaves the restrictions in place. |

Metadata describes the mapped target structure. It cannot establish that an upgrade ran, restore discarded data or reproduce the explicit security SQL. In particular, a database upgraded only through the matching-table creation revision can differ in access configuration from one downgraded to that same revision.

## Database access and security boundaries

```mermaid
flowchart TD
    Browser["Browser"] -->|HTTP requests| API["FastAPI routes and authorization"]
    API -->|Bearer identity lookup| Auth["Supabase Auth"]
    API -->|Route operations| Services["Application services"]
    Worker["Matching worker"] -->|Scans without HTTP dependencies| Services
    Services --> Sessions["SQLAlchemy sessions"]
    API -->|Account and profile checks| Sessions
    Sessions -->|Configured connection role| Access["PostgreSQL privileges and applicable RLS"]
    Access --> Tables["Application tables in public"]
    Tables -->|Identity foreign keys| Identity["Externally managed auth.users"]
    Auth -.->|Corresponding identity IDs| Identity
    Alembic["Alembic migration connection"] -->|DDL and security statements| Tables
    Alembic -->|Revision tracking and restrictions| Version["public.alembic_version"]
```

The [authentication dependency](../../backend/app/core/auth.py) resolves a bearer identity through Supabase, loads the corresponding local user and checks account restrictions. The application role is stored in `users.role`. The [profile dependency](../../backend/app/core/onboarding.py) exempts administrators from profile completion. That exemption changes application logic and confers no PostgreSQL role or RLS bypass.

[Profile routes](../../backend/app/api/routes/profile.py) use the caller's ID. Matching checks proposal participation. Notification reads and updates filter by recipient. The [group member list](../../backend/app/api/routes/group.py) requires the profile dependency but passes only the group ID to the listing service. It does not require the caller to belong to the group.

API and worker sessions use the configured database connection. The inspected code does not switch PostgreSQL roles per caller or set a per-request database identity. The worker operates outside HTTP authentication and profile checks. Alembic reads the same setting name in its own execution environment. The source does not identify the effective login, table owners or whether migration and runtime credentials differ.

### Exact scope of the security revisions

Both upgrades execute `ALTER TABLE public.<table> ENABLE ROW LEVEL SECURITY` for each target, followed by a table privilege revocation. The placeholders below represent the table names in the revision loops.

| Source | Targets in `public` | Revocation |
| --- | --- | --- |
| [Initial schema](../../backend/alembic/versions/acc9d755d68e_create_initial_application_schema.py) | `users`, `profiles`, `pending_registrations`, `groups`, `group_members` and separately `alembic_version` | `REVOKE ALL PRIVILEGES ON TABLE public.<table> FROM anon, authenticated` |
| [Matching security](../../backend/alembic/versions/d04b53f8c126_secure_matching.py) | `matching_requests`, `matching_availability_slots`, `match_proposals`, `match_proposal_participants`, `notifications`, `push_subscriptions`, `notification_deliveries` | `REVOKE ALL PRIVILEGES ON TABLE public.<table> FROM PUBLIC, anon, authenticated, service_role` |

The initial revocation omits `PUBLIC` and `service_role`. That omission does not establish that either has access. Neither migration changes `auth.users`. The tracked chain contains no explicit table grants, policy definitions, ownership transfers, forced RLS or default-privilege changes.

**Effective access is deployment-dependent.** Table privileges determine which operations a role may perform. For ordinary roles subject to RLS, enabled RLS with no applicable policy defaults to denying row access. Table owners normally bypass RLS unless forced to obey it. Superusers and roles with `BYPASSRLS` bypass row policies. RLS bypass alone does not grant ordinary table privileges. Revoking a direct grant does not rule out rights inherited through other memberships. The name `service_role` alone establishes neither ownership nor effective permissions.

The repository therefore cannot establish that the backend can read and write every required table or that each deployment isolates users at the database layer. Those conclusions require the applied revisions, effective grants, memberships, owners, role attributes and policies. Service-level ownership checks remain material when the connection bypasses RLS.

## Operational considerations

- **Index coverage.** The current study index covers type, normalized course key and weekday. Matching candidates use a status and course-key index. Additional indexes cover proposal status and expiry, notification recipient and creation time, subscription owner, and delivery status and next attempt. The membership uniqueness index starts with group ID. The chain declares no separate membership index starting with user ID. Index definitions alone do not establish query plans or latency.
- **Bounded scans.** The [repository](../../backend/app/services/matching/repository.py) orders searching requests and same-course candidates by update time and ID. Defaults limit a scan to 50 IDs and a candidate lookup to 500 rows. Unchanged requests can occupy the same leading positions on successive scans. A bounded query provides no fairness or maximum-wait guarantee.
- **Retention.** Verification checks local expiry and resend can extend it. A pending row can still cause registration to return early after expiry. Login recovery checks upstream confirmation and identity correspondence without repeating the local expiry check. The inspected worker has no general purge for expired pending registrations, inactive requests, closed proposals, read notifications or terminal deliveries. These rows can accumulate until another operation or cascade removes them.
- **Recovery limits.** Reconciliation handles specific pending-state inconsistencies. It does not reconstruct missing historical participants, remove all empty groups or validate old JSON payload references. Retained proposals and notifications are therefore partial history.

## Database testing

[Authentication](../../backend/tests/services/test_auth.py), [profile](../../backend/tests/services/test_profile.py) and [group](../../backend/tests/services/test_group.py) service tests use session doubles and controlled results to exercise validation, write ordering, commit and rollback paths. These tests cannot demonstrate PostgreSQL lock contention, cascade behavior or effective privileges.

The [PostgreSQL integration harness](../../backend/tests/services/test_matching_postgres.py) skips when `MATCHING_TEST_DATABASE_URL` is absent. It builds its own async engine, creates the `auth` schema if needed, calls `Base.metadata.create_all` and inserts synthetic identity IDs into the stub table for fixtures. The Alembic external-table filter does not apply to this metadata operation.

**Setup truncates every table in the metadata collection with `CASCADE`, including the identity stub.** The cascade can reach referencing tables outside metadata. Rejecting hosts containing `supabase` and requiring `test` in the database name cannot prove isolation. The harness requires an isolated disposable database. It disposes the engine after a scenario and leaves the schema and committed records in place.

Scenarios cover concurrent first requests and workers, simultaneous acceptances, stopping versus acceptance, group-creation rollback, expiry, user and group deletion, notification deduplication and recipient isolation. They exercise service behavior against metadata-created tables. They do not execute the migration chain, verify historical upgrades or downgrades, or test the migration-defined privilege and RLS configuration.
