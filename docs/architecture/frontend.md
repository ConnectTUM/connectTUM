# Frontend architecture

ConnectTUM is a browser application built from standalone Angular components. It owns navigation, forms, local preferences, session coordination and the presentation of server data. The API authenticates requests and determines account access, profile completeness, group membership, proposal outcomes and notification state. A displayed result is a snapshot. For example, a card can show an available seat that another student takes before the user joins.

See the [system overview](system-overview.md) for runtime topology and [backend architecture](backend.md) for server-side checks and transaction boundaries.

## Technology and source organization

The [package manifest](../../frontend/package.json) declares Angular core, router, forms and service worker `^22.3.0`, TypeScript `~6.0.2`, RxJS `~7.8.0`, PrimeNG `^22.1.6`, PrimeUI themes `^3.1.1` and Transloco `^8.4.0`. These are dependency ranges. The [TypeScript configuration](../../frontend/tsconfig.json) targets ES2022 with strict TypeScript checks and strict Angular injection parameters. [Application compilation](../../frontend/tsconfig.app.json) excludes specifications.

The diagram follows imports, component composition and service use. The features share infrastructure and also depend on each other directly.

```mermaid
flowchart TD
    Bootstrap["main.ts and app.config.ts"] --> App["App"]
    Bootstrap --> Routes["app.routes.ts"]
    Bootstrap --> Core["core services and interceptor"]
    Bootstrap --> Profile["ProfileService"]
    App --> Shared["shared banners and session status"]
    App --> Profile
    App --> Core
    Routes --> AuthLayout["AuthLayout"]
    Routes --> Shell["layout / AppShell"]
    Routes --> Pages["Routed feature pages"]
    Shell --> Status["MatchingStatus"]
    Shell --> Header["Header"]
    Header --> Center["NotificationCenter"]
    Status --> Matching["MatchingStateService"]
    Center --> Matching
    Center --> Notifications["NotificationStateService"]
    Pages --> Profile
    Pages --> Matching
    Pages --> Notifications
    Pages --> Groups["GroupApiService"]
    Profile --> Core
    Matching --> Core
    Notifications --> Core
    Groups --> Core
```

| Location | Responsibility |
| --- | --- |
| [Application root](../../frontend/src/app/) | Provides application configuration, routes and the top-level viewport. The root also reacts to access changes after navigation. |
| [core](../../frontend/src/app/core/) | Contains HTTP conventions, session management, guards, browser connectivity, updates, language and theme services. Authentication pages live under features. |
| [features](../../frontend/src/app/features/) | Groups routed pages, specialized components, models, validation and data access by use case. Discovery imports group contracts and the group client. My Groups reuses the discovery card. Onboarding consumes profile state. Matching shares [study preference values](../../frontend/src/app/features/groups/data-access/study-preferences.models.ts) and reads notifications. |
| [layout](../../frontend/src/app/layout/) | Composes navigation and the shell. [Navigation metadata](../../frontend/src/app/layout/navigation/navigation.config.ts) describes primary and administrative destinations. [PageTitleService](../../frontend/src/app/layout/services/page-title.service.ts) converts router events and route data into a title-key signal. |
| [shared](../../frontend/src/app/shared/) | Houses reusable status and banner components, the not-found page, [campus label lookup](../../frontend/src/app/shared/utils/campus-label.ts) and translation test support. |
| [Public dictionaries](../../frontend/public/i18n/) and [SCSS infrastructure](../../frontend/src/styles/) | Supply runtime translations and global presentation rules. Individual components reference their own templates and styles through component metadata. |

The application services in these packages use `providedIn: 'root'`. The route table declares no feature injector overrides. A root service is shared within the application once instantiated, but its creation can wait until a component or initializer injects it. Routed components own their own forms, signals and subscriptions. Route changes can destroy these components while their services remain alive.

## Bootstrap and initialization

[The host document](../../frontend/src/index.html) contains `app-root` and applies an initial light or dark appearance before Angular runs. [main.ts](../../frontend/src/main.ts) calls `bootstrapApplication(App, appConfig)` and logs bootstrap rejection. [app.config.ts](../../frontend/src/app/app.config.ts) registers browser error listeners, the router, HttpClient with a functional interceptor, PrimeNG, Transloco and Angular service worker support.

