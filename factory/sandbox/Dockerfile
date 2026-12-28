# M2 sandbox image: Claude Code in headless mode, the .NET SDK, Python, a secret scanner and
# SonarAnalyzer.CSharp for the analyzers check, run as a non-root user. The network allowlist is not in the image: the orchestrator puts the
# container on an internal Docker network whose only way out is the egress proxy (sandbox/egress).
# Later in M1: context-mode and the ASD-STE100 skill.
#
# Every download is pinned to a version and checked against a SHA hash. To update a component,
# change its version and hash together. linux-x64 only.
FROM node:24-bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.357

# .NET: the current LTS SDK, plus the ASP.NET Core runtimes (they include the .NET runtime) that
# target repositories still test on. 8.0 and 9.0 are out of support since 2026-11-10; they are here
# only to run the tests of repositories that still target them.
ARG DOTNET_SDK_VERSION=10.0.405
ARG DOTNET_SDK_SHA512=04194d97c08e371b9a91fa0617ad23dc6b228d3f7c776201c01af1433d569f95f3f30c88c6617c3bbc70f54eb8b4c4333a8b02bdb3ec80fb684dce54e2a37da5
ARG ASPNETCORE_9_VERSION=9.0.23
ARG ASPNETCORE_9_SHA512=d4f5d2e3c7296c3736817dbd39b4942a8a8ab2137032856389f533e93c94275b11e206b580f3d2e27dfa2dabf96a5ec7eb9dba9120f97a1285e6df543874b21b
ARG ASPNETCORE_8_VERSION=8.0.34
ARG ASPNETCORE_8_SHA512=ecf5b14d8a7ec32a3662f131e74c40f9003534e98b24c682c07c0d68f653d08fb1d67c9b3497efdd3d2790179cbeda9fc80b1f88736964411719d94feada9533

ARG GITLEAKS_VERSION=8.30.1
ARG GITLEAKS_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb

# git, ripgrep and Python for the agent; curl for the downloads below; the rest is what .NET needs on Debian 12.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git ca-certificates ripgrep curl python3 \
      libc6 libgcc-s1 libicu72 libssl3 libstdc++6 tzdata zlib1g \
 && rm -rf /var/lib/apt/lists/*

# Older runtimes first, the SDK last, so the newest dotnet host is the one that stays.
RUN set -eux; \
    mkdir -p /usr/share/dotnet; \
    fetch() { \
      curl -fsSL "$1" -o /tmp/dotnet.tar.gz; \
      echo "$2  /tmp/dotnet.tar.gz" | sha512sum -c -; \
      tar -xzf /tmp/dotnet.tar.gz -C /usr/share/dotnet; \
      rm /tmp/dotnet.tar.gz; \
    }; \
    fetch "https://builds.dotnet.microsoft.com/dotnet/aspnetcore/Runtime/${ASPNETCORE_8_VERSION}/aspnetcore-runtime-${ASPNETCORE_8_VERSION}-linux-x64.tar.gz" "${ASPNETCORE_8_SHA512}"; \
    fetch "https://builds.dotnet.microsoft.com/dotnet/aspnetcore/Runtime/${ASPNETCORE_9_VERSION}/aspnetcore-runtime-${ASPNETCORE_9_VERSION}-linux-x64.tar.gz" "${ASPNETCORE_9_SHA512}"; \
    fetch "https://builds.dotnet.microsoft.com/dotnet/Sdk/${DOTNET_SDK_VERSION}/dotnet-sdk-${DOTNET_SDK_VERSION}-linux-x64.tar.gz" "${DOTNET_SDK_SHA512}"; \
    ln -s /usr/share/dotnet/dotnet /usr/local/bin/dotnet

RUN set -eux; \
    curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" -o /tmp/gitleaks.tar.gz; \
    echo "${GITLEAKS_SHA256}  /tmp/gitleaks.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/gitleaks.tar.gz -C /usr/local/bin gitleaks; \
    rm /tmp/gitleaks.tar.gz

RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force

# SonarAnalyzer.CSharp: only the analyzer DLL, which the analyzers check adds to the build through an
# import that exists only in the check's sandbox. License: Sonar Source-Available License v1.0.
ARG SONAR_CSHARP_VERSION=10.38.0.16364
ARG SONAR_CSHARP_SHA512=ed6d6decc06c263904445c31c06a43abe209a985439474350332ad4e0efc4200498a86ce9af5b0d60f20357f245ffeeef8f5c12b860b6505a58a1b425311941e
# Declared here, after the other layers, so that a new version rebuilds only this layer and the ones below.
RUN set -eux; \
    curl -fsSL "https://api.nuget.org/v3-flatcontainer/sonaranalyzer.csharp/${SONAR_CSHARP_VERSION}/sonaranalyzer.csharp.${SONAR_CSHARP_VERSION}.nupkg" -o /tmp/sonar.nupkg; \
    echo "${SONAR_CSHARP_SHA512}  /tmp/sonar.nupkg" | sha512sum -c -; \
    mkdir -p /opt/factory/analyzers/sonar; \
    python3 -c "import zipfile; z = zipfile.ZipFile('/tmp/sonar.nupkg'); open('/opt/factory/analyzers/sonar/SonarAnalyzer.CSharp.dll', 'wb').write(z.read('analyzers/SonarAnalyzer.CSharp.dll')); open('/opt/factory/analyzers/sonar/LICENSE.txt', 'wb').write(z.read('licenses/LICENSE.txt'))"; \
    rm /tmp/sonar.nupkg

# The checks mount a fresh Docker volume here for each attempt. A new volume copies the owner of the
# folder it is mounted on, so the folder must exist and belong to the node user.
RUN mkdir -p /home/node/.nuget/packages && chown -R node:node /home/node/.nuget

# The workspace is a bind mount owned by another uid; allow git to work in it.
RUN git config --system --add safe.directory '*' \
 && git config --system user.name "factory agent" \
 && git config --system user.email "agent@factory.local"

ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    DOTNET_ROOT=/usr/share/dotnet \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_NOLOGO=1 \
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 \
    DOTNET_GENERATE_ASPNET_CERTIFICATE=false \
    DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE=1 \
    NUGET_XMLDOC_MODE=skip \
    # Package signatures are still verified, but certificate revocation lists (plain-HTTP CRL and OCSP
    # servers) are not on the allowlist, so NuGet checks revocation offline instead of asking them.
    NUGET_CERT_REVOCATION_MODE=offline

USER node
WORKDIR /workspace
