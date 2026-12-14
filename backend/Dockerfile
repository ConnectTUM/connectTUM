# Single-stage development image using the slim Python 3.12 runtime,
# which matches the project minimum and the CI Python minor version.
FROM python:3.12-slim

WORKDIR /app

# Build from the backend directory. setuptools packages app and its
# subpackages. Installing the project omits the optional dev extra.
COPY pyproject.toml .

COPY app/ ./app/

RUN pip install --no-cache-dir .

# FastAPI dev serves port 8000 with reload. Compose controls host publication
# and provides environment settings and the development source mount.
EXPOSE 8000

CMD ["fastapi", "dev", "app/main.py", "--host", "0.0.0.0"]
