# ConnectTUM frontend

The Angular application handles navigation, session coordination and the study group workflows. The [frontend architecture guide](../docs/architecture/frontend.md) maps those responsibilities to the source. The [system overview](../docs/architecture/system-overview.md#runtime-and-deployment) describes the backend and its runtime prerequisites.

## Local development

Use the Node.js major specified in [`.nvmrc`](../.nvmrc). CI and the frontend image select Node 26. The [manifest](package.json) declares `npm@10.9.8`, but neither CI nor the image explicitly installs that npm version. From `frontend/`, run `npm ci` to install the locked dependencies and `npm start` to serve the application at `http://localhost:4200/`.

The start script sends `/api/**` to the local backend on port 8000. Compose uses `start:docker` with a separate proxy that reaches the backend by service name. See the [package scripts](package.json), [local proxy](proxy.conf.json) and [Docker proxy](proxy.docker.conf.json).

The start and build scripts run the workspace Angular CLI through [the wrapper](scripts/ng.mjs). An optional frontend environment value is documented in [`.env.example`](.env.example). That value can appear in the browser bundle.

## Build and verification

Run these commands from `frontend/`. CI runs these checks. Standalone TypeScript and Prettier checks are separate. Existing files, including `src/app/core/auth/auth.interceptor.ts`, have Prettier differences even when ESLint passes.

- `npm run lint` checks TypeScript and Angular templates.
- `npm test -- --watch=false` runs the colocated Vitest specifications once. The legacy [VS Code test launch](.vscode/launch.json) expects a browser server on port 9876 that the default test target does not start.
- `npm run build` uses the production configuration by default. The [web app manifest](public/manifest.webmanifest) defines standalone launch metadata and icons. The [service worker configuration](ngsw-config.json) controls asset caching and navigation fallback.
