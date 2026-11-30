from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import auth, profiles
from app.core.config import settings

app = FastAPI(
    title="ConnectTUM API",
    version = "0.2.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url], # only my frontend can call the app, not any random other website
    allow_credentials=True, # lets browser send cookies to the API
    allow_methods=["*"],# allows all methods(GET, POST, PUT, DELETE, etc.) to be used in the API
    allow_headers=["*"], # allows all headers to be used in the API
)

app.include_router(auth.router,prefix="/api")
app.include_router(profiles.router,prefix="/api")

@app.get("/api/health")
async def health():
    return {"status": "ok"}