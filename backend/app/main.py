from fastapi import FastAPI

from app.api.router import api_router
app = FastAPI(title="ConnectTUM API")

app.include_router(api_router)

@app.get("/api/health")
def health():
    return {"status": "ok"}