| Phase | Work and completion boundary |
| --- | --- |
| Application initialization | The first initializer injects the theme and language services. Their constructors apply preferences synchronously. Transloco retrieves dictionary files through its HTTP loader as needed. |
| Session startup | The second initializer instantiates the authentication lifecycle listener, calls `ProfileService.start()` and subscribes to `AuthService.restoreSession()`. Both initializers return synchronously. Angular receives no promise or observable to await from them. Profile tracking reacts when an authenticated owner becomes available. |
| Root rendering and navigation | [App](../../frontend/src/app/app.ts) observes router events, auth and profile state. Its [template](../../frontend/src/app/app.html) keeps offline and update banners outside the routed viewport. Session status can hide the viewport while guards wait for initial state or recovery. Hiding the viewport alone leaves its components mounted. |
| Deferred work | The router loads layouts and pages through dynamic imports. Shell components instantiate matching and notification state when needed. Outside development mode, service worker registration waits for application stability or the 30-second fallback. |

## Routing and navigation

The [route table](../../frontend/src/app/app.routes.ts) redirects the empty path to `/discover/study`. Two empty-path layouts host child outlets. Guard declarations are on the children. The diagram groups siblings by their access rules.

```mermaid
flowchart TD
    Root["App router outlet"] -->|Empty path| Redirect["Redirect to /discover/study"]
    Root --> Auth["AuthLayout"]
    Auth -->|guestGuard| Guest["/login, /register, /verify-email"]
    Auth -->|authGuard and onboardingGuard| Onboard["/onboarding"]
    Root --> Shell["AppShell"]
    Shell --> Fixed["Header, navigation and matching status"]
    Shell --> Outlet["Child router outlet"]
    Outlet -->|authGuard and profileRequiredGuard| Study["/discover/study and /discover/study/matching"]
    Outlet -->|Same profile checks| Other["/discover/language, /groups, /profile, /settings"]
    Outlet -->|adminGuard| Admin["/admin/reports and /admin/feedback"]
    Root --> Transition["Internal /__session-transition"]
    Root --> Wildcard["Wildcard to not-found page"]
```

The [authentication layout](../../frontend/src/app/features/auth/components/auth-layout/auth-layout.html) offers language selection around its outlet. The [application shell](../../frontend/src/app/layout/app-shell/app-shell.html) keeps the header, sidebar, bottom navigation and matching status outside its child outlet. Switching between shell pages can preserve these components. The [header](../../frontend/src/app/layout/components/header/header.html) shows an administration menu for administrators and the notification center for other users.

- [Authentication guards](../../frontend/src/app/core/auth/guards/) use [resolvedAuthState](../../frontend/src/app/core/auth/guards/resolved-auth-state.ts) to wait for the first state after initialization. Guest pages redirect authenticated users to the default destination. Protected navigation redirects unauthenticated users to login and cancels while authentication is unavailable. The administrator guard also checks the role.
- [Onboarding guards](../../frontend/src/app/features/onboarding/guards/onboarding.guard.ts) wait while a student's profile is idle or loading. A complete profile permits entry to the main features. Incomplete, missing or unavailable profiles lead to onboarding, which also provides recovery. Administrators bypass profile completion and are redirected away from onboarding.
- [Return URL handling](../../frontend/src/app/core/auth/return-url.ts) accepts selected internal paths and falls back to study discovery. Login and onboarding can preserve permitted destinations. The matching path is absent from the allowlist, so a return through this helper loses that destination.
- The root tracks route metadata, the protected user's ID and a pending destination after a guard rejects navigation during unavailability. Effects can retry navigation once the session resolves. If a different user takes over an active protected view, the root hides it and attempts to leave through the empty session-transition component before re-entering through guards. It attempts a browser reload if replacement fails.

These checks govern the browser view. The backend independently evaluates credentials and access on API calls.

## Components and reactive state

A page can coordinate several components while delegating shared state to services. [StudyGroups](../../frontend/src/app/features/discovery/pages/study-groups/study-groups.ts) owns the current mode, results, notices, details and creation dialogs. The [template](../../frontend/src/app/features/discovery/pages/study-groups/study-groups.html) passes group data and pending flags to [StudyGroupCard](../../frontend/src/app/features/discovery/components/study-group-card/study-group-card.ts) through signal inputs. The card computes capacity and emits detail or join events. The page handles those events and supplies an expanded card inside a PrimeNG dialog. The notification popover injects state and navigation services directly.

