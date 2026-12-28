# The production image with the stand-in as its agent, for tests/container-proof.mjs. No model is called.
FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS standin
WORKDIR /factory
COPY global.json .
COPY tests/Factory.ClaudeStandIn tests/Factory.ClaudeStandIn
RUN dotnet publish tests/Factory.ClaudeStandIn -c Release -o /standin

FROM factory:local
COPY --from=standin /standin /opt/standin
ENV Factory__ClaudeCodeExecutable=/opt/standin/Factory.ClaudeStandIn \
    Factory__GitHubExecutable=/opt/standin/Factory.ClaudeStandIn
