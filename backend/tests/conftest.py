"""Set synthetic general settings before test modules import the application.

These process-wide assignments replace the selected environment values for the
test process and have no fixture teardown. They neither disable dotenv loading
nor override matching settings, including the PostgreSQL test opt-in.

Most HTTP tests substitute the request session or selected services. A
context-managed client of app.main.app still enters lifespan, which can start
the matching worker on its own session factory when enabled. The synthetic
database URL does not prevent an attempted connection. The PostgreSQL harness
in backend/tests/services/test_matching_postgres.py uses a separate engine.
"""

import os

os.environ["DATABASE_URL"] = "postgresql+psycopg://test:test@localhost:5432/test"
os.environ["SUPABASE_URL"] = "https://example.supabase.co"
os.environ["SUPABASE_PUBLISHABLE_KEY"] = "test-publishable-key"

os.environ["FRONTEND_URL"] = "http://localhost:4200"
os.environ["OTP_EXPIRATION_SECONDS"] = "600"
os.environ["REFRESH_COOKIE_SECURE"] = "true"
os.environ["REFRESH_COOKIE_MAX_AGE_SECONDS"] = "2592000"
