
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
    worker: MatchingWorker | None = None
    if matching_settings.worker_enabled:
        worker = MatchingWorker(AsyncSessionLocal, settings=matching_settings)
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

register_exception_handlers(app)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(APINoStoreMiddleware)

app.include_router(api_router)


@app.get("/api/health")
async def health():
    return {"status": "ok"}