Writable signals hold current values. Computed signals derive views such as visible groups, session access or unread counts. Templates read them through bindings and use `@if`, `@switch` and `@for` to select states and track rows. Effects run work tied to changing inputs or owners. RxJS handles HTTP, event streams and asynchronous composition. The application distributes state across these owners.

| Owner | State and invalidation |
| --- | --- |
| [AuthService](../../frontend/src/app/core/auth/auth.service.ts) | Exposes read-only authentication state and computed user and role information. Holds token metadata, timers and in-flight session operations in memory. |
| [ProfileService](../../frontend/src/app/features/profile/data-access/profile.service.ts) | Associates [profile state](../../frontend/src/app/features/profile/data-access/profile-state.ts) with user ID and session generation. Reuses a ready profile or an in-flight load for the same owner. Checks response shape and owner ID before publishing. |
| [Profile page](../../frontend/src/app/features/profile/pages/profile/profile.ts) | Keeps the editable draft separate from the confirmed profile. Editing depends on the profile ID, generation and original `updated_at` still matching. This is a local freshness check. |
| Discovery and [My Groups](../../frontend/src/app/features/groups/pages/my-groups/my-groups.ts) | Store lists, selections, pending actions and errors in page instances. Empty results are successful loads with no matching entries. A new search or details request can unsubscribe the previous one. |
| [Matching state](../../frontend/src/app/features/matching/data-access/matching-state.service.ts) and [notification state](../../frontend/src/app/features/notifications/data-access/notification-state.service.ts) | Share confirmed snapshots across components, track loading and mutation failures separately and reject results for superseded owners. Their polling effects clean up intervals and subscriptions on owner changes. |

Subscription lifetime depends on the pipeline. Discovery uses explicit subscriptions and `takeUntilDestroyed` to stop observing obsolete work. Authentication and profile operations also use `shareReplay` with `refCount: false`, so losing a view subscriber need not cancel the underlying request. Unsubscribing cannot establish whether a server mutation committed.

## HTTP communication and contracts

[API configuration](../../frontend/src/app/core/api/api.config.ts) defines the origin-relative prefix `/api/v1`. The [local proxy](../../frontend/proxy.conf.json) forwards `/api/**` to `localhost:8000`, while the [Docker proxy](../../frontend/proxy.docker.conf.json) targets `backend:8000`. The [start scripts](../../frontend/package.json) select these development proxies. A built frontend relies on its host to route the API path.

[AUTH_MODE](../../frontend/src/app/core/api/api-context.ts) defaults to `required`. The [interceptor](../../frontend/src/app/core/auth/auth.interceptor.ts) checks both the supplied and normalized URL against the API boundary. Only required API requests receive an automatically acquired bearer token. Dictionary requests bypass this logic. The [authentication client](../../frontend/src/app/core/auth/auth-api.service.ts) uses `none` for operations such as login and refresh, and `session` for current-user and logout calls where it supplies credentials explicitly when available.

The interceptor captures a session generation and checks it before dispatch and on response. A recognized HTTP 401 with `INVALID_ACCESS_TOKEN` can trigger token recovery and one replay of the original request, including a mutation. Selected account-restriction codes on HTTP 403 invalidate the session. Other failures propagate to the caller. The feature API clients specify 15-second HTTP timeouts per request. A sequence involving restoration, retry or several feature calls can take longer.

TypeScript interfaces describe expected payloads but do not inspect JSON. The [group](../../frontend/src/app/features/groups/data-access/group-api.service.ts), [matching](../../frontend/src/app/features/matching/data-access/matching-api.service.ts) and [notification](../../frontend/src/app/features/notifications/data-access/notification-api.service.ts) clients request unknown data and apply runtime guards to returned records. The [profile client](../../frontend/src/app/features/profile/data-access/profile-api.service.ts) uses typed HTTP calls and delegates checks to its state service. Session establishment similarly uses [auth response checks](../../frontend/src/app/core/auth/auth-response.validation.ts). Registration and resend pages act on success without equivalent checks of the entire response.

[Error helpers](../../frontend/src/app/core/api/api-error.ts) recognize known top-level codes with string details, network failures, timeouts and numeric retry delays. Login maps recognized codes to translation keys. Discovery also compares string details on join conflicts. Matching generally exposes load or mutation failure without decoding each nested backend conflict.

### Guided search from form to results

This sequence assumes an available session. [StudyGroupSearchService](../../frontend/src/app/features/discovery/data-access/study-group-search.service.ts) defers criteria checks until subscription, trims the course and deduplicates time slots. It combines requests with `forkJoin`. The loop represents one HTTP call per distinct slot. Calls can overlap.

