"""Assemble the ConnectTUM ASGI application and manage its matching worker.

Importing this module loads the versioned router and its configuration, then
constructs the FastAPI application with shared exception handlers and HTTP
middleware. Database schema provisioning runs separately through Alembic.
"""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import settings
from app.core.exceptions import register_exception_handlers
from app.core.matching_config import matching_settings
from app.core.middleware import APINoStoreMiddleware
from app.db.session import AsyncSessionLocal
from app.services.matching.worker import MatchingWorker, set_matching_worker


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Run the optional matching worker for the application's serving lifetime.

    Startup passes the shared session factory to the worker and schedules its
    task. The application can start serving before the first scan finishes.
    Shutdown clears the process-local worker reference, then cancels and awaits
    the task. Cancellation can interrupt a cycle, leaving persisted work for
    later scans.

    Args:
        app: The application whose lifespan FastAPI is entering. Worker
            registration uses a process-local reference.
    """
    worker: MatchingWorker | None = None
    if matching_settings.worker_enabled:
        worker = MatchingWorker(AsyncSessionLocal, settings=matching_settings)
        # Matching routes use this reference to wake the local task after
        # selected mutations. Other processes discover changes on their scans.
        set_matching_worker(worker)
        await worker.start()
    try:
        yield
    finally:
        if worker is not None:
            set_matching_worker(None)
            await worker.stop()


app = FastAPI(
    title="ConnectTUM API",
    version="0.2.0",
    lifespan=lifespan,
)

# Translate application and database errors and sanitize auth validation errors.
register_exception_handlers(app)

# Allow credentialed browser requests from the configured frontend origin.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# The last-added application middleware wraps CORS, so /api/v1 responses
# include Cache-Control: no-store even when CORS handles preflight directly.
# The outer server error handler sets the header on its own fallback responses.
app.add_middleware(APINoStoreMiddleware)

app.include_router(api_router)


# Public liveness probe outside /api/v1 and its no-store policy. The fixed
# HTTP 200 response confirms HTTP reachability only. Database and Supabase
# availability, migration status and worker progress are outside its scope.
@app.get("/api/health")
async def health():
    return {"status": "ok"}
