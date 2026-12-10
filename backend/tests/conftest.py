import os

os.environ["DATABASE_URL"] = "postgresql+psycopg://test:test@localhost:5432/test"
os.environ["SUPABASE_URL"] = "https://example.supabase.co"
os.environ["SUPABASE_PUBLISHABLE_KEY"] = "test-publishable-key"

os.environ["FRONTEND_URL"] = "http://localhost:4200"
os.environ["OTP_EXPIRATION_SECONDS"] = "600"
os.environ["REFRESH_COOKIE_SECURE"] = "true"
os.environ["REFRESH_COOKIE_MAX_AGE_SECONDS"] = "2592000"
