# ConnectTUM

ConnectTUM helps TUM students discover existing study groups or find a study partner through automatic matching.

## Architecture and development

- Start with the [system overview](docs/architecture/system-overview.md) for the application boundaries, development runtime and verification workflow.
- For local API setup, see [runtime and deployment](docs/architecture/system-overview.md#runtime-and-deployment). See the [backend architecture](docs/architecture/backend.md) for the HTTP API, services and matching worker.
- See the [frontend architecture](docs/architecture/frontend.md) and [frontend README](frontend/README.md) for browser state, routing and local development.
- See the [database architecture](docs/architecture/database.md) and [Alembic notes](backend/alembic/README) for persistence, migration prerequisites and access boundaries.
- Use the [Bruno collection](bruno/opencollection.yml) with the [manual example limitations](docs/architecture/system-overview.md#manual-api-examples) in mind.
- Follow the [repository instructions](AGENTS.md) and [code documentation guidelines](docs/CODE_DOCUMENTATION_GUIDELINES.md) when contributing documentation.
