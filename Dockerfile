# The factory for production: the controller, its panel and the tools agents and checks use.
# A project that needs a system package means extending this image.
FROM node:24-bookworm-slim AS node

FROM node AS panel
WORKDIR /src
COPY src/Factory.Panel Factory.Panel
COPY src/Factory.Api/wwwroot Factory.Api/wwwroot
RUN cd Factory.Panel && npm ci && npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS build
WORKDIR /factory
COPY global.json Factory.slnx ./
COPY src src
COPY --from=panel /src/Factory.Api/wwwroot src/Factory.Api/wwwroot
# The image gets settings of its own, without a database login.
RUN dotnet publish src/Factory.Api -c Release -o /app && printf '%s' \
    '{"Logging":{"LogLevel":{"Microsoft.EntityFrameworkCore.Database.Command":"Warning"}},"AllowedHosts":"localhost;127.0.0.1;[::1]"}' \
    > /app/appsettings.json

# The SDK, because projects may be built with it. Node and Python for the same reason.
FROM mcr.microsoft.com/dotnet/sdk:10.0-noble
ARG CLAUDE_CODE_VERSION=2.1.327
ARG CODEX_VERSION=0.180.0
ARG GH_VERSION=2.98.0
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    python3 python-is-python3 && rm -rf /var/lib/apt/lists/*
# The GitHub CLI opens pull requests when the owner publishes.
RUN arch="$(dpkg --print-architecture)" \
    && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${arch}.tar.gz" \
        | tar -xz -C /tmp \
    && install -m 755 "/tmp/gh_${GH_VERSION}_linux_${arch}/bin/gh" /usr/local/bin/gh \
    && rm -rf "/tmp/gh_${GH_VERSION}_linux_${arch}"
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
# factory-check is the group of the users that run checks. Repositories mounted into the container belong to
# other users, so the controller's Git is told to read them.
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" "@openai/codex@${CODEX_VERSION}" \
    && groupadd factory-check \
    && git config --global safe.directory '*' \
    && git config --global credential.https://github.com.helper '!gh auth git-credential' \
    && install -d -m 755 /data
COPY --from=build /app /factory
# Closed to every task's user, with whatever is mounted below it.
RUN chmod 700 /factory
ENV Factory__IsolateTasks=true \
    Factory__DataDirectory=/data/factory \
    Factory__ClaudeCodeExecutable=/usr/local/bin/claude \
    ASPNETCORE_URLS=http://0.0.0.0:8080 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1
WORKDIR /factory
EXPOSE 8080
ENTRYPOINT ["dotnet", "/factory/Factory.Api.dll"]
