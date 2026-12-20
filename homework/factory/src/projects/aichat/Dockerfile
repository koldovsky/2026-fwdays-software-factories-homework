FROM mcr.microsoft.com/playwright@sha256:ee15712262f017b8157421b212b12099146645f44b1bc5c0514cbbe6a229b1d0
RUN apt-get update && apt-get install -y --no-install-recommends make g++ && rm -rf /var/lib/apt/lists/* \
    && npm install -g --ignore-scripts pnpm@11.3.0 && mkdir /app && chown pwuser:pwuser /app
WORKDIR /app
USER pwuser
COPY --chown=pwuser:pwuser . .
ENV CI=1 PNPM_HOME=/home/pwuser/pnpm npm_config_nodedir=/usr
RUN pnpm install --frozen-lockfile --ignore-scripts
RUN --network=none pnpm rebuild better-sqlite3 esbuild && cd packages/server && node -e "new (require('better-sqlite3'))(':memory:').close()"
ENV AICHAT_FAKE_AGENTS=1 AICHAT_HOST=127.0.0.1 AICHAT_DATA_DIR=/tmp/data AICHAT_PORT=4317 AICHAT_WEB_DIST=/app/packages/web/dist E2E_PORT=4399 E2E_SKIP_BUILD=1
