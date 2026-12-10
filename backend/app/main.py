from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import settings
from app.core.exceptions import register_exception_handlers
from app.core.middleware import APINoStoreMiddleware

app = FastAPI(
    title="ConnectTUM API",
    version="0.2.0",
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
