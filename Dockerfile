# Playwright image already contains Chromium and its system libraries (version must match package.json).
FROM mcr.microsoft.com/playwright:v1.49.1-jammy

ENV NODE_ENV=production \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    DATA_DIR=/data \
    TZ=Africa/Lagos

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY . .

EXPOSE 3000
CMD ["node", "src/server.js"]