```mermaid
sequenceDiagram
    actor U as Student
    participant Form as StudyGroupSearch
    participant Page as StudyGroups
    participant Search as StudyGroupSearchService
    participant Client as GroupApiService
    participant HTTP as HttpClient and interceptor
    participant API as FastAPI
    U->>Form: Submit course, objectives and availability
    Form->>Page: Emit searchRequested
    Page->>Page: Cancel previous read and set loading
    Page->>Search: Subscribe to search criteria
    loop Each distinct slot
        Search->>Client: searchStudyGroups with one window
        Client->>HTTP: GET with query parameters
        HTTP->>API: Authenticated GET /api/v1/groups/search
        API-->>HTTP: JSON group list
        HTTP-->>Client: Response body
        Client-->>Search: Validated group list
    end
    Search-->>Page: Combined results deduplicated by group ID
    Page->>Page: Set success signal
    Page-->>U: Render cards or empty result
```

A failed slot request fails the combined operation. The page retains the last criteria for retry and displays an error instead of a partial result.

## Authentication and session ownership

[AuthService](../../frontend/src/app/core/auth/auth.service.ts) distinguishes initializing, authenticated, unauthenticated and unavailable states. Unavailability allows recovery when the client cannot establish a usable session. A definitive rejection clears local session state. Temporary renewal failure can leave an unexpired access token usable.

```mermaid
flowchart TD
    Events["Visibility, pageshow and reconnect"] --> Lifecycle["AuthLifecycleService"]
    Lifecycle -->|Request recovery| Auth["AuthService"]
    Tabs["AuthSessionCoordinator"] -->|Session event| Auth
    Auth -->|Exclusive operations and broadcasts| Tabs
    Auth -->|Login, verify, refresh, me, logout| API["AuthApiService"]
    API -->|Explicit session or none mode| Backend["Backend auth routes"]
    Auth -->|State and identity| Guards["Root and guards"]
    Auth -->|User and generation| Profile["ProfileService"]
    Profile -->|Completeness and load state| Guards
    Auth -->|Non-admin user and generation| Poll["Matching and notification state"]
    Profile --> Clients["Protected API clients"]
    Poll --> Clients
    Clients --> Interceptor["Auth interceptor"]
    Interceptor -->|Obtain token and check generation| Auth
    Interceptor -->|Bearer request| Protected["Protected backend routes"]
```

- **Restoration and renewal.** Access tokens and their refresh and expiry times live in memory. After reload, restoration normally calls refresh using the browser-managed [HttpOnly cookie](../../backend/app/core/cookies.py). The client validates the candidate session and fetches the current user before publishing authenticated state. Shared in-flight observables limit duplicate work. Timers, retry restrictions and manual recovery govern later attempts.
- **Session ownership.** A generation counter changes when an interactive establishment starts, a session clears or renewal discovers a different account. Ordinary same-user renewal preserves it. The interceptor checks the generation, and profile, matching and notification services also associate data with the user ID. This allows stale callbacks to be ignored even when the same account signs in again.
- **Cross-tab coordination.** [AuthSessionCoordinator](../../frontend/src/app/core/auth/auth-session-coordinator.ts) uses Web Locks where available to serialize participating session operations. BroadcastChannel carries session-established or session-ended events without tokens. Receiving either causes local invalidation and can schedule restoration against the shared cookie. Without these browser APIs, the corresponding cross-tab coordination is unavailable.
- **Logout.** The service records a [pending logout marker](../../frontend/src/app/core/auth/auth-pending-logout.ts), clears local access and signals other tabs before completing server cleanup. The marker uses local storage where possible with an in-memory fallback. Restoration checks for pending cleanup first. A local sign-out alone cannot confirm server-side termination.
- **Profile tracking.** The profile effect reacts to authentication and reconnection. While a PATCH is pending, the previous profile remains visible with an updating flag. HTTP 400, 409, 422 and 429 retain that snapshot after failure, 404 marks it missing, and other failures can make it unavailable. A later load or retry is subject to connectivity and cooldown checks. Guards use the accepted response's `is_complete` value.

## Feature architecture

### Accounts and preferences

