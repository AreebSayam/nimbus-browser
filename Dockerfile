# Opera Cloud Browser - backend container (Express + Socket.IO + Playwright Chromium)
# Build from the project ROOT:  docker build -t opera-backend .
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    HOME=/tmp

WORKDIR /app/backend

# Install dependencies first so Docker can cache this layer.
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev \
 && npx playwright install --with-deps chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/*

# Application code (backend only; the frontend is deployed separately).
COPY backend/ ./

# Writable storage for profiles/checkpoints/downloads (host may run as a non-root user).
RUN mkdir -p checkpoints profiles downloads \
 && chmod -R 777 checkpoints profiles downloads

# 7860 is the port Hugging Face Spaces expects. Override with PORT on other hosts.
ENV PORT=7860
EXPOSE 7860

CMD ["node", "server.js"]
