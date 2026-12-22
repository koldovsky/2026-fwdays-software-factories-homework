# Build from the bingo-factory folder.
FROM factory-agent
ARG MODE
USER root
COPY --chmod=755 evidence/scripted-agent/claude /usr/local/bin/claude
COPY --chmod=755 fixtures/fixed /good
COPY --chmod=755 fixtures/false-bingo /defect
ENV MODE=$MODE
USER node