| Entry point | UI state and collaborators |
| --- | --- |
| [Login](../../frontend/src/app/features/auth/pages/login/login.ts), [registration](../../frontend/src/app/features/auth/pages/register/register.ts) and [verification](../../frontend/src/app/features/auth/pages/verify-email/verify-email.ts) | Pages own form, submission and feedback state. Registration and code resend call the auth API directly. Registration passes the email to verification in navigation state. Login and verification use AuthService to establish a session. |
| [Onboarding](../../frontend/src/app/features/onboarding/pages/onboarding/onboarding.ts) | Observes the current profile, resets form ownership on session changes and populates a pristine form. It submits through ProfileService, supports profile retry and lets the user sign out. |
| [Profile](../../frontend/src/app/features/profile/pages/profile/profile.ts) | Reads account email from authentication and profile fields from ProfileService. It normalizes edits and sends changed fields to `/profiles/me`. A successful update replaces the service snapshot. |
| [Settings](../../frontend/src/app/features/settings/pages/settings/settings.ts) | Binds appearance and language selectors to the theme and language services. Preferences are browser-local. Logout goes through AuthService. |

### Study discovery and My Groups

[Variant selection](../../frontend/src/app/features/discovery/data-access/study-discovery-variant.service.ts) recognizes the `variant` query parameter through the study groups page. A valid choice is kept in memory and written to session storage when possible. Missing or invalid input preserves the current choice. Without a saved choice, the default is `guided-search`. The selection is scoped to the tab's session storage and has no user ID or random assignment step.

- **Guided search** waits for form submission. It queries existing groups by course, preferences and availability.
- **Browse and search** (`browse-and-search`) opens with a paginated group request and allows switching to guided search. Applying filters resets the offset and accumulated list. Subsequent pages merge by group ID. Mode changes cancel outstanding list reads. Variant changes can wait for an active join or creation to finish.

Both variants use the group API, cards, details and creation dialogs. A successful creation refreshes discovery. HTTP 422 marks creation as rejected. Other failures leave the outcome uncertain and block resubmission in that open dialog. This protects the immediate UI from a repeat submission without establishing server-side idempotency.

[My Groups](../../frontend/src/app/features/groups/pages/my-groups/my-groups.ts) loads `/groups/me`, filters memberships by category locally and combines fresh group and member requests with `forkJoin` for the [details dialog](../../frontend/src/app/features/groups/pages/my-groups/my-groups.html). Leaving requires confirmation and triggers a list reload on either success or failure.

### Partner matching and notifications

Opening [StudyMatching](../../frontend/src/app/features/matching/pages/study-matching/study-matching.ts) shows state from the matching service. Saving preferences submits a persistent partner request, separate from searching the group catalog. The page owns editing and a one-second expiry display timer for pending proposals. A successful save revision closes editing. A local expiry check can disable decisions, while the backend decides whether a proposal remains actionable.

The [shell status component](../../frontend/src/app/features/matching/components/matching-status/matching-status.html) exposes active searches, pending proposals and suspensions across pages. The [notification center](../../frontend/src/app/features/notifications/components/notification-center/notification-center.ts) opens a PrimeNG popover and uses the same matching state as the routed page. The two root state services refresh immediately for an eligible owner and schedule separate 15-second intervals. Their effects depend on a non-administrator user and session generation, independently of the current route. Cleanup clears the previous timer and subscription. Leaving the matching page does not stop the backend search.

| State owner | Request and refresh behavior |
| --- | --- |
| [Matching](../../frontend/src/app/features/matching/data-access/matching-state.service.ts) | Skips overlapping reads and serializes mutations. A mutation can cancel a pending read when a snapshot exists. A pending proposal triggers a detail fetch with an ID check. Accept or decline is followed by a state read. A failed mutation or a failed read within that mutation blocks more mutations until a successful refresh. Equal preferences retain their object identity across reads so unchanged polling data does not reset the form. |
| [Notifications](../../frontend/src/app/features/notifications/data-access/notification-state.service.ts) | Skips work while another operation is pending. Load more requests a larger first page, starting at 20 records and growing to 100. A read acknowledgement updates the item and then reloads the list and unread count. Failed refreshes can leave earlier data visible. |

Opening a known notification can initiate marking it read without waiting for completion before navigating. Match completion leads to My Groups. Other recognized events lead to matching and request a refresh after navigation. The matching page can use loaded notifications to explain a proposal transition. The two reads can reflect different points in time.

### Incomplete surfaces

