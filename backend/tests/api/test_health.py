"""Check the public liveness response without entering application lifespan.

The fixed response covers routing and serialization. Dependency readiness
and matching worker progress are outside this check.
"""

from fastapi.testclient import TestClient

from app.main import app


def test_health():
    client = TestClient(app)

    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
