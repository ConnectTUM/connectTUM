# Single-stage development image. The Alpine-based Node 26 image uses
# the same Node major as the repository .nvmrc. It runs Angular CLI tooling.
FROM node:26-alpine

WORKDIR /app

# Build from the frontend directory. Copy the manifest and lockfile before
# sources so source-only edits can reuse the locked npm ci layer.
COPY package*.json ./

RUN npm ci

COPY . .

# The container runs the development server from /app. Compose supplies
# its own start:docker command and publishes the port on host loopback.
EXPOSE 4200

CMD ["npm", "start", "--", "--host", "0.0.0.0", "--proxy-config", "proxy.docker.conf.json"]