[Language practice](../../frontend/src/app/features/discovery/pages/language-practice/language-practice.html), [administrator reports](../../frontend/src/app/features/admin/pages/reports/reports.html) and [administrator feedback](../../frontend/src/app/features/admin/pages/feedback/feedback.html) provide translated headings and descriptions. These pages have routes and navigation entries but no corresponding interactive feature state or data calls.

## Forms and validation

Reactive forms combine built-in validators with feature-specific checks. [Login markup](../../frontend/src/app/features/auth/pages/login/login.html) uses touched and invalid state for translated messages and accessibility attributes. Submission handlers commonly mark controls touched, reject invalid or duplicate submissions and clear pending flags with RxJS `finalize`. The [settings selectors](../../frontend/src/app/features/settings/pages/settings/settings.html) and discovery browse filters also use `ngModel`.

| Form | Validation and payload boundary |
| --- | --- |
| Authentication | Non-nullable groups reuse [TUM email validators](../../frontend/src/app/features/auth/validators/tum-email.ts). Registration checks minimum password length, character classes and confirmation, then omits confirmation from the request. Verification requires six digits and manages a resend cooldown. |
| Onboarding and profile | Onboarding validates academic and language fields. It offers semesters 1–8 and three degree levels. The [profile editor](../../frontend/src/app/features/profile/pages/profile/profile.html) also offers Doctorate and accepts semesters through 20. Both depend on server acceptance and the returned completeness flag. |
| [Search](../../frontend/src/app/features/discovery/components/study-group-search/study-group-search.ts) and [creation](../../frontend/src/app/features/discovery/components/study-group-create/study-group-create.ts) | Search adds and removes slot groups in a form array. A group validator compares start and end times. Submission trims the course and conditionally includes filters. Creation checks required study and schedule fields and emits a group payload to the page. |
| [Matching preferences](../../frontend/src/app/features/matching/components/matching-preferences/matching-preferences.ts) | An effect populates saved fields and resizes the availability array. The UI supports up to 28 slots and reports duplicate or reversed windows. Online-only payloads clear campuses. The component checks the constructed payload with [isMatchingRequestUpsert](../../frontend/src/app/features/matching/data-access/matching-response.validation.ts) before emitting it. |

Client checks provide early feedback. They cannot establish current capacity, permission or proposal state. Server validation can still reject a submission. The UI maps some failures to a form-level message without identifying an individual control.

## Localization, theme and responsive layout

[LanguageService](../../frontend/src/app/core/i18n/language.service.ts) selects a supported local preference, then a supported browser language, then English. It sets Transloco's active language and the document language. [TranslocoHttpLoader](../../frontend/src/app/core/i18n/transloco-loader.ts) loads [English](../../frontend/public/i18n/en.json) and [German](../../frontend/public/i18n/de.json) from `/i18n/`. English is the default and fallback. Templates use `*transloco` and translation keys. Settings converts translation observables into signals for option labels. Notification timestamps use `Intl.DateTimeFormat` with British English or German conventions. The [onboarding datalist](../../frontend/src/app/features/onboarding/pages/onboarding/onboarding.html) uses fixed English language suggestions even when the surrounding UI is German.

[ThemeService](../../frontend/src/app/core/theme/theme.service.ts) resolves light, dark or system preference and listens to the system color scheme. The document's `app-dark` class controls the [Aura-based PrimeNG preset](../../frontend/src/app/core/theme/connecttum.preset.ts). [Global SCSS](../../frontend/src/styles.scss) loads Inter, [design tokens](../../frontend/src/styles/_tokens.scss), reset, typography and layout. CSS custom properties map PrimeNG colors to application names. Angular's [build configuration](../../frontend/angular.json) includes PrimeIcons, copies public assets and makes `src` available for Sass imports.

The [shell grid](../../frontend/src/app/layout/app-shell/app-shell.scss) switches from bottom navigation to a sidebar at the [medium breakpoint](../../frontend/src/styles/_breakpoints.scss) of 768 pixels. [SidebarService](../../frontend/src/app/layout/services/sidebar.service.ts) uses a separate 1024-pixel media query for collapse state and supports a manual toggle. The sidebar can therefore be visible and collapsed at intermediate widths.

## Browser lifecycle, connectivity and PWA behavior

[NetworkService](../../frontend/src/app/core/network/network.service.ts) derives signals from the browser's online hint and online/offline events. [AuthLifecycleService](../../frontend/src/app/core/auth/auth-lifecycle.service.ts) requests recovery on page show, return to visible state and reconnection. These services remove listeners on destruction. The root exposes a manual retry when appropriate. The online hint cannot verify API availability. The matching and notification polling loops have no explicit offline or hidden-tab pause.

Theme, language and pending logout use local storage. Discovery uses session storage. Storage access can fail, leaving only defaults or in-memory values. These preferences are independent of authenticated feature snapshots. Reload reconstructs the services and requires session restoration and fresh API data.

The production build includes [ngsw-config.json](../../frontend/ngsw-config.json). Its asset groups prefetch the application entry point, scripts, styles, manifest and translation JSON, and lazily cache matching image and font assets. API paths are excluded from navigation fallback and there is no API data cache group. [AppUpdateService](../../frontend/src/app/core/pwa/app-update.service.ts) observes ready versions and unrecoverable events when updates are enabled. The [update banner](../../frontend/src/app/shared/components/app-update-banner/app-update-banner.ts) offers reload.

Cached assets may allow rendering some UI without connectivity. The application has no offline mutation queue, background synchronization workflow or browser push enrollment. In-app notifications depend on API reads.

## Testing and static checks

[Angular targets](../../frontend/angular.json) use the Angular unit-test builder and Angular ESLint. The [package scripts](../../frontend/package.json) expose `npm run test -- --watch=false` and `npm run lint`. The manifest includes Vitest 5 and jsdom 31. [Test compilation](../../frontend/tsconfig.spec.json) includes colocated specifications and Vitest globals. [ESLint configuration](../../frontend/eslint.config.js) covers TypeScript, inline templates and HTML, including accessibility rules.

| Test boundary | Representative evidence |
| --- | --- |
| Routing and guards | [Route tests](../../frontend/src/app/app.routes.spec.ts) use RouterTestingHarness to check redirects, layout persistence and unknown paths. [Onboarding guard tests](../../frontend/src/app/features/onboarding/guards/onboarding.guard.spec.ts) substitute signal-backed dependencies and evaluate guards in TestBed's injection context. |
| Components and templates | [Discovery tests](../../frontend/src/app/features/discovery/pages/study-groups/study-groups.spec.ts) create fixtures, emit child events and inspect loading, empty and retry behavior. The [Transloco helper](../../frontend/src/app/shared/testing/transloco-testing.ts) preloads both dictionaries. [Dictionary tests](../../frontend/src/app/core/i18n/translation-dictionaries.spec.ts) compare keys and check nonempty strings. |
| HTTP and session state | [Group client tests](../../frontend/src/app/features/groups/data-access/group-api.service.spec.ts) use HttpTestingController to inspect requests and supply responses. [Interceptor](../../frontend/src/app/core/auth/auth.interceptor.spec.ts), [generation](../../frontend/src/app/core/auth/auth-session-generation.spec.ts) and [profile integration tests](../../frontend/src/app/features/profile/data-access/profile-auth-integration.spec.ts) cover authentication modes, renewal and profile isolation with controlled HTTP. |
| Timers and concurrency | [Matching](../../frontend/src/app/features/matching/data-access/matching-state.service.spec.ts) and [notification](../../frontend/src/app/features/notifications/data-access/notification-state.service.spec.ts) specifications use fake timers, mocked clients and controlled responses to exercise polling, logout, failed refreshes and superseded sessions. |

These tests describe behavior under controlled scheduling and simulated dependencies. They cannot establish how a deployed proxy handles cookies, how browser tabs schedule work, whether a service worker installs correctly in production or how a live backend resolves concurrent changes.

## Architectural constraints

- **Session and navigation policies differ.** Administrators pass the profile guard on the matching route, while the matching state service excludes them. The [page template](../../frontend/src/app/features/matching/pages/study-matching/study-matching.html) shows loading when it has neither state nor error. An administrator can therefore reach a view with no scheduled state load.
- **Polling provides snapshots.** Busy operations, browser timer throttling and failed reads can extend latency beyond the configured interval. An unread count and a matching status need not change together.
- **A failed request can leave the outcome unknown.** A timeout or invalid response can occur after a server write. Features use different recovery paths, including blocking another submission, retaining confirmed data or reloading a list.
- **Browser facilities and hosting matter.** Storage and cross-tab coordination are conditional. The host document uses a root base path, and API and translation requests use root-relative URLs. Development proxies and production asset caching alone do not provide deployed API routing or offline session recovery.
